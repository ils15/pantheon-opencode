/**
 * bench/lib/eval-collector.mjs — Pure offline collector & aggregator for
 * Issue #585 (cost, context, and quality per accepted delivery).
 *
 * Contracts:
 *   - Pure module: no I/O, no clock, no randomness, no paid inference.
 *   - Reuses median() and percentile() from bench/lib/aggregate.mjs.
 *   - Mirrors src/pantheon/step-ledger.ts summarizeStepOrchestration() semantics:
 *     unknown token usage stays null/unavailable, never 0.
 *   - Rejected/failed attempts ALWAYS count in the numerator of cost (and other
 *     resource metrics) per accepted delivery; denominator is acceptedCount.
 *   - Zero accepted deliveries yields an explicit failure
 *     ({status: 'failed', reason: 'zero_accepted_deliveries', value: null}),
 *     never 0, NaN, or Infinity.
 *   - Never concludes superiority from token volume alone or from a single run.
 *
 * @module bench/lib/eval-collector
 */

import { median, percentile } from './aggregate.mjs'
import {
  EVAL_SCHEMA_VERSION,
  getCaseById,
  INSTRUMENTATION_INVENTORY,
  MODALITIES,
  REPRO_PROTOCOL,
  TASK_GROUPS,
} from './eval-suite.mjs'

const TOKEN_FIELDS = ['input', 'output', 'reasoning', 'cacheRead', 'cacheWrite']

function nonNegativeFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function unavailable(reason) {
  return { status: 'unavailable', reason }
}

/**
 * Mirrors src/pantheon/step-ledger.ts `summarizeStepOrchestration()`.
 * Unknown token usage stays `null`, never `0`.
 */
export function summarizeStepLedgerEntries(steps) {
  if (!Array.isArray(steps) || steps.length === 0) {
    return {
      hops: 0,
      tokensIn: null,
      tokensOut: null,
      stepsReportingTokens: 0,
      verificationAttempts: 0,
      verificationFailures: 0,
    }
  }
  let hops = 0
  let tokensIn = null
  let tokensOut = null
  let stepsReportingTokens = 0
  let verificationAttempts = 0
  let verificationFailures = 0
  for (const step of steps) {
    hops += nonNegativeFinite(step?.hops) ?? 0
    verificationAttempts += nonNegativeFinite(step?.verificationAttempts) ?? 0
    verificationFailures += nonNegativeFinite(step?.verificationFailures) ?? 0
    const stepIn = nonNegativeFinite(step?.tokensIn)
    const stepOut = nonNegativeFinite(step?.tokensOut)
    if (stepIn !== null || stepOut !== null) stepsReportingTokens += 1
    if (stepIn !== null) tokensIn = (tokensIn ?? 0) + stepIn
    if (stepOut !== null) tokensOut = (tokensOut ?? 0) + stepOut
  }
  return {
    hops,
    tokensIn,
    tokensOut,
    stepsReportingTokens,
    verificationAttempts,
    verificationFailures,
  }
}

/** Compute spread stats for a non-empty array of finite numbers. */
function computeSpread(values) {
  const valid = values.filter((v) => typeof v === 'number' && Number.isFinite(v))
  if (valid.length === 0) return null
  const sorted = [...valid].sort((a, b) => a - b)
  return {
    min: sorted[0],
    max: sorted[sorted.length - 1],
    median: median(sorted),
    p80: percentile(sorted, 0.8),
    n: sorted.length,
  }
}

function normalizeTokens(rawTokens, stepSummary) {
  if (rawTokens && typeof rawTokens === 'object' && rawTokens.status !== 'unavailable') {
    const present = {}
    const missing = []
    for (const field of TOKEN_FIELDS) {
      const value = nonNegativeFinite(rawTokens[field])
      if (value !== null) present[field] = value
      else missing.push(field)
    }
    if (missing.length === 0) {
      const total = TOKEN_FIELDS.reduce((sum, f) => sum + present[f], 0)
      return {
        status: 'ok',
        ...present,
        total,
        source: rawTokens.source ?? 'session_message',
      }
    }
    if (Object.keys(present).length > 0) {
      return {
        status: 'partial',
        ...present,
        total: null,
        missingFields: missing,
        reason: `incomplete token fields: ${missing.join(', ')}`,
        source: rawTokens.source ?? 'session_message',
      }
    }
    return unavailable('no numeric token fields reported')
  }
  if (stepSummary && stepSummary.stepsReportingTokens > 0) {
    const input = stepSummary.tokensIn
    const output = stepSummary.tokensOut
    return {
      status: 'partial',
      ...(input !== null ? { input } : {}),
      ...(output !== null ? { output } : {}),
      total: null,
      missingFields: ['reasoning', 'cacheRead', 'cacheWrite'],
      reason:
        'step-ledger reports tokensIn/tokensOut only (cache/reasoning excluded; re-dispatch replaces prior values)',
      source: 'step-ledger',
    }
  }
  return unavailable(rawTokens?.reason ?? 'token usage not reported by host')
}

/**
 * Normalize one attempt record for Issue #585 evaluation.
 * Preserves explicit unavailable/partial flags instead of zero-filling.
 */
export function normalizeEvalAttempt(raw) {
  const caseSpec = getCaseById(raw?.caseId)
  const missingFields = []
  const partialReasons = []

  const stepSummary = Array.isArray(raw?.stepLedger)
    ? summarizeStepLedgerEntries(raw.stepLedger)
    : null

  const accepted = raw?.accepted === true
  const rejected = !accepted
  const excluded = raw?.excluded === true
  const rejectionReason = rejected ? (raw?.rejectionReason ?? 'acceptance_check_failed') : null
  const exclusionReason = excluded ? (raw?.exclusionReason ?? 'unspecified_exclusion') : null

  // Model requested vs observed (#583)
  const modelRequested =
    typeof raw?.modelRequested === 'string' && raw.modelRequested.trim() !== ''
      ? raw.modelRequested.trim()
      : null
  const modelObserved =
    typeof raw?.modelObserved === 'string' && raw.modelObserved.trim() !== ''
      ? raw.modelObserved.trim()
      : null
  if (modelRequested === null) missingFields.push('modelRequested')
  if (modelObserved === null) missingFields.push('modelObserved')
  const modelMismatch =
    modelRequested !== null && modelObserved !== null ? modelRequested !== modelObserved : null

  // Time to accept
  const timeToAcceptMs = nonNegativeFinite(raw?.timeToAcceptMs)
  if (timeToAcceptMs === null) missingFields.push('timeToAcceptMs')

  // Calls
  const calls = nonNegativeFinite(raw?.calls)
  if (calls === null) missingFields.push('calls')

  // Delegations (prefer explicit count, else step-ledger hops)
  const rawDelegations = nonNegativeFinite(raw?.delegations)
  const delegations = rawDelegations ?? (stepSummary ? stepSummary.hops : null)
  const delegationsSource =
    rawDelegations !== null ? 'run_record' : stepSummary ? 'step-ledger.hops' : null
  if (delegations === null) missingFields.push('delegations')

  // Initial context tokens (first-request input + cacheRead)
  const initialContextTokens = nonNegativeFinite(raw?.initialContextTokens)
  if (initialContextTokens === null) missingFields.push('initialContextTokens')

  // Tokens
  const tokens = normalizeTokens(raw?.tokens, stepSummary)
  if (tokens.status === 'unavailable') missingFields.push('tokens')
  if (tokens.status === 'partial') partialReasons.push(`tokens: ${tokens.reason}`)

  // Observable cost
  let observableCost
  if (
    raw?.observableCost &&
    typeof raw.observableCost === 'object' &&
    nonNegativeFinite(raw.observableCost.amount) !== null
  ) {
    observableCost = {
      status: 'ok',
      amount: raw.observableCost.amount,
      currency:
        typeof raw.observableCost.currency === 'string' ? raw.observableCost.currency : 'USD',
      source: raw.observableCost.source ?? 'provider_billing',
    }
  } else {
    observableCost = unavailable(
      raw?.observableCost?.reason ?? 'observable monetary cost not reported',
    )
    missingFields.push('observableCost')
  }

  // Observable quota
  let observableQuota
  if (
    raw?.observableQuota &&
    typeof raw.observableQuota === 'object' &&
    nonNegativeFinite(raw.observableQuota.amount) !== null
  ) {
    observableQuota = {
      status: 'ok',
      amount: raw.observableQuota.amount,
      unit: typeof raw.observableQuota.unit === 'string' ? raw.observableQuota.unit : 'units',
      source: raw.observableQuota.source ?? 'provider_quota',
    }
  } else {
    observableQuota = unavailable(raw?.observableQuota?.reason ?? 'observable quota not reported')
    missingFields.push('observableQuota')
  }

  // Rework
  const reworkCount = nonNegativeFinite(raw?.rework)
  const verificationFailures = stepSummary ? stepSummary.verificationFailures : null
  const rework = reworkCount ?? verificationFailures
  if (rework === null) missingFields.push('rework')

  // Undetected failures & human interventions
  const undetectedFailures = nonNegativeFinite(raw?.undetectedFailures)
  if (undetectedFailures === null) missingFields.push('undetectedFailures')

  const humanInterventions = nonNegativeFinite(raw?.humanInterventions)
  if (humanInterventions === null) missingFields.push('humanInterventions')

  // UI-specific quality fields (blind screenshot comparison + interactions)
  let uiReview = null
  if (caseSpec?.requiresBlindVisualReview || raw?.uiReview) {
    const rawUi = raw?.uiReview
    if (rawUi && typeof rawUi === 'object') {
      const modelHidden = rawUi.modelHidden === true
      const verdict =
        rawUi.verdict === 'pass' || rawUi.verdict === 'fail' ? rawUi.verdict : 'unavailable'
      const passed = nonNegativeFinite(rawUi.interactionChecksPassed)
      const total = nonNegativeFinite(rawUi.interactionChecksTotal)
      uiReview = {
        status:
          verdict !== 'unavailable' && passed !== null && total !== null && total > 0
            ? modelHidden
              ? 'ok'
              : 'invalid_unblinded'
            : 'partial',
        modelHidden,
        verdict,
        interactionChecksPassed: passed,
        interactionChecksTotal: total,
        issuesFound: nonNegativeFinite(rawUi.issuesFound),
      }
      if (!modelHidden) {
        partialReasons.push('uiReview: model identity was not hidden (unblinded comparison)')
      }
      if (uiReview.status === 'partial') {
        partialReasons.push('uiReview: missing verdict or interaction check counts')
      }
    } else {
      uiReview = unavailable('UI blind visual/interaction review data missing')
      missingFields.push('uiReview')
    }
  }

  // Regression review scoring fields
  let reviewScore = null
  if (caseSpec?.requiresReviewScoring || raw?.reviewScore) {
    const rawRev = raw?.reviewScore
    if (rawRev && typeof rawRev === 'object') {
      const detected = nonNegativeFinite(rawRev.regressionsDetected)
      const total = nonNegativeFinite(rawRev.regressionsTotal)
      const falseBlocks = nonNegativeFinite(rawRev.falseBlocks)
      const decisions = nonNegativeFinite(rawRev.reviewDecisionsTotal)
      const complete =
        detected !== null && total !== null && falseBlocks !== null && decisions !== null
      reviewScore = {
        status: complete ? 'ok' : 'partial',
        regressionsDetected: detected,
        regressionsTotal: total,
        falseBlocks,
        reviewDecisionsTotal: decisions,
      }
      if (!complete) partialReasons.push('reviewScore: incomplete detection/false-block counts')
    } else {
      reviewScore = unavailable('regression review scoring data missing')
      missingFields.push('reviewScore')
    }
  }

  const totalCheckedFields = 11 + (uiReview ? 1 : 0) + (reviewScore ? 1 : 0)
  const dataCompleteness =
    missingFields.length === 0 && partialReasons.length === 0
      ? 'complete'
      : missingFields.length >= totalCheckedFields
        ? 'missing'
        : 'partial'

  return {
    attemptId: raw?.attemptId ?? null,
    caseId: raw?.caseId ?? null,
    group: caseSpec?.group ?? raw?.group ?? 'unknown',
    arm: typeof raw?.arm === 'string' ? raw.arm : 'unknown',
    accepted,
    rejected,
    excluded,
    rejectionReason,
    exclusionReason,
    modelRequested,
    modelObserved,
    modelMismatch,
    timeToAcceptMs,
    calls,
    delegations,
    delegationsSource,
    initialContextTokens,
    tokens,
    observableCost,
    observableQuota,
    rework,
    undetectedFailures,
    humanInterventions,
    stepSummary,
    uiReview,
    reviewScore,
    dataCompleteness,
    missingFields,
    partialReasons,
  }
}

/**
 * Compute total resource across ALL attempts (accepted + rejected) divided by
 * accepted deliveries. Enforces:
 *   - rejected attempts stay in the numerator
 *   - explicit denominator (acceptedCount)
 *   - explicit failure when acceptedCount === 0
 *   - partial/unavailable flagged instead of treating missing data as zero
 */
export function computePerAcceptedDelivery(attempts, extractor) {
  const included = attempts.filter((a) => !a.excluded)
  const totalAttempts = included.length
  const accepted = included.filter((a) => a.accepted)
  const rejected = included.filter((a) => !a.accepted)
  const acceptedCount = accepted.length
  const rejectedCount = rejected.length

  const valuesAll = []
  const valuesAcceptedOnly = []
  let missingCount = 0
  for (const attempt of included) {
    const val = extractor(attempt)
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      valuesAll.push(val)
      if (attempt.accepted) valuesAcceptedOnly.push(val)
    } else {
      missingCount += 1
    }
  }

  const totalNumerator = valuesAll.length > 0 ? valuesAll.reduce((sum, v) => sum + v, 0) : null
  const coverage = {
    observedAttempts: valuesAll.length,
    missingAttempts: missingCount,
    totalAttempts,
  }

  if (acceptedCount === 0) {
    return {
      status: 'failed',
      reason: 'zero_accepted_deliveries',
      value: null,
      denominator: 0,
      totalAttempts,
      rejectedAttempts: rejectedCount,
      totalNumerator,
      coverage,
      spread: null,
    }
  }

  if (valuesAll.length === 0) {
    return {
      status: 'unavailable',
      reason: 'no attempts reported this metric',
      value: null,
      denominator: acceptedCount,
      totalAttempts,
      rejectedAttempts: rejectedCount,
      totalNumerator: null,
      coverage,
      spread: null,
    }
  }

  const dataStatus = missingCount === 0 ? 'complete' : 'partial'
  const perAccepted = totalNumerator / acceptedCount

  // Group total spend (including rejected retries) per case that eventually accepted
  const byCase = new Map()
  for (const attempt of included) {
    const key = attempt.caseId ?? '__unknown__'
    if (!byCase.has(key)) byCase.set(key, { accepted: 0, values: [] })
    const bucket = byCase.get(key)
    if (attempt.accepted) bucket.accepted += 1
    const val = extractor(attempt)
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      bucket.values.push(val)
    }
  }
  const perAcceptedCaseTotals = []
  for (const bucket of byCase.values()) {
    if (bucket.accepted > 0 && bucket.values.length > 0) {
      perAcceptedCaseTotals.push(bucket.values.reduce((s, v) => s + v, 0) / bucket.accepted)
    }
  }
  const spread =
    perAcceptedCaseTotals.length > 0
      ? computeSpread(perAcceptedCaseTotals)
      : computeSpread(valuesAcceptedOnly)

  return {
    status: dataStatus === 'complete' ? 'ok' : 'partial',
    dataStatus,
    value: perAccepted,
    denominator: acceptedCount,
    totalAttempts,
    rejectedAttempts: rejectedCount,
    totalNumerator,
    coverage,
    spread,
  }
}

/**
 * Unit-aware wrapper around `computePerAcceptedDelivery`.
 * Preserves currency/quota units and marks heterogeneous mixes (e.g. BRL + USD)
 * as `status: 'incomparable'` with `value: null` and per-unit breakdowns that
 * retain rejected attempts in each unit's numerator.
 */
export function computePerAcceptedDeliveryWithUnit(attempts, extractor, unitExtractor) {
  const included = attempts.filter((a) => !a.excluded)
  const units = new Set()
  for (const a of included) {
    const val = extractor(a)
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      units.add(unitExtractor(a) ?? 'unknown')
    }
  }
  if (units.size <= 1) {
    const base = computePerAcceptedDelivery(attempts, extractor)
    const [singleUnit] = [...units]
    return singleUnit ? { ...base, unit: singleUnit } : base
  }
  const acceptedCount = included.filter((a) => a.accepted).length
  const byUnit = {}
  for (const unit of [...units].sort()) {
    const unitIncluded = included.filter((a) => {
      const val = extractor(a)
      return (
        (typeof val === 'number' &&
          Number.isFinite(val) &&
          val >= 0 &&
          (unitExtractor(a) ?? 'unknown') === unit) ||
        a.accepted
      )
    })
    byUnit[unit] = computePerAcceptedDelivery(unitIncluded, (a) => {
      const val = extractor(a)
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null
      return (unitExtractor(a) ?? 'unknown') === unit ? val : null
    })
  }
  return {
    status: 'incomparable',
    dataStatus: 'partial',
    reason: 'heterogeneous_units',
    units: [...units].sort(),
    value: null,
    denominator: acceptedCount,
    totalAttempts: included.length,
    rejectedAttempts: included.filter((a) => !a.accepted).length,
    totalNumerator: null,
    byUnit,
  }
}

function summarizeUiQuality(attempts) {
  const relevant = attempts.filter((a) => !a.excluded && a.uiReview !== null)
  if (relevant.length === 0) return null
  let blindCount = 0
  let unblindedCount = 0
  let passedChecks = 0
  let totalChecks = 0
  let visualPasses = 0
  let visualReviewed = 0
  for (const a of relevant) {
    const u = a.uiReview
    if (u.status === 'unavailable') continue
    if (u.modelHidden) blindCount += 1
    else unblindedCount += 1
    if (u.verdict === 'pass' || u.verdict === 'fail') {
      visualReviewed += 1
      if (u.verdict === 'pass') visualPasses += 1
    }
    if (
      typeof u.interactionChecksPassed === 'number' &&
      typeof u.interactionChecksTotal === 'number'
    ) {
      passedChecks += u.interactionChecksPassed
      totalChecks += u.interactionChecksTotal
    }
  }
  return {
    attemptsWithUiReview: relevant.length,
    blindComparisons: blindCount,
    unblindedComparisons: unblindedCount,
    visualPassRate:
      visualReviewed > 0
        ? { passed: visualPasses, total: visualReviewed }
        : unavailable('no visual verdicts'),
    interactionChecks:
      totalChecks > 0
        ? { passed: passedChecks, total: totalChecks }
        : unavailable('no interaction checks'),
  }
}

function summarizeReviewQuality(attempts) {
  const relevant = attempts.filter((a) => !a.excluded && a.reviewScore !== null)
  if (relevant.length === 0) return null
  let detected = 0
  let totalRegressions = 0
  let falseBlocks = 0
  let decisions = 0
  let scoredAttempts = 0
  for (const a of relevant) {
    const r = a.reviewScore
    if (r.status === 'unavailable') continue
    if (typeof r.regressionsDetected === 'number' && typeof r.regressionsTotal === 'number') {
      detected += r.regressionsDetected
      totalRegressions += r.regressionsTotal
      scoredAttempts += 1
    }
    if (typeof r.falseBlocks === 'number' && typeof r.reviewDecisionsTotal === 'number') {
      falseBlocks += r.falseBlocks
      decisions += r.reviewDecisionsTotal
    }
  }
  return {
    scoredAttempts,
    regressionsDetected: detected,
    regressionsTotal: totalRegressions,
    detectionRate: totalRegressions > 0 ? detected / totalRegressions : null,
    falseBlocks,
    reviewDecisionsTotal: decisions,
    falseBlockRate: decisions > 0 ? falseBlocks / decisions : null,
  }
}

/**
 * Summarize one slice (e.g. a group or group+arm).
 * Rejected attempts remain included in per-accepted-delivery metrics.
 */
export function summarizeEvalSlice(attempts) {
  const excludedCount = attempts.filter((a) => a.excluded).length
  const included = attempts.filter((a) => !a.excluded)
  const acceptedCount = included.filter((a) => a.accepted).length
  const rejectedCount = included.filter((a) => !a.accepted).length
  const modelMismatches = included.filter((a) => a.modelMismatch === true).length
  const partialAttempts = included.filter((a) => a.dataCompleteness === 'partial').length
  const missingDataAttempts = included.filter((a) => a.dataCompleteness === 'missing').length
  const completeAttempts = included.filter((a) => a.dataCompleteness === 'complete').length

  const acceptedTimeValues = included
    .filter((a) => a.accepted && a.timeToAcceptMs !== null)
    .map((a) => a.timeToAcceptMs)

  const sumOf = (fn) => {
    const vals = included.map(fn).filter((v) => typeof v === 'number' && Number.isFinite(v))
    if (vals.length === 0) return unavailable('metric absent in slice')
    const total = vals.reduce((s, v) => s + v, 0)
    return {
      status: vals.length === included.length ? 'ok' : 'partial',
      total,
      observedAttempts: vals.length,
      totalAttempts: included.length,
    }
  }

  const deliveryStatus =
    included.length === 0
      ? 'empty'
      : acceptedCount === 0
        ? 'failed'
        : acceptedCount < included.length
          ? 'mixed'
          : 'accepted'

  return {
    deliveryStatus,
    ...(acceptedCount === 0 && included.length > 0
      ? { failureReason: 'zero_accepted_deliveries' }
      : {}),
    totalAttempts: included.length,
    acceptedCount,
    rejectedCount,
    excludedCount,
    acceptanceRate: included.length > 0 ? acceptedCount / included.length : null,
    modelMismatches,
    dataQuality: {
      completeAttempts,
      partialAttempts,
      missingDataAttempts,
      completenessStatus:
        included.length === 0
          ? 'missing'
          : completeAttempts === included.length
            ? 'complete'
            : missingDataAttempts === included.length
              ? 'missing'
              : 'partial',
    },
    timeToAcceptMs:
      acceptedCount === 0
        ? { status: 'failed', reason: 'zero_accepted_deliveries', spread: null }
        : acceptedTimeValues.length === 0
          ? unavailable('no accepted attempts reported timeToAcceptMs')
          : { status: 'ok', spread: computeSpread(acceptedTimeValues) },
    costPerAcceptedDelivery: computePerAcceptedDeliveryWithUnit(
      included,
      (a) => (a.observableCost.status === 'ok' ? a.observableCost.amount : null),
      (a) => (a.observableCost.status === 'ok' ? (a.observableCost.currency ?? 'unknown') : null),
    ),
    quotaPerAcceptedDelivery: computePerAcceptedDeliveryWithUnit(
      included,
      (a) => (a.observableQuota.status === 'ok' ? a.observableQuota.amount : null),
      (a) => (a.observableQuota.status === 'ok' ? (a.observableQuota.unit ?? 'unknown') : null),
    ),
    tokensPerAcceptedDelivery: computePerAcceptedDelivery(included, (a) =>
      a.tokens.status === 'ok' ? a.tokens.total : null,
    ),
    callsPerAcceptedDelivery: computePerAcceptedDelivery(included, (a) => a.calls),
    delegationsPerAcceptedDelivery: computePerAcceptedDelivery(included, (a) => a.delegations),
    initialContextTokens: (() => {
      const vals = included.map((a) => a.initialContextTokens).filter((v) => v !== null)
      if (vals.length === 0) return unavailable('initialContextTokens not reported')
      return {
        status: vals.length === included.length ? 'ok' : 'partial',
        spread: computeSpread(vals),
        observedAttempts: vals.length,
        totalAttempts: included.length,
      }
    })(),
    rework: sumOf((a) => a.rework),
    undetectedFailures: sumOf((a) => a.undetectedFailures),
    humanInterventions: sumOf((a) => a.humanInterventions),
    uiQuality: summarizeUiQuality(included),
    reviewQuality: summarizeReviewQuality(included),
  }
}

/**
 * Derive a conservative recommendation for a task group.
 * Explicitly refuses to conclude superiority from token volume alone or from
 * fewer than 2 accepted deliveries per compared arm.
 */
export function buildGroupRecommendation(groupId, armSummaries, { simulated = false } = {}) {
  const arms = Object.keys(armSummaries)
  const limitations = []
  if (simulated) {
    limitations.push(
      'Simulated offline data — validates the collector only, not real model quality.',
    )
  }
  const hasPartial = arms.some(
    (arm) => armSummaries[arm].dataQuality.completenessStatus !== 'complete',
  )
  if (hasPartial) {
    limitations.push('One or more arms have partial or missing telemetry fields.')
  }
  const hasMismatch = arms.some((arm) => armSummaries[arm].modelMismatches > 0)
  if (hasMismatch) {
    limitations.push('Observed model mismatch detected (#583); same-model comparison compromised.')
  }
  const failedArms = arms.filter(
    (arm) => armSummaries[arm].acceptedCount === 0 && armSummaries[arm].totalAttempts > 0,
  )
  if (failedArms.length > 0) {
    limitations.push(`Zero accepted deliveries in arm(s): ${failedArms.join(', ')}.`)
  }
  const smallSamples = arms.filter(
    (arm) => armSummaries[arm].acceptedCount > 0 && armSummaries[arm].acceptedCount < 2,
  )
  if (smallSamples.length > 0) {
    limitations.push(
      `Insufficient sample size (n=1 accepted) in arm(s): ${smallSamples.join(', ')} — do not conclude superiority from a single example.`,
    )
  }
  const missingCost = arms.some(
    (arm) => armSummaries[arm].costPerAcceptedDelivery.status === 'unavailable',
  )
  if (missingCost) {
    limitations.push(
      'Observable monetary cost missing for at least one arm — do not conclude superiority from token volume alone.',
    )
  }

  let verdict = 'insufficient_evidence'
  let summary =
    'Insufficient evidence to declare a winning coordination mode; run authorized live trials with complete cost and quality telemetry.'

  if (simulated) {
    verdict = 'offline_validation_only'
    summary = `Group ${groupId} validated offline across ${arms.length} arm(s). Live recommendation requires budgeted, authorized runs.`
  } else if (
    arms.length >= 2 &&
    failedArms.length === 0 &&
    smallSamples.length === 0 &&
    !hasMismatch &&
    !missingCost
  ) {
    verdict = 'ready_for_human_review'
    summary = `Group ${groupId} has >=2 accepted deliveries per arm with complete cost/model identity; compare cost-per-accepted-delivery, undetected failures, and rework before recommending.`
  }

  return { verdict, summary, limitations }
}

/**
 * Full offline evaluation report builder.
 */
export function buildEvalReport(dataset) {
  const simulated = dataset?.simulated === true
  const rawAttempts = Array.isArray(dataset?.attempts) ? dataset.attempts : []
  const normalized = rawAttempts.map((attempt) => normalizeEvalAttempt(attempt))

  const byGroup = {}
  for (const group of TASK_GROUPS) {
    const groupAttempts = normalized.filter((a) => a.group === group.id)
    const armNames = [...new Set(groupAttempts.map((a) => a.arm))].sort()
    const byArm = Object.fromEntries(
      armNames.map((arm) => [arm, summarizeEvalSlice(groupAttempts.filter((a) => a.arm === arm))]),
    )
    byGroup[group.id] = {
      label: group.label,
      overall: summarizeEvalSlice(groupAttempts),
      byArm,
      recommendation: buildGroupRecommendation(group.id, byArm, { simulated }),
    }
  }

  return {
    meta: {
      kind: 'pantheon-eval-585-report',
      schemaVersion: EVAL_SCHEMA_VERSION,
      simulated,
      label: typeof dataset?.label === 'string' ? dataset.label : 'unnamed',
      paidInferenceUsed: false,
      disclaimer: simulated
        ? 'SIMULATED / OFFLINE VALIDATION ONLY — NOT REAL MODEL PERFORMANCE'
        : 'COLLECTED RUN DATA — REVIEW LIMITATIONS AND EXCLUSIONS BEFORE CONCLUDING',
    },
    protocol: REPRO_PROTOCOL,
    modalities: MODALITIES,
    instrumentation: INSTRUMENTATION_INVENTORY,
    overall: summarizeEvalSlice(normalized),
    byGroup,
    attempts: normalized,
  }
}

function fmtNum(val, digits = 2) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 'n/a'
  return Number.isInteger(val) ? String(val) : val.toFixed(digits)
}

function fmtPerAccepted(metric, unit = '') {
  if (!metric) return 'n/a'
  if (metric.status === 'failed') {
    return `FAILED (${metric.reason}, denom=0, wasted=${metric.totalNumerator === null ? 'n/a' : fmtNum(metric.totalNumerator, 4)}${unit})`
  }
  if (metric.status === 'unavailable') {
    return `unavailable (denom=${metric.denominator})`
  }
  const flag = metric.dataStatus === 'partial' ? ' [partial]' : ''
  const spread = metric.spread
    ? ` [min=${fmtNum(metric.spread.min, 4)}, med=${fmtNum(metric.spread.median, 4)}, max=${fmtNum(metric.spread.max, 4)}, n=${metric.spread.n}]`
    : ''
  return `${fmtNum(metric.value, 4)}${unit} (denom=${metric.denominator}, attempts=${metric.totalAttempts}, rej=${metric.rejectedAttempts})${spread}${flag}`
}

/**
 * Render deterministic Markdown report from `buildEvalReport()`.
 */
export function renderEvalMarkdown(report) {
  const lines = [
    `# Pantheon Eval #585 — ${report.meta.label}`,
    '',
    `> **${report.meta.disclaimer}**`,
    '',
    `## Overall`,
    '',
    `- Attempts: ${report.overall.totalAttempts} included (${report.overall.acceptedCount} accepted, ${report.overall.rejectedCount} rejected, ${report.overall.excludedCount} excluded)`,
    `- Cost / accepted delivery: ${fmtPerAccepted(report.overall.costPerAcceptedDelivery, ' USD')}`,
    `- Tokens / accepted delivery: ${fmtPerAccepted(report.overall.tokensPerAcceptedDelivery)}`,
    `- Calls / accepted delivery: ${fmtPerAccepted(report.overall.callsPerAcceptedDelivery)}`,
    `- Delegations / accepted delivery: ${fmtPerAccepted(report.overall.delegationsPerAcceptedDelivery)}`,
    `- Data quality: ${report.overall.dataQuality.completenessStatus} (complete=${report.overall.dataQuality.completeAttempts}, partial=${report.overall.dataQuality.partialAttempts}, missing=${report.overall.dataQuality.missingDataAttempts})`,
    `- Model mismatches (#583): ${report.overall.modelMismatches}`,
    '',
    '## Modalities (Executable vs Proposed)',
    '',
    '| Modality | Status | Executable Via |',
    '| --- | --- | --- |',
  ]
  for (const mod of report.modalities) {
    lines.push(
      `| ${mod.label} | ${mod.executionStatus} | ${mod.executableVia ?? 'proposed only'} |`,
    )
  }
  lines.push('', '## Results by Task Group', '')
  for (const group of TASK_GROUPS) {
    const data = report.byGroup[group.id]
    lines.push(`### ${group.label} (\`${group.id}\`)`, '')
    lines.push(
      `- Recommendation (\`${data.recommendation.verdict}\`): ${data.recommendation.summary}`,
    )
    for (const lim of data.recommendation.limitations) {
      lines.push(`- Limitation: ${lim}`)
    }
    lines.push(
      '',
      '| Arm | Accepted/Total (Rej) | Cost / Accepted | Tokens / Accepted | Model Mismatches | Data Quality |',
    )
    lines.push('| --- | --- | --- | --- | --- | --- |')
    for (const [arm, slice] of Object.entries(data.byArm)) {
      lines.push(
        `| ${arm} | ${slice.acceptedCount}/${slice.totalAttempts} (${slice.rejectedCount}) | ${fmtPerAccepted(slice.costPerAcceptedDelivery, ' USD')} | ${fmtPerAccepted(slice.tokensPerAcceptedDelivery)} | ${slice.modelMismatches} | ${slice.dataQuality.completenessStatus} |`,
      )
    }
    if (data.overall.uiQuality) {
      const ui = data.overall.uiQuality
      const vp =
        ui.visualPassRate.status === 'unavailable'
          ? 'unavailable'
          : `${ui.visualPassRate.passed}/${ui.visualPassRate.total}`
      const ic =
        ui.interactionChecks.status === 'unavailable'
          ? 'unavailable'
          : `${ui.interactionChecks.passed}/${ui.interactionChecks.total}`
      lines.push(
        '',
        `- UI quality: blind=${ui.blindComparisons}, unblinded=${ui.unblindedComparisons}, visual=${vp}, interactions=${ic}`,
      )
    }
    if (data.overall.reviewQuality) {
      const rev = data.overall.reviewQuality
      lines.push(
        '',
        `- Review quality: regressionsDetected=${rev.regressionsDetected}/${rev.regressionsTotal}, falseBlocks=${rev.falseBlocks}/${rev.reviewDecisionsTotal}`,
      )
    }
    lines.push('')
  }
  return `${lines.join('\n')}\n`
}
