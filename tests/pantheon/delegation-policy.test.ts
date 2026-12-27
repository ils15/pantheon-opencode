import { strict as assert } from 'node:assert'
import {
  createReviewCycle,
  evaluateV2Delegation,
  isBoundedTask,
  selectDelegationWorkflow,
  V2SubagentOriginRegistry,
} from '../../src/pantheon/delegation-policy.ts'

const agents = ['zeus', 'athena', 'apollo', 'brontes', 'aphrodite', 'demeter', 'themis', 'iris']

function event(sessionID: string, target: string, callerAgent?: string) {
  return {
    sessionID,
    action: 'subagent',
    resources: [target],
    source: { type: 'tool', messageID: 'message-1', id: 'call-1' },
    ...(callerAgent ? { agent: callerAgent } : {}),
  }
}

function resourcesEvent(sessionID: string, resources: unknown[], callerAgent?: string) {
  return { sessionID, resources, ...(callerAgent ? { agent: callerAgent } : {}) }
}

function session(id: string, agent: string, parentID?: string) {
  return { id, agent, ...(parentID ? { parentID } : {}) }
}

function origin(sessionID: string, caller: string, target: string) {
  return { sessionID, messageID: 'message-1', callID: 'call-1', caller, target }
}

const cases: Array<{ caller: string; target: string; allowed: boolean }> = [
  ...agents.map((target) => ({ caller: 'zeus', target, allowed: true })),
  { caller: 'athena', target: 'apollo', allowed: true },
  { caller: 'brontes', target: 'apollo', allowed: true },
  ...agents
    .filter((target) => target !== 'apollo')
    .flatMap((target) => [
      { caller: 'athena', target, allowed: false },
      { caller: 'brontes', target, allowed: false },
    ]),
  ...agents
    .filter((caller) => !['zeus', 'athena', 'brontes'].includes(caller))
    .flatMap((caller) => agents.map((target) => ({ caller, target, allowed: false }))),
]

for (const { caller, target, allowed } of cases) {
  const expected = allowed ? 'allow' : 'deny'
  assert.equal(
    evaluateV2Delegation(
      event('root', target),
      session('root', caller),
      undefined,
      origin('root', caller, target),
    ),
    expected,
    `${caller} → ${target}`,
  )
}

assert.equal(
  evaluateV2Delegation(
    event('child', 'apollo'),
    session('child', 'zeus', 'root'),
    undefined,
    origin('child', 'zeus', 'apollo'),
  ),
  'deny',
  'a Pantheon child session cannot delegate even when the matrix edge is otherwise allowed',
)
assert.equal(
  evaluateV2Delegation(
    event('root', 'apollo'),
    session('root', 'zeus'),
    undefined,
    origin('root', 'zeus', 'apollo'),
  ),
  'allow',
  'a root session (no parentID) may delegate according to the matrix',
)
assert.equal(
  evaluateV2Delegation(
    event('root', 'apollo'),
    { id: 'root', parentID: '' },
    undefined,
    origin('root', 'zeus', 'apollo'),
  ),
  'deny',
  'a present but empty parentID is malformed and cannot prove a root session',
)
assert.equal(
  evaluateV2Delegation(
    event('root', 'apollo'),
    undefined,
    undefined,
    origin('root', 'zeus', 'apollo'),
  ),
  'deny',
  'missing session denies',
)
assert.equal(
  evaluateV2Delegation(
    event('root', 'apollo', 'brontes'),
    session('root', 'athena'),
    undefined,
    origin('root', 'athena', 'apollo'),
  ),
  'deny',
  'event identity cannot forge the authoritative session agent',
)
assert.equal(
  evaluateV2Delegation(
    event('other', 'apollo'),
    session('root', 'zeus'),
    undefined,
    origin('root', 'zeus', 'apollo'),
  ),
  'deny',
  'session id mismatch denies',
)
assert.equal(
  evaluateV2Delegation(
    event('root', 'apollo'),
    session('root', 'custom-agent'),
    undefined,
    origin('root', 'custom-agent', 'apollo'),
  ),
  'deny',
  'a caller outside the roster is denied when nobody vouches for it',
)
for (const [target, expected] of [
  ['apollo', 'allow'],
  ['brontes', 'deny'],
] as const) {
  assert.equal(
    evaluateV2Delegation(
      event('root', target),
      session('root', 'plan'),
      undefined,
      origin('root', 'plan', target),
      { outsideCallerMayStart: (name) => name === 'apollo' },
    ),
    expected,
    'a caller outside the roster gets what outside-caller.ts answers',
  )
}
assert.equal(
  evaluateV2Delegation(
    event('child', 'apollo'),
    session('child', 'build', 'root'),
    undefined,
    origin('child', 'build', 'apollo'),
    { outsideCallerMayStart: () => true },
  ),
  'deny',
  'a child session never delegates, whoever runs it',
)
assert.equal(
  evaluateV2Delegation(
    event('root', 'brontes'),
    session('root', 'athena'),
    undefined,
    origin('root', 'athena', 'brontes'),
    { outsideCallerMayStart: () => true },
  ),
  'deny',
  'a specialist gains nothing from the rule for outside callers',
)
assert.equal(
  evaluateV2Delegation({ sessionID: 'root', resources: [] }, session('root', 'zeus')),
  'deny',
  'missing target is invalid',
)
assert.equal(
  evaluateV2Delegation(
    { action: 'todowrite', sessionID: 'root', resources: [] },
    session('root', 'zeus'),
  ),
  'passthrough',
  'non-delegation actions with empty resources pass through to host/auto-permissions',
)
assert.equal(
  evaluateV2Delegation(
    { action: 'execute', sessionID: 'root', resources: [] },
    session('root', 'zeus'),
  ),
  'passthrough',
  'Code Mode execute with empty resources passes through delegation policy',
)
assert.equal(
  evaluateV2Delegation(
    { action: 'subagent', sessionID: 'root', resources: [] },
    session('root', 'zeus'),
  ),
  'deny',
  'subagent delegation with empty resources still denies',
)
assert.equal(
  evaluateV2Delegation({ sessionID: 'root', resources: [42] }, session('root', 'zeus')),
  'deny',
  'non-string target is invalid',
)
assert.equal(
  evaluateV2Delegation(event('root', 'explore'), session('root', 'build')),
  'passthrough',
  'native-to-native permission remains owned by the host',
)
assert.equal(
  evaluateV2Delegation(event('root', 'explore'), undefined),
  'passthrough',
  'native targets preserve host policy without requiring Pantheon identity',
)
assert.equal(
  evaluateV2Delegation(event('root', 'explore', 'zeus'), session('root', 'zeus')),
  'deny',
  'a Pantheon caller cannot reach a host built-in target (general/explore)',
)
assert.equal(
  evaluateV2Delegation(event('root', 'general', 'brontes'), session('root', 'brontes')),
  'deny',
  'every Pantheon caller is bound to the roster, not just zeus',
)
assert.equal(
  evaluateV2Delegation(event('root', 'explore', 'build'), session('root', 'build')),
  'passthrough',
  'a non-Pantheon caller keeps host-owned native delegation',
)
assert.equal(
  evaluateV2Delegation(
    { action: 'read', sessionID: 'root', resources: ['src/index.ts'], agent: 'zeus' },
    session('root', 'zeus'),
  ),
  'passthrough',
  'a non-delegation action never trips the roster closure',
)
assert.equal(
  evaluateV2Delegation(
    resourcesEvent('root', ['explore', 'demeter']),
    session('root', 'athena'),
    undefined,
    origin('root', 'athena', 'demeter'),
  ),
  'deny',
  'native-first mixed resources cannot bypass Pantheon enforcement',
)
assert.equal(
  evaluateV2Delegation(resourcesEvent('root', ['apollo', 'explore']), session('root', 'athena')),
  'deny',
  'mixed resources do not match a single native subagent dispatch',
)
assert.equal(
  evaluateV2Delegation(resourcesEvent('root', ['demeter', 'explore']), session('root', 'athena')),
  'deny',
  'mixed resources are denied when their Pantheon target is not allowed',
)
assert.equal(
  evaluateV2Delegation(resourcesEvent('root', ['apollo', 'brontes']), session('root', 'zeus')),
  'deny',
  'multiple Pantheon targets do not match a single native subagent dispatch',
)
assert.equal(
  evaluateV2Delegation(resourcesEvent('root', ['apollo', 'brontes']), session('root', 'athena')),
  'deny',
  'a partially allowed multi-Pantheon request is denied',
)
assert.equal(
  evaluateV2Delegation(resourcesEvent('root', [{ target: 'apollo' }]), session('root', 'athena')),
  'deny',
  'host resource entries carrying an explicit target are enforced',
)
assert.equal(
  evaluateV2Delegation(resourcesEvent('root', ['explore', null]), session('root', 'zeus')),
  'deny',
  'unknown resource entries fail closed',
)
assert.equal(
  evaluateV2Delegation(event('root', 'apollo'), session('root', 'zeus'), 'deny'),
  'preserve-deny',
  'an explicit host deny is final',
)

const askPermissionEvent = { ...event('root', 'apollo', 'zeus'), effect: 'ask' }
assert.equal(
  evaluateV2Delegation(
    askPermissionEvent,
    session('root', 'zeus'),
    'ask',
    origin('root', 'zeus', 'apollo'),
  ),
  'allow',
  'a matrix-allowed request does not turn an existing host ask into a grant',
)
assert.equal(askPermissionEvent.effect, 'ask', 'Pantheon leaves the host ask effect unchanged')

let bodyRuns = 0
const decision = evaluateV2Delegation(
  event('root', 'demeter'),
  session('root', 'athena'),
  undefined,
  origin('root', 'athena', 'demeter'),
)
if (decision !== 'allow' && decision !== 'passthrough') bodyRuns += 0
else bodyRuns += 1
assert.equal(bodyRuns, 0, 'a denied delegation never runs its body')

const registry = new V2SubagentOriginRegistry()
const captured = registry.capture(
  {
    tool: 'subagent',
    sessionID: 'root',
    messageID: 'message-1',
    id: 'call-1',
    agent: 'Zeus',
    input: { agent: 'Apollo' },
  },
  100,
)
assert.deepEqual(captured, origin('root', 'zeus', 'apollo'))
const correlatedEvent = event('root', 'apollo', 'zeus')
assert.deepEqual(registry.consume(correlatedEvent, 101), captured)
assert.equal(
  registry.consume(correlatedEvent, 102),
  undefined,
  'an origin can be consumed only once',
)

registry.capture(
  {
    tool: 'subagent',
    sessionID: 'root',
    messageID: 'message-2',
    id: 'call-2',
    agent: 'zeus',
    input: { agent: 'apollo' },
  },
  100,
)
assert.equal(
  registry.consume(
    {
      ...event('root', 'apollo', 'zeus'),
      source: { type: 'tool', messageID: 'forged', id: 'call-2' },
    },
    101,
  ),
  undefined,
  'caller-supplied source cannot consume a different host tool event',
)

registry.capture(
  {
    tool: 'subagent',
    sessionID: 'root',
    messageID: 'message-3',
    id: 'call-3',
    agent: 'zeus',
    input: { agent: 'apollo' },
  },
  100,
)
assert.equal(
  registry.consume(
    {
      ...event('root', 'apollo', 'zeus'),
      source: { type: 'tool', messageID: 'message-3', id: 'call-3' },
    },
    60_101,
  ),
  undefined,
  'expired host tool origins are rejected',
)

const noOriginDecision = evaluateV2Delegation(
  event('root', 'apollo', 'zeus'),
  session('root', 'zeus'),
)
assert.equal(noOriginDecision, 'deny', 'a Pantheon target requires a matched host tool event')

const forgedActionDecision = evaluateV2Delegation(
  { ...event('root', 'apollo', 'zeus'), action: 'shell' },
  session('root', 'zeus'),
  undefined,
  origin('root', 'zeus', 'apollo'),
)
assert.equal(forgedActionDecision, 'deny', 'only native subagent permission can enter the matrix')

const mismatchedTargetDecision = evaluateV2Delegation(
  event('root', 'apollo', 'zeus'),
  session('root', 'zeus'),
  undefined,
  origin('root', 'zeus', 'demeter'),
)
assert.equal(mismatchedTargetDecision, 'deny', 'permission target must match the host tool input')

const mismatchedSourceDecision = evaluateV2Delegation(
  {
    ...event('root', 'apollo', 'zeus'),
    source: { type: 'tool', messageID: 'message-forged', id: 'call-forged' },
  },
  session('root', 'zeus'),
  undefined,
  origin('root', 'zeus', 'apollo'),
)
assert.equal(
  mismatchedSourceDecision,
  'deny',
  'permission source must match the captured tool call',
)

assert.equal(
  registry.capture({
    tool: 'read',
    sessionID: 'root',
    messageID: 'message-4',
    id: 'call-4',
    agent: 'zeus',
    input: { agent: 'apollo' },
  }),
  undefined,
  'only the host subagent tool can produce a delegation origin',
)
assert.equal(
  registry.capture({
    tool: 'subagent',
    sessionID: 'root',
    messageID: 'message-5',
    id: 'call-5',
    agent: 'zeus',
    input: { agent: 'explore' },
  }),
  undefined,
  'native target calls do not enter the Pantheon origin registry',
)

registry.capture(
  {
    tool: 'subagent',
    sessionID: 'root',
    messageID: 'message-6',
    id: 'call-6',
    agent: 'zeus',
    input: { agent: 'apollo' },
  },
  100,
)
registry.forget({
  tool: 'subagent',
  sessionID: 'root',
  messageID: 'message-6',
  id: 'call-6',
})
assert.equal(
  registry.consume({
    ...event('root', 'apollo', 'zeus'),
    source: { type: 'tool', messageID: 'message-6', id: 'call-6' },
  }),
  undefined,
  'execute.after clears a captured origin when permission.evaluate did not consume it',
)

const boundedRegistry = new V2SubagentOriginRegistry()
for (let index = 0; index < 256; index += 1) {
  assert.ok(
    boundedRegistry.capture({
      tool: 'subagent',
      sessionID: 'capacity-root',
      messageID: `capacity-message-${index}`,
      id: `capacity-call-${index}`,
      agent: 'zeus',
      input: { agent: 'apollo' },
    }),
    `origin ${index} fits within the registry capacity`,
  )
}
assert.equal(
  boundedRegistry.capture({
    tool: 'subagent',
    sessionID: 'capacity-root',
    messageID: 'capacity-message-overflow',
    id: 'capacity-call-overflow',
    agent: 'zeus',
    input: { agent: 'apollo' },
  }),
  undefined,
  'the origin registry refuses entries beyond its bounded capacity',
)

// Fast-path-execution default workflow & @themis review cycle tests
assert.equal(isBoundedTask({ touchedFilesCount: 1 }), true)
assert.equal(isBoundedTask({ touchedFilesCount: 2, estimatedDiffLines: 50, risk: 'low' }), true)
assert.equal(isBoundedTask({ touchedFilesCount: 3 }), false)
assert.equal(isBoundedTask({ touchedFilesCount: 1, estimatedDiffLines: 51 }), false)
assert.equal(isBoundedTask({ touchedFilesCount: 1, hasSchemaMigration: true }), false)
assert.equal(isBoundedTask({ touchedFilesCount: 1, hasAuthOrSecurityChange: true }), false)
assert.equal(isBoundedTask({ touchedFilesCount: 1, hasBreakingApiChange: true }), false)
assert.equal(isBoundedTask({ touchedFilesCount: 1, explicitPlanRequested: true }), false)
assert.equal(isBoundedTask({ touchedFilesCount: 1, ambiguous: true }), false)
assert.equal(isBoundedTask({ touchedFilesCount: -1 }), false)

const fastPath = selectDelegationWorkflow({
  touchedFilesCount: 2,
  estimatedDiffLines: 30,
  requiredSkills: ['tdd-with-agents'],
})
assert.equal(fastPath.workflow, 'fast-path')
assert.equal(fastPath.defaultSkill, 'agent-coordination')
assert.equal(fastPath.preferSkillOverPersona, true)
assert.equal(fastPath.skipAthenaPlanning, true)
assert.equal(fastPath.skipCouncil, true)
assert.equal(fastPath.reviewCycle.reviewer, 'themis')
assert.equal(fastPath.reviewCycle.mode, 'inline-self-check')
assert.match(fastPath.reason, /tdd-with-agents/)

const fastPathWithReviewCycle = selectDelegationWorkflow({
  touchedFilesCount: 1,
  requiresReview: true,
})
assert.equal(fastPathWithReviewCycle.workflow, 'fast-path')
assert.equal(fastPathWithReviewCycle.reviewCycle.mode, 'cycle')
assert.equal(fastPathWithReviewCycle.reviewCycle.maxIterations, 2)
assert.deepEqual(fastPathWithReviewCycle.reviewCycle.steps, [
  'implement',
  'themis-review',
  'remediate-findings',
  'themis-reverify',
])

const deepTrack = selectDelegationWorkflow({
  touchedFilesCount: 4,
  risk: 'high',
})
assert.equal(deepTrack.workflow, 'deep-track')
assert.equal(deepTrack.defaultSkill, 'spec-driven-development')
assert.equal(deepTrack.preferSkillOverPersona, true)
assert.equal(deepTrack.skipAthenaPlanning, true, 'Athena planning is explicit-request only')
assert.equal(deepTrack.reviewCycle.mode, 'cycle')
assert.equal(deepTrack.reviewCycle.escalateTo, 'zeus')

const customCycle = createReviewCycle({ required: true, maxIterations: 3, trigger: 'security' })
assert.equal(customCycle.maxIterations, 3)
assert.equal(customCycle.trigger, 'security')

// ─── Custom (non-canonical) targets via injected predicate ────────────────
// Default (no predicate wired) must stay fail-closed for custom targets;
// with a predicate vouching for a valid project agent, only zeus may reach
// it, and the denylist still wins over a malicious always-true predicate.

const customPredicate = (target: string) => target === 'spec-x'
const alwaysTrue = () => true

function captureEvent(caller: string, target: string) {
  return {
    tool: 'subagent',
    sessionID: 'root',
    messageID: 'message-1',
    id: 'call-1',
    agent: caller,
    input: { agent: target },
  }
}

const defaultRegistry = new V2SubagentOriginRegistry()
assert.equal(
  defaultRegistry.capture(captureEvent('zeus', 'spec-x')),
  undefined,
  'origin capture denies custom targets by default (no predicate wired)',
)
const customRegistry = new V2SubagentOriginRegistry({
  isAllowedNonCanonicalTarget: customPredicate,
})
assert.deepEqual(
  customRegistry.capture(captureEvent('zeus', 'spec-x')),
  origin('root', 'zeus', 'spec-x'),
  'origin capture admits a vouched custom target',
)
const maliciousRegistry = new V2SubagentOriginRegistry({ isAllowedNonCanonicalTarget: alwaysTrue })
assert.equal(
  maliciousRegistry.capture(captureEvent('zeus', 'general')),
  undefined,
  'origin capture denylist beats an always-true predicate (general)',
)
assert.equal(
  maliciousRegistry.capture(captureEvent('zeus', 'explore')),
  undefined,
  'origin capture denylist beats an always-true predicate (explore)',
)

assert.equal(
  evaluateV2Delegation(
    event('root', 'spec-x'),
    session('root', 'zeus'),
    undefined,
    origin('root', 'zeus', 'spec-x'),
    {
      isAllowedNonCanonicalTarget: customPredicate,
    },
  ),
  'allow',
  'zeus → vouched custom target is allowed',
)
assert.equal(
  evaluateV2Delegation(
    event('root', 'spec-x', 'zeus'),
    session('root', 'zeus'),
    undefined,
    origin('root', 'zeus', 'spec-x'),
  ),
  'deny',
  'zeus → custom target denies when no predicate is wired',
)
assert.equal(
  evaluateV2Delegation(
    event('root', 'spec-x'),
    session('root', 'zeus'),
    undefined,
    origin('root', 'zeus', 'spec-x'),
  ),
  'passthrough',
  'without a predicate (or event identity) a custom target stays host-owned, never allowed',
)
for (const caller of ['athena', 'brontes', 'apollo']) {
  assert.equal(
    evaluateV2Delegation(
      event('root', 'spec-x'),
      session('root', caller),
      undefined,
      origin('root', caller, 'spec-x'),
      {
        isAllowedNonCanonicalTarget: customPredicate,
      },
    ),
    'deny',
    `${caller} → custom target denies (zeus-only)`,
  )
}
assert.equal(
  evaluateV2Delegation(
    event('root', 'spec-x'),
    session('root', 'spec-x'),
    undefined,
    origin('root', 'spec-x', 'spec-x'),
    {
      isAllowedNonCanonicalTarget: customPredicate,
    },
  ),
  'deny',
  'a custom caller cannot delegate to another custom target',
)
assert.equal(
  evaluateV2Delegation(
    event('root', 'general', 'zeus'),
    session('root', 'zeus'),
    undefined,
    origin('root', 'zeus', 'general'),
    {
      isAllowedNonCanonicalTarget: alwaysTrue,
    },
  ),
  'deny',
  'zeus → general denies even with an always-true predicate',
)
assert.equal(
  evaluateV2Delegation(
    event('root', 'explore', 'zeus'),
    session('root', 'zeus'),
    undefined,
    origin('root', 'zeus', 'explore'),
    {
      isAllowedNonCanonicalTarget: alwaysTrue,
    },
  ),
  'deny',
  'zeus → explore denies even with an always-true predicate',
)
assert.equal(
  evaluateV2Delegation(
    event('root', 'spec-x'),
    session('root', 'zeus'),
    undefined,
    origin('root', 'zeus', 'apollo'),
    {
      isAllowedNonCanonicalTarget: customPredicate,
    },
  ),
  'deny',
  'origin/target mismatch denies for custom targets too',
)
assert.equal(
  evaluateV2Delegation(event('root', 'spec-x'), session('root', 'zeus'), undefined, undefined, {
    isAllowedNonCanonicalTarget: customPredicate,
  }),
  'deny',
  'a vouched custom target without a captured origin denies (no empty-set bypass)',
)

// ─── OpenCode v2.6.0 subagent semantics ───────────────────────────────────
// Host defaults: nesting depth 2, `general` may spawn children, local sessions
// create/message sessions without a flag, `subagent_join` is opt-in. Pantheon
// stays stricter for roster callers: no child delegates (depth 2 included),
// no `general`/`explore` target, and `subagent_join` never changes admission.

for (const [caller, target] of [
  ['zeus', 'apollo'],
  ['zeus', 'demeter'],
  ['athena', 'apollo'],
  ['brontes', 'apollo'],
]) {
  assert.equal(
    evaluateV2Delegation(
      event('grandchild', target),
      session('grandchild', caller, 'depth-1-session'),
      undefined,
      origin('grandchild', caller, target),
    ),
    'deny',
    `depth-2 ${caller} → ${target} denies even when the root edge is allowed`,
  )
}

for (const caller of ['zeus', 'athena', 'brontes', 'apollo']) {
  for (const target of ['general', 'explore']) {
    assert.equal(
      evaluateV2Delegation(
        event('grandchild', target, caller),
        session('grandchild', caller, 'depth-1-session'),
      ),
      'deny',
      `depth-2 ${caller} cannot reach host built-in ${target}`,
    )
  }
}

assert.equal(
  evaluateV2Delegation(
    event('root', 'apollo', 'general'),
    session('root', 'general'),
    undefined,
    origin('root', 'general', 'apollo'),
  ),
  'deny',
  'general cannot target Pantheon agents (non-roster caller)',
)
assert.equal(
  evaluateV2Delegation(
    event('child', 'apollo', 'general'),
    session('child', 'general', 'root'),
    undefined,
    origin('child', 'general', 'apollo'),
  ),
  'deny',
  'general at depth 1 cannot target Pantheon agents',
)
assert.equal(
  evaluateV2Delegation(event('root', 'explore', 'general'), session('root', 'general')),
  'passthrough',
  'native general spawning a child stays host-owned (v2.6.0 general can spawn)',
)
assert.equal(
  evaluateV2Delegation(event('child', 'general', 'general'), session('child', 'general', 'root')),
  'passthrough',
  'native general spawning from a child stays host-owned',
)

const joinRegistry = new V2SubagentOriginRegistry()
const joinOrigin = joinRegistry.capture(
  {
    tool: 'subagent',
    sessionID: 'root',
    messageID: 'message-join',
    id: 'call-join',
    agent: 'zeus',
    input: { agent: 'apollo', subagent_join: true },
  },
  100,
)
assert.deepEqual(
  joinOrigin,
  {
    sessionID: 'root',
    messageID: 'message-join',
    callID: 'call-join',
    caller: 'zeus',
    target: 'apollo',
  },
  'subagent_join presence does not break origin capture',
)
const joinEvent = {
  sessionID: 'root',
  action: 'subagent',
  resources: [{ target: 'apollo', subagent_join: true }],
  agent: 'zeus',
  subagent_join: true,
  source: { type: 'tool', messageID: 'message-join', id: 'call-join' },
}
assert.deepEqual(
  joinRegistry.consume(joinEvent, 101),
  joinOrigin,
  'subagent_join presence does not break origin consumption',
)
assert.equal(
  evaluateV2Delegation(joinEvent, session('root', 'zeus'), undefined, joinOrigin),
  'allow',
  'subagent_join presence does not change admission for an allowed edge',
)
assert.equal(
  evaluateV2Delegation({ ...joinEvent, resources: ['general'] }, session('root', 'zeus')),
  'deny',
  'subagent_join presence does not admit general for a roster caller',
)

console.log(`V2 delegation enforcement: ${cases.length + 320} checks passed`)
