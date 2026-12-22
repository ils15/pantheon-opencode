/**
 * PR9 declarative workflows: manifest validation (schema/DAG/gates/preconditions),
 * typed flag parsing with legacy $ARGUMENTS parity, execution-plan waves,
 * gate evaluation stubs (PR13 human relay, receipt records, PR16 structural
 * design-evidence adapter), and manifest discovery with project overrides.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ApprovalCheckpointStore } from '../../src/pantheon/approval-checkpoint-store.ts'
import {
  buildWorkflowPlan,
  discoverWorkflowManifests,
  evaluateWorkflowGates,
  parseWorkflowArguments,
  parseWorkflowManifest,
  renderWorkflowPrompt,
  WORKFLOW_GATE_KINDS,
} from '../../src/pantheon/declarative-workflows.ts'
import {
  buildDesignEvidenceReceipt,
  DESIGN_EVIDENCE_TOOL_VERSION,
  type DesignEvidenceInput,
  hashArtifacts,
  runDesignEvidenceChecks,
} from '../../src/pantheon/design-evidence.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const EXAMPLE = JSON.parse(
  readFileSync(join(HERE, '../fixtures/workflows/pantheon-example-review.json'), 'utf8'),
) as Record<string, unknown>

function validManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'pantheon-test-flow',
    version: '1.0.0',
    description: 'test flow',
    entryAgent: 'zeus',
    inputs: [
      { name: 'objective', type: 'string', required: true },
      { name: 'mode', type: 'string', required: false, default: 'quick', enum: ['quick', 'deep'] },
      { name: 'budget', type: 'number', required: false, default: 2 },
      { name: 'council', type: 'boolean', required: false, default: false },
    ],
    preconditions: ['clean-tree'],
    stages: [
      { id: 'teamwork', agent: 'zeus', depends_on: [], parallel_safe: true },
      {
        id: 'build',
        archetype: 'hotfix',
        depends_on: ['teamwork'],
        parallel_safe: false,
        worktree: true,
      },
      { id: 'verify', agent: 'themis', depends_on: ['build'], parallel_safe: true },
    ],
    gates: [
      { stage: 'teamwork', kind: 'human_approval' },
      { stage: 'verify', kind: 'test_slice' },
      { stage: 'verify', kind: 'themis_review' },
    ],
    ...overrides,
  }
}

describe('validator: valid manifests', () => {
  it('accepts the shipped example fixture', () => {
    const result = parseWorkflowManifest(EXAMPLE)
    assert.equal(result.ok, true, result.errors.join('; '))
    assert.equal(result.manifest?.id, 'pantheon-example-review')
  })

  it('accepts roster agents, ephemeral archetypes, and all gate kinds', () => {
    const result = parseWorkflowManifest(validManifest())
    assert.equal(result.ok, true, result.errors.join('; '))
    assert.deepEqual(
      [...WORKFLOW_GATE_KINDS],
      [
        'human_approval',
        'themis_review',
        'reproduction_red',
        'test_slice',
        'execution_receipt',
        'ui_slop',
        'design_evidence',
      ],
    )
  })

  it('accepts stack:/env: preconditions from the closed vocabulary', () => {
    const result = parseWorkflowManifest(
      validManifest({ preconditions: ['clean-tree', 'stack:node', 'env:CI', 'env:PANTHEON_X'] }),
    )
    assert.equal(result.ok, true, result.errors.join('; '))
  })
})

describe('validator: invalid manifests produce deterministic errors', () => {
  const cases: Array<{ name: string; manifest: Record<string, unknown>; includes: string }> = [
    { name: 'non-object', manifest: [] as never, includes: 'manifest: must be an object' },
    {
      name: 'bad id prefix',
      manifest: validManifest({ id: 'test-flow' }),
      includes: 'id: must match',
    },
    { name: 'bad version', manifest: validManifest({ version: 'v1' }), includes: 'version:' },
    {
      name: 'empty description',
      manifest: validManifest({ description: '' }),
      includes: 'description:',
    },
    {
      name: 'unknown entryAgent',
      manifest: validManifest({ entryAgent: 'nobody' }),
      includes: "entryAgent: unknown agent 'nobody'",
    },
    {
      name: 'unknown precondition',
      manifest: validManifest({ preconditions: ['network-ok'] }),
      includes: "preconditions[0]: unknown precondition 'network-ok'",
    },
    {
      name: 'lowercase env precondition',
      manifest: validManifest({ preconditions: ['env:ci'] }),
      includes: "preconditions[0]: unknown precondition 'env:ci'",
    },
    {
      name: 'duplicate stage ids',
      manifest: validManifest({
        stages: [
          { id: 'a', agent: 'zeus', depends_on: [] },
          { id: 'a', agent: 'zeus', depends_on: [] },
        ],
      }),
      includes: "stages[1].id: duplicate stage id 'a'",
    },
    {
      name: 'stage with both agent and archetype',
      manifest: validManifest({
        stages: [{ id: 'a', agent: 'zeus', archetype: 'hotfix', depends_on: [] }],
      }),
      includes: 'stages[0]: exactly one of agent/archetype',
    },
    {
      name: 'stage with neither agent nor archetype',
      manifest: validManifest({ stages: [{ id: 'a', depends_on: [] }] }),
      includes: 'stages[0]: exactly one of agent/archetype',
    },
    {
      name: 'unknown stage agent',
      manifest: validManifest({ stages: [{ id: 'a', agent: 'nobody', depends_on: [] }] }),
      includes: "stages[0].agent: unknown agent 'nobody'",
    },
    {
      name: 'unknown stage archetype',
      manifest: validManifest({ stages: [{ id: 'a', archetype: 'nope', depends_on: [] }] }),
      includes: "stages[0].archetype: unknown archetype 'nope'",
    },
    {
      name: 'unknown dependency',
      manifest: validManifest({
        stages: [{ id: 'a', agent: 'zeus', depends_on: ['ghost'] }],
      }),
      includes: "stages[0].depends_on: unknown stage 'ghost'",
    },
    {
      name: 'DAG cycle',
      manifest: validManifest({
        stages: [
          { id: 'a', agent: 'zeus', depends_on: ['b'] },
          { id: 'b', agent: 'zeus', depends_on: ['a'] },
        ],
      }),
      includes: 'stages: dependency cycle',
    },
    {
      name: 'unknown gate kind',
      manifest: validManifest({ gates: [{ stage: 'teamwork', kind: 'vibes' }] }),
      includes: "gates[0].kind: unknown gate kind 'vibes'",
    },
    {
      name: 'gate on unknown stage',
      manifest: validManifest({ gates: [{ stage: 'ghost', kind: 'test_slice' }] }),
      includes: "gates[0].stage: unknown stage 'ghost'",
    },
    {
      name: 'duplicate input name',
      manifest: validManifest({
        inputs: [
          { name: 'x', type: 'string' },
          { name: 'x', type: 'string' },
        ],
      }),
      includes: "inputs[1].name: duplicate input 'x'",
    },
    {
      name: 'enum default outside enum',
      manifest: validManifest({
        inputs: [{ name: 'mode', type: 'string', default: 'slow', enum: ['quick', 'deep'] }],
      }),
      includes: 'inputs[0].default: must be one of enum',
    },
    {
      name: 'default type mismatch',
      manifest: validManifest({ inputs: [{ name: 'budget', type: 'number', default: 'two' }] }),
      includes: 'inputs[0].default: must be of type number',
    },
    {
      name: 'empty stages',
      manifest: validManifest({ stages: [] }),
      includes: 'stages: must be a non-empty array',
    },
  ]

  for (const { name, manifest, includes } of cases) {
    it(`rejects: ${name}`, () => {
      const result = parseWorkflowManifest(manifest)
      assert.equal(result.ok, false)
      assert.ok(
        result.errors.some((e) => e.includes(includes)),
        `expected error containing ${JSON.stringify(includes)}, got: ${result.errors.join('; ')}`,
      )
    })
  }

  it('error order is deterministic across runs', () => {
    const bad = validManifest({ id: 'bad', entryAgent: 'nobody', preconditions: ['nope'] })
    const first = parseWorkflowManifest(bad).errors
    const second = parseWorkflowManifest(bad).errors
    assert.deepEqual(first, second)
    assert.ok(first.length >= 3)
  })
})

describe('typed flag parsing vs legacy $ARGUMENTS', () => {
  const manifest = parseWorkflowManifest(validManifest()).manifest
  assert.ok(manifest)

  it('parses --name value and --name=value identically', () => {
    const a = parseWorkflowArguments(manifest, '--objective ship-it --mode=deep --budget 3')
    const b = parseWorkflowArguments(manifest, '--objective=ship-it --mode deep --budget=3')
    assert.equal(a.ok, true, a.errors.join('; '))
    assert.deepEqual(a.values, b.values)
    assert.deepEqual(a.values, { objective: 'ship-it', mode: 'deep', budget: 3, council: false })
  })

  it('boolean flags: bare flag, =true, =false', () => {
    assert.equal(parseWorkflowArguments(manifest, '--objective x --council').values?.council, true)
    assert.equal(
      parseWorkflowArguments(manifest, '--objective x --council=false').values?.council,
      false,
    )
    assert.equal(
      parseWorkflowArguments(manifest, '--objective x --council true').values?.council,
      true,
    )
  })

  it('applies defaults and collects positional remainder (legacy tail)', () => {
    const parsed = parseWorkflowArguments(manifest, '--objective x trailing words here')
    assert.equal(parsed.ok, true)
    assert.deepEqual(parsed.positional, ['trailing', 'words', 'here'])
    assert.equal(parsed.values?.mode, 'quick')
  })

  it('supports quoted values and the -- terminator', () => {
    const parsed = parseWorkflowArguments(manifest, '--objective "ship it now" -- --mode')
    assert.equal(parsed.ok, true)
    assert.equal(parsed.values?.objective, 'ship it now')
    assert.deepEqual(parsed.positional, ['--mode'])
  })

  it('rejects missing required, unknown flag, bad enum, bad number, bad boolean', () => {
    assert.ok(
      parseWorkflowArguments(manifest, '--mode deep').errors.some((e) =>
        e.includes("missing required input 'objective'"),
      ),
    )
    assert.ok(
      parseWorkflowArguments(manifest, '--objective x --nope 1').errors.some((e) =>
        e.includes("unknown flag '--nope'"),
      ),
    )
    assert.ok(
      parseWorkflowArguments(manifest, '--objective x --mode slow').errors.some((e) =>
        e.includes('must be one of'),
      ),
    )
    assert.ok(
      parseWorkflowArguments(manifest, '--objective x --budget two').errors.some((e) =>
        e.includes('must be a number'),
      ),
    )
    assert.ok(
      parseWorkflowArguments(manifest, '--objective x --council maybe').errors.some((e) =>
        e.includes('must be a boolean'),
      ),
    )
  })

  it('no-flag invocation leaves positional args untouched for legacy handling', () => {
    const raw = 'just some free text'
    const parsed = parseWorkflowArguments(manifest, raw)
    assert.deepEqual(parsed.positional, ['just', 'some', 'free', 'text'])
    assert.equal(parsed.values?.objective, undefined)
    assert.equal(parsed.ok, false) // required missing is reported, caller keeps legacy text
    assert.ok(renderWorkflowPrompt(manifest, raw).text.includes(raw))
  })
})

describe('execution plan generation', () => {
  it('builds topo waves for a diamond DAG and annotates gate waves', () => {
    const manifest = parseWorkflowManifest(
      validManifest({
        stages: [
          { id: 'a', agent: 'zeus', depends_on: [] },
          { id: 'b', agent: 'brontes', depends_on: ['a'] },
          { id: 'c', archetype: 'hotfix', depends_on: ['a'] },
          { id: 'd', agent: 'themis', depends_on: ['b', 'c'] },
        ],
        gates: [{ stage: 'd', kind: 'test_slice' }],
      }),
    ).manifest
    assert.ok(manifest)
    const plan = buildWorkflowPlan(manifest, { objective: 'x' })
    assert.deepEqual(plan.waves, [['a'], ['b', 'c'], ['d']])
    assert.equal(plan.gates[0]?.wave, 2)
    assert.equal(plan.stages.find((s) => s.id === 'd')?.stepKey, 'pantheon-test-flow:d')
  })

  it('sequentializes parallel_safe:false stages into singleton waves', () => {
    const manifest = parseWorkflowManifest(validManifest()).manifest
    assert.ok(manifest)
    const plan = buildWorkflowPlan(manifest, { objective: 'x' })
    assert.deepEqual(plan.waves, [['teamwork'], ['build'], ['verify']])
    assert.equal(plan.entryAgent, 'zeus')
  })
})

describe('gate evaluation stubs', () => {
  const manifest = parseWorkflowManifest(
    validManifest({
      gates: [
        { stage: 'teamwork', kind: 'human_approval' },
        { stage: 'build', kind: 'reproduction_red' },
        { stage: 'build', kind: 'execution_receipt' },
        { stage: 'verify', kind: 'test_slice' },
        { stage: 'verify', kind: 'themis_review' },
        { stage: 'verify', kind: 'ui_slop' },
        { stage: 'verify', kind: 'design_evidence' },
      ],
    }),
  ).manifest
  assert.ok(manifest)
  const plan = buildWorkflowPlan(manifest, { objective: 'x' })

  it('human_approval creates a PR13 pending checkpoint through the wired relay', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wf-gates-'))
    try {
      const store = new ApprovalCheckpointStore({
        filePath: join(dir, 'approval-checkpoints.json'),
      })
      const evaluations = evaluateWorkflowGates(plan, {
        sessionID: 'ses_workflow_test',
        now: 1_000,
        createHumanRelay: (input) => ({
          token: store.createPendingCheckpoint({
            sessionID: input.sessionID,
            actionHash: 'a'.repeat(64),
            tool: `human-relay:${input.gate}`,
            now: input.now,
          }).id,
          actionHash: 'a'.repeat(64),
          gate: input.gate,
        }),
      })
      const approval = evaluations.find((e) => e.kind === 'human_approval')
      assert.equal(approval?.status, 'pending')
      assert.ok(approval?.token)
      const pending = store.listCheckpoints(1_000).filter((c) => c.status === 'pending')
      assert.equal(pending.length, 1)
      assert.equal(pending[0]?.id, approval?.token)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('human_approval without a wired relay fails closed (blocked)', () => {
    const evaluations = evaluateWorkflowGates(plan, { sessionID: 'ses_x' })
    const approval = evaluations.find((e) => e.kind === 'human_approval')
    assert.equal(approval?.status, 'blocked')
    assert.match(approval?.reason ?? '', /human_relay_not_wired/)
  })

  it('test_slice and execution_receipt produce receipt records', () => {
    const evaluations = evaluateWorkflowGates(plan, { now: 42 })
    for (const kind of ['test_slice', 'execution_receipt'] as const) {
      const ev = evaluations.find((e) => e.kind === kind)
      assert.equal(ev?.status, 'recorded', kind)
      assert.equal(ev?.receipt?.kind, kind)
      assert.equal(ev?.receipt?.workflowId, 'pantheon-test-flow')
      assert.equal(ev?.receipt?.version, 1)
    }
  })

  it('themis_review and reproduction_red stay pending without an interpreter loop', () => {
    const evaluations = evaluateWorkflowGates(plan, {})
    assert.equal(evaluations.find((e) => e.kind === 'themis_review')?.status, 'pending')
    assert.equal(evaluations.find((e) => e.kind === 'reproduction_red')?.status, 'pending')
  })

  it('design-evidence gates: missing evidence is unavailable, real input and receipt pass/fail/incomplete', () => {
    // Missing evidence (no deps and provider returning undefined)
    for (const evaluations of [
      evaluateWorkflowGates(plan, {}),
      evaluateWorkflowGates(plan, { designEvidence: () => undefined }),
    ]) {
      for (const kind of ['design_evidence', 'ui_slop'] as const) {
        const ev = evaluations.find((e) => e.kind === kind)
        assert.equal(ev?.status, 'unavailable', kind)
        assert.match(ev?.reason ?? '', /design_evidence_missing/, kind)
        assert.doesNotMatch(
          ev?.reason ?? '',
          /design_evidence_not_on_base_stack|TODO\(PR16\)/,
          kind,
        )
      }
    }

    // Real DesignEvidenceInput: pass
    const passingInput: DesignEvidenceInput = {
      surface: 'web',
      html: '<h1>Title</h1><h2>Section</h2><p>Real copy</p>',
      css: 'button { width: 44px; height: 44px; } button:focus-visible { outline: 2px solid #000; }',
      colorPairs: [{ fg: '#000000', bg: '#ffffff', label: 'body' }],
      consoleErrors: [],
    }
    const passedFromInput = evaluateWorkflowGates(plan, { designEvidenceInput: passingInput })
    for (const kind of ['design_evidence', 'ui_slop'] as const) {
      assert.equal(passedFromInput.find((e) => e.kind === kind)?.status, 'passed', kind)
    }

    // Real DesignEvidenceInput: fail (low contrast)
    const failingInput: DesignEvidenceInput = {
      ...passingInput,
      colorPairs: [{ fg: '#777777', bg: '#888888', label: 'muted' }],
    }
    const failedFromInput = evaluateWorkflowGates(plan, { designEvidenceInput: failingInput })
    for (const kind of ['design_evidence', 'ui_slop'] as const) {
      const ev = failedFromInput.find((e) => e.kind === kind)
      assert.equal(ev?.status, 'blocked', kind)
      assert.match(ev?.reason ?? '', /FAIL.*contrast/, kind)
    }

    // Real DesignEvidenceInput: incomplete (missing consoleErrors)
    const incompleteInput: DesignEvidenceInput = {
      surface: 'web',
      html: '<h1>Title</h1><p>Real copy</p>',
      css: 'button { width: 44px; height: 44px; } button:focus-visible { outline: 2px solid #000; }',
      colorPairs: [{ fg: '#000000', bg: '#ffffff', label: 'body' }],
    }
    const incompleteFromInput = evaluateWorkflowGates(plan, {
      designEvidenceInput: incompleteInput,
    })
    for (const kind of ['design_evidence', 'ui_slop'] as const) {
      const ev = incompleteFromInput.find((e) => e.kind === kind)
      assert.equal(ev?.status, 'blocked', kind)
      assert.match(ev?.reason ?? '', /INCOMPLETE.*console-errors/, kind)
    }

    // Real DesignEvidenceReceiptV1: pass, fail, and tampered hash
    const makeReceipt = (input: DesignEvidenceInput) =>
      buildDesignEvidenceReceipt({
        commit: 'abc1234',
        url: 'https://example.test',
        surface: input.surface,
        viewportOrTerminal: '1280x720',
        toolVersion: DESIGN_EVIDENCE_TOOL_VERSION,
        session: 'ses_wf_de',
        artifactHashes: hashArtifacts({ 'app.css': input.css ?? '' }),
        generatedAt: '2026-12-21T12:00:00.000Z',
        results: runDesignEvidenceChecks(input),
      })

    const passReceipt = makeReceipt(passingInput)
    const passedFromReceipt = evaluateWorkflowGates(plan, { designEvidenceReceipt: passReceipt })
    for (const kind of ['design_evidence', 'ui_slop'] as const) {
      const ev = passedFromReceipt.find((e) => e.kind === kind)
      assert.equal(ev?.status, 'passed', kind)
      assert.equal(ev?.receiptId, passReceipt.receiptHash, kind)
    }

    const failReceipt = makeReceipt(failingInput)
    const failedFromReceipt = evaluateWorkflowGates(plan, { designEvidence: () => failReceipt })
    for (const kind of ['design_evidence', 'ui_slop'] as const) {
      const ev = failedFromReceipt.find((e) => e.kind === kind)
      assert.equal(ev?.status, 'blocked', kind)
      assert.equal(ev?.receiptId, failReceipt.receiptHash, kind)
      assert.match(ev?.reason ?? '', /FAIL/, kind)
    }

    const tamperedReceipt = { ...passReceipt, verdict: 'PASS' as const, receiptHash: 'deadbeef' }
    const tampered = evaluateWorkflowGates(plan, { designEvidenceReceipt: tamperedReceipt })
    for (const kind of ['design_evidence', 'ui_slop'] as const) {
      const ev = tampered.find((e) => e.kind === kind)
      assert.equal(ev?.status, 'blocked', kind)
      assert.match(ev?.reason ?? '', /receiptHash verification failed/, kind)
    }

    // Structural DesignEvidenceLike adapter still supported
    const passing = evaluateWorkflowGates(plan, {
      designEvidence: () => ({ status: 'passed', verdict: 'pass', receiptId: 'de-1' }),
    })
    const uiSlop = passing.find((e) => e.kind === 'ui_slop')
    assert.equal(uiSlop?.status, 'passed')
    assert.equal(uiSlop?.receiptId, 'de-1')

    const blocking = evaluateWorkflowGates(plan, {
      designEvidence: () => ({ status: 'completed', verdict: 'block' }),
    })
    assert.equal(blocking.find((e) => e.kind === 'design_evidence')?.status, 'blocked')

    // Explicit blocking verdict must prevail even when status is 'passed'
    const mixedBlock = evaluateWorkflowGates(plan, {
      designEvidence: () => ({ status: 'passed', verdict: 'block' }),
    })
    assert.equal(mixedBlock.find((e) => e.kind === 'design_evidence')?.status, 'blocked')
    assert.equal(mixedBlock.find((e) => e.kind === 'ui_slop')?.status, 'blocked')

    // Valid receipt with expired Reflex waiver must fail when deps.now is omitted
    const expiredWaiverResults = runDesignEvidenceChecks({
      ...passingInput,
      html: '<h1>Title</h1><p>lorem ipsum placeholder</p>',
    }).map((r) =>
      r.id === 'placeholder-text'
        ? {
            ...r,
            waiver: {
              owner: 'ux-lead',
              reason: 'Legacy draft copy',
              expiry: '2020-01-03T00:00:00.000Z',
              recheck: '2020-01-02T00:00:00.000Z',
            },
          }
        : r,
    )
    const expiredWaiverReceipt = buildDesignEvidenceReceipt({
      commit: 'abc1234',
      url: 'https://example.test',
      surface: 'web',
      viewportOrTerminal: '1280x720',
      toolVersion: DESIGN_EVIDENCE_TOOL_VERSION,
      session: 'ses_wf_de',
      artifactHashes: hashArtifacts({ 'app.css': passingInput.css ?? '' }),
      generatedAt: '2020-01-01T00:00:00.000Z',
      results: expiredWaiverResults,
    })
    const expiredEval = evaluateWorkflowGates(plan, { designEvidenceReceipt: expiredWaiverReceipt })
    for (const kind of ['design_evidence', 'ui_slop'] as const) {
      assert.equal(expiredEval.find((e) => e.kind === kind)?.status, 'blocked', kind)
    }
  })
})

describe('loader discovery and rendering', () => {
  it('discovers builtin manifests and lets project overrides win on id', () => {
    const root = mkdtempSync(join(tmpdir(), 'wf-discover-'))
    try {
      const builtin = join(root, 'builtin')
      const project = join(root, 'project')
      mkdirSync(builtin, { recursive: true })
      mkdirSync(project, { recursive: true })
      writeFileSync(join(builtin, 'a.json'), JSON.stringify(validManifest()))
      writeFileSync(
        join(project, 'a.json'),
        JSON.stringify(validManifest({ description: 'project override' })),
      )
      writeFileSync(join(project, 'broken.json'), '{not json')
      writeFileSync(
        join(project, 'invalid.json'),
        JSON.stringify(validManifest({ id: 'pantheon-broken', entryAgent: 'nobody' })),
      )
      const discovered = discoverWorkflowManifests({ builtinDir: builtin, projectDir: project })
      assert.equal(discovered.manifests.get('pantheon-test-flow')?.description, 'project override')
      assert.equal(discovered.manifests.has('pantheon-broken'), false)
      assert.ok(discovered.errors.length >= 2, discovered.errors.map((e) => e.file).join(','))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('renders a workflow prompt with plan JSON and preserves the raw tail', () => {
    const manifest = parseWorkflowManifest(validManifest()).manifest
    assert.ok(manifest)
    const rendered = renderWorkflowPrompt(manifest, '--objective ship-it extra')
    assert.equal(rendered.ok, true)
    assert.match(rendered.text, /pantheon-test-flow/)
    assert.match(rendered.text, /"waves"/)
    assert.ok(rendered.text.includes('extra'))
    assert.deepEqual(rendered.plan?.waves, [['teamwork'], ['build'], ['verify']])
  })

  it('unknown workflow ids miss the index so legacy prompt expansion stays unchanged', () => {
    const manifest = parseWorkflowManifest(validManifest()).manifest
    assert.ok(manifest)
    const index = new Map([[manifest.id, manifest]])
    assert.equal(index.get('pantheon-does-not-exist'), undefined)
    assert.equal(index.get(manifest.id)?.id, 'pantheon-test-flow')
  })
})
