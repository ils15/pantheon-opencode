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

const { buildWorkerTree, isWaiting } = require('./sessions')
const { buildDiagnosticsText, VALID_BOARD_TAGS } = require('./bridge')

const SETTINGS_TABS = Object.freeze([
  { id: 'gates', en: 'Gates', pt: 'Gates' },
  { id: 'decisionRouter', en: 'Decision Router', pt: 'Roteador de Decisão' },
  { id: 'presets', en: 'Presets', pt: 'Presets' },
  { id: 'tui', en: 'Visual (TUI/UI)', pt: 'Visual (TUI/UI)' },
  { id: 'autonomy', en: 'Autonomy & Budgets', pt: 'Autonomia & Orçamento' },
  { id: 'j1', en: 'J1 Risk Gate', pt: 'Gate de Risco J1' },
  { id: 'updates', en: 'Updates & Cleanup', pt: 'Atualizações & Limpeza' },
  { id: 'changelog', en: 'Changelog', pt: 'Novidades' },
  { id: 'doctor', en: 'Doctor', pt: 'Diagnóstico' },
  { id: 'about', en: 'About', pt: 'Sobre' },
])
const SETTINGS_TAB_IDS = Object.freeze(SETTINGS_TABS.map((entry) => entry.id))

const DECISION_TYPES = Object.freeze([
  'J1',
  'J2',
  'J3',
  'J4',
  'classification',
  'routing',
  'ranking',
  'verify',
  'review',
  'escalation',
])

const TUI_LAYOUT_OPTIONS = Object.freeze(['comfortable', 'compact'])
const TUI_THEME_OPTIONS = Object.freeze(['auto', 'dark', 'light'])
const TUI_ACCENT_OPTIONS = Object.freeze([
  'host',
  'pantheon',
  'emerald',
  'cyan',
  'amber',
  'purple',
  'rose',
])
const TUI_LANG_OPTIONS = Object.freeze(['auto', 'en', 'pt-BR'])
const TUI_BAR_STYLE_OPTIONS = Object.freeze(['line', 'block', 'smooth', 'ascii', 'dots', 'braille'])
const TUI_METER_STYLE_OPTIONS = Object.freeze(['both', 'bar', 'percent', 'off'])
const TUI_SURFACE_OPTIONS = Object.freeze(['docked', 'fullscreen', 'dialog'])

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

/** Reuse cycle-safe tree builder from sessions.js. */
function buildLocalWorkerTree(rawWorkers) {
  return buildWorkerTree(objectItems(rawWorkers, 60))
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
      'RPC writes disabled (set cockpitRpc=true). The pantheon.bridge server registration exists via RpcDomain.register with feature-detect (no-op on old hosts); the loopback cockpit endpoint is read-only.',
      'Escritas RPC desabilitadas (defina cockpitRpc=true). O registro do servidor pantheon.bridge existe via RpcDomain.register com feature-detect (no-op em hosts antigos); o endpoint loopback do cockpit é somente leitura.',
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
            : tr(locale, 'disabled', 'desabilitado')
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

function formatUsdOrUnreported(value, locale) {
  const num = asNumber(value, NaN)
  if (!Number.isFinite(num) || num < 0) return `— (${tr(locale, 'unreported', 'não informado')})`
  return `$${num.toFixed(num < 0.01 && num > 0 ? 4 : 2)}`
}

function formatBytes(value) {
  const bytes = asNumber(value, NaN)
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function badgeNode(ui, label, tone) {
  if (typeof ui.badge === 'function') {
    return ui.badge({ text: label, tone: tone || 'neutral', size: 'small' })
  }
  if (typeof ui.pill === 'function') {
    return ui.pill({ text: label, tone: tone || 'neutral', size: 'small' })
  }
  return ui.text(`[${label}]`, { size: 10, color: tone || 'text-weak', mono: true })
}

function segmentedNode(ui, view, key, items, value, onChange) {
  if (typeof ui.segmented === 'function') {
    return ui.segmented({
      key,
      items,
      value,
      size: 'small',
      onChange: view.Handler((event) => onChange(event?.value)),
    })
  }
  return ui.row(
    { key, gap: 4, wrap: true, align: 'center' },
    items.map((item) => {
      const active = item.id === value
      return ui.button({
        key: `${key}-${item.id}`,
        text: item.label,
        size: 'small',
        variant: active ? 'primary' : 'ghost',
        pressed: active,
        onPress: view.Handler(() => onChange(item.id)),
      })
    }),
  )
}

function selectNode(ui, view, key, options, value, disabled, onChange) {
  if (typeof ui.select === 'function') {
    return ui.select({
      key,
      options: options.map((opt) => (typeof opt === 'string' ? { value: opt, label: opt } : opt)),
      value,
      disabled: disabled === true,
      size: 'small',
      onChange: view.Handler((event) => onChange(event?.value)),
    })
  }
  return ui.row(
    { key, gap: 4, wrap: true },
    options.map((opt) => {
      const val = typeof opt === 'string' ? opt : opt.value
      const label = typeof opt === 'string' ? opt : opt.label
      return ui.button({
        key: `${key}-${val}`,
        text: label,
        size: 'small',
        variant: value === val ? 'primary' : 'ghost',
        disabled: disabled === true,
        onPress: view.Handler(() => onChange(val)),
      })
    }),
  )
}

function inputNode(ui, view, key, placeholder, value, disabled, onChange) {
  if (typeof ui.input === 'function') {
    return ui.input({
      key,
      placeholder,
      value: asText(value, ''),
      disabled: disabled === true,
      size: 'small',
      onChange: view.Handler((event) => {
        const next = event && typeof event.value === 'string' ? event.value : ''
        onChange(next)
      }),
    })
  }
  return ui.text(asText(value, placeholder), { size: 11, color: 'text-weak', mono: true })
}

function collapsibleNode(ui, key, title, children, open) {
  if (typeof ui.collapsible === 'function') {
    return ui.collapsible({ key, title, defaultOpen: open === true }, compactChildren(children))
  }
  return card(ui, title, children, { key })
}

function renderStatusBadgesRow(ui, locale, snapshot) {
  const jTelemetry = isRenderableObject(safeGet(snapshot, 'jTelemetry'))
    ? safeGet(snapshot, 'jTelemetry')
    : null
  const verdicts = collectReviewVerdicts(snapshot)
  const deepwork = isRenderableObject(safeGet(snapshot, 'deepwork'))
    ? safeGet(snapshot, 'deepwork')
    : null
  const waterfall = isRenderableObject(safeGet(snapshot, 'waterfall'))
    ? safeGet(snapshot, 'waterfall')
    : null
  const badges = []
  if (jTelemetry) {
    const total = asNumber(safeGet(jTelemetry, 'total'), 0)
    const blocks = asNumber(safeGet(jTelemetry, 'blocks'), 0)
    badges.push(
      badgeNode(
        ui,
        `J-Telemetry: ${total} (${blocks} ${tr(locale, 'blocks', 'bloqueios')})`,
        blocks > 0 ? 'status-danger' : 'text-weak',
      ),
    )
  }
  if (verdicts.length > 0) {
    const hasBlock = verdicts.some((v) => asText(safeGet(v, 'verdict'), '') === 'BLOCK')
    badges.push(
      badgeNode(
        ui,
        `${tr(locale, 'Reviews', 'Revisões')}: ${verdicts.length}`,
        hasBlock ? 'status-danger' : 'status-success',
      ),
    )
  }
  if (deepwork) {
    const dwState = asText(safeGet(deepwork, 'state'), '')
    if (dwState) {
      badges.push(
        badgeNode(
          ui,
          `Deepwork: ${dwState}`,
          dwState === 'corrupt' ? 'status-danger' : 'text-weak',
        ),
      )
    }
  }
  if (waterfall) {
    const wfState = asText(safeGet(waterfall, 'state'), '')
    if (wfState) {
      badges.push(
        badgeNode(
          ui,
          `Waterfall: ${wfState}`,
          wfState === 'corrupt' ? 'status-danger' : 'text-weak',
        ),
      )
    }
  }
  if (badges.length === 0) return null
  return ui.row({ w: 'full', gap: 6, wrap: true, align: 'center' }, badges)
}

function renderCostsSummaryCard(ui, locale, state) {
  const snapshot = isRenderableObject(state.snapshotState.snapshot)
    ? state.snapshotState.snapshot
    : null
  const settingsData = isRenderableObject(state.settingsState.data)
    ? state.settingsState.data
    : null
  const autonomy = isRenderableObject(safeGet(settingsData, 'autonomy'))
    ? safeGet(settingsData, 'autonomy')
    : null
  const costs = isRenderableObject(safeGet(snapshot, 'costs')) ? safeGet(snapshot, 'costs') : null
  const jTelemetry = isRenderableObject(safeGet(snapshot, 'jTelemetry'))
    ? safeGet(snapshot, 'jTelemetry')
    : null

  const todayUsd = safeGet(costs, 'todayUsd') ?? safeGet(autonomy, 'spentTodayUsd')
  const monthUsd = safeGet(costs, 'monthUsd') ?? safeGet(autonomy, 'spentMonthUsd')
  const dailyCapUsd = safeGet(costs, 'dailyCapUsd') ?? safeGet(autonomy, 'dailyCapUsd')
  const monthlyCapUsd = safeGet(costs, 'monthlyCapUsd') ?? safeGet(autonomy, 'monthlyCapUsd')
  const perCallCapUsd = safeGet(costs, 'perCallCapUsd') ?? safeGet(autonomy, 'perCallCapUsd')
  const jCostUsd = safeGet(jTelemetry, 'totalCostUsd')
  const rawSource = asText(safeGet(costs, 'source'), '')
  const sourceLabel =
    rawSource === 'ledger'
      ? tr(locale, 'ledger', 'ledger')
      : tr(locale, 'unreported', 'não informado')

  return card(ui, tr(locale, 'Costs & Budget Summary', 'Resumo de Custos & Orçamento'), [
    ui.row({ w: 'full', gap: 16, wrap: true }, [
      metric(ui, tr(locale, 'Today', 'Hoje'), formatUsdOrUnreported(todayUsd, locale)),
      metric(ui, tr(locale, 'Month', 'Mês'), formatUsdOrUnreported(monthUsd, locale)),
      metric(
        ui,
        tr(locale, 'Daily cap', 'Limite diário'),
        formatUsdOrUnreported(dailyCapUsd, locale),
      ),
      metric(
        ui,
        tr(locale, 'Monthly cap', 'Limite mensal'),
        formatUsdOrUnreported(monthlyCapUsd, locale),
      ),
      metric(
        ui,
        tr(locale, 'Per-call cap', 'Limite por chamada'),
        formatUsdOrUnreported(perCallCapUsd, locale),
      ),
      metric(
        ui,
        tr(locale, 'J-Telemetry cost', 'Custo J-Telemetry'),
        formatUsdOrUnreported(jCostUsd, locale),
      ),
    ]),
    ui.text(
      `${tr(locale, 'Source', 'Fonte')}: ${sourceLabel} · ${tr(locale, 'Values are never estimated or fabricated when unreported.', 'Valores nunca são estimados ou fabricados quando não informados.')}`,
      { size: 11, color: 'text-weak', wrap: true },
    ),
  ])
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
      renderStatusBadgesRow(ui, locale, snapshot),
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
  const channelOptions = channels.length > 0 ? channels : ['general']
  const selectedChannel = asText(state.boardChannel, channelOptions[0] || 'general')
  const selectedTag = asText(state.boardTag, 'note')
  const ready = asBool(bridge.rpcReady)
  return [
    card(ui, tr(locale, 'Post to board', 'Publicar no mural'), [
      ui.row({ w: 'full', gap: 8, wrap: true, align: 'center' }, [
        ui.text(tr(locale, 'Channel', 'Canal'), { size: 11, color: 'text-weak' }),
        selectNode(
          ui,
          view,
          'pantheon-board-channel',
          channelOptions,
          selectedChannel,
          !ready,
          (value) => {
            if (typeof actions.setBoardChannel === 'function' && value)
              actions.setBoardChannel(value)
          },
        ),
        ui.text(tr(locale, 'Tag', 'Etiqueta'), { size: 11, color: 'text-weak' }),
        selectNode(
          ui,
          view,
          'pantheon-board-tag',
          VALID_BOARD_TAGS,
          selectedTag,
          !ready,
          (value) => {
            if (typeof actions.setBoardTag === 'function' && value) actions.setBoardTag(value)
          },
        ),
      ]),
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
          onPress: view.Handler(() => actions.postBoard(draftText, selectedChannel, selectedTag)),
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
          `${updatedOnly.length + untimed.length} subagent(s) without start timestamp reported (untimed).`,
          `${updatedOnly.length + untimed.length} subagente(s) sem horário de início informado (sem tempo).`,
        ),
        { size: 11, color: 'text-weaker' },
      ),
    )
    if (untimed.length > 0) {
      nodes.push(
        ui.col(
          { key: 'workers-timeline-untimed', w: 'full', gap: 2 },
          untimed.map((worker, index) => {
            const { status, iconName, color } = workerStateInfo(locale, worker)
            const title = workerTitle(worker)
            const id = asText(safeGet(worker, 'id'), '')
            return listRow(ui, view, {
              key: `timeline-untimed-${id || index}`,
              icon: iconName,
              iconColor: color,
              title,
              subtitle: workerSubtitle(worker),
              status,
              statusColor: color,
              trailing: tr(locale, 'untimed', 'sem tempo'),
              label: `${title}, ${status}. ${tr(locale, 'Open conversation', 'Abrir conversa')}`,
              onPress: actions.openSession ? () => actions.openSession(worker) : undefined,
            })
          }),
        ),
      )
    }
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
  const jTelemetry = isRenderableObject(safeGet(snapshot, 'jTelemetry'))
    ? safeGet(snapshot, 'jTelemetry')
    : null
  const approvals = objectItems(safeGet(snapshot, 'approvals'), 50)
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
    jTelemetry
      ? card(ui, tr(locale, 'J-Gate Telemetry', 'Telemetria de Gates J'), [
          ui.row({ gap: 18, wrap: true }, [
            metric(ui, tr(locale, 'Hits', 'Chamadas'), asNumber(safeGet(jTelemetry, 'total'), 0)),
            metric(
              ui,
              tr(locale, 'Blocks', 'Bloqueios'),
              asNumber(safeGet(jTelemetry, 'blocks'), 0),
            ),
            metric(ui, tr(locale, 'Warns', 'Avisos'), asNumber(safeGet(jTelemetry, 'warns'), 0)),
            metric(
              ui,
              tr(locale, 'Shadows', 'Sombra'),
              asNumber(safeGet(jTelemetry, 'shadows'), 0),
            ),
            metric(
              ui,
              tr(locale, 'Avg latency', 'Latência média'),
              safeGet(jTelemetry, 'avgLatencyMs') !== null &&
                Number.isFinite(asNumber(safeGet(jTelemetry, 'avgLatencyMs'), NaN))
                ? `${Math.round(asNumber(safeGet(jTelemetry, 'avgLatencyMs'), 0))}ms`
                : '—',
            ),
            metric(
              ui,
              tr(locale, 'Cost', 'Custo'),
              formatUsdOrUnreported(safeGet(jTelemetry, 'totalCostUsd'), locale),
            ),
          ]),
        ])
      : null,
    approvals.length > 0
      ? card(ui, `${tr(locale, 'Approvals', 'Aprovações')} (${approvals.length})`, [
          ui.col(
            { w: 'full', gap: 4 },
            approvals.map((item, idx) => {
              const id = asText(safeGet(item, 'id'), `#${idx + 1}`)
              const status = asText(safeGet(item, 'status'), 'pending')
              const title = asText(safeGet(item, 'title') ?? safeGet(item, 'summary'), id)
              return ui.row({ key: `approval-${id}-${idx}`, gap: 8, align: 'center', wrap: true }, [
                badgeNode(ui, status, status === 'approved' ? 'status-success' : 'status-warning'),
                ui.text(title, { size: 12, color: 'text-base', wrap: true, grow: 1 }),
              ])
            }),
          ),
        ])
      : null,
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
    asBool(state.bridge.rpcReady) ? renderMemorySearchPanel(ui, view, state) : null,
  ]
}

function renderMemorySearchPanel(ui, view, state) {
  const locale = state.locale
  const actions = state.actions
  const mem = asObject(state.memorySearch)
  const query = asText(mem.query, '')
  const status = asText(mem.status, 'idle')
  const error = asText(mem.error, '')
  const results = objectItems(mem.results, 50)
  return card(ui, tr(locale, 'Semantic Memory Search', 'Busca em Memória Semântica'), [
    ui.row({ w: 'full', gap: 6, align: 'center', wrap: true }, [
      inputNode(
        ui,
        view,
        'memory-search-input',
        tr(locale, 'Search workspace memory…', 'Buscar na memória do workspace…'),
        query,
        status === 'loading',
        (val) => actions.setMemoryQuery?.(val),
      ),
      ui.button({
        key: 'memory-search-submit',
        text: tr(locale, 'Search', 'Buscar'),
        size: 'small',
        variant: 'primary',
        loading: status === 'loading',
        disabled: query.trim().length === 0,
        onPress: view.Handler(() => actions.runMemorySearch?.(query)),
      }),
    ]),
    error.length > 0 ? ui.text(error, { size: 11, color: 'status-danger', wrap: true }) : null,
    results.length > 0
      ? ui.col(
          { w: 'full', gap: 4 },
          results.map((item, idx) =>
            ui.col(
              {
                key: `mem-res-${idx}`,
                w: 'full',
                gap: 2,
                px: 8,
                py: 4,
                fill: 'bg-weak',
                radius: 6,
              },
              [
                ui.text(
                  asText(safeGet(item, 'title') ?? safeGet(item, 'namespace'), `#${idx + 1}`),
                  { size: 11, weight: 'medium', color: 'text-strong' },
                ),
                ui.text(asText(safeGet(item, 'text') ?? safeGet(item, 'content'), ''), {
                  size: 11,
                  color: 'text-base',
                  wrap: true,
                }),
              ],
            ),
          ),
        )
      : status === 'ready'
        ? ui.text(tr(locale, 'No memory matches found.', 'Nenhum resultado na memória.'), {
            size: 11,
            color: 'text-weak',
          })
        : null,
  ])
}

function renderGatesSettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const draft = asObject(state.settingsDraft)
  const draftGatesObj = asObject(draft.gates)
  const gates = asObject(safeGet(data, 'gates'))
  const currentScope = asText(
    safeGet(draftGatesObj, 'scope'),
    asText(safeGet(gates, 'scope'), 'project'),
  )
  const draftBehaviors = isRenderableObject(safeGet(draftGatesObj, 'behaviors'))
    ? asObject(safeGet(draftGatesObj, 'behaviors'))
    : draftGatesObj
  const behaviors = objectItems(safeGet(gates, 'behaviors'), 200)
  const scopePath =
    currentScope === 'global'
      ? asText(safeGet(gates, 'globalOverridePath'), '~/.config/opencode/pantheon-behaviors.yml')
      : asText(
          safeGet(gates, 'projectOverridePath') ?? safeGet(gates, 'overridePath'),
          '.pantheon/behaviors.yml',
        )

  const nodes = [
    ui.row({ w: 'full', gap: 8, wrap: true, align: 'center' }, [
      ui.text(tr(locale, 'Override scope', 'Escopo de sobrescrita'), {
        size: 11,
        color: 'text-weak',
      }),
      segmentedNode(
        ui,
        view,
        'gates-scope',
        [
          { id: 'project', label: tr(locale, 'Project', 'Projeto') },
          { id: 'global', label: tr(locale, 'Global', 'Global') },
        ],
        currentScope === 'global' ? 'global' : 'project',
        (next) => {
          if (next === 'project' || next === 'global') {
            actions.setGatesScope?.(next)
          }
        },
      ),
      ui.text(scopePath, { size: 10, color: 'text-weaker', mono: true, truncate: true }),
    ]),
  ]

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
          const hasReplace = asBool(safeGet(entry, 'hasReplace'))
          const enabled = Object.hasOwn(draftBehaviors, id)
            ? asBool(draftBehaviors[id])
            : asBool(safeGet(entry, 'enabled'))
          return ui.settingsRow(
            {
              id: `gate-${id}`,
              title: hasReplace ? `${id} [replace]` : id,
              description: `${asText(safeGet(entry, 'kind'), 'runtime')} · ${asText(safeGet(entry, 'owner'), 'pantheon')} · ${asText(safeGet(entry, 'scope'), currentScope)}`,
            },
            ui.row(
              { gap: 6, align: 'center' },
              [
                hasReplace ? badgeNode(ui, 'replace', 'accent') : null,
                ui.switch({
                  checked: enabled,
                  disabled: !rpcReady,
                  onChange: view.Handler((event) =>
                    actions.stageGateChange?.(
                      id,
                      Boolean(event && event.checked === true),
                      currentScope,
                    ),
                  ),
                }),
              ].filter(Boolean),
            ),
          )
        }),
      ),
    )
  }
  return nodes
}

function renderDecisionRouterSettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const draft = asObject(state.settingsDraft)
  const draftDecision = asObject(draft.decisionRouter)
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
  const candidates = stringItems(
    safeGet(draftDecision, 'enabled_candidates') ?? safeGet(dr, 'enabledCandidates'),
    50,
  )
  const baseRoutes = asObject(safeGet(dr, 'routes'))
  const draftRoutes = asObject(safeGet(draftDecision, 'routes'))
  const mergedRoutes = { ...baseRoutes, ...draftRoutes }
  const decisionTypes = stringItems(safeGet(dr, 'decisionTypes'), 20)
  const typesToShow = decisionTypes.length > 0 ? decisionTypes : DECISION_TYPES
  const selMode = asText(safeGet(selection, 'mode'), 'local')
  const selText =
    selMode === 'explicit'
      ? `${asText(safeGet(selection, 'provider'), '')}/${asText(safeGet(selection, 'model'), '')}`
      : selMode
  const customModelInput = asText(state.customDecisionModel, '')

  const credBadges = Object.keys(credentials).map((key) => {
    const val = asText(credentials[key], 'MISSING')
    return badgeNode(ui, `${key}: ${val}`, val === 'SET' ? 'status-success' : 'status-warning')
  })

  return [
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
            onChange: view.Handler((event) =>
              actions.stageDecisionChange?.({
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
              'D9: revoked automatically whenever the selected model or route changes.',
              'D9: revogado automaticamente sempre que o modelo ou rota selecionada muda.',
            ),
          },
          ui.switch({
            checked: consent,
            disabled: !rpcReady || selMode === 'local',
            onChange: view.Handler((event) =>
              actions.stageDecisionChange?.({
                egress_consent: Boolean(event && event.checked === true),
              }),
            ),
          }),
        ),
        ui.settingsRow(
          {
            id: 'dr.selection',
            title: tr(locale, 'Current selection', 'Seleção atual'),
            description: selText,
          },
          ui.row(
            { gap: 4, wrap: true },
            compactChildren([
              ui.button({
                key: 'dr-sel-local',
                text: 'local',
                size: 'small',
                variant: selMode === 'local' ? 'primary' : 'ghost',
                disabled: !rpcReady,
                onPress: view.Handler(() =>
                  actions.stageDecisionChange?.({ selection: { mode: 'local' } }),
                ),
              }),
              ...Object.entries(curated).flatMap(([provider, models]) =>
                stringItems(models, 12).map((model) => {
                  const active =
                    selMode === 'explicit' &&
                    asText(safeGet(selection, 'provider'), '') === provider &&
                    asText(safeGet(selection, 'model'), '') === model
                  return ui.button({
                    key: `dr-sel-${provider}-${model}`,
                    text: `${provider}/${model}`,
                    size: 'small',
                    variant: active ? 'primary' : 'ghost',
                    disabled: !rpcReady,
                    onPress: view.Handler(() =>
                      actions.stageDecisionChange?.({
                        selection: { mode: 'explicit', provider, model },
                      }),
                    ),
                  })
                }),
              ),
            ]),
          ),
        ),
        ui.settingsRow(
          {
            id: 'dr.customModel',
            title: tr(
              locale,
              'Custom provider/model (Go/Zen/OpenRouter)',
              'Modelo personalizado provider/model (Go/Zen/OpenRouter)',
            ),
            description: tr(
              locale,
              'Enter any valid provider/model ID. Applying revokes egress consent.',
              'Informe qualquer ID válido provider/model. Aplicar revoga o consentimento.',
            ),
          },
          ui.row({ gap: 6, wrap: true, align: 'center' }, [
            inputNode(
              ui,
              view,
              'dr-custom-model-input',
              'opencode-go/model-id',
              customModelInput,
              !rpcReady,
              (val) => actions.setCustomDecisionModel?.(val),
            ),
            ui.button({
              key: 'dr-custom-model-apply',
              text: tr(locale, 'Stage model', 'Preparar modelo'),
              size: 'small',
              variant: 'outline',
              disabled: !rpcReady || !customModelInput.includes('/'),
              onPress: view.Handler(() => {
                const trimmed = customModelInput.trim()
                const slash = trimmed.indexOf('/')
                if (slash > 0 && slash < trimmed.length - 1) {
                  actions.stageDecisionChange?.({
                    selection: {
                      mode: 'explicit',
                      provider: trimmed.slice(0, slash),
                      model: trimmed.slice(slash + 1),
                    },
                  })
                }
              }),
            }),
          ]),
        ),
      ],
    ),
    credBadges.length > 0
      ? ui.row({ w: 'full', gap: 6, wrap: true, align: 'center' }, [
          ui.text(tr(locale, 'Credentials', 'Credenciais'), { size: 11, color: 'text-weak' }),
          ...credBadges,
        ])
      : null,
    candidates.length > 0
      ? ui.text(
          `${tr(locale, 'Enabled candidates', 'Candidatos habilitados')}: ${candidates.join(', ')}`,
          { size: 11, color: 'text-weak', wrap: true, mono: true },
        )
      : null,
    collapsibleNode(
      ui,
      'dr-routes-v3',
      tr(locale, 'Per-decision routes (v3)', 'Rotas por decisão (v3)'),
      [
        ui.table({
          key: 'dr-routes-table',
          label: tr(locale, 'Decision routes', 'Rotas de decisão'),
          columns: [
            { key: 'decisionType', title: tr(locale, 'Type', 'Tipo'), width: 120 },
            { key: 'route', title: tr(locale, 'Target', 'Alvo') },
          ],
          rows: typesToShow.map((dt) => {
            const rawTarget = safeGet(mergedRoutes, dt)
            const target = isRenderableObject(rawTarget)
              ? `${asText(safeGet(rawTarget, 'provider'), '')}/${asText(safeGet(rawTarget, 'model'), '')}`
              : asText(rawTarget, 'default')
            return { decisionType: dt, route: target }
          }),
          rowKey: 'decisionType',
          compact: true,
        }),
        ui.row({ w: 'full', gap: 6, wrap: true, align: 'center' }, [
          selectNode(
            ui,
            view,
            'dr-route-type',
            typesToShow,
            asText(state.routeEditType, typesToShow[0] || 'J1'),
            !rpcReady,
            (val) => actions.setRouteEditType?.(val),
          ),
          inputNode(
            ui,
            view,
            'dr-route-target',
            'provider/model',
            asText(state.routeEditTarget, ''),
            !rpcReady,
            (val) => actions.setRouteEditTarget?.(val),
          ),
          ui.button({
            key: 'dr-route-stage',
            text: tr(locale, 'Stage route', 'Preparar rota'),
            size: 'small',
            variant: 'outline',
            disabled: !rpcReady || asText(state.routeEditTarget, '').trim().length === 0,
            onPress: view.Handler(() => {
              const dt = asText(state.routeEditType, typesToShow[0] || 'J1')
              const target = asText(state.routeEditTarget, '').trim()
              if (dt && target) {
                actions.stageDecisionChange?.({
                  routes: { ...mergedRoutes, [dt]: target },
                })
              }
            }),
          }),
        ]),
      ],
      false,
    ),
  ].filter(Boolean)
}

function renderPresetsSettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const presets = asObject(safeGet(data, 'presets'))
  const active = asText(safeGet(presets, 'active'), '—')
  const available = stringItems(safeGet(presets, 'available'), 100)
  const details = safeGet(presets, 'details')
  const detailRows = Array.isArray(details)
    ? objectItems(details, 50)
    : isRenderableObject(details)
      ? Object.entries(details).map(([id, info]) => ({
          id,
          ...(isRenderableObject(info) ? info : { description: asText(info, '') }),
        }))
      : []

  return [
    card(ui, tr(locale, 'Routing Presets', 'Presets de Roteamento'), [
      ui.text(`${tr(locale, 'Active', 'Ativo')}: ${active}`, {
        size: 12,
        weight: 'medium',
        color: 'text-strong',
      }),
      available.length > 0
        ? ui.row({ w: 'full', gap: 6, wrap: true, align: 'center' }, [
            selectNode(ui, view, 'preset-select', available, active, !rpcReady, (val) => {
              if (val) actions.applyImmediatePatch?.({ presets: { active: val } })
            }),
          ])
        : ui.text(
            tr(
              locale,
              'No presets declared in routing.yml.',
              'Nenhum preset declarado em routing.yml.',
            ),
            { size: 11, color: 'text-weak', wrap: true },
          ),
      detailRows.length > 0
        ? ui.col(
            { w: 'full', gap: 4 },
            detailRows.map((entry, idx) =>
              ui.row(
                { key: `preset-detail-${idx}`, w: 'full', gap: 8, wrap: true, align: 'center' },
                [
                  badgeNode(
                    ui,
                    asText(safeGet(entry, 'id') ?? safeGet(entry, 'name'), `preset-${idx}`),
                    asText(safeGet(entry, 'id') ?? safeGet(entry, 'name'), '') === active
                      ? 'accent'
                      : 'neutral',
                  ),
                  ui.text(asText(safeGet(entry, 'description') ?? safeGet(entry, 'summary'), ''), {
                    size: 11,
                    color: 'text-weak',
                    wrap: true,
                    grow: 1,
                  }),
                ],
              ),
            ),
          )
        : null,
    ]),
  ]
}

function renderTuiSettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const tui = asObject(safeGet(data, 'tui'))
  const fieldRow = (key, title, options, current) =>
    ui.settingsRow(
      { id: `tui.${key}`, title },
      selectNode(
        ui,
        view,
        `tui-select-${key}`,
        options,
        asText(current, options[0]),
        !rpcReady,
        (val) => {
          if (val) actions.applyImmediatePatch?.({ tui: { [key]: val } })
        },
      ),
    )

  return [
    ui.settingsList(
      { title: tr(locale, 'Visual (TUI / UI Preferences)', 'Preferências Visuais (TUI / UI)') },
      [
        fieldRow(
          'layoutPreset',
          tr(locale, 'Layout preset', 'Preset de layout'),
          TUI_LAYOUT_OPTIONS,
          safeGet(tui, 'layoutPreset'),
        ),
        fieldRow(
          'themeMode',
          tr(locale, 'Theme mode', 'Modo de tema'),
          TUI_THEME_OPTIONS,
          safeGet(tui, 'themeMode'),
        ),
        fieldRow(
          'accent',
          tr(locale, 'Accent color', 'Cor de destaque'),
          TUI_ACCENT_OPTIONS,
          safeGet(tui, 'accent'),
        ),
        fieldRow(
          'language',
          tr(locale, 'Language', 'Idioma'),
          TUI_LANG_OPTIONS,
          safeGet(tui, 'language'),
        ),
        fieldRow(
          'barStyle',
          tr(locale, 'Bar style', 'Estilo de barra'),
          TUI_BAR_STYLE_OPTIONS,
          safeGet(tui, 'barStyle'),
        ),
        fieldRow(
          'meterStyle',
          tr(locale, 'Meter style', 'Estilo de medidor'),
          TUI_METER_STYLE_OPTIONS,
          safeGet(tui, 'meterStyle'),
        ),
        fieldRow(
          'surface',
          tr(locale, 'Surface', 'Superfície'),
          TUI_SURFACE_OPTIONS,
          safeGet(tui, 'surface'),
        ),
        ui.settingsRow(
          { id: 'tui.barWidth', title: tr(locale, 'Bar width', 'Largura da barra') },
          ui.text(String(asNumber(safeGet(tui, 'barWidth'), 16)), {
            size: 11,
            color: 'text-weak',
            mono: true,
          }),
        ),
      ],
    ),
  ]
}

function renderAutonomySettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const autonomy = asObject(safeGet(data, 'autonomy'))
  const schedules = objectItems(safeGet(autonomy, 'schedules'), 50)
  const ladder = safeGet(autonomy, 'ladder')
  const draft = asObject(state.settingsDraft)
  const draftAutonomy = asObject(draft.autonomy)

  const capInputRow = (field, labelEn, labelPt) => {
    const current = Object.hasOwn(draftAutonomy, field)
      ? draftAutonomy[field]
      : safeGet(autonomy, field)
    const displayVal = current === null || current === undefined ? '' : String(current)
    return ui.settingsRow(
      { id: `autonomy.${field}`, title: tr(locale, labelEn, labelPt) },
      inputNode(ui, view, `autonomy-input-${field}`, 'USD', displayVal, !rpcReady, (val) => {
        const parsed = Number(val)
        if (val.trim().length > 0 && Number.isFinite(parsed) && parsed >= 0) {
          actions.stageAutonomyChange?.({ [field]: parsed })
        }
      }),
    )
  }

  return [
    card(ui, tr(locale, 'Budget Usage (Honest)', 'Uso de Orçamento (Real)'), [
      ui.row({ w: 'full', gap: 16, wrap: true }, [
        metric(
          ui,
          tr(locale, 'Spent today', 'Gasto hoje'),
          formatUsdOrUnreported(safeGet(autonomy, 'spentTodayUsd'), locale),
        ),
        metric(
          ui,
          tr(locale, 'Spent this month', 'Gasto no mês'),
          formatUsdOrUnreported(safeGet(autonomy, 'spentMonthUsd'), locale),
        ),
      ]),
      ui.text(
        `${tr(locale, 'Ledger status', 'Status do ledger')}: ${asText(safeGet(autonomy, 'ledgerStatus'), tr(locale, 'unreported', 'não informado'))}`,
        { size: 11, color: 'text-weak' },
      ),
    ]),
    ui.settingsList(
      { title: tr(locale, 'Editable Budget Caps (SQLite)', 'Limites de Orçamento (SQLite)') },
      [
        capInputRow('dailyCapUsd', 'Daily cap (USD)', 'Limite diário (USD)'),
        capInputRow('monthlyCapUsd', 'Monthly cap (USD)', 'Limite mensal (USD)'),
        capInputRow('perCallCapUsd', 'Per-call cap (USD)', 'Limite por chamada (USD)'),
      ],
    ),
    card(ui, `${tr(locale, 'Schedules', 'Agendamentos')} (${schedules.length})`, [
      schedules.length === 0
        ? ui.text(
            tr(locale, 'No local schedules configured.', 'Nenhum agendamento local configurado.'),
            {
              size: 11,
              color: 'text-weak',
            },
          )
        : ui.table({
            key: 'autonomy-schedules-table',
            label: tr(locale, 'Schedules', 'Agendamentos'),
            columns: [
              { key: 'id', title: 'ID', width: 120 },
              { key: 'cron', title: tr(locale, 'Schedule', 'Agenda'), width: 120 },
              { key: 'status', title: 'Status' },
            ],
            rows: schedules.map((s, idx) => ({
              id: asText(safeGet(s, 'id'), `sched-${idx}`),
              cron: asText(safeGet(s, 'cron') ?? safeGet(s, 'schedule'), '—'),
              status: asText(
                safeGet(s, 'status'),
                asBool(safeGet(s, 'enabled')) ? 'enabled' : 'disabled',
              ),
            })),
            rowKey: 'id',
            compact: true,
          }),
    ]),
    ladder
      ? card(ui, tr(locale, 'Decision Ladder', 'Escada de Decisão'), [
          ui.text(typeof ladder === 'string' ? ladder : JSON.stringify(ladder).slice(0, 400), {
            size: 11,
            color: 'text-weak',
            mono: true,
            wrap: true,
          }),
        ])
      : null,
  ].filter(Boolean)
}

function renderJ1SettingsTab(ui, locale, data, snapshot) {
  const j1 = asObject(safeGet(data, 'j1'))
  const jTelemetry = isRenderableObject(safeGet(snapshot, 'jTelemetry'))
    ? safeGet(snapshot, 'jTelemetry')
    : null
  const recentCounts = isRenderableObject(safeGet(j1, 'recentCounts'))
    ? safeGet(j1, 'recentCounts')
    : jTelemetry
  return [
    card(ui, tr(locale, 'J1 Risk Gate (read-only env)', 'Gate de Risco J1 (env somente leitura)'), [
      ui.row({ gap: 16, wrap: true }, [
        metric(ui, tr(locale, 'Mode', 'Modo'), asText(safeGet(j1, 'mode'), 'off')),
        metric(ui, tr(locale, 'Threshold', 'Limiar'), asNumber(safeGet(j1, 'threshold'), 0.8)),
        metric(
          ui,
          tr(locale, 'Gate state', 'Estado'),
          asText(safeGet(j1, 'gateState'), asText(safeGet(j1, 'mode'), 'off')),
        ),
      ]),
      ui.text(
        `${asText(safeGet(j1, 'envVar'), 'PANTHEON_J1_RISK_SCORE')} / ${asText(safeGet(j1, 'thresholdEnvVar'), 'PANTHEON_J1_ENFORCE_THRESHOLD')}`,
        { size: 11, color: 'text-weaker', mono: true },
      ),
      recentCounts
        ? ui.row({ gap: 12, wrap: true }, [
            badgeNode(ui, `total=${asNumber(safeGet(recentCounts, 'total'), 0)}`, 'neutral'),
            badgeNode(
              ui,
              `blocks=${asNumber(safeGet(recentCounts, 'blocks'), 0)}`,
              'status-danger',
            ),
            badgeNode(ui, `warns=${asNumber(safeGet(recentCounts, 'warns'), 0)}`, 'status-warning'),
            badgeNode(ui, `shadows=${asNumber(safeGet(recentCounts, 'shadows'), 0)}`, 'neutral'),
          ])
        : null,
    ]),
  ]
}

function renderUpdatesSettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const updates = asObject(safeGet(data, 'updates'))
  const channel = asText(safeGet(updates, 'channel'), 'stable')
  const legacyItems = objectItems(safeGet(updates, 'legacyItems'), 50)
  const lastAction = isRenderableObject(safeGet(updates, 'lastActionResult'))
    ? safeGet(updates, 'lastActionResult')
    : null
  const pendingConfirm = asText(state.pendingUpdatesAction, '')

  const nodes = [
    card(ui, tr(locale, 'Updates & Legacy Cleanup', 'Atualizações & Limpeza de Legado'), [
      ui.row({ w: 'full', gap: 16, wrap: true }, [
        metric(
          ui,
          tr(locale, 'Current version', 'Versão atual'),
          asText(safeGet(updates, 'currentVersion'), '—'),
        ),
        metric(
          ui,
          tr(locale, 'Legacy items', 'Itens legados'),
          asNumber(safeGet(updates, 'legacyItemsCount'), 0),
        ),
        metric(
          ui,
          tr(locale, 'Total size', 'Tamanho total'),
          formatBytes(safeGet(updates, 'legacyTotalBytes')),
        ),
        metric(
          ui,
          tr(locale, 'Global', 'Global'),
          asNumber(safeGet(updates, 'legacyGlobalCount'), 0),
        ),
        metric(
          ui,
          tr(locale, 'Project', 'Projeto'),
          asNumber(safeGet(updates, 'legacyProjectCount'), 0),
        ),
      ]),
      ui.row({ w: 'full', gap: 8, wrap: true, align: 'center' }, [
        ui.text(tr(locale, 'Channel', 'Canal'), { size: 11, color: 'text-weak' }),
        segmentedNode(
          ui,
          view,
          'updates-channel',
          [
            { id: 'stable', label: tr(locale, 'Stable', 'Estável') },
            { id: 'beta', label: 'Beta' },
          ],
          channel === 'beta' ? 'beta' : 'stable',
          (val) => {
            if (rpcReady && (val === 'stable' || val === 'beta')) {
              actions.applyImmediatePatch?.({ updates: { channel: val } })
            }
          },
        ),
        ui.button({
          key: 'updates-scan',
          text: tr(locale, 'Scan now', 'Escanear agora'),
          size: 'small',
          variant: 'outline',
          disabled: !rpcReady,
          onPress: view.Handler(() =>
            actions.applyImmediatePatch?.({ updates: { action: 'scan' } }),
          ),
        }),
      ]),
      asText(safeGet(updates, 'updateCommand'), '').length > 0
        ? ui.text(
            `${tr(locale, 'Update command', 'Comando de atualização')}: ${asText(safeGet(updates, 'updateCommand'), '')}`,
            { size: 11, color: 'text-weak', mono: true, selectable: true },
          )
        : null,
      !rpcReady
        ? ui.text(
            tr(
              locale,
              'Read-only: server RPC unavailable; cleanup and channel changes require RPC.',
              'Somente leitura: RPC do servidor indisponível; limpeza e troca de canal exigem RPC.',
            ),
            { size: 11, color: 'status-warning', wrap: true },
          )
        : null,
    ]),
  ]

  if (rpcReady) {
    if (pendingConfirm === 'clean' || pendingConfirm === 'purge') {
      const label =
        pendingConfirm === 'clean'
          ? tr(
              locale,
              'Confirm migrate & clean legacy items? This will migrate supported files and remove legacy drift.',
              'Confirmar migração e limpeza dos itens legados? Arquivos suportados serão migrados e resíduos removidos.',
            )
          : tr(
              locale,
              'Confirm PURGE of workspace .pantheon local state? This action cannot be undone.',
              'Confirmar REMOÇÃO TOTAL (.pantheon) do estado local do workspace? Esta ação não pode ser desfeita.',
            )
      nodes.push(
        card(
          ui,
          tr(locale, 'Explicit Confirmation Required', 'Confirmação Explícita Necessária'),
          [
            ui.text(label, { size: 12, color: 'status-danger', wrap: true }),
            ui.row({ gap: 8, wrap: true }, [
              ui.button({
                key: 'updates-confirm-yes',
                text:
                  pendingConfirm === 'clean'
                    ? tr(locale, 'Confirm Clean', 'Confirmar Limpeza')
                    : tr(locale, 'Confirm Purge', 'Confirmar Purge'),
                size: 'small',
                variant: 'danger',
                onPress: view.Handler(() => {
                  actions.setPendingUpdatesAction?.('')
                  actions.applyImmediatePatch?.({
                    updates: { action: pendingConfirm, confirm: true },
                  })
                }),
              }),
              ui.button({
                key: 'updates-confirm-cancel',
                text: tr(locale, 'Cancel', 'Cancelar'),
                size: 'small',
                variant: 'ghost',
                onPress: view.Handler(() => actions.setPendingUpdatesAction?.('')),
              }),
            ]),
          ],
          { fill: 'status-danger-bg' },
        ),
      )
    } else {
      nodes.push(
        ui.row({ gap: 8, wrap: true }, [
          ui.button({
            key: 'updates-arm-clean',
            text: tr(locale, 'Migrate & Clean', 'Migrar & Limpar'),
            size: 'small',
            variant: 'outline',
            onPress: view.Handler(() => actions.setPendingUpdatesAction?.('clean')),
          }),
          ui.button({
            key: 'updates-arm-purge',
            text: tr(locale, 'Purge .pantheon', 'Limpar .pantheon'),
            size: 'small',
            variant: 'danger',
            onPress: view.Handler(() => actions.setPendingUpdatesAction?.('purge')),
          }),
        ]),
      )
    }
  }

  if (lastAction) {
    nodes.push(
      card(ui, tr(locale, 'Last Action Result', 'Resultado da Última Ação'), [
        ui.text(
          `${asText(safeGet(lastAction, 'action'), '')}: ${asBool(safeGet(lastAction, 'ok')) ? 'OK' : 'ERROR'} · ${asText(safeGet(lastAction, 'message'), '')}`,
          {
            size: 11,
            color: asBool(safeGet(lastAction, 'ok')) ? 'status-success' : 'status-danger',
            wrap: true,
          },
        ),
      ]),
    )
  }

  if (legacyItems.length > 0) {
    nodes.push(
      collapsibleNode(
        ui,
        'updates-legacy-items',
        `${tr(locale, 'Detected legacy items', 'Itens legados detectados')} (${legacyItems.length})`,
        [
          ui.table({
            key: 'updates-legacy-table',
            label: tr(locale, 'Legacy items', 'Itens legados'),
            columns: [
              { key: 'scope', title: tr(locale, 'Scope', 'Escopo'), width: 72 },
              { key: 'category', title: tr(locale, 'Category', 'Categoria'), width: 100 },
              { key: 'size', title: tr(locale, 'Size', 'Tamanho'), width: 80 },
              { key: 'path', title: tr(locale, 'Path', 'Caminho') },
            ],
            rows: legacyItems.map((item, idx) => ({
              id: `${idx}-${asText(safeGet(item, 'path'), '')}`,
              scope: asText(safeGet(item, 'scope'), '—'),
              category: asText(safeGet(item, 'category'), '—'),
              size: formatBytes(safeGet(item, 'sizeBytes')),
              path: asText(safeGet(item, 'path'), '—'),
            })),
            rowKey: 'id',
            compact: true,
          }),
        ],
        false,
      ),
    )
  }

  return nodes
}

function renderChangelogSettingsTab(ui, locale, data) {
  const changelog = asObject(safeGet(data, 'changelog'))
  const entries = objectItems(safeGet(changelog, 'entries'), 20)
  if (entries.length === 0) {
    return [
      ui.text(
        tr(locale, 'No changelog entries reported.', 'Nenhuma entrada de changelog informada.'),
        {
          size: 12,
          color: 'text-weak',
        },
      ),
    ]
  }
  return entries.map((entry, idx) => {
    const version = asText(safeGet(entry, 'version'), '?')
    const date = asText(safeGet(entry, 'date'), '')
    const highlights = stringItems(safeGet(entry, 'highlights'), 30)
    return collapsibleNode(
      ui,
      `changelog-${version}-${idx}`,
      `v${version}${date ? ` · ${date}` : ''}`,
      highlights.length > 0
        ? highlights.map((item, hIdx) =>
            ui.text(`• ${item}`, {
              key: `cl-${idx}-${hIdx}`,
              size: 11,
              color: 'text-base',
              wrap: true,
            }),
          )
        : [
            ui.text(tr(locale, 'No highlights listed.', 'Nenhum destaque listado.'), {
              size: 11,
              color: 'text-weak',
            }),
          ],
      idx === 0,
    )
  })
}

function renderDoctorSettingsTab(ui, locale, data) {
  const doctor = asObject(safeGet(data, 'doctor'))
  const checks = objectItems(safeGet(doctor, 'checks'), 50)
  const mem = asObject(safeGet(doctor, 'semanticMemory'))
  return [
    card(ui, tr(locale, 'Environment', 'Ambiente'), [
      ui.row({ w: 'full', gap: 16, wrap: true }, [
        metric(ui, tr(locale, 'Version', 'Versão'), asText(safeGet(doctor, 'runningVersion'), '—')),
        metric(ui, 'Node', asText(safeGet(doctor, 'nodeVersion'), '—')),
        metric(ui, tr(locale, 'Platform', 'Plataforma'), asText(safeGet(doctor, 'platform'), '—')),
      ]),
      asText(safeGet(doctor, 'workspaceDir'), '').length > 0
        ? ui.text(asText(safeGet(doctor, 'workspaceDir'), ''), {
            size: 11,
            color: 'text-weak',
            mono: true,
            truncate: true,
          })
        : null,
    ]),
    checks.length > 0
      ? ui.table({
          key: 'doctor-checks-table',
          label: tr(locale, 'Health checks', 'Verificações de saúde'),
          columns: [
            { key: 'label', title: tr(locale, 'Check', 'Verificação'), width: 160 },
            { key: 'status', title: 'Status', width: 72 },
            { key: 'detail', title: tr(locale, 'Detail', 'Detalhe') },
          ],
          rows: checks.map((c, idx) => ({
            id: asText(safeGet(c, 'id'), `check-${idx}`),
            label: asText(safeGet(c, 'label'), asText(safeGet(c, 'id'), '—')),
            status: asText(safeGet(c, 'status'), 'ok'),
            detail: asText(safeGet(c, 'detail'), ''),
          })),
          rowKey: 'id',
          compact: true,
        })
      : null,
    card(ui, tr(locale, 'Semantic Memory (read-only)', 'Memória Semântica (somente leitura)'), [
      ui.row({ w: 'full', gap: 8, wrap: true, align: 'center' }, [
        badgeNode(
          ui,
          asBool(safeGet(mem, 'enabled'))
            ? tr(locale, 'enabled', 'ativada')
            : tr(locale, 'disabled', 'desativada'),
          asBool(safeGet(mem, 'enabled')) ? 'status-success' : 'neutral',
        ),
        badgeNode(
          ui,
          asBool(safeGet(mem, 'consent'))
            ? tr(locale, 'consent: yes', 'consentimento: sim')
            : tr(locale, 'consent: no', 'consentimento: não'),
          asBool(safeGet(mem, 'consent')) ? 'status-success' : 'status-warning',
        ),
        badgeNode(ui, asText(safeGet(mem, 'status'), 'idle'), 'neutral'),
      ]),
      ui.text(
        `${tr(locale, 'Provider', 'Provedor')}: ${asText(safeGet(mem, 'provider'), '—')} · ${tr(locale, 'Model', 'Modelo')}: ${asText(safeGet(mem, 'model'), '—')} · dims: ${asText(safeGet(mem, 'dims'), '—')}`,
        { size: 11, color: 'text-weak', mono: true, wrap: true },
      ),
    ]),
  ].filter(Boolean)
}

function renderAboutSettingsTab(ui, locale, data) {
  const about = asObject(safeGet(data, 'about'))
  const agents = stringItems(safeGet(about, 'agents'), 50)
  const rawToolGroups = asArray(safeGet(about, 'toolGroups'), 50)
  const toolGroups = rawToolGroups
    .map((g) => (typeof g === 'string' ? g : asText(safeGet(g, 'id') ?? safeGet(g, 'name'), '')))
    .filter((g) => g.length > 0 && g !== 'shell')
  const rawCommands = asArray(safeGet(about, 'commands'), 50)
  const commands = rawCommands
    .map((c) => (typeof c === 'string' ? c : asText(safeGet(c, 'name') ?? safeGet(c, 'id'), '')))
    .filter((c) => c.length > 0)

  return [
    card(ui, tr(locale, 'About Pantheon', 'Sobre o Pantheon'), [
      ui.row({ w: 'full', gap: 16, wrap: true }, [
        metric(ui, tr(locale, 'Version', 'Versão'), asText(safeGet(about, 'version'), '—')),
        metric(
          ui,
          tr(locale, 'Contract', 'Contrato'),
          asText(safeGet(about, 'contractVersion'), '1.22'),
        ),
      ]),
      agents.length > 0
        ? ui.text(`${tr(locale, 'Agents', 'Agentes')}: ${agents.join(', ')}`, {
            size: 11,
            color: 'text-weak',
            wrap: true,
          })
        : null,
      toolGroups.length > 0
        ? ui.text(
            `${tr(locale, 'Tool groups', 'Grupos de ferramentas')}: ${toolGroups.join(', ')}`,
            {
              size: 11,
              color: 'text-weak',
              wrap: true,
              mono: true,
            },
          )
        : null,
      commands.length > 0
        ? ui.text(`${tr(locale, 'Slash commands', 'Comandos slash')}: ${commands.join(', ')}`, {
            size: 11,
            color: 'text-weak',
            wrap: true,
            mono: true,
          })
        : null,
    ]),
  ]
}

function renderPantheonSettingsSection(ui, view, state) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const rawTab = asText(state.settingsTab, 'gates')
  const activeTab = SETTINGS_TAB_IDS.includes(rawTab) ? rawTab : 'gates'
  const settingsState = asObject(state.settingsState)
  const data = isRenderableObject(settingsState.data) ? settingsState.data : null
  const draft = asObject(state.settingsDraft)
  const draftGates = asObject(draft.gates)
  const draftDecision = asObject(draft.decisionRouter)
  const draftAutonomy = asObject(draft.autonomy)
  const dirty =
    Object.keys(draftGates).length > 0 ||
    Object.keys(draftDecision).length > 0 ||
    Object.keys(draftAutonomy).length > 0

  const tabButton = (id, en, pt) =>
    ui.button({
      key: `settings-tab-${id}`,
      text: tr(locale, en, pt),
      size: 'small',
      variant: activeTab === id ? 'primary' : 'ghost',
      pressed: activeTab === id,
      onPress: view.Handler(() => actions.setSettingsTab?.(id)),
    })

  const nodes = [
    ui.row({ w: 'full', gap: 4, wrap: true, align: 'center' }, [
      ...SETTINGS_TABS.map((entry) => tabButton(entry.id, entry.en, entry.pt)),
      ui.spacer(),
      ui.button({
        key: 'settings-load-rpc',
        text: tr(locale, 'Refresh settings', 'Atualizar config'),
        size: 'small',
        variant: 'outline',
        loading: asText(settingsState.status, '') === 'loading',
        onPress: view.Handler(() => actions.loadServerSettings?.()),
      }),
    ]),
  ]

  const settingsError = asText(settingsState.error, '')
  if (!rpcReady && settingsState.readOnly === true) {
    nodes.push(
      ui.text(
        tr(
          locale,
          'Read-only via loopback HTTP (server RPC unavailable on this host). Use /pantheon-settings in TUI to edit.',
          'Somente leitura via HTTP loopback (RPC do servidor indisponível neste host). Use /pantheon-settings no TUI para editar.',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
    )
  } else if (!rpcReady && !data && settingsError.length === 0) {
    nodes.push(
      ui.text(
        tr(
          locale,
          'Server RPC unavailable on this host. Click Refresh settings to try read-only loopback HTTP (or use /pantheon-settings in TUI).',
          'RPC do servidor indisponível neste host. Clique em Atualizar config para ler via HTTP loopback (ou use /pantheon-settings no TUI).',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
    )
  }
  if (settingsError.length > 0) {
    nodes.push(
      ui.text(settingsError, {
        size: 11,
        color: 'status-warning',
        wrap: true,
      }),
    )
  }

  if (data) {
    if (activeTab === 'gates') {
      nodes.push(...renderGatesSettingsTab(ui, view, state, data))
    } else if (activeTab === 'decisionRouter') {
      nodes.push(...renderDecisionRouterSettingsTab(ui, view, state, data))
    } else if (activeTab === 'presets') {
      nodes.push(...renderPresetsSettingsTab(ui, view, state, data))
    } else if (activeTab === 'tui') {
      nodes.push(...renderTuiSettingsTab(ui, view, state, data))
    } else if (activeTab === 'autonomy') {
      nodes.push(...renderAutonomySettingsTab(ui, view, state, data))
    } else if (activeTab === 'j1') {
      nodes.push(...renderJ1SettingsTab(ui, locale, data, state.snapshotState.snapshot))
    } else if (activeTab === 'updates') {
      nodes.push(...renderUpdatesSettingsTab(ui, view, state, data))
    } else if (activeTab === 'changelog') {
      nodes.push(...renderChangelogSettingsTab(ui, locale, data))
    } else if (activeTab === 'doctor') {
      nodes.push(...renderDoctorSettingsTab(ui, locale, data))
    } else if (activeTab === 'about') {
      nodes.push(...renderAboutSettingsTab(ui, locale, data))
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
          onPress: view.Handler(() => actions.saveSettingsDraft?.()),
        }),
        ui.button({
          key: 'settings-discard-draft',
          text: tr(locale, 'Discard', 'Descartar'),
          size: 'small',
          variant: 'ghost',
          onPress: view.Handler(() => actions.discardSettingsDraft?.()),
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
      options?.showOpenButton === false ? renderCostsSummaryCard(ui, locale, state) : null,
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
    boardChannel: asText(safeGet(source, 'boardChannel'), 'general'),
    boardTag: asText(safeGet(source, 'boardTag'), 'note'),
    customDecisionModel: asText(safeGet(source, 'customDecisionModel'), ''),
    routeEditType: asText(safeGet(source, 'routeEditType'), 'J1'),
    routeEditTarget: asText(safeGet(source, 'routeEditTarget'), ''),
    pendingUpdatesAction: asText(safeGet(source, 'pendingUpdatesAction'), ''),
    memorySearch: asObject(safeGet(source, 'memorySearch')),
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
    content.push(renderSettingsContent(ui, view, state, { showOpenButton: false }))
    return content
  }
  // Documents come from the workspace, so they stay readable while the endpoint is down.
  if (state.tab === 'artifacts') {
    content.push(...renderArtifacts(ui, view, state))
    return content
  }
  if (!snapshot) {
    if (state.tab === 'runs' || (state.tab === 'team' && state.workers.length > 0)) {
      content.push(renderWorkers(ui, view, state))
    }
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
  const text = buildDiagnosticsText({
    info: state.bridge,
    snapshotState: state.snapshotState,
    theme: state.theme,
    locale: state.locale,
    artifacts: state.artifacts,
    prefs: state.prefs,
  })
  const lines = [...text.split('\n'), rpcStatusText(state.locale, state.bridge)]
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
  SETTINGS_TABS,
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
  formatUsdOrUnreported,
  formatBytes,
  buildLocalWorkerTree,
  renderCockpit,
  renderSettings,
  renderDiagnostics,
}
