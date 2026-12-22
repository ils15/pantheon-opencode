/**
 * The deterministic local advisory decision for one turn.
 *
 * The production V2 prompt hook uses `decideLocalForTurn` only. It is
 * deterministic and local-only: no provider branch, no consent/credential/
 * permission path, no transport, no cache — the legacy provider-capable
 * `decideForTurn` and its one-call-per-turn cache were removed with the
 * direct-fetch provider runner (the native route is the explicit
 * `pantheon_jev_decide` tool, which correlates its own turn).
 */
import {
  isUserDecisionRouterEnabled,
  readUserDecisionRouterConfig,
  type UserDecisionRouterConfig,
} from '../../scripts/install/decision-router-config.mjs'
import {
  type BoundedTaskInput,
  selectDelegationWorkflow,
  type WorkflowSelection,
} from './delegation-policy.ts'
import { hasDelegationSignal, recommendLocalDecisionAgent } from './local-decision-agents.ts'
import { selectPantheonSkills } from './local-decision-skills.ts'
import { type LocalDecisionPolicy, loadLocalDecisionPolicy } from './local-orchestration.ts'

export type TurnDecisionSource = 'local'

export interface TurnDecision {
  schemaVersion: 1
  active: boolean
  source: TurnDecisionSource
  skillIds: string[]
  agent: string | null
  reasonCode: string
  /** Internal routing signal: the request looks vague/multi-concern. PR8: when
   * combined with multi-domain or high risk it forces the structured interview
   * (see `requiresStructuredInterview`); otherwise it stays advisory-only. */
  refineRecommended: boolean
  /** Deterministic domain labels derived from the request (PR8 interview gate). */
  domains?: readonly string[]
  /** Deterministic risk label derived from the request signals (PR8). */
  risk?: 'low' | 'medium' | 'high'
  /** Deterministic workflow, parallelization, and cache-preservation guidance
   * when bounded or deepwork task signals are present. */
  workflowGuidance?: WorkflowSelection
}

export interface TurnDecisionInput {
  request: unknown
  sessionID: unknown
  messageID: unknown
}

const MAX_REQUEST_LENGTH = 20_000

function inactive(reasonCode: string): TurnDecision {
  return {
    schemaVersion: 1,
    active: false,
    source: 'local',
    skillIds: [],
    agent: null,
    reasonCode,
    refineRecommended: false,
  }
}

function readConfig(): UserDecisionRouterConfig | undefined {
  try {
    return readUserDecisionRouterConfig()
  } catch {
    return undefined
  }
}

/**
 * Delegation-relevant skills per specialist (D3 fix, field reports beta.13-16:
 * a PT-Brasil delegation matched the agent lexically but starved on skills —
 * the English-lexical prefilter returned [] for the same domain). When the
 * prefilter matches nothing but an agent was selected, these curated subsets
 * of the agent's own grants keep the delegation fed. Pinned against the
 * canonical frontmatter by tests/pantheon/local-decision-turn.test.ts.
 */
const AGENT_SKILL_FALLBACK: Readonly<Record<string, readonly string[]>> = Object.freeze({
  athena: ['spec-driven-development', 'verification-planning'],
  apollo: ['codemap'],
  themis: ['code-review-checklist', 'security-hardening'],
  brontes: ['incremental-implementation', 'tdd-with-agents'],
  aphrodite: ['incremental-implementation', 'visual-review-pipeline'],
  demeter: ['incremental-implementation', 'tdd-with-agents'],
  iris: ['artifact-management', 'git-workflow-and-versioning', 'memory-bank'],
})

const FILE_COUNT_RE = /\b(\d+)\s+(?:files?|arquivos?)\b/i
const DIFF_LINES_RE = /\b(\d+)\s+(?:diff\s+)?lines?\b/i
const WORKSTREAM_COUNT_RE = /\b(\d+)\s+(?:independent\s+)?workstreams?\b/i
const FILE_PATH_RE = /(?:^|[\s`"'(])([a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+\.[a-zA-Z0-9]{1,6})\b/g

function extractBoundedTaskSignals(
  request: string,
  skillIds: readonly string[],
  agent: string | null,
  refineRecommended: boolean,
): BoundedTaskInput | undefined {
  const lowered = request.toLowerCase()
  const fileCountMatch = FILE_COUNT_RE.exec(request)
  const explicitFileCount = fileCountMatch ? Number(fileCountMatch[1]) : undefined
  const pathMatches = new Set(Array.from(request.matchAll(FILE_PATH_RE), (m) => m[1]))
  const diffMatch = DIFF_LINES_RE.exec(request)
  const estimatedDiffLines = diffMatch ? Number(diffMatch[1]) : undefined

  const hasSchemaMigration =
    /\b(schema\s+migration|database\s+migration|schema\s+change|migrate\s+table|alter\s+table|migration\s+plan|migration)\b/.test(
      lowered,
    )
  const hasAuthOrSecurityChange =
    /\b(auth|authentication|authorization|oauth|jwt|rbac|security|credential|secret|permission)\b/.test(
      lowered,
    )
  const hasBreakingApiChange =
    /\b(breaking\s+change|breaking\s+api|deprecate|remove\s+endpoint)\b/.test(lowered)
  const explicitPlanRequested =
    /\b(plan|planning|spec|specification|roadmap|design\s+doc|implementation\s+plan|rollout\s+plan|deepwork|deep-track|spec-driven|planejar|plano|especifica[cç][aã]o)\b/.test(
      lowered,
    )
  const requiresReview =
    /\b(review|audit|themis|risk\s+review|risk\s+assessment|sign\s+off|signoff|approval|cutover)\b/.test(
      lowered,
    )
  const wsMatch = WORKSTREAM_COUNT_RE.exec(request)
  const explicitWorkstreams = wsMatch ? Number(wsMatch[1]) : undefined
  const hasParallelKeyword = /\b(parallel|concurrently|in\s+parallel|independent\s+tasks)\b/.test(
    lowered,
  )
  const independentWorkstreams =
    explicitWorkstreams !== undefined ? explicitWorkstreams : hasParallelKeyword ? 2 : undefined
  const needsContextIsolation =
    /\b(isolated\s+context|context\s+isolation|broad\s+discovery|unbiased\s+review)\b/.test(lowered)
  const sharedContextHeavy =
    /\b(single\s+module|shared\s+context|tightly\s+coupled|preserve\s+cache|kv\s+cache|prompt\s+cache)\b/.test(
      lowered,
    )
  const hasFastPathSignal =
    /\b(fast-path|fast\s+path|quick\s+fix|one-liner|typo|single\s+file|small\s+edit|bounded)\b/.test(
      lowered,
    )

  const hasAnySignal =
    explicitFileCount !== undefined ||
    pathMatches.size > 0 ||
    estimatedDiffLines !== undefined ||
    hasSchemaMigration ||
    hasAuthOrSecurityChange ||
    hasBreakingApiChange ||
    explicitPlanRequested ||
    requiresReview ||
    independentWorkstreams !== undefined ||
    needsContextIsolation ||
    sharedContextHeavy ||
    hasFastPathSignal ||
    refineRecommended ||
    agent !== null ||
    skillIds.length > 0

  if (!hasAnySignal) return undefined

  const touchedFilesCount =
    explicitFileCount !== undefined
      ? explicitFileCount
      : pathMatches.size > 0
        ? pathMatches.size
        : 1

  return {
    touchedFilesCount,
    ...(estimatedDiffLines !== undefined ? { estimatedDiffLines } : {}),
    risk: hasSchemaMigration || hasAuthOrSecurityChange || hasBreakingApiChange ? 'high' : 'low',
    ...(hasSchemaMigration ? { hasSchemaMigration } : {}),
    ...(hasAuthOrSecurityChange ? { hasAuthOrSecurityChange } : {}),
    ...(hasBreakingApiChange ? { hasBreakingApiChange } : {}),
    ...(explicitPlanRequested ? { explicitPlanRequested } : {}),
    ...(refineRecommended ? { ambiguous: true } : {}),
    ...(skillIds.length > 0 ? { requiredSkills: skillIds } : {}),
    ...(requiresReview ? { requiresReview } : {}),
    ...(independentWorkstreams !== undefined ? { independentWorkstreams } : {}),
    ...(needsContextIsolation ? { needsContextIsolation } : {}),
    ...(sharedContextHeavy ? { sharedContextHeavy } : {}),
  }
}

/** Pure decision core exposed for offline tests (D3 contract).
 * @internal
 */
export function localDecisionForTest(
  request: string,
  policy: LocalDecisionPolicy | undefined,
  reasonCode: string,
): TurnDecision {
  const selection = selectPantheonSkills(request)
  const agent = hasDelegationSignal(request)
    ? recommendLocalDecisionAgent(request, policy).agent
    : null
  // D3: the prefilter is English-lexical; a PT state for the SAME domain
  // starved. When it matches nothing but the agent is known, fall back to the
  // agent's own curated grants — never an empty recommendation for a routed
  // specialist.
  const fallback = agent !== null ? AGENT_SKILL_FALLBACK[agent] : undefined
  const skillIds: string[] =
    selection.skillIds.length > 0 || fallback === undefined ? selection.skillIds : [...fallback]
  const refineRecommended = shouldRefine(request)
  const workflowSignals = extractBoundedTaskSignals(request, skillIds, agent, refineRecommended)
  const workflowGuidance =
    workflowSignals !== undefined ? selectDelegationWorkflow(workflowSignals) : undefined
  return {
    schemaVersion: 1,
    active: true,
    source: 'local',
    skillIds,
    agent,
    reasonCode,
    refineRecommended,
    domains: deriveRequestDomains(request, agent),
    risk: workflowSignals?.risk ?? 'low',
    ...(workflowGuidance !== undefined ? { workflowGuidance } : {}),
  }
}

/** Deterministic lexicon mapping the request to canonical domain labels. */
const DOMAIN_LEXICON: ReadonlyArray<readonly [string, RegExp]> = [
  ['brontes', /\b(backend|api|endpoint|rest|graphql|microservice|server|servidor|webhook)\b/i],
  ['demeter', /\b(database|schema|migration|sql|postgres|sqlite|banco de dados|persist)\w*/i],
  ['aphrodite', /\b(frontend|ui|dashboard|tela|component|componente|layout|acessibilidade)\b/i],
  [
    'themis',
    /\b(auth|autentica\w*|autoriza\w*|seguran\w*|jwt|oauth|credential|secret|permission|permiss\w*|login)\b/i,
  ],
  [
    'athena',
    /\b(arquitetura|architecture|refatora\w*|refactor|roadmap|planejamento|especifica\w*|modules?|modular)\b/i,
  ],
  [
    'apollo',
    /\b(discovery|research|investigat\w*|pesquisa|descoberta|audit\w* inventory|invent[áa]rio)\b/i,
  ],
  ['iris', /\b(memory|mem[óo]ria|adr|documenta\w*|documentation|runbook)\b/i],
]

export function deriveRequestDomains(request: string, agent: string | null): readonly string[] {
  const domains = new Set<string>()
  for (const [domain, pattern] of DOMAIN_LEXICON) {
    if (pattern.test(request)) domains.add(domain)
  }
  if (agent !== null && agent !== 'zeus') domains.add(agent)
  return [...domains]
}

const HIGH_RISK_DEEPWORK_REASONS: ReadonlySet<string> = new Set([
  'auth-or-security',
  'schema-migration',
  'breaking-api',
  'risk=high',
])

/**
 * PR8 pre-exec gate: a vague request (`refineRecommended`) that is ALSO
 * multi-domain or high-risk must go through a structured question interview
 * BEFORE dispatch. Clear single-domain low-risk requests never trigger it.
 */
export function requiresStructuredInterview(decision: TurnDecision | null | undefined): boolean {
  if (decision === null || decision === undefined || !decision.active) return false
  if (decision.refineRecommended !== true) return false
  if ((decision.domains?.length ?? 0) >= 2) return true
  if (decision.risk === 'high') return true
  const reasons = decision.workflowGuidance?.deepWork.reasons ?? []
  return reasons.some((reason) => HIGH_RISK_DEEPWORK_REASONS.has(reason))
}

/** Guidance appended to the prompt when the interview gate fires. */
export const STRUCTURED_INTERVIEW_GUIDANCE =
  '\n\n[Parallel pre-exec structured interview required BEFORE dispatch: ' +
  'this request is refine-recommended and multi-domain/high-risk. Use the native `question` tool ' +
  'to run a structured interview BEFORE dispatching any worker, then persist the outcome to the ' +
  'deepwork plan.json fields decisions_needed / done_when / out_of_scope and append journal.ndjson ' +
  'events (recordInterviewOutcome). No step depending on that spec may launch while decisions ' +
  'remain pending — the deepwork launch guard fails closed.]'

/**
 * DETERMINISTIC refinement trigger (field beta.22→23: the owner wants
 * accessibility — badly structured prompts must not degrade processing, and
 * deciding "should I refine?" via Jev is negative economics). Pure text
 * signals, no model: (a) 2+ distinct action concerns, (b) long multi-clause
 * text, AND (c) no acceptance-criteria markers. One positive concern OR the
 * long-multi-clause shape plus absent criteria fires it.
 */
const CONCERN_MARKERS: readonly string[] = [
  // EN + PT: fix / improve / redesign / create / refactor / add
  'corrigir',
  'corrija',
  'corrige',
  'arrumar',
  'arruma',
  'consertar',
  'conserta',
  'melhorar',
  'melhora',
  'refatorar',
  'refatora',
  'redesign',
  'redesenhar',
  'redesenha',
  'criar',
  'crie',
  'cria',
  'adicionar',
  'adicione',
  'adiciona',
  'implementar',
  'implementa',
  'trocar',
  'troca',
  'fix',
  'improve',
  'refactor',
  'redesign',
  'create',
  'add',
  'rewrite',
  'restructure',
]

const CRITERIA_MARKERS: readonly string[] = [
  'critério',
  'criterio',
  'critérios',
  'acceptance',
  'aceite',
  'testes de aceitação',
  'acceptance criteria',
  'done when',
  'pronto quando',
  'definition of done',
]

export function shouldRefine(request: string): boolean {
  if (typeof request !== 'string') return false
  const text = request.trim()
  if (text.length < 24) return false // a one-liner fix never refines
  const lowered = text.toLowerCase()
  if (CRITERIA_MARKERS.some((marker) => lowered.includes(marker))) return false
  // Fronteira final obrigatória: stem curto só conta como palavra inteira
  // ('cria' em 'criação' e 'fix' em 'fixture' não contam).
  const concerns = CONCERN_MARKERS.filter((marker) =>
    new RegExp(`(^|\\s|[^a-zà-ú])${marker}(?=$|[^a-zà-ú])`, 'i').test(lowered),
  ).length
  if (concerns >= 2) return true
  // Long multi-clause text with a single concern also refines (the shape of a
  // vague brief): 3+ clauses via separators.
  const clauses = text
    .split(/[,;.]|(?:\s[eE]\s)|(?:\sy\s)/)
    .filter((part) => part.trim().length > 8)
  if (concerns >= 1 && clauses.length >= 3) return true
  // Fallback conservador p/ texto SEM pontuação: 1 concern real + texto longo
  // (>=16 palavras) + >=2 conjunções soltas (' e ' / ' y '), sem depender do
  // tamanho de cada cláusula curta.
  if (concerns < 1) return false
  const words = lowered.split(/\s+/).filter((word) => word.length > 0).length
  const conjunctions = (lowered.match(/\s+(?:e|y)\s+/g) ?? []).length
  return words >= 16 && conjunctions >= 2
}

/**
 * Produce the deterministic local recommendation without entering the
 * provider, consent, credential, permission, or transport path. The legacy
 * per-turn `enabled` preference gates this advisory behavior; provider-selection
 * and egress settings do not.
 */
export async function decideLocalForTurn(input: TurnDecisionInput): Promise<TurnDecision> {
  const request = typeof input.request === 'string' ? input.request : ''
  const sessionID = typeof input.sessionID === 'string' ? input.sessionID.trim() : ''
  const messageID = typeof input.messageID === 'string' ? input.messageID.trim() : ''
  if (
    request.trim().length === 0 ||
    request.length > MAX_REQUEST_LENGTH ||
    sessionID.length === 0 ||
    messageID.length === 0
  ) {
    return inactive('INVALID_INPUT')
  }

  const config = readConfig()
  if (config === undefined || !isUserDecisionRouterEnabled(config)) return inactive('DISABLED')

  const policy = await loadLocalDecisionPolicy().catch(() => undefined)
  return localDecisionForTest(request, policy, 'LOCAL_SELECTION')
}
