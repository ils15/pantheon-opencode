import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildAutonomyTab } from '../src/plugins/tui/src/autonomy-state.ts'
import { listSchedules } from '../src/plugins/tui/src/schedules-state.ts'

const root = new URL('..', import.meta.url)

function tmpWorkspace(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

function writeSchedules(dir, payload) {
  const pantheonDir = join(dir, '.pantheon')
  mkdirSync(pantheonDir, { recursive: true })
  writeFileSync(
    join(pantheonDir, 'schedules.json'),
    typeof payload === 'string' ? payload : `${JSON.stringify(payload, null, 2)}\n`,
  )
}

test('listSchedules reads v1 cron/interval/event entries ', () => {
  const dir = tmpWorkspace('pantheon-schedules-')
  try {
    const lastRunAt = Date.parse('2026-01-01T00:00:00.000Z')
    const storedNext = Date.parse('2026-01-01T09:00:00.000Z')
    writeSchedules(dir, {
      version: 1,
      schedules: [
        {
          id: 'nightly-cron',
          cron: '0 9 * * *',
          timezone: 'America/Sao_Paulo',
          enabled: true,
          action: { kind: 'report' },
          nextRunAt: storedNext,
          lastRunAt,
          runCount: 4,
          maxRunsPerWindow: 2,
          windowMs: 86_400_000,
        },
        {
          id: 'interval-job',
          intervalMs: 60_000,
          action: { kind: 'sync' },
          lastRunAt,
        },
        { id: 'fresh-interval', intervalMs: 30_000, enabled: false, action: { kind: 'sync' } },
        { id: 'board-watcher', on: 'board:message', action: { kind: 'wake' } },
      ],
    })

    const load = listSchedules(dir)
    assert.equal(load.state, 'ok')
    assert.equal(load.totalSchedules, 4)
    assert.equal(load.corruptCount, 0)
    assert.equal(load.overflowCount, 0)
    const byId = new Map(load.schedules.map((entry) => [entry.id, entry]))

    const cron = byId.get('nightly-cron')
    assert.equal(cron.kind, 'cron')
    assert.equal(cron.cron, '0 9 * * *')
    assert.equal(cron.timezone, 'America/Sao_Paulo')
    assert.equal(cron.maxRunsPerWindow, 2)
    assert.equal(cron.windowMs, 86_400_000)

    const interval = byId.get('interval-job')
    assert.equal(interval.kind, 'interval')

    assert.equal(byId.get('fresh-interval').enabled, false)

    const event = byId.get('board-watcher')
    assert.equal(event.kind, 'event')
    assert.deepEqual(event.triggerEvents, ['board:message'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('schedules: only entries handed to OpenCode are host-owned', () => {
  const dir = tmpWorkspace('pantheon-schedules-mirrored-')
  try {
    const staleNext = Date.parse('2026-01-01T09:00:00.000Z')
    const localNext = Date.parse('2026-01-01T10:00:00.000Z')
    writeSchedules(dir, {
      version: 1,
      schedules: [
        {
          id: 'mirrored-cron',
          cron: '0 9 * * *',
          enabled: true,
          action: { kind: 'report' },
          nextRunAt: staleNext,
          hostAutomationId: 'auto_123',
          hostAutomationHash: 'hash-abc',
          hostAutomationSyncedAt: 1_700_000_000_000,
        },
        {
          id: 'local-cron',
          cron: '0 10 * * *',
          enabled: true,
          action: { kind: 'report' },
          nextRunAt: localNext,
        },
        {
          id: 'mirrored-disabled',
          intervalMs: 60_000,
          enabled: false,
          action: { kind: 'sync' },
          nextRunAt: staleNext,
          hostAutomationId: 'auto_off',
        },
      ],
    })

    const load = listSchedules(dir)
    assert.equal(load.state, 'ok')
    const byId = new Map(load.schedules.map((entry) => [entry.id, entry]))

    const mirrored = byId.get('mirrored-cron')
    assert.equal(mirrored.hostMirrored, true)
    assert.equal(mirrored.hostAutomationId, 'auto_123')
    assert.equal(mirrored.enabled, true)

    const local = byId.get('local-cron')
    assert.equal(local.hostMirrored, false)

    const disabledMirror = byId.get('mirrored-disabled')
    assert.equal(disabledMirror.hostMirrored, true)
    assert.equal(disabledMirror.enabled, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('schedules: partial or malformed host mirror markers are tolerated (never corrupt)', () => {
  const dir = tmpWorkspace('pantheon-schedules-mirror-partial-')
  try {
    writeSchedules(dir, {
      version: 1,
      schedules: [
        { id: 'partial', action: { kind: 'tick' }, hostAutomationId: 'auto_partial' },
        {
          id: 'bad-types',
          action: { kind: 'tick' },
          hostAutomationId: 123,
          hostAutomationHash: 42,
          hostAutomationSyncedAt: 'later',
        },
        {
          id: 'blank-id',
          action: { kind: 'tick' },
          hostAutomationId: '   ',
        },
        {
          id: 'empty-optional',
          action: { kind: 'tick' },
          hostAutomationId: 'auto_empty',
          hostAutomationHash: '',
          hostAutomationSyncedAt: null,
        },
      ],
    })

    const load = listSchedules(dir)
    assert.equal(load.state, 'ok')
    assert.equal(load.corruptCount, 0)
    const byId = new Map(load.schedules.map((entry) => [entry.id, entry]))

    assert.equal(byId.get('partial').hostMirrored, true)
    assert.equal(byId.get('partial').hostAutomationId, 'auto_partial')

    assert.equal(byId.get('bad-types').hostMirrored, false)
    assert.equal(byId.get('bad-types').hostAutomationId, undefined)

    assert.equal(byId.get('blank-id').hostMirrored, false)

    assert.equal(byId.get('empty-optional').hostMirrored, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('buildAutonomyTab renders host-mirrored schedules as host-owned (en + pt-BR)', () => {
  const dir = tmpWorkspace('pantheon-autonomy-mirrored-')
  try {
    const staleNext = Date.parse('2026-01-01T09:00:00.000Z')
    writeSchedules(dir, {
      version: 1,
      schedules: [
        {
          id: 'mirrored-a',
          cron: '0 9 * * *',
          enabled: true,
          action: { kind: 'report' },
          nextRunAt: staleNext,
          hostAutomationId: 'auto_abc',
          hostAutomationHash: 'hash',
          hostAutomationSyncedAt: 1_700_000_000_000,
        },
        {
          id: 'local-b',
          cron: '0 10 * * *',
          enabled: true,
          action: { kind: 'report' },
          nextRunAt: staleNext,
        },
        {
          id: 'mirrored-off',
          cron: '0 11 * * *',
          enabled: false,
          action: { kind: 'report' },
          hostAutomationId: 'auto_off',
        },
      ],
    })

    const schedules = listSchedules(dir)
    const base = {
      budgets: { monthlyUsd: 5, perDecisionUsd: 0.1 },
    }
    const rows = buildAutonomyTab({ ...base, schedules }).groups.flatMap((group) => group.rows)

    const mirroredRow = rows.find((row) => row.id === 'autonomy.schedules.entry.0')
    assert.equal(mirroredRow.name, 'mirrored-a')
    assert.equal(mirroredRow.value, 'runs in OpenCode')
    assert.doesNotMatch(mirroredRow.note, /2026-01-01/, 'a stale next run is never shown')

    const localRow = rows.find((row) => row.id === 'autonomy.schedules.entry.1')
    assert.equal(localRow.value, 'not running')
    assert.match(localRow.note, /ask Zeus to sync/)
    assert.doesNotMatch(localRow.note, /2026-01-01/)

    const disabledRow = rows.find((row) => row.id === 'autonomy.schedules.entry.2')
    assert.equal(disabledRow.value, 'disabled')

    const ptRows = buildAutonomyTab({ ...base, schedules, languagePref: 'pt-BR' }).groups.flatMap(
      (group) => group.rows,
    )
    const ptMirrored = ptRows.find((row) => row.id === 'autonomy.schedules.entry.0')
    assert.equal(ptMirrored.value, 'roda no OpenCode')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('schedules: missing file is empty, corrupt store fails closed (never empty-ok), caps at 50', () => {
  const dir = tmpWorkspace('pantheon-schedules-corrupt-')
  try {
    const missing = listSchedules(dir)
    assert.equal(missing.state, 'empty')
    assert.equal(missing.corruptCount, 0)

    writeSchedules(dir, '{broken json')
    const broken = listSchedules(dir)
    assert.equal(broken.state, 'corrupt')
    assert.equal(broken.corruptCount, 1)
    assert.deepEqual(broken.schedules, [])

    writeSchedules(dir, { version: 2, schedules: [] })
    assert.equal(listSchedules(dir).state, 'corrupt', 'unsupported version fails closed')

    writeSchedules(dir, { version: 1, schedules: [{ id: 'no-action' }] })
    assert.equal(listSchedules(dir).state, 'corrupt', 'entry without action fails closed')

    writeSchedules(dir, { version: 1, schedules: ['not-an-object'] })
    assert.equal(listSchedules(dir).state, 'corrupt', 'non-object entry fails closed')

    writeSchedules(dir, { version: 1, schedules: [] })
    assert.equal(listSchedules(dir).state, 'empty')

    const many = Array.from({ length: 55 }, (_, index) => ({
      id: `sched-${index}`,
      intervalMs: 1000,
      action: { kind: 'tick' },
    }))
    writeSchedules(dir, { version: 1, schedules: many })
    const capped = listSchedules(dir)
    assert.equal(capped.state, 'ok')
    assert.equal(capped.schedules.length, 50)
    assert.equal(capped.overflowCount, 5)
    assert.equal(capped.totalSchedules, 55)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('buildAutonomyTab appends the schedules group only when a load is supplied', () => {
  const dir = tmpWorkspace('pantheon-autonomy-tab-')
  try {
    writeSchedules(dir, {
      version: 1,
      schedules: [{ id: 'cron-a', cron: '0 9 * * *', timezone: 'UTC', action: { kind: 'report' } }],
    })

    const schedules = listSchedules(dir)
    const base = {
      budgets: { monthlyUsd: 5, perDecisionUsd: 0.1 },
    }

    const withoutLoads = buildAutonomyTab(base)
    assert.equal(
      withoutLoads.groups.some((group) => group.title.includes('Schedules')),
      false,
      'back-compat: no schedule group without a load',
    )

    const tab = buildAutonomyTab({ ...base, schedules })
    const rows = tab.groups.flatMap((group) => group.rows)
    assert.deepEqual(
      rows.filter((row) => /^autonomy\.(goal_loop|goals)\b/.test(row.id)),
      [],
      'the retired goal loop has no rows',
    )

    const scheduleRow = rows.find((row) => row.id === 'autonomy.schedules.entry.0')
    assert.equal(scheduleRow.name, 'cron-a')
    assert.equal(scheduleRow.value, 'not running')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('TUI schedules/memory/playbook readers import nothing from src/pantheon', () => {
  for (const rel of ['schedules-state.ts', 'memory-state.ts', 'playbooks-state.ts']) {
    const src = readFileSync(new URL(`../src/plugins/tui/src/${rel}`, import.meta.url), 'utf8')
    assert.doesNotMatch(
      src,
      /(?:from|import)\s+['"][^'"]*pantheon\//,
      `${rel} must replicate read contracts locally, not import the server`,
    )
    assert.doesNotMatch(src, /(?:from|import)\s+['"]\.\.\/[^'"]*pantheon/, rel)
  }
  void root
})
