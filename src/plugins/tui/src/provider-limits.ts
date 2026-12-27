// biome-ignore-all lint/suspicious/noExplicitAny: OpenCode exposes its TUI API at runtime.

/**
 * provider-limits.ts — how much of each provider's limit is used, ready to draw.
 *
 * The numbers come from Pantheon's own server half (`pantheon.bridge`, method `providerUsage`),
 * which holds the logins, asks each provider and reuses the answers. No login, header or
 * provider address reaches this side. Without that server half there is nothing to draw.
 */

import { type Accessor, createEffect, createSignal, onCleanup, onMount } from 'solid-js'

type WindowKind = '5h' | 'day' | 'week' | 'month' | 'period'

interface LimitWindow {
  readonly kind: WindowKind
  readonly percent: number
  readonly limited: boolean
  readonly resetsAt: number | null
}

export interface ProviderLimits {
  readonly id: string
  readonly label: string
  readonly modelProviders: readonly string[]
  readonly state: 'ok' | 'sign-in' | 'no-answer'
  readonly windows: readonly LimitWindow[]
  readonly money: {
    readonly amount: number
    readonly currency: string
    readonly meaning: 'left' | 'spent'
  } | null
  readonly readAt: number | null
}

export type LimitLevel = 'normal' | 'near' | 'out' | 'quiet'

export interface LimitRow {
  readonly label: string
  /** `38%`, or empty when the row is a name, a balance or a message. */
  readonly percent: string
  /** The end of the line: the time left, a balance or a message. */
  readonly end: string
  readonly level: LimitLevel
}

export interface LimitGroup {
  readonly name: string
  readonly note: string
  readonly rows: readonly LimitRow[]
}

const KINDS: Readonly<Record<WindowKind, readonly [en: string, pt: string]>> = {
  '5h': ['5 hours', '5 horas'],
  day: ['Day', 'Dia'],
  week: ['Week', 'Semana'],
  month: ['Month', 'Mês'],
  period: ['Plan', 'Plano'],
}
const MINUTE = 60_000

/** From here on the row changes color. */
const NEAR_LIMIT = 80
/** A turn that ends sooner than this after the last answer does not ask again. */
const ASK_GAP_MS = 20_000
/** After several calls without an answer, wait longer. */
const QUIET_GAP_MS = 10 * MINUTE
/** A provider was still answering, or Pantheon's server half is still starting. */
const AGAIN_MS = 2_500
const MAX_TRIES = 5
/** An older reading shows the time it was taken. */
const STALE_MS = 15 * MINUTE
/** Rows in the sidebar besides the provider of the model in use. */
const MAX_OTHERS = 5

/** `45min`, `2h10`, `35h`, `3d`: never more than five cells. */
export function formatTimeLeft(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE))
  if (minutes < 60) return `${minutes}min`
  const hours = Math.floor(minutes / 60)
  if (hours >= 48) return `${Math.round(hours / 24)}d`
  const rest = minutes % 60
  return hours >= 24 || rest === 0 ? `${hours}h` : `${hours}h${String(rest).padStart(2, '0')}`
}

/** Read before the window turned over, and not read again yet: the number is no longer true. */
const turnedOver = (window: LimitWindow, readAt: number, now: number): boolean =>
  window.resetsAt !== null && window.resetsAt > readAt && window.resetsAt <= now

function windowRow(
  window: LimitWindow,
  label: string,
  readAt: number,
  now: number,
  isPt: boolean,
): LimitRow {
  if (turnedOver(window, readAt, now)) {
    return { label, percent: '—', end: isPt ? 'zerou' : 'reset', level: 'normal' }
  }
  const out = window.limited || window.percent >= 100
  return {
    label,
    // 99.6% used is not all used, so only a real limit reads 100%.
    percent: `${out ? 100 : Math.min(99, Math.round(window.percent))}%`,
    end:
      window.resetsAt === null || window.resetsAt <= now
        ? ''
        : formatTimeLeft(window.resetsAt - now),
    level: out ? 'out' : window.percent >= NEAR_LIMIT ? 'near' : 'normal',
  }
}

function moneyText(money: NonNullable<ProviderLimits['money']>, isPt: boolean): string {
  const [left, spent] = isPt ? ['saldo', 'gasto'] : ['balance', 'spent']
  const sign = money.currency === 'CNY' ? '¥' : '$'
  return `${money.meaning === 'left' ? left : spent} ${sign}${money.amount.toFixed(2)}`
}

/** `read at 10:42` once a reading is old, otherwise empty. */
function staleNote(readAt: number | null, now: number, isPt: boolean): string {
  if (readAt === null || now - readAt < STALE_MS) return ''
  const at = new Date(readAt)
  const two = (value: number) => String(value).padStart(2, '0')
  return `${isPt ? 'lido às' : 'read at'} ${two(at.getHours())}:${two(at.getMinutes())}`
}

function allRows(provider: ProviderLimits, now: number, isPt: boolean): LimitRow[] {
  const rows = provider.windows.map((window) =>
    windowRow(window, KINDS[window.kind][isPt ? 1 : 0], provider.readAt ?? now, now, isPt),
  )
  return provider.money === null
    ? rows
    : [
        ...rows,
        { label: '', percent: '', end: moneyText(provider.money, isPt), level: 'normal' as const },
      ]
}

/** The fullest window decides; without one, the balance. */
function oneRow(provider: ProviderLimits, now: number, isPt: boolean): LimitRow {
  const fullest = [...provider.windows].sort(
    (a, b) => Number(b.limited) - Number(a.limited) || b.percent - a.percent,
  )[0]
  return fullest !== undefined
    ? windowRow(fullest, provider.label, provider.readAt ?? now, now, isPt)
    : {
        label: provider.label,
        percent: '',
        end: provider.money === null ? '' : moneyText(provider.money, isPt),
        level: 'normal',
      }
}

export interface SidebarLimits {
  readonly title: string
  readonly rows: readonly LimitRow[]
  /** `3 more`, or empty. */
  readonly more: string
  readonly note: string
}

/**
 * The sidebar: one provider in full, or the provider of the model in use in full and one line
 * for each other. A provider that gives no numbers is left to the cockpit.
 */
export function sidebarLimits(
  providers: readonly ProviderLimits[],
  modelProvider: string | null,
  now: number,
  isPt: boolean,
): SidebarLimits | null {
  const known = providers.filter((p) => p.windows.length > 0 || p.money !== null)
  const [first] = known
  if (first === undefined) return null
  const noteOf = (shown: readonly ProviderLimits[]) =>
    staleNote(Math.min(...shown.map((p) => p.readAt ?? now)), now, isPt)
  if (known.length === 1) {
    return { title: first.label, rows: allRows(first, now, isPt), more: '', note: noteOf(known) }
  }
  const current = known.find(
    (p) => modelProvider !== null && p.modelProviders.includes(modelProvider),
  )
  const rows: LimitRow[] = []
  if (current !== undefined && allRows(current, now, isPt).length > 1) {
    rows.push({ label: current.label, percent: '', end: '', level: 'normal' })
    for (const row of allRows(current, now, isPt)) rows.push({ ...row, label: `  ${row.label}` })
  } else if (current !== undefined) {
    rows.push(oneRow(current, now, isPt))
  }
  // Whoever is close to the limit comes first, so the cut never hides it.
  const rank = { out: 0, near: 1, normal: 2, quiet: 2 } as const
  const others = known
    .filter((p) => p !== current)
    .map((provider) => ({ provider, row: oneRow(provider, now, isPt) }))
    .sort((a, b) => rank[a.row.level] - rank[b.row.level])
  const hidden = others.length - MAX_OTHERS
  return {
    title: isPt ? 'Limites' : 'Limits',
    rows: [...rows, ...others.slice(0, MAX_OTHERS).map((entry) => entry.row)],
    more: hidden > 0 ? (isPt ? `mais ${hidden}` : `${hidden} more`) : '',
    note: noteOf([
      ...(current === undefined ? [] : [current]),
      ...others.slice(0, MAX_OTHERS).map((entry) => entry.provider),
    ]),
  }
}

/** The cockpit: every provider with a login, also the ones that gave no numbers. */
export function cockpitLimits(
  providers: readonly ProviderLimits[],
  now: number,
  isPt: boolean,
): LimitGroup[] {
  return providers.map((provider) => {
    if (provider.state !== 'ok') {
      const end =
        provider.state === 'sign-in'
          ? isPt
            ? 'entre de novo com /connect'
            : 'sign in again with /connect'
          : isPt
            ? 'sem resposta agora'
            : 'no answer right now'
      return { name: provider.label, note: end, rows: [] }
    }
    const rows = allRows(provider, now, isPt).map((row) => {
      if (row.percent === '' || row.percent === '—' || row.end === '') return row
      const word = row.level === 'out' ? ['back in', 'volta em'] : ['resets in', 'zera em']
      return { ...row, end: `${word[isPt ? 1 : 0]} ${row.end}` }
    })
    const [only] = rows
    if (rows.length === 1 && only?.percent === '') {
      return { name: provider.label, note: only.end, rows: [] }
    }
    return { name: provider.label, note: staleNote(provider.readAt, now, isPt), rows }
  })
}

// ─── Reading ─────────────────────────────────────────────────────────

const BRIDGE = {
  id: 'pantheon.bridge',
  methods: { providerUsage: { input: { type: 'object' }, output: { type: 'object' } } },
  events: {},
} as const

export interface LimitsReader {
  readonly providers: Accessor<readonly ProviderLimits[]>
  /** Ask again, unless the last answer is still fresh. Never throws. */
  readonly refresh: () => Promise<void>
}

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** One reading shared by every screen. A failure keeps the last good one. */
export function createLimitsReader(
  call: () => Promise<any>,
  options: { readonly clock?: () => number; readonly againMs?: number } = {},
): LimitsReader {
  const clock = options.clock ?? Date.now
  const [providers, setProviders] = createSignal<readonly ProviderLimits[]>([])
  let asking: Promise<void> | null = null
  let nextAt = 0
  const read = async () => {
    for (let tries = 1; tries <= MAX_TRIES; tries++) {
      const answer = await call().catch(() => null)
      if (Array.isArray(answer?.json?.providers)) {
        setProviders(answer.json.providers)
        nextAt = clock() + ASK_GAP_MS
        if (answer.json.pending !== true) return
      } else {
        nextAt = clock() + QUIET_GAP_MS
      }
      if (tries < MAX_TRIES) await wait(options.againMs ?? AGAIN_MS)
    }
  }
  return {
    providers,
    refresh: () => {
      if (asking !== null) return asking
      if (clock() < nextAt) return Promise.resolve()
      asking = read().finally(() => {
        asking = null
      })
      return asking
    },
  }
}

const readers = new WeakMap<object, LimitsReader>()

function readerOf(context: any, directory: () => string): LimitsReader | null {
  if (typeof context?.client?.rpc !== 'function') return null
  const known = readers.get(context.client)
  if (known) return known
  const reader = createLimitsReader(async () =>
    context.client.rpc(BRIDGE).providerUsage({}, { location: { directory: directory() } }),
  )
  readers.set(context.client, reader)
  return reader
}

/** Whether `@slkiser/opencode-quota` is loaded: it draws the same numbers in the same sidebar. */
export async function hasQuotaPlugin(context: any, directory: string): Promise<boolean> {
  try {
    const answer = await context.client.plugin.list({ location: { directory } })
    const plugins = Array.isArray(answer) ? answer : answer?.data
    return (
      Array.isArray(plugins) &&
      plugins.some(
        (plugin: any) =>
          plugin?.state?.status !== 'failed' &&
          `${plugin?.id} ${plugin?.source?.target}`.includes('opencode-quota'),
      )
    )
  } catch {
    return false
  }
}

/** A turn ended, or a login was added, renewed or removed. */
const ASK_AFTER = [
  'session.execution.succeeded',
  'session.execution.failed',
  'credential.updated',
] as const

/**
 * The reading for one mounted screen: on opening, after a turn, and when a window turns over.
 * While `enabled` is false nothing is asked, so no provider hears from Pantheon.
 */
export function useProviderLimits(
  context: any,
  directory: () => string,
  enabled: () => boolean,
): { readonly providers: Accessor<readonly ProviderLimits[]>; readonly now: Accessor<number> } {
  const reader = readerOf(context, directory)
  const [now, setNow] = createSignal(Date.now())
  if (reader === null) return { providers: () => [], now }
  const providers = () => (enabled() ? reader.providers() : [])
  const refresh = () => {
    if (enabled()) void reader.refresh().then(() => setNow(Date.now()))
  }
  createEffect(refresh)
  onMount(() => {
    for (const type of ASK_AFTER) {
      try {
        const stop = context.data?.on?.(type, refresh)
        if (typeof stop === 'function') onCleanup(stop)
      } catch {
        /* the event is not published here; the first reading stays */
      }
    }
  })
  // The clock runs only while there is a countdown on screen.
  createEffect(() => {
    if (providers().length === 0) return
    const timer = setInterval(() => {
      const at = Date.now()
      setNow(at)
      const over = reader
        .providers()
        .some((p) => p.windows.some((window) => turnedOver(window, p.readAt ?? at, at)))
      if (over) refresh()
    }, MINUTE)
    onCleanup(() => clearInterval(timer))
  })
  return { providers, now }
}
