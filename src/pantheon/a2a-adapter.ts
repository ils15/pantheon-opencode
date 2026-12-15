/**
 * a2a-adapter.ts — EXPERIMENTAL, library-level A2A adapter (v2.8.0, PR11).
 *
 * Generates A2A Agent Cards from the Pantheon roster and converts between
 * the step-ledger `StepState` vocabulary and A2A task states. This is a
 * pure library surface in v1 — deliberately NOT a serving surface:
 *
 *   - No HTTP/gRPC/SSE transport is implemented here. `cockpit-http` stays
 *     read-only and untouched; a serving endpoint that publishes these
 *     cards/tasks is an explicit follow-up (plugin wiring too).
 *   - Capabilities are therefore declared HONESTLY: `streaming: false`,
 *     `pushNotifications: false`. Push notifications, gRPC and SSE are
 *     out of scope for v1 and must never be advertised as supported.
 *   - The caller supplies the card `url` (the future endpoint). The
 *     builder never invents a default URL: a missing/empty url is a
 *     validation error.
 *
 * Forward mapping (StepState -> A2A) is AUTHORITATIVE and total over the
 * five-state `StepState` union (step-ledger.ts — read-only here, never
 * widened by this adapter):
 *
 *   pending                                 -> SUBMITTED
 *   in_progress                             -> WORKING
 *   done                                    -> COMPLETED
 *   rolled_back                             -> CANCELED
 *   blocked (any other reason)              -> FAILED
 *   blocked + awaiting_approval          -> INPUT_REQUIRED
 *   blocked + awaiting_auth              -> AUTH_REQUIRED
 *   approval checkpoint status=rejected     -> REJECTED
 *   expired awaiting_approval checkpoint    -> FAILED (with reason)
 *
 * Precedence when several signals coincide (highest first): REJECTED
 * (a rejected checkpoint is the authoritative terminal denial), then an
 * expired awaiting-approval checkpoint (only fails a task that is
 * `blocked` awaiting that approval), then AUTH_REQUIRED /
 * INPUT_REQUIRED overlays (only on a `blocked` step), then the base
 * state mapping above.
 *
 * `awaiting_auth` source: on this base the PR13 approval store persists
 * only `blockedReason: 'awaiting_approval'` (its loader rejects other
 * values). This adapter accepts `awaiting_auth` as INPUT METADATA — on
 * the step view (`blockedReason`) or on a structural checkpoint-like —
 * so a future auth gate can stamp it without a StepState change and
 * immediately surface AUTH_REQUIRED. Until such a gate exists, no
 * on-disk PR13 checkpoint can carry it; that asymmetry is intentional
 * and documented, not silently papered over.
 *
 * Reverse mapping (A2A -> StepState) is PARTIAL and lossy:
 *
 *   SUBMITTED      -> pending            (lossless)
 *   WORKING        -> in_progress        (lossless)
 *   INPUT_REQUIRED -> blocked + awaiting_approval overlay (lossless)
 *   AUTH_REQUIRED  -> blocked + awaiting_auth overlay
 *                     (overlay restored as metadata; the PR13 store
 *                     cannot persist it on this base, so a durable
 *                     round-trip today degrades to plain blocked)
 *   COMPLETED      -> done               (lossless)
 *   CANCELED       -> rolled_back        (LOSSY: an A2A cancellation is
 *                     not a git rollback; rollback provenance, ref and
 *                     timestamp are unrecoverable from the A2A state)
 *   FAILED         -> blocked            (LOSSY: the failure cause —
 *                     cascadeReason / blockedBy — has no StepState slot)
 *   REJECTED       -> blocked            (LOSSY: the rejection lives in
 *                     the approval checkpoint status, not the step;
 *                     approver/reason are unrecoverable from state alone)
 *
 * Callers that need the lossy fields must preserve them out-of-band
 * (e.g. the checkpoint record / task metadata this adapter emits).
 *
 * @module pantheon/a2a-adapter
 */

import type { StepState } from './step-ledger.ts'

// ------------------------------------------------------------------ constants

/** A2A protocol version this adapter emits and validates (spec v1.0.0). */
export const A2A_PROTOCOL_VERSION = '1.0.0'

/** Transports admitted by the A2A v1 Agent Card `preferredTransport` enum. */
export const A2A_TRANSPORTS = ['JSONRPC', 'GRPC', 'HTTP+JSON'] as const
export type A2aTransport = (typeof A2A_TRANSPORTS)[number]

/** The eight A2A v1 task states (TaskState enum). */
export const A2A_TASK_STATES = [
  'SUBMITTED',
  'WORKING',
  'INPUT_REQUIRED',
  'AUTH_REQUIRED',
  'COMPLETED',
  'CANCELED',
  'FAILED',
  'REJECTED',
] as const
export type A2aTaskState = (typeof A2A_TASK_STATES)[number]

/**
 * Blocked-reason overlays understood by this adapter. These are METADATA
 * on a step view / checkpoint-like, never a sixth StepState.
 * `awaiting_approval` is the PR13 store's persisted overlay;
 * `awaiting_auth` is accepted input metadata (see module header).
 */
export type A2aBlockedReason = 'awaiting_approval' | 'awaiting_auth'

// ------------------------------------------------------------------ agent card

export interface A2aAgentSkill {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly tags: readonly string[]
}

export interface A2aAgentCapabilities {
  /** Honest v1 support flags — always false until a transport exists. */
  readonly streaming: boolean
  readonly pushNotifications: boolean
}

export interface A2aAgentCard {
  readonly name: string
  readonly description: string
  readonly url: string
  readonly preferredTransport: A2aTransport
  readonly protocolVersion: string
  readonly capabilities: A2aAgentCapabilities
  readonly skills: readonly A2aAgentSkill[]
}

export interface BuildA2aAgentCardOptions {
  /** Caller-supplied endpoint URL. Required — never defaulted/invented. */
  readonly url: string
  /** Defaults to the spec default `JSONRPC` when omitted. */
  readonly preferredTransport?: A2aTransport
}

export interface A2aAgentCardValidationResult {
  readonly ok: boolean
  readonly errors: readonly string[]
  readonly card?: A2aAgentCard
}

/** Validation failure carrying the hand-rolled validator's error list. */
export class A2aValidationError extends Error {
  readonly errors: readonly string[]

  constructor(errors: readonly string[]) {
    super(errors.join('; '))
    this.name = 'A2aValidationError'
    this.errors = errors
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

/**
 * Hand-rolled Agent Card validator (no new dependency): required fields,
 * types, unique skill ids, transport enum, v1.0.0 protocol version.
 * `capabilities` is required as an object (the builder always emits it);
 * its two flags are type-checked booleans when present.
 */
export function validateA2aAgentCard(card: unknown): A2aAgentCardValidationResult {
  if (!isRecord(card)) {
    return { ok: false, errors: ['card: must be an object'] }
  }
  const errors: string[] = []

  if (!nonEmptyString(card.name)) errors.push('name: required non-empty string')
  if (!nonEmptyString(card.description)) errors.push('description: required non-empty string')

  if (!nonEmptyString(card.url)) {
    errors.push('url: required non-empty string (caller-supplied endpoint)')
  } else {
    try {
      new URL(card.url)
    } catch {
      errors.push('url: must be a valid URL')
    }
  }

  if (
    card.preferredTransport !== undefined &&
    !(A2A_TRANSPORTS as readonly string[]).includes(card.preferredTransport as string)
  ) {
    errors.push(`preferredTransport: must be one of ${A2A_TRANSPORTS.join('|')} when present`)
  }

  if (card.protocolVersion !== A2A_PROTOCOL_VERSION) {
    errors.push(`protocolVersion: must be '${A2A_PROTOCOL_VERSION}'`)
  }

  if (!isRecord(card.capabilities)) {
    errors.push('capabilities: required object')
  } else {
    for (const flag of ['streaming', 'pushNotifications'] as const) {
      const value = card.capabilities[flag]
      if (value !== undefined && typeof value !== 'boolean') {
        errors.push(`capabilities.${flag}: must be a boolean when present`)
      }
    }
  }

  if (!Array.isArray(card.skills)) {
    errors.push('skills: required array')
  } else {
    const seen = new Set<string>()
    card.skills.forEach((skill: unknown, i: number) => {
      if (!isRecord(skill)) {
        errors.push(`skills[${i}]: must be an object`)
        return
      }
      if (!nonEmptyString(skill.id)) {
        errors.push(`skills[${i}].id: required non-empty string`)
        return
      }
      if (seen.has(skill.id)) {
        errors.push(`skills[${i}]: duplicate skill id '${skill.id}'`)
      }
      seen.add(skill.id)
      if (skill.name !== undefined && typeof skill.name !== 'string') {
        errors.push(`skills[${i}].name: must be a string when present`)
      }
      if (skill.description !== undefined && typeof skill.description !== 'string') {
        errors.push(`skills[${i}].description: must be a string when present`)
      }
      if (
        skill.tags !== undefined &&
        (!Array.isArray(skill.tags) || skill.tags.some((t: unknown) => typeof t !== 'string'))
      ) {
        errors.push(`skills[${i}].tags: must be an array of strings when present`)
      }
    })
  }

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, errors: [], card: card as unknown as A2aAgentCard }
}

/**
 * Roster shape consumed here (src/agents/roster.json, schema v2): a
 * top-level `agents` record keyed by canonical agent id; each entry
 * carries `name`, `mode`, `description` and `skills` (string ids).
 * Extra fields (body, permissions, scopes, ...) are ignored.
 */
interface RosterAgentLike {
  readonly name?: unknown
  readonly mode?: unknown
  readonly description?: unknown
  readonly skills?: unknown
}

function rosterAgents(roster: unknown): Map<string, RosterAgentLike> {
  if (!isRecord(roster) || !isRecord(roster.agents)) {
    throw new A2aValidationError(['roster.agents: roster must carry an agents record'])
  }
  const entries = Object.entries(roster.agents)
  if (entries.length === 0) {
    throw new A2aValidationError(['roster.agents: roster declares no agents'])
  }
  const map = new Map<string, RosterAgentLike>()
  for (const [key, value] of entries) {
    if (!isRecord(value)) {
      throw new A2aValidationError([`roster.agents.${key}: agent entry must be an object`])
    }
    map.set(key, value)
  }
  return map
}

function deriveSkillTags(agentKey: string, agent: RosterAgentLike): string[] {
  const tags = [agentKey]
  if (nonEmptyString(agent.mode) && agent.mode !== agentKey) tags.push(agent.mode)
  return tags
}

/**
 * Build one A2A Agent Card for a single roster agent. `name`/`description`
 * come verbatim from the roster entry (`name` falls back to the roster key
 * when the entry omits it); one skill per roster `skills` entry, tagged
 * with the agent id (+ roster `mode`). Throws `A2aValidationError` on any
 * problem — including a missing/empty caller-supplied url.
 */
export function buildA2aAgentCard(
  roster: unknown,
  agentName: string,
  options: BuildA2aAgentCardOptions,
): A2aAgentCard {
  const errors: string[] = []
  if (!nonEmptyString(options?.url)) {
    errors.push('url: required non-empty string (caller-supplied endpoint)')
  }
  if (errors.length > 0) throw new A2aValidationError(errors)

  const agents = rosterAgents(roster)
  const agent = agents.get(agentName)
  if (agent === undefined) {
    throw new A2aValidationError([`agent '${agentName}': not found in roster`])
  }

  if (agent.name !== undefined && !nonEmptyString(agent.name)) {
    errors.push(`agent '${agentName}'.name: must be a non-empty string when present`)
  }
  if (!nonEmptyString(agent.description)) {
    errors.push(`agent '${agentName}'.description: required non-empty string in roster`)
  }
  const skillIds: string[] = []
  if (agent.skills !== undefined) {
    if (!Array.isArray(agent.skills)) {
      errors.push(`agent '${agentName}'.skills: must be an array of strings in roster`)
    } else {
      agent.skills.forEach((skill: unknown, i: number) => {
        if (!nonEmptyString(skill)) {
          errors.push(`agent '${agentName}'.skills[${i}]: must be a non-empty string`)
        } else {
          skillIds.push(skill)
        }
      })
    }
  }
  if (errors.length > 0) throw new A2aValidationError(errors)

  const tags = deriveSkillTags(agentName, agent)
  const card: A2aAgentCard = {
    name: nonEmptyString(agent.name) ? agent.name : agentName,
    description: agent.description as string,
    url: options.url,
    preferredTransport: options.preferredTransport ?? 'JSONRPC',
    protocolVersion: A2A_PROTOCOL_VERSION,
    // Honest v1 capabilities: library-level only, no wire transport yet.
    capabilities: { streaming: false, pushNotifications: false },
    skills: skillIds.map((id) => ({
      id,
      name: id,
      description: `Skill '${id}' provided by the ${agentName} agent`,
      tags,
    })),
  }

  const validation = validateA2aAgentCard(card)
  if (!validation.ok) throw new A2aValidationError(validation.errors)
  return card
}

/**
 * Build one Agent Card per roster agent, in roster order (the 8 canonical
 * agents). Throws `A2aValidationError` — a missing url fails before any
 * card is produced.
 */
export function buildA2aAgentCards(
  roster: unknown,
  options: BuildA2aAgentCardOptions,
): A2aAgentCard[] {
  if (!nonEmptyString(options?.url)) {
    throw new A2aValidationError(['url: required non-empty string (caller-supplied endpoint)'])
  }
  return [...rosterAgents(roster).keys()].map((agentName) =>
    buildA2aAgentCard(roster, agentName, options),
  )
}

// ------------------------------------------------------------------ task state

/**
 * Step-record view consumed by this adapter. Structurally a subset of
 * `StepLedgerEntry` plus the `blockedReason` OVERLAY metadata the ledger
 * itself does not persist (see module header for the two sources).
 */
export interface A2aStepRecordLike {
  readonly stepKey: string
  readonly state: StepState
  readonly objective?: string
  readonly agent?: string
  readonly blockedReason?: string
  readonly cascadeReason?: string
  readonly updatedAt?: string
}

/**
 * Structural checkpoint view. The PR13 `ApprovalCheckpoint` satisfies
 * this; `blockedReason` is widened to string so a future
 * `awaiting_auth` stamp is accepted as input metadata even though the
 * on-disk store cannot persist it on this base.
 */
export interface A2aCheckpointLike {
  readonly id?: string
  readonly status: string
  readonly stepKey?: string
  readonly blockedReason?: string
  readonly reason?: string
  readonly createdAt?: number
  readonly expiresAt?: number
}

export interface A2aTaskStatusView {
  readonly state: A2aTaskState
  /** Human-readable diagnostic for non-happy-path states (e.g. expiry). */
  readonly message?: string
}

export interface A2aTaskMetadata {
  readonly stepKey: string
  readonly stepState: StepState
  readonly agent?: string
  readonly objective?: string
  readonly blockedReason?: string
  readonly checkpointId?: string
  readonly checkpointStatus?: string
}

export interface A2aTask {
  readonly id: string
  readonly status: A2aTaskStatusView
  readonly metadata: A2aTaskMetadata
}

export interface ToA2aTaskOptions {
  /** Evaluation instant for TTL checks. Defaults to `Date.now()`. */
  readonly now?: number
}

const BASE_FORWARD: Readonly<Record<StepState, A2aTaskState>> = {
  pending: 'SUBMITTED',
  in_progress: 'WORKING',
  done: 'COMPLETED',
  rolled_back: 'CANCELED',
  blocked: 'FAILED',
}

function isExpiredByTime(checkpoint: A2aCheckpointLike, now: number): boolean {
  return checkpoint.expiresAt !== undefined && now > checkpoint.expiresAt
}

function awaitingAuth(step: A2aStepRecordLike, checkpoint?: A2aCheckpointLike): boolean {
  return step.blockedReason === 'awaiting_auth' || checkpoint?.blockedReason === 'awaiting_auth'
}

/** Effective blocked-reason overlay, if any signal carries one. */
function effectiveBlockedReason(
  step: A2aStepRecordLike,
  checkpoint?: A2aCheckpointLike,
): string | undefined {
  if (step.blockedReason !== undefined) return step.blockedReason
  if (checkpoint?.blockedReason !== undefined) return checkpoint.blockedReason
  if (checkpoint?.status === 'pending') return 'awaiting_approval'
  return undefined
}

/**
 * Forward state mapping (authoritative). See the module header for the
 * full table and precedence. Expired-checkpoint rule: an expired
 * (by status or by `now` past `expiresAt`) approval checkpoint fails
 * ONLY a task in `blocked` state (the store's lazy expiry drops
 * `blockedReason`, so the linked expired checkpoint is the signal);
 * other states keep their base mapping.
 */
export function toA2aTaskState(
  step: A2aStepRecordLike,
  checkpoint?: A2aCheckpointLike | null,
  options: ToA2aTaskOptions = {},
): A2aTaskState {
  const cp = checkpoint ?? undefined
  const base = BASE_FORWARD[step.state]
  if (base === undefined) {
    throw new TypeError(`toA2aTaskState: unknown step state '${String(step.state)}'`)
  }

  // 1. A rejected approval checkpoint is the authoritative denial.
  if (cp?.status === 'rejected') return 'REJECTED'

  const blocked = step.state === 'blocked'

  // 2. Expired approval checkpoint -> FAILED (the approval never came).
  // A checkpoint exists only because approval was awaited, and the PR13
  // store's lazy expiry drops `blockedReason` when it flips a row to
  // `expired` — so the expired linked checkpoint on a blocked step is
  // itself the signal; no blockedReason survives to consult.
  const expired =
    cp !== undefined &&
    (cp.status === 'expired' ||
      (cp.status === 'pending' && isExpiredByTime(cp, options.now ?? Date.now())))
  if (blocked && expired) return 'FAILED'

  // 3. Overlays on a blocked step.
  if (blocked && awaitingAuth(step, cp)) return 'AUTH_REQUIRED'
  if (blocked && cp?.status === 'pending' && !isExpiredByTime(cp, options.now ?? Date.now())) {
    return 'INPUT_REQUIRED'
  }
  if (blocked && step.blockedReason === 'awaiting_approval') return 'INPUT_REQUIRED'

  return base
}

function statusMessage(
  state: A2aTaskState,
  step: A2aStepRecordLike,
  checkpoint: A2aCheckpointLike | undefined,
  now: number,
): string | undefined {
  switch (state) {
    case 'INPUT_REQUIRED':
      return 'awaiting approval'
    case 'AUTH_REQUIRED':
      return 'awaiting authentication'
    case 'REJECTED':
      return checkpoint?.reason !== undefined && checkpoint.reason !== ''
        ? checkpoint.reason
        : 'approval rejected'
    case 'FAILED': {
      const expired =
        checkpoint !== undefined &&
        (checkpoint.status === 'expired' ||
          (checkpoint.status === 'pending' && isExpiredByTime(checkpoint, now)))
      if (expired) {
        return 'approval checkpoint expired'
      }
      return effectiveBlockedReason(step, checkpoint)
    }
    default:
      return undefined
  }
}

/**
 * Convert one step record (+ its approval checkpoint, when the caller has
 * one) into a minimal A2A task view. Pure: no I/O, no store access.
 * Overlay provenance (blockedReason / checkpoint id+status) is preserved
 * in `metadata` because the A2A state alone cannot carry it back.
 */
export function toA2aTask(
  step: A2aStepRecordLike,
  checkpoint?: A2aCheckpointLike | null,
  options: ToA2aTaskOptions = {},
): A2aTask {
  const cp = checkpoint ?? undefined
  const now = options.now ?? Date.now()
  const state = toA2aTaskState(step, cp, { now })
  const message = statusMessage(state, step, cp, now)
  const blockedReason = effectiveBlockedReason(step, cp)
  return {
    id: step.stepKey,
    status: {
      state,
      ...(message !== undefined ? { message } : {}),
    },
    metadata: {
      stepKey: step.stepKey,
      stepState: step.state,
      ...(step.agent !== undefined ? { agent: step.agent } : {}),
      ...(step.objective !== undefined ? { objective: step.objective } : {}),
      ...(blockedReason !== undefined ? { blockedReason } : {}),
      ...(cp?.id !== undefined ? { checkpointId: cp.id } : {}),
      ...(cp?.status !== undefined ? { checkpointStatus: cp.status } : {}),
    },
  }
}

// ------------------------------------------------------- live checkpoint source

/**
 * Structural view of the PR13 store's PUBLIC read API. `ApprovalCheckpointStore`
 * satisfies this (`listCheckpoints(now?)`); internals are never touched.
 */
export interface ApprovalCheckpointSourceLike {
  listCheckpoints(now?: number): readonly A2aCheckpointLike[]
}

const CHECKPOINT_PRECEDENCE: Readonly<Record<string, number>> = {
  rejected: 0,
  expired: 1,
  pending: 2,
  approved: 3,
}

/**
 * Pick the checkpoint that governs a step: among checkpoints linked by
 * `stepKey`, the newest wins; ties break rejected > expired > pending >
 * approved. Unlinked checkpoints (no matching stepKey) never govern.
 */
export function selectCheckpointForStep(
  checkpoints: readonly A2aCheckpointLike[],
  stepKey: string,
): A2aCheckpointLike | undefined {
  const linked = checkpoints.filter((c) => c.stepKey === stepKey)
  if (linked.length === 0) return undefined
  return [...linked].sort((a, b) => {
    const byCreated = (b.createdAt ?? 0) - (a.createdAt ?? 0)
    if (byCreated !== 0) return byCreated
    const rank = (c: A2aCheckpointLike) => CHECKPOINT_PRECEDENCE[c.status] ?? 4
    return rank(a) - rank(b)
  })[0]
}

/**
 * Derive a task from LIVE checkpoints: list through the public store API
 * (which lazily flips expired rows at `now`), select this step's
 * governing checkpoint, then convert. Survives a process restart because
 * the store is durable (PR13) — INPUT_REQUIRED/AUTH_REQUIRED/REJECTED
 * derivations reappear from the persisted rows alone.
 */
export function toA2aTaskFromStore(
  step: A2aStepRecordLike,
  source: ApprovalCheckpointSourceLike,
  options: ToA2aTaskOptions = {},
): A2aTask {
  const now = options.now ?? Date.now()
  const checkpoint = selectCheckpointForStep(source.listCheckpoints(now), step.stepKey)
  return toA2aTask(step, checkpoint, { now })
}

// ------------------------------------------------------------- reverse mapping

export interface FromA2aTaskStateResult {
  readonly state: StepState
  /**
   * Overlay to restore on the step view, when the A2A state carries one.
   * `awaiting_auth` cannot be persisted by the PR13 store on this base
   * (see module header) — restoring it is metadata-only today.
   */
  readonly blockedReason?: A2aBlockedReason
}

/**
 * Reverse mapping (partial, lossy — see module header). FAILED, CANCELED
 * and REJECTED collapse onto `blocked`/`rolled_back` with no overlay:
 * their causes live outside the five-state union.
 */
export function fromA2aTaskState(state: A2aTaskState): FromA2aTaskStateResult {
  switch (state) {
    case 'SUBMITTED':
      return { state: 'pending' }
    case 'WORKING':
      return { state: 'in_progress' }
    case 'INPUT_REQUIRED':
      return { state: 'blocked', blockedReason: 'awaiting_approval' }
    case 'AUTH_REQUIRED':
      return { state: 'blocked', blockedReason: 'awaiting_auth' }
    case 'COMPLETED':
      return { state: 'done' }
    case 'CANCELED':
      return { state: 'rolled_back' }
    case 'FAILED':
    case 'REJECTED':
      return { state: 'blocked' }
    default:
      throw new TypeError(`fromA2aTaskState: unknown A2A task state '${String(state)}'`)
  }
}

/** Convenience reverse for a full task view: maps `task.status.state`. */
export function fromA2aTask(task: A2aTask): FromA2aTaskStateResult {
  return fromA2aTaskState(task.status.state)
}
