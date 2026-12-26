/**
 * Active workers — who is working right now, across every way to delegate.
 *
 * `execute_step`, `spawn_ephemeral` and the host's native `subagent`/`task`
 * claim a slot here before they start and give it back when they end. The claim
 * is one synchronous function, so two simultaneous requests can never both take
 * the last slot. Kept on `globalThis`, like the bus, because the plugin can be
 * loaded twice in one process.
 *
 * @module pantheon/active-workers
 */

import { randomUUID } from 'node:crypto'
import { readMission } from '../plugins/tui/src/mission-state.ts'
import { getSharedBus } from './bus.ts'
import { findOwnedFilesOverlap } from './owned-patterns.ts'
import { resolveSharedPantheonRoot } from './tool-context.ts'

const REGISTRY_KEY = '__pantheonActiveWorkers' as const

/** Parallel workers per mission when `PANTHEON_MAX_WORKERS` is not set. */
export const DEFAULT_MAX_WORKERS = 4
/**
 * Native subagents report their end through host events. If one is lost, the
 * slot must not stay taken forever.
 */
const NATIVE_CLAIM_TTL_MS = 60 * 60_000
/**
 * A native call returns as soon as its background child exists, and the event
 * that names the child can arrive just after.
 */
const NATIVE_BIND_GRACE_MS = 10_000
const MAX_TRACKED_MISSIONS = 200
const MAX_TRACKED_CHILDREN = 2_000

export type WorkerKind = 'step' | 'ephemeral' | 'subagent'
export type WorkerRefusalCode =
  'mission_paused' | 'worker_limit' | 'worker_depth' | 'worker_cost_limit' | 'owned_files_taken'

export interface ActiveWorker {
  readonly id: string
  /** The conversation that delegated the work. */
  readonly missionID: string
  readonly kind: WorkerKind
  readonly agent: string
  readonly rootDir: string
  readonly stepKey?: string
  readonly callID?: string
  readonly ownedFiles: readonly string[]
  readonly startedAt: number
  /** Native only: the tool call returned before the child session was known. */
  callReturnedAt?: number
  /** The worker's own session, known once the host creates it. */
  sessionID?: string
  lastActivityAt: number
  /** Set while a tool call of the worker is running. */
  toolSince?: number
  /** The provider is refusing it (rate limit, quota) and the host is retrying. */
  providerError?: boolean
}

export interface WorkerClaimInput {
  readonly missionID: string
  readonly kind: WorkerKind
  readonly agent: string
  readonly rootDir: string
  readonly stepKey?: string
  readonly callID?: string
  readonly ownedFiles?: readonly string[]
  /** True when the host says the caller is itself a child session. */
  readonly callerIsWorker?: boolean
}

export type WorkerClaim =
  | { readonly ok: true; readonly worker: ActiveWorker }
  | {
      readonly ok: false
      readonly error: WorkerRefusalCode
      readonly message: string
      readonly owner?: string
      readonly files?: readonly string[]
    }

interface WorkerRegistry {
  readonly workers: Map<string, ActiveWorker>
  /** Mission -> session -> running total the host reported for that session. */
  readonly costs: Map<string, Map<string, number>>
  /** Child session -> mission, kept after the worker ends: its last cost arrives late. */
  readonly missionOf: Map<string, string>
}

function registry(): WorkerRegistry {
  const host = globalThis as { [REGISTRY_KEY]?: WorkerRegistry }
  host[REGISTRY_KEY] ??= { workers: new Map(), costs: new Map(), missionOf: new Map() }
  return host[REGISTRY_KEY]
}

/** `PANTHEON_MAX_WORKERS`: 1 to 32, or 0 for no limit. Anything else is ignored. */
export function maxWorkersPerMission(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PANTHEON_MAX_WORKERS?.trim()
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_MAX_WORKERS
  const value = Number(raw)
  if (value === 0) return Number.POSITIVE_INFINITY
  return value <= 32 ? value : DEFAULT_MAX_WORKERS
}

/** `PANTHEON_MAX_MISSION_COST_USD`: optional ceiling, off when absent or invalid. */
export function maxMissionCostUsd(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const raw = env.PANTHEON_MAX_MISSION_COST_USD?.trim()
  if (!raw) return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

function setBounded<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  if (!map.has(key) && map.size >= max) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
  map.set(key, value)
}

function prune(now: number): void {
  for (const worker of [...registry().workers.values()]) {
    if (worker.kind !== 'subagent') continue
    const lost = now - worker.lastActivityAt > NATIVE_CLAIM_TTL_MS
    const childless =
      !worker.sessionID &&
      worker.callReturnedAt !== undefined &&
      now - worker.callReturnedAt >= NATIVE_BIND_GRACE_MS
    if (lost || childless) releaseWorker(worker.id, lost ? 'error' : 'completed', now)
  }
}

function describe(worker: ActiveWorker): string {
  return worker.stepKey ? `@${worker.agent} (${worker.stepKey})` : `@${worker.agent}`
}

function refusal(input: WorkerClaimInput, now: number): Extract<WorkerClaim, { ok: false }> | null {
  if (readMission(resolveSharedPantheonRoot(input.rootDir)).paused) {
    return {
      ok: false,
      error: 'mission_paused',
      message:
        'The user paused this mission, so no new worker starts. Say what is waiting and end your turn; ' +
        'the user resumes it in the cockpit (key p) or by asking you to.',
    }
  }
  const active = [...registry().workers.values()]
  if (input.callerIsWorker || active.some((worker) => worker.sessionID === input.missionID)) {
    return {
      ok: false,
      error: 'worker_depth',
      message: 'A worker cannot start another worker. Hand the result back to whoever started it.',
    }
  }

  const mine = active.filter((worker) => worker.missionID === input.missionID)
  const limit = maxWorkersPerMission()
  if (mine.length >= limit) {
    return {
      ok: false,
      error: 'worker_limit',
      message:
        `${mine.length} of ${limit} workers are already running: ${mine.map(describe).join(', ')}. ` +
        'Wait for one to finish, or raise PANTHEON_MAX_WORKERS.',
    }
  }

  const ceiling = maxMissionCostUsd()
  const spent = missionCostUsd(input.missionID)
  if (ceiling !== undefined && spent !== undefined && spent >= ceiling) {
    return {
      ok: false,
      error: 'worker_cost_limit',
      message:
        `This mission has used $${spent.toFixed(2)} of its $${ceiling.toFixed(2)} ceiling. ` +
        'Raise PANTHEON_MAX_MISSION_COST_USD to go on.',
    }
  }

  const owned = input.ownedFiles ?? []
  if (owned.length > 0) {
    for (const other of active) {
      if (other.rootDir !== input.rootDir) continue
      const files = findOwnedFilesOverlap(owned, other.ownedFiles)
      if (files.length === 0) continue
      const minutes = Math.floor((now - other.startedAt) / 60_000)
      return {
        ok: false,
        error: 'owned_files_taken',
        owner: describe(other),
        files,
        message:
          `${files.join(', ')} belong to ${describe(other)}, working for ${minutes} min. ` +
          'Wait for it to finish or give this worker other files.',
      }
    }
  }
  return null
}

/** Take a slot, or say why not. Synchronous on purpose: no request can slip in between. */
export function claimWorker(input: WorkerClaimInput, now = Date.now()): WorkerClaim {
  prune(now)
  const refused = refusal(input, now)
  if (refused) {
    getSharedBus().emit('worker:refused', {
      agent: input.agent,
      missionID: input.missionID,
      code: refused.error,
      message: refused.message,
      ...(input.stepKey ? { stepKey: input.stepKey } : {}),
      timestamp: now,
    })
    return refused
  }
  const worker: ActiveWorker = {
    id: randomUUID(),
    missionID: input.missionID,
    kind: input.kind,
    agent: input.agent,
    rootDir: input.rootDir,
    ownedFiles: [...(input.ownedFiles ?? [])],
    startedAt: now,
    lastActivityAt: now,
    ...(input.stepKey ? { stepKey: input.stepKey } : {}),
    ...(input.callID ? { callID: input.callID } : {}),
  }
  registry().workers.set(worker.id, worker)
  return { ok: true, worker }
}

/** Give the slot back. Safe to call twice. */
export function releaseWorker(id: string, state: 'completed' | 'error', now = Date.now()): boolean {
  const { workers } = registry()
  const worker = workers.get(id)
  if (!worker) return false
  workers.delete(id)
  getSharedBus().emit('job:terminal', {
    taskID: worker.stepKey ?? worker.sessionID ?? worker.callID ?? worker.id,
    alias: worker.stepKey ?? worker.agent,
    agent: worker.agent,
    parentSessionID: worker.missionID,
    state,
    timestamp: now,
  })
  return true
}

export function listActiveWorkers(now = Date.now()): ActiveWorker[] {
  prune(now)
  return [...registry().workers.values()]
}

function workerOfSession(sessionID: string): ActiveWorker | undefined {
  for (const worker of registry().workers.values()) {
    if (worker.sessionID === sessionID) return worker
  }
  return undefined
}

export function bindWorkerSession(id: string, sessionID: string, now = Date.now()): void {
  const worker = registry().workers.get(id)
  if (!worker) return
  worker.sessionID = sessionID
  worker.lastActivityAt = now
  setBounded(registry().missionOf, sessionID, worker.missionID, MAX_TRACKED_CHILDREN)
}

/** The host created a child session: tie it to the native delegation that asked for it. */
export function bindNativeChild(
  child: { readonly sessionID: string; readonly parentID: string; readonly agent?: string },
  now = Date.now(),
): void {
  if (workerOfSession(child.sessionID)) return
  for (const worker of registry().workers.values()) {
    if (worker.kind !== 'subagent' || worker.sessionID || worker.missionID !== child.parentID) {
      continue
    }
    if (child.agent && child.agent.toLowerCase() !== worker.agent.toLowerCase()) continue
    bindWorkerSession(worker.id, child.sessionID, now)
    return
  }
}

/** Anything the worker's session does counts as a sign of life. */
export function touchWorkerSession(sessionID: string, now = Date.now()): void {
  const worker = workerOfSession(sessionID)
  if (!worker) return
  worker.lastActivityAt = now
  delete worker.providerError
}

export function markWorkerTool(sessionID: string, running: boolean, now = Date.now()): void {
  const worker = workerOfSession(sessionID)
  if (!worker) return
  worker.lastActivityAt = now
  if (running) worker.toolSince = now
  else delete worker.toolSince
}

export function markWorkerProviderError(sessionID: string): void {
  const worker = workerOfSession(sessionID)
  if (worker) worker.providerError = true
}

/**
 * The native tool call returned. A background subagent keeps its slot until its
 * own session ends. One without a session gets a moment to report it.
 */
export function releaseNativeCall(callID: string, failed: boolean, now = Date.now()): void {
  for (const worker of registry().workers.values()) {
    if (worker.kind !== 'subagent' || worker.callID !== callID) continue
    if (failed) releaseWorker(worker.id, 'error', now)
    else worker.callReturnedAt = now
    return
  }
}

/** A session ended: free the native worker that ran in it, and any it left half-started. */
export function endWorkerSession(sessionID: string, failed: boolean, now = Date.now()): void {
  for (const worker of [...registry().workers.values()]) {
    if (worker.kind !== 'subagent') continue
    const ran = worker.sessionID === sessionID
    const neverStarted = failed && worker.missionID === sessionID && !worker.sessionID
    if (ran || neverStarted) releaseWorker(worker.id, failed ? 'error' : 'completed', now)
  }
}

/** Record what a session has cost so far. The host reports a running total, not a delta. */
export function recordSessionCost(sessionID: string, costUsd: number): void {
  if (!Number.isFinite(costUsd) || costUsd < 0) return
  const { costs, missionOf } = registry()
  const missionID = missionOf.get(sessionID) ?? sessionID
  const mission = costs.get(missionID) ?? new Map<string, number>()
  mission.set(sessionID, costUsd)
  setBounded(costs, missionID, mission, MAX_TRACKED_MISSIONS)
}

/** What the mission has cost, or `undefined` when the host reported nothing. */
export function missionCostUsd(missionID: string): number | undefined {
  const mission = registry().costs.get(missionID)
  if (!mission) return undefined
  let total = 0
  for (const cost of mission.values()) total += cost
  return total
}

/** Forget a deleted conversation. */
export function forgetMission(missionID: string): void {
  registry().costs.delete(missionID)
}
