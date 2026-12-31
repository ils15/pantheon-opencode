import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const guiDir = join(root, 'src', 'plugins', 'tui', 'gui')
const req = createRequire(join(root, 'package.json'))
const bridgeModule = req(join(guiDir, 'bridge.js'))
const viewModule = req(join(guiDir, 'view.js'))

const validSnapshot = {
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
    channels: [],
    threads: [],
    messages: [],
    messageLimit: 50,
    bodiesRedacted: true,
  },
}

const sampleSettings = {
  gates: {
    behaviors: [{ id: 'gate-context-pruner', enabled: true, kind: 'runtime', owner: 'pantheon' }],
  },
  decisionRouter: {
    schemaVersion: 3,
    enabled: false,
    egressConsent: false,
    selection: { mode: 'local' },
    credentials: { openrouter: 'MISSING' },
    curatedModels: { openrouter: ['anthropic/claude-haiku-4.5'] },
  },
  presets: { active: 'go-fast', available: ['go-fast', 'go-free'] },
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
  return nodes.filter((node) => node.type === 'text').map((node) => String(node.args[0] ?? ''))
}

function collectButtons(nodes) {
  return nodes
    .filter((node) => node.type === 'button')
    .map((node) => String(node.args[0]?.text ?? ''))
}

test('fetchSettingsHttp passes single Psychoscript FetchAsync object, directory query, headers, timeout and enforces tokenRejected', async () => {
  const fetchCalls = []
  const http = {
    FetchAsync: async (...args) => {
      fetchCalls.push(args)
      return {
        ok: true,
        status: 200,
        text: JSON.stringify(sampleSettings),
        json: sampleSettings,
      }
    },
  }
  const bridge = bridgeModule.createBridge({
    http,
    server: null,
    options: { cockpitPort: 4747, cockpitToken: 'good-token-123' },
    getDirectory: () => '/work/my project',
  })

  const result = await bridge.readSettings()
  assert.equal(result.ok, true)
  assert.equal(result.source, 'http')
  assert.equal(result.readOnly, true)
  assert.deepEqual(result.json, sampleSettings)
  assert.deepEqual(result.data, sampleSettings)
  assert.equal(fetchCalls.length, 1)
  assert.equal(fetchCalls[0].length, 1, 'Http.FetchAsync must be called with a single object arg')
  assert.deepEqual(fetchCalls[0][0], {
    url: 'http://127.0.0.1:4747/settings?directory=%2Fwork%2Fmy%20project',
    method: 'GET',
    headers: {
      accept: 'application/json',
      'x-pantheon-cockpit-token': 'good-token-123',
    },
    timeout: 15,
  })

  // Text-only HTTP response is parsed via normalizeHttpResponse.
  const textOnlyBridge = bridgeModule.createBridge({
    http: {
      FetchAsync: async () => ({
        ok: true,
        status: 200,
        text: JSON.stringify(sampleSettings),
      }),
    },
    server: null,
    options: {},
  })
  const textParsed = await textOnlyBridge.readSettings()
  assert.equal(textParsed.ok, true)
  assert.deepEqual(textParsed.json, sampleSettings)

  // HTTP 401 is normalized through normalizeHttpResponse.
  const unauthorizedBridge = bridgeModule.createBridge({
    http: {
      FetchAsync: async () => ({ ok: false, status: 401, error: 'denied', text: '' }),
    },
    server: null,
    options: {},
  })
  const unauthorized = await unauthorizedBridge.readSettings()
  assert.equal(unauthorized.ok, false)
  assert.equal(unauthorized.code, 'unauthorized')
  assert.equal(unauthorized.status, 401)

  // Rejected token (control chars or whitespace) never sends a request and never leaks token.
  const badSecret = 'secret-bad-token'
  let calledWithBadToken = false
  const badTokenBridge = bridgeModule.createBridge({
    http: {
      FetchAsync: async () => {
        calledWithBadToken = true
        return { ok: true, status: 200, json: sampleSettings, text: '' }
      },
    },
    server: null,
    options: { cockpitToken: `${badSecret}\r\nX-Injected: 1` },
  })
  const rejected = await badTokenBridge.readSettings()
  assert.equal(rejected.ok, false)
  assert.equal(rejected.code, 'invalid_token')
  assert.equal(calledWithBadToken, false)
  assert.doesNotMatch(rejected.message, new RegExp(badSecret))
})

test('rpcCall unwraps OpenCode v2.6.7 { output: { ok, status, json } } double envelope and passes { directory } 4th arg', async () => {
  const rpcCalls = []
  const updatedSettings = {
    ...sampleSettings,
    gates: {
      behaviors: [
        { id: 'gate-context-pruner', enabled: false, kind: 'runtime', owner: 'pantheon' },
      ],
    },
  }
  const server = {
    RpcAsync: async (...args) => {
      rpcCalls.push(args)
      const [, method, input] = args
      if (method === 'snapshot') {
        return {
          ok: true,
          status: 200,
          json: {
            output: {
              ok: true,
              status: 200,
              json: validSnapshot,
            },
          },
          text: '',
          error: null,
        }
      }
      if (method === 'readSettings') {
        return {
          ok: true,
          status: 200,
          json: {
            output: {
              ok: true,
              status: 200,
              json: sampleSettings,
            },
          },
        }
      }
      if (method === 'controlMission') {
        return {
          ok: true,
          status: 200,
          json: {
            output: { ok: false, status: 409, error: 'pending_batch_manual_recovery' },
          },
        }
      }
      if (method === 'applySettings') {
        if (input?.gates?.['bad-gate'] === false) {
          return {
            ok: true,
            status: 200,
            json: {
              output: {
                ok: false,
                status: 400,
                error: 'unknown_gate',
              },
            },
          }
        }
        return {
          ok: true,
          status: 200,
          json: {
            output: {
              ok: true,
              status: 200,
              json: updatedSettings,
            },
          },
        }
      }
      return {
        ok: true,
        status: 200,
        json: {
          output: {
            ok: false,
            status: 403,
            error: 'forbidden_method',
          },
        },
      }
    },
  }

  const bridge = bridgeModule.createBridge({
    http: { FetchAsync: async () => ({ ok: false, status: 0, error: 'offline', text: '' }) },
    server,
    options: { cockpitRpc: true },
    getDirectory: () => '/home/user/workspace-a',
  })

  const probe = await bridge.probeRpc()
  assert.equal(probe.ok, true)
  assert.equal(probe.source, 'rpc')
  assert.equal(probe.snapshot.schema, 'pantheon.cockpit.v1')
  assert.equal(bridge.info().rpcReady, true)
  assert.deepEqual(rpcCalls[0], [
    'pantheon.bridge',
    'snapshot',
    { full: false },
    { directory: '/home/user/workspace-a' },
  ])

  const readRes = await bridge.readSettings()
  assert.equal(readRes.ok, true)
  assert.equal(readRes.source, 'rpc')
  assert.deepEqual(readRes.data, sampleSettings)
  assert.deepEqual(readRes.json, sampleSettings)
  assert.deepEqual(rpcCalls[1], [
    'pantheon.bridge',
    'readSettings',
    {},
    { directory: '/home/user/workspace-a' },
  ])

  // applySettings must populate both result.json and result.data consistently with readSettings.
  const applyRes = await bridge.applySettings({ gates: { 'gate-context-pruner': false } })
  assert.equal(applyRes.ok, true)
  assert.equal(applyRes.source, 'rpc')
  assert.equal(applyRes.status, 200)
  assert.deepEqual(applyRes.json, updatedSettings)
  assert.deepEqual(applyRes.data, updatedSettings)
  assert.deepEqual(rpcCalls[2], [
    'pantheon.bridge',
    'applySettings',
    { gates: { 'gate-context-pruner': false } },
    { directory: '/home/user/workspace-a' },
  ])

  // Inner { ok: false, status, error } surfaces cleanly as failure.
  const innerFail = await bridge.applySettings({ gates: { 'bad-gate': false } })
  assert.equal(innerFail.ok, false)
  assert.equal(innerFail.status, 400)
  assert.equal(innerFail.code, 'rpc_failed')
  assert.match(innerFail.message, /HTTP 400: unknown_gate/)

  const manualResume = await bridge.controlMission('resume')
  assert.equal(manualResume.ok, false)
  assert.equal(manualResume.code, 'pending_batch_manual_recovery')
  assert.equal(manualResume.status, 409)

  // Inner 403 maps to forbidden.
  const forbidden = await bridge.postBoardMessage({ body: 'hi' })
  assert.equal(forbidden.ok, false)
  assert.equal(forbidden.status, 403)
  assert.equal(forbidden.code, 'forbidden')
  assert.match(forbidden.message, /HTTP 403: forbidden_method/)
})

test('applySettings also populates result.json for direct non-wrapped mock RPC responses', async () => {
  const server = {
    RpcAsync: async (_rpcId, method) => {
      if (method === 'snapshot') return { ok: true, status: 200, json: validSnapshot }
      return { ok: true, status: 200, json: sampleSettings }
    },
  }
  const bridge = bridgeModule.createBridge({
    http: null,
    server,
    options: { cockpitRpc: true },
  })
  assert.equal((await bridge.probeRpc()).ok, true)
  const applied = await bridge.applySettings({ gates: { 'gate-context-pruner': true } })
  assert.equal(applied.ok, true)
  assert.deepEqual(applied.json, sampleSettings)
  assert.deepEqual(applied.data, sampleSettings)
})

test('init.js forwards active directory from App.Route() or Workspace.Directory() to HTTP and RPC calls', async () => {
  const flush = async () => {
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve))
  }
  const httpCalls = []
  const rpcCalls = []
  const signal = () => ({
    Fire() {},
    Version: () => 0,
    Connect: () => ({ Disconnect() {} }),
  })
  let prefs = { tab: 'settings', locale: 'en', full: false }
  const services = {
    Store: { Value: () => ({ Get: () => prefs, Set: (next) => (prefs = next), Version: () => 0 }) },
    App: { Route: () => ({ directory: '/workspace/from-route' }) },
    Workspace: { Directory: () => '/workspace/from-ws' },
    Http: {
      FetchAsync: async (request) => {
        httpCalls.push(request)
        return {
          ok: true,
          status: 200,
          json: request.url.includes('/settings') ? sampleSettings : validSnapshot,
        }
      },
    },
    Server: {
      RpcAsync: async (...args) => {
        rpcCalls.push(args)
        return {
          ok: true,
          status: 200,
          json: {
            output: {
              ok: true,
              status: 200,
              json: args[1] === 'snapshot' ? validSnapshot : sampleSettings,
            },
          },
        }
      },
    },
  }
  const ctx = new Proxy(
    {
      id: 'pantheon',
      options: {},
      GetService: (name) => services[name] || null,
      CreateSignal: signal,
    },
    {
      get(target, key) {
        if (key in target || typeof key !== 'string' || !key.startsWith('Add')) return target[key]
        return () => ({ Withdraw() {}, Refresh() {} })
      },
    },
  )
  const ui = new Proxy(
    { each: (items, _k, _v, build) => items.map((item, i) => build(item, i)) },
    { get: (target, key) => target[key] ?? ((...args) => ({ type: key, args })) },
  )
  const previousTask = globalThis.task
  const previousLoad = Module._load
  globalThis.task = {
    spawn: (cb) => Promise.resolve().then(cb),
    delay: () => ({ cancel() {} }),
  }
  Module._load = function load(request, ...rest) {
    if (request === '@opencode/plugin') return { defineWindow: (setup) => setup }
    if (request === '@opencode/ui') return ui
    return previousLoad.call(this, request, ...rest)
  }
  try {
    const localReq = createRequire(import.meta.url)
    const initPath = localReq.resolve(join(guiDir, 'init.js'))
    delete localReq.cache[initPath]
    const setup = localReq(initPath)
    setup(ctx)
    await flush()
    assert.ok(
      rpcCalls.some((args) => args[1] === 'readSettings'),
      'initial settings use the registered RPC',
    )
    assert.equal(
      httpCalls.some((c) => c.url.includes('/settings')),
      false,
    )

    services.Server = null
    setup(ctx)
    await flush()
    assert.ok(
      httpCalls.some((c) => c.url.includes('directory=%2Fworkspace%2Ffrom-route')),
      'HTTP calls must include ?directory= from App.Route()',
    )
    assert.ok(
      rpcCalls.some((args) => args[3]?.directory === '/workspace/from-route'),
      'RPC calls must pass { directory } as 4th arg from App.Route()',
    )
  } finally {
    Module._load = previousLoad
    if (previousTask === undefined) delete globalThis.task
    else globalThis.task = previousTask
  }
})

test('renderPantheonSettingsSection surfaces settingsState.error even when !rpcReady && !data', () => {
  const realError = 'Pantheon cockpit endpoint http://127.0.0.1:4747 is unavailable (HTTP 500).'
  const baseState = {
    locale: 'en',
    tab: 'settings',
    settingsTab: 'gates',
    prefs: { tab: 'settings', locale: 'en', full: false },
    snapshotState: { status: 'ready', snapshot: validSnapshot, fetchedAt: 1 },
    artifacts: { status: 'ready', items: [] },
    bridge: { rpcReady: false, rpcEnabled: true, baseUrl: 'http://127.0.0.1:4747' },
    settingsDraft: {},
    actions: {},
  }

  const { ui: errUi, nodes: errNodes } = createUiMock()
  viewModule.renderSettings(errUi, viewMock, {
    ...baseState,
    settingsState: { status: 'unavailable', data: null, error: realError },
  })
  const errTexts = collectTexts(errNodes)
  assert.ok(
    errTexts.includes(realError),
    'real settingsState.error must be shown when !rpcReady && !data',
  )
  assert.equal(
    errTexts.some((t) => t.includes('Press Refresh settings')),
    false,
    'static unavailable prompt must not swallow settingsState.error',
  )

  // Without an error, the idle fallback prompt is shown.
  const { ui: idleUi, nodes: idleNodes } = createUiMock()
  viewModule.renderSettings(idleUi, viewMock, {
    ...baseState,
    settingsState: { status: 'idle', data: null, error: '' },
  })
  const idleTexts = collectTexts(idleNodes)
  assert.ok(idleTexts.some((t) => t.includes('Press Refresh settings')))

  // Read-only data with a subsequent refresh error displays both read-only note and error.
  const { ui: roUi, nodes: roNodes } = createUiMock()
  viewModule.renderSettings(roUi, viewMock, {
    ...baseState,
    settingsState: { status: 'ready', readOnly: true, data: sampleSettings, error: realError },
  })
  const roTexts = collectTexts(roNodes)
  assert.ok(roTexts.some((t) => t.includes('only lets this window read the settings')))
  assert.ok(roTexts.includes(realError))
})

test('Cockpit Settings tab hides Open cockpit panel button (showOpenButton: false) while Settings page shows it', () => {
  const state = {
    locale: 'en',
    tab: 'settings',
    settingsTab: 'gates',
    settingsState: { status: 'ready', data: sampleSettings, error: '' },
    settingsDraft: {},
    prefs: { tab: 'settings', locale: 'en', full: false },
    snapshotState: { status: 'ready', snapshot: validSnapshot, fetchedAt: 1 },
    artifacts: { status: 'ready', items: [] },
    bridge: { rpcReady: true, rpcEnabled: true, baseUrl: 'http://127.0.0.1:4747' },
    actions: {},
  }

  const { ui: cockpitUi, nodes: cockpitNodes } = createUiMock()
  viewModule.renderCockpit(cockpitUi, viewMock, state)
  assert.equal(
    collectButtons(cockpitNodes).includes('Open cockpit panel'),
    false,
    'Cockpit Settings tab must pass showOpenButton: false',
  )

  const { ui: pageUi, nodes: pageNodes } = createUiMock()
  viewModule.renderSettings(pageUi, viewMock, state)
  assert.equal(
    collectButtons(pageNodes).includes('Open cockpit panel'),
    true,
    'Standalone Settings page must show Open cockpit panel button',
  )
})
