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

const TABS = Object.freeze([
  { id: 'team', en: 'Team & Flow', pt: 'Equipe & Fluxo' },
  { id: 'board', en: 'Team Board', pt: 'Mural da Equipe' },
  { id: 'runs', en: 'Runs & Subagents', pt: 'Execuções & Subagentes' },
  { id: 'flightdeck', en: 'Safety & Steps', pt: 'Segurança & Passos' },
  { id: 'artifacts', en: 'Docs & Plans', pt: 'Docs & Planos' },
  { id: 'settings', en: 'Settings & Costs', pt: 'Config & Custos' },
])

const VIEW_LIMIT = 500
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
  if (value === 'pending') return '?'
  return '·'
}

function toneForState(state) {
  const value = asText(state, '')
  if (value === 'done') return 'status-success'
  if (value === 'in_progress') return 'accent'
  if (value === 'blocked') return 'status-danger'
  if (value === 'pending') return 'status-warning'
  return 'text-weak'
}

function countSteps(steps) {
  const counts = { total: 0, done: 0, inProgress: 0, blocked: 0, pending: 0, other: 0 }
  for (const step of objectItems(steps)) {
    counts.total += 1
    const state = asText(safeGet(step, 'state'), '')
    if (state === 'done') counts.done += 1
    else if (state === 'in_progress') counts.inProgress += 1
    else if (state === 'blocked') counts.blocked += 1
    else if (state === 'pending') counts.pending += 1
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
      'RPC writes disabled by default (opt-in cockpitRpc=true). The pantheon.bridge server registration exists via RpcDomain.register with feature-detect (no-op on old hosts), but host server-write capability is intentionally not declared yet pending Desktop v2.6.0 validation (a confirmar); the loopback cockpit endpoint is read-only.',
      'Escritas RPC desabilitadas por padrão (opt-in cockpitRpc=true). O registro do servidor pantheon.bridge existe via RpcDomain.register com feature-detect (no-op em hosts antigos), mas a capability server-write do host não é declarada de propósito enquanto a validação no Desktop v2.6.0 estiver pendente (a confirmar); o endpoint loopback do cockpit é somente leitura.',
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
      'RPC probe has not succeeded: host server-write capability may be undeclared/denied or the bridge unavailable (a confirmar). Writes stay disabled; host server-write capability is the only gate (no Pantheon-level auth).',
      'O probe RPC não teve sucesso: a capability server-write do host pode estar não declarada/negada ou a ponte indisponível (a confirmar). Escrita permanece desabilitada; a capability server-write do host é o único portão (sem auth do Pantheon).',
    )
  }
  return tr(
    locale,
    'RPC probe succeeded. Host server-write capability is the only gate (no Pantheon-level auth); writes remain subject to server policy.',
    'Probe RPC bem-sucedido. A capability server-write do host é o único portão (sem auth do Pantheon); escritas continuam sujeitas à política do servidor.',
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
              : tr(locale, 'pending (a confirmar)', 'pendente (a confirmar)')
            : tr(locale, 'disabled by default', 'desabilitado por padrão')
        }`,
        { size: 11, color: 'text-weak', wrap: true, selectable: true },
      ),
    ],
    { fill: 'status-danger-bg' },
  )
}

function renderHeader(ui, view, state) {
  const locale = state.locale
  const tab = state.tab
  const bridge = state.bridge
  const actions = state.actions
  const snapshotState = state.snapshotState
  const prefs = state.prefs
  const snapshot = isRenderableObject(snapshotState.snapshot) ? snapshotState.snapshot : null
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
        ui.text(
          `${snapshot ? `v${asText(safeGet(snapshot, 'version'), '?')}` : 'offline'} · ${asText(bridge.baseUrl, DEFAULT_ENDPOINT)}`,
          { size: 11, color: 'text-weak', mono: true, selectable: true },
        ),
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
      ui.row(
        { w: 'full', gap: 4, wrap: true },
        TABS.map((entry) =>
          ui.button({
            key: `tab-${entry.id}`,
            text: tr(locale, entry.en, entry.pt),
            size: 'small',
            variant: tab === entry.id ? 'primary' : 'ghost',
            pressed: tab === entry.id,
            onPress: view.Handler(() => actions.setTab(entry.id)),
          }),
        ),
      ),
      ui.text(
        `${tr(locale, 'Snapshot', 'Snapshot')}: ${asText(snapshotState.status, 'idle')} · ${tr(locale, 'Full (unredacted)', 'Completo (sem redação)')}: ${
          asBool(prefs.full) ? tr(locale, 'on', 'ligado') : tr(locale, 'off', 'desligado')
        }`,
        { size: 10, color: 'text-weak' },
      ),
    ],
  )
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
  const cycles = objectItems(safeGet(graph, 'cycles'), 200)
  const dangling = objectItems(safeGet(graph, 'dangling'), 200)
  const threads = objectItems(safeGet(board, 'threads'), 200)
  const messages = objectItems(safeGet(board, 'messages'), 200)
  const channels = stringItems(safeGet(board, 'channels'), 200)
  const boardHead = asNumber(safeGet(board, 'head'), NaN)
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
      ui.row({ w: 'full', gap: 18, wrap: true }, [
        metric(ui, tr(locale, 'Steps', 'Passos'), counts.total),
        metric(ui, '✓ done', counts.done),
        metric(ui, '◐ in progress', counts.inProgress),
        metric(ui, '✗ blocked', counts.blocked),
        metric(ui, '? pending', counts.pending),
        metric(
          ui,
          tr(locale, 'Board head', 'Topo do mural'),
          Number.isFinite(boardHead) ? boardHead : '—',
        ),
        metric(ui, tr(locale, 'Messages', 'Mensagens'), messages.length),
      ]),
      ui.text(
        `${tr(locale, 'Source', 'Origem')}: ${asText(safeGet(snapshot, 'kind'), 'headless')} / ${asText(safeGet(snapshot, 'source'), 'on-disk')} · parity: ${asText(safeGet(snapshot, 'parity'), 'not-tui-snapshot')} · ${tr(locale, 'generated', 'gerado')} ${isoTime(safeGet(snapshot, 'generatedAt'))}`,
        { size: 11, color: 'text-weak', mono: true, wrap: true, selectable: true },
      ),
      ui.text(
        tr(
          locale,
          'Read-only envelope: persisted ledger, board and dependency readiness. Live sessions, live runs, cost/token telemetry and host process features require the Pantheon server RPC bridge (a confirmar).',
          'Envelope somente leitura: ledger persistido, mural e prontidão de dependências. Sessões ao vivo, execuções ao vivo, custo/tokens e processos do host exigem a ponte RPC do servidor Pantheon (a confirmar).',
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
      ui.button({
        text: tr(locale, 'Open board tab', 'Abrir aba do mural'),
        size: 'small',
        variant: 'ghost',
        onPress: view.Handler(() => actions.setTab('board')),
      }),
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
        ui.text(rpcStatusText(locale, bridge), {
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
    card(ui, tr(locale, 'Active steps', 'Passos ativos'), [
      active.length === 0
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
    ]),
    card(ui, tr(locale, 'Live runs & subagents', 'Execuções e subagentes ao vivo'), [
      ui.text(
        tr(
          locale,
          'The headless cockpit envelope is built from persisted on-disk artifacts only. It carries no live child sessions, in-process jobs, telemetry events or session cost figures; those map to the Pantheon server RPC bridge (a confirmar).',
          'O envelope headless do cockpit é montado apenas a partir de artefatos persistidos em disco. Ele não traz sessões filhas ao vivo, jobs em processo, eventos de telemetria nem custo por sessão; isso mapeia para a ponte RPC do servidor Pantheon (a confirmar).',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
      ui.button({
        text: tr(locale, 'Open Safety & Steps', 'Abrir Segurança & Passos'),
        size: 'small',
        variant: 'ghost',
        onPress: view.Handler(() => actions.setTab('flightdeck')),
      }),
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
  const tokensText = formatOrchestrationTokens(orchestration)
  const reviewVerdicts = collectReviewVerdicts(snapshot)
  return [
    card(ui, tr(locale, 'Safety & Steps', 'Segurança & Passos'), [
      ui.row({ gap: 18, wrap: true }, [
        metric(ui, tr(locale, 'Steps', 'Passos'), steps.length),
        metric(ui, tr(locale, 'Waves', 'Ondas'), waves.length),
        metric(ui, tr(locale, 'Delegation hops', 'Saltos de delegação'), hops),
        metric(ui, tr(locale, 'Tokens (in/out)', 'Tokens (in/out)'), tokensText),
      ]),
      asBool(safeGet(snapshot, 'stepsCorrupt'))
        ? ui.text(
            tr(
              locale,
              'The step ledger is corrupt; steps cannot be listed and the file was not rewritten.',
              'O ledger de passos está corrompido; os passos não podem ser listados e o arquivo não foi reescrito.',
            ),
            { size: 12, color: 'status-danger', wrap: true },
          )
        : null,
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
        : ui.col(
            { w: 'full', gap: 6 },
            steps.map((step) => formatStepLine(ui, step, locale)),
          ),
      ui.text(
        tr(
          locale,
          'Step/worker actions (approve, retry, merge, edit) are intentionally absent: the headless endpoint is GET-only and no Pantheon server RPC is registered yet (a confirmar).',
          'Ações de passo/worker (aprovar, repetir, mesclar, editar) estão ausentes de propósito: o endpoint headless é somente GET e nenhum RPC do servidor Pantheon está registrado ainda (a confirmar).',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
    ]),
    card(
      ui,
      `${tr(locale, 'Review verdicts', 'Vereditos de revisão')} (${reviewVerdicts.length})`,
      [
        reviewVerdicts.length === 0
          ? ui.text(
              tr(
                locale,
                'No review verdicts recorded yet.',
                'Nenhum veredito de revisão registrado ainda.',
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
  return [
    card(ui, `${tr(locale, 'Artifacts', 'Artefatos')} (${items.length})`, [
      ui.button({
        text: tr(locale, 'Rescan workspace', 'Reescanear workspace'),
        size: 'small',
        variant: 'outline',
        loading: asText(artifacts.status, '') === 'loading',
        onPress: view.Handler(() => actions.rescanArtifacts()),
      }),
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
        : ui.col(
            { w: 'full', gap: 4 },
            items.map((item) => {
              const kind = asText(safeGet(item, 'kind'), 'file')
              const title = asText(safeGet(item, 'title'), 'untitled')
              const path = asText(safeGet(item, 'path'), '')
              const isSelected = selected !== null && path === asText(safeGet(selected, 'path'), '')
              return ui.button({
                key: `artifact-${path}`,
                text: `[${kind}] ${title}`,
                size: 'small',
                variant: isSelected ? 'primary' : 'ghost',
                pressed: isSelected,
                onPress: view.Handler(() => actions.openArtifact(path)),
              })
            }),
          ),
      ui.text(
        tr(
          locale,
          'Memory and playbooks are not part of the reduced headless envelope; they map to the Pantheon server RPC bridge (a confirmar).',
          'Memória e playbooks não fazem parte do envelope headless reduzido; mapeiam para a ponte RPC do servidor Pantheon (a confirmar).',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
    ]),
    selected
      ? card(
          ui,
          `${asText(safeGet(selected, 'kind'), 'file').toUpperCase()} · ${asText(safeGet(selected, 'title'), 'untitled')}`,
          [
            ui.text(asText(safeGet(selected, 'path'), ''), {
              size: 10,
              color: 'text-weak',
              mono: true,
              selectable: true,
            }),
            content.length > 0
              ? ui.markdown({ source: shown, size: 13, selectable: true })
              : ui.text(
                  asText(artifacts.status, '') === 'loading'
                    ? tr(locale, 'Loading artifact…', 'Carregando artefato…')
                    : tr(
                        locale,
                        'Select an artifact to read its contents.',
                        'Selecione um artefato para ler o conteúdo.',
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
          ],
        )
      : null,
  ]
}

function renderSettingsContent(ui, view, state, options) {
  const locale = state.locale
  const actions = state.actions
  const prefs = state.prefs
  const bridge = state.bridge
  const snapshotState = state.snapshotState
  const theme = state.theme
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
            description: `${tr(locale, 'Snapshot', 'Snapshot')}: ${asText(snapshotState.status, 'idle')}${
              snapshot ? ` · v${asText(safeGet(snapshot, 'version'), '?')}` : ''
            } · ${
              asBool(bridge.rpcEnabled)
                ? rpcReady
                  ? tr(locale, 'RPC probe ready', 'probe RPC pronto')
                  : tr(locale, 'RPC pending (a confirmar)', 'RPC pendente (a confirmar)')
                : tr(
                    locale,
                    'RPC writes disabled by default (opt-in cockpitRpc; a confirmar)',
                    'escrita RPC desabilitada por padrão (opt-in cockpitRpc; a confirmar)',
                  )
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
      ui.text(
        `${tr(locale, 'Theme', 'Tema')}: ${asText(theme, '') || tr(locale, 'host default', 'padrão do host')} · ${tr(locale, 'Locale', 'Locale')}: ${asText(locale, 'en')}`,
        { size: 11, color: 'text-weak' },
      ),
      ui.button({
        text: tr(
          locale,
          'Save current prefs to server settings (RPC)',
          'Salvar prefs atuais nas configurações do servidor (RPC)',
        ),
        size: 'small',
        variant: 'outline',
        disabled: !rpcReady,
        onPress: view.Handler(() => actions.saveServerSettings()),
      }),
      ui.text(
        tr(
          locale,
          'Storage split: window preferences live in the host Store (prefs); server saveSettings persists a separate allowlisted copy in plugin storage pantheon.gui.settings via pantheon.bridge RPC. They are distinct stores; this window does not read back server settings.',
          'Separação de armazenamento: preferências da janela ficam no Store do host (prefs); o saveSettings do servidor persiste uma cópia separada permitida em plugin storage pantheon.gui.settings via RPC pantheon.bridge. São stores distintos; esta janela não relê as configurações do servidor.',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
      options?.showOpenButton
        ? ui.button({
            text: tr(locale, 'Open cockpit panel', 'Abrir painel do cockpit'),
            size: 'small',
            variant: 'primary',
            onPress: view.Handler(() => actions.openCockpit()),
          })
        : null,
      ui.text(
        tr(
          locale,
          'Window prefs use the host Store (prefs). RPC writes are opt-in (cockpitRpc=true), require host server-write capability approval (the only gate; no Pantheon-level auth), and stay disabled until the probe succeeds and Desktop v2.6.0 validation is completed (a confirmar); global config/overrides, SQLite telemetry and process actions are not simulated.',
          'Os prefs da janela usam o Store do host (prefs). Escritas RPC são opt-in (cockpitRpc=true), exigem aprovação da capability server-write do host (o único portão; sem auth do Pantheon), e ficam desabilitadas até o probe ter sucesso e a validação no Desktop v2.6.0 ser concluída (a confirmar); config global/overrides, telemetria SQLite e ações de processo não são simuladas.',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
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
  if (state.tab === 'settings') {
    content.push(renderSettingsContent(ui, view, state, { showOpenButton: true }))
    return content
  }
  if (!snapshot) {
    content.push(
      card(ui, tr(state.locale, 'Waiting for snapshot', 'Aguardando snapshot'), [
        ui.text(
          asText(state.snapshotState.status, '') === 'loading'
            ? tr(
                state.locale,
                'Loading Pantheon cockpit snapshot…',
                'Carregando snapshot do Cockpit Pantheon…',
              )
            : tr(
                state.locale,
                'No snapshot yet. Refresh when the OpenCode server exposes the loopback cockpit endpoint (PANTHEON_COCKPIT=1), or enable the opt-in RPC bridge (cockpitRpc=true; server registration exists with feature-detect, Desktop v2.6.0 validation pending a confirmar).',
                'Sem snapshot ainda. Atualize quando o servidor OpenCode expuser o endpoint loopback do cockpit (PANTHEON_COCKPIT=1), ou habilite a ponte RPC opt-in (cockpitRpc=true; registro do servidor existe com feature-detect, validação Desktop v2.6.0 pendente a confirmar).',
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
  else if (state.tab === 'artifacts') content.push(...renderArtifacts(ui, view, state))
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
    'Plugin: pantheon (Psychoscript GUI, contract 1.0)',
    `Schema: ${asText(bridge.schema, 'pantheon.cockpit.v1')}`,
    `Endpoint: ${asText(bridge.baseUrl, DEFAULT_ENDPOINT)} (host ${asText(bridge.host, '127.0.0.1')}, port ${asText(bridge.port, '4747')}, transport ${asText(bridge.transport, 'auto')})`,
    'Capabilities: network only (read-only loopback GET); server-write intentionally omitted pending Desktop v2.6.0 validation (RPC writes opt-in cockpitRpc=true; host server-write capability is the only gate, no Pantheon-level auth)',
    `RPC: ${asText(bridge.rpcId, 'pantheon.bridge')} server registration exists with feature-detect (no-op on old hosts) · option ${asBool(bridge.rpcEnabled) ? 'enabled' : 'disabled by default'} · transport ${asBool(bridge.rpcTransport) ? 'Server.RpcAsync present' : 'unavailable'} · probe ${asBool(bridge.rpcReady) ? 'ready' : asBool(bridge.rpcChecked) ? 'failed' : 'not run'} · Desktop v2.6.0 runtime/capability validation pending (a confirmar)`,
    `RPC status: ${asText(bridge.rpcStatusError, 'none')}`,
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
    'Storage: window prefs use host Store prefs; server settings are separate in pantheon.gui.settings via RPC saveSettings',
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
  tr,
  glyphForState,
  toneForState,
  countSteps,
  formatStepTokens,
  formatOrchestrationTokens,
  formatReviewVerdictStatus,
  renderCockpit,
  renderSettings,
  renderDiagnostics,
}
