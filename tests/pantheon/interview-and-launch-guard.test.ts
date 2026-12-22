/**
 * Pre-exec interview, deepwork launch guard and the counselor depth-1 exception.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { type DeepworkPlan, validatePlan } from '../../src/pantheon/deepwork/plan-schema.ts'
import {
  evaluateTaskLaunchGuard,
  readPlan,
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

  it('prompt guidance requires the interview BEFORE dispatch and names only registered tools', () => {
    assert.match(STRUCTURED_INTERVIEW_GUIDANCE, /question/)
    assert.match(STRUCTURED_INTERVIEW_GUIDANCE, /BEFORE dispatch/)
    assert.match(STRUCTURED_INTERVIEW_GUIDANCE, /`pantheon_deepwork`/)
    assert.doesNotMatch(STRUCTURED_INTERVIEW_GUIDANCE, /recordInterviewOutcome/)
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
})
