import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildAutonomyTab } from '../src/plugins/tui/src/autonomy-state.ts'
import {
  isGoalStoreRecord,
  isManualGoalRecord,
  listPersistedGoals,
} from '../src/plugins/tui/src/goal-state.ts'
import {
  describeScheduleSource,
  listSchedules,
  scheduleNextRunDisplay,
} from '../src/plugins/tui/src/schedules-state.ts'

const root = new URL('..', import.meta.url)

function tmpWorkspace(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

function writeGoalFile(dir, sessionID, record) {
  const goalsDir = join(dir, '.pantheon', 'goals')
  mkdirSync(goalsDir, { recursive: true })
  writeFileSync(join(goalsDir, `${sessionID}.json`), `${JSON.stringify(record, null, 2)}\n`)
}

function goalStoreRecord(sessionID, overrides = {}) {
  return {
    id: `goal-loop:${sessionID}`,
    sessionID,
    objective: 'Ship the OAuth callback handler with PKCE and token rotation',
    status: 'in_progress',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    continuationCount: 3,
    ...overrides,
  }
}

test('listPersistedGoals lists GoalStore goals, clips objective preview, keeps full detail', () => {
  const dir = tmpWorkspace('pantheon-goals-')
  try {
    const sessionID = 'ses_abcdef1234567890'
    writeGoalFile(dir, sessionID, goalStoreRecord(sessionID))

    const load = listPersistedGoals(dir)
    assert.equal(load.state, 'ok')
    assert.equal(load.corruptCount, 0)
    assert.equal(load.skippedManualCount, 0)
    assert.equal(load.goals.length, 1)

    const goal = load.goals[0]
    assert.equal(goal.sessionID, sessionID)
    assert.equal(goal.sessionShort, 'ses_abcdef1…')
    assert.equal(goal.statusText, 'in_progress')
    assert.equal(goal.continuationCount, 3)
    assert.equal(goal.objective, 'Ship the OAuth callback handler with PKCE and token rotation')
    assert.ok(goal.objectivePreview.endsWith('…'), 'long objective is F2-clipped in the preview')
    assert.ok(goal.objectivePreview.length < goal.objective.length)
    assert.equal(goal.detail, goal.objective, 'full objective reachable via detail')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('manual goal_* shapes are skipped (never conflated); missing dir is empty and not created', () => {
  const dir = tmpWorkspace('pantheon-goals-manual-')
  try {
    const missing = listPersistedGoals(dir)
    assert.equal(missing.state, 'empty')
    assert.deepEqual(missing.goals, [])
    assert.equal(
      existsSync(join(dir, '.pantheon', 'goals')),
      false,
      'reader must not create the dir',
    )

    const goalsDir = join(dir, '.pantheon', 'goals')
    mkdirSync(goalsDir, { recursive: true })
    writeFileSync(
      join(goalsDir, 'goal-1700000000000.json'),
      `${JSON.stringify({
        id: 'goal-1700000000000',
        title: 'Manual memory goal',
        criteria: ['done'],
        status: 'active',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      })}\n`,
    )

    const onlyManual = listPersistedGoals(dir)
    assert.equal(onlyManual.state, 'empty')
    assert.equal(onlyManual.skippedManualCount, 1)
    assert.equal(onlyManual.goals.length, 0)
    assert.equal(onlyManual.corruptCount, 0)

    const sessionID = 'ses_manualmix001'
    writeGoalFile(dir, sessionID, goalStoreRecord(sessionID))
    const mixed = listPersistedGoals(dir)
    assert.equal(mixed.state, 'ok')
    assert.equal(mixed.skippedManualCount, 1)
    assert.deepEqual(
      mixed.goals.map((g) => g.sessionID),
      [sessionID],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('corrupt goal files banner as corrupt (never empty-ok) while valid goals still list', () => {
  const dir = tmpWorkspace('pantheon-goals-corrupt-')
  try {
    const okID = 'ses_corruptok0001'
    writeGoalFile(dir, okID, goalStoreRecord(okID))
    const goalsDir = join(dir, '.pantheon', 'goals')
    writeFileSync(join(goalsDir, 'ses_brokenjson001.json'), '{not json')
    writeFileSync(
      join(goalsDir, 'ses_mismatch00001.json'),
      `${JSON.stringify(goalStoreRecord('ses_someoneelse01'))}\n`,
    )
    writeFileSync(join(goalsDir, 'ses_unknownshape1.json'), `${JSON.stringify({ foo: 1 })}\n`)

    const load = listPersistedGoals(dir)
    assert.equal(load.state, 'corrupt')
    assert.equal(load.corruptCount, 3)
    assert.equal(load.corruptEntries.length, 3)
    assert.deepEqual(
      load.goals.map((g) => g.sessionID),
      [okID],
    )
    assert.ok(
      load.corruptEntries.some((entry) => /does not match sessionID/.test(entry.error)),
      'stem/sessionID mismatch is a named corrupt entry',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('goal shape detectors agree with the server memory-store detector (drift pin)', async () => {
  const server = await import('../src/pantheon/memory-store.mjs')
  const samples = [
    goalStoreRecord('ses_pin0000000001'),
    {
      id: 'goal-1',
      title: 'Manual',
      status: 'active',
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
    },
    { sessionID: 'ses_x', objective: 'missing timestamps' },
    { sessionID: 42, objective: 'wrong type', createdAt: 1, updatedAt: 2 },
    null,
    'string',
    [1, 2, 3],
  ]
  for (const sample of samples) {
    assert.equal(
      isGoalStoreRecord(sample),
      server.isGoalStoreRecord(sample),
      `detector drift for ${JSON.stringify(sample)}`,
    )
  }
  assert.equal(isManualGoalRecord(samples[1]), true)
  assert.equal(isManualGoalRecord(samples[0]), false)
})

function writeSchedules(dir, payload) {
  const pantheonDir = join(dir, '.pantheon')
  mkdirSync(pantheonDir, { recursive: true })
  writeFileSync(
    join(pantheonDir, 'schedules.json'),
    typeof payload === 'string' ? payload : `${JSON.stringify(payload, null, 2)}\n`,
  )
}

test('listSchedules reads v1 cron/interval/event entries with honest next-run sources', () => {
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
    assert.equal(cron.enabledText, 'enabled')
    assert.equal(cron.maxRunsPerWindow, 2)
    assert.equal(cron.windowMs, 86_400_000)
    assert.equal(cron.nextRunSource, 'stored')
    assert.equal(cron.nextRunText, '2026-01-01T09:00:00.000Z')

    const interval = byId.get('interval-job')
    assert.equal(interval.kind, 'interval')
    assert.equal(interval.nextRunSource, 'derived-interval')
    assert.equal(interval.nextRunText, new Date(lastRunAt + 60_000).toISOString())

    const fresh = byId.get('fresh-interval')
    assert.equal(fresh.enabledText, 'disabled')
    assert.equal(fresh.nextRunSource, 'runner')
    assert.equal(fresh.nextRunText, 'next computed by runner')

    const event = byId.get('board-watcher')
    assert.equal(event.kind, 'event')
    assert.deepEqual(event.triggerEvents, ['board:message'])
    assert.equal(event.nextRunSource, 'none')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('schedules: host-mirrored entries are host-owned, stale nextRunAt hidden, local unchanged', () => {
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
    assert.equal(mirrored.source, 'host')
    assert.equal(mirrored.sourceText, 'mirrored to host automation')
    assert.equal(mirrored.hostAutomationId, 'auto_123')
    assert.equal(mirrored.hostAutomationHash, 'hash-abc')
    assert.equal(mirrored.hostAutomationSyncedAt, 1_700_000_000_000)
    assert.equal(mirrored.enabled, true)
    assert.equal(mirrored.enabledText, 'mirrored to host automation')
    assert.equal(mirrored.nextRunSource, 'host')
    assert.equal(mirrored.nextRunText, 'scheduled by host')
    assert.equal(mirrored.nextRunAtText, undefined, 'stale stored nextRunAt is hidden')

    const local = byId.get('local-cron')
    assert.equal(local.hostMirrored, false)
    assert.equal(local.source, 'local')
    assert.equal(local.sourceText, 'local runner')
    assert.equal(local.enabledText, 'enabled')
    assert.equal(local.nextRunSource, 'stored')
    assert.equal(local.nextRunText, '2026-01-01T10:00:00.000Z')

    const disabledMirror = byId.get('mirrored-disabled')
    assert.equal(disabledMirror.hostMirrored, true)
    assert.equal(disabledMirror.enabled, false)
    assert.equal(disabledMirror.enabledText, 'disabled', 'disabled stays disabled, never enabled')
    assert.equal(disabledMirror.nextRunSource, 'none')
    assert.equal(disabledMirror.nextRunText, '—')
    assert.equal(disabledMirror.nextRunAtText, undefined)

    assert.equal(describeScheduleSource({ hostAutomationId: 'auto_123' }), 'host')
    assert.equal(describeScheduleSource({ hostAutomationId: '   ' }), 'local')
    assert.equal(describeScheduleSource({ hostAutomationId: 42 }), 'local')
    assert.equal(describeScheduleSource({}), 'local')
    assert.deepEqual(
      scheduleNextRunDisplay({
        hostAutomationId: 'auto_123',
        cron: '0 9 * * *',
        nextRunAt: staleNext,
      }),
      { text: 'scheduled by host', source: 'host' },
    )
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
    assert.equal(byId.get('partial').hostAutomationHash, undefined)
    assert.equal(byId.get('partial').hostAutomationSyncedAt, undefined)

    assert.equal(byId.get('bad-types').hostMirrored, false)
    assert.equal(byId.get('bad-types').source, 'local')
    assert.equal(byId.get('bad-types').hostAutomationId, undefined)
    assert.equal(byId.get('bad-types').hostAutomationHash, undefined)
    assert.equal(byId.get('bad-types').hostAutomationSyncedAt, undefined)

    assert.equal(byId.get('blank-id').hostMirrored, false)
    assert.equal(byId.get('blank-id').source, 'local')

    assert.equal(byId.get('empty-optional').hostMirrored, true)
    assert.equal(byId.get('empty-optional').hostAutomationHash, undefined)
    assert.equal(byId.get('empty-optional').hostAutomationSyncedAt, undefined)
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
      goalLoop: { enabled: false, cooldownMs: 5000, maxContinuations: 25 },
      budgets: { monthlyUsd: 5, perDecisionUsd: 0.1 },
    }
    const rows = buildAutonomyTab({ ...base, schedules }).groups.flatMap((group) => group.rows)

    const mirroredRow = rows.find((row) => row.id === 'autonomy.schedules.entry.0')
    assert.equal(mirroredRow.name, 'mirrored-a')
    assert.equal(mirroredRow.value, 'mirrored to host automation')
    assert.match(mirroredRow.note, /scheduled by host \(host\)/)
    assert.match(mirroredRow.note, /skipped_mirrored/)
    assert.match(mirroredRow.note, /auto_abc/)
    assert.doesNotMatch(mirroredRow.note, /2026-01-01T09:00:00\.000Z/, 'stale nextRunAt hidden')
    assert.doesNotMatch(mirroredRow.note, /\(stored\)/)

    const localRow = rows.find((row) => row.id === 'autonomy.schedules.entry.1')
    assert.equal(localRow.value, 'enabled')
    assert.match(localRow.note, /next: 2026-01-01T09:00:00\.000Z \(stored\)/)

    const disabledRow = rows.find((row) => row.id === 'autonomy.schedules.entry.2')
    assert.equal(disabledRow.value, 'disabled')

    const ptRows = buildAutonomyTab({ ...base, schedules, languagePref: 'pt-BR' }).groups.flatMap(
      (group) => group.rows,
    )
    const ptMirrored = ptRows.find((row) => row.id === 'autonomy.schedules.entry.0')
    assert.equal(ptMirrored.value, 'espelhado em automação do host')
    assert.match(ptMirrored.note, /agendado pelo host/)
    assert.match(ptMirrored.note, /skipped_mirrored/)
    assert.doesNotMatch(ptMirrored.note, /2026-01-01T09:00:00\.000Z/)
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

test('buildAutonomyTab appends persisted goals + schedules groups only when loads are supplied', () => {
  const dir = tmpWorkspace('pantheon-autonomy-tab-')
  try {
    const sessionID = 'ses_autonomytab01'
    writeGoalFile(dir, sessionID, goalStoreRecord(sessionID))
    writeFileSync(join(dir, '.pantheon', 'goals', 'ses_brokentab0001.json'), '{nope')
    writeSchedules(dir, {
      version: 1,
      schedules: [{ id: 'cron-a', cron: '0 9 * * *', timezone: 'UTC', action: { kind: 'report' } }],
    })

    const goals = listPersistedGoals(dir)
    const schedules = listSchedules(dir)
    const base = {
      goalLoop: { enabled: true, cooldownMs: 5000, maxContinuations: 25 },
      budgets: { monthlyUsd: 5, perDecisionUsd: 0.1 },
    }

    const withoutLoads = buildAutonomyTab(base)
    assert.equal(
      withoutLoads.groups.some((group) => group.title.includes('Persisted Goals')),
      false,
      'back-compat: no live groups without loads',
    )
    assert.equal(withoutLoads.groups.at(-1).rows.length, 3, 'gradient stays last without loads')

    const tab = buildAutonomyTab({ ...base, goals, schedules })
    const rows = tab.groups.flatMap((group) => group.rows)
    const goalRow = rows.find((row) => row.id === 'autonomy.goals.entry.0')
    assert.equal(goalRow.name, 'ses_autonom…')
    assert.match(goalRow.note, /continuations 3\/25/)
    assert.match(goalRow.note, /persisted/)

    const runnerRow = rows.find((row) => row.id === 'autonomy.goals.runner')
    assert.equal(runnerRow.value, 'in-memory (not read)')
    assert.match(runnerRow.note, /in-memory and not read/)

    const corruptRow = rows.find((row) => row.id === 'autonomy.goals.corrupt')
    assert.equal(corruptRow.value, 'corrupt')
    assert.match(corruptRow.note, /not empty/)

    const scheduleRow = rows.find((row) => row.id === 'autonomy.schedules.entry.0')
    assert.equal(scheduleRow.name, 'cron-a')
    assert.equal(scheduleRow.value, 'enabled')
    assert.match(scheduleRow.note, /next computed by runner \(runner\)/)

    const lastGroup = tab.groups.at(-1)
    assert.equal(lastGroup.rows.length, 3, 'gradient remains the last group')
    assert.ok(lastGroup.rows.every((row) => row.cycle === undefined))

    const tabPt = buildAutonomyTab({ ...base, goals, schedules, languagePref: 'pt-BR' })
    const ptRows = tabPt.groups.flatMap((group) => group.rows)
    assert.equal(
      ptRows.find((row) => row.id === 'autonomy.goals.runner').value,
      'em memória (não lido)',
    )
    assert.equal(ptRows.find((row) => row.id === 'autonomy.goals.corrupt').value, 'corrompido')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('TUI goal/schedules/memory/playbook readers import nothing from src/pantheon', () => {
  for (const rel of [
    'goal-state.ts',
    'schedules-state.ts',
    'memory-state.ts',
    'playbooks-state.ts',
  ]) {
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
