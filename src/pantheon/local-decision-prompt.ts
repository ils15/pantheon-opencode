import {
  type CommandAutoroutingOptions,
  type CommandAutoroutingSuggestion,
  suggestCommandForPrompt,
} from './command-autorouting.ts'
import {
  decideLocalForTurn,
  requiresStructuredInterview,
  STRUCTURED_INTERVIEW_GUIDANCE,
  type TurnDecision,
} from './local-decision-turn.ts'
import { isPantheonSkillId } from './pantheon-decision-catalog.ts'

// The marker FORMAT stays pinned: prompts that still carry one (saved prompts,
// copied messages) short-circuit through `hasDecisionRouterMarker`.
const MARKER_PATTERN = /<!-- pantheon-decision-router:v1\b[^>]*-->/

/** The host sends the *string* `"undefined"` for absent prompt fields (F-08). */
const MEASURED_SENTINELS: ReadonlySet<string> = new Set(['undefined', 'null'])

/** Where the observed skill list came from: the prompt array, the draft, or nowhere. */
export type SkillsSource = 'none' | 'prompt' | 'draft'

/**
 * Why the skill outcome is what it is. Tokens only — no content, no count of
 * user text. Every result carries one, so an empty selection is never silent.
 */
export type PromptApplicationReason =
  | 'invalid.payload'
  | 'request.empty'
  | 'marker.present'
  | 'decision.inactive'
  | 'selection.empty'
  | 'skills.source.prompt'
  | 'skills.source.draft'
  | 'skills.source.absent'
  | 'skills.source.empty'
  | 'skills.source.unstable'
  | 'skills.selection.disjoint'
  | 'skills.synthetic.narrowed'

export interface PromptApplicationResult {
  /** Deterministic: this turn's request looks vague/multi-concern — refine first. */
  refineRecommended?: boolean
  /** PR8: structured question interview guidance was appended BEFORE dispatch. */
  interviewRequired?: boolean
  /** Always false since beta.10: the visible marker is suppressed. */
  markerApplied: boolean
  skillsFiltered: boolean
  /** Observable source of the skill list; `none` in the measured host shape (F-08). */
  skillsSource: SkillsSource
  /** Always present: explains the skill outcome, including every empty selection. */
  reason: PromptApplicationReason
  /**
   * PR15 wired at runtime: the autosuggest advisory that was appended to the
   * prompt text. Present only when a suggestion line was appended; absent on
   * abstain, kill-switch-off, or an inactive decision (prompt untouched).
   * Advisory only — `autoDispatch` stays false, nothing is ever dispatched.
   */
  commandSuggestion?: CommandAutoroutingSuggestion
}

export interface SkillSourceResolution {
  readonly skillsSource: SkillsSource
  /** Stable identifiers found in the chosen source, deduplicated, in order. */
  readonly skillIds: readonly string[]
  readonly reason: PromptApplicationReason
}

interface SkillNarrowing {
  readonly skillsFiltered: boolean
  readonly skillsSource: SkillsSource
  readonly reason: PromptApplicationReason
}

/** True when the value is the measured placeholder string, not real data. */
function isMeasuredSentinel(value: unknown): boolean {
  return typeof value === 'string' && MEASURED_SENTINELS.has(value)
}

/** Normalize a measured prompt field: a sentinel string or null means "absent". */
export function normalizeMeasuredValue(value: unknown): unknown {
  if (value === null || value === undefined) return undefined
  return isMeasuredSentinel(value) ? undefined : value
}

function skillIdentifier(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as { name?: unknown; id?: unknown; slug?: unknown }
  for (const candidate of [record.name, record.id, record.slug]) {
    if (typeof candidate === 'string' && candidate.length > 0) return candidate
  }
  return undefined
}

function identifiers(list: readonly unknown[]): { ids: string[]; unstable: boolean } {
  const ids: string[] = []
  let unstable = false
  for (const item of list) {
    const identifier = skillIdentifier(item)
    if (identifier === undefined) unstable = true
    else if (!ids.includes(identifier)) ids.push(identifier)
  }
  return { ids, unstable }
}

/**
 * Resolve the observed skill list and say where it came from.
 *
 * The prompt list wins when it is a real array. Otherwise the per-turn draft
 * (`ctx.skill.list()`, F-06) is reported as `draft`. The measured host shape
 * carries the sentinel string `"undefined"` (F-08), which is treated as absent.
 *
 * The `draft` branch has **no production caller**: the shipped prompt hook calls
 * `applyTurnDecisionToPrompt(prompt, decision)` without `skillsDraft`, and
 * `ctx.skill.list()` is never read by it. At runtime `skillsSource` is therefore
 * `none` or `prompt` only, and the `draft` source is exercised by tests alone.
 */
export function resolveSkillSource(
  promptSkills: unknown,
  draftSkills?: unknown,
): SkillSourceResolution {
  const promptList = normalizeMeasuredValue(promptSkills)
  const draftList = normalizeMeasuredValue(draftSkills)

  if (Array.isArray(promptList) && promptList.length > 0) {
    const resolved = identifiers(promptList)
    return {
      skillsSource: 'prompt',
      skillIds: resolved.ids,
      reason: resolved.unstable ? 'skills.source.unstable' : 'skills.source.prompt',
    }
  }
  if (Array.isArray(draftList) && draftList.length > 0) {
    const resolved = identifiers(draftList)
    return {
      skillsSource: 'draft',
      skillIds: resolved.ids,
      reason: resolved.unstable ? 'skills.source.unstable' : 'skills.source.draft',
    }
  }
  return {
    skillsSource: 'none',
    skillIds: [],
    reason: Array.isArray(promptList) ? 'skills.source.empty' : 'skills.source.absent',
  }
}

/**
 * Best-effort narrowing of the host's pre-resolution skill list.
 *
 * Only a real prompt array can be narrowed, and an empty advisory selection
 * must never erase skills the host or user chose. The measured host shape is
 * the sentinel string (F-08), so this is unreachable on the default path: P2 is
 * an empirical no-op there (F-09). The array shape is synthetic — never
 * observed — and its outcome is not a measured effect: PROBE-E measured no
 * effect for any `prompt.skills`/`prompt.agents` mutation (F-24), while C6 as a
 * question is closed for `skill.transform` and `prompt.text`.
 */
function narrowSkills(
  prompt: Record<string, unknown>,
  selection: readonly string[],
  draftSkills?: unknown,
): SkillNarrowing {
  const resolution = resolveSkillSource(prompt.skills, draftSkills)
  if (selection.length === 0) {
    return {
      skillsFiltered: false,
      skillsSource: resolution.skillsSource,
      reason: 'selection.empty',
    }
  }
  if (resolution.skillsSource !== 'prompt') {
    return {
      skillsFiltered: false,
      skillsSource: resolution.skillsSource,
      reason: resolution.reason,
    }
  }
  if (resolution.skillIds.length === 0) {
    return { skillsFiltered: false, skillsSource: 'prompt', reason: 'skills.source.unstable' }
  }
  const selected = new Set(selection)
  const kept = (prompt.skills as readonly unknown[]).filter((item) => {
    const identifier = skillIdentifier(item)
    return identifier !== undefined && selected.has(identifier)
  })
  if (kept.length === 0) {
    return { skillsFiltered: false, skillsSource: 'prompt', reason: 'skills.selection.disjoint' }
  }
  prompt.skills = kept
  return { skillsFiltered: true, skillsSource: 'prompt', reason: 'skills.synthetic.narrowed' }
}

/**
 * Apply an advisory decision to the host prompt payload in place. It never
 * dispatches, changes permissions, or removes a pre-existing host marker.
 * `skillsDraft` is the per-turn draft list; it is observed for `skillsSource`
 * and never applied to admission.
 *
 * The visible `<!-- pantheon-decision-router:v1 … -->` marker is SUPPRESSED
 * (1.6.2-beta.10): the host chat rendered the HTML comment to the user. The
 * router itself keeps running — shadow observation, telemetry and the
 * synthetic-shape skill guard all stay — and measured evidence showed the
 * marker was the only live prompt mutation while every measured prompt
 * mutation was a no-op (F-24, F-08/F-09), so nothing behavioral is lost.
 */
export function applyTurnDecisionToPrompt(
  prompt: unknown,
  decision: TurnDecision | null,
  skillsDraft?: unknown,
): PromptApplicationResult {
  const invalid: PromptApplicationResult = {
    markerApplied: false,
    skillsFiltered: false,
    skillsSource: 'none',
    reason: 'invalid.payload',
  }
  if (prompt === null || typeof prompt !== 'object' || Array.isArray(prompt)) return invalid
  if (decision === null || !decision.active) return { ...invalid, reason: 'decision.inactive' }
  const target = prompt as Record<string, unknown>
  const narrowing = narrowSkills(
    target,
    decision.skillIds.filter((id) => isPantheonSkillId(id)),
    skillsDraft,
  )
  // PR8 pre-exec interview: only scaffold guidance appended when the gate
  // fires (refine-recommended AND multi-domain/high-risk); idempotent — a
  // prompt already carrying the guidance is never duplicated.
  const interviewRequired = requiresStructuredInterview(decision)
  if (interviewRequired && typeof target.text === 'string') {
    if (!target.text.includes('pre-exec structured interview required')) {
      target.text = `${target.text}${STRUCTURED_INTERVIEW_GUIDANCE}`
    }
  }
  return {
    markerApplied: false,
    skillsFiltered: narrowing.skillsFiltered,
    skillsSource: narrowing.skillsSource,
    reason: narrowing.reason,
    ...(interviewRequired ? { interviewRequired: true } : {}),
  }
}

/** Marker inside the one-line autosuggest advisory; also the idempotency key. */
const COMMAND_SUGGESTION_MARKER = 'pantheon-command-suggestion:v1'

function commandSuggestionGuidance(suggestion: CommandAutoroutingSuggestion): string | null {
  if (suggestion.decision !== 'suggest') return null
  const confirmSuffix = suggestion.requiresConfirm
    ? '; explicit user confirmation required first'
    : ''
  const pinSuffix = suggestion.pinScope ? '; conversation-only non-durable pin' : ''
  if (suggestion.command) {
    return (
      `\n[${COMMAND_SUGGESTION_MARKER}] Pantheon command suggestion ` +
      `(advisory only, never dispatched): ${suggestion.command}${confirmSuffix}${pinSuffix}.`
    )
  }
  if (suggestion.councilTierHint) {
    return (
      `\n[${COMMAND_SUGGESTION_MARKER}] Pantheon tier hint ` +
      `(advisory only, never dispatched): ${suggestion.councilTierHint} tier${confirmSuffix}${pinSuffix}.`
    )
  }
  return null
}

/**
 * PR15 runtime wiring: classify `sourceText` and append a ONE-LINE advisory
 * suggestion to `prompt.text` (same idempotent marker pattern as the PR8
 * interview guidance). Returns the suggestion when a line was appended (or
 * was already present), otherwise null and leaves the prompt byte-identical.
 *
 * Abstain and kill-switch-off append NOTHING. The classifier is consulted
 * with the caller's options untouched — the production caller passes none,
 * so the real `PANTHEON_COMMAND_AUTOSUGGEST` env is honored at runtime, even
 * for keyword-override prompts. Nothing is ever dispatched from here.
 */
export function applyCommandSuggestionToPrompt(
  prompt: unknown,
  sourceText: unknown,
  options?: CommandAutoroutingOptions,
): CommandAutoroutingSuggestion | null {
  try {
    if (prompt === null || typeof prompt !== 'object' || Array.isArray(prompt)) return null
    if (typeof sourceText !== 'string' || sourceText.trim().length === 0) return null
    const target = prompt as Record<string, unknown>
    if (typeof target.text !== 'string') return null
    const suggestion = suggestCommandForPrompt(sourceText, options ?? {})
    const guidance = commandSuggestionGuidance(suggestion)
    if (guidance === null) return null
    if (!target.text.includes(COMMAND_SUGGESTION_MARKER)) {
      target.text = `${target.text}${guidance}`
    }
    return suggestion
  } catch {
    return null
  }
}

/** True when the prompt already carries a decision-router marker. */
export function hasDecisionRouterMarker(text: unknown): boolean {
  return typeof text === 'string' && MARKER_PATTERN.test(text)
}

/** Apply the local advisory selector while keeping provider egress out of this route. */
export async function applyDecisionRouterToPrompt(
  admission: unknown,
  requestText?: string,
  autosuggestOptions?: CommandAutoroutingOptions,
): Promise<PromptApplicationResult> {
  const none = (reason: PromptApplicationReason): PromptApplicationResult => ({
    markerApplied: false,
    skillsFiltered: false,
    skillsSource: 'none',
    reason,
  })
  if (admission === null || typeof admission !== 'object' || Array.isArray(admission)) {
    return none('invalid.payload')
  }
  const event = admission as { sessionID?: unknown; messageID?: unknown; prompt?: unknown }
  const prompt = event.prompt
  if (prompt === null || typeof prompt !== 'object' || Array.isArray(prompt)) {
    return none('invalid.payload')
  }
  const promptText = (prompt as { text?: unknown }).text
  if (typeof promptText !== 'string' || promptText.trim().length === 0) {
    return none('request.empty')
  }
  const text =
    typeof requestText === 'string' && requestText.trim().length > 0 ? requestText : promptText
  if (hasDecisionRouterMarker(text)) return none('marker.present')
  try {
    const decision = await decideLocalForTurn({
      request: text,
      sessionID: event.sessionID,
      messageID: event.messageID,
    })
    const applied = applyTurnDecisionToPrompt(prompt, decision)
    // PR15 wiring at this existing seam (the plugin prompt hook's only
    // decision-router entry): append the autosuggest advisory after the
    // turn-decision application, mirroring the interview-guidance guard —
    // an inactive decision appends nothing. `TurnDecision` carries no
    // gateStatus field, so the classifier runs on prompt text only here;
    // its gate branch remains for programmatic consumers. `autosuggestOptions`
    // is undefined in production, so the real process env kill-switch applies.
    if (!decision.active) return applied
    const commandSuggestion = applyCommandSuggestionToPrompt(prompt, text, autosuggestOptions)
    return commandSuggestion ? { ...applied, commandSuggestion } : applied
  } catch {
    return none('invalid.payload')
  }
}
