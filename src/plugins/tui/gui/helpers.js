'use strict'

/**
 * Shared building blocks of the Desktop cockpit: guards for untrusted snapshot
 * fields, formatting, and small `ui.*` nodes. Pure, no host access.
 */

const VIEW_LIMIT = 500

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
  if (value === 'interrupted') return '◌'
  if (value === 'cancelled') return '–'
  if (value === 'pending') return '○'
  return '·'
}

function toneForState(state) {
  const value = asText(state, '')
  if (value === 'done') return 'status-success'
  if (value === 'in_progress') return 'accent'
  if (value === 'blocked') return 'status-danger'
  if (value === 'rolled_back' || value === 'interrupted') return 'status-warning'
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
    interrupted: 0,
    other: 0,
  }
  for (const step of objectItems(steps)) {
    const state = asText(safeGet(step, 'state'), '')
    // Called off by the user: neither done nor still to do.
    if (state === 'cancelled') continue
    counts.total += 1
    if (state === 'done') counts.done += 1
    else if (state === 'in_progress') counts.inProgress += 1
    else if (state === 'blocked') counts.blocked += 1
    else if (state === 'pending') counts.pending += 1
    else if (state === 'rolled_back') counts.rolledBack += 1
    else if (state === 'interrupted') counts.interrupted += 1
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

function badgeNode(ui, label, tone) {
  if (typeof ui.badge === 'function') {
    return ui.badge({ text: label, tone: tone || 'neutral' })
  }
  if (typeof ui.pill === 'function') {
    return ui.pill({ text: label, tone: tone || 'neutral' })
  }
  return ui.text(`[${label}]`, { size: 10, color: tone || 'text-weak', mono: true })
}

function segmentedNode(ui, view, key, items, value, onChange) {
  if (typeof ui.segmented === 'function') {
    return ui.segmented({
      key,
      items,
      value,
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

/**
 * Localize known Cockpit/bridge error messages for a Portuguese screen.
 * Bridge diagnostics stay canonical English; only user-facing notices pass
 * through here, so raw host details in the middle of a sentence are the only
 * untranslated fragment left when the host itself speaks English.
 */
function localizeGuiMessage(locale, value) {
  const text = asText(value, '')
  if (text.length === 0 || !asText(locale, 'en').toLowerCase().startsWith('pt')) return text
  const exact = {
    'Pantheon cockpit snapshot unavailable.': 'Resumo do painel do Pantheon indisponível.',
    'Settings RPC unavailable.': 'RPC de ajustes indisponível.',
    'Memory search failed.': 'Falha na busca da memória.',
    'Server.RpcAsync is not available in this host.':
      'Server.RpcAsync não está disponível neste host.',
    'Http.FetchAsync is not available in this host.':
      'Http.FetchAsync não está disponível neste host.',
    'Pantheon settings response was not a JSON object.':
      'A resposta de ajustes do Pantheon não era um objeto JSON.',
    'Pantheon server RPC is disabled in bridge options (cockpitRpc is not true). Enable cockpitRpc=true with host server-rpc capability approval and a passing bridge probe.':
      'A RPC do servidor Pantheon está desligada nas opções da ponte (cockpitRpc não é true). Ative cockpitRpc=true com aprovação da capacidade server-rpc do host e um probe aprovado.',
    'Pantheon server RPC bridge registration/health check has not succeeded; writes stay disabled.':
      'O registro ou a verificação da ponte RPC do servidor Pantheon não deu certo; as gravações continuam desligadas.',
    'Plugin option cockpitToken contains control characters or only whitespace and was rejected; no request was sent.':
      'A opção cockpitToken do plugin contém caracteres de controle ou só espaços e foi recusada; nenhuma solicitação foi enviada.',
    'Board message payload must be an object.': 'O corpo da mensagem do mural deve ser um objeto.',
    'Unknown board message field.': 'Campo desconhecido na mensagem do mural.',
    'Board channel must be a string.': 'O canal do mural deve ser um texto.',
    'Board channel is invalid.': 'O canal do mural é inválido.',
    'Board tag is invalid.': 'A etiqueta do mural é inválida.',
    'Settings payload must be an object.': 'O payload de ajustes deve ser um objeto.',
    'Settings payload is empty.': 'O payload de ajustes está vazio.',
    'Only tab, locale and full may be saved through the server settings RPC; window prefs stay in the host Store.':
      'Somente tab, locale e full podem ser salvos pela RPC de ajustes do servidor; as preferências da janela ficam no Store do host.',
    'Invalid tab value.': 'Aba inválida.',
    'Invalid locale value.': 'Idioma inválido.',
    'Invalid full value.': 'Valor de full inválido.',
    'Settings patch must be an object.': 'A alteração de ajustes deve ser um objeto.',
    'Memory search input must be an object.': 'A entrada da busca na memória deve ser um objeto.',
    'Unknown memory search field.': 'Campo desconhecido na busca na memória.',
    'Memory search query is required.': 'A consulta da busca na memória é obrigatória.',
    'Memory search query is invalid.': 'A consulta da busca na memória é inválida.',
    'Memory search namespace must be a string.':
      'O namespace da busca na memória deve ser um texto.',
    'Memory search namespace is invalid.': 'O namespace da busca na memória é inválido.',
    'Memory search top_k is invalid.': 'O top_k da busca na memória é inválido.',
    'Action input must be an object.': 'A entrada da ação deve ser um objeto.',
    'Unknown read-artifact field.': 'Campo desconhecido ao ler o documento.',
    'Unknown command.': 'Comando desconhecido.',
    'Artifact exceeds the 512 KiB limit.': 'O documento ultrapassa o limite de 512 KiB.',
  }
  if (Object.hasOwn(exact, text)) return exact[text]
  const patterns = [
    [
      /^Pantheon cockpit endpoint (\S+) did not return a valid (\S+) envelope \((.*)\)\.$/,
      'O endpoint do painel do Pantheon $1 não devolveu um envelope $2 válido ($3).',
    ],
    [
      /^Pantheon cockpit endpoint (\S+) returned no response\.[\s\S]*$/,
      'O endpoint do painel do Pantheon $1 não respondeu. Ative o painel local com PANTHEON_COCKPIT=1 (confira PANTHEON_COCKPIT_PORT/PANTHEON_COCKPIT_TOKEN) ou garanta que a ponte RPC do servidor Pantheon esteja registrada.',
    ],
    [
      /^Pantheon cockpit endpoint (\S+) is unavailable \(([^)]*)\)\.[\s\S]*$/,
      'O endpoint do painel do Pantheon $1 está indisponível ($2). Ative o painel local com PANTHEON_COCKPIT=1 (confira PANTHEON_COCKPIT_PORT/PANTHEON_COCKPIT_TOKEN) ou garanta que a ponte RPC do servidor Pantheon esteja registrada.',
    ],
    [
      /^Pantheon cockpit endpoint (\S+) rejected the request \(HTTP 401\)\.[\s\S]*$/,
      'O endpoint do painel do Pantheon $1 rejeitou a solicitação (HTTP 401). Defina a opção cockpitToken do plugin igual a PANTHEON_COCKPIT_TOKEN.',
    ],
    [
      /^Pantheon cockpit endpoint (\S+) rejected the Host header \(HTTP 421\)\.[\s\S]*$/,
      'O endpoint do painel do Pantheon $1 rejeitou o cabeçalho Host (HTTP 421). Use um host local configurado com PANTHEON_COCKPIT_HOST.',
    ],
    [
      /^Pantheon cockpit request to (\S+) failed: (.*)$/,
      'A solicitação ao painel do Pantheon $1 falhou: $2',
    ],
    [
      /^Pantheon server RPC ([^.]+)\.([^ ]+) failed: (.*)$/,
      'A RPC do servidor Pantheon $1.$2 falhou: $3',
    ],
    [
      /^Pantheon server RPC ([^.]+)\.([^ ]+) returned no response\.$/,
      'A RPC do servidor Pantheon $1.$2 não retornou resposta.',
    ],
    [
      /^Pantheon server RPC ([^.]+)\.([^ ]+) failed \((.*)\)\.$/,
      'A RPC do servidor Pantheon $1.$2 falhou ($3).',
    ],
    [
      /^Pantheon server RPC ([^.]+)\.([^ ]+) response could not be read: (.*)$/,
      'Não foi possível ler a resposta da RPC do servidor Pantheon $1.$2: $3',
    ],
    [
      /^Pantheon settings request to (\S+) failed: (.*)$/,
      'A solicitação de ajustes ao Pantheon $1 falhou: $2',
    ],
    [
      /^Pantheon cockpit snapshot failed: (.*)$/,
      'Falha ao obter o resumo do painel do Pantheon: $1',
    ],
    [/^Artifact scan failed: (.*)$/, 'Falha ao verificar os documentos: $1'],
    [/^Refused artifact path: (.*)\.$/, 'Caminho de documento recusado: $1.'],
    [/^Unable to read (.*): (.*)$/, 'Não foi possível ler $1: $2'],
    [/^Unable to read (.*)\.$/, 'Não foi possível ler $1.'],
    [
      /^Action (.*) is not an allowed read-only Cockpit action\.$/,
      'A ação $1 não é permitida no painel somente leitura.',
    ],
    [
      /^Board message body must be between 1 and (\d+) characters\.$/,
      'O texto da mensagem do mural deve ter entre 1 e $1 caracteres.',
    ],
    [
      /^Settings patch must contain only allowed sections: (.*)\.$/,
      'A alteração de ajustes deve conter somente seções permitidas: $1.',
    ],
    [
      /^The host Http service is not available in this window\.[\s\S]*$/,
      'O serviço Http do host não está disponível nesta janela. Ative o painel local com PANTHEON_COCKPIT=1 ou garanta que a ponte RPC do servidor Pantheon esteja registrada.',
    ],
  ]
  for (const [pattern, replacement] of patterns) {
    if (pattern.test(text)) return text.replace(pattern, replacement)
  }
  return text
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

module.exports = {
  VIEW_LIMIT,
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
  ensureView,
  glyphForState,
  toneForState,
  countSteps,
  compactChildren,
  card,
  clockTime,
  dayLabel,
  icon,
  listRow,
  metric,
  isoTime,
  badgeNode,
  segmentedNode,
  selectNode,
  inputNode,
  collapsibleNode,
  localizeGuiMessage,
  formatUsdOrUnreported,
  formatBytes,
}
