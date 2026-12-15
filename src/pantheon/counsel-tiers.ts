/**
 * Tiered council (PR8 components C + D): typed CounselQuestion, the
 * signal->tier decision table driven by the Jev modes (`ask`/`rank`/`verify`,
 * always injected — never a live provider call from this library), blind
 * first-round ballots with risk-quorum, Tier-2 adversarial panels with
 * Magentic Task Ledger + Progress Ledger, and SHA-256 counsel receipts
 * persisted through the PR17 `PolicyGate.recordJevReceipt` seam (PR13 store).
 *
 * Hard rules encoded here:
 * - router-abstain / ambiguous signals NEVER dispatch silently: the outcome
 *   is `ask-first` (native `question`) regardless of any Jev proposal;
 * - budget exhaustion downgrades to Tier-0 advisory (PR17 PolicyGate caps);
 * - a high-confidence BLOCK vetoes quorum at every risk tier;
 * - escalation only ever PROPOSES a Jev `ask` — it never auto-dispatches.
 *
 * @module pantheon/counsel-tiers
 */
import { computeActionHash } from './approval-checkpoint-store.ts'

export type JevMode = 'ask' | 'rank' | 'verify'
export type CounselRisk = 'low' | 'medium' | 'high'
export type CounselTier = 0 | 1 | 2

/** Typed, auto-generated council question (never hand-picked tiers). */
export interface CounselQuestion {
  readonly schemaVersion: 1
  readonly objective: string
  readonly domains: readonly string[]
  readonly risk: CounselRisk
  readonly constraints: readonly string[]
  readonly decisionsNeeded: readonly string[]
  readonly evidencePolicy: string
  readonly ballotOptions: readonly string[]
}

export interface BuildCounselQuestionInput {
  readonly objective: string
  readonly domains: readonly string[]
  readonly risk?: CounselRisk
  readonly constraints?: readonly string[]
  readonly decisionsNeeded?: readonly string[]
  readonly evidencePolicy?: string
  readonly ballotOptions?: readonly string[]
}

export function buildCounselQuestion(input: BuildCounselQuestionInput): CounselQuestion {
  return {
    schemaVersion: 1,
    objective: input.objective,
    domains: [...input.domains],
    risk: input.risk ?? 'low',
    constraints: [...(input.constraints ?? [])],
    decisionsNeeded: [...(input.decisionsNeeded ?? [])],
    evidencePolicy: input.evidencePolicy ?? 'falsifiable-claims',
    ballotOptions: [...(input.ballotOptions ?? ['approve', 'reject', 'abstain'])],
  }
}

export type CounselQuestionValidation =
  | { readonly ok: true; readonly question: CounselQuestion }
  | { readonly ok: false; readonly reasons: readonly string[] }

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
}

export function validateCounselQuestion(value: unknown): CounselQuestionValidation {
  const reasons: string[] = []
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reasons: ['question must be an object'] }
  }
  const q = value as Record<string, unknown>
  if (q.schemaVersion !== 1) reasons.push('schemaVersion must be 1')
  if (typeof q.objective !== 'string' || q.objective.trim() === '')
    reasons.push('objective required')
  if (!isStringArray(q.domains) || q.domains.length === 0)
    reasons.push('domains must be a non-empty string array')
  if (q.risk !== 'low' && q.risk !== 'medium' && q.risk !== 'high')
    reasons.push('risk must be low|medium|high')
  if (!isStringArray(q.constraints)) reasons.push('constraints must be a string array')
  if (!isStringArray(q.decisionsNeeded)) reasons.push('decisionsNeeded must be a string array')
  if (typeof q.evidencePolicy !== 'string' || q.evidencePolicy.trim() === '')
    reasons.push('evidencePolicy required')
  if (
    !isStringArray(q.ballotOptions) ||
    !q.ballotOptions.includes('approve') ||
    !q.ballotOptions.includes('reject') ||
    !q.ballotOptions.includes('abstain')
  ) {
    reasons.push('ballotOptions must include approve/reject/abstain')
  }
  if (reasons.length > 0) return { ok: false, reasons }
  return {
    ok: true,
    question: {
      schemaVersion: 1,
      objective: q.objective as string,
      domains: q.domains as string[],
      risk: q.risk as CounselRisk,
      constraints: q.constraints as string[],
      decisionsNeeded: q.decisionsNeeded as string[],
      evidencePolicy: q.evidencePolicy as string,
      ballotOptions: q.ballotOptions as string[],
    },
  }
}

// ---------------------------------------------------------------- signal -> tier

export interface CounselSignals {
  readonly risk?: CounselRisk
  readonly domainsCount?: number
  readonly irreversible?: boolean
  readonly deepwork?: boolean
  readonly budgetExhausted?: boolean
  /** Manual "broad council" request — an input signal, never required. */
  readonly manualOverride?: boolean
  readonly routerAbstain?: boolean
  readonly ambiguous?: boolean
}

export interface JevDecideInput {
  readonly mode: JevMode
  readonly question: CounselQuestion
  readonly labels: readonly string[]
  readonly signals: CounselSignals
}

/** Injected Jev decider (tests stub it; production wires pantheon_jev_decide). */
export type JevDecideFn = (input: JevDecideInput) => string | { readonly label: string }

export interface CounselTierDecision {
  readonly tier: CounselTier | null
  readonly action: 'dispatch' | 'ask-first'
  readonly broad: boolean
  readonly mode: JevMode
  readonly reason: string
  readonly jevLabel?: string
}

function callJev(jevDecide: JevDecideFn | undefined, input: JevDecideInput): string | undefined {
  if (jevDecide === undefined) return undefined
  const out = jevDecide(input)
  return typeof out === 'string' ? out : out.label
}

/**
 * Signal->decision table (D). Order matters: budget downgrade first, then
 * the never-silent abstain rule, then Tier-2 irreversibility, manual
 * override, multi-domain breadth, and single-domain risk.
 */
export function decideCounselTier(
  question: CounselQuestion,
  signals: CounselSignals = {},
  deps?: { readonly jevDecide?: JevDecideFn },
): CounselTierDecision {
  const risk: CounselRisk = signals.risk ?? question.risk
  const domainsCount = signals.domainsCount ?? question.domains.length

  if (signals.budgetExhausted === true) {
    return {
      tier: 0,
      action: 'dispatch',
      broad: false,
      mode: 'ask',
      reason: 'budget-exhausted: Tier0 advisory downgrade (PolicyGate reserve denied)',
    }
  }

  if (signals.routerAbstain === true || signals.ambiguous === true) {
    // Consult Jev for a PROPOSAL only; dispatch stays blocked until the
    // native question is answered — never silent dispatch on abstain.
    const proposal = callJev(deps?.jevDecide, {
      mode: 'ask',
      question,
      labels: ['tier-0', 'tier-1', 'tier-2'],
      signals,
    })
    return {
      tier: null,
      action: 'ask-first',
      broad: false,
      mode: 'ask',
      reason: 'router-abstain/ambiguous: ask via native question before any dispatch',
      ...(proposal !== undefined ? { jevLabel: proposal } : {}),
    }
  }

  if (signals.irreversible === true || signals.deepwork === true) {
    const verdict = callJev(deps?.jevDecide, {
      mode: 'verify',
      question,
      labels: ['verified', 'blocked'],
      signals,
    })
    return {
      tier: 2,
      action: 'dispatch',
      broad: true,
      mode: 'verify',
      reason: 'irreversible/deepwork: Tier2 milestone adversarial council',
      ...(verdict !== undefined ? { jevLabel: verdict } : {}),
    }
  }

  if (signals.manualOverride === true) {
    return {
      tier: 1,
      action: 'dispatch',
      broad: true,
      mode: 'rank',
      reason: 'manual override ("broad council") input signal: Tier1 broad',
    }
  }

  if (domainsCount >= 2) {
    return {
      tier: 1,
      action: 'dispatch',
      broad: true,
      mode: 'rank',
      reason: 'multi-domain: Tier1 broad counselor council',
    }
  }

  if (risk === 'high' || risk === 'medium') {
    return {
      tier: 1,
      action: 'dispatch',
      broad: false,
      mode: 'rank',
      reason: `single-domain ${risk}-risk: Tier1 narrow counselor council`,
    }
  }

  return {
    tier: 0,
    action: 'dispatch',
    broad: false,
    mode: 'ask',
    reason: 'single-domain low-risk: Tier0 inline specialist council',
  }
}

// ---------------------------------------------------------------- calibration + receipts

export interface StrategyWeightHit {
  readonly agent: string
  readonly status: string
  readonly success_rate: number
}

/** proven preferred at its real rate; anti_pattern weight 0 (avoided). */
export function calibrationWeights(
  hits: readonly StrategyWeightHit[],
): ReadonlyMap<string, number> {
  const weights = new Map<string, number>()
  for (const hit of hits) {
    if (hit.status === 'anti_pattern') {
      weights.set(hit.agent, 0)
    } else if (hit.status === 'proven') {
      weights.set(hit.agent, Math.min(1, Math.max(0, hit.success_rate)))
    } else {
      weights.set(hit.agent, Math.min(0.75, hit.success_rate * 0.5 + 0.25))
    }
  }
  return weights
}

/** Rank candidates by calibration weight; zero-weight (anti_pattern) excluded. */
export function rankCounselors(
  candidates: readonly string[],
  weights: ReadonlyMap<string, number>,
): string[] {
  return [...new Set(candidates)]
    .filter((agent) => (weights.get(agent) ?? 0.5) > 0)
    .sort((a, b) => {
      const diff = (weights.get(b) ?? 0.5) - (weights.get(a) ?? 0.5)
      return diff !== 0 ? diff : a.localeCompare(b)
    })
}

export interface CounselReceiptRecorder {
  recordJevReceipt(input: {
    readonly sessionID: string
    readonly decision: string
    readonly verdict: string
    readonly effect: string
    readonly inputHash: string
    readonly policyVersion?: number
    readonly input?: unknown
  }): unknown
}

export interface IssuedCounselReceipt {
  readonly hash: string
  readonly receipt?: unknown
}

/**
 * SHA-256 receipt over {signals, decision, policyVersion, sessionID}.
 * When a PolicyGate-shaped recorder is injected the receipt is persisted
 * into the PR13 decision store (advisory only — confers no approval).
 */
export function issueCounselReceipt(
  input: {
    readonly signals: unknown
    readonly decision: string
    readonly policyVersion: number
    readonly sessionID: string
  },
  recorder?: CounselReceiptRecorder,
): IssuedCounselReceipt {
  const hash = computeActionHash({
    signals: input.signals,
    decision: input.decision,
    policyVersion: input.policyVersion,
    sessionID: input.sessionID,
  })
  if (recorder === undefined) return { hash }
  const receipt = recorder.recordJevReceipt({
    sessionID: input.sessionID,
    decision: input.decision,
    verdict: input.decision.split(':').slice(1).join(':') || 'advisory',
    effect: 'advisory',
    inputHash: hash,
    policyVersion: input.policyVersion,
    input: { signals: input.signals, decision: input.decision },
  })
  return receipt === undefined ? { hash } : { hash, receipt }
}

// ---------------------------------------------------------------- ballots + quorum

export type BallotVerdict = 'approve' | 'reject' | 'abstain'

export interface CounselBallot {
  readonly counselor: string
  readonly verdict: BallotVerdict
  readonly confidence: number
  readonly evidenceRefs: readonly string[]
  readonly falsifiableClaim: string
}

export function validateBallot(
  value: unknown,
):
  | { readonly ok: true; readonly ballot: CounselBallot }
  | { readonly ok: false; readonly reasons: readonly string[] } {
  const reasons: string[] = []
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reasons: ['ballot must be an object'] }
  }
  const b = value as Record<string, unknown>
  if (typeof b.counselor !== 'string' || b.counselor.trim() === '')
    reasons.push('counselor required')
  if (b.verdict !== 'approve' && b.verdict !== 'reject' && b.verdict !== 'abstain') {
    reasons.push('verdict must be approve|reject|abstain')
  }
  if (
    typeof b.confidence !== 'number' ||
    !Number.isFinite(b.confidence) ||
    b.confidence < 0 ||
    b.confidence > 1
  ) {
    reasons.push('confidence must be a number in [0,1]')
  }
  if (!isStringArray(b.evidenceRefs) || b.evidenceRefs.length === 0)
    reasons.push('evidenceRefs must be non-empty')
  if (typeof b.falsifiableClaim !== 'string' || b.falsifiableClaim.trim() === '') {
    reasons.push('falsifiableClaim required')
  }
  if (reasons.length > 0) return { ok: false, reasons }
  return {
    ok: true,
    ballot: {
      counselor: b.counselor as string,
      verdict: b.verdict as BallotVerdict,
      confidence: b.confidence as number,
      evidenceRefs: b.evidenceRefs as string[],
      falsifiableClaim: b.falsifiableClaim as string,
    },
  }
}

export interface BlindBallotContext {
  readonly question: CounselQuestion
  readonly counselor: string
}

export type BallotForFn = (ctx: BlindBallotContext) => CounselBallot

/**
 * Blind first round: each ballot function receives ONLY {question, counselor}
 * (frozen) — no cross-reads of peer ballots before the vote.
 */
export function collectBlindBallots(
  question: CounselQuestion,
  counselors: readonly string[],
  ballotFor: BallotForFn,
): CounselBallot[] {
  const ballots: CounselBallot[] = []
  for (const counselor of counselors) {
    const ctx: BlindBallotContext = Object.freeze({ question, counselor })
    const raw = ballotFor(ctx)
    const validated = validateBallot(raw)
    if (!validated.ok) {
      throw new Error(`invalid ballot from ${counselor}: ${validated.reasons.join('; ')}`)
    }
    ballots.push(validated.ballot)
  }
  return ballots
}

export interface QuorumResult {
  readonly quorum: boolean
  readonly outcome: 'approve' | 'reject' | 'tie' | 'no-quorum'
  readonly approveCount: number
  readonly rejectCount: number
  readonly abstainCount: number
  readonly reasons: readonly string[]
}

const QUORUM_FRACTIONS: Readonly<Record<CounselRisk, number>> = {
  low: 0.5,
  medium: 2 / 3,
  high: 0.75,
}

/** A reject at confidence >= 0.8 is a BLOCK: vetoes quorum at every tier. */
export const BLOCK_CONFIDENCE_THRESHOLD = 0.8

export function evaluateQuorum(
  ballots: readonly CounselBallot[],
  input: { readonly risk: CounselRisk },
): QuorumResult {
  const approveCount = ballots.filter((b) => b.verdict === 'approve').length
  const rejectCount = ballots.filter((b) => b.verdict === 'reject').length
  const abstainCount = ballots.length - approveCount - rejectCount
  const cast = approveCount + rejectCount
  const reasons: string[] = []

  const block = ballots.find(
    (b) => b.verdict === 'reject' && b.confidence >= BLOCK_CONFIDENCE_THRESHOLD,
  )
  if (block !== undefined) {
    reasons.push(`block-vote: ${block.counselor} reject at confidence ${block.confidence}`)
    return { quorum: false, outcome: 'reject', approveCount, rejectCount, abstainCount, reasons }
  }
  if (cast === 0) {
    return {
      quorum: false,
      outcome: 'no-quorum',
      approveCount,
      rejectCount,
      abstainCount,
      reasons: ['no cast votes'],
    }
  }
  if (approveCount === rejectCount) {
    return {
      quorum: false,
      outcome: 'tie',
      approveCount,
      rejectCount,
      abstainCount,
      reasons: ['tied cast votes'],
    }
  }
  const fraction = approveCount / cast
  const required = QUORUM_FRACTIONS[input.risk]
  if (fraction > required || (input.risk !== 'low' && fraction >= required)) {
    return { quorum: true, outcome: 'approve', approveCount, rejectCount, abstainCount, reasons }
  }
  reasons.push(
    `approve fraction ${fraction.toFixed(2)} below ${input.risk} quorum ${required.toFixed(2)}`,
  )
  return { quorum: false, outcome: 'no-quorum', approveCount, rejectCount, abstainCount, reasons }
}

// ---------------------------------------------------------------- escalation

export interface CounselEscalation {
  readonly escalate: boolean
  readonly triggers: readonly string[]
  /** Proposal only — the caller asks Jev; nothing auto-dispatches. */
  readonly jevProposal: { readonly mode: 'ask' } | null
}

export function evaluateCounselEscalation(
  ballots: readonly CounselBallot[],
  quorum: QuorumResult,
  progress?: { readonly stagnantRounds: number },
): CounselEscalation {
  const triggers: string[] = []
  if (ballots.some((b) => b.verdict === 'reject' && b.confidence >= BLOCK_CONFIDENCE_THRESHOLD)) {
    triggers.push('block-vote')
  }
  if (quorum.outcome === 'tie') triggers.push('tie')
  if (!quorum.quorum && quorum.outcome !== 'tie') triggers.push('quorum-fail')
  const castBallots = ballots.filter((b) => b.verdict !== 'abstain')
  if (castBallots.length > 0) {
    const avg = castBallots.reduce((sum, b) => sum + b.confidence, 0) / castBallots.length
    if (avg < 0.5) triggers.push('low-confidence')
  }
  if ((progress?.stagnantRounds ?? 0) >= 2) triggers.push('stagnation')
  const escalate = triggers.length > 0
  return { escalate, triggers, jevProposal: escalate ? { mode: 'ask' } : null }
}

// ---------------------------------------------------------------- Tier-2 panels + ledgers

/** Lens roles for Tier-2 milestone adversarial panels (data, not agents). */
export const COUNSEL_PANEL_ROLES: ReadonlyArray<{
  readonly role: string
  readonly lens: string
}> = [
  { role: 'critic', lens: 'assumptions-and-risks' },
  { role: 'challenger', lens: 'counter-evidence' },
  { role: 'auditor', lens: 'evidence-and-provenance' },
]

/** The Success Auditor judges milestone success separately — it never votes. */
export const SUCCESS_AUDITOR = { role: 'success-auditor', votes: false } as const

export type TaskLedgerState = 'pending' | 'in_progress' | 'done' | 'blocked'

export interface TaskLedgerEntry {
  readonly id: string
  readonly owner: string
  readonly state: TaskLedgerState
  readonly evidenceRefs?: readonly string[]
}

export interface MagmaticTaskLedger {
  readonly entries: readonly TaskLedgerEntry[]
}

/** Magentic Task Ledger: the durable per-milestone task/owner/evidence record. */
export function createTaskLedger(entries: readonly TaskLedgerEntry[]): MagmaticTaskLedger {
  return { entries: Object.freeze(entries.map((e) => ({ ...e }))) }
}

export interface ProgressRound {
  readonly round: number
  readonly newEvidence: number
  readonly stagnantRounds: number
}

export interface ProgressLedger {
  readonly rounds: readonly ProgressRound[]
}

export function createProgressLedger(): ProgressLedger {
  return { rounds: [] }
}

/** After 2 stagnant rounds (no new evidence): replan-or-escalate. */
export function recordProgressRound(
  ledger: ProgressLedger,
  newEvidenceCount: number,
): {
  readonly ledger: ProgressLedger
  readonly action: 'continue' | 'replan-or-escalate'
  readonly stagnantRounds: number
} {
  const previous = ledger.rounds[ledger.rounds.length - 1]
  const stagnantRounds = newEvidenceCount > 0 ? 0 : (previous?.stagnantRounds ?? 0) + 1
  const round: ProgressRound = {
    round: ledger.rounds.length + 1,
    newEvidence: newEvidenceCount,
    stagnantRounds,
  }
  return {
    ledger: { rounds: [...ledger.rounds, round] },
    action: stagnantRounds >= 2 ? 'replan-or-escalate' : 'continue',
    stagnantRounds,
  }
}

// ---------------------------------------------------------------- lifecycle + round runner

export type CounselLifecycleEvent =
  | {
      readonly type: 'CounselorInvited'
      readonly counselor: string
      readonly objective: string
    }
  | {
      readonly type: 'VoteCast'
      readonly counselor: string
      readonly verdict: BallotVerdict
      readonly confidence: number
    }
  | {
      readonly type: 'QuorumReached'
      readonly outcome: QuorumResult['outcome']
      readonly risk: CounselRisk
    }
  | {
      readonly type: 'Escalated'
      readonly triggers: readonly string[]
      readonly jevProposalMode: 'ask'
    }

export interface CounselRoundResult {
  readonly ballots: readonly CounselBallot[]
  readonly quorum: QuorumResult
  readonly escalation: CounselEscalation
  readonly events: readonly CounselLifecycleEvent[]
}

/**
 * One blind council round: invite -> blind ballots -> quorum -> escalation
 * proposal. Lifecycle events ride the injected sink (public board channel in
 * production composition); no DMs, no cross-reads before the vote.
 */
export function runCounselRound(input: {
  readonly question: CounselQuestion
  readonly counselors: readonly string[]
  readonly ballotFor: BallotForFn
  readonly progress?: ProgressLedger
  readonly onEvent?: (event: CounselLifecycleEvent) => void
}): CounselRoundResult {
  const events: CounselLifecycleEvent[] = []
  const emit = (event: CounselLifecycleEvent): void => {
    events.push(event)
    input.onEvent?.(event)
  }
  for (const counselor of input.counselors) {
    emit({ type: 'CounselorInvited', counselor, objective: input.question.objective })
  }
  const ballots = collectBlindBallots(input.question, input.counselors, input.ballotFor)
  for (const ballot of ballots) {
    emit({
      type: 'VoteCast',
      counselor: ballot.counselor,
      verdict: ballot.verdict,
      confidence: ballot.confidence,
    })
  }
  const quorum = evaluateQuorum(ballots, { risk: input.question.risk })
  const stagnantRounds =
    input.progress !== undefined
      ? (input.progress.rounds[input.progress.rounds.length - 1]?.stagnantRounds ?? 0)
      : 0
  const escalation = evaluateCounselEscalation(ballots, quorum, { stagnantRounds })
  if (quorum.quorum) {
    emit({ type: 'QuorumReached', outcome: quorum.outcome, risk: input.question.risk })
  }
  if (escalation.escalate && escalation.jevProposal !== null) {
    emit({
      type: 'Escalated',
      triggers: escalation.triggers,
      jevProposalMode: escalation.jevProposal.mode,
    })
  }
  return { ballots, quorum, escalation, events }
}
