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
  formatUsdOrUnreported,
  formatBytes,
}
