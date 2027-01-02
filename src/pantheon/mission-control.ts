/**
 * Mission control — pause, resume and cancel the work of a project.
 *
 * The cockpit and Zeus write what the user wants to `mission.json`
 * (`mission-state.ts`); this module carries it out where the workers are. It
 * also finds steps whose worker died with its process, so a crash does not
 * leave them "in progress" forever.
 *
 * Cancelling never touches files: what a worker already wrote stays in the
 * working tree, or in its own branch when it ran isolated.
 *
 * @module pantheon/mission-control
 */

import { realpathSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  type MissionActor,
  type MissionResumeRequest,
  missionEvent,
  missionPath,
  readMission,
  requestMissionCancel,
  updateMission,
} from '../plugins/tui/src/mission-state.ts'
import { type ActiveWorker, listActiveWorkers } from './active-workers.ts'
import { recoverPendingEphemeralBatch } from './ephemeral-merge.ts'
import { interruptOrAbortSession } from './host-native-actions.ts'
import {
  readStepLedger,
  type StepLedgerEntry,
  type StepState,
  updateStepLedger,
} from './step-ledger.ts'
import type { SubSessionDomainLike } from './step-runner.ts'
import { resolveSharedPantheonRoot } from './tool-context.ts'

const POLL_MS = 1_000
/** Time for the host to tell a conversation that its worker ended. */
const WAKE_MS = 250
/** No step runs for a day; a process id that old belongs to someone else by now. */
const WORKER_MAX_AGE_MS = 24 * 60 * 60_000

const OPEN_STATES: ReadonlySet<StepState> = new Set([
  'pending',
  'in_progress',
  'blocked',
  'interrupted',
])

function workersOf(root: string): ActiveWorker[] {
  return listActiveWorkers().filter((worker) => resolveSharedPantheonRoot(worker.rootDir) === root)
}

async function stopSessions(
  sessionDomain: SubSessionDomainLike | undefined,
  sessionIDs: Iterable<string | undefined>,
): Promise<void> {
  if (!sessionDomain) return
  for (const sessionID of new Set(sessionIDs)) {
    if (sessionID) await interruptOrAbortSession(sessionDomain, sessionID)
  }
}

/** Close every open step. Returns their keys. */
function cancelOpenSteps(root: string, only?: string): string[] {
  const open = (step: StepLedgerEntry) =>
    OPEN_STATES.has(step.state) && (only === undefined || step.stepKey === only)
  if (!Object.values(readStepLedger(root).steps).some(open)) return []
  return updateStepLedger(root, (ledger) => {
    const closed = Object.values(ledger.steps).filter(open)
    for (const step of closed) {
      step.state = 'cancelled'
      step.updatedAt = new Date().toISOString()
      delete step.blockedBy
      delete step.blockReason
      delete step.cascadeReason
      delete step.worker
    }
    return closed.map((step) => step.stepKey)
  })
}

export interface CancelOutcome {
  readonly cancelledSteps: readonly string[]
  readonly stoppedWorkers: number
}

/** Carry out the cancel request in `mission.json`: steps first, so no worker can restart one. */
async function carryOutCancel(
  root: string,
  sessionDomain: SubSessionDomainLike | undefined,
): Promise<CancelOutcome> {
  const cancel = readMission(root).cancel
  const workers = workersOf(root)
  const cancelledSteps = cancelOpenSteps(root)
  await stopSessions(
    sessionDomain,
    workers.map((worker) => worker.sessionID),
  )
  // Zeus asking for it must live to tell the user; a key press stops Zeus too,
  // or it would hand the same work out again. Last, because the host wakes the
  // conversation when one of its workers ends.
  if (cancel?.by === 'user') {
    if (workers.length > 0) await new Promise((wake) => setTimeout(wake, WAKE_MS))
    await stopSessions(sessionDomain, [
      cancel.sessionID,
      ...workers.map((worker) => worker.missionID),
    ])
  }
  updateMission(root, (mission) =>
    mission.cancel && mission.cancel.id === cancel?.id
      ? {
          ...mission,
          cancel: {
            ...mission.cancel,
            doneAt: new Date().toISOString(),
            stopped: (mission.cancel.stopped ?? 0) + workers.length,
          },
        }
      : undefined,
  )
  return { cancelledSteps, stoppedWorkers: workers.length }
}

const handled = new Map<string, string>()

export async function cancelMission(
  root: string,
  sessionDomain: SubSessionDomainLike | undefined,
  by: MissionActor,
): Promise<CancelOutcome> {
  const id = requestMissionCancel(root, by).cancel?.id
  if (id) handled.set(root, id)
  return carryOutCancel(root, sessionDomain)
}

/** Stop one step and close it. The rest of the mission goes on. */
export async function cancelStep(
  root: string,
  sessionDomain: SubSessionDomainLike | undefined,
  stepKey: string,
  by: MissionActor,
): Promise<CancelOutcome> {
  const workers = workersOf(root).filter((worker) => worker.stepKey === stepKey)
  const cancelledSteps = cancelOpenSteps(root, stepKey)
  await stopSessions(
    sessionDomain,
    workers.map((worker) => worker.sessionID),
  )
  if (cancelledSteps.length > 0) {
    updateMission(root, (mission) => ({
      ...mission,
      journal: [...mission.journal, missionEvent('step_cancelled', by, { stepKey })],
    }))
  }
  return { cancelledSteps, stoppedWorkers: workers.length }
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function lostItsWorker(step: StepLedgerEntry, now: number): boolean {
  if (step.state !== 'in_progress' || !step.worker) return false
  if (now - Date.parse(step.worker.startedAt) > WORKER_MAX_AGE_MS) return true
  if (step.worker.pid !== process.pid) return !processIsAlive(step.worker.pid)
  return !listActiveWorkers().some((worker) => worker.stepKey === step.stepKey)
}

/** Mark as interrupted each step whose worker is gone. Returns their keys. */
export function recoverInterruptedSteps(root: string, now = Date.now()): string[] {
  if (!Object.values(readStepLedger(root).steps).some((step) => lostItsWorker(step, now))) return []
  const lost = updateStepLedger(root, (ledger) => {
    const steps = Object.values(ledger.steps).filter((step) => lostItsWorker(step, now))
    for (const step of steps) {
      step.state = 'interrupted'
      step.updatedAt = new Date(now).toISOString()
      delete step.worker
    }
    return steps.map((step) => step.stepKey)
  })
  if (lost.length > 0) {
    updateMission(root, (mission) => ({
      ...mission,
      journal: [
        ...mission.journal,
        ...lost.map((stepKey) => missionEvent('step_interrupted', 'pantheon', { stepKey })),
      ],
    }))
  }
  return lost
}

async function carryOutResumeRequest(
  workspaceDir: string,
  root: string,
  request: MissionResumeRequest,
) {
  const current = readMission(root)
  if (
    current.resumeRequest?.id !== request.id ||
    current.resumeRequest.status !== 'pending' ||
    current.resumeRequest.workspaceDir !== request.workspaceDir ||
    current.paused?.at !== request.pausedAt ||
    (current.cancel && !current.cancel.doneAt)
  ) {
    updateMission(root, (mission) => {
      if (mission.resumeRequest?.id !== request.id || mission.resumeRequest.status !== 'pending')
        return undefined
      return {
        ...mission,
        resumeRequest: {
          ...mission.resumeRequest,
          status: 'superseded',
          detail: 'The pause, checkout or mission control request changed before recovery started.',
        },
      }
    })
    return
  }
  let status: MissionResumeRequest['status'] = 'resumed'
  let detail: string | undefined
  try {
    const recovery = await recoverPendingEphemeralBatch(workspaceDir)
    if (recovery.state === 'manual_recovery') {
      status = 'manual_recovery'
      detail = recovery.hint
    }
  } catch (error) {
    status = 'failed'
    detail = error instanceof Error ? error.message : 'Batch recovery failed.'
  }
  updateMission(root, (mission) => {
    if (mission.resumeRequest?.id !== request.id || mission.resumeRequest.status !== 'pending')
      return undefined
    if (mission.paused?.at !== request.pausedAt || (mission.cancel && !mission.cancel.doneAt)) {
      return {
        ...mission,
        resumeRequest: {
          ...mission.resumeRequest,
          status: 'superseded',
          detail: 'The pause or mission control request changed before resume completed.',
        },
      }
    }
    const resumeRequest = { ...mission.resumeRequest, status, ...(detail ? { detail } : {}) }
    if (status !== 'resumed') return { ...mission, resumeRequest }
    const { paused: _paused, ...rest } = mission
    return {
      ...rest,
      resumeRequest,
      journal: [...mission.journal, missionEvent('resumed', 'user')],
    }
  })
}

/** Follow `mission.json` for `workspaceDir`; the returned function stops it. */
export function wireMissionControl(
  workspaceDir: string,
  sessionDomain: SubSessionDomainLike | undefined,
  pollMs = POLL_MS,
): () => void {
  const root = resolveSharedPantheonRoot(workspaceDir)
  let canonicalWorkspaceDir: string
  try {
    canonicalWorkspaceDir = realpathSync(workspaceDir)
  } catch {
    canonicalWorkspaceDir = resolve(workspaceDir)
  }
  const path = missionPath(root)
  let seenAt = 0
  let busy = false

  const look = async (): Promise<void> => {
    if (busy) return
    let mtime: number
    try {
      mtime = statSync(path).mtimeMs
    } catch {
      return
    }
    if (mtime === seenAt) return
    seenAt = mtime
    const mission = readMission(root)
    const cancel = mission.cancel
    const resumeRequest = mission.resumeRequest
    const cancelPending =
      !!cancel && handled.get(root) !== cancel.id && (!cancel.doneAt || workersOf(root).length > 0)
    const resumePending =
      !!resumeRequest &&
      resumeRequest.status === 'pending' &&
      resumeRequest.workspaceDir === canonicalWorkspaceDir &&
      (!cancel || cancel.doneAt !== undefined)
    if (!cancelPending && !resumePending) return
    if (cancelPending && cancel) handled.set(root, cancel.id)
    // Another process may have closed the steps already; its workers are not ours.
    busy = true
    try {
      if (cancelPending) await carryOutCancel(root, sessionDomain)
      else if (resumePending && resumeRequest)
        await carryOutResumeRequest(workspaceDir, root, resumeRequest)
    } finally {
      busy = false
    }
  }

  const start = (): void => {
    try {
      recoverInterruptedSteps(root)
    } catch {
      /* a damaged ledger is reported by the cockpit */
    }
    void look().catch(() => {})
  }
  start()
  const timer = setInterval(() => void look().catch(() => {}), pollMs)
  timer.unref?.()
  return () => clearInterval(timer)
}
