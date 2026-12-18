/**
 * OpenCode 2.6+ host automations bridge — C2 (deepwork
 * `opencode-v26-alignment`, decision D01: feature-detect + fallback).
 *
 * HOST CONTRACT (verified against the local `@opencode/schema@2.4.1`
 * `automation` declarations and `@opencode/plugin@2.4.1` adapter):
 * - `ctx.experimental.automation` is wired for `create | list | delete`;
 *   `update` is OPTIONAL (the client API exposes it, the 2.6 plugin adapter
 *   may not wire it). `list()` returns `Info[]` (normalized defensively from
 *   `{ data: Info[] }` too), `create(input)` returns the created `Info`.
 * - Triggers: `{ type: "cron", cron, tz? }`, `{ type: "every", every: "<duration>", tz? }`,
 *   `{ type: "at", at, tz? }`, `{ type: "event", server, event, args? }`.
 * - Actions: `{ type: "prompt", prompt, to? }`, `{ type: "code", code, args? }`,
 *   `{ type: "shell", command }`.
 * - Duration strings such as `"90 seconds"`, `"5 minutes"`, `"2 hours"`.
 * - `timeout` per job: 2.6.0 added an explicit optional timeout and removed
 *   the 30s default cap on code automations (foreground shell is capped at
 *   10 minutes). The local 2.4.1 schema predates that field, so the mapped
 *   timeout is carried as a structural optional `timeout` on the host action
 *   and is only added when the Pantheon entry sets an explicit timeout
 *   (`wallClockMs`). Nothing is invented when it is absent.
 *
 * MAPPING (pure, documented):
 * - schedule `cron` (+ `timezone`, defaulting to `UTC` exactly like Pantheon's
 *   own scheduler) -> host `cron` trigger with an explicit `tz`;
 * - schedule `intervalMs` -> host `every` trigger (`"<n> seconds"`, keeping
 *   millisecond precision as `"<n> millis"` / fractional seconds when needed);
 * - schedule `on` (internal PantheonBus event) -> NOT bridgeable (host event
 *   triggers are MCP push events), stays on Pantheon's own scheduler;
 * - schedule `action.payload` must carry the explicit host-shaped material:
 *   `kind: "shell"` -> `payload.command` (or string payload),
 *   `kind: "code"` -> `payload.code` + optional `payload.args`,
 *   `kind: "prompt"` -> `payload.prompt` (or `message`/`text`) + optional
 *   `payload.to`/`payload.session`/`payload.subagent`. Any other kind stays
 *   local (never guessed).
 *
 * IDEMPOTENCY:
 * - Host automation name is deterministic: `pantheon:<scheduleId>` with a
 *   safe-id check (`^[A-Za-z0-9][A-Za-z0-9._-]*$`) so a schedule id can never
 *   forge a `pantheon:`-prefixed hierarchy.
 * - The local `.pantheon/schedules.json` entry persists
 *   `hostAutomationId`, `hostAutomationHash` (descriptor fingerprint) and
 *   `hostAutomationSyncedAt`. Re-sync creates only missing automations,
 *   updates changed ones in place when host `update` exists, otherwise
 *   deletes then creates (never both live), adopts by deterministic name
 *   when the local marker was lost (in place when the host descriptor already
 *   matches, even without `update`), and removes duplicate host entries.
 * - Disabled mirrored entries and entries whose action no longer maps have
 *   their host automation deleted so the host never fires a stale job.
 * - After local entries are processed, host `pantheon:*` automations that are
 *   in scope for this workspace directory but no longer exist locally are
 *   swept so deleting a local schedule sticks and is never resurrected.
 *
 * WORKSPACE SCOPING:
 * - `list`/`create` carry `directory: <workspaceDir>` (resolved per host
 *   schema `automation.list({ directory })` / `automation.create({ …, directory })`).
 * - Listed `Info.directory`/`Info.projectID` are verified before update,
 *   delete or adoption; two worktrees sharing a project can never collide on
 *   the deterministic `pantheon:<id>` name.
 *
 * SINGLE SCHEDULING SOURCE OF TRUTH:
 * - `TriggerScheduler` treats any entry with `hostAutomationId` as mirrored:
 *   no local timer, no bus subscription, `fire()` -> `skipped_mirrored`.
 * - A running `TriggerScheduler` is notified after bridge writes
 *   (`reloadFromStore()`) and merges mirror markers from disk on persist so a
 *   live scheduler never fires a mirrored entry twice or clobbers markers.
 * - Without the host automation API every function here is a no-op: no
 *   store writes, no markers, legacy scheduler behavior unchanged.
 *
 * REACHABILITY:
 * - Plugin setup constructs the bridge I/O-free (feature-detected) and
 *   registers the explicit `pantheon_host_automations` tool (`status|sync|import`)
 *   only when the host automation API exists. Setup never auto-creates or
 *   auto-syncs automations; the tool is the bounded explicit trigger. On
 *   dispose/reload the bridge and tool are cleared/gone.
 *
 * NOTHING HERE THROWS to the caller: hostile getters, sync throws, rejected
 * promises and malformed shapes are contained and reported in summaries.
 * Pantheon never registers a conflicting `/automation` slash command — the
 * host owns `/automation` and its automation tools.
 *
 * @module host-automations-bridge
 */

import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { type HostAutomationApi, hasAutomation } from './host-capabilities.ts'
import {
  notifyScheduleStoreChanged,
  parseCronExpression,
  type ScheduleRecord,
  ScheduleStore,
  validateSchedule,
} from './trigger-scheduler.ts'

export const HOST_AUTOMATION_NAME_PREFIX = 'pantheon:'
export const HOST_AUTOMATION_TOOL_NAME = 'pantheon_host_automations'
const SAFE_SCHEDULE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
/** 2.6.0 foreground shell cap (10 minutes). */
export const HOST_SHELL_TIMEOUT_CAP_MS = 10 * 60 * 1000
export const HOST_TIMEOUT_MIN_MS = 1000

export type HostActionType = 'shell' | 'code' | 'prompt'

export type HostAutomationTrigger =
  | { readonly type: 'cron'; readonly cron: string; readonly tz?: string }
  | { readonly type: 'every'; readonly every: string; readonly tz?: string }

export type HostAutomationPromptTarget =
  | { readonly session: string }
  | { readonly subagent: string }

export type HostAutomationAction =
  | {
      readonly type: 'prompt'
      readonly prompt: string
      readonly to?: HostAutomationPromptTarget
      readonly timeout?: string
    }
  | {
      readonly type: 'code'
      readonly code: string
      readonly args?: unknown
      readonly timeout?: string
    }
  | {
      readonly type: 'shell'
      readonly command: string
      readonly timeout?: string
    }

export interface HostAutomationDescriptor {
  readonly name: string
  readonly trigger: HostAutomationTrigger
  readonly action: HostAutomationAction
}

export type HostAutomationMappingResult =
  | { readonly ok: true; readonly descriptor: HostAutomationDescriptor }
  | { readonly ok: false; readonly reason: string }

export interface HostTimeoutMapping {
  readonly timeout?: string
  readonly timeoutMs?: number
  readonly clamped: boolean
  readonly omitted: boolean
  readonly reason?: string
}

export type HostAutomationReverseMappingResult =
  | {
      readonly ok: true
      readonly schedule: ScheduleRecord
      readonly hostAutomationId: string
      readonly name: string
      readonly descriptorHash?: string
    }
  | { readonly ok: false; readonly reason: string }

export interface HostAutomationSyncEntryResult {
  readonly scheduleId: string
  readonly action:
    | 'created'
    | 'updated'
    | 'recreated'
    | 'unchanged'
    | 'deleted'
    | 'skipped'
    | 'failed'
  readonly hostAutomationId?: string
  readonly reason?: string
}

export interface HostAutomationSyncSummary {
  /** `partial` means the sync completed with at least one failed host operation. */
  readonly status: 'synced' | 'partial' | 'host-unavailable' | 'error'
  readonly created: number
  readonly updated: number
  readonly recreated: number
  readonly deleted: number
  readonly unchanged: number
  readonly skipped: number
  readonly failed: number
  readonly entries: readonly HostAutomationSyncEntryResult[]
  readonly error?: string
}

export interface HostAutomationImportEntryResult {
  readonly action: 'imported' | 'skipped' | 'failed'
  readonly scheduleId?: string
  readonly automationID?: string
  readonly reason?: string
}

export interface HostAutomationImportSummary {
  readonly status: 'ok' | 'host-unavailable' | 'error'
  readonly imported: number
  readonly skipped: number
  /** Reserved: malformed/foreign entries are reported as `skipped` with an entry reason. */
  readonly failed: number
  readonly entries: readonly HostAutomationImportEntryResult[]
  readonly error?: string
}

export interface SyncSchedulesInput {
  readonly context: unknown
  readonly store?: ScheduleStore
  readonly workspaceDir?: string
  readonly now?: () => number
}

export interface ImportHostAutomationsInput {
  readonly context: unknown
  readonly store?: ScheduleStore
  readonly workspaceDir?: string
  readonly now?: () => number
}

export interface HostAutomationsBridge {
  readonly hasUpdate: boolean
  syncSchedules(): Promise<HostAutomationSyncSummary>
  importHostAutomations(): Promise<HostAutomationImportSummary>
  guidance(): string | undefined
}

interface MutableScheduleRecord extends ScheduleRecord {
  hostAutomationId?: string
  hostAutomationHash?: string
  hostAutomationSyncedAt?: number
  nextRunAt?: number
  enabled?: boolean
}

interface AutomationSurface {
  readonly api: HostAutomationApi
  readonly hasUpdate: boolean
}

interface HostItem {
  readonly id: string
  readonly name?: string
  readonly directory?: string
  readonly projectID?: string
  readonly descriptorHash?: string
}

interface WorkspaceScope {
  readonly workspaceDir: string
  readonly projectID?: string
}

// ---------------------------------------------------------------------------
// Defensive reads
// ---------------------------------------------------------------------------

function safeRecord(value: unknown): Record<string, unknown> | undefined {
  try {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

function safeGet(record: Record<string, unknown> | undefined, key: string): unknown {
  if (record === undefined) return undefined
  try {
    return record[key]
  } catch {
    return undefined
  }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function errorText(error: unknown): string {
  try {
    if (error instanceof Error) return error.message.slice(0, 500)
    const text = String(error)
    return text.length > 0 ? text.slice(0, 500) : 'unknown-error'
  } catch {
    return 'unknown-error'
  }
}

function readAutomationSurface(context: unknown): AutomationSurface | undefined {
  if (!hasAutomation(context)) return undefined
  try {
    const root = safeRecord(context)
    const experimental = safeRecord(safeGet(root, 'experimental'))
    const automation = safeRecord(safeGet(experimental, 'automation'))
    if (automation === undefined) return undefined
    if (
      typeof safeGet(automation, 'create') !== 'function' ||
      typeof safeGet(automation, 'list') !== 'function' ||
      typeof safeGet(automation, 'delete') !== 'function'
    ) {
      return undefined
    }
    let hasUpdate = false
    try {
      hasUpdate = typeof safeGet(automation, 'update') === 'function'
    } catch {
      hasUpdate = false
    }
    return { api: automation as unknown as HostAutomationApi, hasUpdate }
  } catch {
    return undefined
  }
}

function resolveStore(input: {
  readonly store?: ScheduleStore
  readonly workspaceDir?: string
}): ScheduleStore {
  if (input.store !== undefined) return input.store
  return new ScheduleStore(
    input.workspaceDir !== undefined ? { workspaceDir: input.workspaceDir } : {},
  )
}

// ---------------------------------------------------------------------------
// Duration + timeout translation
// ---------------------------------------------------------------------------

const DURATION_RE =
  /^\s*(\d+(?:\.\d+)?)\s*(milliseconds?|millis?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w)\s*$/i

/** Parse a host duration string (`"90 seconds"`, `"5 minutes"`, `"1.5 seconds"`) to ms. */
export function parseHostDurationMs(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined
  const match = DURATION_RE.exec(value)
  if (match === null) return undefined
  const amount = Number(match[1])
  const unit = (match[2] ?? '').toLowerCase()
  if (!Number.isFinite(amount)) return undefined
  let factor: number
  if (unit === 'ms' || unit.startsWith('milli')) factor = 1
  else if (unit === 's' || unit.startsWith('sec')) factor = 1000
  else if (unit === 'm' || unit.startsWith('min')) factor = 60_000
  else if (unit === 'h' || unit.startsWith('hr') || unit.startsWith('hour')) factor = 3_600_000
  else if (unit === 'w' || unit.startsWith('week')) factor = 604_800_000
  else factor = 86_400_000
  const ms = amount * factor
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : undefined
}

/**
 * Format milliseconds using the host `DurationString` grammar (Effect
 * `Duration.fromInput`: `<number> <unit>` with a space; no `ms` suffix).
 * Whole seconds stay `"30 seconds"`; sub-second remainders keep exact ms
 * precision as `"1.5 seconds"` or `"500 millis"` instead of inflating upward.
 */
function formatDurationMs(ms: number): string {
  const rounded = Math.max(1, Math.round(ms))
  if (rounded % 1000 === 0) {
    const seconds = rounded / 1000
    return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`
  }
  if (rounded >= 1000) {
    const seconds = Number((rounded / 1000).toFixed(3))
    return `${seconds} seconds`
  }
  return `${rounded} millis`
}

/**
 * Translate an explicit Pantheon per-job timeout (`wallClockMs`) to a host
 * automation duration string. Absent or invalid input is OMITTED (host
 * default applies — no invented timeout). Only the shell action is clamped
 * to the 2.6.0 foreground shell cap (10 minutes); code automations are no
 * longer clamped to the old 30s default.
 */
export function mapTimeoutToHost(
  timeoutMs: unknown,
  actionType: HostActionType,
): HostTimeoutMapping {
  if (timeoutMs === undefined || timeoutMs === null) {
    return { clamped: false, omitted: true, reason: 'absent' }
  }
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return { clamped: false, omitted: true, reason: 'invalid' }
  }
  let effectiveMs = timeoutMs
  let clamped = false
  if (effectiveMs < HOST_TIMEOUT_MIN_MS) {
    effectiveMs = HOST_TIMEOUT_MIN_MS
    clamped = true
  }
  if (actionType === 'shell' && effectiveMs > HOST_SHELL_TIMEOUT_CAP_MS) {
    effectiveMs = HOST_SHELL_TIMEOUT_CAP_MS
    clamped = true
  }
  const timeout = formatDurationMs(effectiveMs)
  return {
    timeout,
    timeoutMs: Math.max(1, Math.round(effectiveMs)),
    clamped,
    omitted: false,
  }
}

// ---------------------------------------------------------------------------
// Pure mapping: Pantheon schedule -> host automation descriptor
// ---------------------------------------------------------------------------

function mapTrigger(schedule: ScheduleRecord): HostAutomationTrigger | string {
  const timezone = nonEmptyString(schedule.timezone)
  if (typeof schedule.cron === 'string' && schedule.cron.trim() !== '') {
    if (parseCronExpression(schedule.cron) === undefined) return 'unsupported-trigger'
    // Pantheon resolves an unset schedule timezone to UTC; the host trigger
    // must carry the same explicit tz or the job would follow the host zone.
    return {
      type: 'cron',
      cron: schedule.cron,
      tz: timezone ?? 'UTC',
    }
  }
  if (
    typeof schedule.intervalMs === 'number' &&
    Number.isFinite(schedule.intervalMs) &&
    schedule.intervalMs > 0
  ) {
    // Match the cron branch: the host resolves `Info.tz` for interval
    // triggers too (defaulting to UTC), so send the explicit zone or the
    // reverse-mapped descriptor hash would drift on every sync.
    return {
      type: 'every',
      every: formatDurationMs(schedule.intervalMs),
      tz: timezone ?? 'UTC',
    }
  }
  // Pantheon event triggers are internal PantheonBus events; host event
  // triggers are MCP server push events. Never guess a foreign mapping.
  return 'unsupported-trigger'
}

function mapPromptTarget(
  payload: Record<string, unknown> | undefined,
): HostAutomationPromptTarget | undefined {
  if (payload === undefined) return undefined
  const to = safeRecord(safeGet(payload, 'to'))
  const session = nonEmptyString(safeGet(to, 'session'))
  if (session !== undefined) return { session }
  const subagent = nonEmptyString(safeGet(to, 'subagent'))
  if (subagent !== undefined) return { subagent }
  const directSession = nonEmptyString(safeGet(payload, 'session'))
  if (directSession !== undefined) return { session: directSession }
  const directSubagent = nonEmptyString(safeGet(payload, 'subagent'))
  if (directSubagent !== undefined) return { subagent: directSubagent }
  return undefined
}

function mapAction(schedule: ScheduleRecord): HostAutomationAction | string {
  const action = schedule.action
  const kind = nonEmptyString(action?.kind)?.toLowerCase()
  if (kind === undefined) return 'unsupported-action'
  const payload = action.payload
  const payloadRecord = safeRecord(payload)
  const withTimeout = (actionType: HostActionType): { readonly timeout?: string } => {
    const mapped = mapTimeoutToHost(schedule.wallClockMs, actionType)
    return mapped.timeout !== undefined ? { timeout: mapped.timeout } : {}
  }

  if (kind === 'shell' || kind === 'command' || kind === 'run-command') {
    const command =
      nonEmptyString(safeGet(payloadRecord, 'command')) ??
      nonEmptyString(safeGet(payloadRecord, 'cmd')) ??
      nonEmptyString(typeof payload === 'string' ? payload : undefined)
    if (command === undefined) return 'unsupported-action'
    return { type: 'shell', command, ...withTimeout('shell') }
  }
  if (kind === 'code') {
    const code =
      nonEmptyString(safeGet(payloadRecord, 'code')) ??
      nonEmptyString(typeof payload === 'string' ? payload : undefined)
    if (code === undefined) return 'unsupported-action'
    const args = safeGet(payloadRecord, 'args')
    return {
      type: 'code',
      code,
      ...(args !== undefined ? { args } : {}),
      ...withTimeout('code'),
    }
  }
  if (kind === 'prompt') {
    const prompt =
      nonEmptyString(safeGet(payloadRecord, 'prompt')) ??
      nonEmptyString(safeGet(payloadRecord, 'message')) ??
      nonEmptyString(safeGet(payloadRecord, 'text')) ??
      nonEmptyString(typeof payload === 'string' ? payload : undefined)
    if (prompt === undefined) return 'unsupported-action'
    const to = mapPromptTarget(payloadRecord)
    return {
      type: 'prompt',
      prompt,
      ...(to !== undefined ? { to } : {}),
      ...withTimeout('prompt'),
    }
  }
  return 'unsupported-action'
}

/** Map one Pantheon schedule to the host automation descriptor. */
export function mapScheduleToHostAutomation(schedule: ScheduleRecord): HostAutomationMappingResult {
  try {
    if (typeof schedule?.id !== 'string' || !SAFE_SCHEDULE_ID_RE.test(schedule.id)) {
      return { ok: false, reason: 'invalid-schedule-id' }
    }
    const trigger = mapTrigger(schedule)
    if (typeof trigger === 'string') return { ok: false, reason: trigger }
    const action = mapAction(schedule)
    if (typeof action === 'string') return { ok: false, reason: action }
    return {
      ok: true,
      descriptor: {
        name: `${HOST_AUTOMATION_NAME_PREFIX}${schedule.id}`,
        trigger,
        action,
      },
    }
  } catch {
    return { ok: false, reason: 'invalid-schedule' }
  }
}

/** Stable fingerprint of a host descriptor (for change detection). */
export function hashHostAutomationDescriptor(descriptor: HostAutomationDescriptor): string {
  return createHash('sha256').update(JSON.stringify(descriptor)).digest('hex')
}

// ---------------------------------------------------------------------------
// Pure reverse mapping: host automation Info -> Pantheon schedule
// ---------------------------------------------------------------------------

function parseActionTimeout(action: Record<string, unknown>): number | undefined {
  const timeout = safeGet(action, 'timeout')
  if (timeout === undefined) return undefined
  return parseHostDurationMs(timeout)
}

interface ReverseActionMapping {
  readonly action: ScheduleRecord['action']
  readonly wallClockMs?: number
  readonly hostAction: HostAutomationAction
}

function reverseMapAction(action: unknown): ReverseActionMapping | string {
  const record = safeRecord(action)
  const type = nonEmptyString(safeGet(record, 'type'))
  if (record === undefined || type === undefined) return 'unsupported-action'
  const timeoutMs = parseActionTimeout(record)
  const timeoutField = timeoutMs !== undefined ? { wallClockMs: timeoutMs } : {}
  const hostTimeout = timeoutMs !== undefined ? { timeout: formatDurationMs(timeoutMs) } : {}
  if (type === 'shell') {
    const command = nonEmptyString(safeGet(record, 'command'))
    if (command === undefined) return 'unsupported-action'
    return {
      action: { kind: 'shell', payload: { command } },
      ...timeoutField,
      hostAction: { type: 'shell', command, ...hostTimeout },
    }
  }
  if (type === 'code') {
    const code = nonEmptyString(safeGet(record, 'code'))
    if (code === undefined) return 'unsupported-action'
    const args = safeGet(record, 'args')
    return {
      action: {
        kind: 'code',
        payload: { code, ...(args !== undefined ? { args } : {}) },
      },
      ...timeoutField,
      hostAction: {
        type: 'code',
        code,
        ...(args !== undefined ? { args } : {}),
        ...hostTimeout,
      },
    }
  }
  if (type === 'prompt') {
    const prompt = nonEmptyString(safeGet(record, 'prompt'))
    if (prompt === undefined) return 'unsupported-action'
    const to = safeRecord(safeGet(record, 'to'))
    const payload: Record<string, unknown> = { prompt }
    let hostTarget: HostAutomationPromptTarget | undefined
    if (to !== undefined) {
      const session = nonEmptyString(safeGet(to, 'session'))
      const subagent = nonEmptyString(safeGet(to, 'subagent'))
      if (session !== undefined) {
        payload.to = { session }
        hostTarget = { session }
      } else if (subagent !== undefined) {
        payload.to = { subagent }
        hostTarget = { subagent }
      }
    }
    return {
      action: { kind: 'prompt', payload },
      ...timeoutField,
      hostAction: {
        type: 'prompt',
        prompt,
        ...(hostTarget !== undefined ? { to: hostTarget } : {}),
        ...hostTimeout,
      },
    }
  }
  return 'unsupported-action'
}

interface ReverseTriggerMapping {
  readonly triggerFields: { readonly cron: string } | { readonly intervalMs: number }
  readonly normalizedTrigger: HostAutomationTrigger
  readonly timezone?: string
}

function reverseMapTrigger(trigger: unknown, recordTz: unknown): ReverseTriggerMapping | string {
  const record = safeRecord(trigger)
  const triggerType = nonEmptyString(safeGet(record, 'type'))
  if (record === undefined || triggerType === undefined) return 'unsupported-trigger'
  const triggerTz = nonEmptyString(safeGet(record, 'tz'))
  // `Info.tz` is the host's resolved timezone for the automation; fall back to
  // it when the trigger omits `tz` so import never silently loses the zone.
  const timezone = triggerTz ?? nonEmptyString(recordTz)
  if (triggerType === 'cron') {
    const cron = nonEmptyString(safeGet(record, 'cron'))
    if (cron === undefined || parseCronExpression(cron) === undefined) {
      return 'unsupported-trigger'
    }
    if (timezone === undefined) return 'missing-timezone'
    return {
      triggerFields: { cron },
      timezone,
      normalizedTrigger: { type: 'cron', cron, tz: timezone },
    }
  }
  if (triggerType === 'every') {
    const intervalMs = parseHostDurationMs(safeGet(record, 'every'))
    if (intervalMs === undefined || intervalMs < 1000) {
      return 'unsupported-trigger'
    }
    const canonicalMs = Math.round(intervalMs)
    // Pantheon interval triggers resolve an unset zone to UTC, and the host
    // also resolves `Info.tz` (default UTC); normalize to that same value so
    // the descriptor hash stays stable across round-trips.
    const resolvedTimezone = timezone ?? 'UTC'
    return {
      triggerFields: { intervalMs: canonicalMs },
      timezone: resolvedTimezone,
      normalizedTrigger: {
        type: 'every',
        every: formatDurationMs(canonicalMs),
        // Use the resolved timezone (trigger `tz` ?? top-level `Info.tz`,
        // default UTC) so the normalized descriptor matches the forward map
        // (`mapTrigger` emits the schedule timezone for `every` too), keeping
        // the hash stable across round-trips.
        tz: resolvedTimezone,
      },
    }
  }
  // `at` one-shot and host MCP `event` triggers have no Pantheon schedule equivalent.
  return 'unsupported-trigger'
}

/** Normalized descriptor derived from an actual listed host Info record. */
function hostDescriptorFromInfo(
  record: Record<string, unknown> | undefined,
): HostAutomationDescriptor | undefined {
  if (record === undefined) return undefined
  const name = nonEmptyString(safeGet(record, 'name'))
  if (name === undefined) return undefined
  const trigger = reverseMapTrigger(safeGet(record, 'trigger'), safeGet(record, 'tz'))
  if (typeof trigger === 'string') return undefined
  const action = reverseMapAction(safeGet(record, 'action'))
  if (typeof action === 'string') return undefined
  return {
    name,
    trigger: trigger.normalizedTrigger,
    action: action.hostAction,
  }
}

function hashHostAutomationInfo(record: Record<string, unknown> | undefined): string | undefined {
  const descriptor = hostDescriptorFromInfo(record)
  return descriptor === undefined ? undefined : hashHostAutomationDescriptor(descriptor)
}

/** Reverse-map a host automation Info shape to a Pantheon schedule. */
export function mapHostAutomationToSchedule(info: unknown): HostAutomationReverseMappingResult {
  try {
    const record = safeRecord(info)
    const id = nonEmptyString(safeGet(record, 'id'))
    const name = nonEmptyString(safeGet(record, 'name'))
    if (id === undefined || name === undefined) return { ok: false, reason: 'invalid-entry' }
    if (!name.startsWith(HOST_AUTOMATION_NAME_PREFIX)) {
      return { ok: false, reason: 'not-pantheon-managed' }
    }
    const scheduleId = name.slice(HOST_AUTOMATION_NAME_PREFIX.length)
    if (!SAFE_SCHEDULE_ID_RE.test(scheduleId)) {
      return { ok: false, reason: 'invalid-schedule-id' }
    }

    const status = nonEmptyString(safeGet(record, 'status'))
    if (status !== undefined && status !== 'active') {
      if (status === 'paused' || status === 'done') {
        // Never import a paused/done host automation as an enabled schedule.
        return { ok: false, reason: `host-status-${status}` }
      }
      return { ok: false, reason: 'unsupported-status' }
    }

    const trigger = reverseMapTrigger(safeGet(record, 'trigger'), safeGet(record, 'tz'))
    if (typeof trigger === 'string') return { ok: false, reason: trigger }

    const mappedAction = reverseMapAction(safeGet(record, 'action'))
    if (typeof mappedAction === 'string') return { ok: false, reason: mappedAction }

    const schedule: MutableScheduleRecord = {
      id: scheduleId,
      enabled: true,
      ...trigger.triggerFields,
      ...(trigger.timezone !== undefined ? { timezone: trigger.timezone } : {}),
      action: mappedAction.action,
      ...(mappedAction.wallClockMs !== undefined ? { wallClockMs: mappedAction.wallClockMs } : {}),
    }
    const validation = validateSchedule(schedule)
    if (!validation.ok) return { ok: false, reason: 'invalid-schedule' }

    // Fingerprint the host's OWN listed descriptor (normalized), not a
    // round-trip of the reconstructed schedule, so drift is observable.
    const descriptorHash = hashHostAutomationDescriptor({
      name,
      trigger: trigger.normalizedTrigger,
      action: mappedAction.hostAction,
    })
    return {
      ok: true,
      schedule,
      hostAutomationId: id,
      name,
      descriptorHash,
    }
  } catch {
    return { ok: false, reason: 'invalid-entry' }
  }
}

// ---------------------------------------------------------------------------
// Workspace scope helpers (directory / projectID anti-collision)
// ---------------------------------------------------------------------------

function resolveWorkspaceScope(context: unknown, workspaceDir?: string): WorkspaceScope {
  let projectID: string | undefined
  try {
    const root = safeRecord(context)
    const location = safeRecord(safeGet(root, 'location'))
    const project = safeRecord(safeGet(location, 'project'))
    projectID = nonEmptyString(safeGet(project, 'id'))
  } catch {
    projectID = undefined
  }
  return {
    workspaceDir: resolve(workspaceDir ?? process.cwd()),
    ...(projectID !== undefined ? { projectID } : {}),
  }
}

function hostItemInScope(item: HostItem, scope: WorkspaceScope): boolean {
  if (item.directory !== undefined) {
    let resolved: string
    try {
      resolved = resolve(item.directory)
    } catch {
      return false
    }
    if (resolved !== scope.workspaceDir) return false
  }
  if (
    item.projectID !== undefined &&
    scope.projectID !== undefined &&
    item.projectID !== scope.projectID
  ) {
    return false
  }
  return true
}

function parseHostItem(raw: unknown): HostItem | undefined {
  const record = safeRecord(raw)
  const id = nonEmptyString(safeGet(record, 'id'))
  if (id === undefined) return undefined
  const name = nonEmptyString(safeGet(record, 'name'))
  const directory = nonEmptyString(safeGet(record, 'directory'))
  const projectID = nonEmptyString(safeGet(record, 'projectID'))
  const descriptorHash = hashHostAutomationInfo(record)
  return {
    id,
    ...(name !== undefined ? { name } : {}),
    ...(directory !== undefined ? { directory } : {}),
    ...(projectID !== undefined ? { projectID } : {}),
    ...(descriptorHash !== undefined ? { descriptorHash } : {}),
  }
}

// ---------------------------------------------------------------------------
// Safe host API calls
// ---------------------------------------------------------------------------

type SafeListResult =
  | { readonly ok: true; readonly items: readonly unknown[] }
  | { readonly ok: false; readonly error: string }

function normalizeAutomationList(raw: unknown): readonly unknown[] | undefined {
  try {
    if (Array.isArray(raw)) return [...raw]
    const record = safeRecord(raw)
    if (record !== undefined) {
      const data = safeGet(record, 'data')
      if (Array.isArray(data)) return [...data]
    }
    return undefined
  } catch {
    return undefined
  }
}

async function listHostAutomations(
  api: HostAutomationApi,
  directory: string,
): Promise<SafeListResult> {
  try {
    const listFn = api.list
    if (typeof listFn !== 'function') return { ok: false, error: 'list-unavailable' }
    // Host schema `automation.list({ sessionID?, directory? })`; scope to the
    // workspace directory so worktrees sharing a project never see each other.
    const raw = await (listFn as (this: unknown, input: { directory: string }) => unknown).call(
      api,
      { directory },
    )
    const items = normalizeAutomationList(raw)
    if (items === undefined) return { ok: false, error: 'malformed-host-automation-list' }
    return { ok: true, items }
  } catch (error) {
    return { ok: false, error: errorText(error) }
  }
}

function extractCreatedId(result: unknown): string | undefined {
  const direct = nonEmptyString(safeGet(safeRecord(result), 'id'))
  if (direct !== undefined) return direct
  const data = safeGet(safeRecord(result), 'data')
  return nonEmptyString(safeGet(safeRecord(data), 'id'))
}

async function createHostAutomation(
  api: HostAutomationApi,
  descriptor: HostAutomationDescriptor,
  directory: string,
): Promise<
  { readonly ok: true; readonly id: string } | { readonly ok: false; readonly error: string }
> {
  try {
    const createFn = api.create
    if (typeof createFn !== 'function') return { ok: false, error: 'create-unavailable' }
    const result = await (
      createFn as (this: unknown, input: Record<string, unknown>) => unknown
    ).call(api, {
      ...(descriptor as unknown as Record<string, unknown>),
      directory,
    })
    const id = extractCreatedId(result)
    if (id === undefined) return { ok: false, error: 'create-returned-no-id' }
    return { ok: true, id }
  } catch (error) {
    return { ok: false, error: errorText(error) }
  }
}

async function updateHostAutomation(
  api: HostAutomationApi,
  automationID: string,
  descriptor: HostAutomationDescriptor,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  try {
    const updateFn = api.update
    if (typeof updateFn !== 'function') return { ok: false, error: 'update-unavailable' }
    await (updateFn as (this: unknown, input: Record<string, unknown>) => unknown).call(api, {
      automationID,
      ...(descriptor as unknown as Record<string, unknown>),
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: errorText(error) }
  }
}

async function deleteHostAutomation(
  api: HostAutomationApi,
  automationID: string,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  try {
    const deleteFn = api.delete
    if (typeof deleteFn !== 'function') return { ok: false, error: 'delete-unavailable' }
    await (deleteFn as (this: unknown, input: { automationID: string }) => unknown).call(api, {
      automationID,
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: errorText(error) }
  }
}

// ---------------------------------------------------------------------------
// Marker helpers
// ---------------------------------------------------------------------------

function readHostMarkerId(record: MutableScheduleRecord): string | undefined {
  return nonEmptyString(record.hostAutomationId)
}

function clearHostMarker(record: MutableScheduleRecord): boolean {
  let changed = false
  if (record.hostAutomationId !== undefined) {
    delete record.hostAutomationId
    changed = true
  }
  if (record.hostAutomationHash !== undefined) {
    delete record.hostAutomationHash
    changed = true
  }
  if (record.hostAutomationSyncedAt !== undefined) {
    delete record.hostAutomationSyncedAt
    changed = true
  }
  return changed
}

function applyHostMarker(
  record: MutableScheduleRecord,
  automationID: string,
  hash: string,
  nowMs: number,
): boolean {
  let changed = false
  if (record.hostAutomationId !== automationID) {
    record.hostAutomationId = automationID
    changed = true
  }
  if (record.hostAutomationHash !== hash) {
    record.hostAutomationHash = hash
    changed = true
  }
  if (record.hostAutomationSyncedAt !== nowMs) {
    record.hostAutomationSyncedAt = nowMs
    changed = true
  }
  if (record.nextRunAt !== undefined) {
    delete record.nextRunAt
    changed = true
  }
  return changed
}

// ---------------------------------------------------------------------------
// Sync: Pantheon schedules.json -> host automations
// ---------------------------------------------------------------------------

function emptySyncSummary(status: HostAutomationSyncSummary['status']): HostAutomationSyncSummary {
  return {
    status,
    created: 0,
    updated: 0,
    recreated: 0,
    deleted: 0,
    unchanged: 0,
    skipped: 0,
    failed: 0,
    entries: [],
  }
}

interface SyncCounters {
  created: number
  updated: number
  recreated: number
  deleted: number
  unchanged: number
  skipped: number
  failed: number
}

/**
 * Idempotently mirror Pantheon schedule entries that map to host automation
 * descriptors. Returns a summary; never throws. Without the host automation
 * API it is a pure no-op (`status: 'host-unavailable'`) and touches nothing.
 */
/**
 * Persist bridge mutations without clobbering concurrent scheduler runtime
 * fields or disk-only records, then notify any running scheduler on the same
 * store file so it reloads mirror markers.
 */
function saveBridgeSchedules(
  store: ScheduleStore,
  mutable: readonly MutableScheduleRecord[],
): void {
  let disk: ScheduleRecord[] | undefined
  try {
    disk = store.load()
  } catch {
    disk = undefined
  }
  const diskById = new Map((disk ?? []).map((record) => [record.id, record]))
  const localIds = new Set(mutable.map((record) => record.id))
  // NIT (accepted): concurrent edits to a schedule's *definition* on disk
  // during a sync/import are not merged field-by-field — the in-memory
  // `mutable` definition wins and the next sync reconciles the host. Only
  // runtime bookkeeping fields and disk-only records are preserved here.
  const merged: ScheduleRecord[] = mutable.map((record) => {
    const onDisk = diskById.get(record.id)
    if (onDisk === undefined) return record
    const next: MutableScheduleRecord = { ...record }
    if (onDisk.recentRunAts !== undefined) next.recentRunAts = [...onDisk.recentRunAts]
    if (onDisk.lastRunAt !== undefined) next.lastRunAt = onDisk.lastRunAt
    if (onDisk.runCount !== undefined) next.runCount = onDisk.runCount
    if (onDisk.lastOutcome !== undefined) next.lastOutcome = onDisk.lastOutcome
    if (next.hostAutomationId === undefined && next.nextRunAt === undefined) {
      const diskNextRunAt = onDisk.nextRunAt
      if (diskNextRunAt !== undefined) next.nextRunAt = diskNextRunAt
    }
    return next
  })
  for (const record of disk ?? []) {
    if (!localIds.has(record.id)) merged.push(structuredClone(record))
  }
  store.saveAll(merged)
  notifyScheduleStoreChanged(store.filePath)
}

export async function syncSchedulesWithHost(
  input: SyncSchedulesInput,
): Promise<HostAutomationSyncSummary> {
  const surface = readAutomationSurface(input.context)
  if (surface === undefined) return emptySyncSummary('host-unavailable')

  const store = resolveStore(input)
  let schedules: ScheduleRecord[]
  try {
    schedules = store.load()
  } catch (error) {
    return { ...emptySyncSummary('error'), error: errorText(error) }
  }

  const scope = resolveWorkspaceScope(input.context, input.workspaceDir)
  const listed = await listHostAutomations(surface.api, scope.workspaceDir)
  if (!listed.ok) return { ...emptySyncSummary('error'), error: listed.error }

  const nowMs = (input.now ?? Date.now)()
  const hostItems = new Map<string, HostItem>()
  for (const raw of listed.items) {
    const item = parseHostItem(raw)
    if (item === undefined || !hostItemInScope(item, scope)) continue
    hostItems.set(item.id, item)
  }

  const mutable = schedules as MutableScheduleRecord[]
  const claimedHostIds = new Set<string>()
  const entries: HostAutomationSyncEntryResult[] = []
  const counts: SyncCounters = {
    created: 0,
    updated: 0,
    recreated: 0,
    deleted: 0,
    unchanged: 0,
    skipped: 0,
    failed: 0,
  }
  let storeChanged = false

  const deleteMatches = async (
    record: MutableScheduleRecord,
    matches: readonly HostItem[],
    reason: string,
  ): Promise<boolean> => {
    let allDeleted = true
    for (const item of matches) {
      const deleted = await deleteHostAutomation(surface.api, item.id)
      if (!deleted.ok) {
        allDeleted = false
        counts.failed += 1
        entries.push({
          scheduleId: record.id,
          action: 'failed',
          hostAutomationId: item.id,
          reason: `delete-failed: ${deleted.error}`,
        })
        continue
      }
      hostItems.delete(item.id)
      counts.deleted += 1
      entries.push({
        scheduleId: record.id,
        action: 'deleted',
        hostAutomationId: item.id,
        reason,
      })
    }
    return allDeleted
  }

  for (const record of mutable) {
    const markerId = readHostMarkerId(record)
    if (markerId !== undefined) claimedHostIds.add(markerId)
    const expectedName = `${HOST_AUTOMATION_NAME_PREFIX}${record.id}`
    const findMatches = (): HostItem[] => {
      const matched: HostItem[] = []
      for (const item of hostItems.values()) {
        if (item.id === markerId || item.name === expectedName) matched.push(item)
      }
      return matched
    }

    // Disabled entries must never stay live on the host.
    if (record.enabled === false) {
      const matches = findMatches()
      if (matches.length > 0) {
        const deleted = await deleteMatches(record, matches, 'disabled')
        if (deleted) storeChanged = clearHostMarker(record) || storeChanged
      } else {
        if (clearHostMarker(record)) storeChanged = true
        counts.skipped += 1
        entries.push({ scheduleId: record.id, action: 'skipped', reason: 'disabled' })
      }
      continue
    }

    const mapping = mapScheduleToHostAutomation(record)
    if (!mapping.ok) {
      // A stale mirror whose local action stopped mapping must be deleted so
      // the host does not keep firing it.
      const matches = findMatches()
      if (matches.length > 0) {
        const deleted = await deleteMatches(record, matches, mapping.reason)
        if (deleted) storeChanged = clearHostMarker(record) || storeChanged
        continue
      }
      if (clearHostMarker(record)) storeChanged = true
      counts.skipped += 1
      entries.push({ scheduleId: record.id, action: 'skipped', reason: mapping.reason })
      continue
    }

    const descriptor = mapping.descriptor
    const descriptorHash = hashHostAutomationDescriptor(descriptor)
    const matches = findMatches()
    let primary = markerId !== undefined ? matches.find((item) => item.id === markerId) : undefined
    if (primary === undefined) primary = matches.find((item) => item.name === descriptor.name)
    const extras = matches.filter((item) => item.id !== primary?.id)
    if (extras.length > 0) {
      await deleteMatches(record, extras, 'duplicate')
    }

    if (primary === undefined) {
      const created = await createHostAutomation(surface.api, descriptor, scope.workspaceDir)
      if (!created.ok) {
        counts.failed += 1
        entries.push({
          scheduleId: record.id,
          action: 'failed',
          reason: `create-failed: ${created.error}`,
        })
        continue
      }
      hostItems.set(created.id, {
        id: created.id,
        name: descriptor.name,
        directory: scope.workspaceDir,
        descriptorHash,
      })
      claimedHostIds.add(created.id)
      applyHostMarker(record, created.id, descriptorHash, nowMs)
      storeChanged = true
      counts.created += 1
      entries.push({ scheduleId: record.id, action: 'created', hostAutomationId: created.id })
      continue
    }

    claimedHostIds.add(primary.id)
    const hostMatchesLocal =
      primary.descriptorHash !== undefined && primary.descriptorHash === descriptorHash

    if (
      markerId === primary.id &&
      record.hostAutomationHash === descriptorHash &&
      hostMatchesLocal
    ) {
      if (record.nextRunAt !== undefined) {
        delete record.nextRunAt
        storeChanged = true
      }
      counts.unchanged += 1
      entries.push({ scheduleId: record.id, action: 'unchanged', hostAutomationId: primary.id })
      continue
    }

    // Host descriptor already equals local intent (lost marker or stale hash,
    // or host `update` absent): adopt/refresh the marker in place — no
    // delete/create/update churn and no outage window.
    if (hostMatchesLocal) {
      applyHostMarker(record, primary.id, descriptorHash, nowMs)
      storeChanged = true
      counts.unchanged += 1
      entries.push({
        scheduleId: record.id,
        action: 'unchanged',
        hostAutomationId: primary.id,
        reason: markerId !== primary.id ? 'marker-adopted' : 'hash-refreshed',
      })
      continue
    }

    if (surface.hasUpdate) {
      const updated = await updateHostAutomation(surface.api, primary.id, descriptor)
      if (updated.ok) {
        applyHostMarker(record, primary.id, descriptorHash, nowMs)
        storeChanged = true
        counts.updated += 1
        entries.push({ scheduleId: record.id, action: 'updated', hostAutomationId: primary.id })
      } else {
        // The host was NOT updated. Adopt the matched id (when recovered by
        // name) but keep/clear the hash so the next sync retries instead of
        // treating the entry as synced.
        if (markerId !== primary.id) {
          record.hostAutomationId = primary.id
          if (record.hostAutomationHash !== undefined) delete record.hostAutomationHash
          storeChanged = true
        }
        counts.failed += 1
        entries.push({
          scheduleId: record.id,
          action: 'failed',
          hostAutomationId: primary.id,
          reason: `update-failed: ${updated.error}`,
        })
      }
      continue
    }

    // No optional host update: recreate carefully (delete, then create).
    const removed = await deleteHostAutomation(surface.api, primary.id)
    if (!removed.ok) {
      if (markerId !== primary.id) {
        record.hostAutomationId = primary.id
        if (record.hostAutomationHash !== undefined) delete record.hostAutomationHash
        storeChanged = true
      }
      counts.failed += 1
      entries.push({
        scheduleId: record.id,
        action: 'failed',
        hostAutomationId: primary.id,
        reason: `delete-failed: ${removed.error}`,
      })
      continue
    }
    hostItems.delete(primary.id)
    if (clearHostMarker(record)) storeChanged = true

    const recreated = await createHostAutomation(surface.api, descriptor, scope.workspaceDir)
    if (!recreated.ok) {
      counts.failed += 1
      entries.push({
        scheduleId: record.id,
        action: 'failed',
        reason: `create-failed: ${recreated.error}`,
      })
      continue
    }
    hostItems.set(recreated.id, {
      id: recreated.id,
      name: descriptor.name,
      directory: scope.workspaceDir,
      descriptorHash,
    })
    claimedHostIds.add(recreated.id)
    applyHostMarker(record, recreated.id, descriptorHash, nowMs)
    storeChanged = true
    counts.recreated += 1
    entries.push({
      scheduleId: record.id,
      action: 'recreated',
      hostAutomationId: recreated.id,
    })
  }

  // Orphan sweep: a host `pantheon:*` automation in scope whose local
  // schedule no longer exists must be deleted so local deletion sticks and
  // import cannot resurrect it.
  const localIds = new Set(mutable.map((record) => record.id))
  for (const item of [...hostItems.values()]) {
    if (claimedHostIds.has(item.id)) continue
    if (item.name === undefined || !item.name.startsWith(HOST_AUTOMATION_NAME_PREFIX)) continue
    const orphanId = item.name.slice(HOST_AUTOMATION_NAME_PREFIX.length)
    if (localIds.has(orphanId)) continue
    const deleted = await deleteHostAutomation(surface.api, item.id)
    if (!deleted.ok) {
      counts.failed += 1
      entries.push({
        scheduleId: orphanId,
        action: 'failed',
        hostAutomationId: item.id,
        reason: `orphan-delete-failed: ${deleted.error}`,
      })
      continue
    }
    hostItems.delete(item.id)
    counts.deleted += 1
    entries.push({
      scheduleId: orphanId,
      action: 'deleted',
      hostAutomationId: item.id,
      reason: 'orphan',
    })
  }

  if (storeChanged) {
    try {
      saveBridgeSchedules(store, mutable)
    } catch (error) {
      return {
        status: 'error',
        ...counts,
        entries,
        error: errorText(error),
      }
    }
  } else {
    // Reload running schedulers even without a local write: the file itself
    // may have been edited (e.g. a local schedule removed) before this sync.
    notifyScheduleStoreChanged(store.filePath)
  }

  return { status: counts.failed > 0 ? 'partial' : 'synced', ...counts, entries }
}

// ---------------------------------------------------------------------------
// Import: host automations -> Pantheon schedules (Pantheon-managed only)
// ---------------------------------------------------------------------------

function emptyImportSummary(
  status: HostAutomationImportSummary['status'],
): HostAutomationImportSummary {
  return { status, imported: 0, skipped: 0, failed: 0, entries: [] }
}

/**
 * Adopt Pantheon-managed host automations (`pantheon:<scheduleId>`) into
 * `.pantheon/schedules.json` as mirrored entries. Foreign automations are
 * left to the host `/automation` UI. Never throws.
 */
export async function importHostAutomations(
  input: ImportHostAutomationsInput,
): Promise<HostAutomationImportSummary> {
  const surface = readAutomationSurface(input.context)
  if (surface === undefined) return emptyImportSummary('host-unavailable')

  const store = resolveStore(input)
  let schedules: ScheduleRecord[]
  try {
    schedules = store.load()
  } catch (error) {
    return { ...emptyImportSummary('error'), error: errorText(error) }
  }

  const scope = resolveWorkspaceScope(input.context, input.workspaceDir)
  const listed = await listHostAutomations(surface.api, scope.workspaceDir)
  if (!listed.ok) return { ...emptyImportSummary('error'), error: listed.error }

  const nowMs = (input.now ?? Date.now)()
  const mutable = schedules as MutableScheduleRecord[]
  const byId = new Map<string, MutableScheduleRecord>()
  for (const record of mutable) byId.set(record.id, record)
  const seenAutomationIds = new Set<string>()
  const entries: HostAutomationImportEntryResult[] = []
  let imported = 0
  let skipped = 0
  let changed = false

  for (const raw of listed.items) {
    const item = parseHostItem(raw)
    if (item !== undefined && !hostItemInScope(item, scope)) {
      skipped += 1
      entries.push({ action: 'skipped', reason: 'out-of-scope' })
      continue
    }
    const mapped = mapHostAutomationToSchedule(raw)
    if (!mapped.ok) {
      skipped += 1
      entries.push({ action: 'skipped', reason: mapped.reason })
      continue
    }
    if (seenAutomationIds.has(mapped.hostAutomationId)) {
      skipped += 1
      entries.push({
        action: 'skipped',
        scheduleId: mapped.schedule.id,
        automationID: mapped.hostAutomationId,
        reason: 'duplicate-host-automation',
      })
      continue
    }
    seenAutomationIds.add(mapped.hostAutomationId)

    const existing = byId.get(mapped.schedule.id)
    if (existing !== undefined) {
      if (existing.hostAutomationId === mapped.hostAutomationId) {
        skipped += 1
        entries.push({
          action: 'skipped',
          scheduleId: existing.id,
          automationID: mapped.hostAutomationId,
          reason: 'already-known',
        })
        continue
      }
      if (readHostMarkerId(existing) !== undefined) {
        skipped += 1
        entries.push({
          action: 'skipped',
          scheduleId: existing.id,
          automationID: mapped.hostAutomationId,
          reason: 'id-conflict',
        })
        continue
      }
      // Recover a lost marker on the existing local schedule without
      // overwriting the user's local entry. Only record the hash when the
      // local descriptor matches the host shape; otherwise the next sync
      // updates the host to match local intent.
      const localDescriptor = mapScheduleToHostAutomation(existing)
      const localHash = localDescriptor.ok
        ? hashHostAutomationDescriptor(localDescriptor.descriptor)
        : undefined
      existing.hostAutomationId = mapped.hostAutomationId
      if (localHash !== undefined && localHash === mapped.descriptorHash) {
        existing.hostAutomationHash = localHash
      } else if (existing.hostAutomationHash !== undefined) {
        delete existing.hostAutomationHash
      }
      existing.hostAutomationSyncedAt = nowMs
      if (existing.nextRunAt !== undefined) delete existing.nextRunAt
      changed = true
      imported += 1
      entries.push({
        action: 'imported',
        scheduleId: existing.id,
        automationID: mapped.hostAutomationId,
        reason: 'marker-recovered',
      })
      continue
    }

    const record: MutableScheduleRecord = {
      ...(mapped.schedule as MutableScheduleRecord),
      hostAutomationId: mapped.hostAutomationId,
      ...(mapped.descriptorHash !== undefined ? { hostAutomationHash: mapped.descriptorHash } : {}),
      hostAutomationSyncedAt: nowMs,
    }
    mutable.push(record)
    byId.set(record.id, record)
    changed = true
    imported += 1
    entries.push({
      action: 'imported',
      scheduleId: record.id,
      automationID: mapped.hostAutomationId,
    })
  }

  if (changed) {
    try {
      saveBridgeSchedules(store, mutable)
    } catch (error) {
      return { status: 'error', imported, skipped, failed: 0, entries, error: errorText(error) }
    }
  }

  return { status: 'ok', imported, skipped, failed: 0, entries }
}

// ---------------------------------------------------------------------------
// Discovery guidance + bridge facade
// ---------------------------------------------------------------------------

/**
 * Feature-detected `/automation` discovery hint. Returns undefined when the
 * host lacks the automation API so legacy hosts see nothing new. Pantheon
 * never registers a slash command — the host owns `/automation`.
 */
export function hostAutomationDiscoveryGuidance(context: unknown): string | undefined {
  const surface = readAutomationSurface(context)
  if (surface === undefined) return undefined
  const methods = surface.hasUpdate
    ? 'create/list/delete/update'
    : 'create/list/delete (update absent)'
  return (
    `host automation API detected (${methods}); use the host /automation command and ` +
    'automation tools; Pantheon registers no conflicting slash command'
  )
}

/**
 * Feature-detected facade for plugin setup. Returns undefined when the host
 * exposes no automation API. Construction performs no I/O and never creates
 * or mutates automations; callers invoke sync/import explicitly.
 */
export function createHostAutomationsBridge(input: {
  readonly context: unknown
  readonly workspaceDir?: string
  readonly store?: ScheduleStore
  readonly now?: () => number
}): HostAutomationsBridge | undefined {
  const surface = readAutomationSurface(input.context)
  if (surface === undefined) return undefined
  const store =
    input.store ??
    new ScheduleStore(input.workspaceDir !== undefined ? { workspaceDir: input.workspaceDir } : {})
  const baseInput = {
    context: input.context,
    store,
    ...(input.workspaceDir !== undefined ? { workspaceDir: input.workspaceDir } : {}),
    ...(input.now !== undefined ? { now: input.now } : {}),
  }
  return {
    hasUpdate: surface.hasUpdate,
    syncSchedules: () => syncSchedulesWithHost(baseInput),
    importHostAutomations: () => importHostAutomations(baseInput),
    guidance: () => hostAutomationDiscoveryGuidance(input.context),
  }
}

export interface HostAutomationsToolDefinition {
  readonly name: string
  readonly description: string
  readonly input: Record<string, unknown>
  readonly output: Record<string, unknown>
  readonly execute: (
    input: Record<string, unknown>,
    context: unknown,
  ) => Promise<{ readonly output: string }>
}

/**
 * Bounded explicit trigger for the bridge (registered by plugin setup only
 * when the host exposes the automation API). Never auto-runs on setup:
 * `status` reports capabilities, `sync` mirrors local schedules to the host,
 * `import` adopts host `pantheon:*` automations into the local store.
 */
export function createHostAutomationsToolDefinition(
  bridge: HostAutomationsBridge,
): HostAutomationsToolDefinition {
  return {
    name: HOST_AUTOMATION_TOOL_NAME,
    description:
      'Manage the OpenCode 2.6+ host automations bridge for this workspace. ' +
      'Actions: status (capabilities/guidance), sync (idempotently mirror .pantheon/schedules.json ' +
      'entries to host automations scoped to this directory; unrepresented in-scope pantheon:* host ' +
      'automations are swept as orphans, so run `import` before the first `sync` to adopt existing ' +
      'host jobs), import (adopt active, in-scope pantheon:* host automations into the local store). ' +
      'Never runs automatically; the host owns /automation and mirrored payloads are visible there.',
    input: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'sync', 'import'],
          description: 'status (default), sync, or import',
        },
      },
      additionalProperties: false,
    },
    output: {},
    execute: async (input: Record<string, unknown>) => {
      try {
        const rawAction = typeof input?.action === 'string' ? input.action : 'status'
        if (rawAction === 'status') {
          return {
            output: JSON.stringify({
              status: 'ok',
              action: 'status',
              hostAvailable: true,
              hasUpdate: bridge.hasUpdate,
              guidance: bridge.guidance(),
            }),
          }
        }
        if (rawAction === 'sync') {
          const summary = await bridge.syncSchedules()
          return { output: JSON.stringify({ action: 'sync', ...summary }) }
        }
        if (rawAction === 'import') {
          const summary = await bridge.importHostAutomations()
          return { output: JSON.stringify({ action: 'import', ...summary }) }
        }
        return {
          output: JSON.stringify({
            status: 'error',
            action: 'error',
            error: 'unsupported-action',
            allowed: ['status', 'sync', 'import'],
          }),
        }
      } catch (error) {
        return {
          output: JSON.stringify({
            status: 'error',
            action: 'error',
            error: errorText(error),
          }),
        }
      }
    },
  }
}
