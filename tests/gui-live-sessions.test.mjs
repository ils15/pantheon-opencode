import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const guiDir = fileURLToPath(new URL('../src/plugins/tui/gui/', import.meta.url))
const {
  buildWorkerTree,
  collectWorkers,
  isWaiting,
  workersVersion,
} = require('../src/plugins/tui/gui/sessions.js')
const view = require('../src/plugins/tui/gui/view.js')

const ALL = [
  { id: 'root', serverId: 'local', title: 'Main', busy: false },
  { id: 'a', serverId: 'local', parentId: 'root', title: 'Research', busy: true, cost: 0.5 },
  { id: 'b', serverId: 'local', parentId: 'a', title: 'Nested', status: 'waiting-question' },
  { id: 'c', serverId: 'local', parentId: 'root', title: 'Silent', cost: 0 },
  { id: 'other', serverId: 'local', parentId: 'elsewhere', title: 'Another project', busy: true },
]
const service = (list = ALL) => ({
  Get: (id) => ALL.find((session) => session.id === id) ?? null,
  List: () => list,
  Routed: () => ALL[0],
})

test('subagent list follows the parent chain, puts who waits first and invents no state', () => {
  const workers = collectWorkers(service(), 'root')
  assert.deepEqual(
    workers.map((worker) => [worker.id, worker.status, worker.depth, worker.cost]),
    [
      ['b', 'waiting-question', 2, null],
      ['a', 'busy', 1, 0.5],
      ['c', 'unknown', 1, null],
    ],
  )
  assert.deepEqual(
    workers.filter(isWaiting).map((worker) => worker.id),
    ['b'],
  )
  // Same list from inside a subagent's own tab.
  assert.deepEqual(collectWorkers(service(), 'b'), workers)
})

test('children missing from Sessions.List are found when the host announced them', () => {
  assert.deepEqual(collectWorkers(service([ALL[0]]), 'root'), [])
  const found = collectWorkers(service([ALL[0]]), 'root', new Set(['a', 'gone']))
  assert.deepEqual(
    found.map((worker) => worker.id),
    ['a'],
  )
})

test('a parent cycle or a throwing service ends in an empty or finite list', () => {
  const loop = [
    { id: 'x', parentId: 'y' },
    { id: 'y', parentId: 'x' },
  ]
  const cyclic = { Get: (id) => loop.find((s) => s.id === id), List: () => loop }
  assert.ok(collectWorkers(cyclic, 'x').length <= 1)
  const broken = {
    Get() {
      throw new Error('gone')
    },
  }
  assert.deepEqual(collectWorkers(broken, 'x'), [])
})

test('version ignores streaming noise and changes with the state', () => {
  const [first] = collectWorkers(service(), 'root')
  assert.equal(workersVersion([first]), workersVersion([{ ...first, updated: 999 }]))
  assert.notEqual(workersVersion([first]), workersVersion([{ ...first, status: 'idle' }]))
  assert.notEqual(workersVersion([first]), workersVersion([{ ...first, parentId: 'other-parent' }]))
  assert.notEqual(
    workersVersion([first]),
    workersVersion([{ ...first, tokens: { input: 10, output: 5, total: 15 } }]),
  )
  assert.notEqual(workersVersion([first]), workersVersion([{ ...first, elapsedMs: 1200 }]))
})

test('toWorker preserves parentId and reads only real finite telemetry fields', () => {
  const sessions = [
    { id: 'root', serverId: 'local', title: 'Main', busy: false },
    {
      id: 'from-usage',
      serverId: 'local',
      parentId: 'root',
      status: 'busy',
      created: 1000,
      updated: 2200,
      usage: { input: 300, output: 120, reasoning: 40, cacheRead: 10, cacheWrite: 5 },
    },
    {
      id: 'from-created',
      serverId: 'local',
      parentId: 'root',
      status: 'busy',
      created: 1000,
      updated: 2500,
      tokens: { input: 120, output: 80 },
    },
    {
      id: 'from-time',
      serverId: 'local',
      parentId: 'root',
      status: 'idle',
      time: { created: 5000 },
      updated: 6200,
      durationMs: 900,
      tokens: { input: 10, output: 20, total: 35 },
    },
    {
      id: 'from-createdAt',
      serverId: 'local',
      parentId: 'root',
      status: 'idle',
      createdAt: 3000,
      updated: 2000, // skewed clock: elapsedMs must stay null
      tokens: { total: 42 },
    },
    {
      id: 'from-startedAt',
      serverId: 'local',
      parentId: 'root',
      status: 'idle',
      startedAt: 4000,
      elapsedMs: 0,
      tokens: { input: 10, output: 'bad' }, // malformed count -> null
    },
    {
      id: 'malformed',
      serverId: 'local',
      parentId: 'root',
      status: 'unknown',
      created: -5,
      createdAt: Number.NaN,
      startedAt: '2026-01-01',
      time: { created: 0 },
      durationMs: -1,
      elapsedMs: Number.POSITIVE_INFINITY,
      tokens: { input: -1, output: 5 },
    },
    {
      id: 'absent',
      serverId: 'local',
      parentId: 'root',
      status: 'unknown',
    },
  ]
  const byId = new Map(
    collectWorkers(
      {
        Get: (id) => sessions.find((s) => s.id === id) ?? null,
        List: () => sessions,
        Routed: () => sessions[0],
      },
      'root',
    ).map((w) => [w.id, w]),
  )

  assert.equal(byId.get('from-usage').parentId, 'root')
  assert.equal(byId.get('from-usage').created, 1000)
  assert.equal(byId.get('from-usage').elapsedMs, 1200)
  assert.deepEqual(byId.get('from-usage').tokens, { input: 300, output: 120, total: 420 })

  assert.equal(byId.get('from-created').parentId, 'root')
  assert.equal(byId.get('from-created').created, 1000)
  assert.equal(byId.get('from-created').elapsedMs, 1500)
  assert.deepEqual(byId.get('from-created').tokens, { input: 120, output: 80, total: 200 })

  assert.equal(byId.get('from-time').created, 5000)
  assert.equal(byId.get('from-time').elapsedMs, 900)
  assert.deepEqual(byId.get('from-time').tokens, { input: 10, output: 20, total: 35 })

  assert.equal(byId.get('from-createdAt').created, 3000)
  assert.equal(byId.get('from-createdAt').elapsedMs, null)
  assert.deepEqual(byId.get('from-createdAt').tokens, { input: 0, output: 0, total: 42 })

  assert.equal(byId.get('from-startedAt').created, 4000)
  assert.equal(byId.get('from-startedAt').elapsedMs, 0)
  assert.equal(byId.get('from-startedAt').tokens, null)

  assert.equal(byId.get('malformed').created, null)
  assert.equal(byId.get('malformed').elapsedMs, null)
  assert.equal(byId.get('malformed').tokens, null)

  assert.equal(byId.get('absent').created, null)
  assert.equal(byId.get('absent').elapsedMs, null)
  assert.equal(byId.get('absent').tokens, null)
})

test('buildWorkerTree orders nested trees, promotes orphans and guards cycles', () => {
  assert.deepEqual(buildWorkerTree(null), [])
  assert.deepEqual(buildWorkerTree([]), [])

  const nested = [
    { id: 'c1', parentId: 'p1', status: 'busy' },
    { id: 'p1', parentId: 'root', status: 'busy' },
    { id: 'c2', parentId: 'p1', status: 'idle' },
    { id: 'gc1', parentId: 'c1', status: 'idle' },
    { id: 'orphan', parentId: 'missing', status: 'unknown' },
  ]
  const tree = buildWorkerTree(nested)
  assert.deepEqual(
    tree.map((entry) => [entry.worker.id, entry.depth, entry.orphan, entry.prefix]),
    [
      ['p1', 0, true, ''],
      ['c1', 1, false, '├─ '],
      ['gc1', 2, false, '│  └─ '],
      ['c2', 1, false, '└─ '],
      ['orphan', 0, true, ''],
    ],
  )

  const cycle = [
    { id: 'a', parentId: 'b', status: 'busy' },
    { id: 'b', parentId: 'a', status: 'busy' },
    { id: 'self', parentId: 'self', status: 'idle' },
  ]
  const cycleTree = buildWorkerTree(cycle)
  assert.deepEqual(
    cycleTree.map((entry) => entry.worker.id),
    ['self', 'a', 'b'],
  )
  assert.equal(cycleTree.length, 3)
})

test('init.js exposes runsView defaulting to tree and switches valid modes', async () => {
  let fireCount = 0
  let capturedState = null
  const added = {}
  const signal = () => ({
    Fire() {
      fireCount += 1
    },
    Version: () => fireCount,
    Connect: () => ({ Disconnect() {} }),
  })
  const prefs = { tab: 'runs', locale: 'en', full: false }
  const ctx = new Proxy(
    {
      id: 'pantheon',
      options: {},
      GetService: (name) =>
        name === 'Store'
          ? { Value: () => ({ Get: () => prefs, Set: () => {}, Version: () => 0 }) }
          : null,
      CreateSignal: signal,
    },
    {
      get(target, key) {
        if (key in target || typeof key !== 'string' || !key.startsWith('Add')) return target[key]
        return (spec) => {
          added[key] = added[key] || []
          added[key].push(spec)
          return { Withdraw() {}, Refresh() {} }
        }
      },
    },
  )
  const previousLoad = Module._load
  const req = createRequire(import.meta.url)
  const viewPath = req.resolve(join(guiDir, 'view.js'))
  const initPath = req.resolve(join(guiDir, 'init.js'))
  const realView = req(viewPath)
  Module._load = function load(request, ...rest) {
    if (request === '@opencode/plugin') return { defineWindow: (setup) => setup }
    if (request === '@opencode/ui') {
      return new Proxy(
        {},
        {
          get:
            (_t, key) =>
            (...args) => ({ type: key, args }),
        },
      )
    }
    if (request === './view') {
      return {
        ...realView,
        renderCockpit: (_ui, _v, state) => {
          capturedState = state
          return { type: 'cockpit', runsView: state.runsView }
        },
      }
    }
    return previousLoad.call(this, request, ...rest)
  }
  try {
    delete req.cache[initPath]
    req(initPath)(ctx)
    const memoView = { Memo: (_key, _version, build) => build(), Handler: (cb) => cb }
    const render = () => added.AddPanel[0].render(memoView, { sessionId: '' })

    render()
    assert.equal(capturedState.runsView, 'tree')

    const beforeInvalid = fireCount
    capturedState.actions.setRunsView('invalid-mode')
    capturedState.actions.setRunsView(42)
    assert.equal(fireCount, beforeInvalid)
    render()
    assert.equal(capturedState.runsView, 'tree')

    for (const mode of ['list', 'cards', 'timeline', 'tree']) {
      const before = fireCount
      capturedState.actions.setRunsView(mode)
      assert.ok(fireCount > before, `expected signal fire for ${mode}`)
      render()
      assert.equal(capturedState.runsView, mode)
    }
  } finally {
    Module._load = previousLoad
  }
})

test('step counters report rolled back work instead of folding it into "other"', () => {
  const counts = view.countSteps([{ state: 'rolled_back' }, { state: 'done' }, { state: 'odd' }])
  assert.equal(counts.rolledBack, 1)
  assert.equal(counts.other, 1)
  assert.notEqual(view.glyphForState('pending'), '?')
})
