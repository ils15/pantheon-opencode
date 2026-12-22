'use strict'

/**
 * Subagent list for the Desktop Cockpit, read from the host `Sessions` service.
 *
 * Everything here is what the host reports about sessions this window knows.
 * A session the host never announced is absent, not "idle", and a session with
 * no status is `unknown`: neither is ever upgraded to running or done.
 */

const MAX_WORKERS = 60
const MAX_DEPTH = 6
const STATUS_ORDER = Object.freeze([
  'waiting-permission',
  'waiting-question',
  'error',
  'busy',
  'unknown',
  'idle',
])

function read(target, key) {
  try {
    return target && typeof target === 'object' ? target[key] : undefined
  } catch {
    return undefined
  }
}

function call(target, key, args) {
  try {
    return typeof target?.[key] === 'function' ? target[key](...args) : undefined
  } catch {
    return undefined
  }
}

function text(value, limit = 200) {
  return typeof value === 'string' ? value.slice(0, limit) : ''
}

function statusOf(session) {
  const status = read(session, 'status')
  if (STATUS_ORDER.includes(status)) return status
  const busy = read(session, 'busy')
  if (busy === true) return 'busy'
  return busy === false ? 'idle' : 'unknown'
}

function toWorker(session, depth) {
  const cost = read(session, 'cost')
  const updated = read(session, 'updated')
  return {
    id: text(read(session, 'id')),
    server: text(read(session, 'serverId')),
    title: text(read(session, 'title')),
    agent: text(read(session, 'agent')),
    model: text(read(session, 'modelId')),
    status: statusOf(session),
    // 0 can be a free model or a price the host does not know, so it is not shown as "$0".
    cost: typeof cost === 'number' && Number.isFinite(cost) && cost > 0 ? cost : null,
    updated: typeof updated === 'number' && Number.isFinite(updated) ? updated : null,
    depth,
  }
}

/** Walk up to the top session, so the list is the same from any subagent's tab. */
function rootOf(sessions, start) {
  let current = start
  const seen = new Set()
  while (current && !seen.has(read(current, 'id'))) {
    seen.add(read(current, 'id'))
    const parentId = text(read(current, 'parentId'))
    const parent = parentId ? call(sessions, 'Get', [parentId, read(current, 'serverId')]) : null
    if (!parent) return current
    current = parent
  }
  return start
}

/** Descendants of the shown session's top session; those waiting for the user come first. */
function collectWorkers(sessions, sessionId, seenIds) {
  const start = sessionId ? call(sessions, 'Get', [sessionId]) : call(sessions, 'Routed', [])
  if (!start) return []
  const root = rootOf(sessions, start)
  const server = read(root, 'serverId')
  const listed = call(sessions, 'List', [server ? { server } : {}])
  const byId = new Map()
  for (const session of Array.isArray(listed) ? listed : []) {
    const id = text(read(session, 'id'))
    if (id) byId.set(id, session)
  }
  for (const id of seenIds || []) {
    if (byId.has(id)) continue
    const session = call(sessions, 'Get', [id, server])
    if (session) byId.set(id, session)
  }
  const children = new Map()
  for (const session of byId.values()) {
    const parentId = text(read(session, 'parentId'))
    if (!parentId) continue
    if (!children.has(parentId)) children.set(parentId, [])
    children.get(parentId).push(session)
  }
  const workers = []
  const visited = new Set([text(read(root, 'id'))])
  let level = [text(read(root, 'id'))]
  for (let depth = 1; depth <= MAX_DEPTH && level.length > 0; depth += 1) {
    const next = []
    for (const parentId of level) {
      for (const session of children.get(parentId) || []) {
        const id = text(read(session, 'id'))
        if (visited.has(id)) continue
        visited.add(id)
        next.push(id)
        workers.push(toWorker(session, depth))
      }
    }
    level = next
  }
  workers.sort(
    (a, b) =>
      STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
      (b.updated || 0) - (a.updated || 0),
  )
  return workers.slice(0, MAX_WORKERS)
}

function isWaiting(worker) {
  return worker.status === 'waiting-permission' || worker.status === 'waiting-question'
}

/** Changes only when something the list draws changes, not on every streamed token. */
function workersVersion(workers) {
  return workers
    .map((w) => `${w.id}|${w.status}|${w.title}|${w.agent}|${w.model}|${w.cost ?? ''}`)
    .join(';')
}

module.exports = { collectWorkers, isWaiting, workersVersion }
