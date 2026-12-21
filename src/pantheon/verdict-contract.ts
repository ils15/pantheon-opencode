/**
 * Canonical Review Verdict Contract & Legacy Mapping (`verdict-contract.ts`).
 *
 * Defines the single canonical verdict representation shared by Themis, Zeus,
 * and documentation (`APPROVE` | `APPROVE_WITH_NOTES` | `BLOCK`), maps legacy
 * textual labels explicitly, preserves `BLOCK_INTENT` as a blocking intent
 * divergence, and enforces fail-closed reconciliation:
 * - missing or unrecognized verdicts never approve
 * - conflicting tool vs text verdicts never approve
 * - stale approvals from a previous revision never validate changed content
 * - results without verification evidence never approve
 *
 * Pure specification/helper module: no I/O, no bus events, no session dispatch.
 *
 * @module verdict-contract
 */

import type { ReviewVerdictValue } from './review-verdict.ts'

export type LegacyReviewVerdictValue = 'PASS' | 'PASS_WITH_NOTES' | 'BLOCK' | 'BLOCK_INTENT'

export type AnyReviewVerdictValue = ReviewVerdictValue | LegacyReviewVerdictValue

export type ReviewBlockReason =
  | 'review_finding'
  | 'intent_mismatch'
  | 'missing_verdict'
  | 'conflicting_verdict'
  | 'stale_approval'
  | 'missing_evidence'

export type ReviewRecommendation = 'approve' | 'changes-requested' | 'blocked' | 'intent-mismatch'

export interface NormalizedReviewVerdict {
  readonly raw: string
  readonly verdict: ReviewVerdictValue
  readonly blocking: boolean
  readonly intentMismatch: boolean
  readonly legacyAlias: boolean
  readonly blockReason?: ReviewBlockReason
  readonly recommendation: ReviewRecommendation
}

export interface ReconcileVerdictInput {
  readonly toolVerdict?: unknown
  readonly textVerdict?: unknown
  /** Current revision/hash of the content being accepted (e.g. git SHA or diff hash). */
  readonly expectedRevision?: string
  /** Revision/hash that the review verdict actually inspected. */
  readonly reviewedRevision?: string
  /** Whether required verification evidence (diff/receipt/checks) was confirmed. */
  readonly hasEvidence?: boolean
}

export interface ReconciledReviewVerdict {
  readonly verdict: ReviewVerdictValue | null
  readonly canApprove: boolean
  readonly blocking: boolean
  readonly intentMismatch: boolean
  readonly stale: boolean
  readonly legacyAliasUsed: boolean
  readonly blockReason?: ReviewBlockReason
  readonly conflicts?: readonly string[]
  readonly recommendation: ReviewRecommendation
}

export const CANONICAL_REVIEW_VERDICTS: readonly ReviewVerdictValue[] = Object.freeze([
  'APPROVE',
  'APPROVE_WITH_NOTES',
  'BLOCK',
])

export const LEGACY_VERDICT_MAP: Readonly<
  Record<AnyReviewVerdictValue, Omit<NormalizedReviewVerdict, 'raw'>>
> = Object.freeze({
  APPROVE: Object.freeze({
    verdict: 'APPROVE',
    blocking: false,
    intentMismatch: false,
    legacyAlias: false,
    recommendation: 'approve',
  }),
  PASS: Object.freeze({
    verdict: 'APPROVE',
    blocking: false,
    intentMismatch: false,
    legacyAlias: true,
    recommendation: 'approve',
  }),
  APPROVE_WITH_NOTES: Object.freeze({
    verdict: 'APPROVE_WITH_NOTES',
    blocking: false,
    intentMismatch: false,
    legacyAlias: false,
    recommendation: 'changes-requested',
  }),
  PASS_WITH_NOTES: Object.freeze({
    verdict: 'APPROVE_WITH_NOTES',
    blocking: false,
    intentMismatch: false,
    legacyAlias: true,
    recommendation: 'changes-requested',
  }),
  BLOCK: Object.freeze({
    verdict: 'BLOCK',
    blocking: true,
    intentMismatch: false,
    legacyAlias: false,
    blockReason: 'review_finding',
    recommendation: 'blocked',
  }),
  BLOCK_INTENT: Object.freeze({
    verdict: 'BLOCK',
    blocking: true,
    intentMismatch: true,
    legacyAlias: true,
    blockReason: 'intent_mismatch',
    recommendation: 'intent-mismatch',
  }),
})

/**
 * Normalize a canonical or legacy verdict string.
 * Returns `null` for missing, blank, non-string, or unrecognized values.
 */
export function normalizeReviewVerdict(raw: unknown): NormalizedReviewVerdict | null {
  if (typeof raw !== 'string') return null
  const token = raw.trim().toUpperCase()
  if (!token) return null
  const entry = (
    LEGACY_VERDICT_MAP as Readonly<Record<string, Omit<NormalizedReviewVerdict, 'raw'>>>
  )[token]
  if (!entry) return null
  return { raw: token, ...entry }
}

function hasProvidedValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim().length > 0
  return true
}

/**
 * Reconcile structured tool verdict and textual/JSON verdict with revision and
 * evidence checks. Fails closed: missing, unrecognized, conflicting, stale, or
 * evidence-free results never approve.
 */
export function reconcileReviewVerdict(input: ReconcileVerdictInput): ReconciledReviewVerdict {
  const toolProvided = hasProvidedValue(input.toolVerdict)
  const textProvided = hasProvidedValue(input.textVerdict)
  const tool = normalizeReviewVerdict(input.toolVerdict)
  const text = normalizeReviewVerdict(input.textVerdict)

  // Missing or unrecognized values fail closed.
  if ((toolProvided && !tool) || (textProvided && !text)) {
    const conflicts: string[] = []
    if (toolProvided && !tool) conflicts.push(`tool:${String(input.toolVerdict).trim()}`)
    if (textProvided && !text) conflicts.push(`text:${String(input.textVerdict).trim()}`)
    return {
      verdict: null,
      canApprove: false,
      blocking: true,
      intentMismatch: Boolean(tool?.intentMismatch || text?.intentMismatch),
      stale: false,
      legacyAliasUsed: Boolean(tool?.legacyAlias || text?.legacyAlias),
      blockReason: 'missing_verdict',
      conflicts,
      recommendation: 'blocked',
    }
  }

  if (!tool && !text) {
    return {
      verdict: null,
      canApprove: false,
      blocking: true,
      intentMismatch: false,
      stale: false,
      legacyAliasUsed: false,
      blockReason: 'missing_verdict',
      recommendation: 'blocked',
    }
  }

  const intentMismatch = Boolean(tool?.intentMismatch || text?.intentMismatch)
  const legacyAliasUsed = Boolean(tool?.legacyAlias || text?.legacyAlias)

  // Conflicting canonical verdicts fail closed; preserve intent mismatch if present.
  if (tool && text && tool.verdict !== text.verdict) {
    return {
      verdict: 'BLOCK',
      canApprove: false,
      blocking: true,
      intentMismatch,
      stale: false,
      legacyAliasUsed,
      blockReason: intentMismatch ? 'intent_mismatch' : 'conflicting_verdict',
      conflicts: [`tool:${tool.raw}->${tool.verdict}`, `text:${text.raw}->${text.verdict}`],
      recommendation: intentMismatch ? 'intent-mismatch' : 'blocked',
    }
  }

  const resolved = (tool ?? text) as NormalizedReviewVerdict

  // An approval from a prior revision must never validate changed content.
  const expectedRev = input.expectedRevision?.trim()
  const reviewedRev = input.reviewedRevision?.trim()
  const revisionMismatch = Boolean(expectedRev && reviewedRev && expectedRev !== reviewedRev)
  const missingReviewedRevision = Boolean(expectedRev && !reviewedRev)

  if (revisionMismatch || missingReviewedRevision) {
    return {
      verdict: 'BLOCK',
      canApprove: false,
      blocking: true,
      intentMismatch,
      stale: true,
      legacyAliasUsed,
      blockReason: 'stale_approval',
      conflicts: [
        `expectedRevision:${expectedRev}`,
        `reviewedRevision:${reviewedRev ?? 'missing'}`,
      ],
      recommendation: intentMismatch ? 'intent-mismatch' : 'blocked',
    }
  }

  // Blocking verdict always blocks regardless of evidence flag.
  if (resolved.blocking) {
    return {
      verdict: 'BLOCK',
      canApprove: false,
      blocking: true,
      intentMismatch,
      stale: false,
      legacyAliasUsed,
      blockReason: intentMismatch ? 'intent_mismatch' : (resolved.blockReason ?? 'review_finding'),
      recommendation: intentMismatch ? 'intent-mismatch' : 'blocked',
    }
  }

  // Non-blocking verdict cannot approve without affirmative verification evidence.
  if (input.hasEvidence !== true) {
    return {
      verdict: 'BLOCK',
      canApprove: false,
      blocking: true,
      intentMismatch: false,
      stale: false,
      legacyAliasUsed,
      blockReason: 'missing_evidence',
      recommendation: 'blocked',
    }
  }

  return {
    verdict: resolved.verdict,
    canApprove: true,
    blocking: false,
    intentMismatch: false,
    stale: false,
    legacyAliasUsed,
    recommendation: resolved.recommendation,
  }
}
