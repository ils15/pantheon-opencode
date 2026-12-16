import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  ApprovalCheckpointStore,
  computeActionHash,
} from '../src/pantheon/approval-checkpoint-store.ts'
import {
  APPROVALS_MAX_CHECKPOINTS,
  APPROVALS_MAX_DECISIONS,
  formatApprovalCountdown,
  readApprovalCheckpoints,
  readPolicyDecisions,
} from '../src/plugins/tui/src/approvals-state.ts'
import { buildCockpitSnapshot } from '../src/plugins/tui/src/cockpit-state.ts'
import { I18N } from '../src/plugins/tui/src/settings-i18n.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const T0 = 1_000_000

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-tui-approvals-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Real server store over `<dir>/.pantheon/ledger/approval-checkpoints.json`. */
function mintStore(dir) {
  const filePath = join(dir, '.pantheon', 'ledger', 'approval-checkpoints.json')
  return { filePath, store: new ApprovalCheckpointStore({ filePath, workspaceDir: dir }) }
}

function editStoreFile(filePath, mutate) {
  const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
  mutate(parsed)
  writeFileSync(filePath, `${JSON.stringify(parsed, null, 2)}\n`)
  return parsed
}

function fileDigest(filePath) {
  return {
    hash: createHash('sha256').update(readFileSync(filePath)).digest('hex'),
    mtimeMs: statSync(filePath).mtimeMs,
  }
}

test('readApprovalCheckpoints: pending/approved/rejected parity with the server store, pending-first order', () => {
  withDir((dir) => {
    const { store } = mintStore(dir)
    const pendingLate = store.createPendingCheckpoint({
      sessionID: 'ses-a',
      actionHash: computeActionHash({ cmd: 'late' }),
      stepKey: 'late-step',
      tool: 'shell',
      now: T0,
    })
    const pendingSoon = store.createPendingCheckpoint({
      sessionID: 'ses-a',
      actionHash: computeActionHash({ cmd: 'soon' }),
      stepKey: 'soon-step',
      tool: 'shell',
      ttlMs: 600_000,
      now: T0,
    })
    const approved = store.createPendingCheckpoint({
      sessionID: 'ses-a',
      actionHash: computeActionHash({ cmd: 'ok' }),
      stepKey: 'ok-step',
      tool: 'edit',
      now: T0 + 200_000,
    })
    store.consumeCheckpoint({
      id: approved.id,
      sessionID: 'ses-a',
      action: 'approve',
      approver: 'operator',
      now: T0 + 210_000,
    })
    const rejected = store.createPendingCheckpoint({
      sessionID: 'ses-b',
      actionHash: computeActionHash({ cmd: 'no' }),
      stepKey: 'no-step',
      tool: 'shell',
      now: T0 + 300_000,
    })
    store.consumeCheckpoint({
      id: rejected.id,
      sessionID: 'ses-b',
      action: 'reject',
      reason: 'too risky',
      now: T0 + 310_000,
    })

    const now = T0 + 500_000
    const load = readApprovalCheckpoints(dir, { now })
    assert.equal(load.state, 'ok')
    assert.equal(load.pendingCount, 2)
    assert.equal(load.nextExpiry, pendingSoon.expiresAt)
    assert.equal(load.totalCheckpoints, 4)
    assert.equal(load.corruptEntries, 0)
    // pending first (soonest expiry), then terminal most-recent first
    assert.deepEqual(
      load.checkpoints.map((c) => c.id),
      [pendingSoon.id, pendingLate.id, rejected.id, approved.id],
    )
    const byId = new Map(load.checkpoints.map((c) => [c.id, c]))
    assert.equal(byId.get(pendingLate.id).status, 'pending')
    assert.equal(byId.get(pendingLate.id).blockedReason, 'awaiting_approval')
    assert.equal(byId.get(pendingLate.id).stepKey, 'late-step')
    assert.equal(byId.get(pendingLate.id).tool, 'shell')
    assert.equal(byId.get(approved.id).status, 'approved')
    assert.equal(byId.get(approved.id).approver, 'operator')
    assert.equal(byId.get(rejected.id).status, 'rejected')
    assert.equal(byId.get(rejected.id).reason, 'too risky')

    // Field parity with the server's own listing at the same instant.
    const serverRows = store.listCheckpoints(now)
    assert.equal(serverRows.length, load.checkpoints.length)
    for (const row of serverRows) {
      const entry = byId.get(row.id)
      assert.equal(entry.actionHash, row.actionHash)
      assert.equal(entry.sessionID, row.sessionID)
      assert.equal(entry.status, row.status)
      assert.equal(entry.expiresAt, row.expiresAt)
    }
  })
})

test('computed TTL expiry mirrors server withExpiry (pending and approved) and never writes back', () => {
  withDir((dir) => {
    const { filePath, store } = mintStore(dir)
    const pending = store.createPendingCheckpoint({
      sessionID: 'ses-a',
      actionHash: computeActionHash({ cmd: 'ttl' }),
      stepKey: 'ttl-step',
      ttlMs: 60_000,
      now: T0,
    })
    const approved = store.createPendingCheckpoint({
      sessionID: 'ses-a',
      actionHash: computeActionHash({ cmd: 'ttl-approved' }),
      stepKey: 'ttl-approved-step',
      ttlMs: 60_000,
      now: T0,
    })
    store.consumeCheckpoint({
      id: approved.id,
      sessionID: 'ses-a',
      action: 'approve',
      now: T0 + 1_000,
    })

    // Boundary: server isExpired is strict `now > expiresAt`.
    const atBoundary = readApprovalCheckpoints(dir, { now: pending.expiresAt })
    assert.equal(atBoundary.checkpoints.find((c) => c.id === pending.id).status, 'pending')
    assert.equal(atBoundary.pendingCount, 1)

    const before = fileDigest(filePath)
    const expired = readApprovalCheckpoints(dir, { now: pending.expiresAt + 1 })
    assert.deepEqual(fileDigest(filePath), before, 'reader must not write the lazy transition back')
    assert.equal(expired.pendingCount, 0)
    assert.equal(expired.nextExpiry, undefined)
    const display = new Map(expired.checkpoints.map((c) => [c.id, c]))
    assert.equal(display.get(pending.id).status, 'expired')
    assert.equal(display.get(pending.id).storedStatus, 'pending')
    assert.equal(display.get(pending.id).isComputedExpired, true)
    assert.equal(display.get(pending.id).blockedReason, undefined)
    // Server withExpiry also expires an approved record past its TTL.
    assert.equal(display.get(approved.id).status, 'expired')
    assert.equal(display.get(approved.id).storedStatus, 'approved')
    assert.equal(display.get(approved.id).isComputedExpired, true)
    // Still expired on disk as pending (no write-back happened).
    const onDisk = JSON.parse(readFileSync(filePath, 'utf8'))
    assert.equal(onDisk.checkpoints.find((c) => c.id === pending.id).status, 'pending')
  })
})

test('missing file/dir is empty (not corrupt); bad JSON and version-2 files are corrupt (not empty)', () => {
  withDir((dir) => {
    assert.deepEqual(readApprovalCheckpoints(dir), {
      state: 'empty',
      checkpoints: [],
      totalCheckpoints: 0,
      overflowCount: 0,
      corruptEntries: 0,
      pendingCount: 0,
    })
    assert.equal(readPolicyDecisions(dir).state, 'empty')
    assert.equal(readApprovalCheckpoints(join(dir, 'does-not-exist')).state, 'empty')
    assert.equal(readApprovalCheckpoints('').state, 'empty')

    const { filePath } = mintStore(dir)
    mkdirSync(join(dir, '.pantheon', 'ledger'), { recursive: true })
    writeFileSync(filePath, '{bad json')
    const badJson = readApprovalCheckpoints(dir)
    assert.equal(badJson.state, 'corrupt')
    assert.match(badJson.error, /invalid JSON/)
    assert.equal(badJson.checkpoints.length, 0)
    assert.equal(readPolicyDecisions(dir).state, 'corrupt')

    writeFileSync(filePath, JSON.stringify({ version: 2, checkpoints: [], decisions: [] }))
    const v2 = readApprovalCheckpoints(dir)
    assert.equal(v2.state, 'corrupt')
    assert.match(v2.error, /unsupported schema version 2/)
    assert.equal(readPolicyDecisions(dir).state, 'corrupt')
  })
})

test('malformed records are counted corrupt-entries while valid siblings still list', () => {
  withDir((dir) => {
    const { filePath, store } = mintStore(dir)
    const pending = store.createPendingCheckpoint({
      sessionID: 'ses-a',
      actionHash: computeActionHash({ cmd: 'good' }),
      stepKey: 'good-step',
      now: T0,
    })
    const receipt = store.appendDecisionReceipt({
      policyVersion: 1,
      decision: 'ask',
      verdict: 'allow',
      effect: 'ask',
      inputHash: computeActionHash({ x: 1 }),
      sessionID: 'ses-a',
      ts: T0,
    })
    editStoreFile(filePath, (parsed) => {
      parsed.checkpoints.push({ id: 'bad-1' })
      parsed.checkpoints.push({ ...parsed.checkpoints[0], id: 'bad-2', status: 'weird' })
      parsed.decisions.push({ id: 'bad-decision' })
      parsed.decisions.push('not-an-object')
    })

    const checkpoints = readApprovalCheckpoints(dir, { now: T0 })
    assert.equal(checkpoints.state, 'corrupt')
    assert.equal(checkpoints.corruptEntries, 2)
    assert.deepEqual(
      checkpoints.checkpoints.map((c) => c.id),
      [pending.id],
    )

    const decisions = readPolicyDecisions(dir)
    assert.equal(decisions.state, 'corrupt')
    assert.equal(decisions.corruptEntries, 2)
    assert.deepEqual(
      decisions.decisions.map((d) => d.id),
      [receipt.id],
    )
    assert.equal(decisions.decisions[0].hashValid, true)
  })
})

test('readPolicyDecisions: hash verification parity, tampered and unknown-version records listed flagged', () => {
  withDir((dir) => {
    const { filePath, store } = mintStore(dir)
    const good = store.appendDecisionReceipt({
      policyVersion: 2,
      decision: 'rank',
      provider: 'local',
      model: 'jev-local',
      verdict: 'allow',
      effect: 'allow',
      inputHash: computeActionHash({ prompt: 'route?' }),
      sessionID: 'ses-a',
      ts: T0,
    })
    const tampered = store.appendDecisionReceipt({
      policyVersion: 2,
      decision: 'ask',
      verdict: 'allow',
      effect: 'ask',
      inputHash: computeActionHash({ prompt: 'risky?' }),
      sessionID: 'ses-a',
      ts: T0 + 1,
    })
    const unknownVersion = store.appendDecisionReceipt({
      policyVersion: 3,
      decision: 'verify',
      verdict: 'deny',
      effect: 'deny',
      inputHash: computeActionHash({ prompt: 'future?' }),
      sessionID: 'ses-b',
      ts: T0 + 2,
    })
    editStoreFile(filePath, (parsed) => {
      const t = parsed.decisions.find((d) => d.id === tampered.id)
      t.verdict = 'deny' // altered after mint; stored hash no longer matches
      const u = parsed.decisions.find((d) => d.id === unknownVersion.id)
      u.version = 2 // unknown future record version
    })

    const load = readPolicyDecisions(dir)
    assert.equal(load.state, 'ok')
    assert.equal(load.totalDecisions, 3, 'tampered/unknown records are never dropped')
    assert.equal(load.invalidHashCount, 2)
    const byId = new Map(load.decisions.map((d) => [d.id, d]))
    assert.equal(byId.get(good.id).hash, good.hash)
    assert.equal(byId.get(good.id).hashValid, true)
    assert.equal(store.verifyDecisionReceipt(good), true)
    assert.equal(byId.get(good.id).provider, 'local')
    assert.equal(byId.get(good.id).model, 'jev-local')
    assert.equal(byId.get(tampered.id).hashValid, false)
    assert.equal(byId.get(tampered.id).verdict, 'deny')
    assert.equal(byId.get(unknownVersion.id).hashValid, false)
    assert.equal(byId.get(unknownVersion.id).version, 2)
  })
})

test(' caps: checkpoints and decisions cap at 50 with overflow counted, totals preserved', () => {
  withDir((dir) => {
    const { store } = mintStore(dir)
    for (let i = 0; i < APPROVALS_MAX_CHECKPOINTS + 5; i += 1) {
      store.createPendingCheckpoint({
        sessionID: 'ses-cap',
        actionHash: computeActionHash({ i }),
        stepKey: `cap-step-${i}`,
        now: T0,
      })
    }
    for (let i = 0; i < APPROVALS_MAX_DECISIONS + 5; i += 1) {
      store.appendDecisionReceipt({
        policyVersion: 1,
        decision: 'ask',
        verdict: 'allow',
        effect: 'ask',
        inputHash: computeActionHash({ d: i }),
        sessionID: 'ses-cap',
        ts: T0 + i,
      })
    }

    const checkpoints = readApprovalCheckpoints(dir, { now: T0 })
    assert.equal(checkpoints.checkpoints.length, APPROVALS_MAX_CHECKPOINTS)
    assert.equal(checkpoints.totalCheckpoints, APPROVALS_MAX_CHECKPOINTS + 5)
    assert.equal(checkpoints.overflowCount, 5)
    assert.equal(checkpoints.pendingCount, APPROVALS_MAX_CHECKPOINTS + 5)

    const decisions = readPolicyDecisions(dir)
    assert.equal(decisions.decisions.length, APPROVALS_MAX_DECISIONS)
    assert.equal(decisions.totalDecisions, APPROVALS_MAX_DECISIONS + 5)
    assert.equal(decisions.overflowCount, 5)
    // Cap keeps the most recent, order remains oldest-first (server parity).
    assert.equal(decisions.decisions[0].ts, T0 + 5)
    assert.equal(decisions.decisions.at(-1).ts, T0 + APPROVALS_MAX_DECISIONS + 4)
  })
})

test('session filter parity with server listDecisions (and checkpoints filter)', () => {
  withDir((dir) => {
    const { store } = mintStore(dir)
    const mk = (sessionID, ts, label) =>
      store.appendDecisionReceipt({
        policyVersion: 1,
        decision: 'ask',
        verdict: 'allow',
        effect: 'ask',
        inputHash: computeActionHash({ label }),
        sessionID,
        ts,
      })
    mk('ses-a', T0, 'a1')
    mk('ses-b', T0 + 1, 'b1')
    mk('ses-a', T0 + 2, 'a2')
    store.createPendingCheckpoint({
      sessionID: 'ses-a',
      actionHash: computeActionHash({ c: 'a' }),
      now: T0,
    })
    store.createPendingCheckpoint({
      sessionID: 'ses-b',
      actionHash: computeActionHash({ c: 'b' }),
      now: T0,
    })

    const filtered = readPolicyDecisions(dir, { sessionID: 'ses-a' })
    assert.deepEqual(
      filtered.decisions.map((d) => d.id),
      store.listDecisions('ses-a').map((d) => d.id),
    )
    assert.equal(filtered.totalDecisions, 2)
    assert.equal(readPolicyDecisions(dir, { sessionID: 'ses-none' }).totalDecisions, 0)

    const cpFiltered = readApprovalCheckpoints(dir, { now: T0, sessionID: 'ses-b' })
    assert.equal(cpFiltered.totalCheckpoints, 1)
    assert.equal(cpFiltered.checkpoints[0].sessionID, 'ses-b')
  })
})

test('readers accept workspace dir, .pantheon dir, ledger dir, direct file, and shared-worktree root', () => {
  withDir((dir) => {
    const { filePath, store } = mintStore(dir)
    store.createPendingCheckpoint({
      sessionID: 'ses-a',
      actionHash: computeActionHash({ cmd: 'paths' }),
      now: T0,
    })
    for (const candidate of [
      dir,
      join(dir, '.pantheon'),
      join(dir, '.pantheon', 'ledger'),
      filePath,
    ]) {
      assert.equal(readApprovalCheckpoints(candidate, { now: T0 }).pendingCount, 1, candidate)
    }
  })

  // Linked-worktree shape: store lives in the shared main root only.
  withDir((main) => {
    const { store } = mintStore(main)
    store.createPendingCheckpoint({
      sessionID: 'ses-shared',
      actionHash: computeActionHash({ cmd: 'shared' }),
      now: T0,
    })
    const gitDir = join(main, '.git', 'worktrees', 'link')
    mkdirSync(gitDir, { recursive: true })
    writeFileSync(join(gitDir, 'commondir'), '../..\n')
    const link = join(main, 'linked-checkout')
    mkdirSync(link, { recursive: true })
    writeFileSync(join(link, '.git'), `gitdir: ${gitDir}\n`)
    const load = readApprovalCheckpoints(link, { now: T0 })
    assert.equal(load.pendingCount, 1)
    assert.equal(load.checkpoints[0].sessionID, 'ses-shared')
  })
})

test('readers never write: file hash and mtime unchanged across reads and snapshot builds', () => {
  withDir((dir) => {
    const { filePath, store } = mintStore(dir)
    store.createPendingCheckpoint({
      sessionID: 'ses-a',
      actionHash: computeActionHash({ cmd: 'ro' }),
      ttlMs: 1_000,
      now: T0,
    })
    store.appendDecisionReceipt({
      policyVersion: 1,
      decision: 'ask',
      verdict: 'allow',
      effect: 'ask',
      inputHash: computeActionHash({ ro: 1 }),
      sessionID: 'ses-a',
      ts: T0,
    })
    const before = fileDigest(filePath)
    readApprovalCheckpoints(dir, { now: T0 + 999_999 }) // computed-expired read
    readPolicyDecisions(dir)
    buildCockpitSnapshot({ workspaceDir: dir, now: T0 + 999_999, children: [] })
    assert.deepEqual(fileDigest(filePath), before)
  })
})

test('audit snapshot projection: approvals summary, recent decisions/verdicts, honest design-evidence empty', () => {
  withDir((dir) => {
    const { store } = mintStore(dir)
    const pending = store.createPendingCheckpoint({
      sessionID: 'ses-a',
      actionHash: computeActionHash({ cmd: 'audit' }),
      stepKey: 'audit-step',
      tool: 'shell',
      ttlMs: 120_000,
      now: T0,
    })
    for (let i = 0; i < 10; i += 1) {
      store.appendDecisionReceipt({
        policyVersion: 2,
        decision: 'ask',
        verdict: 'allow',
        effect: 'ask',
        inputHash: computeActionHash({ audit: i }),
        sessionID: 'ses-a',
        ts: T0 + i * 1_000,
      })
    }
    const eventsDir = join(dir, '.pantheon', 'telemetry')
    mkdirSync(eventsDir, { recursive: true })
    writeFileSync(
      join(eventsDir, 'cockpit-events.ndjson'),
      [
        JSON.stringify({
          kind: 'review:verdict',
          timestamp: T0 + 5_000,
          agent: 'themis',
          detail: 'BLOCK: unsafe migration',
          severity: 'error',
          findings: [
            { severity: 'major', message: 'eval!', lens: 'security', ruleId: 'security/eval' },
            { severity: 'minor', message: 'slow', lens: 'contract', ruleId: 'contract/shape' },
          ],
        }),
        JSON.stringify({
          kind: 'review:verdict',
          timestamp: T0 + 6_000,
          agent: 'themis',
          detail: 'APPROVE: looks good',
          severity: 'ok',
        }),
      ].join('\n') + '\n',
    )

    const snap = buildCockpitSnapshot({
      workspaceDir: dir,
      now: T0 + 30_000,
      children: [],
    })
    assert.ok(snap.audit, 'audit projection present')
    assert.equal(snap.audit.approvalsSummary.pendingCount, 1)
    assert.equal(snap.audit.approvalsSummary.nextExpiry, pending.expiresAt)
    assert.equal(snap.audit.approvalsSummary.corrupt, false)
    assert.equal(snap.audit.decisionsRecent.length, 8)
    assert.equal(snap.audit.decisionsRecent[0].ts, T0 + 9_000, 'newest first')
    assert.equal(snap.audit.decisionsRecent.at(-1).ts, T0 + 2_000)

    const [approve, block] = snap.audit.verdictsRecent
    assert.equal(approve.verdict, 'APPROVE')
    assert.equal(approve.summary, 'looks good')
    assert.equal(approve.lensBreakdown, undefined, 'summary-only record carries no lens breakdown')
    assert.equal(block.verdict, 'BLOCK')
    assert.equal(block.summary, 'unsafe migration')
    assert.deepEqual(
      block.lensBreakdown.map((l) => [l.lens, l.count, l.ruleIds]),
      [
        ['security', 1, ['security/eval']],
        ['contract', 1, ['contract/shape']],
      ],
    )
    assert.deepEqual(snap.audit.designEvidence, { state: 'empty', recordedRuns: 0 })
  })
})

test('audit projection does not widen attention inference (pending approval alone raises no attention)', () => {
  withDir((dir) => {
    const { store } = mintStore(dir)
    store.createPendingCheckpoint({
      sessionID: 'ses-a',
      actionHash: computeActionHash({ cmd: 'quiet' }),
      now: T0,
    })
    const snap = buildCockpitSnapshot({ workspaceDir: dir, now: T0, children: [] })
    assert.equal(snap.audit.approvalsSummary.pendingCount, 1)
    assert.deepEqual(
      snap.attention,
      [],
      'existing inference unchanged — approvals are display, not attention',
    )
  })
})

test('empty-workspace snapshot still carries an honest empty audit projection', () => {
  const snap = buildCockpitSnapshot({ workspaceDir: '', now: T0, children: [] })
  assert.equal(snap.audit.approvals.state, 'empty')
  assert.equal(snap.audit.approvalsSummary.pendingCount, 0)
  assert.equal(snap.audit.decisions.state, 'empty')
  assert.deepEqual(snap.audit.decisionsRecent, [])
  assert.deepEqual(snap.audit.verdictsRecent, [])
  assert.deepEqual(snap.audit.designEvidence, { state: 'empty', recordedRuns: 0 })
})

test('formatApprovalCountdown renders expired / sub-minute / minute+second in EN and PT', () => {
  assert.equal(formatApprovalCountdown(0), 'expired')
  assert.equal(formatApprovalCountdown(-5, true), 'expirado')
  assert.equal(formatApprovalCountdown(30_000), 'expires in <1m')
  assert.equal(formatApprovalCountdown(30_000, true), 'expira em <1m')
  assert.equal(formatApprovalCountdown(65_000), 'expires in 1m 5s')
  assert.equal(formatApprovalCountdown(3_900_000, true), 'expira em 1h 5m')
})

test('cockpit.tsx renders the Audit section with read-only copy; bundle rule holds; i18n keys bilingual', () => {
  const src = readFileSync(join(root, 'src/plugins/tui/src/cockpit.tsx'), 'utf8')
  assert.match(src, /snapshot\(\)\.audit/)
  assert.match(src, /I18N\.cockpit\.auditTitle/)
  assert.match(src, /auditPending\(\)/)
  assert.match(src, /formatApprovalCountdown/)
  assert.match(src, /I18N\.cockpit\.policyReceiptsTitle/)
  assert.match(src, /hashValid \? '✓' : '✗'/)
  assert.match(src, /→/)
  assert.match(src, /lensBreakdown/)
  assert.match(src, /I18N\.cockpit\.summaryOnlyNoLens/)
  assert.match(src, /I18N\.cockpit\.designEvidenceEmpty/)
  assert.match(src, /I18N\.cockpit\.auditReadOnlyNote/)
  // Audit sits in Flightdeck below Deepwork/Waterfall (after the waterfall box).
  assert.ok(src.indexOf('WATERFALL / TRACES') < src.indexOf('I18N.cockpit.auditTitle'))
  assert.ok(src.indexOf('I18N.cockpit.auditTitle') < src.indexOf('Export Replay Trace'))

  const approvalsSrc = readFileSync(join(root, 'src/plugins/tui/src/approvals-state.ts'), 'utf8')
  assert.doesNotMatch(approvalsSrc, /from '[^']*src\/pantheon\//)
  assert.doesNotMatch(approvalsSrc, /from '\.\.\/\.\.\/\.\.\/pantheon\//)
  assert.match(approvalsSrc, /from 'node:crypto'/)
  assert.doesNotMatch(approvalsSrc, /writeFileSync|mkdirSync|renameSync|rmSync/)

  for (const key of [
    'auditTitle',
    'approvalsTitle',
    'noPendingApprovals',
    'policyReceiptsTitle',
    'noPolicyDecisions',
    'reviewVerdictsTitle',
    'noReviewVerdicts',
    'summaryOnlyNoLens',
    'designEvidenceTitle',
    'designEvidenceEmpty',
    'auditReadOnlyNote',
  ]) {
    const entry = I18N.cockpit[key]
    assert.ok(entry, `I18N.cockpit.${key} exists`)
    assert.ok(entry.en.trim().length > 0, `${key}.en non-empty`)
    assert.ok(entry.pt.trim().length > 0, `${key}.pt non-empty`)
    assert.notEqual(entry.en, entry.pt, `${key} differs by language`)
  }
})
