import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  APPROVAL_TTL_MS,
  approvalInputHash,
  approvedQuestionMarkers,
  hasApproval,
  mintApproval,
  resetApprovals,
} from '../../src/pantheon/approvals.ts'
import { guardrailApprovalMarker } from '../../src/pantheon/edit-guardrails.ts'

const markerFor = (input: unknown) => guardrailApprovalMarker(approvalInputHash(input).slice(0, 12))

test('hash-pinned: approving one call never approves a different one', () => {
  resetApprovals()
  const a = approvalInputHash({ command: 'ls -la' })
  const b = approvalInputHash({ command: 'ls -la ' }) // one trailing space differs
  mintApproval('ses_1', a)
  assert.equal(hasApproval('ses_1', a), true)
  assert.equal(hasApproval('ses_1', b), false, 'near-identical input is NOT approved')
})

test('session-scoped and TTL-bounded (fail-closed on expiry)', () => {
  resetApprovals()
  const hash = approvalInputHash('rm -rf /tmp/scratch')
  mintApproval('ses_2', hash, 1_000)
  assert.equal(hasApproval('ses_3', hash, 1_000), false, 'another session gains nothing')
  assert.equal(hasApproval('ses_2', hash, 1_000 + APPROVAL_TTL_MS - 1), true, 'inside TTL')
  assert.equal(hasApproval('ses_2', hash, 1_000 + APPROVAL_TTL_MS + 1), false, 'expired')
})

/** One `question` call as the host reports it: answers match questions by position. */
const asked = (...pairs: [question: string, ...answer: string[]][]) =>
  approvedQuestionMarkers(
    { questions: pairs.map(([question]) => ({ question, header: 'Approve' })) },
    { output: { answers: pairs.map(([, ...answer]) => answer) } },
  )

test('approval reads the user answer, never the wording of the question', () => {
  const marker = markerFor('curl')
  const hash = marker.slice(-12)
  const ask = `Approve this call, yes or no? (${marker})`
  for (const yes of ['Approve', 'sim', '(Recomendado) Aprovar', 'Yes, go ahead']) {
    assert.deepEqual(asked([ask, yes]), [hash], yes)
  }
  for (const no of ['Deny', 'não', 'Do not approve', "Don't approve", 'later', '']) {
    assert.deepEqual(asked([ask, no]), [], no)
  }
  assert.deepEqual(asked([ask]), [], 'unanswered')
})

test('approval is bound to the question that names the marker', () => {
  const other = 'guardrail-approval-0123456789ab'
  const marker = markerFor('curl')
  assert.deepEqual(asked(['Continue?', 'yes']), [], 'no marker, no approval')
  assert.deepEqual(asked([marker, 'Deny'], ['Continue?', 'yes']), [])
  assert.deepEqual(asked([marker, 'no'], [other, 'yes']), ['0123456789ab'])
  assert.deepEqual(asked([`${marker} and ${other}`, 'yes']), [], 'two markers are ambiguous')
  // The deny message carries the full hash; its first 12 characters pin the call.
  assert.deepEqual(asked([`guardrail-approval-${'ab'.repeat(32)}`, 'yes']), ['ab'.repeat(6)])
})

test('a malformed question event approves nothing', () => {
  const input = { questions: [{ question: 'guardrail-approval-0123456789ab' }] }
  for (const result of [undefined, null, {}, { output: 'yes' }, { output: { answers: 'yes' } }]) {
    assert.deepEqual(approvedQuestionMarkers(input, result), [])
  }
  assert.deepEqual(approvedQuestionMarkers(null, { output: { answers: [['yes']] } }), [])
})

test('bounded memory: oldest evicted beyond the per-session cap', () => {
  resetApprovals()
  for (let i = 0; i < 70; i += 1) {
    mintApproval('ses_bulk', approvalInputHash(`cmd-${i}`), 2_000 + i)
  }
  // The oldest (cmd-0..5) were evicted; recent ones live.
  assert.equal(hasApproval('ses_bulk', approvalInputHash('cmd-0'), 2_100), false)
  assert.equal(hasApproval('ses_bulk', approvalInputHash('cmd-69'), 2_100), true)
})

test('empty ids mint nothing (defensive)', () => {
  resetApprovals()
  mintApproval('', approvalInputHash('x'))
  mintApproval('ses_x', '')
  assert.equal(hasApproval('', approvalInputHash('x')), false)
  assert.equal(hasApproval('ses_x', ''), false)
})
