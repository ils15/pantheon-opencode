import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const guiDir = join(root, 'src', 'plugins', 'tui', 'gui')
const req = createRequire(join(root, 'package.json'))
const bridgeModule = req(join(guiDir, 'bridge.js'))
const viewModule = req(join(guiDir, 'view.js'))

const ALL_10_SECTIONS = [
  'gates',
  'decisionRouter',
  'presets',
  'tui',
  'autonomy',
  'j1',
  'updates',
  'changelog',
  'doctor',
  'about',
]

const baseSnapshot = {
  schema: 'pantheon.cockpit.v1',
  version: '2.11.1',
  kind: 'headless',
  source: 'on-disk',
  parity: 'not-tui-snapshot',
  generatedAt: '2026-12-25T09:00:00.000Z',
  stepsCorrupt: false,
  steps: [],
  graph: { waves: [], cycles: [], ready: [], unmet: {}, dangling: [], unplaced: [] },
  orchestration: { hops: 0 },
  board: {
    head: 0,
    channels: ['general', 'dev'],
    threads: [],
    messages: [],
    messageLimit: 50,
    bodiesRedacted: false,
  },
  jTelemetry: {
    total: 12,
    blocks: 2,
    warns: 3,
    shadows: 7,
    avgLatencyMs: 42.6,
    totalCostUsd: null,
    byGate: { J1: { total: 12, blocks: 2, warns: 3, shadows: 7 } },
    recent: [{ gate: 'J1', decision: 'block', mode: 'enforce', latencyMs: 50, costUsd: null }],
  },
  costs: {
    todayUsd: null,
    monthUsd: 1.25,
    dailyCapUsd: 5,
    monthlyCapUsd: 50,
    perCallCapUsd: 0.5,
    source: 'ledger',
  },
  deepwork: { state: 'ok' },
  waterfall: { state: 'empty' },
  approvals: [{ id: 'ap-1', status: 'pending', title: 'Approve migration' }],
}

const fullSettings = {
  gates: {
    scope: 'project',
    projectOverridePath: '.pantheon/behaviors.yml',
    globalOverridePath: '~/.config/opencode/pantheon-behaviors.yml',
    behaviors: [
      {
        id: 'gate-j1-risk-gate',
        enabled: true,
        kind: 'runtime',
        owner: 'pantheon',
        scope: 'project',
        hasReplace: true,
      },
    ],
  },
  decisionRouter: {
    schemaVersion: 3,
    enabled: false,
    egressConsent: false,
    selection: { mode: 'local' },
    enabledCandidates: ['openrouter'],
    decisionTypes: ['J1', 'J2', 'classification', 'routing'],
    routes: { J1: { provider: 'openrouter', model: 'anthropic/claude-haiku-4.5' } },
    credentials: { openrouter: 'SET', openai: 'MISSING' },
    curatedModels: { openrouter: ['anthropic/claude-haiku-4.5'] },
  },
  presets: {
    active: 'go-fast',
    available: ['go-fast', 'go-free'],
    details: [{ id: 'go-fast', description: 'Balanced fast preset' }],
  },
  tui: {
    layoutPreset: 'balanced',
    themeMode: 'dark',
    accent: 'blue',
    language: 'en',
    barStyle: 'block',
    barWidth: 16,
    meterStyle: 'compact',
    surface: 'flat',
  },
  autonomy: {
    dailyCapUsd: 5,
    monthlyCapUsd: 50,
    perCallCapUsd: 0.5,
    spentTodayUsd: null,
    spentMonthUsd: 1.25,
    ledgerStatus: 'ok',
    schedules: [{ id: 'nightly-audit', cron: '0 3 * * *', status: 'enabled' }],
    ladder: { default: 'shadow' },
  },
  j1: {
    mode: 'shadow',
    threshold: 0.8,
    envVar: 'PANTHEON_J1_RISK_SCORE',
    thresholdEnvVar: 'PANTHEON_J1_ENFORCE_THRESHOLD',
    gateState: 'shadow',
    recentCounts: { total: 12, blocks: 2, warns: 3, shadows: 7 },
    readOnly: true,
  },
  updates: {
    currentVersion: '2.11.1',
    channel: 'stable',
    legacyItemsCount: 2,
    legacyTotalBytes: 2048,
    legacyGlobalCount: 1,
    legacyProjectCount: 1,
    legacyItems: [
      { path: '~/.config/pantheon/old.json', scope: 'global', sizeBytes: 1024, category: 'config' },
      { path: '.pantheon/legacy.log', scope: 'project', sizeBytes: 1024, category: 'log' },
    ],
    updateCommand: 'npm i -g pantheon-opencode@latest',
  },
  changelog: {
    entries: [{ version: '2.11.1', date: '2026-12-25', highlights: ['Added 10 settings tabs'] }],
  },
  doctor: {
    runningVersion: '2.11.1',
    nodeVersion: 'v22.0.0',
    platform: 'linux',
    workspaceDir: '/tmp/ws',
    checks: [{ id: 'rpc', label: 'RPC Bridge', status: 'ok', detail: 'registered' }],
    semanticMemory: {
      enabled: true,
      consent: false,
      provider: 'openai',
      model: 'text-embedding-3-small',
      dims: 1536,
      status: 'consent_required',
    },
  },
  about: {
    version: '2.11.1',
    contractVersion: '1.22',
    agents: ['atlas', 'hephaestus', 'themis'],
    toolGroups: ['memory', 'board', 'shell', 'pantheon_host_automations'],
    commands: ['/pantheon-cockpit', '/pantheon-settings'],
  },
}

function createUiMock() {
  const nodes = []
  const ui = new Proxy(
    {
      hex: (color) => color,
      each: (items, _key, _version, build) => items.map((item, idx) => build(item, idx)),
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop]
        return (...args) => {
          const node = { type: prop, args }
          nodes.push(node)
          return node
        }
      },
    },
  )
  return { ui, nodes }
}

const viewMock = {
  dark: true,
  reducedMotion: false,
  Memo: (_key, _version, build) => build(),
  Handler: (cb) => cb,
}

function collectTexts(nodes) {
  return nodes.filter((n) => n.type === 'text').map((n) => String(n.args[0] ?? ''))
}

function findButton(nodes, key) {
  return nodes.find((n) => n.type === 'button' && n.args[0]?.key === key)
}

test('plugin.toml indexes all 10 Pantheon Settings sections and never declares server-write', () => {
  const toml = readFileSync(join(guiDir, 'plugin.toml'), 'utf8')
  assert.match(toml, /^contract = "1\.22"$/m)
  assert.match(toml, /^capabilities = \["network", "server-rpc"\]$/m)
  assert.doesNotMatch(toml, /^capabilities = .*server-write/m)
  for (const section of ALL_10_SECTIONS) {
    assert.match(
      toml,
      new RegExp(`id = "pantheon\\.${section}"`),
      `missing settings_search for ${section}`,
    )
  }
})

test('all 10 settings tabs render cleanly in EN and pt-BR with zero crashes', () => {
  for (const locale of ['en', 'pt']) {
    for (const tab of ALL_10_SECTIONS) {
      const { ui, nodes } = createUiMock()
      viewModule.renderSettings(ui, viewMock, {
        locale,
        tab: 'settings',
        settingsTab: tab,
        settingsState: { status: 'ready', data: fullSettings, error: '' },
        settingsDraft: {},
        prefs: { tab: 'settings', locale, full: false },
        snapshotState: { status: 'ready', snapshot: baseSnapshot, fetchedAt: 1 },
        artifacts: { status: 'ready', items: [] },
        bridge: { rpcReady: true, rpcEnabled: true, baseUrl: 'http://127.0.0.1:4747' },
        actions: {},
      })
      assert.ok(nodes.length > 0, `tab=${tab} locale=${locale} produced no nodes`)
      const texts = collectTexts(nodes).join('\n')
      if (tab === 'about') {
        assert.doesNotMatch(texts, /\bshell\b/, 'retired shell tool group must not appear in About')
      }
      if (tab === 'doctor') {
        assert.doesNotMatch(texts, /doctor --fix/i, 'never reference retired doctor --fix')
      }
    }
  }
})

test('updates tab enforces two-step explicit confirmation for clean and purge', () => {
  const armed = []
  const patched = []
  const baseState = {
    locale: 'en',
    tab: 'settings',
    settingsTab: 'updates',
    settingsState: { status: 'ready', data: fullSettings, error: '' },
    settingsDraft: {},
    prefs: { tab: 'settings', locale: 'en', full: false },
    snapshotState: { status: 'ready', snapshot: baseSnapshot, fetchedAt: 1 },
    artifacts: { status: 'ready', items: [] },
    bridge: { rpcReady: true, rpcEnabled: true, baseUrl: 'http://127.0.0.1:4747' },
    actions: {
      setPendingUpdatesAction: (a) => armed.push(a),
      applyImmediatePatch: (p) => patched.push(p),
    },
  }

  // Step 1: clicking Migrate & Clean only arms the prompt; does NOT call RPC.
  const step1 = createUiMock()
  viewModule.renderSettings(step1.ui, viewMock, baseState)
  const cleanBtn = findButton(step1.nodes, 'updates-arm-clean')
  assert.ok(cleanBtn)
  cleanBtn.args[0].onPress()
  assert.deepEqual(armed, ['clean'])
  assert.equal(patched.length, 0)

  // Step 2: clicking Confirm Clean sends { updates: { action: 'clean', confirm: true } }.
  const step2 = createUiMock()
  viewModule.renderSettings(step2.ui, viewMock, { ...baseState, pendingUpdatesAction: 'clean' })
  const confirmBtn = findButton(step2.nodes, 'updates-confirm-yes')
  assert.ok(confirmBtn)
  confirmBtn.args[0].onPress()
  assert.deepEqual(patched, [{ updates: { action: 'clean', confirm: true } }])

  // Purge step 2 sends { updates: { action: 'purge', confirm: true } }.
  patched.length = 0
  const purge2 = createUiMock()
  viewModule.renderSettings(purge2.ui, viewMock, { ...baseState, pendingUpdatesAction: 'purge' })
  const purgeConfirmBtn = findButton(purge2.nodes, 'updates-confirm-yes')
  assert.ok(purgeConfirmBtn)
  purgeConfirmBtn.args[0].onPress()
  assert.deepEqual(patched, [{ updates: { action: 'purge', confirm: true } }])
})

test('decisionRouter stages custom Go/Zen model and v3 routes', () => {
  const staged = []
  const { ui, nodes } = createUiMock()
  viewModule.renderSettings(ui, viewMock, {
    locale: 'en',
    tab: 'settings',
    settingsTab: 'decisionRouter',
    settingsState: { status: 'ready', data: fullSettings, error: '' },
    settingsDraft: {},
    customDecisionModel: 'opencode-go/glm-5',
    routeEditType: 'J2',
    routeEditTarget: 'opencode-zen/gpt-5-mini',
    prefs: { tab: 'settings', locale: 'en', full: false },
    snapshotState: { status: 'ready', snapshot: baseSnapshot, fetchedAt: 1 },
    artifacts: { status: 'ready', items: [] },
    bridge: { rpcReady: true, rpcEnabled: true, baseUrl: 'http://127.0.0.1:4747' },
    actions: { stageDecisionChange: (p) => staged.push(p) },
  })
  findButton(nodes, 'dr-custom-model-apply').args[0].onPress()
  findButton(nodes, 'dr-route-stage').args[0].onPress()
  assert.deepEqual(staged[0], {
    selection: { mode: 'explicit', provider: 'opencode-go', model: 'glm-5' },
  })
  assert.deepEqual(staged[1].routes.J2, 'opencode-zen/gpt-5-mini')
})

test('Cockpit Tab 6 renders honest unreported costs instead of fabricating $0', () => {
  const { ui, nodes } = createUiMock()
  viewModule.renderCockpit(ui, viewMock, {
    locale: 'en',
    tab: 'settings',
    settingsTab: 'gates',
    settingsState: { status: 'ready', data: fullSettings, error: '' },
    settingsDraft: {},
    prefs: { tab: 'settings', locale: 'en', full: false },
    snapshotState: { status: 'ready', snapshot: baseSnapshot, fetchedAt: 1 },
    artifacts: { status: 'ready', items: [] },
    bridge: { rpcReady: true, rpcEnabled: true, baseUrl: 'http://127.0.0.1:4747' },
    actions: {},
  })
  const texts = collectTexts(nodes).join('\n')
  assert.match(texts, /Costs & Budget Summary/)
  assert.match(texts, /— \(unreported\)/)
})

test('normalizeSnapshot handles hostile additive fields without crashing', () => {
  const snap = bridgeModule.normalizeSnapshot({
    ...baseSnapshot,
    jTelemetry: {
      total: -5,
      blocks: 'bad',
      avgLatencyMs: NaN,
      totalCostUsd: -1,
      byGate: { __proto__: { total: 99 }, J1: { total: 1 } },
      recent: ['not-an-object', { gate: 'J1', latencyMs: 12 }],
    },
    costs: {
      todayUsd: 'invalid',
      monthUsd: -10,
      dailyCapUsd: Infinity,
      source: 'fabricated',
    },
  })
  assert.equal(snap.jTelemetry.total, 0)
  assert.equal(snap.jTelemetry.avgLatencyMs, null)
  assert.equal(snap.jTelemetry.totalCostUsd, null)
  assert.equal(snap.jTelemetry.recent.length, 1)
  assert.equal(snap.costs.todayUsd, null)
  assert.equal(snap.costs.monthUsd, null)
  assert.equal(snap.costs.dailyCapUsd, null)
  assert.equal(snap.costs.source, 'unreported')
})

test('bridge.applySettings allows all 6 writable sections and rejects unknown keys', async () => {
  const calls = []
  const bridge = bridgeModule.createBridge({
    http: null,
    server: {
      RpcAsync: async (_id, method, payload) => {
        calls.push([method, payload])
        return {
          ok: true,
          status: 200,
          json: method === 'snapshot' ? baseSnapshot : fullSettings,
        }
      },
    },
    options: { cockpitRpc: true },
  })
  assert.equal((await bridge.probeRpc()).ok, true)
  for (const patch of [
    { gates: { scope: 'project', behaviors: { 'gate-j1-risk-gate': false } } },
    { presets: { active: 'go-free' } },
    { tui: { themeMode: 'dark' } },
    { autonomy: { dailyCapUsd: 10 } },
    { updates: { channel: 'beta' } },
  ]) {
    const res = await bridge.applySettings(patch)
    assert.equal(res.ok, true)
  }
  const bad = await bridge.applySettings({ about: { version: '9.9.9' } })
  assert.equal(bad.ok, false)
  assert.equal(bad.code, 'invalid_input')
})
