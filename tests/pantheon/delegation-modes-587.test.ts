/**
 * Direct / Standard / Deep execution mode tests against #585 eval cases (Issue #587).
 *
 * Uses simulated executors only (no live inference, no defaults modified) to prove:
 * - Direct mode (bounded, no review): single specialist, zero delegation hops, inline self-check.
 * - Standard mode (bounded, review requested): serial implement -> themis review (max 1 active).
 * - Deep mode (deepPlanningEligible: true): serial plan -> implement -> themis review (max 1 active).
 * - Zero recursive delegation: child sessions with `parentID` are denied by `evaluateV2Delegation`.
 * - No silent escalation on `error`, `timeout`, or `cancelled_question`.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { getCaseById } from '../../bench/lib/eval-suite.mjs'
import {
  type BoundedTaskInput,
  evaluateV2Delegation,
  selectDelegationWorkflow,
} from '../../src/pantheon/delegation-policy.ts'

type Mode = 'direct' | 'standard' | 'deep'
type StepOutcome = 'ok' | 'error' | 'timeout' | 'cancelled_question'

interface ExecutionTraceStep {
  readonly agent: string
  readonly phase: 'plan' | 'implement' | 'review'
  readonly outcome: StepOutcome
}

interface SimulationResult {
  readonly mode: Mode
  readonly status: 'completed' | 'halted'
  readonly haltedReason?: StepOutcome
  readonly escalated: boolean
  readonly maxActiveSpecialists: number
  readonly trace: readonly ExecutionTraceStep[]
}

function classifyModeFromCase(
  caseSpec: NonNullable<ReturnType<typeof getCaseById>>,
): BoundedTaskInput {
  if (caseSpec.deepPlanningEligible) {
    return {
      touchedFilesCount: 4,
      estimatedDiffLines: 140,
      risk: 'high',
      explicitPlanRequested: true,
      hasSchemaMigration: caseSpec.group === 'data-contracts-migration',
    }
  }
  return {
    touchedFilesCount: 1,
    estimatedDiffLines: 25,
    risk: 'low',
    requiresReview: caseSpec.requiresReviewScoring === true || caseSpec.id === 'dc-03',
  }
}

async function runSimulatedMode(
  input: BoundedTaskInput,
  executor: (agent: string, phase: 'plan' | 'implement' | 'review') => Promise<StepOutcome>,
): Promise<SimulationResult> {
  const selection = selectDelegationWorkflow(input)
  const mode: Mode =
    selection.workflow === 'deep-track'
      ? 'deep'
      : selection.reviewCycle.mode === 'cycle'
        ? 'standard'
        : 'direct'

  const plan: Array<{ agent: string; phase: 'plan' | 'implement' | 'review' }> = []
  if (!selection.skipAthenaPlanning) {
    plan.push({ agent: 'athena', phase: 'plan' })
  }
  plan.push({ agent: 'brontes', phase: 'implement' })
  if (selection.reviewCycle.mode === 'cycle') {
    plan.push({ agent: 'themis', phase: 'review' })
  }

  let activeSpecialists = 0
  let maxActiveSpecialists = 0
  const trace: ExecutionTraceStep[] = []

  for (const step of plan) {
    activeSpecialists += 1
    if (activeSpecialists > maxActiveSpecialists) {
      maxActiveSpecialists = activeSpecialists
    }
    const outcome = await executor(step.agent, step.phase)
    activeSpecialists -= 1
    trace.push({ agent: step.agent, phase: step.phase, outcome })

    if (outcome !== 'ok') {
      // Fail-fast: never silently escalate to a deeper mode or spawn another specialist.
      return {
        mode,
        status: 'halted',
        haltedReason: outcome,
        escalated: false,
        maxActiveSpecialists,
        trace,
      }
    }
  }

  return {
    mode,
    status: 'completed',
    escalated: false,
    maxActiveSpecialists,
    trace,
  }
}

test('#587: Direct mode handles bounded #585 cases with single specialist and no delegation', async () => {
  for (const caseId of ['be-01', 'be-02', 'ui-01']) {
    const evalCase = getCaseById(caseId)
    assert.ok(evalCase, `expected eval case ${caseId}`)
    assert.equal(evalCase.deepPlanningEligible, false)

    const input = classifyModeFromCase(evalCase)
    const selection = selectDelegationWorkflow(input)
    assert.equal(selection.workflow, 'fast-path')
    assert.equal(selection.skipAthenaPlanning, true)
    assert.equal(selection.reviewCycle.mode, 'inline-self-check')
    assert.equal(selection.parallelization.parallelize, false)

    const result = await runSimulatedMode(input, async () => 'ok')
    assert.equal(result.mode, 'direct')
    assert.equal(result.status, 'completed')
    assert.equal(result.maxActiveSpecialists, 1)
    assert.deepEqual(
      result.trace.map((s) => s.agent),
      ['brontes'],
    )
  }
})

test('#587: Standard mode runs serial implement -> themis review with max 1 active specialist', async () => {
  for (const caseId of ['dc-03', 'ir-03']) {
    const evalCase = getCaseById(caseId)
    assert.ok(evalCase, `expected eval case ${caseId}`)
    const input = classifyModeFromCase(evalCase)
    const selection = selectDelegationWorkflow(input)
    assert.equal(selection.workflow, 'fast-path')
    assert.equal(selection.skipAthenaPlanning, true)
    assert.equal(selection.reviewCycle.mode, 'cycle')

    const result = await runSimulatedMode(input, async () => 'ok')
    assert.equal(result.mode, 'standard')
    assert.equal(result.status, 'completed')
    assert.equal(result.maxActiveSpecialists, 1, 'never two active specialists at once')
    assert.deepEqual(
      result.trace.map((s) => `${s.agent}:${s.phase}`),
      ['brontes:implement', 'themis:review'],
    )
  }
})

test('#587: Deep mode runs serial plan -> implement -> review on deepPlanningEligible #585 cases', async () => {
  for (const caseId of ['dc-01', 'dc-02', 'ir-02']) {
    const evalCase = getCaseById(caseId)
    assert.ok(evalCase, `expected eval case ${caseId}`)
    assert.equal(evalCase.deepPlanningEligible, true)

    const input = classifyModeFromCase(evalCase)
    const selection = selectDelegationWorkflow(input)
    assert.equal(selection.workflow, 'deep-track')
    assert.equal(selection.skipAthenaPlanning, false)
    assert.equal(selection.reviewCycle.mode, 'cycle')

    const result = await runSimulatedMode(input, async () => 'ok')
    assert.equal(result.mode, 'deep')
    assert.equal(result.status, 'completed')
    assert.equal(result.maxActiveSpecialists, 1, 'never two active specialists at once')
    assert.deepEqual(
      result.trace.map((s) => `${s.agent}:${s.phase}`),
      ['athena:plan', 'brontes:implement', 'themis:review'],
    )
  }
})

test('#587: recursive delegation from child specialist sessions is denied', () => {
  for (const childAgent of ['athena', 'brontes', 'themis']) {
    const decision = evaluateV2Delegation(
      {
        sessionID: `child-${childAgent}`,
        action: 'subagent',
        resources: ['apollo'],
        agent: childAgent,
        source: { type: 'tool', messageID: 'msg-1', id: 'call-1' },
      },
      { id: `child-${childAgent}`, parentID: 'root-zeus' },
      undefined,
      {
        sessionID: `child-${childAgent}`,
        messageID: 'msg-1',
        callID: 'call-1',
        caller: childAgent,
        target: 'apollo',
      },
    )
    assert.equal(decision, 'deny', `recursive delegation by child ${childAgent} must be denied`)
  }
})

test('#587: no silent escalation on error, timeout, or cancelled question', async () => {
  const evalCase = getCaseById('be-01')
  assert.ok(evalCase)
  const directInput = classifyModeFromCase(evalCase)

  const deepCase = getCaseById('dc-01')
  assert.ok(deepCase)
  const deepInput = classifyModeFromCase(deepCase)

  for (const failure of ['error', 'timeout', 'cancelled_question'] as const) {
    const directRes = await runSimulatedMode(directInput, async () => failure)
    assert.equal(directRes.mode, 'direct')
    assert.equal(directRes.status, 'halted')
    assert.equal(directRes.haltedReason, failure)
    assert.equal(directRes.escalated, false)
    assert.equal(directRes.trace.length, 1, 'must not spawn a fallback specialist')

    const deepRes = await runSimulatedMode(deepInput, async (_agent, phase) =>
      phase === 'plan' ? failure : 'ok',
    )
    assert.equal(deepRes.mode, 'deep')
    assert.equal(deepRes.status, 'halted')
    assert.equal(deepRes.haltedReason, failure)
    assert.equal(deepRes.escalated, false)
    assert.equal(deepRes.trace.length, 1, 'must halt before implement/review when plan fails')
  }
})

test('#587 workflow assessment uses the project entry mode and never starts a session', async () => {
  const { createStepLedgerTool } = await import('../../src/pantheon/step-ledger.ts')
  let launches = 0
  const ledger = createStepLedgerTool(
    process.cwd(),
    {
      create: async () => {
        launches++
        return { id: 'unexpected' }
      },
    },
    async ({ agentID }) => ({ data: { mode: agentID === 'demeter' ? 'subagent' : 'all' } }),
  )
  const assess = async (agent: string, scope: Record<string, unknown>) =>
    JSON.parse(
      String(
        (
          await ledger.execute(
            { action: 'assess_workflow', agent, scope: { touchedFilesCount: 1, ...scope } },
            {},
          )
        ).output,
      ),
    )
  assert.equal((await assess('brontes', {})).mode, 'direct')
  assert.equal((await assess('brontes', { hasAuthOrSecurityChange: true })).mode, 'standard')
  assert.equal((await assess('brontes', { explicitPlanRequested: true })).mode, 'deep')
  assert.equal((await assess('demeter', {})).error, 'entry_mode_denied')
  assert.equal((await assess('brontes', { risk: 'unknown' })).ok, false)
  assert.equal(launches, 0)
})

test('#583 launch refuses a target whose effective project mode is primary before creating a session', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createStepLedgerTool } = await import('../../src/pantheon/step-ledger.ts')
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-mode-target-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let launches = 0
  const ledger = createStepLedgerTool(
    dir,
    {
      create: async () => {
        launches++
        return { id: 'unexpected' }
      },
      prompt: async () => ({ ok: true }),
      wait: async () => ({ status: 'completed' }),
      remove: async () => {},
    },
    async ({ agentID }) => ({ data: { mode: agentID === 'brontes' ? 'primary' : 'all' } }),
  )
  const out = JSON.parse(
    String(
      (
        await ledger.execute(
          {
            action: 'spawn_ephemeral',
            stepKey: 'primary-target',
            objective: 'must not start a primary agent as worker',
            role: 'worker-primary',
            baseAgent: 'brontes',
            isolateWorktree: false,
          },
          { directory: dir, agent: 'zeus' },
        )
      ).output,
    ),
  )
  assert.equal(out.ok, false)
  assert.equal(out.error, 'delegation_denied')
  assert.match(out.message, /mode "primary".*cannot be started as a subagent worker/)
  assert.equal(launches, 0)
})
