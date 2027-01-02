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

const ALL_SECTIONS = [
  'gates',
  'decisionRouter',
  'presets',
  'tui',
  'autonomy',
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
  costs: {
    todayUsd: null,
    monthUsd: 1.25,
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
        id: 'gate-context-pruner',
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
    enabledCandidates: [],
    credentials: { OPENROUTER_API_KEY: 'MISSING' },
    curatedModels: { 'opencode-go-jev': ['jev-1.16'] },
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
    monthlyCapUsd: 50,
    perCallCapUsd: 0.5,
    spentTodayUsd: null,
    spentMonthUsd: 1.25,
    ledgerStatus: 'ok',
    schedules: {
      status: 'ok',
      total: 2,
      items: [
        { id: 'nightly', name: 'nightly', enabled: true, hostOwned: true, schedule: '0 3 * * *' },
        { id: 'orphan', name: 'orphan', enabled: true, hostOwned: false, schedule: '0 4 * * *' },
      ],
    },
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

test('plugin.toml indexes every Pantheon Settings section and never declares server-write', () => {
  const toml = readFileSync(join(guiDir, 'plugin.toml'), 'utf8')
  assert.match(toml, /^contract = "1\.22"$/m)
  assert.match(toml, /^capabilities = \["network", "server-rpc"\]$/m)
  assert.doesNotMatch(toml, /^capabilities = .*server-write/m)
  for (const section of ALL_SECTIONS) {
    assert.match(
      toml,
      new RegExp(`id = "pantheon\\.${section}"`),
      `missing settings_search for ${section}`,
    )
  }
})

test('every settings tab renders cleanly in EN and pt-BR with zero crashes', () => {
  for (const locale of ['en', 'pt']) {
    for (const tab of ALL_SECTIONS) {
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

/** Render one settings tab and return its nodes and what it staged. */
function renderTab(settingsTab, { locale = 'en', data = fullSettings } = {}) {
  const staged = []
  const { ui, nodes } = createUiMock()
  viewModule.renderSettings(ui, viewMock, {
    locale,
    tab: 'settings',
    settingsTab,
    settingsState: { status: 'ready', data, error: '' },
    settingsDraft: {},
    prefs: { tab: 'settings', locale, full: false },
    snapshotState: { status: 'ready', snapshot: baseSnapshot, fetchedAt: 1 },
    artifacts: { status: 'ready', items: [] },
    bridge: { rpcReady: true, rpcEnabled: true, baseUrl: 'http://127.0.0.1:4747' },
    actions: { stageDecisionChange: (p) => staged.push(p) },
  })
  return { nodes, staged }
}

test('Decisions is one choice: a model turns it on with consent, off takes it back', () => {
  const target = { provider: 'opencode-go-jev', model: 'jev-1.16' }
  const off = renderTab('decisionRouter')
  const select = off.nodes.find((n) => n.type === 'select').args[0]
  assert.equal(select.value, 'off')
  assert.deepEqual(
    select.options.map((o) => o.value),
    ['off', 'opencode-go-jev/jev-1.16'],
  )
  select.onChange({ value: 'opencode-go-jev/jev-1.16' })
  assert.deepEqual(off.staged, [
    {
      enabled: true,
      egress_consent: true,
      selection: { mode: 'explicit', ...target },
      enabled_candidates: [target],
    },
  ])

  const on = renderTab('decisionRouter', {
    data: {
      ...fullSettings,
      decisionRouter: {
        ...fullSettings.decisionRouter,
        enabled: true,
        egressConsent: true,
        selection: { mode: 'explicit', ...target },
      },
    },
  })
  const chosen = on.nodes.find((n) => n.type === 'select').args[0]
  assert.equal(chosen.value, 'opencode-go-jev/jev-1.16')
  const row = on.nodes.find((n) => n.args[0]?.id === 'dr.model').args[0]
  assert.match(row.description, /Sends the question, or the changed lines, to OpenCode Go/)
  assert.ok(
    chosen.options.some(
      (o) => o.value === 'opencode-go-jev/jev-1.16' && o.label === 'OpenCode Go · jev-1.16',
    ),
    'the window names the service, the stored value keeps its id',
  )
  chosen.onChange({ value: 'off' })
  assert.deepEqual(on.staged, [{ enabled: false, egress_consent: false }])
})

test('Autonomy lists the schedules and says which ones nothing runs', () => {
  const { nodes } = renderTab('autonomy', { locale: 'pt' })
  const table = nodes.find((n) => n.type === 'table').args[0]
  assert.deepEqual(
    table.rows.map((r) => [r.id, r.cron, r.status]),
    [
      ['nightly', '0 3 * * *', 'roda no OpenCode'],
      ['orphan', '0 4 * * *', 'não está rodando: peça ao Zeus para sincronizar com o OpenCode'],
    ],
  )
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
  assert.match(texts, /Spending/)
  assert.match(texts, /— \(unreported\)/)
})

test('normalizeSnapshot handles hostile additive fields without crashing', () => {
  const snap = bridgeModule.normalizeSnapshot({
    ...baseSnapshot,
    costs: {
      todayUsd: 'invalid',
      monthUsd: -10,
      source: 'fabricated',
    },
  })
  assert.equal(snap.costs.todayUsd, null)
  assert.equal(snap.costs.monthUsd, null)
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
    { gates: { scope: 'project', behaviors: { 'gate-context-pruner': false } } },
    { presets: { active: 'go-free' } },
    { tui: { themeMode: 'dark' } },
    { autonomy: { monthlyCapUsd: 10 } },
    { updates: { channel: 'beta' } },
  ]) {
    const res = await bridge.applySettings(patch)
    assert.equal(res.ok, true)
  }
  const bad = await bridge.applySettings({ about: { version: '9.9.9' } })
  assert.equal(bad.ok, false)
  assert.equal(bad.code, 'invalid_input')
})

test('Portuguese settings never mix English notices or untranslated release notes', () => {
  assert.equal(
    viewModule.localizeGuiMessage('pt', 'Settings RPC unavailable.'),
    'RPC de ajustes indisponível.',
  )
  assert.match(
    viewModule.localizeGuiMessage(
      'pt',
      'Pantheon cockpit endpoint http://127.0.0.1:4747 rejected the request (HTTP 401). Set the plugin option cockpitToken to match PANTHEON_COCKPIT_TOKEN.',
    ),
    /^O endpoint do painel do Pantheon .* rejeitou a solicitação \(HTTP 401\)\./,
  )
  assert.equal(
    viewModule.localizeGuiMessage('en', 'Settings RPC unavailable.'),
    'Settings RPC unavailable.',
  )

  const data = {
    ...fullSettings,
    changelog: {
      entries: [
        {
          version: '2.14.0',
          date: '2027-01-01',
          highlights: ['English source bullet'],
          highlightsPt: ['Resumo em português'],
        },
        { version: '2.11.1', date: '2026-12-23', highlights: ['Added 10 settings tabs'] },
      ],
    },
    doctor: {
      ...fullSettings.doctor,
      checks: [
        {
          id: 'plugin-version',
          label: 'Plugin version',
          labelPt: 'Versão do plugin',
          status: 'ok',
          detail: 'v2.14.0',
          detailPt: 'v2.14.0',
        },
      ],
    },
  }

  const ptChangelog = renderTab('changelog', { locale: 'pt', data })
  const ptChangelogText = collectTexts(ptChangelog.nodes).join('\n')
  assert.match(ptChangelogText, /Resumo em português/)
  assert.match(ptChangelogText, /Resumo em português ainda não disponível/)
  assert.doesNotMatch(ptChangelogText, /English source bullet|Added 10 settings tabs/)

  const enChangelog = renderTab('changelog', { locale: 'en', data })
  const enChangelogText = collectTexts(enChangelog.nodes).join('\n')
  assert.match(enChangelogText, /English source bullet/)
  assert.match(enChangelogText, /Added 10 settings tabs/)

  const ptDoctor = renderTab('doctor', { locale: 'pt', data }).nodes.find((n) => n.type === 'table')
    .args[0]
  assert.equal(ptDoctor.rows[0].label, 'Versão do plugin')
  const enDoctor = renderTab('doctor', { locale: 'en', data }).nodes.find((n) => n.type === 'table')
    .args[0]
  assert.equal(enDoctor.rows[0].label, 'Plugin version')

  const { ui, nodes } = createUiMock()
  viewModule.renderSettings(ui, viewMock, {
    locale: 'pt',
    tab: 'settings',
    settingsTab: 'gates',
    settingsState: { status: 'unavailable', error: 'Settings RPC unavailable.', data: null },
    settingsDraft: {},
    prefs: { tab: 'settings', locale: 'pt', full: false },
    snapshotState: { status: 'ready', snapshot: baseSnapshot, fetchedAt: 1 },
    artifacts: { status: 'ready', items: [] },
    bridge: { rpcReady: false, rpcEnabled: true, baseUrl: 'http://127.0.0.1:4747' },
    actions: {},
  })
  const settingsText = collectTexts(nodes).join('\n')
  assert.match(settingsText, /RPC de ajustes indisponível\./)
  assert.doesNotMatch(settingsText, /Settings RPC unavailable\./)
})
