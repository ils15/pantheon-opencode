/**
 * OpenCode 2.6 native hook/action bridges (deepwork `opencode-v26-alignment`, B5;
 * decision D01: feature-detect + fallback).
 *
 * Host contract, verified against the published `@opencode/schema@2.6.0` and
 * `@opencode/plugin@2.6.0` declarations:
 * - `tool.call(name, input)` is declared on `Tool.Context` — the TOOL EXECUTION
 *   context passed as the second argument of a registered tool's
 *   `execute(input, context)`. It is NOT on the plugin setup `ctx.tool`
 *   (`ToolDomain` = `transform`/`reload`/`list`/`hook`) and NOT on the
 *   `execute.before`/`execute.after` hook event payloads. Callers that hold an
 *   execution context can route native `question`/`read` calls through it
 *   (the host applies the same input checks, hooks and permission rules as a
 *   model-made call). When the context is absent, legacy, partial or the call
 *   fails, the caller keeps its existing direct fallback unchanged.
 * - `session.interrupt({ sessionID })` is wired by the 2.6 session domain.
 *   `session.abort` remains the legacy stop path; interrupt is tried first and
 *   a throwing/rejecting interrupt degrades to abort without bubbling.
 *
 * Nothing here throws to its caller: hostile getters, sync throws and rejected
 * promises are all contained and reported as structured outcomes.
 *
 * @module host-native-actions
 */

import { hasToolCall } from './host-capabilities.ts'

/** Native host tool names routed through `context.tool.call`. */
export const NATIVE_QUESTION_TOOL = 'question'
export const NATIVE_READ_TOOL = 'read'

export type HostToolCallUnavailableReason = 'tool-call-unavailable' | 'invalid-tool-name'

/** Result of attempting a `context.tool.call(name, input)` route. */
export type HostToolCallOutcome =
  | {
      readonly routed: true
      readonly ok: true
      readonly result: unknown
    }
  | {
      readonly routed: true
      readonly ok: false
      readonly error: string
    }
  | {
      readonly routed: false
      readonly ok: false
      readonly reason: HostToolCallUnavailableReason
    }

function isRecord(value: unknown): value is Record<string, unknown> {
  try {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  } catch {
    return false
  }
}

function safeGet(record: Record<string, unknown>, key: string): unknown {
  try {
    return record[key]
  } catch {
    return undefined
  }
}

function errorMessage(error: unknown): string {
  try {
    if (error instanceof Error) return error.message.slice(0, 500)
    const text = String(error)
    return text.length > 0 ? text.slice(0, 500) : 'tool-call-failed'
  } catch {
    return 'tool-call-failed'
  }
}

/**
 * Route `name(input)` through the tool execution context's `context.tool.call`
 * when the host exposes it. Never throws; failures are reported as
 * `{ routed: true, ok: false }` so the caller can use its existing fallback.
 */
export async function callHostToolThroughContext(
  context: unknown,
  name: string,
  input: unknown,
): Promise<HostToolCallOutcome> {
  if (typeof name !== 'string' || name.trim() === '') {
    return { routed: false, ok: false, reason: 'invalid-tool-name' }
  }
  if (!hasToolCall(context)) {
    return { routed: false, ok: false, reason: 'tool-call-unavailable' }
  }
  try {
    if (!isRecord(context)) {
      return { routed: false, ok: false, reason: 'tool-call-unavailable' }
    }
    const tool = safeGet(context, 'tool')
    if (!isRecord(tool)) {
      return { routed: false, ok: false, reason: 'tool-call-unavailable' }
    }
    const call = safeGet(tool, 'call')
    if (typeof call !== 'function') {
      return { routed: false, ok: false, reason: 'tool-call-unavailable' }
    }
    const result = await (call as (this: unknown, name: string, input: unknown) => unknown).call(
      tool,
      name,
      input,
    )
    return { routed: true, ok: true, result }
  } catch (error) {
    return { routed: true, ok: false, error: errorMessage(error) }
  }
}

export interface NativeQuestionRequest {
  /** Approval marker the existing `execute.after` minter recognizes in the answer. */
  readonly marker: string
  readonly question: string
  readonly header?: string
  readonly approveLabel?: string
  readonly denyLabel?: string
}

/**
 * Ask a native `question` through a tool execution context. The payload mirrors
 * the 2.6 `Question.Prompt` schema (`questions: [{ question, header, options }]`)
 * and embeds the approval marker in the question text so the existing
 * `execute.after` minter can observe the host-validated answer.
 */
export async function askQuestionThroughToolCall(
  context: unknown,
  request: NativeQuestionRequest,
): Promise<HostToolCallOutcome> {
  const marker = typeof request.marker === 'string' ? request.marker.trim() : ''
  const text = typeof request.question === 'string' ? request.question : ''
  const payload = {
    questions: [
      {
        question: marker !== '' ? `${text} (${marker})` : text,
        header: request.header ?? 'Pantheon approval',
        options: [
          {
            label: request.approveLabel ?? 'Approve',
            description: marker !== '' ? `Approve ${marker}` : 'Approve this call',
          },
          {
            label: request.denyLabel ?? 'Deny',
            description: marker !== '' ? `Deny ${marker}` : 'Deny this call',
          },
        ],
      },
    ],
  }
  return callHostToolThroughContext(context, NATIVE_QUESTION_TOOL, payload)
}

/** Route a native `read` call through a tool execution context when available. */
export async function readFileThroughToolCall(
  context: unknown,
  input: Record<string, unknown>,
): Promise<HostToolCallOutcome> {
  return callHostToolThroughContext(context, NATIVE_READ_TOOL, input)
}

export interface HostToolFallbackOutcome<T> {
  readonly source: 'tool.call' | 'fallback'
  readonly value: T
  /** Present when the tool.call route was attempted and failed before falling back. */
  readonly error?: string
}

/**
 * Use `context.tool.call(name, input)` when available and successful; otherwise
 * run the caller's existing direct fallback unchanged. The fallback's own
 * errors propagate exactly as before.
 */
export async function callHostToolWithFallback<T>(
  context: unknown,
  name: string,
  input: unknown,
  fallback: () => Promise<T> | T,
): Promise<HostToolFallbackOutcome<T>> {
  const outcome = await callHostToolThroughContext(context, name, input)
  if (outcome.routed && outcome.ok) {
    return { source: 'tool.call', value: outcome.result as T }
  }
  const value = await fallback()
  return {
    source: 'fallback',
    value,
    ...(outcome.routed && !outcome.ok ? { error: outcome.error } : {}),
  }
}

// ─── session.interrupt / abort fallback ─────────────────────────────────

/** Structural subset of the host session domain used to stop a runaway session. */
export interface SessionControlDomainLike {
  readonly interrupt?: (input: { readonly sessionID: string }) => unknown
  readonly abort?: (input: { readonly sessionID: string }) => unknown
}

export interface SessionStopOutcome {
  readonly method: 'interrupt' | 'abort' | 'none'
  /** Present when interrupt was present but threw/rejected before abort. */
  readonly interruptError?: string
  /** Present when abort was present but threw/rejected. */
  readonly abortError?: string
}

/**
 * Stop a session/sub-session: prefer `session.interrupt` (2.6+), fall back to
 * `session.abort` on legacy hosts, and degrade to abort when interrupt rejects.
 * Never throws; errors are reported in the structured outcome.
 */
export async function interruptOrAbortSession(
  domain: unknown,
  sessionID: string,
): Promise<SessionStopOutcome> {
  if (typeof sessionID !== 'string' || sessionID.trim() === '') {
    return { method: 'none' }
  }
  if (!isRecord(domain)) return { method: 'none' }

  let interruptError: string | undefined
  const interrupt = safeGet(domain, 'interrupt')
  if (typeof interrupt === 'function') {
    try {
      await (interrupt as (this: unknown, input: { sessionID: string }) => unknown).call(domain, {
        sessionID,
      })
      return { method: 'interrupt' }
    } catch (error) {
      interruptError = errorMessage(error)
    }
  }

  const abort = safeGet(domain, 'abort')
  if (typeof abort === 'function') {
    try {
      await (abort as (this: unknown, input: { sessionID: string }) => unknown).call(domain, {
        sessionID,
      })
      return {
        method: 'abort',
        ...(interruptError !== undefined ? { interruptError } : {}),
      }
    } catch (error) {
      return {
        method: 'none',
        ...(interruptError !== undefined ? { interruptError } : {}),
        abortError: errorMessage(error),
      }
    }
  }

  return {
    method: 'none',
    ...(interruptError !== undefined ? { interruptError } : {}),
  }
}
