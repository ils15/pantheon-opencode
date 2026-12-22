import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { collectWorkers, isWaiting, workersVersion } = require('../src/plugins/tui/gui/sessions.js')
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
})

test('step counters report rolled back work instead of folding it into "other"', () => {
  const counts = view.countSteps([{ state: 'rolled_back' }, { state: 'done' }, { state: 'odd' }])
  assert.equal(counts.rolledBack, 1)
  assert.equal(counts.other, 1)
  assert.notEqual(view.glyphForState('pending'), '?')
})
