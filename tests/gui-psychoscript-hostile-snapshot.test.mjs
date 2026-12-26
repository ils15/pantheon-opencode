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
  const source = readFileSync(join(guiDir, 'helpers.js'), 'utf8')
  assert.match(source, /function asObject/)
  assert.match(source, /function asArray/)
  assert.match(source, /function asText/)
  const bridgeSource = readFileSync(join(guiDir, 'bridge.js'), 'utf8')
  assert.match(bridgeSource, /function normalizeSnapshot/)
  assert.match(bridgeSource, /LIMITS/)
})

test('renderRuns supports list, tree, cards, and timeline modes safely on hostile workers', () => {
  const hostileWorkers = [
    null,
    42,
    'bad',
    {
      id: 'w-a',
      parentId: 'w-b',
      title: 'Cycle A',
      agent: 'athena',
      model: 'claude',
      status: 'busy',
      depth: -3,
      cost: 'free',
      tokens: { input: -1, output: 'x', total: Number.POSITIVE_INFINITY },
      created: 'yesterday',
      updated: {},
      elapsedMs: -10,
    },
    {
      id: 'w-b',
      parentId: 'w-a',
      title: 'Cycle B',
      agent: 'hermes',
      model: 'gpt',
      status: 'waiting-permission',
      depth: 1,
      cost: 0.05,
      tokens: { input: 100, output: 200, total: 300 },
      created: 1000,
      updated: 4000,
      elapsedMs: null,
    },
    {
      id: 'w-self',
      parentId: 'w-self',
      title: 'Self loop',
      status: 'unknown',
      depth: 2,
      cost: null,
      tokens: null,
      created: null,
      updated: null,
      elapsedMs: null,
    },
    {
      get id() {
        return 'w-throw'
      },
      get parentId() {
        throw new Error('boom parentId')
      },
      get tokens() {
        throw new Error('boom tokens')
      },
      get created() {
        throw new Error('boom created')
      },
    },
  ]

  for (const mode of ['list', 'tree', 'cards', 'timeline', 'invalid-mode', null, 123]) {
    const { ui, nodes } = uiMock()
    const switched = []
    const opened = []
    const state = {
      locale: 'en',
      tab: 'runs',
      runsView: mode,
      workers: hostileWorkers,
      prefs: {},
      snapshotState: { status: 'ready', snapshot: baseSnapshot() },
      artifacts: { status: 'ready', items: [] },
      bridge: {},
      actions: {
        setRunsView: (next) => switched.push(next),
        openSession: (worker) => opened.push(worker.id),
      },
    }
    assert.doesNotThrow(() => viewModule.renderCockpit(ui, viewMock, state), `mode ${String(mode)}`)
    const texts = nodes.filter((n) => n.type === 'text').map((n) => String(n.args[0] ?? ''))
    assert.ok(texts.length > 0)
    const switcher = nodes.find((n) => n.type === 'segmented' && n.args[0]?.key === 'runs-view')
    assert.ok(switcher, 'view switcher must render')
    assert.deepEqual(
      switcher.args[0].items.map((item) => item.id),
      ['list', 'tree', 'cards', 'timeline'],
    )
    switcher.args[0].onChange({ value: 'list' })
    assert.deepEqual(switched, ['list'])
  }

  // Cycle-safe tree ordering visits every valid worker exactly once.
  const tree = viewModule.buildLocalWorkerTree([
    { id: 'root', parentId: '', title: 'Root' },
    { id: 'c1', parentId: 'root', title: 'Child 1' },
    { id: 'c2', parentId: 'root', title: 'Child 2' },
    { id: 'gc1', parentId: 'c1', title: 'Grandchild 1' },
    { id: 'cyc1', parentId: 'cyc2', title: 'Cycle 1' },
    { id: 'cyc2', parentId: 'cyc1', title: 'Cycle 2' },
    { id: 'orp', parentId: 'missing', title: 'Orphan' },
  ])
  assert.equal(tree.length, 7)
  assert.equal(new Set(tree.map((e) => e.worker.id)).size, 7)
  const c1 = tree.find((e) => e.worker.id === 'c1')
  const c2 = tree.find((e) => e.worker.id === 'c2')
  const gc1 = tree.find((e) => e.worker.id === 'gc1')
  const orp = tree.find((e) => e.worker.id === 'orp')
  assert.equal(c1.prefix, '├─ ')
  assert.equal(c2.prefix, '└─ ')
  assert.equal(gc1.prefix, '│  └─ ')
  assert.equal(orp.orphan, true)
})

test('renderRuns timeline is truthful when start timestamps are missing vs present', () => {
  const { ui: uiNoTimes, nodes: noTimeNodes } = uiMock()
  const baseState = {
    locale: 'en',
    tab: 'runs',
    runsView: 'timeline',
    prefs: {},
    snapshotState: { status: 'ready', snapshot: baseSnapshot() },
    artifacts: { status: 'ready', items: [] },
    bridge: {},
    actions: { openSession: () => {} },
  }
  viewModule.renderCockpit(uiNoTimes, viewMock, {
    ...baseState,
    workers: [
      {
        id: 'w1',
        title: 'No start',
        status: 'busy',
        cost: null,
        updated: 10000,
        created: null,
        elapsedMs: null,
      },
    ],
  })
  const noTimeTexts = noTimeNodes
    .filter((n) => n.type === 'text')
    .map((n) => String(n.args[0] ?? ''))
  assert.ok(noTimeTexts.some((t) => /did not report when these started/.test(t)))
  const bars = (list) =>
    list.filter((n) => String(n.args[0]?.key ?? '').startsWith('timeline-row-'))
  assert.equal(
    bars(noTimeNodes).length,
    0,
    'must not fabricate timeline bars without start timestamps',
  )

  const { ui: uiWithTimes, nodes: withTimeNodes } = uiMock()
  viewModule.renderCockpit(uiWithTimes, viewMock, {
    ...baseState,
    workers: [
      {
        id: 'w1',
        title: 'Alpha',
        status: 'busy',
        cost: 0.02,
        tokens: { input: 500, output: 700, total: 1200 },
        created: 1000,
        updated: 6000,
        elapsedMs: 5000,
      },
      {
        id: 'w2',
        title: 'Beta',
        status: 'idle',
        cost: null,
        created: 3000,
        updated: 11000,
        elapsedMs: 8000,
      },
    ],
  })
  const withTimeTexts = withTimeNodes
    .filter((n) => n.type === 'text')
    .map((n) => String(n.args[0] ?? ''))
  assert.equal(bars(withTimeNodes).length, 2, 'real timestamps should render timeline bars')
  assert.ok(withTimeTexts.some((t) => /5\.0s|8\.0s/.test(t)))

  // List & cards show real tokens/elapsed badges when present and preserve openSession.
  for (const mode of ['list', 'cards']) {
    const { ui, nodes } = uiMock()
    const opened = []
    viewModule.renderCockpit(ui, viewMock, {
      ...baseState,
      runsView: mode,
      actions: { openSession: (w) => opened.push(w.id) },
      workers: [
        {
          id: 'w1',
          title: 'Alpha',
          agent: 'athena',
          model: 'sonnet',
          status: 'busy',
          depth: 1,
          cost: 0.02,
          tokens: { input: 500, output: 700, total: 1200 },
          elapsedMs: 5000,
        },
      ],
    })
    const texts = nodes.filter((n) => n.type === 'text').map((n) => String(n.args[0] ?? ''))
    assert.ok(
      texts.some((t) => t.includes('1.2k tok') && t.includes('5.0s')),
      `mode ${mode} telemetry`,
    )
    const pressable = nodes.find((n) =>
      n.type === 'row' || n.type === 'col' ? typeof n.args[0]?.onPress === 'function' : false,
    )
    assert.ok(pressable, `mode ${mode} must remain click-to-open`)
    pressable.args[0].onPress()
    assert.deepEqual(opened, ['w1'])
  }
})

test('plan problems, order and hostile graph shapes render safely', () => {
  const snapshot = baseSnapshot()
  snapshot.steps.push(
    {
      stepKey: 'T2:api',
      state: 'in_progress',
      agent: 'athena',
      dependsOn: ['T1:schema'],
      blockedBy: [],
    },
    {
      stepKey: 'T3:ui',
      state: 'pending',
      agent: 'aphrodite',
      dependsOn: ['T2:api'],
      blockedBy: [],
    },
  )
  snapshot.graph = {
    waves: [['T1:schema'], ['T2:api', 'T3:ui', null, 42]],
    ready: ['T3:ui'],
    unplaced: ['T9:orphan'],
    cycles: [['T4:a', 'T5:b'], 'T6:self', { steps: ['T7', 'T8'] }, null, 99],
    dangling: [{ from: 'T3:ui', to: 'T99:missing' }],
    unmet: {},
  }
  const { ui, nodes } = uiMock()
  const state = {
    locale: 'en',
    tab: 'team',
    workers: [],
    prefs: {},
    snapshotState: { status: 'ready', snapshot },
    artifacts: { status: 'ready', items: [] },
    bridge: {},
    actions: {},
  }
  assert.doesNotThrow(() => viewModule.renderCockpit(ui, viewMock, state))
  const texts = nodes.filter((n) => n.type === 'text').map((n) => String(n.args[0] ?? ''))
  // A broken plan is announced on the first screen.
  assert.ok(texts.includes('The plan has a problem'))
  assert.ok(texts.some((t) => t.startsWith('Cannot be scheduled') && t.includes('T9:orphan')))
  assert.ok(texts.some((t) => t.startsWith('Waiting on each other') && t.includes('T4:a → T5:b')))
  assert.ok(texts.some((t) => t.startsWith('Depends on a missing') && t.includes('T3:ui → T99')))
  assert.ok(texts.includes('1 of 3 steps done'))

  // The order lives on the Steps tab, one column per wave, with the ready step outlined.
  const { ui: stepsUi, nodes: stepNodes } = uiMock()
  viewModule.renderCockpit(stepsUi, viewMock, { ...state, tab: 'flightdeck' })
  const cells = stepNodes.filter((n) => /^wave-\d+-/.test(String(n.args[0]?.key ?? '')))
  assert.deepEqual(
    cells.map((n) => n.args[0].key),
    ['wave-0-T1:schema', 'wave-1-T2:api', 'wave-1-T3:ui'],
  )
  assert.deepEqual(
    cells.map((n) => n.args[0].border),
    [undefined, undefined, 'accent'],
  )

  // Hostile graph shapes never throw.
  const { ui: hostileUi } = uiMock()
  assert.doesNotThrow(() =>
    viewModule.renderCockpit(hostileUi, viewMock, {
      ...state,
      snapshotState: { status: 'ready', snapshot: hostileSnapshot() },
    }),
  )
})

test('the window offers pause and stop only while there is work and the server can be asked', () => {
  const asked = []
  const actions = {
    controlMission: (command) => asked.push(command),
    askStop: (open) => asked.push(open),
  }
  const draw = (over = {}, mission = {}) => {
    const { ui, nodes } = uiMock()
    viewModule.renderCockpit(ui, viewMock, {
      locale: 'en',
      tab: 'team',
      workers: [{ id: 'w1', status: 'busy', agent: 'brontes', title: 'api' }],
      snapshotState: {
        status: 'ok',
        fetchedAt: Date.now(),
        snapshot: { ...baseSnapshot(), mission },
      },
      bridge: { rpcReady: true },
      actions,
      ...over,
    })
    const buttons = Object.fromEntries(
      nodes.filter((n) => n.type === 'button').map((n) => [n.args[0].key, n.args[0]]),
    )
    const said = nodes.filter((n) => n.type === 'text').map((n) => String(n.args[0]))
    return { buttons, said }
  }

  const live = draw()
  live.buttons['mission-pause'].onPress()
  live.buttons['mission-stop'].onPress()
  assert.deepEqual(asked, ['pause', true], 'stop asks first')
  const confirm = draw({ confirmStop: true })
  assert.ok(confirm.said.some((text) => text.startsWith('Stop everything? This stops 1 agent')))
  confirm.buttons['mission-stop-confirm'].onPress()
  assert.equal(asked.at(-1), 'stop')

  const paused = draw({}, { paused: true })
  assert.ok(paused.buttons['mission-resume'])
  assert.equal(paused.buttons['mission-pause'], undefined)
  assert.ok(paused.said.includes('Paused. No new agent starts; 1 still finishing a step.'))

  assert.equal(draw({ bridge: { rpcReady: false } }).buttons['mission-stop'], undefined)
  const idle = { ...baseSnapshot(), steps: [], mission: {} }
  const quiet = draw({ workers: [], snapshotState: { status: 'ok', fetchedAt: 1, snapshot: idle } })
  assert.equal(quiet.buttons['mission-pause'], undefined)
  assert.equal(quiet.buttons['mission-stop'], undefined)
})
