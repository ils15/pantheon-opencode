import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { getSharedBus } from '../../src/pantheon/bus.ts'
import {
  confirmRemediationStart,
  createInMemoryReviewAttemptStore,
  createReviewVerdictTool,
  MAX_AUTO_REMEDIATIONS,
  type ReviewAttemptRecord,
  reconcileReviewAttempt,
  recordDispatchFailure,
  requestExternalFix,
} from '../../src/pantheon/review-verdict.ts'

interface VerdictResponse {
  ok: boolean
  code?: string
  error?: string
  verdict?: string
  targetAgent?: string
  findingsCount?: number
  findings?: Array<{ severity: string; file?: string; line?: number; message: string }>
  controlMode?: string
  remediationState?: string
  verdictRecorded?: boolean
  fixRequested?: boolean
  startConfirmed?: boolean
  dispatchFailed?: boolean
  dispatchError?: string
  attemptId?: string
  reviewId?: string
  contentDigest?: string
  eventId?: string
  replayed?: boolean
  syntheticTriggered?: boolean
  syntheticSessionID?: string
  remediationAttempt?: number
  maxRemediations?: number
}

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'pantheon-verdict-control-'))
}

async function callTool(
  tool: ReturnType<typeof createReviewVerdictTool>,
  input: Record<string, unknown>,
  context: Record<string, unknown>,
): Promise<VerdictResponse> {
  const res = await tool.execute(input, context)
  return JSON.parse(res.output) as VerdictResponse
}

test('external control mode: BLOCK returns structured verdict and findings without calling switchAgent or synthetic', async () => {
  const dir = makeTempDir()
  const switchCalls: Array<Record<string, unknown>> = []
  const syntheticCalls: Array<Record<string, unknown>> = []
  const events: Array<{ remediationState?: string; controlMode?: string }> = []
  const off = getSharedBus().on('review:verdict', (ev) => {
    events.push({ remediationState: ev.remediationState, controlMode: ev.controlMode })
  })

  try {
    const tool = createReviewVerdictTool(
      {
        get: async () => ({ parentID: 'ses_parent' }),
        switchAgent: async (input) => {
          switchCalls.push(input as Record<string, unknown>)
        },
        synthetic: async (input) => {
          syntheticCalls.push(input as Record<string, unknown>)
          return { ok: true, started: true }
        },
      },
      { controlMode: 'external' },
    )

    const out = await callTool(
      tool,
      {
        verdict: 'BLOCK',
        summary: 'Missing input validation',
        targetAgent: 'brontes',
        reviewId: 'rev-1',
        contentDigest: 'sha256:aaa',
        findings: [
          {
            severity: 'critical',
            file: 'src/api.ts',
            line: 42,
            message: 'Unvalidated user payload',
            suggestion: 'Validate with schema before processing',
          },
        ],
      },
      { sessionID: 'ses_ext_1', agent: 'themis', directory: dir },
    )

    assert.equal(out.ok, true)
    assert.equal(out.verdict, 'BLOCK')
    assert.equal(out.controlMode, 'external')
    assert.equal(out.remediationState, 'verdict_recorded')
    assert.equal(out.verdictRecorded, true)
    assert.equal(out.fixRequested, false)
    assert.equal(out.startConfirmed, false)
    assert.equal(out.dispatchFailed, false)
    assert.equal(out.syntheticTriggered, false)
    assert.equal(out.findingsCount, 1)
    assert.equal(out.findings?.[0]?.file, 'src/api.ts')
    assert.equal(out.findings?.[0]?.line, 42)
    assert.equal(switchCalls.length, 0, 'external mode must never call switchAgent')
    assert.equal(syntheticCalls.length, 0, 'external mode must never call synthetic')
    assert.equal(events.length, 1)
    assert.equal(events[0]?.controlMode, 'external')
    assert.equal(events[0]?.remediationState, 'verdict_recorded')
  } finally {
    off()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('external control mode can also be declared via context.controlMode', async () => {
  const dir = makeTempDir()
  let syntheticCalls = 0
  let switchCalls = 0
  try {
    const tool = createReviewVerdictTool({
      switchAgent: async () => {
        switchCalls += 1
      },
      synthetic: async () => {
        syntheticCalls += 1
      },
    })

    const out = await callTool(
      tool,
      { verdict: 'BLOCK', summary: 'Blocked by context mode', targetAgent: 'brontes' },
      { sessionID: 'ses_ctx_ext', controlMode: 'external', directory: dir },
    )
    assert.equal(out.ok, true)
    assert.equal(out.controlMode, 'external')
    assert.equal(out.remediationState, 'verdict_recorded')
    assert.equal(switchCalls, 0)
    assert.equal(syntheticCalls, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('autonomous mode preserves 2-attempt cap and resets on APPROVE', async () => {
  const dir = makeTempDir()
  let syntheticCalls = 0
  try {
    const tool = createReviewVerdictTool({
      synthetic: async () => {
        syntheticCalls += 1
      },
    })
    const ctx = { sessionID: 'ses_auto_cap', agent: 'themis', directory: dir }

    const r1 = await callTool(tool, { verdict: 'BLOCK', summary: 'Fail 1' }, ctx)
    assert.equal(r1.remediationState, 'fix_requested')
    assert.equal(r1.remediationAttempt, 1)
    assert.equal(r1.maxRemediations, MAX_AUTO_REMEDIATIONS)

    const r2 = await callTool(tool, { verdict: 'BLOCK', summary: 'Fail 2' }, ctx)
    assert.equal(r2.remediationState, 'fix_requested')
    assert.equal(r2.remediationAttempt, 2)

    const r3 = await callTool(tool, { verdict: 'BLOCK', summary: 'Fail 3' }, ctx)
    assert.equal(r3.remediationState, 'cap_exhausted')
    assert.equal(r3.syntheticTriggered, false)
    assert.equal(syntheticCalls, 2)

    // Unauthorized APPROVE / APPROVE_WITH_NOTES (missing hasEvidence) must NOT reset the cap
    const unauthApprove = await callTool(tool, { verdict: 'APPROVE', summary: 'No evidence' }, ctx)
    assert.equal(unauthApprove.canApprove, false)
    const r3b = await callTool(tool, { verdict: 'BLOCK', summary: 'Fail 3b' }, ctx)
    assert.equal(r3b.remediationState, 'cap_exhausted')
    assert.equal(syntheticCalls, 2)

    const unauthNotes = await callTool(
      tool,
      { verdict: 'APPROVE_WITH_NOTES', summary: 'Notes without evidence' },
      ctx,
    )
    assert.equal(unauthNotes.canApprove, false)
    const r3c = await callTool(tool, { verdict: 'BLOCK', summary: 'Fail 3c' }, ctx)
    assert.equal(r3c.remediationState, 'cap_exhausted')
    assert.equal(syntheticCalls, 2)

    // Authorized APPROVE (hasEvidence: true) resets the counter
    const approve = await callTool(
      tool,
      { verdict: 'APPROVE', summary: 'Fixed', hasEvidence: true },
      ctx,
    )
    assert.equal(approve.remediationState, 'verdict_recorded')
    assert.equal(approve.canApprove, true)

    const r4 = await callTool(tool, { verdict: 'BLOCK', summary: 'New regression' }, ctx)
    assert.equal(r4.remediationState, 'fix_requested')
    assert.equal(r4.remediationAttempt, 1)
    assert.equal(syntheticCalls, 3)

    // Exhaust again, then confirm authorized APPROVE_WITH_NOTES (hasEvidence: true) also resets the cap
    const r5 = await callTool(tool, { verdict: 'BLOCK', summary: 'Fail 2b' }, ctx)
    assert.equal(r5.remediationState, 'fix_requested')
    assert.equal(r5.remediationAttempt, 2)
    const r6 = await callTool(tool, { verdict: 'BLOCK', summary: 'Fail 3d' }, ctx)
    assert.equal(r6.remediationState, 'cap_exhausted')
    assert.equal(syntheticCalls, 4)

    const approveWithNotes = await callTool(
      tool,
      {
        verdict: 'APPROVE_WITH_NOTES',
        summary: 'Fixed with non-blocking notes',
        hasEvidence: true,
      },
      ctx,
    )
    assert.equal(approveWithNotes.remediationState, 'verdict_recorded')
    assert.equal(approveWithNotes.canApprove, true)

    const r7 = await callTool(tool, { verdict: 'BLOCK', summary: 'Later regression' }, ctx)
    assert.equal(r7.remediationState, 'fix_requested')
    assert.equal(r7.remediationAttempt, 1)
    assert.equal(syntheticCalls, 5)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('distinguishes ok:true / fix_requested from start_confirmed and dispatch_failed', async () => {
  const dir = makeTempDir()
  try {
    // Case 1: synthetic resolves with `{ ok: true }` only — must NOT prove start confirmed
    const unconfirmedTool = createReviewVerdictTool({
      synthetic: async () => ({ ok: true }),
    })
    const unconfirmed = await callTool(
      unconfirmedTool,
      { verdict: 'BLOCK', summary: 'Unconfirmed start' },
      { sessionID: 'ses_unconf', directory: dir },
    )
    assert.equal(unconfirmed.ok, true)
    assert.equal(unconfirmed.syntheticTriggered, true)
    assert.equal(unconfirmed.remediationState, 'fix_requested')
    assert.equal(unconfirmed.fixRequested, true)
    assert.equal(unconfirmed.startConfirmed, false)
    assert.equal(unconfirmed.dispatchFailed, false)

    // Case 2: synthetic resolves with explicit `{ started: true }`
    const confirmedTool = createReviewVerdictTool({
      synthetic: async () => ({ ok: true, started: true }),
    })
    const confirmed = await callTool(
      confirmedTool,
      { verdict: 'BLOCK', summary: 'Confirmed start' },
      { sessionID: 'ses_conf', directory: dir },
    )
    assert.equal(confirmed.ok, true)
    assert.equal(confirmed.remediationState, 'start_confirmed')
    assert.equal(confirmed.fixRequested, true)
    assert.equal(confirmed.startConfirmed, true)
    assert.equal(confirmed.dispatchFailed, false)

    // Case 3: synthetic throws -> dispatch_failed
    const failingTool = createReviewVerdictTool({
      synthetic: async () => {
        throw new Error('session transport unavailable')
      },
    })
    const failed = await callTool(
      failingTool,
      { verdict: 'BLOCK', summary: 'Transport down' },
      { sessionID: 'ses_fail', directory: dir },
    )
    assert.equal(failed.ok, true)
    assert.equal(failed.verdictRecorded, true)
    assert.equal(failed.remediationState, 'dispatch_failed')
    assert.equal(failed.syntheticTriggered, false)
    assert.equal(failed.startConfirmed, false)
    assert.equal(failed.dispatchFailed, true)
    assert.match(failed.dispatchError ?? '', /session transport unavailable/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('duplicate event replay returns existing record with no extra side effects', async () => {
  const dir = makeTempDir()
  let syntheticCalls = 0
  let busCount = 0
  const off = getSharedBus().on('review:verdict', () => {
    busCount += 1
  })
  try {
    const store = createInMemoryReviewAttemptStore()
    const tool = createReviewVerdictTool(
      {
        synthetic: async () => {
          syntheticCalls += 1
          return { started: true }
        },
      },
      { attemptStore: store },
    )
    const input = {
      verdict: 'BLOCK',
      summary: 'Duplicate event test',
      eventId: 'evt-replay-1',
      reviewId: 'rev-replay-1',
      contentDigest: 'sha256:r1',
    }
    const ctx = { sessionID: 'ses_replay', directory: dir }

    const first = await callTool(tool, input, ctx)
    const second = await callTool(tool, input, ctx)

    assert.equal(first.replayed, undefined)
    assert.equal(second.replayed, true)
    assert.equal(second.attemptId, first.attemptId)
    assert.equal(second.remediationState, 'start_confirmed')
    assert.equal(syntheticCalls, 1, 'replayed event must not dispatch twice')
    assert.equal(busCount, 1, 'replayed event must not re-emit bus event')
  } finally {
    off()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('restart between decision and dispatch + reconciliation before retry', async () => {
  const dir = makeTempDir()
  try {
    // Phase 1: record verdict and mark fix_requested before simulated crash/restart
    const store1 = createInMemoryReviewAttemptStore()
    const tool1 = createReviewVerdictTool(undefined, {
      controlMode: 'external',
      attemptStore: store1,
    })
    const res1 = await callTool(
      tool1,
      {
        verdict: 'BLOCK',
        summary: 'Crash test',
        reviewId: 'rev-crash',
        contentDigest: 'sha256:v1',
      },
      { sessionID: 'ses_restart', directory: dir },
    )
    const attemptId = res1.attemptId ?? ''
    assert.ok(attemptId)

    const req = requestExternalFix(store1, { attemptId })
    assert.equal(req.ok, true)
    assert.equal(req.record?.state, 'fix_requested')

    // Simulate process restart by serializing snapshot to a brand new store instance
    const snapshot: ReviewAttemptRecord[] = JSON.parse(JSON.stringify(store1.snapshot()))
    const store2 = createInMemoryReviewAttemptStore(snapshot)

    // Duplicate fix request after restart must be idempotent (no second dispatch)
    const reqAfterRestart = requestExternalFix(store2, { attemptId })
    assert.equal(reqAfterRestart.ok, true)
    assert.equal(reqAfterRestart.replayed, true)

    // Reconcile when executor is actually running -> confirm start, do NOT retry
    const recRunning = reconcileReviewAttempt(store2, {
      attemptId,
      observedState: 'running',
      executorId: 'exec-A',
    })
    assert.equal(recRunning.ok, true)
    assert.equal(recRunning.action, 'confirm_start')
    assert.equal(recRunning.record?.state, 'start_confirmed')
    assert.equal(recRunning.record?.executorId, 'exec-A')

    // Late dispatch failure must NOT roll back a confirmed execution
    const lateFail = recordDispatchFailure(store2, {
      attemptId,
      error: 'timeout waiting for ack',
    })
    assert.equal(lateFail.ok, true)
    assert.equal(lateFail.replayed, true)
    assert.equal(lateFail.record?.state, 'start_confirmed')

    // Second scenario: dispatch failed and reconciliation observes not_started -> safe_to_retry
    const res2 = await callTool(
      createReviewVerdictTool(undefined, { controlMode: 'external', attemptStore: store2 }),
      {
        verdict: 'BLOCK',
        summary: 'Retry after verified non-start',
        reviewId: 'rev-retry',
        contentDigest: 'sha256:v2',
      },
      { sessionID: 'ses_restart', directory: dir },
    )
    const retryAttemptId = res2.attemptId ?? ''
    assert.equal(requestExternalFix(store2, { attemptId: retryAttemptId }).ok, true)
    assert.equal(
      recordDispatchFailure(store2, { attemptId: retryAttemptId, error: '503' }).ok,
      true,
    )

    // Blind retry before reconciliation must be refused
    const blindRetry = requestExternalFix(store2, { attemptId: retryAttemptId })
    assert.equal(blindRetry.ok, false)

    // Reconcile as not_started -> safe_to_retry -> single explicit retry succeeds
    const recNotStarted = reconcileReviewAttempt(store2, {
      attemptId: retryAttemptId,
      observedState: 'not_started',
    })
    assert.equal(recNotStarted.ok, true)
    assert.equal(recNotStarted.action, 'safe_to_retry')
    assert.equal(recNotStarted.record?.state, 'verdict_recorded')

    const retryOk = requestExternalFix(store2, { attemptId: retryAttemptId })
    assert.equal(retryOk.ok, true)
    assert.equal(retryOk.record?.state, 'fix_requested')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('simulated external coordinator: at most 1 executor per attempt and fix requires changed content', async () => {
  const dir = makeTempDir()
  const store = createInMemoryReviewAttemptStore()
  const activeExecutorsByAttempt = new Map<string, Set<string>>()
  let syntheticCalls = 0

  const tool = createReviewVerdictTool(
    {
      switchAgent: async () => {
        syntheticCalls += 1
      },
      synthetic: async () => {
        syntheticCalls += 1
      },
    },
    { controlMode: 'external', attemptStore: store },
  )

  function dispatchByCoordinator(attemptId: string, executorId: string): boolean {
    const requested = requestExternalFix(store, { attemptId })
    if (!requested.ok) return false
    const confirmed = confirmRemediationStart(store, { attemptId, executorId })
    if (!confirmed.ok) return false
    const set = activeExecutorsByAttempt.get(attemptId) ?? new Set<string>()
    set.add(executorId)
    activeExecutorsByAttempt.set(attemptId, set)
    return true
  }

  try {
    // Review 1 of content v1 -> BLOCK
    const r1 = await callTool(
      tool,
      {
        verdict: 'BLOCK',
        summary: 'Bug in parser',
        targetAgent: 'brontes',
        reviewId: 'rev-coord-1',
        eventId: 'evt-coord-1',
        contentDigest: 'sha256:content-v1',
      },
      { sessionID: 'ses_coord', directory: dir },
    )
    assert.equal(r1.ok, true)
    assert.equal(r1.remediationState, 'verdict_recorded')
    assert.equal(syntheticCalls, 0)

    const attempt1 = r1.attemptId ?? ''
    assert.equal(dispatchByCoordinator(attempt1, 'worker-1'), true)
    // Competing executor attempting to claim the same attempt is rejected
    assert.equal(dispatchByCoordinator(attempt1, 'worker-2'), false)
    // Same executor replaying start confirmation is idempotent
    assert.equal(dispatchByCoordinator(attempt1, 'worker-1'), true)
    assert.equal(activeExecutorsByAttempt.get(attempt1)?.size, 1)

    // Trying to submit a NEW review for the SAME unchanged content after BLOCK is rejected
    const unchanged = await callTool(
      tool,
      {
        verdict: 'BLOCK',
        summary: 'Re-review without editing',
        targetAgent: 'brontes',
        reviewId: 'rev-coord-2-unchanged',
        eventId: 'evt-coord-2',
        contentDigest: 'sha256:content-v1',
      },
      { sessionID: 'ses_coord', directory: dir },
    )
    assert.equal(unchanged.ok, false)
    assert.equal(unchanged.code, 'unchanged_content')

    // After content changes (v2), a new review gets a fresh verdict
    const r2 = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'Parser bug fixed and verified',
        targetAgent: 'brontes',
        reviewId: 'rev-coord-3-fixed',
        eventId: 'evt-coord-3',
        contentDigest: 'sha256:content-v2',
      },
      { sessionID: 'ses_coord', directory: dir },
    )
    assert.equal(r2.ok, true)
    assert.equal(r2.verdict, 'APPROVE')
    assert.equal(r2.remediationState, 'verdict_recorded')
    assert.notEqual(r2.attemptId, r1.attemptId)
    assert.equal(
      syntheticCalls,
      0,
      'Pantheon must never spawn a competing executor in external mode',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P1 regression: replay collision fails closed and APPROVE after BLOCK requires changed content', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-rv-p1-'))
  try {
    const store = createInMemoryReviewAttemptStore()
    const tool = createReviewVerdictTool(undefined, {
      controlMode: 'external',
      attemptStore: store,
      now: () => 1_700_000_000_000,
    })

    // Seed APPROVE(s1, r1, e1, digest=A)
    const a1 = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'Initial pass',
        targetAgent: 'brontes',
        reviewId: 'r1',
        eventId: 'e1',
        contentDigest: 'sha256:A',
      },
      { sessionID: 's1', directory: dir },
    )
    assert.equal(a1.ok, true)

    // Collision 1: same reviewId, different verdict/eventId/digest must fail closed
    const blockCollision = await callTool(
      tool,
      {
        verdict: 'BLOCK',
        summary: 'New blocking finding',
        targetAgent: 'brontes',
        reviewId: 'r1',
        eventId: 'e2',
        contentDigest: 'sha256:B',
      },
      { sessionID: 's1', directory: dir },
    )
    assert.equal(blockCollision.ok, false)
    assert.equal(blockCollision.code, 'review_id_collision')

    // Collision 2: different session reusing eventId e1 must fail closed
    const crossSessionCollision = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'Initial pass',
        targetAgent: 'brontes',
        reviewId: 'r2',
        eventId: 'e1',
        contentDigest: 'sha256:A',
      },
      { sessionID: 's2', directory: dir },
    )
    assert.equal(crossSessionCollision.ok, false)
    assert.equal(crossSessionCollision.code, 'idempotency_collision')

    // Legitimate identical replay still succeeds
    const legitimateReplay = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'Initial pass',
        targetAgent: 'brontes',
        reviewId: 'r1',
        eventId: 'e1',
        contentDigest: 'sha256:A',
      },
      { sessionID: 's1', directory: dir },
    )
    assert.equal(legitimateReplay.ok, true)
    assert.equal(legitimateReplay.replayed, true)

    // Changed-content guard applies to APPROVE, APPROVE_WITH_NOTES, and missing digest after BLOCK
    const b1 = await callTool(
      tool,
      {
        verdict: 'BLOCK',
        summary: 'Blocked on digest X',
        targetAgent: 'brontes',
        reviewId: 'r3',
        eventId: 'e3',
        contentDigest: 'sha256:X',
      },
      { sessionID: 's3', directory: dir },
    )
    assert.equal(b1.ok, true)
    assert.equal(b1.verdict, 'BLOCK')

    const approveUnchanged = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'Trying to approve unchanged X',
        targetAgent: 'brontes',
        reviewId: 'r4',
        eventId: 'e4',
        contentDigest: 'sha256:X',
      },
      { sessionID: 's3', directory: dir },
    )
    assert.equal(approveUnchanged.ok, false)
    assert.equal(approveUnchanged.code, 'unchanged_content')

    const approveWithNotesUnchanged = await callTool(
      tool,
      {
        verdict: 'APPROVE_WITH_NOTES',
        summary: 'Trying to approve with notes on unchanged X',
        targetAgent: 'brontes',
        reviewId: 'r5',
        eventId: 'e5',
        contentDigest: 'sha256:X',
      },
      { sessionID: 's3', directory: dir },
    )
    assert.equal(approveWithNotesUnchanged.ok, false)
    assert.equal(approveWithNotesUnchanged.code, 'unchanged_content')

    const missingDigestAfterBlock = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'Missing digest after BLOCK',
        targetAgent: 'brontes',
        reviewId: 'r6',
        eventId: 'e6',
      },
      { sessionID: 's3', directory: dir },
    )
    assert.equal(missingDigestAfterBlock.ok, false)
    assert.equal(missingDigestAfterBlock.code, 'unchanged_content')

    // Reconciling tool APPROVE with text BLOCK_INTENT must record BLOCK with intentMismatch & blockReason
    const reconciledIntentBlock = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        textVerdict: 'BLOCK_INTENT',
        summary: 'Intent mismatch caught',
        targetAgent: 'brontes',
        reviewId: 'r7',
        eventId: 'e7',
        contentDigest: 'sha256:Y',
      },
      { sessionID: 's3', directory: dir },
    )
    assert.equal(reconciledIntentBlock.ok, true)
    assert.equal(reconciledIntentBlock.verdict, 'BLOCK')
    assert.equal(reconciledIntentBlock.intentMismatch, true)
    assert.equal(reconciledIntentBlock.blockReason, 'intent_mismatch')
    assert.equal(reconciledIntentBlock.canApprove, false)

    // Omitted reviewId after BLOCK with same contentDigest must still return unchanged_content
    const omittedReviewIdAfterBlock = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'Omitted reviewId on unchanged X',
        targetAgent: 'brontes',
        contentDigest: 'sha256:X',
        hasEvidence: true,
        expectedRevision: 'sha256:X',
        reviewedRevision: 'sha256:X',
      },
      { sessionID: 's3', directory: dir },
    )
    assert.equal(omittedReviewIdAfterBlock.ok, false)
    assert.equal(omittedReviewIdAfterBlock.code, 'unchanged_content')

    // Same eventId with different expectedRevision/reviewedRevision must fail as idempotency_collision
    const revA = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'Revision A',
        targetAgent: 'brontes',
        eventId: 'e-rev-collision',
        hasEvidence: true,
        expectedRevision: 'rev-A',
        reviewedRevision: 'rev-A',
      },
      { sessionID: 's4', directory: dir },
    )
    assert.equal(revA.ok, true)
    assert.equal(revA.canApprove, true)
    const revB = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'Revision A',
        targetAgent: 'brontes',
        eventId: 'e-rev-collision',
        hasEvidence: true,
        expectedRevision: 'rev-B',
        reviewedRevision: 'rev-B',
      },
      { sessionID: 's4', directory: dir },
    )
    assert.equal(revB.ok, false)
    assert.equal(revB.code, 'idempotency_collision')

    // Short form without hasEvidence records verdict but sets canApprove: false
    const shortForm = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'Short form without evidence',
        targetAgent: 'brontes',
      },
      { sessionID: 's5', directory: dir },
    )
    assert.equal(shortForm.ok, true)
    assert.equal(shortForm.canApprove, false)
    assert.equal(shortForm.verdictRecorded, true)

    // Replay with changed hasEvidence (canApprove divergence) must fail closed in both orders
    const evTrueFirst = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'ok',
        targetAgent: 'brontes',
        eventId: 'e-ev-order-1',
        contentDigest: 'sha256:X',
        hasEvidence: true,
      },
      { sessionID: 's6', directory: dir },
    )
    assert.equal(evTrueFirst.ok, true)
    assert.equal(evTrueFirst.canApprove, true)
    const evOmittedSecond = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'ok',
        targetAgent: 'brontes',
        eventId: 'e-ev-order-1',
        contentDigest: 'sha256:X',
      },
      { sessionID: 's6', directory: dir },
    )
    assert.equal(evOmittedSecond.ok, false)
    assert.equal(evOmittedSecond.code, 'idempotency_collision')

    const evOmittedFirst = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'ok',
        targetAgent: 'brontes',
        reviewId: 'r-ev-order-2',
        contentDigest: 'sha256:X',
      },
      { sessionID: 's7', directory: dir },
    )
    assert.equal(evOmittedFirst.ok, true)
    assert.equal(evOmittedFirst.canApprove, false)
    const evTrueSecond = await callTool(
      tool,
      {
        verdict: 'APPROVE',
        summary: 'ok',
        targetAgent: 'brontes',
        reviewId: 'r-ev-order-2',
        contentDigest: 'sha256:X',
        hasEvidence: true,
      },
      { sessionID: 's7', directory: dir },
    )
    assert.equal(evTrueSecond.ok, false)
    assert.equal(evTrueSecond.code, 'review_id_collision')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P1 regression: restart with generated reviewId never overwrites prior BLOCK or eventId binding', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-rv-restart-ids-'))
  try {
    let syntheticCalls = 0
    const mockSession = {
      synthetic: async () => {
        syntheticCalls += 1
        return { ok: true, started: true }
      },
    }
    const store1 = createInMemoryReviewAttemptStore()
    const tool1 = createReviewVerdictTool(mockSession, {
      controlMode: 'external',
      attemptStore: store1,
      now: () => 1_700_000_000_000,
    })

    const r1 = await callTool(
      tool1,
      {
        verdict: 'BLOCK',
        summary: 'Blocked on X',
        targetAgent: 'brontes',
        eventId: 'e1',
        contentDigest: 'sha256:X',
        hasEvidence: true,
      },
      { sessionID: 's', directory: dir },
    )
    assert.equal(r1.ok, true)
    assert.equal(r1.verdict, 'BLOCK')

    // Simulate restart: restore snapshot into fresh store + fresh tool instance
    const store2 = createInMemoryReviewAttemptStore(store1.snapshot())
    const tool2 = createReviewVerdictTool(mockSession, {
      controlMode: 'external',
      attemptStore: store2,
      now: () => 1_700_000_001_000,
    })

    const r2 = await callTool(
      tool2,
      {
        verdict: 'APPROVE',
        summary: 'Approved on Y',
        targetAgent: 'brontes',
        eventId: 'e2',
        contentDigest: 'sha256:Y',
        hasEvidence: true,
      },
      { sessionID: 's', directory: dir },
    )
    assert.equal(r2.ok, true)
    assert.equal(r2.verdict, 'APPROVE')
    assert.notEqual(r2.reviewId, r1.reviewId)
    assert.notEqual(r2.attemptId, r1.attemptId)

    // e1 must still point to the original BLOCK record
    const boundE1 = store2.getByEventId('e1')
    assert.equal(boundE1?.eventId, 'e1')
    assert.equal(boundE1?.verdict, 'BLOCK')
    assert.equal(boundE1?.contentDigest, 'sha256:X')

    // Attempting to approve unchanged X after restart must still be rejected
    const r3 = await callTool(
      tool2,
      {
        verdict: 'APPROVE',
        summary: 'Stale X retry',
        targetAgent: 'brontes',
        eventId: 'e3',
        contentDigest: 'sha256:X',
        hasEvidence: true,
      },
      { sessionID: 's', directory: dir },
    )
    assert.equal(r3.ok, false)
    assert.equal(r3.code, 'unchanged_content')
    assert.equal(syntheticCalls, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
