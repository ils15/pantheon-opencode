/**
 * Typed Review Verdict Tool & Bounded Remediation Control (`review-verdict.ts`).
 *
 * Exposes `pantheon_review_verdict` for `@themis` / review roles to record
 * structured verdicts (`APPROVE`, `APPROVE_WITH_NOTES`, `BLOCK`) and emits
 * `'review:verdict'` on `getSharedBus()`.
 *
 * Resumption control modes:
 * - `'autonomous'` (default): Pantheon dispatches a bounded
 *   `ctx.session.synthetic` remediation turn when `verdict === 'BLOCK'`
 *   (hard-capped at `MAX_AUTO_REMEDIATIONS` per piece of work). When both
 *   repairs are refused, one last turn changes hands: the cause is traced and
 *   the work goes to a worker that has not touched it. A refusal after that
 *   ends in `cap_exhausted`, for the user to decide.
 * - `'external'`: an external orchestrator owns resumption; `BLOCK` records
 *   and returns the structured verdict and findings WITHOUT calling
 *   `switchAgent` or `synthetic`.
 *
 * Lifecycle states distinguish:
 * - `'verdict_recorded'`: verdict recorded; no remediation dispatch initiated
 * - `'fix_requested'`: dispatch requested; start NOT yet confirmed (`ok: true`
 *   alone does not prove a fix started)
 * - `'start_confirmed'`: remediation execution start explicitly confirmed
 * - `'dispatch_failed'`: dispatch failed; reconcile attempt before retrying
 * - `'cap_exhausted'`: autonomous remediation cap reached
 */

import { randomUUID } from 'node:crypto'
import { getSharedBus } from './bus.ts'
import { attachThemisVerdictSafe } from './strategy-store.ts'
import { resolveMemoryStoreCwd } from './tool-context.ts'
import type { PantheonToolDef, PantheonToolResult } from './tools.ts'
import { reconcileReviewVerdict } from './verdict-contract.ts'

export type ReviewVerdictValue = 'APPROVE' | 'APPROVE_WITH_NOTES' | 'BLOCK'

/** Who controls session resumption after a `BLOCK` verdict. */
export type ReviewControlMode = 'autonomous' | 'external'

/** Explicit lifecycle state separating verdict, request, confirmation, and failure. */
export type RemediationState =
  'verdict_recorded' | 'fix_requested' | 'start_confirmed' | 'dispatch_failed' | 'cap_exhausted'

export interface ReviewFinding {
  readonly severity: 'critical' | 'major' | 'minor'
  readonly file?: string
  /** 1-based line within `file`; review-lens findings carry falsifiable locations. */
  readonly line?: number
  readonly message: string
  readonly suggestion?: string
  /** Originating review-lens rule id (e.g. `security/eval`), when lens-derived. */
  readonly ruleId?: string
  /** Originating review lens (security | contract | regression | design). */
  readonly lens?: string
}

export interface ReviewSyntheticSessionDomain {
  get?: (input: { readonly sessionID: string }) => Promise<unknown>
  switchAgent?: (input: { readonly sessionID: string; readonly agent: string }) => Promise<unknown>
  synthetic?: (input: {
    readonly sessionID: string
    readonly text: string
    readonly description?: string
    readonly metadata?: Readonly<Record<string, unknown>>
    readonly resume?: boolean
  }) => Promise<unknown>
}

export interface ReviewAttemptRecord {
  readonly attemptId: string
  readonly reviewId: string
  readonly sessionID?: string
  readonly targetAgent: string
  readonly verdict: ReviewVerdictValue
  readonly summary: string
  readonly findings: readonly ReviewFinding[]
  readonly contentDigest?: string
  readonly expectedRevision?: string
  readonly reviewedRevision?: string
  readonly canApprove?: boolean
  readonly intentMismatch?: boolean
  readonly blockReason?: string
  readonly eventId?: string
  readonly stepKey?: string
  readonly controlMode: ReviewControlMode
  readonly state: RemediationState
  readonly verdictRecorded: true
  readonly fixRequested: boolean
  readonly startConfirmed: boolean
  readonly dispatchFailed: boolean
  readonly dispatchError?: string
  readonly syntheticSessionID?: string
  readonly executorId?: string
  readonly remediationAttempt: number
  /** Set on the turn that takes the work away from an agent with two refused repairs. */
  readonly handover?: true
  readonly createdAt: number
  readonly updatedAt: number
}

export interface ReviewAttemptStore {
  get(attemptId: string): ReviewAttemptRecord | undefined
  set(record: ReviewAttemptRecord): void
  getByEventId(eventId: string): ReviewAttemptRecord | undefined
  listByReview(reviewId: string): ReviewAttemptRecord[]
  listBySessionAgent(sessionID: string, targetAgent: string): ReviewAttemptRecord[]
}

export interface ReviewVerdictToolOptions {
  /**
   * Who controls resumption after a `BLOCK` verdict.
   * Defaults to `'autonomous'`. When set to `'external'`, `switchAgent` and
   * `synthetic` are never called.
   */
  readonly controlMode?: ReviewControlMode
  /** Optional injectable store for idempotency, restart recovery, and reconciliation. */
  readonly attemptStore?: ReviewAttemptStore
  /** Optional clock override for deterministic tests. */
  readonly now?: () => number
}

export interface ReviewAttemptTransitionResult {
  readonly ok: boolean
  readonly record?: ReviewAttemptRecord
  readonly replayed?: boolean
  readonly error?: string
}

export interface ReconcileAttemptResult {
  readonly ok: boolean
  readonly action: 'confirm_start' | 'safe_to_retry' | 'already_confirmed' | 'no_op'
  readonly record?: ReviewAttemptRecord
  readonly error?: string
}

/** Repairs the same agent gets before the work changes hands (lens layer must not add turns). */
export const MAX_AUTO_REMEDIATIONS = 2

/**
 * In-memory `ReviewAttemptStore` with `snapshot()` so callers can persist
 * attempt state across restarts or simulate crash recovery in tests.
 */
export function createInMemoryReviewAttemptStore(
  initialRecords: readonly ReviewAttemptRecord[] = [],
): ReviewAttemptStore & { snapshot(): ReviewAttemptRecord[] } {
  const byAttempt = new Map<string, ReviewAttemptRecord>()
  const byEvent = new Map<string, string>()

  const store = (record: ReviewAttemptRecord): void => {
    const existingForEvent = record.eventId ? byEvent.get(record.eventId) : undefined
    if (existingForEvent !== undefined && existingForEvent !== record.attemptId) {
      throw new Error(
        `eventId "${record.eventId}" is already bound to attempt "${existingForEvent}"`,
      )
    }
    byAttempt.set(record.attemptId, record)
    if (record.eventId) {
      byEvent.set(record.eventId, record.attemptId)
    }
  }

  for (const rec of initialRecords) {
    store(rec)
  }

  return {
    get: (attemptId) => byAttempt.get(attemptId),
    set: (record) => store(record),
    getByEventId: (eventId) => {
      const attemptId = byEvent.get(eventId)
      return attemptId ? byAttempt.get(attemptId) : undefined
    },
    listByReview: (reviewId) => {
      const out: ReviewAttemptRecord[] = []
      for (const rec of byAttempt.values()) {
        if (rec.reviewId === reviewId) out.push(rec)
      }
      return out
    },
    listBySessionAgent: (sessionID, targetAgent) => {
      const out: ReviewAttemptRecord[] = []
      for (const rec of byAttempt.values()) {
        if (rec.sessionID === sessionID && rec.targetAgent === targetAgent) out.push(rec)
      }
      return out
    },
    snapshot: () => Array.from(byAttempt.values()),
  }
}

/**
 * Mark an external-control `BLOCK` attempt as `fix_requested` before dispatching
 * an executor. Idempotent if the attempt is already `fix_requested` or
 * `start_confirmed`.
 */
export function requestExternalFix(
  store: ReviewAttemptStore,
  params: { readonly attemptId: string; readonly now?: number },
): ReviewAttemptTransitionResult {
  const existing = store.get(params.attemptId)
  if (!existing) {
    return { ok: false, error: `Attempt not found: ${params.attemptId}` }
  }
  if (existing.verdict !== 'BLOCK') {
    return { ok: false, record: existing, error: 'Cannot request fix for a non-BLOCK verdict' }
  }
  if (existing.state === 'fix_requested' || existing.state === 'start_confirmed') {
    return { ok: true, record: existing, replayed: true }
  }
  if (existing.state === 'dispatch_failed') {
    return {
      ok: false,
      record: existing,
      error: 'Attempt failed dispatch; reconcile before retrying',
    }
  }
  if (existing.state === 'cap_exhausted') {
    return { ok: false, record: existing, error: 'Autonomous remediation cap exhausted' }
  }
  const updated: ReviewAttemptRecord = {
    ...existing,
    state: 'fix_requested',
    fixRequested: true,
    dispatchFailed: false,
    updatedAt: params.now ?? Date.now(),
  }
  store.set(updated)
  return { ok: true, record: updated }
}

/**
 * Explicitly confirm that remediation execution has started for an attempt.
 * Enforces at most one executor per attempt.
 */
export function confirmRemediationStart(
  store: ReviewAttemptStore,
  params: { readonly attemptId: string; readonly executorId?: string; readonly now?: number },
): ReviewAttemptTransitionResult {
  const existing = store.get(params.attemptId)
  if (!existing) {
    return { ok: false, error: `Attempt not found: ${params.attemptId}` }
  }
  if (existing.state === 'start_confirmed') {
    if (params.executorId && existing.executorId && existing.executorId !== params.executorId) {
      return {
        ok: false,
        record: existing,
        error: `Attempt already started by executor ${existing.executorId}`,
      }
    }
    return { ok: true, record: existing, replayed: true }
  }
  if (existing.state === 'verdict_recorded' && existing.verdict !== 'BLOCK') {
    return { ok: false, record: existing, error: 'Cannot confirm fix start for non-BLOCK verdict' }
  }
  if (existing.state === 'cap_exhausted') {
    return { ok: false, record: existing, error: 'Autonomous remediation cap exhausted' }
  }
  const executorId = params.executorId ?? existing.executorId
  const updated: ReviewAttemptRecord = {
    ...existing,
    state: 'start_confirmed',
    fixRequested: true,
    startConfirmed: true,
    dispatchFailed: false,
    ...(executorId ? { executorId } : {}),
    updatedAt: params.now ?? Date.now(),
  }
  store.set(updated)
  return { ok: true, record: updated }
}

/**
 * Record that dispatching remediation failed. Preserves an already confirmed
 * attempt so a late failure signal never rolls back confirmed execution.
 */
export function recordDispatchFailure(
  store: ReviewAttemptStore,
  params: { readonly attemptId: string; readonly error: string; readonly now?: number },
): ReviewAttemptTransitionResult {
  const existing = store.get(params.attemptId)
  if (!existing) {
    return { ok: false, error: `Attempt not found: ${params.attemptId}` }
  }
  if (existing.state === 'start_confirmed') {
    return { ok: true, record: existing, replayed: true }
  }
  const updated: ReviewAttemptRecord = {
    ...existing,
    state: 'dispatch_failed',
    dispatchFailed: true,
    startConfirmed: false,
    dispatchError: params.error,
    updatedAt: params.now ?? Date.now(),
  }
  store.set(updated)
  return { ok: true, record: updated }
}

/**
 * Reconcile an ambiguous attempt after a restart or confirmation failure.
 * - `running` / `completed`: confirm start (never retry).
 * - `not_started` on `fix_requested` / `dispatch_failed`: return to
 *   `verdict_recorded` so a single explicit retry is allowed.
 */
export function reconcileReviewAttempt(
  store: ReviewAttemptStore,
  params: {
    readonly attemptId: string
    readonly observedState: 'running' | 'completed' | 'not_started'
    readonly executorId?: string
    readonly now?: number
  },
): ReconcileAttemptResult {
  const existing = store.get(params.attemptId)
  if (!existing) {
    return { ok: false, action: 'no_op', error: `Attempt not found: ${params.attemptId}` }
  }
  if (params.observedState === 'running' || params.observedState === 'completed') {
    if (existing.state === 'start_confirmed') {
      if (params.executorId && existing.executorId && existing.executorId !== params.executorId) {
        return {
          ok: false,
          action: 'already_confirmed',
          record: existing,
          error: `Attempt already started by executor ${existing.executorId}`,
        }
      }
      return { ok: true, action: 'already_confirmed', record: existing }
    }
    const confirmed = confirmRemediationStart(store, {
      attemptId: params.attemptId,
      ...(params.executorId ? { executorId: params.executorId } : {}),
      ...(params.now !== undefined ? { now: params.now } : {}),
    })
    return {
      ok: confirmed.ok,
      action: 'confirm_start',
      ...(confirmed.record ? { record: confirmed.record } : {}),
      ...(confirmed.error ? { error: confirmed.error } : {}),
    }
  }
  // observedState === 'not_started'
  if (existing.state === 'fix_requested' || existing.state === 'dispatch_failed') {
    const reset: ReviewAttemptRecord = {
      ...existing,
      state: 'verdict_recorded',
      fixRequested: false,
      startConfirmed: false,
      dispatchFailed: false,
      updatedAt: params.now ?? Date.now(),
    }
    store.set(reset)
    return { ok: true, action: 'safe_to_retry', record: reset }
  }
  return { ok: true, action: 'no_op', record: existing }
}

function jsonResult(payload: unknown): PantheonToolResult {
  return { output: JSON.stringify(payload) }
}

function resolveControlMode(
  optionMode: ReviewControlMode | undefined,
  context: unknown,
): ReviewControlMode {
  if (optionMode === 'external' || optionMode === 'autonomous') {
    return optionMode
  }
  const rec = (context ?? {}) as { controlMode?: unknown }
  if (rec.controlMode === 'external') return 'external'
  return 'autonomous'
}

const CAP_EXHAUSTED_NEXT_STEP =
  'No automatic repair is left. Return this to your caller as a decision for the user: ' +
  'what keeps failing, what was tried, and the options.'

function didSyntheticConfirmStart(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  return rec.started === true || rec.confirmed === true
}

function buildPayloadFromRecord(
  record: ReviewAttemptRecord,
  extra?: {
    readonly replayed?: boolean
    readonly strategy?: Record<string, unknown>
  },
): Record<string, unknown> {
  const syntheticTriggered =
    record.controlMode === 'autonomous' &&
    record.verdict === 'BLOCK' &&
    (record.state === 'fix_requested' || record.state === 'start_confirmed')
  return {
    ok: true,
    verdict: record.verdict,
    targetAgent: record.targetAgent,
    findingsCount: record.findings.length,
    findings: record.findings,
    controlMode: record.controlMode,
    remediationState: record.state,
    verdictRecorded: record.verdictRecorded,
    fixRequested: record.fixRequested,
    startConfirmed: record.startConfirmed,
    dispatchFailed: record.dispatchFailed,
    ...(record.dispatchError ? { dispatchError: record.dispatchError } : {}),
    attemptId: record.attemptId,
    reviewId: record.reviewId,
    ...(record.contentDigest ? { contentDigest: record.contentDigest } : {}),
    ...(record.expectedRevision ? { expectedRevision: record.expectedRevision } : {}),
    ...(record.reviewedRevision ? { reviewedRevision: record.reviewedRevision } : {}),
    ...(typeof record.canApprove === 'boolean' ? { canApprove: record.canApprove } : {}),
    ...(record.intentMismatch ? { intentMismatch: true } : {}),
    ...(record.blockReason ? { blockReason: record.blockReason } : {}),
    ...(record.eventId ? { eventId: record.eventId } : {}),
    syntheticTriggered,
    ...(record.syntheticSessionID ? { syntheticSessionID: record.syntheticSessionID } : {}),
    ...(record.remediationAttempt > 0
      ? { remediationAttempt: record.remediationAttempt, maxRemediations: MAX_AUTO_REMEDIATIONS }
      : {}),
    ...(record.handover ? { handover: true } : {}),
    ...(record.state === 'cap_exhausted' ? { nextStep: CAP_EXHAUSTED_NEXT_STEP } : {}),
    ...(extra?.replayed ? { replayed: true } : {}),
    ...(extra?.strategy ? { strategy: extra.strategy } : {}),
  }
}

function normalizeFindings(raw: unknown): ReviewFinding[] {
  if (!Array.isArray(raw)) return []
  const out: ReviewFinding[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const msg = typeof rec.message === 'string' ? rec.message.trim() : ''
    if (!msg) continue
    const sev =
      rec.severity === 'critical' || rec.severity === 'major' || rec.severity === 'minor'
        ? rec.severity
        : 'major'
    const line =
      typeof rec.line === 'number' && Number.isInteger(rec.line) && rec.line >= 1
        ? rec.line
        : undefined
    out.push({
      severity: sev,
      ...(typeof rec.file === 'string' && rec.file.trim() ? { file: rec.file.trim() } : {}),
      ...(line !== undefined ? { line } : {}),
      message: msg,
      ...(typeof rec.suggestion === 'string' && rec.suggestion.trim()
        ? { suggestion: rec.suggestion.trim() }
        : {}),
      ...(typeof rec.ruleId === 'string' && rec.ruleId.trim() ? { ruleId: rec.ruleId.trim() } : {}),
      ...(typeof rec.lens === 'string' && rec.lens.trim() ? { lens: rec.lens.trim() } : {}),
    })
  }
  return out
}

export function formatRemediationPrompt(params: {
  verdict: ReviewVerdictValue
  summary: string
  targetAgent: string
  findings: readonly ReviewFinding[]
}): string {
  const lines = [
    `[THEMIS REVIEW ${params.verdict} — AUTO REMEDIATION]`,
    `Target specialist: @${params.targetAgent}`,
    `Summary: ${params.summary}`,
  ]
  if (params.findings.length > 0) {
    lines.push('Findings to fix:')
    for (const f of params.findings) {
      const loc = f.file
        ? ` (${f.file}${f.line !== undefined && !f.file.endsWith(`:${f.line}`) ? `:${f.line}` : ''})`
        : ''
      const fix = f.suggestion ? ` — Fix: ${f.suggestion}` : ''
      lines.push(`- [${f.severity}]${loc} ${f.message}${fix}`)
    }
  }
  lines.push('Remediate the blocking issues above and re-run targeted verification.')
  return lines.join('\n')
}

/** Prompt of the turn that takes refused work away from the agent that wrote it. */
export function formatHandoverPrompt(params: {
  targetAgent: string
  refusals: readonly string[]
  findings: readonly ReviewFinding[]
}): string {
  const findings = params.findings.map(
    (f) =>
      `- [${f.severity}]${f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : ''} ${f.message}`,
  )
  return [
    '[THEMIS REVIEW BLOCK — CHANGE OF HANDS]',
    `@${params.targetAgent} had ${MAX_AUTO_REMEDIATIONS} repairs refused. Do not send this work back to it or to its session.`,
    '1. Find the cause first: `pantheon_step_ledger(action="spawn_ephemeral", role="tracer")` with the refusals below.',
    '2. Give the traced cause to a worker with no history here: another specialist if the cause is in its domain, otherwise a new session of the same one.',
    '3. Send the result to @themis. If it is refused again, stop and ask the user.',
    'Refused so far:',
    ...params.refusals.map((summary) => `- ${summary}`),
    ...(findings.length > 0 ? ['Open findings:', ...findings] : []),
  ].join('\n')
}

export function createReviewVerdictTool(
  sessionDomain?: ReviewSyntheticSessionDomain,
  options?: ReviewVerdictToolOptions,
): PantheonToolDef {
  // Refusals of one piece of work, counted in the session that dispatches the repair:
  // every review opens a new Themis child, so its own session id would never repeat.
  const refusals = new Map<string, string[]>()
  const handedOver = new Set<string>()
  const attemptStore = options?.attemptStore ?? createInMemoryReviewAttemptStore()
  const now = options?.now ?? (() => Date.now())

  return {
    name: 'pantheon_review_verdict',
    description:
      'Emit a structured Themis review verdict (APPROVE | APPROVE_WITH_NOTES | BLOCK) with ' +
      'typed findings. Emits a reactive PantheonBus event. In autonomous mode, dispatches ' +
      'bounded synthetic remediation when verdict is BLOCK; in external control mode, ' +
      'returns the structured verdict and findings without calling switchAgent or synthetic.',
    input: {
      type: 'object',
      additionalProperties: false,
      required: ['verdict', 'summary'],
      properties: {
        verdict: {
          type: 'string',
          enum: ['APPROVE', 'APPROVE_WITH_NOTES', 'BLOCK'],
          description: 'Final structured review verdict',
        },
        summary: { type: 'string', description: 'Concise review verdict summary' },
        targetAgent: {
          type: 'string',
          description: 'Specialist agent responsible for remediation (e.g. brontes, aphrodite)',
        },
        stepKey: { type: 'string', description: 'Optional associated step-ledger key' },
        reviewId: {
          type: 'string',
          description:
            'Optional identifier for this review pass (enables idempotency and new-review tracking)',
        },
        eventId: {
          type: 'string',
          description: 'Optional idempotency key preventing duplicate event replay',
        },
        contentDigest: {
          type: 'string',
          description: 'Optional digest of the reviewed content revision',
        },
        textVerdict: {
          type: 'string',
          description:
            'Optional textual verdict (e.g. PASS, PASS_WITH_NOTES, BLOCK, BLOCK_INTENT) reconciled against tool verdict',
        },
        hasEvidence: {
          type: 'boolean',
          description: 'Optional verification evidence flag passed to reconcileReviewVerdict',
        },
        expectedRevision: {
          type: 'string',
          description: 'Optional expected current revision identifier for stale-approval guard',
        },
        reviewedRevision: {
          type: 'string',
          description: 'Optional revision identifier that was actually reviewed',
        },
        findings: {
          type: 'array',
          description: 'Structured review findings',
          items: {
            type: 'object',
            properties: {
              severity: { type: 'string', enum: ['critical', 'major', 'minor'] },
              file: { type: 'string' },
              line: { type: 'number', description: '1-based line within file' },
              message: { type: 'string' },
              suggestion: { type: 'string' },
              ruleId: { type: 'string', description: 'Originating review-lens rule id' },
              lens: { type: 'string', description: 'Originating review lens' },
            },
          },
        },
      },
    },
    output: {},
    execute: async (input, context) => {
      const rawVerdict =
        input.verdict === 'APPROVE' ||
        input.verdict === 'APPROVE_WITH_NOTES' ||
        input.verdict === 'BLOCK'
          ? input.verdict
          : null
      const summary = typeof input.summary === 'string' ? input.summary.trim() : ''
      if (!rawVerdict) return jsonResult({ ok: false, error: 'Invalid verdict' })
      if (!summary) return jsonResult({ ok: false, error: 'summary is required' })

      const textVerdict =
        typeof input.textVerdict === 'string' && input.textVerdict.trim()
          ? input.textVerdict.trim()
          : undefined
      const expectedRevision =
        typeof input.expectedRevision === 'string' && input.expectedRevision.trim()
          ? input.expectedRevision.trim()
          : undefined
      const reviewedRevision =
        typeof input.reviewedRevision === 'string' && input.reviewedRevision.trim()
          ? input.reviewedRevision.trim()
          : undefined
      const hasEvidenceInput =
        typeof input.hasEvidence === 'boolean' ? input.hasEvidence : undefined

      // Always compute acceptance authorization via reconcileReviewVerdict so
      // omitted evidence never implies canApprove: true, and intentMismatch /
      // blockReason are preserved on the record, payload, and bus event.
      const reconciled = reconcileReviewVerdict({
        toolVerdict: rawVerdict,
        ...(textVerdict !== undefined ? { textVerdict } : {}),
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        ...(reviewedRevision !== undefined ? { reviewedRevision } : {}),
        ...(hasEvidenceInput !== undefined ? { hasEvidence: hasEvidenceInput } : {}),
      })
      const shouldEnforceReconciliation =
        textVerdict !== undefined ||
        expectedRevision !== undefined ||
        reviewedRevision !== undefined ||
        hasEvidenceInput !== undefined
      const verdict: ReviewVerdictValue = shouldEnforceReconciliation
        ? (reconciled.verdict ?? 'BLOCK')
        : rawVerdict
      const canApprove = reconciled.canApprove
      const intentMismatch = reconciled.intentMismatch
      const reconciliationBlockReason =
        shouldEnforceReconciliation || rawVerdict === 'BLOCK' ? reconciled.blockReason : undefined

      const targetAgent =
        typeof input.targetAgent === 'string' && input.targetAgent.trim()
          ? input.targetAgent.trim().replace(/^@/, '')
          : 'brontes'
      const findings = normalizeFindings(input.findings)
      const ctxRec = (context ?? {}) as { sessionID?: unknown }
      const sessionID = typeof ctxRec.sessionID === 'string' ? ctxRec.sessionID : undefined
      const stepKey =
        typeof input.stepKey === 'string' && input.stepKey.trim() ? input.stepKey.trim() : undefined
      const eventId =
        typeof input.eventId === 'string' && input.eventId.trim() ? input.eventId.trim() : undefined
      const inputReviewId =
        typeof input.reviewId === 'string' && input.reviewId.trim()
          ? input.reviewId.trim()
          : undefined
      const contentDigest =
        typeof input.contentDigest === 'string' && input.contentDigest.trim()
          ? input.contentDigest.trim()
          : undefined
      const controlMode = resolveControlMode(options?.controlMode, context)

      const isEquivalentReplay = (prior: ReviewAttemptRecord): boolean => {
        if ((prior.sessionID ?? undefined) !== (sessionID ?? undefined)) return false
        if (prior.targetAgent !== targetAgent) return false
        if (inputReviewId !== undefined && prior.reviewId !== inputReviewId) return false
        if (prior.verdict !== verdict) return false
        if (prior.summary !== summary) return false
        if ((prior.contentDigest ?? undefined) !== (contentDigest ?? undefined)) return false
        if ((prior.expectedRevision ?? undefined) !== (expectedRevision ?? undefined)) return false
        if ((prior.reviewedRevision ?? undefined) !== (reviewedRevision ?? undefined)) return false
        if ((prior.canApprove ?? undefined) !== canApprove) return false
        if (Boolean(prior.intentMismatch) !== intentMismatch) return false
        if ((prior.blockReason ?? undefined) !== (reconciliationBlockReason ?? undefined)) {
          return false
        }
        return true
      }

      // 1. Duplicate event replay — scoped to (sessionID, targetAgent, reviewId)
      //    and equivalent payload. Collisions fail closed without returning
      //    the prior record or dispatching remediation.
      if (eventId) {
        const prior = attemptStore.getByEventId(eventId)
        if (prior) {
          if (!isEquivalentReplay(prior)) {
            return jsonResult({
              ok: false,
              code: 'idempotency_collision',
              error:
                'eventId was already recorded for a different session, agent, review, or payload',
              existingReviewId: prior.reviewId,
              existingAttemptId: prior.attemptId,
            })
          }
          return jsonResult(buildPayloadFromRecord(prior, { replayed: true }))
        }
      }

      // 2. Same reviewId replay — only allowed when scope and payload match.
      if (inputReviewId) {
        const existingForReview = attemptStore.listByReview(inputReviewId)
        const latest = existingForReview[existingForReview.length - 1]
        if (latest) {
          if (!isEquivalentReplay(latest)) {
            return jsonResult({
              ok: false,
              code: 'review_id_collision',
              error:
                'reviewId was already recorded for a different session, agent, verdict, or contentDigest',
              existingReviewId: latest.reviewId,
              existingAttemptId: latest.attemptId,
            })
          }
          return jsonResult(buildPayloadFromRecord(latest, { replayed: true }))
        }
      }

      // 3. Enforce changed-content requirement when a new review follows a BLOCK
      //    in external control mode — even when reviewId is omitted (generated)
      //    and regardless of the new verdict (BLOCK, APPROVE, or APPROVE_WITH_NOTES).
      if (controlMode === 'external' && sessionID) {
        const priorBlocks = attemptStore
          .listBySessionAgent(sessionID, targetAgent)
          .filter(
            (rec) =>
              rec.verdict === 'BLOCK' &&
              (inputReviewId === undefined || rec.reviewId !== inputReviewId),
          )
        const priorMatchingBlock = priorBlocks.find((rec) =>
          contentDigest === undefined
            ? rec.contentDigest !== undefined
            : rec.contentDigest === contentDigest,
        )
        if (priorMatchingBlock) {
          return jsonResult({
            ok: false,
            code: 'unchanged_content',
            error:
              contentDigest === undefined
                ? 'A new review after a BLOCK with contentDigest must supply an updated contentDigest'
                : 'A new review after BLOCK requires changed content (contentDigest matches prior BLOCK review)',
            previousReviewId: priorMatchingBlock.reviewId,
            previousAttemptId: priorMatchingBlock.attemptId,
          })
        }
      }

      const timestamp = now()
      const nonce = randomUUID()
      const reviewId = inputReviewId ?? `review:${sessionID ?? 'anon'}:${targetAgent}:${nonce}`
      const attemptId = `${reviewId}#${nonce}`
      if (attemptStore.get(attemptId)) {
        return jsonResult({
          ok: false,
          code: 'attempt_id_collision',
          error: `attemptId "${attemptId}" already exists; refusing to overwrite prior review record`,
        })
      }

      let record: ReviewAttemptRecord = {
        attemptId,
        reviewId,
        ...(sessionID ? { sessionID } : {}),
        targetAgent,
        verdict,
        summary,
        findings,
        ...(contentDigest ? { contentDigest } : {}),
        ...(expectedRevision ? { expectedRevision } : {}),
        ...(reviewedRevision ? { reviewedRevision } : {}),
        canApprove,
        ...(intentMismatch ? { intentMismatch: true } : {}),
        ...(reconciliationBlockReason ? { blockReason: reconciliationBlockReason } : {}),
        ...(eventId ? { eventId } : {}),
        ...(stepKey ? { stepKey } : {}),
        controlMode,
        state: 'verdict_recorded',
        verdictRecorded: true,
        fixRequested: false,
        startConfirmed: false,
        dispatchFailed: false,
        remediationAttempt: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
      }
      attemptStore.set(record)

      let rootSessionID = sessionID ?? ''
      if (controlMode === 'autonomous' && sessionID && typeof sessionDomain?.get === 'function') {
        const info = (await sessionDomain.get({ sessionID }).catch(() => undefined)) as
          | { parentID?: unknown }
          | null
          | undefined
        if (typeof info?.parentID === 'string' && info.parentID.trim()) {
          rootSessionID = info.parentID.trim()
        }
      }
      const workKey = `${rootSessionID}:${stepKey ? `step:${stepKey}` : targetAgent}`

      if (verdict === 'BLOCK' && controlMode === 'autonomous' && sessionID) {
        if (typeof sessionDomain?.synthetic === 'function') {
          const prior = refusals.get(workKey) ?? []
          const prev = prior.length
          const handover = prev === MAX_AUTO_REMEDIATIONS
          if (prev > MAX_AUTO_REMEDIATIONS || (!stepKey && handedOver.has(rootSessionID))) {
            record = { ...record, state: 'cap_exhausted', updatedAt: now() }
            attemptStore.set(record)
          } else {
            const remediationAttempt = prev + 1
            const history = [...prior, summary]
            refusals.set(workKey, history)
            if (handover && !stepKey) handedOver.add(rootSessionID)
            // Persist `fix_requested` BEFORE calling synthetic so a restart
            // between decision and dispatch leaves an auditable record.
            record = {
              ...record,
              state: 'fix_requested',
              fixRequested: true,
              remediationAttempt,
              ...(handover ? { handover: true as const } : {}),
              updatedAt: now(),
            }
            attemptStore.set(record)

            const text = handover
              ? formatHandoverPrompt({ targetAgent, refusals: history, findings })
              : formatRemediationPrompt({ verdict, summary, targetAgent, findings })
            try {
              const dispatchSid = rootSessionID
              if (dispatchSid === sessionID && typeof sessionDomain.switchAgent === 'function') {
                await sessionDomain
                  .switchAgent({ sessionID: dispatchSid, agent: handover ? 'zeus' : targetAgent })
                  .catch(() => {})
              }
              const syntheticResult = await sessionDomain.synthetic({
                sessionID: dispatchSid,
                text,
                description: handover
                  ? `Themis BLOCK: change of hands from @${targetAgent}`
                  : `Themis BLOCK remediation -> @${targetAgent}`,
                metadata: { targetAgent, verdict, remediationAttempt, attemptId, reviewId },
                resume: true,
              })
              const confirmed = didSyntheticConfirmStart(syntheticResult)
              record = {
                ...record,
                state: confirmed ? 'start_confirmed' : 'fix_requested',
                startConfirmed: confirmed,
                syntheticSessionID: dispatchSid,
                updatedAt: now(),
              }
              attemptStore.set(record)
            } catch (err) {
              record = {
                ...record,
                state: 'dispatch_failed',
                dispatchFailed: true,
                startConfirmed: false,
                dispatchError: err instanceof Error ? err.message : String(err),
                updatedAt: now(),
              }
              attemptStore.set(record)
            }
          }
        }
      } else if (verdict !== 'BLOCK' && canApprove === true && sessionID) {
        refusals.delete(workKey)
        if (!stepKey) handedOver.delete(rootSessionID)
      }

      getSharedBus().emit('review:verdict', {
        verdict,
        targetAgent,
        ...(sessionID ? { sessionID } : {}),
        summary,
        findingsCount: findings.length,
        timestamp: record.updatedAt,
        controlMode: record.controlMode,
        remediationState: record.state,
        reviewId: record.reviewId,
        attemptId: record.attemptId,
        ...(record.eventId ? { eventId: record.eventId } : {}),
        ...(record.contentDigest ? { contentDigest: record.contentDigest } : {}),
        ...(record.expectedRevision ? { expectedRevision: record.expectedRevision } : {}),
        ...(record.reviewedRevision ? { reviewedRevision: record.reviewedRevision } : {}),
        ...(typeof record.canApprove === 'boolean' ? { canApprove: record.canApprove } : {}),
        ...(record.intentMismatch ? { intentMismatch: true } : {}),
        ...(record.blockReason ? { blockReason: record.blockReason } : {}),
      })

      // S4: a BLOCK is also a failed strategy. Attach it to the latest run so
      // the ladder cannot keep advertising a strategy Themis refused; a broken
      // strategy store must never fail the verdict (attachThemisVerdictSafe).
      let strategy: Record<string, unknown> | undefined
      if (verdict === 'BLOCK') {
        const attach = attachThemisVerdictSafe(resolveMemoryStoreCwd(context), {
          verdict,
          ...(stepKey ? { stepKey } : { agent: targetAgent }),
        })
        strategy = {
          attached: attach.attached,
          ...(attach.runId ? { runId: attach.runId } : {}),
          ...(attach.strategyId ? { strategyId: attach.strategyId } : {}),
          ...(attach.reason ? { reason: attach.reason } : {}),
          ...(typeof attach.forcedSuccessZero === 'boolean'
            ? { forcedSuccessZero: attach.forcedSuccessZero }
            : {}),
          ...(typeof attach.objections === 'number' ? { objections: attach.objections } : {}),
          ...(attach.status ? { status: attach.status } : {}),
          ...(typeof attach.unattributedObjectionId === 'number'
            ? { unattributedObjectionId: attach.unattributedObjectionId }
            : {}),
          ...(attach.candidates ? { candidates: attach.candidates } : {}),
          ...(attach.error ? { error: attach.error } : {}),
        }
      }

      return jsonResult(buildPayloadFromRecord(record, strategy ? { strategy } : undefined))
    },
  }
}
