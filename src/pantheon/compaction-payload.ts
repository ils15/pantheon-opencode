/**
 * Defensive parser for the V2 `session.hook('compaction')` payload (A5 / D03).
 *
 * The host hands the compaction hook an unknown event. Measured payloads carry
 * the session id either at top level (`sessionID`, 2.2.5+) or nested
 * (`session.id`, 2.1.4) and expose `messages` / `system` as the mutable text
 * channels. Unknown shapes — e.g. idle/Fold events — must be a TOTAL no-op:
 * nothing is pruned, injected, or logged as a failure.
 *
 * Every function here is pure and never throws; any getter/proxy failure
 * degrades to the safe "unknown shape" answer. An optional env-gated canary
 * (`PANTHEON_COMPACTION_CANARY=1`) records payload SHAPE only (keys, carrier
 * types, lengths) so a manual host 2.6.0 validation can re-measure the real
 * payload without ever recording values or secrets.
 *
 * @module compaction-payload
 */

export const COMPACTION_CANARY_ENV = 'PANTHEON_COMPACTION_CANARY'

export interface CompactionPayloadView {
  /** The host-owned payload object (mutations apply to this reference). */
  readonly payload: Record<string, unknown>
  /** Session id resolved from either carrier; undefined when absent. */
  readonly sessionID?: string
  /** The validated mutable messages array. */
  readonly messages: unknown[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidSystemEntry(entry: unknown): boolean {
  return typeof entry === 'string' || isRecord(entry)
}

function isValidSystemCarrier(system: unknown): boolean {
  if (typeof system === 'string') return true
  if (!Array.isArray(system)) return false
  return system.every(isValidSystemEntry)
}

/**
 * Resolve the compaction session id, accepting both measured carriers:
 * top-level `sessionID` first, then nested `session.id`. Anything else
 * (empty, non-string, non-object event, throwing getter) yields undefined.
 */
export function resolveCompactionSessionID(event: unknown): string | undefined {
  try {
    if (!isRecord(event)) return undefined
    const top = event.sessionID
    if (typeof top === 'string' && top.trim() !== '') return top
    if (!isRecord(event.session)) return undefined
    const nested = event.session.id
    if (typeof nested === 'string' && nested.trim() !== '') return nested
  } catch {
    // A proxied/exotic event must never throw into the host hook.
  }
  return undefined
}

/**
 * Recognize a known compaction payload and validate its mutable channels.
 *
 * Known shape = plain object whose `messages` is an array and whose optional
 * `system` is a string or an array of string/part entries. Everything else
 * (including `messages` absent/non-array and object `system`) returns `null`,
 * so the hook can return before touching the event.
 */
export function parseCompactionPayload(event: unknown): CompactionPayloadView | null {
  try {
    if (!isRecord(event)) return null
    const messages = event.messages
    if (!Array.isArray(messages)) return null
    const system = event.system
    if (system !== undefined && system !== null && !isValidSystemCarrier(system)) return null
    const sessionID = resolveCompactionSessionID(event)
    return {
      payload: event,
      messages,
      ...(sessionID === undefined ? {} : { sessionID }),
    }
  } catch {
    return null
  }
}

/**
 * Append text blocks to a known payload's `system` channel without ever
 * mutating an unexpected structure. Validation completes before any write; a
 * valid array is mutated in place so the host's held reference sees the blocks,
 * and a bare string is replaced on the payload (the host reads the property).
 */
export function appendCompactionSystemBlocks(payload: unknown, blocks: readonly string[]): boolean {
  try {
    if (!isRecord(payload) || blocks.length === 0) return false
    const system = payload.system
    if (typeof system === 'string') {
      payload.system = [
        { type: 'text', text: system },
        ...blocks.map((text) => ({ type: 'text', text })),
      ]
      return true
    }
    if (!Array.isArray(system)) return false
    if (Object.isFrozen(system) || !Object.isExtensible(system)) return false
    for (const entry of system) {
      if (!isValidSystemEntry(entry)) return false
    }
    for (let index = 0; index < system.length; index += 1) {
      const entry = system[index]
      if (typeof entry === 'string') system[index] = { type: 'text', text: entry }
    }
    for (const block of blocks) system.push({ type: 'text', text: block })
    return true
  } catch {
    return false
  }
}

/** Truthy env gate; `0`/`false`/`off`/`no` and empty stay disabled. */
export function compactionCanaryEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  try {
    const raw = env[COMPACTION_CANARY_ENV]
    if (typeof raw !== 'string' || raw.trim() === '') return false
    const normalized = raw.trim().toLowerCase()
    return (
      normalized !== '0' && normalized !== 'false' && normalized !== 'off' && normalized !== 'no'
    )
  } catch {
    return false
  }
}

function carrierShape(value: unknown): Record<string, unknown> {
  if (value === undefined) return { kind: 'absent' }
  if (Array.isArray(value)) return { kind: 'array', length: value.length }
  if (typeof value === 'string') return { kind: 'string', length: value.length }
  return { kind: typeof value }
}

/**
 * Serialize a payload's SHAPE only — never values. Keys are bounded and
 * truncated so a hostile payload cannot flood the log line.
 */
export function describeCompactionPayloadForCanary(event: unknown): string {
  try {
    const eventType = Array.isArray(event) ? 'array' : event === null ? 'null' : typeof event
    if (!isRecord(event)) return JSON.stringify({ eventType })
    let keys: string[] = []
    try {
      keys = Object.keys(event)
        .slice(0, 50)
        .map((key) => key.slice(0, 80))
        .sort()
    } catch {
      keys = []
    }
    const nested = event.session
    const summary = {
      eventType,
      keys,
      sessionIDType: event.sessionID === undefined ? 'absent' : typeof event.sessionID,
      nestedSessionIDType:
        isRecord(nested) && nested.id !== undefined ? typeof nested.id : 'absent',
      messages: carrierShape(event.messages),
      system: carrierShape(event.system),
    }
    return JSON.stringify(summary)
  } catch {
    return JSON.stringify({ eventType: 'unreadable' })
  }
}
