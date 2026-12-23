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

function positiveFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function nonNegativeFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function createdOf(session) {
  const time = read(session, 'time')
  const candidates = [
    read(session, 'created'),
    read(session, 'createdAt'),
    read(session, 'startedAt'),
    read(time, 'created'),
  ]
  for (const value of candidates) {
    const parsed = positiveFinite(value)
    if (parsed !== null) return parsed
  }
  return null
}

function tokensOf(session) {
  const rawTokens = read(session, 'tokens')
  const rawUsage = read(session, 'usage')
  const raw =
    rawUsage && typeof rawUsage === 'object' && !Array.isArray(rawUsage) ? rawUsage : rawTokens
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const input = nonNegativeFinite(read(raw, 'input'))
  const output = nonNegativeFinite(read(raw, 'output'))
  const explicitTotal = nonNegativeFinite(read(raw, 'total'))
  if (input !== null && output !== null) {
    return {
      input,
      output,
      total: explicitTotal !== null ? explicitTotal : input + output,
    }
  }
  if (explicitTotal !== null) {
    return {
      input: input ?? 0,
      output: output ?? 0,
      total: explicitTotal,
    }
  }
  return null
}

function elapsedMsOf(session, created, updated) {
  const direct =
    nonNegativeFinite(read(session, 'durationMs')) ?? nonNegativeFinite(read(session, 'elapsedMs'))
  if (direct !== null) return direct
  if (created !== null && updated !== null && updated >= created) {
    return updated - created
  }
  return null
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
  const updatedRaw = read(session, 'updated')
  const updated = typeof updatedRaw === 'number' && Number.isFinite(updatedRaw) ? updatedRaw : null
  const created = createdOf(session)
  const tokens = tokensOf(session)
  const elapsedMs = elapsedMsOf(session, created, updated)
  return {
    id: text(read(session, 'id')),
    parentId: text(read(session, 'parentId')),
    server: text(read(session, 'serverId')),
    title: text(read(session, 'title')),
    agent: text(read(session, 'agent')),
    model: text(read(session, 'modelId')),
    status: statusOf(session),
    // 0 can be a free model or a price the host does not know, so it is not shown as "$0".
    cost: typeof cost === 'number' && Number.isFinite(cost) && cost > 0 ? cost : null,
    updated,
    created,
    tokens,
    elapsedMs,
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

/**
 * Cycle-safe ordered tree entries for a flat worker list.
 * Orphans (workers whose parentId is missing from `workers`) and pure cycles
 * are promoted cleanly to top-level entries so every worker appears once.
 */
function buildWorkerTree(workers) {
  const list = Array.isArray(workers) ? workers : []
  const byId = new Map()
  for (const worker of list) {
    if (!worker || typeof worker !== 'object') continue
    const id = text(read(worker, 'id'))
    if (!id || byId.has(id)) continue
    byId.set(id, worker)
  }

  const childrenByParent = new Map()
  const roots = []
  for (const [id, worker] of byId.entries()) {
    const parentId = text(read(worker, 'parentId'))
    if (parentId && parentId !== id && byId.has(parentId)) {
      if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, [])
      childrenByParent.get(parentId).push(id)
    } else {
      roots.push({ id, orphan: Boolean(parentId) })
    }
  }

  const ordered = []
  const visited = new Set()

  function walk(id, depth, ancestorContinues, isLast, orphan) {
    if (visited.has(id)) return
    visited.add(id)
    const worker = byId.get(id)
    const rawChildren = childrenByParent.get(id) || []
    const unvisitedChildren = rawChildren.filter((childId) => !visited.has(childId))
    let prefix = ''
    if (depth > 0) {
      for (const hasNext of ancestorContinues) {
        prefix += hasNext ? '│  ' : '   '
      }
      prefix += isLast ? '└─ ' : '├─ '
    }
    ordered.push({
      worker,
      depth,
      isLast,
      hasChildren: unvisitedChildren.length > 0,
      orphan,
      prefix,
    })
    const nextAncestors = depth > 0 ? [...ancestorContinues, !isLast] : []
    for (let index = 0; index < unvisitedChildren.length; index += 1) {
      const childId = unvisitedChildren[index]
      if (visited.has(childId)) continue
      walk(childId, depth + 1, nextAncestors, index === unvisitedChildren.length - 1, false)
    }
  }

  for (let index = 0; index < roots.length; index += 1) {
    const root = roots[index]
    walk(root.id, 0, [], index === roots.length - 1, root.orphan)
  }

  // Pure cycles have no external root; pick remaining unvisited nodes in input order.
  for (const id of byId.keys()) {
    if (visited.has(id)) continue
    const worker = byId.get(id)
    walk(id, 0, [], true, Boolean(text(read(worker, 'parentId'))))
  }

  return ordered
}

/** Changes only when something the list draws changes, not on every streamed token. */
function workersVersion(workers) {
  return (Array.isArray(workers) ? workers : [])
    .map(
      (w) =>
        `${w.id}|${w.parentId ?? ''}|${w.status}|${w.title}|${w.agent}|${w.model}|${w.cost ?? ''}|${w.tokens?.total ?? ''}|${w.elapsedMs ?? ''}`,
    )
    .join(';')
}

module.exports = { buildWorkerTree, collectWorkers, isWaiting, workersVersion }
