/**
 * The explicit V2 tool surface for native Decisions, whichever model answers.
 *
 * This is the one production call site for the native Decisions scaffold. The
 * surface is an explicit tool invocation, which resolves the hook path's
 * correlation problem by construction: the model calls the tool during its own
 * turn, so there is no queued/steer ambiguity to prove. Egress still passes the
 * full gate chain before the host's `experimental.generate.decisions` is ever
 * invoked — user-level config (`enabled`, `egress_consent`), exactly one
 * cap-valid native candidate from the budget ledger, the host permission
 * kill-switch on the `decision.egress` action, and the bounded request
 * preparer. Transport is the host's own provider layer: this module never
 * touches fetch, endpoints, or credentials.
 *
 * Settlement: reserve before the call and reconcile from the host-reported cost
 * after it. A call the provider refused cost nothing, so its reservation is
 * released. One that may have been charged (no answer in time, an answer nobody
 * can read) stays held for the period. A failed call is a refusal, never a retry.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DECISION_PROVIDER_BUDGET_MAPPING,
  readUserDecisionRouterConfig,
} from '../../scripts/install/decision-router-config.mjs'
import { readDecisionCapFacts } from './decision-budget.ts'
import {
  checkJevEnvelope,
  consumeJevDecisionResult,
  isJevDecisionPreset,
  JEV_DECISION_MAX_CHOICES,
  JEV_EXPLICIT_ENVELOPE_KEYS,
  JEV_PRESET_ENVELOPE_KEYS,
  type JevDecisionPreparation,
  type JevHostAgent,
  type JevHostSkill,
  type JevSkillCandidateSource,
  type NativeJevRouteFailure,
  type NativeJevRouteSelection,
  prepareJevDecisionRequest,
  prepareJevPresetRequest,
  resolveNativeJevRoute,
} from './jev-decisions.ts'
import { normalizeJevInput } from './jev-input.ts'
import {
  buildJevReviewRequest,
  evaluateQualityScoreDecision,
  type QualityScoreEvaluation,
  qualityVerdict,
  REVIEW_ENVELOPE_KEYS,
} from './jev-quality-score.ts'
import {
  buildJevOrderRequest,
  buildJevRankRequest,
  buildJevVerifyRequest,
  consumeJevOrderResult,
  consumeJevRankResult,
  consumeJevVerifyResult,
  ORDER_ENVELOPE_KEYS,
  RANK_ENVELOPE_KEYS,
  VERIFY_ENVELOPE_KEYS,
} from './jev-rank-verify.ts'
import {
  type BudgetProvider,
  type LocalDecisionBudgetLedger,
  openLocalDecisionBudgetLedger,
  type ReservationResult,
  resolveLocalDecisionBudgetDbPath,
} from './local-decision-budget.ts'
import {
  assertDecisionEgressPermission,
  buildDecisionEgressRequest,
} from './local-decision-egress-gate.ts'
import { verifyNativeUsageForReservation } from './local-decision-usage-evidence.internal.ts'
import type { NativeDecisionRequest, ResolvedNativeDecisionRoute } from './native-decisions.ts'
import { scanInstalledSkills } from './skill-search-tool.ts'
import type { V2ToolDef } from './tools.ts'

export interface V2JevDecisionRuntime {
  /**
   * Raw host model catalog (`ctx.model.list`); still wired, but the route no
   * longer consults it — field evidence (2.2.5): decision models are not chat
   * models and never appear in the catalog. Removed with the 2.0 runtime
   * reshaping.
   */
  readonly listModels: () => Promise<unknown>
  /** The host's native Decisions API (`ctx.experimental.generate.decisions`). */
  readonly decide: (request: NativeDecisionRequest) => Promise<unknown>
  /**
   * Allowlisted specialist callers for explicit-questions mode (parsed from
   * `PANTHEON_JEV_SPECIALIST_CALLERS` by the plugin wiring). Empty/absent =
   * Zeus only. Preset and v3.1 modes (skills, delegation, review, rank,
   * verify) stay Zeus-only regardless.
   */
  readonly specialistCallers?: readonly string[]
  /**
   * Raw host skill registry (`ctx.skill.list()`); optional. Its entries extend
   * the skills preset so installed Agent Skills become decidable.
   */
  readonly listSkills?: () => Promise<unknown>
  /**
   * Project/forged agent registry; optional. Absent → the filesystem fallback
   * scans `<cwd>/.opencode/agents/*.md` frontmatter. Extends `delegation`.
   */
  readonly listAgents?: () => Promise<unknown>
  /** Host permission kill-switch (`ctx.permission.assert`), when present. */
  readonly permissionAssert?: (input: Record<string, unknown>) => Promise<unknown>
  /** Keeps a trace of each answer, for the cockpit. */
  readonly record?: (trace: JevTrace) => void
}

/** One answered call, as the cockpit lists it. The question's text stays out. */
export interface JevTrace {
  readonly sessionID: string
  /** What asked: `question`, a mode of the tool, or `review check`. */
  readonly label: string
  readonly provider: string
  readonly model: string
  readonly request: NativeDecisionRequest
  /** The answers in a few words, such as `needs_review 90%`. */
  readonly answers: string
}

function describeAnswers(response: unknown, request: NativeDecisionRequest): string {
  const said = consumeJevDecisionResult(response, request).answers.map((answer) =>
    answer.type === 'predicate'
      ? `${answer.name} ${Math.round((answer.probability ?? 0) * 100)}%`
      : `${answer.name} ${answer.choice ?? answer.score ?? answer.type}`,
  )
  return said.join(', ').slice(0, 200) || 'no answer'
}

let onCache: { at: number; on: boolean } | undefined

/** Whether the user turned decisions on. Read from disk at most every few seconds. */
export function decisionsAreOn(now = Date.now()): boolean {
  if (onCache === undefined || now - onCache.at > 5_000 || now < onCache.at) {
    let on = false
    try {
      const { enabled, egress_consent, selection } = readUserDecisionRouterConfig()
      on = enabled && egress_consent && selection.mode !== 'local'
    } catch {
      // Unreadable settings: the tool says why when it is asked.
    }
    onCache = { at: now, on }
  }
  return onCache.on
}

/** Logical permission resource: no endpoint URL exists on the native route. */
export function nativeJevPermissionResource(providerID: string, id: string): string {
  return `pantheon-native-decisions://${providerID}/${id}`
}

export const SPECIALIST_CALLERS_FLAG_ENV = 'PANTHEON_JEV_SPECIALIST_CALLERS'

/**
 * Parse the caller allowlist from the flag's CSV value. Unset/empty = Zeus
 * only (the default). Preset and v3.1 modes (skills, delegation, review,
 * rank, verify) stay Zeus-only regardless of the flag: owner/skill selection,
 * result scoring, candidate ranking and claim verification are orchestration
 * decisions; specialists may ask bounded typed questions mid-task, nothing
 * else. Lives in the plugin wiring (which owns flag reads); this module
 * receives the parsed list via the runtime.
 */
export function specialistCallerAllowlist(flagValue: string | undefined): readonly string[] {
  const raw = String(flagValue ?? '').trim()
  if (!raw) return []
  const parsed = raw
    .split(',')
    .map((name) => name.trim())
    .filter((name) => /^[a-z][a-z0-9-]{0,31}$/.test(name))
  return [...new Set(parsed)]
}

export type JevDecisionRunFailure =
  | 'CALLER_NOT_ALLOWED'
  | 'REVIEW_INPUT_INVALID'
  | 'CRITERIA_INVALID'
  | 'RANK_INPUT_INVALID'
  | 'CANDIDATE_INVALID'
  | 'ORDER_INPUT_INVALID'
  | 'ORDER_CANDIDATE_INVALID'
  | 'VERIFY_INPUT_INVALID'
  | 'CLAIM_INVALID'
  | 'CONTEXT_UNAVAILABLE'
  | 'CONFIG_UNAVAILABLE'
  | 'DISABLED'
  | 'CONSENT_MISSING'
  | 'CAP_OR_PERIOD_DENIED'
  | NativeJevRouteFailure
  | 'PERMISSION_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'STATE_INVALID'
  | 'QUESTIONS_INVALID'
  | 'PRESET_INVALID'
  | 'RESERVATION_DENIED'
  | 'DECISION_CALL_FAILED'
  | 'USAGE_EVIDENCE_UNAVAILABLE'
  | 'USAGE_UNRECONCILED'

interface JevToolContext {
  sessionID?: unknown
  messageID?: unknown
  agent?: unknown
}

const OFF_HINT =
  'Decisions are off, so go on without them. The user can turn them on in /pantheon-settings, Decisions tab.'
const QUESTION_HINT =
  'Example: { state: "what the change does", questions: [{ type: "predicate", name: "needs_review", ' +
  'instructions: "Does this change need a second look?" }] }. For type "choice" add ' +
  'choices: ["a", "b"]; for "score" add levels: ["low", "high"].'
const CANDIDATE_HINT =
  'Example: { mode: "rank", state: "the task", candidates: [{ id: "a", description: "..." }, ' +
  '{ id: "b", description: "..." }] }. Unique ids, no secrets, one line of up to 500 characters each.'
const CLAIM_HINT =
  'Example: { mode: "verify", state: "the evidence", claims: ["the test covers empty input"] }. ' +
  'Up to 4 claims, no secrets, one line of up to 200 characters each.'

/** What to do about a refusal. A model that only reads a code tries again blindly. */
const REFUSAL_HINTS: Partial<Record<JevDecisionRunFailure, string>> = {
  DISABLED: OFF_HINT,
  CONSENT_MISSING: OFF_HINT,
  CONFIG_UNAVAILABLE:
    'The settings of the decision assistant could not be read, so go on without it. ' +
    'To see why: node <pantheon-opencode>/scripts/decision-router.mjs doctor',
  PERMISSION_DENIED: 'The user did not allow this question to be sent. Go on without it.',
  PERMISSION_UNAVAILABLE:
    'OpenCode did not offer a way to ask the user first. Go on without decisions.',
  NO_ELIGIBLE_CANDIDATE:
    'No decision model is chosen. The user can pick one in /pantheon-settings, Decisions tab.',
  STATE_INVALID:
    '`state` is a text of 1 to 12,000 characters that says what the question is about.',
  QUESTIONS_INVALID: QUESTION_HINT,
  PRESET_INVALID:
    'Modes: skills, delegation, review, rank, order, verify. For your own question leave `mode` out. ' +
    QUESTION_HINT,
  REVIEW_INPUT_INVALID:
    'Mode "review" takes delegateId, resultSummaryKind ("ok", "empty" or "error"), resultMetrics ' +
    '{ outputChars, taskDurationMs } and criteria. To judge a text, use "verify" with the text in `state`.',
  RESERVATION_DENIED: 'The spending limit does not allow this question. Go on without it.',
  RANK_INPUT_INVALID: CANDIDATE_HINT,
  CANDIDATE_INVALID: CANDIDATE_HINT,
  ORDER_INPUT_INVALID: `${CANDIDATE_HINT} Mode "order" takes 2 to 4.`,
  ORDER_CANDIDATE_INVALID: `${CANDIDATE_HINT} Mode "order" takes 2 to 4.`,
  VERIFY_INPUT_INVALID: CLAIM_HINT,
  CLAIM_INVALID: CLAIM_HINT,
  CRITERIA_INVALID:
    '`criteria` is a list of 1 to 4 lines of up to 120 characters, without secrets.',
  DECISION_CALL_FAILED: 'Decide this one yourself; asking again now would fail the same way.',
  USAGE_UNRECONCILED: 'The answer could not be read. Decide this one yourself.',
}

function refusal(reasonCode: JevDecisionRunFailure, detail?: string): string {
  const hint = REFUSAL_HINTS[reasonCode]
  return JSON.stringify({
    advisory: false,
    effect: 'none',
    reasonCode,
    ...(detail === undefined ? {} : { detail }),
    ...(hint === undefined ? {} : { hint }),
  })
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

// ─── Shared gate chain ───────────────────────────────────────────────────

/**
 * Every gate-chain failure the shared runner can produce. It is
 * {@link JevDecisionRunFailure} minus the tool-surface properties:
 * `CALLER_NOT_ALLOWED` (the caller check) and the input validation of the
 * prebuilt-request modes — the review mode (`REVIEW_INPUT_INVALID` /
 * `CRITERIA_INVALID`) and the v3.1 rank and verify modes
 * (`RANK_INPUT_INVALID` / `CANDIDATE_INVALID` / `VERIFY_INPUT_INVALID` /
 * `CLAIM_INVALID`). All of these are properties of the explicit tool surface,
 * whose input the caller supplies directly, not of the gate chain.
 */
export type GatedNativeJevFailure = Exclude<
  JevDecisionRunFailure,
  | 'CALLER_NOT_ALLOWED'
  | 'REVIEW_INPUT_INVALID'
  | 'CRITERIA_INVALID'
  | 'RANK_INPUT_INVALID'
  | 'CANDIDATE_INVALID'
  | 'VERIFY_INPUT_INVALID'
  | 'CLAIM_INVALID'
>

/** The minimal runtime slice the gate chain needs. */
export type GatedNativeJevRuntime = Pick<V2JevDecisionRuntime, 'decide' | 'record'> & {
  /** Host permission kill-switch (`ctx.permission.assert`), when present. */
  readonly permissionAssert?: (input: Record<string, unknown>) => Promise<unknown>
  /**
   * Allowlisted specialist callers for explicit-questions mode (parsed from
   * `PANTHEON_JEV_SPECIALIST_CALLERS` by the plugin wiring). Empty/absent =
   * Zeus only. Preset modes stay Zeus-only regardless.
   */
  readonly specialistCallers?: readonly string[]
}

/** One completed, settled native decision call: gates passed, usage reconciled. */
export interface GatedNativeJevCall {
  /** The route the config + ledger gates selected. */
  readonly selection: NativeJevRouteSelection
  /** The prepared, bounded request this call ran. */
  readonly request: NativeDecisionRequest
  /** The raw host response; consume it through `consumeJevDecisionResult`. */
  readonly response: unknown
  /** The frozen ledger reconciliation state. */
  readonly frozen: boolean
}

export type GatedNativeJevCallResult =
  | { readonly ok: true; readonly call: GatedNativeJevCall }
  | {
      readonly ok: false
      readonly reasonCode: GatedNativeJevFailure
      /** Sanitized error CLASS only (`TypeError`, …) or candidate denial token. */
      readonly detail?: string
      /** Bounded remediation hint (no secrets, no raw error messages). */
      readonly hint?: string
      /** Host's provider-layer reason class (`rate_limit`, …); no message text. */
      readonly providerReason?: string
      /** Integer HTTP status from the provider layer, when the host sets one. */
      readonly status?: number
      /** Positive retry window in ms, when the host sets one (rate limits). */
      readonly retryAfterMs?: number
    }

/** Longest wait for one answer. The host alone retries a rate limit for 18 seconds. */
export const JEV_TIMEOUT_MS = 15_000

/** The call did not answer in time. It may still have been charged. */
class DecisionTimeoutError extends Error {
  override readonly name = 'DecisionTimeout'
}

/**
 * Whether a failed call surely cost nothing: the provider answered with an
 * error status, or the host refused before sending anything.
 */
function costNothing(error: unknown): boolean {
  const { name, status } = (error ?? {}) as { name?: unknown; status?: unknown }
  if (typeof status === 'number') return status >= 400
  return typeof name === 'string' && UNSENT.test(name)
}

/** Errors the host raises before it sends anything: no such model, no login, a refused form. */
const UNSENT = /UnsupportedModel|ModelNotFound|ProviderNotFound|InvalidRequest|Unavailable/

const UNPAID_REASON = 'the provider refused the call, nothing was charged'

/**
 * What to do with the held money of a call that ended after nobody waited for
 * it any more. Never throws: at worst the hold stays until the month ends.
 */
async function settleLate(
  dbPath: string,
  pending: Promise<unknown>,
  settle: (ledger: LocalDecisionBudgetLedger, response: unknown) => void,
  reservationId: string,
): Promise<void> {
  const finish = (act: (ledger: LocalDecisionBudgetLedger) => void): void => {
    try {
      const ledger = openLocalDecisionBudgetLedger({ dbPath })
      try {
        act(ledger)
      } finally {
        ledger.close()
      }
    } catch {
      // The hold stays, as for any call nobody could settle.
    }
  }
  try {
    const response = await pending
    finish((ledger) => settle(ledger, response))
  } catch (error) {
    if (costNothing(error)) {
      finish((ledger) => ledger.releaseReservation(reservationId, UNPAID_REASON))
    }
  }
}

/** What the settings windows show before the user picks a limit: US$ 5 a month, US$ 0.10 a question. */
const FIRST_LIMIT = { monthlyCapMicros: 5_000_000, perDecisionCapMicros: 100_000 }

const FIRST_USE_REASONS: ReadonlySet<string> = new Set([
  'NO_CAP',
  'PERIOD_UNCONFIRMED',
  'PERIOD_MISMATCH',
])

const LIMIT_HINT =
  'The spending limit was reached. The user can raise it in /pantheon-settings, Autonomy tab.'
const BUDGET_HINTS: Readonly<Record<string, string | undefined>> = {
  NO_CAP: 'No spending limit is set. The user can set one in /pantheon-settings, Autonomy tab.',
  PER_DECISION_CAP_EXCEEDED: LIMIT_HINT,
  MONTHLY_CAP_EXCEEDED: LIMIT_HINT,
  BUDGET_FROZEN:
    'The cost of an earlier question could not be confirmed, so new ones wait for next month. ' +
    'Details: node <pantheon-opencode>/scripts/decision-router.mjs holds',
}

/**
 * First question ever, or of the month: record the limit the windows show for
 * whatever has none, and open the current month. A limit already set stays.
 */
function prepareBudget(
  ledger: LocalDecisionBudgetLedger,
  dbPath: string,
  config: ReturnType<typeof readUserDecisionRouterConfig>,
): void {
  const { selection } = config
  if (selection.mode === 'explicit') {
    const provider = DECISION_PROVIDER_BUDGET_MAPPING[selection.provider] as
      | BudgetProvider
      | undefined
    const caps = readDecisionCapFacts(dbPath)
    const limit = caps?.user ?? FIRST_LIMIT
    if (!caps?.user) ledger.configureUserCaps(limit)
    if (provider && !caps?.providers[provider]) ledger.configureProviderCaps(provider, limit)
    if (provider && !caps?.models[`${provider}/${selection.model}`]) {
      ledger.configureModelCaps(provider, selection.model, limit)
    }
  }
  const month = new Date().toISOString().slice(0, 7)
  const active = ledger.getActiveBudgetPeriod()
  if (active !== month) ledger.confirmBudgetPeriod(active, month)
}

/**
 * Run ONE native decision through the full gate chain:
 * user-level config (`enabled`, `egress_consent`) → route via
 * `resolveNativeJevRoute` with the ledger's admission check → host permission
 * kill-switch on `decision.egress` → caller-supplied request preparation →
 * reservation → the single host call → usage verification and reconciliation.
 *
 * Settlement: reserve before the call, reconcile from the host-reported cost
 * after it, release what the provider refused, and keep the hold when the call
 * may have been charged.
 *
 * Rejects only when the budget ledger itself cannot be opened (the explicit
 * tool surface propagates that as a tool error, unchanged); every gate failure
 * is a structured `{ ok: false }` result, never a throw.
 */
export async function runGatedNativeJevCall(params: {
  readonly sessionID: unknown
  readonly messageID: unknown
  /** Current agent, only when the caller actually knows it. */
  readonly agent?: unknown
  readonly runtime: GatedNativeJevRuntime
  readonly prepare: (
    route: ResolvedNativeDecisionRoute,
  ) => JevDecisionPreparation | Promise<JevDecisionPreparation>
  /** What asks, for the trace. */
  readonly label?: string
  /** Longest wait for the answer; {@link JEV_TIMEOUT_MS} by default. */
  readonly timeoutMs?: number
}): Promise<GatedNativeJevCallResult> {
  if (!isNonBlankString(params.sessionID) || !isNonBlankString(params.messageID)) {
    return { ok: false, reasonCode: 'CONTEXT_UNAVAILABLE' }
  }
  const sessionID = params.sessionID
  const messageID = params.messageID
  const agent =
    typeof params.agent === 'string' && params.agent.trim().length > 0 ? params.agent : undefined

  let config: ReturnType<typeof readUserDecisionRouterConfig>
  try {
    config = readUserDecisionRouterConfig()
  } catch (error) {
    const detail =
      error instanceof Error && error.message.includes('group-writable')
        ? 'CONFIG_PATH_GROUP_WRITABLE'
        : error instanceof Error
          ? error.name
          : 'ConfigError'
    return { ok: false, reasonCode: 'CONFIG_UNAVAILABLE', detail }
  }
  if (!config.enabled) return { ok: false, reasonCode: 'DISABLED' }
  if (!config.egress_consent) return { ok: false, reasonCode: 'CONSENT_MISSING' }

  const dbPath = resolveLocalDecisionBudgetDbPath()
  const ledger = openLocalDecisionBudgetLedger({ dbPath })
  try {
    const resolve = () =>
      resolveNativeJevRoute(config, (provider, model) => ledger.canReserve(provider, model))
    let selection = resolve()
    if (!selection.ok && FIRST_USE_REASONS.has(selection.reasonCode)) {
      prepareBudget(ledger, dbPath, config)
      selection = resolve()
    }
    if (!selection.ok) {
      const hint = BUDGET_HINTS[selection.reasonCode]
      return {
        ok: false,
        reasonCode: selection.reasonCode,
        ...(selection.detail === undefined ? {} : { detail: selection.detail }),
        ...(hint === undefined ? {} : { hint }),
      }
    }

    if (typeof params.runtime.permissionAssert !== 'function') {
      return { ok: false, reasonCode: 'PERMISSION_UNAVAILABLE' }
    }
    const assertion = await assertDecisionEgressPermission(
      params.runtime.permissionAssert,
      buildDecisionEgressRequest({
        sessionID,
        messageID,
        endpoint: nativeJevPermissionResource(
          selection.selection.route.model.providerID,
          selection.selection.route.model.id,
        ),
        ...(agent === undefined ? {} : { agent }),
      }),
    )
    if (assertion === 'deny') return { ok: false, reasonCode: 'PERMISSION_DENIED' }

    const prepared = await params.prepare(selection.selection.route)
    if (!prepared.ok) {
      return {
        ok: false,
        reasonCode: prepared.reasonCode,
        ...(prepared.detail === undefined ? {} : { detail: prepared.detail }),
      }
    }

    const reservation: ReservationResult = ledger.reserve(
      selection.selection.accountingProvider,
      selection.selection.model,
    )
    if (reservation.status !== 'reserved') return { ok: false, reasonCode: 'RESERVATION_DENIED' }

    const { reservationId, period } = reservation
    const { accountingProvider, model } = selection.selection
    const settle = (book: LocalDecisionBudgetLedger, answer: unknown) => {
      const evidence = verifyNativeUsageForReservation(
        { reservationId, provider: accountingProvider, model, period },
        answer,
      )
      return evidence === null ? undefined : book.reconcileVerified(reservationId, evidence)
    }

    let response: unknown
    let timer: ReturnType<typeof setTimeout> | undefined
    const pending = Promise.resolve().then(() => params.runtime.decide(prepared.request))
    try {
      response = await Promise.race([
        pending,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new DecisionTimeoutError()),
            params.timeoutMs ?? JEV_TIMEOUT_MS,
          )
        }),
      ])
    } catch (err) {
      if (err instanceof DecisionTimeoutError) {
        void settleLate(dbPath, pending, settle, reservationId)
      } else if (costNothing(err)) {
        ledger.releaseReservation(reservationId, UNPAID_REASON)
      }
      // Provider-layer errors carry bounded, non-content facts that change
      // what the user does next: the host's reason class (`rate_limit` vs
      // auth vs unknown) and, for rate limits, the retry window. The error
      // message text NEVER crosses (it carries URLs and subscription prose).
      const failure: {
        ok: false
        reasonCode: 'DECISION_CALL_FAILED'
        detail: string
        hint?: string
        providerReason?: string
        status?: number
        retryAfterMs?: number
      } = {
        ok: false,
        reasonCode: 'DECISION_CALL_FAILED',
        detail: err instanceof Error ? err.name : 'UnknownFailure',
      }
      const errRecord = err as { reason?: unknown; status?: unknown; retryAfterMs?: unknown }
      if (typeof errRecord.reason === 'string' && /^[a-z_]{1,32}$/i.test(errRecord.reason)) {
        failure.providerReason = errRecord.reason
      }
      if (typeof errRecord.status === 'number' && Number.isInteger(errRecord.status)) {
        failure.status = errRecord.status
      }
      if (
        typeof errRecord.retryAfterMs === 'number' &&
        Number.isFinite(errRecord.retryAfterMs) &&
        errRecord.retryAfterMs > 0
      ) {
        failure.retryAfterMs = Math.round(errRecord.retryAfterMs)
      }
      if (failure.status === 402) {
        failure.hint =
          'The provider says there is no credit or plan for this. Decide it yourself and tell the user once.'
      } else if (failure.status === 404 || /UnsupportedModel|ModelNotFound/.test(failure.detail)) {
        failure.hint =
          'Host did not recognize the configured provider/model. The user can pick another in /pantheon-settings, Decisions tab; if you ran setup-model recently, restart OpenCode. Also check `decision-router doctor` for a missing key.'
      } else if (
        failure.status === 401 ||
        failure.detail.includes('Unavailable') ||
        failure.status === 403 ||
        failure.providerReason === 'auth' ||
        failure.providerReason === 'authentication'
      ) {
        failure.hint =
          'Provider authentication failed. Export the required API key env var (or run /connect) and restart OpenCode; check `decision-router doctor`.'
      }
      return failure
    } finally {
      clearTimeout(timer)
    }

    const reconciliation = settle(ledger, response)
    if (reconciliation?.status !== 'reconciled') {
      return { ok: false, reasonCode: 'USAGE_UNRECONCILED' }
    }

    try {
      params.runtime.record?.({
        sessionID,
        label: params.label ?? 'question',
        provider: selection.selection.route.model.providerID,
        model,
        request: prepared.request,
        answers: describeAnswers(response, prepared.request),
      })
    } catch {
      // The trace is a convenience; the answer is paid for and valid.
    }

    return {
      ok: true,
      call: {
        selection: selection.selection,
        request: prepared.request,
        response,
        frozen: reconciliation.frozen,
      },
    }
  } finally {
    ledger.close()
  }
}

/**
 * Read the host's installed skills for the stacking preset. Anything that is
 * not a plain {id, description?} record is skipped; a missing or hostile
 * registry degrades to the catalog-only preset. Reading the registry applies
 * no trust: installation already was the user's manual, reviewed act.
 */
export async function readHostSkills(
  runtime: V2JevDecisionRuntime,
): Promise<JevHostSkill[] | undefined> {
  let raw: unknown
  if (typeof runtime.listSkills === 'function') {
    try {
      raw = await runtime.listSkills()
    } catch {
      raw = undefined
    }
  }
  const skills: JevHostSkill[] = []
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
      const record = entry as {
        id?: unknown
        name?: unknown
        slug?: unknown
        description?: unknown
      }
      const id = [record.id, record.name, record.slug].find(
        (value): value is string => typeof value === 'string' && value.length > 0,
      )
      if (id === undefined) continue
      skills.push({
        id,
        ...(typeof record.description === 'string' && record.description.length > 0
          ? { description: record.description }
          : {}),
      })
    }
  }
  if (skills.length > 0) {
    return skills.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  }
  // Registry absent, empty, or hostile: fall back to the filesystem scan,
  // skipping Pantheon's own internal catalog (always in the pool already).
  try {
    for (const record of scanInstalledSkills(process.cwd()).values()) {
      if (record.scope === 'internal') continue
      skills.push({
        id: record.id,
        ...(record.description ? { description: record.description } : {}),
      })
    }
  } catch {
    return Array.isArray(raw) ? skills : undefined
  }
  skills.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return skills.length > 0 || Array.isArray(raw) ? skills : undefined
}

function parseAgentFrontmatter(raw: string, fallbackId: string): JevHostAgent {
  let id = fallbackId
  let description: string | undefined
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)
  if (match?.[1] !== undefined) {
    for (const line of match[1].split(/\r?\n/)) {
      const kv = /^(name|description):\s*(.*)$/.exec(line)
      if (kv?.[1] === undefined || kv[2] === undefined) continue
      const value = kv[2].trim().replace(/^["']|["']$/g, '')
      if (value.length === 0) continue
      if (kv[1] === 'name') id = value
      else description = value
    }
  }
  return description === undefined ? { id } : { id, description }
}

/** Project/forged agents: host registry when wired, else `.opencode/agents/*.md`. */
export async function readHostAgents(
  runtime: V2JevDecisionRuntime,
): Promise<JevHostAgent[] | undefined> {
  const agents: JevHostAgent[] = []
  if (typeof runtime.listAgents === 'function') {
    try {
      const raw = await runtime.listAgents()
      if (Array.isArray(raw)) {
        for (const entry of raw) {
          if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
          const record = entry as { id?: unknown; name?: unknown; description?: unknown }
          const id = [record.id, record.name].find(
            (value): value is string => typeof value === 'string' && value.length > 0,
          )
          if (id === undefined) continue
          agents.push({
            id,
            ...(typeof record.description === 'string' && record.description.length > 0
              ? { description: record.description }
              : {}),
          })
        }
      }
    } catch {
      // degrade to the filesystem fallback
    }
  }
  if (agents.length === 0) {
    try {
      const dir = join(process.cwd(), '.opencode', 'agents')
      for (const file of readdirSync(dir).sort()) {
        if (!file.endsWith('.md') || file.startsWith('.')) continue
        try {
          agents.push(
            parseAgentFrontmatter(readFileSync(join(dir, file), 'utf8'), file.slice(0, -3)),
          )
        } catch {
          // ignore unreadable files
        }
      }
    } catch {
      // no project agents directory
    }
  }
  if (agents.length > 0) {
    agents.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    return agents
  }
  return undefined
}

/**
 * Run one explicit, gate-checked native decision. Every failure path
 * returns a bounded refusal JSON; the only caller-visible success output is
 * the validated advice with `effect: 'none'`.
 *
 * The `mode: "review"` branch builds its bounded request BEFORE the gate chain,
 * so a malformed review never spends gate work. It returns the evaluation plus
 * the verdict flag; the verdict never blocks, retries, or alters anything.
 */
export async function runJevDecision(
  rawInput: unknown,
  toolContext: unknown,
  runtime: V2JevDecisionRuntime,
): Promise<string> {
  const input = normalizeJevInput(rawInput)
  const context =
    toolContext !== null && typeof toolContext === 'object' && !Array.isArray(toolContext)
      ? (toolContext as JevToolContext)
      : undefined
  const caller = context?.agent
  if (typeof caller !== 'string' || caller.length === 0)
    return refusal('CALLER_NOT_ALLOWED', 'CALLER_NOT_ALLOWLISTED')
  const allowlist = runtime.specialistCallers ?? []
  if (caller !== 'zeus' && !allowlist.includes(caller)) {
    return refusal(
      'CALLER_NOT_ALLOWED',
      'CALLER_NOT_ALLOWLISTED — allowlist this caller via PANTHEON_JEV_SPECIALIST_CALLERS (then restart) or ask Zeus to route',
    )
  }

  const requested = (input ?? {}) as { mode?: unknown; questions?: unknown }
  // Preset modes stay orchestrator-owned even when the flag widens the
  // caller matrix: owner/skill selection and result scoring are
  // orchestration decisions; allowlisted specialists may ask bounded typed
  // questions only.
  if (caller !== 'zeus' && requested.mode !== undefined) {
    return refusal('CALLER_NOT_ALLOWED')
  }
  // The ONE envelope gate every path passes through before its builder:
  // a known schemaVersion, unknown keys rejected — explicit questions,
  // presets, review, rank and verify alike (beta.10 claimed this contract;
  // beta.12 applies it uniformly). Builders keep their semantic checks.
  const envelopeKeys =
    requested.mode === undefined
      ? JEV_EXPLICIT_ENVELOPE_KEYS
      : requested.mode === 'review'
        ? REVIEW_ENVELOPE_KEYS
        : requested.mode === 'rank'
          ? RANK_ENVELOPE_KEYS
          : requested.mode === 'verify'
            ? VERIFY_ENVELOPE_KEYS
            : requested.mode === 'order'
              ? ORDER_ENVELOPE_KEYS
              : isJevDecisionPreset(requested.mode)
                ? JEV_PRESET_ENVELOPE_KEYS
                : undefined
  if (envelopeKeys !== undefined) {
    const envelope = checkJevEnvelope(input, envelopeKeys)
    if (!envelope.ok) {
      const reasonCode: JevDecisionRunFailure =
        requested.mode === undefined
          ? 'QUESTIONS_INVALID'
          : requested.mode === 'review'
            ? 'REVIEW_INPUT_INVALID'
            : requested.mode === 'rank'
              ? 'RANK_INPUT_INVALID'
              : requested.mode === 'verify'
                ? 'VERIFY_INPUT_INVALID'
                : requested.mode === 'order'
                  ? 'ORDER_INPUT_INVALID'
                  : 'PRESET_INVALID'
      return refusal(reasonCode, envelope.detail)
    }
  }

  // Review, rank, verify and order build their bounded request before any gate
  // work, so a malformed input never opens the ledger.
  let prebuilt: Omit<NativeDecisionRequest, 'model'> | undefined
  let candidateSource: JevSkillCandidateSource | undefined
  let orderCandidates: readonly string[] = []
  let verifyEvidenceUsed: boolean | undefined
  if (requested.mode === 'review') {
    const prepared = buildJevReviewRequest(input ?? {})
    if (!prepared.ok) return refusal(prepared.reasonCode)
    prebuilt = prepared.request
  } else if (requested.mode === 'rank') {
    const prepared = buildJevRankRequest(input ?? {})
    if (!prepared.ok) return refusal(prepared.reasonCode, prepared.detail)
    prebuilt = prepared.request
  } else if (requested.mode === 'verify') {
    const prepared = buildJevVerifyRequest(input ?? {})
    if (!prepared.ok) return refusal(prepared.reasonCode)
    verifyEvidenceUsed = (
      prepared.request.input[0] as { text?: string } | undefined
    )?.text?.includes('Evidence/context supplied by the caller')
    prebuilt = prepared.request
  } else if (requested.mode === 'order') {
    const prepared = buildJevOrderRequest(input ?? {})
    if (!prepared.ok) return refusal(prepared.reasonCode, prepared.detail)
    orderCandidates = prepared.candidates
    prebuilt = prepared.request
  }
  const result = await runGatedNativeJevCall({
    sessionID: context?.sessionID,
    messageID: context?.messageID,
    agent: caller,
    label: typeof requested.mode === 'string' ? requested.mode : 'question',
    runtime,
    prepare: async (route) =>
      prebuilt !== undefined
        ? {
            ok: true as const,
            request: {
              model: route.model,
              input: prebuilt.input,
              questions: prebuilt.questions,
            },
          }
        : requested.mode === undefined
          ? prepareJevDecisionRequest(route, input ?? {})
          : isJevDecisionPreset(requested.mode)
            ? (async () => {
                // TS drops property narrowing inside closures — re-narrow here.
                const preset = requested.mode
                if (!isJevDecisionPreset(preset)) {
                  return { ok: false as const, reasonCode: 'PRESET_INVALID' as const }
                }
                const prepared = prepareJevPresetRequest(
                  route,
                  preset,
                  input ?? {},
                  preset === 'skills' ? await readHostSkills(runtime) : undefined,
                  preset === 'delegation' ? await readHostAgents(runtime) : undefined,
                )
                if (prepared.ok) candidateSource = prepared.candidateSource
                return prepared
              })()
            : { ok: false as const, reasonCode: 'PRESET_INVALID' as const },
  })
  if (!result.ok) {
    const hint = result.hint ?? REFUSAL_HINTS[result.reasonCode]
    // Refusal with the error CLASS only (`TypeError`, `RangeError`, …) plus
    // the bounded provider facts (`rate_limit`, status, retry window): the
    // message can carry paths, config or provider detail and never crosses
    // into the chat.
    return JSON.stringify({
      advisory: false,
      effect: 'none',
      reasonCode: result.reasonCode,
      ...(result.detail === undefined ? {} : { detail: result.detail }),
      ...(hint === undefined ? {} : { hint }),
      ...(result.providerReason === undefined ? {} : { providerReason: result.providerReason }),
      ...(result.status === undefined ? {} : { status: result.status }),
      ...(result.retryAfterMs === undefined ? {} : { retryAfterMs: result.retryAfterMs }),
    })
  }

  const advice = consumeJevDecisionResult(result.call.response, result.call.request)
  if (requested.mode === 'review') {
    // Strict validation; the verdict is a returned flag that never blocks.
    const evaluation: QualityScoreEvaluation = evaluateQualityScoreDecision(
      result.call.response,
      result.call.request,
    )
    return JSON.stringify({
      advisory: true,
      effect: 'none',
      reason: 'JEV_DECISION',
      caller,
      route: {
        providerID: result.call.selection.route.model.providerID,
        id: result.call.selection.route.model.id,
        billing: result.call.selection.route.billing,
      },
      mode: 'review',
      quality: evaluation.quality,
      needsReview: evaluation.needsReview,
      verdict: qualityVerdict(evaluation),
      answers: advice.answers,
      missing: advice.missing,
      usage: { costUsd: advice.costUsd, tokens: advice.tokens },
      frozen: result.call.frozen,
    })
  }
  if (requested.mode === 'rank') {
    // v3.1 rank: the winner choice plus that candidate's fit score. The host
    // API answers one scalar per question, so no runner-up or full ordering is
    // returned — see jev-rank-verify.ts for the honest limitation.
    const rank = consumeJevRankResult(result.call.response, result.call.request)
    return JSON.stringify({
      advisory: true,
      effect: 'none',
      reason: 'JEV_DECISION',
      caller,
      route: {
        providerID: result.call.selection.route.model.providerID,
        id: result.call.selection.route.model.id,
        billing: result.call.selection.route.billing,
      },
      mode: 'rank',
      winner: rank.winner,
      winnerFit: rank.winnerFit,
      answers: advice.answers,
      missing: advice.missing,
      usage: { costUsd: advice.costUsd, tokens: advice.tokens },
      frozen: result.call.frozen,
    })
  }
  if (requested.mode === 'order') {
    // v3.1 ordering: one fit question per candidate (2-4), sorted descending.
    // Null score = the host answered nothing usable for that candidate —
    // visible, placed last, never guessed.
    const ordering = consumeJevOrderResult(
      result.call.response,
      result.call.request,
      orderCandidates,
    )
    return JSON.stringify({
      advisory: true,
      effect: 'none',
      reason: 'JEV_DECISION',
      caller,
      route: {
        providerID: result.call.selection.route.model.providerID,
        id: result.call.selection.route.model.id,
        billing: result.call.selection.route.billing,
      },
      mode: 'order',
      ordering,
      answers: advice.answers,
      missing: advice.missing,
      usage: { costUsd: advice.costUsd, tokens: advice.tokens },
      frozen: result.call.frozen,
    })
  }
  if (requested.mode === 'verify') {
    // v3.1 verify: one PASS/FAIL/BLOCK verdict per claim, fail-closed. The
    // tool never acts on the verdicts; a caller that requires a verdict
    // treats a refusal (which never reaches this branch) as BLOCK.
    const results = consumeJevVerifyResult(result.call.response, result.call.request)
    return JSON.stringify({
      advisory: true,
      effect: 'none',
      reason: 'JEV_DECISION',
      caller,
      route: {
        providerID: result.call.selection.route.model.providerID,
        id: result.call.selection.route.model.id,
        billing: result.call.selection.route.billing,
      },
      mode: 'verify',
      ...(verifyEvidenceUsed === undefined ? {} : { evidenceUsed: verifyEvidenceUsed }),
      results,
      answers: advice.answers,
      missing: advice.missing,
      usage: { costUsd: advice.costUsd, tokens: advice.tokens },
      frozen: result.call.frozen,
    })
  }
  return JSON.stringify({
    advisory: true,
    effect: 'none',
    reason: 'JEV_DECISION',
    caller,
    route: {
      providerID: result.call.selection.route.model.providerID,
      id: result.call.selection.route.model.id,
      billing: result.call.selection.route.billing,
    },
    ...(requested.mode === undefined ? {} : { preset: requested.mode }),
    ...(candidateSource === undefined ? {} : { candidateSource }),
    answers: advice.answers,
    missing: advice.missing,
    usage: { costUsd: advice.costUsd, tokens: advice.tokens },
    frozen: result.call.frozen,
  })
}

const TOOL_DESCRIPTION =
  'Ask the decision assistant for quick advice on a small choice. It answers in about a second ' +
  'with a probability, a pick or a score. Only Zeus asks. `state` says in up to 12,000 characters what ' +
  'the question is about; write no secrets in it. ' +
  'Your own question: `questions: [{ type: "predicate", name: "needs_review", instructions: "Does this ' +
  'change need a second look?" }]`. Type "predicate" answers yes or no as a probability; "choice" takes ' +
  '`choices` and picks one; "score" takes `levels` and rates. Up to 4 questions at once. ' +
  'Ready-made ways, with `mode`: "skills" names the skills that fit the task in `state`; "delegation" ' +
  'names a specialist or none; "rank" picks the best of 2-20 `candidates` and rates it; "order" sorts ' +
  '2-4 `candidates` by fit (a rating from 2 to 10, not a probability); "verify" checks 1-4 `claims` ' +
  'against the evidence in `state` (PASS, FAIL, UNVERIFIABLE, or BLOCK when there was no usable answer); ' +
  '"review" rates a delegated result by its shape and your criteria, without sending its text. ' +
  'It is advice: it runs nothing, dispatches nobody and changes no permission. It only answers when the ' +
  'user turned decisions on and within their spending limit. A refusal says why in `hint`: decide ' +
  'without it and do not insist.'

/** An option as a plain text, or with a line that explains it. */
function optionSchema(key: 'value' | 'label') {
  return {
    anyOf: [
      { type: 'string', minLength: 1, maxLength: 64 },
      {
        type: 'object',
        properties: {
          [key]: { type: 'string', minLength: 1, maxLength: 64 },
          description: { type: 'string', minLength: 1, maxLength: 500 },
        },
      },
    ],
  }
}

const questionSchema = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['choice', 'score', 'predicate'] },
    name: { type: 'string', minLength: 1, maxLength: 64 },
    instructions: { type: 'string', minLength: 1, maxLength: 2000 },
    choices: {
      type: 'array',
      minItems: 2,
      maxItems: JEV_DECISION_MAX_CHOICES,
      items: optionSchema('value'),
    },
    levels: {
      type: 'array',
      minItems: 2,
      maxItems: 10,
      items: optionSchema('label'),
    },
  },
}

const REVIEW_METRICS_SCHEMA = {
  type: 'object',
  required: ['outputChars', 'taskDurationMs'],
  properties: {
    outputChars: { type: 'integer', minimum: 0, maximum: 100_000_000 },
    taskDurationMs: { type: ['integer', 'null'], minimum: 0, maximum: 100_000_000 },
  },
} as const

const RANK_CANDIDATE_SCHEMA = {
  type: 'object',
  properties: {
    id: {
      type: 'string',
      minLength: 1,
      maxLength: 64,
    },
    description: { type: 'string', minLength: 1, maxLength: 500 },
  },
} as const

const VERIFY_CLAIM_SCHEMA = {
  type: 'object',
  properties: {
    name: {
      type: 'string',
      minLength: 1,
      maxLength: 64,
    },
    claim: { type: 'string', minLength: 1, maxLength: 200 },
  },
} as const

/**
 * One schema, four disjoint payloads: the state branch (presets and explicit
 * questions carry the state text), the review branch (it takes structural
 * shape metrics, a delegate id and named criteria — never a state text, never
 * result content; the criteria are the only free text, bounded at the DSH
 * caps: at most 4, each 1–120 chars), the rank branch (v3.1: a state plus
 * 2–20 named candidates) and the verify branch (v3.1: 1–4 named claims, no
 * state). The preparers are the authority; the schema is the model-facing
 * contract. Other keys are not closed off here: the host would drop them before
 * the tool sees them, and with them the `options` or `question` a model wrote
 * (jev-input.ts reads those forms).
 */
const JEV_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    schemaVersion: { type: 'integer', enum: [1] },
    state: { type: 'string', minLength: 1, maxLength: 12_000 },
    mode: {
      type: 'string',
      enum: ['skills', 'delegation', 'review', 'rank', 'verify', 'order'],
      description: 'Leave it out for your own questions.',
    },
    questions: { type: 'array', minItems: 1, maxItems: 4, items: questionSchema },
    delegateId: {
      type: 'string',
      minLength: 1,
      maxLength: 64,
      pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$',
    },
    resultSummaryKind: { type: 'string', enum: ['ok', 'empty', 'error'] },
    resultMetrics: REVIEW_METRICS_SCHEMA,
    criteria: {
      type: 'array',
      minItems: 1,
      maxItems: 4,
      items: {
        anyOf: [
          { type: 'string', minLength: 1, maxLength: 120 },
          {
            type: 'object',
            properties: {
              id: { type: 'string', minLength: 1, maxLength: 64 },
              description: { type: 'string', minLength: 1, maxLength: 120 },
            },
          },
        ],
      },
    },
    candidates: {
      type: 'array',
      minItems: 2,
      maxItems: 20,
      items: { anyOf: [{ type: 'string', minLength: 1 }, RANK_CANDIDATE_SCHEMA] },
    },
    claims: {
      type: 'array',
      minItems: 1,
      maxItems: 4,
      items: { anyOf: [{ type: 'string', minLength: 1 }, VERIFY_CLAIM_SCHEMA] },
    },
  },
}

/** Create the V2 tool definition; registration is the caller's decision. */
export function createV2JevDecisionDefinition(runtime: V2JevDecisionRuntime): V2ToolDef {
  return {
    name: 'pantheon_jev_decide',
    description: TOOL_DESCRIPTION,
    input: JEV_INPUT_SCHEMA,
    output: {},
    execute: async (input: Record<string, unknown>, context: unknown) => ({
      output: await runJevDecision(input, context, runtime),
    }),
  }
}
