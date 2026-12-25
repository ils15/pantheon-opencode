/**
 * j-telemetry-file.ts — field-baseline mirror for the J-series shadow
 * records (J1 risk gate, J3 escalation, J4 review).
 *
 * The in-memory sink (`createTelemetrySink`) is deliberately I/O-free and
 * "the plugin never reads back" — which made the shadow records impossible
 * to measure in the field, and the J1/J3 activation gate requires a measured
 * baseline. This module adds the measurement channel: an opt-in JSONL mirror
 * (`.pantheon/logs/j-telemetry.jsonl`) written ONLY when the J-series flags
 * are on, carrying ONLY the already-sanitized record fields (point, mode,
 * effect, reason tokens — the same bounded vocabulary the in-memory records
 * carry; no user content exists on this path by construction).
 *
 * Fire-and-forget like every plugin log: a write failure is swallowed and
 * never reaches the hook. The file is size-capped (rotate to `.1`, drop the
 * oldest) so a long session cannot grow it unbounded.
 */

import { closeSync, lstatSync, openSync, readSync } from 'node:fs'
import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const MAX_FILE_BYTES = 1_048_576
const DEFAULT_SUMMARY_MAX_LINES = 200
const DEFAULT_SUMMARY_MAX_BYTES = 262_144
const MAX_SUMMARY_LINES = 1_000
const MAX_RECENT_ENTRIES = 20

/** Default mirror target: the established Pantheon logs directory. */
export function defaultMirrorPath(cwd: string = process.cwd()): string {
  return join(cwd, '.pantheon', 'logs', 'j-telemetry.jsonl')
}

/** Bounded string fields allowed on the wire. Everything else is dropped. */
const ALLOWED_STRING_FIELDS = [
  'point',
  'mode',
  'effect',
  'decision',
  'reason',
  'requestedModel',
  'effectiveModel',
  'recommendedDecision',
  'executedDecision',
  'outcome',
  'fallbackReason',
  'embeddingModel',
] as const

/** Bounded non-negative finite numeric fields allowed on the wire. */
const ALLOWED_NUMBER_FIELDS = [
  'latencyMs',
  'inputTokens',
  'outputTokens',
  'cachedTokens',
  'allowance',
  'providerCostUsd',
  'embeddingDimensions',
] as const

/** Extract the bounded projection a mirror line may carry. */
export function mirrorProjection(record: unknown): Record<string, unknown> | null {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return null
  const source = record as Record<string, unknown>
  const projected: Record<string, unknown> = { ts: new Date().toISOString() }
  for (const field of ALLOWED_STRING_FIELDS) {
    const value = source[field]
    if (value === undefined) continue
    if (typeof value !== 'string') return null
    if (value.length > 200) return null
    projected[field] = value
  }
  for (const field of ALLOWED_NUMBER_FIELDS) {
    const value = source[field]
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
    projected[field] = value
  }
  return projected
}

export interface JTelemetryMirror {
  /**
   * Append one sanitized record line; best-effort, never throws. Fire-and-
   * forget at call sites (the promise may be ignored); it is returned so a
   * test can await the write.
   */
  record(record: unknown): Promise<void>
}

/**
 * Create the opt-in JSONL mirror. Returns null when `enabled` is false so
 * callers keep the zero-overhead path branch-free.
 * @param {{ enabled: boolean, path?: string }} options
 */
export function createJTelemetryMirror(options: {
  enabled: boolean
  path?: string
}): JTelemetryMirror | null {
  if (!options.enabled) return null
  const path = options.path ?? defaultMirrorPath()
  let rotating = false
  return {
    record(record: unknown): Promise<void> {
      try {
        const projected = mirrorProjection(record)
        if (projected === null) return Promise.resolve()
        const line = `${JSON.stringify(projected)}\n`
        return (async () => {
          try {
            if (!rotating) {
              const current = await stat(path).catch(() => null)
              if (current !== null && current.size > MAX_FILE_BYTES) {
                rotating = true
                await rename(path, `${path}.1`).catch(() => {})
                rotating = false
              }
            }
            await mkdir(dirname(path), { recursive: true })
            await appendFile(path, line, 'utf8')
          } catch {
            // Best-effort mirror — never break the plugin over telemetry.
          }
        })()
      } catch {
        // Swallow: projection failures are data-shaped, never fatal.
        return Promise.resolve()
      }
    },
  }
}

export interface JTelemetryEntry {
  readonly ts?: string
  readonly point?: string
  readonly mode?: string
  readonly effect?: string
  readonly decision?: string
  readonly reason?: string
  readonly requestedModel?: string
  readonly effectiveModel?: string
  readonly recommendedDecision?: string
  readonly executedDecision?: string
  readonly outcome?: string
  readonly fallbackReason?: string
  readonly embeddingModel?: string
  readonly latencyMs?: number
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cachedTokens?: number
  readonly allowance?: number
  readonly providerCostUsd?: number
  readonly embeddingDimensions?: number
}

export interface JTelemetrySummary {
  readonly total: number
  readonly blocks: number
  readonly warns: number
  readonly shadows: number
  readonly avgLatencyMs: number | null
  readonly totalCostUsd: number | null
  readonly byGate: Readonly<Record<string, number>>
  readonly recent: readonly JTelemetryEntry[]
}

export interface ReadJTelemetrySummaryOptions {
  readonly maxLines?: number
  readonly maxBytes?: number
  readonly path?: string
}

function emptyJTelemetrySummary(): JTelemetrySummary {
  return {
    total: 0,
    blocks: 0,
    warns: 0,
    shadows: 0,
    avgLatencyMs: null,
    totalCostUsd: null,
    byGate: {},
    recent: [],
  }
}

function sanitizeTelemetryLine(parsed: unknown): JTelemetryEntry | null {
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const source = parsed as Record<string, unknown>
  const entry: Record<string, unknown> = {}
  if (typeof source.ts === 'string' && source.ts.length <= 64) {
    entry.ts = source.ts
  }
  for (const field of ALLOWED_STRING_FIELDS) {
    const value = source[field]
    if (typeof value === 'string' && value.length <= 200) {
      entry[field] = value
    }
  }
  for (const field of ALLOWED_NUMBER_FIELDS) {
    const value = source[field]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      entry[field] = value
    }
  }
  return entry as JTelemetryEntry
}

/**
 * Bounded, sanitized tail-reader for `.pantheon/logs/j-telemetry.jsonl`.
 * Missing, symlinked, or non-regular files return an empty summary.
 * Corrupt JSON lines are skipped silently.
 */
export function readJTelemetrySummary(
  workspaceDir: string,
  options: ReadJTelemetrySummaryOptions = {},
): JTelemetrySummary {
  const filePath = options.path ?? defaultMirrorPath(workspaceDir)
  const rawMaxLines = options.maxLines ?? DEFAULT_SUMMARY_MAX_LINES
  const maxLines = Math.min(Math.max(Math.floor(rawMaxLines), 1), MAX_SUMMARY_LINES)
  const rawMaxBytes = options.maxBytes ?? DEFAULT_SUMMARY_MAX_BYTES
  const maxBytes = Math.min(Math.max(Math.floor(rawMaxBytes), 1024), MAX_FILE_BYTES)

  let fileSize = 0
  try {
    const info = lstatSync(filePath)
    if (!info.isFile() || info.isSymbolicLink()) return emptyJTelemetrySummary()
    fileSize = info.size
  } catch {
    return emptyJTelemetrySummary()
  }
  if (fileSize <= 0) return emptyJTelemetrySummary()

  const readLen = Math.min(fileSize, maxBytes)
  const offset = fileSize - readLen
  let content = ''
  let fd: number | undefined
  try {
    fd = openSync(filePath, 'r')
    const buffer = Buffer.allocUnsafe(readLen)
    let totalRead = 0
    while (totalRead < readLen) {
      const n = readSync(fd, buffer, totalRead, readLen - totalRead, offset + totalRead)
      if (n === 0) break
      totalRead += n
    }
    content = buffer.subarray(0, totalRead).toString('utf8')
  } catch {
    return emptyJTelemetrySummary()
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      } catch {
        /* best-effort close */
      }
    }
  }

  let lines = content.split(/\r?\n/)
  // If we started mid-file, drop the likely truncated first line.
  if (offset > 0 && lines.length > 0) lines = lines.slice(1)
  lines = lines.filter((line) => line.trim().length > 0)
  if (lines.length > maxLines) lines = lines.slice(lines.length - maxLines)

  let total = 0
  let blocks = 0
  let warns = 0
  let shadows = 0
  let latencySum = 0
  let latencyCount = 0
  let costSum = 0
  let costCount = 0
  const byGate: Record<string, number> = {}
  const entries: JTelemetryEntry[] = []

  for (const line of lines) {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    const entry = sanitizeTelemetryLine(parsed)
    if (entry === null) continue
    total += 1
    const effect = (entry.effect ?? '').toLowerCase()
    const decision = (entry.decision ?? '').toLowerCase()
    const mode = (entry.mode ?? '').toLowerCase()
    if (effect === 'block' || effect === 'deny' || decision === 'block') blocks += 1
    if (effect === 'warn' || effect === 'ask' || mode === 'warn') warns += 1
    if (mode === 'shadow') shadows += 1
    if (typeof entry.latencyMs === 'number') {
      latencySum += entry.latencyMs
      latencyCount += 1
    }
    if (typeof entry.providerCostUsd === 'number') {
      costSum += entry.providerCostUsd
      costCount += 1
    }
    const gate = entry.point && entry.point.length > 0 ? entry.point : 'unknown'
    byGate[gate] = (byGate[gate] ?? 0) + 1
    entries.push(entry)
  }

  const recent =
    entries.length > MAX_RECENT_ENTRIES
      ? entries.slice(entries.length - MAX_RECENT_ENTRIES).reverse()
      : [...entries].reverse()

  return {
    total,
    blocks,
    warns,
    shadows,
    avgLatencyMs: latencyCount > 0 ? Math.round((latencySum / latencyCount) * 10) / 10 : null,
    totalCostUsd: costCount > 0 ? Math.round(costSum * 1_000_000) / 1_000_000 : null,
    byGate,
    recent,
  }
}
