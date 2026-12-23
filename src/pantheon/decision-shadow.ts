/**
 * V2 shadow layer — an observable no-op.
 *
 * Shadow mode exists so a decision can be recorded without changing anything
 * the host does. This module makes that property structural:
 *
 *   - the decision function receives a deep copy, frozen, so it cannot mutate
 *     the admission payload even by accident;
 *   - an unclonable payload is never handed to the decision function at all;
 *   - every failure (throw, malformed result, throwing observer) is contained
 *     and reported in the record, never rethrown into admission;
 *   - `effect` is the literal `'none'` on every record, with no branch that can
 *     set anything else.
 *
 * The record is `{ point, decision, effect: 'none', reason }`, plus the bounded
 * {@link ShadowMetrics} a decision chooses to report. A sink observes
 * it; the sink cannot change the outcome because there is no outcome to change.
 */

import type { DecisionPointId } from './decision-registry.ts'

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/
const UNCLONABLE = Symbol('unclonable-payload')

/** `provider/model` reference: no whitespace, so prose can never ride along. */
const MODEL_REF = /^[A-Za-z0-9~][A-Za-z0-9._:/~-]{0,199}$/

/** Optional measurements of the call behind a decision. Never user content. */
export interface ShadowMetrics {
  readonly requestedModel?: string
  readonly effectiveModel?: string
  readonly recommendedDecision?: string
  readonly executedDecision?: string
  readonly outcome?: string
  readonly latencyMs?: number
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cachedTokens?: number
  readonly allowance?: number
  readonly providerCostUsd?: number
}

const MODEL_METRICS = ['requestedModel', 'effectiveModel'] as const
const TOKEN_METRICS = ['recommendedDecision', 'executedDecision', 'outcome'] as const
const NUMBER_METRICS = [
  'latencyMs',
  'inputTokens',
  'outputTokens',
  'cachedTokens',
  'allowance',
  'providerCostUsd',
] as const

export interface ShadowRecord extends ShadowMetrics {
  readonly point: string
  readonly decision: string
  readonly effect: 'none'
  readonly reason: string
}

/** Observer of shadow records. Errors thrown here are swallowed. */
export type ShadowSink = (record: ShadowRecord) => void

export interface ShadowDecision extends ShadowMetrics {
  readonly decision: string
  readonly reason: string
}

export type ShadowDecisionFunction = (payload: unknown) => ShadowDecision

function isToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value)
}

function isolate(payload: unknown): unknown | typeof UNCLONABLE {
  try {
    return structuredClone(payload)
  } catch {
    return UNCLONABLE
  }
}

function deepFreeze(value: unknown, seen: WeakSet<object> = new WeakSet()): void {
  if (value === null || typeof value !== 'object') return
  if (seen.has(value)) return
  seen.add(value)
  for (const key of Object.keys(value)) {
    deepFreeze((value as Record<string, unknown>)[key], seen)
  }
  Object.freeze(value)
}

/** Copy only allowlisted, well-formed metrics; an invalid one is dropped alone. */
function boundedMetrics(source: ShadowMetrics): ShadowMetrics {
  const out: Record<string, string | number> = {}
  for (const field of MODEL_METRICS) {
    const value: unknown = source[field]
    if (typeof value === 'string' && MODEL_REF.test(value)) out[field] = value
  }
  for (const field of TOKEN_METRICS) {
    const value: unknown = source[field]
    if (isToken(value)) out[field] = value
  }
  for (const field of NUMBER_METRICS) {
    const value: unknown = source[field]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) out[field] = value
  }
  return out
}

function record(
  point: string,
  decision: string,
  reason: string,
  metrics: ShadowMetrics = {},
): ShadowRecord {
  return Object.freeze({
    point: isToken(point) ? point : 'unknown-point',
    decision: isToken(decision) ? decision : 'unavailable',
    effect: 'none' as const,
    reason: isToken(reason) ? reason : 'invalid_record',
    ...metrics,
  })
}

/**
 * Evaluate a decision in shadow mode.
 *
 * @param point  Registry point id (validated; an invalid id is recorded as
 *               `unknown-point`).
 * @param payload Admission payload. Never mutated, never passed by reference.
 * @param decide Decision function evaluated against an isolated frozen copy.
 * @param sink   Optional observer; its failures never reach the caller.
 */
export function observeShadow(
  point: string | DecisionPointId,
  payload: unknown,
  decide: ShadowDecisionFunction,
  sink?: ShadowSink,
): ShadowRecord {
  const isolated = isolate(payload)
  if (isolated === UNCLONABLE) {
    return record(String(point), 'unavailable', 'payload_not_clonable')
  }
  deepFreeze(isolated)

  let decision: string
  let reason: string
  let metrics: ShadowMetrics = {}
  try {
    const result = decide(isolated)
    if (
      result !== null &&
      typeof result === 'object' &&
      isToken(result.decision) &&
      isToken(result.reason)
    ) {
      decision = result.decision
      reason = result.reason
      metrics = boundedMetrics(result)
    } else {
      decision = 'unavailable'
      reason = 'invalid_decision'
    }
  } catch {
    decision = 'unavailable'
    reason = 'decision_error'
  }

  const shadowRecord = record(String(point), decision, reason, metrics)
  if (sink) {
    try {
      sink(shadowRecord)
    } catch {
      // An observer failure must not become an admission failure.
    }
  }
  return shadowRecord
}
