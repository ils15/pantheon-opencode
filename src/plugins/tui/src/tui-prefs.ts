// biome-ignore-all lint/suspicious/noExplicitAny: stored prefs are host JSON of a known shape.
/**
 * tui-prefs.ts — the TUI personalization core (the settings window's TUI tab).
 *
 * TUI-local copy doctrine (same as cost-data.ts): the bundle must stay
 * self-contained. Persistence is the HOST's durable plugin storage
 * (`context.storage.store('tui-prefs', { initial })` — reactive solid store,
 * live-synced across TUI instances); this module owns the SHAPE and the pure
 * operations, never the store handle. When a location/server identity is
 * available the storage key is namespaced (`tui-prefs-<hash of serverKey>`); the
 * legacy `tui-prefs` key is migrated once and left intact.
 *
 * v1 surfaces: sidebar fixed headers, sidebar blocks, the Context block's
 * sub-lines and gauge style, and the two Pantheon footer lines. Everything
 * defaults to on — the window exists to turn things OFF. Host-owned
 * `prompt.hints` (TUI config) is intentionally not duplicated here: the local
 * `footer.prompt` toggle only gates Pantheon's additive running-delegation
 * line, and the home command hints honor the host setting when it is exposed.
 */

import { createHash } from 'node:crypto'
import type { Context } from '@opencode/plugin/tui/context'
import type { Accessor, Setter } from 'solid-js'
import { createSignal } from 'solid-js'
import type { SettingsDraft, SettingsRow, SettingsTab } from './pantheon-settings-state.ts'
import { resolveLanguage } from './settings-i18n.ts'

// ── The durable store handle (host storage, one per plugin) ────────────
// Created once at setup and stashed under a globalThis symbol so
// hot-reload generations keep sharing the same live store (the same
// singleton doctrine as the plugin's SINGLETON guard). Handles are keyed per
// resolved storage key so one server/location never reuses another's store.

export const LEGACY_TUI_PREFS_STORAGE_KEY = 'tui-prefs'
/** The host turns the key into a file name and refuses anything but letters, digits, `.`, `_`
 *  and `-`, so a directory goes in as a hash: `/home/me/app` and `D:\\app` alike. */
const NAMESPACED_TUI_PREFS_STORAGE_KEY_PREFIX = 'tui-prefs-'
/** Marker used to detect a freshly-created namespaced store (no exists API). */
const LEGACY_MIGRATION_PROBE_KEY = '__pantheonTuiPrefsMigrationProbe'

const PREFS_SYMBOL = Symbol.for('pantheon.tui.prefs.v1')
const DRAFT_PREVIEW_SYMBOL = Symbol.for('pantheon.tui.draft_preview.v1')
type PrefsStore = readonly [TuiPrefs, (mutation: (draft: TuiPrefs) => void) => Promise<void>]
type DraftSignal = [Accessor<SettingsDraft | undefined>, Setter<SettingsDraft | undefined>]
interface PrefsRegistry {
  readonly stores: Map<string, PrefsStore>
  activeKey?: string
}

function normalizeTuiPrefsNamespace(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/** Resolve the server/location namespace from a host `LocationRef`-shaped
 *  object: workspace id when present (stable per server), else directory. */
export function resolveTuiPrefsNamespace(location: unknown): string | undefined {
  if (typeof location !== 'object' || location === null) return undefined
  const ref = location as { readonly workspaceID?: unknown; readonly directory?: unknown }
  return normalizeTuiPrefsNamespace(ref.workspaceID) ?? normalizeTuiPrefsNamespace(ref.directory)
}

/** The host storage key for a namespace; absent/blank stays on the legacy key. */
export function resolveTuiPrefsStorageKey(namespace?: string | undefined): string {
  const normalized = normalizeTuiPrefsNamespace(namespace)
  return normalized === undefined
    ? LEGACY_TUI_PREFS_STORAGE_KEY
    : `${NAMESPACED_TUI_PREFS_STORAGE_KEY_PREFIX}${createHash('sha256').update(normalized).digest('hex').slice(0, 16)}`
}

function deriveTuiPrefsNamespace(context: unknown): string | undefined {
  try {
    const ctx = context as {
      readonly location?: unknown
      readonly data?: { readonly location?: { readonly default?: () => unknown } }
    }
    let location = ctx?.location
    if (location === undefined && typeof ctx?.data?.location?.default === 'function') {
      location = ctx.data.location.default()
    }
    return resolveTuiPrefsNamespace(location)
  } catch {
    return undefined
  }
}

function getStoreRegistry(): PrefsRegistry {
  const g = globalThis as unknown as Record<PropertyKey, unknown>
  const raw = g[PREFS_SYMBOL]
  if (
    typeof raw === 'object' &&
    raw !== null &&
    'stores' in raw &&
    (raw as PrefsRegistry).stores instanceof Map
  ) {
    return raw as PrefsRegistry
  }
  const registry: PrefsRegistry = { stores: new Map() }
  // Earlier bundles stashed the raw tuple; keep sharing it under the legacy key.
  if (Array.isArray(raw) && raw.length >= 2) {
    registry.stores.set(LEGACY_TUI_PREFS_STORAGE_KEY, raw as unknown as PrefsStore)
  }
  g[PREFS_SYMBOL] = registry
  return registry
}

function stash(): PrefsStore | undefined {
  const g = globalThis as Record<PropertyKey, unknown>
  const raw = g[PREFS_SYMBOL]
  if (Array.isArray(raw)) return raw as unknown as PrefsStore
  if (
    typeof raw === 'object' &&
    raw !== null &&
    'stores' in raw &&
    (raw as PrefsRegistry).stores instanceof Map
  ) {
    const registry = raw as PrefsRegistry
    return registry.activeKey === undefined ? undefined : registry.stores.get(registry.activeKey)
  }
  return undefined
}

function getDraftPreviewSignal(): DraftSignal {
  const g = globalThis as Record<PropertyKey, unknown>
  if (!g[DRAFT_PREVIEW_SYMBOL]) {
    g[DRAFT_PREVIEW_SYMBOL] = createSignal<SettingsDraft | undefined>(undefined)
  }
  return g[DRAFT_PREVIEW_SYMBOL] as DraftSignal
}

/** Set the active draft preview overlay (used by settings window to provide live preview). */
export function setTuiDraftPreview(draft: SettingsDraft | undefined): void {
  const [, setDraft] = getDraftPreviewSignal()
  setDraft(draft && Object.keys(draft).length > 0 ? { ...draft } : undefined)
}

/** Clear the active draft preview overlay. */
export function clearTuiDraftPreview(): void {
  const [, setDraft] = getDraftPreviewSignal()
  setDraft(undefined)
}

/** The active draft preview accessor. */
export function tuiDraftPreview(): SettingsDraft | undefined {
  const [draft] = getDraftPreviewSignal()
  return draft()
}

function hasLegacyMigrationProbe(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  return (value as Record<string, unknown>)[LEGACY_MIGRATION_PROBE_KEY] === true
}

function selfHealTuiPrefs(handle: PrefsStore): void {
  // Self-heal: if store was persisted before layout existed or lacks new fields, backfill defaults
  if (
    !handle[0]?.layout ||
    typeof handle[0]?.sidebar?.context?.turnCost !== 'boolean' ||
    typeof handle[0]?.sidebar?.context?.tokenAnatomy !== 'boolean'
  ) {
    handle[1]((draft: any) => {
      if (!draft.layout) {
        draft.layout = { ...DEFAULT_TUI_PREFS.layout }
      }
      if (draft.sidebar?.context) {
        if (typeof draft.sidebar.context.turnCost !== 'boolean') {
          draft.sidebar.context.turnCost = true
        }
        if (typeof draft.sidebar.context.tokenAnatomy !== 'boolean') {
          draft.sidebar.context.tokenAnatomy = true
        }
      }
    }).catch(() => {})
  }
}

function copyTuiPrefsIntoDraft(draft: any, prefs: TuiPrefs): void {
  draft.version = 1
  draft.layout = { ...prefs.layout }
  if (prefs.theme) draft.theme = { ...prefs.theme }
  else delete draft.theme
  draft.sidebar = {
    header: { ...prefs.sidebar.header },
    pinnedSessions: [...(prefs.sidebar.pinnedSessions ?? [])],
    blocks: { ...prefs.sidebar.blocks },
    context: { ...prefs.sidebar.context },
  }
  draft.footer = { ...prefs.footer }
  delete draft[LEGACY_MIGRATION_PROBE_KEY]
}

/** Create (or reuse) the durable prefs store. Fail-open: without host
 *  storage the consumers fall back to DEFAULT_TUI_PREFS (read-only).
 *
 *  The storage key is namespaced by `namespace` (server/location) when
 *  available; otherwise it defaults to the legacy `tui-prefs` key. When the
 *  namespaced key is opened for the first time, the legacy prefs are read
 *  once, copied into the namespaced store, and the legacy key is left intact. */
export function initTuiPrefs(context: Context, namespace?: string | undefined): void {
  const registry = getStoreRegistry()
  const resolvedNamespace =
    normalizeTuiPrefsNamespace(namespace) ?? deriveTuiPrefsNamespace(context)
  const storageKey = resolveTuiPrefsStorageKey(resolvedNamespace)

  if (registry.stores.has(storageKey)) {
    registry.activeKey = storageKey
    return
  }

  try {
    if (storageKey === LEGACY_TUI_PREFS_STORAGE_KEY) {
      const handle = context.storage?.store?.(storageKey, {
        initial: DEFAULT_TUI_PREFS,
      }) as PrefsStore | undefined
      if (handle !== undefined) {
        registry.stores.set(storageKey, handle)
        registry.activeKey = storageKey
        selfHealTuiPrefs(handle)
      }
      return
    }

    const probeInitial = {
      ...DEFAULT_TUI_PREFS,
      [LEGACY_MIGRATION_PROBE_KEY]: true,
    } as unknown as TuiPrefs
    const handle = context.storage?.store?.(storageKey, { initial: probeInitial }) as
      | PrefsStore
      | undefined
    if (handle === undefined) return

    const needsMigration = hasLegacyMigrationProbe(handle[0])
    registry.stores.set(storageKey, handle)
    registry.activeKey = storageKey

    if (needsMigration) {
      const legacy = context.storage?.store?.(LEGACY_TUI_PREFS_STORAGE_KEY, {
        initial: DEFAULT_TUI_PREFS,
      }) as PrefsStore | undefined
      const legacyPrefs = normalizeTuiPrefs(legacy?.[0])
      handle[1]((draft: any) => {
        copyTuiPrefsIntoDraft(draft, legacyPrefs)
      }).catch(() => {})
      return
    }

    selfHealTuiPrefs(handle)
  } catch {
    /* no host storage — defaults stay read-only */
  }
}

/** Deep clone and overlay staged settings draft onto base TuiPrefs. */
export function previewTuiPrefs(base: TuiPrefs, draft?: SettingsDraft): TuiPrefs {
  if (!draft || Object.keys(draft).length === 0) return base
  let hasTui = false
  for (const k of Object.keys(draft)) {
    if (k.startsWith('tui.')) {
      hasTui = true
      break
    }
  }
  if (!hasTui) return base

  const normalized = normalizeTuiPrefs(base)
  const effective: TuiPrefs = {
    version: 1,
    layout: { ...normalized.layout },
    ...(normalized.theme ? { theme: { ...normalized.theme } } : {}),
    sidebar: {
      header: { ...normalized.sidebar.header },
      ...(normalized.sidebar.pinnedSessions
        ? { pinnedSessions: [...normalized.sidebar.pinnedSessions] }
        : {}),
      blocks: { ...normalized.sidebar.blocks },
      context: { ...normalized.sidebar.context },
    },
    footer: { ...normalized.footer },
  }

  for (const [id, value] of Object.entries(draft)) {
    if (id.startsWith('tui.')) {
      applyTuiRow(effective, id, value)
    }
  }
  return effective
}

/** The raw persisted prefs from host storage (no draft overlay). */
export function savedTuiPrefs(): TuiPrefs {
  const s = stash()?.[0]
  if (!s) return DEFAULT_TUI_PREFS
  return normalizeTuiPrefs(s)
}

/** The live reactive prefs (read properties inside memos/JSX — tracked).
 *  When a settings window has an active draft, preview overlays on top
 *  of durable storage in real time. */
export function tuiPrefs(): TuiPrefs {
  const base = savedTuiPrefs()
  const preview = tuiDraftPreview()
  if (!preview) return base
  return previewTuiPrefs(base, preview)
}

/** Stage a mutation against the durable store; resolves when persisted. */
export function mutateTuiPrefs(mutation: (draft: TuiPrefs) => void): Promise<void> {
  const handle = stash()
  if (handle === undefined) return Promise.resolve()
  return handle[1](mutation)
}

export const GAUGE_STYLES: readonly string[] = Object.freeze(['both', 'bar', 'percent', 'off'])
export const ENABLED_CYCLE: readonly string[] = Object.freeze(['enabled', 'disabled'])

export const BAR_SHAPES_CYCLE: readonly string[] = Object.freeze([
  'smooth',
  'line',
  'block',
  'ascii',
  'dots',
  'braille',
])
export const BAR_WIDTHS_CYCLE: readonly string[] = Object.freeze([
  'standard',
  'compact',
  'wide',
  'full',
])
export const LAYOUT_PRESETS_CYCLE: readonly string[] = Object.freeze(['comfortable', 'compact'])
export const SEPARATOR_STYLES_CYCLE: readonly string[] = Object.freeze([
  'spaces',
  'pipes',
  'dots',
  'slashes',
])
export const SETTINGS_VIEW_MODES: readonly string[] = Object.freeze([
  'docked',
  'fullscreen',
  'dialog',
])

export type GaugeStyle = 'both' | 'bar' | 'percent' | 'off'
export type BarShapePref = 'line' | 'block' | 'smooth' | 'ascii' | 'dots' | 'braille'
export type BarWidthPref = 'standard' | 'compact' | 'wide' | 'full'
export type LayoutPresetPref = 'comfortable' | 'compact'
export type SeparatorStylePref = 'spaces' | 'pipes' | 'dots' | 'slashes'
export type SettingsViewModePref = 'docked' | 'fullscreen' | 'dialog'
export type LanguagePref = 'auto' | 'pt-BR' | 'en'

export const LANGUAGE_CYCLE: readonly string[] = Object.freeze(['auto', 'pt-BR', 'en'])

export type ThemeModePref = 'auto' | 'dark' | 'light'
export const THEME_MODES_CYCLE: readonly string[] = Object.freeze(['auto', 'dark', 'light'])

export type AccentColorPref = 'host' | 'pantheon' | 'emerald' | 'cyan' | 'amber' | 'purple' | 'rose'
export const ACCENT_COLORS_CYCLE: readonly string[] = Object.freeze([
  'host',
  'pantheon',
  'emerald',
  'cyan',
  'amber',
  'purple',
  'rose',
])

export const ACCENT_PALETTE: Record<
  AccentColorPref,
  { primary: string; hover: string; muted: string }
> = {
  host: { primary: '#fba970', hover: '#fdba74', muted: '#a1a1aa' },
  pantheon: { primary: '#fba970', hover: '#fdba74', muted: '#a1a1aa' },
  emerald: { primary: '#10b981', hover: '#34d399', muted: '#059669' },
  cyan: { primary: '#06b6d4', hover: '#22d3ee', muted: '#0891b2' },
  amber: { primary: '#f59e0b', hover: '#fbbf24', muted: '#d97706' },
  purple: { primary: '#a855f7', hover: '#c084fc', muted: '#9333ea' },
  rose: { primary: '#f43f5e', hover: '#fb7185', muted: '#e11d48' },
}

export function resolveThemeIsLight(
  mode: ThemeModePref | undefined,
  hostIsLight: boolean,
): boolean {
  if (mode === 'light') return true
  if (mode === 'dark') return false
  return hostIsLight
}

export function resolveAccentColor(accent: AccentColorPref | undefined, contextTheme: any): string {
  if (!accent || accent === 'host') {
    return contextTheme?.text?.feedback?.warning?.base ?? contextTheme?.text?.base ?? '#fba970'
  }
  return ACCENT_PALETTE[accent]?.primary ?? '#fba970'
}

export interface TuiPrefs {
  version: 1
  layout: {
    preset: LayoutPresetPref
    separator: SeparatorStylePref
    settingsView?: SettingsViewModePref
    language?: LanguagePref
  }
  theme?: {
    mode?: ThemeModePref
    accent?: AccentColorPref
  }
  sidebar: {
    header: { version: boolean; preset: boolean; session: boolean }
    pinnedSessions?: string[]
    blocks: {
      context: boolean
      limits: boolean
      git: boolean
      todo?: boolean
      dispatch: boolean
    }
    context: {
      gauge: GaugeStyle
      barShape: BarShapePref
      barWidth: BarWidthPref
      evenMark: boolean
      tokens: boolean
      spent: boolean
      modelUsage: boolean
      performance: boolean
      localSpend: boolean
      turnCost: boolean
      tokenAnatomy: boolean
    }
  }
  footer: { prompt: boolean; home: boolean }
}

export const DEFAULT_TUI_PREFS: TuiPrefs = {
  version: 1,
  layout: {
    preset: 'comfortable',
    separator: 'spaces',
    settingsView: 'docked',
    language: 'auto',
  },
  theme: {
    mode: 'auto',
    accent: 'host',
  },
  sidebar: {
    header: { version: true, preset: true, session: true },
    pinnedSessions: [],
    blocks: { context: true, limits: true, git: true, todo: true, dispatch: true },
    context: {
      gauge: 'both',
      barShape: 'smooth',
      barWidth: 'standard',
      evenMark: false,
      tokens: true,
      spent: true,
      modelUsage: true,
      performance: true,
      localSpend: true,
      turnCost: true,
      tokenAnatomy: true,
    },
  },
  footer: { prompt: true, home: true },
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

/** Deep-merge stored JSON over the defaults; unknown keys and junk are ignored. */
export function normalizeTuiPrefs(raw: unknown): TuiPrefs {
  const stored = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, any>
  const layout = (
    typeof stored.layout === 'object' && stored.layout !== null ? stored.layout : {}
  ) as Record<string, any>
  const sidebar = (
    typeof stored.sidebar === 'object' && stored.sidebar !== null ? stored.sidebar : {}
  ) as Record<string, any>
  const header = (
    typeof sidebar.header === 'object' && sidebar.header !== null ? sidebar.header : {}
  ) as Record<string, any>
  const blocks = (
    typeof sidebar.blocks === 'object' && sidebar.blocks !== null ? sidebar.blocks : {}
  ) as Record<string, any>
  const context = (
    typeof sidebar.context === 'object' && sidebar.context !== null ? sidebar.context : {}
  ) as Record<string, any>
  const footer = (
    typeof stored.footer === 'object' && stored.footer !== null ? stored.footer : {}
  ) as Record<string, any>
  const rawTheme = (
    typeof stored.theme === 'object' && stored.theme !== null ? stored.theme : {}
  ) as Record<string, any>
  const themeMode = THEME_MODES_CYCLE.includes(rawTheme.mode as string)
    ? (rawTheme.mode as ThemeModePref)
    : (DEFAULT_TUI_PREFS.theme?.mode ?? 'auto')
  const themeAccent = ACCENT_COLORS_CYCLE.includes(rawTheme.accent as string)
    ? (rawTheme.accent as AccentColorPref)
    : (DEFAULT_TUI_PREFS.theme?.accent ?? 'host')
  const preset = LAYOUT_PRESETS_CYCLE.includes(layout.preset as string)
    ? (layout.preset as LayoutPresetPref)
    : DEFAULT_TUI_PREFS.layout.preset
  const separator = SEPARATOR_STYLES_CYCLE.includes(layout.separator as string)
    ? (layout.separator as SeparatorStylePref)
    : DEFAULT_TUI_PREFS.layout.separator
  const settingsView = (
    SETTINGS_VIEW_MODES.includes(layout.settingsView as string)
      ? layout.settingsView
      : DEFAULT_TUI_PREFS.layout.settingsView
  ) as SettingsViewModePref
  const language = (
    LANGUAGE_CYCLE.includes(layout.language as string)
      ? layout.language
      : DEFAULT_TUI_PREFS.layout.language
  ) as LanguagePref
  const gauge = GAUGE_STYLES.includes(context.gauge as string)
    ? (context.gauge as GaugeStyle)
    : DEFAULT_TUI_PREFS.sidebar.context.gauge
  const barShape = BAR_SHAPES_CYCLE.includes(context.barShape as string)
    ? (context.barShape as BarShapePref)
    : DEFAULT_TUI_PREFS.sidebar.context.barShape
  const barWidth = BAR_WIDTHS_CYCLE.includes(context.barWidth as string)
    ? (context.barWidth as BarWidthPref)
    : DEFAULT_TUI_PREFS.sidebar.context.barWidth
  const evenMark = asBool(context.evenMark, DEFAULT_TUI_PREFS.sidebar.context.evenMark)

  return {
    version: 1,
    layout: {
      preset,
      separator,
      settingsView,
      language,
    },
    theme: {
      mode: themeMode,
      accent: themeAccent,
    },
    sidebar: {
      header: {
        version: asBool(header.version, true),
        preset: asBool(header.preset, true),
        session: asBool(header.session, true),
      },
      pinnedSessions: Array.isArray(sidebar.pinnedSessions)
        ? sidebar.pinnedSessions.filter((s: unknown) => typeof s === 'string')
        : [],
      blocks: {
        context: asBool(blocks.context, true),
        limits: asBool(blocks.limits, true),
        git: asBool(blocks.git, true),
        todo: asBool(blocks.todo, true),
        dispatch: asBool(blocks.dispatch, true),
      },
      context: {
        gauge,
        barShape,
        barWidth,
        evenMark,
        tokens: asBool(context.tokens, true),
        spent: asBool(context.spent, true),
        modelUsage: asBool(context.modelUsage, true),
        performance: asBool(context.performance, true),
        localSpend: asBool(context.localSpend, true),
        turnCost: asBool(context.turnCost, true),
        tokenAnatomy: asBool(context.tokenAnatomy, true),
      },
    },
    footer: {
      prompt: asBool(footer.prompt, true),
      home: asBool(footer.home, true),
    },
  }
}

// ── The TUI tab (cycler rows over the dotted pref paths) ───────────────

const onOff = ENABLED_CYCLE
const row = (id: string, name: string, value: boolean, note: string): SettingsRow => ({
  id,
  name,
  value: value ? 'enabled' : 'disabled',
  cycle: onOff,
  note,
})

export function buildTuiTab(prefs: TuiPrefs, languagePref?: string): SettingsTab {
  const isPt = resolveLanguage(languagePref ?? prefs.layout?.language) === 'pt-BR'
  return {
    id: 'tui',
    title: 'TUI',
    groups: [
      {
        title: isPt ? 'Predefinição & Layout' : 'Preset & Layout',
        rows: [
          {
            id: 'tui.layout.preset',
            name: isPt ? 'Predefinição de layout' : 'Layout preset',
            value: prefs.layout?.preset ?? DEFAULT_TUI_PREFS.layout.preset,
            cycle: LAYOUT_PRESETS_CYCLE,
            note: isPt
              ? 'comfortable | compact — define espaçamento e bordas'
              : 'comfortable | compact — sets spacing & borders',
          },
          {
            id: 'tui.layout.separator',
            name: isPt ? 'Separador' : 'Separator',
            value: prefs.layout?.separator ?? DEFAULT_TUI_PREFS.layout.separator,
            cycle: SEPARATOR_STYLES_CYCLE,
            note: isPt
              ? 'spaces | pipes | dots | slashes — glifos na linha de status'
              : 'spaces | pipes | dots | slashes — status line glyphs',
          },
          {
            id: 'tui.layout.settingsView',
            name: isPt ? 'Superfície de configurações' : 'Settings surface',
            value: tuiRowValue(prefs, 'tui.layout.settingsView') ?? 'docked',
            cycle: SETTINGS_VIEW_MODES,
            note: isPt
              ? 'docked (acima do prompt) | fullscreen | dialog'
              : 'docked (above prompt) | fullscreen router page | dialog overlay',
          },
          {
            id: 'tui.layout.language',
            name: isPt ? 'Idioma / Language' : 'Language / Idioma',
            value: tuiRowValue(prefs, 'tui.layout.language') ?? 'auto',
            cycle: LANGUAGE_CYCLE,
            note: isPt
              ? 'auto (detecta via fuso/locale) | pt-BR (Português) | en (English)'
              : 'auto (detect via timezone/locale) | pt-BR (Português) | en (English)',
          },
        ],
      },
      {
        title: isPt ? 'Cores & Tema' : 'Colors & Theme',
        rows: [
          {
            id: 'tui.theme.mode',
            name: isPt ? 'Modo do tema' : 'Theme mode',
            value: tuiRowValue(prefs, 'tui.theme.mode') ?? 'auto',
            cycle: THEME_MODES_CYCLE,
            note: isPt
              ? 'auto (segue o OpenCode) | dark | light'
              : 'auto (follow OpenCode theme) | dark | light',
          },
          {
            id: 'tui.theme.accent',
            name: isPt ? 'Cor de destaque' : 'Accent color',
            value: tuiRowValue(prefs, 'tui.theme.accent') ?? 'host',
            cycle: ACCENT_COLORS_CYCLE,
            note: isPt
              ? 'host (segue tema) | pantheon | emerald | cyan | amber | purple | rose'
              : 'host (follow theme) | pantheon | emerald | cyan | amber | purple | rose',
          },
        ],
      },
      {
        title: isPt ? 'Barras & Medidores' : 'Bars & Gauges',
        rows: [
          {
            id: 'tui.sidebar.context.barShape',
            name: isPt ? 'Formato da barra' : 'Bar shape',
            value: prefs.sidebar.context.barShape,
            cycle: BAR_SHAPES_CYCLE,
            note: 'line (━─) | block (▰▱) | smooth (█░) | ascii (=) | dots (●○) | braille',
          },
          {
            id: 'tui.sidebar.context.barWidth',
            name: isPt ? 'Largura da barra' : 'Bar width',
            value: prefs.sidebar.context.barWidth,
            cycle: BAR_WIDTHS_CYCLE,
            note: isPt
              ? 'standard (12) | compact (8) | wide (16) | full (20 células)'
              : 'standard (12) | compact (8) | wide (16) | full (20 cells)',
          },
          row(
            'tui.sidebar.context.evenMark',
            isPt ? 'Marca central (50%)' : 'Even-use mark',
            prefs.sidebar.context.evenMark,
            isPt
              ? '| indicador aos 50% nas barras de medição'
              : '| indicator at 50% midpoint in gauge bars',
          ),
          {
            id: 'tui.sidebar.context.gauge',
            name: isPt ? 'Estilo do medidor' : 'Gauge style',
            value: prefs.sidebar.context.gauge,
            cycle: GAUGE_STYLES,
            note: 'both | bar | percent | off — `▰▱ 42% of 200k`',
          },
        ],
      },
      {
        title: isPt ? 'Cabeçalho da barra lateral' : 'Sidebar header',
        rows: [
          row(
            'tui.sidebar.header.version',
            isPt ? 'Linha de versão' : 'Version line',
            prefs.sidebar.header.version,
            isPt ? 'linha `Pantheon v…`' : 'the `Pantheon v…` line',
          ),
          row(
            'tui.sidebar.header.preset',
            isPt ? 'Linha de preset' : 'Preset line',
            prefs.sidebar.header.preset,
            isPt ? 'linha `▸ preset · provider`' : 'the `▸ preset · provider` line',
          ),
          row(
            'tui.sidebar.header.session',
            isPt ? 'Linha de sessão' : 'Session line',
            prefs.sidebar.header.session,
            isPt ? 'título da sessão ativa' : 'the active session title',
          ),
        ],
      },
      {
        title: isPt ? 'Blocos da barra lateral' : 'Sidebar blocks',
        rows: [
          row(
            'tui.sidebar.block.context',
            isPt ? 'Bloco de contexto' : 'Context block',
            prefs.sidebar.blocks.context,
            isPt ? 'tokens, medidor, custo, uso de modelos' : 'tokens, gauge, spend, model usage',
          ),
          row(
            'tui.sidebar.block.limits',
            isPt ? 'Limites dos provedores' : 'Provider limits',
            prefs.sidebar.blocks.limits,
            isPt
              ? 'quanto já foi usado, aqui e no painel'
              : 'how much is used, here and in the cockpit',
          ),
          row(
            'tui.sidebar.block.git',
            isPt ? 'Bloco do Git' : 'Git block',
            prefs.sidebar.blocks.git,
            isPt ? 'branch + contagem de alterações' : 'branch + working-tree counts',
          ),
          row(
            'tui.sidebar.block.dispatch',
            isPt ? 'Bloco Dispatch' : 'Dispatch block',
            prefs.sidebar.blocks.dispatch,
            isPt ? 'delegações em tempo real' : 'live delegations + rollup',
          ),
        ],
      },
      {
        title: isPt ? 'Detalhe do bloco de contexto' : 'Context block detail',
        rows: [
          row(
            'tui.sidebar.context.tokens',
            isPt ? 'Linha de tokens' : 'Tokens row',
            prefs.sidebar.context.tokens,
            isPt ? 'contagem bruta de tokens' : 'the raw token count line',
          ),
          row(
            'tui.sidebar.context.spent',
            isPt ? 'Linha de custo' : 'Spent row',
            prefs.sidebar.context.spent,
            isPt ? 'linha `$… gastos na sessão`' : 'the `$… spent in session` line',
          ),
          row(
            'tui.sidebar.context.modelUsage',
            isPt ? 'Tabela de uso de modelos' : 'Model usage table',
            prefs.sidebar.context.modelUsage,
            isPt ? 'resumo de chamadas por modelo' : 'per-model tokens/USD',
          ),
          row(
            'tui.sidebar.context.performance',
            isPt ? 'Linha de desempenho' : 'Performance row',
            prefs.sidebar.context.performance,
            isPt ? 'tokens/segundo e latência' : 'cache % + tok/s',
          ),
          row(
            'tui.sidebar.context.turnCost',
            isPt ? 'Custo do turno' : 'Turn cost',
            prefs.sidebar.context.turnCost,
            isPt ? 'linha `Turn: $… (prev: $…)`' : 'the `Turn: $… (prev: $…)` line',
          ),
          row(
            'tui.sidebar.context.tokenAnatomy',
            isPt ? 'Anatomia de tokens' : 'Token anatomy',
            prefs.sidebar.context.tokenAnatomy,
            isPt ? 'linha `↑in ↓out ✦think`' : 'the `↑in ↓out ✦think` line',
          ),
          row(
            'tui.sidebar.context.localSpend',
            isPt ? 'Linha de custo local' : 'Local spend row',
            prefs.sidebar.context.localSpend,
            isPt ? 'totais de hoje / 30 dias' : 'hoje / 30d totals',
          ),
        ],
      },
      {
        title: isPt ? 'Rodapés' : 'Footers',
        rows: [
          row(
            'tui.footer.prompt',
            isPt ? 'Prompt inferior' : 'Prompt footer',
            prefs.footer.prompt,
            isPt
              ? 'linha `▸preset · ✦n ativos` durante delegações'
              : 'the `▸preset · ✦n ativos` line while delegations run',
          ),
          row(
            'tui.footer.home',
            isPt ? 'Status inicial' : 'Home status',
            prefs.footer.home,
            isPt
              ? 'linha `Pantheon v…` sob o prompt inicial'
              : 'the `Pantheon v…` line under the home prompt',
          ),
        ],
      },
    ],
  }
}

/**
 * Apply one staged row INTO a prefs draft (in place — the storage mutate
 * callback hands an immer-style draft). Unknown ids or junk values are no-ops.
 */
export function applyTuiRow(draft: TuiPrefs, id: string, value: string): void {
  const enabled = value === 'enabled'
  switch (id) {
    case 'tui.layout.preset':
      if (LAYOUT_PRESETS_CYCLE.includes(value)) {
        if (!draft.layout) draft.layout = { ...DEFAULT_TUI_PREFS.layout }
        draft.layout.preset = value as LayoutPresetPref
      }
      return
    case 'tui.layout.separator':
      if (SEPARATOR_STYLES_CYCLE.includes(value)) {
        if (!draft.layout) draft.layout = { ...DEFAULT_TUI_PREFS.layout }
        draft.layout.separator = value as SeparatorStylePref
      }
      return
    case 'tui.layout.settingsView':
      if (SETTINGS_VIEW_MODES.includes(value)) {
        if (!draft.layout) draft.layout = { ...DEFAULT_TUI_PREFS.layout }
        draft.layout.settingsView = value as SettingsViewModePref
      }
      return
    case 'tui.layout.language':
      if (LANGUAGE_CYCLE.includes(value)) {
        if (!draft.layout) draft.layout = { ...DEFAULT_TUI_PREFS.layout }
        draft.layout.language = value as LanguagePref
      }
      return
    case 'tui.theme.mode':
      if (THEME_MODES_CYCLE.includes(value)) {
        if (!draft.theme) draft.theme = { ...DEFAULT_TUI_PREFS.theme }
        draft.theme.mode = value as ThemeModePref
      }
      return
    case 'tui.theme.accent':
      if (ACCENT_COLORS_CYCLE.includes(value)) {
        if (!draft.theme) draft.theme = { ...DEFAULT_TUI_PREFS.theme }
        draft.theme.accent = value as AccentColorPref
      }
      return
    case 'tui.sidebar.context.barShape':
      if (BAR_SHAPES_CYCLE.includes(value)) draft.sidebar.context.barShape = value as BarShapePref
      return
    case 'tui.sidebar.context.barWidth':
      if (BAR_WIDTHS_CYCLE.includes(value)) draft.sidebar.context.barWidth = value as BarWidthPref
      return
    case 'tui.sidebar.context.evenMark':
      draft.sidebar.context.evenMark = enabled
      return
    case 'tui.sidebar.header.version':
      draft.sidebar.header.version = enabled
      return
    case 'tui.sidebar.header.preset':
      draft.sidebar.header.preset = enabled
      return
    case 'tui.sidebar.header.session':
      draft.sidebar.header.session = enabled
      return
    case 'tui.sidebar.block.context':
      draft.sidebar.blocks.context = enabled
      return
    case 'tui.sidebar.block.limits':
      draft.sidebar.blocks.limits = enabled
      return
    case 'tui.sidebar.block.git':
      draft.sidebar.blocks.git = enabled
      return
    case 'tui.sidebar.block.todo':
      draft.sidebar.blocks.todo = enabled
      return
    case 'tui.sidebar.block.dispatch':
      draft.sidebar.blocks.dispatch = enabled
      return
    case 'tui.sidebar.context.gauge':
      if (GAUGE_STYLES.includes(value)) draft.sidebar.context.gauge = value as GaugeStyle
      return
    case 'tui.sidebar.context.tokens':
      draft.sidebar.context.tokens = enabled
      return
    case 'tui.sidebar.context.spent':
      draft.sidebar.context.spent = enabled
      return
    case 'tui.sidebar.context.modelUsage':
      draft.sidebar.context.modelUsage = enabled
      return
    case 'tui.sidebar.context.performance':
      draft.sidebar.context.performance = enabled
      return
    case 'tui.sidebar.context.localSpend':
      draft.sidebar.context.localSpend = enabled
      return
    case 'tui.sidebar.context.turnCost':
      draft.sidebar.context.turnCost = enabled
      return
    case 'tui.sidebar.context.tokenAnatomy':
      draft.sidebar.context.tokenAnatomy = enabled
      return
    case 'tui.footer.prompt':
      draft.footer.prompt = enabled
      return
    case 'tui.footer.home':
      draft.footer.home = enabled
      return
    default:
      return
  }
}

/** Read the current pref value for a row id ('enabled'/'disabled'/gauge/custom). */
export function tuiRowValue(prefs: TuiPrefs, id: string): string | undefined {
  if (id === 'tui.layout.preset') return prefs.layout?.preset ?? DEFAULT_TUI_PREFS.layout.preset
  if (id === 'tui.layout.separator')
    return prefs.layout?.separator ?? DEFAULT_TUI_PREFS.layout.separator
  if (id === 'tui.layout.settingsView')
    return prefs.layout?.settingsView ?? DEFAULT_TUI_PREFS.layout.settingsView ?? 'docked'
  if (id === 'tui.layout.language') return prefs.layout?.language ?? 'auto'
  if (id === 'tui.theme.mode') return prefs.theme?.mode ?? DEFAULT_TUI_PREFS.theme?.mode ?? 'auto'
  if (id === 'tui.theme.accent')
    return prefs.theme?.accent ?? DEFAULT_TUI_PREFS.theme?.accent ?? 'host'
  if (id === 'tui.sidebar.context.barShape') return prefs.sidebar.context.barShape
  if (id === 'tui.sidebar.context.barWidth') return prefs.sidebar.context.barWidth
  if (id === 'tui.sidebar.context.gauge') return prefs.sidebar.context.gauge
  if (id === 'tui.sidebar.context.evenMark')
    return prefs.sidebar.context.evenMark ? 'enabled' : 'disabled'
  const enabled = (() => {
    switch (id) {
      case 'tui.sidebar.header.version':
        return prefs.sidebar.header.version
      case 'tui.sidebar.header.preset':
        return prefs.sidebar.header.preset
      case 'tui.sidebar.header.session':
        return prefs.sidebar.header.session
      case 'tui.sidebar.block.context':
        return prefs.sidebar.blocks.context
      case 'tui.sidebar.block.limits':
        return prefs.sidebar.blocks.limits
      case 'tui.sidebar.block.git':
        return prefs.sidebar.blocks.git
      case 'tui.sidebar.block.todo':
        return prefs.sidebar.blocks.todo
      case 'tui.sidebar.block.dispatch':
        return prefs.sidebar.blocks.dispatch
      case 'tui.sidebar.context.tokens':
        return prefs.sidebar.context.tokens
      case 'tui.sidebar.context.spent':
        return prefs.sidebar.context.spent
      case 'tui.sidebar.context.modelUsage':
        return prefs.sidebar.context.modelUsage
      case 'tui.sidebar.context.performance':
        return prefs.sidebar.context.performance
      case 'tui.sidebar.context.localSpend':
        return prefs.sidebar.context.localSpend
      case 'tui.sidebar.context.turnCost':
        return prefs.sidebar.context.turnCost
      case 'tui.sidebar.context.tokenAnatomy':
        return prefs.sidebar.context.tokenAnatomy
      case 'tui.footer.prompt':
        return prefs.footer.prompt
      case 'tui.footer.home':
        return prefs.footer.home
      default:
        return undefined
    }
  })()
  return enabled === undefined ? undefined : enabled ? 'enabled' : 'disabled'
}

export function isSessionPinned(sessionID: string | undefined): boolean {
  if (!sessionID) return false
  const list = tuiPrefs().sidebar.pinnedSessions
  return Array.isArray(list) && list.includes(sessionID)
}

export function togglePinSession(sessionID: string | undefined): Promise<void> {
  if (!sessionID) return Promise.resolve()
  return mutateTuiPrefs((draft) => {
    if (!Array.isArray(draft.sidebar.pinnedSessions)) {
      draft.sidebar.pinnedSessions = []
    }
    const idx = draft.sidebar.pinnedSessions.indexOf(sessionID)
    if (idx >= 0) {
      draft.sidebar.pinnedSessions.splice(idx, 1)
    } else {
      draft.sidebar.pinnedSessions.push(sessionID)
    }
  })
}
