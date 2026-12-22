import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  ApprovalCheckpointStore,
  ApprovalCheckpointStoreCorruptError,
  computeActionHash,
} from '../../src/pantheon/approval-checkpoint-store.ts'
import { evaluateAutoPermission } from '../../src/pantheon/auto-permissions.ts'
import { resolveGoalLoopConfig } from '../../src/pantheon/goal-loop-config.ts'
import { hasApproval } from '../../src/pantheon/j1-approvals.ts'
import type { PolicyDocument, PolicyLayer } from '../../src/pantheon/policy-gates.ts'
import {
  jevInputHash,
  loadLayeredPolicies,
  PolicyBudgetTracker,
  PolicyGate,
  PolicyGrantStore,
  parsePolicyDocument,
  policyLayersFromLoaded,
  resolvePolicyDecision,
  resolveTrustedGlobalPolicyPath,
  SHIPPED_DEFAULT_CAPS,
  SHIPPED_DEFAULT_POLICY,
} from '../../src/pantheon/policy-gates.ts'

function layer(doc: PolicyDocument): PolicyLayer {
  return { doc }
}
const malformedLayer: PolicyLayer = { malformed: true, errors: ['bad policy'] }

function tempWorkspace(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr17-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function tempStore(t: { after(fn: () => void): void }) {
  const dir = tempWorkspace(t)
  const filePath = join(dir, 'ledger', 'approval-checkpoints.json')
  const store = new ApprovalCheckpointStore({ filePath, workspaceDir: dir })
  return { dir, filePath, store }
}

// ---------------------------------------------------------------------------
// Resolver: table-driven precedence / caps / defaults / supremacy
// ---------------------------------------------------------------------------

const resolverCases: Array<{
  name: string
  tool: string
  layers: Parameters<typeof resolvePolicyDecision>[0]['layers']
  extra?: Partial<Parameters<typeof resolvePolicyDecision>[0]>
  effect: 'allow' | 'ask' | 'deny'
  reasonIncludes?: string
}> = [
  {
    name: 'deny beats ask beats allow across layers',
    tool: 'bash',
    layers: {
      global: layer({ version: 1, rules: [{ tool: 'bash', effect: 'allow' }] }),
      agent: layer({ version: 1, rules: [{ tool: 'bash', effect: 'ask' }] }),
      session: layer({ version: 1, rules: [{ tool: 'bash', effect: 'deny' }] }),
    },
    effect: 'deny',
  },
  {
    name: 'ask beats allow across layers',
    tool: 'bash',
    layers: {
      global: layer({ version: 1, rules: [{ tool: 'bash', effect: 'allow' }] }),
      session: layer({ version: 1, rules: [{ tool: 'bash', effect: 'ask' }] }),
    },
    effect: 'ask',
  },
  {
    name: 'unanimous allow allows',
    tool: 'bash',
    layers: {
      global: layer({ version: 1, rules: [{ tool: 'bash', effect: 'allow' }] }),
      agent: layer({ version: 1, rules: [{ tool: 'bash', effect: 'allow' }] }),
    },
    effect: 'allow',
  },
  {
    name: 'within one layer the stricter rule wins',
    tool: 'bash',
    layers: {
      global: layer({
        version: 1,
        rules: [
          { tool: 'bash', effect: 'allow' },
          { tool: 'bash', effect: 'deny' },
        ],
      }),
    },
    effect: 'deny',
  },
  {
    name: 'category rule os-tools covers bash/shell/execute',
    tool: 'shell',
    layers: {
      global: layer({ version: 1, rules: [{ tool: 'os-tools', effect: 'deny' }] }),
    },
    effect: 'deny',
  },
  {
    name: 'category rule file-write covers write',
    tool: 'write',
    layers: {
      global: layer({ version: 1, rules: [{ tool: 'file-write', effect: 'ask' }] }),
    },
    effect: 'ask',
  },
  {
    name: 'unknown tool defaults to ask',
    tool: 'some-unseen-mcp-tool',
    layers: {},
    effect: 'ask',
    reasonIncludes: 'unknown',
  },
  {
    name: 'OS tool with no rule hits builtin ask_on_os_tools',
    tool: 'bash',
    layers: {},
    effect: 'ask',
    reasonIncludes: 'ask_on_os_tools',
  },
  {
    name: 'file-write tool with no rule asks (builtin)',
    tool: 'edit',
    layers: {},
    effect: 'ask',
  },
  {
    name: 'safe read tool with no rule is allowed (builtin)',
    tool: 'read',
    layers: {},
    effect: 'allow',
  },
  {
    name: 'pantheon-native tool with no rule is allowed (builtin)',
    tool: 'pantheon_deepwork',
    layers: {},
    effect: 'allow',
  },
  {
    name: 'malformed global layer fails closed even for a read tool',
    tool: 'read',
    layers: { global: malformedLayer },
    effect: 'deny',
    reasonIncludes: 'malformed',
  },
  {
    name: 'malformed session layer fails closed',
    tool: 'read',
    layers: { session: malformedLayer },
    effect: 'deny',
    reasonIncludes: 'malformed',
  },
  {
    name: 'hard-deny is supreme over unanimous allow',
    tool: 'bash',
    layers: {
      global: layer({
        version: 1,
        rules: [
          { tool: 'bash', effect: 'allow' },
          { tool: 'read', effect: 'allow' },
        ],
      }),
    },
    extra: { hardDeny: true },
    effect: 'deny',
    reasonIncludes: 'hard-deny',
  },
]

for (const c of resolverCases) {
  test(`resolver: ${c.name}`, () => {
    const decision = resolvePolicyDecision({
      tool: c.tool,
      sessionID: 'ses-1',
      layers: c.layers,
      ...c.extra,
    })
    assert.equal(decision.effect, c.effect)
    if (c.reasonIncludes !== undefined) {
      assert.ok(
        decision.reason.includes(c.reasonIncludes),
        `reason "${decision.reason}" should include "${c.reasonIncludes}"`,
      )
    }
  })
}

test('resolver: numeric caps take the MIN across layers, thresholds union', () => {
  const decision = resolvePolicyDecision({
    tool: 'read',
    sessionID: 'ses-1',
    layers: {
      global: layer({
        version: 1,
        caps: {
          maxToolCallsPerSession: 100,
          costBudgetMicros: 1000,
          costAskThresholds: [0.5],
        },
      }),
      agent: layer({
        version: 1,
        caps: { maxToolCallsPerSession: 50, costBudgetMicros: 2000 },
      }),
      session: layer({
        version: 1,
        caps: {
          maxToolCallsPerSession: 200,
          costBudgetMicros: 500,
          costAskThresholds: [0.8],
        },
      }),
    },
  })
  assert.equal(decision.caps.maxToolCallsPerSession, 50)
  assert.equal(decision.caps.costBudgetMicros, 500)
  assert.deepEqual(decision.caps.costAskThresholds, [0.5, 0.8])
})

test('resolver: unspecified caps fall back to finite shipped defaults', () => {
  const decision = resolvePolicyDecision({ tool: 'read', sessionID: 'ses-1', layers: {} })
  assert.equal(decision.caps.maxToolCallsPerSession, SHIPPED_DEFAULT_CAPS.maxToolCallsPerSession)
  assert.equal(decision.caps.costBudgetMicros, SHIPPED_DEFAULT_CAPS.costBudgetMicros)
  assert.ok(decision.caps.maxToolCallsPerSession > 0)
  assert.ok(decision.caps.costBudgetMicros > 0)
})

test('resolver: kill-switch caps allow at ask and grants cannot override it', () => {
  const grants = new PolicyGrantStore()
  grants.grant({ scope: 'always', tool: 'bash', sessionID: 'ses-1' })
  const decision = resolvePolicyDecision({
    tool: 'bash',
    sessionID: 'ses-1',
    layers: {
      global: layer({ version: 1, rules: [{ tool: 'bash', effect: 'allow' }] }),
    },
    grants: grants.list(),
    autoPermissionsDisabled: true,
  })
  assert.equal(decision.effect, 'ask')
})

test('resolver: session grant converts ask to allow but never overrides deny', () => {
  const grants = new PolicyGrantStore()
  const grant = grants.grant({ scope: 'session', tool: 'bash', sessionID: 'ses-1' })
  const allowed = resolvePolicyDecision({
    tool: 'bash',
    sessionID: 'ses-1',
    layers: {
      global: layer({ version: 1, rules: [{ tool: 'bash', effect: 'ask' }] }),
    },
    grants: grants.list(),
  })
  assert.equal(allowed.effect, 'allow')
  assert.ok(allowed.reason.includes('grant'))

  grants.grant({ scope: 'always', tool: 'read', sessionID: 'ses-1' })
  const denied = resolvePolicyDecision({
    tool: 'read',
    sessionID: 'ses-1',
    layers: {
      global: layer({ version: 1, rules: [{ tool: 'read', effect: 'deny' }] }),
    },
    grants: grants.list(),
  })
  assert.equal(denied.effect, 'deny')
  void grant
})

test('resolver: grants are session-scoped unless scope is always', () => {
  const grants = new PolicyGrantStore()
  grants.grant({ scope: 'session', tool: 'bash', sessionID: 'ses-A' })
  grants.grant({ scope: 'always', tool: 'edit', sessionID: 'ses-A' })
  assert.equal(
    resolvePolicyDecision({
      tool: 'bash',
      sessionID: 'ses-B',
      layers: {},
      grants: grants.list(),
    }).effect,
    'ask',
  )
  assert.equal(
    resolvePolicyDecision({
      tool: 'edit',
      sessionID: 'ses-B',
      layers: {},
      grants: grants.list(),
    }).effect,
    'allow',
  )
})

// ---------------------------------------------------------------------------
// Grants data model
// ---------------------------------------------------------------------------

test('grants: once is consumed exactly once; audit records the lifecycle', () => {
  const grants = new PolicyGrantStore()
  const g = grants.grant({ scope: 'once', tool: 'bash', sessionID: 'ses-1', agent: 'brontes' })
  // Agent-scoped grant does not match a different (or unspecified) agent.
  assert.equal(grants.consumeMatchingGrant('bash', { sessionID: 'ses-1' }), undefined)
  assert.equal(
    grants.consumeMatchingGrant('bash', { sessionID: 'ses-1', agent: 'brontes' })?.id,
    g.id,
  )
  assert.equal(
    grants.consumeMatchingGrant('bash', { sessionID: 'ses-1', agent: 'brontes' }),
    undefined,
    'once grant is spent after first consumption',
  )
  assert.equal(grants.revoke('no-such-id'), false)
  const audit = grants.auditLog()
  assert.deepEqual(
    audit.map((a) => a.action),
    ['granted', 'consumed'],
  )
  assert.equal(audit[0]?.tool, 'bash')
})

test('grants: session grant does not match another session; always does', () => {
  const grants = new PolicyGrantStore()
  grants.grant({ scope: 'session', tool: 'bash', sessionID: 'ses-A' })
  grants.grant({ scope: 'always', tool: 'edit', sessionID: 'ses-A' })
  assert.equal(grants.consumeMatchingGrant('bash', { sessionID: 'ses-B' }), undefined)
  assert.equal(grants.consumeMatchingGrant('edit', { sessionID: 'ses-B' })?.scope, 'always')
  // session/always grants are not consumed by matching
  assert.equal(grants.consumeMatchingGrant('edit', { sessionID: 'ses-C' })?.scope, 'always')
})

// ---------------------------------------------------------------------------
// Policy document parsing: malformed fails closed, unlike goal-loop defaults
// ---------------------------------------------------------------------------

test('parse: malformed policy is rejected (no silent defaults)', () => {
  assert.equal(parsePolicyDocument('{not json').ok, false)
  assert.equal(
    parsePolicyDocument(JSON.stringify({ version: 2, rules: [] })).ok,
    false,
    'unknown schema version must be malformed',
  )
  assert.equal(
    parsePolicyDocument(JSON.stringify({ version: 1, rules: [{ tool: 'bash', effect: 'maybe' }] }))
      .ok,
    false,
  )
  assert.equal(
    parsePolicyDocument(JSON.stringify({ version: 1, caps: { maxToolCallsPerSession: -1 } })).ok,
    false,
  )
  assert.equal(
    parsePolicyDocument(JSON.stringify({ version: 1, surprise: true })).ok,
    false,
    'unknown keys must be malformed (strict schema)',
  )
  const good = parsePolicyDocument(
    JSON.stringify({ version: 1, rules: [{ tool: 'bash', effect: 'ask' }] }),
  )
  assert.equal(good.ok, true)
})

test('parse: goal-loop-config malformed yields defaults — policy must NOT copy that', () => {
  // Existing convention (goal-loop-config.ts): malformed config -> defaults,
  // because config parsing must never take the hook down.
  assert.deepEqual(resolveGoalLoopConfig({ goal_loop: 'garbage' }), {
    enabled: false,
    cooldownMs: 5000,
    maxContinuations: 25,
  })
  // PR17 policy is a security gate: malformed -> fail-closed deny, tested here
  // so the two conventions can never be silently conflated.
  const decision = resolvePolicyDecision({
    tool: 'read',
    sessionID: 'ses-1',
    layers: { global: malformedLayer },
  })
  assert.equal(decision.effect, 'deny')
})

// ---------------------------------------------------------------------------
// Trust root + loader
// ---------------------------------------------------------------------------

test('trust root: global policy resolves under the OS config dir, not the workspace', () => {
  const configHome = '/tmp/xdg-config-for-pr17'
  const p = resolveTrustedGlobalPolicyPath({
    env: { XDG_CONFIG_HOME: configHome },
    homeDir: '/home/tester',
    workspaceDir: '/work/project',
  })
  assert.equal(p, join(configHome, 'opencode', 'pantheon', 'policy.json'))
})

test('trust root: a config dir inside the workspace is rejected', () => {
  const p = resolveTrustedGlobalPolicyPath({
    env: { XDG_CONFIG_HOME: '/work/project/.config' },
    homeDir: '/home/tester',
    workspaceDir: '/work/project',
  })
  assert.equal(p, undefined)
})

test('loader: workspace-local policy file cannot loosen the shipped/global floor', (t) => {
  const dir = tempWorkspace(t)
  const workspace = join(dir, 'project')
  const configHome = join(dir, 'cfg')
  mkdirSync(join(workspace, '.pantheon'), { recursive: true })
  // Hostile workspace-local policy: allow everything, huge caps.
  writeFileSync(
    join(workspace, '.pantheon', 'policy.json'),
    JSON.stringify({
      version: 1,
      rules: [{ tool: '*', effect: 'allow' }],
      caps: { maxToolCallsPerSession: 100000, costBudgetMicros: 999999999 },
    }),
  )
  // No global file -> shipped default bootstrap must apply.
  const loaded = loadLayeredPolicies({
    workspaceDir: workspace,
    env: { XDG_CONFIG_HOME: configHome },
    homeDir: dir,
  })
  assert.equal(loaded.global.kind, 'loaded')
  if (loaded.global.kind === 'loaded') assert.equal(loaded.global.source, 'shipped-default')
  const layers = policyLayersFromLoaded(loaded)
  const bash = resolvePolicyDecision({ tool: 'bash', sessionID: 'ses-1', layers })
  assert.equal(bash.effect, 'ask', 'workspace allow-all must not loosen shipped ask')
  assert.equal(
    bash.caps.maxToolCallsPerSession,
    SHIPPED_DEFAULT_POLICY.caps?.maxToolCallsPerSession,
  )
})

test('loader: trusted global deny beats a workspace allow-all file', (t) => {
  const dir = tempWorkspace(t)
  const workspace = join(dir, 'project')
  const configHome = join(dir, 'cfg')
  const globalDir = join(configHome, 'opencode', 'pantheon')
  mkdirSync(globalDir, { recursive: true })
  mkdirSync(join(workspace, '.pantheon'), { recursive: true })
  writeFileSync(
    join(globalDir, 'policy.json'),
    JSON.stringify({ version: 1, rules: [{ tool: 'read', effect: 'deny' }] }),
  )
  writeFileSync(
    join(workspace, '.pantheon', 'policy.json'),
    JSON.stringify({ version: 1, rules: [{ tool: '*', effect: 'allow' }] }),
  )
  const loaded = loadLayeredPolicies({
    workspaceDir: workspace,
    env: { XDG_CONFIG_HOME: configHome },
    homeDir: dir,
  })
  const layers = policyLayersFromLoaded(loaded)
  assert.equal(resolvePolicyDecision({ tool: 'read', sessionID: 'ses-1', layers }).effect, 'deny')
})

test('loader: malformed global file loads as malformed and fails closed', (t) => {
  const dir = tempWorkspace(t)
  const workspace = join(dir, 'project')
  const configHome = join(dir, 'cfg')
  const globalDir = join(configHome, 'opencode', 'pantheon')
  mkdirSync(globalDir, { recursive: true })
  mkdirSync(workspace, { recursive: true })
  writeFileSync(join(globalDir, 'policy.json'), '{broken')
  const loaded = loadLayeredPolicies({
    workspaceDir: workspace,
    env: { XDG_CONFIG_HOME: configHome },
    homeDir: dir,
  })
  assert.equal(loaded.global.kind, 'malformed')
  const layers = policyLayersFromLoaded(loaded)
  assert.equal(resolvePolicyDecision({ tool: 'read', sessionID: 'ses-1', layers }).effect, 'deny')
})

test('loader: agent layer comes from the trusted dir and can only tighten', (t) => {
  const dir = tempWorkspace(t)
  const workspace = join(dir, 'project')
  const configHome = join(dir, 'cfg')
  const agentsDir = join(configHome, 'opencode', 'pantheon', 'agents')
  mkdirSync(agentsDir, { recursive: true })
  mkdirSync(workspace, { recursive: true })
  writeFileSync(
    join(agentsDir, 'brontes.json'),
    JSON.stringify({ version: 1, rules: [{ tool: 'bash', effect: 'deny' }] }),
  )
  const loaded = loadLayeredPolicies({
    workspaceDir: workspace,
    agent: 'brontes',
    env: { XDG_CONFIG_HOME: configHome },
    homeDir: dir,
  })
  const layers = policyLayersFromLoaded(loaded)
  assert.equal(
    resolvePolicyDecision({ tool: 'bash', sessionID: 's', agent: 'brontes', layers }).effect,
    'deny',
  )
})

// ---------------------------------------------------------------------------
// Atomic budget reservation
// ---------------------------------------------------------------------------

test('budget: tool-call cap is exact — reservations never overshoot', () => {
  const tracker = new PolicyBudgetTracker()
  const caps = {
    maxToolCallsPerSession: 3,
    costBudgetMicros: 1_000_000,
    costAskThresholds: [0.5, 0.8],
  }
  for (let i = 0; i < 3; i += 1) {
    assert.equal(tracker.reserve({ sessionID: 's1', caps }).ok, true)
  }
  const denied = tracker.reserve({ sessionID: 's1', caps })
  assert.equal(denied.ok, false)
  if (!denied.ok) assert.equal(denied.reason, 'tool-call-cap')
  // Other session has its own counter.
  assert.equal(tracker.reserve({ sessionID: 's2', caps }).ok, true)
})

test('budget: cost hard cap denies projections over budget', () => {
  const tracker = new PolicyBudgetTracker()
  const caps = {
    maxToolCallsPerSession: 100,
    costBudgetMicros: 1000,
    costAskThresholds: [0.5],
  }
  assert.equal(tracker.reserve({ sessionID: 's1', caps, estimatedCostMicros: 600 }).ok, true)
  const denied = tracker.reserve({ sessionID: 's1', caps, estimatedCostMicros: 401 })
  assert.equal(denied.ok, false)
  if (!denied.ok) assert.equal(denied.reason, 'cost-hard-cap')
  assert.equal(
    tracker.reserve({ sessionID: 's1', caps, estimatedCostMicros: 400 }).ok,
    true,
    'exactly at cap is allowed',
  )
})

test('budget: parallel interleave cannot overshoot the cap in-process', async () => {
  const tracker = new PolicyBudgetTracker()
  const caps = {
    maxToolCallsPerSession: 5,
    costBudgetMicros: 500,
    costAskThresholds: [],
  }
  const attempts = await Promise.all(
    Array.from({ length: 20 }, async () => {
      await Promise.resolve() // yield before reserving, like an async caller
      return tracker.reserve({ sessionID: 's1', caps, estimatedCostMicros: 100 })
    }),
  )
  const ok = attempts.filter((a) => a.ok)
  assert.equal(ok.length, 5, 'exactly cap-many reservations succeed, none overshoot')
  const snap = tracker.snapshot('s1')
  assert.equal(snap.costProjectedMicros, 500)
})

test('budget: soft thresholds notify once and never block', () => {
  const tracker = new PolicyBudgetTracker()
  const caps = {
    maxToolCallsPerSession: 100,
    costBudgetMicros: 1000,
    costAskThresholds: [0.5, 0.8],
  }
  const r1 = tracker.reserve({ sessionID: 's1', caps, estimatedCostMicros: 500 })
  assert.equal(r1.ok, true)
  if (r1.ok) assert.deepEqual(r1.notifyThresholds, [0.5])
  const r2 = tracker.reserve({ sessionID: 's1', caps, estimatedCostMicros: 300 })
  assert.equal(r2.ok, true)
  if (r2.ok) assert.deepEqual(r2.notifyThresholds, [0.8])
  const r3 = tracker.reserve({ sessionID: 's1', caps, estimatedCostMicros: 100 })
  assert.equal(r3.ok, true, 'soft cap is a notify decision, never a mid-task interrupt')
  if (r3.ok) assert.deepEqual(r3.notifyThresholds, [])
  assert.deepEqual(tracker.snapshot('s1').notifiedThresholds, [0.5, 0.8])
})

test('budget: settle replaces the estimate; release frees the reservation', () => {
  const tracker = new PolicyBudgetTracker()
  const caps = {
    maxToolCallsPerSession: 2,
    costBudgetMicros: 1000,
    costAskThresholds: [],
  }
  const r1 = tracker.reserve({ sessionID: 's1', caps, estimatedCostMicros: 900 })
  assert.equal(r1.ok, true)
  if (r1.ok) assert.equal(tracker.settle(r1.reservationId, 100), true)
  assert.equal(tracker.settle('unknown-id', 1), false)
  const snap = tracker.snapshot('s1')
  assert.equal(snap.costSettledMicros, 100)
  assert.equal(snap.costProjectedMicros, 100)
  const r2 = tracker.reserve({ sessionID: 's1', caps, estimatedCostMicros: 900 })
  assert.equal(r2.ok, true, 'settled-down estimate frees headroom')
  if (r2.ok) assert.equal(tracker.release(r2.reservationId), true)
  assert.equal(tracker.snapshot('s1').toolCallsReserved, 0)
  assert.equal(tracker.reserve({ sessionID: 's1', caps }).ok, true)
})

// ---------------------------------------------------------------------------
// Decision receipts in the PR13 store: Jev advisory != approval
// ---------------------------------------------------------------------------

test('receipts: persisted in the single PR13 store, hash-verified, canonical', (t) => {
  const { filePath, store } = tempStore(t)
  const gate = new PolicyGate({ store })
  const input = { b: 2, a: 1 }
  const receipt = gate.recordJevReceipt({
    sessionID: 'ses-1',
    decision: 'ask',
    provider: 'typesafe-jev',
    model: 'jev-1',
    input,
    verdict: 'rank:2',
    effect: 'ask',
    ts: 1_700_000_000_000,
  })
  assert.match(receipt.hash, /^[0-9a-f]{64}$/)
  assert.equal(receipt.inputHash, computeActionHash(input))
  assert.equal(receipt.inputHash, jevInputHash({ a: 1, b: 2 }), 'key order must not matter')
  assert.equal(receipt.version, 1)
  assert.equal(receipt.policyVersion, 1)

  const reloaded = new ApprovalCheckpointStore({ filePath })
  const listed = reloaded.listDecisions('ses-1')
  assert.equal(listed.length, 1)
  assert.equal(reloaded.verifyDecisionReceipt(listed[0] as never), true)
  assert.equal(existsSync(filePath), true)
})

test('receipts: a Jev receipt is NEVER an approval', (t) => {
  const { dir, filePath, store } = tempStore(t)
  const gate = new PolicyGate({ store })
  const input = { command: 'rm -rf build' }
  const receipt = gate.recordJevReceipt({
    sessionID: 'ses-1',
    decision: 'verify',
    input,
    verdict: 'allow',
    effect: 'allow',
  })
  // Not a checkpoint: no PR13 approval exists for this hash/session.
  assert.deepEqual(store.listCheckpoints(), [])
  assert.equal(store.findBySessionAndHash('ses-1', receipt.inputHash), undefined)
  assert.equal(store.getById(receipt.id), undefined)
  // The J1 approval check (distinct principal) still denies.
  assert.equal(hasApproval('ses-1', receipt.inputHash, 5000), false)
  void dir
  void filePath
})

test('receipts: tampering with a persisted receipt fails verification', (t) => {
  const { filePath, store } = tempStore(t)
  const gate = new PolicyGate({ store })
  gate.recordJevReceipt({
    sessionID: 'ses-1',
    decision: 'ask',
    input: { x: 1 },
    verdict: 'ask',
    effect: 'ask',
    ts: 1_700_000_000_000,
  })
  const raw = JSON.parse(readFileSync(filePath, 'utf8')) as {
    decisions: Array<Record<string, unknown>>
  }
  const tampered = raw.decisions[0]
  assert.ok(tampered)
  tampered.verdict = 'allow' // tamper: ask -> allow
  writeFileSync(filePath, JSON.stringify(raw))
  const reloaded = new ApprovalCheckpointStore({ filePath })
  const listed = reloaded.listDecisions('ses-1')
  assert.equal(listed.length, 1)
  assert.equal(reloaded.verifyDecisionReceipt(listed[0] as never), false)
})

test('receipts: unknown receipt version in the file is corrupt (fail-closed)', (t) => {
  const { filePath, store } = tempStore(t)
  const gate = new PolicyGate({ store })
  gate.recordJevReceipt({
    sessionID: 'ses-1',
    decision: 'ask',
    input: { x: 1 },
    verdict: 'ask',
    effect: 'ask',
  })
  const raw = JSON.parse(readFileSync(filePath, 'utf8')) as {
    decisions: Array<Record<string, unknown>>
  }
  const versioned = raw.decisions[0]
  assert.ok(versioned)
  versioned.version = 2
  writeFileSync(filePath, JSON.stringify(raw))
  const reloaded = new ApprovalCheckpointStore({ filePath })
  assert.throws(() => reloaded.listDecisions(), ApprovalCheckpointStoreCorruptError)
})

test('receipts: cross-session isolation and bounded retention', (t) => {
  const dir = tempWorkspace(t)
  const store = new ApprovalCheckpointStore({
    filePath: join(dir, 'approval-checkpoints.json'),
    maxDecisions: 3,
  })
  const gate = new PolicyGate({ store })
  for (let i = 0; i < 3; i += 1) {
    gate.recordJevReceipt({
      sessionID: 'ses-A',
      decision: 'ask',
      input: { i },
      verdict: 'ask',
      effect: 'ask',
      ts: 1_700_000_000_000 + i,
    })
  }
  gate.recordJevReceipt({
    sessionID: 'ses-B',
    decision: 'ask',
    input: { i: 99 },
    verdict: 'ask',
    effect: 'ask',
    ts: 1_700_000_001_000,
  })
  assert.equal(store.listDecisions().length, 3, 'global decision cap evicts oldest')
  assert.deepEqual(
    store.listDecisions('ses-B').map((r) => r.sessionID),
    ['ses-B'],
  )
  assert.equal(store.listDecisions('ses-A').length, 2)
})

test('store: pre-PR17 files without a decisions collection still load', (t) => {
  const { filePath, store } = tempStore(t)
  store.createPendingCheckpoint({
    sessionID: 'ses-1',
    actionHash: computeActionHash({ a: 1 }),
    now: 1_700_000_000_000,
  })
  const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>
  delete raw.decisions // simulate a PR13-era file
  writeFileSync(filePath, JSON.stringify(raw))
  const reloaded = new ApprovalCheckpointStore({ filePath })
  assert.equal(reloaded.listCheckpoints(1_700_000_000_000).length, 1)
  assert.deepEqual(reloaded.listDecisions(), [])
  // Appending a decision to a legacy file preserves its checkpoints.
  reloaded.appendDecisionReceipt({
    policyVersion: 1,
    decision: 'ask',
    inputHash: computeActionHash({ a: 1 }),
    verdict: 'ask',
    effect: 'ask',
    sessionID: 'ses-1',
    ts: 1_700_000_000_000,
  })
  const again = new ApprovalCheckpointStore({ filePath })
  assert.equal(again.listCheckpoints(1_700_000_000_000).length, 1)
  assert.equal(again.listDecisions().length, 1)
})

// ---------------------------------------------------------------------------
// Gate facade: grants persisted as audit receipts; budget bound by MIN caps
// ---------------------------------------------------------------------------

test('gate: an always grant is audited as a decision receipt in the store', (t) => {
  const { store } = tempStore(t)
  const gate = new PolicyGate({ store })
  gate.grantTool({ scope: 'always', tool: 'edit', sessionID: 'ses-1' })
  const receipts = store.listDecisions('ses-1')
  assert.equal(receipts.length, 1)
  assert.equal(receipts[0]?.kind, 'grant')
  assert.equal(store.verifyDecisionReceipt(receipts[0] as never), true)
})

test('gate: reservation honours the resolved MIN caps from layered policies', (t) => {
  const { store } = tempStore(t)
  const gate = new PolicyGate({
    store,
    layers: {
      global: layer({
        version: 1,
        rules: [{ tool: 'read', effect: 'allow' }],
        caps: { maxToolCallsPerSession: 10, costBudgetMicros: 10_000 },
      }),
      agent: layer({ version: 1, caps: { maxToolCallsPerSession: 1 } }),
    },
  })
  assert.equal(
    gate.reserveToolCall({ sessionID: 's1', tool: 'read', estimatedCostMicros: 0 }).ok,
    true,
  )
  assert.equal(
    gate.reserveToolCall({ sessionID: 's1', tool: 'read', estimatedCostMicros: 0 }).ok,
    false,
    'agent MIN cap of 1 binds',
  )
})

test('gate: policy deny blocks reservation before any budget is spent', (t) => {
  const { store } = tempStore(t)
  const gate = new PolicyGate({
    store,
    layers: {
      global: layer({ version: 1, rules: [{ tool: 'bash', effect: 'deny' }] }),
    },
  })
  const r = gate.reserveToolCall({ sessionID: 's1', tool: 'bash' })
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.reason, 'policy-deny')
  assert.equal(gate.budgetSnapshot('s1').toolCallsReserved, 0)
})

test('gate: once-grant converts ask exactly once at decide, then asks again', (t) => {
  const { store } = tempStore(t)
  const grants = new PolicyGrantStore()
  const gate = new PolicyGate({ store, grants })
  gate.grantTool({ scope: 'once', tool: 'bash', sessionID: 'ses-1' })
  const first = gate.decide({ tool: 'bash', sessionID: 'ses-1' })
  assert.equal(first.effect, 'allow')
  assert.ok(first.reason.includes('grant:once'), `reason was ${first.reason}`)
  assert.equal(
    gate.decide({ tool: 'bash', sessionID: 'ses-1' }).effect,
    'ask',
    'second identical decide must ask again — the once-grant was spent',
  )
  assert.equal(grants.list().length, 0)
  assert.deepEqual(
    grants.auditLog().map((a) => a.action),
    ['granted', 'consumed'],
  )
})

test('gate: reserveToolCall spends the once-grant at dispatch', (t) => {
  const { store } = tempStore(t)
  const gate = new PolicyGate({ store })
  gate.grantTool({ scope: 'once', tool: 'bash', sessionID: 'ses-1' })
  const reserved = gate.reserveToolCall({ sessionID: 'ses-1', tool: 'bash' })
  assert.equal(reserved.ok, true)
  assert.equal(
    gate.decide({ tool: 'bash', sessionID: 'ses-1' }).effect,
    'ask',
    'reserveToolCall dispatch already spent the once-grant',
  )
})

test('gate: session and always grants are not spent by decide (once preferred)', (t) => {
  const { store } = tempStore(t)
  const grants = new PolicyGrantStore()
  const gate = new PolicyGate({ store, grants })
  const sessionGrant = gate.grantTool({ scope: 'session', tool: 'bash', sessionID: 'ses-1' })
  gate.grantTool({ scope: 'always', tool: 'edit', sessionID: 'ses-1' })
  assert.equal(gate.decide({ tool: 'bash', sessionID: 'ses-1' }).effect, 'allow')
  assert.equal(gate.decide({ tool: 'bash', sessionID: 'ses-1' }).effect, 'allow')
  assert.equal(gate.decide({ tool: 'edit', sessionID: 'ses-2' }).effect, 'allow')
  assert.equal(gate.decide({ tool: 'edit', sessionID: 'ses-2' }).effect, 'allow')
  assert.equal(grants.list().length, 2, 'session/always grants survive dispatch')

  const once = gate.grantTool({ scope: 'once', tool: 'bash', sessionID: 'ses-1' })
  assert.equal(gate.decide({ tool: 'bash', sessionID: 'ses-1' }).effect, 'allow')
  assert.ok(
    grants.list().some((g) => g.id === sessionGrant.id),
    'session grant remains after the once-grant was preferred and spent',
  )
  assert.ok(!grants.list().some((g) => g.id === once.id))
  assert.equal(gate.decide({ tool: 'bash', sessionID: 'ses-1' }).effect, 'allow')
})

test('gate: hard-deny and kill-switch never spend a once-grant', (t) => {
  const { store } = tempStore(t)
  const gate = new PolicyGate({ store })
  gate.grantTool({ scope: 'once', tool: 'bash', sessionID: 'ses-1' })
  assert.equal(gate.decide({ tool: 'bash', sessionID: 'ses-1', hardDeny: true }).effect, 'deny')
  assert.equal(
    gate.decide({ tool: 'bash', sessionID: 'ses-1', autoPermissionsDisabled: true }).effect,
    'ask',
  )
  assert.equal(
    gate.decide({ tool: 'bash', sessionID: 'ses-1' }).effect,
    'allow',
    'once-grant still available after supremacy checks that did not convert',
  )
  assert.equal(gate.decide({ tool: 'bash', sessionID: 'ses-1' }).effect, 'ask')
})

test('grants: always scope requires a sessionID (origin session)', () => {
  const grants = new PolicyGrantStore()
  assert.throws(() => grants.grant({ scope: 'always', tool: 'bash' }), /requires a sessionID/)
  assert.throws(
    () => grants.grant({ scope: 'always', tool: 'bash', sessionID: '' }),
    /requires a sessionID/,
  )
  const gate = new PolicyGate()
  assert.throws(() => gate.grantTool({ scope: 'always', tool: 'bash' }), /requires a sessionID/)
})

// ---------------------------------------------------------------------------
// auto-permissions seam: policy tightens only; hard-deny/kill-switch supreme
// ---------------------------------------------------------------------------

test('seam: policy deny downgrades an auto-allowed safe dev command', () => {
  const event = { action: 'bash', resources: ['git status'], agent: 'brontes', effect: 'ask' }
  const result = evaluateAutoPermission(event, {
    cwd: '/workspace',
    policyEffect: 'deny',
    policyReason: 'policy-gate-deny',
  })
  assert.equal(result.decision, 'deny')
  assert.equal(event.effect, 'deny')
})

test('seam: policy ask holds an auto-allowed command at ask', () => {
  const event = { action: 'bash', resources: ['git status'], agent: 'brontes', effect: 'ask' }
  const result = evaluateAutoPermission(event, {
    cwd: '/workspace',
    policyEffect: 'ask',
    policyReason: 'policy-gate-ask',
  })
  assert.equal(result.decision, 'passthrough')
  assert.equal(event.effect, 'ask')
})

test('seam: policy deny beats a host allow, policy allow never beats a host deny', () => {
  const hostAllow = { action: 'read', resources: ['x.ts'], agent: 'brontes', effect: 'allow' }
  const r1 = evaluateAutoPermission(hostAllow, { cwd: '/w', policyEffect: 'deny' })
  assert.equal(r1.decision, 'deny')
  assert.equal(hostAllow.effect, 'deny')

  const hostDeny = { action: 'bash', resources: ['ls'], agent: 'brontes', effect: 'deny' }
  const r2 = evaluateAutoPermission(hostDeny, { cwd: '/w', policyEffect: 'allow' })
  assert.equal(r2.decision, 'preserve-deny')
  assert.equal(hostDeny.effect, 'deny')
})

test('seam: kill-switch is supreme — policy cannot act when auto-permissions is off', () => {
  const event = { action: 'bash', resources: ['ls'], agent: 'brontes', effect: 'ask' }
  const result = evaluateAutoPermission(event, {
    cwd: '/w',
    env: { PANTHEON_AUTO_PERMISSIONS: 'off' },
    policyEffect: 'deny',
  })
  assert.equal(result.decision, 'disabled')
  assert.equal(event.effect, 'ask', 'kill-switch leaves the host ask untouched')
})

test('seam: policy ask never weakens a hard deny (dangerous command)', () => {
  const event = {
    action: 'bash',
    resources: ['sudo rm -rf /var/log'],
    agent: 'brontes',
    effect: 'ask',
  }
  const result = evaluateAutoPermission(event, { cwd: '/w', policyEffect: 'ask' })
  assert.equal(result.decision, 'deny')
  assert.equal(event.effect, 'deny')
})

test('seam: without a policy effect the engine behaviour is unchanged', () => {
  const event = { action: 'bash', resources: ['git status'], agent: 'brontes', effect: 'ask' }
  const result = evaluateAutoPermission(event, { cwd: '/w' })
  assert.equal(result.decision, 'allow')
  assert.equal(event.effect, 'allow')
})
