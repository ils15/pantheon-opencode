/** V2 caller/target policy and one-shot host tool-origin correlation. */

export const PANTHEON_AGENTS: ReadonlySet<string> = new Set([
  'zeus',
  'athena',
  'apollo',
  'hermes',
  'aphrodite',
  'demeter',
  'themis',
  'iris',
])

export interface V2PermissionEvent {
  sessionID?: unknown
  action?: unknown
  resources?: unknown
  /** Optional event identity is cross-checked against the host tool event. */
  agent?: unknown
  source?: unknown
  /** Mutable decision fields exposed by OpenCode V2's evaluate hook. */
  effect?: unknown
  message?: unknown
}

export interface V2SubagentOrigin {
  sessionID: string
  messageID: string
  callID: string
  caller: string
  target: string
}

interface StoredV2SubagentOrigin extends V2SubagentOrigin {
  capturedAt: number
}

const ORIGIN_TTL_MS = 60_000
const MAX_PENDING_ORIGINS = 256

function originKey(sessionID: string, messageID: string, callID: string): string {
  return JSON.stringify([sessionID, messageID, callID])
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

/**
 * One-shot correlation between the host's tool.execute.before event and the
 * permission evaluation emitted from inside that same native tool call.
 * Entries are short-lived and bounded; missing, stale, or uncorrelated origin
 * data can only make admission fail closed.
 */
export class V2SubagentOriginRegistry {
  private readonly entries = new Map<string, StoredV2SubagentOrigin>()

  capture(rawEvent: unknown, now = Date.now()): V2SubagentOrigin | undefined {
    this.prune(now)
    if (rawEvent === null || typeof rawEvent !== 'object' || Array.isArray(rawEvent)) {
      return undefined
    }
    const event = rawEvent as {
      tool?: unknown
      sessionID?: unknown
      messageID?: unknown
      id?: unknown
      agent?: unknown
      input?: unknown
    }
    if (event.tool !== 'subagent' || event.input === null || typeof event.input !== 'object') {
      return undefined
    }
    const input = event.input as { agent?: unknown }
    const sessionID = nonEmptyString(event.sessionID)
    const messageID = nonEmptyString(event.messageID)
    const callID = nonEmptyString(event.id)
    const caller = agentName(event.agent)
    const target = agentName(input.agent)
    if (
      sessionID === undefined ||
      messageID === undefined ||
      callID === undefined ||
      caller === undefined ||
      target === undefined ||
      !PANTHEON_AGENTS.has(target) ||
      this.entries.size >= MAX_PENDING_ORIGINS
    ) {
      return undefined
    }

    const origin = { sessionID, messageID, callID, caller, target }
    this.entries.set(originKey(sessionID, messageID, callID), { ...origin, capturedAt: now })
    return origin
  }

  /** Remove and return the matching origin, so one tool event authorizes once. */
  consume(event: V2PermissionEvent, now = Date.now()): V2SubagentOrigin | undefined {
    this.prune(now)
    const source = event.source as { type?: unknown; messageID?: unknown; id?: unknown } | undefined
    if (source?.type !== 'tool') return undefined
    const sessionID = nonEmptyString(event.sessionID)
    const messageID = nonEmptyString(source.messageID)
    const callID = nonEmptyString(source.id)
    if (sessionID === undefined || messageID === undefined || callID === undefined) return undefined
    const key = originKey(sessionID, messageID, callID)
    const origin = this.entries.get(key)
    this.entries.delete(key)
    if (origin === undefined) return undefined
    const { capturedAt: _capturedAt, ...result } = origin
    return result
  }

  /** Cleanup when a subagent tool exits without reaching permission.evaluate. */
  forget(rawEvent: unknown): void {
    if (rawEvent === null || typeof rawEvent !== 'object' || Array.isArray(rawEvent)) return
    const event = rawEvent as {
      tool?: unknown
      sessionID?: unknown
      messageID?: unknown
      id?: unknown
    }
    if (event.tool !== 'subagent') return
    const sessionID = nonEmptyString(event.sessionID)
    const messageID = nonEmptyString(event.messageID)
    const callID = nonEmptyString(event.id)
    if (sessionID === undefined || messageID === undefined || callID === undefined) return
    this.entries.delete(originKey(sessionID, messageID, callID))
  }

  private prune(now: number): void {
    for (const [key, origin] of this.entries) {
      if (now - origin.capturedAt > ORIGIN_TTL_MS) this.entries.delete(key)
    }
  }
}

export interface AuthoritativeSession {
  id?: unknown
  parentID?: unknown
}

export type V2DelegationDecision = 'allow' | 'deny' | 'passthrough' | 'preserve-deny'

function agentName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const valueNormalized = value.trim().toLowerCase()
  return valueNormalized.length === 0 ? undefined : valueNormalized
}

/** Extract the target from the host's resource string or `{ target }` entry. */
export function v2ResourceTarget(resource: unknown): string | undefined {
  if (typeof resource === 'string') return agentName(resource)
  if (resource === null || typeof resource !== 'object' || Array.isArray(resource)) return undefined
  return agentName((resource as { target?: unknown }).target)
}

/**
 * Decide whether a permission evaluation is a Pantheon-managed delegation.
 * Native/custom-to-native/custom calls are left entirely to host permissions.
 */
export function evaluateV2Delegation(
  event: V2PermissionEvent,
  session: AuthoritativeSession | undefined,
  existingStatus?: unknown,
  origin?: V2SubagentOrigin,
): V2DelegationDecision {
  if (existingStatus === 'deny') return 'preserve-deny'

  if (!Array.isArray(event.resources)) return 'deny'
  if (event.resources.length === 0) {
    const action = typeof event.action === 'string' ? event.action.trim() : ''
    if (action !== '' && action !== 'subagent' && action !== 'task') {
      return 'passthrough'
    }
    return 'deny'
  }
  const rawTargets = event.resources.map(v2ResourceTarget)
  if (rawTargets.some((target) => target === undefined)) return 'deny'
  const targets = rawTargets.filter((target): target is string => target !== undefined)
  const pantheonTargets = targets.filter((target) => PANTHEON_AGENTS.has(target))
  if (pantheonTargets.length === 0) return 'passthrough'
  if (event.action !== 'subagent' || targets.length !== 1 || origin === undefined) return 'deny'
  const sessionID = typeof event.sessionID === 'string' ? event.sessionID : undefined
  const caller = agentName(origin.caller)
  if (
    sessionID === undefined ||
    session === undefined ||
    session.id !== sessionID ||
    caller === undefined ||
    origin.sessionID !== sessionID ||
    origin.target !== pantheonTargets[0]
  ) {
    return 'deny'
  }
  const source = event.source as { type?: unknown; messageID?: unknown; id?: unknown } | undefined
  if (
    source?.type !== 'tool' ||
    source.messageID !== origin.messageID ||
    source.id !== origin.callID
  ) {
    return 'deny'
  }
  const eventCaller = agentName(event.agent)
  if (eventCaller !== undefined && eventCaller !== caller) return 'deny'
  if (session.parentID !== undefined && session.parentID !== null) {
    return 'deny'
  }

  const callerMayTarget = (target: string): boolean =>
    caller === 'zeus' || ((caller === 'athena' || caller === 'hermes') && target === 'apollo')
  return pantheonTargets.every(callerMayTarget) ? 'allow' : 'deny'
}

export type WorkflowMode = 'fast-path' | 'deep-track'

export type TaskRiskLevel = 'low' | 'medium' | 'high'

export interface BoundedTaskInput {
  touchedFilesCount: number
  estimatedDiffLines?: number
  risk?: TaskRiskLevel
  hasSchemaMigration?: boolean
  hasAuthOrSecurityChange?: boolean
  hasBreakingApiChange?: boolean
  explicitPlanRequested?: boolean
  ambiguous?: boolean
  requiredSkills?: readonly string[]
  requiresReview?: boolean
}

export interface ReviewCycleSpec {
  reviewer: 'themis'
  mode: 'inline-self-check' | 'cycle'
  maxIterations: number
  escalateTo: 'zeus'
  steps: readonly string[]
  trigger: string
}

export interface WorkflowSelection {
  workflow: WorkflowMode
  defaultSkill: 'fast-path-execution' | 'spec-driven-development'
  preferSkillOverPersona: boolean
  skipAthenaPlanning: boolean
  skipCouncil: boolean
  reviewCycle: ReviewCycleSpec
  reason: string
}

const FAST_PATH_MAX_FILES = 2
const FAST_PATH_MAX_DIFF_LINES = 50
const DEFAULT_THEMIS_CYCLE_ITERATIONS = 2

/**
 * Determine whether a task satisfies the boundedness criteria for fast-path-execution.
 * Bounded tasks touch <= 2 files, <= 50 diff lines (when estimated), carry low risk,
 * and have clear, non-ambiguous scope without an explicit plan/deepwork request.
 */
export function isBoundedTask(input: BoundedTaskInput): boolean {
  if (input.explicitPlanRequested || input.ambiguous) return false
  if (input.hasSchemaMigration || input.hasAuthOrSecurityChange || input.hasBreakingApiChange) {
    return false
  }
  if (input.risk === 'medium' || input.risk === 'high') return false
  if (!Number.isFinite(input.touchedFilesCount) || input.touchedFilesCount < 0) return false
  if (input.touchedFilesCount > FAST_PATH_MAX_FILES) return false
  if (
    input.estimatedDiffLines !== undefined &&
    (!Number.isFinite(input.estimatedDiffLines) ||
      input.estimatedDiffLines > FAST_PATH_MAX_DIFF_LINES)
  ) {
    return false
  }
  return true
}

/**
 * Model review as a bounded cycle with @themis (`implement -> review -> remediate -> re-verify`)
 * for non-trivial or flagged changes, and inline self-check for low-risk bounded edits.
 */
export function createReviewCycle(
  options: { required?: boolean; maxIterations?: number; trigger?: string } = {},
): ReviewCycleSpec {
  const required = options.required ?? true
  const maxIterations = Math.max(1, options.maxIterations ?? DEFAULT_THEMIS_CYCLE_ITERATIONS)
  if (!required) {
    return {
      reviewer: 'themis',
      mode: 'inline-self-check',
      maxIterations,
      escalateTo: 'zeus',
      steps: ['implement', 'targeted-test-slice', 'report-receipt'],
      trigger: options.trigger ?? 'low-risk-bounded-edit',
    }
  }
  return {
    reviewer: 'themis',
    mode: 'cycle',
    maxIterations,
    escalateTo: 'zeus',
    steps: ['implement', 'themis-review', 'remediate-findings', 'themis-reverify'],
    trigger: options.trigger ?? 'risk-or-scope-escalation',
  }
}

/**
 * Select the default workflow for a task.
 * Bounded tasks default to `fast-path-execution`, favoring attached skills over
 * spawning extra domain personas and modeling any required review as a @themis cycle.
 */
export function selectDelegationWorkflow(input: BoundedTaskInput): WorkflowSelection {
  const bounded = isBoundedTask(input)
  if (bounded) {
    const reviewRequired = input.requiresReview === true
    return {
      workflow: 'fast-path',
      defaultSkill: 'fast-path-execution',
      preferSkillOverPersona: true,
      skipAthenaPlanning: true,
      skipCouncil: true,
      reviewCycle: createReviewCycle({
        required: reviewRequired,
        trigger: reviewRequired ? 'explicit-review-requested' : 'bounded-fast-path-default',
      }),
      reason:
        input.requiredSkills && input.requiredSkills.length > 0
          ? `Bounded task (<= ${FAST_PATH_MAX_FILES} files): defaulting to fast-path-execution with skill(s) [${input.requiredSkills.join(', ')}] on a single specialist`
          : `Bounded task (<= ${FAST_PATH_MAX_FILES} files): defaulting to fast-path-execution on a single specialist`,
    }
  }

  const triggers: string[] = []
  if (input.explicitPlanRequested) triggers.push('explicit-plan-requested')
  if (input.ambiguous) triggers.push('ambiguous-scope')
  if (input.touchedFilesCount > FAST_PATH_MAX_FILES) triggers.push('files>2')
  if (
    input.estimatedDiffLines !== undefined &&
    input.estimatedDiffLines > FAST_PATH_MAX_DIFF_LINES
  ) {
    triggers.push('diff>50')
  }
  if (input.hasSchemaMigration) triggers.push('schema-migration')
  if (input.hasAuthOrSecurityChange) triggers.push('auth-or-security')
  if (input.hasBreakingApiChange) triggers.push('breaking-api')
  if (input.risk === 'medium' || input.risk === 'high') triggers.push(`risk=${input.risk}`)

  return {
    workflow: 'deep-track',
    defaultSkill: 'spec-driven-development',
    preferSkillOverPersona: true,
    skipAthenaPlanning: false,
    skipCouncil: false,
    reviewCycle: createReviewCycle({
      required: true,
      trigger: triggers.join(', ') || 'unbounded-task',
    }),
    reason: `Unbounded or sensitive task (${triggers.join(', ') || 'scope-exceeded'}): routing via deep-track with @themis review cycle`,
  }
}
