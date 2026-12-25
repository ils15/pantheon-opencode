/**
 * Tests for enriched `buildHeadlessSnapshot` (`jTelemetry`, `reviewVerdicts`,
 * `deepwork`, `approvals`, `?full=1` `costs`), bounded `readJTelemetrySummary`,
 * and `GET /settings` returning all 10 sections.
 *
 * Run with: npx tsx tests/pantheon/cockpit-http-settings.test.ts
 */
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildHeadlessSnapshot, startCockpitServer } from '../../src/pantheon/cockpit-http.ts'
import { GUI_SETTINGS_SECTIONS } from '../../src/pantheon/gui-settings-adapter.ts'
import { readJTelemetrySummary } from '../../src/pantheon/j-telemetry-file.ts'
import {
  openLocalDecisionBudgetLedger,
  resolveLocalDecisionBudgetDbPath,
} from '../../src/pantheon/local-decision-budget.ts'

function makeFixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-cockpit-settings-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  const workspace = join(root, 'workspace')
  mkdirSync(home, { recursive: true, mode: 0o700 })
  mkdirSync(workspace, { recursive: true })
  return { root, home, workspace }
}

function collectKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys)
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      keys.push(k)
      collectKeys(v, keys)
    }
  }
  return keys
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const addr = server.address()
  const port = typeof addr === 'object' && addr !== null ? addr.port : 0
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

function httpGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: 'GET', path, agent: false }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
      )
    })
    req.on('error', reject)
    req.end()
  })
}

test('readJTelemetrySummary handles missing, corrupt lines, symlinks, and aggregates accurately', (t) => {
  const { root, workspace } = makeFixture(t)

  // Missing file -> empty summary with null latency/cost.
  const empty = readJTelemetrySummary(workspace)
  assert.equal(empty.total, 0)
  assert.equal(empty.avgLatencyMs, null)
  assert.equal(empty.totalCostUsd, null)

  // Populate JSONL with valid + corrupt entries + secret-like extra field.
  const logDir = join(workspace, '.pantheon', 'logs')
  mkdirSync(logDir, { recursive: true })
  const logPath = join(logDir, 'j-telemetry.jsonl')
  writeFileSync(
    logPath,
    [
      JSON.stringify({
        ts: '2026-12-25T09:00:00Z',
        point: 'j1',
        mode: 'enforce',
        effect: 'block',
        latencyMs: 120,
        providerCostUsd: 0.002,
        secretExtra: 'MUST_BE_DROPPED',
      }),
      '{not valid json',
      JSON.stringify({
        ts: '2026-12-25T09:01:00Z',
        point: 'j1',
        mode: 'shadow',
        effect: 'warn',
        latencyMs: 80,
        providerCostUsd: 0.001,
      }),
      JSON.stringify({
        ts: '2026-12-25T09:02:00Z',
        point: 'j3',
        mode: 'shadow',
        effect: 'allow',
        latencyMs: 100,
      }),
      '',
    ].join('\n'),
  )

  const summary = readJTelemetrySummary(workspace)
  assert.equal(summary.total, 3)
  assert.equal(summary.blocks, 1)
  assert.equal(summary.warns, 1)
  assert.equal(summary.shadows, 2)
  assert.equal(summary.avgLatencyMs, 100)
  assert.equal(summary.totalCostUsd, 0.003)
  assert.deepEqual(summary.byGate, { j1: 2, j3: 1 })
  assert.equal(JSON.stringify(summary).includes('MUST_BE_DROPPED'), false)

  // Symlinked telemetry file is rejected safely.
  const symWs = join(root, 'sym-ws')
  mkdirSync(join(symWs, '.pantheon', 'logs'), { recursive: true })
  symlinkSync(logPath, join(symWs, '.pantheon', 'logs', 'j-telemetry.jsonl'))
  const symSummary = readJTelemetrySummary(symWs)
  assert.equal(symSummary.total, 0)
})

test('buildHeadlessSnapshot enriches cockpit payload additively while preserving S5-5 default redaction', (t) => {
  const { home, workspace } = makeFixture(t)
  const env = {
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
  }

  // Seed telemetry, review verdicts, deepwork plan, approvals, and budget ledger.
  mkdirSync(join(workspace, '.pantheon', 'logs'), { recursive: true })
  writeFileSync(
    join(workspace, '.pantheon', 'logs', 'j-telemetry.jsonl'),
    `${JSON.stringify({ point: 'j1', mode: 'enforce', effect: 'block', latencyMs: 50, providerCostUsd: 0.005 })}\n`,
  )
  mkdirSync(join(workspace, '.pantheon', 'ledger'), { recursive: true })
  writeFileSync(
    join(workspace, '.pantheon', 'ledger', 'review-verdicts.json'),
    JSON.stringify({
      verdicts: [
        { verdict: 'APPROVE', targetAgent: 'brontes', summary: 'SECRET_SUMMARY', createdAt: 100 },
        { verdict: 'BLOCK', targetAgent: 'apollo', summary: 'BLOCKED_REASON', createdAt: 200 },
      ],
    }),
  )
  writeFileSync(
    join(workspace, '.pantheon', 'ledger', 'approval-checkpoints.json'),
    JSON.stringify({
      checkpoints: [
        {
          id: 'chk-1',
          status: 'pending',
          sessionID: 'ses_must_not_leak',
          stepKey: 's1',
          createdAt: 100,
          expiresAt: 200,
        },
      ],
    }),
  )
  mkdirSync(join(workspace, '.pantheon', 'deepwork', 'plan-1'), { recursive: true })
  writeFileSync(
    join(workspace, '.pantheon', 'deepwork', 'plan-1', 'plan.json'),
    JSON.stringify({
      plan_id: 'plan-1',
      title: 'SECRET_PLAN_TITLE',
      tasks: [
        { id: 't1', state: 'done' },
        { id: 't2', state: 'ready' },
      ],
      decisions_needed: [{ id: 'd1', status: 'pending' }],
    }),
  )

  const dbPath = resolveLocalDecisionBudgetDbPath(env)
  const ledger = openLocalDecisionBudgetLedger({ dbPath })
  try {
    ledger.configureUserCaps({ monthlyCapMicros: 15_000_000, perDecisionCapMicros: 500_000 })
  } finally {
    ledger.close()
  }

  // Default redacted mode: zero sessionid/cost/token keys, no free text.
  const lean = buildHeadlessSnapshot(workspace, { full: false, env })
  const leanKeys = collectKeys(lean).map((k) => k.toLowerCase())
  for (const key of leanKeys) {
    assert.ok(!key.includes('sessionid'), `default leaked sessionid key: ${key}`)
    assert.ok(!key.includes('cost'), `default leaked cost key: ${key}`)
    assert.ok(!key.includes('token'), `default leaked token key: ${key}`)
  }
  assert.equal(lean.jTelemetry.total, 1)
  assert.equal(lean.jTelemetry.blocks, 1)
  assert.equal(lean.jTelemetry.totalCostUsd, undefined)
  assert.equal(lean.reviewVerdicts.total, 2)
  assert.equal(lean.reviewVerdicts.block, 1)
  assert.equal(lean.reviewVerdicts.recent[0]?.summary, undefined)
  assert.equal(lean.deepwork.activePlanId, 'plan-1')
  assert.equal(lean.deepwork.plans[0]?.title, undefined)
  assert.equal(lean.approvals.pending, 1)
  assert.equal(lean.costs, undefined)

  // Full mode (?full=1): includes costs, jTelemetry cost/recent, and summaries.
  const full = buildHeadlessSnapshot(workspace, { full: true, env })
  assert.equal(full.jTelemetry.totalCostUsd, 0.005)
  assert.equal(full.jTelemetry.recent?.length, 1)
  assert.equal(full.reviewVerdicts.recent[0]?.summary, 'SECRET_SUMMARY')
  assert.equal(full.deepwork.plans[0]?.title, 'SECRET_PLAN_TITLE')
  assert.ok(full.costs)
  assert.equal(full.costs?.source, 'ledger')
  assert.equal(full.costs?.monthlyCapUsd, 15)
  assert.equal(full.costs?.perCallCapUsd, 0.5)
})

test('GET /settings over HTTP serves all 10 settings sections', async (t) => {
  const { home, workspace } = makeFixture(t)
  const port = await freePort()
  const handle = startCockpitServer({
    workspaceDir: workspace,
    env: {
      PANTHEON_COCKPIT: '1',
      PANTHEON_COCKPIT_PORT: String(port),
      HOME: home,
      XDG_CONFIG_HOME: join(home, '.config'),
      XDG_STATE_HOME: join(home, '.local', 'state'),
    },
  })
  assert.ok(handle)
  t.after(async () => {
    await handle.close()
  })
  await handle.ready

  const res = await httpGet(port, '/settings')
  assert.equal(res.status, 200)
  const json = JSON.parse(res.body)
  assert.deepEqual(json.sections, [...GUI_SETTINGS_SECTIONS])
  assert.equal(json.sections.length, 10)
})
