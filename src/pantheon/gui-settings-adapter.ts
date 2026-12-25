/**
 * Sanitized settings snapshot & allowlisted writer for the Desktop Cockpit GUI
 * (`pantheon.bridge` `readSettings` / `applySettings`).
 *
 * Exposes all 10 settings sections:
 *   `gates`, `decisionRouter`, `presets`, `tui`, `autonomy`,
 *   `j1`, `updates`, `changelog`, `doctor`, `about`
 *
 * Security invariants:
 * - Zero secrets: credential status returns only `'SET' | 'MISSING'`.
 * - Fail-closed egress: changing decision-router `selection` or `routes`
 *   without explicit `egress_consent: true` in the same patch revokes consent
 *   (delegated directly to `updateUserDecisionRouterConfig`).
 * - Allowlisted behaviors only: `gates` patches accept only behavior IDs
 *   declared in `src/routing.yml` and preserve custom `replace.content` entries.
 * - Budget caps are persisted ONLY in the canonical SQLite budget ledger
 *   (`decision-budget.sqlite`, `user_caps`), never in `decision-router.json`.
 * - `updates` `clean` / `purge` actions require explicit `confirm: true`,
 *   reject symlinks, and stay strictly confined to user home / workspace.
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { load as loadYaml } from 'js-yaml'
import {
  DECISION_ROUTER_MODELS,
  DECISION_TYPES,
  readUserDecisionRouterConfig,
  type UserDecisionRouterConfig,
  updateUserDecisionRouterConfig,
  writeUserDecisionRouterConfig,
} from '../../scripts/install/decision-router-config.mjs'
import { type EffectiveOverrides, parseOverridesFile } from './behavior-overrides.ts'
import { readJTelemetrySummary } from './j-telemetry-file.ts'
import {
  openLocalDecisionBudgetLedger,
  resolveLocalDecisionBudgetDbPath,
} from './local-decision-budget.ts'
import { CATALOG_NAMESPACES } from './tool-catalog.ts'

export const GUI_SETTINGS_SECTIONS = Object.freeze([
  'gates',
  'decisionRouter',
  'presets',
  'tui',
  'autonomy',
  'j1',
  'updates',
  'changelog',
  'doctor',
  'about',
] as const)

const WRITABLE_SECTIONS = new Set([
  'gates',
  'decisionRouter',
  'presets',
  'tui',
  'autonomy',
  'updates',
])

const J1_FLAG_ENV = 'PANTHEON_J1_RISK_SCORE'
const J1_THRESHOLD_ENV = 'PANTHEON_J1_ENFORCE_THRESHOLD'
const J1_THRESHOLD_DEFAULT = 0.8
const J1_FLAG_ON = new Set(['1', 'on', 'true', 'shadow'])
const FLAG_ON = new Set(['1', 'true', 'on', 'yes'])
const CREDENTIAL_ENV_VARS = Object.freeze(['OPENROUTER_API_KEY'] as const)
const DECISION_PATCH_KEYS = new Set([
  'enabled',
  'egress_consent',
  'selection',
  'enabled_candidates',
  'routes',
])

const MICROS_PER_USD = 1_000_000
const MAX_SCHEDULES_SUMMARY = 50
const MAX_CHANGELOG_ENTRIES = 5
const DEFAULT_EMBEDDING_DIMENSIONS = 1024

const TUI_LAYOUT_PRESETS = new Set(['comfortable', 'compact'])
const TUI_SEPARATORS = new Set(['spaces', 'pipes', 'dots', 'slashes'])
const TUI_SURFACES = new Set(['docked', 'fullscreen', 'dialog'])
const TUI_LANGUAGES = new Set(['auto', 'pt-BR', 'en'])
const TUI_THEME_MODES = new Set(['auto', 'dark', 'light'])
const TUI_ACCENTS = new Set(['host', 'pantheon', 'emerald', 'cyan', 'amber', 'purple', 'rose'])
const TUI_BAR_STYLES = new Set(['line', 'block', 'smooth', 'ascii', 'dots', 'braille'])
const TUI_BAR_WIDTHS = new Set(['standard', 'compact', 'wide', 'full'])
const TUI_METER_STYLES = new Set(['both', 'bar', 'percent', 'off'])

const TUI_ALLOWED_KEYS = new Set([
  'layoutPreset',
  'separator',
  'surface',
  'language',
  'themeMode',
  'accent',
  'barStyle',
  'barWidth',
  'meterStyle',
  'showSidebar',
  'showFooter',
])

const AUTONOMY_ALLOWED_KEYS = new Set(['monthlyCapUsd', 'perCallCapUsd', 'dailyCapUsd'])
const UPDATES_ALLOWED_KEYS = new Set(['channel', 'action', 'confirm'])
const UPDATE_CHANNELS = new Set(['stable', 'beta'])
const UPDATE_ACTIONS = new Set(['scan', 'clean', 'purge'])

const LEGACY_PROJECT_PATHS = Object.freeze([
  '.pantheon/tiers.json',
  '.pantheon/fastembed_cache',
  '.pantheon/.migration-checkpoint',
  '.pantheon/goals.json',
  '.pantheon/persistence',
  '.pantheon/memory.db',
  '.opencode/pantheon-hooks.js',
  '.opencode/pantheon-hooks.mjs',
])

const LEGACY_GLOBAL_FILES = Object.freeze([
  'pantheon-hooks.js',
  'pantheon-hooks.mjs',
  'tiers.json',
  'fastembed_cache',
  '.migration-checkpoint',
])

const CANONICAL_AGENTS = Object.freeze([
  'zeus',
  'athena',
  'apollo',
  'brontes',
  'themis',
  'iris',
  'demeter',
  'aphrodite',
])

const CANONICAL_COMMANDS = Object.freeze([
  '/pantheon',
  '/pantheon-cockpit',
  '/pantheon-settings',
  '/pantheon-waiting',
  '/pantheon-artifacts',
  '/pantheon-audit',
  '/pantheon-deepwork',
  '/pantheon-focus',
  '/pantheon-forge',
  '/pantheon-model',
  '/pantheon-optimize',
  '/pantheon-teamwork',
  '/pantheon-vision',
])

const DECISION_LADDER = Object.freeze([
  'decide-solo (local heuristic)',
  'jev (advisory / gated remote model)',
  'human (explicit approval checkpoint)',
])

const PACKAGE_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

const PACKAGE_VERSION = (() => {
  try {
    const raw = readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')
    const parsed = JSON.parse(raw) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version : 'unknown'
  } catch {
    return 'unknown'
  }
})()

export type J1GateMode = 'off' | 'shadow' | 'warn' | 'enforce'
export type CredentialState = 'SET' | 'MISSING'
export type GateScope = 'project' | 'global'
export type UpdateChannel = 'stable' | 'beta'
export type UpdateAction = 'scan' | 'clean' | 'purge'

export interface GuiBehaviorEntry {
  readonly id: string
  readonly kind: 'install' | 'runtime'
  readonly owner: string
  readonly enabled: boolean
  readonly scope: 'project' | 'global' | 'default'
  readonly hasReplace: boolean
}

export interface GuiPresetDetail {
  readonly name: string
  readonly description: string | null
  readonly summary: string | null
  readonly models: Readonly<Record<string, string>>
}

export interface GuiTuiPrefs {
  readonly layoutPreset: string
  readonly separator: string
  readonly surface: string
  readonly language: string
  readonly themeMode: string
  readonly accent: string
  readonly barStyle: string
  readonly barWidth: string
  readonly meterStyle: string
  readonly showSidebar: boolean
  readonly showFooter: boolean
}

export interface GuiScheduleSummary {
  readonly status: 'ok' | 'missing' | 'corrupt'
  readonly total: number
  readonly items: ReadonlyArray<{
    readonly id: string
    readonly name: string
    readonly enabled: boolean
    readonly schedule: string
  }>
}

export interface GuiLegacyItem {
  readonly path: string
  readonly scope: GateScope
  readonly sizeBytes: number
  readonly category: string
}

export interface GuiUpdateActionResult {
  readonly action: UpdateAction
  readonly ok: boolean
  readonly removedCount: number
  readonly freedBytes: number
  readonly message: string
}

export interface GuiChangelogEntry {
  readonly version: string
  readonly date: string | null
  readonly highlights: readonly string[]
}

export interface GuiDoctorCheck {
  readonly id: string
  readonly label: string
  readonly status: 'ok' | 'warn' | 'error'
  readonly detail: string
}

export interface GuiSemanticMemoryStatus {
  readonly enabled: boolean
  readonly consent: boolean
  readonly provider: string
  readonly model: string
  readonly dims: number
  readonly status: 'active' | 'missing_consent' | 'missing_key' | 'disabled'
}

export interface GuiSettingsSnapshot {
  readonly sections: readonly string[]
  readonly gates: {
    readonly scope: GateScope
    readonly overridePath: string
    readonly projectOverridePath: string
    readonly globalOverridePath: string
    readonly behaviors: readonly GuiBehaviorEntry[]
    readonly errors: readonly string[]
  }
  readonly decisionRouter: {
    readonly schemaVersion: number
    readonly enabled: boolean
    readonly egressConsent: boolean
    readonly selection: UserDecisionRouterConfig['selection']
    readonly enabledCandidates: UserDecisionRouterConfig['enabled_candidates']
    readonly routes: UserDecisionRouterConfig['routes']
    readonly curatedModels: Readonly<Record<string, readonly string[]>>
    readonly decisionTypes: readonly string[]
    readonly credentials: Readonly<Record<string, CredentialState>>
  }
  readonly presets: {
    readonly active: string | null
    readonly available: readonly string[]
    readonly details: readonly GuiPresetDetail[]
    readonly activePresetPath: string
  }
  readonly tui: GuiTuiPrefs
  readonly autonomy: {
    readonly dailyCapUsd: number | null
    readonly monthlyCapUsd: number | null
    readonly perCallCapUsd: number | null
    readonly spentTodayUsd: number | null
    readonly spentMonthUsd: number | null
    readonly ledgerStatus: 'ok' | 'missing' | 'unreadable' | 'unsafe'
    readonly budgetDbPath: string
    readonly schedules: GuiScheduleSummary
    readonly decisionLadder: readonly string[]
  }
  readonly j1: {
    readonly mode: J1GateMode
    readonly threshold: number
    readonly envVar: string
    readonly thresholdEnvVar: string
    readonly readOnly: true
    readonly gateState: {
      readonly active: boolean
      readonly mode: J1GateMode
      readonly telemetry: {
        readonly total: number
        readonly blocks: number
        readonly warns: number
        readonly shadows: number
        readonly avgLatencyMs: number | null
        readonly totalCostUsd: number | null
      }
    }
  }
  readonly updates: {
    readonly currentVersion: string
    readonly channel: UpdateChannel
    readonly updateCommand: string
    readonly legacyItemsCount: number
    readonly legacyTotalBytes: number
    readonly legacyGlobalCount: number
    readonly legacyProjectCount: number
    readonly legacyItems: readonly GuiLegacyItem[]
    readonly lastActionResult?: GuiUpdateActionResult
  }
  readonly changelog: {
    readonly entries: readonly GuiChangelogEntry[]
  }
  readonly doctor: {
    readonly runningVersion: string
    readonly nodeVersion: string
    readonly platform: string
    readonly workspaceDir: string
    readonly configPaths: {
      readonly decisionRouter: string
      readonly activePreset: string
      readonly tuiPrefs: string
      readonly budgetDb: string
      readonly projectOverrides: string
      readonly globalOverrides: string
    }
    readonly checks: readonly GuiDoctorCheck[]
    readonly semanticMemory: GuiSemanticMemoryStatus
  }
  readonly about: {
    readonly version: string
    readonly contractVersion: '1.22'
    readonly agents: readonly string[]
    readonly toolGroups: ReadonlyArray<{ readonly name: string; readonly description: string }>
    readonly commands: readonly string[]
  }
}

export interface GuiSettingsIoOptions {
  readonly workspaceDir: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly routingPath?: string
  readonly platform?: NodeJS.Platform
}

const DEFAULT_TUI_PREFS: GuiTuiPrefs = Object.freeze({
  layoutPreset: 'comfortable',
  separator: 'spaces',
  surface: 'docked',
  language: 'auto',
  themeMode: 'auto',
  accent: 'host',
  barStyle: 'smooth',
  barWidth: 'standard',
  meterStyle: 'both',
  showSidebar: true,
  showFooter: true,
})

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function writeFileAtomicallyPrivate(targetPath: string, content: string): void {
  mkdirSync(dirname(targetPath), { recursive: true, mode: 0o700 })
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 })
  renameSync(tmpPath, targetPath)
}

function resolveEffectiveHome(env: Readonly<Record<string, string | undefined>>): string {
  if (env.HOME && isAbsolute(env.HOME)) return env.HOME
  if (env.USERPROFILE && isAbsolute(env.USERPROFILE)) return env.USERPROFILE
  return homedir()
}

function resolveXdgConfigHome(env: Readonly<Record<string, string | undefined>>): string {
  const xdg = env.XDG_CONFIG_HOME
  if (xdg && isAbsolute(xdg)) return xdg
  return join(resolveEffectiveHome(env), '.config')
}

function resolvePantheonConfigDir(env: Readonly<Record<string, string | undefined>>): string {
  return resolve(resolveXdgConfigHome(env), 'pantheon')
}

function resolveOpencodeConfigDir(env: Readonly<Record<string, string | undefined>>): string {
  return resolve(resolveXdgConfigHome(env), 'opencode')
}

function resolveActivePresetPath(env: Readonly<Record<string, string | undefined>>): string {
  return join(resolvePantheonConfigDir(env), 'active-preset.json')
}

function resolveTuiPrefsPath(env: Readonly<Record<string, string | undefined>>): string {
  return join(resolvePantheonConfigDir(env), 'tui-prefs.json')
}

function resolveUpdateChannelPath(env: Readonly<Record<string, string | undefined>>): string {
  return join(resolvePantheonConfigDir(env), 'update-channel.json')
}

function resolveProjectOverridesPath(workspaceDir: string): string {
  return join(workspaceDir, '.pantheon', 'overrides.json')
}

function resolveGlobalOverridesPath(env: Readonly<Record<string, string | undefined>>): string {
  return join(resolveOpencodeConfigDir(env), 'pantheon-overrides.json')
}

function isWithinDir(baseDir: string, candidatePath: string): boolean {
  const rel = relative(resolve(baseDir), resolve(candidatePath))
  return rel.length > 0 && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

export function defaultRoutingPath(workspaceDir: string): string {
  const local = join(workspaceDir, 'src', 'routing.yml')
  if (existsSync(local)) return local
  return join(dirname(dirname(fileURLToPath(import.meta.url))), 'routing.yml')
}

function readRoutingCatalog(routingPath: string): {
  behaviors: Array<{ id: string; kind: 'install' | 'runtime'; owner: string }>
  presets: string[]
  presetDetails: GuiPresetDetail[]
  activePreset: string | null
} {
  try {
    if (!existsSync(routingPath)) {
      return { behaviors: [], presets: [], presetDetails: [], activePreset: null }
    }
    const parsed = loadYaml(readFileSync(routingPath, 'utf8'))
    if (!isPlainRecord(parsed)) {
      return { behaviors: [], presets: [], presetDetails: [], activePreset: null }
    }
    const behaviors: Array<{ id: string; kind: 'install' | 'runtime'; owner: string }> = []
    if (Array.isArray(parsed.behaviors)) {
      for (const entry of parsed.behaviors) {
        if (!isPlainRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()) continue
        const kind = entry.kind === 'install' ? 'install' : 'runtime'
        const owner = typeof entry.owner === 'string' ? entry.owner : 'pantheon'
        behaviors.push({ id: entry.id.trim(), kind, owner })
      }
    }
    const presets: string[] = []
    const presetDetails: GuiPresetDetail[] = []
    if (isPlainRecord(parsed.presets)) {
      for (const [key, rawValue] of Object.entries(parsed.presets)) {
        const name = key.trim()
        if (name.length === 0) continue
        presets.push(name)
        const def = isPlainRecord(rawValue) ? rawValue : {}
        const description = typeof def.description === 'string' ? def.description : null
        const summary = typeof def.summary === 'string' ? def.summary : description
        const models: Record<string, string> = {}
        if (isPlainRecord(def.agents)) {
          for (const [agentName, agentDef] of Object.entries(def.agents)) {
            if (isPlainRecord(agentDef) && typeof agentDef.model === 'string') {
              models[agentName] = agentDef.model
            }
          }
        }
        presetDetails.push({ name, description, summary, models })
      }
    }
    const activePreset =
      typeof parsed.active_preset === 'string' && parsed.active_preset.trim().length > 0
        ? parsed.active_preset.trim()
        : null
    return { behaviors, presets, presetDetails, activePreset }
  } catch {
    return { behaviors: [], presets: [], presetDetails: [], activePreset: null }
  }
}

function readOverridesAt(
  overridePath: string,
  label: string,
): {
  entries: EffectiveOverrides
  errors: string[]
  overridePath: string
} {
  try {
    if (!existsSync(overridePath)) return { entries: {}, errors: [], overridePath }
    const parsed = parseOverridesFile(readFileSync(overridePath, 'utf8'), label)
    return { entries: parsed.entries, errors: parsed.errors, overridePath }
  } catch (error) {
    return {
      entries: {},
      errors: [error instanceof Error ? error.message : String(error)],
      overridePath,
    }
  }
}

function readActivePresetFromDisk(
  activePresetPath: string,
  fallback: string | null,
): string | null {
  try {
    if (!existsSync(activePresetPath)) return fallback
    const stat = lstatSync(activePresetPath)
    if (!stat.isFile() || stat.isSymbolicLink()) return fallback
    const parsed = JSON.parse(readFileSync(activePresetPath, 'utf8')) as unknown
    if (isPlainRecord(parsed) && typeof parsed.preset === 'string' && parsed.preset.trim()) {
      return parsed.preset.trim()
    }
    return fallback
  } catch {
    return fallback
  }
}

function readTuiPrefsFromDisk(env: Readonly<Record<string, string | undefined>>): GuiTuiPrefs {
  const prefsPath = resolveTuiPrefsPath(env)
  try {
    if (!existsSync(prefsPath)) return { ...DEFAULT_TUI_PREFS }
    const stat = lstatSync(prefsPath)
    if (!stat.isFile() || stat.isSymbolicLink()) return { ...DEFAULT_TUI_PREFS }
    const parsed = JSON.parse(readFileSync(prefsPath, 'utf8')) as unknown
    if (!isPlainRecord(parsed)) return { ...DEFAULT_TUI_PREFS }
    return {
      layoutPreset:
        typeof parsed.layoutPreset === 'string' && TUI_LAYOUT_PRESETS.has(parsed.layoutPreset)
          ? parsed.layoutPreset
          : DEFAULT_TUI_PREFS.layoutPreset,
      separator:
        typeof parsed.separator === 'string' && TUI_SEPARATORS.has(parsed.separator)
          ? parsed.separator
          : DEFAULT_TUI_PREFS.separator,
      surface:
        typeof parsed.surface === 'string' && TUI_SURFACES.has(parsed.surface)
          ? parsed.surface
          : DEFAULT_TUI_PREFS.surface,
      language:
        typeof parsed.language === 'string' && TUI_LANGUAGES.has(parsed.language)
          ? parsed.language
          : DEFAULT_TUI_PREFS.language,
      themeMode:
        typeof parsed.themeMode === 'string' && TUI_THEME_MODES.has(parsed.themeMode)
          ? parsed.themeMode
          : DEFAULT_TUI_PREFS.themeMode,
      accent:
        typeof parsed.accent === 'string' && TUI_ACCENTS.has(parsed.accent)
          ? parsed.accent
          : DEFAULT_TUI_PREFS.accent,
      barStyle:
        typeof parsed.barStyle === 'string' && TUI_BAR_STYLES.has(parsed.barStyle)
          ? parsed.barStyle
          : DEFAULT_TUI_PREFS.barStyle,
      barWidth:
        typeof parsed.barWidth === 'string' && TUI_BAR_WIDTHS.has(parsed.barWidth)
          ? parsed.barWidth
          : DEFAULT_TUI_PREFS.barWidth,
      meterStyle:
        typeof parsed.meterStyle === 'string' && TUI_METER_STYLES.has(parsed.meterStyle)
          ? parsed.meterStyle
          : DEFAULT_TUI_PREFS.meterStyle,
      showSidebar:
        typeof parsed.showSidebar === 'boolean'
          ? parsed.showSidebar
          : DEFAULT_TUI_PREFS.showSidebar,
      showFooter:
        typeof parsed.showFooter === 'boolean' ? parsed.showFooter : DEFAULT_TUI_PREFS.showFooter,
    }
  } catch {
    return { ...DEFAULT_TUI_PREFS }
  }
}

function readUpdateChannelFromDisk(
  env: Readonly<Record<string, string | undefined>>,
): UpdateChannel {
  const channelPath = resolveUpdateChannelPath(env)
  try {
    if (!existsSync(channelPath)) return 'stable'
    const stat = lstatSync(channelPath)
    if (!stat.isFile() || stat.isSymbolicLink()) return 'stable'
    const parsed = JSON.parse(readFileSync(channelPath, 'utf8')) as unknown
    if (isPlainRecord(parsed) && parsed.channel === 'beta') return 'beta'
    return 'stable'
  } catch {
    return 'stable'
  }
}

function readSchedulesSummary(workspaceDir: string): GuiScheduleSummary {
  const schedulesPath = join(workspaceDir, '.pantheon', 'schedules.json')
  try {
    if (!existsSync(schedulesPath)) {
      return { status: 'missing', total: 0, items: [] }
    }
    const stat = lstatSync(schedulesPath)
    if (!stat.isFile() || stat.isSymbolicLink()) {
      return { status: 'corrupt', total: 0, items: [] }
    }
    const parsed = JSON.parse(readFileSync(schedulesPath, 'utf8')) as unknown
    const rawList = Array.isArray(parsed)
      ? parsed
      : isPlainRecord(parsed) && Array.isArray(parsed.schedules)
        ? parsed.schedules
        : null
    if (rawList === null) return { status: 'corrupt', total: 0, items: [] }
    const items: Array<{ id: string; name: string; enabled: boolean; schedule: string }> = []
    for (const entry of rawList.slice(0, MAX_SCHEDULES_SUMMARY)) {
      if (!isPlainRecord(entry)) continue
      const id = typeof entry.id === 'string' ? entry.id : ''
      const name = typeof entry.name === 'string' ? entry.name : id
      const enabled = entry.enabled === true
      const schedule =
        typeof entry.cron === 'string'
          ? entry.cron
          : typeof entry.schedule === 'string'
            ? entry.schedule
            : ''
      items.push({ id, name, enabled, schedule })
    }
    return { status: 'ok', total: rawList.length, items }
  } catch {
    return { status: 'corrupt', total: 0, items: [] }
  }
}

export interface BudgetSnapshotRead {
  readonly dailyCapUsd: number | null
  readonly monthlyCapUsd: number | null
  readonly perCallCapUsd: number | null
  readonly spentTodayUsd: number | null
  readonly spentMonthUsd: number | null
  readonly ledgerStatus: 'ok' | 'missing' | 'unreadable' | 'unsafe'
  readonly budgetDbPath: string
}

/** Read-only budget caps and reconciled spend from `decision-budget.sqlite`. */
export function readBudgetLedgerSnapshot(
  env: Readonly<Record<string, string | undefined>> = process.env,
  now: Date = new Date(),
): BudgetSnapshotRead {
  const dbPath = resolveLocalDecisionBudgetDbPath(env)
  try {
    const info = lstatSync(dbPath)
    if (!info.isFile() || info.isSymbolicLink()) {
      return {
        dailyCapUsd: null,
        monthlyCapUsd: null,
        perCallCapUsd: null,
        spentTodayUsd: null,
        spentMonthUsd: null,
        ledgerStatus: 'unsafe',
        budgetDbPath: dbPath,
      }
    }
  } catch {
    return {
      dailyCapUsd: null,
      monthlyCapUsd: null,
      perCallCapUsd: null,
      spentTodayUsd: null,
      spentMonthUsd: null,
      ledgerStatus: 'missing',
      budgetDbPath: dbPath,
    }
  }

  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const userCaps = db
      .prepare('SELECT monthly_cap_micros, per_decision_cap_micros FROM user_caps WHERE id = 1')
      .get() as
      | { monthly_cap_micros: number | bigint; per_decision_cap_micros: number | bigint }
      | undefined
    const monthlyCapUsd = userCaps
      ? Math.round((Number(userCaps.monthly_cap_micros) / MICROS_PER_USD) * 1_000_000) / 1_000_000
      : null
    const perCallCapUsd = userCaps
      ? Math.round((Number(userCaps.per_decision_cap_micros) / MICROS_PER_USD) * 1_000_000) /
        1_000_000
      : null

    let spentMonthUsd: number | null = null
    let spentTodayUsd: number | null = null
    try {
      const monthPrefix = now.toISOString().slice(0, 7)
      const dayStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
      const monthRow = db
        .prepare(
          `SELECT COALESCE(SUM(actual_micros), 0) AS total
           FROM reservations
           WHERE state = 'reconciled' AND period_utc = ?`,
        )
        .get(monthPrefix) as { total: number | bigint } | undefined
      const todayRow = db
        .prepare(
          `SELECT COALESCE(SUM(actual_micros), 0) AS total
           FROM reservations
           WHERE state = 'reconciled' AND updated_at_ms >= ?`,
        )
        .get(dayStartMs) as { total: number | bigint } | undefined
      spentMonthUsd =
        monthRow !== undefined
          ? Math.round((Number(monthRow.total) / MICROS_PER_USD) * 1_000_000) / 1_000_000
          : null
      spentTodayUsd =
        todayRow !== undefined
          ? Math.round((Number(todayRow.total) / MICROS_PER_USD) * 1_000_000) / 1_000_000
          : null
    } catch {
      spentMonthUsd = null
      spentTodayUsd = null
    }

    return {
      dailyCapUsd: null,
      monthlyCapUsd,
      perCallCapUsd,
      spentTodayUsd,
      spentMonthUsd,
      ledgerStatus: 'ok',
      budgetDbPath: dbPath,
    }
  } catch {
    return {
      dailyCapUsd: null,
      monthlyCapUsd: null,
      perCallCapUsd: null,
      spentTodayUsd: null,
      spentMonthUsd: null,
      ledgerStatus: 'unreadable',
      budgetDbPath: dbPath,
    }
  } finally {
    try {
      db?.close()
    } catch {
      /* best-effort close */
    }
  }
}

function directorySizeBytes(targetPath: string): number {
  let total = 0
  try {
    const info = lstatSync(targetPath)
    if (info.isSymbolicLink()) return 0
    if (info.isFile()) return info.size
    if (!info.isDirectory()) return 0
    for (const entry of readdirSync(targetPath)) {
      total += directorySizeBytes(join(targetPath, entry))
    }
  } catch {
    return total
  }
  return total
}

function scanLegacyItems(
  workspaceDir: string,
  env: Readonly<Record<string, string | undefined>>,
): GuiLegacyItem[] {
  const items: GuiLegacyItem[] = []
  const opencodeGlobalDir = resolveOpencodeConfigDir(env)

  for (const rel of LEGACY_PROJECT_PATHS) {
    const full = join(workspaceDir, rel)
    try {
      if (!existsSync(full)) continue
      const info = lstatSync(full)
      if (info.isSymbolicLink()) continue
      items.push({
        path: full,
        scope: 'project',
        sizeBytes: directorySizeBytes(full),
        category: rel.includes('hooks')
          ? 'hooks'
          : rel.includes('db') || rel.includes('persistence') || rel.includes('goals')
            ? 'legacyStore'
            : 'v1Obsolete',
      })
    } catch {
      /* skip unreadable */
    }
  }

  for (const name of LEGACY_GLOBAL_FILES) {
    const full = join(opencodeGlobalDir, name)
    try {
      if (!existsSync(full)) continue
      const info = lstatSync(full)
      if (info.isSymbolicLink()) continue
      items.push({
        path: full,
        scope: 'global',
        sizeBytes: directorySizeBytes(full),
        category: name.includes('hooks') ? 'hooks' : 'v1Obsolete',
      })
    } catch {
      /* skip unreadable */
    }
  }

  return items
}

function readChangelogEntries(workspaceDir: string): GuiChangelogEntry[] {
  const candidatePaths = [join(workspaceDir, 'CHANGELOG.md'), join(PACKAGE_ROOT, 'CHANGELOG.md')]
  let raw: string | undefined
  for (const candidate of candidatePaths) {
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        raw = readFileSync(candidate, 'utf8')
        break
      }
    } catch {
      /* try next */
    }
  }
  if (!raw) return []

  const entries: GuiChangelogEntry[] = []
  const lines = raw.split(/\r?\n/)
  let current: { version: string; date: string | null; highlights: string[] } | null = null
  let inHighlights = false

  for (const line of lines) {
    const headerMatch = /^## \[([^\]]+)\](?:\s*-\s*(\d{4}-\d{2}-\d{2}))?/.exec(line)
    if (headerMatch) {
      if (current !== null) {
        entries.push(current)
        if (entries.length >= MAX_CHANGELOG_ENTRIES) break
      }
      const ver = headerMatch[1]?.trim() ?? ''
      if (!ver || ver.toLowerCase() === 'unreleased') {
        current = null
        inHighlights = false
        continue
      }
      current = {
        version: ver,
        date: headerMatch[2] ?? null,
        highlights: [],
      }
      inHighlights = false
      continue
    }
    if (current === null) continue
    if (/^###\s+/.test(line)) {
      inHighlights = /what's new|added|fixed|changed/i.test(line)
      continue
    }
    if (inHighlights && current.highlights.length < 6) {
      const bulletMatch = /^-\s+(.+)$/.exec(line.trim())
      if (bulletMatch?.[1]) {
        current.highlights.push(bulletMatch[1].trim().slice(0, 180))
      }
    }
  }
  if (current !== null && entries.length < MAX_CHANGELOG_ENTRIES) {
    entries.push(current)
  }
  return entries
}

function readSemanticMemoryStatus(
  env: Readonly<Record<string, string | undefined>>,
): GuiSemanticMemoryStatus {
  const flag = (env.PANTHEON_MEMORY_EMBEDDINGS ?? '').trim().toLowerCase()
  const consentRaw = (env.PANTHEON_MEMORY_EMBEDDINGS_CONSENT ?? '').trim().toLowerCase()
  const enabled = FLAG_ON.has(flag)
  const consent = FLAG_ON.has(consentRaw)
  const providerRaw = (env.PANTHEON_MEMORY_EMBEDDINGS_PROVIDER ?? 'openrouter').trim()
  const provider = providerRaw === 'opencode-go' ? 'opencode-go' : 'openrouter'
  const model =
    (env.PANTHEON_MEMORY_EMBEDDINGS_MODEL ?? '').trim() ||
    (provider === 'opencode-go' ? 'qwen3-embedding-8b' : 'qwen/qwen3-embedding-8b')
  const dimsRaw = Number((env.PANTHEON_MEMORY_EMBEDDINGS_DIMS ?? '').trim())
  const dims = Number.isInteger(dimsRaw) && dimsRaw > 0 ? dimsRaw : DEFAULT_EMBEDDING_DIMENSIONS
  const key =
    provider === 'opencode-go'
      ? (env.OPENCODE_API_KEY ?? env.OPENCODE_GO_API_KEY)
      : env.OPENROUTER_API_KEY
  const hasKey = typeof key === 'string' && key.trim().length > 0

  let status: GuiSemanticMemoryStatus['status'] = 'disabled'
  if (enabled && !consent) status = 'missing_consent'
  else if (enabled && consent && !hasKey) status = 'missing_key'
  else if (enabled && consent && hasKey) status = 'active'

  return { enabled, consent, provider, model, dims, status }
}

function readJ1Status(
  workspaceDir: string,
  env: Readonly<Record<string, string | undefined>>,
): GuiSettingsSnapshot['j1'] {
  const raw = (env[J1_FLAG_ENV] ?? '').trim().toLowerCase()
  const mode: J1GateMode =
    raw === 'enforce' ? 'enforce' : raw === 'warn' ? 'warn' : J1_FLAG_ON.has(raw) ? 'shadow' : 'off'
  const thresholdRaw = (env[J1_THRESHOLD_ENV] ?? '').trim()
  const parsedThreshold = thresholdRaw === '' ? NaN : Number(thresholdRaw)
  const threshold =
    Number.isFinite(parsedThreshold) && parsedThreshold >= 0 && parsedThreshold <= 1
      ? parsedThreshold
      : J1_THRESHOLD_DEFAULT
  const telemetry = readJTelemetrySummary(workspaceDir)
  return {
    mode,
    threshold,
    envVar: J1_FLAG_ENV,
    thresholdEnvVar: J1_THRESHOLD_ENV,
    readOnly: true,
    gateState: {
      active: mode !== 'off',
      mode,
      telemetry: {
        total: telemetry.total,
        blocks: telemetry.blocks,
        warns: telemetry.warns,
        shadows: telemetry.shadows,
        avgLatencyMs: telemetry.avgLatencyMs,
        totalCostUsd: telemetry.totalCostUsd,
      },
    },
  }
}

function readCredentialStates(
  env: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, CredentialState>> {
  const out: Record<string, CredentialState> = {}
  for (const name of CREDENTIAL_ENV_VARS) {
    const value = env[name]
    out[name] = typeof value === 'string' && value.trim().length > 0 ? 'SET' : 'MISSING'
  }
  return out
}

function buildDoctorChecks(
  decision: UserDecisionRouterConfig,
  budget: BudgetSnapshotRead,
  legacyItems: readonly GuiLegacyItem[],
  semanticMemory: GuiSemanticMemoryStatus,
  overrideErrors: readonly string[],
): GuiDoctorCheck[] {
  const checks: GuiDoctorCheck[] = [
    {
      id: 'plugin-version',
      label: 'Plugin version',
      status: PACKAGE_VERSION === 'unknown' ? 'warn' : 'ok',
      detail: `v${PACKAGE_VERSION}`,
    },
    {
      id: 'decision-router',
      label: 'Decision router',
      status: decision.enabled && !decision.egress_consent ? 'warn' : 'ok',
      detail: decision.enabled
        ? decision.egress_consent
          ? `enabled (${decision.selection.mode})`
          : 'enabled without egress consent (fail-closed to local)'
        : 'disabled (local only)',
    },
    {
      id: 'budget-ledger',
      label: 'Decision budget ledger',
      status:
        budget.ledgerStatus === 'ok' ? 'ok' : budget.ledgerStatus === 'missing' ? 'warn' : 'error',
      detail:
        budget.ledgerStatus === 'ok'
          ? 'SQLite ledger ready'
          : budget.ledgerStatus === 'missing'
            ? 'No budget ledger yet (configure caps in Autonomy)'
            : `Ledger ${budget.ledgerStatus}`,
    },
    {
      id: 'overrides',
      label: 'Behavior overrides',
      status: overrideErrors.length > 0 ? 'warn' : 'ok',
      detail: overrideErrors.length > 0 ? `${overrideErrors.length} parse warning(s)` : 'valid',
    },
    {
      id: 'legacy-drift',
      label: 'Legacy & drift items',
      status: legacyItems.length > 0 ? 'warn' : 'ok',
      detail:
        legacyItems.length > 0
          ? `${legacyItems.length} legacy item(s) — review in Settings -> Updates`
          : 'clean',
    },
    {
      id: 'semantic-memory',
      label: 'Semantic memory embeddings',
      status:
        semanticMemory.status === 'active' || semanticMemory.status === 'disabled' ? 'ok' : 'warn',
      detail: semanticMemory.status,
    },
  ]
  return checks
}

/** Build the sanitized, secret-free 10-section settings snapshot for the Desktop GUI. */
export function readGuiSettingsSnapshot(
  options: GuiSettingsIoOptions,
  lastActionResult?: GuiUpdateActionResult,
): GuiSettingsSnapshot {
  const env = options.env ?? process.env
  const routingPath = options.routingPath ?? defaultRoutingPath(options.workspaceDir)
  const catalog = readRoutingCatalog(routingPath)
  const projectOverridePath = resolveProjectOverridesPath(options.workspaceDir)
  const globalOverridePath = resolveGlobalOverridesPath(env)
  const projectOverrides = readOverridesAt(projectOverridePath, projectOverridePath)
  const globalOverrides = readOverridesAt(globalOverridePath, globalOverridePath)
  const decision = readUserDecisionRouterConfig({
    env,
    ...(options.platform === undefined ? {} : { platform: options.platform }),
  })
  const activePresetPath = resolveActivePresetPath(env)
  const activePreset = readActivePresetFromDisk(activePresetPath, catalog.activePreset)
  const tui = readTuiPrefsFromDisk(env)
  const budget = readBudgetLedgerSnapshot(env)
  const schedules = readSchedulesSummary(options.workspaceDir)
  const j1 = readJ1Status(options.workspaceDir, env)
  const legacyItems = scanLegacyItems(options.workspaceDir, env)
  const legacyTotalBytes = legacyItems.reduce((sum, item) => sum + item.sizeBytes, 0)
  const legacyGlobalCount = legacyItems.filter((item) => item.scope === 'global').length
  const legacyProjectCount = legacyItems.filter((item) => item.scope === 'project').length
  const channel = readUpdateChannelFromDisk(env)
  const changelogEntries = readChangelogEntries(options.workspaceDir)
  const semanticMemory = readSemanticMemoryStatus(env)
  const overrideErrors = [...globalOverrides.errors, ...projectOverrides.errors]

  return {
    sections: [...GUI_SETTINGS_SECTIONS],
    gates: {
      scope: 'project',
      overridePath: projectOverridePath,
      projectOverridePath,
      globalOverridePath,
      behaviors: catalog.behaviors.map((spec) => {
        const projectEntry = projectOverrides.entries[spec.id]
        const globalEntry = globalOverrides.entries[spec.id]
        const effective = projectEntry ?? globalEntry
        const scope: 'project' | 'global' | 'default' = projectEntry
          ? 'project'
          : globalEntry
            ? 'global'
            : 'default'
        return {
          id: spec.id,
          kind: spec.kind,
          owner: spec.owner,
          enabled: effective?.action !== 'disable',
          scope,
          hasReplace: effective?.action === 'replace',
        }
      }),
      errors: overrideErrors,
    },
    decisionRouter: {
      schemaVersion: decision.schema_version,
      enabled: decision.enabled,
      egressConsent: decision.egress_consent,
      selection: decision.selection,
      enabledCandidates: decision.enabled_candidates,
      routes: decision.routes,
      curatedModels: Object.fromEntries(
        Object.entries(DECISION_ROUTER_MODELS).map(([provider, models]) => [provider, [...models]]),
      ),
      decisionTypes: [...DECISION_TYPES],
      credentials: readCredentialStates(env),
    },
    presets: {
      active: activePreset,
      available: catalog.presets,
      details: catalog.presetDetails,
      activePresetPath,
    },
    tui,
    autonomy: {
      ...budget,
      schedules,
      decisionLadder: [...DECISION_LADDER],
    },
    j1,
    updates: {
      currentVersion: PACKAGE_VERSION,
      channel,
      updateCommand: 'opencode plugin update pantheon-opencode',
      legacyItemsCount: legacyItems.length,
      legacyTotalBytes,
      legacyGlobalCount,
      legacyProjectCount,
      legacyItems,
      ...(lastActionResult === undefined ? {} : { lastActionResult }),
    },
    changelog: {
      entries: changelogEntries,
    },
    doctor: {
      runningVersion: PACKAGE_VERSION,
      nodeVersion: process.version,
      platform: options.platform ?? process.platform,
      workspaceDir: options.workspaceDir,
      configPaths: {
        decisionRouter: join(resolvePantheonConfigDir(env), 'decision-router.json'),
        activePreset: activePresetPath,
        tuiPrefs: resolveTuiPrefsPath(env),
        budgetDb: budget.budgetDbPath,
        projectOverrides: projectOverridePath,
        globalOverrides: globalOverridePath,
      },
      checks: buildDoctorChecks(decision, budget, legacyItems, semanticMemory, overrideErrors),
      semanticMemory,
    },
    about: {
      version: PACKAGE_VERSION,
      contractVersion: '1.22',
      agents: [...CANONICAL_AGENTS],
      toolGroups: [
        ...CATALOG_NAMESPACES.map((entry) => ({
          name: entry.name,
          description: entry.description,
        })),
        {
          name: 'pantheon_host_automations',
          description: 'Host-managed automation schedules and triggers bridge.',
        },
      ],
      commands: [...CANONICAL_COMMANDS],
    },
  }
}

function validateTuiField(key: string, value: unknown): boolean {
  switch (key) {
    case 'layoutPreset':
      return typeof value === 'string' && TUI_LAYOUT_PRESETS.has(value)
    case 'separator':
      return typeof value === 'string' && TUI_SEPARATORS.has(value)
    case 'surface':
      return typeof value === 'string' && TUI_SURFACES.has(value)
    case 'language':
      return typeof value === 'string' && TUI_LANGUAGES.has(value)
    case 'themeMode':
      return typeof value === 'string' && TUI_THEME_MODES.has(value)
    case 'accent':
      return typeof value === 'string' && TUI_ACCENTS.has(value)
    case 'barStyle':
      return typeof value === 'string' && TUI_BAR_STYLES.has(value)
    case 'barWidth':
      return typeof value === 'string' && TUI_BAR_WIDTHS.has(value)
    case 'meterStyle':
      return typeof value === 'string' && TUI_METER_STYLES.has(value)
    case 'showSidebar':
    case 'showFooter':
      return typeof value === 'boolean'
    default:
      return false
  }
}

function applyGatesPatch(
  rawGates: unknown,
  options: GuiSettingsIoOptions,
  env: Readonly<Record<string, string | undefined>>,
  routingPath: string,
): { ok: true } | { ok: false; error: string } {
  if (!isPlainRecord(rawGates)) {
    return { ok: false, error: 'gates patch must be an object' }
  }
  let scope: GateScope = 'project'
  let behaviorsMap: Record<string, unknown>
  if ('behaviors' in rawGates || 'scope' in rawGates) {
    for (const k of Object.keys(rawGates)) {
      if (k !== 'scope' && k !== 'behaviors') {
        return { ok: false, error: `Unsupported gates field: ${k}` }
      }
    }
    if (rawGates.scope !== undefined) {
      if (rawGates.scope !== 'project' && rawGates.scope !== 'global') {
        return { ok: false, error: `Invalid gates scope: ${String(rawGates.scope)}` }
      }
      scope = rawGates.scope
    }
    if (!isPlainRecord(rawGates.behaviors)) {
      return { ok: false, error: 'gates.behaviors must be an object' }
    }
    behaviorsMap = rawGates.behaviors
  } else {
    behaviorsMap = rawGates
  }

  const catalog = readRoutingCatalog(routingPath)
  const knownIds = new Set(catalog.behaviors.map((b) => b.id))
  const targetPath =
    scope === 'global'
      ? resolveGlobalOverridesPath(env)
      : resolveProjectOverridesPath(options.workspaceDir)
  const current = readOverridesAt(targetPath, targetPath)
  const nextEntries: EffectiveOverrides = { ...current.entries }

  for (const [id, enabled] of Object.entries(behaviorsMap)) {
    if (!knownIds.has(id)) {
      return { ok: false, error: `Unknown behavior gate: ${id}` }
    }
    if (typeof enabled !== 'boolean') {
      return { ok: false, error: `Behavior gate "${id}" must be a boolean` }
    }
    const existing = nextEntries[id]
    if (enabled) {
      // Preserve custom `replace` blocks intact! Only remove `disable` entries.
      if (existing?.action === 'disable') delete nextEntries[id]
    } else if (existing?.action === 'replace') {
      // Never clobber an existing custom `replace.content` entry.
      return {
        ok: false,
        error: `Cannot disable behavior "${id}" because it has a custom replace block`,
      }
    } else {
      nextEntries[id] = { action: 'disable', reason: 'gui-settings' }
    }
  }

  try {
    writeFileAtomicallyPrivate(targetPath, `${JSON.stringify(nextEntries, null, 2)}\n`)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function applyUpdatesPatch(
  rawUpdates: unknown,
  options: GuiSettingsIoOptions,
  env: Readonly<Record<string, string | undefined>>,
): { ok: true; actionResult?: GuiUpdateActionResult } | { ok: false; error: string } {
  if (!isPlainRecord(rawUpdates)) {
    return { ok: false, error: 'updates patch must be an object' }
  }
  for (const k of Object.keys(rawUpdates)) {
    if (!UPDATES_ALLOWED_KEYS.has(k)) {
      return { ok: false, error: `Unsupported updates field: ${k}` }
    }
  }

  if (rawUpdates.channel !== undefined) {
    if (typeof rawUpdates.channel !== 'string' || !UPDATE_CHANNELS.has(rawUpdates.channel)) {
      return { ok: false, error: `Invalid update channel: ${String(rawUpdates.channel)}` }
    }
    writeFileAtomicallyPrivate(
      resolveUpdateChannelPath(env),
      `${JSON.stringify({ channel: rawUpdates.channel, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    )
  }

  if (rawUpdates.action === undefined) {
    return { ok: true }
  }
  if (typeof rawUpdates.action !== 'string' || !UPDATE_ACTIONS.has(rawUpdates.action)) {
    return { ok: false, error: `Invalid updates action: ${String(rawUpdates.action)}` }
  }
  const action = rawUpdates.action as UpdateAction

  if (action === 'scan') {
    const items = scanLegacyItems(options.workspaceDir, env)
    return {
      ok: true,
      actionResult: {
        action: 'scan',
        ok: true,
        removedCount: 0,
        freedBytes: 0,
        message: `Scanned ${items.length} legacy item(s)`,
      },
    }
  }

  // Decision 3-B: destructive actions (`clean` and `purge`) MUST require confirm === true.
  if (rawUpdates.confirm !== true) {
    return { ok: false, error: 'confirmation_required' }
  }

  if (action === 'clean') {
    const opencodeGlobalDir = resolveOpencodeConfigDir(env)
    const items = scanLegacyItems(options.workspaceDir, env)
    let removedCount = 0
    let freedBytes = 0
    for (const item of items) {
      const allowedBase = item.scope === 'global' ? opencodeGlobalDir : options.workspaceDir
      if (!isWithinDir(allowedBase, item.path)) continue
      try {
        const info = lstatSync(item.path)
        if (info.isSymbolicLink()) continue
        const resolvedBase = realpathSync(resolve(allowedBase))
        const resolvedTarget = realpathSync(resolve(item.path))
        if (!isWithinDir(resolvedBase, resolvedTarget)) continue
        rmSync(item.path, { recursive: true, force: true })
        removedCount += 1
        freedBytes += item.sizeBytes
      } catch {
        /* skip failed entry */
      }
    }
    return {
      ok: true,
      actionResult: {
        action: 'clean',
        ok: true,
        removedCount,
        freedBytes,
        message: `Removed ${removedCount} legacy item(s), freed ${freedBytes} byte(s)`,
      },
    }
  }

  // action === 'purge': remove workspace `.pantheon` local state directory only.
  const pantheonDir = join(options.workspaceDir, '.pantheon')
  if (!existsSync(pantheonDir)) {
    return {
      ok: true,
      actionResult: {
        action: 'purge',
        ok: true,
        removedCount: 0,
        freedBytes: 0,
        message: 'Workspace .pantheon directory does not exist',
      },
    }
  }
  try {
    const info = lstatSync(pantheonDir)
    if (info.isSymbolicLink()) {
      return { ok: false, error: 'Refusing to purge symlinked .pantheon directory' }
    }
    const workspaceReal = realpathSync(resolve(options.workspaceDir))
    const targetReal = realpathSync(resolve(pantheonDir))
    if (!isWithinDir(workspaceReal, targetReal)) {
      return { ok: false, error: 'Refusing to purge path outside workspace' }
    }
    const freedBytes = directorySizeBytes(pantheonDir)
    rmSync(pantheonDir, { recursive: true, force: true })
    return {
      ok: true,
      actionResult: {
        action: 'purge',
        ok: true,
        removedCount: 1,
        freedBytes,
        message: `Purged workspace .pantheon (${freedBytes} byte(s))`,
      },
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** Validate and apply an allowlisted settings patch from the Desktop GUI. */
export function applyGuiSettingsPatch(
  rawPatch: unknown,
  options: GuiSettingsIoOptions,
): { ok: true; snapshot: GuiSettingsSnapshot } | { ok: false; error: string } {
  if (!isPlainRecord(rawPatch)) {
    return { ok: false, error: 'Settings patch must be a plain object' }
  }
  const keys = Object.keys(rawPatch)
  if (keys.length === 0) {
    return { ok: false, error: 'Settings patch must not be empty' }
  }
  for (const key of keys) {
    if (!WRITABLE_SECTIONS.has(key)) {
      return { ok: false, error: `Unsupported settings section: ${key}` }
    }
  }

  const env = options.env ?? process.env
  const routingPath = options.routingPath ?? defaultRoutingPath(options.workspaceDir)
  let lastActionResult: GuiUpdateActionResult | undefined

  if (rawPatch.decisionRouter !== undefined) {
    if (!isPlainRecord(rawPatch.decisionRouter)) {
      return { ok: false, error: 'decisionRouter patch must be an object' }
    }
    for (const field of Object.keys(rawPatch.decisionRouter)) {
      if (!DECISION_PATCH_KEYS.has(field)) {
        return { ok: false, error: `Unsupported decisionRouter field: ${field}` }
      }
    }
    try {
      const routerIo = {
        env,
        ...(options.platform === undefined ? {} : { platform: options.platform }),
      }
      const current = readUserDecisionRouterConfig(routerIo)
      const updated = updateUserDecisionRouterConfig(current, rawPatch.decisionRouter)
      writeUserDecisionRouterConfig(updated, routerIo)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  if (rawPatch.gates !== undefined) {
    const res = applyGatesPatch(rawPatch.gates, options, env, routingPath)
    if (!res.ok) return res
  }

  if (rawPatch.presets !== undefined) {
    if (!isPlainRecord(rawPatch.presets)) {
      return { ok: false, error: 'presets patch must be an object' }
    }
    for (const field of Object.keys(rawPatch.presets)) {
      if (field !== 'active') {
        return { ok: false, error: `Unsupported presets field: ${field}` }
      }
    }
    const active = rawPatch.presets.active
    if (typeof active !== 'string' || !active.trim()) {
      return { ok: false, error: 'presets.active must be a non-empty string' }
    }
    const catalog = readRoutingCatalog(routingPath)
    const trimmed = active.trim()
    if (!catalog.presets.includes(trimmed)) {
      return { ok: false, error: `Unknown preset: ${trimmed}` }
    }
    const presetPath = resolveActivePresetPath(env)
    let existingOverrides: unknown
    try {
      if (existsSync(presetPath)) {
        const parsed = JSON.parse(readFileSync(presetPath, 'utf8')) as unknown
        if (isPlainRecord(parsed) && isPlainRecord(parsed.overrides)) {
          existingOverrides = parsed.overrides
        }
      }
    } catch {
      /* ignore corrupt existing file on overwrite */
    }
    const payload = {
      version: 1,
      preset: trimmed,
      source: 'gui',
      updated_at: new Date().toISOString(),
      ...(existingOverrides === undefined ? {} : { overrides: existingOverrides }),
    }
    writeFileAtomicallyPrivate(presetPath, `${JSON.stringify(payload, null, 2)}\n`)
  }

  if (rawPatch.tui !== undefined) {
    if (!isPlainRecord(rawPatch.tui)) {
      return { ok: false, error: 'tui patch must be an object' }
    }
    for (const [k, v] of Object.entries(rawPatch.tui)) {
      if (!TUI_ALLOWED_KEYS.has(k)) {
        return { ok: false, error: `Unsupported tui field: ${k}` }
      }
      if (!validateTuiField(k, v)) {
        return { ok: false, error: `Invalid value for tui.${k}` }
      }
    }
    const current = readTuiPrefsFromDisk(env)
    const next = { ...current, ...rawPatch.tui }
    writeFileAtomicallyPrivate(resolveTuiPrefsPath(env), `${JSON.stringify(next, null, 2)}\n`)
  }

  if (rawPatch.autonomy !== undefined) {
    if (!isPlainRecord(rawPatch.autonomy)) {
      return { ok: false, error: 'autonomy patch must be an object' }
    }
    for (const field of Object.keys(rawPatch.autonomy)) {
      if (!AUTONOMY_ALLOWED_KEYS.has(field)) {
        return { ok: false, error: `Unsupported autonomy field: ${field}` }
      }
    }
    const current = readBudgetLedgerSnapshot(env)
    const monthlyInput = rawPatch.autonomy.monthlyCapUsd
    const perCallInput = rawPatch.autonomy.perCallCapUsd
    if (
      monthlyInput !== undefined &&
      (typeof monthlyInput !== 'number' || !Number.isFinite(monthlyInput) || monthlyInput <= 0)
    ) {
      return { ok: false, error: 'autonomy.monthlyCapUsd must be a positive number' }
    }
    if (
      perCallInput !== undefined &&
      (typeof perCallInput !== 'number' || !Number.isFinite(perCallInput) || perCallInput <= 0)
    ) {
      return { ok: false, error: 'autonomy.perCallCapUsd must be a positive number' }
    }
    const nextMonthlyUsd = (monthlyInput as number | undefined) ?? current.monthlyCapUsd ?? 5
    const nextPerCallUsd = (perCallInput as number | undefined) ?? current.perCallCapUsd ?? 0.1
    const monthlyCapMicros = Math.round(nextMonthlyUsd * MICROS_PER_USD)
    const perDecisionCapMicros = Math.round(nextPerCallUsd * MICROS_PER_USD)
    if (
      !Number.isSafeInteger(monthlyCapMicros) ||
      monthlyCapMicros <= 0 ||
      !Number.isSafeInteger(perDecisionCapMicros) ||
      perDecisionCapMicros <= 0
    ) {
      return { ok: false, error: 'Budget caps out of safe range' }
    }
    try {
      const dbPath = resolveLocalDecisionBudgetDbPath(env)
      const ledger = openLocalDecisionBudgetLedger({ dbPath })
      try {
        ledger.configureUserCaps({ monthlyCapMicros, perDecisionCapMicros })
      } finally {
        ledger.close()
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  if (rawPatch.updates !== undefined) {
    const res = applyUpdatesPatch(rawPatch.updates, options, env)
    if (!res.ok) return res
    lastActionResult = res.actionResult
  }

  return { ok: true, snapshot: readGuiSettingsSnapshot(options, lastActionResult) }
}
