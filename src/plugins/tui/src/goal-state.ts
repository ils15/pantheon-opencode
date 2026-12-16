/**
 * goal-state.ts — Pure read-only reader for persisted GoalStore goals in
 * the TUI Autonomy tab (`autonomy-state.ts` / `pantheon-settings.tsx`).
 *
 * Self-contained by bundle rule: this module must NOT import from
 * `src/pantheon/**`. It replicates the read contract of the server-side
 * `goal-store.ts` (`Goal`: `id`, `sessionID`, `objective`, `status`,
 * `createdAt`/`updatedAt` numeric ms, `continuationCount`; one file per
 * session at `.pantheon/goals/<sessionID>.json`) and the shape detector in
 * `memory-store.mjs` (`isGoalStoreRecord`: string `sessionID` + string
 * `objective` + numeric `createdAt`/`updatedAt`), drift-pinned by
 * `tests/tui-goal-schedules.test.mjs`.
 *
 * Manual `goal_*` records (from the memory tools, mirrored into the same
 * directory as `goal-<ts>.json` with shape `{id, title, criteria, status,
 * created_at, updated_at}`) are SKIPPED and counted separately — the two
 * surfaces share the directory but never the shape, and are never
 * conflated. A GoalStore-shaped file whose filename stem does not equal
 * its `sessionID` field is a corrupt entry (the store keys files by
 * sessionID), never silently listed under the wrong session.
 *
 * Three-state contract (precedent `cockpit-state.ts` / `deepwork-state.ts`):
 * a missing goals dir is `empty`, valid goals are `ok`, any corrupt file
 * makes the load `corrupt` (banner data) while valid goals still list.
 * Corrupt counts as corrupt, never as empty. This reader never throws and
 * writes nothing — in particular it never creates the goals directory.
 *
 * Honesty: `continuationCount`, `status` and timestamps are PERSISTED
 * fields. The goal-loop runner's live timers/budget counters are
 * in-memory (`goal-loop-runner.ts`) and are not readable from disk; the
 * Autonomy tab labels them as such instead of deriving them.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ellipsizeEnd, SETTINGS_VALUE_WIDTH } from './pantheon-settings-state.ts'

export type GoalLoadState = 'ok' | 'empty' | 'corrupt'

/** Cap on goals listed by the reader (overflow is reported, never dropped). */
export const GOALS_MAX_LISTED = 50
/** Objective preview budget in terminal cells (full objective stays in `objective`). */
export const GOAL_OBJECTIVE_PREVIEW_WIDTH = SETTINGS_VALUE_WIDTH

export interface GoalEntry {
  readonly sessionID: string
  /** Short display id (`ses_…` clipped at the end, full id in `sessionID`). */
  readonly sessionShort: string
  readonly fileStem: string
  /** Full persisted objective (unclipped; clip only for display). */
  readonly objective: string
  /** F2-clipped objective for list rows; the full text stays in `detail`. */
  readonly objectivePreview: string
  /** Detail text carrying the FULL objective when the preview clipped it. */
  readonly detail: string | undefined
  readonly status: string
  /** Human status text (persisted status verbatim, `unknown` when absent). */
  readonly statusText: string
  readonly continuationCount: number
  readonly createdAt: number
  readonly updatedAt: number
}

export interface GoalCorruptEntry {
  readonly file: string
  readonly fileStem: string
  readonly error: string
}

export interface GoalsLoad {
  /** `corrupt` when any GoalStore file is corrupt; `empty` when no goals dir/files exist. */
  readonly state: GoalLoadState
  readonly goals: readonly GoalEntry[]
  readonly corruptEntries: readonly GoalCorruptEntry[]
  /** GoalStore-shaped or unparseable files that could not be listed. */
  readonly corruptCount: number
  /** Manual `goal_*`-shaped files skipped (never conflated with GoalStore goals). */
  readonly skippedManualCount: number
  /** GoalStore files beyond {@link GOALS_MAX_LISTED} (counted for the overflow note). */
  readonly overflowCount: number
  readonly totalGoalFiles: number
}

const VALID_GOAL_STATUSES: ReadonlySet<string> = new Set(['pending', 'in_progress', 'done'])

/**
 * Mirror of `memory-store.mjs` `isGoalStoreRecord`: a parsed
 * `.pantheon/goals/*.json` document is a GoalStore (session goal-loop)
 * record when it carries string `sessionID` + string `objective` and
 * numeric `createdAt`/`updatedAt`. The manual `goal_*` shape never does.
 */
export function isGoalStoreRecord(record: unknown): record is Record<string, unknown> {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return false
  const candidate = record as Record<string, unknown>
  return (
    typeof candidate.sessionID === 'string' &&
    typeof candidate.objective === 'string' &&
    typeof candidate.createdAt === 'number' &&
    typeof candidate.updatedAt === 'number'
  )
}

/** Manual `goal_*` shape: string `id` + string `title`, never GoalStore-shaped. */
export function isManualGoalRecord(record: unknown): boolean {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return false
  if (isGoalStoreRecord(record)) return false
  const candidate = record as Record<string, unknown>
  return typeof candidate.id === 'string' && typeof candidate.title === 'string'
}

/** `ses_abcdef…` style short id for list rows (full id stays on the entry). */
export function shortGoalSessionID(sessionID: string): string {
  const text = typeof sessionID === 'string' ? sessionID.trim() : ''
  if (text === '') return '—'
  return text.length <= 12 ? text : `${text.slice(0, 11)}…`
}

function finiteCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
}

function emptyLoad(skippedManualCount = 0): GoalsLoad {
  return {
    state: 'empty',
    goals: [],
    corruptEntries: [],
    corruptCount: 0,
    skippedManualCount,
    overflowCount: 0,
    totalGoalFiles: 0,
  }
}

/**
 * List persisted GoalStore goals under `<workspaceDir>/.pantheon/goals`.
 * Missing dir = `empty` (ok). Manual `goal_*` files are skipped/counted.
 * Unparseable files, non-GoalStore/non-manual shapes, and filename/sessionID
 * mismatches are corrupt entries (counted, banner via `state: 'corrupt'`).
 * Never throws, never writes.
 */
export function listPersistedGoals(workspaceDir: string): GoalsLoad {
  const dir = join(workspaceDir, '.pantheon', 'goals')
  if (!workspaceDir || !existsSync(dir)) return emptyLoad()

  let names: readonly string[]
  try {
    names = readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .sort()
  } catch {
    return { ...emptyLoad(), state: 'corrupt', corruptCount: 1 }
  }
  if (names.length === 0) return emptyLoad()

  const goals: GoalEntry[] = []
  const corruptEntries: GoalCorruptEntry[] = []
  let skippedManualCount = 0
  let totalGoalFiles = 0

  for (const name of names) {
    const fileStem = name.slice(0, -'.json'.length)
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'))
    } catch (err) {
      corruptEntries.push({
        file: name,
        fileStem,
        error: err instanceof Error ? err.message : 'invalid JSON',
      })
      continue
    }

    if (isManualGoalRecord(parsed)) {
      skippedManualCount += 1
      continue
    }
    if (!isGoalStoreRecord(parsed)) {
      corruptEntries.push({
        file: name,
        fileStem,
        error: 'not a GoalStore record (sessionID/objective/numeric timestamps missing)',
      })
      continue
    }

    const record = parsed as {
      sessionID: string
      objective: string
      status?: unknown
      continuationCount?: unknown
      createdAt: number
      updatedAt: number
    }
    if (fileStem !== record.sessionID) {
      corruptEntries.push({
        file: name,
        fileStem,
        error: `filename stem "${fileStem}" does not match sessionID "${record.sessionID}"`,
      })
      continue
    }

    totalGoalFiles += 1
    const status = typeof record.status === 'string' && record.status !== '' ? record.status : ''
    const objectivePreview = ellipsizeEnd(record.objective, GOAL_OBJECTIVE_PREVIEW_WIDTH)
    goals.push({
      sessionID: record.sessionID,
      sessionShort: shortGoalSessionID(record.sessionID),
      fileStem,
      objective: record.objective,
      objectivePreview,
      detail: objectivePreview !== record.objective ? record.objective : undefined,
      status,
      statusText: VALID_GOAL_STATUSES.has(status) ? status : status === '' ? 'unknown' : status,
      continuationCount: finiteCount(record.continuationCount),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    })
  }

  const sorted = [...goals].sort((a, b) => b.updatedAt - a.updatedAt)
  const listed = sorted.slice(0, GOALS_MAX_LISTED)
  const corruptCount = corruptEntries.length
  const state: GoalLoadState = corruptCount > 0 ? 'corrupt' : listed.length > 0 ? 'ok' : 'empty'
  return {
    state,
    goals: listed,
    corruptEntries,
    corruptCount,
    skippedManualCount,
    overflowCount: Math.max(0, totalGoalFiles - listed.length),
    totalGoalFiles,
  }
}
