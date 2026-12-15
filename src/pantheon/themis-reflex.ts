/**
 * Themis Local Reflex Loop — Self-healing inline verification for implementer agents.
 *
 * Catches syntax errors, lint failures, and sliced test failures directly in the
 * implementer's execution cycle, granting up to 2 bounded retry attempts before
 * escalating to the Zeus coordinator.
 *
 * Emits reactive events on `getSharedBus()` for auditability and observability.
 *
 * Pure TypeScript — zero external dependencies.
 *
 * @module themis-reflex
 */

import { getSharedBus } from './bus.ts'
import {
  aggregateLensResults,
  formatLensFindingLocation,
  type LensAggregation,
  type ReviewLensInput,
  runReviewLenses,
} from './review-lenses.ts'

export interface ThemisDiscrepancy {
  readonly file: string
  readonly error: string
  readonly expected?: string
  readonly actual?: string
  readonly suggestedFix?: string
}

export interface ReflexAttemptState {
  taskID: string
  agent: string
  attempt: number
  maxAttempts: number
  discrepancies: ThemisDiscrepancy[]
  timestamp: number
}

/**
 * Risk signal for the review-lens hook. The pre-existing `evaluate()` seam
 * carries no risk field (callers pass discrepancies only), so risk is an
 * explicit input to `evaluateWithReviewLenses` rather than inferred here.
 */
export type ThemisReflexRisk = 'low' | 'medium' | 'high'

export interface ReviewLensReflexInput extends ReviewLensInput {
  readonly risk: ThemisReflexRisk
  readonly discrepancies?: readonly ThemisDiscrepancy[]
}

export type ThemisReflexDecision =
  | {
      readonly action: 'retry'
      readonly prompt: string
      readonly attempt: number
      readonly maxAttempts: number
    }
  | {
      readonly action: 'escalate'
      readonly verdict: 'BLOCK' | 'FAIL'
      readonly reason: string
      readonly attempts: number
    }
  | {
      readonly action: 'pass'
      readonly verdict: 'PASS'
    }

export class ThemisReflexController {
  private readonly states: Map<string, ReflexAttemptState> = new Map()
  private readonly maxRetries: number

  constructor(options: { maxRetries?: number } = {}) {
    this.maxRetries = options.maxRetries ?? 2
  }

  /**
   * Evaluate a task execution result against Themis verification findings.
   * If discrepancies are found and attempts remain, returns an actionable retry directive.
   */
  evaluate(
    taskID: string,
    agent: string,
    discrepancies: readonly ThemisDiscrepancy[],
  ): ThemisReflexDecision {
    if (discrepancies.length === 0) {
      const existing = this.states.get(taskID)
      if (existing) {
        getSharedBus().emit('themis:reflex:resolved', {
          taskID,
          agent,
          file: existing.discrepancies[0]?.file ?? '',
          error: '',
          attempt: existing.attempt,
          maxAttempts: this.maxRetries,
          timestamp: Date.now(),
          resolved: true,
        })
        this.states.delete(taskID)
      }
      return { action: 'pass', verdict: 'PASS' }
    }

    let state = this.states.get(taskID)
    if (!state) {
      state = {
        taskID,
        agent,
        attempt: 0,
        maxAttempts: this.maxRetries,
        discrepancies: [...discrepancies],
        timestamp: Date.now(),
      }
      this.states.set(taskID, state)
    }

    state.attempt += 1
    state.discrepancies = [...discrepancies]
    state.timestamp = Date.now()

    const firstDisc = discrepancies[0]
    getSharedBus().emit('themis:reflex:discrepancy', {
      taskID,
      agent,
      file: firstDisc?.file ?? 'unknown',
      error: firstDisc?.error ?? 'unspecified',
      attempt: state.attempt,
      maxAttempts: this.maxRetries,
      timestamp: state.timestamp,
    })

    if (state.attempt <= this.maxRetries) {
      const prompt = this.formatReflexPrompt(state.attempt, this.maxRetries, discrepancies)
      return {
        action: 'retry',
        prompt,
        attempt: state.attempt,
        maxAttempts: this.maxRetries,
      }
    }

    // Retries exhausted — escalate to coordinator
    getSharedBus().emit('themis:reflex:escalated', {
      taskID,
      agent,
      file: firstDisc?.file ?? 'unknown',
      error: firstDisc?.error ?? 'unspecified',
      attempt: state.attempt,
      maxAttempts: this.maxRetries,
      timestamp: state.timestamp,
      resolved: false,
    })
    this.states.delete(taskID)
    return {
      action: 'escalate',
      verdict: 'FAIL',
      reason: `themis.reflex.exhausted:${state.attempt - 1}_retries_failed`,
      attempts: state.attempt,
    }
  }

  /**
   * Review-lens hook for medium/high-risk steps.
   *
   * Low risk skips the lenses entirely and behaves exactly like `evaluate()`.
   * Medium/high risk runs the read-only lenses, aggregates them with the
   * deterministic quorum table, and — only on BLOCK — converts the blocking
   * findings into discrepancies fed through the SAME `evaluate()` retry loop.
   * The lens layer therefore adds no turns: attempts stay bounded by this
   * controller's `maxRetries` (default 2), matching review-verdict semantics.
   * Non-blocking lens findings never consume retries; they ride along on the
   * returned `lensAggregation` for the caller to surface (Finish reasons etc).
   */
  evaluateWithReviewLenses(
    taskID: string,
    agent: string,
    input: ReviewLensReflexInput,
  ): ThemisReflexDecision & {
    readonly lensAggregation?: LensAggregation
    readonly lensSkipped?: boolean
  } {
    const callerDiscrepancies = input.discrepancies ?? []
    if (input.risk === 'low') {
      return { ...this.evaluate(taskID, agent, callerDiscrepancies), lensSkipped: true }
    }
    const lensAggregation = aggregateLensResults(runReviewLenses(input))
    const discrepancies: ThemisDiscrepancy[] = [...callerDiscrepancies]
    if (lensAggregation.verdict === 'BLOCK') {
      for (const finding of lensAggregation.blockingFindings) {
        discrepancies.push({
          file: formatLensFindingLocation(finding),
          error: `[${finding.lens}/${finding.ruleId}] ${finding.claim}`,
          ...(finding.suggestion ? { suggestedFix: finding.suggestion } : {}),
        })
      }
    }
    return { ...this.evaluate(taskID, agent, discrepancies), lensAggregation }
  }

  /**
   * Format an inline, high-density reflex prompt directing the implementer to self-heal.
   */
  private formatReflexPrompt(
    attempt: number,
    maxAttempts: number,
    discrepancies: readonly ThemisDiscrepancy[],
  ): string {
    const lines = [
      `[THEMIS INLINE REFLEX — Attempt ${attempt}/${maxAttempts}]`,
      'Themis automated audit detected discrepancies in your edits. Fix them directly before returning:',
    ]

    for (const d of discrepancies) {
      lines.push(`- File: ${d.file}`)
      lines.push(`  Error: ${d.error}`)
      if (d.expected) lines.push(`  Expected: ${d.expected}`)
      if (d.actual) lines.push(`  Actual: ${d.actual}`)
      if (d.suggestedFix) lines.push(`  Fix hint: ${d.suggestedFix}`)
    }

    lines.push('Do NOT escalate to Zeus yet. Apply the targeted fix and re-verify your slice.')
    return lines.join('\n')
  }

  /** Reset state for a taskID */
  reset(taskID: string): void {
    this.states.delete(taskID)
  }
}
