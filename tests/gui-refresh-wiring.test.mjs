import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const guiDir = fileURLToPath(new URL('../src/plugins/tui/gui/', import.meta.url))
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

/** Smallest window host that lets a test fire events, timers and slow HTTP answers by hand. */
async function withWindow(run, { full = false } = {}) {
  const timers = []
  const requests = []
  const handlers = {}
  const added = {}
  const signal = (name) => ({
    Fire() {},
    Version: () => 0,
    Connect(callback) {
      handlers[name] = callback
      return { Disconnect() {} }
    },
  })
  let prefs = { tab: 'flightdeck', locale: 'en', full }
  const host = { sessions: [], timers, requests, handlers, added }
  const services = {
    Store: { Value: () => ({ Get: () => prefs, Set: (next) => (prefs = next), Version: () => 0 }) },
    Sessions: {
      Routed: () => ({ id: 'top', serverId: 'local' }),
      Get: (id) => (id === 'top' ? { id: 'top', serverId: 'local' } : null),
      List: () => host.sessions,
      Changed: signal('session'),
    },
    Http: {
      FetchAsync: (...args) =>
        new Promise((resolve) => {
          const [request] = args
          assert.equal(args.length, 1, 'Psychoscript Http.FetchAsync takes one request object')
          assert.equal(typeof request, 'object')
          assert.equal(typeof request?.url, 'string')
          requests.push({
            url: request.url,
            request,
            answer: (body) =>
              resolve({ ok: true, status: 200, text: JSON.stringify(body), json: body }),
          })
        }),
    },
  }
  const ctx = new Proxy(
    {
      id: 'pantheon',
      options: {},
      GetService: (name) => services[name] || null,
      CreateSignal: () => signal('own'),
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
  const ui = new Proxy(
    { each: (items, _key, _version, build) => items.map((item, i) => build(item, i)) },
    { get: (target, key) => target[key] ?? ((...args) => ({ type: key, args })) },
  )
  const previousTask = globalThis.task
  const previousLoad = Module._load
  globalThis.task = {
    spawn: (callback) => Promise.resolve().then(callback),
    delay: (seconds, callback) => timers.push({ seconds, callback }),
  }
  Module._load = function load(request, ...rest) {
    if (request === '@opencode/plugin') return { defineWindow: (setup) => setup }
    if (request === '@opencode/ui') return ui
    return previousLoad.call(this, request, ...rest)
  }
  try {
    const req = createRequire(import.meta.url)
    delete req.cache[req.resolve(join(guiDir, 'init.js'))]
    req(join(guiDir, 'init.js'))(ctx)
    await flush()
    await run(host)
  } finally {
    Module._load = previousLoad
    if (previousTask === undefined) delete globalThis.task
    else globalThis.task = previousTask
  }
}

const snapshot = (extra = {}) => ({
  schema: 'pantheon.cockpit.v1',
  steps: [],
  messages: [],
  ...extra,
})
const view = { Memo: (_key, _version, build) => build(), Handler: (callback) => callback }
const panel = (host) => JSON.stringify(host.added.AddPanel[0].render(view, { sessionId: 'top' }))
const find = (node, wanted) => {
  if (!node || typeof node !== 'object') return null
  if (wanted(node)) return node
  for (const value of Object.values(node)) {
    const found = find(value, wanted)
    if (found) return found
  }
  return null
}

const snapshotRequests = (host) =>
  host.requests.filter((entry) => /\/snapshot(?:\?|$)/.test(entry.url))
const settingsRequests = (host) =>
  host.requests.filter((entry) => /\/settings(?:\?|$)/.test(entry.url))

test('a burst of session events queues one refresh, and the refresh reads the endpoint', async () => {
  await withWindow(async (host) => {
    assert.equal(snapshotRequests(host).length, 1)
    assert.equal(settingsRequests(host).length, 1)
    snapshotRequests(host)[0].answer(snapshot())
    await flush()
    const queued = () => host.timers.filter((timer) => timer.seconds === 5)
    for (const status of ['busy', 'idle', 'busy']) {
      host.sessions = [{ id: 'child', parentId: 'top', serverId: 'local', status }]
      host.handlers.session(host.sessions[0])
    }
    assert.equal(queued().length, 1)
    queued()[0].callback()
    await flush()
    assert.equal(snapshotRequests(host).length, 2)
  })
})

test('the poll reads again only while something is in progress', async () => {
  await withWindow(async (host) => {
    snapshotRequests(host)[0].answer(snapshot())
    await flush()
    const poll = async () => {
      host.timers
        .filter((timer) => timer.seconds === 20)
        .at(-1)
        .callback()
      await flush()
    }
    await poll()
    assert.equal(snapshotRequests(host).length, 1, 'idle project')
    host.sessions = [{ id: 'child', parentId: 'top', serverId: 'local', status: 'busy' }]
    await poll()
    assert.equal(snapshotRequests(host).length, 2, 'busy subagent')
  })
})

test('turning the full snapshot off discards an unredacted read that was already running', async () => {
  await withWindow(
    async (host) => {
      assert.match(snapshotRequests(host)[0].url, /full=1/)
      const tree = host.added.AddSettingsPage[0].render(view, {})
      const toggle = find(tree, (node) => node.type === 'switch' && node.args[0].checked === true)
      assert.ok(toggle, 'full snapshot switch missing')
      toggle.args[0].onChange({ checked: false })
      snapshotRequests(host)[0].answer(
        snapshot({
          full: true,
          steps: [{ stepKey: 'secret-step', state: 'done', objective: 'private text' }],
        }),
      )
      await flush()
      assert.doesNotMatch(panel(host), /secret-step|private text/)
      assert.equal(snapshotRequests(host).length, 2, 'a redacted read must follow')
      assert.doesNotMatch(snapshotRequests(host)[1].url, /full=1/)
    },
    { full: true },
  )
})
