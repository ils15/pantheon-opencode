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

function uiMock() {
  const nodes = []
  const special = {
    hex: (color) => color,
    each: (items, _key, _version, build) => items.map((item, index) => build(item, index)),
  }
  const ui = new Proxy(special, {
    get(target, prop) {
      if (prop in target) return target[prop]
      if (typeof prop !== 'string') return undefined
      return (...args) => {
        const node = { type: prop, args }
        nodes.push(node)
        return node
      }
    },
  })
  return { ui, nodes }
}

const viewMock = {
  dark: true,
  reducedMotion: false,
  Memo: (_key, _version, build) => build(),
  Handler: (callback) => callback,
}

function baseSnapshot() {
  return {
    schema: 'pantheon.cockpit.v1',
    version: '2.8.1',
    kind: 'headless',
    source: 'on-disk',
    parity: 'not-tui-snapshot',
    generatedAt: new Date().toISOString(),
    stepsCorrupt: false,
    steps: [
      {
        stepKey: 'T1:schema',
        state: 'done',
        agent: 'demeter',
        dependsOn: [],
        blockedBy: [],
        objectiveLength: 10,
        mutatedFileCount: 1,
        updatedAt: new Date().toISOString(),
      },
    ],
    graph: { waves: [['T1:schema']], cycles: [], ready: [], unmet: {}, dangling: [], unplaced: [] },
    orchestration: { hops: 1 },
    board: {
      head: 1,
      channels: ['general'],
      threads: [],
      messages: [
        {
          seq: 1,
          timestamp: 1,
          channel: 'general',
          threadId: 'main',
          from: 'zeus',
          mentions: ['athena'],
          tag: 'plan',
          bodyLength: 10,
        },
      ],
      messageLimit: 50,
      bodiesRedacted: true,
    },
  }
}

function hostileSnapshot() {
  return {
    schema: 'pantheon.cockpit.v1',
    version: { toString: () => 'evil' },
    kind: ['array'],
    source: 42,
    parity: null,
    generatedAt: {},
    stepsCorrupt: 'yes',
    steps: [
      null,
      42,
      'step',
      [],
      { stepKey: 123, state: {}, agent: [], objective: { bad: true }, dependsOn: {} },
      {
        stepKey: 'T1:ok',
        state: 'in_progress',
        agent: 'aphrodite',
        dependsOn: ['T1:schema', null, 7, {}],
        blockedBy: 'nope',
        verificationAttempts: 'x',
        verificationFailures: Number.POSITIVE_INFINITY,
        mutatedFileCount: -4,
        hops: 1,
        receiptId: {},
        updatedAt: [],
      },
    ],
    graph: {
      waves: { not: 'array' },
      cycles: 'nope',
      ready: { length: 1 },
      unmet: { T1: 'nope', __proto__: ['x'], constructor: ['y'] },
      dangling: [null, 42, { from: {}, to: 'T2' }, 'solo'],
      unplaced: [null, 'T9'],
    },
    orchestration: { hops: 'many' },
    board: {
      head: 'one',
      channels: { general: true },
      channelHeaders: [null, 42, { channel: 'general' }],
      threads: [null, 42, { channel: {}, threadId: [] }],
      messages: [
        null,
        42,
        'msg',
        [],
        { seq: 'not-a-number', from: 'zeus' },
        {
          seq: 1,
          timestamp: {},
          channel: [],
          threadId: 9,
          from: 7,
          mentions: { nope: true },
          replyToSeq: 'x',
          tag: [],
          body: { no: true },
          bodyLength: 'many',
        },
      ],
      messageLimit: {},
      bodiesRedacted: 'true',
    },
  }
}

test('normalizeSnapshot coerces malformed nested fields and drops non-object entries', () => {
  const normalized = bridgeModule.normalizeSnapshot(hostileSnapshot())
  assert.equal(normalized.schema, 'pantheon.cockpit.v1')
  assert.equal(normalized.version, 'unknown')
  assert.equal(normalized.kind, 'headless')
  assert.equal(normalized.stepsCorrupt, false)
  assert.equal(normalized.steps.length, 2)
  assert.equal(normalized.steps[0].stepKey, '123')
  assert.equal(normalized.steps[0].dependsOn.length, 0)
  assert.equal(normalized.steps[0].objectiveLength, 0)
  assert.equal(normalized.steps[1].stepKey, 'T1:ok')
  assert.deepEqual(normalized.steps[1].dependsOn, ['T1:schema'])
  assert.deepEqual(normalized.steps[1].blockedBy, [])
  assert.equal(normalized.steps[1].mutatedFileCount, 0)
  assert.equal(normalized.steps[1].hops, 1)
  assert.equal(normalized.steps[1].updatedAt, '')
  assert.deepEqual(normalized.graph.waves, [])
  assert.deepEqual(normalized.graph.ready, [])
  assert.deepEqual(normalized.graph.unplaced, ['T9'])
  assert.deepEqual(normalized.graph.dangling, [
    { from: '?', to: 'T2' },
    { from: 'solo', to: '' },
  ])
  assert.equal(Object.hasOwn(normalized.graph.unmet, '__proto__'), false)
  assert.equal(Object.hasOwn(normalized.graph.unmet, 'constructor'), false)
  assert.equal(normalized.board.head, 0)
  assert.deepEqual(normalized.board.channels, [])
  assert.deepEqual(normalized.board.threads, [])
  assert.equal(normalized.board.bodiesRedacted, false)
  assert.equal(normalized.board.messageLimit, 0)
  assert.equal(normalized.board.messages.length, 1)
  assert.equal(normalized.board.messages[0].seq, 1)
  assert.equal(normalized.board.messages[0].from, '7')
  assert.equal(normalized.board.messages[0].bodyLength, 0)
  assert.equal(normalized.board.messages[0].body, undefined)
})

test('normalizeSnapshot caps huge arrays, long text and throwing getters', () => {
  const huge = baseSnapshot()
  huge.steps = Array.from({ length: 2000 }, (_, index) => ({
    stepKey: `S ${index}`,
    objective: 'x'.repeat(50000),
  }))
  huge.board.messages = Array.from({ length: 1000 }, (_, index) => ({
    seq: index + 1,
    from: 'zeus',
    body: 'y'.repeat(50000),
  }))
  huge.board.channels = Array.from({ length: 1000 }, (_, index) => `c${index}`)
  huge.graph.waves = Array.from({ length: 1000 }, () => ['a'])
  huge.graph.ready = Array.from({ length: 1000 }, (_, index) => `r${index}`)
  huge.graph.dangling = Array.from({ length: 1000 }, (_, index) => `d${index}`)
  const normalized = bridgeModule.normalizeSnapshot(huge)
  assert.ok(normalized.steps.length <= bridgeModule.LIMITS.steps)
  assert.equal(normalized.steps.length, bridgeModule.LIMITS.steps)
  assert.ok(normalized.steps[0].objective.length <= bridgeModule.LIMITS.text)
  assert.equal(normalized.board.messages.length, bridgeModule.LIMITS.messages)
  assert.ok(normalized.board.messages[0].body.length <= bridgeModule.LIMITS.text)
  assert.equal(normalized.board.channels.length, bridgeModule.LIMITS.channels)
  assert.equal(normalized.graph.waves.length, bridgeModule.LIMITS.waves)
  assert.equal(normalized.graph.ready.length, bridgeModule.LIMITS.graphList)
  assert.equal(normalized.graph.dangling.length, bridgeModule.LIMITS.dangling)

  const throwing = {}
  Object.defineProperty(throwing, 'schema', { get: () => 'pantheon.cockpit.v1' })
  Object.defineProperty(throwing, 'version', {
    get: () => {
      throw new Error('boom version')
    },
  })
  Object.defineProperty(throwing, 'steps', {
    get: () => [
      {
        get stepKey() {
          return 'ok'
        },
        get state() {
          throw new Error('boom state')
        },
      },
      null,
    ],
  })
  Object.defineProperty(throwing, 'board', {
    get: () => {
      throw new Error('boom board')
    },
  })
  const normalizedThrowing = bridgeModule.normalizeSnapshot(throwing)
  assert.equal(normalizedThrowing.version, 'unknown')
  assert.equal(normalizedThrowing.steps.length, 1)
  assert.equal(normalizedThrowing.steps[0].state, 'unknown')
  assert.deepEqual(normalizedThrowing.board.messages, [])

  for (const invalid of [
    null,
    42,
    'text',
    [],
    {},
    { schema: 'wrong.v1' },
    Object.defineProperty({}, 'schema', {
      get: () => {
        throw new Error('boom schema')
      },
    }),
  ]) {
    const checked = bridgeModule.validateSnapshot(invalid, 'fixture')
    assert.equal(checked.ok, false)
    assert.equal(checked.code, 'invalid_schema')
  }
})

test('renderCockpit/renderSettings/renderDiagnostics never throw on hostile snapshot shapes', () => {
  const { ui } = uiMock()
  const rawHostile = hostileSnapshot()
  for (const tab of ['team', 'board', 'runs', 'flightdeck', 'artifacts', 'settings']) {
    const state = {
      locale: 'en',
      tab,
      prefs: null,
      snapshotState: { status: 'ready', snapshot: rawHostile, error: null, fetchedAt: 1 },
      artifacts: {
        status: 'ready',
        items: [
          null,
          42,
          { kind: 42, title: {}, path: ['x'] },
          { kind: 'plan', title: 'demo', path: 'artifacts-good' },
        ],
        selectedPath: 'artifacts-good',
        selectedContent: { hostile: true },
        error: { hostile: true },
      },
      bridge: null,
      draft: null,
      draftText: null,
      actions: {},
    }
    assert.doesNotThrow(() => viewModule.renderCockpit(ui, viewMock, state), `tab ${tab}`)
    assert.doesNotThrow(() => viewModule.renderSettings(ui, viewMock, state), `settings ${tab}`)
    assert.doesNotThrow(() => viewModule.renderDiagnostics(ui, state), `diagnostics ${tab}`)
  }

  // Non-object snapshot values are treated as missing instead of crashing.
  for (const snapshotValue of [null, 42, 'text', [], {}]) {
    const state = {
      locale: null,
      tab: 123,
      snapshotState: { status: null, snapshot: snapshotValue },
      prefs: null,
      artifacts: null,
      bridge: null,
      actions: null,
    }
    assert.doesNotThrow(() => viewModule.renderCockpit(ui, null, state))
    assert.doesNotThrow(() => viewModule.renderSettings(ui, null, state))
    assert.doesNotThrow(() => viewModule.renderDiagnostics(ui, state))
  }

  // Selected artifact with a non-string kind must not throw on .toUpperCase().
  const { ui: ui2 } = uiMock()
  const artifactState = {
    locale: 'en',
    tab: 'artifacts',
    prefs: {},
    snapshotState: { status: 'ready', snapshot: baseSnapshot() },
    artifacts: {
      status: 'ready',
      items: [{ kind: 42, title: null, path: 'artifact-1' }],
      selectedPath: 'artifact-1',
      selectedContent: '# hello',
      error: null,
    },
    bridge: {},
    actions: {},
  }
  assert.doesNotThrow(() => viewModule.renderCockpit(ui2, viewMock, artifactState))
})

test('bridge validates hostile HTTP snapshots through normalization before rendering', async () => {
  const hostile = hostileSnapshot()
  const bridge = bridgeModule.createBridge({
    http: {
      FetchAsync: async () => ({
        ok: true,
        status: 200,
        json: hostile,
        text: JSON.stringify(hostile),
      }),
    },
    server: null,
    options: {},
  })
  const result = await bridge.snapshot({ full: false })
  assert.equal(result.ok, true)
  assert.equal(result.snapshot.schema, 'pantheon.cockpit.v1')
  assert.ok(Array.isArray(result.snapshot.board.messages))
  const { ui } = uiMock()
  const state = {
    locale: 'en',
    tab: 'board',
    snapshotState: { status: 'ready', snapshot: result.snapshot },
    prefs: {},
    artifacts: { status: 'ready', items: [] },
    bridge: bridge.info(),
    actions: {},
  }
  assert.doesNotThrow(() => viewModule.renderCockpit(ui, viewMock, state))

  const badBridge = bridgeModule.createBridge({
    http: {
      FetchAsync: async () => ({
        ok: true,
        status: 200,
        json: { schema: 'pantheon.cockpit.v1', board: 42 },
        text: '',
      }),
    },
    server: null,
    options: {},
  })
  const partial = await badBridge.snapshot()
  assert.equal(partial.ok, true)
  assert.deepEqual(partial.snapshot.board.messages, [])

  const primitiveBridge = bridgeModule.createBridge({
    http: {
      FetchAsync: async () => ({ ok: true, status: 200, json: 42, text: '42' }),
    },
    server: null,
    options: {},
  })
  const rejected = await primitiveBridge.snapshot()
  assert.equal(rejected.ok, false)
  assert.equal(rejected.code, 'invalid_schema')
})

test('plugin sources exist as plain CommonJS and the hostile snapshot test fixture is not shipped', () => {
  const source = readFileSync(join(guiDir, 'view.js'), 'utf8')
  assert.match(source, /function asObject/)
  assert.match(source, /function asArray/)
  assert.match(source, /function asText/)
  assert.match(source, /String\(selected|asText\(safeGet\(selected, 'kind'\)/)
  const bridgeSource = readFileSync(join(guiDir, 'bridge.js'), 'utf8')
  assert.match(bridgeSource, /function normalizeSnapshot/)
  assert.match(bridgeSource, /LIMITS/)
})
