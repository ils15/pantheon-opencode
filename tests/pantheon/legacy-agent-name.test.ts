/**
 * `hermes` was renamed to `brontes` in 2.10. State, config and calls that still
 * use the old name must keep working until the alias is removed in 3.0.
 *
 * Run: tsx tests/pantheon/legacy-agent-name.test.ts
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  canonicalAgentName,
  canonicalAgentRecord,
  LEGACY_AGENT_NAMES,
} from '../../src/pantheon/agent-names.mjs'
import { BackgroundJobBoard } from '../../src/pantheon/background-job-board.ts'
import {
  appendBoardMessage,
  extractBoardMentions,
  readBoardMessages,
} from '../../src/pantheon/board-messages.ts'
import { isDelegationAllowed } from '../../src/pantheon/delegation-enforce.ts'
import { isCallerAllowedToTarget } from '../../src/pantheon/delegation-policy.ts'
import { createModelCommand } from '../../src/pantheon/model-command.ts'
import { readModelConfigurationDetailed } from '../../src/pantheon/model-overrides.ts'
import { isAgentAllowed } from '../../src/pantheon/permission-globs.ts'
import { resolveActivePreset } from '../../src/pantheon/presets.mjs'
import { resolveDelegationTarget } from '../../src/pantheon/project-agent-resolver.ts'
import { evaluateReproductionGate } from '../../src/pantheon/reproduction-gate.ts'
import { readStepLedger } from '../../src/pantheon/step-ledger.ts'
import { openStrategyDb } from '../../src/pantheon/strategy-store.ts'
import { LEGACY_AGENT_NAMES as TUI_LEGACY_AGENT_NAMES } from '../../src/plugins/tui/src/agent-names.ts'
import {
  readAgentModelOverrides,
  writeAgentModelOverride,
} from '../../src/plugins/tui/src/preset-state.ts'

const MODEL = 'openai/gpt-5.6'

function withDir(fn: (dir: string) => void | Promise<void>): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-legacy-agent-'))
    mkdirSync(join(dir, '.pantheon', 'ledger'), { recursive: true })
    try {
      await fn(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

function writePreset(dir: string, agents: Record<string, unknown>): string {
  const file = join(dir, '.pantheon', 'active-preset.json')
  writeFileSync(file, JSON.stringify({ preset: 'go-free', overrides: { agents } }))
  return file
}

test('canonical names: legacy maps, current and unknown names pass through', () => {
  assert.equal(canonicalAgentName('hermes'), 'brontes')
  assert.equal(canonicalAgentName('brontes'), 'brontes')
  assert.equal(canonicalAgentName('constructor'), 'constructor')
  assert.deepEqual(canonicalAgentRecord({ hermes: 1, zeus: 2 }), { brontes: 1, zeus: 2 })
  // The current name wins whatever the key order.
  assert.deepEqual(canonicalAgentRecord({ hermes: 1, brontes: 2 }), { brontes: 2 })
  assert.deepEqual(canonicalAgentRecord({ brontes: 2, hermes: 1 }), { brontes: 2 })
  assert.deepEqual(TUI_LEGACY_AGENT_NAMES, LEGACY_AGENT_NAMES)
})

test(
  'saved hermes model survives in every reader',
  withDir((dir) => {
    const file = writePreset(dir, { hermes: { model: MODEL, variant: 'medium' } })
    const detailed = readModelConfigurationDetailed({ candidates: [file], env: {} })
    assert.equal(detailed.overrides.brontes?.model, MODEL)
    assert.deepEqual(detailed.rejected, [])
    assert.deepEqual(detailed.warnings, [])
    const resolved = resolveActivePreset({ env: {}, candidates: [file] })
    assert.equal(resolved?.agents.brontes?.model, MODEL)
    assert.equal(readAgentModelOverrides(file).brontes?.model, MODEL)
  }),
)

test(
  'writing the override replaces the legacy key instead of leaving two',
  withDir(async (dir) => {
    const agentsOf = (file: string) => JSON.parse(readFileSync(file, 'utf8')).overrides.agents
    const file = writePreset(dir, { hermes: { model: 'opencode/old' } })
    writeAgentModelOverride(file, 'brontes', MODEL)
    assert.deepEqual(agentsOf(file), { brontes: { model: MODEL } })

    writePreset(dir, { hermes: { model: 'opencode/old' } })
    const out = await createModelCommand({
      cwd: dir,
      activePresetCandidates: [file],
      env: {},
    }).pantheon_model.execute(
      { action: 'set', agent: 'hermes', model: MODEL, scope: 'project' },
      { sessionID: 'root', agent: 'zeus' },
    )
    assert.match(out, /brontes/)
    assert.deepEqual(Object.keys(agentsOf(file)), ['brontes'])
  }),
)

test('delegation treats hermes as brontes for caller, target and task rules', () => {
  assert.equal(isCallerAllowedToTarget('hermes', 'apollo'), true)
  assert.equal(isCallerAllowedToTarget('hermes', 'themis'), false)
  assert.equal(isDelegationAllowed('zeus', 'hermes'), true)
  assert.equal(isDelegationAllowed('hermes', 'aphrodite'), false)
  // A deny the user wrote for the old name must not lapse with the rename.
  assert.equal(isAgentAllowed({ '*': 'allow', hermes: 'deny' }, 'brontes'), false)
  assert.equal(isAgentAllowed({ '*': 'allow', brontes: 'deny' }, 'hermes'), false)
  assert.equal(resolveDelegationTarget('/nonexistent', 'hermes').kind, 'canonical')
})

test(
  'bugfix gate still blocks for old ledger entries and old sessions',
  withDir((dir) => {
    const step = {
      stepKey: 'fix',
      agent: 'hermes',
      objective: 'x',
      taskType: 'bugfix',
      state: 'in_progress',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    }
    writeFileSync(
      join(dir, '.pantheon', 'ledger', 'step-ledger.json'),
      JSON.stringify({ version: 1, steps: { fix: step } }),
    )
    assert.equal(readStepLedger(dir).steps.fix?.agent, 'brontes')
    for (const agent of ['hermes', '@Hermes', 'brontes']) {
      const verdict = evaluateReproductionGate({
        cwd: dir,
        tool: 'edit',
        agent,
        args: { filePath: 'src/a.ts' },
      })
      assert.equal(verdict.allowed, false, agent)
    }
  }),
)

test(
  'strategy history under hermes merges into brontes once',
  withDir((dir) => {
    const db = openStrategyDb(dir)
    const now = '2026-12-01T00:00:00.000Z'
    const stat = db.prepare(
      `INSERT INTO strategy_stats (strategy_id, agent, attempts, successes, first_seen, last_seen)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    stat.run('hermes:feature', 'hermes', 3, 3, now, now)
    stat.run('brontes:feature', 'brontes', 2, 1, now, now)
    stat.run('apollo:general', 'apollo', 1, 1, now, now)
    db.prepare(
      `INSERT INTO strategy_runs (run_id, strategy_id, agent, success, created_at)
       VALUES ('r1', 'hermes:feature', 'hermes', 1, ?)`,
    ).run(now)
    db.prepare(
      `INSERT INTO strategy_docs (strategy_id, agent, summary, created_at, updated_at)
       VALUES ('hermes:feature', 'hermes', 'small slices', ?, ?)`,
    ).run(now, now)

    openStrategyDb(dir)
    openStrategyDb(dir)
    const rows = db
      .prepare('SELECT strategy_id, agent, attempts, successes FROM strategy_stats ORDER BY agent')
      .all()
      .map((row) => ({ ...row }))
    assert.deepEqual(rows, [
      { strategy_id: 'apollo:general', agent: 'apollo', attempts: 1, successes: 1 },
      { strategy_id: 'brontes:feature', agent: 'brontes', attempts: 5, successes: 4 },
    ])
    for (const table of ['strategy_runs', 'strategy_docs']) {
      const row = db.prepare(`SELECT strategy_id, agent FROM ${table}`).get()
      assert.deepEqual({ ...row }, { strategy_id: 'brontes:feature', agent: 'brontes' }, table)
    }
    const hit = db
      .prepare("SELECT agent FROM strategy_docs_fts WHERE strategy_docs_fts MATCH 'brontes'")
      .get()
    assert.equal(hit?.agent, 'brontes')
  }),
)

test(
  'board mentions and job aliases follow the new name',
  withDir(async (dir) => {
    assert.deepEqual(extractBoardMentions('@hermes and @brontes: go'), ['brontes'])
    await appendBoardMessage(dir, { from: 'zeus', body: '@hermes [handoff] ready' })
    const { messages } = readBoardMessages(dir, { mention: 'hermes' })
    assert.deepEqual(messages[0]?.mentions, ['brontes'])
    const board = new BackgroundJobBoard()
    const launch = async (agent: string, taskID: string) =>
      (await board.registerLaunch({ agent, taskID, parentSessionID: 's', description: 'd' })).alias
    assert.equal(await launch('hermes', 't1'), 'bro-1')
    assert.equal(await launch('brontes', 't2'), 'bro-2')
  }),
)
