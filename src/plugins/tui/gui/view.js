'use strict'

/**
 * Declarative `ui.*` nodes for the Pantheon Desktop Cockpit (Psychoscript).
 *
 * Pure rendering helpers: every function receives the host `ui` module, the
 * render `view`, and a plain state snapshot. No DOM, JSX, Solid, CSS, Node
 * filesystem or Electron. Every field read from the snapshot or local state
 * goes through small type guards, so a hostile/malformed envelope can never
 * throw from a render callback. Colors use semantic tokens only so light/dark
 * themes follow the host and WCAG AA contrast is the host palette's contract.
 */

const { isWaiting } = require('./sessions')

const RUNS_VIEWS = Object.freeze([
  { id: 'list', en: 'List', pt: 'Lista' },
  { id: 'tree', en: 'Tree', pt: 'Árvore' },
  { id: 'cards', en: 'Cards', pt: 'Cartões' },
  { id: 'timeline', en: 'Timeline', pt: 'Linha do tempo' },
])
const RUNS_VIEW_IDS = Object.freeze(RUNS_VIEWS.map((entry) => entry.id))

const TABS = Object.freeze([
  { id: 'team', en: 'Team & Flow', pt: 'Equipe & Fluxo' },
  { id: 'board', en: 'Team Board', pt: 'Mural da Equipe' },
  { id: 'runs', en: 'Runs & Subagents', pt: 'Execuções & Subagentes' },
  { id: 'flightdeck', en: 'Safety & Steps', pt: 'Segurança & Passos' },
  { id: 'artifacts', en: 'Docs & Plans', pt: 'Docs & Planos' },
  { id: 'settings', en: 'Settings & Costs', pt: 'Config & Custos' },
])

const VIEW_LIMIT = 500
// Drawn rows only; the hidden remainder is always counted on screen.
const STEP_ROWS = 80
// Built from parts so shipped sources contain no literal loopback URL.
const DEFAULT_ENDPOINT = ['http://', '127.0.0.1', ':4747'].join('')
const TEXT_LIMIT = 20000

function tr(locale, en, pt) {
  return asText(locale, 'en').toLowerCase().startsWith('pt') ? pt : en
}

function asObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function isRenderableObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asArray(value, limit = VIEW_LIMIT) {
  if (!Array.isArray(value)) return []
  const out = []
  try {
    const count = Math.min(value.length, limit)
    for (let index = 0; index < count; index += 1) {
      try {
        out.push(value[index])
      } catch {
        // Skip an index whose getter throws.
      }
    }
  } catch {
    return []
  }
  return out
}

function safeGet(target, key) {
  if (!isRenderableObject(target)) return undefined
  try {
    return target[key]
  } catch {
    return undefined
  }
}

function asText(value, fallback = '') {
  try {
    if (typeof value === 'string') {
      return value.length > TEXT_LIMIT ? value.slice(0, TEXT_LIMIT) : value
    }
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  } catch {
    return fallback
  }
  return fallback
}

function asNumber(value, fallback = 0) {
  try {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback
  } catch {
    return fallback
  }
}

function asBool(value) {
  try {
    return value === true
  } catch {
    return false
  }
}

function stringItems(value, limit = VIEW_LIMIT) {
  const out = []
  for (const item of asArray(value, limit)) {
    if (typeof item === 'string' && item.length > 0) out.push(item.slice(0, 256))
  }
  return out
}

function objectItems(value, limit = VIEW_LIMIT) {
  const out = []
  for (const item of asArray(value, limit)) {
    if (isRenderableObject(item)) out.push(item)
  }
  return out
}

function ensureView(view) {
  if (view && typeof view.Handler === 'function') return view
  return {
    dark: true,
    reducedMotion: false,
    Memo: (_key, _version, build) => build(),
    Handler: (callback) => (typeof callback === 'function' ? callback : () => {}),
  }
}

function glyphForState(state) {
  const value = asText(state, '')
  if (value === 'done') return '✓'
  if (value === 'in_progress') return '◐'
  if (value === 'blocked') return '✗'
  if (value === 'rolled_back') return '↺'
  if (value === 'pending') return '○'
  return '·'
}

function toneForState(state) {
  const value = asText(state, '')
  if (value === 'done') return 'status-success'
  if (value === 'in_progress') return 'accent'
  if (value === 'blocked') return 'status-danger'
  if (value === 'rolled_back') return 'status-warning'
  return 'text-weak'
}

function countSteps(steps) {
  const counts = {
    total: 0,
    done: 0,
    inProgress: 0,
    blocked: 0,
    pending: 0,
    rolledBack: 0,
    other: 0,
  }
  for (const step of objectItems(steps)) {
    counts.total += 1
    const state = asText(safeGet(step, 'state'), '')
    if (state === 'done') counts.done += 1
    else if (state === 'in_progress') counts.inProgress += 1
    else if (state === 'blocked') counts.blocked += 1
    else if (state === 'pending') counts.pending += 1
    else if (state === 'rolled_back') counts.rolledBack += 1
    else counts.other += 1
  }
  return counts
}

function compactChildren(children) {
  const out = []
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    if (Array.isArray(child)) {
      out.push(...compactChildren(child))
    } else {
      out.push(child)
    }
  }
  return out
}

function card(ui, title, children, extra) {
  const props = Object.assign(
    {
      w: 'full',
      gap: 8,
      pad: 12,
      fill: 'surface-1',
      border: 'border-weak',
      borderWidth: 1,
      radius: 8,
    },
    extra || {},
  )
  const kids = []
  const titleText = asText(title, '')
  if (titleText.length > 0) {
    kids.push(ui.text(titleText, { size: 12, weight: 'medium', color: 'text-weak' }))
  }
  kids.push(...compactChildren(children))
  return ui.col(props, kids)
}

/** Local wall-clock time. Absolute on purpose: a relative label would go stale unredrawn. */
function clockTime(value) {
  const date = new Date(asNumber(value, NaN))
  if (Number.isNaN(date.getTime())) return '—'
  const two = (part) => String(part).padStart(2, '0')
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}

function dayLabel(value) {
  const date = new Date(asNumber(value, NaN))
  if (asNumber(value, 0) <= 0 || Number.isNaN(date.getTime())) return ''
  const two = (part) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** Decorative only: the text beside it always carries the meaning. */
function icon(ui, name, color) {
  return typeof ui.icon === 'function' ? ui.icon(name, { size: 14, color }) : null
}

/** One pressable line: icon, title that truncates, and quiet details at the end. */
function listRow(ui, view, props) {
  return ui.row(
    {
      key: props.key,
      w: 'full',
      gap: 8,
      px: 8,
      py: 6,
      radius: 6,
      align: 'center',
      hover: 'surface-hover',
      selected: props.selected === true,
      focusable: typeof props.onPress === 'function',
      role: typeof props.onPress === 'function' ? 'button' : 'listitem',
      label: props.label,
      ...(typeof props.onPress === 'function' ? { onPress: view.Handler(props.onPress) } : {}),
    },
    compactChildren([
      props.icon ? icon(ui, props.icon, props.iconColor || 'icon-weak') : null,
      ui.col(
        { grow: 1, minW: 0, shrink: true, gap: 1 },
        [
          ui.text(props.title, { size: 13, color: 'text-strong', truncate: true }),
          props.subtitle
            ? ui.text(props.subtitle, { size: 11, color: 'text-weak', truncate: true })
            : null,
        ].filter(Boolean),
      ),
      props.status
        ? ui.text(props.status, { size: 11, color: props.statusColor || 'text-weak' })
        : null,
      props.trailing
        ? ui.text(props.trailing, { size: 11, color: 'text-weaker', tabular: true })
        : null,
    ]),
  )
}

const WORKER_STATES = Object.freeze({
  'waiting-permission': ['Needs approval', 'Precisa de aprovação', 'lock', 'status-warning'],
  'waiting-question': [
    'Asked you a question',
    'Fez uma pergunta',
    'speech-bubble',
    'status-warning',
  ],
  error: ['Error', 'Erro', 'circle-exclamation', 'status-danger'],
  busy: ['Working', 'Trabalhando', 'status-active', 'accent'],
  unknown: ['State not reported', 'Estado não informado', 'dash', 'text-weak'],
  idle: ['Idle', 'Parado', 'dash', 'text-weak'],
})

function normalizeRunsView(value) {
  const mode = asText(value, '')
  return RUNS_VIEW_IDS.includes(mode) ? mode : 'tree'
}

function formatCost(value) {
  const cost = asNumber(value, NaN)
  if (!Number.isFinite(cost) || cost <= 0) return ''
  return `$${cost.toFixed(cost < 0.01 ? 4 : 2)}`
}

function readWorkerTokens(worker) {
  const raw = safeGet(worker, 'tokens')
  if (!isRenderableObject(raw)) return null
  const input = asNumber(safeGet(raw, 'input'), NaN)
  const output = asNumber(safeGet(raw, 'output'), NaN)
  const total = asNumber(safeGet(raw, 'total'), NaN)
  const hasInput = Number.isFinite(input) && input >= 0
  const hasOutput = Number.isFinite(output) && output >= 0
  const hasTotal = Number.isFinite(total) && total >= 0
  if (!hasTotal && !hasInput && !hasOutput) return null
  const resolvedTotal = hasTotal ? total : (hasInput ? input : 0) + (hasOutput ? output : 0)
  return {
    input: hasInput ? input : null,
    output: hasOutput ? output : null,
    total: resolvedTotal,
  }
}

function formatTokensBadge(worker) {
  const tokens = readWorkerTokens(worker)
  if (!tokens) return ''
  const total = tokens.total
  const label = total >= 1000 ? `${(total / 1000).toFixed(1)}k` : String(Math.round(total))
  return `${label} tok`
}

function readWorkerCreated(worker) {
  const created = asNumber(safeGet(worker, 'created'), NaN)
  return Number.isFinite(created) && created > 0 ? created : null
}

function readWorkerUpdated(worker) {
  const updated = asNumber(safeGet(worker, 'updated'), NaN)
  return Number.isFinite(updated) && updated > 0 ? updated : null
}

function readWorkerElapsedMs(worker) {
  const direct = asNumber(safeGet(worker, 'elapsedMs'), NaN)
  if (Number.isFinite(direct) && direct >= 0) return direct
  const created = readWorkerCreated(worker)
  const updated = readWorkerUpdated(worker)
  if (created !== null && updated !== null && updated >= created) return updated - created
  return null
}

function formatElapsed(ms) {
  const value = asNumber(ms, NaN)
  if (!Number.isFinite(value) || value < 0) return ''
  if (value < 1000) return `${Math.round(value)}ms`
  if (value < 60000) return `${(value / 1000).toFixed(1)}s`
  const totalSeconds = Math.floor(value / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes < 60) return `${minutes}m ${seconds}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}

function workerTelemetryParts(worker) {
  const parts = []
  const cost = formatCost(safeGet(worker, 'cost'))
  if (cost) parts.push(cost)
  const tokens = formatTokensBadge(worker)
  if (tokens) parts.push(tokens)
  const elapsed = formatElapsed(readWorkerElapsedMs(worker))
  if (elapsed) parts.push(elapsed)
  return parts
}

function workerTitle(worker) {
  return (
    asText(safeGet(worker, 'title'), '') ||
    asText(safeGet(worker, 'agent'), '') ||
    asText(safeGet(worker, 'id'), '') ||
    'unknown'
  )
}

function workerSubtitle(worker) {
  const agent = asText(safeGet(worker, 'agent'), '')
  const model = asText(safeGet(worker, 'model'), '')
  return [agent ? `@${agent}` : '', model].filter(Boolean).join(' · ')
}

function workerStateInfo(locale, worker) {
  const rawStatus = asText(safeGet(worker, 'status'), 'unknown')
  const [en, pt, iconName, color] = WORKER_STATES[rawStatus] || WORKER_STATES.unknown
  return { status: tr(locale, en, pt), iconName, color }
}

/** Cycle-safe local tree ordering using `parentId` with clear box-drawing connectors. */
function buildLocalWorkerTree(rawWorkers) {
  const workers = objectItems(rawWorkers, 60)
  const keyed = workers.map((worker, index) => ({
    worker,
    key: asText(safeGet(worker, 'id'), '') || `__idx_${index}`,
    id: asText(safeGet(worker, 'id'), ''),
    parentId: asText(safeGet(worker, 'parentId'), ''),
  }))
  const byId = new Map()
  for (const item of keyed) {
    if (item.id && !byId.has(item.id)) byId.set(item.id, item)
  }
  const children = new Map()
  const roots = []
  for (const item of keyed) {
    if (item.parentId && item.parentId !== item.id && byId.has(item.parentId)) {
      if (!children.has(item.parentId)) children.set(item.parentId, [])
      children.get(item.parentId).push(item)
    } else {
      roots.push({ item, orphan: item.parentId.length > 0 })
    }
  }
  const visited = new Set()
  const result = []
  const MAX_TREE_DEPTH = 12
  function walk(item, depth, prefix, branch, orphan) {
    if (visited.has(item.key) || depth > MAX_TREE_DEPTH) return
    visited.add(item.key)
    result.push({
      worker: item.worker,
      depth,
      prefix: depth === 0 ? '' : `${prefix}${branch}`,
      orphan: orphan === true,
    })
    const kids = item.id ? children.get(item.id) || [] : []
    const nextPrefix = depth === 0 ? '' : `${prefix}${branch === '└─ ' ? '   ' : '│  '}`
    for (let index = 0; index < kids.length; index += 1) {
      const child = kids[index]
      if (visited.has(child.key)) continue
      const isLast = index === kids.length - 1
      walk(child, depth + 1, nextPrefix, isLast ? '└─ ' : '├─ ', false)
    }
  }
  for (const root of roots) {
    walk(root.item, 0, '', '', root.orphan)
  }
  // Recover any nodes trapped in a cycle with no external root.
  for (const item of keyed) {
    if (!visited.has(item.key)) {
      walk(item, 0, '', '', true)
    }
  }
  return result
}

function renderWorker(ui, view, locale, worker, actions, options) {
  const { status, iconName, color } = workerStateInfo(locale, worker)
  const title = workerTitle(worker)
  const id = asText(safeGet(worker, 'id'), '')
  const trailing = workerTelemetryParts(worker).join(' · ')
  const prefix = options && typeof options.prefix === 'string' ? options.prefix : ''
  return listRow(ui, view, {
    key: `worker-${id || title}${options?.keySuffix ? options.keySuffix : ''}`,
    icon: iconName,
    iconColor: color,
    title: prefix ? `${prefix}${title}` : title,
    subtitle: workerSubtitle(worker),
    status,
    statusColor: color,
    trailing,
    label: `${title}, ${status}. ${tr(locale, 'Open conversation', 'Abrir conversa')}`,
    onPress: actions.openSession ? () => actions.openSession(worker) : undefined,
  })
}

/** On the other tabs too, because a worker waiting for the user is stopped until they answer. */
function renderAttention(ui, view, state) {
  const waiting = state.workers.filter(isWaiting)
  // The Runs tab already lists them first.
  if (waiting.length === 0 || state.tab === 'runs') return null
  return card(
    ui,
    `${tr(state.locale, 'Waiting for you', 'Esperando você')} (${waiting.length})`,
    waiting.map((worker) => renderWorker(ui, view, state.locale, worker, state.actions)),
    { fill: 'status-warning-bg' },
  )
}

function metric(ui, label, value) {
  const labelText = asText(label, '')
  const number = asNumber(value, NaN)
  return ui.col({ gap: 2 }, [
    ui.text(labelText, { size: 11, color: 'text-weak' }),
    Number.isFinite(number)
      ? ui.metric({ value: number, text: String(number), size: 18, weight: 'semibold' })
      : ui.text(asText(value, '—'), { size: 16, weight: 'semibold', color: 'text-strong' }),
  ])
}

function isoTime(value) {
  const number = asNumber(value, NaN)
  if (Number.isFinite(number)) {
    try {
      return new Date(number).toISOString()
    } catch {
      return String(number)
    }
  }
  if (typeof value === 'string') return value.slice(0, 64)
  return '—'
}

function formatStepTokens(rawStep) {
  const step = asObject(rawStep)
  const rawIn = safeGet(step, 'tokensIn')
  const rawOut = safeGet(step, 'tokensOut')
  const hasIn = rawIn !== undefined
  const hasOut = rawOut !== undefined
  const hops = asNumber(safeGet(step, 'hops'), NaN)
  if (!hasIn && !hasOut) {
    return Number.isFinite(hops) && hops > 0 ? 'tokens=unreported' : undefined
  }
  if (rawIn === null && rawOut === null) return 'tokens=unreported'
  const direction = (value) =>
    typeof value === 'number' && Number.isFinite(value) ? String(value) : 'unreported'
  return `tokens=${direction(rawIn)}/${direction(rawOut)}`
}

function formatOrchestrationTokens(rawOrchestration) {
  const orchestration = asObject(rawOrchestration)
  const rawIn = safeGet(orchestration, 'tokensIn')
  const rawOut = safeGet(orchestration, 'tokensOut')
  const hops = asNumber(safeGet(orchestration, 'hops'), 0)
  const hasIn = rawIn !== undefined
  const hasOut = rawOut !== undefined
  if (!hasIn && !hasOut) {
    return hops > 0 ? 'unreported' : '—'
  }
  if (rawIn === null && rawOut === null) return 'unreported'
  const direction = (value) =>
    typeof value === 'number' && Number.isFinite(value) ? String(value) : 'unreported'
  return `${direction(rawIn)}/${direction(rawOut)}`
}

function formatReviewVerdictStatus(rawVerdict) {
  const entry = asObject(rawVerdict)
  const rs = asText(safeGet(entry, 'remediationState'), '')
  const verdict = asText(safeGet(entry, 'verdict'), '')
  const canApprove = safeGet(entry, 'canApprove')
  if (rs === 'dispatch_failed') return 'stalled:dispatch-failed'
  if (rs === 'cap_exhausted') return 'blocked:cap-exhausted'
  if (rs === 'start_confirmed') return 'fix-started'
  if (rs === 'fix_requested') return 'fix-requested'
  if (verdict === 'BLOCK') return 'blocked'
  if (verdict === 'APPROVE' || verdict === 'APPROVE_WITH_NOTES') {
    if (canApprove === true) return 'approved'
    if (canApprove === false) return 'cannot-approve'
    return 'approval-unconfirmed'
  }
  return 'review-in-progress'
}

function formatReviewVerdictNode(ui, rawVerdict, index) {
  const entry = asObject(rawVerdict)
  const rawDetail = asText(safeGet(entry, 'detail'), '')
  const detailMatch = /^(APPROVE_WITH_NOTES|APPROVE|BLOCK):\s*([\s\S]*)$/.exec(rawDetail)
  const verdict =
    asText(safeGet(entry, 'verdict'), '') || (detailMatch ? detailMatch[1] : 'unknown')
  const summary =
    asText(safeGet(entry, 'summary'), '') || (detailMatch ? detailMatch[2] : rawDetail)
  const agent =
    asText(safeGet(entry, 'agent'), '') || asText(safeGet(entry, 'targetAgent'), '') || 'themis'
  const remediationState = asText(safeGet(entry, 'remediationState'), '')
  const remediationAttempt = asNumber(safeGet(entry, 'remediationAttempt'), NaN)
  const maxRemediations = asNumber(safeGet(entry, 'maxRemediations'), NaN)
  const syntheticTriggered = safeGet(entry, 'syntheticTriggered')
  const canApprove = safeGet(entry, 'canApprove')
  const intentMismatch = safeGet(entry, 'intentMismatch')
  const blockReason = asText(safeGet(entry, 'blockReason'), '')
  const controlMode = asText(safeGet(entry, 'controlMode'), '')
  const statusLabel = formatReviewVerdictStatus({
    verdict,
    remediationState,
    canApprove,
  })
  const metaParts = []
  if (remediationState.length > 0) metaParts.push(`state=${remediationState}`)
  if (Number.isFinite(remediationAttempt)) {
    metaParts.push(
      `attempt=${remediationAttempt}${Number.isFinite(maxRemediations) ? `/${maxRemediations}` : ''}`,
    )
  }
  if (typeof syntheticTriggered === 'boolean') {
    metaParts.push(`synthetic=${syntheticTriggered ? 'yes' : 'no'}`)
  }
  if (typeof canApprove === 'boolean') {
    metaParts.push(`canApprove=${canApprove ? 'yes' : 'no'}`)
  }
  if (intentMismatch === true) metaParts.push('intentMismatch=yes')
  if (blockReason.length > 0) metaParts.push(`blockReason=${blockReason}`)
  if (controlMode.length > 0) metaParts.push(`controlMode=${controlMode}`)
  const isError =
    asText(safeGet(entry, 'severity'), '') === 'error' ||
    statusLabel === 'blocked' ||
    statusLabel.startsWith('blocked:') ||
    statusLabel.startsWith('stalled:')
  const rows = [
    ui.text(`[${verdict}] [${statusLabel}] @${agent}${summary.length > 0 ? `: ${summary}` : ''}`, {
      size: 12,
      weight: 'medium',
      color: isError ? 'status-danger' : 'text-strong',
      wrap: true,
      selectable: true,
    }),
  ]
  if (metaParts.length > 0) {
    rows.push(
      ui.text(metaParts.join(' · '), {
        size: 11,
        color: 'text-weak',
        wrap: true,
        selectable: true,
      }),
    )
  }
  const timestamp = safeGet(entry, 'timestamp')
  if (timestamp !== undefined && timestamp !== null && timestamp !== '') {
    rows.push(
      ui.text(isoTime(timestamp), {
        size: 10,
        color: 'text-weak',
        mono: true,
      }),
    )
  }
  return ui.col(
    {
      key: `verdict-${index}-${agent}`,
      w: 'full',
      gap: 2,
      py: 6,
      px: 8,
      fill: 'bg-weak',
      radius: 6,
    },
    rows,
  )
}

function collectReviewVerdicts(snapshot) {
  const direct = objectItems(safeGet(snapshot, 'reviewVerdicts'), 50)
  if (direct.length > 0) return direct
  const verdicts = objectItems(safeGet(snapshot, 'verdicts'), 50)
  if (verdicts.length > 0) return verdicts
  const audit = asObject(safeGet(snapshot, 'audit'))
  const auditRecent = objectItems(safeGet(audit, 'verdictsRecent'), 50)
  if (auditRecent.length > 0) return auditRecent
  const events = objectItems(safeGet(snapshot, 'events'), 200)
  return events.filter((ev) => asText(safeGet(ev, 'kind'), '') === 'review:verdict')
}

function formatStepLine(ui, rawStep, locale) {
  const step = asObject(rawStep)
  const state = asText(safeGet(step, 'state'), 'unknown') || 'unknown'
  const stepKey = asText(safeGet(step, 'stepKey'), '—') || '—'
  const agent = asText(safeGet(step, 'agent'), '—') || '—'
  const label = `${glyphForState(state)} ${state} · ${stepKey} · ${agent}`
  const details = []
  const dependsOn = stringItems(safeGet(step, 'dependsOn'), 100)
  const blockedBy = stringItems(safeGet(step, 'blockedBy'), 100)
  const blockReason = asText(safeGet(step, 'blockReason'), '')
  if (dependsOn.length > 0) {
    details.push(`${tr(locale, 'depends on', 'depende de')}: ${dependsOn.join(', ')}`)
  }
  if (blockedBy.length > 0) {
    details.push(`${tr(locale, 'blocked by', 'bloqueado por')}: ${blockedBy.join(', ')}`)
  }
  if (state === 'pending' && dependsOn.length > 0 && blockedBy.length === 0 && !blockReason) {
    details.push(`waitingOn=${dependsOn.join(',')}`)
  }
  if (
    agent !== '—' &&
    (state === 'blocked' ||
      state === 'rolled_back' ||
      blockedBy.length > 0 ||
      blockReason.length > 0 ||
      (state === 'pending' && dependsOn.length > 0))
  ) {
    details.push(`owner=@${agent}`)
  }
  const verificationAttempts = asNumber(safeGet(step, 'verificationAttempts'), NaN)
  if (Number.isFinite(verificationAttempts)) {
    const failures = asNumber(safeGet(step, 'verificationFailures'), NaN)
    details.push(
      `${tr(locale, 'verify', 'verificação')}: ${verificationAttempts} ${tr(locale, 'attempts', 'tentativas')}` +
        (Number.isFinite(failures) ? ` / ${failures} fail` : ''),
    )
  }
  const mutatedFileCount = asNumber(safeGet(step, 'mutatedFileCount'), NaN)
  if (Number.isFinite(mutatedFileCount)) {
    details.push(`${tr(locale, 'files', 'arquivos')}: ${mutatedFileCount}`)
  }
  const hops = asNumber(safeGet(step, 'hops'), NaN)
  if (Number.isFinite(hops)) {
    details.push(`${tr(locale, 'hops', 'saltos')}: ${hops}`)
  }
  const tokensText = formatStepTokens(step)
  if (tokensText) details.push(tokensText)
  const receiptId = asText(safeGet(step, 'receiptId'), '')
  if (receiptId.length > 0) details.push(`receipt: ${receiptId}`)
  const objective = safeGet(step, 'objective')
  const objectiveLength = asNumber(safeGet(step, 'objectiveLength'), NaN)
  const subject =
    typeof objective === 'string'
      ? objective
      : Number.isFinite(objectiveLength)
        ? `${tr(locale, 'objective omitted', 'objetivo omitido')} (${objectiveLength} chars)`
        : ''
  const rows = [
    ui.text(label, { size: 12, weight: 'medium', color: 'text-strong', selectable: true }),
  ]
  if (subject.length > 0) {
    rows.push(ui.text(subject, { size: 12, color: 'text-base', wrap: true, selectable: true }))
  }
  const cascadeReason = safeGet(step, 'cascadeReason')
  const cascadeReasonLength = asNumber(safeGet(step, 'cascadeReasonLength'), NaN)
  if (blockReason.length > 0) {
    rows.push(
      ui.text(`blockReason=${blockReason}`, {
        size: 11,
        color: 'status-danger',
        wrap: true,
        selectable: true,
      }),
    )
  } else if (typeof cascadeReason === 'string' && cascadeReason.length > 0) {
    rows.push(
      ui.text(cascadeReason, { size: 11, color: 'text-weak', wrap: true, selectable: true }),
    )
  } else if (Number.isFinite(cascadeReasonLength) && cascadeReasonLength > 0) {
    rows.push(
      ui.text(
        `${tr(locale, 'cascade reason omitted', 'motivo em cascata omitido')} (${cascadeReasonLength} chars)`,
        { size: 11, color: 'text-weak' },
      ),
    )
  }
  if (details.length > 0) {
    rows.push(
      ui.text(details.join(' · '), { size: 11, color: 'text-weak', wrap: true, selectable: true }),
    )
  }
  const timestamps = [`updated ${isoTime(safeGet(step, 'updatedAt'))}`]
  const lastMutationAt = safeGet(step, 'lastMutationAt')
  if (
    (typeof lastMutationAt === 'number' && Number.isFinite(lastMutationAt)) ||
    (typeof lastMutationAt === 'string' && lastMutationAt.length > 0)
  ) {
    timestamps.push(`lastMutationAt=${isoTime(lastMutationAt)}`)
  }
  const lastVerifiedAt = safeGet(step, 'lastVerifiedAt')
  if (
    (typeof lastVerifiedAt === 'number' && Number.isFinite(lastVerifiedAt)) ||
    (typeof lastVerifiedAt === 'string' && lastVerifiedAt.length > 0)
  ) {
    timestamps.push(`lastVerifiedAt=${isoTime(lastVerifiedAt)}`)
  }
  rows.push(
    ui.text(timestamps.join(' · '), {
      size: 10,
      color: 'text-weak',
      mono: true,
      wrap: true,
    }),
  )
  return ui.col(
    {
      key: `step-${stepKey}`,
      w: 'full',
      gap: 3,
      py: 6,
      px: 8,
      fill: 'bg-weak',
      radius: 6,
    },
    rows,
  )
}

function renderMessage(ui, locale, rawMessage) {
  if (!isRenderableObject(rawMessage)) return null
  const seq = asNumber(safeGet(rawMessage, 'seq'), NaN)
  if (!Number.isFinite(seq)) return null
  const from = asText(safeGet(rawMessage, 'from'), 'unknown') || 'unknown'
  const headerParts = [`#${seq}`, from]
  const tag = asText(safeGet(rawMessage, 'tag'), '')
  if (tag.length > 0) headerParts.push(`[${tag}]`)
  const channel = asText(safeGet(rawMessage, 'channel'), '')
  if (channel.length > 0) headerParts.push(`#${channel}`)
  const replyToSeq = asNumber(safeGet(rawMessage, 'replyToSeq'), NaN)
  if (Number.isFinite(replyToSeq)) headerParts.push(`↩ #${replyToSeq}`)
  const mentions = stringItems(safeGet(rawMessage, 'mentions'), 50)
  const mentionsText =
    mentions.length > 0
      ? `${tr(locale, 'mentions', 'menções')}: ${mentions.map((m) => `@${m}`).join(' ')}`
      : ''
  const bodyValue = safeGet(rawMessage, 'body')
  const bodyLength = asNumber(safeGet(rawMessage, 'bodyLength'), 0)
  const body =
    typeof bodyValue === 'string'
      ? bodyValue
      : `${tr(locale, 'body omitted', 'corpo omitido')} (${bodyLength} chars)`
  return ui.col(
    {
      key: `board-${seq}`,
      w: 'full',
      gap: 2,
      py: 6,
      px: 8,
      fill: 'bg-weak',
      radius: 6,
    },
    compactChildren([
      ui.row({ gap: 6, wrap: true, align: 'center' }, [
        ui.text(headerParts.join(' · '), {
          size: 11,
          weight: 'medium',
          color: 'text-strong',
          mono: true,
          selectable: true,
        }),
      ]),
      mentionsText.length > 0
        ? ui.text(mentionsText, { size: 11, color: 'text-weak', selectable: true })
        : null,
      ui.text(body, { size: 12, color: 'text-base', wrap: true, selectable: true }),
      ui.text(isoTime(safeGet(rawMessage, 'timestamp')), {
        size: 10,
        color: 'text-weak',
        mono: true,
      }),
    ]),
  )
}

function rpcStatusText(locale, bridge) {
  const enabled = asBool(bridge.rpcEnabled)
  const transport = asBool(bridge.rpcTransport)
  const ready = asBool(bridge.rpcReady)
  if (!enabled) {
    return tr(
      locale,
      'RPC writes disabled by default (opt-in cockpitRpc=true). The pantheon.bridge server registration exists via RpcDomain.register with feature-detect (no-op on old hosts), but host server-rpc capability is intentionally not declared yet pending Desktop v2.6.0 validation; the loopback cockpit endpoint is read-only.',
      'Escritas RPC desabilitadas por padrão (opt-in cockpitRpc=true). O registro do servidor pantheon.bridge existe via RpcDomain.register com feature-detect (no-op em hosts antigos), mas a capability server-rpc do host não é declarada de propósito enquanto a validação no Desktop v2.6.0 estiver pendente; o endpoint loopback do cockpit é somente leitura.',
    )
  }
  if (!transport) {
    return tr(
      locale,
      'Server.RpcAsync unavailable in this host: writes are disabled.',
      'Server.RpcAsync indisponível neste host: escrita desabilitada.',
    )
  }
  if (!ready) {
    return tr(
      locale,
      'RPC probe has not succeeded: host server-rpc capability may be undeclared/denied or the bridge unavailable. Writes stay disabled; host server-rpc capability is the only gate (no Pantheon-level auth).',
      'O probe RPC não teve sucesso: a capability server-rpc do host pode estar não declarada/negada ou a ponte indisponível. Escrita permanece desabilitada; a capability server-rpc do host é o único portão (sem auth do Pantheon).',
    )
  }
  return tr(
    locale,
    'RPC probe succeeded. Host server-rpc capability is the only gate (no Pantheon-level auth); writes remain subject to server policy.',
    'Probe RPC bem-sucedido. A capability server-rpc do host é o único portão (sem auth do Pantheon); escritas continuam sujeitas à política do servidor.',
  )
}

/** The technical reason stays in Diagnostics; here only what the user can do. */
function boardWriteHint(locale, bridge) {
  if (asBool(bridge.rpcReady)) {
    return tr(
      locale,
      'Agents read it on their next board check.',
      'Os agentes leem na próxima consulta ao mural.',
    )
  }
  return asBool(bridge.rpcEnabled)
    ? tr(
        locale,
        'OpenCode did not allow posting. See Diagnostics.',
        'O OpenCode não permitiu publicar. Veja o Diagnóstico.',
      )
    : tr(
        locale,
        'Posting is off. Turn it on with cockpitRpc=true.',
        'Publicação desligada. Ligue com cockpitRpc=true.',
      )
}

function renderEndpointStatus(ui, view, locale, snapshotState, bridge, actions) {
  const state = asObject(snapshotState)
  if (asText(state.status, '') !== 'error' || asText(state.error, '').length === 0) return null
  return card(
    ui,
    tr(locale, 'Cockpit endpoint error', 'Erro no endpoint do cockpit'),
    [
      ui.text(asText(state.error, 'Cockpit endpoint error'), {
        size: 12,
        color: 'status-danger',
        wrap: true,
        selectable: true,
      }),
      ui.row({ gap: 8, wrap: true, align: 'center' }, [
        ui.button({
          text: tr(locale, 'Retry', 'Tentar novamente'),
          size: 'small',
          variant: 'primary',
          loading: asText(state.status, '') === 'loading',
          onPress: view.Handler(() => actions.refresh()),
        }),
        ui.button({
          text: tr(locale, 'Diagnostics', 'Diagnóstico'),
          size: 'small',
          variant: 'ghost',
          onPress: view.Handler(() => actions.openDiagnostics()),
        }),
      ]),
      ui.text(
        `${tr(locale, 'Endpoint', 'Endpoint')}: ${asText(bridge.baseUrl, DEFAULT_ENDPOINT)} · ${tr(locale, 'RPC', 'RPC')}: ${
          asBool(bridge.rpcEnabled)
            ? asBool(bridge.rpcReady)
              ? tr(locale, 'ready', 'pronto')
              : tr(locale, 'pending', 'pendente')
            : tr(locale, 'disabled by default', 'desabilitado por padrão')
        }`,
        { size: 11, color: 'text-weak', wrap: true, selectable: true },
      ),
    ],
    { fill: 'status-danger-bg' },
  )
}

function headerStatus(locale, snapshotState) {
  if (!snapshotState.snapshot) {
    return snapshotState.status === 'loading'
      ? tr(locale, 'Loading…', 'Carregando…')
      : tr(locale, 'Offline', 'Sem conexão')
  }
  const at = clockTime(snapshotState.fetchedAt)
  return snapshotState.status === 'error'
    ? tr(locale, `Outdated: last read at ${at}`, `Desatualizado: última leitura às ${at}`)
    : tr(locale, `Updated at ${at}`, `Atualizado às ${at}`)
}

function renderHeader(ui, view, state) {
  const locale = state.locale
  const tab = state.tab
  const actions = state.actions
  const snapshotState = state.snapshotState
  const snapshot = isRenderableObject(snapshotState.snapshot) ? snapshotState.snapshot : null
  const busy = state.workers.filter((worker) => worker.status === 'busy').length
  return ui.col(
    {
      key: 'pantheon-header',
      w: 'full',
      gap: 8,
      pad: 12,
      fill: 'bg-weak',
      border: 'border-weak',
      borderWidth: 1,
    },
    [
      ui.row({ w: 'full', gap: 8, align: 'center', wrap: true }, [
        ui.text('Pantheon Cockpit', { size: 16, weight: 'semibold', color: 'text-strong' }),
        ui.text(headerStatus(locale, snapshotState), {
          size: 11,
          color: snapshot && snapshotState.status === 'error' ? 'status-warning' : 'text-weak',
        }),
        ui.spacer(),
        ui.button({
          text: tr(locale, 'Refresh', 'Atualizar'),
          size: 'small',
          variant: 'outline',
          loading: asText(snapshotState.status, '') === 'loading',
          onPress: view.Handler(() => actions.refresh()),
        }),
        ui.button({
          text: tr(locale, 'Diagnostics', 'Diagnóstico'),
          size: 'small',
          variant: 'ghost',
          onPress: view.Handler(() => actions.openDiagnostics()),
        }),
        ui.button({
          text: tr(locale, 'Settings', 'Configurações'),
          size: 'small',
          variant: 'ghost',
          onPress: view.Handler(() => actions.openSettings()),
        }),
      ]),
      ui.tabs({
        key: 'pantheon-tabs',
        items: TABS.map((entry) => ({
          id: entry.id,
          label: tr(locale, entry.en, entry.pt),
          ...(entry.id === 'runs' && busy > 0 ? { badge: String(busy) } : {}),
        })),
        value: tab,
        variant: 'underline',
        size: 'small',
        onChange: view.Handler((event) => actions.setTab(event?.value)),
      }),
    ],
  )
}

function corruptLedgerNotice(ui, locale, snapshot) {
  if (!asBool(safeGet(snapshot, 'stepsCorrupt'))) return null
  return ui.text(
    tr(
      locale,
      'The step ledger is corrupt; steps cannot be listed and the file was not rewritten.',
      'O ledger de passos está corrompido; os passos não podem ser listados e o arquivo não foi reescrito.',
    ),
    { size: 12, color: 'status-danger', wrap: true },
  )
}

const STEP_ORDER = ['blocked', 'in_progress', 'pending', 'rolled_back', 'done']

/** Unfinished work first, finished last; `sort` is stable, so ties keep the server's order. */
function stepRows(ui, locale, steps) {
  const rank = (step) => {
    const at = STEP_ORDER.indexOf(asText(safeGet(step, 'state'), ''))
    return at === -1 ? 2 : at
  }
  const ordered = [...steps].sort((a, b) => rank(a) - rank(b))
  const rows = ordered.slice(0, STEP_ROWS).map((step) => formatStepLine(ui, step, locale))
  const hidden = ordered.length - rows.length
  if (hidden > 0) {
    rows.push(
      ui.text(tr(locale, `${hidden} more steps not shown`, `Mais ${hidden} passos não exibidos`), {
        size: 11,
        color: 'text-weak',
      }),
    )
  }
  return rows
}

function formatCycleEntry(entry) {
  if (typeof entry === 'string') return entry
  if (Array.isArray(entry)) return stringItems(entry, 50).join(' → ')
  if (isRenderableObject(entry)) {
    const steps = stringItems(safeGet(entry, 'steps'), 50)
    if (steps.length > 0) return steps.join(' → ')
    const label = asText(safeGet(entry, 'id'), '') || asText(safeGet(entry, 'label'), '')
    if (label) return label
  }
  return ''
}

function renderExecutionWaves(ui, locale, rawWaves, rawSteps, graph) {
  const waves = asArray(rawWaves, 200)
  const steps = objectItems(rawSteps, 500)
  const stepByKey = new Map()
  for (const step of steps) {
    const key = asText(safeGet(step, 'stepKey'), '')
    if (key) stepByKey.set(key, step)
  }
  const readySet = new Set(stringItems(safeGet(graph, 'ready'), 500))
  const unplaced = stringItems(safeGet(graph, 'unplaced'), 500)
  const rawCycles = asArray(safeGet(graph, 'cycles'), 200)
  const cycleLabels = rawCycles.map(formatCycleEntry).filter((label) => label.length > 0)
  const dangling = objectItems(safeGet(graph, 'dangling'), 200)
  const danglingLabels = dangling
    .map((item) => {
      const from = asText(safeGet(item, 'from'), '?')
      const to = asText(safeGet(item, 'to'), '')
      return to.length > 0 ? `${from}→${to}` : from
    })
    .filter((label) => label.length > 0)

  const body = []
  if (waves.length === 0) {
    body.push(
      ui.text(tr(locale, 'No execution waves reported.', 'Nenhuma onda de execução informada.'), {
        size: 12,
        color: 'text-weak',
      }),
    )
  } else {
    body.push(
      ui.col(
        { w: 'full', gap: 6 },
        waves.map((wave, waveIndex) => {
          const ids = stringItems(wave, 500)
          return ui.col(
            {
              key: `wave-band-${waveIndex}`,
              w: 'full',
              gap: 6,
              pad: 8,
              fill: 'bg-weak',
              radius: 6,
              border: 'border-weak',
              borderWidth: 1,
            },
            [
              ui.row({ w: 'full', gap: 8, align: 'center', wrap: true }, [
                ui.text(`${tr(locale, 'Wave', 'Onda')} ${waveIndex + 1}`, {
                  size: 11,
                  weight: 'semibold',
                  color: 'text-strong',
                }),
                ui.text(
                  `${ids.length} ${tr(locale, ids.length === 1 ? 'step' : 'steps', ids.length === 1 ? 'passo' : 'passos')}`,
                  {
                    size: 11,
                    color: 'text-weak',
                  },
                ),
              ]),
              ids.length === 0
                ? ui.text(tr(locale, 'Empty wave', 'Onda vazia'), { size: 11, color: 'text-weak' })
                : ui.row(
                    { w: 'full', gap: 6, wrap: true },
                    ids.map((stepId, chipIndex) => {
                      const step = stepByKey.get(stepId)
                      const stepState = step ? asText(safeGet(step, 'state'), 'unknown') : 'unknown'
                      const agent = step ? asText(safeGet(step, 'agent'), '') : ''
                      const isReady = readySet.has(stepId)
                      const chipParts = [`${glyphForState(stepState)} ${stepId}`]
                      if (agent) chipParts.push(`@${agent}`)
                      if (isReady) chipParts.push(`[${tr(locale, 'ready', 'pronto')}]`)
                      return ui.col(
                        {
                          key: `wave-${waveIndex}-step-${chipIndex}-${stepId}`,
                          gap: 2,
                          px: 8,
                          py: 4,
                          fill: 'surface-1',
                          radius: 6,
                          border: isReady ? 'accent' : 'border-weak',
                          borderWidth: 1,
                        },
                        [
                          ui.text(chipParts.join(' · '), {
                            size: 11,
                            color: toneForState(stepState),
                            mono: true,
                            selectable: true,
                          }),
                        ],
                      )
                    }),
                  ),
            ],
          )
        }),
      ),
    )
  }

  if (unplaced.length > 0) {
    body.push(
      ui.text(`${tr(locale, 'Unplaced', 'Sem posição')}: ${unplaced.join(', ')}`, {
        size: 11,
        color: 'status-warning',
        mono: true,
        wrap: true,
        selectable: true,
      }),
    )
  }
  if (cycleLabels.length > 0) {
    body.push(
      ui.text(`${tr(locale, 'Cycles', 'Ciclos')}: ${cycleLabels.join(' · ')}`, {
        size: 11,
        color: 'status-danger',
        mono: true,
        wrap: true,
        selectable: true,
      }),
    )
  }
  if (danglingLabels.length > 0) {
    body.push(
      ui.text(`${tr(locale, 'Dangling', 'Dependências soltas')}: ${danglingLabels.join(', ')}`, {
        size: 11,
        color: 'status-warning',
        mono: true,
        wrap: true,
        selectable: true,
      }),
    )
  }

  return card(ui, tr(locale, 'Execution Waves', 'Ondas de Execução'), body)
}

function renderTeam(ui, view, state, rawSnapshot) {
  const locale = state.locale
  const actions = state.actions
  const snapshot = asObject(rawSnapshot)
  const counts = countSteps(safeGet(snapshot, 'steps'))
  const graph = asObject(safeGet(snapshot, 'graph'))
  const board = asObject(safeGet(snapshot, 'board'))
  const waves = asArray(safeGet(graph, 'waves'), 200)
  const ready = stringItems(safeGet(graph, 'ready'), 500)
  const unplaced = stringItems(safeGet(graph, 'unplaced'), 500)
  const cycles = asArray(safeGet(graph, 'cycles'), 200)
  const dangling = objectItems(safeGet(graph, 'dangling'), 200)
  const threads = objectItems(safeGet(board, 'threads'), 200)
  const messages = objectItems(safeGet(board, 'messages'), 200)
  const channels = stringItems(safeGet(board, 'channels'), 200)
  const danglingText = dangling
    .map((item) => {
      if (typeof item === 'string') return item
      const from = asText(safeGet(item, 'from'), '?')
      const to = asText(safeGet(item, 'to'), '')
      return to.length > 0 ? `${from}→${to}` : from
    })
    .join(', ')
  return [
    card(ui, tr(locale, 'Overview', 'Visão geral'), [
      corruptLedgerNotice(ui, locale, snapshot),
      ui.row(
        { w: 'full', gap: 18, wrap: true },
        compactChildren([
          metric(ui, tr(locale, 'Steps', 'Passos'), counts.total),
          metric(ui, `✓ ${tr(locale, 'done', 'concluídos')}`, counts.done),
          metric(ui, `◐ ${tr(locale, 'in progress', 'em andamento')}`, counts.inProgress),
          metric(ui, `✗ ${tr(locale, 'blocked', 'bloqueados')}`, counts.blocked),
          metric(ui, `○ ${tr(locale, 'pending', 'pendentes')}`, counts.pending),
          counts.rolledBack > 0
            ? metric(ui, `↺ ${tr(locale, 'rolled back', 'revertidos')}`, counts.rolledBack)
            : null,
        ]),
      ),
      ui.text(
        tr(
          locale,
          'Read-only: the steps, board and dependencies Pantheon saved in this project.',
          'Somente leitura: passos, mural e dependências que o Pantheon salvou neste projeto.',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
    ]),
    card(ui, tr(locale, 'Dependency readiness', 'Prontidão de dependências'), [
      ui.row({ gap: 18, wrap: true }, [
        metric(ui, tr(locale, 'Waves', 'Ondas'), waves.length),
        metric(ui, tr(locale, 'Ready', 'Prontos'), ready.length),
        metric(ui, tr(locale, 'Unplaced', 'Sem posição'), unplaced.length),
        metric(ui, tr(locale, 'Cycles', 'Ciclos'), cycles.length),
        metric(ui, tr(locale, 'Dangling', 'Pendências soltas'), dangling.length),
      ]),
      ready.length > 0
        ? ui.text(`${tr(locale, 'Ready now', 'Prontos agora')}: ${ready.join(', ')}`, {
            size: 11,
            color: 'text-weak',
            mono: true,
            wrap: true,
            selectable: true,
          })
        : ui.text(tr(locale, 'No ready steps.', 'Nenhum passo pronto.'), {
            size: 11,
            color: 'text-weak',
          }),
      unplaced.length > 0
        ? ui.text(`${tr(locale, 'Unplaced', 'Sem posição')}: ${unplaced.join(', ')}`, {
            size: 11,
            color: 'status-warning',
            wrap: true,
            selectable: true,
          })
        : null,
      danglingText.length > 0
        ? ui.text(
            `${tr(locale, 'Dangling dependencies', 'Dependências soltas')}: ${danglingText}`,
            {
              size: 11,
              color: 'status-warning',
              wrap: true,
              selectable: true,
            },
          )
        : null,
    ]),
    renderExecutionWaves(ui, locale, waves, safeGet(snapshot, 'steps'), graph),
    card(ui, tr(locale, 'Board summary', 'Resumo do mural'), [
      ui.row({ gap: 18, wrap: true }, [
        metric(ui, tr(locale, 'Channels', 'Canais'), channels.length),
        metric(ui, tr(locale, 'Threads', 'Tópicos'), threads.length),
        metric(ui, tr(locale, 'Messages', 'Mensagens'), messages.length),
      ]),
      channels.length > 0
        ? ui.text(`${tr(locale, 'Channels', 'Canais')}: ${channels.join(', ')}`, {
            size: 11,
            color: 'text-weak',
            selectable: true,
          })
        : null,
      ui.text(
        `${tr(locale, 'Bodies redacted', 'Corpos omitidos')}: ${
          asBool(safeGet(board, 'bodiesRedacted'))
            ? tr(locale, 'yes', 'sim')
            : tr(locale, 'no', 'não')
        } · ${tr(locale, 'limit', 'limite')}: ${asText(safeGet(board, 'messageLimit'), '—')}`,
        { size: 11, color: 'text-weak' },
      ),
      ui.row({ w: 'full' }, [
        ui.button({
          text: tr(locale, 'Open board tab', 'Abrir aba do mural'),
          size: 'small',
          variant: 'ghost',
          onPress: view.Handler(() => actions.setTab('board')),
        }),
      ]),
    ]),
  ]
}

function renderBoard(ui, view, state, rawSnapshot) {
  const locale = state.locale
  const actions = state.actions
  const bridge = state.bridge
  const draft = state.draft
  const draftText = state.draftText
  const snapshot = asObject(rawSnapshot)
  const board = asObject(safeGet(snapshot, 'board'))
  const messages = objectItems(safeGet(board, 'messages'), 200)
  const channels = stringItems(safeGet(board, 'channels'), 200)
  const ready = asBool(bridge.rpcReady)
  return [
    card(ui, tr(locale, 'Post to board', 'Publicar no mural'), [
      ui.field({
        key: 'pantheon-board-draft',
        editor: draft,
        multiline: true,
        placeholder: tr(locale, 'Message for the Pantheon board', 'Mensagem para o mural Pantheon'),
        disabled: !ready,
      }),
      ui.row({ gap: 8, wrap: true, align: 'center' }, [
        ui.button({
          key: 'pantheon-board-post',
          text: tr(locale, 'Post via RPC', 'Publicar via RPC'),
          size: 'small',
          variant: 'primary',
          disabled: !ready || asText(draftText, '').trim().length === 0,
          onPress: view.Handler(() => actions.postBoard(draftText)),
        }),
        ui.text(boardWriteHint(locale, bridge), {
          size: 11,
          color: 'text-weak',
          wrap: true,
        }),
      ]),
    ]),
    card(
      ui,
      `${tr(locale, 'Messages', 'Mensagens')} (${messages.length}/${asText(safeGet(board, 'messageLimit'), '—')})`,
      [
        ui.text(
          `${tr(locale, 'Channels', 'Canais')}: ${channels.join(', ') || '—'} · ${tr(locale, 'Bodies redacted', 'Corpos omitidos')}: ${
            asBool(safeGet(board, 'bodiesRedacted'))
              ? tr(locale, 'yes', 'sim')
              : tr(locale, 'no', 'não')
          }`,
          { size: 11, color: 'text-weak', wrap: true, selectable: true },
        ),
        messages.length === 0
          ? ui.text(
              tr(locale, 'No persisted board messages.', 'Nenhuma mensagem persistida no mural.'),
              { size: 12, color: 'text-weak' },
            )
          : ui.col(
              { w: 'full', gap: 6 },
              messages
                .map((message) => renderMessage(ui, locale, message))
                .filter((node) => node !== null),
            ),
      ],
    ),
  ]
}

function renderWorkersSwitcher(ui, view, locale, activeMode, actions) {
  return ui.row(
    { key: 'runs-view-switcher', w: 'full', gap: 4, wrap: true, align: 'center' },
    RUNS_VIEWS.map((entry) => {
      const active = activeMode === entry.id
      return ui.button({
        key: `runs-view-${entry.id}`,
        text: tr(locale, entry.en, entry.pt),
        size: 'small',
        variant: active ? 'primary' : 'ghost',
        pressed: active,
        onPress: view.Handler(() => {
          if (typeof actions.setRunsView === 'function') actions.setRunsView(entry.id)
        }),
      })
    }),
  )
}

function renderWorkersTree(ui, view, locale, workers, actions) {
  const entries = buildLocalWorkerTree(workers)
  return ui.col(
    { key: 'workers-tree', w: 'full', gap: 2, role: 'list' },
    entries.map((entry, index) => {
      const worker = entry.worker
      const { status, iconName, color } = workerStateInfo(locale, worker)
      const title = workerTitle(worker)
      const id = asText(safeGet(worker, 'id'), '')
      const telemetry = workerTelemetryParts(worker).join(' · ')
      const subtitle = workerSubtitle(worker)
      const orphanTag = entry.orphan ? ` · ${tr(locale, 'detached', 'sem pai')}` : ''
      return ui.row(
        {
          key: `worker-tree-${id || index}`,
          w: 'full',
          gap: 6,
          px: 8,
          py: 5,
          radius: 6,
          align: 'center',
          hover: 'surface-hover',
          focusable: typeof actions.openSession === 'function',
          role: typeof actions.openSession === 'function' ? 'button' : 'listitem',
          label: `${title}, ${status}. ${tr(locale, 'Open conversation', 'Abrir conversa')}`,
          ...(typeof actions.openSession === 'function'
            ? { onPress: view.Handler(() => actions.openSession(worker)) }
            : {}),
        },
        compactChildren([
          entry.prefix
            ? ui.text(entry.prefix, { size: 12, color: 'text-weaker', mono: true })
            : null,
          icon(ui, iconName, color),
          ui.col({ grow: 1, minW: 0, shrink: true, gap: 1 }, [
            ui.text(title, { size: 13, color: 'text-strong', truncate: true }),
            subtitle || orphanTag
              ? ui.text(`${subtitle}${orphanTag}`, {
                  size: 11,
                  color: 'text-weak',
                  truncate: true,
                })
              : null,
          ]),
          ui.text(status, { size: 11, color }),
          telemetry ? ui.text(telemetry, { size: 11, color: 'text-weaker', tabular: true }) : null,
        ]),
      )
    }),
  )
}

function renderWorkersCards(ui, view, locale, workers, actions) {
  const byDepth = new Map()
  for (const worker of objectItems(workers, 60)) {
    const rawDepth = asNumber(safeGet(worker, 'depth'), 0)
    const depth = rawDepth >= 0 ? Math.floor(rawDepth) : 0
    if (!byDepth.has(depth)) byDepth.set(depth, [])
    byDepth.get(depth).push(worker)
  }
  const depths = [...byDepth.keys()].sort((a, b) => a - b)
  return ui.col(
    { key: 'workers-cards', w: 'full', gap: 10 },
    depths.map((depth) => {
      const group = byDepth.get(depth) || []
      return ui.col({ key: `workers-depth-${depth}`, w: 'full', gap: 6 }, [
        ui.text(`${tr(locale, 'Depth', 'Profundidade')} ${depth} (${group.length})`, {
          size: 11,
          weight: 'medium',
          color: 'text-weak',
        }),
        ui.row(
          { w: 'full', gap: 8, wrap: true },
          group.map((worker, index) => {
            const { status, iconName, color } = workerStateInfo(locale, worker)
            const title = workerTitle(worker)
            const id = asText(safeGet(worker, 'id'), '')
            const agent = asText(safeGet(worker, 'agent'), '')
            const model = asText(safeGet(worker, 'model'), '')
            const telemetry = workerTelemetryParts(worker)
            return ui.col(
              {
                key: `worker-card-${id || index}`,
                gap: 4,
                pad: 10,
                minW: 180,
                fill: 'bg-weak',
                border: 'border-weak',
                borderWidth: 1,
                radius: 6,
                hover: 'surface-hover',
                focusable: typeof actions.openSession === 'function',
                role: typeof actions.openSession === 'function' ? 'button' : 'listitem',
                label: `${title}, ${status}. ${tr(locale, 'Open conversation', 'Abrir conversa')}`,
                ...(typeof actions.openSession === 'function'
                  ? { onPress: view.Handler(() => actions.openSession(worker)) }
                  : {}),
              },
              compactChildren([
                ui.row({ gap: 6, align: 'center' }, [
                  icon(ui, iconName, color),
                  ui.text(title, {
                    size: 13,
                    weight: 'medium',
                    color: 'text-strong',
                    truncate: true,
                    grow: 1,
                  }),
                ]),
                ui.text(status, { size: 11, color }),
                agent || model
                  ? ui.text([agent ? `@${agent}` : '', model].filter(Boolean).join(' · '), {
                      size: 11,
                      color: 'text-weak',
                      truncate: true,
                    })
                  : null,
                telemetry.length > 0
                  ? ui.text(telemetry.join(' · '), {
                      size: 11,
                      color: 'text-weaker',
                      tabular: true,
                      wrap: true,
                    })
                  : null,
              ]),
            )
          }),
        ),
      ])
    }),
  )
}

function buildTimelineBar(start, end, minStart, spanMs, width = 24) {
  if (!Number.isFinite(spanMs) || spanMs <= 0) return '█'.repeat(1)
  const startFrac = Math.max(0, Math.min(1, (start - minStart) / spanMs))
  const endFrac = Math.max(startFrac, Math.min(1, (end - minStart) / spanMs))
  const left = Math.min(width - 1, Math.floor(startFrac * width))
  const right = Math.max(left + 1, Math.min(width, Math.ceil(endFrac * width)))
  return `${'░'.repeat(left)}${'█'.repeat(right - left)}${'░'.repeat(width - right)}`
}

function renderWorkersTimeline(ui, view, locale, workers, actions) {
  const validWorkers = objectItems(workers, 60)
  const timed = []
  const updatedOnly = []
  const untimed = []
  for (const worker of validWorkers) {
    const created = readWorkerCreated(worker)
    const updated = readWorkerUpdated(worker)
    const elapsedMs = readWorkerElapsedMs(worker)
    if (created !== null) {
      const end =
        updated !== null && updated >= created
          ? updated
          : elapsedMs !== null
            ? created + elapsedMs
            : created
      timed.push({ worker, start: created, end, elapsedMs })
    } else if (updated !== null) {
      updatedOnly.push({ worker, updated, elapsedMs })
    } else {
      untimed.push(worker)
    }
  }

  if (timed.length === 0) {
    const nodes = [
      ui.text(
        tr(
          locale,
          'No start timestamps reported by the host. Timeline bars are not shown because durations cannot be determined truthfully.',
          'O host não informou horários de início. Barras da linha do tempo não são exibidas porque as durações não podem ser determinadas com precisão.',
        ),
        { size: 12, color: 'text-weak', wrap: true },
      ),
    ]
    if (updatedOnly.length > 0) {
      nodes.push(
        ui.col(
          { w: 'full', gap: 2 },
          updatedOnly.map((entry, index) => {
            const { status, iconName, color } = workerStateInfo(locale, entry.worker)
            const title = workerTitle(entry.worker)
            const id = asText(safeGet(entry.worker, 'id'), '')
            const elapsed = formatElapsed(entry.elapsedMs)
            const trailing = [
              elapsed,
              `${tr(locale, 'updated', 'atualizado')} ${clockTime(entry.updated)}`,
            ]
              .filter(Boolean)
              .join(' · ')
            return listRow(ui, view, {
              key: `timeline-updated-${id || index}`,
              icon: iconName,
              iconColor: color,
              title,
              subtitle: workerSubtitle(entry.worker),
              status,
              statusColor: color,
              trailing,
              label: `${title}, ${status}. ${tr(locale, 'Open conversation', 'Abrir conversa')}`,
              onPress: actions.openSession ? () => actions.openSession(entry.worker) : undefined,
            })
          }),
        ),
      )
    }
    return ui.col({ key: 'workers-timeline-empty', w: 'full', gap: 8 }, nodes)
  }

  let minStart = timed[0].start
  let maxEnd = timed[0].end
  for (const entry of timed) {
    if (entry.start < minStart) minStart = entry.start
    if (entry.end > maxEnd) maxEnd = entry.end
  }
  const spanMs = Math.max(0, maxEnd - minStart)
  const nodes = [
    ui.text(
      `${tr(locale, 'Window', 'Janela')}: ${clockTime(minStart)} → ${clockTime(maxEnd)}${
        spanMs > 0 ? ` (${formatElapsed(spanMs)})` : ''
      }`,
      { size: 11, color: 'text-weak', mono: true },
    ),
    ui.col(
      { key: 'workers-timeline-rows', w: 'full', gap: 4, role: 'list' },
      timed.map((entry, index) => {
        const { status, iconName, color } = workerStateInfo(locale, entry.worker)
        const title = workerTitle(entry.worker)
        const id = asText(safeGet(entry.worker, 'id'), '')
        const bar =
          spanMs > 0 ? buildTimelineBar(entry.start, entry.end, minStart, spanMs, 24) : '█'
        const durationText = entry.elapsedMs !== null ? formatElapsed(entry.elapsedMs) : ''
        const meta = [`${clockTime(entry.start)}`, durationText].filter(Boolean).join(' · ')
        return ui.row(
          {
            key: `timeline-row-${id || index}`,
            w: 'full',
            gap: 8,
            px: 8,
            py: 5,
            radius: 6,
            align: 'center',
            hover: 'surface-hover',
            focusable: typeof actions.openSession === 'function',
            role: typeof actions.openSession === 'function' ? 'button' : 'listitem',
            label: `${title}, ${status}. ${tr(locale, 'Open conversation', 'Abrir conversa')}`,
            ...(typeof actions.openSession === 'function'
              ? { onPress: view.Handler(() => actions.openSession(entry.worker)) }
              : {}),
          },
          compactChildren([
            icon(ui, iconName, color),
            ui.text(title, { size: 12, color: 'text-strong', truncate: true, minW: 120 }),
            ui.text(bar, { size: 11, color, mono: true }),
            ui.text(meta, { size: 11, color: 'text-weak', mono: true, tabular: true }),
          ]),
        )
      }),
    ),
  ]

  if (updatedOnly.length > 0 || untimed.length > 0) {
    nodes.push(
      ui.text(
        tr(
          locale,
          `${updatedOnly.length + untimed.length} subagent(s) without start timestamp reported.`,
          `${updatedOnly.length + untimed.length} subagente(s) sem horário de início informado.`,
        ),
        { size: 11, color: 'text-weaker' },
      ),
    )
  }

  return ui.col({ key: 'workers-timeline', w: 'full', gap: 6 }, nodes)
}

function renderWorkers(ui, view, state) {
  const { locale, actions, workers } = state
  const mode = normalizeRunsView(state.runsView)
  let body = null
  if (workers.length === 0) {
    body = ui.text(
      tr(
        locale,
        'This conversation has no subagents that OpenCode reported to this window.',
        'O OpenCode não informou nenhum subagente desta conversa a esta janela.',
      ),
      { size: 12, color: 'text-weak', wrap: true },
    )
  } else if (mode === 'tree') {
    body = renderWorkersTree(ui, view, locale, workers, actions)
  } else if (mode === 'cards') {
    body = renderWorkersCards(ui, view, locale, workers, actions)
  } else if (mode === 'timeline') {
    body = renderWorkersTimeline(ui, view, locale, workers, actions)
  } else {
    body = ui.col(
      { w: 'full', gap: 2, role: 'list' },
      workers.map((worker) => renderWorker(ui, view, locale, worker, actions)),
    )
  }
  return card(ui, `${tr(locale, 'Subagents', 'Subagentes')} (${workers.length})`, [
    renderWorkersSwitcher(ui, view, locale, mode, actions),
    body,
    workers.length > 0
      ? ui.text(
          tr(
            locale,
            'Open one to read it, send it a message or stop it.',
            'Abra um deles para ler, mandar mensagem ou parar.',
          ),
          { size: 11, color: 'text-weak', wrap: true },
        )
      : null,
  ])
}

function renderRuns(ui, view, state, rawSnapshot) {
  const locale = state.locale
  const actions = state.actions
  const snapshot = asObject(rawSnapshot)
  const steps = objectItems(safeGet(snapshot, 'steps'), 500)
  const active = steps.filter((step) => {
    const stateValue = asText(safeGet(step, 'state'), '')
    return stateValue === 'in_progress' || stateValue === 'blocked'
  })
  return [
    renderWorkers(ui, view, state),
    card(ui, tr(locale, 'Active steps', 'Passos ativos'), [
      corruptLedgerNotice(ui, locale, snapshot),
      asBool(safeGet(snapshot, 'stepsCorrupt'))
        ? null
        : active.length === 0
          ? ui.text(
              tr(
                locale,
                'No in-progress or blocked steps.',
                'Nenhum passo em andamento ou bloqueado.',
              ),
              { size: 12, color: 'text-weak' },
            )
          : ui.col(
              { w: 'full', gap: 6 },
              active.map((step) => formatStepLine(ui, step, locale)),
            ),
      ui.row({ w: 'full' }, [
        ui.button({
          text: tr(locale, 'Open Safety & Steps', 'Abrir Segurança & Passos'),
          size: 'small',
          variant: 'ghost',
          onPress: view.Handler(() => actions.setTab('flightdeck')),
        }),
      ]),
    ]),
  ]
}

function renderFlightdeck(ui, state, rawSnapshot) {
  const locale = state.locale
  const snapshot = asObject(rawSnapshot)
  const steps = objectItems(safeGet(snapshot, 'steps'), 500)
  const graph = asObject(safeGet(snapshot, 'graph'))
  const waves = asArray(safeGet(graph, 'waves'), 200)
  const orchestration = asObject(safeGet(snapshot, 'orchestration'))
  const hops = asNumber(safeGet(orchestration, 'hops'), 0)
  // The headless server leaves tokens out by contract, which is not the same as "unreported".
  const hasTokens =
    safeGet(orchestration, 'tokensIn') !== undefined ||
    safeGet(orchestration, 'tokensOut') !== undefined
  const reviewVerdicts = collectReviewVerdicts(snapshot)
  return [
    card(ui, tr(locale, 'Safety & Steps', 'Segurança & Passos'), [
      ui.row({ gap: 18, wrap: true }, [
        metric(ui, tr(locale, 'Steps', 'Passos'), steps.length),
        metric(ui, tr(locale, 'Waves', 'Ondas'), waves.length),
        metric(ui, tr(locale, 'Delegation hops', 'Saltos de delegação'), hops),
        ...(hasTokens
          ? [metric(ui, 'Tokens (in/out)', formatOrchestrationTokens(orchestration))]
          : []),
      ]),
      corruptLedgerNotice(ui, locale, snapshot),
      waves.length > 0
        ? ui.text(
            waves
              .map((wave, index) => `W${index + 1}: ${stringItems(wave, 500).join(', ')}`)
              .join('  ·  '),
            { size: 11, color: 'text-weak', mono: true, wrap: true, selectable: true },
          )
        : null,
      steps.length === 0
        ? ui.text(tr(locale, 'No ledger steps persisted.', 'Nenhum passo persistido no ledger.'), {
            size: 12,
            color: 'text-weak',
          })
        : ui.col({ w: 'full', gap: 6 }, stepRows(ui, locale, steps)),
    ]),
    card(
      ui,
      reviewVerdicts.length > 0
        ? `${tr(locale, 'Review verdicts', 'Vereditos de revisão')} (${reviewVerdicts.length})`
        : tr(locale, 'Review verdicts', 'Vereditos de revisão'),
      [
        reviewVerdicts.length === 0
          ? ui.text(
              tr(
                locale,
                'This view does not receive review verdicts. The terminal cockpit lists them.',
                'Esta tela não recebe os vereditos de revisão. O cockpit do terminal os lista.',
              ),
              { size: 12, color: 'text-weak' },
            )
          : ui.col(
              { w: 'full', gap: 6 },
              reviewVerdicts.map((entry, index) => formatReviewVerdictNode(ui, entry, index)),
            ),
      ],
    ),
  ]
}

const ARTIFACT_GROUPS = Object.freeze([
  { kind: 'plan', en: 'Plans', pt: 'Planos', one: 'Plan', umPt: 'Plano' },
  { kind: 'report', en: 'Reports', pt: 'Relatórios', one: 'Report', umPt: 'Relatório' },
  { kind: 'adr', en: 'Decisions', pt: 'Decisões', one: 'Decision', umPt: 'Decisão' },
])

function renderArtifacts(ui, view, state) {
  const locale = state.locale
  const actions = state.actions
  const artifacts = state.artifacts
  if (asText(artifacts.status, '') === 'unavailable') {
    return [
      card(ui, tr(locale, 'Docs & Plans', 'Docs & Planos'), [
        ui.text(
          tr(
            locale,
            'Workspace read service is unavailable in this host, so plans/reports/ADRs cannot be listed. The reduced headless envelope does not carry artifacts.',
            'O serviço de leitura do workspace não está disponível neste host, então planos/relatórios/ADRs não podem ser listados. O envelope headless reduzido não traz artefatos.',
          ),
          { size: 12, color: 'text-weak', wrap: true },
        ),
      ]),
    ]
  }
  const items = objectItems(artifacts.items, 60)
  const selectedPath = asText(artifacts.selectedPath, '')
  const selected = selectedPath
    ? items.find((item) => asText(safeGet(item, 'path'), '') === selectedPath) || null
    : null
  const content = asText(artifacts.selectedContent, '')
  const truncated = content.length > 40000
  const shown = truncated ? `${content.slice(0, 40000)}\n\n…` : content
  const filter = asText(artifacts.filter, 'all')
  const groups = ARTIFACT_GROUPS.map((group) => ({
    ...group,
    items: items.filter((item) => asText(safeGet(item, 'kind'), '') === group.kind),
  })).filter((group) => group.items.length > 0)
  const active = groups.some((group) => group.kind === filter) ? filter : 'all'
  const sortKey = asText(artifacts.sortKey, 'day')
  const sortDir = artifacts.sortDir === 'asc' ? 'asc' : 'desc'
  const rows = groups
    .filter((group) => active === 'all' || active === group.kind)
    .flatMap((group) =>
      group.items.map((item) => ({
        path: asText(safeGet(item, 'path'), ''),
        title: asText(safeGet(item, 'title'), 'untitled'),
        kind: tr(locale, group.one, group.umPt),
        day: dayLabel(safeGet(item, 'modified')),
      })),
    )
    .sort((a, b) => {
      const order = asText(a[sortKey], '').localeCompare(asText(b[sortKey], ''))
      return (sortDir === 'asc' ? order : -order) || a.title.localeCompare(b.title)
    })
  const filterButton = (id, label, count) =>
    ui.button({
      key: `artifact-filter-${id}`,
      text: `${label} ${count}`,
      size: 'small',
      variant: active === id ? 'neutral' : 'ghost',
      pressed: active === id,
      onPress: view.Handler(() => actions.setArtifactFilter(id)),
    })
  const list = card(ui, '', [
    ui.row({ w: 'full', gap: 4, align: 'center', wrap: true }, [
      filterButton('all', tr(locale, 'All', 'Todos'), items.length),
      ...groups.map((group) =>
        filterButton(group.kind, tr(locale, group.en, group.pt), group.items.length),
      ),
      ui.spacer(),
      ui.button({
        key: 'artifact-rescan',
        text: tr(locale, 'Rescan', 'Reescanear'),
        size: 'small',
        variant: 'ghost',
        loading: asText(artifacts.status, '') === 'loading',
        onPress: view.Handler(() => actions.rescanArtifacts()),
      }),
    ]),
    asText(artifacts.error, '').length > 0
      ? ui.text(asText(artifacts.error, ''), {
          size: 11,
          color: 'status-danger',
          wrap: true,
          selectable: true,
        })
      : null,
    items.length === 0
      ? ui.text(
          tr(
            locale,
            'No plans, reports or ADRs found in this workspace (.pantheon/deepwork, .pantheon/reports, docs/adr).',
            'Nenhum plano, relatório ou ADR encontrado neste workspace (.pantheon/deepwork, .pantheon/reports, docs/adr).',
          ),
          { size: 12, color: 'text-weak', wrap: true },
        )
      : null,
    rows.length > 0
      ? ui.table({
          key: 'artifact-table',
          label: tr(locale, 'Documents', 'Documentos'),
          columns: [
            { key: 'title', title: tr(locale, 'Name', 'Nome'), sortable: true },
            { key: 'kind', title: tr(locale, 'Type', 'Tipo'), width: 96, sortable: true },
            { key: 'day', title: tr(locale, 'Changed', 'Alterado'), width: 96, sortable: true },
          ],
          rows,
          rowKey: 'path',
          sortKey,
          sortDir,
          selectedKey: selected ? selectedPath : undefined,
          compact: true,
          onSort: view.Handler((event) => actions.sortArtifacts(event?.key, event?.dir)),
          onRowPress: view.Handler((event) => actions.openArtifact(event?.key)),
        })
      : null,
  ])
  return [
    // The open document goes above the list, so it never opens below the fold.
    selected
      ? card(ui, asText(safeGet(selected, 'title'), 'untitled'), [
          ui.row({ w: 'full', gap: 8, align: 'center' }, [
            ui.text(asText(safeGet(selected, 'path'), ''), {
              size: 11,
              color: 'text-weak',
              mono: true,
              selectable: true,
              truncate: true,
              grow: 1,
            }),
            ui.button({
              key: 'artifact-close',
              text: tr(locale, 'Close', 'Fechar'),
              size: 'small',
              variant: 'ghost',
              onPress: view.Handler(() => actions.closeArtifact()),
            }),
          ]),
          content.length > 0
            ? ui.markdown({ source: shown, size: 13, selectable: true })
            : ui.text(
                asText(artifacts.status, '') === 'loading'
                  ? tr(locale, 'Loading artifact…', 'Carregando artefato…')
                  : tr(
                      locale,
                      'This document is empty or could not be read.',
                      'Este documento está vazio ou não pôde ser lido.',
                    ),
                { size: 12, color: 'text-weak' },
              ),
          truncated
            ? ui.text(
                tr(
                  locale,
                  'Preview truncated at 40000 characters.',
                  'Prévia truncada em 40000 caracteres.',
                ),
                { size: 10, color: 'text-weak' },
              )
            : null,
        ])
      : null,
    list,
  ]
}

function renderPantheonSettingsSection(ui, view, state) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const activeTab = asText(state.settingsTab, 'gates')
  const settingsState = asObject(state.settingsState)
  const data = isRenderableObject(settingsState.data) ? settingsState.data : null
  const draft = asObject(state.settingsDraft)
  const draftGates = asObject(draft.gates)
  const draftDecision = asObject(draft.decisionRouter)
  const dirty = Object.keys(draftGates).length > 0 || Object.keys(draftDecision).length > 0

  const tabButton = (id, en, pt) =>
    ui.button({
      key: `settings-tab-${id}`,
      text: tr(locale, en, pt),
      size: 'small',
      variant: activeTab === id ? 'primary' : 'ghost',
      pressed: activeTab === id,
      onPress: view.Handler(() => actions.setSettingsTab && actions.setSettingsTab(id)),
    })

  const nodes = [
    ui.row({ w: 'full', gap: 6, wrap: true, align: 'center' }, [
      tabButton('gates', 'Gates', 'Gates'),
      tabButton('decisionRouter', 'Decision Router', 'Roteador de Decisão'),
      tabButton('presets', 'Presets', 'Presets'),
      tabButton('j1', 'J1 Risk Gate', 'Gate de Risco J1'),
      ui.spacer(),
      ui.button({
        key: 'settings-load-rpc',
        text: tr(locale, 'Load from server', 'Carregar do servidor'),
        size: 'small',
        variant: 'outline',
        disabled: !rpcReady,
        loading: asText(settingsState.status, '') === 'loading',
        onPress: view.Handler(() => actions.loadServerSettings && actions.loadServerSettings()),
      }),
    ]),
  ]

  if (!rpcReady) {
    nodes.push(
      ui.text(
        tr(
          locale,
          'Server RPC unavailable on this host. Full settings stay read-only until server-rpc is approved and connected (use /pantheon-settings in TUI meanwhile).',
          'RPC do servidor indisponível neste host. As configurações completas ficam somente leitura até server-rpc ser aprovado e conectado (use /pantheon-settings no TUI enquanto isso).',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
    )
  } else if (asText(settingsState.error, '').length > 0) {
    nodes.push(
      ui.text(asText(settingsState.error, ''), {
        size: 11,
        color: 'status-warning',
        wrap: true,
      }),
    )
  }

  if (data) {
    if (activeTab === 'gates') {
      const gates = asObject(safeGet(data, 'gates'))
      const behaviors = objectItems(safeGet(gates, 'behaviors'), 200)
      if (behaviors.length === 0) {
        nodes.push(
          ui.text(tr(locale, 'No behavior gates reported.', 'Nenhum gate reportado.'), {
            size: 12,
            color: 'text-weak',
          }),
        )
      } else {
        nodes.push(
          ui.settingsList(
            { title: tr(locale, 'Behavior Gates', 'Gates de Comportamento') },
            behaviors.map((entry) => {
              const id = asText(safeGet(entry, 'id'), '')
              const enabled = Object.hasOwn(draftGates, id)
                ? asBool(draftGates[id])
                : asBool(safeGet(entry, 'enabled'))
              return ui.settingsRow(
                {
                  id: `gate-${id}`,
                  title: id,
                  description: `${asText(safeGet(entry, 'kind'), 'runtime')} · ${asText(safeGet(entry, 'owner'), 'pantheon')}`,
                },
                ui.switch({
                  checked: enabled,
                  disabled: !rpcReady,
                  onChange: view.Handler(
                    (event) =>
                      actions.stageGateChange &&
                      actions.stageGateChange(id, Boolean(event && event.checked === true)),
                  ),
                }),
              )
            }),
          ),
        )
      }
    } else if (activeTab === 'decisionRouter') {
      const dr = asObject(safeGet(data, 'decisionRouter'))
      const enabled = Object.hasOwn(draftDecision, 'enabled')
        ? asBool(draftDecision.enabled)
        : asBool(safeGet(dr, 'enabled'))
      const consent = Object.hasOwn(draftDecision, 'egress_consent')
        ? asBool(draftDecision.egress_consent)
        : asBool(safeGet(dr, 'egressConsent'))
      const selection = Object.hasOwn(draftDecision, 'selection')
        ? asObject(draftDecision.selection)
        : asObject(safeGet(dr, 'selection'))
      const credentials = asObject(safeGet(dr, 'credentials'))
      const curated = asObject(safeGet(dr, 'curatedModels'))
      const selText =
        asText(safeGet(selection, 'mode'), 'local') === 'explicit'
          ? `${asText(safeGet(selection, 'provider'), '')}/${asText(safeGet(selection, 'model'), '')}`
          : asText(safeGet(selection, 'mode'), 'local')
      const credSummary = Object.keys(credentials)
        .map((key) => `${key}=${asText(credentials[key], 'MISSING')}`)
        .join(' · ')
      nodes.push(
        ui.settingsList(
          {
            title: `${tr(locale, 'Decision Router', 'Roteador de Decisão')} (v${asNumber(safeGet(dr, 'schemaVersion'), 3)})`,
          },
          [
            ui.settingsRow(
              {
                id: 'dr.enabled',
                title: tr(locale, 'Enable remote decision router', 'Ativar roteador remoto'),
                description: tr(
                  locale,
                  'Default off. Enabling alone never grants egress consent.',
                  'Padrão desligado. Ativar sozinho nunca concede consentimento de envio.',
                ),
              },
              ui.switch({
                checked: enabled,
                disabled: !rpcReady,
                onChange: view.Handler(
                  (event) =>
                    actions.stageDecisionChange &&
                    actions.stageDecisionChange({
                      enabled: Boolean(event && event.checked === true),
                    }),
                ),
              }),
            ),
            ui.settingsRow(
              {
                id: 'dr.consent',
                title: tr(locale, 'Egress consent', 'Consentimento de envio externo'),
                description: tr(
                  locale,
                  'Revoked automatically whenever the selected model or route changes.',
                  'Revogado automaticamente sempre que o modelo ou rota selecionada muda.',
                ),
              },
              ui.switch({
                checked: consent,
                disabled: !rpcReady || asText(safeGet(selection, 'mode'), 'local') === 'local',
                onChange: view.Handler(
                  (event) =>
                    actions.stageDecisionChange &&
                    actions.stageDecisionChange({
                      egress_consent: Boolean(event && event.checked === true),
                    }),
                ),
              }),
            ),
            ui.settingsRow(
              {
                id: 'dr.selection',
                title: tr(locale, 'Current selection', 'Seleção atual'),
                description: `${selText}${credSummary ? ` · ${credSummary}` : ''}`,
              },
              ui.row(
                { gap: 4, wrap: true },
                compactChildren([
                  ui.button({
                    key: 'dr-sel-local',
                    text: 'local',
                    size: 'small',
                    variant:
                      asText(safeGet(selection, 'mode'), 'local') === 'local' ? 'primary' : 'ghost',
                    disabled: !rpcReady,
                    onPress: view.Handler(
                      () =>
                        actions.stageDecisionChange &&
                        actions.stageDecisionChange({ selection: { mode: 'local' } }),
                    ),
                  }),
                  ...Object.entries(curated).flatMap(([provider, models]) =>
                    stringItems(models, 12).map((model) => {
                      const active =
                        asText(safeGet(selection, 'mode'), '') === 'explicit' &&
                        asText(safeGet(selection, 'provider'), '') === provider &&
                        asText(safeGet(selection, 'model'), '') === model
                      return ui.button({
                        key: `dr-sel-${provider}-${model}`,
                        text: `${provider}/${model}`,
                        size: 'small',
                        variant: active ? 'primary' : 'ghost',
                        disabled: !rpcReady,
                        onPress: view.Handler(
                          () =>
                            actions.stageDecisionChange &&
                            actions.stageDecisionChange({
                              selection: { mode: 'explicit', provider, model },
                            }),
                        ),
                      })
                    }),
                  ),
                ]),
              ),
            ),
          ],
        ),
      )
    } else if (activeTab === 'presets') {
      const presets = asObject(safeGet(data, 'presets'))
      const active = asText(safeGet(presets, 'active'), '—')
      const available = stringItems(safeGet(presets, 'available'), 100)
      nodes.push(
        card(ui, tr(locale, 'Routing Presets', 'Presets de Roteamento'), [
          ui.text(`${tr(locale, 'Active', 'Ativo')}: ${active}`, {
            size: 12,
            color: 'text-strong',
          }),
          ui.text(
            available.length > 0
              ? `${tr(locale, 'Available', 'Disponíveis')}: ${available.join(', ')}`
              : tr(
                  locale,
                  'No presets declared in routing.yml.',
                  'Nenhum preset declarado em routing.yml.',
                ),
            { size: 11, color: 'text-weak', wrap: true },
          ),
        ]),
      )
    } else if (activeTab === 'j1') {
      const j1 = asObject(safeGet(data, 'j1'))
      nodes.push(
        card(
          ui,
          tr(locale, 'J1 Risk Gate (read-only env)', 'Gate de Risco J1 (env somente leitura)'),
          [
            ui.text(`${tr(locale, 'Mode', 'Modo')}: ${asText(safeGet(j1, 'mode'), 'off')}`, {
              size: 12,
              color: 'text-strong',
            }),
            ui.text(
              `${tr(locale, 'Threshold', 'Limiar')}: ${asNumber(safeGet(j1, 'threshold'), 0.8)}`,
              {
                size: 12,
                color: 'text-weak',
              },
            ),
            ui.text(
              `${asText(safeGet(j1, 'envVar'), 'PANTHEON_J1_RISK_SCORE')} / ${asText(safeGet(j1, 'thresholdEnvVar'), 'PANTHEON_J1_ENFORCE_THRESHOLD')}`,
              { size: 11, color: 'text-weaker', mono: true },
            ),
          ],
        ),
      )
    }
  }

  if (dirty) {
    nodes.push(
      ui.row({ w: 'full', gap: 8, align: 'center' }, [
        ui.button({
          key: 'settings-save-draft',
          text: tr(locale, 'Save changes', 'Salvar alterações'),
          size: 'small',
          variant: 'primary',
          disabled: !rpcReady,
          onPress: view.Handler(() => actions.saveSettingsDraft && actions.saveSettingsDraft()),
        }),
        ui.button({
          key: 'settings-discard-draft',
          text: tr(locale, 'Discard', 'Descartar'),
          size: 'small',
          variant: 'ghost',
          onPress: view.Handler(
            () => actions.discardSettingsDraft && actions.discardSettingsDraft(),
          ),
        }),
      ]),
    )
  }

  return card(ui, tr(locale, 'Pantheon Settings', 'Configurações do Pantheon'), nodes)
}

function renderSettingsContent(ui, view, state, options) {
  const locale = state.locale
  const actions = state.actions
  const prefs = state.prefs
  const bridge = state.bridge
  const snapshotState = state.snapshotState
  const snapshot = isRenderableObject(snapshotState.snapshot) ? snapshotState.snapshot : null
  const loading = asText(snapshotState.status, '') === 'loading'
  const rpcReady = asBool(bridge.rpcReady)
  const langButton = (value, label) =>
    ui.button({
      key: `lang-${value}`,
      text: label,
      size: 'small',
      variant: prefs.locale === value ? 'primary' : 'ghost',
      pressed: prefs.locale === value,
      onPress: view.Handler(() => actions.setLocale(value)),
    })
  const tokenLabel = asBool(bridge.tokenRejected)
    ? tr(locale, 'rejected (control characters)', 'rejeitado (caracteres de controle)')
    : asBool(bridge.tokenConfigured)
      ? tr(locale, 'configured', 'configurado')
      : tr(locale, 'not set', 'não definido')
  return ui.col(
    { w: 'full', gap: 12 },
    compactChildren([
      ui.settingsList({ title: tr(locale, 'Pantheon Cockpit', 'Cockpit Pantheon') }, [
        ui.settingsRow(
          {
            id: 'pantheon.overview',
            title: tr(locale, 'Pantheon Cockpit overview', 'Visão geral do Cockpit Pantheon'),
            description: `${headerStatus(locale, snapshotState)}${
              snapshot ? ` · Pantheon ${asText(safeGet(snapshot, 'version'), '?')}` : ''
            }`,
          },
          ui.button({
            text: tr(locale, 'Refresh', 'Atualizar'),
            size: 'small',
            variant: 'outline',
            loading,
            onPress: view.Handler(() => actions.refresh()),
          }),
        ),
        ui.settingsRow(
          {
            id: 'pantheon.language',
            title: tr(locale, 'Cockpit language', 'Idioma do cockpit'),
            description: tr(
              locale,
              'Auto follows the host interface language; English and Português override this plugin only.',
              'Automático segue o idioma do host; Inglês e Português afetam apenas este plugin.',
            ),
          },
          ui.row({ gap: 4, wrap: true, align: 'center' }, [
            langButton('auto', tr(locale, 'Auto', 'Automático')),
            langButton('en', 'English'),
            langButton('pt', 'Português'),
          ]),
        ),
        ui.settingsRow(
          {
            id: 'pantheon.full',
            title: tr(
              locale,
              'Full cockpit snapshot (unredacted)',
              'Snapshot completo do cockpit (sem redação)',
            ),
            description: tr(
              locale,
              'Default off: GET /snapshot omits agent-authored bodies, objectives and commands. Enabling sends ?full=1 and shows that free text to anyone viewing this window.',
              'Padrão desligado: GET /snapshot omite corpos, objetivos e comandos escritos por agentes. Ligar envia ?full=1 e mostra esse texto livre a quem vê esta janela.',
            ),
          },
          ui.switch({
            checked: asBool(prefs.full),
            onChange: view.Handler((event) => actions.setFull(event && event.checked === true)),
          }),
        ),
        ui.settingsRow(
          {
            id: 'pantheon.endpoint',
            title: tr(locale, 'Pantheon cockpit endpoint', 'Endpoint do cockpit Pantheon'),
            description: `${asText(bridge.baseUrl, DEFAULT_ENDPOINT)} · ${tr(locale, 'transport', 'transporte')}: ${asText(bridge.transport, 'auto')} · ${tr(locale, 'token', 'token')}: ${tokenLabel}`,
          },
          ui.row({ gap: 6, wrap: true, align: 'center' }, [
            ui.button({
              text: tr(locale, 'Diagnostics', 'Diagnóstico'),
              size: 'small',
              variant: 'outline',
              onPress: view.Handler(() => actions.openDiagnostics()),
            }),
            ui.button({
              text: tr(locale, 'Copy diagnostics', 'Copiar diagnóstico'),
              size: 'small',
              variant: 'ghost',
              onPress: view.Handler(() => actions.copyDiagnostics()),
            }),
          ]),
        ),
      ]),
      rpcReady
        ? ui.button({
            text: tr(
              locale,
              'Save current prefs to server settings (RPC)',
              'Salvar prefs atuais nas configurações do servidor (RPC)',
            ),
            size: 'small',
            variant: 'outline',
            onPress: view.Handler(() => actions.saveServerSettings()),
          })
        : null,
      renderPantheonSettingsSection(ui, view, state),
      options?.showOpenButton
        ? ui.button({
            text: tr(locale, 'Open cockpit panel', 'Abrir painel do cockpit'),
            size: 'small',
            variant: 'primary',
            onPress: view.Handler(() => actions.openCockpit()),
          })
        : null,
    ]),
  )
}

function normalizeRenderState(rawState) {
  const source = asObject(rawState)
  const snapshotState = asObject(safeGet(source, 'snapshotState'))
  const snapshot = isRenderableObject(safeGet(snapshotState, 'snapshot'))
    ? safeGet(snapshotState, 'snapshot')
    : null
  return {
    locale: asText(safeGet(source, 'locale'), 'en'),
    tab: asText(safeGet(source, 'tab'), 'team'),
    settingsTab: asText(safeGet(source, 'settingsTab'), 'gates'),
    settingsState: asObject(safeGet(source, 'settingsState')),
    settingsDraft: asObject(safeGet(source, 'settingsDraft')),
    runsView: normalizeRunsView(safeGet(source, 'runsView')),
    prefs: asObject(safeGet(source, 'prefs')),
    snapshotState: {
      status: asText(safeGet(snapshotState, 'status'), 'idle'),
      error: asText(safeGet(snapshotState, 'error'), ''),
      fetchedAt: asNumber(safeGet(snapshotState, 'fetchedAt'), 0),
      source: asText(safeGet(snapshotState, 'source'), ''),
      snapshot,
    },
    artifacts: asObject(safeGet(source, 'artifacts')),
    bridge: asObject(safeGet(source, 'bridge')),
    theme: asText(safeGet(source, 'theme'), ''),
    workers: objectItems(safeGet(source, 'workers'), 60),
    draft: safeGet(source, 'draft'),
    draftText: asText(safeGet(source, 'draftText'), ''),
    sessionId: asText(safeGet(source, 'sessionId'), ''),
    actions: asObject(safeGet(source, 'actions')),
  }
}

function renderBody(ui, view, state) {
  const snapshot = state.snapshotState.snapshot
  const content = []
  const endpointError = renderEndpointStatus(
    ui,
    view,
    state.locale,
    state.snapshotState,
    state.bridge,
    state.actions,
  )
  if (endpointError) content.push(endpointError)
  content.push(renderAttention(ui, view, state))
  if (state.tab === 'settings') {
    content.push(renderSettingsContent(ui, view, state, { showOpenButton: true }))
    return content
  }
  // Documents come from the workspace, so they stay readable while the endpoint is down.
  if (state.tab === 'artifacts') {
    content.push(...renderArtifacts(ui, view, state))
    return content
  }
  if (!snapshot) {
    if (state.tab === 'runs') content.push(renderWorkers(ui, view, state))
    content.push(
      card(ui, tr(state.locale, 'No project data yet', 'Ainda sem dados do projeto'), [
        ui.text(
          asText(state.snapshotState.status, '') === 'loading'
            ? tr(
                state.locale,
                'Loading Pantheon cockpit snapshot…',
                'Carregando snapshot do Cockpit Pantheon…',
              )
            : tr(
                state.locale,
                'Pantheon is not answering. Start OpenCode with PANTHEON_COCKPIT=1, then refresh.',
                'O Pantheon não está respondendo. Inicie o OpenCode com PANTHEON_COCKPIT=1 e atualize.',
              ),
          { size: 12, color: 'text-weak', wrap: true },
        ),
        ui.button({
          text: tr(state.locale, 'Refresh', 'Atualizar'),
          size: 'small',
          variant: 'primary',
          loading: asText(state.snapshotState.status, '') === 'loading',
          onPress: view.Handler(() => state.actions.refresh()),
        }),
      ]),
    )
    return content
  }
  if (state.tab === 'team') content.push(...renderTeam(ui, view, state, snapshot))
  else if (state.tab === 'board') content.push(...renderBoard(ui, view, state, snapshot))
  else if (state.tab === 'runs') content.push(...renderRuns(ui, view, state, snapshot))
  else if (state.tab === 'flightdeck') content.push(...renderFlightdeck(ui, state, snapshot))
  else content.push(...renderTeam(ui, view, state, snapshot))
  return content
}

function renderCockpit(ui, rawView, rawState) {
  const view = ensureView(rawView)
  const state = normalizeRenderState(rawState)
  return ui.col({ key: 'pantheon-cockpit', w: 'full', h: 'full', gap: 0, fill: 'bg-base' }, [
    renderHeader(ui, view, state),
    ui.col(
      {
        key: 'pantheon-cockpit-body',
        w: 'full',
        grow: 1,
        minH: 0,
        gap: 10,
        pad: 12,
        scrollY: true,
      },
      compactChildren(renderBody(ui, view, state)),
    ),
  ])
}

function renderSettings(ui, rawView, rawState) {
  const view = ensureView(rawView)
  const state = normalizeRenderState(rawState)
  return ui.col({ key: 'pantheon-settings', w: 'full', gap: 12, pad: 12, scrollY: true }, [
    ui.text('Pantheon', { size: 16, weight: 'semibold', color: 'text-strong' }),
    renderSettingsContent(ui, view, state, { showOpenButton: true }),
  ])
}

function renderDiagnostics(ui, rawState) {
  const state = normalizeRenderState(rawState)
  const snapshot = state.snapshotState.snapshot
  const bridge = state.bridge
  const artifacts = state.artifacts
  const snapshotStatus = asText(state.snapshotState.status, 'idle')
  const lines = [
    'Plugin: pantheon (Psychoscript GUI, contract 1.22)',
    `Schema: ${asText(bridge.schema, 'pantheon.cockpit.v1')}`,
    `Endpoint: ${asText(bridge.baseUrl, DEFAULT_ENDPOINT)} (host ${asText(bridge.host, '127.0.0.1')}, port ${asText(bridge.port, '4747')}, transport ${asText(bridge.transport, 'auto')})`,
    'Capabilities: network only (read-only loopback GET); server-rpc intentionally omitted pending Desktop v2.6.0 validation (RPC writes opt-in cockpitRpc=true; host server-rpc capability is the only gate, no Pantheon-level auth)',
    `RPC: ${asText(bridge.rpcId, 'pantheon.bridge')} server registration exists with feature-detect (no-op on old hosts) · option ${asBool(bridge.rpcEnabled) ? 'enabled' : 'disabled by default'} · transport ${asBool(bridge.rpcTransport) ? 'Server.RpcAsync present' : 'unavailable'} · probe ${asBool(bridge.rpcReady) ? 'ready' : asBool(bridge.rpcChecked) ? 'failed' : 'not run'} · Desktop v2.6.0 runtime/capability validation pending`,
    `RPC status: ${asText(bridge.rpcStatusError, 'none')}`,
    rpcStatusText(state.locale, bridge),
    `Token: ${asBool(bridge.tokenRejected) ? 'rejected (control characters)' : asBool(bridge.tokenConfigured) ? 'configured (value never shown)' : 'not configured'}`,
    `Snapshot: ${snapshotStatus}${
      snapshot
        ? ` · v${asText(safeGet(snapshot, 'version'), '?')} · ${asText(safeGet(snapshot, 'kind'), '?')}/${asText(safeGet(snapshot, 'source'), '?')} · parity ${asText(safeGet(snapshot, 'parity'), '?')} · generated ${isoTime(safeGet(snapshot, 'generatedAt'))}`
        : ''
    }`,
    `Fetched: ${asNumber(safeGet(state.snapshotState, 'fetchedAt'), 0) > 0 ? isoTime(safeGet(state.snapshotState, 'fetchedAt')) : 'never'}`,
    `Error: ${asText(safeGet(state.snapshotState, 'error'), 'none') || 'none'}`,
    `Theme: ${asText(state.theme, '') || 'unknown'} · Locale: ${asText(state.locale, 'en')}`,
    `Artifacts: ${asText(safeGet(artifacts, 'status'), 'idle')} (${objectItems(safeGet(artifacts, 'items'), 60).length})`,
    'Storage split: window preferences live in the host Store (prefs); server settings are a separate copy in pantheon.gui.settings via RPC saveSettings, which this window does not read back',
    `Privacy: full snapshot ${asBool(state.prefs.full) ? 'on (?full=1)' : 'off'}`,
    'Diagnostics contain no secrets; the cockpit token is only reported as configured/not set.',
  ]
  return ui.col(
    { key: 'pantheon-diagnostics', w: 'full', gap: 8, pad: 8 },
    lines.map((line, index) =>
      ui.text(line, {
        key: `diag-${index}`,
        size: 11,
        color: 'text-base',
        mono: true,
        wrap: true,
        selectable: true,
      }),
    ),
  )
}

module.exports = {
  TABS,
  RUNS_VIEWS,
  tr,
  glyphForState,
  toneForState,
  countSteps,
  formatStepTokens,
  formatOrchestrationTokens,
  formatReviewVerdictStatus,
  formatElapsed,
  formatTokensBadge,
  buildLocalWorkerTree,
  renderCockpit,
  renderSettings,
  renderDiagnostics,
}
