import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CANONICAL_REVIEW_VERDICTS,
  LEGACY_VERDICT_MAP,
  normalizeReviewVerdict,
  reconcileReviewVerdict,
} from '../../src/pantheon/verdict-contract.ts'

test('canonical verdict set matches pantheon_review_verdict enum', () => {
  assert.deepEqual(CANONICAL_REVIEW_VERDICTS, ['APPROVE', 'APPROVE_WITH_NOTES', 'BLOCK'])
  assert.equal(LEGACY_VERDICT_MAP.APPROVE.legacyAlias, false)
  assert.equal(LEGACY_VERDICT_MAP.APPROVE_WITH_NOTES.legacyAlias, false)
  assert.equal(LEGACY_VERDICT_MAP.BLOCK.legacyAlias, false)
})

test('explicit legacy mapping normalizes PASS, PASS_WITH_NOTES, and preserves BLOCK_INTENT', () => {
  const pass = normalizeReviewVerdict('pass')
  assert.equal(pass?.verdict, 'APPROVE')
  assert.equal(pass?.blocking, false)
  assert.equal(pass?.legacyAlias, true)
  assert.equal(pass?.recommendation, 'approve')

  const passWithNotes = normalizeReviewVerdict('  PASS_WITH_NOTES ')
  assert.equal(passWithNotes?.verdict, 'APPROVE_WITH_NOTES')
  assert.equal(passWithNotes?.blocking, false)
  assert.equal(passWithNotes?.legacyAlias, true)
  assert.equal(passWithNotes?.recommendation, 'changes-requested')

  const blockIntent = normalizeReviewVerdict('BLOCK_INTENT')
  assert.equal(blockIntent?.verdict, 'BLOCK')
  assert.equal(blockIntent?.blocking, true)
  assert.equal(blockIntent?.intentMismatch, true)
  assert.equal(blockIntent?.blockReason, 'intent_mismatch')
  assert.equal(blockIntent?.recommendation, 'intent-mismatch')
})

test('missing or unknown verdict fails closed and never approves', () => {
  assert.equal(normalizeReviewVerdict(undefined), null)
  assert.equal(normalizeReviewVerdict(''), null)
  assert.equal(normalizeReviewVerdict('LGTM'), null)

  const missing = reconcileReviewVerdict({})
  assert.equal(missing.canApprove, false)
  assert.equal(missing.blocking, true)
  assert.equal(missing.verdict, null)
  assert.equal(missing.blockReason, 'missing_verdict')

  const unknown = reconcileReviewVerdict({ toolVerdict: 'MAYBE' })
  assert.equal(unknown.canApprove, false)
  assert.equal(unknown.blocking, true)
  assert.equal(unknown.verdict, null)
  assert.equal(unknown.blockReason, 'missing_verdict')
})

test('conflicting tool and text verdicts fail closed and preserve intent mismatch', () => {
  const conflict = reconcileReviewVerdict({
    toolVerdict: 'APPROVE',
    textVerdict: 'BLOCK',
    hasEvidence: true,
  })
  assert.equal(conflict.canApprove, false)
  assert.equal(conflict.blocking, true)
  assert.equal(conflict.verdict, 'BLOCK')
  assert.equal(conflict.blockReason, 'conflicting_verdict')
  assert.equal(conflict.conflicts?.length, 2)

  const intentConflict = reconcileReviewVerdict({
    toolVerdict: 'APPROVE',
    textVerdict: 'BLOCK_INTENT',
    hasEvidence: true,
  })
  assert.equal(intentConflict.canApprove, false)
  assert.equal(intentConflict.blocking, true)
  assert.equal(intentConflict.intentMismatch, true)
  assert.equal(intentConflict.blockReason, 'intent_mismatch')
  assert.equal(intentConflict.recommendation, 'intent-mismatch')
})

test('stale approval from prior revision cannot validate changed content', () => {
  const stale = reconcileReviewVerdict({
    toolVerdict: 'APPROVE',
    textVerdict: 'PASS',
    expectedRevision: 'rev-new',
    reviewedRevision: 'rev-old',
    hasEvidence: true,
  })
  assert.equal(stale.canApprove, false)
  assert.equal(stale.blocking, true)
  assert.equal(stale.stale, true)
  assert.equal(stale.blockReason, 'stale_approval')

  const missingRev = reconcileReviewVerdict({
    toolVerdict: 'APPROVE',
    expectedRevision: 'rev-new',
    hasEvidence: true,
  })
  assert.equal(missingRev.canApprove, false)
  assert.equal(missingRev.stale, true)
  assert.equal(missingRev.blockReason, 'stale_approval')
})

test('approving verdict without evidence cannot approve', () => {
  const noEvidence = reconcileReviewVerdict({
    toolVerdict: 'APPROVE',
    textVerdict: 'PASS',
    expectedRevision: 'abc123',
    reviewedRevision: 'abc123',
    hasEvidence: false,
  })
  assert.equal(noEvidence.canApprove, false)
  assert.equal(noEvidence.blocking, true)
  assert.equal(noEvidence.blockReason, 'missing_evidence')

  const omittedEvidence = reconcileReviewVerdict({ toolVerdict: 'APPROVE' })
  assert.equal(omittedEvidence.canApprove, false)
  assert.equal(omittedEvidence.blocking, true)
  assert.equal(omittedEvidence.blockReason, 'missing_evidence')

  const passWithNotesOmitted = reconcileReviewVerdict({
    toolVerdict: 'APPROVE_WITH_NOTES',
    textVerdict: 'PASS_WITH_NOTES',
  })
  assert.equal(passWithNotesOmitted.canApprove, false)
  assert.equal(passWithNotesOmitted.blockReason, 'missing_evidence')
})

test('APPROVE_WITH_NOTES is non-blocking with matching revision and evidence, BLOCK always blocks', () => {
  const withNotes = reconcileReviewVerdict({
    toolVerdict: 'APPROVE_WITH_NOTES',
    textVerdict: 'PASS_WITH_NOTES',
    expectedRevision: 'abc123',
    reviewedRevision: 'abc123',
    hasEvidence: true,
  })
  assert.equal(withNotes.verdict, 'APPROVE_WITH_NOTES')
  assert.equal(withNotes.canApprove, true)
  assert.equal(withNotes.blocking, false)
  assert.equal(withNotes.legacyAliasUsed, true)

  const blocked = reconcileReviewVerdict({
    toolVerdict: 'BLOCK',
    textVerdict: 'BLOCK_INTENT',
    expectedRevision: 'abc123',
    reviewedRevision: 'abc123',
    hasEvidence: true,
  })
  assert.equal(blocked.verdict, 'BLOCK')
  assert.equal(blocked.canApprove, false)
  assert.equal(blocked.blocking, true)
  assert.equal(blocked.intentMismatch, true)
  assert.equal(blocked.blockReason, 'intent_mismatch')
})
