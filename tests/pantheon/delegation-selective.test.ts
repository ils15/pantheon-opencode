/**
 * Selective delegation: planning only on explicit request, coupled work stays on
 * one agent, and context isolation means one child, not a team.
 *
 * Run: node --test tests/pantheon/delegation-selective.test.ts
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assessParallelization,
  selectDelegationWorkflow,
} from '../../src/pantheon/delegation-policy.ts'

test('size and risk require review but never trigger Athena planning on their own', () => {
  for (const input of [
    { touchedFilesCount: 6 },
    { touchedFilesCount: 1, estimatedDiffLines: 400 },
    { touchedFilesCount: 1, hasAuthOrSecurityChange: true },
    { touchedFilesCount: 4, risk: 'high' as const },
  ]) {
    const selection = selectDelegationWorkflow(input)
    assert.equal(selection.skipAthenaPlanning, true, JSON.stringify(input))
    assert.equal(selection.reviewCycle.mode, 'cycle', JSON.stringify(input))
  }
  assert.equal(
    selectDelegationWorkflow({ touchedFilesCount: 1, explicitPlanRequested: true })
      .skipAthenaPlanning,
    false,
  )
})

test('coupled work stays on one agent even when several workstreams are named', () => {
  const result = assessParallelization({
    touchedFilesCount: 6,
    independentWorkstreams: 3,
    sharedContextHeavy: true,
  })
  assert.equal(result.parallelize, false)
  assert.equal(result.recommendedWorkers, 1)
})

test('context isolation recommends a single isolated child', () => {
  const result = assessParallelization({ touchedFilesCount: 1, needsContextIsolation: true })
  assert.equal(result.parallelize, false)
  assert.equal(result.recommendedWorkers, 1)
  assert.match(result.reason, /isolated subagent/)
})

test('parallel workstreams stay capped at four and never imply a council', () => {
  const selection = selectDelegationWorkflow({ touchedFilesCount: 8, independentWorkstreams: 20 })
  assert.equal(selection.parallelization.recommendedWorkers, 4)
  assert.equal(selection.skipCouncil, true)
})
