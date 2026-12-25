/**
 * Structured approvals over the OpenCode 2.6 `session.form` API
 * (deepwork `opencode-v26-alignment`, B1; decision D01).
 *
 * Policy: feature-detect + fallback. The host form contract is NOT verified
 * offline, so this module:
 *   - probes `ctx.session.form` through `hasForm` and never assumes presence;
 *   - returns a `fallthrough` result on any missing API, unsupported shape or
 *     error (never throws), so the caller keeps the existing `question`
 *     handoff untouched;
 *   - normalizes answers defensively — only an explicit affirmative token on
 *     the decision field approves, and malformed/unknown answers never
 *     auto-approve;
 *   - bounds every wait with a timeout + poll interval and honours an
 *     optional AbortSignal; timed-out/aborted forms are cancelled best-effort.
 *
 * @module approval-form
 */

import { type HostFormField, hasForm } from './host-capabilities.ts'
import { type UserLanguage, userLanguage } from './user-language.ts'

/** Field key the approval question is asked under inside the form. */
export const APPROVAL_FORM_DECISION_KEY = 'decision'

/**
 * Default bounded wait for a human form answer (5 minutes). After it the caller
 * asks in the conversation, which has no limit.
 */
export const APPROVAL_FORM_DEFAULT_TIMEOUT_MS = 300_000

/** Default polling cadence while a form is pending. */
export const APPROVAL_FORM_DEFAULT_POLL_INTERVAL_MS = 200

const NON_INTERACTIVE_TRUTHY_TOKENS = new Set(['1', 'true', 'deny', 'fail-closed'])

/**
 * Return true when `PANTHEON_NON_INTERACTIVE` is set to a truthy fail-closed
 * token (`1`, `true`, `deny`, `fail-closed`, case-insensitive).
 */
export function isNonInteractiveApprovalMode(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env.PANTHEON_NON_INTERACTIVE
  if (typeof raw !== 'string') return false
  return NON_INTERACTIVE_TRUTHY_TOKENS.has(raw.trim().toLowerCase())
}

/**
 * Deterministic structured error message for approvals blocked in
 * non-interactive / headless mode.
 */
export function formatNonInteractiveApprovalError(marker: string): string {
  const safeMarker = marker.trim() !== '' ? marker.trim() : 'approval-required'
  return (
    `[non-interactive] approval required for ${safeMarker} ` +
    `(set PANTHEON_NON_INTERACTIVE=0 or run interactively to approve)`
  )
}

/** Mirrors the affirmative vocabulary used by the `question` approval minter. */
const APPROVE_TOKENS = new Set(['approve', 'approved', 'yes', 'y', 'sim', 'aprovar', 'aprovado'])
const DENY_TOKENS = new Set([
  'deny',
  'denied',
  'no',
  'n',
  'reject',
  'rejected',
  'não',
  'nao',
  'negar',
  'recusar',
  'recusado',
])

export type ApprovalFormKind = 'j1' | 'guardrail'

export interface ApprovalFormRequest {
  readonly sessionID: string
  readonly actionHash: string
  readonly kind: ApprovalFormKind
  readonly marker: string
  readonly title?: string
  readonly description?: string
  readonly tool?: string
  readonly timeoutMs?: number
  readonly pollIntervalMs?: number
  readonly signal?: AbortSignal
  readonly language?: UserLanguage
}

export type ApprovalFormDecisionKind =
  'approved' | 'denied' | 'cancelled' | 'timeout' | 'unrecognized'

/** No usable host form API (or an error while using it): caller falls through. */
export interface ApprovalFormUnavailable {
  readonly available: false
  readonly fallthrough: true
  readonly decision: 'unavailable'
  readonly reason: string
}

/** A form round-trip produced a normalized (non-fallthrough) decision. */
export interface ApprovalFormDecided {
  readonly available: true
  readonly fallthrough: false
  readonly decision: ApprovalFormDecisionKind
  readonly formID?: string
  /** Normalized choice token for `approved`/`denied` decisions. */
  readonly choice?: string
  readonly reason?: string
}

export type ApprovalFormResult = ApprovalFormUnavailable | ApprovalFormDecided

/** Only an explicit affirmative normalized decision approves. */
export function isApprovedFormDecision(result: ApprovalFormResult): boolean {
  return result.available && result.fallthrough === false && result.decision === 'approved'
}

type FormFn = (this: unknown, input: unknown) => unknown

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

function readFn(record: Record<string, unknown>, key: string): FormFn | undefined {
  const value = safeGet(record, key)
  return typeof value === 'function' ? (value as FormFn) : undefined
}

function unavailable(reason: string): ApprovalFormUnavailable {
  return { available: false, fallthrough: true, decision: 'unavailable', reason }
}

function decided(
  decision: ApprovalFormDecisionKind,
  formID: string | undefined,
  extra: { readonly choice?: string; readonly reason?: string } = {},
): ApprovalFormDecided {
  return {
    available: true,
    fallthrough: false,
    decision,
    ...(formID !== undefined ? { formID } : {}),
    ...(extra.choice !== undefined ? { choice: extra.choice } : {}),
    ...(extra.reason !== undefined ? { reason: extra.reason } : {}),
  }
}

function resolveFormRecord(ctx: unknown): Record<string, unknown> | undefined {
  try {
    if (!hasForm(ctx)) return undefined
    const root = isRecord(ctx) ? ctx : undefined
    const session = root === undefined ? undefined : safeGet(root, 'session')
    if (!isRecord(session)) return undefined
    const form = safeGet(session, 'form')
    return isRecord(form) ? form : undefined
  } catch {
    return undefined
  }
}

function duration(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback
  return Math.max(1, Math.floor(value))
}

function isAborted(signal: AbortSignal | undefined): boolean {
  try {
    return signal !== undefined && signal.aborted === true
  } catch {
    return false
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener?.('abort', finish)
      resolve()
    }
    timer = setTimeout(finish, ms)
    try {
      signal?.addEventListener?.('abort', finish, { once: true })
    } catch {
      /* abort hook optional */
    }
  })
}

function extractState(detail: Record<string, unknown>): Record<string, unknown> | undefined {
  const nested = safeGet(detail, 'state')
  if (isRecord(nested)) return nested
  if (typeof safeGet(detail, 'status') === 'string') return detail
  return undefined
}

function normalizeAnswer(state: Record<string, unknown>, formID: string): ApprovalFormDecided {
  const rawAnswer = safeGet(state, 'answer')
  if (!isRecord(rawAnswer)) return decided('unrecognized', formID, { reason: 'answer-missing' })
  const value = safeGet(rawAnswer, APPROVAL_FORM_DECISION_KEY)
  if (typeof value !== 'string')
    return decided('unrecognized', formID, { reason: 'answer-invalid' })
  const token = value.trim().toLowerCase()
  if (APPROVE_TOKENS.has(token)) {
    return decided('approved', formID, { choice: token, reason: 'answer-affirmative' })
  }
  if (DENY_TOKENS.has(token)) {
    return decided('denied', formID, { choice: token, reason: 'answer-negative' })
  }
  return decided('unrecognized', formID, { reason: 'answer-unknown' })
}

/**
 * Ask for explicit approval through `ctx.session.form` when the host exposes
 * it. Never throws: unavailable/malformed/throwing APIs yield a `fallthrough`
 * result so the caller keeps the existing `question` tool handoff.
 */
export async function requestApprovalViaForm(
  ctx: unknown,
  request: ApprovalFormRequest,
): Promise<ApprovalFormResult> {
  let form: Record<string, unknown> | undefined
  let cancelFn: FormFn | undefined
  let formID: string | undefined

  const bestEffortCancel = async (): Promise<void> => {
    if (form === undefined || cancelFn === undefined || formID === undefined) return
    try {
      await cancelFn.call(form, {
        sessionID: request.sessionID,
        formID,
        message: 'Pantheon approval request abandoned',
      })
    } catch {
      /* cleanup is best-effort */
    }
  }

  try {
    if (isNonInteractiveApprovalMode()) {
      return decided('denied', undefined, { reason: 'non-interactive' })
    }
    if (typeof request.sessionID !== 'string' || request.sessionID === '') {
      return unavailable('invalid-request')
    }
    if (typeof request.actionHash !== 'string' || request.actionHash === '') {
      return unavailable('invalid-request')
    }
    form = resolveFormRecord(ctx)
    if (form === undefined) return unavailable('form-api-unavailable')

    const createFn = readFn(form, 'create')
    const readFnResolved = readFn(form, 'get') ?? readFn(form, 'read')
    cancelFn = readFn(form, 'cancel')
    if (createFn === undefined || readFnResolved === undefined || cancelFn === undefined) {
      return unavailable('form-api-incomplete')
    }

    if (isAborted(request.signal)) return decided('cancelled', undefined, { reason: 'aborted' })

    const portuguese = (request.language ?? userLanguage()) === 'pt-BR'
    const title = request.title ?? (portuguese ? 'Autorizar esta chamada?' : 'Allow this call?')
    const description =
      request.description ??
      `${portuguese ? 'Autoriza a chamada protegida' : 'Approve the protected call'} ${request.tool === undefined ? request.marker : `${request.tool} (${request.marker})`}?`
    const fields: HostFormField[] = [
      {
        key: APPROVAL_FORM_DECISION_KEY,
        title,
        description,
        // The host has no `select`: a choice is a string field with options.
        type: 'string',
        required: true,
        custom: false,
        options: [
          { value: 'approve', label: portuguese ? 'Autorizar esta vez' : 'Allow this once' },
          { value: 'deny', label: portuguese ? 'Negar' : 'Deny' },
        ],
      },
    ]
    const metadata: Record<string, unknown> = {
      approvalKind: request.kind,
      actionHash: request.actionHash,
      marker: request.marker,
    }
    if (request.tool !== undefined) metadata.tool = request.tool

    const created = (await createFn.call(form, {
      sessionID: request.sessionID,
      title,
      metadata,
      fields,
    })) as unknown
    if (!isRecord(created)) return unavailable('form-create-invalid')
    const createdId = safeGet(created, 'id')
    if (typeof createdId !== 'string' || createdId.trim() === '') {
      return unavailable('form-create-invalid')
    }
    formID = createdId.trim()

    const timeoutMs = duration(request.timeoutMs, APPROVAL_FORM_DEFAULT_TIMEOUT_MS)
    const pollMs = duration(request.pollIntervalMs, APPROVAL_FORM_DEFAULT_POLL_INTERVAL_MS)
    const deadline = Date.now() + timeoutMs

    for (;;) {
      if (isAborted(request.signal)) {
        await bestEffortCancel()
        return decided('cancelled', formID, { reason: 'aborted' })
      }
      const detail = (await readFnResolved.call(form, {
        sessionID: request.sessionID,
        formID,
      })) as unknown
      if (!isRecord(detail)) {
        await bestEffortCancel()
        return unavailable('form-read-invalid')
      }
      const state = extractState(detail)
      if (state === undefined) {
        await bestEffortCancel()
        return unavailable('form-state-missing')
      }
      const statusRaw = safeGet(state, 'status')
      if (typeof statusRaw !== 'string' || statusRaw.trim() === '') {
        await bestEffortCancel()
        return unavailable('form-status-invalid')
      }
      const status = statusRaw.trim().toLowerCase()
      if (status === 'answered') {
        return normalizeAnswer(state, formID)
      }
      if (status === 'cancelled' || status === 'canceled') {
        return decided('cancelled', formID, { reason: 'form-cancelled' })
      }
      if (status !== 'pending') {
        return decided('unrecognized', formID, { reason: 'form-status-unknown' })
      }
      const remainingMs = deadline - Date.now()
      if (remainingMs <= 0) {
        await bestEffortCancel()
        return decided('timeout', formID, { reason: 'timeout' })
      }
      await sleep(Math.min(pollMs, remainingMs), request.signal)
    }
  } catch {
    await bestEffortCancel()
    return unavailable('form-error')
  }
}
