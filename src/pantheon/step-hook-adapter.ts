/**
 * OpenCode 2.6 `experimental.step` single step-hook adapter (B2, decision D01).
 *
 * Policy: feature-detect + fallback. The host types `experimental.step` only
 * as a session hook NAME on `ctx.session.hook` (there is no capability object),
 * so presence is detected in this order:
 *
 *   1. direct/explicit structural marker — `ctx.experimental.step`,
 *      `ctx.session.step`, or the hook name listed in `ctx.session.hooks` /
 *      `hookNames`;
 *   2. host-version heuristic — `app.version >= 2.6.0` via `hasStepHook`,
 *      reported as TENTATIVE: the hook is not considered active until the host
 *      actually delivers an event through the handler;
 *   3. otherwise absent — the legacy path stays byte-for-byte untouched.
 *
 * One registered adapter fans out to any number of per-step handlers. Handler
 * failures are isolated and the hook handler never throws to the host, so a
 * partial/unknown 2.6 payload (contract not verifiable offline) cannot break a
 * session. Idempotency keys are per-step (`session + step/turn/message id`,
 * else a bounded recently-seen fingerprint), shared through a single
 * `StepDeduplicator` so a legacy event and the step hook cannot double-fire
 * the same step.
 *
 * Observation/telemetry is in-memory and shape-only: counts, detection source,
 * active flag and the step key — never prompt/message content.
 *
 * @module step-hook-adapter
 */

import { hasStepHook } from './host-capabilities.ts'

export const STEP_HOOK_NAME = 'experimental.step'
export const STEP_DEDUP_DEFAULT_MAX = 512
const MAX_TRACKED_SESSIONS = 256
const MAX_MESSAGE_SIGNATURE_ITEMS = 8

export type StepHookDetectionSource = 'explicit-marker' | 'version-heuristic' | 'absent'

export interface StepHookSurfaceDetection {
  readonly available: boolean
  readonly registrar: boolean
  readonly source: StepHookDetectionSource
}

export interface NormalizedStepEvent {
  readonly sessionID: string | undefined
  readonly stepID: string | undefined
  readonly first: boolean | undefined
  readonly messageCount: number
  /** Shape-only top-level payload keys (never values). */
  readonly payloadKeys: readonly string[]
  readonly raw: unknown
}

export type StepHookEventSource = 'step-hook' | 'legacy-event'

export type StepHandler = (step: NormalizedStepEvent) => void | Promise<void>

export interface StepHandlerEntry {
  readonly name: string
  readonly handler: StepHandler
}

export interface StepHandlerResult {
  readonly name: string
  readonly ok: boolean
  readonly error?: string
}

export interface StepDispatchResult {
  readonly dispatched: boolean
  readonly deduped: boolean
  readonly stepKey: string | undefined
  readonly results: readonly StepHandlerResult[]
}

export interface StepSessionStepCount {
  readonly sessionID: string
  readonly steps: number
}

export interface StepHookTelemetry {
  readonly detection: StepHookSurfaceDetection
  readonly registered: boolean
  /** True only after the host actually delivered a step hook event. */
  readonly active: boolean
  readonly received: number
  readonly dispatched: number
  readonly deduped: number
  readonly handled: number
  readonly handlerFailures: number
  readonly lastStepKey: string | undefined
  readonly sessions: readonly StepSessionStepCount[]
}

export interface StepHookAdapterOptions {
  readonly handlers: readonly StepHandlerEntry[]
  readonly deduper?: StepDeduplicator
  readonly maxRecent?: number
}

// ─── defensive reads ────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  try {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  } catch {
    return false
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

function safePath(ctx: unknown, ...keys: readonly string[]): unknown {
  let current: unknown = ctx
  for (const key of keys) {
    const record = isRecord(current) ? current : undefined
    if (record === undefined) return undefined
    current = safeGet(record, key)
  }
  return current
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

function hasExplicitStepMarker(ctx: unknown): boolean {
  const markers = [
    safePath(ctx, 'experimental', 'step'),
    safePath(ctx, 'session', 'step'),
    safePath(ctx, 'session', 'experimental', 'step'),
  ]
  for (const marker of markers) {
    if (marker !== undefined && marker !== null && marker !== false) return true
  }
  for (const listKey of ['hooks', 'hookNames']) {
    const hooks = safePath(ctx, 'session', listKey)
    if (Array.isArray(hooks)) {
      try {
        if (hooks.includes(STEP_HOOK_NAME)) return true
      } catch {
        /* hostile array-like: ignore */
      }
      continue
    }
    if (isRecord(hooks)) {
      const entry = safeGet(hooks, STEP_HOOK_NAME)
      if (entry !== undefined && entry !== null && entry !== false) return true
    }
  }
  return false
}

/**
 * Direct structural detection of the `experimental.step` hook surface.
 * Never throws; malformed/legacy contexts report unavailable.
 */
export function detectStepHookSurface(ctx: unknown): StepHookSurfaceDetection {
  try {
    const registrar = typeof safePath(ctx, 'session', 'hook') === 'function'
    if (!registrar) return { available: false, registrar: false, source: 'absent' }
    if (hasExplicitStepMarker(ctx)) {
      return { available: true, registrar: true, source: 'explicit-marker' }
    }
    if (hasStepHook(ctx)) {
      return { available: true, registrar: true, source: 'version-heuristic' }
    }
    return { available: false, registrar: true, source: 'absent' }
  } catch {
    return { available: false, registrar: false, source: 'absent' }
  }
}

// ─── payload normalization ──────────────────────────────────────────────

const SESSION_ID_KEYS = ['sessionID', 'sessionId', 'session_id'] as const
const STEP_ID_KEYS = [
  'stepID',
  'stepId',
  'step_id',
  'step',
  'id',
  'turnID',
  'turnId',
  'turn_id',
  'messageID',
  'messageId',
  'message_id',
  'callID',
  'callId',
  'call_id',
  'executionID',
  'executionId',
  'execution_id',
  'requestID',
  'requestId',
  'request_id',
] as const

function readSessionIDFrom(record: Record<string, unknown> | undefined): string | undefined {
  if (record === undefined) return undefined
  for (const key of SESSION_ID_KEYS) {
    const value = asNonEmptyString(safeGet(record, key))
    if (value !== undefined) return value
  }
  return undefined
}

function readStepIDFrom(record: Record<string, unknown> | undefined): string | undefined {
  if (record === undefined) return undefined
  for (const key of STEP_ID_KEYS) {
    const value = asNonEmptyString(safeGet(record, key))
    if (value !== undefined) return value
  }
  return undefined
}

/**
 * Normalize any host payload (missing fields, primitives, hostile getters) into
 * the adapter's step view. Never throws and never copies message text.
 */
export function normalizeStepHookEvent(raw: unknown): NormalizedStepEvent {
  let payloadKeys: string[] = []
  let top: Record<string, unknown> | undefined
  try {
    if (isRecord(raw)) {
      top = raw
      payloadKeys = Object.keys(raw).sort().slice(0, 32)
    }
  } catch {
    top = undefined
    payloadKeys = []
  }

  const properties =
    top === undefined
      ? undefined
      : (() => {
          const value = safeGet(top, 'properties')
          return isRecord(value) ? value : undefined
        })()
  const data =
    top === undefined
      ? undefined
      : (() => {
          const value = safeGet(top, 'data')
          return isRecord(value) ? value : undefined
        })()
  const sessionObject =
    top === undefined
      ? undefined
      : (() => {
          const value = safeGet(top, 'session')
          return isRecord(value) ? value : undefined
        })()
  const infoObject =
    top === undefined
      ? undefined
      : (() => {
          const value = safeGet(top, 'info')
          return isRecord(value) ? value : undefined
        })()
  const propertiesInfo =
    properties === undefined
      ? undefined
      : (() => {
          const value = safeGet(properties, 'info')
          return isRecord(value) ? value : undefined
        })()
  const dataInfo =
    data === undefined
      ? undefined
      : (() => {
          const value = safeGet(data, 'info')
          return isRecord(value) ? value : undefined
        })()

  const sessionID =
    readSessionIDFrom(top) ??
    readSessionIDFrom(sessionObject) ??
    asNonEmptyString(safeGet(sessionObject, 'id')) ??
    readSessionIDFrom(properties) ??
    readSessionIDFrom(propertiesInfo) ??
    readSessionIDFrom(data) ??
    readSessionIDFrom(dataInfo) ??
    readSessionIDFrom(infoObject)

  const stepID =
    readStepIDFrom(top) ??
    readStepIDFrom(properties) ??
    readStepIDFrom(data) ??
    readStepIDFrom(sessionObject)

  let first: boolean | undefined
  for (const candidate of [
    top === undefined ? undefined : safeGet(top, 'first'),
    properties === undefined ? undefined : safeGet(properties, 'first'),
    data === undefined ? undefined : safeGet(data, 'first'),
  ]) {
    if (typeof candidate === 'boolean') {
      first = candidate
      break
    }
  }

  let messageCount = 0
  for (const candidate of [
    top === undefined ? undefined : safeGet(top, 'messages'),
    properties === undefined ? undefined : safeGet(properties, 'messages'),
    data === undefined ? undefined : safeGet(data, 'messages'),
  ]) {
    try {
      if (Array.isArray(candidate)) {
        messageCount = candidate.length
        break
      }
    } catch {
      /* hostile array-like: treat as absent */
    }
  }

  return {
    sessionID,
    stepID,
    first,
    messageCount,
    payloadKeys,
    raw,
  }
}

// ─── idempotency ────────────────────────────────────────────────────────

function stableSignature(value: unknown, depth = 0): string {
  try {
    if (depth > 4) return '[depth]'
    if (value === null) return 'null'
    const kind = typeof value
    if (kind === 'string') return JSON.stringify((value as string).slice(0, 512))
    if (kind === 'number' || kind === 'boolean' || kind === 'bigint') return String(value)
    if (kind === 'undefined') return 'undef'
    if (kind === 'function') return 'fn'
    if (kind === 'symbol') return 'sym'
    if (Array.isArray(value)) {
      const parts: string[] = []
      const limit = Math.min(value.length, MAX_MESSAGE_SIGNATURE_ITEMS)
      for (let index = 0; index < limit; index += 1) {
        parts.push(stableSignature(value[index], depth + 1))
      }
      return `[${value.length}:${parts.join(',')}]`
    }
    if (kind === 'object') {
      const record = value as Record<string, unknown>
      let keys: string[]
      try {
        keys = Object.keys(record).sort()
      } catch {
        return 'obj-throw'
      }
      const parts: string[] = []
      for (const key of keys.slice(0, 16)) {
        parts.push(`${key}=${stableSignature(safeGet(record, key), depth + 1)}`)
      }
      return `{${parts.join(',')}}`
    }
    return 'other'
  } catch {
    return 'throw'
  }
}

function fnv1a(input: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/**
 * Per-step idempotency key. A stable id (`stepID`/`turnID`/`messageID`/`id`)
 * wins; otherwise a fingerprint of the payload shape/content is used. Both
 * sources (step hook and legacy event path) derive the same key for the same
 * step, so the shared deduplicator prevents double dispatch.
 */
export function deriveStepKey(step: NormalizedStepEvent): string {
  if (step.stepID !== undefined) {
    return `step:${step.sessionID ?? ''}:${step.stepID}`
  }
  const signature = fnv1a(
    `${step.sessionID ?? ''}|${step.first === undefined ? 'u' : String(step.first)}|` +
      `${step.messageCount}|${stableSignature(step.raw)}`,
  )
  return `anon:${step.sessionID ?? ''}:${signature}`
}

/** Bounded recently-seen set; preserves insertion order for LRU-style eviction. */
export class StepDeduplicator {
  private readonly seen = new Map<string, number>()
  private readonly maxRecent: number
  private counter = 0

  constructor(maxRecent = STEP_DEDUP_DEFAULT_MAX) {
    this.maxRecent =
      Number.isInteger(maxRecent) && maxRecent > 0
        ? Math.min(maxRecent, 100_000)
        : STEP_DEDUP_DEFAULT_MAX
  }

  /** Returns true when the key is new (claimed), false when already seen. */
  claim(key: string): boolean {
    if (this.seen.has(key)) return false
    this.counter += 1
    this.seen.set(key, this.counter)
    while (this.seen.size > this.maxRecent) {
      const oldest = this.seen.keys().next().value
      if (oldest === undefined) break
      this.seen.delete(oldest)
    }
    return true
  }

  size(): number {
    return this.seen.size
  }

  clear(): void {
    this.seen.clear()
    this.counter = 0
  }
}

// ─── adapter ────────────────────────────────────────────────────────────

export class StepHookAdapter {
  private readonly handlers: readonly StepHandlerEntry[]
  private readonly deduper: StepDeduplicator
  private readonly sessionSteps = new Map<string, number>()
  private detection: StepHookSurfaceDetection = {
    available: false,
    registrar: false,
    source: 'absent',
  }
  private registered = false
  private active = false
  private receivedCount = 0
  private dispatchedCount = 0
  private dedupedCount = 0
  private handledCount = 0
  private handlerFailureCount = 0
  private lastStepKey: string | undefined

  constructor(options: StepHookAdapterOptions) {
    this.handlers = options.handlers
    this.deduper =
      options.deduper ?? new StepDeduplicator(options.maxRecent ?? STEP_DEDUP_DEFAULT_MAX)
  }

  /** Internal registration state, set by `registerStepHook`. */
  markRegistration(detection: StepHookSurfaceDetection, registered: boolean): void {
    this.detection = detection
    this.registered = registered
  }

  isActive(): boolean {
    return this.active
  }

  telemetry(): StepHookTelemetry {
    return {
      detection: this.detection,
      registered: this.registered,
      active: this.active,
      received: this.receivedCount,
      dispatched: this.dispatchedCount,
      deduped: this.dedupedCount,
      handled: this.handledCount,
      handlerFailures: this.handlerFailureCount,
      lastStepKey: this.lastStepKey,
      sessions: [...this.sessionSteps.entries()].map(([sessionID, steps]) => ({
        sessionID,
        steps,
      })),
    }
  }

  async dispatch(
    raw: unknown,
    source: StepHookEventSource = 'step-hook',
  ): Promise<StepDispatchResult> {
    this.receivedCount += 1
    if (source === 'step-hook') this.active = true

    const normalized = normalizeStepHookEvent(raw)
    const stepKey = deriveStepKey(normalized)
    this.lastStepKey = stepKey

    if (!this.deduper.claim(stepKey)) {
      this.dedupedCount += 1
      return { dispatched: false, deduped: true, stepKey, results: [] }
    }

    this.dispatchedCount += 1
    if (normalized.sessionID !== undefined) {
      const next = (this.sessionSteps.get(normalized.sessionID) ?? 0) + 1
      this.sessionSteps.delete(normalized.sessionID)
      this.sessionSteps.set(normalized.sessionID, next)
      while (this.sessionSteps.size > MAX_TRACKED_SESSIONS) {
        const oldest = this.sessionSteps.keys().next().value
        if (oldest === undefined) break
        this.sessionSteps.delete(oldest)
      }
    }

    const results: StepHandlerResult[] = []
    for (const entry of this.handlers) {
      try {
        await entry.handler(normalized)
        this.handledCount += 1
        results.push({ name: entry.name, ok: true })
      } catch (error) {
        this.handlerFailureCount += 1
        results.push({
          name: entry.name,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return { dispatched: true, deduped: false, stepKey, results }
  }
}

export function createStepHookAdapter(options: StepHookAdapterOptions): StepHookAdapter {
  return new StepHookAdapter(options)
}

// ─── registration ───────────────────────────────────────────────────────

export interface StepHookFirstEventInfo {
  readonly sessionID: string | undefined
  readonly payloadKeys: readonly string[]
  readonly telemetry: StepHookTelemetry
}

export interface RegisterStepHookOptions {
  readonly context: unknown
  readonly handlers?: readonly StepHandlerEntry[]
  readonly adapter?: StepHookAdapter
  readonly deduper?: StepDeduplicator
  readonly maxRecent?: number
  readonly isDisposed?: () => boolean
  readonly trackRegistration?: (registration: unknown) => void
  readonly onLog?: (line: string) => void
  readonly onFirstStep?: (info: StepHookFirstEventInfo) => void
  /** Opt-in canary/lifetime proof callback; invoked on every delivered event. */
  readonly recordCanary?: () => void
}

export interface StepHookRegistration {
  readonly registered: boolean
  readonly detection: StepHookSurfaceDetection
  readonly adapter: StepHookAdapter
  readonly handler: (event: unknown) => Promise<void>
  readonly registration?: unknown
}

/**
 * Register the single `experimental.step` session hook when the host exposes
 * it. Never throws; a missing surface, rejected registration or malformed
 * payload all degrade to the legacy path without affecting other hooks.
 */
export async function registerStepHook(
  options: RegisterStepHookOptions,
): Promise<StepHookRegistration> {
  const detection = detectStepHookSurface(options.context)
  const adapter =
    options.adapter ??
    createStepHookAdapter({
      handlers: options.handlers ?? [],
      ...(options.deduper !== undefined ? { deduper: options.deduper } : {}),
      ...(options.maxRecent !== undefined ? { maxRecent: options.maxRecent } : {}),
    })

  let firstEventSeen = false
  const handler = async (event: unknown): Promise<void> => {
    try {
      if (options.isDisposed?.() === true) return
    } catch {
      /* a broken lifecycle probe must not break the host hook */
    }
    try {
      options.recordCanary?.()
    } catch {
      /* proof is best-effort */
    }
    try {
      const wasActive = adapter.isActive()
      const normalized = wasActive ? undefined : normalizeStepHookEvent(event)
      await adapter.dispatch(event, 'step-hook')
      if (!firstEventSeen) {
        firstEventSeen = true
        try {
          const info = normalized ?? normalizeStepHookEvent(event)
          options.onFirstStep?.({
            sessionID: info.sessionID,
            payloadKeys: info.payloadKeys,
            telemetry: adapter.telemetry(),
          })
          options.onLog?.(
            `[step-hook] ${STEP_HOOK_NAME} observed (source=${detection.source}, ` +
              `keys=${info.payloadKeys.join(',') || '(none)'}, messages=${info.messageCount})`,
          )
        } catch {
          /* observation is best-effort */
        }
      }
    } catch {
      /* fail-open: the step hook must never throw into the host loop */
    }
  }

  if (!detection.available) {
    adapter.markRegistration(detection, false)
    return { registered: false, detection, adapter, handler }
  }

  const session = safePath(options.context, 'session')
  const sessionHook = safePath(options.context, 'session', 'hook')
  if (typeof sessionHook !== 'function') {
    adapter.markRegistration({ ...detection, available: false, registrar: false }, false)
    return {
      registered: false,
      detection: { ...detection, available: false, registrar: false },
      adapter,
      handler,
    }
  }

  let registration: unknown
  try {
    registration = await (
      sessionHook as (
        this: unknown,
        name: string,
        handler: (event: unknown) => Promise<void>,
      ) => Promise<unknown>
    ).call(session, STEP_HOOK_NAME, handler)
  } catch {
    adapter.markRegistration(detection, false)
    return { registered: false, detection, adapter, handler }
  }

  try {
    options.trackRegistration?.(registration)
  } catch {
    /* tracking is best-effort */
  }
  adapter.markRegistration(detection, true)
  return {
    registered: true,
    detection,
    adapter,
    handler,
    ...(registration !== undefined ? { registration } : {}),
  }
}
