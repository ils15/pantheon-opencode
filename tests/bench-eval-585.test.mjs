import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import {
  buildEvalReport,
  buildGroupRecommendation,
  computePerAcceptedDelivery,
  normalizeEvalAttempt,
  renderEvalMarkdown,
  summarizeEvalSlice,
  summarizeStepLedgerEntries,
} from '../bench/lib/eval-collector.mjs'
import {
  EVAL_CASES,
  EXCLUSION_CRITERIA,
  getCasesByGroup,
  INSTRUMENTATION_INVENTORY,
  MODALITIES,
  REPRO_PROTOCOL,
  TASK_GROUPS,
  validateSuiteSpec,
} from '../bench/lib/eval-suite.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '..')

test('suite spec defines exactly 12 reproducible cases (3 per group)', () => {
  const check = validateSuiteSpec()
  assert.equal(check.valid, true, check.errors.join('; '))
  assert.equal(EVAL_CASES.length, 12)
  assert.equal(TASK_GROUPS.length, 4)
  for (const group of TASK_GROUPS) {
    assert.equal(getCasesByGroup(group.id).length, 3, `group ${group.id} must have 3 cases`)
  }
  assert.ok(EXCLUSION_CRITERIA.length >= 4)
  assert.equal(REPRO_PROTOCOL.paidInferenceInCi, false)
  assert.equal(REPRO_PROTOCOL.sameModelFirst, true)
  assert.equal(REPRO_PROTOCOL.reviewAblationSeparate, true)
})

test('modalities and instrumentation clearly separate executable vs proposed', () => {
  const executable = MODALITIES.filter((m) => m.executionStatus === 'executable')
  const proposed = MODALITIES.filter((m) => m.executionStatus === 'proposed')
  assert.ok(executable.length >= 2)
  assert.ok(proposed.length >= 3)
  for (const m of executable) {
    assert.equal(typeof m.executableVia, 'string')
  }
  for (const m of proposed) {
    assert.equal(m.executableVia, null)
  }
  assert.ok(INSTRUMENTATION_INVENTORY.reused.some((r) => r.source.includes('step-ledger.ts')))
  assert.ok(INSTRUMENTATION_INVENTORY.gaps.length >= 4)
})

test('summarizeStepLedgerEntries preserves null unknown tokens and sums hops/failures', () => {
  const summary = summarizeStepLedgerEntries([
    { hops: 1, tokensIn: null, tokensOut: null, verificationAttempts: 1, verificationFailures: 0 },
    { hops: 2, tokensIn: null, tokensOut: null, verificationAttempts: 2, verificationFailures: 1 },
  ])
  assert.equal(summary.hops, 3)
  assert.equal(summary.tokensIn, null)
  assert.equal(summary.tokensOut, null)
  assert.equal(summary.stepsReportingTokens, 0)
  assert.equal(summary.verificationAttempts, 3)
  assert.equal(summary.verificationFailures, 1)

  const partial = summarizeStepLedgerEntries([
    { hops: 1, tokensIn: 1200, tokensOut: 300, verificationAttempts: 1, verificationFailures: 0 },
    { hops: 1, tokensIn: null, tokensOut: null, verificationAttempts: 1, verificationFailures: 1 },
  ])
  assert.equal(partial.hops, 2)
  assert.equal(partial.tokensIn, 1200)
  assert.equal(partial.tokensOut, 300)
  assert.equal(partial.stepsReportingTokens, 1)
})

test('normalizeEvalAttempt flags missing and partial data explicitly without zero-fill', () => {
  const missing = normalizeEvalAttempt({
    caseId: 'be-01',
    arm: 'direct-specialist',
    accepted: false,
  })
  assert.equal(missing.dataCompleteness, 'missing')
  assert.equal(missing.tokens.status, 'unavailable')
  assert.equal(missing.observableCost.status, 'unavailable')
  assert.equal(missing.observableQuota.status, 'unavailable')
  assert.equal(missing.timeToAcceptMs, null)
  assert.equal(missing.modelMismatch, null)
  assert.ok(missing.missingFields.includes('tokens'))
  assert.ok(missing.missingFields.includes('observableCost'))

  const fromLedger = normalizeEvalAttempt({
    caseId: 'be-03',
    arm: 'coordinated',
    accepted: true,
    modelRequested: 'model-a',
    modelObserved: 'model-b',
    stepLedger: [
      { hops: 2, tokensIn: 5000, tokensOut: 900, verificationAttempts: 3, verificationFailures: 2 },
    ],
  })
  assert.equal(fromLedger.delegations, 2)
  assert.equal(fromLedger.delegationsSource, 'step-ledger.hops')
  assert.equal(fromLedger.rework, 2)
  assert.equal(fromLedger.tokens.status, 'partial')
  assert.equal(fromLedger.tokens.input, 5000)
  assert.equal(fromLedger.tokens.total, null)
  assert.equal(fromLedger.modelMismatch, true)
  assert.equal(fromLedger.dataCompleteness, 'partial')
})

test('computePerAcceptedDelivery counts rejected attempts in numerator with explicit denominator and spread', () => {
  const attempts = [
    normalizeEvalAttempt({
      caseId: 'be-01',
      arm: 'direct-specialist',
      accepted: false,
      observableCost: { amount: 0.04, currency: 'USD' },
    }),
    normalizeEvalAttempt({
      caseId: 'be-01',
      arm: 'direct-specialist',
      accepted: true,
      observableCost: { amount: 0.06, currency: 'USD' },
    }),
    normalizeEvalAttempt({
      caseId: 'be-02',
      arm: 'direct-specialist',
      accepted: true,
      observableCost: { amount: 0.02, currency: 'USD' },
    }),
  ]

  const result = computePerAcceptedDelivery(attempts, (a) =>
    a.observableCost.status === 'ok' ? a.observableCost.amount : null,
  )
  assert.equal(result.status, 'ok')
  assert.equal(result.dataStatus, 'complete')
  assert.equal(result.denominator, 2)
  assert.equal(result.totalAttempts, 3)
  assert.equal(result.rejectedAttempts, 1)
  assert.ok(Math.abs(result.totalNumerator - 0.12) < 1e-9)
  assert.ok(Math.abs(result.value - 0.06) < 1e-9)
  assert.equal(result.spread.min, 0.02)
  assert.equal(result.spread.max, 0.1)
  assert.ok(Math.abs(result.spread.median - 0.06) < 1e-9)
  assert.equal(result.spread.p80, 0.1)
  assert.equal(result.spread.n, 2)
})

test('computePerAcceptedDelivery returns explicit failure when zero deliveries pass', () => {
  const attempts = [
    normalizeEvalAttempt({
      caseId: 'ui-03',
      arm: 'opencode-native',
      accepted: false,
      observableCost: { amount: 0.05, currency: 'USD' },
    }),
    normalizeEvalAttempt({
      caseId: 'ui-03',
      arm: 'opencode-native',
      accepted: false,
      observableCost: { amount: 0.03, currency: 'USD' },
    }),
  ]

  const result = computePerAcceptedDelivery(attempts, (a) =>
    a.observableCost.status === 'ok' ? a.observableCost.amount : null,
  )
  assert.equal(result.status, 'failed')
  assert.equal(result.reason, 'zero_accepted_deliveries')
  assert.equal(result.value, null)
  assert.equal(result.denominator, 0)
  assert.equal(result.totalAttempts, 2)
  assert.equal(result.rejectedAttempts, 2)
  assert.ok(Math.abs(result.totalNumerator - 0.08) < 1e-9)
  assert.equal(result.spread, null)

  const slice = summarizeEvalSlice(attempts)
  assert.equal(slice.deliveryStatus, 'failed')
  assert.equal(slice.failureReason, 'zero_accepted_deliveries')
})

test('computePerAcceptedDelivery marks partial coverage instead of zero-filling missing attempts', () => {
  const attempts = [
    normalizeEvalAttempt({
      caseId: 'dc-01',
      arm: 'coordinated',
      accepted: false,
      observableCost: { status: 'unavailable', reason: 'missing' },
    }),
    normalizeEvalAttempt({
      caseId: 'dc-01',
      arm: 'coordinated',
      accepted: true,
      observableCost: { amount: 0.1, currency: 'USD' },
    }),
  ]

  const result = computePerAcceptedDelivery(attempts, (a) =>
    a.observableCost.status === 'ok' ? a.observableCost.amount : null,
  )
  assert.equal(result.status, 'partial')
  assert.equal(result.dataStatus, 'partial')
  assert.equal(result.coverage.observedAttempts, 1)
  assert.equal(result.coverage.missingAttempts, 1)
})

test('UI review flags unblinded comparisons and review scoring tracks detections and false blocks', () => {
  const uiUnblinded = normalizeEvalAttempt({
    caseId: 'ui-01',
    arm: 'direct-specialist',
    accepted: true,
    uiReview: {
      modelHidden: false,
      verdict: 'pass',
      interactionChecksPassed: 3,
      interactionChecksTotal: 4,
    },
  })
  assert.equal(uiUnblinded.uiReview.status, 'invalid_unblinded')

  const review = normalizeEvalAttempt({
    caseId: 'ir-03',
    arm: 'coordinated',
    accepted: true,
    reviewScore: {
      regressionsDetected: 2,
      regressionsTotal: 3,
      falseBlocks: 1,
      reviewDecisionsTotal: 5,
    },
  })
  const slice = summarizeEvalSlice([review])
  assert.equal(slice.reviewQuality.regressionsDetected, 2)
  assert.equal(slice.reviewQuality.regressionsTotal, 3)
  assert.equal(slice.reviewQuality.falseBlocks, 1)
  assert.equal(slice.reviewQuality.reviewDecisionsTotal, 5)
})

test('recommendation refuses superiority claims on single sample or missing cost', () => {
  const armSingle = summarizeEvalSlice([
    normalizeEvalAttempt({
      caseId: 'be-01',
      arm: 'direct-specialist',
      accepted: true,
      modelRequested: 'm1',
      modelObserved: 'm1',
      observableCost: { status: 'unavailable' },
    }),
  ])
  const rec = buildGroupRecommendation('backend-tests', { 'direct-specialist': armSingle })
  assert.equal(rec.verdict, 'insufficient_evidence')
  assert.ok(rec.limitations.some((l) => l.includes('single example')))
  assert.ok(rec.limitations.some((l) => l.includes('token volume alone')))
})

test('heterogeneous currency/quota units are marked incomparable instead of summed', () => {
  const attempts = [
    normalizeEvalAttempt({
      caseId: 'B1',
      group: 'backend-tests',
      modality: 'direct-specialist',
      accepted: false,
      observableCost: { amount: 5, currency: 'BRL' },
      observableQuota: { amount: 10, unit: 'credits' },
    }),
    normalizeEvalAttempt({
      caseId: 'B1',
      group: 'backend-tests',
      modality: 'direct-specialist',
      accepted: true,
      observableCost: { amount: 1, currency: 'USD' },
      observableQuota: { amount: 2, unit: 'requests' },
    }),
  ]
  const summary = summarizeEvalSlice(attempts)
  assert.equal(summary.costPerAcceptedDelivery.status, 'incomparable')
  assert.equal(summary.costPerAcceptedDelivery.value, null)
  assert.deepEqual(summary.costPerAcceptedDelivery.units, ['BRL', 'USD'])
  assert.equal(summary.costPerAcceptedDelivery.byUnit.BRL.totalNumerator, 5)
  assert.equal(summary.costPerAcceptedDelivery.byUnit.USD.totalNumerator, 1)
  assert.equal(summary.quotaPerAcceptedDelivery.status, 'incomparable')
  assert.equal(summary.quotaPerAcceptedDelivery.value, null)
  assert.deepEqual(summary.quotaPerAcceptedDelivery.units, ['credits', 'requests'])
})

test('eval-offline CLI validates simulated fixture and produces clean markdown and JSON reports', () => {
  const fixturePath = join(REPO_ROOT, 'bench', 'fixtures', 'eval-585-simulated.json')
  const dataset = JSON.parse(readFileSync(fixturePath, 'utf8'))
  const report = buildEvalReport(dataset)
  assert.equal(report.meta.simulated, true)
  assert.equal(report.meta.paidInferenceUsed, false)
  assert.equal(report.overall.totalAttempts, 13)
  assert.equal(report.overall.acceptedCount, 11)
  assert.equal(report.overall.rejectedCount, 2)
  assert.equal(report.overall.modelMismatches, 1)
  assert.equal(report.byGroup['ui-a11y-errors'].byArm['opencode-native'].deliveryStatus, 'failed')

  const md = renderEvalMarkdown(report)
  assert.match(md, /SIMULATED \/ OFFLINE VALIDATION ONLY/)
  assert.match(md, /zero_accepted_deliveries/)

  const dir = mkdtempSync(join(tmpdir(), 'pantheon-eval-585-'))
  try {
    const outJson = join(dir, 'report.json')
    const outMd = join(dir, 'report.md')
    execFileSync(
      process.execPath,
      [
        join(REPO_ROOT, 'bench', 'bin', 'eval-offline.mjs'),
        '--input',
        fixturePath,
        '--out-json',
        outJson,
        '--out-md',
        outMd,
      ],
      { cwd: REPO_ROOT },
    )
    const parsed = JSON.parse(readFileSync(outJson, 'utf8'))
    assert.equal(parsed.meta.kind, 'pantheon-eval-585-report')
    assert.match(readFileSync(outMd, 'utf8'), /Pantheon Eval #585/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
