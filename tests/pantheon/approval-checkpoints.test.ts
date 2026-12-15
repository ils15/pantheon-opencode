import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  ApprovalCheckpointStore,
  ApprovalCheckpointStoreCorruptError,
  canonicalStringify,
  computeActionHash,
} from '../../src/pantheon/approval-checkpoint-store.ts'
import { readCockpitBusEvents } from '../../src/pantheon/cockpit-events.ts'
import {
  approvalInputHash,
  consumeApprovalCheckpoint,
  createApprovalCheckpoint,
  getApprovalCheckpointStore,
  hasApproval,
  mintApproval,
  resetApprovals,
} from '../../src/pantheon/j1-approvals.ts'

function tempStore(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-approval-checkpoints-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const filePath = join(dir, 'ledger', 'approval-checkpoints.json')
  const store = new ApprovalCheckpointStore({ filePath, workspaceDir: dir })
  // Point the default (adapter) store at the same file so mint/hasApproval
  // and the direct store API observe one persisted source of truth.
  getApprovalCheckpointStore({ filePath, workspaceDir: dir })
  return { dir, filePath, store }
}

test('canonical JSON: key order does not change the action hash', () => {
  assert.equal(
    canonicalStringify({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } }),
    canonicalStringify({ a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 }),
  )
  assert.equal(
    approvalInputHash({ b: 1, a: { d: 2, c: 3 } }),
    approvalInputHash({ a: { c: 3, d: 2 }, b: 1 }),
  )
  assert.equal(computeActionHash({ x: 1, y: 2 }), approvalInputHash({ y: 2, x: 1 }))
  assert.notEqual(
    approvalInputHash({ a: [1, 2] }),
    approvalInputHash({ a: [2, 1] }),
    'array order remains significant',
  )
})

test('restart persistence: a NEW process sees the approval minted by a prior process', (t) => {
  const { dir, filePath } = tempStore(t)
  const moduleUrl = new URL('../../src/pantheon/j1-approvals.ts', import.meta.url).href
  const childCode = (mode: 'mint' | 'check') => `
    import { approvalInputHash, mintApproval, hasApproval } from ${JSON.stringify(moduleUrl)}
    const hash = approvalInputHash({ command: 'restart-check', cwd: '/repo' })
    ${mode === 'mint' ? 'mintApproval("ses-restart", hash, 5000)' : ''}
    console.log(JSON.stringify({ ok: hasApproval("ses-restart", hash, 5000) }))
  `
  const runChild = (mode: 'mint' | 'check') =>
    execFileSync(process.execPath, ['--input-type=module', '-e', childCode(mode)], {
      cwd: dir,
      env: { ...process.env, PANTHEON_APPROVAL_CHECKPOINT_FILE: filePath },
      encoding: 'utf8',
    })
  assert.deepEqual(JSON.parse(runChild('mint')), { ok: true })
  assert.ok(existsSync(filePath), 'checkpoint persisted to disk')
  // Fresh process, fresh module state: only the durable file can vouch.
  assert.deepEqual(JSON.parse(runChild('check')), { ok: true })
})

test('pending checkpoint is durable, hash-pinned, and carries the approval overlay metadata', (t) => {
  const { filePath, store } = tempStore(t)
  const hash = approvalInputHash({ command: 'deploy prod' })
  const pending = store.createPendingCheckpoint({
    sessionID: 'ses-p',
    actionHash: hash,
    stepKey: 'deploy-step',
    tool: 'shell',
    callRef: 'call-1',
    now: 10_000,
  })
  assert.equal(pending.status, 'pending')
  assert.equal(pending.version, 1)
  assert.equal(pending.blockedReason, 'awaiting_approval')
  assert.equal(pending.expiresAt, 10_000 + 15 * 60 * 1000)
  const onDisk = JSON.parse(readFileSync(filePath, 'utf8')) as { version: number }
  assert.equal(onDisk.version, 1, 'versioned schema v1')
  assert.equal(store.findBySessionAndHash('ses-p', hash)?.id, pending.id)
  assert.equal(store.findBySessionAndHash('ses-p', hash.slice(0, 12))?.id, pending.id)
  // A fresh store instance over the same file sees it (restart, same process view).
  const reloaded = new ApprovalCheckpointStore({ filePath })
  assert.equal(reloaded.getById(pending.id, 10_000)?.stepKey, 'deploy-step')
})

test('hash-mismatch and cross-session consumption DENY without mutating the checkpoint', (t) => {
  const { store } = tempStore(t)
  const hash = approvalInputHash('exact-call')
  const otherHash = approvalInputHash('exact-call ')
  const pending = store.createPendingCheckpoint({
    sessionID: 'ses-a',
    actionHash: hash,
    now: 1_000,
  })

  const mismatch = store.consumeCheckpoint({
    id: pending.id,
    sessionID: 'ses-a',
    actionHash: otherHash,
    action: 'approve',
    now: 2_000,
  })
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.allowed, false)
  assert.equal(mismatch.reason, 'hash_mismatch')

  const crossSession = store.consumeCheckpoint({
    id: pending.id,
    sessionID: 'ses-b',
    actionHash: hash,
    action: 'approve',
    now: 2_000,
  })
  assert.equal(crossSession.ok, false)
  assert.equal(crossSession.reason, 'session_mismatch')

  const missing = store.consumeCheckpoint({
    id: 'apc-does-not-exist',
    sessionID: 'ses-a',
    actionHash: hash,
    action: 'approve',
    now: 2_000,
  })
  assert.equal(missing.ok, false)
  assert.equal(missing.reason, 'not_found')

  assert.equal(store.getById(pending.id, 2_000)?.status, 'pending', 'denied attempts never mutate')
  assert.equal(hasApproval('ses-a', hash, 2_000), false)
})

test('approve / reject / edit / respond outcomes are distinct and terminal-aware', (t) => {
  const { store } = tempStore(t)
  const mk = (label: string, sessionID: string) =>
    store.createPendingCheckpoint({ sessionID, actionHash: approvalInputHash(label), now: 1_000 })

  const approved = store.consumeCheckpoint({
    id: mk('call-approve', 'ses-o').id,
    sessionID: 'ses-o',
    action: 'approve',
    approver: 'user',
    now: 2_000,
  })
  assert.equal(approved.ok, true)
  assert.equal(approved.allowed, true)
  assert.equal(approved.checkpoint?.status, 'approved')
  assert.equal(approved.checkpoint?.resume, 'approve')
  assert.equal(hasApproval('ses-o', approvalInputHash('call-approve'), 2_000), true)
  // Terminal: a second consumption attempt is denied.
  const again = store.consumeCheckpoint({
    id: approved.checkpoint?.id ?? '',
    sessionID: 'ses-o',
    action: 'reject',
    now: 3_000,
  })
  assert.equal(again.ok, false)
  assert.equal(again.reason, 'already_consumed')

  const rejected = store.consumeCheckpoint({
    id: mk('call-reject', 'ses-o').id,
    sessionID: 'ses-o',
    action: 'reject',
    reason: 'too risky',
    now: 2_000,
  })
  assert.equal(rejected.ok, true)
  assert.equal(rejected.allowed, false)
  assert.equal(rejected.checkpoint?.status, 'rejected')
  assert.equal(hasApproval('ses-o', approvalInputHash('call-reject'), 2_000), false)

  const edited = store.consumeCheckpoint({
    id: mk('call-edit', 'ses-o').id,
    sessionID: 'ses-o',
    action: 'edit',
    now: 2_000,
  })
  assert.equal(edited.ok, true)
  assert.equal(edited.allowed, false, 'an edited payload is NOT the approved original hash')
  assert.equal(edited.checkpoint?.resume, 'edit')
  assert.equal(edited.requiresRehash, true)
  assert.equal(hasApproval('ses-o', approvalInputHash('call-edit'), 2_000), false)

  const respondedPending = mk('call-respond', 'ses-o')
  const responded = store.consumeCheckpoint({
    id: respondedPending.id,
    sessionID: 'ses-o',
    action: 'respond',
    now: 2_000,
  })
  assert.equal(responded.ok, true)
  assert.equal(responded.allowed, false)
  assert.equal(responded.checkpoint?.status, 'pending', 'respond is non-terminal')
  assert.equal(responded.checkpoint?.resume, 'respond')
  // Still consumable afterwards.
  const later = store.consumeCheckpoint({
    id: respondedPending.id,
    sessionID: 'ses-o',
    action: 'approve',
    now: 3_000,
  })
  assert.equal(later.allowed, true)
})

test('TTL expiry DENIES consumption and legacy approvals (fail-closed)', (t) => {
  const { store } = tempStore(t)
  const hash = approvalInputHash('ttl-call')
  const pending = store.createPendingCheckpoint({
    sessionID: 'ses-ttl',
    actionHash: hash,
    ttlMs: 5_000,
    now: 1_000,
  })
  assert.equal(pending.expiresAt, 6_000)
  const expired = store.consumeCheckpoint({
    id: pending.id,
    sessionID: 'ses-ttl',
    actionHash: hash,
    action: 'approve',
    now: 6_001,
  })
  assert.equal(expired.ok, false)
  assert.equal(expired.reason, 'expired')
  assert.equal(store.getById(pending.id, 6_001)?.status, 'expired')

  resetApprovals()
  mintApproval('ses-ttl2', hash, 1_000)
  assert.equal(
    hasApproval('ses-ttl2', hash, 1_000 + 15 * 60 * 1000 + 1),
    false,
    'legacy TTL still denies',
  )
})

test('corrupt store file FAILS CLOSED: reads deny, mints are no-ops, direct load throws', (t) => {
  const { dir, filePath, store } = tempStore(t)
  const hash = approvalInputHash('corrupt-call')
  mkdirSync(join(dir, 'ledger'), { recursive: true })
  writeFileSync(filePath, '{ not json !!!', 'utf8')
  assert.throws(() => store.loadCheckpoints(), ApprovalCheckpointStoreCorruptError)
  assert.equal(hasApproval('ses-c', hash), false)
  mintApproval('ses-c', hash)
  assert.equal(
    readFileSync(filePath, 'utf8'),
    '{ not json !!!',
    'corrupt file is never silently overwritten',
  )
  const consumed = consumeApprovalCheckpoint('ses-c', hash, 'approve')
  assert.equal(consumed.ok, false)
  assert.equal(consumed.reason, 'corrupt')
  assert.throws(
    () => createApprovalCheckpoint({ sessionID: 'ses-c', actionHash: hash }),
    ApprovalCheckpointStoreCorruptError,
  )

  writeFileSync(filePath, JSON.stringify({ version: 999, checkpoints: [] }), 'utf8')
  assert.throws(() => store.loadCheckpoints(), ApprovalCheckpointStoreCorruptError)
  assert.equal(hasApproval('ses-c', hash), false)
})

test('max entries bound evicts oldest; writes are atomic (no temp litter)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-approval-bound-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const filePath = join(dir, 'approval-checkpoints.json')
  const store = new ApprovalCheckpointStore({ filePath, maxEntries: 3, maxPerSession: 64 })
  for (let i = 0; i < 5; i += 1) {
    store.createPendingCheckpoint({
      sessionID: 'ses-bound',
      actionHash: approvalInputHash(`bound-${i}`),
      now: 1_000 + i,
    })
  }
  const listed = store.listCheckpoints(2_000)
  assert.equal(listed.length, 3)
  assert.equal(
    store.findBySessionAndHash('ses-bound', approvalInputHash('bound-0'), 2_000),
    undefined,
  )
  assert.ok(store.findBySessionAndHash('ses-bound', approvalInputHash('bound-4'), 2_000))
  const litter = readdirSync(dir).filter((name) => name.includes('.tmp-'))
  assert.deepEqual(litter, [], 'atomic temp+rename leaves no temp files behind')
})

test('cockpit decision-attention events are emitted on pending-mint and consumption', (t) => {
  const { dir } = tempStore(t)
  resetApprovals()
  const hash = approvalInputHash('cockpit-call')
  createApprovalCheckpoint({ sessionID: 'ses-ck', actionHash: hash, tool: 'shell', now: 1_000 })
  const result = consumeApprovalCheckpoint('ses-ck', hash, 'approve', { now: 2_000 })
  assert.equal(result.ok, true)
  const events = readCockpitBusEvents(dir, 40).filter(
    (ev) => ev.kind === 'approval:checkpoint' && ev.attentionCategory === 'decision',
  )
  assert.ok(events.length >= 2, `expected mint+consume decision events, got ${events.length}`)
  assert.ok(events.some((ev) => ev.detail.includes('pending')))
  assert.ok(events.some((ev) => ev.detail.includes('approved')))
})

test('StepState union is unchanged (exactly 5 states; approval is overlay metadata only)', (t) => {
  const source = readFileSync(new URL('../../src/pantheon/step-ledger.ts', import.meta.url), 'utf8')
  const match = source.match(/export type StepState = ([^\n]+)/)
  assert.ok(match, 'StepState type found')
  const states = [...(match[1]?.matchAll(/'([^']+)'/g) ?? [])].map((m) => m[1])
  assert.deepEqual(states, ['pending', 'in_progress', 'done', 'blocked', 'rolled_back'])
  // The approval overlay rides on checkpoint metadata, never a 6th state.
  const { store } = tempStore(t)
  const pending = store.createPendingCheckpoint({
    sessionID: 'ses-overlay',
    actionHash: approvalInputHash('overlay'),
    now: 1_000,
  })
  assert.equal(pending.blockedReason, 'awaiting_approval')
})
