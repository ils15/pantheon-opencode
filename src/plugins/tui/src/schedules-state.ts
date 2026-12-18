/**
 * schedules-state.ts — Pure read-only reader for Trigger/Scheduler
 * schedules in the TUI Autonomy tab (`autonomy-state.ts`).
 *
 * Self-contained by bundle rule: this module must NOT import from
 * `src/pantheon/**`. It replicates the read contract of the server-side
 * `trigger-scheduler.ts` `ScheduleStore` (`.pantheon/schedules.json`,
 * schema v1: `{ version: 1, schedules: [...] }`; every entry must be an
 * object with a non-empty string `id` and a present `action`), drift-pinned
 * by `tests/tui-goal-schedules.test.mjs`.
 *
 * Three-state contract (precedent `cockpit-state.ts`): a missing store
 * file is `empty` (ok — the server loads `[]` for a missing file), a valid
 * store is `ok`, and ANY store-shape violation is `corrupt` — fail-closed,
 * exactly like the server's `ScheduleStoreCorruptError`, and NEVER shown
 * as empty-ok with schedules hidden. This reader never throws and writes
 * nothing (no pause/remove/edit affordances in this phase).
 *
 * Next-run honesty: the store persists `nextRunAt` only while a timer is
 * armed, and `lastRunAt` after a run. So:
 * - a stored numeric `nextRunAt` is shown verbatim (`stored`);
 * - otherwise `lastRunAt + intervalMs` is shown (`derived-interval`) —
 *   the same arithmetic as the server's `nextIntervalRun`, applied only
 *   to stored fields;
 * - otherwise (cron/event/never-run interval) the display says
 *   "next computed by runner" (`runner`) — cron next-run replication is
 *   deliberately NOT done here.
 *
 * Host mirror honesty (OpenCode 2.6+ host automations bridge): a non-empty
 * `hostAutomationId` means the host automation scheduler owns the schedule.
 * Pantheon's local runner skips its timer/events (fire returns
 * `skipped_mirrored`), so the TUI must NOT show the entry as locally enabled
 * or surface a possibly stale persisted `nextRunAt`; it shows
 * "scheduled by host" (`host`) and labels the source as mirrored. Marker
 * fields are read defensively (partial/malformed markers never corrupt the
 * store; missing markers keep the local behavior).
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type SchedulesLoadState = 'ok' | 'empty' | 'corrupt'

/** Cap on schedules listed by the reader (overflow is reported, never hidden). */
export const SCHEDULES_MAX_LISTED = 50
/** Mirror of the server store schema version (`SCHEDULES_SCHEMA_VERSION`). */
export const SCHEDULES_SCHEMA_VERSION = 1

export type ScheduleKind = 'cron' | 'interval' | 'event' | 'unknown'
export type ScheduleNextRunSource = 'stored' | 'derived-interval' | 'runner' | 'none' | 'host'
export type ScheduleSource = 'local' | 'host'

export const SCHEDULE_SOURCE_TEXT: Readonly<Record<ScheduleSource, string>> = Object.freeze({
  local: 'local runner',
  host: 'mirrored to host automation',
})

/**
 * True when a persisted record carries a non-empty `hostAutomationId`
 * (same predicate as the server's `isHostMirrored`, replicated locally).
 */
export function isHostMirroredSchedule(record: { readonly hostAutomationId?: unknown }): boolean {
  return typeof record.hostAutomationId === 'string' && record.hostAutomationId.trim() !== ''
}

/** Describe who owns scheduling for a persisted schedule record. */
export function describeScheduleSource(record: {
  readonly hostAutomationId?: unknown
}): ScheduleSource {
  return isHostMirroredSchedule(record) ? 'host' : 'local'
}

export interface ScheduleEntry {
  readonly id: string
  readonly kind: ScheduleKind
  readonly cron: string | undefined
  readonly intervalMs: number | undefined
  readonly timezone: string | undefined
  readonly triggerEvents: readonly string[]
  readonly enabled: boolean
  /**
   * Display status: `enabled`, `disabled`, or `mirrored to host automation`
   * (mirrored entries are host-owned and never displayed as locally enabled;
   * disabled always wins).
   */
  readonly enabledText: string
  /** True when `hostAutomationId` marker is present (host owns scheduling). */
  readonly hostMirrored: boolean
  readonly hostAutomationId: string | undefined
  readonly hostAutomationHash: string | undefined
  readonly hostAutomationSyncedAt: number | undefined
  readonly source: ScheduleSource
  readonly sourceText: string
  readonly maxRunsPerWindow: number | undefined
  readonly windowMs: number | undefined
  readonly lastRunAt: number | undefined
  readonly runCount: number | undefined
  readonly lastOutcome: string | undefined
  /** ISO text of the persisted `nextRunAt`, when stored (hidden if mirrored). */
  readonly nextRunAtText: string | undefined
  /** Honest next-run display text (see module header). */
  readonly nextRunText: string
  readonly nextRunSource: ScheduleNextRunSource
  readonly actionKind: string | undefined
}

export interface SchedulesLoad {
  readonly state: SchedulesLoadState
  readonly schedules: readonly ScheduleEntry[]
  /** 1 when the store file is corrupt (fail-closed banner), else 0. */
  readonly corruptCount: number
  readonly overflowCount: number
  readonly totalSchedules: number
  /** Short parser/store error for corrupt stores (never thrown). */
  readonly error: string | undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function isoText(ms: number): string {
  return new Date(ms).toISOString()
}

/** Next-run display for one persisted record (see module header honesty rules). */
export function scheduleNextRunDisplay(record: {
  readonly cron?: string | undefined
  readonly intervalMs?: number | undefined
  readonly nextRunAt?: number | undefined
  readonly lastRunAt?: number | undefined
  readonly enabled?: boolean | undefined
  readonly hostAutomationId?: unknown
}): { readonly text: string; readonly source: ScheduleNextRunSource } {
  if (isHostMirroredSchedule(record)) {
    if (record.enabled === false) return { text: '—', source: 'none' }
    return { text: 'scheduled by host', source: 'host' }
  }
  const stored = finiteNumber(record.nextRunAt)
  if (stored !== undefined) return { text: isoText(stored), source: 'stored' }
  const intervalMs = finiteNumber(record.intervalMs)
  const lastRunAt = finiteNumber(record.lastRunAt)
  if (intervalMs !== undefined && intervalMs > 0 && lastRunAt !== undefined) {
    return { text: isoText(lastRunAt + intervalMs), source: 'derived-interval' }
  }
  if (record.cron !== undefined || (intervalMs !== undefined && intervalMs > 0)) {
    return { text: 'next computed by runner', source: 'runner' }
  }
  return { text: '—', source: 'none' }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function corruptLoad(error: string): SchedulesLoad {
  return {
    state: 'corrupt',
    schedules: [],
    corruptCount: 1,
    overflowCount: 0,
    totalSchedules: 0,
    error,
  }
}

function toEntry(record: Record<string, unknown>): ScheduleEntry {
  const cron = typeof record.cron === 'string' && record.cron !== '' ? record.cron : undefined
  const intervalMs = finiteNumber(record.intervalMs)
  const triggerEvents: string[] = []
  if (typeof record.on === 'string' && record.on !== '') triggerEvents.push(record.on)
  else if (Array.isArray(record.on)) {
    for (const value of record.on) {
      if (typeof value === 'string' && value !== '') triggerEvents.push(value)
    }
  }
  const kind: ScheduleKind =
    cron !== undefined
      ? 'cron'
      : intervalMs !== undefined
        ? 'interval'
        : triggerEvents.length > 0
          ? 'event'
          : 'unknown'
  const action = isRecord(record.action) ? record.action : undefined
  const hostAutomationId = nonEmptyString(record.hostAutomationId)
  const hostAutomationHash = nonEmptyString(record.hostAutomationHash)
  const hostAutomationSyncedAt = finiteNumber(record.hostAutomationSyncedAt)
  const hostMirrored = hostAutomationId !== undefined
  const source: ScheduleSource = hostMirrored ? 'host' : 'local'
  const enabled = record.enabled !== false
  const next = scheduleNextRunDisplay({
    ...(enabled ? {} : { enabled: false }),
    ...(cron !== undefined ? { cron } : {}),
    ...(intervalMs !== undefined ? { intervalMs } : {}),
    ...(hostAutomationId !== undefined ? { hostAutomationId } : {}),
    ...(finiteNumber(record.nextRunAt) !== undefined
      ? { nextRunAt: finiteNumber(record.nextRunAt) }
      : {}),
    ...(finiteNumber(record.lastRunAt) !== undefined
      ? { lastRunAt: finiteNumber(record.lastRunAt) }
      : {}),
  })
  const storedNext = finiteNumber(record.nextRunAt)
  return {
    id: String(record.id),
    kind,
    cron,
    intervalMs,
    timezone:
      typeof record.timezone === 'string' && record.timezone !== '' ? record.timezone : undefined,
    triggerEvents,
    enabled,
    enabledText: !enabled ? 'disabled' : hostMirrored ? 'mirrored to host automation' : 'enabled',
    hostMirrored,
    hostAutomationId,
    hostAutomationHash,
    hostAutomationSyncedAt,
    source,
    sourceText: SCHEDULE_SOURCE_TEXT[source],
    maxRunsPerWindow: finiteNumber(record.maxRunsPerWindow),
    windowMs: finiteNumber(record.windowMs),
    lastRunAt: finiteNumber(record.lastRunAt),
    runCount: finiteNumber(record.runCount),
    lastOutcome: typeof record.lastOutcome === 'string' ? record.lastOutcome : undefined,
    nextRunAtText: !hostMirrored && storedNext !== undefined ? isoText(storedNext) : undefined,
    nextRunText: next.text,
    nextRunSource: next.source,
    actionKind: typeof action?.kind === 'string' ? action.kind : undefined,
  }
}

/**
 * Read `<workspaceDir>/.pantheon/schedules.json` (schema v1) read-only.
 * Missing file = `empty`. Any shape violation (invalid JSON, non-object
 * root, unsupported version, non-array schedules, entry without
 * id/action) = `corrupt` fail-closed with an empty list. Never throws.
 */
export function listSchedules(workspaceDir: string): SchedulesLoad {
  const filePath = join(workspaceDir, '.pantheon', 'schedules.json')
  if (!workspaceDir || !existsSync(filePath)) {
    return {
      state: 'empty',
      schedules: [],
      corruptCount: 0,
      overflowCount: 0,
      totalSchedules: 0,
      error: undefined,
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return corruptLoad('schedules.json: invalid JSON')
  }
  if (!isRecord(parsed)) return corruptLoad('schedules.json: root is not an object')
  if (parsed.version !== SCHEDULES_SCHEMA_VERSION) {
    return corruptLoad(`schedules.json: unsupported schema version ${String(parsed.version)}`)
  }
  if (!Array.isArray(parsed.schedules)) {
    return corruptLoad('schedules.json: schedules is not an array')
  }

  const entries: ScheduleEntry[] = []
  for (const entry of parsed.schedules) {
    if (!isRecord(entry)) return corruptLoad('schedules.json: schedule entry is not an object')
    if (typeof entry.id !== 'string' || entry.id === '' || entry.action === undefined) {
      return corruptLoad('schedules.json: schedule entry missing id/action')
    }
    entries.push(toEntry(entry))
  }

  const listed = entries.slice(0, SCHEDULES_MAX_LISTED)
  return {
    state: listed.length > 0 ? 'ok' : 'empty',
    schedules: listed,
    corruptCount: 0,
    overflowCount: Math.max(0, entries.length - listed.length),
    totalSchedules: entries.length,
    error: undefined,
  }
}
