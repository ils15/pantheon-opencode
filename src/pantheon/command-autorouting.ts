/**
 * Command autorouting — deterministic, abstain-by-default SUGGESTIONS.
 *
 * Intent-based suggestion only, following the local decision router's
 * contract (`local-decision-router.ts` abstains on ambiguity, zeus, and open
 * gates; `local-decision-tool.ts` is advisory and never dispatches): this
 * module classifies prompt text into a possible Pantheon command or council
 * tier hint, or abstains. It never dispatches, never asks the user anything,
 * and never replaces `/pantheon` council semantics — council/Zeus intent
 * suggests `/pantheon` itself. `suggestTierUp` is data for the consumer's
 * `question` path, not a question this module asks.
 *
 * Pure module: no fs, no plugin imports, no clock, no randomness.
 */

/** Explicit kill-switch. Unset (or any value except 0/false/off/no) keeps suggestions ON. */
export const COMMAND_AUTOSUGGEST_ENV = 'PANTHEON_COMMAND_AUTOSUGGEST'
export const COMMAND_AUTOROUTING_POLICY_VERSION = 'command-autorouting/v1'

export type CouncilTierHint = 'council' | 'teamwork'
export type CommandGateStatus =
  | 'none'
  | 'review_required'
  | 'human_approval_required'
  | 'unresolved'

export interface CommandOverrideSignal {
  kind: 'keyword-override'
  phrase: string
}

export interface CommandAutoroutingInput {
  prompt: string
  files?: readonly string[]
  riskHints?: readonly string[]
  gateStatus?: CommandGateStatus
}

export interface CommandAutoroutingOptions {
  /** Explicit kill-switch for programmatic consumers; wins over the env var. */
  autoSuggest?: boolean
  env?: Readonly<Record<string, string | undefined>>
}

export interface CommandAutoroutingSuggestion {
  schemaVersion: 1
  policyVersion: typeof COMMAND_AUTOROUTING_POLICY_VERSION
  decision: 'suggest' | 'abstain'
  /** Slash command to suggest (e.g. `/pantheon-audit`), or null when abstaining / hint-only. */
  command: string | null
  councilTierHint: CouncilTierHint | null
  confidence: number
  reasons: readonly string[]
  overrideSignal: CommandOverrideSignal | null
  /** True only for forge: the consumer MUST get explicit user confirmation first. */
  requiresConfirm: boolean
  /** Focus only: the pin is conversation-only and non-durable. */
  pinScope: 'conversation-only-non-durable' | null
  notice: string | null
  /** Ambiguous abstention only: data inviting the consumer to tier up via `question`. */
  suggestTierUp: boolean
  /** Invariant guard: suggestions never dispatch anything by themselves. */
  autoDispatch: false
}

type DomainId = 'audit' | 'deepwork' | 'focus' | 'forge' | 'council' | 'teamwork'

const DOMAIN_ORDER: readonly DomainId[] = [
  'audit',
  'deepwork',
  'focus',
  'forge',
  'council',
  'teamwork',
]

interface DomainSignal {
  domain: DomainId
  label: string
  pattern: RegExp
}

// Deterministic signal table over normalized text (lowercase, diacritics folded).
// PT-BR entries use post-fold forms (segurança -> seguranca) and count one hit
// each, mirroring their EN equivalents above/below.
const SIGNALS: readonly DomainSignal[] = [
  { domain: 'audit', label: 'audit', pattern: /\baudit\b/ },
  { domain: 'audit', label: 'security', pattern: /\bsecurity\b/ },
  { domain: 'audit', label: 'owasp', pattern: /\bowasp\b/ },
  { domain: 'audit', label: 'vulnerabilities', pattern: /vulnerabilit/ },
  { domain: 'audit', label: 'penetration test', pattern: /\bpenetration test\b|\bpen test\b/ },
  { domain: 'audit', label: 'auditar', pattern: /\bauditar\b|\bauditando\b|\bauditoria\b/ },
  { domain: 'audit', label: 'seguranca', pattern: /\bseguranca\b/ },
  { domain: 'audit', label: 'revisao de seguranca', pattern: /\brevisao de seguranca\b/ },
  { domain: 'audit', label: 'vulnerabilidades', pattern: /\bvulnerabilidades?\b/ },
  { domain: 'deepwork', label: 'multi-phase', pattern: /multi[-\s]phase/ },
  { domain: 'deepwork', label: 'deepwork', pattern: /\bdeepwork\b/ },
  { domain: 'deepwork', label: 'checkpoints', pattern: /\bcheckpoint/ },
  {
    domain: 'deepwork',
    label: 'multi-session',
    pattern: /multi[-\s]session|across (multiple )?sessions/,
  },
  { domain: 'deepwork', label: '10+ turns', pattern: /\b10\+\s*turns\b/ },
  { domain: 'deepwork', label: 'projeto grande', pattern: /\bprojeto grande\b/ },
  { domain: 'deepwork', label: 'varias etapas', pattern: /\bvarias etapas\b/ },
  { domain: 'deepwork', label: 'refatoracao completa', pattern: /\brefatoracao completa\b/ },
  { domain: 'deepwork', label: 'migracao completa', pattern: /\bmigracao completa\b/ },
  {
    domain: 'focus',
    label: 'pin the goal',
    pattern: /\bpin\b.{0,40}\b(goal|objective|objetivo)\b/,
  },
  {
    domain: 'focus',
    label: 'session goal',
    pattern: /\b(session goal|goal for this (session|conversation))\b/,
  },
  { domain: 'focus', label: 'stay focused', pattern: /\bstay focused\b|\bkeep focus\b/ },
  { domain: 'focus', label: 'this conversation only', pattern: /\bthis conversation only\b/ },
  { domain: 'focus', label: 'esta conversa', pattern: /\besta (conversa|sessao)\b/ },
  { domain: 'focus', label: 'focar', pattern: /\bfocar\b/ },
  { domain: 'focus', label: 'manter foco', pattern: /\bmanter (o )?foco\b/ },
  {
    domain: 'focus',
    label: 'foco na sessao/conversa',
    pattern: /\bfoco (na|nessa|nesta) (sessao|conversa)\b/,
  },
  {
    domain: 'forge',
    label: 'forge an agent',
    pattern: /\bforge\b.{0,40}\b(agent|specialist|agente|especialista)\b/,
  },
  {
    domain: 'forge',
    label: 'create a specialist agent',
    pattern: /\bcreate (a |an )?(custom |new )?(specialist|agent)\b/,
  },
  { domain: 'forge', label: 'custom agent', pattern: /\bcustom (specialist|agent)\b/ },
  {
    domain: 'forge',
    label: 'scaffold a specialist',
    pattern: /\bscaffold\b.{0,30}\b(specialist|agent)\b/,
  },
  {
    domain: 'forge',
    label: 'crie um agente',
    pattern: /\bcri(e|ar|e um)\b.{0,30}\b(agente|especialista)\b/,
  },
  { domain: 'forge', label: 'novo agente', pattern: /\b(novo|nova) (agente|especialista)\b/ },
  {
    domain: 'forge',
    label: 'gerar um agente',
    pattern: /\bgerar\b.{0,30}\b(agente|especialista)\b/,
  },
  { domain: 'forge', label: 'um agente', pattern: /\bum (agente|especialista)\b/ },
  { domain: 'council', label: 'council', pattern: /\bcouncil\b/ },
  { domain: 'council', label: 'zeus', pattern: /\bzeus\b/ },
  {
    domain: 'council',
    label: 'multiple perspectives',
    pattern: /multiple perspectives|multi[-\s]perspective/,
  },
  { domain: 'council', label: 'trade-off', pattern: /trade[-\s]off/ },
  {
    domain: 'council',
    label: 'architectural decision',
    pattern: /architectur(e|al) (decision|trade[-\s]off)/,
  },
  {
    domain: 'council',
    label: 'multi-specialist synthesis',
    pattern: /multi[-\s]specialist (synthesis|decision|council)/,
  },
  { domain: 'council', label: 'conselho', pattern: /\bconselho\b/ },
  { domain: 'council', label: 'debater', pattern: /\bdebater\b/ },
  {
    domain: 'council',
    label: 'decisao colegiada/coletiva',
    pattern: /\bdecisao (colegiada|coletiva)\b/,
  },
  { domain: 'teamwork', label: 'teamwork', pattern: /\bteamwork\b/ },
  {
    domain: 'teamwork',
    label: 'parallel specialists',
    pattern: /parallel specialists|specialists in parallel/,
  },
  { domain: 'teamwork', label: 'mass ulw', pattern: /\bmass ulw\b/ },
  { domain: 'teamwork', label: 'trabalho em equipe', pattern: /\btrabalho em equipe\b/ },
  { domain: 'teamwork', label: 'em equipe', pattern: /\bem equipe\b/ },
  { domain: 'teamwork', label: 'time de agentes', pattern: /\btime de agentes\b/ },
]

// Explicit trigger phrases. The earliest-occurring phrase wins; it is recorded
// as a typed override signal and boosts its target — it still never dispatches.
const OVERRIDE_PHRASES: readonly { phrase: string; target: DomainId }[] = [
  { phrase: 'council mode', target: 'council' },
  { phrase: 'mass ulw', target: 'teamwork' },
  { phrase: 'teamwork', target: 'teamwork' },
]
const OVERRIDE_EFFECTIVE_BOOST = 2
const OVERRIDE_CONFIDENCE_BOOST = 0.15
const DISABLED_VALUES = new Set(['0', 'false', 'off', 'no'])

export function isCommandAutosuggestEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  try {
    const raw = (env[COMMAND_AUTOSUGGEST_ENV] ?? '').trim().toLowerCase()
    return !DISABLED_VALUES.has(raw)
  } catch {
    return false
  }
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

function baseSuggestion(
  overrides: Partial<CommandAutoroutingSuggestion>,
): CommandAutoroutingSuggestion {
  return {
    schemaVersion: 1,
    policyVersion: COMMAND_AUTOROUTING_POLICY_VERSION,
    decision: 'abstain',
    command: null,
    councilTierHint: null,
    confidence: 0,
    reasons: [],
    overrideSignal: null,
    requiresConfirm: false,
    pinScope: null,
    notice: null,
    suggestTierUp: false,
    autoDispatch: false,
    ...overrides,
  }
}

function abstain(reasons: readonly string[], extra: Partial<CommandAutoroutingSuggestion> = {}) {
  return baseSuggestion({ ...extra, decision: 'abstain', command: null, reasons })
}

function findOverrideSignal(
  text: string,
): { signal: CommandOverrideSignal; target: DomainId } | null {
  let best: { signal: CommandOverrideSignal; target: DomainId; index: number } | null = null
  for (const { phrase, target } of OVERRIDE_PHRASES) {
    const index = text.indexOf(phrase)
    if (index >= 0 && (best === null || index < best.index)) {
      best = { signal: { kind: 'keyword-override', phrase }, target, index }
    }
  }
  return best
}

interface DomainScore {
  domain: DomainId
  labels: string[]
  hits: number
  effectiveHits: number
}

function scoreDomains(text: string, overrideTarget: DomainId | null): DomainScore[] {
  const scores = new Map<DomainId, DomainScore>()
  for (const domain of DOMAIN_ORDER) {
    scores.set(domain, { domain, labels: [], hits: 0, effectiveHits: 0 })
  }
  for (const signal of SIGNALS) {
    if (signal.pattern.test(text)) {
      const score = scores.get(signal.domain) as DomainScore
      score.labels.push(signal.label)
      score.hits += 1
    }
  }
  const ranked = [...scores.values()].map((score) => ({
    ...score,
    effectiveHits: score.hits + (overrideTarget === score.domain ? OVERRIDE_EFFECTIVE_BOOST : 0),
  }))
  ranked.sort(
    (a, b) =>
      b.effectiveHits - a.effectiveHits ||
      b.hits - a.hits ||
      DOMAIN_ORDER.indexOf(a.domain) - DOMAIN_ORDER.indexOf(b.domain),
  )
  return ranked
}

function confidenceFor(winner: DomainScore, overrideTarget: DomainId | null): number {
  if (winner.hits === 0) return 0
  const base = Math.min(0.95, 0.55 + 0.15 * (winner.hits - 1))
  const boosted = overrideTarget === winner.domain ? base + OVERRIDE_CONFIDENCE_BOOST : base
  return Math.round(Math.min(0.95, boosted) * 100) / 100
}

function evaluate(input: CommandAutoroutingInput): CommandAutoroutingSuggestion {
  const segments = [input.prompt, ...(input.files ?? []), ...(input.riskHints ?? [])]
  if (!segments.every((segment) => typeof segment === 'string')) {
    return abstain(['invalid input: prompt, files and riskHints must be strings'])
  }
  const text = normalize(segments.join(' '))
  if (text.length === 0) {
    return abstain(['no confident command intent signals'])
  }

  // An open review/approval gate abstains — suggestions never route around a
  // gate (mirrors the local decision router's GATE_OPEN behavior).
  if (input.gateStatus === 'review_required' || input.gateStatus === 'human_approval_required') {
    return abstain([`gate open (${input.gateStatus}): abstaining instead of suggesting`])
  }

  const override = findOverrideSignal(text)
  const ranked = scoreDomains(text, override?.target ?? null)
  const winner = ranked[0] as DomainScore
  const runnerUp = ranked[1] as DomainScore
  const confidence = confidenceFor(winner, override?.target ?? null)
  const hitReasons = winner.labels.map((label) => `matched ${winner.domain} signal "${label}"`)
  const overrideReason = override
    ? [`explicit override phrase "${override.signal.phrase}" boosts ${override.target}`]
    : []

  if (winner.hits === 0) {
    return abstain(['no confident command intent signals'], {
      overrideSignal: override?.signal ?? null,
    })
  }

  // Ambiguous multi-signal intent abstains; suggestTierUp is data for the
  // consumer's question path only. This is also what keeps council/Zeus
  // intent from ever being replaced by a competing command suggestion.
  if (runnerUp.effectiveHits > 0 && winner.effectiveHits - runnerUp.effectiveHits < 2) {
    return abstain(
      [
        `ambiguous intent: ${winner.domain} and ${runnerUp.domain} signals are too close`,
        ...overrideReason,
      ],
      { confidence, suggestTierUp: true, overrideSignal: override?.signal ?? null },
    )
  }

  const reasons = [...hitReasons, ...overrideReason]
  switch (winner.domain) {
    case 'audit':
      return baseSuggestion({
        decision: 'suggest',
        command: '/pantheon-audit',
        confidence,
        reasons,
        overrideSignal: override?.signal ?? null,
      })
    case 'deepwork':
      return baseSuggestion({
        decision: 'suggest',
        command: '/pantheon-deepwork',
        confidence,
        reasons,
        overrideSignal: override?.signal ?? null,
      })
    case 'council':
      return baseSuggestion({
        decision: 'suggest',
        command: '/pantheon',
        councilTierHint: 'council',
        confidence,
        reasons,
        overrideSignal: override?.signal ?? null,
      })
    case 'teamwork':
      // Hint-only by design: teamwork is a council tier hint; `command` stays
      // null here (the /pantheon-teamwork command itself is invoked explicitly).
      return baseSuggestion({
        decision: 'suggest',
        command: null,
        councilTierHint: 'teamwork',
        confidence,
        reasons,
        overrideSignal: override?.signal ?? null,
      })
    case 'focus':
      return baseSuggestion({
        decision: 'suggest',
        command: '/pantheon-focus',
        confidence,
        reasons,
        overrideSignal: override?.signal ?? null,
        pinScope: 'conversation-only-non-durable',
        notice:
          'Conversation-only pin: /pantheon-focus anchors this goal for this conversation only — non-durable, not saved to memory or files, and it does not survive compaction or a new session.',
      })
    case 'forge':
      return baseSuggestion({
        decision: 'suggest',
        command: '/pantheon-forge',
        confidence,
        reasons: [
          ...reasons,
          'forge suggestions require explicit confirmation from the user before any scaffolding',
        ],
        overrideSignal: override?.signal ?? null,
        requiresConfirm: true,
      })
  }
}

/**
 * Suggest (never dispatch) a Pantheon command or council tier hint for a
 * prompt, or abstain. Accepts a bare prompt string or a structured input
 * carrying file names, risk hints, and gate status. Default ON; the
 * `PANTHEON_COMMAND_AUTOSUGGEST=0` kill-switch (or `autoSuggest: false`)
 * disables every suggestion.
 */
export function suggestCommandForPrompt(
  input: string | CommandAutoroutingInput,
  options: CommandAutoroutingOptions = {},
): CommandAutoroutingSuggestion {
  try {
    const enabled =
      typeof options.autoSuggest === 'boolean'
        ? options.autoSuggest
        : isCommandAutosuggestEnabled(options.env ?? process.env)
    if (!enabled) {
      return abstain([
        `auto-suggest disabled by kill-switch (${COMMAND_AUTOSUGGEST_ENV}=0): no suggestions`,
      ])
    }
    const structured: CommandAutoroutingInput =
      typeof input === 'string' ? { prompt: input } : input
    if (structured === null || typeof structured !== 'object') {
      return abstain(['invalid input: expected a prompt string or structured input'])
    }
    return evaluate(structured)
  } catch {
    // Malformed accessors are invalid data; never suggest on failure.
    return abstain(['invalid input: malformed prompt input'])
  }
}

/**
 * Bounded in-memory slash-command usage counter (privacy-safe aggregate).
 *
 * Chosen as the primary usage-evidence mechanism INSTEAD of a `command` token
 * in the decision-telemetry allowlist (`decision-telemetry.ts`): telemetry is
 * a per-event sanitisation sink with a closed schema, so a token there would
 * record events, not an aggregate, and still need a second aggregation layer
 * (plus schema churn for every consumer). This counter is aggregate-only by
 * construction: canonical command name -> invocation count, in memory for
 * this process, never persisted in this slice.
 *
 * Privacy contract: only a bare command token (`/pantheon-audit`, length-
 * bounded) is accepted — anything else (spaces, `--args`, prompt text,
 * non-strings) is ignored outright, so arguments can never enter a key.
 * Known short aliases resolve to their canonical command, so evidence for a
 * command is never fragmented across `/teamwork` vs `/pantheon-teamwork`;
 * the plugin's `draft.add` execute closure additionally passes the canonical
 * `cmd.name` directly (alias registrations share that closure).
 */
export const COMMAND_USAGE_MAX_DISTINCT_KEYS = 64

const COMMAND_USAGE_TOKEN_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/

const COMMAND_ALIAS_TO_CANONICAL: Readonly<Record<string, string>> = Object.freeze({
  teamwork: 'pantheon-teamwork',
  focus: 'pantheon-focus',
  forge: 'pantheon-forge',
  audit: 'pantheon-audit',
})

const commandUsageCounts = new Map<string, number>()

/** Record one slash-command invocation by canonical name only. Never throws. */
export function recordCommandInvocation(canonicalName: unknown): void {
  try {
    if (typeof canonicalName !== 'string') return
    const token = canonicalName.trim().replace(/^\//, '').toLowerCase()
    if (!COMMAND_USAGE_TOKEN_PATTERN.test(token)) return
    const canonical = COMMAND_ALIAS_TO_CANONICAL[token] ?? token
    const current = commandUsageCounts.get(canonical)
    if (current !== undefined) {
      commandUsageCounts.set(canonical, current + 1)
      return
    }
    if (commandUsageCounts.size >= COMMAND_USAGE_MAX_DISTINCT_KEYS) return
    commandUsageCounts.set(canonical, 1)
  } catch {
    // The counter must never throw into the command dispatch path.
  }
}

/** Frozen snapshot of canonical-name -> count. Mutating it cannot poison the counter. */
export function getCommandUsageCounts(): Readonly<Record<string, number>> {
  return Object.freeze(Object.fromEntries(commandUsageCounts))
}

/** Test/diagnostic helper: clear all recorded counts. */
export function resetCommandUsageCounts(): void {
  commandUsageCounts.clear()
}
