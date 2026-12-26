/**
 * mission-state.ts — is this project's work running, paused or being cancelled.
 *
 * One small file, `.pantheon/ledger/mission.json`, written by the cockpit (the
 * user pressed a key or a button) and by the server (Zeus was asked to in the
 * conversation). The two can live in different processes, so the file is the
 * message between them: a pause is read before every worker starts, and a
 * cancel is a request that the server carries out and marks as done.
 *
 * Only `node:` imports: the terminal, the desktop window and the server share it.
 */
import { randomUUID } from 'node:crypto'
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

export type MissionActor = 'user' | 'zeus' | 'pantheon'
export type MissionAction =
  'paused' | 'resumed' | 'cancelled' | 'step_cancelled' | 'step_reassigned' | 'step_interrupted'

export interface MissionEvent {
  readonly at: string
  readonly action: MissionAction
  readonly by: MissionActor
  readonly stepKey?: string
  readonly detail?: string
}

export interface MissionPause {
  readonly at: string
  readonly by: MissionActor
  readonly reason?: string
}

export interface MissionCancel {
  readonly id: string
  readonly at: string
  readonly by: MissionActor
  /** The conversation that was open when the user cancelled; its turn stops too. */
  readonly sessionID?: string
  /** Set by the server once the workers were told to stop. */
  readonly doneAt?: string
  readonly stopped?: number
}

export interface Mission {
  readonly paused?: MissionPause
  readonly cancel?: MissionCancel
  readonly journal: readonly MissionEvent[]
}

const MAX_JOURNAL = 100
const LOCK_STALE_MS = 5_000
const LOCK_WAIT_MS = 1_000

export function missionPath(root: string): string {
  return join(root, '.pantheon', 'ledger', 'mission.json')
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined
const actor = (value: unknown): MissionActor =>
  value === 'zeus' || value === 'pantheon' ? value : 'user'

/** The mission as saved. A missing or damaged file means nothing is on hold. */
export function readMission(root: string): Mission {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(missionPath(root), 'utf8'))
  } catch {
    return { journal: [] }
  }
  if (!isRecord(raw)) return { journal: [] }
  const pausedAt = isRecord(raw.paused) ? text(raw.paused.at) : undefined
  const cancelId = isRecord(raw.cancel) ? text(raw.cancel.id) : undefined
  const paused = raw.paused as Record<string, unknown>
  const cancel = raw.cancel as Record<string, unknown>
  const reason = pausedAt ? text(paused.reason) : undefined
  const sessionID = cancelId ? text(cancel.sessionID) : undefined
  const doneAt = cancelId ? text(cancel.doneAt) : undefined
  return {
    ...(pausedAt
      ? { paused: { at: pausedAt, by: actor(paused.by), ...(reason ? { reason } : {}) } }
      : {}),
    ...(cancelId
      ? {
          cancel: {
            id: cancelId,
            at: text(cancel.at) ?? '',
            by: actor(cancel.by),
            ...(sessionID ? { sessionID } : {}),
            ...(doneAt ? { doneAt } : {}),
            ...(typeof cancel.stopped === 'number' ? { stopped: cancel.stopped } : {}),
          },
        }
      : {}),
    journal: Array.isArray(raw.journal)
      ? raw.journal.filter(
          (entry): entry is MissionEvent =>
            isRecord(entry) && typeof entry.at === 'string' && typeof entry.action === 'string',
        )
      : [],
  }
}

function withLock<T>(path: string, run: () => T): T {
  const lock = `${path}.lock`
  const deadline = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'))
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      let age = 0
      try {
        age = Date.now() - statSync(lock).mtimeMs
      } catch {
        continue
      }
      if (age > LOCK_STALE_MS) {
        try {
          unlinkSync(lock)
        } catch {
          /* another writer cleared it first */
        }
        continue
      }
      if (Date.now() >= deadline) throw new Error('mission.json is being written by someone else')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
    }
  }
  try {
    return run()
  } finally {
    try {
      unlinkSync(lock)
    } catch {
      /* already gone */
    }
  }
}

/** Read, change and save the mission in one step. Return `undefined` to change nothing. */
export function updateMission(
  root: string,
  change: (mission: Mission) => Mission | undefined,
): Mission {
  const path = missionPath(root)
  mkdirSync(dirname(path), { recursive: true })
  return withLock(path, () => {
    const current = readMission(root)
    const next = change(current)
    if (!next) return current
    const saved = { version: 1, ...next, journal: next.journal.slice(-MAX_JOURNAL) }
    const tmp = `${path}.tmp.${process.pid}`
    writeFileSync(tmp, `${JSON.stringify(saved, null, 2)}\n`, 'utf8')
    renameSync(tmp, path)
    return next
  })
}

export function missionEvent(
  action: MissionAction,
  by: MissionActor,
  extra: { readonly stepKey?: string; readonly detail?: string } = {},
): MissionEvent {
  return { at: new Date().toISOString(), action, by, ...extra }
}

/** No new worker starts from now on. The ones already working finish their step. */
export function pauseMission(root: string, by: MissionActor, reason?: string): Mission {
  return updateMission(root, (mission) => {
    if (mission.paused) return undefined
    const event = missionEvent('paused', by, reason ? { detail: reason } : {})
    return {
      ...mission,
      paused: { at: event.at, by, ...(reason ? { reason } : {}) },
      journal: [...mission.journal, event],
    }
  })
}

export function resumeMission(root: string, by: MissionActor): Mission {
  return updateMission(root, (mission) => {
    if (!mission.paused) return undefined
    const { paused: _paused, ...rest } = mission
    return { ...rest, journal: [...mission.journal, missionEvent('resumed', by)] }
  })
}

/** Ask the server to stop every worker and close the open steps. Also lifts a pause. */
export function requestMissionCancel(root: string, by: MissionActor, sessionID?: string): Mission {
  return updateMission(root, (mission) => {
    if (mission.cancel && !mission.cancel.doneAt) return undefined
    const event = missionEvent('cancelled', by)
    const { paused: _paused, ...rest } = mission
    return {
      ...rest,
      cancel: { id: randomUUID(), at: event.at, by, ...(sessionID ? { sessionID } : {}) },
      journal: [...mission.journal, event],
    }
  })
}

export function recordMissionEvent(root: string, event: MissionEvent): void {
  updateMission(root, (mission) => ({ ...mission, journal: [...mission.journal, event] }))
}
