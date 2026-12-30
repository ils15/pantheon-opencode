'use strict'

/**
 * The Desktop cockpit's screens: overview, subagents, steps and messages.
 *
 * Every line a person reads is in plain words and one language; raw states,
 * tags and ids are translated here. Colors are host tokens only.
 */

const { buildWorkerTree, isWaiting } = require('./sessions')
const { VALID_BOARD_TAGS } = require('./bridge')
const {
  tr,
  asObject,
  isRenderableObject,
  asArray,
  safeGet,
  asText,
  asNumber,
  asBool,
  stringItems,
  objectItems,
  countSteps,
  compactChildren,
  clockTime,
  listRow,
  segmentedNode,
  selectNode,
} = require('./helpers')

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
  return [agent, model].filter(Boolean).join(' · ')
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
  const parts = workerTelemetryParts(worker)
  const trailing = options?.quiet ? '' : (options?.brief ? parts.slice(-1) : parts).join(' · ')
  return listRow(ui, view, {
    key: `worker-${id || title}`,
    icon: iconName,
    iconColor: color,
    title,
    subtitle: [workerSubtitle(worker), options?.note].filter(Boolean).join(' · '),
    status: options?.brief ? '' : status,
    statusColor: color,
    trailing,
    label: `${title}, ${status}. ${tr(locale, 'Open conversation', 'Abrir conversa')}`,
    onPress: actions.openSession ? () => actions.openSession(worker) : undefined,
  })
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

const RUNS_VIEWS = Object.freeze([
  { id: 'list', en: 'List', pt: 'Lista' },
  { id: 'tree', en: 'Tree', pt: 'Árvore' },
  { id: 'cards', en: 'Cards', pt: 'Cartões' },
  { id: 'timeline', en: 'Timeline', pt: 'Linha do tempo' },
])
const RUNS_VIEW_IDS = Object.freeze(RUNS_VIEWS.map((entry) => entry.id))

// Ids are stored in the user's preferences: change the words, never the ids.
const TABS = Object.freeze([
  { id: 'team', en: 'Overview', pt: 'Visão geral' },
  { id: 'runs', en: 'Subagents', pt: 'Subagentes' },
  { id: 'flightdeck', en: 'Steps', pt: 'Etapas' },
  { id: 'board', en: 'Messages', pt: 'Mensagens' },
  { id: 'artifacts', en: 'Documents', pt: 'Documentos' },
  { id: 'settings', en: 'Settings', pt: 'Ajustes' },
])

// Drawn rows only; the hidden remainder is always counted on screen.
const STEP_ROWS = 80
const OVERVIEW_WORKERS = 5
const OVERVIEW_STEPS = 4
const OVERVIEW_MESSAGES = 4

/** state -> [en, pt, color, order]: unfinished work first, finished last. */
const STEP_STATES = Object.freeze({
  blocked: ['Blocked', 'Bloqueada', 'status-danger', 0],
  interrupted: ['Interrupted', 'Interrompida', 'status-warning', 1],
  in_progress: ['In progress', 'Em andamento', 'accent', 2],
  pending: ['Waiting', 'Na fila', 'text-weaker', 3],
  rolled_back: ['Rolled back', 'Revertida', 'status-warning', 4],
  done: ['Done', 'Pronta', 'status-success', 5],
  cancelled: ['Cancelled', 'Cancelada', 'text-weaker', 6],
})

const MESSAGE_TAGS = Object.freeze({
  claim: ['took it', 'assumiu'],
  handoff: ['handed over', 'passou adiante'],
  question: ['asked', 'perguntou'],
  rebuttal: ['disagreed', 'discordou'],
  consensus: ['agreed', 'concordou'],
  deadlock: ['deadlock', 'impasse'],
  done: ['finished', 'terminou'],
  blocker: ['blocked', 'travou'],
  alert: ['alert', 'alerta'],
  note: ['note', 'recado'],
})

const REVIEW_STATES = Object.freeze({
  approved: ['Approved', 'Aprovado', 'status-success'],
  blocked: ['Blocked', 'Bloqueado', 'status-danger'],
  'blocked:cap-exhausted': [
    'Blocked: no fix attempts left',
    'Bloqueado: sem tentativas de correção',
    'status-danger',
  ],
  'stalled:dispatch-failed': [
    'Stalled: the fix did not start',
    'Parado: a correção não começou',
    'status-danger',
  ],
  'fix-started': ['Fix started', 'Correção em andamento', 'accent'],
  'fix-requested': ['Fix requested', 'Correção pedida', 'status-warning'],
  'cannot-approve': ['Not enough to approve', 'Não basta para aprovar', 'status-warning'],
  'approval-unconfirmed': ['Approval not confirmed', 'Aprovação não confirmada', 'status-warning'],
  'review-in-progress': ['Review in progress', 'Revisão em andamento', 'text-weak'],
})

function pair(locale, entry, fallback) {
  return entry ? tr(locale, entry[0], entry[1]) : fallback
}

function normalizeRunsView(value) {
  const mode = asText(value, '')
  return RUNS_VIEW_IDS.includes(mode) ? mode : 'tree'
}

/** A raised block with its title, an optional quiet count and an optional action. */
function panel(ui, props, children) {
  const head = compactChildren([
    ui.text(props.title, { size: 13, weight: 'semibold', color: 'text-strong' }),
    props.note ? ui.text(props.note, { size: 12, color: 'text-weak', tabular: true }) : null,
    ui.spacer(),
    props.action || null,
  ])
  return ui.col(
    {
      key: props.key,
      w: 'full',
      gap: 10,
      pad: 14,
      fill: props.fill || 'surface-1',
      radius: 10,
      ...(props.grow ? { grow: 1, minW: 300 } : {}),
    },
    [ui.row({ w: 'full', gap: 8, align: 'center' }, head), ...compactChildren(children)],
  )
}

function linkButton(ui, view, text, onPress) {
  return ui.button({ text, size: 'small', variant: 'ghost', onPress: view.Handler(onPress) })
}

function dot(ui, color) {
  return ui.col({ w: 8, h: 8, radius: 4, fill: color, shrink: false }, [])
}

function quiet(ui, text) {
  return ui.text(text, { size: 12, color: 'text-weak', wrap: true })
}

/** One proportional bar; the words under it carry the same numbers. */
function progress(ui, locale, counts) {
  const parts = [
    ['done', counts.done],
    ['in_progress', counts.inProgress],
    ['blocked', counts.blocked],
    ['interrupted', counts.interrupted],
    ['rolled_back', counts.rolledBack],
    ['pending', counts.pending + counts.other],
  ].filter(([, count]) => count > 0)
  if (parts.length === 0) return null
  return ui.col({ key: 'steps-progress', w: 'full', gap: 8 }, [
    ui.row(
      { w: 'full', h: 6, gap: 3 },
      parts.map(([state, count]) =>
        ui.col(
          {
            key: `progress-${state}`,
            grow: count,
            h: 6,
            radius: 3,
            fill: state === 'pending' ? 'border-weak' : STEP_STATES[state][2],
          },
          [],
        ),
      ),
    ),
    ui.row(
      { w: 'full', gap: 14, wrap: true },
      parts.map(([state, count]) =>
        ui.row({ key: `legend-${state}`, gap: 6, align: 'center' }, [
          dot(ui, STEP_STATES[state][2]),
          ui.text(`${count} ${pair(locale, STEP_STATES[state], state).toLowerCase()}`, {
            size: 12,
            color: 'text-base',
            tabular: true,
          }),
        ]),
      ),
    ),
  ])
}

function stepTitle(step) {
  return asText(safeGet(step, 'objective'), '') || asText(safeGet(step, 'stepKey'), '') || 'unknown'
}

function orderedSteps(steps) {
  const rank = (step) => (STEP_STATES[asText(safeGet(step, 'state'), '')] || STEP_STATES.pending)[3]
  // `sort` is stable, so ties keep the server's order.
  return [...steps].sort((a, b) => rank(a) - rank(b))
}

/** Codes the server writes, in words. A sentence written by an agent passes unchanged. */
const REASONS = Object.freeze({
  conflicting_verdict: ['reviewers disagree', 'as revisões discordam'],
  dispatch_timeout: ['the worker did not start in time', 'o agente não começou a tempo'],
  intent_mismatch: ['the change differs from the request', 'a mudança difere do que foi pedido'],
  missing_evidence: ['the evidence is missing', 'faltam as evidências'],
  missing_verdict: ['the review is missing', 'falta a revisão'],
  missing_verification_evidence: ['nobody checked the result', 'ninguém verificou o resultado'],
  review_finding: ['the review found a problem', 'a revisão achou um problema'],
  stale_approval: ['the approval is out of date', 'a aprovação ficou desatualizada'],
  mission_paused: ['the mission is paused', 'a missão está pausada'],
  worker_limit: [
    'too many workers at once, waiting for a free slot',
    'muitos agentes ao mesmo tempo, esperando vaga',
  ],
  worker_depth: ['a worker cannot start another worker', 'um agente não pode chamar outro'],
  worker_cost_limit: ['the mission reached its cost ceiling', 'a missão chegou ao teto de custo'],
  owned_files_taken: ['another worker has these files', 'outro agente está com estes arquivos'],
})

/** A reason is a code, sometimes with `: detail` after it (which files, whose). */
function reasonText(locale, reason) {
  const [, code, detail] = /^([a-z]+(?:_[a-z]+)+)(?:: (.+))?$/s.exec(reason) || []
  if (!code) return reason
  const words = REASONS[code]
    ? tr(locale, REASONS[code][0], REASONS[code][1])
    : code.replaceAll('_', ' ')
  return detail ? `${words}: ${detail}` : words
}

function stepReason(locale, step) {
  const blockReason = asText(safeGet(step, 'blockReason'), '')
  if (blockReason) return reasonText(locale, blockReason)
  const cascade = asText(safeGet(step, 'cascadeReason'), '')
  if (cascade) return cascade
  const hidden = asNumber(safeGet(step, 'cascadeReasonLength'), 0)
  return hidden > 0
    ? tr(
        locale,
        'The reason is hidden here. The terminal cockpit shows it.',
        'O motivo fica oculto aqui. O cockpit do terminal mostra.',
      )
    : ''
}

/** What the step has done so far, in words. Absent numbers are left out, never shown as zero. */
function stepFacts(locale, step) {
  const facts = []
  const key = asText(safeGet(step, 'stepKey'), '')
  if (key && asText(safeGet(step, 'objective'), '')) facts.push(key)
  const taskType = asText(safeGet(step, 'taskType'), '')
  if (taskType) facts.push(`${tr(locale, 'type', 'tipo')}: ${taskType}`)
  const sessionID = asText(safeGet(step, 'sessionID'), '')
  if (sessionID) facts.push(`${tr(locale, 'session', 'sessão')}: ${sessionID}`)
  for (const [field, en, pt] of [
    ['requestedRoute', 'requested route', 'rota solicitada'],
    ['resolvedRoute', 'resolved route', 'rota resolvida'],
    ['observedRoute', 'observed route', 'rota observada'],
  ]) {
    const route = asObject(safeGet(step, field))
    const providerID = asText(safeGet(route, 'providerID'), '')
    const id = asText(safeGet(route, 'id'), '')
    if (providerID && id) {
      const variant = asText(safeGet(route, 'variant'), '')
      facts.push(`${tr(locale, en, pt)}: ${providerID}/${id}${variant ? ` (${variant})` : ''}`)
    }
  }
  const owner = asText(safeGet(step, 'owner'), '')
  if (owner) facts.push(`${tr(locale, 'next action', 'próxima ação')}: ${owner}`)
  const waitingOn = asText(safeGet(step, 'waitingOn'), '')
  if (waitingOn) facts.push(`${tr(locale, 'waiting on', 'aguardando')}: ${waitingOn}`)
  const waiting = stringItems(safeGet(step, 'blockedBy'), 100)
  const dependsOn = stringItems(safeGet(step, 'dependsOn'), 100)
  if (waiting.length > 0) {
    facts.push(`${tr(locale, 'waiting for', 'espera')} ${waiting.join(', ')}`)
  } else if (dependsOn.length > 0) {
    facts.push(`${tr(locale, 'after', 'depois de')} ${dependsOn.join(', ')}`)
  }
  const files = asNumber(safeGet(step, 'mutatedFileCount'), 0)
  if (files > 0) {
    facts.push(
      tr(
        locale,
        `${files} ${files === 1 ? 'file' : 'files'} changed`,
        files === 1 ? '1 arquivo alterado' : `${files} arquivos alterados`,
      ),
    )
  }
  const checks = asNumber(safeGet(step, 'verificationAttempts'), 0)
  if (checks > 0) {
    const failed = asNumber(safeGet(step, 'verificationFailures'), 0)
    facts.push(
      tr(
        locale,
        `checked ${checks}×${failed > 0 ? `, ${failed} failed` : ''}`,
        `${checks} ${checks === 1 ? 'verificação' : 'verificações'}${failed > 0 ? `, ${failed} com falha` : ''}`,
      ),
    )
  }
  const tokens = stepTokens(locale, step)
  if (tokens) facts.push(tokens)
  return facts
}

/** A total only when both directions were reported; half a report says which half is missing. */
function stepTokens(locale, step) {
  const input = asNumber(safeGet(step, 'tokensIn'), NaN)
  const output = asNumber(safeGet(step, 'tokensOut'), NaN)
  const count = (total) => formatTokensBadge({ tokens: { total } })
  if (Number.isFinite(input) && Number.isFinite(output)) return count(input + output)
  if (Number.isFinite(input)) {
    return `${count(input)} ${tr(locale, 'in, output not reported', 'de entrada, saída não informada')}`
  }
  if (Number.isFinite(output)) {
    return `${count(output)} ${tr(locale, 'out, input not reported', 'de saída, entrada não informada')}`
  }
  return ''
}

function stepTime(step) {
  const value = safeGet(step, 'updatedAt')
  const at = typeof value === 'string' ? Date.parse(value) : asNumber(value, NaN)
  return Number.isFinite(at) ? clockTime(at).slice(0, 5) : ''
}

function stepRow(ui, locale, rawStep, options) {
  const step = asObject(rawStep)
  const state = asText(safeGet(step, 'state'), 'unknown') || 'unknown'
  const info = STEP_STATES[state]
  const color = info ? info[2] : 'text-weak'
  const agent = asText(safeGet(step, 'agent'), '')
  const reason = stepReason(locale, step)
  const facts = options?.brief ? [] : [agent, ...stepFacts(locale, step)].filter(Boolean)
  return ui.row(
    {
      key: `step-${asText(safeGet(step, 'stepKey'), stepTitle(step))}`,
      w: 'full',
      gap: 10,
      px: 8,
      py: 7,
      radius: 8,
      align: 'start',
      hover: 'surface-hover',
      role: 'listitem',
    },
    [
      ui.col({ h: 18, justify: 'center' }, [dot(ui, color)]),
      ui.col(
        { grow: 1, minW: 0, shrink: true, gap: 2 },
        compactChildren([
          ui.text(stepTitle(step), {
            size: 13,
            color: state === 'done' ? 'text-base' : 'text-strong',
            wrap: true,
            selectable: true,
          }),
          reason
            ? ui.text(reason, {
                size: 12,
                color: state === 'blocked' ? 'status-danger' : 'text-weak',
                wrap: true,
                selectable: true,
              })
            : null,
          facts.length > 0
            ? ui.text(facts.join(' · '), {
                size: 12,
                color: 'text-weak',
                wrap: true,
                selectable: true,
              })
            : null,
        ]),
      ),
      options?.brief && agent ? ui.text(agent, { size: 12, color: 'text-weak' }) : null,
      // On the overview the panel's own title already says "current".
      options?.brief && state === 'in_progress'
        ? null
        : ui.text(pair(locale, info, state), { size: 12, color }),
      options?.brief
        ? null
        : ui.text(stepTime(step), { size: 12, color: 'text-weaker', tabular: true }),
    ].filter(Boolean),
  )
}

function stepList(ui, locale, steps, limit, options) {
  const ordered = orderedSteps(steps)
  const hidden = ordered.length - limit
  return ui.col(
    { w: 'full', gap: 2, role: 'list' },
    compactChildren([
      ordered.slice(0, limit).map((step) => stepRow(ui, locale, step, options)),
      hidden > 0
        ? quiet(
            ui,
            tr(locale, `${hidden} more steps not shown`, `Mais ${hidden} etapas não exibidas`),
          )
        : null,
    ]),
  )
}

function cycleLabel(entry) {
  if (typeof entry === 'string') return entry
  if (Array.isArray(entry)) return stringItems(entry, 50).join(' → ')
  const steps = stringItems(safeGet(entry, 'steps'), 50)
  if (steps.length > 0) return steps.join(' → ')
  return asText(safeGet(entry, 'id'), '') || asText(safeGet(entry, 'label'), '')
}

/** Shown only when the plan itself is broken: a healthy graph needs no words. */
function planProblems(ui, locale, graph) {
  const unplaced = stringItems(safeGet(graph, 'unplaced'), 500)
  const cycles = asArray(safeGet(graph, 'cycles'), 200).map(cycleLabel).filter(Boolean)
  const dangling = asArray(safeGet(graph, 'dangling'), 200)
    .map((item) => {
      if (typeof item === 'string') return item
      const from = asText(safeGet(item, 'from'), '?')
      const to = asText(safeGet(item, 'to'), '')
      return to ? `${from} → ${to}` : from
    })
    .filter(Boolean)
  const rows = []
  if (cycles.length > 0) {
    rows.push([tr(locale, 'Waiting on each other', 'Uma espera a outra'), cycles.join(' · ')])
  }
  if (dangling.length > 0) {
    rows.push([
      tr(locale, 'Depends on a missing step', 'Depende de etapa inexistente'),
      dangling.join(', '),
    ])
  }
  if (unplaced.length > 0) {
    rows.push([tr(locale, 'Cannot be scheduled', 'Sem lugar no plano'), unplaced.join(', ')])
  }
  if (rows.length === 0) return null
  return panel(
    ui,
    {
      key: 'plan-problems',
      title: tr(locale, 'The plan has a problem', 'O plano tem um problema'),
      fill: 'status-warning-bg',
    },
    rows.map(([label, value]) =>
      ui.text(`${label}: ${value}`, {
        size: 12,
        color: 'text-base',
        wrap: true,
        selectable: true,
      }),
    ),
  )
}

/** The order of execution: each column can start once the one before it is done. */
function planOrder(ui, locale, snapshot) {
  const graph = asObject(safeGet(snapshot, 'graph'))
  const waves = asArray(safeGet(graph, 'waves'), 200)
    .map((wave) => stringItems(wave, 500))
    .filter((wave) => wave.length > 0)
  if (waves.length < 2) return null
  const byKey = new Map()
  for (const step of objectItems(safeGet(snapshot, 'steps'), 500)) {
    byKey.set(asText(safeGet(step, 'stepKey'), ''), step)
  }
  const ready = new Set(stringItems(safeGet(graph, 'ready'), 500))
  return panel(ui, { key: 'plan-order', title: tr(locale, 'Order', 'Ordem') }, [
    ui.row(
      { w: 'full', gap: 8, wrap: true, align: 'start' },
      waves.map((wave, index) =>
        ui.col({ key: `wave-${index}`, grow: 1, minW: 150, gap: 6 }, [
          ui.text(index === 0 ? tr(locale, 'First', 'Primeiro') : tr(locale, 'Then', 'Depois'), {
            size: 12,
            color: 'text-weak',
          }),
          ...wave.map((key) => {
            const state = asText(safeGet(byKey.get(key), 'state'), 'pending')
            const info = STEP_STATES[state] || STEP_STATES.pending
            return ui.row(
              {
                key: `wave-${index}-${key}`,
                w: 'full',
                gap: 8,
                px: 10,
                py: 7,
                radius: 8,
                align: 'center',
                fill: 'bg-weak',
                ...(ready.has(key) ? { border: 'accent', borderWidth: 1 } : {}),
              },
              [
                dot(ui, info[2]),
                ui.text(key, {
                  size: 12,
                  color: state === 'done' ? 'text-weak' : 'text-strong',
                  truncate: true,
                  selectable: true,
                }),
              ],
            )
          }),
        ]),
      ),
    ),
    ready.size > 0
      ? quiet(
          ui,
          tr(locale, 'Outlined steps can start now.', 'As etapas contornadas já podem começar.'),
        )
      : null,
  ])
}

function messageRow(ui, locale, rawMessage) {
  const seq = asNumber(safeGet(rawMessage, 'seq'), NaN)
  if (!Number.isFinite(seq)) return null
  const from = asText(safeGet(rawMessage, 'from'), 'unknown') || 'unknown'
  const tag = asText(safeGet(rawMessage, 'tag'), '')
  const verb = pair(locale, MESSAGE_TAGS[tag], tag)
  const mentions = stringItems(safeGet(rawMessage, 'mentions'), 50)
  const body = safeGet(rawMessage, 'body')
  const reply = asNumber(safeGet(rawMessage, 'replyToSeq'), NaN)
  const urgent = tag === 'blocker' || tag === 'deadlock' || tag === 'alert'
  // The tag and the mentions are already in the heading.
  const text =
    typeof body === 'string'
      ? body.replace(/^\s*\[[a-z]+\]\s*/i, '').replace(/^(?:@[a-z0-9_-]+\s+)+/i, '')
      : ''
  return ui.row({ key: `board-${seq}`, w: 'full', gap: 10, py: 6, px: 8, align: 'start' }, [
    ui.col(
      {
        w: 26,
        h: 26,
        radius: 13,
        fill: 'bg-weak',
        align: 'center',
        justify: 'center',
        shrink: false,
      },
      [
        ui.text(from.slice(0, 1).toUpperCase(), {
          size: 12,
          weight: 'semibold',
          color: urgent ? 'status-warning' : 'text-base',
        }),
      ],
    ),
    ui.col(
      { grow: 1, minW: 0, shrink: true, gap: 2 },
      compactChildren([
        ui.row(
          { w: 'full', gap: 6, align: 'center', wrap: true },
          compactChildren([
            ui.text(from, { size: 13, weight: 'medium', color: 'text-strong' }),
            verb
              ? ui.text(verb, { size: 12, color: urgent ? 'status-warning' : 'text-weak' })
              : null,
            mentions.length > 0
              ? ui.text(`→ ${mentions.join(', ')}`, { size: 12, color: 'text-weak' })
              : null,
            ui.spacer(),
            ui.text(clockTime(safeGet(rawMessage, 'timestamp')).slice(0, 5), {
              size: 12,
              color: 'text-weaker',
              tabular: true,
            }),
          ]),
        ),
        ui.text(
          text ||
            tr(
              locale,
              `Text hidden (${asNumber(safeGet(rawMessage, 'bodyLength'), 0)} characters)`,
              `Texto oculto (${asNumber(safeGet(rawMessage, 'bodyLength'), 0)} caracteres)`,
            ),
          {
            size: 13,
            color: text ? 'text-base' : 'text-weaker',
            wrap: true,
            selectable: true,
          },
        ),
        Number.isFinite(reply)
          ? ui.text(`${tr(locale, 'Reply to message', 'Resposta à mensagem')} ${reply}`, {
              size: 11,
              color: 'text-weaker',
            })
          : null,
      ]),
    ),
  ])
}

function renderAttention(ui, view, state) {
  const waiting = state.workers.filter(isWaiting)
  // The Subagents tab already lists them first.
  if (waiting.length === 0 || state.tab === 'runs') return null
  return panel(
    ui,
    {
      key: 'attention',
      title: tr(state.locale, 'Needs you', 'Precisa de você'),
      note: waiting.length > 1 ? String(waiting.length) : '',
      fill: 'status-warning-bg',
    },
    waiting.map((worker) =>
      renderWorker(ui, view, state.locale, worker, state.actions, { quiet: true }),
    ),
  )
}

function headerStatus(locale, snapshotState) {
  if (!snapshotState.snapshot) {
    return snapshotState.status === 'loading'
      ? [tr(locale, 'Loading…', 'Carregando…'), 'text-weaker']
      : [tr(locale, 'Offline', 'Sem conexão'), 'status-danger']
  }
  const at = clockTime(snapshotState.fetchedAt).slice(0, 5)
  return snapshotState.status === 'error'
    ? [
        tr(locale, `Outdated: last read at ${at}`, `Desatualizado: última leitura às ${at}`),
        'status-warning',
      ]
    : [tr(locale, `Updated at ${at}`, `Atualizado às ${at}`), 'status-success']
}

const MISSION_NOTICE_MS = 60_000

/** What runs now and what is still to do. */
function missionCounts(state) {
  const steps = countSteps(objectItems(safeGet(state.snapshotState.snapshot, 'steps'), 500))
  return {
    running: state.workers.filter((worker) => worker.status === 'busy').length,
    open: steps.total - steps.done - steps.rolledBack,
  }
}

function amount(locale, count, en, pt) {
  const [one, many] = tr(locale, en, pt).split('|')
  return `${count} ${count === 1 ? one : many}`
}

/** `cockpit-view-model.ts` says the same in the terminal. */
function missionNotice(locale, mission, counts) {
  const recent = (at) => at !== '' && Date.now() - Date.parse(at) < MISSION_NOTICE_MS
  if (mission.stopping) return tr(locale, 'Stopping…', 'Parando tudo…')
  if (mission.paused) {
    const still =
      counts.running > 0
        ? tr(
            locale,
            `; ${counts.running} still finishing a step`,
            `; ${amount(locale, counts.running, '|', 'ainda termina a etapa|ainda terminam a etapa')}`,
          )
        : ''
    return tr(
      locale,
      `Paused. No new agent starts${still}.`,
      `Pausada. Nenhum agente novo começa${still}.`,
    )
  }
  if (recent(asText(mission.resumedAt, ''))) {
    return tr(locale, 'Resumed. Ask Zeus to carry on.', 'Retomada. Peça ao Zeus para continuar.')
  }
  if (recent(asText(mission.stoppedAt, ''))) {
    return tr(
      locale,
      'Everything stopped. Files already changed stayed.',
      'Tudo parado. Os arquivos já alterados ficaram.',
    )
  }
  return ''
}

function stopQuestion(locale, counts) {
  const what = [
    counts.running > 0
      ? tr(locale, 'stops ', 'para ') +
        amount(locale, counts.running, 'agent|agents', 'agente|agentes')
      : '',
    counts.open > 0
      ? tr(locale, 'cancels ', 'cancela ') +
        amount(locale, counts.open, 'step|steps', 'etapa|etapas')
      : '',
  ]
    .filter(Boolean)
    .join(tr(locale, ' and ', ' e '))
  return tr(
    locale,
    `Stop everything? This ${what}. Files already changed stay.`,
    `Parar tudo? Isso ${what}. Os arquivos já alterados ficam.`,
  )
}

/** Pause and stop. Shown only while there is something to pause, and the server can be asked. */
function missionButtons(ui, view, state) {
  const { locale, actions } = state
  const counts = missionCounts(state)
  const mission = asObject(safeGet(state.snapshotState.snapshot, 'mission'))
  const live = counts.running > 0 || counts.open > 0
  if (!asBool(asObject(state.bridge).rpcReady) || state.confirmStop) return []
  const button = (key, text, onPress) =>
    ui.button({ key, text, size: 'small', variant: 'outline', onPress: view.Handler(onPress) })
  return [
    mission.paused
      ? button('mission-resume', tr(locale, 'Resume', 'Retomar'), () =>
          actions.controlMission('resume'),
        )
      : live
        ? button('mission-pause', tr(locale, 'Pause', 'Pausar'), () =>
            actions.controlMission('pause'),
          )
        : null,
    live
      ? button('mission-stop', tr(locale, 'Stop all', 'Parar tudo'), () => actions.askStop(true))
      : null,
  ]
}

function renderMission(ui, view, state) {
  const { locale, actions } = state
  const counts = missionCounts(state)
  const mission = asObject(safeGet(state.snapshotState.snapshot, 'mission'))
  const box = (key, fill, children) =>
    ui.row(
      { key, w: 'full', gap: 10, pad: 12, radius: 10, fill, align: 'center', wrap: true },
      children,
    )
  if (state.confirmStop && (counts.running > 0 || counts.open > 0)) {
    return box('mission-confirm', 'status-danger-bg', [
      ui.text(stopQuestion(locale, counts), { size: 13, color: 'text-strong', wrap: true }),
      ui.spacer(),
      ui.button({
        key: 'mission-keep',
        text: tr(locale, 'Go back', 'Voltar'),
        size: 'small',
        variant: 'ghost',
        onPress: view.Handler(() => actions.askStop(false)),
      }),
      ui.button({
        key: 'mission-stop-confirm',
        text: tr(locale, 'Stop all', 'Parar tudo'),
        size: 'small',
        variant: 'primary',
        onPress: view.Handler(() => actions.controlMission('stop')),
      }),
    ])
  }
  const notice = missionNotice(locale, mission, counts)
  return notice
    ? box('mission-notice', mission.paused ? 'status-warning-bg' : 'surface-1', [
        ui.text(notice, { size: 13, color: 'text-strong', wrap: true }),
      ])
    : null
}

function renderHeader(ui, view, state) {
  const { locale, actions, snapshotState } = state
  const busy = state.workers.filter((worker) => worker.status === 'busy').length
  const [status, statusColor] = headerStatus(locale, snapshotState)
  return ui.col({ key: 'pantheon-header', w: 'full', gap: 10, px: 16, py: 10 }, [
    ui.row({ w: 'full', gap: 8, align: 'center', wrap: true }, [
      ui.text('Pantheon', { size: 16, weight: 'semibold', color: 'text-strong' }),
      dot(ui, statusColor),
      ui.text(status, { size: 12, color: 'text-weak' }),
      ui.spacer(),
      ...compactChildren(missionButtons(ui, view, state)),
      ui.button({
        text: tr(locale, 'Refresh', 'Atualizar'),
        size: 'small',
        variant: 'ghost',
        loading: snapshotState.status === 'loading',
        onPress: view.Handler(() => actions.refresh()),
      }),
      linkButton(ui, view, tr(locale, 'Diagnostics', 'Diagnóstico'), () =>
        actions.openDiagnostics(),
      ),
    ]),
    ui.tabs({
      key: 'pantheon-tabs',
      items: TABS.map((entry) => ({
        id: entry.id,
        label: tr(locale, entry.en, entry.pt),
        ...(entry.id === 'runs' && busy > 0 ? { badge: String(busy) } : {}),
      })),
      value: state.tab,
      variant: 'underline',
      size: 'small',
      onChange: view.Handler((event) => actions.setTab(event?.value)),
    }),
  ])
}

function openStepsText(locale, counts) {
  if (counts.total === 0) return tr(locale, 'No steps yet', 'Ainda sem etapas')
  return tr(
    locale,
    `${counts.done} of ${counts.total} steps done`,
    `${counts.done} de ${counts.total} etapas prontas`,
  )
}

function renderTeam(ui, view, state, rawSnapshot) {
  const { locale, actions, workers } = state
  const snapshot = asObject(rawSnapshot)
  const steps = objectItems(safeGet(snapshot, 'steps'), 500)
  const counts = countSteps(steps)
  const active = workers.filter((worker) => worker.status === 'busy')
  const current = steps.filter((step) =>
    ['blocked', 'interrupted', 'in_progress'].includes(asText(safeGet(step, 'state'), '')),
  )
  const messages = objectItems(safeGet(asObject(safeGet(snapshot, 'board')), 'messages'), 200)
  const verdicts = collectReviewVerdicts(snapshot)
  const blocked = verdicts.filter((entry) => asText(safeGet(entry, 'verdict'), '') === 'BLOCK')
  return [
    ui.col(
      { key: 'overview-progress', w: 'full', gap: 12, px: 4, py: 6 },
      [
        ui.text(openStepsText(locale, counts), {
          size: 20,
          weight: 'semibold',
          color: 'text-strong',
          tabular: true,
        }),
        corruptLedgerNotice(ui, locale, snapshot) || progress(ui, locale, counts),
        counts.total === 0
          ? quiet(
              ui,
              tr(
                locale,
                'Steps appear here when Zeus starts splitting a task.',
                'As etapas aparecem aqui quando o Zeus começa a dividir uma tarefa.',
              ),
            )
          : null,
      ].filter(Boolean),
    ),
    planProblems(ui, locale, asObject(safeGet(snapshot, 'graph'))),
    blocked.length > 0 ? renderReviews(ui, locale, blocked) : null,
    ui.row({ key: 'overview-now', w: 'full', gap: 10, wrap: true, align: 'stretch' }, [
      panel(
        ui,
        {
          key: 'overview-workers',
          title: tr(locale, 'Working now', 'Trabalhando agora'),
          note: active.length > 0 ? String(active.length) : '',
          grow: true,
          action: linkButton(ui, view, tr(locale, 'All', 'Todos'), () => actions.setTab('runs')),
        },
        active.length > 0
          ? [
              ui.col(
                { w: 'full', gap: 2, role: 'list' },
                active
                  .slice(0, OVERVIEW_WORKERS)
                  .map((worker) =>
                    renderWorker(ui, view, locale, worker, actions, { brief: true }),
                  ),
              ),
            ]
          : [quiet(ui, tr(locale, 'No subagent is working.', 'Nenhum subagente trabalhando.'))],
      ),
      panel(
        ui,
        {
          key: 'overview-steps',
          title: tr(locale, 'Current steps', 'Etapas de agora'),
          note: current.length > 0 ? String(current.length) : '',
          grow: true,
          action: linkButton(ui, view, tr(locale, 'All', 'Todas'), () =>
            actions.setTab('flightdeck'),
          ),
        },
        [
          current.length > 0
            ? stepList(ui, locale, current, OVERVIEW_STEPS, { brief: true })
            : quiet(ui, tr(locale, 'Nothing in progress.', 'Nada em andamento.')),
        ],
      ),
    ]),
    messages.length > 0
      ? panel(
          ui,
          {
            key: 'overview-messages',
            title: tr(locale, 'Latest messages', 'Últimas mensagens'),
            action: linkButton(ui, view, tr(locale, 'All', 'Todas'), () => actions.setTab('board')),
          },
          messages
            .slice(-OVERVIEW_MESSAGES)
            .reverse()
            .map((message) => messageRow(ui, locale, message)),
        )
      : null,
  ]
}

function renderBoard(ui, view, state, rawSnapshot) {
  const { locale, actions, bridge, draftText } = state
  const board = asObject(safeGet(asObject(rawSnapshot), 'board'))
  const messages = objectItems(safeGet(board, 'messages'), 200)
  const channels = stringItems(safeGet(board, 'channels'), 200)
  const selectedChannel = asText(state.boardChannel, channels[0] || 'general')
  const selectedTag = asText(state.boardTag, 'note')
  const ready = asBool(bridge.rpcReady)
  const channelLabels = {
    team: tr(locale, 'Team', 'Equipe'),
    council: tr(locale, 'Council', 'Conselho'),
  }
  const channelOptions = (channels.length > 0 ? channels : ['general']).map((value) => ({
    value,
    label: channelLabels[value] ?? value,
  }))
  const tagOptions = VALID_BOARD_TAGS.map((tag) => ({
    value: tag,
    label: pair(locale, MESSAGE_TAGS[tag], tag),
  }))
  return [
    panel(
      ui,
      { key: 'board-compose', title: tr(locale, 'Write to the team', 'Escrever para a equipe') },
      [
        ui.field({
          key: 'pantheon-board-draft',
          editor: state.draft,
          multiline: true,
          placeholder: tr(
            locale,
            'What should the agents know?',
            'O que os agentes precisam saber?',
          ),
          disabled: !ready,
        }),
        ui.row({ w: 'full', gap: 8, wrap: true, align: 'center' }, [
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
          selectNode(ui, view, 'pantheon-board-tag', tagOptions, selectedTag, !ready, (value) => {
            if (typeof actions.setBoardTag === 'function' && value) actions.setBoardTag(value)
          }),
          ui.text(boardWriteHint(locale, bridge), { size: 12, color: 'text-weak', wrap: true }),
          ui.spacer(),
          ui.button({
            key: 'pantheon-board-post',
            text: tr(locale, 'Send', 'Enviar'),
            size: 'small',
            variant: 'primary',
            disabled: !ready || asText(draftText, '').trim().length === 0,
            onPress: view.Handler(() => actions.postBoard(draftText, selectedChannel, selectedTag)),
          }),
        ]),
      ],
    ),
    panel(
      ui,
      {
        key: 'board-messages',
        title: tr(locale, 'Messages', 'Mensagens'),
        note: messages.length > 0 ? String(messages.length) : '',
      },
      [
        messages.length === 0
          ? quiet(ui, tr(locale, 'No messages yet.', 'Ainda sem mensagens.'))
          : ui.col(
              { w: 'full', gap: 2 },
              compactChildren(
                [...messages].reverse().map((message) => messageRow(ui, locale, message)),
              ),
            ),
        messages.length > 0 && asBool(safeGet(board, 'bodiesRedacted'))
          ? quiet(
              ui,
              tr(
                locale,
                'Message text is hidden. Turn on the full snapshot in Settings to read it.',
                'O texto das mensagens está oculto. Ligue o snapshot completo em Ajustes para ler.',
              ),
            )
          : null,
      ],
    ),
  ]
}

function workerPress(view, actions, worker) {
  return typeof actions.openSession === 'function'
    ? { focusable: true, role: 'button', onPress: view.Handler(() => actions.openSession(worker)) }
    : { focusable: false, role: 'listitem' }
}

function renderWorkersTree(ui, view, locale, workers, actions) {
  return ui.col(
    { key: 'workers-tree', w: 'full', gap: 2, role: 'list' },
    buildLocalWorkerTree(workers).map((entry, index) =>
      ui.row({ key: `worker-tree-${index}`, w: 'full', gap: 0, align: 'center' }, [
        // Indentation says who called whom; box-drawing characters break at other font sizes.
        ui.col({ w: Math.min(6, Math.max(0, asNumber(entry.depth, 0))) * 22, shrink: false }, []),
        renderWorker(ui, view, locale, entry.worker, actions, {
          // The conversation itself is never in this list, so its direct children are not orphans.
          note:
            entry.orphan && asNumber(safeGet(entry.worker, 'depth'), 1) > 1
              ? tr(locale, 'caller not found', 'quem chamou não apareceu')
              : '',
        }),
      ]),
    ),
  )
}

function renderWorkersCards(ui, view, locale, workers, actions) {
  return ui.row(
    { key: 'workers-cards', w: 'full', gap: 8, wrap: true, align: 'stretch' },
    objectItems(workers, 60).map((worker, index) => {
      const { status, color } = workerStateInfo(locale, worker)
      const title = workerTitle(worker)
      const telemetry = workerTelemetryParts(worker)
      return ui.col(
        {
          key: `worker-card-${asText(safeGet(worker, 'id'), '') || index}`,
          gap: 6,
          pad: 12,
          grow: 1,
          minW: 220,
          fill: 'bg-weak',
          radius: 8,
          hover: 'surface-hover',
          label: `${title}, ${status}. ${tr(locale, 'Open conversation', 'Abrir conversa')}`,
          ...workerPress(view, actions, worker),
        },
        compactChildren([
          ui.row({ gap: 8, align: 'center' }, [
            dot(ui, color),
            ui.text(status, { size: 12, color }),
          ]),
          ui.text(title, { size: 13, weight: 'medium', color: 'text-strong', wrap: true }),
          ui.text(workerSubtitle(worker), { size: 12, color: 'text-weak', truncate: true }),
          telemetry.length > 0
            ? ui.text(telemetry.join(' · '), { size: 12, color: 'text-weaker', tabular: true })
            : null,
        ]),
      )
    }),
  )
}

/** Three weights on a shared scale: before, during and after. */
function timelineWeights(start, end, from, span) {
  if (!Number.isFinite(span) || span <= 0) return [0, 1, 0]
  const at = (value) => Math.max(0, Math.min(1, (value - from) / span))
  const before = at(start)
  // A very short run still gets a visible mark.
  const length = Math.min(1 - Math.min(before, 0.99), Math.max(0.01, at(end) - before))
  return [before, length, Math.max(0, 1 - before - length)]
}

function renderWorkersTimeline(ui, view, locale, workers, actions) {
  const timed = []
  const untimed = []
  for (const worker of objectItems(workers, 60)) {
    const start = readWorkerCreated(worker)
    if (start === null) {
      untimed.push(worker)
      continue
    }
    const updated = readWorkerUpdated(worker)
    const elapsedMs = readWorkerElapsedMs(worker)
    const end = updated !== null && updated >= start ? updated : start + (elapsedMs ?? 0)
    timed.push({ worker, start, end, elapsedMs })
  }
  const nodes = []
  if (timed.length > 0) {
    const from = Math.min(...timed.map((entry) => entry.start))
    const to = Math.max(...timed.map((entry) => entry.end))
    timed.sort((a, b) => a.start - b.start)
    nodes.push(
      ui.col(
        { key: 'workers-timeline-rows', w: 'full', gap: 2, role: 'list' },
        timed.map((entry, index) => {
          const { status, color } = workerStateInfo(locale, entry.worker)
          const title = workerTitle(entry.worker)
          const weights = timelineWeights(entry.start, entry.end, from, to - from)
          return ui.row(
            {
              key: `timeline-row-${asText(safeGet(entry.worker, 'id'), '') || index}`,
              w: 'full',
              gap: 12,
              px: 8,
              py: 7,
              radius: 8,
              align: 'center',
              hover: 'surface-hover',
              label: `${title}, ${status}. ${tr(locale, 'Open conversation', 'Abrir conversa')}`,
              ...workerPress(view, actions, entry.worker),
            },
            [
              ui.text(title, { size: 13, color: 'text-strong', truncate: true, w: 220 }),
              ui.row(
                { grow: 1, h: 8, radius: 4, fill: 'bg-weak', align: 'center' },
                [
                  weights[0] > 0 ? ui.col({ grow: weights[0], h: 8 }, []) : null,
                  ui.col({ grow: weights[1], h: 8, radius: 4, fill: color }, []),
                  weights[2] > 0 ? ui.col({ grow: weights[2], h: 8 }, []) : null,
                ].filter(Boolean),
              ),
              ui.text(entry.elapsedMs !== null ? formatElapsed(entry.elapsedMs) : '—', {
                size: 12,
                color: 'text-weak',
                tabular: true,
                w: 52,
              }),
            ],
          )
        }),
      ),
      ui.row({ w: 'full', px: 8 }, [
        ui.text(clockTime(from).slice(0, 5), { size: 12, color: 'text-weaker', tabular: true }),
        ui.spacer(),
        ui.text(clockTime(to).slice(0, 5), { size: 12, color: 'text-weaker', tabular: true }),
      ]),
    )
  }
  if (untimed.length > 0) {
    nodes.push(
      quiet(
        ui,
        tr(
          locale,
          'OpenCode did not report when these started:',
          'O OpenCode não informou quando estes começaram:',
        ),
      ),
      ...untimed.map((worker) => renderWorker(ui, view, locale, worker, actions)),
    )
  }
  return ui.col({ key: 'workers-timeline', w: 'full', gap: 8 }, nodes)
}

function renderWorkers(ui, view, state) {
  const { locale, actions, workers } = state
  const mode = normalizeRunsView(state.runsView)
  if (workers.length === 0) {
    return panel(ui, { key: 'workers', title: tr(locale, 'Subagents', 'Subagentes') }, [
      quiet(
        ui,
        tr(
          locale,
          'This conversation has not called any subagent yet.',
          'Esta conversa ainda não chamou nenhum subagente.',
        ),
      ),
    ])
  }
  const bodies = {
    tree: renderWorkersTree,
    cards: renderWorkersCards,
    timeline: renderWorkersTimeline,
    list: () =>
      ui.col(
        { w: 'full', gap: 2, role: 'list' },
        workers.map((worker) => renderWorker(ui, view, locale, worker, actions)),
      ),
  }
  return panel(
    ui,
    {
      key: 'workers',
      title: tr(locale, 'Subagents', 'Subagentes'),
      note: String(workers.length),
      action: segmentedNode(
        ui,
        view,
        'runs-view',
        RUNS_VIEWS.map((entry) => ({ id: entry.id, label: tr(locale, entry.en, entry.pt) })),
        mode,
        (value) => {
          if (typeof actions.setRunsView === 'function') actions.setRunsView(value)
        },
      ),
    },
    [
      bodies[mode](ui, view, locale, workers, actions),
      quiet(
        ui,
        tr(
          locale,
          'Open one to read it, send it a message or stop it.',
          'Abra um deles para ler, mandar mensagem ou parar.',
        ),
      ),
    ],
  )
}

function renderRuns(ui, view, state) {
  return [renderWorkers(ui, view, state)]
}

function reviewRow(ui, locale, rawVerdict, index) {
  const entry = asObject(rawVerdict)
  const detail = asText(safeGet(entry, 'detail'), '')
  const match = /^(APPROVE_WITH_NOTES|APPROVE|BLOCK):\s*([\s\S]*)$/.exec(detail)
  const verdict = asText(safeGet(entry, 'verdict'), '') || (match ? match[1] : '')
  const summary = asText(safeGet(entry, 'summary'), '') || (match ? match[2] : detail)
  const agent =
    asText(safeGet(entry, 'agent'), '') || asText(safeGet(entry, 'targetAgent'), '') || 'themis'
  const status = formatReviewVerdictStatus({
    verdict,
    remediationState: asText(safeGet(entry, 'remediationState'), ''),
    canApprove: safeGet(entry, 'canApprove'),
  })
  const info = REVIEW_STATES[status]
  const color = info ? info[2] : 'text-weak'
  const notes = []
  const reason =
    asText(safeGet(entry, 'blockReason'), '') ||
    (safeGet(entry, 'intentMismatch') === true ? 'intent_mismatch' : '')
  if (reason) notes.push(reasonText(locale, reason))
  const attempt = asNumber(safeGet(entry, 'remediationAttempt'), 0)
  const limit = asNumber(safeGet(entry, 'maxRemediations'), 0)
  if (attempt > 0) {
    notes.push(
      `${tr(locale, 'fix attempt', 'tentativa de correção')} ${attempt}${limit > 0 ? `/${limit}` : ''}`,
    )
  }
  return ui.row(
    { key: `verdict-${index}-${agent}`, w: 'full', gap: 10, px: 8, py: 7, align: 'start' },
    [
      ui.col({ h: 18, justify: 'center' }, [dot(ui, color)]),
      ui.col(
        { grow: 1, minW: 0, shrink: true, gap: 2 },
        compactChildren([
          ui.text(summary || pair(locale, info, status), {
            size: 13,
            color: 'text-strong',
            wrap: true,
            selectable: true,
          }),
          notes.length > 0
            ? ui.text(notes.join(' · '), {
                size: 12,
                color: 'text-weak',
                wrap: true,
                selectable: true,
              })
            : null,
        ]),
      ),
      ui.text(agent, { size: 12, color: 'text-weak' }),
      ui.text(pair(locale, info, status), { size: 12, color }),
    ],
  )
}

function renderReviews(ui, locale, verdicts) {
  return panel(
    ui,
    {
      key: 'reviews',
      title: tr(locale, 'Reviews', 'Revisões'),
      note: verdicts.length > 1 ? String(verdicts.length) : '',
    },
    [
      ui.col(
        { w: 'full', gap: 2 },
        verdicts.map((entry, index) => reviewRow(ui, locale, entry, index)),
      ),
    ],
  )
}

function renderApprovals(ui, locale, approvals) {
  return panel(
    ui,
    {
      key: 'approvals',
      title: tr(locale, 'Approvals', 'Aprovações'),
      note: String(approvals.length),
    },
    approvals.map((item, index) => {
      const id = asText(safeGet(item, 'id'), `#${index + 1}`)
      const status = asText(safeGet(item, 'status'), 'pending')
      const labels = {
        approved: ['Approved', 'Aprovado', 'status-success'],
        pending: ['Waiting for you', 'Esperando você', 'status-warning'],
        denied: ['Denied', 'Negado', 'status-danger'],
        expired: ['Expired', 'Expirado', 'text-weak'],
      }
      const info = labels[status]
      return ui.row({ key: `approval-${id}-${index}`, w: 'full', gap: 10, px: 8, py: 6 }, [
        ui.text(asText(safeGet(item, 'title') ?? safeGet(item, 'summary'), id), {
          size: 13,
          color: 'text-strong',
          wrap: true,
          grow: 1,
        }),
        ui.text(pair(locale, info, status), { size: 12, color: info ? info[2] : 'text-weak' }),
      ])
    }),
  )
}

function renderFlightdeck(ui, state, rawSnapshot) {
  const locale = state.locale
  const snapshot = asObject(rawSnapshot)
  const steps = objectItems(safeGet(snapshot, 'steps'), 500)
  const counts = countSteps(steps)
  const verdicts = collectReviewVerdicts(snapshot)
  const approvals = objectItems(safeGet(snapshot, 'approvals'), 50)
  return [
    planProblems(ui, locale, asObject(safeGet(snapshot, 'graph'))),
    approvals.length > 0 ? renderApprovals(ui, locale, approvals) : null,
    panel(
      ui,
      {
        key: 'steps',
        title: tr(locale, 'Steps', 'Etapas'),
        note:
          counts.total > 0
            ? tr(
                locale,
                `${counts.done} of ${counts.total} done`,
                `${counts.done} de ${counts.total} prontas`,
              )
            : '',
      },
      [
        corruptLedgerNotice(ui, locale, snapshot),
        progress(ui, locale, counts),
        steps.length > 0
          ? stepList(ui, locale, steps, STEP_ROWS)
          : quiet(ui, tr(locale, 'No steps yet.', 'Ainda sem etapas.')),
      ],
    ),
    planOrder(ui, locale, snapshot),
    verdicts.length > 0 ? renderReviews(ui, locale, verdicts) : null,
  ]
}

module.exports = {
  REASONS,
  MESSAGE_TAGS,
  TABS,
  RUNS_VIEWS,
  STEP_STATES,
  formatStepTokens,
  formatOrchestrationTokens,
  formatReviewVerdictStatus,
  formatElapsed,
  formatTokensBadge,
  buildLocalWorkerTree,
  normalizeRunsView,
  renderAttention,
  headerStatus,
  renderHeader,
  renderMission,
  renderTeam,
  renderBoard,
  renderWorkers,
  renderRuns,
  renderFlightdeck,
}
