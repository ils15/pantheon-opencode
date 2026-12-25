/**
 * trigger-scheduler.ts — decoupled, opt-in Trigger/Scheduler engine
 * (v2.8.0, PR6).
 *
 * DESIGN BOUNDARY (explicit, from `unsupported.mjs` 'board-transitions'):
 * the active-worker registry records work already running in this process;
 * it is NOT a scheduler and must never own schedule state, a durable queue,
 * or a timer. This engine is the separate, decoupled owner
 * of schedule state. The board-transitions seed entry is untouched.
 *
 * OPT-IN: the engine is OFF by default (`enabled: false`). `start()` is a
 * no-op returning false unless the consumer explicitly constructed the
 * engine with `enabled: true`. Nothing here polls: reactive schedules
 * subscribe to PantheonBus events (`bus.on`), and timer schedules arm
 * exactly one `.unref()`ed timer per schedule while enabled and the host
 * is alive. There are no zero-wake polling loops anywhere in this module.
 *
 * STORE CHOICE: schedules persist at `<workspace>/.pantheon/schedules.json`
 * (schema v1), written atomically (same-directory temp + rename, the PR13
 * pattern). Workspace-local because schedules are workspace intent a user
 * can inspect/edit; NOT inside the PR13 ledger (that file is the single
 * approval-checkpoints/decisions store and must not become a third
 * collection), and NOT in the active-worker registry (see above). A corrupt
 * store file fails closed ({@link ScheduleStoreCorruptError}).
 *
 * TRIGGERS: 5-field cron (with IANA `timezone`), `intervalMs`, and reactive
 * bus events (`board:message`, `step:unlocked`, `job:terminal`,
 * `review:verdict`, `worker:stalled`) with an optional shallow
 * payload filter. `maxRunsPerWindow` + `windowMs` rate-limit starts.
 *
 * SAFETY PER RUN:
 *   - single-flight per schedule (overlap policy `skip` is the only
 *     supported default) plus an idempotency-key dedupe;
 *   - budget reserve/settle through the injected PR17 PolicyGate — the
 *     gate stays the single counter owner; hard denial PAUSES the
 *     schedule, soft thresholds notify once per threshold;
 *   - `wallClockMs` bounds each run (injected-timer race; a timeout
 *     releases the reservation and counts as an error cycle);
 *   - stagnation disarms a schedule after 2 consecutive measured-empty-diff
 *     cycles or the same error twice (persisted `enabled: false`);
 *   - destructive/high-risk actions in UNATTENDED runs mint a PR13 pending
 *     checkpoint (`blockedReason: 'awaiting_approval'`) and HALT before the
 *     handler runs. PolicyGate grants are NOT approvals (distinct
 *     principal, PR17). With no approval store the run fails closed.
 *
 * OUT OF SCOPE (explicit): inbound HTTP webhooks. There is no HTTP listener
 * in this module and none is planned here — an inbound webhook would need
 * an authenticated host surface, which this decoupled engine must not grow.
 *
 * @module pantheon/trigger-scheduler
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { computeActionHash } from './approval-checkpoint-store.ts'
import type { PantheonBus, PantheonEventName } from './bus.ts'
import type { GateReserveResult } from './policy-gates.ts'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Bus events a schedule may react to (the PR6 reactive seam). */
export type ScheduleTriggerEvent =
  'board:message' | 'step:unlocked' | 'job:terminal' | 'review:verdict' | 'worker:stalled'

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
  readonly on?: ScheduleTriggerEvent | readonly ScheduleTriggerEvent[]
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

/** True when a schedule is mirrored to the host automation scheduler. */
export function isHostMirrored(
  record: Pick<ScheduleRecord, 'hostAutomationId'> | undefined,
): boolean {
  return (
    record !== undefined &&
    typeof record.hostAutomationId === 'string' &&
    record.hostAutomationId.trim() !== ''
  )
}

type MutableScheduleRecord = { -readonly [K in keyof ScheduleRecord]: ScheduleRecord[K] }

const LIVE_RUNTIME_FIELDS = [
  'lastRunAt',
  'runCount',
  'recentRunAts',
  'nextRunAt',
  'lastOutcome',
] as const

/** Definition fields that require clear/re-arm/re-subscribe when changed. */
function scheduleTriggerSignature(record: ScheduleRecord): string {
  const on =
    record.on === undefined ? undefined : Array.isArray(record.on) ? [...record.on] : [record.on]
  return JSON.stringify({
    cron: record.cron,
    intervalMs: record.intervalMs,
    timezone: record.timezone,
    on,
    eventFilter: record.eventFilter,
  })
}

/**
 * Reconcile a freshly loaded schedule into the live record object in place.
 * Definition and host-mirror fields come from the store; when a fire is in
 * flight, its newer in-memory runtime/result fields win over the disk copy.
 */
function reconcileScheduleRecord(
  existing: ScheduleRecord,
  loaded: ScheduleRecord,
  preserveLiveRuntime: boolean,
): void {
  const target = existing as MutableScheduleRecord
  const targetRecord = target as unknown as Record<string, unknown>
  const next: Record<string, unknown> = { ...loaded }
  if (preserveLiveRuntime) {
    const previous = existing as unknown as Record<string, unknown>
    for (const key of LIVE_RUNTIME_FIELDS) {
      if (previous[key] !== undefined) next[key] = structuredClone(previous[key])
      else delete next[key]
    }
  }
  for (const key of Object.keys(targetRecord)) {
    if (!(key in next)) delete targetRecord[key]
  }
  Object.assign(targetRecord, next)
}

/** What a fired handler reports back (same economy as the goal runner). */
export interface ScheduleRunOutcome {
  readonly changedFiles?: readonly string[]
  readonly fileDiffHash?: string
  readonly error?: string
  readonly done?: boolean
  readonly actualCostMicros?: number
}

export interface ScheduleInvocationContext {
  readonly scheduleId: string
  readonly schedule: ScheduleRecord
  readonly source: 'timer' | 'event' | 'manual'
  readonly firedAt: number
  readonly scheduledFor?: number
  readonly eventName?: ScheduleTriggerEvent
  readonly eventPayload?: unknown
  readonly idempotencyKey: string
}

export type ScheduleFireStatus =
  | 'ran'
  | 'timeout'
  | 'skipped_disabled'
  | 'skipped_paused'
  | 'skipped_overlap'
  | 'skipped_duplicate'
  | 'skipped_rate_limit'
  | 'skipped_mirrored'
  | 'paused_budget'
  | 'awaiting_approval'
  | 'not_found'

export interface ScheduleFireResult {
  readonly status: ScheduleFireStatus
  readonly scheduleId: string
  readonly reason?: string
  readonly checkpointId?: string
  readonly disarmedReason?: string
  readonly outcome?: ScheduleRunOutcome
}

export interface ScheduleFireOptions {
  readonly source?: 'timer' | 'event' | 'manual'
  readonly idempotencyKey?: string
  readonly eventName?: ScheduleTriggerEvent
  readonly eventPayload?: unknown
  readonly scheduledFor?: number
}

export interface ScheduleStats {
  readonly wakes: number
  readonly filtered: number
  readonly runs: number
  readonly skippedOverlap: number
  readonly skippedDuplicate: number
  readonly skippedRateLimit: number
  readonly pausedCount: number
  readonly haltedAwaitingApproval: number
  readonly disarmedCount: number
}

/** Structural subset of PR17's PolicyGate the scheduler consumes. */
export interface SchedulerPolicyGateLike {
  reserveToolCall(input: {
    readonly sessionID: string
    readonly tool: string
    readonly estimatedCostMicros?: number
  }): GateReserveResult
  settleToolCall(reservationId: string, actualCostMicros: number): boolean
  releaseToolCall(reservationId: string): boolean
}

/** Structural subset of PR13's ApprovalCheckpointStore the scheduler consumes. */
export interface SchedulerApprovalStoreLike {
  createPendingCheckpoint(input: {
    readonly sessionID: string
    readonly actionHash: string
    readonly tool?: string
    readonly stepKey?: string
    readonly now?: number
  }): { readonly id: string; readonly status: string }
  findBySessionAndHash(
    sessionID: string,
    actionHash: string,
    now?: number,
  ): { readonly id: string; readonly status: string } | undefined
}

export interface SchedulerTimerApi {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/** Minimal bus seam (the real PantheonBus satisfies it structurally). */
export interface TriggerBusLike {
  on(
    event: ScheduleTriggerEvent,
    listener: (payload: Record<string, unknown>) => void | Promise<void>,
  ): () => void
}

export interface TriggerSchedulerDeps {
  /** Opt-in switch. Default FALSE: `start()` no-ops until explicitly enabled. */
  readonly enabled?: boolean
  readonly bus?: TriggerBusLike | PantheonBus
  readonly store?: ScheduleStore
  readonly now?: () => number
  readonly timers?: SchedulerTimerApi
  readonly onFire: (
    ctx: ScheduleInvocationContext,
  ) => Promise<ScheduleRunOutcome | undefined> | ScheduleRunOutcome | undefined
  readonly policyGate?: SchedulerPolicyGateLike
  readonly approvalStore?: SchedulerApprovalStoreLike
  /** Scheduler runs are unattended by default; destructive actions gate. */
  readonly unattended?: boolean
  /** Default per-run wall-clock bound when a schedule does not set one. */
  readonly wallClockMs?: number
  readonly onNotify?: (event: {
    readonly scheduleId: string
    readonly sessionID: string
    readonly thresholds: readonly number[]
    readonly reason: string
  }) => void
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
// Cron: 5-field parse + timezone-correct next-run
// ---------------------------------------------------------------------------

export interface CronSpec {
  readonly minutes: readonly number[]
  readonly hours: readonly number[]
  readonly dom: readonly number[]
  readonly months: readonly number[]
  /** 0 and 7 both mean Sunday (normalized to 0). */
  readonly dow: readonly number[]
  readonly domRestricted: boolean
  readonly dowRestricted: boolean
}

function parseCronField(
  raw: string,
  min: number,
  max: number,
  normalize?: (v: number) => number,
): number[] | undefined {
  const values = new Set<number>()
  for (const part of raw.split(',')) {
    if (part === '') return undefined
    const [base, stepRaw] = part.split('/')
    if (base === undefined || base === '') return undefined
    let step = 1
    if (stepRaw !== undefined) {
      if (!/^\d+$/.test(stepRaw)) return undefined
      step = Number.parseInt(stepRaw, 10)
      if (step < 1) return undefined
    }
    let lo: number
    let hi: number
    if (base === '*') {
      lo = min
      hi = max
    } else if (/^\d+$/.test(base)) {
      lo = Number.parseInt(base, 10)
      hi = stepRaw !== undefined ? max : lo
    } else {
      const range = /^(\d+)-(\d+)$/.exec(base)
      if (range === null) return undefined
      lo = Number.parseInt(range[1] as string, 10)
      hi = Number.parseInt(range[2] as string, 10)
    }
    if (lo < min || hi > max || lo > hi) return undefined
    for (let v = lo; v <= hi; v += step) values.add(normalize !== undefined ? normalize(v) : v)
  }
  return [...values].sort((a, b) => a - b)
}

/** Parse a 5-field cron expression; undefined when malformed/out of range. */
export function parseCronExpression(expression: string): CronSpec | undefined {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5) return undefined
  const [minuteRaw, hourRaw, domRaw, monthRaw, dowRaw] = fields as [
    string,
    string,
    string,
    string,
    string,
  ]
  const minutes = parseCronField(minuteRaw, 0, 59)
  const hours = parseCronField(hourRaw, 0, 23)
  const dom = parseCronField(domRaw, 1, 31)
  const months = parseCronField(monthRaw, 1, 12)
  const dow = parseCronField(dowRaw, 0, 7, (v) => (v === 7 ? 0 : v))
  if (
    minutes === undefined ||
    hours === undefined ||
    dom === undefined ||
    months === undefined ||
    dow === undefined
  ) {
    return undefined
  }
  return {
    minutes,
    hours,
    dom,
    months,
    dow,
    domRestricted: domRaw !== '*',
    dowRestricted: dowRaw !== '*',
  }
}

interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const formatterCache = new Map<string, Intl.DateTimeFormat>()

function zonedFormatter(timezone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timezone)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    formatterCache.set(timezone, formatter)
  }
  return formatter
}

function zonedParts(epochMs: number, timezone: string): ZonedParts {
  const parts = zonedFormatter(timezone).formatToParts(new Date(epochMs))
  const get = (type: string): number => {
    const part = parts.find((p) => p.type === type)
    return part === undefined ? Number.NaN : Number.parseInt(part.value, 10)
  }
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  }
}

/** Offset (wall-clock UTC equivalent minus epoch) of `timezone` at `epochMs`. */
function zonedOffsetMs(epochMs: number, timezone: string): number {
  const p = zonedParts(epochMs, timezone)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return asUtc - Math.floor(epochMs / 1000) * 1000
}

/** Convert a wall-clock time in `timezone` to epoch ms; undefined if nonexistent (DST gap). */
function wallClockToEpoch(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): number | undefined {
  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, 0)
  let epoch = guessUtc - zonedOffsetMs(guessUtc, timezone)
  for (let i = 0; i < 3; i += 1) {
    const refined = guessUtc - zonedOffsetMs(epoch, timezone)
    if (refined === epoch) break
    epoch = refined
  }
  const back = zonedParts(epoch, timezone)
  if (
    back.year !== year ||
    back.month !== month ||
    back.day !== day ||
    back.hour !== hour ||
    back.minute !== minute
  ) {
    return undefined // wall time fell in a DST gap (or fold ambiguity resolved elsewhere)
  }
  return epoch
}

const CRON_SEARCH_DAYS = 1500 // > 4 years: covers Feb 29 from any start date

/**
 * Next epoch (ms, strictly after `fromMs`) matching a 5-field cron expression
 * in an IANA timezone. Standard cron DOM/DOW OR semantics apply when both
 * are restricted. Returns undefined for malformed expressions, invalid
 * timezones, or no match within the search horizon.
 */
export function nextCronRun(
  expression: string,
  timezone: string,
  fromMs: number,
): number | undefined {
  const spec = parseCronExpression(expression)
  if (spec === undefined) return undefined
  try {
    zonedFormatter(timezone)
  } catch {
    return undefined
  }
  const startParts = zonedParts(fromMs, timezone)
  // Walk calendar days in the target zone (pure calendar arithmetic on the
  // zoned date); only matching days pay Intl conversion per candidate.
  let cursor = Date.UTC(startParts.year, startParts.month - 1, startParts.day)
  for (let dayOffset = 0; dayOffset < CRON_SEARCH_DAYS; dayOffset += 1) {
    const dayDate = new Date(cursor)
    const year = dayDate.getUTCFullYear()
    const month = dayDate.getUTCMonth() + 1
    const day = dayDate.getUTCDate()
    const dow = dayDate.getUTCDay()
    cursor += 86_400_000
    if (!spec.months.includes(month)) continue
    const domMatch = spec.dom.includes(day)
    const dowMatch = spec.dow.includes(dow)
    const dayMatch =
      spec.domRestricted && spec.dowRestricted ? domMatch || dowMatch : domMatch && dowMatch
    if (!dayMatch) continue
    for (const hour of spec.hours) {
      for (const minute of spec.minutes) {
        if (
          dayOffset === 0 &&
          (hour < startParts.hour || (hour === startParts.hour && minute <= startParts.minute))
        ) {
          continue
        }
        const epoch = wallClockToEpoch(year, month, day, hour, minute, timezone)
        if (epoch !== undefined && epoch > fromMs) return epoch
      }
    }
  }
  return undefined
}

/** Next interval instant: last run + interval (or from + interval when never run). */
export function nextIntervalRun(intervalMs: number, fromMs: number, lastRunAt?: number): number {
  const base = lastRunAt ?? fromMs
  const next = base + intervalMs
  return next > fromMs ? next : fromMs + intervalMs
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export type ScheduleValidation =
  | { readonly ok: true; readonly schedule: ScheduleRecord }
  | { readonly ok: false; readonly errors: readonly string[] }

/** Names saved by earlier versions, still accepted in `schedules.json`. */
const RENAMED_TRIGGER_EVENTS: Readonly<Record<string, ScheduleTriggerEvent>> = {
  'swarm:stall:detected': 'worker:stalled',
}

function currentEventNames(on: ScheduleRecord['on']): ScheduleTriggerEvent[] {
  const events = on === undefined ? [] : Array.isArray(on) ? on : [on]
  return events.map((event) => RENAMED_TRIGGER_EVENTS[event] ?? event)
}

const TRIGGER_EVENTS: ReadonlySet<string> = new Set([
  'board:message',
  'step:unlocked',
  'job:terminal',
  'review:verdict',
  'worker:stalled',
])

function isValidTimezone(timezone: string): boolean {
  try {
    zonedFormatter(timezone)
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
  const hasEvent = input.on !== undefined
  if (!hasCron && !hasInterval && !hasEvent) {
    errors.push('schedule needs a trigger: cron, intervalMs, or on')
  }
  if (hasCron && parseCronExpression(input.cron as string) === undefined) {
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
  if (hasEvent) {
    for (const event of currentEventNames(input.on)) {
      if (!TRIGGER_EVENTS.has(event)) errors.push(`unsupported trigger event: ${String(event)}`)
    }
  }
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, schedule: input }
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

const DEFAULT_WALL_CLOCK_MS = 30_000
const DEFAULT_WINDOW_MS = 60_000
const STAGNATION_LIMIT = 2
const MAX_SEEN_KEYS = 256
const MAX_RECENT_RUNS = 100

const realTimers: SchedulerTimerApi = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

function unrefHandle(handle: unknown): void {
  if (handle !== null && typeof handle === 'object') {
    const maybe = (handle as { unref?: unknown }).unref
    if (typeof maybe === 'function') maybe.call(handle)
  }
}

interface ScheduleRuntime {
  inFlight: boolean
  pausedReason: string | undefined
  disarmedReason: string | undefined

  timer: unknown
  unsubscribes: Array<() => void>
  seenKeys: Set<string>
  noDiffStreak: number
  sameErrorStreak: number
  lastError: string | undefined
  stats: MutableScheduleStats
}

interface MutableScheduleStats {
  wakes: number
  filtered: number
  runs: number
  skippedOverlap: number
  skippedDuplicate: number
  skippedRateLimit: number
  pausedCount: number
  haltedAwaitingApproval: number
  disarmedCount: number
}

function freshStats(): MutableScheduleStats {
  return {
    wakes: 0,
    filtered: 0,
    runs: 0,
    skippedOverlap: 0,
    skippedDuplicate: 0,
    skippedRateLimit: 0,
    pausedCount: 0,
    haltedAwaitingApproval: 0,
    disarmedCount: 0,
  }
}

const TIMED_OUT = Symbol('trigger-scheduler-wall-clock-timeout')

/**
 * In-process registry of started schedulers so the host automations bridge
 * can notify a live scheduler after it rewrites `.pantheon/schedules.json`
 * (mirror markers). Populated only by `start()`, removed by `stop()`.
 */
const activeSchedulers = new Set<TriggerScheduler>()

/**
 * Reload every started scheduler whose store file matches `filePath`.
 * `filePath` undefined reloads all started schedulers. Safe no-op when none.
 */
export function notifyScheduleStoreChanged(filePath?: string): void {
  for (const scheduler of [...activeSchedulers]) {
    try {
      scheduler.reloadFromStore(filePath)
    } catch {
      // Notification is best-effort; the scheduler already loaded state.
    }
  }
}

export class TriggerScheduler {
  private readonly engineEnabled: boolean
  private readonly bus: TriggerBusLike | undefined
  private readonly store: ScheduleStore | undefined
  private readonly now: () => number
  private readonly timers: SchedulerTimerApi
  private readonly onFire: TriggerSchedulerDeps['onFire']
  private readonly policyGate: SchedulerPolicyGateLike | undefined
  private readonly approvalStore: SchedulerApprovalStoreLike | undefined
  private readonly unattended: boolean
  private readonly defaultWallClockMs: number
  private readonly onNotify: TriggerSchedulerDeps['onNotify']
  private readonly schedules = new Map<string, ScheduleRecord>()
  private readonly runtimes = new Map<string, ScheduleRuntime>()
  private readonly inFlightFires = new Set<Promise<unknown>>()
  private started = false
  private fireCounter = 0

  constructor(deps: TriggerSchedulerDeps) {
    this.engineEnabled = deps.enabled ?? false
    this.bus = deps.bus as unknown as TriggerBusLike | undefined
    this.store = deps.store
    this.now = deps.now ?? Date.now
    this.timers = deps.timers ?? realTimers
    this.onFire = deps.onFire
    this.policyGate = deps.policyGate
    this.approvalStore = deps.approvalStore
    this.unattended = deps.unattended ?? true
    this.defaultWallClockMs =
      deps.wallClockMs !== undefined && Number.isFinite(deps.wallClockMs) && deps.wallClockMs > 0
        ? Math.floor(deps.wallClockMs)
        : DEFAULT_WALL_CLOCK_MS
    this.onNotify = deps.onNotify
    if (deps.store !== undefined) {
      for (const record of deps.store.load()) this.schedules.set(record.id, record)
    }
  }

  /** True only when constructed opted-in AND start()ed. */
  isStarted(): boolean {
    return this.started
  }

  /**
   * Begin reacting/arming. Opt-in: returns false (and arms nothing) when the
   * engine was not constructed with `enabled: true`.
   */
  start(): boolean {
    if (!this.engineEnabled) return false
    if (this.started) return true
    // Pick up mirror markers written while the scheduler was constructed but
    // not yet started (e.g. bridge sync ran in between).
    this.reloadFromStore()
    this.started = true
    activeSchedulers.add(this)
    for (const record of this.schedules.values()) {
      if (record.enabled === false) continue
      if (isHostMirrored(record)) continue
      const runtime = this.runtimeFor(record.id)
      if (runtime.pausedReason !== undefined || runtime.disarmedReason !== undefined) continue
      this.subscribeEvents(record, runtime)
      this.armTimer(record, runtime)
    }
    return true
  }

  /** Unsubscribe every event and cancel every timer. Idempotent. */
  stop(): void {
    this.started = false
    activeSchedulers.delete(this)
    for (const runtime of this.runtimes.values()) {
      this.clearTimer(runtime)
      for (const unsubscribe of runtime.unsubscribes.splice(0)) unsubscribe()
    }
  }

  /**
   * Reload schedule definitions/markers from the store file and reconcile
   * running state: mirrored or disabled entries lose their local timer/event
   * subscription, removed entries are dropped, and enabled local entries are
   * re-armed. A `filePath` filter makes this a no-op for other stores.
   * Returns false when there is no store, the filter does not match, or the
   * file cannot be read (fail-safe: current state kept).
   */
  reloadFromStore(filePath?: string): boolean {
    if (this.store === undefined) return false
    if (filePath !== undefined && this.store.filePath !== filePath) return false
    let loaded: ScheduleRecord[]
    try {
      loaded = this.store.load()
    } catch {
      return false
    }
    const loadedIds = new Set<string>()
    for (const record of loaded) loadedIds.add(record.id)
    for (const [id, runtime] of this.runtimes) {
      if (loadedIds.has(id)) continue
      this.clearTimer(runtime)
      for (const unsubscribe of runtime.unsubscribes.splice(0)) unsubscribe()
      // Keep the runtime while a fire is in flight; that fire still holds the
      // runtime reference for its stats/finally and removes it on completion.
      if (!runtime.inFlight) this.runtimes.delete(id)
    }
    const previous = new Map(this.schedules)
    this.schedules.clear()
    const triggerChanged = new Set<string>()
    for (const loadedRecord of loaded) {
      const existing = previous.get(loadedRecord.id)
      if (existing === undefined) {
        this.schedules.set(loadedRecord.id, loadedRecord)
        triggerChanged.add(loadedRecord.id)
        continue
      }
      if (scheduleTriggerSignature(existing) !== scheduleTriggerSignature(loadedRecord)) {
        triggerChanged.add(loadedRecord.id)
      }
      // Mutate the existing record in place so an in-flight fireInternal()
      // closure keeps writing runtime/results into the object this map holds
      // (persist() then saves the fresh accounting). While a fire runs, keep
      // its live runtime fields over the possibly stale disk snapshot.
      reconcileScheduleRecord(
        existing,
        loadedRecord,
        this.runtimes.get(loadedRecord.id)?.inFlight === true,
      )
      this.schedules.set(loadedRecord.id, existing)
    }
    if (this.started) {
      for (const record of this.schedules.values()) {
        const runtime = this.runtimeFor(record.id)
        if (
          record.enabled === false ||
          isHostMirrored(record) ||
          runtime.pausedReason !== undefined ||
          runtime.disarmedReason !== undefined
        ) {
          this.clearTimer(runtime)
          for (const unsubscribe of runtime.unsubscribes.splice(0)) unsubscribe()
          continue
        }
        if (triggerChanged.has(record.id)) {
          // Trigger descriptor changed (or entry is new/local-again): drop the
          // old timer/subscriptions and requeue from the new definition.
          this.clearTimer(runtime)
          for (const unsubscribe of runtime.unsubscribes.splice(0)) unsubscribe()
        }
        if (record.on !== undefined) this.subscribeEvents(record, runtime)
        else if (runtime.unsubscribes.length > 0) {
          for (const unsubscribe of runtime.unsubscribes.splice(0)) unsubscribe()
        }
        if (runtime.timer === undefined) this.armTimer(record, runtime)
      }
    }
    return true
  }

  dispose(): void {
    this.stop()
  }

  /** Await every currently tracked fire (deterministic tests / shutdown). */
  async settled(): Promise<void> {
    while (this.inFlightFires.size > 0) {
      await Promise.allSettled([...this.inFlightFires])
    }
  }

  addSchedule(definition: ScheduleRecord): ScheduleRecord {
    const validation = validateSchedule(definition)
    if (!validation.ok) {
      throw new TypeError(`invalid schedule: ${validation.errors.join('; ')}`)
    }
    const record: ScheduleRecord = {
      ...structuredClone(validation.schedule),
      enabled: validation.schedule.enabled ?? true,
    }
    this.schedules.set(record.id, record)
    this.persist()
    if (this.started && record.enabled !== false && !isHostMirrored(record)) {
      const runtime = this.runtimeFor(record.id)
      this.subscribeEvents(record, runtime)
      this.armTimer(record, runtime)
    }
    return structuredClone(record)
  }

  getSchedule(id: string): ScheduleRecord | undefined {
    const record = this.schedules.get(id)
    return record === undefined ? undefined : structuredClone(record)
  }

  listSchedules(): ScheduleRecord[] {
    return [...this.schedules.values()].map((s) => structuredClone(s))
  }

  stats(id: string): ScheduleStats {
    return { ...this.runtimeFor(id).stats }
  }

  /** Enable/disable a schedule; enabling resets its stagnation streaks. */
  setEnabled(id: string, enabled: boolean): void {
    const record = this.schedules.get(id)
    if (record === undefined) return
    record.enabled = enabled
    const runtime = this.runtimeFor(id)
    if (enabled) {
      runtime.noDiffStreak = 0
      runtime.sameErrorStreak = 0
      runtime.lastError = undefined
      runtime.disarmedReason = undefined
      runtime.pausedReason = undefined
      this.persist()
      if (this.started && !isHostMirrored(record)) {
        this.subscribeEvents(record, runtime)
        this.armTimer(record, runtime)
      }
    } else {
      this.persist()
      this.clearTimer(runtime)
      for (const unsubscribe of runtime.unsubscribes.splice(0)) unsubscribe()
    }
  }

  /** Clear a budget pause (or a disarm) and re-subscribe/re-arm. */
  resume(id: string): void {
    const runtime = this.runtimeFor(id)
    runtime.pausedReason = undefined
    if (runtime.disarmedReason !== undefined) {
      runtime.disarmedReason = undefined
      runtime.noDiffStreak = 0
      runtime.sameErrorStreak = 0
      runtime.lastError = undefined
      const record = this.schedules.get(id)
      if (record !== undefined && this.started) {
        record.enabled = true
        this.persist()
      }
    }
    const record = this.schedules.get(id)
    if (
      record !== undefined &&
      this.started &&
      record.enabled !== false &&
      !isHostMirrored(record)
    ) {
      this.subscribeEvents(record, runtime)
      this.armTimer(record, runtime)
    }
  }

  /** Next scheduled instant for cron/interval schedules; undefined otherwise. */
  nextRunAt(id: string, fromMs: number = this.now()): number | undefined {
    const record = this.schedules.get(id)
    if (record === undefined) return undefined
    if (isHostMirrored(record)) return undefined
    return this.computeNextRun(record, fromMs)
  }

  /**
   * Fire one schedule now (manual entry point; timers and bus events funnel
   * through the same path). See the module header for the safety order:
   * enabled → duplicate → single-flight → rate window → unattended-approval
   * gate → budget reserve → handler (wall-clock bounded) → settle → streaks.
   */
  async fire(scheduleId: string, opts: ScheduleFireOptions = {}): Promise<ScheduleFireResult> {
    const tracked = this.fireInternal(scheduleId, opts)
    this.inFlightFires.add(tracked)
    try {
      return await tracked
    } finally {
      this.inFlightFires.delete(tracked)
    }
  }

  // -- internals ------------------------------------------------------------

  private async fireInternal(
    scheduleId: string,
    opts: ScheduleFireOptions,
  ): Promise<ScheduleFireResult> {
    const record = this.schedules.get(scheduleId)
    if (record === undefined) return { status: 'not_found', scheduleId }
    if (isHostMirrored(record)) {
      return { status: 'skipped_mirrored', scheduleId, reason: 'host_automation_mirror' }
    }
    if (!this.started) {
      return { status: 'skipped_disabled', scheduleId, reason: 'engine_not_started' }
    }
    if (record.enabled === false) {
      return { status: 'skipped_disabled', scheduleId, reason: 'schedule_disabled' }
    }
    const runtime = this.runtimeFor(scheduleId)
    if (runtime.pausedReason !== undefined) {
      return { status: 'skipped_paused', scheduleId, reason: runtime.pausedReason }
    }
    if (runtime.disarmedReason !== undefined) {
      return { status: 'skipped_disabled', scheduleId, reason: runtime.disarmedReason }
    }

    const now = this.now()
    const idempotencyKey =
      opts.idempotencyKey ?? this.deriveIdempotencyKey(record, opts.source ?? 'manual', opts)
    if (runtime.seenKeys.has(idempotencyKey)) {
      runtime.stats.skippedDuplicate += 1
      return { status: 'skipped_duplicate', scheduleId, reason: idempotencyKey }
    }
    runtime.seenKeys.add(idempotencyKey)
    this.pruneSeenKeys(runtime)

    if (runtime.inFlight) {
      runtime.stats.skippedOverlap += 1
      return { status: 'skipped_overlap', scheduleId, reason: 'already_running' }
    }

    const windowMs = record.windowMs ?? DEFAULT_WINDOW_MS
    if (record.maxRunsPerWindow !== undefined) {
      const recent = (record.recentRunAts ?? []).filter((ts) => now - ts < windowMs)
      record.recentRunAts = recent
      if (recent.length >= record.maxRunsPerWindow) {
        runtime.stats.skippedRateLimit += 1
        return { status: 'skipped_rate_limit', scheduleId, reason: 'max_runs_per_window' }
      }
    }

    // Unattended destructive actions gate BEFORE any handler/budget spend.
    if (this.unattended && record.action.risk !== undefined && record.action.risk !== 'normal') {
      const gate = this.gateDestructive(record)
      if (gate !== null) {
        runtime.stats.haltedAwaitingApproval += 1
        return {
          status: 'awaiting_approval',
          scheduleId,
          reason: 'awaiting_approval',
          ...(gate.checkpointId !== undefined ? { checkpointId: gate.checkpointId } : {}),
        }
      }
    }

    let reservationId: string | undefined
    if (this.policyGate !== undefined && record.sessionID !== undefined) {
      const reserved = this.policyGate.reserveToolCall({
        sessionID: record.sessionID,
        tool: record.action.tool ?? 'trigger_scheduler',
        estimatedCostMicros: record.action.estimatedCostMicros ?? 0,
      })
      if (!reserved.ok) {
        const reason = `budget_denied:${reserved.reason}`
        runtime.pausedReason = reason
        runtime.stats.pausedCount += 1
        this.clearTimer(runtime)
        for (const unsubscribe of runtime.unsubscribes.splice(0)) unsubscribe()
        record.lastOutcome = 'paused_budget'
        this.persist()
        return { status: 'paused_budget', scheduleId, reason }
      }
      reservationId = reserved.reservationId
      if (reserved.notifyThresholds.length > 0) {
        this.onNotify?.({
          scheduleId,
          sessionID: record.sessionID,
          thresholds: reserved.notifyThresholds,
          reason: 'budget_soft_threshold',
        })
      }
    }

    runtime.inFlight = true
    const wallClockMs = record.wallClockMs ?? this.defaultWallClockMs
    let finalized = false
    const releaseReservation = (): void => {
      if (!finalized && reservationId !== undefined && this.policyGate !== undefined) {
        finalized = true
        this.policyGate.releaseToolCall(reservationId)
      }
    }
    const settleReservation = (actualMicros: number): void => {
      if (!finalized && reservationId !== undefined && this.policyGate !== undefined) {
        finalized = true
        this.policyGate.settleToolCall(reservationId, actualMicros)
      }
    }

    try {
      const ctx: ScheduleInvocationContext = {
        scheduleId,
        schedule: structuredClone(record),
        source: opts.source ?? 'manual',
        firedAt: now,
        ...(opts.scheduledFor !== undefined ? { scheduledFor: opts.scheduledFor } : {}),
        ...(opts.eventName !== undefined ? { eventName: opts.eventName } : {}),
        ...(opts.eventPayload !== undefined ? { eventPayload: opts.eventPayload } : {}),
        idempotencyKey,
      }
      const raced = await this.runWithWallClock(ctx, wallClockMs)
      if (raced === TIMED_OUT) {
        releaseReservation()
        record.recentRunAts = [...(record.recentRunAts ?? []), now].slice(-MAX_RECENT_RUNS)
        record.lastRunAt = now
        record.runCount = (record.runCount ?? 0) + 1
        record.lastOutcome = 'timeout'
        const disarmedReason = this.updateStreaks(runtime, { error: 'wall_clock_timeout' })
        this.disarmIfStagnant(record, runtime, disarmedReason)
        const timeoutNextRunAt = this.computeNextRun(record, this.now())
        if (timeoutNextRunAt !== undefined) record.nextRunAt = timeoutNextRunAt
        else delete record.nextRunAt
        this.persist()
        runtime.stats.runs += 1
        return {
          status: 'timeout',
          scheduleId,
          reason: 'wall_clock_timeout',
          ...(disarmedReason !== undefined ? { disarmedReason } : {}),
          outcome: { error: 'wall_clock_timeout' },
        }
      }

      const outcome: ScheduleRunOutcome = raced ?? {}
      settleReservation(outcome.actualCostMicros ?? record.action.estimatedCostMicros ?? 0)
      runtime.stats.runs += 1
      record.recentRunAts = [...(record.recentRunAts ?? []), now].slice(-MAX_RECENT_RUNS)
      record.lastRunAt = now
      record.runCount = (record.runCount ?? 0) + 1
      record.lastOutcome = outcome.error !== undefined ? 'error' : 'ran'
      const disarmedReason = this.updateStreaks(runtime, outcome)
      this.disarmIfStagnant(record, runtime, disarmedReason)
      const nextRunAt = this.computeNextRun(record, this.now())
      if (nextRunAt !== undefined) record.nextRunAt = nextRunAt
      else delete record.nextRunAt
      this.persist()
      return {
        status: 'ran',
        scheduleId,
        ...(disarmedReason !== undefined ? { disarmedReason } : {}),
        outcome,
      }
    } finally {
      runtime.inFlight = false
      if (!this.schedules.has(scheduleId)) {
        // The schedule was removed (reload/delete) while this fire was in
        // flight; clean up its retained runtime instead of re-arming a ghost.
        this.clearTimer(runtime)
        for (const unsubscribe of runtime.unsubscribes.splice(0)) unsubscribe()
        if (this.runtimes.get(scheduleId) === runtime) this.runtimes.delete(scheduleId)
      } else if (opts.source === 'timer') {
        const current = this.schedules.get(scheduleId)
        if (current !== undefined) this.armTimer(current, runtime)
      }
    }
  }

  private deriveIdempotencyKey(
    record: ScheduleRecord,
    source: 'timer' | 'event' | 'manual',
    opts: {
      readonly eventName?: ScheduleTriggerEvent
      readonly eventPayload?: unknown
      readonly scheduledFor?: number
    },
  ): string {
    if (source === 'timer' && opts.scheduledFor !== undefined) {
      return `${record.id}:scheduled:${opts.scheduledFor}`
    }
    if (source === 'event' && opts.eventPayload !== null && typeof opts.eventPayload === 'object') {
      const payload = opts.eventPayload as Record<string, unknown>
      const discriminator =
        payload.seq ?? payload.taskID ?? payload.stepKey ?? payload.timestamp ?? this.now()
      return `${record.id}:${opts.eventName ?? 'event'}:${String(discriminator)}`
    }
    this.fireCounter += 1
    return `${record.id}:manual:${this.now()}:${this.fireCounter}`
  }

  private pruneSeenKeys(runtime: ScheduleRuntime): void {
    while (runtime.seenKeys.size > MAX_SEEN_KEYS) {
      const oldest = runtime.seenKeys.values().next().value as string | undefined
      if (oldest === undefined) break
      runtime.seenKeys.delete(oldest)
    }
  }

  /**
   * Unattended destructive gate. Returns null when the run may proceed (a
   * human already approved this exact action); otherwise the halt receipt.
   */
  private gateDestructive(record: ScheduleRecord): { checkpointId?: string } | null {
    const sessionID = record.sessionID
    if (sessionID === undefined || this.approvalStore === undefined) {
      return {} // fail closed: nobody can approve what has no store/session
    }
    const actionHash = computeActionHash({
      kind: 'trigger-scheduler-action',
      scheduleId: record.id,
      actionKind: record.action.kind,
      tool: record.action.tool ?? record.action.kind,
      risk: record.action.risk,
      payload: record.action.payload ?? null,
    })
    const existing = this.approvalStore.findBySessionAndHash(sessionID, actionHash, this.now())
    if (existing !== undefined && existing.status === 'approved') return null
    const checkpoint = this.approvalStore.createPendingCheckpoint({
      sessionID,
      actionHash,
      tool: record.action.tool ?? record.action.kind,
      stepKey: `schedule:${record.id}`,
      now: this.now(),
    })
    return { checkpointId: checkpoint.id }
  }

  /** Returns a disarm reason when a stagnation streak trips this cycle. */
  private updateStreaks(runtime: ScheduleRuntime, outcome: ScheduleRunOutcome): string | undefined {
    let disarmedReason: string | undefined
    if (outcome.error !== undefined && outcome.error !== '') {
      if (outcome.error === runtime.lastError) {
        runtime.sameErrorStreak += 1
      } else {
        runtime.lastError = outcome.error
        runtime.sameErrorStreak = 1
      }
      if (runtime.sameErrorStreak >= STAGNATION_LIMIT) disarmedReason = 'stagnation_same_error'
    } else {
      runtime.lastError = undefined
      runtime.sameErrorStreak = 0
    }

    const diffMeasured = outcome.changedFiles !== undefined || outcome.fileDiffHash !== undefined
    if (diffMeasured) {
      const signature =
        outcome.fileDiffHash ??
        (outcome.changedFiles !== undefined && outcome.changedFiles.length > 0
          ? outcome.changedFiles.join('\n')
          : '')
      if (signature === '') {
        runtime.noDiffStreak += 1
        if (runtime.noDiffStreak >= STAGNATION_LIMIT && disarmedReason === undefined) {
          disarmedReason = 'stagnation_no_diff'
        }
      } else {
        runtime.noDiffStreak = 0
      }
    }
    return disarmedReason
  }

  private disarmIfStagnant(
    record: ScheduleRecord,
    runtime: ScheduleRuntime,
    disarmedReason: string | undefined,
  ): void {
    if (disarmedReason === undefined) return
    runtime.disarmedReason = disarmedReason
    runtime.stats.disarmedCount += 1
    record.enabled = false
    record.lastOutcome = disarmedReason
    this.clearTimer(runtime)
    for (const unsubscribe of runtime.unsubscribes.splice(0)) unsubscribe()
  }

  private async runWithWallClock(
    ctx: ScheduleInvocationContext,
    wallClockMs: number,
  ): Promise<ScheduleRunOutcome | undefined | typeof TIMED_OUT> {
    let timerHandle: unknown
    const timeoutPromise = new Promise<typeof TIMED_OUT>((resolveTimeout) => {
      timerHandle = this.timers.setTimeout(() => resolveTimeout(TIMED_OUT), wallClockMs)
      unrefHandle(timerHandle)
    })
    const handlerPromise = (async (): Promise<ScheduleRunOutcome | undefined> => {
      try {
        return await this.onFire(ctx)
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) }
      }
    })()
    const raced = await Promise.race([handlerPromise, timeoutPromise])
    if (timerHandle !== undefined) this.timers.clearTimeout(timerHandle)
    return raced
  }

  private computeNextRun(record: ScheduleRecord, fromMs: number): number | undefined {
    if (record.cron !== undefined) {
      return nextCronRun(record.cron, record.timezone ?? 'UTC', fromMs)
    }
    if (record.intervalMs !== undefined) {
      return nextIntervalRun(record.intervalMs, fromMs, record.lastRunAt)
    }
    return undefined
  }

  private subscribeEvents(record: ScheduleRecord, runtime: ScheduleRuntime): void {
    if (isHostMirrored(record)) return
    if (this.bus === undefined || record.on === undefined) return
    if (runtime.unsubscribes.length > 0) return // already subscribed
    const events = currentEventNames(record.on)
    const on = this.bus.on.bind(this.bus) as (
      event: string,
      listener: (payload: Record<string, unknown>) => void,
    ) => () => void
    for (const event of events) {
      const unsubscribe = on(event, (payload) => {
        runtime.stats.wakes += 1
        if (!this.matchesFilter(record, payload)) {
          runtime.stats.filtered += 1
          return
        }
        void this.fire(record.id, {
          source: 'event',
          eventName: event as ScheduleTriggerEvent,
          eventPayload: payload,
        }).catch(() => {})
      })
      runtime.unsubscribes.push(unsubscribe)
    }
  }

  private matchesFilter(record: ScheduleRecord, payload: Record<string, unknown>): boolean {
    if (record.eventFilter === undefined) return true
    for (const [key, expected] of Object.entries(record.eventFilter)) {
      if (payload[key] !== expected) return false
    }
    return true
  }

  private armTimer(record: ScheduleRecord, runtime: ScheduleRuntime): void {
    if (!this.started || record.enabled === false) return
    if (isHostMirrored(record)) return
    if (runtime.pausedReason !== undefined || runtime.disarmedReason !== undefined) return
    if (record.cron === undefined && record.intervalMs === undefined) return
    if (runtime.timer !== undefined) return
    const fromMs = this.now()
    const next = this.computeNextRun(record, fromMs)
    if (next === undefined) return
    record.nextRunAt = next
    const delay = Math.max(0, next - fromMs)
    const handle = this.timers.setTimeout(() => {
      runtime.timer = undefined
      void this.fire(record.id, {
        source: 'timer',
        scheduledFor: next,
      }).catch(() => {})
    }, delay)
    runtime.timer = handle
    unrefHandle(handle)
  }

  private clearTimer(runtime: ScheduleRuntime): void {
    if (runtime.timer !== undefined) {
      this.timers.clearTimeout(runtime.timer)
      runtime.timer = undefined
    }
  }

  private runtimeFor(id: string): ScheduleRuntime {
    let runtime = this.runtimes.get(id)
    if (runtime === undefined) {
      runtime = {
        inFlight: false,
        pausedReason: undefined,
        disarmedReason: undefined,
        timer: undefined,
        unsubscribes: [],
        seenKeys: new Set(),
        noDiffStreak: 0,
        sameErrorStreak: 0,
        lastError: undefined,
        stats: freshStats(),
      }
      this.runtimes.set(id, runtime)
    }
    return runtime
  }

  /**
   * Persist the full schedule map without clobbering concurrent bridge
   * writes: re-read disk, adopt disk-only entries, and treat disk host
   * mirror markers (`hostAutomationId/Hash/SyncedAt`) as authoritative for
   * every known id before saving atomically.
   */
  private persist(): void {
    if (this.store === undefined) return
    let disk: ScheduleRecord[] | undefined
    try {
      disk = this.store.load()
    } catch {
      disk = undefined
    }
    if (disk !== undefined) {
      const diskById = new Map(disk.map((record) => [record.id, record]))
      for (const diskRecord of disk) {
        if (!this.schedules.has(diskRecord.id)) {
          this.schedules.set(diskRecord.id, structuredClone(diskRecord))
        }
      }
      for (const [id, record] of this.schedules) {
        const diskRecord = diskById.get(id)
        if (diskRecord === undefined) continue
        if (diskRecord.hostAutomationId !== undefined) {
          record.hostAutomationId = diskRecord.hostAutomationId
        } else {
          delete record.hostAutomationId
        }
        if (diskRecord.hostAutomationHash !== undefined) {
          record.hostAutomationHash = diskRecord.hostAutomationHash
        } else {
          delete record.hostAutomationHash
        }
        if (diskRecord.hostAutomationSyncedAt !== undefined) {
          record.hostAutomationSyncedAt = diskRecord.hostAutomationSyncedAt
        } else {
          delete record.hostAutomationSyncedAt
        }
      }
    }
    this.store.saveAll([...this.schedules.values()])
  }
}

/** Bus event names this engine can subscribe to (documentation constant). */
export const SCHEDULE_TRIGGER_EVENTS: readonly ScheduleTriggerEvent[] = Object.freeze([
  'board:message',
  'step:unlocked',
  'job:terminal',
  'review:verdict',
  'worker:stalled',
])

export type { PantheonEventName }
