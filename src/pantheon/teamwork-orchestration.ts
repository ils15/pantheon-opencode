/**
 * Teamwork orchestration (PR8 components B + E + board surface of C/D):
 *
 * - Dynamic routing composition: canonical roster (8, roster.json parity via
 *   `PANTHEON_AGENTS`) + project-local agents (`.opencode/agents` through
 *   `project-agent-resolver`, fail-closed) + routing.yml agent names
 *   (injected by the composition point, which owns the YAML read) +
 *   strategy-store calibration weights (proven preferred, anti_pattern
 *   excluded) + ephemeral archetypes. The caller->target matrix from
 *   `delegation-policy` is enforced for every route; the counselor
 *   depth-1 exception lives only there.
 * - Waves over the task DAG with `ownedFiles` disjointness: overlapping
 *   files in one wave are sequentialized into the next wave (file-lease
 *   disjointness preserved), cycles fail closed.
 * - Public board records on the `swarm` channel (#seq assigned by the
 *   board layer) — lifecycle goes to the public board, never DMs.
 * - Human Relay (E): pending checkpoints created BEFORE Gate-1 approval /
 *   destructive / merge_ephemeral points, resumed only on a valid consumed
 *   token from the PR13 `ApprovalCheckpointStore` — fail-closed throughout.
 *
 * @module pantheon/teamwork-orchestration
 */
import {
  type ApprovalConsumeResult,
  type ApprovalResumeAction,
  computeActionHash,
} from './approval-checkpoint-store.ts'
import type { BoardMessageTag } from './bus.ts'
import {
  type CounselLifecycleEvent,
  calibrationWeights,
  type StrategyWeightHit,
} from './counsel-tiers.ts'
import {
  COUNSELOR_CALLER,
  DENIED_DELEGATION_TARGETS,
  isCallerAllowedToTarget,
  isCounselorConsult,
  PANTHEON_AGENTS,
} from './delegation-policy.ts'
import { EPHEMERAL_ARCHETYPES } from './ephemeral-worker.ts'
import { resolveDelegationTarget } from './project-agent-resolver.ts'

// ---------------------------------------------------------------- roster composition

export type RosterEntrySource = 'canonical' | 'project' | 'ephemeral'

export interface RosterEntry {
  readonly id: string
  readonly source: RosterEntrySource
  readonly weight: number
  /** Named in a routing.yml preset (composition-injected); informational. */
  readonly routed?: boolean
}

export interface ComposeRosterInput {
  /** Workspace root whose `.opencode/agents/` is resolved for project agents. */
  readonly projectRoot?: string
  /** Candidate project-agent slugs to resolve (fail-closed per candidate). */
  readonly projectCandidates?: readonly string[]
  /** Agent names appearing in routing.yml presets (injected; YAML read stays at the composition point). */
  readonly routingAgents?: readonly string[]
  /** Strategy-store hits for calibration weights (proven preferred, anti_pattern excluded). */
  readonly strategyHits?: readonly StrategyWeightHit[]
}

export function composeRoster(input: ComposeRosterInput = {}): RosterEntry[] {
  const weights = calibrationWeights(input.strategyHits ?? [])
  const routedSet = new Set(input.routingAgents ?? [])
  const entries: RosterEntry[] = []
  const seen = new Set<string>()

  const push = (entry: RosterEntry): void => {
    if (seen.has(entry.id)) return
    if (DENIED_DELEGATION_TARGETS.has(entry.id)) return
    if (entry.weight <= 0) return
    seen.add(entry.id)
    entries.push(entry)
  }

  for (const id of PANTHEON_AGENTS) {
    push({
      id,
      source: 'canonical',
      weight: weights.get(id) ?? 0.5,
      ...(routedSet.has(id) ? { routed: true } : {}),
    })
  }

  if (input.projectRoot !== undefined && input.projectCandidates !== undefined) {
    for (const candidate of input.projectCandidates) {
      const resolution = resolveDelegationTarget(input.projectRoot, candidate)
      if (resolution.kind !== 'custom' || !resolution.allowed) continue
      push({
        id: candidate.trim().toLowerCase(),
        source: 'project',
        weight: weights.get(candidate.trim().toLowerCase()) ?? 0.5,
      })
    }
  }

  for (const id of Object.keys(EPHEMERAL_ARCHETYPES)) {
    push({ id, source: 'ephemeral', weight: weights.get(id) ?? 0.5 })
  }

  return entries
}

/**
 * Entries `caller` may route to under the delegation matrix: canonical via
 * `isCallerAllowedToTarget` (zeus->any; athena/brontes->apollo; counselor
 * depth-1 consult only when explicitly scoped), project/ephemeral zeus-only.
 */
export function filterRoutableAgents(
  caller: string,
  entries: readonly RosterEntry[],
  options?: { readonly counselorDepth?: number },
): RosterEntry[] {
  const normalizedCaller = caller.trim().toLowerCase()
  return entries.filter((entry) => {
    if (DENIED_DELEGATION_TARGETS.has(entry.id)) return false
    if (entry.source === 'canonical') {
      return isCallerAllowedToTarget(normalizedCaller, entry.id, options)
    }
    return normalizedCaller === 'zeus'
  })
}

// ---------------------------------------------------------------- waves over DAG

export interface TeamworkTask {
  readonly id: string
  readonly dependsOn?: readonly string[]
  readonly ownedFiles?: readonly string[]
}

export interface TeamworkWavePlan {
  readonly ok: boolean
  readonly waves: readonly (readonly string[])[]
  readonly conflicts: readonly string[]
  readonly error?: string
}

/**
 * Topological waves with ownedFiles disjointness: tasks in one wave never
 * share a file (file-leases disjointness); an overlapping task is deferred
 * to the next wave instead of racing. Unknown deps / cycles fail closed.
 */
export function planTeamworkWaves(tasks: readonly TeamworkTask[]): TeamworkWavePlan {
  const byId = new Map<string, TeamworkTask>()
  for (const task of tasks) {
    if (byId.has(task.id)) {
      return { ok: false, waves: [], conflicts: [], error: `duplicate task id "${task.id}"` }
    }
    byId.set(task.id, task)
  }
  for (const task of tasks) {
    for (const dep of task.dependsOn ?? []) {
      if (!byId.has(dep)) {
        return {
          ok: false,
          waves: [],
          conflicts: [],
          error: `task "${task.id}" depends on unknown task "${dep}"`,
        }
      }
    }
  }

  const remaining = new Map(byId)
  const done = new Set<string>()
  const waves: string[][] = []
  const conflicts: string[] = []

  while (remaining.size > 0) {
    const ready = [...remaining.values()]
      .filter((task) => (task.dependsOn ?? []).every((dep) => done.has(dep)))
      .sort((a, b) => a.id.localeCompare(b.id))
    if (ready.length === 0) {
      return {
        ok: false,
        waves,
        conflicts,
        error: `dependency cycle among: ${[...remaining.keys()].sort().join(', ')}`,
      }
    }
    const wave: string[] = []
    const usedFiles = new Set<string>()
    for (const task of ready) {
      const files = task.ownedFiles ?? []
      const overlap = files.find((file) => usedFiles.has(file))
      if (overlap !== undefined) {
        conflicts.push(
          `task "${task.id}" deferred: ownedFiles overlap on "${overlap}" within wave ${waves.length + 1}`,
        )
        continue
      }
      wave.push(task.id)
      for (const file of files) usedFiles.add(file)
    }
    // The alphabetically-first ready task always fits an empty wave.
    for (const id of wave) {
      remaining.delete(id)
      done.add(id)
    }
    waves.push(wave)
  }

  return { ok: true, waves, conflicts }
}

// ---------------------------------------------------------------- counselor consult gate

export interface CounselorHop {
  readonly from: string
  readonly to: string
  readonly depth: number
}

export interface CounselorConsultResult {
  readonly allowed: boolean
  readonly caller: string
  readonly target: string
  readonly depth: number
  readonly reason: string
}

/**
 * Depth-1 counselor consult gate: allowed only for apollo/themis at depth
 * exactly 1 (delegation-policy exception). Every allowed hop is appended to
 * the caller's receipt list; anything beyond depth 1 — and general/explore
 * at any depth — is denied and records nothing.
 */
export function evaluateCounselorConsult(
  input: { readonly target: string; readonly depth: number; readonly from?: string },
  hops?: CounselorHop[],
): CounselorConsultResult {
  const caller = COUNSELOR_CALLER
  const target = input.target.trim().toLowerCase()
  const allowed = isCounselorConsult(caller, target, { counselorDepth: input.depth })
  if (allowed) {
    hops?.push({ from: input.from ?? caller, to: target, depth: input.depth })
  }
  return {
    allowed,
    caller,
    target,
    depth: input.depth,
    reason: allowed
      ? 'counselor depth-1 consult allowed'
      : 'denied: only apollo/themis at depth 1 (general/explore always denied)',
  }
}

// ---------------------------------------------------------------- public board records (swarm #seq channel)

export interface TeamworkBoardRecord {
  readonly channel: 'swarm'
  readonly tag: BoardMessageTag
  readonly summary: string
}

/** Lifecycle events become PUBLIC board records — no DMs. Seq is assigned by the board layer. */
export function counselBoardRecords(
  events: readonly CounselLifecycleEvent[],
): TeamworkBoardRecord[] {
  return events.map((event): TeamworkBoardRecord => {
    switch (event.type) {
      case 'CounselorInvited':
        return {
          channel: 'swarm',
          tag: 'note',
          summary: `[note] CounselorInvited @${event.counselor}: ${event.objective}`,
        }
      case 'VoteCast':
        return {
          channel: 'swarm',
          tag: 'note',
          summary: `[note] VoteCast @${event.counselor}: ${event.verdict} (confidence ${event.confidence})`,
        }
      case 'QuorumReached':
        return {
          channel: 'swarm',
          tag: 'consensus',
          summary: `[consensus] QuorumReached: ${event.outcome} at ${event.risk} risk`,
        }
      case 'Escalated':
        return {
          channel: 'swarm',
          tag: 'alert',
          summary: `[alert] Escalated (${event.triggers.join(', ')}): Jev ask proposal pending — no silent dispatch`,
        }
      default:
        return { channel: 'swarm', tag: 'note', summary: '[note] counsel event' }
    }
  })
}

/** Publish lifecycle records through an injected board appender (production: appendBoardMessage on `swarm`). */
export async function publishCounselEvents(
  events: readonly CounselLifecycleEvent[],
  appendRecord: (record: TeamworkBoardRecord) => Promise<unknown> | unknown,
): Promise<number> {
  const records = counselBoardRecords(events)
  for (const record of records) {
    await appendRecord(record)
  }
  return records.length
}

// ---------------------------------------------------------------- Human Relay (E)

export type HumanRelayGate = 'gate1' | 'destructive' | 'merge_ephemeral'

/** Minimal structural view of the PR13 store (ApprovalCheckpointStore satisfies it). */
export interface HumanRelayStore {
  createPendingCheckpoint(input: {
    readonly sessionID: string
    readonly actionHash: string
    readonly stepKey?: string
    readonly tool?: string
    readonly ttlMs?: number
    readonly now?: number
  }): { readonly id: string; readonly actionHash: string }
  consumeCheckpoint(input: {
    readonly id?: string
    readonly sessionID: string
    readonly actionHash?: string
    readonly action: ApprovalResumeAction
    readonly approver?: string
    readonly now?: number
  }): ApprovalConsumeResult
}

export interface HumanRelayPending {
  readonly token: string
  readonly actionHash: string
  readonly gate: HumanRelayGate
}

/**
 * Create the durable pending checkpoint BEFORE the gated point (Gate-1
 * approval question, a destructive op, or merge_ephemeral). The token is
 * the checkpoint id; `actionHash` binds the exact gated payload. Nothing
 * proceeds past the gate until `resumeHumanRelay` consumes it.
 */
export function createHumanRelay(
  store: HumanRelayStore,
  input: {
    readonly sessionID: string
    readonly gate: HumanRelayGate
    readonly payload: unknown
    readonly stepKey?: string
    readonly ttlMs?: number
    readonly now?: number
  },
): HumanRelayPending {
  const actionHash = computeActionHash({ gate: input.gate, payload: input.payload })
  const checkpoint = store.createPendingCheckpoint({
    sessionID: input.sessionID,
    actionHash,
    ...(input.stepKey !== undefined ? { stepKey: input.stepKey } : {}),
    tool: `human-relay:${input.gate}`,
    ...(input.ttlMs !== undefined ? { ttlMs: input.ttlMs } : {}),
    ...(input.now !== undefined ? { now: input.now } : {}),
  })
  return { token: checkpoint.id, actionHash: checkpoint.actionHash, gate: input.gate }
}

/**
 * Resume past a Human Relay gate. FAIL-CLOSED: no token and no actionHash
 * is an immediate deny (`not_found`); session/hash/expiry/consumed checks
 * all live in the PR13 store's `consumeCheckpoint`.
 */
export function resumeHumanRelay(
  store: HumanRelayStore,
  input: {
    readonly sessionID: string
    readonly token?: string
    readonly actionHash?: string
    readonly action?: ApprovalResumeAction
    readonly approver?: string
    readonly now?: number
  },
): ApprovalConsumeResult {
  if (input.token === undefined && input.actionHash === undefined) {
    return { ok: false, allowed: false, reason: 'not_found' }
  }
  return store.consumeCheckpoint({
    ...(input.token !== undefined ? { id: input.token } : {}),
    sessionID: input.sessionID,
    ...(input.actionHash !== undefined ? { actionHash: input.actionHash } : {}),
    action: input.action ?? 'approve',
    ...(input.approver !== undefined ? { approver: input.approver } : {}),
    ...(input.now !== undefined ? { now: input.now } : {}),
  })
}
