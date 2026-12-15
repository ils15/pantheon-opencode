/**
 * Opt-in OpenTelemetry observability (`otel-exporter.ts`) — W3C Trace Context
 * + hand-rolled OTLP/HTTP JSON export, zero new dependencies.
 *
 * Span naming follows the OpenTelemetry GenAI semantic conventions
 * (open-telemetry/semantic-conventions-genai): the `gen_ai.operation.name`
 * attribute carries values such as `step.execute`, `tool.call`, and
 * `agent.handoff` for the corresponding Pantheon operations.
 *
 * Telemetry is FAIL-OPEN: every export path swallows its own failures
 * (counted in `stats.failures`) so a broken collector can never break step
 * execution. The exporter is OFF by default — with no
 * `PANTHEON_OTEL_ENDPOINT` configured it performs zero network calls.
 *
 * Attributes are bounded and redacted: only ids, counts, durations, and
 * statuses survive `sanitizeSpanAttributes`; prompts, objectives, file
 * contents, and secret-like strings never enter a span.
 */

import { randomBytes } from 'node:crypto'

export interface TraceContext {
  /** 32 lowercase hex chars, non-zero (W3C trace-id). */
  readonly traceId: string
  /** 16 lowercase hex chars, non-zero (W3C span-id / parent-id). */
  readonly spanId: string
  readonly parentSpanId?: string
  /** `00-<traceId>-<spanId>-01` W3C traceparent header value. */
  readonly traceparent: string
}

/**
 * GenAI-aligned span names. `gen_ai.operation.name` per
 * open-telemetry/semantic-conventions-genai naming.
 */
export const GEN_AI_OPERATION_NAMES = ['step.execute', 'tool.call', 'agent.handoff'] as const
export type GenAiSpanName = (typeof GEN_AI_OPERATION_NAMES)[number]
export type OtelSpanName = GenAiSpanName | (string & {})

export type SpanAttributeValue = string | number | boolean

export interface OtelSpanRecord {
  readonly name: string
  readonly traceId: string
  readonly spanId: string
  readonly parentSpanId?: string
  readonly traceparent: string
  /** Unix-nano timestamps as decimal strings (OTLP JSON encoding). */
  readonly startTimeUnixNano: string
  readonly endTimeUnixNano: string
  readonly durationMs: number
  readonly status: 'ok' | 'error'
  readonly attributes: Readonly<Record<string, SpanAttributeValue>>
}

const TRACE_ID_RE = /^[0-9a-f]{32}$/
const SPAN_ID_RE = /^[0-9a-f]{16}$/
const ZERO_TRACE_ID = '0'.repeat(32)
const ZERO_SPAN_ID = '0'.repeat(16)

export function isTraceId(value: unknown): value is string {
  return typeof value === 'string' && TRACE_ID_RE.test(value) && value !== ZERO_TRACE_ID
}

export function isSpanId(value: unknown): value is string {
  return typeof value === 'string' && SPAN_ID_RE.test(value) && value !== ZERO_SPAN_ID
}

export function formatTraceparent(traceId: string, spanId: string): string {
  return `00-${traceId}-${spanId}-01`
}

/** Parse a W3C `traceparent` header; returns undefined for anything malformed. */
export function parseTraceparent(
  value: unknown,
): { traceId: string; spanId: string; sampled: boolean } | undefined {
  if (typeof value !== 'string') return undefined
  const match = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(value.trim())
  if (!match) return undefined
  const [, version, traceId, spanId, flags] = match
  if (version !== '00' || !isTraceId(traceId) || !isSpanId(spanId)) return undefined
  return { traceId, spanId, sampled: (Number.parseInt(flags ?? '00', 16) & 1) === 1 }
}

type RandomSource = (size: number) => Uint8Array

function randomHex(size: number, random: RandomSource): string {
  // Re-roll all-zero ids (invalid per W3C): statistically unreachable, but cheap.
  for (;;) {
    const bytes = random(size)
    let hex = ''
    for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
    if (hex !== '0'.repeat(size * 2)) return hex
  }
}

function resolveParent(
  parent: TraceContext | string | undefined,
): { traceId: string; spanId: string } | undefined {
  if (typeof parent === 'string') {
    const parsed = parseTraceparent(parent)
    return parsed ? { traceId: parsed.traceId, spanId: parsed.spanId } : undefined
  }
  if (parent && isTraceId(parent.traceId) && isSpanId(parent.spanId)) {
    return { traceId: parent.traceId, spanId: parent.spanId }
  }
  return undefined
}

/** Start a new root trace, or continue `parent` (object or traceparent string) as a child span. */
export function createChildTraceContext(
  parent?: TraceContext | string,
  random: RandomSource = (size) => randomBytes(size),
): TraceContext {
  const resolved = resolveParent(parent)
  const spanId = randomHex(8, random)
  const traceId = resolved?.traceId ?? randomHex(16, random)
  return {
    traceId,
    spanId,
    ...(resolved ? { parentSpanId: resolved.spanId } : {}),
    traceparent: formatTraceparent(traceId, spanId),
  }
}

export function createRootTraceContext(random?: RandomSource): TraceContext {
  return createChildTraceContext(undefined, random)
}

// --- Attribute redaction (bounded allowlist semantics) -----------------------

const DENIED_KEY_RE =
  /^(prompt|objective|content|text|message|messages|summary|detail|notes?|body|input|output|code|secret|password|passwd|credential|token|api[_-]?key|apikey|authorization|auth|cookie|file[_-]?content|source|seed|context|extra[_-]?context)$/i
const SECRET_VALUE_RE =
  /(sk-[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9]{8,}|github_pat_[a-z0-9_]{8,}|AKIA[0-9A-Z]{12,}|xox[baprs]-[a-z0-9-]{8,}|bearer\s+[a-z0-9._-]{8,}|(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i
const MAX_ATTRIBUTE_VALUE_CHARS = 128
const REDACTED = '[REDACTED]'

function sanitizeStringValue(value: string): string {
  if (SECRET_VALUE_RE.test(value)) return REDACTED
  return value.length > MAX_ATTRIBUTE_VALUE_CHARS
    ? value.slice(0, MAX_ATTRIBUTE_VALUE_CHARS)
    : value
}

/**
 * Keep only bounded, non-sensitive attributes: strings are truncated and
 * secret-like values replaced; denylisted keys (prompt/objective/token/…)
 * are dropped entirely; non-scalar values dropped; numbers must be finite.
 */
export function sanitizeSpanAttributes(
  input: Readonly<Record<string, unknown>>,
): Record<string, SpanAttributeValue> {
  const out: Record<string, SpanAttributeValue> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!key || DENIED_KEY_RE.test(key)) continue
    if (typeof value === 'string') out[key] = sanitizeStringValue(value)
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
    else if (typeof value === 'boolean') out[key] = value
  }
  return out
}

// --- Span records ------------------------------------------------------------

export function createSpanRecord(input: {
  readonly name: string
  readonly traceContext: TraceContext
  readonly startMs: number
  readonly endMs: number
  readonly status: 'ok' | 'error'
  readonly attributes?: Readonly<Record<string, unknown>>
}): OtelSpanRecord {
  const { traceContext } = input
  const startMs = Number.isFinite(input.startMs) ? input.startMs : Date.now()
  const endMs = Math.max(startMs, Number.isFinite(input.endMs) ? input.endMs : startMs)
  return {
    name: input.name,
    traceId: traceContext.traceId,
    spanId: traceContext.spanId,
    ...(traceContext.parentSpanId !== undefined ? { parentSpanId: traceContext.parentSpanId } : {}),
    traceparent: traceContext.traceparent,
    startTimeUnixNano: (BigInt(Math.trunc(startMs)) * 1_000_000n).toString(),
    endTimeUnixNano: (BigInt(Math.trunc(endMs)) * 1_000_000n).toString(),
    durationMs: Math.max(0, endMs - startMs),
    status: input.status,
    attributes: sanitizeSpanAttributes({
      ...(input.attributes ?? {}),
      // GenAI semantic convention attribute (open-telemetry/semantic-conventions-genai).
      'gen_ai.operation.name': input.name,
    }),
  }
}

// --- OTLP/JSON payload -------------------------------------------------------

function toOtlpValue(value: SpanAttributeValue): Record<string, unknown> {
  if (typeof value === 'string') return { stringValue: value }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value }
  }
  return { boolValue: value }
}

/** Build the OTLP/HTTP JSON `ExportTraceServiceRequest` payload for a batch. */
export function toOtlpJsonPayload(spans: readonly OtelSpanRecord[]): Record<string, unknown> {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [{ key: 'service.name', value: { stringValue: 'pantheon-opencode' } }],
        },
        scopeSpans: [
          {
            scope: { name: 'pantheon-opencode', version: '0.1.0' },
            spans: spans.map((span) => ({
              traceId: span.traceId,
              spanId: span.spanId,
              ...(span.parentSpanId !== undefined ? { parentSpanId: span.parentSpanId } : {}),
              name: span.name,
              kind: 1,
              startTimeUnixNano: span.startTimeUnixNano,
              endTimeUnixNano: span.endTimeUnixNano,
              attributes: Object.entries(span.attributes).map(([key, value]) => ({
                key,
                value: toOtlpValue(value),
              })),
              status: { code: span.status === 'error' ? 2 : 1 },
            })),
          },
        ],
      },
    ],
  }
}

// --- Exporter (fail-open, off by default) ------------------------------------

export interface OtelExportResult {
  readonly exported: number
  readonly failed: number
}

/** Minimal structural seam step-runner accepts (any object with exportSpans). */
export interface OtelSpanExporterLike {
  exportSpans: (spans: readonly OtelSpanRecord[]) => Promise<unknown> | unknown
}

export interface OtelHttpExporterOptions {
  readonly endpoint?: string
  readonly timeoutMs?: number
  readonly fetchFn?: typeof fetch
}

export interface OtelExporterStats {
  exported: number
  failures: number
}

const DEFAULT_TIMEOUT_MS = 2_000

function resolveEndpoint(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  if (trimmed.endsWith('/v1/traces')) return trimmed
  return trimmed.endsWith('/') ? `${trimmed}v1/traces` : `${trimmed}/v1/traces`
}

export class OtelHttpExporter {
  readonly enabled: boolean
  readonly stats: OtelExporterStats = { exported: 0, failures: 0 }
  private readonly endpoint: string | undefined
  private readonly timeoutMs: number
  private readonly fetchFn: typeof fetch

  constructor(options: OtelHttpExporterOptions = {}) {
    this.endpoint = resolveEndpoint(options.endpoint)
    this.enabled = this.endpoint !== undefined
    this.timeoutMs =
      typeof options.timeoutMs === 'number' &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_TIMEOUT_MS
    this.fetchFn =
      options.fetchFn ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args))
  }

  static fromEnv(
    env: Readonly<Record<string, string | undefined>> = process.env,
    fetchFn?: typeof fetch,
  ): OtelHttpExporter {
    const timeoutRaw = Number(env.PANTHEON_OTEL_TIMEOUT_MS)
    return new OtelHttpExporter({
      ...(env.PANTHEON_OTEL_ENDPOINT ? { endpoint: env.PANTHEON_OTEL_ENDPOINT } : {}),
      ...(Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? { timeoutMs: timeoutRaw } : {}),
      ...(fetchFn ? { fetchFn } : {}),
    })
  }

  /** Export one batch (per-step flush). Never throws; failures are counted. */
  async exportSpans(spans: readonly OtelSpanRecord[]): Promise<OtelExportResult> {
    if (!this.enabled || !this.endpoint || spans.length === 0) {
      return { exported: 0, failed: 0 }
    }
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const fetchPromise = this.fetchFn(this.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(toOtlpJsonPayload(spans)),
        signal: controller.signal,
      })
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error(`OTLP export timed out after ${this.timeoutMs}ms`))
        }, this.timeoutMs)
        if (typeof timer === 'object' && 'unref' in timer) timer.unref()
      })
      const response = await Promise.race([fetchPromise, timeoutPromise])
      if (!response.ok) throw new Error(`OTLP export failed with status ${response.status}`)
      this.stats.exported += spans.length
      return { exported: spans.length, failed: 0 }
    } catch {
      // Fail-open telemetry: swallow + count, never propagate to the step.
      this.stats.failures += 1
      return { exported: 0, failed: 1 }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
}

/** Flush spans through any exporter-shaped object; sync throws/rejections swallowed. */
export async function exportSpansFailOpen(
  exporter: OtelSpanExporterLike | undefined,
  spans: readonly OtelSpanRecord[],
): Promise<OtelExportResult> {
  if (!exporter || spans.length === 0) return { exported: 0, failed: 0 }
  try {
    const result = await exporter.exportSpans(spans)
    const rec = result as Partial<OtelExportResult> | undefined
    return {
      exported: typeof rec?.exported === 'number' ? rec.exported : 0,
      failed: typeof rec?.failed === 'number' ? rec.failed : 0,
    }
  } catch {
    return { exported: 0, failed: 1 }
  }
}
