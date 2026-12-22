/**
 * PR8 teamwork orchestration gates (no live LLM — injected ballots/routers):
 * pre-exec interview, deepwork launch guard, dynamic routing, tiered council
 * with blind ballots + quorum + escalation, counselor depth-1 exception,
 * Jev signal→tier table + receipts, and the fail-closed Human Relay.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { ApprovalCheckpointStore } from '../../src/pantheon/approval-checkpoint-store.ts'
import {
  buildCounselQuestion,
  type CounselBallot,
  calibrationWeights,
  collectBlindBallots,
  createProgressLedger,
  createTaskLedger,
  decideCounselTier,
  evaluateCounselEscalation,
  evaluateQuorum,
  issueCounselReceipt,
  rankCounselors,
  recordProgressRound,
  runCounselRound,
  SUCCESS_AUDITOR,
  validateBallot,
  validateCounselQuestion,
} from '../../src/pantheon/counsel-tiers.ts'
import { type DeepworkPlan, validatePlan } from '../../src/pantheon/deepwork/plan-schema.ts'
import {
  evaluateTaskLaunchGuard,
  readJournal,
  readPlan,
  recordInterviewOutcome,
  updateTaskState,
  writePlan,
} from '../../src/pantheon/deepwork/plan-tracker.ts'
import {
  COUNSELOR_CALLER,
  evaluateV2Delegation,
  isCallerAllowedToTarget,
} from '../../src/pantheon/delegation-policy.ts'
import { resolveEphemeralArchetype } from '../../src/pantheon/ephemeral-worker.ts'
import { applyTurnDecisionToPrompt } from '../../src/pantheon/local-decision-prompt.ts'
import {
  localDecisionForTest,
  requiresStructuredInterview,
  STRUCTURED_INTERVIEW_GUIDANCE,
  shouldRefine,
} from '../../src/pantheon/local-decision-turn.ts'
import { PolicyGate } from '../../src/pantheon/policy-gates.ts'
import {
  composeRoster,
  counselBoardRecords,
  createHumanRelay,
  evaluateCounselorConsult,
  filterRoutableAgents,
  planTeamworkWaves,
  resumeHumanRelay,
} from '../../src/pantheon/teamwork-orchestration.ts'

// ---------------------------------------------------------------- interview

const VAGUE_MULTI =
  'refatora o dashboard e corrigir o login e melhorar o acesso: tudo misturado sem escopo algum e urgente demais para todo mundo agora'
const CLEAR_SINGLE = 'fix the single typo in src/a.ts acceptance criteria: builds pass'

describe('A: pre-exec structured interview', () => {
  it('forces interview when refineRecommended && multi-domain', () => {
    const decision = localDecisionForTest(VAGUE_MULTI, undefined, 'LOCAL_SELECTION')
    assert.equal(decision.refineRecommended, shouldRefine(VAGUE_MULTI))
    assert.equal(decision.refineRecommended, true)
    assert.ok((decision.domains ?? []).length >= 2, `domains=${JSON.stringify(decision.domains)}`)
    assert.equal(requiresStructuredInterview(decision), true)
  })

  it('forces interview when refineRecommended && high-risk', () => {
    const request =
      'refactor the authentication and fix the login: schema migration and oauth changes are tangled together with everything mixed and urgent'
    const decision = localDecisionForTest(request, undefined, 'LOCAL_SELECTION')
    assert.equal(decision.refineRecommended, true, `request=${request}`)
    assert.equal(decision.risk, 'high')
    assert.equal(requiresStructuredInterview(decision), true)
  })

  it('does NOT force interview for a clear single-domain request', () => {
    const decision = localDecisionForTest(CLEAR_SINGLE, undefined, 'LOCAL_SELECTION')
    assert.equal(requiresStructuredInterview(decision), false)
  })

  it('prompt guidance requires the interview BEFORE dispatch and persists to plan+journal fields', () => {
    assert.match(STRUCTURED_INTERVIEW_GUIDANCE, /question/)
    assert.match(STRUCTURED_INTERVIEW_GUIDANCE, /BEFORE dispatch/)
    for (const field of ['decisions_needed', 'done_when', 'out_of_scope', 'journal']) {
      assert.ok(STRUCTURED_INTERVIEW_GUIDANCE.includes(field), field)
    }
    const decision = localDecisionForTest(VAGUE_MULTI, undefined, 'LOCAL_SELECTION')
    const prompt: Record<string, unknown> = { text: VAGUE_MULTI, skills: 'undefined' }
    const applied = applyTurnDecisionToPrompt(prompt, decision)
    assert.equal(applied.interviewRequired, true)
    assert.match(String(prompt.text), /structured interview/i)
    // Idempotent: a second application does not duplicate the guidance.
    applyTurnDecisionToPrompt(prompt, decision)
    assert.equal(String(prompt.text).split('pre-exec structured interview required').length - 1, 1)
  })

  it('clear request leaves the prompt untouched', () => {
    const decision = localDecisionForTest(CLEAR_SINGLE, undefined, 'LOCAL_SELECTION')
    const prompt: Record<string, unknown> = { text: CLEAR_SINGLE, skills: 'undefined' }
    const applied = applyTurnDecisionToPrompt(prompt, decision)
    assert.notEqual(applied.interviewRequired, true)
    assert.equal(prompt.text, CLEAR_SINGLE)
  })

  it('interview outcome persists into plan.json fields + journal event', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr8-interview-'))
    try {
      const plan = launchPlan()
      await writePlan(dir, plan)
      const updated = await recordInterviewOutcome(dir, plan.plan_id, {
        decisionsNeeded: [
          { id: 'D01', question: 'JWT signing algorithm?', chosen: 'EdDSA' },
          { id: 'D02', question: 'Refresh rotation window?', options: ['7d', '30d'] },
        ],
        doneWhen: ['protected endpoints pass tests'],
        outOfScope: ['SSO SAML migration'],
      })
      assert.equal(updated.done_when[0], 'protected endpoints pass tests')
      assert.equal(updated.out_of_scope[0], 'SSO SAML migration')
      assert.equal(updated.decisions_needed.find((d) => d.id === 'D01')?.status, 'resolved')
      assert.equal(updated.decisions_needed.find((d) => d.id === 'D02')?.status, 'pending')
      const persisted = await readPlan(dir, plan.plan_id)
      assert.deepEqual(persisted?.done_when, updated.done_when)
      const events = await readJournal(dir, plan.plan_id)
      assert.ok(events.some((e) => e.type === 'interview_recorded'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------- launch guard

function launchPlan(overrides: Partial<DeepworkPlan> = {}): DeepworkPlan {
  return validatePlan({
    plan_id: 'pr8-launch',
    title: 'Launch guard fixture',
    intent: 'spec-dependent steps',
    done_when: ['all acceptance green'],
    decisions_needed: [],
    out_of_scope: [],
    tasks: [
      {
        id: 'T01',
        title: 'spec-dependent step',
        agent: 'brontes',
        state: 'pending',
        depends_on: [],
        acceptance: [{ kind: 'test', check: 'npm test', fails_now: true }],
      },
    ],
    metadata: {
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      version: 1,
    },
    ...overrides,
  } as DeepworkPlan)
}

describe('A: fail-closed deepwork launch guard', () => {
  it('blocks pending->in_progress while a decision is pending', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr8-guard-'))
    try {
      const plan = launchPlan({
        decisions_needed: [
          {
            id: 'D01',
            question: 'Pick signing algo?',
            options: ['EdDSA', 'RS256'],
            status: 'pending',
          },
        ],
      })
      await writePlan(dir, plan)
      const guard = evaluateTaskLaunchGuard(plan, 'T01')
      assert.equal(guard.ok, false)
      await assert.rejects(
        () => updateTaskState(dir, plan.plan_id, 'T01', 'in_progress'),
        /launch guard/,
      )
      const after = await readPlan(dir, plan.plan_id)
      assert.equal(after?.tasks[0]?.state, 'pending', 'blocked launch must not mutate state')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('blocks when done_when AND task acceptance are both empty', () => {
    const plan = launchPlan({
      done_when: [],
      tasks: [
        {
          id: 'T01',
          title: 'unspecd',
          agent: 'brontes',
          state: 'pending',
          depends_on: [],
          acceptance: [],
        },
      ],
    })
    const guard = evaluateTaskLaunchGuard(plan, 'T01')
    assert.equal(guard.ok, false)
    assert.ok(guard.reasons.some((r) => r.includes('acceptance')))
  })

  it('allows launch when spec is present (done_when + acceptance, no pending decisions)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr8-guard-ok-'))
    try {
      const plan = launchPlan()
      await writePlan(dir, plan)
      assert.equal(evaluateTaskLaunchGuard(plan, 'T01').ok, true)
      const updated = await updateTaskState(dir, plan.plan_id, 'T01', 'in_progress')
      assert.equal(updated.tasks[0]?.state, 'in_progress')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------- D: CounselQuestion + signal->tier

describe('D: CounselQuestion schema', () => {
  it('builds and validates a typed question', () => {
    const q = buildCounselQuestion({
      objective: 'Sign JWTs with EdDSA or RS256?',
      domains: ['brontes', 'themis'],
      risk: 'high',
      constraints: ['no new deps'],
      decisionsNeeded: ['signing algorithm'],
    })
    assert.equal(validateCounselQuestion(q).ok, true)
    assert.deepEqual(q.domains, ['brontes', 'themis'])
    assert.ok(q.ballotOptions.includes('approve'))
  })

  it('rejects malformed questions', () => {
    assert.equal(validateCounselQuestion({ objective: '' }).ok, false)
    assert.equal(validateCounselQuestion(null).ok, false)
    assert.equal(
      validateCounselQuestion({
        schemaVersion: 1,
        objective: 'x',
        domains: [],
        risk: 'high',
        constraints: [],
        decisionsNeeded: [],
        evidencePolicy: 'e',
        ballotOptions: ['approve'],
      }).ok,
      false,
      'empty domains must fail',
    )
  })
})

describe('D: signal->tier golden table (no silent dispatch on abstain)', () => {
  const q = (risk: 'low' | 'medium' | 'high', domains: string[] = ['brontes']) =>
    buildCounselQuestion({ objective: 'golden', domains, risk })

  it('single-domain low-risk -> Tier0 specialist', () => {
    const d = decideCounselTier(q('low'), { risk: 'low' })
    assert.equal(d.tier, 0)
    assert.equal(d.action, 'dispatch')
  })

  it('single-domain high-risk -> Tier1', () => {
    const d = decideCounselTier(q('high'), { risk: 'high' })
    assert.equal(d.tier, 1)
    assert.equal(d.broad, false)
  })

  it('multi-domain -> Tier1 broad', () => {
    const d = decideCounselTier(q('low', ['brontes', 'demeter']), {})
    assert.equal(d.tier, 1)
    assert.equal(d.broad, true)
  })

  it('irreversible/deepwork -> Tier2', () => {
    assert.equal(decideCounselTier(q('low'), { irreversible: true }).tier, 2)
    assert.equal(decideCounselTier(q('low'), { deepwork: true }).tier, 2)
  })

  it('router-abstain/ambiguous -> ask-first, NEVER silent dispatch (even if Jev proposes a tier)', () => {
    const calls: string[] = []
    const d = decideCounselTier(
      q('low'),
      { routerAbstain: true },
      {
        jevDecide: (input) => {
          calls.push(input.mode)
          return 'tier-2'
        },
      },
    )
    assert.equal(d.action, 'ask-first')
    assert.equal(d.tier, null)
    assert.deepEqual(calls, ['ask'])
    const d2 = decideCounselTier(q('low'), { ambiguous: true })
    assert.equal(d2.action, 'ask-first')
  })

  it('budget exhausted -> Tier0 advisory even for high risk', () => {
    const d = decideCounselTier(q('high', ['brontes', 'themis']), {
      budgetExhausted: true,
      manualOverride: true,
    })
    assert.equal(d.tier, 0)
    assert.match(d.reason, /budget/)
  })

  it('manual override ("broad council") is an allowed input signal -> Tier1 broad', () => {
    const d = decideCounselTier(q('low'), { manualOverride: true })
    assert.equal(d.tier, 1)
    assert.equal(d.broad, true)
  })

  it('Jev verify mode is consulted for Tier2', () => {
    const calls: string[] = []
    const d = decideCounselTier(
      q('low'),
      { irreversible: true },
      {
        jevDecide: (input) => {
          calls.push(input.mode)
          return 'ok'
        },
      },
    )
    assert.equal(d.tier, 2)
    assert.deepEqual(calls, ['verify'])
  })
})

describe('D: calibration + receipts', () => {
  it('proven preferred, anti_pattern avoided', () => {
    const weights = calibrationWeights([
      { agent: 'brontes', status: 'proven', success_rate: 0.9 },
      { agent: 'demeter', status: 'anti_pattern', success_rate: 0.2 },
      { agent: 'iris', status: 'candidate', success_rate: 0.5 },
    ])
    assert.ok((weights.get('brontes') ?? 0) > (weights.get('iris') ?? 0))
    assert.equal(weights.get('demeter'), 0)
    assert.deepEqual(rankCounselors(['iris', 'demeter', 'brontes'], weights), ['brontes', 'iris'])
  })

  it('receipt is SHA-256 over {signals,decision,policyVersion,session} and persists via PolicyGate', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr8-receipt-'))
    try {
      const store = new ApprovalCheckpointStore({ workspaceDir: dir })
      const gate = new PolicyGate({ store })
      const decision = decideCounselTier(
        buildCounselQuestion({ objective: 'receipt case', domains: ['brontes'], risk: 'high' }),
        { risk: 'high' },
      )
      const issued = issueCounselReceipt(
        {
          signals: { risk: 'high' },
          decision: `counsel-tier:${decision.tier}`,
          policyVersion: 1,
          sessionID: 'ses-pr8',
        },
        gate,
      )
      assert.match(issued.hash, /^[0-9a-f]{64}$/)
      const receipts = gate.receiptsForSession('ses-pr8')
      assert.equal(receipts.length, 1)
      assert.equal(receipts[0]?.inputHash, issued.hash)
      // Deterministic: same inputs -> same hash.
      const again = issueCounselReceipt({
        signals: { risk: 'high' },
        decision: `counsel-tier:${decision.tier}`,
        policyVersion: 1,
        sessionID: 'ses-pr8',
      })
      assert.equal(again.hash, issued.hash)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------- C: blind ballots, quorum, escalation

function ballot(
  counselor: string,
  verdict: CounselBallot['verdict'],
  confidence = 0.9,
): CounselBallot {
  return {
    counselor,
    verdict,
    confidence,
    evidenceRefs: [`${counselor}:file.ts:1`],
    falsifiableClaim: `${counselor} claim is falsifiable`,
  }
}

describe('C: blind first round + quorum + escalation', () => {
  const question = buildCounselQuestion({
    objective: 'blind?',
    domains: ['brontes', 'themis'],
    risk: 'high',
  })

  it('first-round ballots are blind: ballot fn never sees peer votes', () => {
    const seenKeys: string[][] = []
    const ballots = collectBlindBallots(question, ['apollo', 'themis', 'brontes'], (ctx) => {
      seenKeys.push(Object.keys(ctx).sort())
      return ballot(ctx.counselor, 'approve')
    })
    assert.equal(ballots.length, 3)
    for (const keys of seenKeys) {
      assert.deepEqual(keys, ['counselor', 'question'], 'no peer ballots in blind context')
    }
  })

  it('ballot schema requires confidence, evidenceRefs and a falsifiableClaim', () => {
    assert.equal(validateBallot(ballot('apollo', 'approve')).ok, true)
    assert.equal(
      validateBallot({
        counselor: 'a',
        verdict: 'approve',
        confidence: 2,
        evidenceRefs: [],
        falsifiableClaim: '',
      }).ok,
      false,
    )
    assert.equal(
      validateBallot({
        counselor: 'a',
        verdict: 'maybe',
        confidence: 0.5,
        evidenceRefs: ['x'],
        falsifiableClaim: 'y',
      }).ok,
      false,
    )
  })

  it('quorum by risk: unanimous approve passes high; split fails', () => {
    const all = [ballot('a', 'approve'), ballot('b', 'approve'), ballot('c', 'approve')]
    assert.equal(evaluateQuorum(all, { risk: 'high' }).quorum, true)
    const split = [ballot('a', 'approve'), ballot('b', 'reject'), ballot('c', 'approve')]
    const q = evaluateQuorum(split, { risk: 'high' })
    assert.equal(q.quorum, false)
    // low-risk majority approve of cast votes passes
    assert.equal(
      evaluateQuorum(split, { risk: 'low' }).quorum,
      false,
      'a high-confidence BLOCK vetoes any tier',
    )
  })

  it('escalation triggers: BLOCK, tie, low-confidence -> Jev ask proposal only', () => {
    const block = [ballot('a', 'approve'), ballot('b', 'reject', 0.95)]
    const e1 = evaluateCounselEscalation(block, evaluateQuorum(block, { risk: 'low' }))
    assert.equal(e1.escalate, true)
    assert.ok(e1.triggers.includes('block-vote'))
    assert.equal(e1.jevProposal?.mode, 'ask')

    const tie = [ballot('a', 'approve'), ballot('b', 'reject', 0.4)]
    const e2 = evaluateCounselEscalation(tie, evaluateQuorum(tie, { risk: 'low' }))
    assert.ok(e2.triggers.includes('tie') || e2.triggers.includes('quorum-fail'))

    const weak = [ballot('a', 'approve', 0.2), ballot('b', 'approve', 0.2)]
    const e3 = evaluateCounselEscalation(weak, evaluateQuorum(weak, { risk: 'low' }))
    assert.ok(e3.triggers.includes('low-confidence'))
  })

  it('runCounselRound emits lifecycle events (Invited/VoteCast/QuorumReached) for the public board', () => {
    const seen: string[] = []
    const round = runCounselRound({
      question,
      counselors: ['apollo', 'themis'],
      ballotFor: (ctx) => ballot(ctx.counselor, 'approve'),
      onEvent: (e) => seen.push(e.type),
    })
    assert.equal(round.quorum.quorum, true)
    assert.ok(seen.includes('CounselorInvited'))
    assert.equal(seen.filter((t) => t === 'VoteCast').length, 2)
    assert.ok(seen.includes('QuorumReached'))
    const records = counselBoardRecords(round.events)
    assert.ok(records.length > 0 && records.every((r) => r.channel === 'swarm'))
  })

  it('Tier2: Success Auditor is separate from voters; stagnation after 2 rounds replans/escalates', () => {
    assert.equal(SUCCESS_AUDITOR.votes, false)
    const taskLedger = createTaskLedger([{ id: 'T1', owner: 'critic', state: 'in_progress' }])
    assert.equal(taskLedger.entries[0]?.owner, 'critic')
    const r1 = recordProgressRound(createProgressLedger(), 0)
    assert.equal(r1.action, 'continue')
    const r2 = recordProgressRound(r1.ledger, 0)
    assert.equal(r2.action, 'replan-or-escalate')
  })
})

// ---------------------------------------------------------------- B/C: routing, waves, counselor exception

describe('B: dynamic routing + waves', () => {
  it('composes canonical roster (8) + project agents + ephemeral archetypes; denied built-ins excluded', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr8-roster-'))
    try {
      mkdirSync(join(dir, '.opencode', 'agents'), { recursive: true })
      writeFileSync(
        join(dir, '.opencode', 'agents', 'custom-scout.md'),
        '---\nname: custom-scout\nmode: subagent\n---\nbody\n',
      )
      const roster = composeRoster({
        projectRoot: dir,
        projectCandidates: ['custom-scout', 'general'],
      })
      const ids = roster.map((r) => r.id)
      assert.equal(roster.filter((r) => r.source === 'canonical').length, 8)
      assert.ok(ids.includes('custom-scout'))
      assert.ok(!ids.includes('general'), 'DENIED built-ins never enter the roster')
      assert.ok(roster.some((r) => r.source === 'ephemeral' && r.id === 'counselor'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('caller-target matrix enforced: athena routes to apollo only; zeus to any canonical', () => {
    const roster = composeRoster()
    assert.deepEqual(
      filterRoutableAgents('athena', roster).map((r) => r.id),
      ['apollo'],
    )
    assert.ok(filterRoutableAgents('zeus', roster).some((r) => r.id === 'brontes'))
    assert.equal(
      filterRoutableAgents('brontes', roster).some((r) => r.id === 'themis'),
      false,
    )
  })

  it('waves follow the DAG and sequentialize ownedFiles overlaps', () => {
    const plan = planTeamworkWaves([
      { id: 'T1', dependsOn: [], ownedFiles: ['a.ts'] },
      { id: 'T2', dependsOn: [], ownedFiles: ['a.ts'] },
      { id: 'T3', dependsOn: ['T1', 'T2'], ownedFiles: ['b.ts'] },
    ])
    assert.equal(plan.ok, true)
    assert.deepEqual(plan.waves, [['T1'], ['T2'], ['T3']])
    const cyclic = planTeamworkWaves([
      { id: 'X', dependsOn: ['Y'], ownedFiles: [] },
      { id: 'Y', dependsOn: ['X'], ownedFiles: [] },
    ])
    assert.equal(cyclic.ok, false)
  })
})

describe('C: counselor depth-1 exception (PR2 canonical permissions unchanged)', () => {
  it('counselor archetype exists, read-only, based on athena', () => {
    const spec = resolveEphemeralArchetype('counselor')
    assert.ok(spec)
    assert.equal(spec?.readOnly, true)
    assert.equal(spec?.baseAgent, 'athena')
  })

  it('depth-1 counselor may consult apollo/themis; depth-2 and other targets denied; general/explore always denied', () => {
    assert.equal(isCallerAllowedToTarget(COUNSELOR_CALLER, 'apollo', { counselorDepth: 1 }), true)
    assert.equal(isCallerAllowedToTarget(COUNSELOR_CALLER, 'themis', { counselorDepth: 1 }), true)
    assert.equal(isCallerAllowedToTarget(COUNSELOR_CALLER, 'themis', { counselorDepth: 2 }), false)
    assert.equal(isCallerAllowedToTarget(COUNSELOR_CALLER, 'brontes', { counselorDepth: 1 }), false)
    assert.equal(isCallerAllowedToTarget(COUNSELOR_CALLER, 'general', { counselorDepth: 1 }), false)
    assert.equal(isCallerAllowedToTarget(COUNSELOR_CALLER, 'explore', { counselorDepth: 1 }), false)
    // Canonical matrix untouched for real callers.
    assert.equal(isCallerAllowedToTarget('athena', 'themis'), false)
    assert.equal(isCallerAllowedToTarget('athena', 'apollo'), true)
  })

  it('evaluateV2Delegation: counselor depth-1 consult allowed from child session; depth-2 denied', () => {
    const event = {
      sessionID: 'ses-counselor',
      action: 'subagent',
      resources: ['themis'],
      agent: COUNSELOR_CALLER,
      source: { type: 'tool', messageID: 'msg-1', id: 'call-1' },
    }
    const session = { id: 'ses-counselor', parentID: 'ses-root' }
    const origin = {
      sessionID: 'ses-counselor',
      messageID: 'msg-1',
      callID: 'call-1',
      caller: COUNSELOR_CALLER,
      target: 'themis',
    }
    assert.equal(
      evaluateV2Delegation(event, session, undefined, origin, { counselorDepth: 1 }),
      'allow',
    )
    assert.equal(
      evaluateV2Delegation(event, session, undefined, origin, { counselorDepth: 2 }),
      'deny',
    )
    assert.equal(evaluateV2Delegation(event, session, undefined, origin), 'deny')
    const deniedEvent = { ...event, resources: ['general'] }
    const deniedOrigin = { ...origin, target: 'general' }
    assert.notEqual(
      evaluateV2Delegation(deniedEvent, session, undefined, deniedOrigin, { counselorDepth: 1 }),
      'allow',
    )
  })

  it('consult gate counts hops in receipts and denies beyond depth 1', () => {
    const hops: Array<{ from: string; to: string; depth: number }> = []
    const ok = evaluateCounselorConsult({ target: 'apollo', depth: 1 }, hops)
    assert.equal(ok.allowed, true)
    assert.equal(hops.length, 1)
    assert.equal(evaluateCounselorConsult({ target: 'apollo', depth: 2 }, hops).allowed, false)
    assert.equal(evaluateCounselorConsult({ target: 'general', depth: 1 }, hops).allowed, false)
    assert.equal(evaluateCounselorConsult({ target: 'brontes', depth: 1 }, hops).allowed, false)
  })
})

// ---------------------------------------------------------------- E: Human Relay

describe('E: Human Relay durable (PR13 checkpoints)', () => {
  it('fail-closed without a token; resumes only on a valid consumed token', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr8-relay-'))
    try {
      const store = new ApprovalCheckpointStore({ workspaceDir: dir })
      const sessionID = 'ses-relay'
      // No pending checkpoint exists -> deny.
      const early = resumeHumanRelay(store, { sessionID, action: 'approve' })
      assert.equal(early.allowed, false)

      const pending = createHumanRelay(store, {
        sessionID,
        gate: 'gate1',
        payload: { plan: 'pr8-launch', stepKey: 'T01' },
        stepKey: 'T01',
      })
      assert.ok(pending.token.startsWith('apc-'))

      // Wrong session -> deny (fail-closed).
      assert.equal(
        resumeHumanRelay(store, { sessionID: 'ses-other', token: pending.token, action: 'approve' })
          .allowed,
        false,
      )
      // Valid token + approve -> allowed exactly once.
      const resumed = resumeHumanRelay(store, {
        sessionID,
        token: pending.token,
        action: 'approve',
      })
      assert.equal(resumed.allowed, true)
      assert.equal(resumed.ok, true)
      // Replay -> already consumed -> deny.
      assert.equal(
        resumeHumanRelay(store, { sessionID, token: pending.token, action: 'approve' }).allowed,
        false,
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('destructive + merge_ephemeral gates create distinct pending checkpoints', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr8-relay2-'))
    try {
      const store = new ApprovalCheckpointStore({ workspaceDir: dir })
      const a = createHumanRelay(store, {
        sessionID: 's1',
        gate: 'destructive',
        payload: { op: 'discard-branch' },
      })
      const b = createHumanRelay(store, {
        sessionID: 's1',
        gate: 'merge_ephemeral',
        payload: { branch: 'pantheon/eph/X' },
      })
      assert.notEqual(a.token, b.token)
      assert.equal(
        resumeHumanRelay(store, { sessionID: 's1', token: a.token, action: 'reject' }).allowed,
        false,
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
