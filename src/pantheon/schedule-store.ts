/**
 * schedule-store.ts — `.pantheon/schedules.json` and its rules.
 *
 * Pantheon has no scheduler of its own: OpenCode runs the schedules, through
 * its automations. This module reads, checks and writes the file that
 * `host-automations-bridge.ts` mirrors there. The store is atomic, and a
 * corrupt file fails closed ({@link ScheduleStoreCorruptError}).
 *
 * @module pantheon/schedule-store
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export type ScheduleActionRisk = 'normal' | 'destructive' | 'high-risk'

export interface ScheduleAction {
  readonly kind: string
  readonly tool?: string
  readonly risk?: ScheduleActionRisk
  readonly payload?: unknown
  readonly estimatedCostMicros?: number
}

/**
 * One schedule definition plus its persisted runtime bookkeeping. The store
 * file holds exactly this shape under `{ version: 1, schedules: [...] }`.
 */
export interface ScheduleRecord {
  readonly id: string
  enabled?: boolean
  readonly cron?: string
  readonly intervalMs?: number
  readonly timezone?: string
  readonly maxRunsPerWindow?: number
  readonly windowMs?: number
  /**
   * Event triggers of earlier versions. Nothing ever ran them; the field is
   * kept so a file that has it still loads and is written back unchanged.
   */
  readonly on?: string | readonly string[]
  readonly eventFilter?: Readonly<Record<string, unknown>>
  readonly action: ScheduleAction
  readonly sessionID?: string
  readonly wallClockMs?: number
  /** Only `skip` is supported (single-flight); anything else is rejected. */
  readonly overlapPolicy?: 'skip'
  // Persisted runtime fields.
  lastRunAt?: number
  runCount?: number
  recentRunAts?: number[]
  nextRunAt?: number
  lastOutcome?: string
  // Host automation mirror markers (OpenCode 2.6+ bridge,
  // `host-automations-bridge.ts`). A present `hostAutomationId` means the
  // entry is owned by the host automation scheduler: Pantheon skips its own
  // timer, bus subscriptions and manual fire so the job never runs twice.
  hostAutomationId?: string
  hostAutomationHash?: string
  hostAutomationSyncedAt?: number
}

// ---------------------------------------------------------------------------
// Schedule store (.pantheon/schedules.json, atomic writes)
// ---------------------------------------------------------------------------

export const SCHEDULES_SCHEMA_VERSION = 1

export class ScheduleStoreCorruptError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ScheduleStoreCorruptError'
  }
}

export interface ScheduleStoreOptions {
  readonly filePath?: string
  readonly workspaceDir?: string
}

const SCHEDULE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export class ScheduleStore {
  readonly filePath: string

  constructor(options: ScheduleStoreOptions = {}) {
    if (options.filePath !== undefined && options.filePath !== '') {
      this.filePath = resolve(options.filePath)
    } else if (process.env.PANTHEON_SCHEDULES_FILE) {
      this.filePath = resolve(process.env.PANTHEON_SCHEDULES_FILE)
    } else {
      const workspace = options.workspaceDir ?? process.cwd()
      this.filePath = join(resolve(workspace), '.pantheon', 'schedules.json')
    }
  }

  load(): ScheduleRecord[] {
    if (!existsSync(this.filePath)) return []
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(this.filePath, 'utf8'))
    } catch {
      throw new ScheduleStoreCorruptError('schedules.json: invalid JSON')
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ScheduleStoreCorruptError('schedules.json: root is not an object')
    }
    const root = parsed as Record<string, unknown>
    if (root.version !== SCHEDULES_SCHEMA_VERSION) {
      throw new ScheduleStoreCorruptError(
        `schedules.json: unsupported schema version ${String(root.version)}`,
      )
    }
    if (!Array.isArray(root.schedules)) {
      throw new ScheduleStoreCorruptError('schedules.json: schedules is not an array')
    }
    const records: ScheduleRecord[] = []
    for (const entry of root.schedules) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new ScheduleStoreCorruptError('schedules.json: schedule entry is not an object')
      }
      const record = entry as ScheduleRecord
      if (typeof record.id !== 'string' || record.id === '' || record.action === undefined) {
        throw new ScheduleStoreCorruptError('schedules.json: schedule entry missing id/action')
      }
      records.push(structuredClone(record))
    }
    return records
  }

  /** Atomic persist: same-directory temp file + rename (crash-safe). */
  saveAll(schedules: readonly ScheduleRecord[]): void {
    const dir = dirname(this.filePath)
    mkdirSync(dir, { recursive: true })
    const tmpPath = join(dir, `.schedules.json.tmp-${process.pid}-${randomUUID()}`)
    try {
      writeFileSync(
        tmpPath,
        `${JSON.stringify({ version: SCHEDULES_SCHEMA_VERSION, schedules }, null, 2)}\n`,
        'utf8',
      )
      renameSync(tmpPath, this.filePath)
    } catch (err) {
      try {
        rmSync(tmpPath, { force: true })
      } catch {
        /* best-effort temp cleanup */
      }
      throw err
    }
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Whether one cron field (`*`, `5`, `1-5`, `*\/15`, lists of them) fits its range. */
function isValidCronField(raw: string, min: number, max: number): boolean {
  return raw.split(',').every((part) => {
    const match = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
    if (match === null) return false
    const [, from, to, step] = match
    const low = from === undefined ? min : Number(from)
    const high = to === undefined ? low : Number(to)
    return low >= min && high <= max && low <= high && (step === undefined || Number(step) >= 1)
  })
}

/** Whether `expression` is a 5-field cron expression with every value in range. */
export function isValidCron(expression: string): boolean {
  const fields = expression.trim().split(/\s+/)
  const ranges = [
    [0, 59],
    [0, 23],
    [1, 31],
    [1, 12],
    [0, 7],
  ] as const
  return (
    fields.length === ranges.length &&
    ranges.every(([min, max], index) => isValidCronField(fields[index] ?? '', min, max))
  )
}

export type ScheduleValidation =
  | { readonly ok: true; readonly schedule: ScheduleRecord }
  | { readonly ok: false; readonly errors: readonly string[] }

function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
    return true
  } catch {
    return false
  }
}

export function validateSchedule(input: ScheduleRecord): ScheduleValidation {
  const errors: string[] = []
  if (typeof input.id !== 'string' || !SCHEDULE_ID_RE.test(input.id)) {
    errors.push('id must be a safe identifier')
  }
  const hasCron = input.cron !== undefined
  const hasInterval = input.intervalMs !== undefined
  if (!hasCron && !hasInterval) {
    errors.push('schedule needs a trigger: cron or intervalMs')
  }
  if (hasCron && !isValidCron(input.cron as string)) {
    errors.push(`invalid cron expression: ${input.cron}`)
  }
  if (hasInterval && (!Number.isInteger(input.intervalMs) || (input.intervalMs as number) < 1000)) {
    errors.push('intervalMs must be an integer >= 1000')
  }
  const timezone = input.timezone ?? 'UTC'
  if (!isValidTimezone(timezone)) errors.push(`invalid timezone: ${timezone}`)
  if (input.action === null || typeof input.action !== 'object' || !input.action.kind) {
    errors.push('action.kind is required')
  }
  if (
    input.maxRunsPerWindow !== undefined &&
    (!Number.isInteger(input.maxRunsPerWindow) || input.maxRunsPerWindow < 1)
  ) {
    errors.push('maxRunsPerWindow must be an integer >= 1')
  }
  if (input.windowMs !== undefined && (!Number.isInteger(input.windowMs) || input.windowMs < 1)) {
    errors.push('windowMs must be an integer >= 1')
  }
  if (
    input.wallClockMs !== undefined &&
    (!Number.isInteger(input.wallClockMs) || input.wallClockMs < 1)
  ) {
    errors.push('wallClockMs must be an integer >= 1')
  }
  if (input.overlapPolicy !== undefined && input.overlapPolicy !== 'skip') {
    errors.push("only overlapPolicy 'skip' is supported")
  }
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, schedule: input }
}
