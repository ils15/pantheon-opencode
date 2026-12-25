/**
 * trigger-scheduler.test.ts — PR6 (v2.8.0 Wave 3): opt-in Trigger/Scheduler
 * engine.
 *
 * All timing is injected (fake clock + fake timers): no real sleeps, no
 * polling loops. Budget assertions go through the real PR17 PolicyGate
 * (single session-counter owner); approval assertions go through the real
 * PR13 ApprovalCheckpointStore in a temp dir.
 *
 * Run: npx tsx tests/pantheon/trigger-scheduler.test.ts
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ApprovalCheckpointStore } from '../../src/pantheon/approval-checkpoint-store.ts'
import { PantheonBus } from '../../src/pantheon/bus.ts'
import { PolicyGate } from '../../src/pantheon/policy-gates.ts'
import {
  nextCronRun,
  parseCronExpression,
  ScheduleStore,
  ScheduleStoreCorruptError,
  TriggerScheduler,
} from '../../src/pantheon/trigger-scheduler.ts'
import { UNSUPPORTED_FEATURE_SEED } from '../../src/pantheon/unsupported.mjs'

// ---------------------------------------------------------------------------
// Fake time: injected clock + timers (no real sleeps / polling)
// ---------------------------------------------------------------------------

interface FakeTimerHandle {
  id: number
  at: number
  fn: () => void
  unrefed: boolean
  unref(): void
}

class FakeTime {
  nowMs: number
  private nextId = 1
  private timers = new Map<number, FakeTimerHandle>()

  constructor(startMs: number) {
    this.nowMs = startMs
  }

  now = (): number => this.nowMs

  setTimeout = (fn: () => void, ms: number): FakeTimerHandle => {
    const handle: FakeTimerHandle = {
      id: this.nextId++,
      at: this.nowMs + Math.max(0, ms),
      fn,
      unrefed: false,
      unref() {
        this.unrefed = true
      },
    }
    this.timers.set(handle.id, handle)
    return handle
  }

  clearTimeout = (handle: unknown): void => {
    if (handle !== null && typeof handle === 'object' && 'id' in handle) {
      this.timers.delete((handle as { id: number }).id)
    }
  }

  timerApi(): {
    setTimeout: (fn: () => void, ms: number) => unknown
    clearTimeout: (h: unknown) => void
  } {
    return { setTimeout: this.setTimeout, clearTimeout: this.clearTimeout }
  }

  pendingCount(): number {
    return this.timers.size
  }

  handles(): FakeTimerHandle[] {
    return [...this.timers.values()]
  }

  advance(ms: number): void {
    const target = this.nowMs + ms
    for (;;) {
      const due = [...this.timers.values()]
        .filter((h) => h.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)
      const next = due[0]
      if (next === undefined) break
      this.timers.delete(next.id)
      this.nowMs = next.at
      next.fn()
    }
    this.nowMs = target
  }
}

function tempDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr6-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await Promise.resolve()
}

const BASE = Date.parse('2026-01-05T00:00:00.000Z') // a Monday

// ---------------------------------------------------------------------------
// Cron: pure next-run table (incl. timezone + DST)
// ---------------------------------------------------------------------------

test('cron: next-run table incl. timezone, DST gap, Feb 29, dom/dow OR', () => {
  const cases: Array<{ cron: string; tz: string; from: string; expected: string }> = [
    {
      cron: '*/15 * * * *',
      tz: 'UTC',
      from: '2026-01-05T10:07:00.000Z',
      expected: '2026-01-05T10:15:00.000Z',
    },
    {
      // Monday 09:00 in New York (EST, UTC-5 in January).
      cron: '0 9 * * 1',
      tz: 'America/New_York',
      from: '2026-01-05T00:00:00.000Z',
      expected: '2026-01-05T14:00:00.000Z',
    },
    {
      // 02:30 does not exist on US spring-forward day 2026-03-08 → next day EDT.
      cron: '30 2 * * *',
      tz: 'America/New_York',
      from: '2026-03-08T05:00:00.000Z',
      expected: '2026-03-09T06:30:00.000Z',
    },
    {
      cron: '0 0 29 2 *',
      tz: 'UTC',
      from: '2025-03-01T00:00:00.000Z',
      expected: '2028-02-29T00:00:00.000Z',
    },
    {
      // dom OR dow: Monday 2026-01-12 beats the 1st of February.
      cron: '0 0 1 * 1',
      tz: 'UTC',
      from: '2026-01-06T00:00:00.000Z',
      expected: '2026-01-12T00:00:00.000Z',
    },
    {
      cron: '0 12 * * *',
      tz: 'Asia/Tokyo',
      from: '2026-01-05T00:00:00.000Z',
      expected: '2026-01-05T03:00:00.000Z',
    },
  ]
  for (const c of cases) {
    const next = nextCronRun(c.cron, c.tz, Date.parse(c.from))
    assert.ok(next !== undefined, `${c.cron} (${c.tz}) from ${c.from} should resolve`)
    assert.equal(new Date(next).toISOString(), c.expected, `${c.cron} ${c.tz} from ${c.from}`)
  }
  assert.equal(nextCronRun('not a cron', 'UTC', BASE), undefined)
  assert.equal(nextCronRun('* * * * *', 'No/Such_Zone', BASE), undefined)
  assert.equal(parseCronExpression('61 * * * *'), undefined)
  assert.equal(parseCronExpression('* * * *'), undefined)
  assert.ok(parseCronExpression('0 9-17/2 * * 1-5'))
})

// ---------------------------------------------------------------------------
// TriggerScheduler
// ---------------------------------------------------------------------------

test('scheduler: default OFF — no timers, no event fires until explicitly enabled', async () => {
  const time = new FakeTime(BASE)
  const bus = new PantheonBus()
  let calls = 0
  const scheduler = new TriggerScheduler({
    bus,
    timers: time.timerApi(),
    now: time.now,
    onFire: async () => {
      calls += 1
      return { changedFiles: ['a.ts'] }
    },
  })
  scheduler.addSchedule({
    id: 'evt',
    on: 'board:message',
    action: { kind: 'react' },
  })
  assert.equal(scheduler.start(), false)
  bus.emit('board:message', {
    seq: 1,
    channel: 'c',
    threadId: 't',
    from: 'apollo',
    mentions: [],
    tag: 'blocker',
    summary: 's',
    timestamp: BASE,
  })
  await flushMicrotasks()
  assert.equal(calls, 0)
  assert.equal(time.pendingCount(), 0)
  assert.equal((await scheduler.fire('evt')).status, 'skipped_disabled')
  scheduler.dispose()
})

test('scheduler: interval schedule arms exactly one unrefed timer and fires on schedule', async () => {
  const time = new FakeTime(BASE)
  let calls = 0
  const scheduler = new TriggerScheduler({
    enabled: true,
    timers: time.timerApi(),
    now: time.now,
    onFire: async () => {
      calls += 1
      return { changedFiles: [`f${calls}.ts`] }
    },
  })
  scheduler.addSchedule({ id: 'tick', intervalMs: 10_000, action: { kind: 'poll-step' } })
  assert.equal(scheduler.start(), true)
  assert.equal(time.pendingCount(), 1)
  assert.equal(time.handles()[0]?.unrefed, true)
  time.advance(9999)
  await flushMicrotasks()
  assert.equal(calls, 0)
  time.advance(1)
  await scheduler.settled()
  assert.equal(calls, 1)
  assert.equal(time.pendingCount(), 1) // re-armed exactly once
  time.advance(10_000)
  await scheduler.settled()
  assert.equal(calls, 2)
  scheduler.dispose()
  assert.equal(time.pendingCount(), 0)
})

test('scheduler: reactive event wake — filter, duplicate delivery, and no timer polling', async () => {
  const time = new FakeTime(BASE)
  const bus = new PantheonBus()
  const fired: string[] = []
  const scheduler = new TriggerScheduler({
    enabled: true,
    bus,
    timers: time.timerApi(),
    now: time.now,
    onFire: async (ctx) => {
      fired.push(ctx.scheduleId)
      return { changedFiles: ['a.ts'] }
    },
  })
  scheduler.addSchedule({
    id: 'on-blocker',
    on: 'board:message',
    eventFilter: { tag: 'blocker' },
    action: { kind: 'react' },
  })
  scheduler.start()
  // Event-driven only: zero timers armed for an event-only schedule.
  assert.equal(time.pendingCount(), 0)
  const payload = {
    seq: 7,
    channel: 'c',
    threadId: 't',
    from: 'apollo',
    mentions: [],
    tag: 'blocker' as const,
    summary: 's',
    timestamp: BASE,
  }
  bus.emit('board:message', payload)
  await scheduler.settled()
  assert.deepEqual(fired, ['on-blocker'])
  // Non-matching tag: wake counted, no fire.
  bus.emit('board:message', { ...payload, seq: 8, tag: 'note' })
  await scheduler.settled()
  assert.deepEqual(fired, ['on-blocker'])
  const stats = scheduler.stats('on-blocker')
  assert.equal(stats.wakes, 2)
  assert.equal(stats.filtered, 1)
  assert.equal(stats.runs, 1)
  // Exact duplicate delivery (same seq + timestamp): idempotent, no re-fire.
  bus.emit('board:message', payload)
  await scheduler.settled()
  assert.deepEqual(fired, ['on-blocker'])
  assert.equal(scheduler.stats('on-blocker').skippedDuplicate, 1)
  scheduler.dispose()
  assert.equal(bus.listenerCount('board:message'), 0)
})

test('scheduler: distinct bus events wake their own schedules', async () => {
  const time = new FakeTime(BASE)
  const bus = new PantheonBus()
  const fired: string[] = []
  const scheduler = new TriggerScheduler({
    enabled: true,
    bus,
    timers: time.timerApi(),
    now: time.now,
    onFire: async (ctx) => {
      fired.push(`${ctx.scheduleId}:${ctx.eventName ?? ''}`)
      return { changedFiles: ['a.ts'] }
    },
  })
  scheduler.addSchedule({ id: 'on-unlock', on: 'step:unlocked', action: { kind: 'k' } })
  scheduler.addSchedule({ id: 'on-terminal', on: 'job:terminal', action: { kind: 'k' } })
  scheduler.start()
  bus.emit('step:unlocked', {
    stepKey: 's1',
    unlockedBy: 's0',
    dependsOn: ['s0'],
    timestamp: BASE,
  })
  bus.emit('job:terminal', {
    taskID: 't1',
    alias: 'a',
    agent: 'brontes',
    timestamp: BASE,
    state: 'completed',
  })
  await scheduler.settled()
  assert.deepEqual(fired.sort(), ['on-terminal:job:terminal', 'on-unlock:step:unlocked'])
  scheduler.dispose()
})

test('scheduler: single-flight stampede — concurrent fires run the handler once (overlap skip)', async () => {
  const time = new FakeTime(BASE)
  let release: ((o: ContinuationOutcome) => void) | undefined
  let calls = 0
  const scheduler = new TriggerScheduler({
    enabled: true,
    timers: time.timerApi(),
    now: time.now,
    onFire: () => {
      calls += 1
      return new Promise<ContinuationOutcome>((resolve) => {
        release = resolve
      })
    },
  })
  scheduler.addSchedule({ id: 's', intervalMs: 60_000, action: { kind: 'k' } })
  scheduler.start()
  const attempts = [
    scheduler.fire('s', { idempotencyKey: 'k1' }),
    scheduler.fire('s', { idempotencyKey: 'k2' }),
    scheduler.fire('s', { idempotencyKey: 'k3' }),
    scheduler.fire('s', { idempotencyKey: 'k4' }),
    scheduler.fire('s', { idempotencyKey: 'k5' }),
  ]
  await flushMicrotasks()
  assert.equal(calls, 1)
  release?.({ changedFiles: ['a.ts'] })
  const results = await Promise.all(attempts)
  assert.equal(results.filter((r) => r.status === 'ran').length, 1)
  assert.equal(results.filter((r) => r.status === 'skipped_overlap').length, 4)
  assert.equal(scheduler.stats('s').skippedOverlap, 4)
  scheduler.dispose()
})

test('scheduler: idempotency key dedupes a repeated fire', async () => {
  const time = new FakeTime(BASE)
  let calls = 0
  const scheduler = new TriggerScheduler({
    enabled: true,
    timers: time.timerApi(),
    now: time.now,
    onFire: async () => {
      calls += 1
      return { changedFiles: ['a.ts'] }
    },
  })
  scheduler.addSchedule({ id: 's', intervalMs: 60_000, action: { kind: 'k' } })
  scheduler.start()
  assert.equal((await scheduler.fire('s', { idempotencyKey: 'same' })).status, 'ran')
  assert.equal((await scheduler.fire('s', { idempotencyKey: 'same' })).status, 'skipped_duplicate')
  assert.equal(calls, 1)
  scheduler.dispose()
})

test('scheduler: maxRunsPerWindow skips excess runs until the window slides', async () => {
  const time = new FakeTime(BASE)
  let calls = 0
  const scheduler = new TriggerScheduler({
    enabled: true,
    timers: time.timerApi(),
    now: time.now,
    onFire: async () => {
      calls += 1
      return { changedFiles: [`f${calls}.ts`] }
    },
  })
  scheduler.addSchedule({
    // Far-future interval: this test drives manual fires + clock advances and
    // must not let the armed interval timer interleave extra runs.
    id: 's',
    intervalMs: 3_600_000,
    maxRunsPerWindow: 2,
    windowMs: 60_000,
    action: { kind: 'k' },
  })
  scheduler.start()
  assert.equal((await scheduler.fire('s')).status, 'ran')
  time.advance(1000)
  assert.equal((await scheduler.fire('s')).status, 'ran')
  time.advance(1000)
  assert.equal((await scheduler.fire('s')).status, 'skipped_rate_limit')
  assert.equal(calls, 2)
  time.advance(60_000)
  assert.equal((await scheduler.fire('s')).status, 'ran')
  assert.equal(calls, 3)
  scheduler.dispose()
})

test('scheduler: budget hard cap pauses the schedule (event unsubscribed) until resumed', async () => {
  const time = new FakeTime(BASE)
  const bus = new PantheonBus()
  const gate = new PolicyGate({
    layers: {
      session: {
        doc: {
          version: 1,
          caps: { maxToolCallsPerSession: 1, costBudgetMicros: 10_000_000 },
        },
      },
    },
    now: time.now,
  })
  let calls = 0
  const scheduler = new TriggerScheduler({
    enabled: true,
    bus,
    timers: time.timerApi(),
    now: time.now,
    policyGate: gate,
    onFire: async () => {
      calls += 1
      return { changedFiles: ['a.ts'] }
    },
  })
  scheduler.addSchedule({
    id: 's',
    on: 'review:verdict',
    sessionID: 'ses-9',
    action: { kind: 'k', tool: 'trigger_action' },
  })
  scheduler.start()
  assert.equal((await scheduler.fire('s')).status, 'ran')
  assert.equal(gate.budgetSnapshot('ses-9').toolCallsSettled, 1)
  const paused = await scheduler.fire('s')
  assert.equal(paused.status, 'paused_budget')
  assert.equal(paused.reason, 'budget_denied:tool-call-cap')
  assert.equal(calls, 1)
  // Paused schedule is unsubscribed: no wakes arrive.
  assert.equal(bus.listenerCount('review:verdict'), 0)
  bus.emit('review:verdict', {
    verdict: 'BLOCK',
    targetAgent: 'brontes',
    summary: 's',
    findingsCount: 1,
    timestamp: BASE,
  })
  await scheduler.settled()
  assert.equal(calls, 1)
  scheduler.dispose()
})

test('scheduler: destructive action in an unattended run halts on checkpoint BEFORE the handler runs', async (t) => {
  const dir = tempDir(t)
  const approvalStore = new ApprovalCheckpointStore({
    filePath: join(dir, 'ledger', 'approval-checkpoints.json'),
  })
  const time = new FakeTime(BASE)
  let calls = 0
  const scheduler = new TriggerScheduler({
    enabled: true,
    timers: time.timerApi(),
    now: time.now,
    approvalStore,
    unattended: true,
    onFire: async () => {
      calls += 1
      return { changedFiles: ['a.ts'] }
    },
  })
  scheduler.addSchedule({
    id: 'cleanup',
    intervalMs: 60_000,
    sessionID: 'ses-9',
    action: { kind: 'wipe', tool: 'bash', risk: 'destructive', payload: { path: 'build/' } },
  })
  scheduler.start()
  const halted = await scheduler.fire('cleanup')
  assert.equal(halted.status, 'awaiting_approval')
  assert.ok(halted.checkpointId)
  assert.equal(calls, 0) // handler never ran pre-approval
  const checkpoint = approvalStore.getById(halted.checkpointId, time.now())
  assert.equal(checkpoint?.blockedReason, 'awaiting_approval')
  assert.equal(checkpoint?.status, 'pending')

  approvalStore.consumeCheckpoint({
    id: halted.checkpointId,
    sessionID: 'ses-9',
    actionHash: checkpoint?.actionHash,
    action: 'approve',
    approver: 'human',
    now: time.now(),
  })
  const ran = await scheduler.fire('cleanup')
  assert.equal(ran.status, 'ran')
  assert.equal(calls, 1)
  scheduler.dispose()
})

test('scheduler: destructive action with no approval store fails closed', async () => {
  const time = new FakeTime(BASE)
  let calls = 0
  const scheduler = new TriggerScheduler({
    enabled: true,
    timers: time.timerApi(),
    now: time.now,
    unattended: true,
    onFire: async () => {
      calls += 1
      return {}
    },
  })
  scheduler.addSchedule({
    id: 'cleanup',
    intervalMs: 60_000,
    sessionID: 'ses-9',
    action: { kind: 'wipe', tool: 'bash', risk: 'destructive' },
  })
  scheduler.start()
  const result = await scheduler.fire('cleanup')
  assert.equal(result.status, 'awaiting_approval')
  assert.equal(calls, 0)
  scheduler.dispose()
})

test('scheduler: stagnation disarms the schedule and persists enabled=false', async (t) => {
  const dir = tempDir(t)
  const store = new ScheduleStore({ filePath: join(dir, 'schedules.json') })
  const time = new FakeTime(BASE)
  let calls = 0
  const scheduler = new TriggerScheduler({
    enabled: true,
    store,
    timers: time.timerApi(),
    now: time.now,
    onFire: async () => {
      calls += 1
      return { changedFiles: [] }
    },
  })
  scheduler.addSchedule({ id: 's', intervalMs: 60_000, action: { kind: 'k' } })
  scheduler.start()
  await scheduler.fire('s')
  const second = await scheduler.fire('s')
  assert.equal(second.status, 'ran')
  assert.equal(second.disarmedReason, 'stagnation_no_diff')
  assert.equal(calls, 2)
  const persisted = new ScheduleStore({ filePath: join(dir, 'schedules.json') }).load()
  assert.equal(persisted.find((s) => s.id === 's')?.enabled, false)
  assert.equal((await scheduler.fire('s')).status, 'skipped_disabled')
  // Manual re-enable resets the streak.
  scheduler.setEnabled('s', true)
  const again = await scheduler.fire('s')
  assert.equal(again.status, 'ran')
  assert.equal(again.disarmedReason, undefined)
  scheduler.dispose()
})

test('scheduler: wallClockMs bound times out a hung run', async () => {
  const time = new FakeTime(BASE)
  const scheduler = new TriggerScheduler({
    enabled: true,
    timers: time.timerApi(),
    now: time.now,
    onFire: () => new Promise<ContinuationOutcome>(() => {}),
  })
  scheduler.addSchedule({
    id: 's',
    intervalMs: 60_000,
    wallClockMs: 3000,
    action: { kind: 'k' },
  })
  scheduler.start()
  const pending = scheduler.fire('s')
  await flushMicrotasks()
  time.advance(3000)
  const result = await pending
  assert.equal(result.status, 'timeout')
  scheduler.dispose()
})

test('scheduler: schedules persist atomically to .pantheon/schedules.json and reload; corrupt store fails closed', (t) => {
  const dir = tempDir(t)
  const filePath = join(dir, '.pantheon', 'schedules.json')
  const time = new FakeTime(BASE)
  const scheduler = new TriggerScheduler({
    enabled: true,
    store: new ScheduleStore({ filePath }),
    timers: time.timerApi(),
    now: time.now,
    onFire: async () => ({}),
  })
  scheduler.addSchedule({
    id: 'nightly',
    cron: '0 3 * * *',
    timezone: 'UTC',
    action: { kind: 'k' },
  })
  scheduler.dispose()
  const reloaded = new ScheduleStore({ filePath }).load()
  assert.equal(reloaded.length, 1)
  assert.equal(reloaded[0]?.cron, '0 3 * * *')
  assert.equal(reloaded[0]?.timezone, 'UTC')
  // Atomic write: no temp litter beside the store file.
  const entries = readdirSync(join(dir, '.pantheon'))
  assert.deepEqual(
    entries.filter((e) => e.includes('.tmp')),
    [],
  )

  const corruptPath = join(dir, 'corrupt.json')
  writeFileSync(corruptPath, '{not json', 'utf8')
  assert.throws(
    () => new ScheduleStore({ filePath: corruptPath }).load(),
    ScheduleStoreCorruptError,
  )
})

test('scheduler: invalid schedule definitions are rejected at add time', () => {
  const time = new FakeTime(BASE)
  const scheduler = new TriggerScheduler({
    enabled: true,
    timers: time.timerApi(),
    now: time.now,
    onFire: async () => ({}),
  })
  assert.throws(() => scheduler.addSchedule({ id: '', intervalMs: 1000, action: { kind: 'k' } }))
  assert.throws(() => scheduler.addSchedule({ id: 'x', cron: 'bogus', action: { kind: 'k' } }))
  assert.throws(() => scheduler.addSchedule({ id: 'y', action: { kind: 'k' } }))
  assert.throws(() =>
    scheduler.addSchedule({
      id: 'z',
      intervalMs: 1000,
      timezone: 'No/Such_Zone',
      action: { kind: 'k' },
    }),
  )
  scheduler.dispose()
})

// ---------------------------------------------------------------------------
// Capability seed: no goal-loop entry; board-transitions is byte-identical
// ---------------------------------------------------------------------------

test('capability seed: no goal-loop or todo-enforcer entry, board-transitions block untouched', () => {
  assert.deepEqual(
    [...UNSUPPORTED_FEATURE_SEED],
    [
      'legacy-hooks',
      'catalog-transform',
      'integration-transform',
      'todo-restore',
      'tool-ceiling',
      'board-transitions',
    ],
  )
  const source = readFileSync(
    new URL('../../src/pantheon/unsupported.mjs', import.meta.url),
    'utf8',
  )
  const boardBlock = [
    '  // DESIGN DECISION, not a pending feature. The active-worker registry records',
    '  // work already running in this process: it is NOT a scheduler and will not own',
    '  // schedule state, a durable queue or a timer. Recurring and automated work',
    '  // belong to the HOST, which already owns that durable state; a second durable',
    '  // queue here would be a competing source of truth. Do not "restore" this by',
    '  // adding a scheduler to the registry.',
    "  'board-transitions',",
  ].join('\n')
  assert.ok(source.includes(boardBlock), 'board-transitions seed block must stay byte-identical')
  assert.ok(!source.includes("'goal-loop',"), 'goal-loop seed entry must be gone')
})

test('a schedule saved with the old stall event name still runs', async () => {
  const bus = new PantheonBus()
  const fired: string[] = []
  const scheduler = new TriggerScheduler({
    bus,
    enabled: true,
    onFire: async (ctx) => {
      fired.push(ctx.eventName ?? '')
      return { changedFiles: ['a.ts'] }
    },
  })
  scheduler.addSchedule({
    id: 'old-stall',
    on: 'swarm:stall:detected' as never,
    action: { kind: 'k' },
  })
  scheduler.start()
  bus.emit('worker:stalled', {
    taskID: 't',
    alias: 't',
    agent: 'brontes',
    parentSessionID: 's',
    reason: 'no_progress',
    idleMs: 1,
    attempt: 1,
    timestamp: 1,
  })
  await scheduler.settled()
  scheduler.dispose()
  assert.deepEqual(fired, ['worker:stalled'])
})
