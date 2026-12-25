/**
 * plan-rules.ts — When a Deepwork task may start, and when it is really done.
 *
 * - A goal (`done_when`) without a task is work nobody will do, so no task
 *   starts until each goal has one.
 * - A task is done when what it depends on is done and each criterion has
 *   evidence. The plugin's own record of the command outranks the agent's word.
 */

import { type EvidenceSource, findObservedCommand } from '../observed-commands.ts'
import type {
  DeepworkPlan,
  PlanAcceptanceCriterion,
  PlanEvidence,
  PlanTask,
} from './plan-schema.ts'

export interface EvidenceInput {
  readonly proof?: string | undefined
  readonly command?: string | undefined
  readonly exitCode?: number | undefined
  readonly agent?: string | undefined
  readonly sessionID?: string | undefined
}

export interface PlanGoal {
  readonly id: string
  readonly text: string
}

export function planGoals(plan: Pick<DeepworkPlan, 'done_when'>): PlanGoal[] {
  return plan.done_when.map((text, index) => ({ id: `G${index + 1}`, text }))
}

/** Turn `G2`, `2` or the goal's own text into its id. Throws on anything else. */
export function resolveGoalRefs(
  plan: Pick<DeepworkPlan, 'done_when'>,
  refs: readonly unknown[],
): string[] {
  const goals = planGoals(plan)
  const ids = refs.map((ref) => {
    const text = String(ref).trim()
    const goal = goals.find(
      ({ id, text: words }) =>
        id === text.toUpperCase() ||
        id === `G${text}` ||
        words.toLowerCase() === text.toLowerCase(),
    )
    if (goal === undefined) {
      throw new Error(
        `Goal "${text}" is not in done_when. Goals: ${describeGoals(goals) || '(none)'}`,
      )
    }
    return goal.id
  })
  return [...new Set(ids)]
}

export function describeGoals(goals: readonly PlanGoal[]): string {
  return goals.map(({ id, text }) => `${id} "${text}"`).join('; ')
}

/** Goals no task says it covers. A plan with one task covers them all with it. */
export function uncoveredGoals(plan: DeepworkPlan): PlanGoal[] {
  if (plan.tasks.length === 1) return []
  const covered = new Set(plan.tasks.flatMap((task) => task.covers ?? []))
  return planGoals(plan).filter(({ id }) => !covered.has(id))
}

export function tasksCovering(plan: DeepworkPlan, goalId: string): PlanTask[] {
  return plan.tasks.length === 1
    ? plan.tasks
    : plan.tasks.filter((task) => task.covers?.includes(goalId))
}

export function openDependencies(plan: DeepworkPlan, task: PlanTask): string[] {
  return task.depends_on.filter(
    (dep) => plan.tasks.find((other) => other.id === dep)?.state !== 'done',
  )
}

/** Plans written before 2.13 have a `proof` text and no evidence record. */
export function criterionHasEvidence(criterion: PlanAcceptanceCriterion): boolean {
  return criterion.evidence !== undefined || (criterion.proof ?? '').trim() !== ''
}

export function taskHasEvidence(task: PlanTask): boolean {
  if (task.acceptance.length > 0) {
    return task.acceptance.every((item) => item.verified && criterionHasEvidence(item))
  }
  return task.result?.evidence !== undefined || (task.result?.summary ?? '').trim() !== ''
}

/** What still keeps `task` from being done, one sentence each. */
export function missingForDone(plan: DeepworkPlan, task: PlanTask): string[] {
  const missing: string[] = []
  const open = openDependencies(plan, task)
  if (open.length > 0) missing.push(`depends on ${open.join(', ')}, not done yet`)
  task.acceptance.forEach((criterion, index) => {
    if (!criterion.verified) {
      missing.push(`criterion #${index} (${criterion.check}) not verified`)
    } else if (!criterionHasEvidence(criterion)) {
      missing.push(`criterion #${index} (${criterion.check}) has no evidence`)
    }
  })
  if (task.acceptance.length === 0 && !taskHasEvidence(task)) {
    missing.push('no acceptance criteria and no summary of what was delivered')
  }
  return missing
}

/**
 * Build the evidence for something claimed to pass. Throws when there is none,
 * or when the plugin saw the command end with an error.
 */
export function buildEvidence(input: EvidenceInput, fallbackCommand?: string): PlanEvidence {
  const note = input.proof?.trim() || undefined
  const claimed = input.command?.trim() || undefined
  const candidate = claimed ?? fallbackCommand
  const run = candidate === undefined ? undefined : findObservedCommand(candidate, input.sessionID)
  const exitCode = run?.exitCode ?? (claimed === undefined ? undefined : input.exitCode)
  if (exitCode !== undefined && exitCode !== 0) {
    throw new Error(
      `\`${candidate}\` ended with exit code ${exitCode}, so it does not prove this. ` +
        'Fix it, run it again, and then record the result.',
    )
  }
  if (
    run === undefined &&
    note === undefined &&
    (claimed === undefined || exitCode === undefined)
  ) {
    throw new Error(
      'Evidence is missing. Run the check and pass its exact `command`, or describe what you ' +
        'checked in `proof`.',
    )
  }
  const source: EvidenceSource = run === undefined ? 'declared' : 'observed'
  const agent = run?.agent ?? input.agent
  const command = run === undefined ? claimed : candidate
  return {
    source,
    recorded_at: new Date(run?.at ?? Date.now()).toISOString(),
    ...(agent === undefined ? {} : { agent }),
    ...(command === undefined ? {} : { command }),
    ...(exitCode === undefined ? {} : { exit_code: exitCode }),
    ...(note === undefined ? {} : { note }),
  }
}
