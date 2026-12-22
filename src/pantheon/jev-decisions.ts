/**
 * Native Jev Decisions selection, preparation, and consumption.
 *
 * This is the production half of the offline scaffold in
 * `native-decisions.ts`: it selects a decision-capable model route from the
 * user-level decision-router configuration, prepares a bounded typed request,
 * and consumes a host response as non-authoritative advice. It performs no
 * I/O of its own: no fetch, no credentials, no transport — egress happens only
 * when the caller invokes the host's native `experimental.generate.decisions`
 * API with a request this module prepared, behind the consent, budget, and
 * permission gates wired in `jev-decision-tool.ts`.
 *
 * The config provider namespace is Pantheon's own (the installer's provider
 * matrix); the host model catalog uses the host's provider IDs. The mapping is
 * a frozen table here — the single place the two namespaces meet. Direct
 * OpenAI has no native Decisions route and is never mapped.
 */

import type { UserDecisionRouterCandidate } from '../../scripts/install/decision-router-config.mjs'
import type { BudgetProvider } from './local-decision-budget.ts'
import {
  DECISION_PROVIDER_ADAPTERS,
  type DecisionProviderId,
} from './local-decision-provider-matrix.ts'
import {
  findRouteKind,
  NATIVE_DECISION_MAX_PROMPT_LENGTH,
  type NativeDecisionRequest,
  type ResolvedNativeDecisionRoute,
} from './native-decisions.ts'
import { PANTHEON_AGENT_CATALOG, PANTHEON_SKILL_CATALOG } from './pantheon-decision-catalog.ts'

/** Config-level providers that have a native host Decisions route. */
export type NativeJevProviderId = Extract<
  DecisionProviderId,
  'openrouter-jev' | 'opencode-go-jev' | 'opencode-console-jev'
>

/**
 * Config provider → host `providerID`. `openai-decisions` is deliberately
 * absent: direct OpenAI Decisions are not a native route, and an OpenRouter
 * Jev route is reachable only as a host-configured model, not through this
 * matrix (the installer's candidate list has no `openrouter` provider).
 */
export const NATIVE_JEV_HOST_PROVIDERS = Object.freeze({
  'openrouter-jev': 'openrouter',
  'opencode-go-jev': 'opencode-go',
  'opencode-console-jev': 'opencode',
} satisfies Record<NativeJevProviderId, string>)

export function isNativeJevProvider(provider: unknown): provider is NativeJevProviderId {
  return typeof provider === 'string' && Object.hasOwn(NATIVE_JEV_HOST_PROVIDERS, provider)
}

export type NativeJevRouteFailure =
  | 'NO_ELIGIBLE_CANDIDATE'
  | 'PERIOD_MISMATCH'
  | 'PERIOD_UNCONFIRMED'
  | 'NO_CAP'
  | 'PER_DECISION_CAP_EXCEEDED'
  | 'MONTHLY_CAP_EXCEEDED'
  | 'BUDGET_FROZEN'

export type NativeAdmissionCheckResult =
  boolean | { readonly status: 'eligible' } | { readonly status: 'denied'; readonly reason: string }

export interface NativeJevRouteSelection {
  readonly route: ResolvedNativeDecisionRoute
  readonly provider: NativeJevProviderId
  readonly accountingProvider: BudgetProvider
  readonly model: string
}

export type NativeJevRouteResolution =
  | { readonly ok: true; readonly selection: NativeJevRouteSelection }
  | { readonly ok: false; readonly reasonCode: NativeJevRouteFailure; readonly detail?: string }

function mapDenialReasonToFailure(reason: string): NativeJevRouteFailure {
  switch (reason) {
    case 'period-mismatch':
      return 'PERIOD_MISMATCH'
    case 'period-unconfirmed':
      return 'PERIOD_UNCONFIRMED'
    case 'no-cap':
      return 'NO_CAP'
    case 'per-decision-cap':
      return 'PER_DECISION_CAP_EXCEEDED'
    case 'monthly-cap':
      return 'MONTHLY_CAP_EXCEEDED'
    case 'frozen':
      return 'BUDGET_FROZEN'
    default:
      return 'NO_ELIGIBLE_CANDIDATE'
  }
}

function isAdmissionEligible(result: NativeAdmissionCheckResult): boolean {
  return (
    result === true ||
    (typeof result === 'object' && result !== null && result.status === 'eligible')
  )
}

/**
 * Keep only candidates that both map to a native route and pass the caller's
 * admission check. Pure: the admission check is injected so tests can run
 * without a ledger; the production caller passes `ledger.canReserve(...)`.
 */
export function filterNativeCapValidCandidates(
  candidates: readonly UserDecisionRouterCandidate[],
  checkAdmission: (provider: BudgetProvider, model: string) => NativeAdmissionCheckResult,
): UserDecisionRouterCandidate[] {
  const valid: UserDecisionRouterCandidate[] = []
  for (const candidate of candidates) {
    if (!isNativeJevProvider(candidate.provider)) continue
    const adapter = DECISION_PROVIDER_ADAPTERS[candidate.provider]
    if (!isAdmissionEligible(checkAdmission(adapter.accountingProvider, candidate.model))) continue
    valid.push(candidate)
  }
  return valid
}

function readEnabledCandidates(config: unknown): UserDecisionRouterCandidate[] {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return []
  const value = (config as { enabled_candidates?: unknown }).enabled_candidates
  if (!Array.isArray(value)) return []
  return value.filter(
    (candidate): candidate is UserDecisionRouterCandidate =>
      candidate !== null &&
      typeof candidate === 'object' &&
      !Array.isArray(candidate) &&
      typeof (candidate as { provider?: unknown }).provider === 'string' &&
      typeof (candidate as { model?: unknown }).model === 'string',
  )
}

/**
 * Resolve the one explicit-or-auto native route for a migrated user config.
 *
 * The legacy `resolveUserDecisionRouterCandidate` policy only admits
 * remotely-eligible direct-fetch providers, so it can never select the Console
 * routes; this resolver repeats its shape (explicit wins, auto requires
 * exactly one cap-valid candidate) over the native-eligible candidate set.
 * A selection that resolves to a provider without a native route (explicit
 * `openai-decisions`) is a refusal, never a substitution.
 */
export function resolveNativeJevRoute(
  config: unknown,
  checkAdmission: (provider: BudgetProvider, model: string) => NativeAdmissionCheckResult,
  decisionType?: string,
): NativeJevRouteResolution {
  const record =
    config !== null && typeof config === 'object' && !Array.isArray(config)
      ? (config as {
          enabled?: unknown
          egress_consent?: unknown
          selection?: unknown
          routes?: unknown
        })
      : undefined
  if (record?.enabled !== true || record.egress_consent !== true) {
    return { ok: false, reasonCode: 'NO_ELIGIBLE_CANDIDATE' }
  }
  const routesRecord =
    record.routes !== null && typeof record.routes === 'object' && !Array.isArray(record.routes)
      ? (record.routes as Record<string, unknown>)
      : undefined
  const rawSelection =
    decisionType !== undefined &&
    routesRecord !== undefined &&
    Object.hasOwn(routesRecord, decisionType)
      ? routesRecord[decisionType]
      : record.selection
  const selection =
    rawSelection !== null && typeof rawSelection === 'object' && !Array.isArray(rawSelection)
      ? (rawSelection as { mode?: unknown; provider?: unknown; model?: unknown })
      : undefined
  if (typeof selection?.mode !== 'string' || selection.mode === 'local') {
    return { ok: false, reasonCode: 'NO_ELIGIBLE_CANDIDATE' }
  }

  const enabledCandidates = readEnabledCandidates(config)
  const capValid: UserDecisionRouterCandidate[] = []
  const denials: Array<{ provider: string; model: string; reason: string }> = []
  for (const candidate of enabledCandidates) {
    if (!isNativeJevProvider(candidate.provider)) continue
    const adapter = DECISION_PROVIDER_ADAPTERS[candidate.provider]
    const outcome = checkAdmission(adapter.accountingProvider, candidate.model)
    if (isAdmissionEligible(outcome)) {
      capValid.push(candidate)
    } else if (typeof outcome === 'object' && outcome !== null && outcome.status === 'denied') {
      denials.push({ provider: candidate.provider, model: candidate.model, reason: outcome.reason })
    }
  }

  const selected =
    selection.mode === 'explicit'
      ? capValid.find(
          (candidate) =>
            candidate.provider === selection.provider && candidate.model === selection.model,
        )
      : capValid.length === 1
        ? capValid[0]
        : undefined
  if (selected === undefined || !isNativeJevProvider(selected.provider)) {
    if (selection.mode === 'explicit') {
      const deniedMatch = denials.find(
        (item) => item.provider === selection.provider && item.model === selection.model,
      )
      if (deniedMatch !== undefined) {
        return {
          ok: false,
          reasonCode: mapDenialReasonToFailure(deniedMatch.reason),
          detail: `${deniedMatch.provider}/${deniedMatch.model}:${deniedMatch.reason}`,
        }
      }
    } else if (selection.mode === 'auto' && capValid.length === 0 && denials.length > 0) {
      const uniqueReasons = [...new Set(denials.map((item) => item.reason))]
      const detail = denials
        .slice(0, 4)
        .map((item) => `${item.provider}/${item.model}:${item.reason}`)
        .join(',')
      const reasonCode =
        uniqueReasons.length === 1 && uniqueReasons[0] !== undefined
          ? mapDenialReasonToFailure(uniqueReasons[0])
          : 'NO_ELIGIBLE_CANDIDATE'
      return { ok: false, reasonCode, detail }
    }
    return { ok: false, reasonCode: 'NO_ELIGIBLE_CANDIDATE' }
  }

  const hostProvider = NATIVE_JEV_HOST_PROVIDERS[selected.provider]
  // NO catalog-presence gate. Field evidence (2.2.5, 2026-11-03): decision
  // models are not chat models — `model.list()` never exposes them (561
  // entries, 0 jev) while the decisions API answers the exact same ref
  // directly (jev-1.13-free → 200; jev-1.13 → 404 from the host itself).
  // The host is the authority on model existence: an unknown model surfaces
  // later as DECISION_CALL_FAILED. Consent, budget caps and the host
  // permission assertion remain the actual safety gates.
  const routeModel = { providerID: hostProvider, id: selected.model }
  return {
    ok: true,
    selection: {
      route: Object.freeze({ model: routeModel, ...findRouteKind(routeModel) }),
      provider: selected.provider,
      accountingProvider: DECISION_PROVIDER_ADAPTERS[selected.provider].accountingProvider,
      model: selected.model,
    },
  }
}

// ─── Request preparation ────────────────────────────────────────────────

export const JEV_DECISION_MAX_QUESTIONS = 4
/** Wide enough for the full skill catalog (20) plus `none` in preset mode. */
// Sized for the full catalog + host-installed skills + `none`, with headroom:
// the catalog grows as skills land, and host skills always ride (field report
// beta.15). The merge reserves host slots before truncating the catalog.
export const JEV_DECISION_MAX_CHOICES = 32
export const JEV_DECISION_MIN_CHOICES = 2
export const JEV_DECISION_MAX_SCORE_LEVELS = 10
export const JEV_DECISION_MIN_SCORE_LEVELS = 2
export const JEV_DECISION_MAX_NAME_LENGTH = 64
export const JEV_DECISION_MAX_INSTRUCTIONS_LENGTH = 2_000
export const JEV_DECISION_MAX_DESCRIPTION_LENGTH = 500
const QUESTION_NAME_PATTERN = /^[a-z0-9_.-]{1,64}$/i

export type JevDecisionQuestionInput = {
  readonly type: unknown
  readonly name: unknown
  readonly instructions: unknown
  readonly choices?: unknown
  readonly levels?: unknown
}

export type JevDecisionPreparationFailure = 'STATE_INVALID' | 'QUESTIONS_INVALID' | 'PRESET_INVALID'

/**
 * Per-cause tokens for the validation bucket. An LLM caller cannot converge
 * on a bare `QUESTIONS_INVALID` (field evidence: nine distinct causes, five
 * blind retries); the tool attaches the specific token as `detail` so the
 * next attempt can be exact.
 */
export type JevDecisionPreparationDetail =
  | 'QUESTIONS_NOT_A_LIST'
  | 'QUESTION_COUNT_INVALID'
  | 'QUESTION_NOT_AN_OBJECT'
  | 'QUESTION_NAME_INVALID'
  | 'QUESTION_NAME_BAD_PATTERN_OR_DUPLICATE'
  | 'QUESTION_INSTRUCTIONS_INVALID'
  | 'CHOICE_INVALID'
  | 'SCORE_INVALID'
  | 'PREDICATE_HAS_CHOICES_OR_LEVELS'
  | 'QUESTION_TYPE_INVALID'
  | 'SCHEMA_VERSION_INVALID'
  | 'UNKNOWN_INPUT_KEYS'

export type JevSkillCandidateSource = 'prefilter' | 'full-catalog' | 'host-skills'

export type JevDecisionPreparation =
  | {
      readonly ok: true
      readonly request: NativeDecisionRequest
      /** Skills mode only: which path produced the candidate pool. */
      readonly candidateSource?: JevSkillCandidateSource
    }
  | {
      readonly ok: false
      readonly reasonCode: JevDecisionPreparationFailure
      readonly detail?: JevDecisionPreparationDetail
    }

/**
 * The ONE envelope check every tool path passes through before its builder:
 * `schemaVersion` is required (and must be 1) and unknown keys are rejected —
 * the declared contract, now enforced uniformly (beta.10 claimed it; beta.12
 * applies it to presets, review, rank and verify too).
 */
export type JevEnvelopeCheck = { ok: true } | { ok: false; detail: JevDecisionPreparationDetail }

export function checkJevEnvelope(
  input: unknown,
  allowedKeys: ReadonlySet<string>,
): JevEnvelopeCheck {
  if (
    input === null ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    (input as Record<string, unknown>).schemaVersion !== 1
  ) {
    return { ok: false, detail: 'SCHEMA_VERSION_INVALID' }
  }
  const unknown = Object.keys(input as Record<string, unknown>).filter(
    (key) => !allowedKeys.has(key),
  )
  if (unknown.length > 0) return { ok: false, detail: 'UNKNOWN_INPUT_KEYS' }
  return { ok: true }
}

export const JEV_EXPLICIT_ENVELOPE_KEYS: ReadonlySet<string> = new Set([
  'schemaVersion',
  'state',
  'questions',
])
export const JEV_PRESET_ENVELOPE_KEYS: ReadonlySet<string> = new Set([
  'schemaVersion',
  'mode',
  'state',
])

function isBoundedNonBlankString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}

function readBoundedDescription(value: unknown): string | undefined {
  if (value === undefined) return undefined
  return typeof value === 'string' && value.length > 0 && value.length <= 500 ? value : undefined
}

function readChoiceQuestion(
  question: JevDecisionQuestionInput,
): NativeDecisionRequest['questions'][number] | null {
  if (!Array.isArray(question.choices)) return null
  if (
    question.choices.length < JEV_DECISION_MIN_CHOICES ||
    question.choices.length > JEV_DECISION_MAX_CHOICES
  ) {
    return null
  }
  const seen = new Set<string>()
  const choices: Array<{ value: string; description?: string }> = []
  for (const raw of question.choices) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
    const record = raw as { value?: unknown; description?: unknown }
    if (!isBoundedNonBlankString(record.value, JEV_DECISION_MAX_NAME_LENGTH)) return null
    if (seen.has(record.value)) return null
    seen.add(record.value)
    const description = readBoundedDescription(record.description)
    choices.push(
      description === undefined ? { value: record.value } : { value: record.value, description },
    )
  }
  return {
    type: 'choice',
    name: question.name as string,
    instructions: question.instructions as string,
    choices,
  }
}

function readScoreQuestion(
  question: JevDecisionQuestionInput,
): NativeDecisionRequest['questions'][number] | null {
  if (!Array.isArray(question.levels)) return null
  if (
    question.levels.length < JEV_DECISION_MIN_SCORE_LEVELS ||
    question.levels.length > JEV_DECISION_MAX_SCORE_LEVELS
  ) {
    return null
  }
  const seen = new Set<string>()
  const levels: Array<{ label: string; description?: string }> = []
  for (const raw of question.levels) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
    const record = raw as { label?: unknown; description?: unknown }
    if (!isBoundedNonBlankString(record.label, JEV_DECISION_MAX_NAME_LENGTH)) return null
    if (seen.has(record.label)) return null
    seen.add(record.label)
    const description = readBoundedDescription(record.description)
    levels.push(
      description === undefined ? { label: record.label } : { label: record.label, description },
    )
  }
  return {
    type: 'score',
    name: question.name as string,
    instructions: question.instructions as string,
    levels,
  }
}

/**
 * Build one bounded native Decisions request from the tool input.
 *
 * The state is the only input part, carried verbatim as a single text part —
 * the same payload rule as the hook scaffold: no files, no history, no system
 * instructions, no memory. The host schema allows JSON and file parts; this
 * preparer never produces them.
 */
export function prepareJevDecisionRequest(
  route: ResolvedNativeDecisionRoute,
  input: {
    readonly schemaVersion?: unknown
    readonly state?: unknown
    readonly questions?: unknown
  },
): JevDecisionPreparation {
  // Envelope enforcement (field report N2/N3): schemaVersion was documented
  // as required but never checked, and unknown keys passed silently to the
  // provider against the declared additionalProperties: false.
  if (input.schemaVersion !== 1) {
    return { ok: false, reasonCode: 'QUESTIONS_INVALID', detail: 'SCHEMA_VERSION_INVALID' }
  }
  const knownKeys = new Set(['schemaVersion', 'state', 'questions'])
  const unknown = Object.keys(input).filter((key) => !knownKeys.has(key))
  if (unknown.length > 0) {
    return { ok: false, reasonCode: 'QUESTIONS_INVALID', detail: 'UNKNOWN_INPUT_KEYS' }
  }
  const state = input.state
  if (!isBoundedNonBlankString(state, NATIVE_DECISION_MAX_PROMPT_LENGTH)) {
    return { ok: false, reasonCode: 'STATE_INVALID' }
  }
  const rawQuestions = input.questions
  if (!Array.isArray(rawQuestions)) {
    return { ok: false, reasonCode: 'QUESTIONS_INVALID', detail: 'QUESTIONS_NOT_A_LIST' }
  }
  if (rawQuestions.length < 1 || rawQuestions.length > JEV_DECISION_MAX_QUESTIONS) {
    return { ok: false, reasonCode: 'QUESTIONS_INVALID', detail: 'QUESTION_COUNT_INVALID' }
  }

  const names = new Set<string>()
  const questions: NativeDecisionRequest['questions'][number][] = []
  for (const raw of rawQuestions) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, reasonCode: 'QUESTIONS_INVALID', detail: 'QUESTION_NOT_AN_OBJECT' }
    }
    const question = raw as JevDecisionQuestionInput
    if (!isBoundedNonBlankString(question.name, JEV_DECISION_MAX_NAME_LENGTH)) {
      return { ok: false, reasonCode: 'QUESTIONS_INVALID', detail: 'QUESTION_NAME_INVALID' }
    }
    if (!QUESTION_NAME_PATTERN.test(question.name) || names.has(question.name)) {
      return {
        ok: false,
        reasonCode: 'QUESTIONS_INVALID',
        detail: 'QUESTION_NAME_BAD_PATTERN_OR_DUPLICATE',
      }
    }
    if (!isBoundedNonBlankString(question.instructions, JEV_DECISION_MAX_INSTRUCTIONS_LENGTH)) {
      return { ok: false, reasonCode: 'QUESTIONS_INVALID', detail: 'QUESTION_INSTRUCTIONS_INVALID' }
    }
    names.add(question.name)

    if (question.type === 'choice') {
      const built = readChoiceQuestion(question)
      if (built === null)
        return { ok: false, reasonCode: 'QUESTIONS_INVALID', detail: 'CHOICE_INVALID' }
      questions.push(built)
    } else if (question.type === 'score') {
      const built = readScoreQuestion(question)
      if (built === null)
        return { ok: false, reasonCode: 'QUESTIONS_INVALID', detail: 'SCORE_INVALID' }
      questions.push(built)
    } else if (question.type === 'predicate') {
      if (question.choices !== undefined || question.levels !== undefined) {
        return {
          ok: false,
          reasonCode: 'QUESTIONS_INVALID',
          detail: 'PREDICATE_HAS_CHOICES_OR_LEVELS',
        }
      }
      questions.push({
        type: 'predicate',
        name: question.name,
        instructions: question.instructions,
      })
    } else {
      return { ok: false, reasonCode: 'QUESTIONS_INVALID', detail: 'QUESTION_TYPE_INVALID' }
    }
  }

  const request = {
    model: route.model,
    input: [{ type: 'text', text: state }],
    questions,
  } satisfies NativeDecisionRequest
  return { ok: true, request: Object.freeze(request) }
}

// ─── Preset requests: skill stacking and delegation ─────────────────────

/**
 * Ready-made single-question requests over Pantheon's own catalog.
 *
 * The point is speed with breadth: a free deterministic local prefilter picks
 * the skill shortlist when it can (≤ 4 skills), and Jev decides over it in one
 * typed call; when nothing pre-matches, the whole skill catalog is offered
 * instead. Both presets always include `none` — advice may abstain, and
 * `effect` stays `none` no matter what comes back.
 */
export type JevDecisionPreset = 'skills' | 'delegation'

export const JEV_DECISION_PRESETS = Object.freeze(['skills', 'delegation'] as const)

export function isJevDecisionPreset(value: unknown): value is JevDecisionPreset {
  return typeof value === 'string' && (JEV_DECISION_PRESETS as readonly string[]).includes(value)
}

/** Every canonical specialist except the orchestrator itself. */
const SPECIALIST_CHOICES: ReadonlyArray<{ value: string; description?: string }> = Object.freeze(
  PANTHEON_AGENT_CATALOG.filter((agent) => agent.id !== 'zeus').map((agent) => {
    const description = boundedCatalogDescription(agent.description)
    return description === undefined ? { value: agent.id } : { value: agent.id, description }
  }),
)

/** Catalog descriptions are short; truncate defensively at the documented bound. */
function boundedCatalogDescription(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  return value.length > JEV_DECISION_MAX_DESCRIPTION_LENGTH
    ? `${value.slice(0, JEV_DECISION_MAX_DESCRIPTION_LENGTH - 1)}…`
    : value
}

const SKILL_DESCRIPTIONS = new Map(
  PANTHEON_SKILL_CATALOG.map((entry) => [entry.id, entry.description]),
)

function choiceList(
  values: readonly string[],
  descriptions: ReadonlyMap<string, string | undefined> = SKILL_DESCRIPTIONS,
): Array<{ value: string; description?: string }> {
  return values.map((value) => {
    const description = descriptions.get(value)
    return description
      ? { value, description: description.slice(0, JEV_DECISION_MAX_DESCRIPTION_LENGTH) }
      : { value }
  })
}

/** One installed skill the host reports (`ctx.skill.list()`), bounded. */
export interface JevHostSkill {
  readonly id: string
  readonly description?: string
}

const CATALOG_SKILL_IDS = PANTHEON_SKILL_CATALOG.map((entry) => entry.id)

/** One project/forged agent (`.opencode/agents/*.md`) the host or disk reports. */
export interface JevHostAgent {
  readonly id: string
  readonly description?: string
}

/**
 * Merge project/forged agents behind the canonical specialists, deduped and
 * bounded by the choice bound minus `none`. Zeus and malformed ids are skipped.
 */
export function mergeHostAgents(
  specialists: ReadonlyArray<{ value: string; description?: string }>,
  hostAgents: readonly JevHostAgent[] | undefined,
): Array<{ value: string; description?: string }> {
  const bound = JEV_DECISION_MAX_CHOICES - 1
  const merged = [...specialists].slice(0, bound)
  if (hostAgents === undefined) return merged
  const seen = new Set(merged.map((choice) => choice.value))
  seen.add('zeus')
  const sortedHostAgents = [...hostAgents].sort((a, b) => {
    const aId = a !== null && typeof a === 'object' && typeof a.id === 'string' ? a.id : ''
    const bId = b !== null && typeof b === 'object' && typeof b.id === 'string' ? b.id : ''
    return aId < bId ? -1 : aId > bId ? 1 : 0
  })
  for (const agent of sortedHostAgents) {
    if (merged.length >= bound) break
    if (
      agent === null ||
      typeof agent !== 'object' ||
      typeof agent.id !== 'string' ||
      agent.id.length === 0 ||
      agent.id.length > JEV_DECISION_MAX_NAME_LENGTH ||
      agent.id.trim() !== agent.id ||
      agent.id === 'none' ||
      seen.has(agent.id)
    ) {
      continue
    }
    seen.add(agent.id)
    const description = boundedCatalogDescription(agent.description)
    merged.push(description === undefined ? { value: agent.id } : { value: agent.id, description })
  }
  return merged
}

/**
 * Merge host-discovered skills behind the catalog pool: the local prefilter
 * (or the whole catalog, when nothing pre-matches) always comes first, then
 * every installed skill the host reports that is not already present, until
 * the choice bound minus `none` is reached. This is what makes the preset
 * open: anything installed into the host's skill directories — Pantheon's
 * own or third-party Agent Skills — becomes decidable without Pantheon
 * knowing about it at build time. Trusting an install is the user's manual
 * act; this merger only decides among what is already trusted.
 */
export function mergeHostSkills(
  pool: readonly string[],
  hostSkills: readonly JevHostSkill[] | undefined,
  descriptions: Map<string, string | undefined>,
): Array<{ value: string; description?: string }> {
  const bound = JEV_DECISION_MAX_CHOICES - 1
  // Host skills always ride (field report beta.15): reserve one slot per
  // host-installed skill so a full-catalog fallback can never evict them.
  const catalogBound = hostSkills === undefined ? bound : Math.max(0, bound - hostSkills.length)
  const merged = [...pool].slice(0, catalogBound)
  const seen = new Set(merged)
  if (hostSkills !== undefined) {
    const sortedHostSkills = [...hostSkills].sort((a, b) => {
      const aId = a !== null && typeof a === 'object' && typeof a.id === 'string' ? a.id : ''
      const bId = b !== null && typeof b === 'object' && typeof b.id === 'string' ? b.id : ''
      return aId < bId ? -1 : aId > bId ? 1 : 0
    })
    for (const skill of sortedHostSkills) {
      if (merged.length >= bound) break
      if (
        skill === null ||
        typeof skill !== 'object' ||
        typeof skill.id !== 'string' ||
        skill.id.length === 0 ||
        skill.id.length > JEV_DECISION_MAX_NAME_LENGTH ||
        skill.id.trim() !== skill.id ||
        seen.has(skill.id)
      ) {
        continue
      }
      seen.add(skill.id)
      merged.push(skill.id)
      if (typeof skill.description === 'string' && skill.description.length > 0) {
        descriptions.set(skill.id, skill.description.slice(0, JEV_DECISION_MAX_DESCRIPTION_LENGTH))
      }
    }
  }
  return choiceList(merged, descriptions)
}

/**
 * Build a preset request: one choice question over catalog-backed options.
 * `skills` stacks the local skill shortlist (falling back to the whole
 * catalog, extended with host-installed skills); `delegation` offers every
 * canonical specialist except Zeus.
 */
export function prepareJevPresetRequest(
  route: ResolvedNativeDecisionRoute,
  mode: JevDecisionPreset,
  input: { readonly state?: unknown; readonly questions?: unknown },
  hostSkills?: readonly JevHostSkill[],
  hostAgents?: readonly JevHostAgent[],
): JevDecisionPreparation {
  if (input.questions !== undefined) return { ok: false, reasonCode: 'PRESET_INVALID' }
  const state = input.state
  if (!isBoundedNonBlankString(state, NATIVE_DECISION_MAX_PROMPT_LENGTH)) {
    return { ok: false, reasonCode: 'STATE_INVALID' }
  }

  if (mode === 'delegation') {
    const request = {
      model: route.model,
      input: [{ type: 'text', text: state }],
      questions: [
        {
          type: 'choice' as const,
          name: 'specialist',
          instructions:
            'Choose one listed specialist only when the described task clearly needs it; ' +
            'otherwise choose none. This is advisory only; nothing is dispatched.',
          choices: [
            ...mergeHostAgents(SPECIALIST_CHOICES, hostAgents),
            { value: 'none', description: 'No specialist fits the described task.' },
          ],
        },
      ],
    } satisfies NativeDecisionRequest
    return { ok: true, request: Object.freeze(request) }
  }

  // Field report beta.15 §skills: the lexical prefilter dropped the exact
  // skill the state described (codemap → none 0.88 from a prefiltered pool).
  // The local catalog is 12 entries and the choice bound is 24 — recall beats
  // a filter that saves half of $0.00003. The full local catalog + host
  // skills always ride; `candidateSource` keeps reporting which pool the
  // caller got.
  const hostHasSkills = Array.isArray(hostSkills) && hostSkills.length > 0
  const candidateSource: JevSkillCandidateSource = hostHasSkills ? 'host-skills' : 'full-catalog'
  // Keep catalog pool order deterministic regardless of query `state` so the
  // decision model's prompt/KV prefix stays cacheable across queries.
  const pool = CATALOG_SKILL_IDS
  const descriptions = new Map(PANTHEON_SKILL_CATALOG.map((entry) => [entry.id, entry.description]))
  const request = {
    model: route.model,
    input: [{ type: 'text', text: state }],
    questions: [
      {
        type: 'choice' as const,
        name: 'stack',
        instructions:
          'Choose the skills worth stacking for the described task, or none when none apply. ' +
          'This is advisory only; nothing is loaded or executed by this decision.',
        choices: [
          ...mergeHostSkills(pool, hostSkills, descriptions),
          { value: 'none', description: 'No skill stack fits the described task.' },
        ],
      },
    ],
  } satisfies NativeDecisionRequest
  return { ok: true, request: Object.freeze(request), candidateSource }
}
// ─── Response consumption ───────────────────────────────────────────────

export interface JevDecisionAdviceAnswer {
  readonly type: 'choice' | 'score' | 'predicate' | 'error'
  readonly name: string
  /** `choice` answers only, when the value is one of the question's choices. */
  readonly choice?: string
  /** `score` answers only. */
  readonly score?: number
  /** `predicate` answers only. */
  readonly probability?: number
  /** `choice` and `score` answers only, when finite in [0, 1]. */
  readonly confidence?: number
  /** `error` answers only. */
  readonly reason?: string
}

export interface JevDecisionAdvice {
  readonly answers: readonly JevDecisionAdviceAnswer[]
  /** Requested question names the host did not answer. */
  readonly missing: readonly string[]
  readonly costUsd: number | null
  readonly tokens: { readonly input: number | null; readonly output: number | null } | null
  /** Always `none`: advice never dispatches, narrows, or alters permissions. */
  readonly effect: 'none'
}

function isUnitInterval(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function answerForQuestion(
  answer: unknown,
  question: NativeDecisionRequest['questions'][number],
): JevDecisionAdviceAnswer | null {
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) return null
  const record = answer as Record<string, unknown>
  if (record.name !== question.name) return null
  if (record.type === 'error') {
    if (typeof record.reason !== 'string' || record.reason.length === 0) return null
    return { type: 'error', name: question.name, reason: record.reason }
  }
  if (record.type !== question.type) return null
  if (question.type === 'choice') {
    if (typeof record.choice !== 'string') return null
    if (!question.choices.some((option) => option.value === record.choice)) return null
    return {
      type: 'choice',
      name: question.name,
      choice: record.choice,
      ...(isUnitInterval(record.confidence) ? { confidence: record.confidence } : {}),
    }
  }
  if (question.type === 'score') {
    if (!isNonNegativeFinite(record.score)) return null
    return {
      type: 'score',
      name: question.name,
      score: record.score,
      ...(isUnitInterval(record.confidence) ? { confidence: record.confidence } : {}),
    }
  }
  if (!isUnitInterval(record.probability)) return null
  return { type: 'predicate', name: question.name, probability: record.probability }
}

/**
 * Validate one host Decisions result against the prepared request.
 *
 * Every requested question must be answered by exactly one well-typed answer;
 * a missing answer lands in `missing`, an answer whose choice is outside the
 * prepared options is dropped. The consumer copies only allowlisted fields, so
 * unbounded host metadata (`native`, extra probability rows) never reaches the
 * tool output. The result is always advice: `effect` stays `none`.
 */
export function consumeJevDecisionResult(
  response: unknown,
  request: NativeDecisionRequest,
): JevDecisionAdvice {
  const empty: JevDecisionAdvice = {
    answers: [],
    missing: request.questions.map((question) => question.name),
    costUsd: null,
    tokens: null,
    effect: 'none',
  }
  if (response === null || typeof response !== 'object' || Array.isArray(response)) return empty
  const record = response as Record<string, unknown>
  if (!Array.isArray(record.answers)) return empty

  const answers: JevDecisionAdviceAnswer[] = []
  const missing: string[] = []
  for (const question of request.questions) {
    const matches = record.answers
      .map((candidate) => answerForQuestion(candidate, question))
      .filter((answer): answer is JevDecisionAdviceAnswer => answer !== null)
    if (matches.length === 0) {
      missing.push(question.name)
      continue
    }
    // One answer per question is the host contract; duplicates are untrustworthy.
    answers.push(
      matches.length === 1
        ? (matches[0] as JevDecisionAdviceAnswer)
        : {
            type: 'error',
            name: question.name,
            reason: 'DUPLICATE_ANSWER',
          },
    )
  }

  const costUsd = isNonNegativeFinite(record.cost) ? record.cost : null
  let tokens: JevDecisionAdvice['tokens'] = null
  if (
    record.tokens !== undefined &&
    record.tokens !== null &&
    typeof record.tokens === 'object' &&
    !Array.isArray(record.tokens)
  ) {
    const usage = record.tokens as Record<string, unknown>
    tokens = {
      input: isNonNegativeFinite(usage.input) ? usage.input : null,
      output: isNonNegativeFinite(usage.output) ? usage.output : null,
    }
  }
  return Object.freeze({
    answers: Object.freeze(answers),
    missing: Object.freeze(missing),
    costUsd,
    tokens,
    effect: 'none' as const,
  })
}
