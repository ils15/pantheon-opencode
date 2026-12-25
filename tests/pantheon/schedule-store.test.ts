/**
 * The schedules file: atomic, fail-closed when corrupt, and still readable when
 * an earlier version wrote it. Nothing in Pantheon runs these schedules;
 * `host-automations-bridge.ts` hands them to OpenCode.
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  isValidCron,
  type ScheduleRecord,
  ScheduleStore,
  ScheduleStoreCorruptError,
  validateSchedule,
} from '../../src/pantheon/schedule-store.ts'
import { UNSUPPORTED_FEATURE_SEED } from '../../src/pantheon/unsupported.mjs'

test('a cron expression has five fields, each in its range', () => {
  for (const good of ['* * * * *', '*/15 0-6 1,15 * 1-5', '0 9-17/2 * * 7', '0 0 29 2 *']) {
    assert.equal(isValidCron(good), true, good)
  }
  for (const bad of [
    '',
    'bogus',
    '* * * *',
    '61 * * * *',
    '* 24 * * *',
    '* * 0 * *',
    '5-1 * * * *',
    '*/0 * * * *',
    '1,,2 * * * *',
  ]) {
    assert.equal(isValidCron(bad), false, bad)
  }
})

test('the file round-trips, keeps what earlier versions saved, and fails closed when corrupt', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-schedules-'))
  try {
    const filePath = join(dir, '.pantheon', 'schedules.json')
    const store = new ScheduleStore({ filePath })
    assert.deepEqual(store.load(), [], 'no file yet')
    const saved: ScheduleRecord[] = [
      { id: 'nightly', cron: '0 3 * * *', timezone: 'UTC', action: { kind: 'shell' } },
      { id: 'old-event', on: 'swarm:stall:detected', runCount: 2, action: { kind: 'shell' } },
    ]
    store.saveAll(saved)
    assert.deepEqual(new ScheduleStore({ filePath }).load(), saved)
    assert.deepEqual(readdirSync(join(dir, '.pantheon')), ['schedules.json'], 'no temp file left')

    writeFileSync(filePath, '{not json')
    assert.throws(() => store.load(), ScheduleStoreCorruptError)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a schedule needs a time trigger, a valid zone and an action', () => {
  const action = { kind: 'shell' }
  const errors = (input: Record<string, unknown>) => {
    const result = validateSchedule({ id: 'x', action, ...input } as ScheduleRecord)
    return result.ok ? [] : result.errors
  }
  assert.deepEqual(errors({ cron: '0 3 * * *', timezone: 'America/Sao_Paulo' }), [])
  assert.deepEqual(errors({ intervalMs: 60_000 }), [])
  assert.match(errors({ on: 'job:terminal' }).join(), /needs a trigger: cron or intervalMs/)
  assert.match(errors({ cron: 'bogus' }).join(), /invalid cron/)
  assert.match(errors({ intervalMs: 5 }).join(), /intervalMs/)
  assert.match(errors({ intervalMs: 5000, timezone: 'No/Such' }).join(), /invalid timezone/)
  assert.match(errors({ id: '../x', intervalMs: 5000 }).join(), /safe identifier/)
  assert.match(errors({ intervalMs: 5000, action: null }).join(), /action.kind/)
})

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
