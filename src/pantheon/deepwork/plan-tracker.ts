/**
 * plan-tracker.ts — Storage and lifecycle tracking for Pantheon Deepwork.
 *
 * Persists canonical state in `.pantheon/deepwork/<slug>/plan.json`
 * with append-only event logging in `.pantheon/deepwork/<slug>/journal.ndjson`.
 * Synchronizes the Markdown projection in `.pantheon/deepwork/<slug>/PLAN.md`.
 */

import { existsSync } from 'node:fs'
import { appendFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createExecutionReceipt } from '../execution-receipt.ts'
import { ThemisReflexController } from '../themis-reflex.ts'
import { resolveSharedPantheonRoot } from '../tool-context.ts'
import { type UserLanguage, userLanguage } from '../user-language.ts'
import { generateMarkdownDocument } from './plan-projection.ts'
import {
  buildEvidence,
  describeGoals,
  type EvidenceInput,
  missingForDone,
  openDependencies,
  resolveGoalRefs,
  uncoveredGoals,
} from './plan-rules.ts'
import {
  type DeepworkPlan,
  DeepworkPlanSchema,
  type PlanAcceptanceCriterion,
  type PlanAcceptanceKind,
  type PlanDecision,
  PlanEvidenceSchema,
  type PlanMetadata,
  type PlanRisk,
  type PlanTask,
  type TaskState,
} from './plan-schema.ts'
import { planTexts } from './plan-texts.ts'

export interface JournalEvent {
  type:
    | 'plan_created'
    | 'tasks_added'
    | 'goals_covered'
    | 'task_started'
    | 'task_finished'
    | 'task_failed'
    | 'task_state_changed'
    | 'decision_resolved'
    | 'acceptance_verified'
    | 'phase_completed'
    | 'interview_recorded'
  timestamp: string
  payload: Record<string, unknown>
}

export function deepworkRootDir(cwd = process.cwd()): string {
  return join(resolveSharedPantheonRoot(cwd), '.pantheon', 'deepwork')
}

export function deepworkPlanDir(cwd = process.cwd(), slug: string): string {
  const safeSlug = String(slug ?? '').trim()
  if (
    !safeSlug ||
    safeSlug === '.' ||
    safeSlug === '..' ||
    safeSlug.includes('..') ||
    safeSlug.includes('/') ||
    safeSlug.includes('\\')
  ) {
    throw new Error(
      `Invalid deepwork plan slug "${slug}": path traversal or separator characters are not allowed`,
    )
  }
  return join(deepworkRootDir(cwd), safeSlug)
}

export function deepworkPlanJsonPath(cwd = process.cwd(), slug: string): string {
  return join(deepworkPlanDir(cwd, slug), 'plan.json')
}

export function deepworkPlanMdPath(cwd = process.cwd(), slug: string): string {
  return join(deepworkPlanDir(cwd, slug), 'PLAN.md')
}

export function deepworkJournalPath(cwd = process.cwd(), slug: string): string {
  return join(deepworkPlanDir(cwd, slug), 'journal.ndjson')
}

/**
 * Recompute readiness of tasks according to dependency graph:
 * - A task with depends_on whose dependencies are ALL 'done' becomes 'ready' if it was 'pending' or 'blocked'.
 * - A task whose dependencies are NOT all 'done' becomes 'blocked' if it was 'pending' or 'ready'.
 */
export function computeTaskReadiness(plan: DeepworkPlan): DeepworkPlan {
  const doneIds = new Set(plan.tasks.filter((t) => t.state === 'done').map((t) => t.id))

  const updatedTasks: PlanTask[] = plan.tasks.map((task) => {
    if (task.state === 'done' || task.state === 'in_progress' || task.state === 'failed') {
      return task
    }

    if (task.depends_on.length === 0) {
      return task.state === 'blocked' ? { ...task, state: 'ready' } : task
    }

    const allDepsDone = task.depends_on.every((dep) => doneIds.has(dep))
    if (allDepsDone && (task.state === 'pending' || task.state === 'blocked')) {
      return { ...task, state: 'ready' }
    }
    if (!allDepsDone && (task.state === 'pending' || task.state === 'ready')) {
      return { ...task, state: 'blocked' }
    }
    return task
  })

  return { ...plan, tasks: updatedTasks }
}

export function inferAcceptanceKind(check: string): PlanAcceptanceKind {
  const lower = check.toLowerCase()
  if (lower.includes('test') || lower.includes('pytest') || lower.includes('assert')) return 'test'
  if (
    lower.includes('file') ||
    lower.includes('exist') ||
    lower.includes('criado') ||
    lower.includes('path')
  )
    return 'file'
  if (
    lower.startsWith('npm ') ||
    lower.startsWith('bash ') ||
    lower.startsWith('alembic ') ||
    lower.startsWith('git ') ||
    lower.includes(' && ') ||
    lower.includes(' || ')
  )
    return 'command'
  return 'manual'
}

/**
 * Normalizes unstructured or loosely structured plan input into a canonical DeepworkPlan.
 * Resilient to agent variations: owner vs agent, @-prefixes, array of strings for acceptance,
 * choices in decisions, and string phases.
 */
export function normalizePlanData(
  data: unknown,
  fallbackSlug = 'plan',
  language: UserLanguage = 'en',
): DeepworkPlan {
  const texts = planTexts(language)
  const obj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  const slug = String(obj.plan_id ?? obj.slug ?? fallbackSlug).trim() || fallbackSlug
  const title = String(obj.title ?? slug).trim() || slug
  const intent = String(obj.intent ?? '').trim() || texts.defaultIntent
  const done_when = Array.isArray(obj.done_when)
    ? obj.done_when.map((s) => String(s).trim()).filter(Boolean)
    : []

  const rawDecisions = Array.isArray(obj.decisions_needed)
    ? obj.decisions_needed
    : Array.isArray(obj.decisions)
      ? obj.decisions
      : []

  const decisions_needed: PlanDecision[] = rawDecisions.map((d: unknown, idx: number) => {
    const dec = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>
    const id = String(dec.id ?? `D${String(idx + 1).padStart(2, '0')}`).trim()
    const question = String(dec.question ?? dec.title ?? texts.defaultDecision).trim()
    const rawOptions = Array.isArray(dec.options)
      ? dec.options
      : typeof dec.options === 'string'
        ? [dec.options]
        : []
    const options = rawOptions.map((opt) => String(opt).trim()).filter(Boolean)
    const chosenVal = dec.chosen ?? dec.choice
    const chosen = typeof chosenVal === 'string' ? chosenVal : undefined
    const statusVal = String(dec.status ?? '')
      .trim()
      .toLowerCase()
    const status: 'pending' | 'resolved' =
      statusVal === 'resolved' || chosen !== undefined ? 'resolved' : 'pending'
    return {
      id,
      question,
      options,
      chosen,
      choice: chosen,
      status,
      resolved_at: typeof dec.resolved_at === 'string' ? dec.resolved_at : undefined,
    }
  })

  const rawRisks = Array.isArray(obj.risks) ? obj.risks : []
  const risks: PlanRisk[] = rawRisks.map((r: unknown, idx: number) => {
    const risk = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>
    return {
      id: String(risk.id ?? `R${String(idx + 1).padStart(2, '0')}`).trim(),
      description: String(risk.description ?? risk.risk ?? '').trim() || texts.defaultRisk,
      mitigation: typeof risk.mitigation === 'string' ? risk.mitigation : undefined,
    }
  })

  const out_of_scope = Array.isArray(obj.out_of_scope)
    ? obj.out_of_scope.map((s) => String(s).trim()).filter(Boolean)
    : []

  const rawTasks = Array.isArray(obj.tasks) ? obj.tasks : []
  const tasks: PlanTask[] = rawTasks.map((t: unknown, idx: number) => {
    const task = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>
    const id = String(task.id ?? `T${String(idx + 1).padStart(2, '0')}`).trim()
    const taskTitle = String(task.title ?? task.name ?? `Task ${idx + 1}`).trim()
    const description = typeof task.description === 'string' ? task.description : undefined
    const rawAgent = task.agent ?? task.owner ?? task.assignee
    const agent =
      typeof rawAgent === 'string' && rawAgent.trim().length > 0
        ? rawAgent.replace(/^@/, '').trim()
        : 'zeus'

    const rawPhase = task.phase
    let phase = 1
    if (typeof rawPhase === 'number' && Number.isFinite(rawPhase)) {
      phase = rawPhase
    } else if (typeof rawPhase === 'string') {
      const match = rawPhase.match(/\d+/)
      if (match) phase = Number.parseInt(match[0], 10)
    }

    const rawState = String(task.state ?? task.status ?? 'pending')
      .trim()
      .toLowerCase()
    const validStates: TaskState[] = [
      'pending',
      'ready',
      'in_progress',
      'done',
      'failed',
      'blocked',
    ]
    const state: TaskState = validStates.includes(rawState as TaskState)
      ? (rawState as TaskState)
      : 'pending'

    const rawDepends = task.depends_on ?? task.dependsOn
    const depends_on = Array.isArray(rawDepends)
      ? rawDepends.map((dep) => String(dep).trim()).filter(Boolean)
      : []
    const rawCovers = Array.isArray(task.covers) ? task.covers : undefined
    const covers = rawCovers && resolveGoalRefs({ done_when }, rawCovers)
    const parallel_safe = Boolean(task.parallel_safe ?? task.parallelSafe ?? task.parallel)

    const rawAcceptance = Array.isArray(task.acceptance)
      ? task.acceptance
      : Array.isArray(task.acceptance_criteria)
        ? task.acceptance_criteria
        : Array.isArray(task.acceptanceCriteria)
          ? task.acceptanceCriteria
          : Array.isArray(task.criteria)
            ? task.criteria
            : []

    const acceptance: PlanAcceptanceCriterion[] = rawAcceptance.map((a: unknown) => {
      if (typeof a === 'string') {
        const checkText = a.trim()
        return {
          kind: inferAcceptanceKind(checkText),
          check: checkText,
          fails_now: true,
          verified: false,
        }
      }
      const acc = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>
      const checkText = String(
        acc.check ?? acc.description ?? acc.title ?? acc.name ?? 'verify',
      ).trim()
      const rawKind = String(acc.kind ?? '')
        .trim()
        .toLowerCase()
      const validKinds = ['test', 'command', 'file', 'manual'] as const
      const kind = (
        validKinds.includes(rawKind as (typeof validKinds)[number])
          ? rawKind
          : inferAcceptanceKind(checkText)
      ) as PlanAcceptanceKind
      return {
        kind,
        check: checkText || 'verify',
        fails_now: typeof acc.fails_now === 'boolean' ? acc.fails_now : true,
        verified: Boolean(acc.verified),
        proof: typeof acc.proof === 'string' ? acc.proof : undefined,
        evidence: PlanEvidenceSchema.safeParse(acc.evidence).data,
      }
    })

    const rawResult =
      task.result && typeof task.result === 'object'
        ? (task.result as Record<string, unknown>)
        : undefined
    const result = rawResult
      ? {
          summary: typeof rawResult.summary === 'string' ? rawResult.summary : undefined,
          verified_at:
            typeof rawResult.verified_at === 'string' ? rawResult.verified_at : undefined,
          artifacts: Array.isArray(rawResult.artifacts)
            ? rawResult.artifacts.map((art) => String(art))
            : undefined,
          evidence: PlanEvidenceSchema.safeParse(rawResult.evidence).data,
        }
      : undefined

    return {
      id,
      title: taskTitle,
      description,
      agent,
      phase,
      state,
      depends_on,
      parallel_safe,
      ...(covers === undefined ? {} : { covers }),
      acceptance,
      result,
    }
  })

  const rawMeta =
    obj.metadata && typeof obj.metadata === 'object'
      ? (obj.metadata as Record<string, unknown>)
      : {}
  const now = new Date().toISOString()
  const metadata: PlanMetadata = {
    created_at: typeof rawMeta.created_at === 'string' ? rawMeta.created_at : now,
    updated_at: typeof rawMeta.updated_at === 'string' ? rawMeta.updated_at : now,
    version: typeof rawMeta.version === 'number' ? rawMeta.version : 1,
    ...(rawMeta.goals_need_tasks === true ? { goals_need_tasks: true } : {}),
  }

  return computeTaskReadiness({
    plan_id: slug,
    title,
    intent,
    done_when,
    decisions_needed,
    risks,
    out_of_scope,
    tasks,
    metadata,
  })
}

/**
 * Read the canonical JSON plan. Returns null if absent.
 * Automatically normalizes minor schema variations (single options, string criteria, owner aliases).
 */
export async function readPlan(cwd = process.cwd(), slug: string): Promise<DeepworkPlan | null> {
  const path = deepworkPlanJsonPath(cwd, slug)
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null
    }
    throw err
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err: unknown) {
    throw new Error(`Plan '${slug}' in ${path} is not valid JSON: ${(err as Error).message}`)
  }

  const result = DeepworkPlanSchema.safeParse(parsed)
  if (result.success) {
    return result.data
  }

  try {
    const normalized = normalizePlanData(parsed, slug)
    const repairedResult = DeepworkPlanSchema.safeParse(normalized)
    if (repairedResult.success) {
      return repairedResult.data
    }
  } catch {
    // fall through to schema issue reporting
  }

  const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ')
  throw new Error(`Plan '${slug}' in ${path} does not match the plan schema: ${issues}`)
}

const planLocks = new Map<string, Promise<unknown>>()

/**
 * Execute an async operation with serialized exclusivity per plan slug.
 * Prevents concurrent read-modify-write race conditions and clashing tempfiles.
 */
export async function withPlanLock<T>(cwd: string, slug: string, fn: () => Promise<T>): Promise<T> {
  const key = `${cwd}::${slug}`
  const prev = planLocks.get(key) ?? Promise.resolve()
  let resolveCurrent: (() => void) | undefined
  const current = new Promise<void>((resolve) => {
    resolveCurrent = resolve
  })
  planLocks.set(key, current)
  try {
    await prev
    return await fn()
  } finally {
    resolveCurrent?.()
    if (planLocks.get(key) === current) {
      planLocks.delete(key)
    }
  }
}

/**
 * Write the canonical JSON plan atomically and update PLAN.md projection.
 */
export async function writePlan(
  cwd = process.cwd(),
  plan: DeepworkPlan,
  language: UserLanguage = userLanguage(),
): Promise<void> {
  const dir = deepworkPlanDir(cwd, plan.plan_id)
  await mkdir(dir, { recursive: true })

  const normalized = computeTaskReadiness({
    ...plan,
    metadata: {
      ...plan.metadata,
      updated_at: new Date().toISOString(),
      version: (plan.metadata.version || 1) + 1,
    },
  })

  const randomSuffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`

  // Atomic write for plan.json
  const jsonPath = deepworkPlanJsonPath(cwd, plan.plan_id)
  const jsonTmp = `${jsonPath}.tmp.${randomSuffix}`
  await writeFile(jsonTmp, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  await rename(jsonTmp, jsonPath)

  // Projection write for PLAN.md
  const mdPath = deepworkPlanMdPath(cwd, plan.plan_id)
  const mdTmp = `${mdPath}.tmp.${randomSuffix}`
  const mdContent = generateMarkdownDocument(normalized, language)
  await writeFile(mdTmp, mdContent, 'utf8')
  await rename(mdTmp, mdPath)
}

/**
 * Append an entry to the journal event log.
 */
export async function appendJournal(
  cwd = process.cwd(),
  slug: string,
  event: JournalEvent,
): Promise<void> {
  const dir = deepworkPlanDir(cwd, slug)
  await mkdir(dir, { recursive: true })
  const journalPath = deepworkJournalPath(cwd, slug)
  const line = `${JSON.stringify(event)}\n`
  await appendFile(journalPath, line, 'utf8')
}

/**
 * Read all events from the journal log.
 */
export async function readJournal(cwd = process.cwd(), slug: string): Promise<JournalEvent[]> {
  const journalPath = deepworkJournalPath(cwd, slug)
  try {
    const raw = await readFile(journalPath, 'utf8')
    return raw
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as JournalEvent)
  } catch {
    return []
  }
}

export interface TaskLaunchGuardResult {
  readonly ok: boolean
  readonly reasons: readonly string[]
}

/**
 * PR8 fail-closed launch guard: a spec-dependent step must not launch
 * (`pending`/`ready` -> `in_progress`) while plan decisions are pending, or
 * while the spec is empty (plan `done_when` AND the task's acceptance both
 * empty), while a dependency is open, or while a goal has no task. Pure — the enforcement point is `updateTaskState` below.
 */
export function evaluateTaskLaunchGuard(plan: DeepworkPlan, taskId: string): TaskLaunchGuardResult {
  const reasons: string[] = []
  const task = plan.tasks.find((t) => t.id === taskId)
  if (!task) {
    return { ok: false, reasons: [`task "${taskId}" not found in plan "${plan.plan_id}"`] }
  }
  const pendingDecisions = plan.decisions_needed.filter((d) => d.status === 'pending')
  if (pendingDecisions.length > 0) {
    reasons.push(
      `launch guard: ${pendingDecisions.length} pending decision(s) (${pendingDecisions.map((d) => d.id).join(', ')}) block step launch`,
    )
  }
  if (plan.done_when.length === 0 && task.acceptance.length === 0) {
    reasons.push('launch guard: spec empty (plan done_when and task acceptance both empty)')
  }
  const open = openDependencies(plan, task)
  if (open.length > 0) {
    reasons.push(`launch guard: ${taskId} depends on ${open.join(', ')}, not done yet`)
  }
  const goals = plan.metadata.goals_need_tasks === true ? uncoveredGoals(plan) : []
  if (goals.length > 0) {
    reasons.push(
      `launch guard: goal(s) without a task: ${describeGoals(goals)}. Say which task delivers ` +
        'each one with `update_task` and `covers`, or add a task with `add_tasks`',
    )
  }
  return { ok: reasons.length === 0, reasons }
}

export interface UpdateTaskOptions extends EvidenceInput {
  readonly language?: UserLanguage | undefined
  /** Goals the task delivers; replaces the list it had. */
  readonly covers?: readonly unknown[] | undefined
}

/**
 * Append tasks to an existing plan, for a goal nobody covers or a fix that a
 * review asked for.
 */
export async function addPlanTasks(
  cwd: string,
  slug: string,
  tasks: readonly unknown[],
  language: UserLanguage = 'en',
): Promise<{ plan: DeepworkPlan; added: string[] }> {
  return withPlanLock(cwd, slug, async () => {
    const plan = await readPlan(cwd, slug)
    if (!plan) throw new Error(`Deepwork plan "${slug}" not found`)
    const taken = new Set(plan.tasks.map((task) => task.id))
    const fresh = normalizePlanData({ done_when: plan.done_when, tasks }, slug).tasks.map(
      (task) => ({
        ...task,
        state: 'pending' as const,
      }),
    )
    for (const [index, task] of fresh.entries()) {
      const given = (tasks[index] as { id?: unknown } | null)?.id
      if (given === undefined) {
        let next = taken.size + 1
        while (taken.has(`T${String(next).padStart(2, '0')}`)) next++
        task.id = `T${String(next).padStart(2, '0')}`
      }
      if (taken.has(task.id)) throw new Error(`Task "${task.id}" already exists in plan "${slug}"`)
      taken.add(task.id)
    }
    const added = fresh.map((task) => task.id)
    await writePlan(cwd, { ...plan, tasks: [...plan.tasks, ...fresh] }, language)
    await appendJournal(cwd, slug, {
      type: 'tasks_added',
      timestamp: new Date().toISOString(),
      payload: { tasks: added },
    })
    const next = await readPlan(cwd, slug)
    if (!next) throw new Error(`Deepwork plan "${slug}" not found`)
    return { plan: next, added }
  })
}

/**
 * Update the state of a specific task and persist both plan and journal.
 */
export async function updateTaskState(
  cwd = process.cwd(),
  slug: string,
  taskId: string,
  state: TaskState | undefined,
  result?: { summary?: string; verified_at?: string; artifacts?: string[] },
  options: UpdateTaskOptions = {},
): Promise<DeepworkPlan> {
  return withPlanLock(cwd, slug, async () => {
    const plan = await readPlan(cwd, slug)
    if (!plan) {
      throw new Error(`Deepwork plan "${slug}" not found`)
    }

    const taskIndex = plan.tasks.findIndex((t) => t.id === taskId)
    const existingTask = plan.tasks[taskIndex]
    if (taskIndex === -1 || !existingTask) {
      throw new Error(`Task "${taskId}" not found in plan "${slug}"`)
    }

    // PR8 launch guard (fail-closed). A task already started, or reopened after
    // it was done, is not launched again.
    if (
      state === 'in_progress' &&
      existingTask.state !== 'in_progress' &&
      existingTask.state !== 'done'
    ) {
      const guard = evaluateTaskLaunchGuard(plan, taskId)
      if (!guard.ok) {
        throw new Error(guard.reasons.join('; '))
      }
    }

    const covers = options.covers && resolveGoalRefs(plan, options.covers)
    const updatedResult = result
      ? { ...(existingTask.result ?? {}), ...result }
      : existingTask.result

    const updatedTask: PlanTask = {
      ...existingTask,
      state: state ?? existingTask.state,
      ...(covers === undefined ? {} : { covers }),
      ...(updatedResult !== undefined ? { result: updatedResult } : {}),
    }

    if (state === 'done' && existingTask.state !== 'done') {
      // Without criteria, what the agent says it delivered is the evidence.
      if (updatedTask.acceptance.length === 0) {
        updatedTask.result = {
          ...updatedTask.result,
          evidence: buildEvidence({
            ...options,
            proof: options.proof ?? updatedTask.result?.summary,
          }),
        }
      }
      const missing = missingForDone(plan, updatedTask)
      if (missing.length > 0) {
        throw new Error(
          `Task "${taskId}" is not done yet: ${missing.join('; ')}. Verify each criterion with ` +
            '`verify_acceptance` and its evidence; the task is marked done with the last one.',
        )
      }
    }

    const updatedTasks = [...plan.tasks]
    updatedTasks[taskIndex] = updatedTask

    const nextPlan: DeepworkPlan = { ...plan, tasks: updatedTasks }
    await writePlan(cwd, nextPlan, options.language)

    await appendJournal(cwd, slug, {
      type: state === undefined ? 'goals_covered' : 'task_state_changed',
      timestamp: new Date().toISOString(),
      payload: { taskId, state, result, ...(covers === undefined ? {} : { covers }) },
    })

    return (await readPlan(cwd, slug)) ?? nextPlan
  })
}

const deepworkReflexController = new ThemisReflexController({ maxRetries: 2 })

/**
 * Record verification of an acceptance criterion.
 * Emits a cryptographic Execution Proof Receipt on PantheonBus when verified,
 * and evaluates failed checks through ThemisReflexController for self-healing.
 */
export async function verifyTaskAcceptance(
  cwd = process.cwd(),
  slug: string,
  taskId: string,
  checkIndex: number,
  verified: boolean,
  proof?: string,
  options: Omit<EvidenceInput, 'proof'> & { readonly language?: UserLanguage | undefined } = {},
): Promise<DeepworkPlan> {
  return withPlanLock(cwd, slug, async () => {
    const plan = await readPlan(cwd, slug)
    if (!plan) {
      throw new Error(`Deepwork plan "${slug}" not found`)
    }

    const taskIndex = plan.tasks.findIndex((t) => t.id === taskId)
    const task = plan.tasks[taskIndex]
    if (taskIndex === -1 || !task) {
      throw new Error(`Task "${taskId}" not found in plan "${slug}"`)
    }

    const currentAcc = task.acceptance[checkIndex]
    if (!currentAcc) {
      throw new Error(`Acceptance criterion index ${checkIndex} not found in task "${taskId}"`)
    }

    const runsACommand = currentAcc.kind === 'test' || currentAcc.kind === 'command'
    const evidence = verified
      ? buildEvidence({ ...options, proof }, runsACommand ? currentAcc.check : undefined)
      : undefined
    const updatedAcceptance = [...task.acceptance]
    const resolvedProof =
      proof ?? (evidence?.command === undefined ? currentAcc.proof : `${evidence.command} → exit 0`)
    const { evidence: _previous, ...criterion } = currentAcc
    updatedAcceptance[checkIndex] = {
      ...criterion,
      verified,
      ...(resolvedProof !== undefined ? { proof: resolvedProof } : {}),
      ...(evidence !== undefined ? { evidence } : {}),
    }

    const allVerified = updatedAcceptance.every((acc) => acc.verified)
    const verifiedTask: PlanTask = { ...task, acceptance: updatedAcceptance }
    if (missingForDone(plan, verifiedTask).length === 0) verifiedTask.state = 'done'
    // A criterion that stopped passing reopens the task.
    else if (!verified && task.state === 'done') verifiedTask.state = 'in_progress'

    const updatedTasks = [...plan.tasks]
    updatedTasks[taskIndex] = verifiedTask

    const nextPlan: DeepworkPlan = { ...plan, tasks: updatedTasks }
    await writePlan(cwd, nextPlan, options.language)

    const taskKey = `${slug}:${taskId}`
    const agentId = task.agent ?? 'specialist'
    let receiptId: string | undefined
    let reflexAction: string | undefined

    try {
      if (verified) {
        deepworkReflexController.evaluate(taskKey, agentId, [])
        const receipt = createExecutionReceipt({
          taskID: taskKey,
          agent: agentId,
          files: [
            { path: `${slug}/${taskId}#${checkIndex}`, content: resolvedProof ?? 'verified' },
          ],
          testSlice: {
            command: evidence?.command ?? currentAcc.check,
            exitCode: 0,
            durationMs: 0,
          },
        })
        receiptId = receipt.receiptId
      } else {
        const decision = deepworkReflexController.evaluate(taskKey, agentId, [
          {
            file: `${slug}/${taskId}`,
            error: resolvedProof ?? `Acceptance check #${checkIndex} failed: ${currentAcc.check}`,
          },
        ])
        reflexAction = decision.action
      }
    } catch {
      /* best-effort bus telemetry */
    }

    await appendJournal(cwd, slug, {
      type: 'acceptance_verified',
      timestamp: new Date().toISOString(),
      payload: {
        taskId,
        checkIndex,
        verified,
        proof,
        allVerified,
        ...(evidence ? { evidence } : {}),
        ...(receiptId ? { receiptId } : {}),
        ...(reflexAction ? { reflexAction } : {}),
      },
    })

    return (await readPlan(cwd, slug)) ?? nextPlan
  })
}

/**
 * Resolve a decision in the plan.
 */
export async function resolvePlanDecision(
  cwd = process.cwd(),
  slug: string,
  decisionId: string,
  chosen: string,
  language?: UserLanguage,
): Promise<DeepworkPlan> {
  return withPlanLock(cwd, slug, async () => {
    const plan = await readPlan(cwd, slug)
    if (!plan) {
      throw new Error(`Deepwork plan "${slug}" not found`)
    }

    const decIndex = plan.decisions_needed.findIndex((d) => d.id === decisionId)
    const existingDec = plan.decisions_needed[decIndex]
    if (decIndex === -1 || !existingDec) {
      throw new Error(`Decision "${decisionId}" not found in plan "${slug}"`)
    }

    const updatedDecisions = [...plan.decisions_needed]
    updatedDecisions[decIndex] = {
      ...existingDec,
      chosen,
      choice: chosen,
      status: 'resolved',
      resolved_at: new Date().toISOString(),
    }

    const nextPlan: DeepworkPlan = { ...plan, decisions_needed: updatedDecisions }
    await writePlan(cwd, nextPlan, language)

    await appendJournal(cwd, slug, {
      type: 'decision_resolved',
      timestamp: new Date().toISOString(),
      payload: { decisionId, chosen },
    })

    return (await readPlan(cwd, slug)) ?? nextPlan
  })
}

/**
 * List all available deepwork plans in the workspace.
 */
export async function listPlans(cwd = process.cwd()): Promise<
  Array<{
    slug: string
    title: string
    tasks_count: number
    done_count: number
    updated_at: string
  }>
> {
  const root = deepworkRootDir(cwd)
  if (!existsSync(root)) return []

  const entries = await readdir(root, { withFileTypes: true })
  const result: Array<{
    slug: string
    title: string
    tasks_count: number
    done_count: number
    updated_at: string
  }> = []

  for (const entry of entries) {
    if (entry.isDirectory()) {
      const plan = await readPlan(cwd, entry.name)
      if (plan) {
        result.push({
          slug: plan.plan_id,
          title: plan.title,
          tasks_count: plan.tasks.length,
          done_count: plan.tasks.filter((t) => t.state === 'done').length,
          updated_at: plan.metadata.updated_at,
        })
      }
    }
  }

  return result
}
