/** V2 caller/target policy and one-shot host tool-origin correlation. */
import { canonicalAgentName } from './agent-names.mjs'

export const PANTHEON_AGENTS: ReadonlySet<string> = new Set([
  'zeus',
  'athena',
  'apollo',
  'brontes',
  'aphrodite',
  'demeter',
  'themis',
  'iris',
])

/**
 * Host built-ins a Pantheon caller may never delegate to, with or without a
 * project file shadowing the name. Checked before any filesystem access and
 * again at every composition point (defense in depth against a predicate
 * that wrongly vouches for them).
 */
export const DENIED_DELEGATION_TARGETS: ReadonlySet<string> = new Set(['general', 'explore'])

/**
 * PR8 Tier-1 counselor exception (scoped, opt-in): an ephemeral `counselor`
 * session at delegation depth 1 may CONSULT the two bounded read-only peers.
 * This never widens the canonical matrix for any real roster caller
 * (`athena`/`brontes` still reach `apollo` only), never admits the denied
 * host built-ins, and never applies beyond depth 1 — the composition layer
 * must pass `counselorDepth: 1` explicitly; omitted means no exception.
 */
export const COUNSELOR_CALLER = 'counselor'
export const COUNSELOR_CONSULT_TARGETS: ReadonlySet<string> = new Set(['apollo', 'themis'])

export interface CallerTargetOptions {
  /** Delegation depth of a counselor session; only exactly 1 earns the exception. */
  readonly counselorDepth?: number
}

/** True only for the scoped depth-1 counselor consult (apollo/themis). */
export function isCounselorConsult(
  caller: string | undefined,
  target: string | undefined,
  options?: CallerTargetOptions,
): boolean {
  return (
    options?.counselorDepth === 1 &&
    caller === COUNSELOR_CALLER &&
    target !== undefined &&
    COUNSELOR_CONSULT_TARGETS.has(target)
  )
}

/**
 * Injected admission predicate for NON-canonical targets (project-local
 * custom agents). Omitted = deny every non-canonical target, so any caller
 * that does not wire the resolver stays fail-closed.
 */
export type NonCanonicalTargetPredicate = (target: string) => boolean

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
  private readonly isAllowedNonCanonicalTarget: NonCanonicalTargetPredicate

  constructor(options?: {
    isAllowedNonCanonicalTarget?: NonCanonicalTargetPredicate | undefined
  }) {
    this.isAllowedNonCanonicalTarget = options?.isAllowedNonCanonicalTarget ?? (() => false)
  }

  /** Canonical, or a non-canonical target the injected predicate vouches for. */
  private isManagedTarget(target: string): boolean {
    if (PANTHEON_AGENTS.has(target)) return true
    if (DENIED_DELEGATION_TARGETS.has(target)) return false
    return this.isAllowedNonCanonicalTarget(target)
  }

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
      !this.isManagedTarget(target) ||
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
  return valueNormalized.length === 0 ? undefined : canonicalAgentName(valueNormalized)
}

/** Extract the target from the host's resource string or `{ target }` entry. */
export function v2ResourceTarget(resource: unknown): string | undefined {
  if (typeof resource === 'string') return agentName(resource)
  if (resource === null || typeof resource !== 'object' || Array.isArray(resource)) return undefined
  return agentName((resource as { target?: unknown }).target)
}

/**
 * Enforce the canonical V2 caller->target delegation matrix:
 * - `zeus` -> any agent
 * - `athena` / `brontes` -> `apollo` only
 * - any other caller -> denied
 *
 * The matrix only governs Pantheon targets; `evaluateV2Delegation` rejects
 * unmanaged targets for Pantheon callers before this predicate runs, and a
 * custom (non-canonical) target is admitted for zeus callers only.
 */
export function isCallerAllowedToTarget(
  caller: string,
  target: string,
  options?: CallerTargetOptions,
): boolean {
  const normalizedCaller = agentName(caller)
  const normalizedTarget = agentName(target)
  if (normalizedCaller === undefined || normalizedTarget === undefined) return false
  // Denied built-ins are denied even for the counselor exception.
  if (DENIED_DELEGATION_TARGETS.has(normalizedTarget)) return false
  if (isCounselorConsult(normalizedCaller, normalizedTarget, options)) return true
  return (
    normalizedCaller === 'zeus' ||
    ((normalizedCaller === 'athena' || normalizedCaller === 'brontes') &&
      normalizedTarget === 'apollo')
  )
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
  options?: {
    isAllowedNonCanonicalTarget?: NonCanonicalTargetPredicate | undefined
    counselorDepth?: number
  },
): V2DelegationDecision {
  const isAllowedNonCanonicalTarget: NonCanonicalTargetPredicate =
    options?.isAllowedNonCanonicalTarget ?? (() => false)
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
  // Non-canonical targets the injected predicate vouches for (valid project
  // agents) are managed exactly like canonical ones from here on; denied
  // built-ins stay unmanaged even if the predicate wrongly returns true.
  const customTargets = targets.filter(
    (target) =>
      !PANTHEON_AGENTS.has(target) &&
      !DENIED_DELEGATION_TARGETS.has(target) &&
      isAllowedNonCanonicalTarget(target),
  )
  const managedTargets = [...pantheonTargets, ...customTargets]
  if (managedTargets.length === 0) {
    // Host built-ins (`general`, `explore`) are host-owned ONLY for callers
    // outside the roster: `native-to-native` delegation is not Pantheon's to
    // decide. A Pantheon caller is different — Zeus holds `task: {'*': allow}`
    // on the host side, so returning `passthrough` here let it dispatch the
    // very built-ins the policy names FORBIDDEN. `event.agent` is the caller
    // identity the host attaches to the permission event; when it is absent
    // the target stays host-owned. Scoped to delegation-shaped actions so a
    // non-delegation resource never trips a roster check, and deny-only (it
    // can never widen admission).
    const action = typeof event.action === 'string' ? event.action.trim() : ''
    if (action !== 'subagent' && action !== 'task') return 'passthrough'
    const caller = agentName(event.agent)
    if (caller !== undefined && PANTHEON_AGENTS.has(caller)) return 'deny'
    // A counselor session (composition-asserted via counselorDepth) is denied
    // the host built-ins outright — `general`/`explore` stay denied at any depth.
    if (options?.counselorDepth !== undefined) return 'deny'
    return 'passthrough'
  }
  if (event.action !== 'subagent' || targets.length !== 1 || origin === undefined) return 'deny'
  const sessionID = typeof event.sessionID === 'string' ? event.sessionID : undefined
  const caller = agentName(origin.caller)
  if (
    sessionID === undefined ||
    session === undefined ||
    session.id !== sessionID ||
    caller === undefined ||
    origin.sessionID !== sessionID ||
    origin.target !== managedTargets[0]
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
  // Child sessions cannot delegate — except the scoped depth-1 counselor
  // consult (apollo/themis), which is the single PR8 exception. The origin,
  // session, and source correlation checks above still apply in full.
  const counselorConsult = isCounselorConsult(caller, managedTargets[0], options)
  if (session.parentID !== undefined && session.parentID !== null && !counselorConsult) {
    return 'deny'
  }

  // Canonical targets keep the existing matrix untouched. A custom
  // (non-canonical) target is reachable by zeus only — it inherits the
  // "any target" tier, and no other caller gains a new edge.
  return managedTargets.every((target) =>
    PANTHEON_AGENTS.has(target)
      ? isCallerAllowedToTarget(caller, target, options)
      : caller === 'zeus',
  )
    ? 'allow'
    : 'deny'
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
  /** Number of genuinely independent, non-overlapping workstreams (>= 2 favors parallelization). */
  independentWorkstreams?: number
  /** True when broad read-only discovery, noisy logs/tests, or unbiased review benefits from isolated context. */
  needsContextIsolation?: boolean
  /** True when work shares heavy single-module context where handoffs break KV/prompt cache and lose state. */
  sharedContextHeavy?: boolean
}

export interface ReviewCycleSpec {
  reviewer: 'themis'
  mode: 'inline-self-check' | 'cycle'
  maxIterations: number
  escalateTo: 'zeus'
  steps: readonly string[]
  trigger: string
}

export interface DeepWorkAssessment {
  required: boolean
  reasons: readonly string[]
}

export interface ParallelizationAssessment {
  parallelize: boolean
  recommendedWorkers: number
  reason: string
}

export interface CachePreservationPlan {
  preservePromptCache: boolean
  keepStaticPrefix: boolean
  avoidMidSessionAgentSwitch: boolean
  appendDynamicContextAtTail: boolean
  reason: string
}

export interface WorkflowSelection {
  workflow: WorkflowMode
  defaultSkill: 'fast-path-execution' | 'spec-driven-development'
  preferSkillOverPersona: boolean
  skipAthenaPlanning: boolean
  skipCouncil: boolean
  deepWork: DeepWorkAssessment
  parallelization: ParallelizationAssessment
  cacheStrategy: CachePreservationPlan
  reviewCycle: ReviewCycleSpec
  reason: string
}

const FAST_PATH_MAX_FILES = 2
const FAST_PATH_MAX_DIFF_LINES = 50
const DEFAULT_THEMIS_CYCLE_ITERATIONS = 2

/**
 * Evaluate whether deepwork (`deep-track` / `spec-driven-development`) is actually needed
 * based on scope, ambiguity, risk, and architectural sensitivity.
 */
export function assessDeepWorkNeed(input: BoundedTaskInput): DeepWorkAssessment {
  const reasons: string[] = []
  if (input.explicitPlanRequested) reasons.push('explicit-plan-requested')
  if (input.ambiguous) reasons.push('ambiguous-scope')
  if (!Number.isFinite(input.touchedFilesCount) || input.touchedFilesCount < 0) {
    reasons.push('invalid-file-count')
  } else if (input.touchedFilesCount > FAST_PATH_MAX_FILES) {
    reasons.push('files>2')
  }
  if (
    input.estimatedDiffLines !== undefined &&
    (!Number.isFinite(input.estimatedDiffLines) ||
      input.estimatedDiffLines > FAST_PATH_MAX_DIFF_LINES)
  ) {
    reasons.push('diff>50')
  }
  if (input.hasSchemaMigration) reasons.push('schema-migration')
  if (input.hasAuthOrSecurityChange) reasons.push('auth-or-security')
  if (input.hasBreakingApiChange) reasons.push('breaking-api')
  if (input.risk === 'medium' || input.risk === 'high') reasons.push(`risk=${input.risk}`)
  return {
    required: reasons.length > 0,
    reasons,
  }
}

/**
 * Evaluate whether multi-agent parallelization is justified.
 * It pays off only for >= 2 independent, non-overlapping workstreams. Coupling wins over the
 * workstream count: shared-context work stays on one agent. Context isolation is a reason to use
 * one child, not a team. Evidence: arXiv 2609.19759, 2610.10263.
 */
export function assessParallelization(input: BoundedTaskInput): ParallelizationAssessment {
  const streams =
    typeof input.independentWorkstreams === 'number' &&
    Number.isFinite(input.independentWorkstreams)
      ? Math.max(1, Math.floor(input.independentWorkstreams))
      : 1

  if (input.sharedContextHeavy) {
    return {
      parallelize: false,
      recommendedWorkers: 1,
      reason:
        'Shared-context work: keep on a single agent to avoid handoff tax and preserve prompt KV cache',
    }
  }

  if (streams >= 2) {
    const capped = Math.min(streams, 4)
    return {
      parallelize: true,
      recommendedWorkers: capped,
      reason: `${streams} independent non-overlapping workstreams justify ${capped} parallel workers`,
    }
  }

  if (input.needsContextIsolation) {
    return {
      parallelize: false,
      recommendedWorkers: 1,
      reason:
        'Context isolation requested (broad discovery, noisy output, or independent review): use one isolated subagent',
    }
  }

  return {
    parallelize: false,
    recommendedWorkers: 1,
    reason:
      'Single cohesive workstream: single-agent execution avoids 4x-15x multi-agent token overhead and keeps prefix cache warm',
  }
}

/**
 * Build a prompt/KV cache preservation plan for the selected workflow.
 */
export function buildCachePreservationPlan(
  workflow: WorkflowMode,
  parallelize: boolean,
): CachePreservationPlan {
  if (workflow === 'fast-path' && !parallelize) {
    return {
      preservePromptCache: true,
      keepStaticPrefix: true,
      avoidMidSessionAgentSwitch: true,
      appendDynamicContextAtTail: true,
      reason:
        'Fast-path single-agent keeps system/tool prefix byte-identical and avoids mid-session agent switches',
    }
  }
  return {
    preservePromptCache: true,
    keepStaticPrefix: true,
    avoidMidSessionAgentSwitch: !parallelize,
    appendDynamicContextAtTail: true,
    reason: parallelize
      ? 'Keep each worker prefix static and append task/ledger deltas at the tail to maximize KV cache hits across turns'
      : 'Keep primary prefix static and append dynamic state at the tail while gating @themis review',
  }
}

/**
 * Determine whether a task satisfies the boundedness criteria for fast-path-execution.
 * Bounded tasks touch <= 2 files, <= 50 diff lines (when estimated), carry low risk,
 * and have clear, non-ambiguous scope without an explicit plan/deepwork request.
 */
export function isBoundedTask(input: BoundedTaskInput): boolean {
  return !assessDeepWorkNeed(input).required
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
 * spawning extra domain personas, preserving prompt KV cache, and modeling any required review as a @themis cycle.
 */
export function selectDelegationWorkflow(input: BoundedTaskInput): WorkflowSelection {
  const deepWork = assessDeepWorkNeed(input)
  const parallelization = assessParallelization(input)

  if (!deepWork.required) {
    const reviewRequired = input.requiresReview === true
    const cacheStrategy = buildCachePreservationPlan('fast-path', parallelization.parallelize)
    return {
      workflow: 'fast-path',
      defaultSkill: 'fast-path-execution',
      preferSkillOverPersona: true,
      skipAthenaPlanning: true,
      skipCouncil: true,
      deepWork,
      parallelization,
      cacheStrategy,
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

  const cacheStrategy = buildCachePreservationPlan('deep-track', parallelization.parallelize)
  return {
    workflow: 'deep-track',
    defaultSkill: 'spec-driven-development',
    preferSkillOverPersona: true,
    // Athena is explicit-request only (src/agents/zeus.md); size and risk buy review, not a plan.
    skipAthenaPlanning: input.explicitPlanRequested !== true,
    skipCouncil: true,
    deepWork,
    parallelization,
    cacheStrategy,
    reviewCycle: createReviewCycle({
      required: true,
      trigger: deepWork.reasons.join(', ') || 'unbounded-task',
    }),
    reason: `Unbounded or sensitive task (${deepWork.reasons.join(', ') || 'scope-exceeded'}): routing via deep-track with @themis review cycle`,
  }
}
