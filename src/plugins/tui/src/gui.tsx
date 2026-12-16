// biome-ignore-all lint/suspicious/noExplicitAny: OpenCode Desktop GUI SDK exposes reactive host types at runtime.
/** @jsxImportSource solid-js */

/**
 * gui.tsx — Native OpenCode Desktop GUI plugin (`./gui-experimental`).
 *
 * Provides:
 * - Side Panel (`Pantheon Cockpit`) with Olympus Topology (DAG + Timeline/Gantt
 *   + replay scrubber), interactive Agora Board (`#seq` stream + post), Ephemeral
 *   & Bots (`state.json` + `board-signals/*.signal.json`), and Settings/Cost.
 * - `ComposerPill` (`pantheon.status`) showing live bots & quick actions.
 * - Interactive `SettingsPage` (`Pantheon`) in Desktop Settings reading/writing
 *   overrides via Electron `main(ctx)` IPC + host `tui-prefs` storage.
 * - Slash commands `/pantheon-cockpit` and `/pantheon-settings`.
 */

import { execFile } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  Command,
  ComposerPill,
  Ipc,
  Panel,
  type PanelTab,
  Plugin,
  SettingsPage,
  type SetupContext,
  TitlebarItem,
} from '@opencode/plugin/gui'
import { Schema } from 'effect'
import { createEffect, createMemo, createSignal, For, type JSX, onCleanup, Show } from 'solid-js'

interface GuiArtifactMeta {
  id: string
  kind: 'plan' | 'report' | 'adr'
  title: string
  relPath: string
  path?: string
  lineCount: number
  bytes?: number
  tasksDone?: number
  tasksTotal?: number
  age: string
}
interface GuiAttentionItem {
  category: string
  title: string
  detail: string
  agent: string
  seq?: number
}
interface GuiStepItem {
  stepKey: string
  state: string
  agent: string
  objective: string
  mutatedCount?: number
  receiptId?: string
  /** Best-of-N outcome as persisted on the step (F3); absent = no election recorded. */
  bestOfN?: {
    status?: string
    reason?: string
    winnerStepKey?: string
    winnerBranch?: string
    winnerDiffHash?: string
    candidateCount: number
    receiptHash?: string
  }
}

/** Read-only F3–F6 mirrors carried on the bridge snapshot (additive). */
interface GuiDeepworkMirror {
  state: string
  totalPlans: number
  corruptCount: number
  overflowCount: number
  plans: Array<{
    slug: string
    title: string
    state: string
    tasksDone: number
    tasksTotal: number
    tasksBlocked: number
    tasksTruncated: boolean
    tasks: Array<{ id: string; state: string; title: string }>
    pendingDecisionCount: number
    pendingDecisions: Array<{ id: string; question: string }>
    doneWhenCount: number
    updatedAt: string
    journalTail: Array<{ type: string; timestamp: string; taskId?: string }>
    error?: string
  }>
}

interface GuiWaterfallMirror {
  state: string
  corruptLines: number
  scannedLines: number
  spans: Array<{
    operationName: string
    traceId: string
    spanId: string
    parentSpanId?: string
    durationMs: number
    status: string
  }>
}

interface GuiAuditMirror {
  approvalsSummary: {
    pendingCount: number
    corrupt: boolean
    state: string
    totalCheckpoints: number
    overflowCount: number
    corruptEntries: number
  }
  approvalsError?: string
  pending: Array<{
    id: string
    status: string
    tool?: string
    stepKey?: string
    expiresInMs?: number
  }>
  history: Array<{
    id: string
    status: string
    tool?: string
    stepKey?: string
    approver?: string
    reason?: string
  }>
  decisionsTotal: number
  decisionsInvalidHash: number
  decisionsRecent: Array<{
    decision: string
    effect: string
    policyVersion: number
    sessionID: string
    hashValid: boolean
  }>
  counselTotal: number
  counselRecent: Array<{
    decision: string
    tierLabel: string
    policyVersion: number
    sessionID: string
    verdict: string
    hashValid: boolean
    ts: number
  }>
  verdictsRecent: Array<{
    verdict: string
    summary: string
    agent: string
    severity: string
    lensBreakdown?: Array<{ lens: string; count: number; ruleIds: string[] }>
  }>
  designEvidence: { state: string; recordedRuns: number }
  teamwork?: { boardMessageCount: number }
}

interface GuiSettingsGroupMirror {
  title: string
  rows: Array<{ id: string; name: string; value: string; note: string }>
}

const KNOWN_AGENTS = [
  'zeus',
  'athena',
  'apollo',
  'hermes',
  'aphrodite',
  'demeter',
  'themis',
  'iris',
] as const

import { formatApprovalCountdown } from './approvals-state'
import {
  type ArtifactStyledLine,
  buildMemorySectionLines,
  buildPlaybooksSectionLines,
  formatArtifactAge,
  formatArtifactBlocks,
  scanPantheonArtifacts,
} from './artifacts-state'
import {
  buildAutonomyTab,
  COOLDOWN_MS_CYCLE,
  DEFAULT_DECISION_BUDGETS,
  DEFAULT_GOAL_LOOP_PREFS,
  type DecisionBudgets,
  formatUsd,
  type GoalLoopPrefs,
  MAX_CONTINUATIONS_CYCLE,
  MONTHLY_USD_CYCLE,
  PER_DECISION_USD_CYCLE,
  parseUsd,
} from './autonomy-state'
import {
  buildCockpitSnapshot,
  computeRadialHubLayout,
  computeTidyDagLayout,
  formatBestOfNOutcome,
  type TidyDagNodeStatus,
} from './cockpit-state'
import { queryUsageHistory } from './cost-data'
import {
  applyDecisionRow,
  credentialStatus,
  DECISION_KNOWN_PROVIDERS,
  DECISION_PROVIDER_CREDENTIALS,
  DECISION_SELECTION_CYCLE,
  DECISION_TARGET_CYCLE,
  type DecisionCandidate,
  readDecisionRouterConfig,
  setDecisionEnabled,
  writeDecisionRouterConfig,
} from './decision-router-state'
import {
  classifyDecisionConfigHealth,
  classifyInstallVersion,
  classifyOverridesHealth,
  isSupportedNodeFloor,
  MIN_SUPPORTED_NODE_VERSION,
} from './doctor-state'
import { listPersistedGoals } from './goal-state'
import { J1_FLAG_ENV, J1_THRESHOLD_ENV, j1ModeFromEnv, j1ThresholdFromEnv } from './j1-gate-status'
import {
  cleanLegacyArtifacts,
  formatBytes,
  type LegacyAuditSummary,
  purgeAllPantheonData,
  scanLegacyArtifacts,
} from './legacy-audit'
import { renderMermaidToUnicode } from './mermaid-ascii'
import {
  buildAboutTab,
  type ChangelogHighlightItem,
  canWriteOverrides,
  type EffectiveOverrides,
  isBehaviorDisabled,
  mergedOverrides,
  type OverridesLoad,
  type OverridesScope,
  SETTINGS_BEHAVIORS,
  serializeOverrides,
  setOverrideState,
} from './pantheon-settings-state'
import {
  clearActivePreset,
  globalActivePresetPath,
  PRESET_NAMES,
  PRESET_NONE,
  readActivePresetMarker,
  readConfiguredVisionModel,
  VISION_MODEL_OPTIONS,
  writeActivePreset,
  writeConfiguredVisionModel,
} from './preset-state'
import { listSchedules } from './schedules-state'
import { I18N, resolveLanguage, t } from './settings-i18n'
import { formatTodoProgressBar, summarizeTodos, type TodoStatusLike } from './todo-state'
import {
  ACCENT_COLORS_CYCLE,
  applyTuiRow,
  DEFAULT_TUI_PREFS,
  LANGUAGE_CYCLE,
  LAYOUT_PRESETS_CYCLE,
  normalizeTuiPrefs,
  THEME_MODES_CYCLE,
  type TuiPrefs,
} from './tui-prefs'
import {
  isNewerUpdateAvailable,
  nextCheckState,
  type UpdateCheckState,
  withKnownLatest,
} from './update-notice'
import { registryUrlForChannel, type UpdateChannel, updateChannelFor } from './update-status'
import { extractHighlights, readChangelogForBundle } from './whats-new-highlights'

declare const __PANTHEON_VERSION__: string | undefined

function resolveRunningVersion(): string {
  if (typeof __PANTHEON_VERSION__ !== 'undefined' && __PANTHEON_VERSION__ !== '') {
    return __PANTHEON_VERSION__
  }
  try {
    const manifest = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version?: string }
    return manifest.version ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

interface BoardMsg {
  seq: number
  timestamp: number
  channel?: string
  from: string
  mentions: string[]
  replyToSeq?: number
  tag?: string
  body: string
  ephemeral?: {
    role: string
    status: string
    worktreeDir?: string
  }
}

interface CockpitEvent {
  kind?: string
  type?: string
  timestamp: number
  agent?: string
  baseAgent?: string
  role?: string
  status?: string
  detail?: string
  severity?: string
  threadId?: string
  stepKey?: string
}

interface BehaviorSettingItem {
  id: string
  title: string
  description: string
  kind: 'install' | 'runtime'
  enabled: boolean
  projectOverride: boolean
}

interface ModelSpendItem {
  providerID: string
  modelID: string
  tokens: number
  estimatedUsd?: number
  rows: number
}

interface AgentModelOverrideItem {
  agent: string
  model: string
  variant: string
}

interface CredentialStatusItem {
  provider: string
  status: string
  note: string
}

interface DoctorHealthSnapshot {
  installVersion: string
  installStatus: string
  nodeVersion: string
  nodeSupported: boolean
  overridesStatus: string
  overridesUnknownCount: number
  decisionStatus: string
}

interface GuiSessionSummary {
  id: string
  openableSessionId?: string
  title: string
  agent: string
  model?: string
  status?: string
  cost?: number
  tokensIn?: number
  tokensOut?: number
  filesChanged?: number
  additions?: number
  deletions?: number
  promptPreview?: string
  outputPreview?: string
  tools: Array<{ name: string; status?: string; target?: string; preview?: string }>
  mutatedFiles?: string[]
  events: Array<{ kind: string; detail: string; ts: number }>
  messages: Array<{ seq: number; from: string; body: string }>
}

interface GuiSnapshot {
  messages: BoardMsg[]
  events: CockpitEvent[]
  activeJobs: Array<{
    id: string
    agent: string
    status: string
    cost: number
    title?: string
    updatedAt?: number
    model?: string
    filesChanged?: number
    additions?: number
    deletions?: number
    idleOutcome?: string
  }>
  todayCostUSD: number
  monthCostUSD: number
  modelSpend: ModelSpendItem[]
  overridesCount: number
  corruptGlobalOverrides: boolean
  gateMode: string
  cockpitAutoOpen: boolean
  cockpitShowTodo: boolean
  artifactsCount: number
  artifacts: GuiArtifactMeta[]
  attention: GuiAttentionItem[]
  steps: GuiStepItem[]
  stepsCorrupt: boolean
  gateSummary: string
  surfaces: Array<{ label: string; status: string }>
  outcomeThreads: {
    totalMessages: number
    headSeq: number
    groups: Array<{
      goal: string
      latestSeq: number
      statusTag: string
      threadCount: number
      messageCount: number
      workstreams: string[]
    }>
  }
  todos: Array<{ content: string; status: TodoStatusLike }>
  workspaceDirectory: string
  workspaceMissing: boolean
  activePreset: string
  presetProjectOverride: string | null
  visionModel: string
  agentModels: AgentModelOverrideItem[]
  decisionEnabled: boolean
  decisionMode: string
  decisionTarget: string
  decisionConsent: boolean
  decisionCorrupt: boolean
  decisionCandidates: DecisionCandidate[]
  credentials: CredentialStatusItem[]
  goalLoop: GoalLoopPrefs
  goalLoopRestartPending: boolean
  budgets: DecisionBudgets
  j1Mode: string
  j1Threshold: number
  j1DisabledByOverride: boolean
  tuiPrefs: TuiPrefs
  updateChannel: UpdateChannel
  lastUpdateCheckMs: number | null
  latestVersion: string | null
  legacyAudit: LegacyAuditSummary | null
  doctor: DoctorHealthSnapshot
  changelogHighlights: ChangelogHighlightItem[]
  aboutToolGroups: Array<{ name: string; value: string; note: string }>
  /** Computed inventory header (`Native Tools (N)`) from the settings state. */
  aboutToolsTitle: string
  behaviorsGlobal: BehaviorSettingItem[]
  behaviorsProject: BehaviorSettingItem[]
  /** F3 cockpit additive projections (read-only; empty defaults pre-refresh). */
  deepwork: GuiDeepworkMirror
  waterfall: GuiWaterfallMirror
  audit: GuiAuditMirror
  /** F4 autonomy goals/schedules groups from `buildAutonomyTab` (read-only). */
  autonomyReadOnlyGroups: GuiSettingsGroupMirror[]
  /** F6 commands & automation group from `buildAboutTab` (read-only). */
  aboutCommandGroups: GuiSettingsGroupMirror[]
  /** F4 artifacts subsections as builder lines (no query; search via runAction). */
  memorySectionLines: string[]
  playbookSectionLines: string[]
}

const PantheonBridge = Ipc.define({
  id: 'pantheon-opencode.bridge',
  methods: {
    snapshot: {
      input: Schema.String,
      output: Schema.String,
    },
    postBoardMessage: {
      input: Schema.String,
      output: Schema.String,
    },
    saveSettings: {
      input: Schema.String,
      output: Schema.String,
    },
    runAction: {
      input: Schema.String,
      output: Schema.String,
    },
  },
})

function readNdjsonLines<T>(filePath: string, limit = 80): T[] {
  if (!existsSync(filePath)) return []
  try {
    const raw = readFileSync(filePath, 'utf8')
    const lines = raw.trim().split(/\r?\n/).filter(Boolean)
    const slice = lines.slice(-limit)
    const parsed: T[] = []
    for (const line of slice) {
      try {
        parsed.push(JSON.parse(line) as T)
      } catch {
        /* skip malformed line */
      }
    }
    return parsed
  } catch {
    return []
  }
}

interface SqliteDbLike {
  prepare(sql: string): {
    get(...args: unknown[]): unknown
    all(...args: unknown[]): unknown[]
  }
  close(): void
}

function resolveOpenCodeDbPaths(): string[] {
  const candidates = [
    process.env.PANTHEON_COST_DB,
    process.env.OPENCODE_DB,
    process.env.XDG_DATA_HOME ? join(process.env.XDG_DATA_HOME, 'opencode', 'opencode.db') : '',
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'opencode', 'opencode.db') : '',
    process.env.APPDATA ? join(process.env.APPDATA, 'opencode', 'opencode.db') : '',
    join(homedir(), '.local', 'share', 'opencode', 'opencode.db'),
  ]
  const seen = new Set<string>()
  const existing: string[] = []
  for (const raw of candidates) {
    const candidate = raw?.trim()
    if (!candidate || seen.has(candidate)) continue
    seen.add(candidate)
    if (existsSync(candidate)) existing.push(candidate)
  }
  return existing
}

async function openSqliteReadOnly(dbPath: string): Promise<SqliteDbLike | null> {
  try {
    const sqlite = (await import('node:sqlite')) as {
      DatabaseSync: new (path: string, options: { readOnly: boolean }) => SqliteDbLike
    }
    return new sqlite.DatabaseSync(dbPath, { readOnly: true })
  } catch {
    return null
  }
}

const COST_CACHE_TTL_MS = 10_000
let guiCachedCosts: {
  todayCostUSD: number
  monthCostUSD: number
  modelSpend: ModelSpendItem[]
  fetchedAt: number
} | null = null

async function readOpenCodeCosts(): Promise<{
  todayCostUSD: number
  monthCostUSD: number
  modelSpend: ModelSpendItem[]
}> {
  const dbPaths = resolveOpenCodeDbPaths()
  if (dbPaths.length === 0) return { todayCostUSD: 0, monthCostUSD: 0, modelSpend: [] }

  const now = Date.now()
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const dayMs = startOfDay.getTime()
  const monthMs = now - 30 * 24 * 60 * 60 * 1000

  for (const dbPath of dbPaths) {
    const db = await openSqliteReadOnly(dbPath)
    if (!db) continue
    try {
      const tables = new Set(
        (
          db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('message', 'session_message')",
            )
            .all() as Array<{ name?: unknown }>
        ).map((r) => String(r.name)),
      )
      if (tables.size === 0) continue

      let todayCostUSD = 0
      let monthCostUSD = 0
      for (const table of ['message', 'session_message'] as const) {
        if (!tables.has(table)) continue
        const row = db
          .prepare(
            `SELECT
              COALESCE(SUM(CASE WHEN time_created >= ? THEN CASE WHEN json_valid(data) THEN COALESCE(json_extract(data, '$.cost'), 0) ELSE 0 END ELSE 0 END), 0) AS today_cost,
              COALESCE(SUM(CASE WHEN time_created >= ? THEN CASE WHEN json_valid(data) THEN COALESCE(json_extract(data, '$.cost'), 0) ELSE 0 END ELSE 0 END), 0) AS month_cost
            FROM ${table}`,
          )
          .get(dayMs, monthMs) as { today_cost?: number; month_cost?: number } | undefined
        todayCostUSD += Number(row?.today_cost ?? 0) || 0
        monthCostUSD += Number(row?.month_cost ?? 0) || 0
      }

      let modelSpend: ModelSpendItem[] = []
      try {
        const usage = await queryUsageHistory(dbPath, '30d', { now })
        modelSpend = usage.models
          .map((m) => ({
            providerID: m.providerID,
            modelID: m.modelID,
            tokens: m.totals.total,
            ...(m.estimatedUsd !== undefined ? { estimatedUsd: m.estimatedUsd } : {}),
            rows: m.rows,
          }))
          .sort((a, b) => (b.estimatedUsd ?? 0) - (a.estimatedUsd ?? 0) || b.tokens - a.tokens)
          .slice(0, 8)
      } catch {
        modelSpend = []
      }

      return { todayCostUSD, monthCostUSD, modelSpend }
    } catch {
      /* try next candidate db */
    } finally {
      try {
        db.close()
      } catch {
        /* ignore */
      }
    }
  }
  return { todayCostUSD: 0, monthCostUSD: 0, modelSpend: [] }
}

function normalizeWindowsDriveRoot(dir: string): string {
  const trimmed = dir.trim()
  if (/^[a-zA-Z]:$/.test(trimmed)) return `${trimmed}\\`
  return trimmed
}

function normalizeDirForCompare(dir: string): string {
  return dir.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

function extractAgentFromSessionTitle(title: unknown): string {
  if (typeof title !== 'string' || !title.trim()) return 'subagent'
  const mentionMatch = title.match(/@([a-zA-Z0-9_-]+)/)
  if (mentionMatch?.[1]) return mentionMatch[1].toLowerCase()
  const prefixMatch = title.match(/^([a-zA-Z0-9_-]+)\s*:/)
  if (prefixMatch?.[1]) return prefixMatch[1].toLowerCase()
  const known = ['apollo', 'hermes', 'themis', 'athena', 'zeus', 'artemis', 'hephaestus', 'atlas']
  const lower = title.toLowerCase()
  const hit = known.find((name) => lower.includes(name))
  return hit ?? 'subagent'
}

async function readOpenCodeChildSessions(
  rootDirectory: string,
): Promise<GuiSnapshot['activeJobs']> {
  const dbPaths = resolveOpenCodeDbPaths()
  if (dbPaths.length === 0) return []

  const normalizedRoot = normalizeDirForCompare(rootDirectory)
  for (const dbPath of dbPaths) {
    const db = await openSqliteReadOnly(dbPath)
    if (!db) continue
    try {
      const existingTables = new Set(
        (
          db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session_v2', 'session')",
            )
            .all() as Array<{ name?: unknown }>
        ).map((r) => String(r.name)),
      )
      const collected: GuiSnapshot['activeJobs'] = []
      const seenIds = new Set<string>()
      const now = Date.now()

      for (const table of ['session_v2', 'session'] as const) {
        if (!existingTables.has(table)) continue
        const cols = new Set(
          (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: unknown }>).map((c) =>
            String(c.name),
          ),
        )
        if (!cols.has('id') || !cols.has('parent_id')) continue

        const timeCol = cols.has('time_updated')
          ? 'time_updated'
          : cols.has('time_created')
            ? 'time_created'
            : null
        const selectCols = [
          'id',
          'parent_id',
          cols.has('agent') ? 'agent' : 'NULL AS agent',
          cols.has('title') ? 'title' : "'' AS title",
          cols.has('directory') ? 'directory' : "'' AS directory",
          cols.has('model') ? 'model' : 'NULL AS model',
          cols.has('cost') ? 'cost' : '0 AS cost',
          cols.has('summary_files') ? 'summary_files' : '0 AS summary_files',
          cols.has('summary_additions') ? 'summary_additions' : '0 AS summary_additions',
          cols.has('summary_deletions') ? 'summary_deletions' : '0 AS summary_deletions',
          cols.has('idle_outcome') ? 'idle_outcome' : 'NULL AS idle_outcome',
          timeCol ? `${timeCol} AS time_updated` : '0 AS time_updated',
          cols.has('time_archived') ? 'time_archived' : 'NULL AS time_archived',
        ].join(', ')
        const orderClause = timeCol ? `ORDER BY ${timeCol} DESC` : 'ORDER BY rowid DESC'

        const rows = db
          .prepare(
            `SELECT ${selectCols} FROM ${table}
             WHERE parent_id IS NOT NULL AND parent_id != ''
             ${orderClause} LIMIT 30`,
          )
          .all() as Array<{
          id?: unknown
          parent_id?: unknown
          agent?: unknown
          title?: unknown
          directory?: unknown
          model?: unknown
          cost?: unknown
          summary_files?: unknown
          summary_additions?: unknown
          summary_deletions?: unknown
          idle_outcome?: unknown
          time_updated?: unknown
          time_archived?: unknown
        }>

        const filtered =
          normalizedRoot && cols.has('directory')
            ? rows.filter((r) => {
                const dir =
                  typeof r.directory === 'string' ? normalizeDirForCompare(r.directory) : ''
                return Boolean(dir && dir === normalizedRoot)
              })
            : rows

        for (const r of filtered) {
          if (typeof r.id !== 'string' || !r.id || seenIds.has(r.id)) continue
          seenIds.add(r.id)
          const updated = Number(r.time_updated ?? 0)
          const archived = r.time_archived !== null && r.time_archived !== undefined
          const isRecentActive = !archived && Number.isFinite(updated) && now - updated < 30_000
          const explicitAgent =
            typeof r.agent === 'string' && r.agent.trim() ? r.agent.trim().toLowerCase() : ''
          const cleanTitle =
            typeof r.title === 'string' && r.title.trim() ? r.title.trim() : undefined
          const modelStr =
            typeof r.model === 'string' && r.model.trim() ? r.model.trim() : undefined
          const costNum = typeof r.cost === 'number' && Number.isFinite(r.cost) ? r.cost : 0
          const filesNum =
            typeof r.summary_files === 'number' && Number.isFinite(r.summary_files)
              ? r.summary_files
              : 0
          const addNum =
            typeof r.summary_additions === 'number' && Number.isFinite(r.summary_additions)
              ? r.summary_additions
              : 0
          const delNum =
            typeof r.summary_deletions === 'number' && Number.isFinite(r.summary_deletions)
              ? r.summary_deletions
              : 0
          const idleOutcome =
            typeof r.idle_outcome === 'string' && r.idle_outcome.trim()
              ? r.idle_outcome.trim()
              : undefined
          const status = isRecentActive
            ? 'running'
            : idleOutcome && /error|fail/i.test(idleOutcome)
              ? 'error'
              : 'completed'
          collected.push({
            id: r.id,
            agent: explicitAgent || extractAgentFromSessionTitle(r.title),
            status,
            cost: costNum,
            ...(cleanTitle ? { title: cleanTitle } : {}),
            ...(Number.isFinite(updated) && updated > 0 ? { updatedAt: updated } : {}),
            ...(modelStr ? { model: modelStr } : {}),
            ...(filesNum > 0 ? { filesChanged: filesNum } : {}),
            ...(addNum > 0 ? { additions: addNum } : {}),
            ...(delNum > 0 ? { deletions: delNum } : {}),
            ...(idleOutcome ? { idleOutcome } : {}),
          })
        }
      }
      if (collected.length > 0) return collected
    } catch {
      /* try next candidate db */
    } finally {
      try {
        db.close()
      } catch {
        /* ignore */
      }
    }
  }
  return []
}

const VALID_TODO_STATUSES = new Set<TodoStatusLike>([
  'in_progress',
  'pending',
  'completed',
  'cancelled',
])

async function readOpenCodeTodos(
  directory: string,
): Promise<Array<{ content: string; status: TodoStatusLike }>> {
  const dbPaths = resolveOpenCodeDbPaths()
  if (dbPaths.length === 0) return []
  const normalizedRoot = normalizeDirForCompare(directory)

  for (const dbPath of dbPaths) {
    const db = await openSqliteReadOnly(dbPath)
    if (!db) continue
    try {
      const tables = new Set(
        (
          db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
            name?: unknown
          }>
        ).map((r) => String(r.name)),
      )
      const getCols = (t: string): Set<string> =>
        new Set(
          (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name?: unknown }>).map((c) =>
            String(c.name),
          ),
        )

      const matchedSessionIds = new Set<string>()
      let hasDirectoryFilter = false
      for (const sTable of ['session_v2', 'session'] as const) {
        if (!tables.has(sTable)) continue
        const cols = getCols(sTable)
        if (!cols.has('id')) continue
        const timeCol = cols.has('time_updated')
          ? 'time_updated'
          : cols.has('time_created')
            ? 'time_created'
            : ''
        const orderClause = timeCol ? `ORDER BY ${timeCol} DESC` : 'ORDER BY rowid DESC'
        const sel = ['id', cols.has('directory') ? 'directory' : 'NULL AS directory'].join(', ')
        const sRows = db
          .prepare(`SELECT ${sel} FROM ${sTable} ${orderClause} LIMIT 30`)
          .all() as Array<{ id?: unknown; directory?: unknown }>
        if (cols.has('directory') && normalizedRoot) hasDirectoryFilter = true
        for (const r of sRows) {
          if (typeof r.id !== 'string' || !r.id) continue
          if (cols.has('directory') && normalizedRoot) {
            const dir = typeof r.directory === 'string' ? normalizeDirForCompare(r.directory) : ''
            if (!dir || dir !== normalizedRoot) continue
          }
          matchedSessionIds.add(r.id)
          if (matchedSessionIds.size >= 12) break
        }
      }

      if (hasDirectoryFilter && matchedSessionIds.size === 0) continue

      for (const pTable of ['part', 'session_part'] as const) {
        if (!tables.has(pTable)) continue
        const pCols = getCols(pTable)
        if (!pCols.has('data')) continue
        const pSelect = [
          pCols.has('session_id') ? 'session_id' : 'NULL AS session_id',
          pCols.has('type') ? 'type' : "'' AS type",
          pCols.has('time_created') ? 'time_created' : '0 AS time_created',
          'data',
        ].join(', ')
        const pOrder = pCols.has('time_created')
          ? 'ORDER BY time_created DESC, rowid DESC'
          : 'ORDER BY rowid DESC'
        const pRows = db
          .prepare(`SELECT ${pSelect} FROM ${pTable} ${pOrder} LIMIT 250`)
          .all() as Array<{
          session_id?: unknown
          type?: unknown
          data?: unknown
        }>
        for (const row of pRows) {
          if (
            matchedSessionIds.size > 0 &&
            typeof row.session_id === 'string' &&
            !matchedSessionIds.has(row.session_id)
          ) {
            continue
          }
          const data = parseJsonSafe(row.data)
          if (!data) continue
          const pType = String(data.type ?? row.type ?? '').toLowerCase()
          const toolName = String(data.tool ?? data.name ?? '').toLowerCase()
          if (pType !== 'tool' && toolName !== 'todowrite') continue
          if (toolName !== 'todowrite') continue
          const state =
            data.state && typeof data.state === 'object'
              ? (data.state as { status?: unknown; input?: unknown })
              : undefined
          const status = typeof state?.status === 'string' ? state.status.toLowerCase() : ''
          if (status && status !== 'completed') continue
          const inputObj =
            state?.input && typeof state.input === 'object'
              ? (state.input as { todos?: unknown })
              : (data.input as { todos?: unknown } | undefined)
          const rawTodos = inputObj?.todos
          if (!Array.isArray(rawTodos)) continue
          const items: Array<{ content: string; status: TodoStatusLike }> = []
          for (const entry of rawTodos) {
            if (!entry || typeof entry !== 'object') continue
            const rec = entry as { content?: unknown; status?: unknown }
            if (typeof rec.content !== 'string' || !rec.content.trim()) continue
            const st = String(rec.status ?? '').trim() as TodoStatusLike
            if (!VALID_TODO_STATUSES.has(st)) continue
            items.push({ content: rec.content.trim(), status: st })
          }
          return items.slice(0, 40)
        }
      }
    } catch {
      /* try next candidate db */
    } finally {
      try {
        db.close()
      } catch {
        /* ignore */
      }
    }
  }
  return []
}

function parseJsonSafe(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>
  }
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function clipSummaryText(raw: string, max: number): string {
  const clean = raw.trim()
  if (!clean) return ''
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function extractDbMessagePayload(dataRaw: unknown): {
  text: string
  role?: string
  model?: string
  cost?: number
  tokensIn?: number
  tokensOut?: number
  error?: string
} {
  const data = parseJsonSafe(dataRaw)
  if (!data) {
    return { text: typeof dataRaw === 'string' ? clipSummaryText(dataRaw, 500) : '' }
  }
  const chunks: string[] = []
  const content = data.content
  if (typeof content === 'string') {
    chunks.push(content)
  } else if (Array.isArray(content)) {
    for (const part of content) {
      if (typeof part === 'string') {
        chunks.push(part)
      } else if (part && typeof part === 'object') {
        const rec = part as { type?: unknown; text?: unknown; content?: unknown }
        if (rec.type === 'text' && typeof rec.text === 'string') chunks.push(rec.text)
        else if (typeof rec.text === 'string' && !rec.type) chunks.push(rec.text)
        else if (typeof rec.content === 'string') chunks.push(rec.content)
      }
    }
  } else if (typeof data.text === 'string') {
    chunks.push(data.text)
  }

  let model: string | undefined
  if (typeof data.model === 'string' && data.model.trim()) {
    model = data.model.trim()
  } else if (data.model && typeof data.model === 'object') {
    const m = data.model as { providerID?: unknown; modelID?: unknown }
    if (typeof m.modelID === 'string' && m.modelID) {
      model =
        typeof m.providerID === 'string' && m.providerID
          ? `${m.providerID}/${m.modelID}`
          : m.modelID
    }
  }

  const tokens =
    data.tokens && typeof data.tokens === 'object'
      ? (data.tokens as { input?: unknown; output?: unknown })
      : undefined
  const errObj =
    data.error && typeof data.error === 'object' ? (data.error as { message?: unknown }) : undefined
  const error =
    typeof data.error === 'string'
      ? data.error
      : typeof errObj?.message === 'string'
        ? errObj.message
        : undefined

  return {
    text: clipSummaryText(chunks.join('\n'), 600),
    role: typeof data.role === 'string' ? data.role : undefined,
    model,
    cost: typeof data.cost === 'number' && Number.isFinite(data.cost) ? data.cost : undefined,
    tokensIn:
      typeof tokens?.input === 'number' && Number.isFinite(tokens.input) ? tokens.input : undefined,
    tokensOut:
      typeof tokens?.output === 'number' && Number.isFinite(tokens.output)
        ? tokens.output
        : undefined,
    error,
  }
}

function extractDbToolPart(
  dataRaw: unknown,
  fallbackName?: string,
): {
  name: string
  status?: string
  target?: string
  preview?: string
  linkedSessionId?: string
} {
  const data = parseJsonSafe(dataRaw)
  if (!data) {
    return { name: fallbackName || 'tool' }
  }
  const name =
    (typeof data.name === 'string' && data.name) ||
    (typeof data.tool === 'string' && data.tool) ||
    fallbackName ||
    'tool'
  const state = parseJsonSafe(data.state) ?? {}
  const input = parseJsonSafe(state.input) ?? parseJsonSafe(data.input) ?? {}
  const meta = parseJsonSafe(state.metadata) ?? parseJsonSafe(data.metadata) ?? {}

  const status =
    typeof state.status === 'string'
      ? state.status
      : data.executed === true
        ? 'completed'
        : undefined
  const rawTarget =
    (typeof state.title === 'string' && state.title) ||
    (typeof input.filePath === 'string' && input.filePath) ||
    (typeof input.path === 'string' && input.path) ||
    (typeof input.command === 'string' && input.command) ||
    (typeof input.pattern === 'string' && input.pattern) ||
    (typeof input.description === 'string' && input.description) ||
    ''
  const rawPreview =
    (typeof state.error === 'string' && state.error) ||
    (typeof state.output === 'string' && state.output) ||
    ''
  const linkedCandidate =
    (typeof meta.sessionId === 'string' && meta.sessionId) ||
    (typeof meta.sessionID === 'string' && meta.sessionID) ||
    (typeof state.sessionId === 'string' && state.sessionId) ||
    ''

  return {
    name,
    ...(status ? { status } : {}),
    ...(rawTarget ? { target: clipSummaryText(rawTarget, 96) } : {}),
    ...(rawPreview ? { preview: clipSummaryText(rawPreview, 180) } : {}),
    ...(linkedCandidate.startsWith('ses_') ? { linkedSessionId: linkedCandidate } : {}),
  }
}

async function readSessionSummaryFromDisk(
  rootDirectory: string,
  sessionId: string,
  agentHint?: string,
): Promise<GuiSessionSummary> {
  let openableSessionId: string | undefined = sessionId.startsWith('ses_') ? sessionId : undefined
  let title = sessionId
  let agent = agentHint?.trim().toLowerCase() || 'subagent'
  let model: string | undefined
  let status: string | undefined
  let cost: number | undefined
  let tokensIn: number | undefined
  let tokensOut: number | undefined
  let filesChanged: number | undefined
  let additions: number | undefined
  let deletions: number | undefined
  let promptPreview: string | undefined
  let outputPreview: string | undefined
  const tools: GuiSessionSummary['tools'] = []
  let mutatedFiles: string[] | undefined

  const dbPaths = resolveOpenCodeDbPaths()
  for (const dbPath of dbPaths) {
    const db = await openSqliteReadOnly(dbPath)
    if (!db) continue
    try {
      const tables = new Set(
        (
          db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session_v2', 'session', 'session_message', 'message', 'session_part', 'part')",
            )
            .all() as Array<{ name?: unknown }>
        ).map((r) => String(r.name)),
      )

      const getCols = (table: string) =>
        new Set(
          (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: unknown }>).map((c) =>
            String(c.name),
          ),
        )

      let targetSessionId = sessionId
      const partTable = tables.has('session_part')
        ? 'session_part'
        : tables.has('part')
          ? 'part'
          : null

      // If clicked item is a call_... ID, look up its tool part first to discover any linked child session.
      if (sessionId.startsWith('call_') && partTable) {
        const pCols = getCols(partTable)
        if (pCols.has('call_id') && pCols.has('data')) {
          const pSelect = [
            pCols.has('session_id') ? 'session_id' : 'NULL AS session_id',
            pCols.has('type') ? 'type' : "'' AS type",
            'data',
          ].join(', ')
          const partRow = db
            .prepare(`SELECT ${pSelect} FROM ${partTable} WHERE call_id = ? LIMIT 1`)
            .get(sessionId) as { session_id?: unknown; type?: unknown; data?: unknown } | undefined
          if (partRow) {
            const parsedTool = extractDbToolPart(partRow.data, String(partRow.type ?? 'tool'))
            tools.push({
              name: parsedTool.name,
              ...(parsedTool.status ? { status: parsedTool.status } : {}),
              ...(parsedTool.target ? { target: parsedTool.target } : {}),
              ...(parsedTool.preview ? { preview: parsedTool.preview } : {}),
            })
            if (parsedTool.target && title === sessionId) title = parsedTool.target
            if (parsedTool.preview && !outputPreview) outputPreview = parsedTool.preview
            if (parsedTool.status && !status) status = parsedTool.status
            if (parsedTool.linkedSessionId) {
              targetSessionId = parsedTool.linkedSessionId
              openableSessionId = parsedTool.linkedSessionId
            } else if (
              typeof partRow.session_id === 'string' &&
              partRow.session_id.startsWith('ses_')
            ) {
              openableSessionId = partRow.session_id
            }
          }
        }
      }

      // Look up the session metadata in session_v2 or session.
      for (const sTable of ['session_v2', 'session'] as const) {
        if (!tables.has(sTable)) continue
        const sCols = getCols(sTable)
        if (!sCols.has('id')) continue
        const sSelect = [
          'id',
          sCols.has('title') ? 'title' : "'' AS title",
          sCols.has('agent') ? 'agent' : 'NULL AS agent',
          sCols.has('model') ? 'model' : 'NULL AS model',
          sCols.has('cost') ? 'cost' : 'NULL AS cost',
          sCols.has('tokens_input') ? 'tokens_input' : 'NULL AS tokens_input',
          sCols.has('tokens_output') ? 'tokens_output' : 'NULL AS tokens_output',
          sCols.has('summary_files') ? 'summary_files' : 'NULL AS summary_files',
          sCols.has('summary_additions') ? 'summary_additions' : 'NULL AS summary_additions',
          sCols.has('summary_deletions') ? 'summary_deletions' : 'NULL AS summary_deletions',
          sCols.has('summary_diffs') ? 'summary_diffs' : 'NULL AS summary_diffs',
          sCols.has('idle_outcome') ? 'idle_outcome' : 'NULL AS idle_outcome',
          sCols.has('time_updated') ? 'time_updated' : '0 AS time_updated',
          sCols.has('time_archived') ? 'time_archived' : 'NULL AS time_archived',
        ].join(', ')
        const sRow = db
          .prepare(`SELECT ${sSelect} FROM ${sTable} WHERE id = ? LIMIT 1`)
          .get(targetSessionId) as Record<string, unknown> | undefined
        if (!sRow) continue

        openableSessionId = String(sRow.id)
        if (typeof sRow.title === 'string' && sRow.title.trim()) title = sRow.title.trim()
        if (typeof sRow.agent === 'string' && sRow.agent.trim()) {
          agent = sRow.agent.trim().toLowerCase()
        } else if (title !== sessionId) {
          const guessed = extractAgentFromSessionTitle(title)
          if (guessed !== 'subagent') agent = guessed
        }
        if (typeof sRow.model === 'string' && sRow.model.trim()) model = sRow.model.trim()
        if (typeof sRow.cost === 'number' && Number.isFinite(sRow.cost)) cost = sRow.cost
        if (typeof sRow.tokens_input === 'number' && Number.isFinite(sRow.tokens_input)) {
          tokensIn = sRow.tokens_input
        }
        if (typeof sRow.tokens_output === 'number' && Number.isFinite(sRow.tokens_output)) {
          tokensOut = sRow.tokens_output
        }
        if (typeof sRow.summary_files === 'number' && sRow.summary_files > 0) {
          filesChanged = sRow.summary_files
        }
        if (typeof sRow.summary_additions === 'number' && sRow.summary_additions > 0) {
          additions = sRow.summary_additions
        }
        if (typeof sRow.summary_deletions === 'number' && sRow.summary_deletions > 0) {
          deletions = sRow.summary_deletions
        }
        if (typeof sRow.summary_diffs === 'string' && sRow.summary_diffs.trim()) {
          try {
            const diffs = JSON.parse(sRow.summary_diffs) as unknown
            if (Array.isArray(diffs)) {
              const files = diffs
                .map((d) =>
                  d && typeof d === 'object'
                    ? String(
                        (d as { file?: unknown; path?: unknown }).file ??
                          (d as { path?: unknown }).path ??
                          '',
                      )
                    : '',
                )
                .filter(Boolean)
              if (files.length > 0) mutatedFiles = files.slice(0, 20)
            }
          } catch {
            /* ignore malformed diffs JSON */
          }
        }
        const updated = Number(sRow.time_updated ?? 0)
        const archived = sRow.time_archived !== null && sRow.time_archived !== undefined
        const recent = !archived && Number.isFinite(updated) && Date.now() - updated < 30_000
        const outcome = typeof sRow.idle_outcome === 'string' ? sRow.idle_outcome.trim() : undefined
        status = recent
          ? 'running'
          : outcome && /error|fail/i.test(outcome)
            ? 'error'
            : outcome || 'completed'
        break
      }

      // Query messages (session_message or message) for prompt & latest assistant output.
      const msgTable = tables.has('session_message')
        ? 'session_message'
        : tables.has('message')
          ? 'message'
          : null
      if (msgTable && targetSessionId.startsWith('ses_')) {
        const mCols = getCols(msgTable)
        if (mCols.has('session_id') && mCols.has('data')) {
          const mOrder = mCols.has('seq')
            ? 'ORDER BY seq ASC'
            : mCols.has('time_created')
              ? 'ORDER BY time_created ASC'
              : 'ORDER BY rowid ASC'
          const mSelect = [mCols.has('type') ? 'type' : "'' AS type", 'data'].join(', ')
          const msgRows = db
            .prepare(`SELECT ${mSelect} FROM ${msgTable} WHERE session_id = ? ${mOrder} LIMIT 60`)
            .all(targetSessionId) as Array<{ type?: unknown; data?: unknown }>
          for (const mr of msgRows) {
            const parsed = extractDbMessagePayload(mr.data)
            const mType = (typeof mr.type === 'string' && mr.type) || parsed.role || ''
            if (mType === 'user' && !promptPreview && parsed.text) {
              promptPreview = clipSummaryText(parsed.text, 400)
            } else if (mType === 'assistant') {
              if (parsed.text) outputPreview = parsed.text
              else if (parsed.error && !outputPreview) outputPreview = `Error: ${parsed.error}`
              if (!model && parsed.model) model = parsed.model
              if (cost === undefined && parsed.cost !== undefined) cost = parsed.cost
              if (tokensIn === undefined && parsed.tokensIn !== undefined)
                tokensIn = parsed.tokensIn
              if (tokensOut === undefined && parsed.tokensOut !== undefined) {
                tokensOut = parsed.tokensOut
              }
            }
          }
        }
      }

      // Query tool parts (session_part or part).
      if (partTable && targetSessionId.startsWith('ses_')) {
        const pCols = getCols(partTable)
        if (pCols.has('session_id') && pCols.has('data')) {
          const pOrder = pCols.has('time_created')
            ? 'ORDER BY time_created DESC'
            : pCols.has('ordinal')
              ? 'ORDER BY ordinal DESC'
              : 'ORDER BY rowid DESC'
          const pTypeFilter = pCols.has('type') ? "AND type = 'tool'" : ''
          const pSelect = [pCols.has('type') ? 'type' : "'tool' AS type", 'data'].join(', ')
          const pRows = db
            .prepare(
              `SELECT ${pSelect} FROM ${partTable} WHERE session_id = ? ${pTypeFilter} ${pOrder} LIMIT 16`,
            )
            .all(targetSessionId) as Array<{ type?: unknown; data?: unknown }>
          for (const pr of pRows.reverse()) {
            const parsed = extractDbToolPart(pr.data, String(pr.type ?? 'tool'))
            if (!pCols.has('type')) {
              const raw = parseJsonSafe(pr.data)
              if (raw && raw.type !== 'tool') continue
            }
            tools.push({
              name: parsed.name,
              ...(parsed.status ? { status: parsed.status } : {}),
              ...(parsed.target ? { target: parsed.target } : {}),
              ...(parsed.preview ? { preview: parsed.preview } : {}),
            })
          }
        }
      }

      if (openableSessionId || tools.length > 0 || outputPreview || promptPreview) {
        break
      }
    } catch {
      /* try next candidate db */
    } finally {
      try {
        db.close()
      } catch {
        /* ignore */
      }
    }
  }

  // Merge local disk context from cockpit-events.ndjson, step-ledger.json, and board/messages.ndjson.
  const allEvents = readNdjsonLines<CockpitEvent>(
    join(rootDirectory, '.pantheon', 'telemetry', 'cockpit-events.ndjson'),
    150,
  )
  const matchedEvents = allEvents
    .filter((ev) => {
      const evAgent = ev.agent?.trim().toLowerCase()
      return (
        ev.stepKey === sessionId ||
        ev.threadId === sessionId ||
        (agent !== 'subagent' && evAgent === agent)
      )
    })
    .slice(-8)
    .reverse()
    .map((ev) => ({
      kind: ev.kind ?? ev.type ?? 'event',
      detail: clipSummaryText(ev.detail ?? ev.stepKey ?? ev.status ?? '', 200),
      ts: typeof ev.timestamp === 'number' ? ev.timestamp : 0,
    }))

  const ledgerPath = join(rootDirectory, '.pantheon', 'ledger', 'step-ledger.json')
  if (existsSync(ledgerPath)) {
    try {
      // The on-disk store is `Record<string, StepLedgerEntry>` keyed by
      // stepKey (see step-ledger.ts StepLedgerStore), not an array: iterate
      // its values (and keys) instead of calling Array methods on it.
      const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8')) as {
        steps?: Record<
          string,
          {
            stepKey?: string
            agent?: string
            state?: string
            objective?: string
            mutatedFiles?: unknown[]
            receiptId?: string
            blockReason?: string
          }
        >
      }
      const step = Object.entries(ledger.steps ?? {}).find(
        ([stepKey, s]) =>
          stepKey === sessionId ||
          s.stepKey === sessionId ||
          (agent !== 'subagent' && s.agent?.trim().toLowerCase() === agent),
      )?.[1]
      if (step) {
        if (!promptPreview && typeof step.objective === 'string' && step.objective.trim()) {
          promptPreview = clipSummaryText(step.objective, 400)
        }
        if (!status && typeof step.state === 'string') status = step.state
        if (!outputPreview && typeof step.blockReason === 'string' && step.blockReason.trim()) {
          outputPreview = `Blocked: ${step.blockReason.trim()}`
        }
        if (!mutatedFiles && Array.isArray(step.mutatedFiles)) {
          const files = step.mutatedFiles.filter((f): f is string => typeof f === 'string')
          if (files.length > 0) mutatedFiles = files.slice(0, 20)
        }
      }
    } catch {
      /* ignore corrupt step-ledger.json */
    }
  }

  const allMessages = readNdjsonLines<BoardMsg>(
    join(rootDirectory, '.pantheon', 'board', 'messages.ndjson'),
    100,
  )
  const matchedMessages = allMessages
    .filter((m) => {
      if (m.body.includes(sessionId)) return true
      if (agent === 'subagent') return false
      const from = m.from.trim().replace(/^@+/, '').toLowerCase()
      const mentions = m.mentions.map((x) => x.trim().replace(/^@+/, '').toLowerCase())
      return from === agent || mentions.includes(agent)
    })
    .slice(-6)
    .reverse()
    .map((m) => ({
      seq: m.seq,
      from: m.from,
      body: clipSummaryText(m.body, 200),
    }))

  return {
    id: sessionId,
    ...(openableSessionId ? { openableSessionId } : {}),
    title,
    agent,
    ...(model ? { model } : {}),
    ...(status ? { status } : {}),
    ...(cost !== undefined ? { cost } : {}),
    ...(tokensIn !== undefined ? { tokensIn } : {}),
    ...(tokensOut !== undefined ? { tokensOut } : {}),
    ...(filesChanged !== undefined ? { filesChanged } : {}),
    ...(additions !== undefined ? { additions } : {}),
    ...(deletions !== undefined ? { deletions } : {}),
    ...(promptPreview ? { promptPreview } : {}),
    ...(outputPreview ? { outputPreview } : {}),
    tools: tools.slice(-12),
    ...(mutatedFiles ? { mutatedFiles } : {}),
    events: matchedEvents,
    messages: matchedMessages,
  }
}

function atomicWriteFile(filePath: string, content: string, mode?: number): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmpPath, content, mode !== undefined ? { encoding: 'utf8', mode } : 'utf8')
  renameSync(tmpPath, filePath)
}

function xdgConfigRoot(): string {
  return process.env.XDG_CONFIG_HOME ?? join(process.env.HOME ?? homedir(), '.config')
}

function globalOverridesPath(): string {
  return join(xdgConfigRoot(), 'opencode', 'pantheon-overrides.json')
}

function projectOverridesPath(workspaceDir: string): string {
  return join(workspaceDir, '.pantheon', 'overrides.json')
}

function readOneOverrides(filePath: string): { value: EffectiveOverrides; corrupt: boolean } {
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { value: {}, corrupt: true }
    }
    return { value: parsed as EffectiveOverrides, corrupt: false }
  } catch (error) {
    return { value: {}, corrupt: (error as NodeJS.ErrnoException)?.code !== 'ENOENT' }
  }
}

function readOverridesLoad(workspaceDir: string): OverridesLoad {
  const globalRead = readOneOverrides(globalOverridesPath())
  const projectRead = readOneOverrides(projectOverridesPath(workspaceDir))
  return {
    global: globalRead.value,
    project: projectRead.value,
    corruptGlobal: globalRead.corrupt,
  }
}

function userOpenCodeConfigPath(): string {
  return join(xdgConfigRoot(), 'opencode', 'opencode.json')
}

function readGoalLoopPrefs(): GoalLoopPrefs {
  const fallback = { ...DEFAULT_GOAL_LOOP_PREFS }
  try {
    const parsed = JSON.parse(readFileSync(userOpenCodeConfigPath(), 'utf8')) as {
      options?: { goal_loop?: Partial<GoalLoopPrefs> }
    }
    const raw = parsed?.options?.goal_loop
    if (raw && typeof raw === 'object') {
      return {
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : fallback.enabled,
        cooldownMs:
          typeof raw.cooldownMs === 'number' && raw.cooldownMs >= 1000
            ? Math.floor(raw.cooldownMs)
            : fallback.cooldownMs,
        maxContinuations:
          typeof raw.maxContinuations === 'number' && raw.maxContinuations >= 1
            ? Math.min(200, Math.floor(raw.maxContinuations))
            : fallback.maxContinuations,
      }
    }
  } catch {
    /* fail-open */
  }
  return fallback
}

function writeUserOption(key: string, value: unknown): void {
  const filePath = userOpenCodeConfigPath()
  let doc: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) doc = parsed
  } catch {
    /* fresh object */
  }
  const options =
    typeof doc.options === 'object' && doc.options !== null && !Array.isArray(doc.options)
      ? { ...(doc.options as Record<string, unknown>) }
      : {}
  options[key] = value
  doc.options = options
  atomicWriteFile(filePath, `${JSON.stringify(doc, null, 2)}\n`)
}

function decisionRouterPath(): string {
  return join(xdgConfigRoot(), 'pantheon', 'decision-router.json')
}

function readDecisionBudgets(): DecisionBudgets {
  const fallback = { ...DEFAULT_DECISION_BUDGETS }
  try {
    const parsed = JSON.parse(readFileSync(decisionRouterPath(), 'utf8')) as {
      budget?: Partial<DecisionBudgets>
    }
    const raw = parsed?.budget
    if (raw && typeof raw === 'object') {
      return {
        monthlyUsd:
          typeof raw.monthlyUsd === 'number' && raw.monthlyUsd > 0
            ? raw.monthlyUsd
            : fallback.monthlyUsd,
        perDecisionUsd:
          typeof raw.perDecisionUsd === 'number' && raw.perDecisionUsd > 0
            ? raw.perDecisionUsd
            : fallback.perDecisionUsd,
      }
    }
  } catch {
    /* fail-open */
  }
  return fallback
}

function writeDecisionBudget(budgets: DecisionBudgets): void {
  const filePath = decisionRouterPath()
  let doc: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) doc = parsed
  } catch {
    throw new Error('decision-router.json unreadable — repair via `decision-router setup-model`')
  }
  doc.budget = { ...budgets }
  atomicWriteFile(filePath, `${JSON.stringify(doc, null, 2)}\n`, 0o600)
}

function readAuthProviders(): Set<string> {
  const names = new Set<string>()
  try {
    const xdgData =
      process.env.XDG_DATA_HOME ?? join(process.env.HOME ?? homedir(), '.local', 'share')
    const parsed = JSON.parse(
      readFileSync(join(xdgData, 'opencode', 'auth.json'), 'utf8'),
    ) as Record<string, unknown>
    for (const key of Object.keys(parsed)) names.add(key)
  } catch {
    /* ignore */
  }
  return names
}

function readConfigProviders(): Set<string> {
  const names = new Set<string>()
  try {
    const parsed = JSON.parse(readFileSync(userOpenCodeConfigPath(), 'utf8')) as {
      providers?: Record<string, unknown>
    }
    for (const key of Object.keys(parsed?.providers ?? {})) names.add(key)
  } catch {
    /* ignore */
  }
  return names
}

function guiTuiPrefsPath(): string {
  return join(xdgConfigRoot(), 'opencode', '.pantheon', 'tui-prefs.json')
}

function readTuiPrefsFromDisk(): TuiPrefs {
  try {
    const parsed = JSON.parse(readFileSync(guiTuiPrefsPath(), 'utf8')) as unknown
    return normalizeTuiPrefs(parsed)
  } catch {
    return DEFAULT_TUI_PREFS
  }
}

function writeTuiPrefsToDisk(prefs: TuiPrefs): void {
  atomicWriteFile(guiTuiPrefsPath(), `${JSON.stringify(prefs, null, 2)}\n`)
}

function readAgentModelsFromDisk(workspaceDir: string): AgentModelOverrideItem[] {
  const candidates = [
    join(workspaceDir, '.pantheon', 'active-preset.json'),
    globalActivePresetPath(),
  ]
  const agentsMap: Record<
    string,
    { model?: unknown; variant?: unknown; reasoning_effort?: unknown }
  > = {}
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    try {
      const raw = JSON.parse(readFileSync(candidate, 'utf8')) as {
        overrides?: {
          agents?: Record<
            string,
            { model?: unknown; variant?: unknown; reasoning_effort?: unknown }
          >
        }
      }
      const agents = raw?.overrides?.agents
      if (agents && typeof agents === 'object' && !Array.isArray(agents)) {
        for (const [k, v] of Object.entries(agents)) {
          if (!agentsMap[k] && v && typeof v === 'object') agentsMap[k] = v
        }
      }
    } catch {
      /* ignore */
    }
  }
  return KNOWN_AGENTS.map((agent) => {
    const entry = agentsMap[agent]
    const model = typeof entry?.model === 'string' ? entry.model : ''
    const rawVariant =
      typeof entry?.variant === 'string'
        ? entry.variant
        : typeof entry?.reasoning_effort === 'string'
          ? entry.reasoning_effort
          : 'default'
    return { agent, model, variant: rawVariant }
  })
}

function writeAgentModelToDisk(
  workspaceDir: string,
  agent: string,
  model: string,
  variant: string,
): void {
  if (!KNOWN_AGENTS.includes(agent as (typeof KNOWN_AGENTS)[number])) {
    throw new Error(`Unknown canonical agent "${agent}"`)
  }
  const targetPath = join(workspaceDir, '.pantheon', 'active-preset.json')
  let doc: Record<string, unknown> = { version: 1, preset: PRESET_NONE, source: 'gui-settings' }
  if (existsSync(targetPath)) {
    try {
      const parsed = JSON.parse(readFileSync(targetPath, 'utf8')) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        doc = parsed as Record<string, unknown>
      }
    } catch {
      /* keep default */
    }
  }
  const overrides =
    doc.overrides && typeof doc.overrides === 'object' && !Array.isArray(doc.overrides)
      ? { ...(doc.overrides as Record<string, unknown>) }
      : {}
  const agents =
    overrides.agents && typeof overrides.agents === 'object' && !Array.isArray(overrides.agents)
      ? { ...(overrides.agents as Record<string, unknown>) }
      : {}

  const trimmedModel = model.trim()
  if (!trimmedModel) {
    delete agents[agent]
  } else {
    const entry: Record<string, unknown> = { model: trimmedModel }
    if (variant === 'low' || variant === 'medium' || variant === 'high') {
      entry.variant = variant
    }
    agents[agent] = entry
  }
  overrides.agents = agents
  doc.overrides = overrides
  doc.updated_at = new Date().toISOString()
  atomicWriteFile(targetPath, `${JSON.stringify(doc, null, 2)}\n`)
}

function updateCheckStatePath(): string {
  const stateDir =
    process.env.XDG_STATE_HOME ?? join(process.env.HOME ?? homedir(), '.local', 'state')
  return join(stateDir, 'pantheon', 'update-check.json')
}

function readUpdateCheckState(): UpdateCheckState {
  try {
    return JSON.parse(readFileSync(updateCheckStatePath(), 'utf8')) as UpdateCheckState
  } catch {
    return {}
  }
}

function persistUpdateCheckState(previous: UpdateCheckState, latest: string | null): void {
  try {
    const next = withKnownLatest(
      nextCheckState(previous, latest ? { version: latest, message: '' } : null, Date.now()),
      latest,
    )
    atomicWriteFile(updateCheckStatePath(), `${JSON.stringify(next, null, 2)}\n`)
  } catch {
    /* non-fatal */
  }
}

let guiGoalLoopRestartPending = false
let guiSelectedUpdateChannel: UpdateChannel | null = null
let guiCachedLegacyAudit: LegacyAuditSummary | null = null
let guiCachedChangelog: ChangelogHighlightItem[] | null = null

async function readSnapshotFromDisk(directory: string): Promise<GuiSnapshot> {
  const explicitDirectory = normalizeWindowsDriveRoot(directory)
  const root = explicitDirectory || process.cwd()
  const workspaceMissing = !explicitDirectory || !existsSync(root)
  const runningVersion = resolveRunningVersion()
  const messages = readNdjsonLines<BoardMsg>(
    join(root, '.pantheon', 'board', 'messages.ndjson'),
    80,
  )
  const events = readNdjsonLines<CockpitEvent>(
    join(root, '.pantheon', 'telemetry', 'cockpit-events.ndjson'),
    100,
  )

  const activeJobs: GuiSnapshot['activeJobs'] = []
  const seenJobIds = new Set<string>()
  const statePath = join(root, '.pantheon', 'board', 'state.json')
  if (existsSync(statePath)) {
    try {
      const state = JSON.parse(readFileSync(statePath, 'utf8')) as unknown
      if (Array.isArray(state)) {
        for (const job of state) {
          if (!job || typeof job !== 'object') continue
          const rec = job as {
            taskID?: unknown
            id?: unknown
            agent?: unknown
            state?: unknown
            status?: unknown
            cost?: unknown
          }
          const id =
            typeof rec.taskID === 'string' ? rec.taskID : typeof rec.id === 'string' ? rec.id : ''
          if (!id || seenJobIds.has(id)) continue
          seenJobIds.add(id)
          activeJobs.push({
            id,
            agent: typeof rec.agent === 'string' && rec.agent ? rec.agent : 'specialist',
            status:
              typeof rec.state === 'string'
                ? rec.state
                : typeof rec.status === 'string'
                  ? rec.status
                  : 'unknown',
            cost: typeof rec.cost === 'number' ? rec.cost : 0,
          })
        }
      } else if (state && typeof state === 'object') {
        const legacy = (
          state as {
            jobs?: Record<string, { id?: string; agent?: string; status?: string; cost?: number }>
          }
        ).jobs
        if (legacy && typeof legacy === 'object') {
          for (const [id, job] of Object.entries(legacy)) {
            if (seenJobIds.has(id)) continue
            seenJobIds.add(id)
            activeJobs.push({
              id,
              agent: job.agent ?? 'specialist',
              status: job.status ?? 'unknown',
              cost: typeof job.cost === 'number' ? job.cost : 0,
            })
          }
        }
      }
    } catch {
      /* ignore corrupt state.json */
    }
  }

  const signalsDir = join(root, '.pantheon', 'deepwork', 'board-signals')
  if (existsSync(signalsDir)) {
    try {
      for (const file of readdirSync(signalsDir)) {
        if (!file.endsWith('.signal.json')) continue
        try {
          const sig = JSON.parse(readFileSync(join(signalsDir, file), 'utf8')) as {
            jobId?: string
            agent?: string
            status?: string
            cost?: number
          }
          const id = sig.jobId ?? file.replace('.signal.json', '')
          if (seenJobIds.has(id)) continue
          seenJobIds.add(id)
          activeJobs.push({
            id,
            agent: sig.agent ?? 'specialist',
            status: sig.status ?? 'completed',
            cost: typeof sig.cost === 'number' ? sig.cost : 0,
          })
        } catch {
          /* ignore malformed signal */
        }
      }
    } catch {
      /* ignore */
    }
  }

  const childSessions = await readOpenCodeChildSessions(root)
  for (const child of childSessions) {
    if (seenJobIds.has(child.id)) continue
    seenJobIds.add(child.id)
    activeJobs.push(child)
  }

  const eventJobIndex = new Map<string, number>()
  for (const ev of events) {
    const kind = ev.kind ?? ev.type ?? ''
    if (kind !== 'subagent:start' && kind !== 'subagent:stop' && kind !== 'ephemeral:worker') {
      continue
    }
    const agent = typeof ev.agent === 'string' && ev.agent ? ev.agent : 'subagent'
    const key = ev.stepKey || ev.threadId || `${agent}:${ev.timestamp}`
    if (seenJobIds.has(key)) continue
    const status =
      kind === 'subagent:start' ? 'running' : ev.severity === 'error' ? 'error' : 'completed'
    const existingIdx = eventJobIndex.get(key)
    const evTitle = (ev.detail || ev.stepKey || '').trim().slice(0, 100) || undefined
    const evUpdated =
      typeof ev.timestamp === 'number' && Number.isFinite(ev.timestamp) && ev.timestamp > 0
        ? ev.timestamp
        : undefined
    if (existingIdx !== undefined) {
      const existing = activeJobs[existingIdx]
      if (existing) {
        existing.status = status
        if (evUpdated) existing.updatedAt = evUpdated
      }
    } else {
      eventJobIndex.set(key, activeJobs.length)
      activeJobs.push({
        id: key,
        agent,
        status,
        cost: 0,
        ...(evTitle ? { title: evTitle } : {}),
        ...(evUpdated ? { updatedAt: evUpdated } : {}),
      })
    }
  }

  const load = readOverridesLoad(root)
  const merged = mergedOverrides(load)
  const overridesCount = Object.keys(merged).length
  const behaviorsGlobal: BehaviorSettingItem[] = SETTINGS_BEHAVIORS.map((b) => ({
    id: b.id,
    title: b.title,
    description: b.description,
    kind: b.kind,
    enabled: !isBehaviorDisabled(load.global, b.id),
    projectOverride: load.project[b.id] !== undefined,
  }))
  const behaviorsProject: BehaviorSettingItem[] = SETTINGS_BEHAVIORS.map((b) => ({
    id: b.id,
    title: b.title,
    description: b.description,
    kind: b.kind,
    enabled: !isBehaviorDisabled(merged, b.id),
    projectOverride: load.project[b.id] !== undefined,
  }))

  let gateMode = 'shadow'
  let cockpitAutoOpen = false
  let cockpitShowTodo = true
  const settingsPath = join(root, '.pantheon', 'cockpit-settings.json')
  if (existsSync(settingsPath)) {
    try {
      const cfg = JSON.parse(readFileSync(settingsPath, 'utf8')) as Record<string, unknown>
      if (typeof cfg.gateMode === 'string' && cfg.gateMode) gateMode = cfg.gateMode
      if (typeof cfg.autoOpen === 'boolean') cockpitAutoOpen = cfg.autoOpen
      if (typeof cfg.showTodo === 'boolean') cockpitShowTodo = cfg.showTodo
    } catch {
      /* ignore */
    }
  }

  const globalPreset = readActivePresetMarker(globalActivePresetPath())
  const projectPreset = readActivePresetMarker(join(root, '.pantheon', 'active-preset.json'))
  const activePreset = globalPreset?.name ?? PRESET_NONE
  const presetProjectOverride = projectPreset?.name ?? null
  const visionModel = readConfiguredVisionModel(root)
  const agentModels = readAgentModelsFromDisk(root)

  const decisionRead = readDecisionRouterConfig()
  const dec = decisionRead.config
  const decisionTarget = dec.selection.provider
    ? `${dec.selection.provider}/${dec.selection.model ?? ''}`
    : (DECISION_TARGET_CYCLE[0] ?? 'openai-decisions/gpt-6-luna')
  const authProviders = readAuthProviders()
  const configProviders = readConfigProviders()
  const credentials: CredentialStatusItem[] = DECISION_KNOWN_PROVIDERS.map((provider) => {
    const status = credentialStatus(provider, process.env, authProviders, configProviders)
    const cred = DECISION_PROVIDER_CREDENTIALS[provider] ?? { note: '' }
    return {
      provider,
      status: status === 'missing' ? 'MISSING' : status,
      note: cred.note,
    }
  })

  const goalLoop = readGoalLoopPrefs()
  const budgets = readDecisionBudgets()
  const j1Mode = j1ModeFromEnv(process.env)
  const j1Threshold = j1ThresholdFromEnv(process.env)
  const j1DisabledByOverride = isBehaviorDisabled(merged, 'gate-j1-risk-gate')
  const tuiPrefs = readTuiPrefsFromDisk()

  const updateState = readUpdateCheckState()
  const updateChannel = guiSelectedUpdateChannel ?? updateChannelFor(runningVersion)

  if (guiCachedLegacyAudit === null) {
    try {
      guiCachedLegacyAudit = scanLegacyArtifacts({
        workspaceDir: root,
        runningVersion,
      }).summary
    } catch {
      guiCachedLegacyAudit = null
    }
  }

  if (guiCachedChangelog === null) {
    try {
      const md = await readChangelogForBundle(
        typeof import.meta !== 'undefined' && import.meta.url ? import.meta.url : root,
      )
      if (md) {
        const hl = extractHighlights(md, runningVersion)
        if (hl.found) {
          const items: ChangelogHighlightItem[] = []
          for (const group of hl.groups) {
            for (const item of group.items) {
              const colon = item.indexOf(': ')
              const emdash = item.indexOf('—')
              const sep = colon !== -1 ? colon : emdash
              // No pre-slice (F2): render owns the single CSS ellipsis clamp.
              const title = sep !== -1 ? item.slice(0, sep).trim() : item
              const detail = sep !== -1 ? item.slice(sep + (colon !== -1 ? 2 : 1)).trim() : item
              items.push({ title, detail, group: group.heading ?? undefined })
            }
          }
          guiCachedChangelog = items
        } else {
          guiCachedChangelog = []
        }
      } else {
        guiCachedChangelog = []
      }
    } catch {
      guiCachedChangelog = []
    }
  }

  const installHealth = classifyInstallVersion(runningVersion)
  const overridesHealth = classifyOverridesHealth(load)
  const decisionHealth = classifyDecisionConfigHealth()
  const doctor: DoctorHealthSnapshot = {
    installVersion: installHealth.installed ?? 'unknown',
    installStatus: installHealth.status,
    nodeVersion: process.versions.node,
    nodeSupported: isSupportedNodeFloor(process.versions.node),
    overridesStatus: overridesHealth.status,
    overridesUnknownCount: overridesHealth.unknownIds.length,
    decisionStatus: decisionHealth.status,
  }

  const aboutTab = buildAboutTab(runningVersion, {
    nodeVersion: process.versions.node,
    platform: process.platform,
    preset: projectPreset?.name ?? globalPreset?.name ?? null,
    decisionEnabled: dec.enabled,
    j1Mode,
    languagePref: resolveLanguage(tuiPrefs.layout?.language),
    workspaceDir: root,
  })
  const toolsGroup = aboutTab.groups.find((g) =>
    g.rows.some((r) => r.id.startsWith('about.tools.')),
  )
  const aboutToolGroups = (toolsGroup?.rows ?? []).map((r) => ({
    name: r.name,
    value: r.value,
    note: r.note ?? '',
  }))
  // The header carries the count the state module computed from the inventory.
  const aboutToolsTitle = toolsGroup?.title ?? ''
  // F6 commands & automation group (workflows/aliases/autosuggest/A2A/SWE),
  // identified by its stable row id — GUI render mirrors it read-only.
  const commandsGroup = aboutTab.groups.find((g) => g.rows.some((r) => r.id === 'about.commands'))
  const aboutCommandGroups: GuiSettingsGroupMirror[] = commandsGroup
    ? [
        {
          title: commandsGroup.title ?? '',
          rows: commandsGroup.rows.map((r) => ({
            id: r.id,
            name: r.name,
            value: r.value,
            note: r.note ?? '',
          })),
        },
      ]
    : []

  const mainIsPt = resolveLanguage(tuiPrefs.layout?.language) === 'pt-BR'

  // Same scanner as the TUI (deepwork plans, reports, ADRs, worktree-aware).
  let artifacts: GuiArtifactMeta[] = []
  try {
    const now = Date.now()
    artifacts = scanPantheonArtifacts(root)
      .slice(0, 60)
      .map((a) => ({
        id: a.id,
        kind: a.kind,
        title: a.title,
        relPath: a.relPath,
        path: a.path,
        lineCount: a.lineCount,
        bytes: a.bytes,
        ...(a.tasksTotal !== undefined
          ? { tasksDone: a.tasksDone ?? 0, tasksTotal: a.tasksTotal }
          : {}),
        age: formatArtifactAge(a.modifiedMs, now, mainIsPt),
      }))
  } catch {
    artifacts = []
  }
  const artifactsCount = artifacts.length

  let attention: GuiAttentionItem[] = []
  let steps: GuiStepItem[] = []
  let stepsCorrupt = false
  let gateSummary = ''
  // F3/F5 additive cockpit projections (read-only mirrors; empty defaults
  // keep the Flightdeck sections honest when the snapshot build fails).
  let deepwork: GuiDeepworkMirror = {
    state: 'empty',
    totalPlans: 0,
    corruptCount: 0,
    overflowCount: 0,
    plans: [],
  }
  let waterfall: GuiWaterfallMirror = {
    state: 'empty',
    corruptLines: 0,
    scannedLines: 0,
    spans: [],
  }
  let audit: GuiAuditMirror = {
    approvalsSummary: {
      pendingCount: 0,
      corrupt: false,
      state: 'empty',
      totalCheckpoints: 0,
      overflowCount: 0,
      corruptEntries: 0,
    },
    pending: [],
    history: [],
    decisionsTotal: 0,
    decisionsInvalidHash: 0,
    decisionsRecent: [],
    counselTotal: 0,
    counselRecent: [],
    verdictsRecent: [],
    designEvidence: { state: 'empty', recordedRuns: 0 },
  }
  let surfaces: GuiSnapshot['surfaces'] = []
  let outcomeThreads: GuiSnapshot['outcomeThreads'] = {
    totalMessages: 0,
    headSeq: 0,
    groups: [],
  }
  try {
    const cockpit = buildCockpitSnapshot({
      workspaceDir: root,
      children: [],
      isPt: mainIsPt,
    })
    attention = cockpit.attention.slice(0, 8).map((i) => ({
      category: i.category,
      title: i.title,
      detail: i.detail.slice(0, 160),
      agent: i.agent,
      ...(i.seq !== undefined ? { seq: i.seq } : {}),
    }))
    steps = cockpit.flightdeck.steps.slice(0, 10).map((st) => ({
      stepKey: st.stepKey,
      state: st.state,
      agent: st.agent,
      objective: st.objective.slice(0, 120),
      mutatedCount: st.mutatedCount,
      ...(st.receiptId ? { receiptId: st.receiptId } : {}),
      ...(st.bestOfN ? { bestOfN: { ...st.bestOfN } } : {}),
    }))
    stepsCorrupt = cockpit.flightdeck.stepsCorrupt
    gateSummary = cockpit.flightdeck.gateSummary
    if (cockpit.deepwork) {
      deepwork = {
        state: cockpit.deepwork.state,
        totalPlans: cockpit.deepwork.totalPlans,
        corruptCount: cockpit.deepwork.corruptCount,
        overflowCount: cockpit.deepwork.overflowCount,
        plans: cockpit.deepwork.plans.slice(0, 20).map((plan) => ({
          slug: plan.slug,
          title: plan.title,
          state: plan.state,
          tasksDone: plan.tasksDone,
          tasksTotal: plan.tasksTotal,
          tasksBlocked: plan.tasksBlocked,
          tasksTruncated: plan.tasksTruncated,
          tasks: plan.tasks.slice(0, 8).map((task) => ({
            id: task.id,
            state: task.state,
            title: task.title,
          })),
          pendingDecisionCount: plan.pendingDecisionCount,
          pendingDecisions: plan.pendingDecisions.slice(0, 5).map((dec) => ({
            id: dec.id,
            question: dec.question,
          })),
          doneWhenCount: plan.doneWhenCount,
          updatedAt: plan.updatedAt,
          journalTail: plan.journalTail.slice(-3).map((ev) => ({
            type: ev.type,
            timestamp: ev.timestamp,
            ...(ev.taskId ? { taskId: ev.taskId } : {}),
          })),
          ...(plan.error ? { error: plan.error } : {}),
        })),
      }
    }
    if (cockpit.flightdeck.waterfall) {
      const wf = cockpit.flightdeck.waterfall
      waterfall = {
        state: wf.state,
        corruptLines: wf.corruptLines,
        scannedLines: wf.scannedLines,
        spans: wf.spans.slice(-8).map((span) => ({
          operationName: span.operationName,
          traceId: span.traceId,
          spanId: span.spanId,
          ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
          durationMs: span.durationMs,
          status: span.status,
        })),
      }
    }
    if (cockpit.audit) {
      const checkpoints = cockpit.audit.approvals.checkpoints
      const toApprovalRow = (cp: (typeof checkpoints)[number]) => ({
        id: cp.id,
        status: cp.status,
        ...(cp.tool ? { tool: cp.tool } : {}),
        ...(cp.stepKey ? { stepKey: cp.stepKey } : {}),
      })
      audit = {
        approvalsSummary: { ...cockpit.audit.approvalsSummary },
        ...(cockpit.audit.approvals.error ? { approvalsError: cockpit.audit.approvals.error } : {}),
        pending: checkpoints
          .filter((cp) => cp.status === 'pending')
          .slice(0, 5)
          .map((cp) => ({
            ...toApprovalRow(cp),
            ...(cp.expiresInMs !== undefined ? { expiresInMs: cp.expiresInMs } : {}),
          })),
        history: checkpoints
          .filter((cp) => cp.status !== 'pending')
          .slice(0, 5)
          .map((cp) => ({
            ...toApprovalRow(cp),
            ...(cp.approver ? { approver: cp.approver } : {}),
            ...(cp.reason ? { reason: cp.reason } : {}),
          })),
        decisionsTotal: cockpit.audit.decisions.totalDecisions,
        decisionsInvalidHash: cockpit.audit.decisions.invalidHashCount,
        decisionsRecent: cockpit.audit.decisionsRecent.map((d) => ({
          decision: d.decision,
          effect: d.effect,
          policyVersion: d.policyVersion,
          sessionID: d.sessionID,
          hashValid: d.hashValid,
        })),
        counselTotal: cockpit.audit.counselTotal ?? 0,
        counselRecent: (cockpit.audit.counselRecent ?? []).map((c) => ({
          decision: c.decision,
          tierLabel: c.tierLabel,
          policyVersion: c.policyVersion,
          sessionID: c.sessionID,
          verdict: c.verdict,
          hashValid: c.hashValid,
          ts: c.ts,
        })),
        verdictsRecent: cockpit.audit.verdictsRecent.map((v) => ({
          verdict: v.verdict,
          summary: v.summary,
          agent: v.agent,
          severity: v.severity,
          ...(v.lensBreakdown
            ? {
                lensBreakdown: v.lensBreakdown.map((lens) => ({
                  lens: lens.lens,
                  count: lens.count,
                  ruleIds: [...lens.ruleIds],
                })),
              }
            : {}),
        })),
        designEvidence: { ...cockpit.audit.designEvidence },
        ...(cockpit.audit.teamwork
          ? { teamwork: { boardMessageCount: cockpit.audit.teamwork.boardMessageCount } }
          : {}),
      }
    }
    surfaces = cockpit.overview.surfaces.map((s) => ({ label: s.label, status: s.status }))
    outcomeThreads = {
      totalMessages: cockpit.threads.totalMessages,
      headSeq: cockpit.threads.headSeq,
      groups: cockpit.threads.groups.slice(0, 6).map((g) => {
        const wsSet = new Set<string>()
        let messageCount = 0
        for (const th of g.threads) {
          messageCount += th.messages.length
          for (const ws of th.workstreams) {
            if (ws.workstream) wsSet.add(ws.workstream)
          }
        }
        return {
          goal: g.goal,
          latestSeq: g.latestSeq,
          statusTag: g.statusTag,
          threadCount: g.threads.length,
          messageCount,
          workstreams: [...wsSet].slice(0, 6),
        }
      }),
    }
  } catch {
    /* fail-open: the Flightdeck tab just stays empty */
  }
  const todos = await readOpenCodeTodos(root)

  let costs = guiCachedCosts
  const nowMs = Date.now()
  if (!costs || nowMs - costs.fetchedAt >= COST_CACHE_TTL_MS) {
    try {
      const fresh = await readOpenCodeCosts()
      costs = { ...fresh, fetchedAt: nowMs }
      guiCachedCosts = costs
    } catch {
      costs = costs ?? { todayCostUSD: 0, monthCostUSD: 0, modelSpend: [], fetchedAt: nowMs }
    }
  }
  const { todayCostUSD, monthCostUSD, modelSpend } = costs

  // F4 autonomy read-only groups (persisted goals + schedules) via the
  // shared tab builder — GUI Settings renders these rows without actions.
  const autonomyTab = buildAutonomyTab({
    goalLoop,
    budgets,
    goalLoopRestartPending: guiGoalLoopRestartPending,
    languagePref: mainIsPt ? 'pt-BR' : 'en',
    goals: listPersistedGoals(root),
    schedules: listSchedules(root),
  })
  const autonomyReadOnlyGroups: GuiSettingsGroupMirror[] = autonomyTab.groups
    .filter((g) =>
      g.rows.some(
        (r) => r.id.startsWith('autonomy.goals.') || r.id.startsWith('autonomy.schedules.'),
      ),
    )
    .map((g) => ({
      title: g.title ?? '',
      rows: g.rows.map((r) => ({ id: r.id, name: r.name, value: r.value, note: r.note ?? '' })),
    }))

  // F4 artifacts subsections (stats lines without a query; the artifacts
  // search box drives a read-only runAction lookup — see below).
  let memorySectionLines: string[] = []
  let playbookSectionLines: string[] = []
  try {
    memorySectionLines = buildMemorySectionLines(root, { isPt: mainIsPt })
  } catch {
    /* fail-open: section stays empty */
  }
  try {
    playbookSectionLines = buildPlaybooksSectionLines(root, { isPt: mainIsPt })
  } catch {
    /* fail-open: section stays empty */
  }

  return {
    messages,
    events,
    activeJobs,
    todayCostUSD,
    monthCostUSD,
    modelSpend,
    overridesCount,
    corruptGlobalOverrides: load.corruptGlobal,
    gateMode,
    cockpitAutoOpen,
    cockpitShowTodo,
    artifactsCount,
    artifacts,
    attention,
    steps,
    stepsCorrupt,
    gateSummary,
    surfaces,
    outcomeThreads,
    todos,
    workspaceDirectory: root,
    workspaceMissing,
    activePreset,
    presetProjectOverride,
    visionModel,
    agentModels,
    decisionEnabled: dec.enabled,
    decisionMode: dec.selection.mode,
    decisionTarget,
    decisionConsent: dec.egress_consent,
    decisionCorrupt: decisionRead.corrupt,
    decisionCandidates: [...dec.enabled_candidates],
    credentials,
    goalLoop,
    goalLoopRestartPending: guiGoalLoopRestartPending,
    budgets,
    j1Mode,
    j1Threshold,
    j1DisabledByOverride,
    tuiPrefs,
    updateChannel,
    lastUpdateCheckMs: updateState.lastCheckMs ?? null,
    latestVersion: updateState.lastNotifiedVersion ?? null,
    legacyAudit: guiCachedLegacyAudit,
    doctor,
    changelogHighlights: guiCachedChangelog ?? [],
    aboutToolGroups,
    aboutToolsTitle,
    behaviorsGlobal,
    behaviorsProject,
    deepwork,
    waterfall,
    audit,
    autonomyReadOnlyGroups,
    aboutCommandGroups,
    memorySectionLines,
    playbookSectionLines,
  }
}

function appendBoardMessageToDisk(payloadRaw: string): string {
  try {
    const payload = JSON.parse(payloadRaw) as {
      directory?: string
      body?: string
      channel?: string
    }
    const root = normalizeWindowsDriveRoot(payload.directory ?? '') || process.cwd()
    const body = String(payload.body ?? '').trim()
    if (!body) return JSON.stringify({ ok: false, error: 'Empty message' })

    const boardDir = join(root, '.pantheon', 'board')
    mkdirSync(boardDir, { recursive: true })
    const msgPath = join(boardDir, 'messages.ndjson')
    const existing = readNdjsonLines<BoardMsg>(msgPath, 500)
    const nextSeq = existing.length > 0 ? (existing[existing.length - 1]?.seq ?? 0) + 1 : 1
    const mentions = [...body.matchAll(/@([a-zA-Z0-9_-]+)/g)].map((m) => `@${m[1]}`)

    const record: BoardMsg = {
      seq: nextSeq,
      timestamp: Date.now(),
      channel: payload.channel?.trim() || 'default',
      from: 'user',
      mentions,
      tag: 'note',
      body,
    }
    appendFileSync(msgPath, `${JSON.stringify(record)}\n`, 'utf8')
    return JSON.stringify({ ok: true, seq: nextSeq })
  } catch (err) {
    return JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to post board message',
    })
  }
}

function saveSettingsToDisk(payloadRaw: string): string {
  try {
    const payload = JSON.parse(payloadRaw) as {
      directory?: string
      gateMode?: string
      cockpitAutoOpen?: boolean
      cockpitShowTodo?: boolean
      preset?: string
      visionModel?: string
      agentModel?: { agent: string; model: string; variant: string }
      overrideToggle?: { id: string; scope: OverridesScope; enabled: boolean }
      decisionEnabled?: boolean
      decisionMode?: string
      decisionTarget?: string
      decisionConsent?: boolean
      goalLoop?: Partial<GoalLoopPrefs>
      budgetMonthly?: string
      budgetPerDecision?: string
      tuiPref?: { id: string; value: string }
      updateChannel?: UpdateChannel
    }
    const root = normalizeWindowsDriveRoot(payload.directory ?? '') || process.cwd()
    const pantheonDir = join(root, '.pantheon')
    mkdirSync(pantheonDir, { recursive: true })

    if (
      typeof payload.gateMode === 'string' ||
      typeof payload.cockpitAutoOpen === 'boolean' ||
      typeof payload.cockpitShowTodo === 'boolean'
    ) {
      const settingsPath = join(pantheonDir, 'cockpit-settings.json')
      let current: Record<string, unknown> = {}
      if (existsSync(settingsPath)) {
        try {
          const parsed = JSON.parse(readFileSync(settingsPath, 'utf8')) as unknown
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            current = parsed as Record<string, unknown>
          }
        } catch {
          current = {}
        }
      }
      if (typeof payload.gateMode === 'string') current.gateMode = payload.gateMode
      if (typeof payload.cockpitAutoOpen === 'boolean') current.autoOpen = payload.cockpitAutoOpen
      if (typeof payload.cockpitShowTodo === 'boolean') current.showTodo = payload.cockpitShowTodo
      atomicWriteFile(settingsPath, `${JSON.stringify(current, null, 2)}\n`)
    }

    if (typeof payload.preset === 'string') {
      const globalPath = globalActivePresetPath()
      if (payload.preset === PRESET_NONE) {
        clearActivePreset(globalPath)
      } else {
        writeActivePreset(globalPath, payload.preset)
      }
    }

    if (typeof payload.visionModel === 'string') {
      writeConfiguredVisionModel(payload.visionModel, root)
    }

    if (payload.agentModel) {
      writeAgentModelToDisk(
        root,
        payload.agentModel.agent,
        payload.agentModel.model,
        payload.agentModel.variant,
      )
    }

    if (payload.overrideToggle) {
      const { id, scope, enabled } = payload.overrideToggle
      const load = readOverridesLoad(root)
      const target = enabled ? 'enabled' : 'disabled'
      if (scope === 'project') {
        const nextProject = setOverrideState(load.project, id, target, 'toggled in Pantheon GUI')
        atomicWriteFile(projectOverridesPath(root), serializeOverrides(nextProject))
      } else {
        if (!canWriteOverrides(load)) {
          return JSON.stringify({
            ok: false,
            error: 'Global overrides file unreadable — repair with `doctor --fix`',
          })
        }
        const nextGlobal = setOverrideState(load.global, id, target, 'toggled in Pantheon GUI')
        atomicWriteFile(globalOverridesPath(), serializeOverrides(nextGlobal))
      }
    }

    if (
      typeof payload.decisionEnabled === 'boolean' ||
      typeof payload.decisionMode === 'string' ||
      typeof payload.decisionTarget === 'string' ||
      typeof payload.decisionConsent === 'boolean'
    ) {
      const read = readDecisionRouterConfig()
      if (read.corrupt) {
        return JSON.stringify({
          ok: false,
          error: 'Decision router config is corrupt; refusing to overwrite',
        })
      }
      let nextCfg = read.config
      if (typeof payload.decisionConsent === 'boolean') {
        nextCfg = applyDecisionRow(
          nextCfg,
          'decision.consent',
          payload.decisionConsent ? 'granted' : 'not granted',
        )
      }
      if (typeof payload.decisionMode === 'string') {
        nextCfg = applyDecisionRow(nextCfg, 'decision.selection.mode', payload.decisionMode)
      }
      if (typeof payload.decisionTarget === 'string') {
        nextCfg = applyDecisionRow(nextCfg, 'decision.selection.target', payload.decisionTarget)
      }
      if (typeof payload.decisionEnabled === 'boolean') {
        const guarded = setDecisionEnabled(nextCfg, payload.decisionEnabled)
        if (!guarded.ok) {
          return JSON.stringify({ ok: false, error: guarded.reason })
        }
        nextCfg = guarded.config
      }
      writeDecisionRouterConfig(nextCfg)
    }

    if (payload.goalLoop) {
      const current = readGoalLoopPrefs()
      const next: GoalLoopPrefs = {
        enabled:
          typeof payload.goalLoop.enabled === 'boolean'
            ? payload.goalLoop.enabled
            : current.enabled,
        maxContinuations:
          typeof payload.goalLoop.maxContinuations === 'number' &&
          payload.goalLoop.maxContinuations >= 1 &&
          payload.goalLoop.maxContinuations <= 200
            ? Math.floor(payload.goalLoop.maxContinuations)
            : current.maxContinuations,
        cooldownMs:
          typeof payload.goalLoop.cooldownMs === 'number' && payload.goalLoop.cooldownMs >= 1000
            ? Math.floor(payload.goalLoop.cooldownMs)
            : current.cooldownMs,
      }
      writeUserOption('goal_loop', next)
      guiGoalLoopRestartPending = true
    }

    if (
      typeof payload.budgetMonthly === 'string' ||
      typeof payload.budgetPerDecision === 'string'
    ) {
      const current = readDecisionBudgets()
      const monthly =
        typeof payload.budgetMonthly === 'string'
          ? parseUsd(payload.budgetMonthly)
          : current.monthlyUsd
      const perDecision =
        typeof payload.budgetPerDecision === 'string'
          ? parseUsd(payload.budgetPerDecision)
          : current.perDecisionUsd
      if (monthly === null || perDecision === null) {
        return JSON.stringify({ ok: false, error: 'Invalid USD budget value' })
      }
      writeDecisionBudget({ monthlyUsd: monthly, perDecisionUsd: perDecision })
    }

    if (payload.tuiPref) {
      const current = readTuiPrefsFromDisk()
      const copy: TuiPrefs = JSON.parse(JSON.stringify(current)) as TuiPrefs
      applyTuiRow(copy, payload.tuiPref.id, payload.tuiPref.value)
      writeTuiPrefsToDisk(copy)
    }

    if (payload.updateChannel === 'stable' || payload.updateChannel === 'beta') {
      guiSelectedUpdateChannel = payload.updateChannel
    }

    return JSON.stringify({ ok: true })
  } catch (err) {
    return JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save Pantheon settings',
    })
  }
}

async function runActionOnDisk(payloadRaw: string): Promise<string> {
  try {
    const payload = JSON.parse(payloadRaw) as {
      directory?: string
      action?: string
      channel?: UpdateChannel
    }
    const root = normalizeWindowsDriveRoot(payload.directory ?? '') || process.cwd()
    const runningVersion = resolveRunningVersion()
    const channel = payload.channel ?? guiSelectedUpdateChannel ?? updateChannelFor(runningVersion)

    if (payload.action === 'read-session-summary') {
      const req = payload as { sessionId?: string; agent?: string }
      const sid = typeof req.sessionId === 'string' ? req.sessionId.trim() : ''
      if (!sid) return JSON.stringify({ ok: false, error: 'missing sessionId' })
      const summary = await readSessionSummaryFromDisk(root, sid, req.agent)
      return JSON.stringify({ ok: true, summary })
    }

    if (payload.action === 'read-artifact') {
      const wanted = (payload as { artifactId?: string }).artifactId
      const known = scanPantheonArtifacts(root).find((a) => a.id === wanted)
      if (!known) return JSON.stringify({ ok: false, error: 'unknown artifact' })
      try {
        const rawContent = readFileSync(known.path, 'utf8')
        const lines = formatArtifactBlocks(readFileSync(known.path, 'utf8'), 110)
        return JSON.stringify({
          ok: true,
          title: known.title,
          path: known.path,
          lineCount: known.lineCount,
          bytes: known.bytes,
          tasksDone: known.tasksDone,
          tasksTotal: known.tasksTotal,
          age: formatArtifactAge(
            known.modifiedMs,
            Date.now(),
            resolveLanguage(readTuiPrefsFromDisk().layout?.language) === 'pt-BR',
          ),
          lines,
          content: rawContent,
        })
      } catch {
        return JSON.stringify({ ok: false, error: 'unreadable artifact' })
      }
    }

    if (payload.action === 'read-memory-search') {
      const query = String((payload as { query?: string }).query ?? '')
      const isPt = resolveLanguage(readTuiPrefsFromDisk().layout?.language) === 'pt-BR'
      // Read-only: stats + FTS hits + 1-hop neighbors as builder lines.
      const lines = buildMemorySectionLines(root, { query, isPt })
      return JSON.stringify({ ok: true, lines })
    }

    if (payload.action === 'update-check') {
      const prev = readUpdateCheckState()
      let latest: string | null = null
      try {
        const res = await fetch(registryUrlForChannel(channel), {
          signal: AbortSignal.timeout(5000),
        })
        const json = (await res.json()) as { version?: unknown }
        latest = typeof json?.version === 'string' && json.version ? json.version : null
      } catch {
        latest = null
      }
      persistUpdateCheckState(prev, latest)
      const isNewer = latest ? isNewerUpdateAvailable(runningVersion, latest) : false
      return JSON.stringify({
        ok: true,
        message: latest
          ? isNewer
            ? `Update available: v${latest} (channel: ${channel})`
            : `Up to date on v${runningVersion} (latest: v${latest})`
          : 'Could not reach npm registry (offline or timeout)',
      })
    }

    if (payload.action === 'update-run') {
      const pkgSpec = channel === 'beta' ? 'pantheon-opencode@beta' : 'pantheon-opencode'
      const runCmd = (cmd: string, args: string[]) =>
        new Promise<Error | null>((resolve) => {
          execFile(cmd, args, { cwd: root, timeout: 60_000, windowsHide: true }, (err) =>
            resolve(err ?? null),
          )
        })
      let err = await runCmd('opencode', ['plugin', 'update', pkgSpec])
      if (err) err = await runCmd('opencode', ['plugin', 'add', pkgSpec])
      if (err) err = await runCmd('npm', ['install', '-g', pkgSpec])
      if (err) {
        return JSON.stringify({
          ok: false,
          error: `Run in terminal: opencode plugin update ${pkgSpec}`,
        })
      }
      return JSON.stringify({
        ok: true,
        message: `Updated ${pkgSpec} — restart OpenCode to reload`,
      })
    }

    if (payload.action === 'legacy-scan') {
      const scan = scanLegacyArtifacts({ workspaceDir: root, runningVersion })
      guiCachedLegacyAudit = scan.summary
      return JSON.stringify({
        ok: true,
        message:
          scan.summary.total === 0
            ? 'No legacy or obsolete files detected'
            : `Found ${scan.summary.total} item(s) (${formatBytes(scan.summary.totalBytes)})`,
      })
    }

    if (payload.action === 'legacy-clean') {
      const res = cleanLegacyArtifacts({ workspaceDir: root, runningVersion })
      guiCachedLegacyAudit = scanLegacyArtifacts({ workspaceDir: root, runningVersion }).summary
      return JSON.stringify({
        ok: true,
        message: `Removed ${res.removed.length} item(s) (${formatBytes(res.reclaimedBytes)}), ${res.migratedRecords} record(s) migrated`,
      })
    }

    if (payload.action === 'legacy-purge') {
      const res = purgeAllPantheonData({ workspaceDir: root, runningVersion })
      guiCachedLegacyAudit = scanLegacyArtifacts({ workspaceDir: root, runningVersion }).summary
      return JSON.stringify({
        ok: true,
        message: `Purged ${res.removed.length} item(s) (${formatBytes(res.reclaimedBytes)})`,
      })
    }

    return JSON.stringify({ ok: false, error: `Unknown action "${payload.action ?? ''}"` })
  } catch (err) {
    return JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : 'Action failed',
    })
  }
}

type GuiSubTab = 'topology' | 'board' | 'ephemeral' | 'flightdeck' | 'artifacts' | 'settings'

const [sharedSnapshot, setSharedSnapshot] = createSignal<GuiSnapshot>({
  messages: [],
  events: [],
  activeJobs: [],
  todayCostUSD: 0,
  monthCostUSD: 0,
  modelSpend: [],
  overridesCount: 0,
  corruptGlobalOverrides: false,
  gateMode: 'shadow',
  cockpitAutoOpen: false,
  cockpitShowTodo: true,
  artifactsCount: 0,
  artifacts: [],
  attention: [],
  steps: [],
  stepsCorrupt: false,
  gateSummary: '',
  surfaces: [],
  outcomeThreads: { totalMessages: 0, headSeq: 0, groups: [] },
  todos: [],
  workspaceDirectory: '',
  workspaceMissing: false,
  activePreset: PRESET_NONE,
  presetProjectOverride: null,
  visionModel: 'auto',
  agentModels: KNOWN_AGENTS.map((agent) => ({ agent, model: '', variant: 'default' })),
  decisionEnabled: false,
  decisionMode: 'local',
  decisionTarget: DECISION_TARGET_CYCLE[0] ?? 'openai-decisions/gpt-6-luna',
  decisionConsent: false,
  decisionCorrupt: false,
  decisionCandidates: [],
  credentials: DECISION_KNOWN_PROVIDERS.map((provider) => ({
    provider,
    status: 'MISSING',
    note: DECISION_PROVIDER_CREDENTIALS[provider]?.note ?? '',
  })),
  goalLoop: { ...DEFAULT_GOAL_LOOP_PREFS },
  goalLoopRestartPending: false,
  budgets: { ...DEFAULT_DECISION_BUDGETS },
  j1Mode: 'shadow',
  j1Threshold: 0.8,
  j1DisabledByOverride: false,
  tuiPrefs: DEFAULT_TUI_PREFS,
  updateChannel: 'stable',
  lastUpdateCheckMs: null,
  latestVersion: null,
  legacyAudit: null,
  doctor: {
    installVersion: 'unknown',
    installStatus: 'unknown',
    nodeVersion: '26.x',
    nodeSupported: true,
    overridesStatus: 'clean',
    overridesUnknownCount: 0,
    decisionStatus: 'absent',
  },
  changelogHighlights: [],
  aboutToolGroups: [],
  aboutToolsTitle: '',
  behaviorsGlobal: SETTINGS_BEHAVIORS.map((b) => ({
    id: b.id,
    title: b.title,
    description: b.description,
    kind: b.kind,
    enabled: true,
    projectOverride: false,
  })),
  behaviorsProject: SETTINGS_BEHAVIORS.map((b) => ({
    id: b.id,
    title: b.title,
    description: b.description,
    kind: b.kind,
    enabled: true,
    projectOverride: false,
  })),
  deepwork: { state: 'empty', totalPlans: 0, corruptCount: 0, overflowCount: 0, plans: [] },
  waterfall: { state: 'empty', corruptLines: 0, scannedLines: 0, spans: [] },
  audit: {
    approvalsSummary: {
      pendingCount: 0,
      corrupt: false,
      state: 'empty',
      totalCheckpoints: 0,
      overflowCount: 0,
      corruptEntries: 0,
    },
    pending: [],
    history: [],
    decisionsTotal: 0,
    decisionsInvalidHash: 0,
    decisionsRecent: [],
    counselTotal: 0,
    counselRecent: [],
    verdictsRecent: [],
    designEvidence: { state: 'empty', recordedRuns: 0 },
  },
  autonomyReadOnlyGroups: [],
  aboutCommandGroups: [],
  memorySectionLines: [],
  playbookSectionLines: [],
})

const [activeDirectory, setActiveDirectory] = createSignal('')
const [manualDirectory, setManualDirectory] = createSignal('')
const [requestedSubTab, setRequestedSubTab] = createSignal<GuiSubTab | null>(null)
const [uiError, setUiError] = createSignal<string | null>(null)
const [uiNotice, setUiNotice] = createSignal<string | null>(null)
const [hostAppearanceMode, setHostAppearanceMode] = createSignal<'light' | 'dark' | null>(null)
const [domLightTheme, setDomLightTheme] = createSignal(false)

function parseRgbLuminance(color: string): number | null {
  const parts = color.match(/[\d.]+/g)?.map(Number)
  if (!parts || parts.length < 3) return null
  if (parts.length >= 4 && parts[3] === 0) return null
  const [r = 0, g = 0, b = 0] = parts
  return 0.299 * r + 0.587 * g + 0.114 * b
}

function detectDomIsLight(): boolean {
  try {
    if (typeof document !== 'undefined') {
      const bodyLum = document.body
        ? parseRgbLuminance(getComputedStyle(document.body).backgroundColor)
        : null
      if (bodyLum !== null) return bodyLum > 150

      const rootLum = document.documentElement
        ? parseRgbLuminance(getComputedStyle(document.documentElement).backgroundColor)
        : null
      if (rootLum !== null) return rootLum > 150

      for (const el of [document.documentElement, document.body]) {
        if (!el) continue
        const attr =
          el.getAttribute('data-theme') ??
          el.getAttribute('data-color-scheme') ??
          el.getAttribute('data-color-mode') ??
          ''
        if (/light/i.test(attr)) return true
        if (/dark/i.test(attr)) return false
        if (el.classList?.contains('light')) return true
        if (el.classList?.contains('dark')) return false
      }
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: light)').matches
    }
    return false
  } catch {
    return false
  }
}

function refreshGuiTheme(): void {
  setDomLightTheme(detectDomIsLight())
}

let themeListenerRefCount = 0
let detachThemeListeners: (() => void) | null = null

function attachGuiThemeListeners(): () => void {
  refreshGuiTheme()
  themeListenerRefCount += 1
  if (themeListenerRefCount === 1) {
    const cleanups: Array<() => void> = []
    if (typeof window !== 'undefined') {
      const onFocus = () => refreshGuiTheme()
      window.addEventListener('focus', onFocus)
      cleanups.push(() => window.removeEventListener('focus', onFocus))

      if (typeof window.matchMedia === 'function') {
        const mql = window.matchMedia('(prefers-color-scheme: light)')
        const onMediaChange = () => refreshGuiTheme()
        if (typeof mql.addEventListener === 'function') {
          mql.addEventListener('change', onMediaChange)
          cleanups.push(() => mql.removeEventListener('change', onMediaChange))
        }
      }
    }
    if (typeof document !== 'undefined') {
      const onVisibility = () => {
        if (document.visibilityState === 'visible') refreshGuiTheme()
      }
      document.addEventListener('visibilitychange', onVisibility)
      cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility))

      if (typeof MutationObserver !== 'undefined') {
        const observer = new MutationObserver(() => refreshGuiTheme())
        const opts = {
          attributes: true,
          attributeFilter: ['style', 'class', 'data-theme', 'data-color-scheme', 'data-color-mode'],
        }
        if (document.documentElement) observer.observe(document.documentElement, opts)
        if (document.body) observer.observe(document.body, opts)
        cleanups.push(() => observer.disconnect())
      }
    }
    detachThemeListeners = () => {
      for (const fn of cleanups) {
        try {
          fn()
        } catch {
          /* ignore cleanup errors */
        }
      }
    }
  }
  return () => {
    themeListenerRefCount = Math.max(0, themeListenerRefCount - 1)
    if (themeListenerRefCount === 0 && detachThemeListeners) {
      detachThemeListeners()
      detachThemeListeners = null
    }
  }
}

/** Reactive check for light host theme (`ctx.appearance.mode()` or DOM/media fallback). */
function guiIsLight(): boolean {
  const hostMode = hostAppearanceMode()
  if (hostMode !== null) return hostMode === 'light'
  return domLightTheme()
}

/** Semantic accent colors with AA contrast on the host's current background. */
function guiAccents() {
  return guiIsLight()
    ? {
        warn: '#b45309',
        info: '#5b46e5',
        info2: '#1d4ed8',
        ok: '#047857',
        bad: '#b91c1c',
        accentBg: '#5b46e5',
        accentFg: '#ffffff',
        muted: '#475569',
      }
    : {
        warn: '#fbbf24',
        info: '#a896ff',
        info2: '#7dd3fc',
        ok: '#49d9ab',
        bad: '#f87171',
        accentBg: '#a896ff',
        accentFg: '#0b1020',
        muted: '#667085',
      }
}

function renderPantheonBrandMark(size = 18): JSX.Element {
  const light = guiIsLight()
  const primary = light ? '#5b46e5' : '#a896ff'
  const ink = light ? '#0b1020' : '#f5f3ff'
  const bg = light ? '#f5f3ff' : '#0b1020'
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      style={{ 'flex-shrink': 0, display: 'block' }}
    >
      <title>Pantheon</title>
      <polygon
        points="32,5 56,18.5 56,45.5 32,59 8,45.5 8,18.5"
        fill={bg}
        stroke={primary}
        stroke-width="3.6"
        stroke-linejoin="miter"
      />
      <polygon points="32,17 47,26.5 17,26.5" fill={ink} />
      <path
        d="M19.5 29h25M22 29v12.5M32 29v12.5M42 29v12.5M19.5 42.5h25M17.5 46h29"
        stroke={ink}
        stroke-width="2.6"
        stroke-linecap="butt"
      />
    </svg>
  )
}

function guiLang(): 'pt-BR' | 'en' {
  return resolveLanguage(sharedSnapshot().tuiPrefs.layout?.language)
}

function tr(en: string, pt: string): string {
  return guiLang() === 'pt-BR' ? pt : en
}

function guiStatusLabel(rawStatus: string): string {
  const key = rawStatus.trim().toLowerCase()
  switch (key) {
    case 'running':
      return tr('running', 'em execução')
    case 'completed':
      return tr('completed', 'concluído')
    case 'done':
      return tr('done', 'concluído')
    case 'blocked':
      return tr('blocked', 'bloqueado')
    case 'rolled_back':
      return tr('rolled back', 'revertido')
    case 'error':
      return tr('error', 'erro')
    case 'failed':
      return tr('failed', 'falhou')
    case 'idle':
      return tr('idle', 'ocioso')
    case 'waiting':
      return tr('waiting', 'aguardando')
    case 'pending':
      return tr('pending', 'pendente')
    case 'active':
      return tr('active', 'ativo')
    case 'root':
      return tr('coordinator', 'coordenador')
    default:
      return rawStatus
  }
}

function guiArtifactKindLabel(kind: 'all' | 'plan' | 'report' | 'adr'): string {
  switch (kind) {
    case 'all':
      return tr('All', 'Todos')
    case 'plan':
      return tr('Plan', 'Plano')
    case 'report':
      return tr('Report', 'Relatório')
    case 'adr':
      return tr('Decision (ADR)', 'Decisão (ADR)')
  }
}

function guiJ1ModeLabel(mode: string): string {
  switch (mode) {
    case 'off':
      return tr('Off', 'Desligado')
    case 'shadow':
      return tr('Log only (shadow)', 'Só registrar (shadow)')
    case 'warn':
      return tr('Warn', 'Avisar')
    case 'enforce':
      return tr('Block (enforce)', 'Bloquear (enforce)')
    default:
      return mode
  }
}

function guiSurfaceTone(status: string): GuiBadgeTone {
  if (/corrupt|corromp|missing|ausente|error|erro|ileg[íi]vel/i.test(status)) return 'bad'
  if (/active|ativo|ready|pronto|done|conclu/i.test(status)) return 'ok'
  return 'muted'
}

function formatGuiRelativeTime(ts?: number): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return tr(`${diffSec}s ago`, `há ${diffSec}s`)
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return tr(`${diffMin}m ago`, `há ${diffMin}m`)
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return tr(`${diffHr}h ago`, `há ${diffHr}h`)
  const diffDays = Math.floor(diffHr / 24)
  return tr(`${diffDays}d ago`, `há ${diffDays}d`)
}

function formatGuiClock(ts?: number): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return ''
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

function pickNonEmptyDir(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const normalized = normalizeWindowsDriveRoot(candidate)
      if (normalized) return normalized
    }
  }
  return ''
}

function resolveHostDirectory(ctx: SetupContext<any>, explicit?: () => string): string {
  const direct = normalizeWindowsDriveRoot(explicit?.() ?? '')
  if (direct) return direct

  const session = ctx.sessions?.current?.() as
    | {
        directory?: string
        location?: { directory?: string }
        listedProject?: { worktree?: string }
        project?: { worktree?: string }
        workspace?: { directory?: string }
      }
    | undefined
  const screenDir = ctx.screen?.current?.()?.file?.root
  const ctxAny = ctx as unknown as {
    project?: { directory?: string; worktree?: string }
    workspace?: { directory?: string }
  }
  return pickNonEmptyDir(
    session?.directory,
    session?.location?.directory,
    screenDir,
    session?.listedProject?.worktree,
    session?.project?.worktree,
    session?.workspace?.directory,
    ctxAny.project?.directory,
    ctxAny.project?.worktree,
    ctxAny.workspace?.directory,
  )
}

function resolveServerId(ctx: SetupContext<any>): string | undefined {
  const current = ctx.sessions?.current?.()?.server?.id
  if (current) return current
  const firstTab = ctx.sessions?.list?.()?.[0]?.server?.id
  if (firstTab) return firstTab
  const serverIds = ctx.servers?.list?.() ?? []
  const builtin = serverIds.map((id) => ctx.servers.get(id)).find((s) => s?.builtin)?.id
  return builtin ?? serverIds[0]
}

function resolveActiveDirectory(ctx: SetupContext<any>, explicit?: () => string): string {
  const manual = normalizeWindowsDriveRoot(manualDirectory())
  if (manual) return manual

  const hostDir = resolveHostDirectory(ctx, explicit)
  if (hostDir) return hostDir

  const cached = normalizeWindowsDriveRoot(activeDirectory())
  if (cached) return cached

  try {
    const sessions = ctx.sessions?.list?.() ?? []
    for (const item of sessions) {
      const ref = item as unknown as {
        directory?: string
        location?: { directory?: string }
        listedProject?: { worktree?: string }
        project?: { worktree?: string }
        workspace?: { directory?: string }
      }
      const listedDir = pickNonEmptyDir(
        ref?.location?.directory,
        ref?.directory,
        ref?.listedProject?.worktree,
        ref?.project?.worktree,
        ref?.workspace?.directory,
      )
      if (listedDir) return listedDir
    }
  } catch {
    /* ignore if sessions.list() is unavailable */
  }

  return ''
}

function renderMythEmblem(agentId: string, x: number, y: number, color: string) {
  const id = agentId.toLowerCase()
  return (
    <g transform={`translate(${x}, ${y})`} fill="none" stroke={color} stroke-width="1.3">
      {id === 'zeus' ? (
        <path d="M7 1L2 7h4l-1 4 5-6H6l1-4z" fill={color} stroke="none" />
      ) : id === 'athena' ? (
        <path d="M6 1L2 2.8v3c0 2.6 1.7 4.5 4 5.2 2.3-.7 4-2.6 4-5.2v-3L6 1z" />
      ) : id === 'hermes' ? (
        <path d="M1.5 7.5C3.5 4.5 6.5 3 10.5 2c-1 2.8-3 4.6-6 5.5l-3 0zm2.5 2c2-.8 4-1.8 5.5-3-.8 1.8-2.4 2.8-4.5 3.5L4 9.5z" />
      ) : id === 'apollo' ? (
        <g>
          <circle cx="6" cy="6" r="2.2" />
          <path d="M6 1v1.5M6 9.5V11M1 6h1.5M9.5 6H11M2.5 2.5l1 1M8.5 8.5l1 1M9.5 2.5l-1 1M3.5 8.5l-1 1" />
        </g>
      ) : id === 'themis' ? (
        <path d="M6 1.5v9M2 3.5h8M3 3.5L1.5 7h3L3 3.5zm6 0L7.5 7h3L9 3.5zM4 10.5h4" />
      ) : id === 'aphrodite' ? (
        <path d="M6 1l1.4 3.6L11 6 7.4 7.4 6 11 4.6 7.4 1 6l3.6-1.4L6 1z" />
      ) : id === 'demeter' ? (
        <path d="M10 2C5 2 2 5 2 10c5 0 8-3 8-8zM2 10l4.5-4.5" />
      ) : id === 'iris' ? (
        <path d="M1.5 8.5a4.5 4.5 0 0 1 9 0M3.5 8.5a2.5 2.5 0 0 1 5 0" />
      ) : (
        <path d="M6 1.5v9M1.5 6h9M2.8 2.8l6.4 6.4M9.2 2.8L2.8 9.2" />
      )}
    </g>
  )
}

const OLYMPUS_ROSTER_INFO = [
  {
    id: 'zeus',
    en: 'Coordinator · orchestrates tasks, quality checks & synthesis',
    pt: 'Coordenador · orquestra tarefas, revisões e entrega final',
  },
  {
    id: 'athena',
    en: 'Planner · breaks down architecture, plans & risks',
    pt: 'Planejadora · define arquitetura, planos e riscos',
  },
  {
    id: 'hermes',
    en: 'Builder · implements backend, APIs, CLI & tests',
    pt: 'Construtor · implementa backend, APIs, CLI e testes',
  },
  {
    id: 'apollo',
    en: 'Explorer · searches codebase & docs read-only',
    pt: 'Explorador · pesquisa código e documentos sem alterar arquivos',
  },
  {
    id: 'themis',
    en: 'Reviewer · checks diffs, quality gates & correctness',
    pt: 'Revisora · valida diffs, qualidade e correção',
  },
  {
    id: 'aphrodite',
    en: 'UI/UX · builds frontend views, styling & accessibility',
    pt: 'UI/UX · cria telas, estilos e acessibilidade',
  },
  {
    id: 'demeter',
    en: 'Data · designs schemas, migrations & SQLite queries',
    pt: 'Dados · modela schemas, migrações e consultas SQLite',
  },
  {
    id: 'iris',
    en: 'Custodian · keeps memory-bank, git hygiene & releases',
    pt: 'Guardiã · mantém memória, histórico git e releases',
  },
  {
    id: 'hephaestus',
    en: 'Infra · automates scripts, builds & sandboxes',
    pt: 'Infra · automatiza scripts, builds e sandboxes',
  },
  {
    id: 'ephemeral',
    en: 'Subagents · temporary isolated workers per task',
    pt: 'Subagentes · executores temporários isolados por tarefa',
  },
] as const

function PantheonCockpitView(props: { ctx: SetupContext<any>; directory: () => string }) {
  onCleanup(attachGuiThemeListeners())
  const [subTab, setSubTab] = createSignal<GuiSubTab>('topology')
  const [topoView, setTopoView] = createSignal<'dag' | 'gantt' | 'interactions'>('dag')
  const [dagStyle, setDagStyle] = createSignal<'radial' | 'tree'>('radial')
  const [dagZoom, setDagZoom] = createSignal(1)
  const [panX, setPanX] = createSignal(0)
  const [panY, setPanY] = createSignal(0)
  const [isPanning, setIsPanning] = createSignal(false)
  const [bottomHeight, setBottomHeight] = createSignal(220)
  const [bottomTab, setBottomTab] = createSignal<'summary' | 'inspector' | 'members'>('summary')
  const [isWideSplit, setIsWideSplit] = createSignal(false)
  const [selectedAgent, setSelectedAgent] = createSignal('zeus')
  const [scrubberSeq, setScrubberSeq] = createSignal<number | null>(null)
  const [draftMsg, setDraftMsg] = createSignal('')
  const [quickReply, setQuickReply] = createSignal('')
  const [artifactFilter, setArtifactFilter] = createSignal<'all' | 'plan' | 'report' | 'adr'>('all')
  const [artifactQuery, setArtifactQuery] = createSignal('')
  const [expandedDeepwork, setExpandedDeepwork] = createSignal<string | null>(null)
  const [memorySearchLines, setMemorySearchLines] = createSignal<string[]>([])
  const [openArtifact, setOpenArtifact] = createSignal<{
    id: string
    title: string
    path?: string
    lineCount?: number
    bytes?: number
    tasksDone?: number
    tasksTotal?: number
    age?: string
    lines: ArtifactStyledLine[]
    content?: string
  } | null>(null)
  const [artifactError, setArtifactError] = createSignal('')
  const [draftChannel, setDraftChannel] = createSignal('default')
  const [expandedRunId, setExpandedRunId] = createSignal<string | null>(null)
  const [runSummaryLoading, setRunSummaryLoading] = createSignal(false)
  const [runSummaries, setRunSummaries] = createSignal<Record<string, GuiSessionSummary>>({})

  createEffect(() => {
    const req = requestedSubTab()
    if (req) {
      setSubTab(req)
      if (req === 'artifacts') setOpenArtifact(null)
      setRequestedSubTab(null)
    }
  })

  const filteredArtifacts = createMemo(() => {
    const kind = artifactFilter()
    const q = artifactQuery().trim().toLowerCase()
    return sharedSnapshot().artifacts.filter((a) => {
      if (kind !== 'all' && a.kind !== kind) return false
      if (!q) return true
      return (
        a.title.toLowerCase().includes(q) ||
        a.relPath.toLowerCase().includes(q) ||
        a.kind.toLowerCase().includes(q)
      )
    })
  })

  const attachSplitObserver = (el: HTMLDivElement) => {
    if (typeof ResizeObserver === 'undefined') return
    const update = () => setIsWideSplit(el.clientWidth >= 720)
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    onCleanup(() => obs.disconnect())
  }

  let panStartX = 0
  let panStartY = 0
  let panOriginX = 0
  let panOriginY = 0

  const startBottomResize = (e: MouseEvent) => {
    e.preventDefault()
    const startY = e.clientY
    const startHeight = bottomHeight()
    const onMove = (ev: MouseEvent) => {
      const next = Math.min(420, Math.max(110, startHeight - (ev.clientY - startY)))
      setBottomHeight(next)
    }
    const onUp = () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    }
  }

  const effectiveDirectory = () => resolveActiveDirectory(props.ctx, props.directory)

  // F4 memory search follows the artifacts search box (read-only runAction;
  // empty query falls back to the snapshot stats lines).
  let memorySearchSeq = 0
  createEffect(() => {
    const query = artifactQuery().trim()
    if (subTab() !== 'artifacts' || query === '') {
      setMemorySearchLines([])
      return
    }
    const seq = ++memorySearchSeq
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const raw = await props.ctx.main(PantheonBridge).runAction(
            JSON.stringify({
              directory: effectiveDirectory(),
              action: 'read-memory-search',
              query,
            }),
          )
          if (seq !== memorySearchSeq) return
          const res = JSON.parse(raw) as { ok?: boolean; lines?: string[] }
          setMemorySearchLines(res.ok && Array.isArray(res.lines) ? res.lines : [])
        } catch {
          if (seq === memorySearchSeq) setMemorySearchLines([])
        }
      })()
    }, 300)
    onCleanup(() => clearTimeout(timer))
  })
  const canPickFolder = () => typeof props.ctx.desktop?.pick === 'function'
  let refreshSeq = 0
  let lastHostDir = ''

  const refresh = async () => {
    const seq = ++refreshSeq
    try {
      const hostDir = resolveHostDirectory(props.ctx, props.directory)
      const dir = effectiveDirectory()
      if (hostDir) setActiveDirectory(hostDir)
      else if (dir && !activeDirectory()) setActiveDirectory(dir)
      const raw = await props.ctx.main(PantheonBridge).snapshot(dir)
      if (seq !== refreshSeq) return
      setSharedSnapshot(JSON.parse(raw) as GuiSnapshot)
    } catch {
      /* fail-open when main process bridge is unavailable (e.g. Web) */
    }
  }

  const pickWorkspaceFolder = async () => {
    try {
      const picked =
        (await props.ctx.desktop?.pick?.({
          directory: true,
          title: tr('Select Pantheon workspace folder', 'Selecionar pasta do workspace Pantheon'),
        })) ?? []
      const folder = normalizeWindowsDriveRoot(picked[0] ?? '')
      if (!folder) return
      setManualDirectory(folder)
      setActiveDirectory(folder)
      await refresh()
    } catch (err) {
      setUiError(
        err instanceof Error
          ? err.message
          : tr('Could not pick folder', 'Não foi possível selecionar a pasta'),
      )
    }
  }

  const copyText = (text: string) => {
    try {
      if (typeof props.ctx.system?.copy === 'function') {
        void props.ctx.system.copy(text)
      } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(text)
      }
      setUiNotice(tr('Copied to clipboard', 'Copiado para a área de transferência'))
    } catch {
      /* ignore clipboard error */
    }
  }

  const loadArtifact = async (id: string) => {
    setArtifactError('')
    try {
      const raw = await props.ctx.main(PantheonBridge).runAction(
        JSON.stringify({
          directory: effectiveDirectory(),
          action: 'read-artifact',
          artifactId: id,
        }),
      )
      const res = JSON.parse(raw) as {
        ok: boolean
        title?: string
        path?: string
        lineCount?: number
        bytes?: number
        tasksDone?: number
        tasksTotal?: number
        age?: string
        lines?: ArtifactStyledLine[]
        content?: string
        error?: string
      }
      if (res.ok && res.lines) {
        const meta = sharedSnapshot().artifacts.find((a) => a.id === id)
        setOpenArtifact({
          id,
          title: res.title ?? '',
          path: res.path,
          lineCount: res.lineCount ?? meta?.lineCount,
          bytes: res.bytes ?? meta?.bytes,
          tasksDone: res.tasksDone ?? meta?.tasksDone,
          tasksTotal: res.tasksTotal ?? meta?.tasksTotal,
          age: res.age ?? meta?.age,
          lines: res.lines,
          content: res.content,
        })
      } else setArtifactError(res.error ?? 'error')
    } catch {
      setArtifactError(tr('Could not read the artifact.', 'Não foi possível ler o artefato.'))
    }
  }

  const postBoardText = async (bodyText: string, clearFn: () => void) => {
    const body = bodyText.trim()
    if (!body) return
    try {
      const raw = await props.ctx.main(PantheonBridge).postBoardMessage(
        JSON.stringify({
          directory: effectiveDirectory(),
          channel: draftChannel(),
          body,
        }),
      )
      const res = JSON.parse(raw) as { ok?: boolean; error?: string }
      if (res.ok === false) {
        setUiError(res.error ?? 'Failed to post board message')
        return
      }
      setUiError(null)
      clearFn()
      await refresh()
    } catch (err) {
      setUiError(err instanceof Error ? err.message : 'Board IPC unavailable')
    }
  }

  const sendBoardMsg = async () => postBoardText(draftMsg(), () => setDraftMsg(''))

  const sendQuickReply = async (agent: string) => {
    const raw = quickReply().trim()
    if (!raw) return
    const text = raw.startsWith(`@${agent}`) ? raw : `@${agent} ${raw}`
    await postBoardText(text, () => setQuickReply(''))
  }

  const insertMentionInComposer = (agent: string) => {
    const mention = `@${agent} `
    const composer = props.ctx.screen?.current?.()?.composer
    if (composer && typeof composer.insert === 'function') {
      try {
        composer.insert(mention)
        composer.focus?.()
        return
      } catch {
        /* fall back to clipboard */
      }
    }
    copyText(mention)
  }

  const openSessionTab = (sessionId: string) => {
    const server = resolveServerId(props.ctx)
    if (!server || typeof props.ctx.tabs?.open !== 'function') {
      copyText(sessionId)
      setUiNotice(
        tr(
          `Session ID copied (${sessionId}) — host tabs API unavailable`,
          `ID da sessão copiado (${sessionId}) — API de abas indisponível`,
        ),
      )
      return
    }
    try {
      props.ctx.tabs.open({ server, id: sessionId }, { focus: true })
    } catch {
      copyText(sessionId)
    }
  }

  const toggleRunDrawer = async (id: string, agent?: string) => {
    if (expandedRunId() === id) {
      setExpandedRunId(null)
      return
    }
    setExpandedRunId(id)
    if (runSummaries()[id]) return
    setRunSummaryLoading(true)
    try {
      const raw = await props.ctx.main(PantheonBridge).runAction(
        JSON.stringify({
          directory: effectiveDirectory(),
          action: 'read-session-summary',
          sessionId: id,
          agent,
        }),
      )
      const res = JSON.parse(raw) as { ok?: boolean; summary?: GuiSessionSummary }
      if (res.ok && res.summary) {
        const summary = res.summary
        setRunSummaries((prev) => ({ ...prev, [id]: summary }))
      }
    } catch {
      /* ignore summary fetch error */
    } finally {
      setRunSummaryLoading(false)
    }
  }

  const renderRunDetailDrawer = (id: string) => {
    const summary = () => runSummaries()[id]
    return (
      <div
        style={{
          'margin-top': '6px',
          'padding-top': '8px',
          'border-top': '1px solid var(--border-weak-base, #2e2e32)',
          display: 'flex',
          'flex-direction': 'column',
          gap: '8px',
          cursor: 'default',
        }}
      >
        <Show
          when={summary()}
          fallback={
            <div style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
              {runSummaryLoading()
                ? tr('Loading session summary…', 'Carregando resumo da sessão…')
                : tr('No additional details found.', 'Nenhum detalhe adicional encontrado.')}
            </div>
          }
        >
          {(sum) => {
            const s = sum()
            const copyableSummary = () =>
              [
                `${s.title} (@${s.agent}, ${s.status ?? 'unknown'})`,
                s.model ? `Model: ${s.model}` : '',
                s.promptPreview ? `Task: ${s.promptPreview}` : '',
                s.outputPreview ? `Result: ${s.outputPreview}` : '',
                s.mutatedFiles?.length ? `Files: ${s.mutatedFiles.join(', ')}` : '',
              ]
                .filter(Boolean)
                .join('\n')
            return (
              <>
                <div
                  style={{
                    display: 'flex',
                    'justify-content': 'space-between',
                    'align-items': 'center',
                    'flex-wrap': 'wrap',
                    gap: '6px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      'align-items': 'center',
                      gap: '4px',
                      'flex-wrap': 'wrap',
                    }}
                  >
                    <Show when={s.model}>
                      <span
                        style={{
                          ...badgeStyle('muted'),
                          'font-family': 'var(--font-mono, monospace)',
                        }}
                      >
                        {s.model}
                      </span>
                    </Show>
                    <Show when={(s.tokensIn ?? 0) > 0 || (s.tokensOut ?? 0) > 0}>
                      <span
                        style={{
                          ...badgeStyle('muted'),
                          'font-family': 'var(--font-mono, monospace)',
                        }}
                      >
                        {`${s.tokensIn ?? 0} in · ${s.tokensOut ?? 0} out`}
                      </span>
                    </Show>
                    <Show when={(s.filesChanged ?? 0) > 0}>
                      <span style={badgeStyle('info')}>
                        {`${s.filesChanged} ${tr('files', 'arquivos')}${s.additions || s.deletions ? ` (+${s.additions ?? 0}/-${s.deletions ?? 0})` : ''}`}
                      </span>
                    </Show>
                  </div>
                  <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        copyText(copyableSummary())
                      }}
                      style={pillButtonStyle(false)}
                    >
                      {tr('Copy summary', 'Copiar resumo')}
                    </button>
                    <Show when={s.openableSessionId}>
                      {(sid) => (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            openSessionTab(sid())
                          }}
                          style={pillButtonStyle(true)}
                        >
                          {tr('Open session ↗', 'Abrir sessão ↗')}
                        </button>
                      )}
                    </Show>
                  </div>
                </div>

                <Show when={s.outputPreview}>
                  <div>
                    <div style={sectionLabelStyle}>
                      {tr('What was done / Result', 'O que foi feito / Resultado')}
                    </div>
                    <div
                      style={{
                        'margin-top': '3px',
                        padding: '6px 8px',
                        'border-radius': '6px',
                        background: 'var(--background-weak, rgba(128, 128, 128, 0.08))',
                        'font-size': '11.5px',
                        'white-space': 'pre-wrap',
                        'overflow-wrap': 'anywhere',
                        'line-height': '1.45',
                      }}
                    >
                      {s.outputPreview}
                    </div>
                  </div>
                </Show>

                <Show when={s.promptPreview}>
                  <div>
                    <div style={sectionLabelStyle}>{tr('Task / Prompt', 'Tarefa / Prompt')}</div>
                    <div
                      style={{
                        'margin-top': '3px',
                        'font-size': '11.5px',
                        color: 'var(--text-weak, #888)',
                        'white-space': 'pre-wrap',
                        'overflow-wrap': 'anywhere',
                        'line-height': '1.4',
                      }}
                    >
                      {s.promptPreview}
                    </div>
                  </div>
                </Show>

                <Show when={s.tools.length > 0 || (s.mutatedFiles?.length ?? 0) > 0}>
                  <div>
                    <div style={sectionLabelStyle}>
                      {tr('Tools & Files', 'Ferramentas & Arquivos')}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        'flex-direction': 'column',
                        gap: '4px',
                        'margin-top': '3px',
                      }}
                    >
                      <For each={s.tools.slice(-8)}>
                        {(tool) => (
                          <div
                            style={{
                              display: 'flex',
                              'align-items': 'center',
                              gap: '6px',
                              'flex-wrap': 'wrap',
                              'font-size': '11px',
                            }}
                          >
                            <span
                              style={{
                                ...badgeStyle(tool.status === 'error' ? 'bad' : 'info2'),
                                'font-family': 'var(--font-mono, monospace)',
                              }}
                            >
                              {tool.name}
                            </span>
                            <Show when={tool.target}>
                              <span
                                style={{
                                  'font-family': 'var(--font-mono, monospace)',
                                  color: 'var(--text-weak, #888)',
                                }}
                              >
                                {tool.target}
                              </span>
                            </Show>
                          </div>
                        )}
                      </For>
                      <Show when={(s.mutatedFiles?.length ?? 0) > 0}>
                        <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
                          <For each={s.mutatedFiles ?? []}>
                            {(f) => (
                              <span
                                style={{
                                  ...badgeStyle('muted'),
                                  'font-family': 'var(--font-mono, monospace)',
                                }}
                              >
                                {f}
                              </span>
                            )}
                          </For>
                        </div>
                      </Show>
                    </div>
                  </div>
                </Show>

                <Show when={s.events.length > 0 || s.messages.length > 0}>
                  <div>
                    <div style={sectionLabelStyle}>
                      {tr('Related Events & Board', 'Eventos & Board relacionados')}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        'flex-direction': 'column',
                        gap: '3px',
                        'margin-top': '3px',
                        'font-size': '11px',
                      }}
                    >
                      <For each={s.events.slice(0, 4)}>
                        {(ev) => (
                          <div
                            style={{
                              display: 'flex',
                              gap: '6px',
                              'align-items': 'center',
                              'flex-wrap': 'wrap',
                            }}
                          >
                            <span style={badgeStyle('muted')}>{ev.kind}</span>
                            <span style={{ color: 'var(--text-weak, #888)' }}>{ev.detail}</span>
                          </div>
                        )}
                      </For>
                      <For each={s.messages.slice(0, 4)}>
                        {(m) => (
                          <div
                            style={{
                              display: 'flex',
                              gap: '6px',
                              'align-items': 'center',
                              'flex-wrap': 'wrap',
                            }}
                          >
                            <span
                              style={{
                                ...badgeStyle('info2'),
                                'font-family': 'var(--font-mono, monospace)',
                              }}
                            >
                              {`#${m.seq} @${m.from}`}
                            </span>
                            <span style={{ color: 'var(--text-weak, #888)' }}>{m.body}</span>
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </>
            )
          }}
        </Show>
      </div>
    )
  }

  createEffect(() => {
    const hostDir = resolveHostDirectory(props.ctx, props.directory)
    if (hostDir && hostDir !== lastHostDir) {
      lastHostDir = hostDir
      if (manualDirectory()) setManualDirectory('')
      setActiveDirectory(hostDir)
    } else if (!hostDir) {
      lastHostDir = ''
    }
    const dir = effectiveDirectory()
    if (dir && !hostDir) setActiveDirectory(dir)
    void refresh()
    const timer = setInterval(() => void refresh(), 3000)
    const onFocus = () => void refresh()
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void refresh()
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onFocus)
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    onCleanup(() => {
      clearInterval(timer)
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocus)
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    })
  })

  const maxSeq = createMemo(() => {
    const msgs = sharedSnapshot().messages
    return msgs.length > 0 ? (msgs[msgs.length - 1]?.seq ?? 0) : 0
  })

  const visibleMessages = createMemo(() => {
    const cap = scrubberSeq()
    const msgs = sharedSnapshot().messages
    return cap === null ? msgs : msgs.filter((m) => m.seq <= cap)
  })

  const interactionEdges = createMemo(() => {
    const edges: Array<{
      from: string
      target: string
      seq: number
      tag?: string
      replyToSeq?: number
      timestamp: number
      bodyPreview: string
    }> = []
    for (const m of visibleMessages()) {
      const from = m.from.trim().replace(/^@+/, '') || 'unknown'
      const rawTargets =
        m.mentions.length > 0
          ? m.mentions.map((t) => t.trim().replace(/^@+/, ''))
          : Array.from(m.body.matchAll(/(?:^|[\s(])@([A-Za-z0-9][A-Za-z0-9_-]*)/g), (x) => x[1])
      const seen = new Set<string>()
      const preview = m.body.trim().replace(/\s+/g, ' ').slice(0, 72)
      for (const target of rawTargets) {
        if (!target || seen.has(target)) continue
        seen.add(target)
        edges.push({
          from,
          target,
          seq: m.seq,
          tag: m.tag,
          replyToSeq: m.replyToSeq,
          timestamp: m.timestamp,
          bodyPreview: preview,
        })
      }
    }
    return edges
  })

  const ephemeralWorkers = createMemo(() =>
    visibleMessages().filter((m) => m.ephemeral !== undefined),
  )

  const subagentEvents = createMemo(() =>
    sharedSnapshot().events.filter((ev) => {
      const kind = ev.kind ?? ev.type ?? ''
      return (
        kind === 'subagent:start' ||
        kind === 'subagent:stop' ||
        kind === 'ephemeral:worker' ||
        kind === 'review:verdict' ||
        kind === 'agent:execution:receipt'
      )
    }),
  )

  const uniqueAgents = createMemo(() => {
    const set = new Set<string>(['zeus'])
    for (const m of visibleMessages()) {
      if (m.from && m.from !== 'user') set.add(m.from)
    }
    for (const j of sharedSnapshot().activeJobs) {
      if (j.agent) set.add(j.agent)
    }
    for (const ev of sharedSnapshot().events) {
      const agent = ev.agent?.trim()
      if (agent && agent !== 'pantheon' && agent !== 'ledger' && agent !== 'user') {
        set.add(agent)
      }
    }
    return [...set].slice(0, 10)
  })

  const treeDagLayout = createMemo(() =>
    computeTidyDagLayout({
      events: sharedSnapshot().events,
      messages: visibleMessages(),
      activeJobs: sharedSnapshot().activeJobs,
      steps: sharedSnapshot().steps,
      nodeWidth: 184,
      nodeHeight: 54,
    }),
  )

  const radialDagLayout = createMemo(() => computeRadialHubLayout(treeDagLayout()))
  const activeDagLayout = createMemo(() =>
    dagStyle() === 'radial' ? radialDagLayout() : treeDagLayout(),
  )

  const unifiedActiveCount = createMemo(() => {
    const activeSet = new Set<string>()
    for (const j of sharedSnapshot().activeJobs) {
      if (j.status === 'running') activeSet.add(j.agent.trim().toLowerCase() || j.id)
    }
    for (const n of activeDagLayout().nodes) {
      if (n.status === 'running') activeSet.add(n.id.trim().toLowerCase())
    }
    return activeSet.size
  })

  const selectedNodeInfo = createMemo(() => {
    const id = selectedAgent()
    const node = activeDagLayout().nodes.find((n) => n.id === id) ?? activeDagLayout().nodes[0]
    const nodeId = node?.id ?? id
    const childCount = activeDagLayout().nodes.filter((n) => n.parentId === nodeId).length
    const msgs = visibleMessages()
      .filter((m) => {
        const from = m.from.trim().replace(/^@+/, '')
        const mentions = m.mentions.map((x) => x.trim().replace(/^@+/, ''))
        return from === nodeId || mentions.includes(nodeId)
      })
      .slice(-6)
      .reverse()
    const events = sharedSnapshot()
      .events.filter((ev) => {
        const a = ev.agent?.trim().replace(/^@+/, '')
        const b = ev.baseAgent?.trim().replace(/^@+/, '')
        const r = ev.role?.trim().replace(/^@+/, '')
        return a === nodeId || b === nodeId || r === nodeId
      })
      .slice(-6)
      .reverse()
    const matchingJobs = sharedSnapshot().activeJobs.filter(
      (j) => j.agent.trim().toLowerCase() === nodeId.toLowerCase(),
    )
    const matchingSteps = sharedSnapshot().steps.filter(
      (st) => st.agent.trim().toLowerCase() === nodeId.toLowerCase(),
    )
    const matchingAttention = sharedSnapshot().attention.filter(
      (att) => att.agent.trim().toLowerCase() === nodeId.toLowerCase(),
    )
    const matchingChildSession = matchingJobs.find((j) => j.id.startsWith('ses_'))
    const rosterEntry = OLYMPUS_ROSTER_INFO.find((r) => r.id === nodeId)
    const roleSummary = rosterEntry ? tr(rosterEntry.en, rosterEntry.pt) : ''
    const mentionCount = interactionEdges().filter(
      (e) => e.from === nodeId || e.target === nodeId,
    ).length
    return {
      id: nodeId,
      label: node?.label ?? nodeId,
      status: node?.status ?? ('idle' as TidyDagNodeStatus),
      nodeKind: node?.nodeKind ?? 'agent',
      taskPreview: node?.taskPreview || roleSummary,
      roleSummary,
      childCount,
      mentionCount,
      msgs,
      events,
      matchingJobs,
      matchingSteps,
      matchingAttention,
      matchingChildSession,
    }
  })

  const dagSummaryCounts = createMemo(() => {
    const nodes = activeDagLayout().nodes
    return {
      total: nodes.length,
      active: unifiedActiveCount(),
      done: nodes.filter((n) => n.status === 'done').length,
      blocked: nodes.filter((n) => n.status === 'blocked').length,
    }
  })

  const dagStatusColor = (status: TidyDagNodeStatus): string => {
    const a = guiAccents()
    switch (status) {
      case 'root':
        return a.info
      case 'running':
        return a.info2
      case 'done':
        return a.ok
      case 'blocked':
        return a.bad
      default:
        return a.muted
    }
  }

  const totalCost = createMemo(() =>
    sharedSnapshot().activeJobs.reduce((sum, j) => sum + (Number.isFinite(j.cost) ? j.cost : 0), 0),
  )

  return (
    <div
      style={{
        display: 'flex',
        'flex-direction': 'column',
        gap: '10px',
        padding: '12px',
        'font-size': '12px',
        height: '100%',
        'min-height': 0,
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          'flex-shrink': 0,
          'flex-wrap': 'wrap',
          'justify-content': 'space-between',
          'align-items': 'center',
          gap: '8px',
          'border-bottom': '1px solid var(--border-weak-base, #2e2e32)',
          'padding-bottom': '8px',
        }}
      >
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'min-width': 0 }}>
          {renderPantheonBrandMark(18)}
          <span style={{ 'font-weight': 600, 'font-size': '13px' }}>Pantheon Cockpit</span>
          <span style={{ ...badgeStyle('muted'), 'font-family': 'var(--font-mono, monospace)' }}>
            {`v${resolveRunningVersion()}`}
          </span>
          <span
            title={sharedSnapshot().workspaceDirectory || effectiveDirectory() || ''}
            style={{
              ...badgeStyle(sharedSnapshot().workspaceMissing ? 'warn' : 'muted'),
              'font-family': 'var(--font-mono, monospace)',
              'max-width': '180px',
              overflow: 'hidden',
              'text-overflow': 'ellipsis',
              display: 'inline-block',
            }}
          >
            {sharedSnapshot().workspaceDirectory || effectiveDirectory() || '—'}
          </span>
          <Show when={canPickFolder()}>
            <button
              type="button"
              onClick={() => void pickWorkspaceFolder()}
              style={pillButtonStyle(Boolean(manualDirectory()))}
            >
              {tr('Pick folder', 'Trocar pasta')}
            </button>
          </Show>
          <Show when={Boolean(manualDirectory())}>
            <button
              type="button"
              title={tr('Reset manual folder override', 'Restaurar pasta da sessão')}
              onClick={() => {
                setManualDirectory('')
                void refresh()
              }}
              style={pillButtonStyle(false)}
            >
              ×
            </button>
          </Show>
        </div>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
          <span style={badgeStyle(unifiedActiveCount() > 0 ? 'ok' : 'muted')}>
            <span>●</span>
            {`${unifiedActiveCount()} ${tr('active', 'ativos')}`}
          </span>
          <Show when={totalCost() > 0}>
            <span style={{ ...badgeStyle('muted'), 'font-family': 'var(--font-mono, monospace)' }}>
              {`$${totalCost().toFixed(2)}`}
            </span>
          </Show>
          <button type="button" onClick={() => void refresh()} style={pillButtonStyle(false)}>
            {tr('Refresh', 'Atualizar')}
          </button>
        </div>
      </div>

      {/* Error banner */}
      <Show when={uiError() !== null}>
        <div
          style={{
            display: 'flex',
            'flex-shrink': 0,
            'justify-content': 'space-between',
            'align-items': 'center',
            padding: '6px 8px',
            'border-radius': '4px',
            border: `1px solid ${guiAccents().bad}`,
            color: guiAccents().bad,
          }}
        >
          <span>{uiError()}</span>
          <button
            type="button"
            onClick={() => setUiError(null)}
            style={{
              border: 'none',
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
            }}
          >
            ✕
          </button>
        </div>
      </Show>

      {/* Sub-tabs */}
      <div
        style={{
          display: 'flex',
          'flex-shrink': 0,
          gap: '14px',
          'overflow-x': 'auto',
          'overflow-y': 'hidden',
          'scrollbar-width': 'none',
          'border-bottom': '1px solid var(--border-weak-base, #2e2e32)',
        }}
      >
        {(
          [
            ['topology', tr('Team & Flow', 'Equipe & Fluxo'), null],
            ['board', tr('Team Board', 'Mural da Equipe'), sharedSnapshot().messages.length],
            [
              'ephemeral',
              tr('Runs & Subagents', 'Execuções & Subagentes'),
              sharedSnapshot().activeJobs.length,
            ],
            [
              'flightdeck',
              tr('Safety & Steps', 'Segurança & Passos'),
              sharedSnapshot().attention.length > 0 ? sharedSnapshot().attention.length : null,
            ],
            ['artifacts', tr('Docs & Plans', 'Docs & Planos'), sharedSnapshot().artifacts.length],
            ['settings', tr('Settings & Costs', 'Config & Custos'), null],
          ] as const
        ).map(([id, label, count]) => (
          <button
            type="button"
            onClick={() => setSubTab(id)}
            style={{
              display: 'inline-flex',
              'align-items': 'center',
              gap: '6px',
              padding: '4px 2px 8px',
              border: 'none',
              'border-bottom':
                subTab() === id ? `2px solid ${guiAccents().info}` : '2px solid transparent',
              background: 'transparent',
              color: 'inherit',
              opacity: subTab() === id ? 1 : 0.7,
              'font-weight': subTab() === id ? 600 : 400,
              'white-space': 'nowrap',
              'flex-shrink': 0,
              cursor: 'pointer',
            }}
          >
            <span>{label}</span>
            <Show when={count !== null}>
              <span style={badgeStyle(subTab() === id ? 'info' : 'muted')}>{count}</span>
            </Show>
          </button>
        ))}
      </div>

      {/* Tab 1: Olympus Topology (DAG + Timeline + Interactions) */}
      <Show when={subTab() === 'topology'}>
        <div
          ref={attachSplitObserver}
          style={{
            flex: 1,
            'min-height': 0,
            display: 'flex',
            'flex-direction': 'column',
            gap: '8px',
            overflow: 'hidden',
          }}
        >
          <div style={{ 'font-size': '11px', color: 'var(--text-weak, #888)', 'flex-shrink': 0 }}>
            {tr(
              'Click any agent to inspect active work, messages, and quick actions.',
              'Clique em qualquer agente para ver tarefas ativas, mensagens e ações rápidas.',
            )}
          </div>
          {/* 1-Row Merged Topology Toolbar */}
          <div
            style={{
              display: 'flex',
              'flex-shrink': 0,
              'flex-wrap': 'wrap',
              'justify-content': 'space-between',
              'align-items': 'center',
              gap: '6px',
            }}
          >
            <div
              style={{ display: 'flex', 'align-items': 'center', gap: '4px', 'flex-wrap': 'wrap' }}
            >
              <button
                type="button"
                onClick={() => {
                  setTopoView('dag')
                  setDagStyle('radial')
                }}
                style={pillButtonStyle(topoView() === 'dag' && dagStyle() === 'radial')}
              >
                {tr('Radial', 'Radial')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTopoView('dag')
                  setDagStyle('tree')
                }}
                style={pillButtonStyle(topoView() === 'dag' && dagStyle() === 'tree')}
              >
                {tr('Hierarchy', 'Hierarquia')}
              </button>
              <button
                type="button"
                onClick={() => setTopoView('gantt')}
                style={pillButtonStyle(topoView() === 'gantt')}
              >
                {tr('Timeline', 'Cronologia')}
              </button>
              <button
                type="button"
                onClick={() => setTopoView('interactions')}
                title={tr(
                  'Agent handoffs and @mention flow',
                  'Trocas e fluxo de @menções entre agentes',
                )}
                style={pillButtonStyle(topoView() === 'interactions')}
              >
                {tr('Interactions', 'Interações')}
              </button>
              <Show when={maxSeq() > 0}>
                <div
                  style={{
                    display: 'inline-flex',
                    'align-items': 'center',
                    gap: '6px',
                    'margin-left': '4px',
                  }}
                >
                  <input
                    type="range"
                    min={0}
                    max={maxSeq()}
                    value={scrubberSeq() ?? maxSeq()}
                    onInput={(e) => {
                      const val = Number(e.currentTarget.value)
                      setScrubberSeq(val >= maxSeq() ? null : val)
                    }}
                    style={{ width: '90px' }}
                  />
                  <span style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
                    {scrubberSeq() === null
                      ? `#${maxSeq()} · ${tr('Live', 'Ao vivo')}`
                      : `#${scrubberSeq()}/${maxSeq()}`}
                  </span>
                </div>
              </Show>
            </div>
            <Show when={topoView() === 'dag'}>
              <div style={{ display: 'flex', 'align-items': 'center', gap: '4px' }}>
                <button
                  type="button"
                  onClick={() => setDagZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
                  style={pillButtonStyle(false)}
                >
                  -
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDagZoom(1)
                    setPanX(0)
                    setPanY(0)
                  }}
                  style={{
                    ...pillButtonStyle(false),
                    'font-family': 'var(--font-mono, monospace)',
                  }}
                >
                  {`${Math.round(dagZoom() * 100)}%`}
                </button>
                <button
                  type="button"
                  onClick={() => setDagZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
                  style={pillButtonStyle(false)}
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDagZoom(0.85)
                    setPanX(0)
                    setPanY(0)
                  }}
                  style={pillButtonStyle(false)}
                >
                  {tr('Fit', 'Ajustar')}
                </button>
              </div>
            </Show>
          </div>

          {/* Slim Interactive KPI Strip */}
          <div
            style={{
              display: 'grid',
              'flex-shrink': 0,
              'grid-template-columns': 'repeat(auto-fit, minmax(76px, 1fr))',
              gap: '6px',
            }}
          >
            {(
              [
                [
                  tr('Agents', 'Agentes'),
                  String(dagSummaryCounts().total),
                  'muted' as GuiBadgeTone,
                  () => setBottomTab('members'),
                ],
                [
                  tr('Active', 'Ativos'),
                  String(dagSummaryCounts().active),
                  dagSummaryCounts().active > 0
                    ? ('info2' as GuiBadgeTone)
                    : ('muted' as GuiBadgeTone),
                  () => setSubTab('ephemeral'),
                ],
                [
                  tr('Done', 'Concluídos'),
                  String(dagSummaryCounts().done),
                  dagSummaryCounts().done > 0 ? ('ok' as GuiBadgeTone) : ('muted' as GuiBadgeTone),
                  () => {
                    const snap = sharedSnapshot()
                    setSubTab(
                      snap.steps.length > 0
                        ? 'flightdeck'
                        : snap.activeJobs.length > 0 || subagentEvents().length > 0
                          ? 'ephemeral'
                          : 'board',
                    )
                  },
                ],
                [
                  tr('Blocked', 'Bloqueados'),
                  String(dagSummaryCounts().blocked),
                  dagSummaryCounts().blocked > 0
                    ? ('bad' as GuiBadgeTone)
                    : ('muted' as GuiBadgeTone),
                  () => {
                    const snap = sharedSnapshot()
                    setSubTab(
                      snap.attention.length > 0 ||
                        snap.steps.some((s) => s.state === 'blocked' || s.state === 'rolled_back')
                        ? 'flightdeck'
                        : snap.activeJobs.some((j) => j.status === 'error' || j.status === 'failed')
                          ? 'ephemeral'
                          : 'board',
                    )
                  },
                ],
                ['Board', `#${maxSeq()}`, 'muted' as GuiBadgeTone, () => setSubTab('board')],
                [
                  tr('Cost', 'Custo'),
                  `$${totalCost().toFixed(2)}`,
                  'muted' as GuiBadgeTone,
                  () => setSubTab('settings'),
                ],
              ] as const
            ).map(([label, val, tone, onClick]) => (
              <button
                type="button"
                onClick={onClick}
                style={{
                  padding: '5px 8px',
                  'border-radius': '6px',
                  background: 'var(--surface-base, transparent)',
                  border: '1px solid var(--border-weak-base, #2e2e32)',
                  color: 'inherit',
                  display: 'flex',
                  'justify-content': 'space-between',
                  'align-items': 'center',
                  gap: '4px',
                  cursor: 'pointer',
                }}
              >
                <span
                  style={{
                    'font-size': '10px',
                    'text-transform': 'uppercase',
                    'letter-spacing': '0.04em',
                    color: 'var(--text-weak, #888)',
                  }}
                >
                  {label}
                </span>
                <span
                  style={{
                    'font-family': 'var(--font-mono, monospace)',
                    'font-weight': 700,
                    color: tone === 'muted' ? 'inherit' : guiAccents()[tone],
                  }}
                >
                  {val}
                </span>
              </button>
            ))}
          </div>

          <Show when={topoView() === 'gantt'}>
            <div
              style={{
                flex: 1,
                'min-height': 0,
                'overflow-y': 'auto',
                display: 'flex',
                'flex-direction': 'column',
                gap: '8px',
              }}
            >
              <Show
                when={sharedSnapshot().activeJobs.length > 0}
                fallback={
                  <For
                    each={uniqueAgents()}
                    fallback={
                      <div style={{ ...cardStyle, color: 'var(--text-weak, #888)' }}>
                        {tr(
                          'No worker runs or timeline events recorded yet.',
                          'Nenhuma execução de worker ou evento de linha do tempo registrado ainda.',
                        )}
                      </div>
                    }
                  >
                    {(agent) => {
                      const liveNode = () => activeDagLayout().nodes.find((n) => n.id === agent)
                      const status = () => liveNode()?.status ?? 'idle'
                      return (
                        <div style={{ ...cardStyle, padding: '8px 12px' }}>
                          <div style={rowStyle}>
                            <span style={badgeStyle(agent === 'zeus' ? 'info' : 'info2')}>
                              {`@${agent}`}
                            </span>
                            <span
                              style={badgeStyle(
                                status() === 'running'
                                  ? 'info2'
                                  : status() === 'done'
                                    ? 'ok'
                                    : status() === 'blocked'
                                      ? 'bad'
                                      : 'muted',
                              )}
                            >
                              {guiStatusLabel(status())}
                            </span>
                          </div>
                        </div>
                      )
                    }}
                  </For>
                }
              >
                <For each={sharedSnapshot().activeJobs}>
                  {(job) => (
                    <div style={{ ...cardStyle, padding: '8px 12px', gap: '4px' }}>
                      <div style={rowStyle}>
                        <div
                          style={{
                            display: 'flex',
                            'align-items': 'center',
                            gap: '6px',
                            'min-width': 0,
                          }}
                        >
                          <span style={badgeStyle(job.agent === 'zeus' ? 'info' : 'info2')}>
                            {`@${job.agent}`}
                          </span>
                          <span
                            style={{
                              'font-weight': 600,
                              overflow: 'hidden',
                              'text-overflow': 'ellipsis',
                              'white-space': 'nowrap',
                            }}
                          >
                            {job.title || job.id.slice(0, 12)}
                          </span>
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            'align-items': 'center',
                            gap: '6px',
                            'flex-shrink': 0,
                          }}
                        >
                          <Show when={job.updatedAt}>
                            <span style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
                              {formatGuiRelativeTime(job.updatedAt)}
                            </span>
                          </Show>
                          <span
                            style={badgeStyle(
                              job.status === 'running'
                                ? 'info2'
                                : job.status === 'error' || job.status === 'failed'
                                  ? 'bad'
                                  : job.status === 'completed' || job.status === 'done'
                                    ? 'ok'
                                    : 'muted',
                            )}
                          >
                            {guiStatusLabel(job.status)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Show>

          <Show when={topoView() === 'interactions'}>
            <div
              style={{
                flex: 1,
                'min-height': 0,
                'overflow-y': 'auto',
                display: 'flex',
                'flex-direction': 'column',
                gap: '8px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  'justify-content': 'space-between',
                  'align-items': 'center',
                  color: 'var(--text-weak, #888)',
                  'font-size': '11px',
                }}
              >
                <span>
                  {`${interactionEdges().length} ${tr('@mention edges', 'arestas @mention')} · ${visibleMessages().length}/${sharedSnapshot().messages.length} ${tr('msgs up to', 'msgs até')} #${scrubberSeq() ?? maxSeq()}`}
                </span>
                <Show when={scrubberSeq() !== null}>
                  <button
                    type="button"
                    onClick={() => setScrubberSeq(null)}
                    style={pillButtonStyle(false)}
                  >
                    {tr('Live', 'Ao vivo')}
                  </button>
                </Show>
              </div>
              <For
                each={interactionEdges()}
                fallback={
                  <div style={{ ...cardStyle, color: 'var(--text-weak, #888)' }}>
                    {tr(
                      'No @mention interactions up to this #seq.',
                      'Nenhuma interação @mention até este #seq.',
                    )}
                  </div>
                }
              >
                {(edge) => {
                  const tone: GuiBadgeTone =
                    edge.tag === 'done'
                      ? 'ok'
                      : edge.tag === 'blocker' || edge.tag === 'deadlock'
                        ? 'bad'
                        : edge.tag === 'claim' || edge.tag === 'handoff'
                          ? 'warn'
                          : 'info2'
                  return (
                    <div style={{ ...cardStyle, padding: '8px 10px', gap: '4px' }}>
                      <div style={rowStyle}>
                        <span style={{ 'font-family': 'var(--font-mono, monospace)' }}>
                          {`#${edge.seq} ${edge.from} → @${edge.target}`}
                          {edge.replyToSeq !== undefined ? ` (re:#${edge.replyToSeq})` : ''}
                        </span>
                        <Show when={edge.tag}>
                          <span style={badgeStyle(tone)}>{edge.tag}</span>
                        </Show>
                      </div>
                      <Show when={edge.bodyPreview.length > 0}>
                        <div style={{ color: 'var(--text-weak, #888)', 'font-size': '11px' }}>
                          {edge.bodyPreview}
                        </div>
                      </Show>
                    </div>
                  )
                }}
              </For>
            </div>
          </Show>

          <Show when={topoView() === 'dag'}>
            <div
              style={{
                flex: 1,
                'min-height': 0,
                display: 'flex',
                'flex-direction': isWideSplit() ? 'row' : 'column',
                gap: '8px',
                overflow: 'hidden',
              }}
            >
              {/* biome-ignore lint/a11y/noStaticElementInteractions: interactive pan/wheel-zoom graph canvas */}
              <div
                onWheel={(e) => {
                  e.preventDefault()
                  const delta = e.deltaY < 0 ? 0.1 : -0.1
                  setDagZoom((z) => Math.min(2.2, Math.max(0.4, Number((z + delta).toFixed(2)))))
                }}
                onMouseDown={(e) => {
                  const target = e.target as Element | null
                  if (target?.closest('g[role="button"], button')) return
                  setIsPanning(true)
                  panStartX = e.clientX
                  panStartY = e.clientY
                  panOriginX = panX()
                  panOriginY = panY()
                }}
                onMouseMove={(e) => {
                  if (!isPanning()) return
                  setPanX(panOriginX + (e.clientX - panStartX))
                  setPanY(panOriginY + (e.clientY - panStartY))
                }}
                onMouseUp={() => setIsPanning(false)}
                onMouseLeave={() => setIsPanning(false)}
                style={{
                  position: 'relative',
                  flex: 1,
                  'min-width': 0,
                  'min-height': '160px',
                  overflow: 'hidden',
                  cursor: isPanning() ? 'grabbing' : 'grab',
                  'user-select': 'none',
                  border: '1px solid var(--border-weak-base, #2e2e32)',
                  'border-radius': '8px',
                  'background-color': guiIsLight()
                    ? 'var(--background-base, #f5f3ff)'
                    : 'var(--background-base, #0b1020)',
                  'background-image': guiIsLight()
                    ? 'radial-gradient(rgba(91, 70, 229, 0.12) 1px, transparent 1px)'
                    : 'radial-gradient(rgba(168, 150, 255, 0.10) 1px, transparent 1px)',
                  'background-size': '18px 18px',
                  padding: '8px',
                }}
              >
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    'align-items': 'center',
                    'justify-content': 'center',
                    transform: `translate(${panX()}px, ${panY()}px) scale(${dagZoom()})`,
                    'transform-origin': 'center center',
                    transition: isPanning() ? 'none' : 'transform 80ms ease-out',
                  }}
                >
                  <svg
                    width={activeDagLayout().width}
                    height={activeDagLayout().height}
                    viewBox={`0 0 ${activeDagLayout().width} ${activeDagLayout().height}`}
                    style={{ display: 'block', overflow: 'visible' }}
                  >
                    <title>{tr('Olympus Topology DAG', 'Topologia Olympus (DAG)')}</title>
                    <style>{`
                      @keyframes pantheonDashFlow {
                        to { stroke-dashoffset: -20; }
                      }
                      @keyframes pantheonPulse {
                        0%, 100% { opacity: 0.22; }
                        50% { opacity: 0.78; }
                      }
                    `}</style>
                    {/* Parent-child tree/radial edges */}
                    <For each={activeDagLayout().edges}>
                      {(edge) => {
                        const stroke = dagStatusColor(edge.status)
                        const isActive = edge.status === 'running'
                        const pathD =
                          dagStyle() === 'radial'
                            ? (() => {
                                const mx = (edge.x1 + edge.x2) / 2
                                const my = (edge.y1 + edge.y2) / 2
                                const dx = edge.x2 - edge.x1
                                const dy = edge.y2 - edge.y1
                                const cx = mx - dy * 0.08
                                const cy = my + dx * 0.08
                                return `M ${edge.x1} ${edge.y1} Q ${cx} ${cy}, ${edge.x2} ${edge.y2}`
                              })()
                            : (() => {
                                const midY = (edge.y1 + edge.y2) / 2
                                return `M ${edge.x1} ${edge.y1} C ${edge.x1} ${midY}, ${edge.x2} ${midY}, ${edge.x2} ${edge.y2}`
                              })()
                        return (
                          <path
                            d={pathD}
                            fill="none"
                            stroke={stroke}
                            stroke-width={isActive ? '2' : '1.6'}
                            stroke-dasharray={isActive ? '6 4' : undefined}
                            opacity="0.88"
                            style={
                              isActive
                                ? { animation: 'pantheonDashFlow 1s linear infinite' }
                                : undefined
                            }
                          />
                        )
                      }}
                    </For>

                    {/* Subtle dashed @mention cross-edges in radial mode */}
                    <Show when={dagStyle() === 'radial'}>
                      <For each={interactionEdges().slice(-24)}>
                        {(edge) => {
                          const fromNode = activeDagLayout().nodes.find((n) => n.id === edge.from)
                          const toNode = activeDagLayout().nodes.find((n) => n.id === edge.target)
                          if (!fromNode || !toNode || fromNode.id === toNode.id) return null
                          if (toNode.parentId === fromNode.id || fromNode.parentId === toNode.id) {
                            return null
                          }
                          const x1 = fromNode.x + fromNode.width / 2
                          const y1 = fromNode.y + fromNode.height / 2
                          const x2 = toNode.x + toNode.width / 2
                          const y2 = toNode.y + toNode.height / 2
                          return (
                            <path
                              d={`M ${x1} ${y1} Q ${(x1 + x2) / 2} ${(y1 + y2) / 2 - 22}, ${x2} ${y2}`}
                              fill="none"
                              stroke={guiAccents().muted}
                              stroke-width="1"
                              stroke-dasharray="4 4"
                              opacity="0.45"
                            />
                          )
                        }}
                      </For>
                    </Show>

                    {/* Richer clickable node cards with task/role preview */}
                    <For each={activeDagLayout().nodes}>
                      {(node) => {
                        const stroke = dagStatusColor(node.status)
                        const isSelected = () => selectedAgent() === node.id
                        const isActive = node.status === 'running'
                        const isSubordinate = node.nodeKind === 'worker' || node.nodeKind === 'step'
                        const label =
                          node.id === 'zeus'
                            ? tr('zeus', 'zeus')
                            : node.label.length > 15
                              ? `${node.label.slice(0, 14)}…`
                              : node.label
                        const rosterFallback = OLYMPUS_ROSTER_INFO.find((r) => r.id === node.id)
                        const rawPreview =
                          node.taskPreview ||
                          (rosterFallback ? tr(rosterFallback.en, rosterFallback.pt) : node.status)
                        const subtitle =
                          rawPreview.length > 26 ? `${rawPreview.slice(0, 25)}…` : rawPreview
                        return (
                          // biome-ignore lint/a11y/useSemanticElements: SVG <g> represents interactive graph node
                          <g
                            role="button"
                            tabIndex={0}
                            onClick={() => setSelectedAgent(node.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') setSelectedAgent(node.id)
                            }}
                            style={{ cursor: 'pointer' }}
                          >
                            <title>{`${node.id} (${node.status}): ${rawPreview}`}</title>
                            <Show when={isActive}>
                              <rect
                                x={node.x - 4}
                                y={node.y - 4}
                                width={node.width + 8}
                                height={node.height + 8}
                                rx="11"
                                fill="none"
                                stroke={stroke}
                                stroke-width="1.5"
                                style={{ animation: 'pantheonPulse 1.8s ease-in-out infinite' }}
                              />
                            </Show>
                            <rect
                              x={node.x}
                              y={node.y}
                              width={node.width}
                              height={node.height}
                              rx="8"
                              fill={
                                guiIsLight() ? 'var(--surface-raised-base, #ffffff)' : '#0b1020'
                              }
                              stroke={isSelected() ? guiAccents().info : stroke}
                              stroke-dasharray={isSubordinate ? '4 2' : undefined}
                              stroke-width={isSelected() ? '2.5' : node.id === 'zeus' ? '2' : '1.4'}
                            />
                            {renderMythEmblem(node.id, node.x + 8, node.y + 9, stroke)}
                            <text
                              x={node.x + 25}
                              y={node.y + 19}
                              fill="currentColor"
                              font-size={node.id === 'zeus' ? '12' : '11'}
                              font-weight={node.id === 'zeus' || isSelected() ? '600' : '500'}
                            >
                              {label}
                            </text>
                            <circle
                              cx={node.x + node.width - 48}
                              cy={node.y + 15}
                              r="3"
                              fill={stroke}
                            />
                            <text
                              x={node.x + node.width - 42}
                              y={node.y + 18}
                              fill={stroke}
                              font-size="9.5"
                              font-family="monospace"
                            >
                              {guiStatusLabel(node.status)}
                            </text>
                            <text
                              x={node.x + 10}
                              y={node.y + 39}
                              fill={guiAccents().muted}
                              font-size="9.5"
                            >
                              {subtitle}
                            </text>
                          </g>
                        )
                      }}
                    </For>
                  </svg>
                </div>
              </div>

              {/* Resizable split-pane handle in stacked mode */}
              <Show when={!isWideSplit()}>
                {/* biome-ignore lint/a11y/noStaticElementInteractions: draggable split-pane divider */}
                <div
                  onMouseDown={startBottomResize}
                  title={tr('Drag to resize panel', 'Arraste para redimensionar')}
                  style={{
                    height: '6px',
                    cursor: 'row-resize',
                    background: 'rgba(148, 163, 184, 0.16)',
                    'border-radius': '3px',
                    width: '100%',
                    'flex-shrink': 0,
                  }}
                />
              </Show>

              {/* Actionable 3-Tab Inspector */}
              <div
                style={{
                  width: isWideSplit() ? '340px' : '100%',
                  height: isWideSplit() ? '100%' : `${Math.max(220, bottomHeight())}px`,
                  'min-height': isWideSplit() ? '0' : '220px',
                  'border-radius': '8px',
                  border: '1px solid var(--border-weak-base, #2e2e32)',
                  background: guiIsLight()
                    ? 'var(--surface-base, rgba(245, 243, 255, 0.92))'
                    : 'rgba(11, 16, 32, 0.78)',
                  padding: '10px',
                  display: 'flex',
                  'flex-direction': 'column',
                  gap: '8px',
                  overflow: 'hidden',
                  'flex-shrink': 0,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    'flex-shrink': 0,
                    'justify-content': 'space-between',
                    'align-items': 'center',
                    gap: '6px',
                    'flex-wrap': 'wrap',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      'align-items': 'center',
                      gap: '4px',
                      'flex-wrap': 'wrap',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setBottomTab('summary')}
                      style={pillButtonStyle(bottomTab() === 'summary')}
                    >
                      {tr('Summary & Actions', 'Resumo & Ações')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBottomTab('inspector')}
                      style={pillButtonStyle(bottomTab() === 'inspector')}
                    >
                      {`${tr('Messages', 'Mensagens')} (${selectedNodeInfo().msgs.length})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBottomTab('members')}
                      style={pillButtonStyle(bottomTab() === 'members')}
                    >
                      {tr('Team & Roles', 'Equipe & Papéis')}
                    </button>
                  </div>
                </div>

                {/* Inspector Tab 1: Summary & Actions */}
                <Show when={bottomTab() === 'summary'}>
                  <div
                    style={{
                      flex: 1,
                      'min-height': 0,
                      'overflow-y': 'auto',
                      display: 'flex',
                      'flex-direction': 'column',
                      gap: '8px',
                    }}
                  >
                    <div style={{ ...cardStyle, padding: '8px 10px', gap: '4px' }}>
                      <div style={rowStyle}>
                        <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                          <span
                            style={{
                              'font-weight': 700,
                              'font-family': 'var(--font-mono, monospace)',
                            }}
                          >
                            {`@${selectedNodeInfo().id}`}
                          </span>
                          <span
                            style={badgeStyle(
                              selectedNodeInfo().status === 'running'
                                ? 'info2'
                                : selectedNodeInfo().status === 'done'
                                  ? 'ok'
                                  : selectedNodeInfo().status === 'blocked'
                                    ? 'bad'
                                    : selectedNodeInfo().status === 'root'
                                      ? 'warn'
                                      : 'muted',
                            )}
                          >
                            {guiStatusLabel(selectedNodeInfo().status)}
                          </span>
                          <Show when={selectedNodeInfo().nodeKind !== 'agent'}>
                            <span style={badgeStyle('muted')}>{selectedNodeInfo().nodeKind}</span>
                          </Show>
                        </div>
                        <span style={{ 'font-size': '10.5px', color: 'var(--text-weak, #888)' }}>
                          {`${selectedNodeInfo().mentionCount} msgs · ${selectedNodeInfo().childCount} ${tr('children', 'filhos')}`}
                        </span>
                      </div>
                      <Show when={selectedNodeInfo().taskPreview}>
                        <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                          {selectedNodeInfo().taskPreview}
                        </div>
                      </Show>
                    </div>

                    <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={() => insertMentionInComposer(selectedNodeInfo().id)}
                        style={pillButtonStyle(false)}
                      >
                        {tr(
                          `Insert @${selectedNodeInfo().id} in chat`,
                          `Inserir @${selectedNodeInfo().id} no chat`,
                        )}
                      </button>
                      <Show when={selectedNodeInfo().matchingChildSession}>
                        {(sess) => (
                          <button
                            type="button"
                            onClick={() => openSessionTab(sess().id)}
                            style={pillButtonStyle(false)}
                          >
                            {tr('Open session ↗', 'Abrir sessão ↗')}
                          </button>
                        )}
                      </Show>
                      <button
                        type="button"
                        onClick={() => setSubTab('board')}
                        style={pillButtonStyle(false)}
                      >
                        {tr('View in Board', 'Ver no Board')}
                      </button>
                    </div>

                    <Show when={selectedNodeInfo().matchingAttention.length > 0}>
                      <div style={sectionLabelStyle}>
                        {tr('Attention & Blockers', 'Atenção & Bloqueios')}
                      </div>
                      <For each={selectedNodeInfo().matchingAttention.slice(0, 3)}>
                        {(att) => (
                          <div
                            style={{
                              ...cardStyle,
                              padding: '6px 8px',
                              'border-left': `3px solid ${guiAccents().bad}`,
                              gap: '2px',
                            }}
                          >
                            <div style={{ 'font-weight': 600, 'font-size': '11px' }}>
                              {`[${att.category}] ${att.title}`}
                            </div>
                            <div style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
                              {att.detail}
                            </div>
                          </div>
                        )}
                      </For>
                    </Show>

                    <Show when={selectedNodeInfo().matchingSteps.length > 0}>
                      <div style={sectionLabelStyle}>{tr('Steps', 'Passos')}</div>
                      <For each={selectedNodeInfo().matchingSteps.slice(0, 3)}>
                        {(st) => (
                          <div style={{ ...cardStyle, padding: '6px 8px', gap: '2px' }}>
                            <div style={rowStyle}>
                              <span
                                style={{
                                  'font-family': 'var(--font-mono, monospace)',
                                  'font-size': '11px',
                                  'font-weight': 600,
                                }}
                              >
                                {st.stepKey}
                              </span>
                              <span
                                style={badgeStyle(
                                  st.state === 'done'
                                    ? 'ok'
                                    : st.state === 'blocked'
                                      ? 'bad'
                                      : 'info2',
                                )}
                              >
                                {st.state}
                              </span>
                            </div>
                            <div style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
                              {st.objective}
                            </div>
                          </div>
                        )}
                      </For>
                    </Show>

                    <Show when={selectedNodeInfo().matchingJobs.length > 0}>
                      <div style={sectionLabelStyle}>{tr('Child Runs', 'Execuções')}</div>
                      <For each={selectedNodeInfo().matchingJobs.slice(0, 3)}>
                        {(job) => (
                          <div style={{ ...cardStyle, padding: '6px 8px' }}>
                            <div style={rowStyle}>
                              <span style={{ 'font-size': '11px', 'font-weight': 500 }}>
                                {job.title || job.id.slice(0, 12)}
                              </span>
                              <span
                                style={badgeStyle(
                                  job.status === 'running'
                                    ? 'info2'
                                    : job.status === 'error'
                                      ? 'bad'
                                      : 'ok',
                                )}
                              >
                                {job.status}
                              </span>
                            </div>
                          </div>
                        )}
                      </For>
                    </Show>

                    <Show when={sharedSnapshot().outcomeThreads.groups.length > 0}>
                      <div style={sectionLabelStyle}>
                        {tr('Goals & Workstreams', 'Objetivos & Frentes')}
                      </div>
                      <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                        <For each={sharedSnapshot().outcomeThreads.groups.slice(0, 3)}>
                          {(grp) => (
                            <div style={{ ...cardStyle, padding: '6px 8px', gap: '3px' }}>
                              <div style={rowStyle}>
                                <span style={{ 'font-size': '11px', 'font-weight': 600 }}>
                                  {grp.goal}
                                </span>
                                <span
                                  style={badgeStyle(
                                    grp.statusTag === 'done'
                                      ? 'ok'
                                      : grp.statusTag === 'blocker' || grp.statusTag === 'deadlock'
                                        ? 'bad'
                                        : 'info2',
                                  )}
                                >
                                  {`#${grp.latestSeq} · ${grp.messageCount}m`}
                                </span>
                              </div>
                              <Show when={grp.workstreams.length > 0}>
                                <div
                                  style={{
                                    'font-size': '10px',
                                    color: 'var(--text-weak, #888)',
                                    'font-family': 'var(--font-mono, monospace)',
                                  }}
                                >
                                  {grp.workstreams.join(' · ')}
                                </div>
                              </Show>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>

                    <Show when={sharedSnapshot().surfaces.length > 0}>
                      <div style={sectionLabelStyle}>
                        {tr('Tools & Health', 'Ferramentas & Saúde')}
                      </div>
                      <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
                        <For each={sharedSnapshot().surfaces}>
                          {(surf) => (
                            <span
                              title={`${surf.label}: ${surf.status}`}
                              style={{
                                ...badgeStyle(guiSurfaceTone(surf.status)),
                                'font-size': '10px',
                              }}
                            >
                              {`${surf.label}: ${surf.status}`}
                            </span>
                          )}
                        </For>
                      </div>
                    </Show>

                    <div
                      style={{
                        display: 'flex',
                        gap: '6px',
                        'margin-top': 'auto',
                        'padding-top': '4px',
                      }}
                    >
                      <input
                        type="text"
                        placeholder={tr(
                          `Send @${selectedNodeInfo().id} on Board...`,
                          `Enviar @${selectedNodeInfo().id} no Board...`,
                        )}
                        value={quickReply()}
                        onInput={(e) => setQuickReply(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void sendQuickReply(selectedNodeInfo().id)
                        }}
                        style={{
                          flex: 1,
                          padding: '5px 8px',
                          'border-radius': '6px',
                          border: '1px solid var(--border-weak-base, #3f3f46)',
                          background: 'var(--input-base, transparent)',
                          color: 'inherit',
                          'font-size': '11px',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => void sendQuickReply(selectedNodeInfo().id)}
                        style={pillButtonStyle(true)}
                      >
                        {tr('Send', 'Enviar')}
                      </button>
                    </div>
                  </div>
                </Show>

                {/* Inspector Tab 2: Messages */}
                <Show when={bottomTab() === 'inspector'}>
                  <div
                    style={{
                      flex: 1,
                      'min-height': 0,
                      'overflow-y': 'auto',
                      display: 'flex',
                      'flex-direction': 'column',
                      gap: '6px',
                      'font-size': '11px',
                    }}
                  >
                    <For
                      each={selectedNodeInfo().msgs}
                      fallback={
                        <span style={{ color: 'var(--text-weak, #888)' }}>
                          {tr(
                            'No board messages recorded for this node yet.',
                            'Nenhuma mensagem registrada no board para este nó ainda.',
                          )}
                        </span>
                      }
                    >
                      {(m) => (
                        <div style={{ ...cardStyle, padding: '6px 8px', gap: '3px' }}>
                          <div style={rowStyle}>
                            <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                              <button
                                type="button"
                                onClick={() => setSubTab('board')}
                                style={{
                                  ...pillButtonStyle(false),
                                  padding: '1px 6px',
                                  'font-family': 'var(--font-mono, monospace)',
                                }}
                              >
                                {`#${m.seq}`}
                              </button>
                              <span style={badgeStyle('info2')}>{`@${m.from}`}</span>
                              <Show when={m.tag}>
                                <span style={badgeStyle('muted')}>{m.tag}</span>
                              </Show>
                            </div>
                            <Show when={m.timestamp > 0}>
                              <span
                                style={{ color: 'var(--text-weak, #888)', 'font-size': '10.5px' }}
                              >
                                {formatGuiClock(m.timestamp)}
                              </span>
                            </Show>
                          </div>
                          <div style={{ 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' }}>
                            {m.body.trim().slice(0, 180)}
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>

                {/* Inspector Tab 3: Events & Members & Structure */}
                <Show when={bottomTab() === 'members'}>
                  <div
                    style={{
                      flex: 1,
                      'min-height': 0,
                      'overflow-y': 'auto',
                      display: 'flex',
                      'flex-direction': 'column',
                      gap: '6px',
                      'font-size': '11px',
                    }}
                  >
                    <Show when={selectedNodeInfo().events.length > 0}>
                      <div style={sectionLabelStyle}>{tr('Recent Events', 'Eventos Recentes')}</div>
                      <For each={selectedNodeInfo().events}>
                        {(ev) => (
                          <div
                            style={{
                              display: 'flex',
                              gap: '6px',
                              'align-items': 'center',
                              'flex-wrap': 'wrap',
                            }}
                          >
                            <span style={badgeStyle('info2')}>{ev.kind ?? ev.type ?? 'event'}</span>
                            <span style={{ color: 'var(--text-weak, #888)' }}>
                              {ev.stepKey ?? ev.role ?? ev.status ?? ''}
                            </span>
                          </div>
                        )}
                      </For>
                    </Show>
                    <div style={sectionLabelStyle}>{tr('Olympus Roster', 'Equipe Olympus')}</div>
                    <For each={OLYMPUS_ROSTER_INFO}>
                      {(member) => {
                        const liveNode = () =>
                          activeDagLayout().nodes.find((n) => n.id === member.id)
                        const status = () => liveNode()?.status ?? 'idle'
                        const color = () => dagStatusColor(status())
                        return (
                          <button
                            type="button"
                            onClick={() => setSelectedAgent(member.id)}
                            style={{
                              display: 'flex',
                              'align-items': 'center',
                              'justify-content': 'space-between',
                              gap: '8px',
                              padding: '4px 6px',
                              'border-radius': '6px',
                              border:
                                selectedAgent() === member.id
                                  ? `1px solid ${guiAccents().info}`
                                  : '1px solid transparent',
                              background: guiIsLight()
                                ? 'rgba(15, 23, 42, 0.04)'
                                : 'rgba(255, 255, 255, 0.03)',
                              color: 'inherit',
                              cursor: 'pointer',
                              'text-align': 'left',
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                'align-items': 'center',
                                gap: '6px',
                                'min-width': 0,
                              }}
                            >
                              <svg width="14" height="14" viewBox="0 0 12 12">
                                <title>{member.id}</title>
                                {renderMythEmblem(member.id, 0, 0, color())}
                              </svg>
                              <span
                                style={{
                                  'font-family': 'var(--font-mono, monospace)',
                                  'font-weight': 600,
                                }}
                              >
                                {`@${member.id}`}
                              </span>
                              <span
                                style={{
                                  color: 'var(--text-weak, #888)',
                                  overflow: 'hidden',
                                  'text-overflow': 'ellipsis',
                                  'white-space': 'nowrap',
                                }}
                              >
                                {tr(member.en, member.pt)}
                              </span>
                            </div>
                            <span
                              style={{
                                'font-family': 'var(--font-mono, monospace)',
                                'font-size': '10px',
                                color: color(),
                                'flex-shrink': 0,
                              }}
                            >
                              {status()}
                            </span>
                          </button>
                        )
                      }}
                    </For>
                  </div>
                </Show>
              </div>
            </div>
          </Show>
        </div>
      </Show>

      {/* Tab 2: Interactive Agora Board */}
      <Show when={subTab() === 'board'}>
        <div
          style={{
            flex: 1,
            'min-height': 0,
            'overflow-y': 'auto',
            display: 'flex',
            'flex-direction': 'column',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', 'flex-shrink': 0, gap: '6px' }}>
            <input
              type="text"
              placeholder={tr('Channel', 'Canal')}
              value={draftChannel()}
              onInput={(e) => setDraftChannel(e.currentTarget.value)}
              style={{
                width: '96px',
                padding: '6px 8px',
                'border-radius': '6px',
                border: '1px solid var(--border-weak-base, #3f3f46)',
                background: 'var(--input-base, transparent)',
                color: 'inherit',
              }}
            />
            <input
              type="text"
              placeholder={tr(
                'Post message to Team Board (@agent)...',
                'Enviar mensagem ao Mural da Equipe (@agente)...',
              )}
              value={draftMsg()}
              onInput={(e) => setDraftMsg(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void sendBoardMsg()
              }}
              style={{
                flex: 1,
                padding: '6px 8px',
                'border-radius': '6px',
                border: '1px solid var(--border-weak-base, #3f3f46)',
                background: 'var(--input-base, transparent)',
                color: 'inherit',
              }}
            />
            <button
              type="button"
              onClick={() => void sendBoardMsg()}
              style={{
                ...pillButtonStyle(true),
                border: 'none',
                padding: '6px 12px',
              }}
            >
              {tr('Send', 'Enviar')}
            </button>
          </div>
          <div style={{ 'font-size': '11px', color: 'var(--text-weak, #888)', 'flex-shrink': 0 }}>
            {tr(
              'Messages persist in .pantheon/board/messages.ndjson and are visible to active agents.',
              'As mensagens são salvas em .pantheon/board/messages.ndjson e compartilhadas com os agentes ativos.',
            )}
          </div>
          <For
            each={[...visibleMessages()].reverse().slice(0, 20)}
            fallback={
              <div style={{ ...cardStyle, color: 'var(--text-weak, #888)' }}>
                {tr(
                  'No board messages recorded yet.',
                  'Nenhuma mensagem registrada no board ainda.',
                )}
              </div>
            }
          >
            {(msg) => (
              <div style={cardStyle}>
                <div
                  style={{
                    display: 'flex',
                    'justify-content': 'space-between',
                    'align-items': 'center',
                    gap: '6px',
                    'flex-wrap': 'wrap',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      'align-items': 'center',
                      gap: '6px',
                      'flex-wrap': 'wrap',
                    }}
                  >
                    <span
                      style={{
                        'font-family': 'var(--font-mono, monospace)',
                        'font-size': '11px',
                        color: 'var(--text-weak, #888)',
                      }}
                    >
                      {`#${msg.seq}`}
                    </span>
                    <span style={badgeStyle('info2')}>{`@${msg.from}`}</span>
                    <Show when={msg.mentions.length > 0}>
                      <span style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
                        {`→ ${msg.mentions.join(', ')}`}
                      </span>
                    </Show>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      'align-items': 'center',
                      gap: '6px',
                      'flex-shrink': 0,
                    }}
                  >
                    <Show when={msg.timestamp > 0}>
                      <span style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
                        {formatGuiClock(msg.timestamp)}
                      </span>
                    </Show>
                    <Show when={msg.channel && msg.channel !== 'default'}>
                      <span style={badgeStyle('muted')}>{msg.channel}</span>
                    </Show>
                    <Show when={msg.tag}>
                      <span
                        style={badgeStyle(
                          msg.tag === 'done'
                            ? 'ok'
                            : msg.tag === 'blocker' || msg.tag === 'deadlock'
                              ? 'bad'
                              : 'warn',
                        )}
                      >
                        {msg.tag}
                      </span>
                    </Show>
                  </div>
                </div>
                <div
                  style={{
                    'line-height': '1.45',
                    'white-space': 'pre-wrap',
                    'overflow-wrap': 'anywhere',
                  }}
                >
                  {msg.body}
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>

      {/* Tab 3: Ephemeral & Bots */}
      <Show when={subTab() === 'ephemeral'}>
        <div
          style={{
            flex: 1,
            'min-height': 0,
            'overflow-y': 'auto',
            display: 'flex',
            'flex-direction': 'column',
            gap: '10px',
          }}
        >
          <div>
            <div style={sectionLabelStyle}>
              {tr('Active & Recent Runs', 'Execuções Ativas & Recentes')}
            </div>
            <div
              style={{ 'font-size': '11px', color: 'var(--text-weak, #888)', 'margin-top': '2px' }}
            >
              {tr(
                'Expand any run to inspect prompts, tool outputs, modified files, or open its session.',
                'Expanda qualquer execução para ver prompts, ferramentas, arquivos alterados ou abrir a sessão.',
              )}
            </div>
          </div>
          <For
            each={sharedSnapshot().activeJobs}
            fallback={
              <Show when={subagentEvents().length === 0}>
                <div style={{ ...cardStyle, color: 'var(--text-weak, #888)' }}>
                  {tr(
                    'No active background jobs or subagent runs.',
                    'Nenhum job em segundo plano ou subagente ativo.',
                  )}
                </div>
              </Show>
            }
          >
            {(job) => {
              const isExpanded = () => expandedRunId() === job.id
              return (
                <div
                  style={{
                    ...cardStyle,
                    padding: '10px 12px',
                    gap: '4px',
                    border: isExpanded()
                      ? `1px solid ${guiAccents().info}`
                      : '1px solid var(--border-weak-base, #2e2e32)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      'justify-content': 'space-between',
                      'align-items': 'center',
                      gap: '8px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => void toggleRunDrawer(job.id, job.agent)}
                      style={{
                        flex: 1,
                        'min-width': 0,
                        display: 'flex',
                        'align-items': 'center',
                        gap: '6px',
                        padding: 0,
                        border: 'none',
                        background: 'transparent',
                        color: 'inherit',
                        cursor: 'pointer',
                        'text-align': 'left',
                      }}
                    >
                      <span style={{ color: 'var(--text-weak, #888)', 'font-size': '11px' }}>
                        {isExpanded() ? '▾' : '▸'}
                      </span>
                      <span
                        style={{
                          'font-weight': 600,
                          overflow: 'hidden',
                          'text-overflow': 'ellipsis',
                          'white-space': 'nowrap',
                        }}
                      >
                        {job.title || job.agent}
                      </span>
                      <Show when={job.title && job.title !== job.agent}>
                        <span style={{ ...badgeStyle('info2'), 'flex-shrink': 0 }}>
                          {`@${job.agent}`}
                        </span>
                      </Show>
                    </button>
                    <div
                      style={{
                        display: 'flex',
                        'align-items': 'center',
                        gap: '6px',
                        'flex-shrink': 0,
                      }}
                    >
                      <span
                        style={badgeStyle(
                          job.status === 'running'
                            ? 'info2'
                            : job.status === 'error' || job.status === 'failed'
                              ? 'bad'
                              : job.status === 'completed' || job.status === 'done'
                                ? 'ok'
                                : 'muted',
                        )}
                      >
                        {guiStatusLabel(job.status)}
                      </span>
                      <Show when={job.cost > 0}>
                        <span
                          style={{
                            ...badgeStyle('muted'),
                            'font-family': 'var(--font-mono, monospace)',
                          }}
                        >
                          {`$${job.cost.toFixed(3)}`}
                        </span>
                      </Show>
                      <Show when={job.id.startsWith('ses_')}>
                        <button
                          type="button"
                          onClick={() => openSessionTab(job.id)}
                          style={pillButtonStyle(false)}
                        >
                          {tr('Open session ↗', 'Abrir sessão ↗')}
                        </button>
                      </Show>
                    </div>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      'justify-content': 'space-between',
                      'align-items': 'center',
                      'flex-wrap': 'wrap',
                      gap: '6px',
                      'font-size': '11px',
                      color: 'var(--text-weak, #888)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        'align-items': 'center',
                        gap: '6px',
                        'flex-wrap': 'wrap',
                      }}
                    >
                      <span style={{ 'font-family': 'var(--font-mono, monospace)' }}>
                        {job.id.slice(0, 12)}
                      </span>
                      <Show when={job.model}>
                        <span style={{ 'font-family': 'var(--font-mono, monospace)' }}>
                          {job.model}
                        </span>
                      </Show>
                      <Show when={(job.filesChanged ?? 0) > 0}>
                        <span>
                          {`${job.filesChanged} ${tr('files', 'arquivos')}${job.additions || job.deletions ? ` (+${job.additions ?? 0}/-${job.deletions ?? 0})` : ''}`}
                        </span>
                      </Show>
                    </div>
                    <Show when={job.updatedAt}>
                      <span>{formatGuiRelativeTime(job.updatedAt)}</span>
                    </Show>
                  </div>
                  <Show when={isExpanded()}>{renderRunDetailDrawer(job.id)}</Show>
                </div>
              )
            }}
          </For>
          <Show when={ephemeralWorkers().length > 0}>
            <div style={sectionLabelStyle}>{tr('Subagents', 'Subagentes')}</div>
            <For each={ephemeralWorkers().slice(-6)}>
              {(msg) => (
                <div style={{ ...cardStyle, padding: '8px 12px' }}>
                  <div style={rowStyle}>
                    <span style={{ 'font-weight': 500 }}>
                      {`◈ ${msg.ephemeral?.role ?? msg.from}`}
                    </span>
                    <span style={badgeStyle('info')}>
                      {guiStatusLabel(msg.ephemeral?.status ?? 'active')}
                    </span>
                  </div>
                </div>
              )}
            </For>
          </Show>
          <Show when={subagentEvents().length > 0}>
            <div>
              <div style={sectionLabelStyle}>
                {tr('Subagent Activity', 'Atividade de Subagentes')}
              </div>
              <div
                style={{
                  'font-size': '11px',
                  color: 'var(--text-weak, #888)',
                  'margin-top': '2px',
                }}
              >
                {tr(
                  'Recent lifecycle events, execution receipts, and review verdicts.',
                  'Eventos recentes de ciclo de vida, recibos de execução e vereditos de revisão.',
                )}
              </div>
            </div>
            <For each={[...subagentEvents()].reverse().slice(0, 10)}>
              {(ev) => {
                const evKey = ev.stepKey || ev.threadId || ''
                const isClickable = Boolean(evKey)
                const isExpanded = () => Boolean(evKey && expandedRunId() === evKey)
                return (
                  <div
                    style={{
                      ...cardStyle,
                      padding: '8px 12px',
                      gap: '4px',
                      border: isExpanded()
                        ? `1px solid ${guiAccents().info}`
                        : '1px solid var(--border-weak-base, #2e2e32)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        'justify-content': 'space-between',
                        'align-items': 'center',
                        gap: '8px',
                      }}
                    >
                      <Show
                        when={isClickable}
                        fallback={
                          <div
                            style={{
                              display: 'flex',
                              'align-items': 'center',
                              gap: '6px',
                              'flex-wrap': 'wrap',
                              'min-width': 0,
                            }}
                          >
                            <span style={{ 'font-weight': 600 }}>{ev.agent ?? 'subagent'}</span>
                            <span
                              style={{
                                ...badgeStyle(ev.severity === 'error' ? 'bad' : 'muted'),
                                'flex-shrink': 0,
                              }}
                            >
                              {ev.kind ?? ev.type ?? 'event'}
                            </span>
                          </div>
                        }
                      >
                        <button
                          type="button"
                          onClick={() => void toggleRunDrawer(evKey, ev.agent)}
                          style={{
                            flex: 1,
                            'min-width': 0,
                            display: 'flex',
                            'align-items': 'center',
                            gap: '6px',
                            'flex-wrap': 'wrap',
                            padding: 0,
                            border: 'none',
                            background: 'transparent',
                            color: 'inherit',
                            cursor: 'pointer',
                            'text-align': 'left',
                          }}
                        >
                          <span style={{ color: 'var(--text-weak, #888)', 'font-size': '11px' }}>
                            {isExpanded() ? '▾' : '▸'}
                          </span>
                          <span style={{ 'font-weight': 600 }}>{ev.agent ?? 'subagent'}</span>
                          <span
                            style={{
                              ...badgeStyle(ev.severity === 'error' ? 'bad' : 'muted'),
                              'flex-shrink': 0,
                            }}
                          >
                            {ev.kind ?? ev.type ?? 'event'}
                          </span>
                        </button>
                      </Show>
                      <Show when={ev.timestamp > 0}>
                        <span
                          style={{
                            'font-size': '11px',
                            color: 'var(--text-weak, #888)',
                            'flex-shrink': 0,
                          }}
                        >
                          {formatGuiRelativeTime(ev.timestamp)}
                        </span>
                      </Show>
                    </div>
                    <Show when={ev.detail}>
                      <div
                        style={{
                          'font-size': '11.5px',
                          color: 'var(--text-weak, #888)',
                          'white-space': 'pre-wrap',
                          'overflow-wrap': 'anywhere',
                          'line-height': '1.45',
                        }}
                      >
                        {ev.detail}
                      </div>
                    </Show>
                    <Show when={isExpanded() && evKey}>{renderRunDetailDrawer(evKey)}</Show>
                  </div>
                )
              }}
            </For>
          </Show>
        </div>
      </Show>

      {/* Tab: Flightdeck — safety checks, task steps, gate summary */}
      <Show when={subTab() === 'flightdeck'}>
        <div
          style={{
            flex: 1,
            'min-height': 0,
            'overflow-y': 'auto',
            display: 'flex',
            'flex-direction': 'column',
            gap: '12px',
          }}
        >
          <div style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
            {tr(
              'Review safety checks, session tasks, goals, and step checkpoints.',
              'Acompanhe verificações de segurança, tarefas da sessão, objetivos e checkpoints.',
            )}
          </div>
          <div style={raisedCardStyle}>
            <div style={rowStyle}>
              <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                <span style={badgeStyle('info')}>{tr('SAFETY', 'SEGURANÇA')}</span>
                <span style={{ 'font-weight': 600 }}>
                  {tr('Safety Checks & Guardrails', 'Verificações de Segurança')}
                </span>
              </div>
              <span
                style={{ ...badgeStyle('muted'), 'font-family': 'var(--font-mono, monospace)' }}
              >
                {sharedSnapshot().gateMode}
              </span>
            </div>
            <div style={{ 'font-size': '12px', color: 'var(--text-weak, #888)' }}>
              {sharedSnapshot().gateSummary || '—'}
            </div>
            <Show when={sharedSnapshot().surfaces.length > 0}>
              <div
                style={{
                  display: 'flex',
                  'flex-wrap': 'wrap',
                  gap: '6px',
                  'padding-top': '4px',
                  'border-top': '1px solid var(--border-weak-base, #2e2e32)',
                }}
              >
                <For each={sharedSnapshot().surfaces}>
                  {(surf) => (
                    <span style={badgeStyle(guiSurfaceTone(surf.status))}>
                      {`${surf.label} · ${surf.status}`}
                    </span>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <Show when={sharedSnapshot().todos.length > 0 && sharedSnapshot().cockpitShowTodo}>
            {(() => {
              const summary = () => summarizeTodos(sharedSnapshot().todos)
              return (
                <div style={cardStyle}>
                  <div style={rowStyle}>
                    <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                      <span style={badgeStyle(summary().allDone ? 'ok' : 'info2')}>TODO</span>
                      <span style={{ 'font-weight': 600 }}>
                        {tr('Session Tasks', 'Tarefas da Sessão')}
                      </span>
                    </div>
                    <span
                      style={{
                        ...badgeStyle(summary().allDone ? 'ok' : 'muted'),
                        'font-family': 'var(--font-mono, monospace)',
                      }}
                    >
                      {`${formatTodoProgressBar(summary().percent, 10)} ${summary().done}/${summary().total - summary().cancelled} (${summary().percent}%)`}
                    </span>
                  </div>
                  <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                    <For each={sharedSnapshot().todos.slice(0, 6)}>
                      {(item) => {
                        const icon =
                          item.status === 'in_progress'
                            ? '▸'
                            : item.status === 'completed'
                              ? '✓'
                              : item.status === 'cancelled'
                                ? '×'
                                : '○'
                        const color =
                          item.status === 'in_progress'
                            ? guiAccents().info2
                            : item.status === 'completed'
                              ? guiAccents().ok
                              : 'var(--text-weak, #888)'
                        return (
                          <div
                            style={{
                              display: 'flex',
                              'align-items': 'center',
                              gap: '6px',
                              'font-size': '11.5px',
                              color:
                                item.status === 'cancelled' ? 'var(--text-weak, #888)' : 'inherit',
                            }}
                          >
                            <span
                              style={{
                                'font-family': 'var(--font-mono, monospace)',
                                color,
                                'font-weight': 700,
                              }}
                            >
                              {icon}
                            </span>
                            <span
                              style={{
                                'text-decoration':
                                  item.status === 'cancelled' ? 'line-through' : 'none',
                              }}
                            >
                              {item.content}
                            </span>
                          </div>
                        )
                      }}
                    </For>
                  </div>
                </div>
              )
            })()}
          </Show>

          <Show when={sharedSnapshot().outcomeThreads.groups.length > 0}>
            <div style={cardStyle}>
              <div style={rowStyle}>
                <span style={{ 'font-weight': 600 }}>
                  {tr('Goals & Workstreams', 'Objetivos & Frentes')}
                </span>
                <span style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
                  {`${sharedSnapshot().outcomeThreads.totalMessages} msgs · #${sharedSnapshot().outcomeThreads.headSeq}`}
                </span>
              </div>
              <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                <For each={sharedSnapshot().outcomeThreads.groups.slice(0, 4)}>
                  {(grp) => (
                    <div style={{ ...rowStyle, 'font-size': '11.5px' }}>
                      <span style={{ 'font-weight': 500 }}>{grp.goal}</span>
                      <div style={{ display: 'flex', 'align-items': 'center', gap: '4px' }}>
                        <Show when={grp.workstreams.length > 0}>
                          <span
                            style={{
                              'font-size': '10.5px',
                              color: 'var(--text-weak, #888)',
                              'font-family': 'var(--font-mono, monospace)',
                            }}
                          >
                            {grp.workstreams.slice(0, 2).join(', ')}
                          </span>
                        </Show>
                        <span style={badgeStyle(grp.statusTag === 'done' ? 'ok' : 'info2')}>
                          {`#${grp.latestSeq}`}
                        </span>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <div style={sectionLabelStyle}>
            {tr('Needs Your Attention', 'Precisa da sua atenção')}
          </div>
          <For
            each={sharedSnapshot().attention}
            fallback={
              <div style={{ ...cardStyle, color: 'var(--text-weak, #888)' }}>
                {tr('Nothing pending.', 'Nada pendente.')}
              </div>
            }
          >
            {(item) => {
              const tone: GuiBadgeTone =
                item.category === 'decision' || item.category === 'failure' ? 'bad' : 'warn'
              return (
                <div
                  style={{
                    ...cardStyle,
                    'border-left': `3px solid ${guiAccents()[tone]}`,
                    gap: '6px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      'justify-content': 'space-between',
                      'align-items': 'center',
                      gap: '8px',
                      'flex-wrap': 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                      <span style={badgeStyle(tone)}>{item.category}</span>
                      <span style={{ 'font-weight': 600 }}>{item.title}</span>
                    </div>
                    <div style={{ display: 'flex', 'align-items': 'center', gap: '4px' }}>
                      <span style={badgeStyle('muted')}>{`@${item.agent}`}</span>
                      <Show when={item.seq !== undefined}>
                        <span
                          style={{
                            ...badgeStyle('muted'),
                            'font-family': 'var(--font-mono, monospace)',
                          }}
                        >
                          {`#${item.seq}`}
                        </span>
                      </Show>
                    </div>
                  </div>
                  <div
                    style={{
                      'font-size': '11.5px',
                      color: 'var(--text-weak, #888)',
                      'line-height': '1.45',
                    }}
                  >
                    {item.detail}
                  </div>
                  <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '6px' }}>
                    <button
                      type="button"
                      onClick={() => copyText(`[${item.category}] ${item.title}: ${item.detail}`)}
                      style={pillButtonStyle(false)}
                    >
                      {tr('Copy', 'Copiar')}
                    </button>
                    <button
                      type="button"
                      onClick={() => insertMentionInComposer(item.agent)}
                      style={pillButtonStyle(false)}
                    >
                      {tr(`Insert @${item.agent}`, `Inserir @${item.agent}`)}
                    </button>
                    <Show when={item.seq !== undefined}>
                      <button
                        type="button"
                        onClick={() => setSubTab('board')}
                        style={pillButtonStyle(false)}
                      >
                        {tr(`View #${item.seq}`, `Ver #${item.seq}`)}
                      </button>
                    </Show>
                  </div>
                </div>
              )
            }}
          </For>

          <div style={sectionLabelStyle}>{tr('Task Steps', 'Etapas das Tarefas')}</div>
          <Show when={sharedSnapshot().stepsCorrupt}>
            <div
              style={{
                ...cardStyle,
                'border-left': `3px solid ${guiAccents().bad}`,
                border: `1px solid ${guiAccents().bad}`,
                color: guiAccents().bad,
                'font-size': '11.5px',
              }}
            >
              {tr(
                '⚠ step-ledger.json is unreadable (corrupt) — step state is unknown, not empty. Inspect .pantheon/ledger/ before continuing.',
                '⚠ step-ledger.json está ilegível (corrompido) — estado dos passos desconhecido, não vazio. Inspecione .pantheon/ledger/ antes de continuar.',
              )}
            </div>
          </Show>
          <For
            each={sharedSnapshot().steps}
            fallback={
              <div style={{ ...cardStyle, color: 'var(--text-weak, #888)', gap: '8px' }}>
                <div>
                  {tr(
                    'No active task steps recorded yet.',
                    'Nenhuma etapa de tarefa ativa registrada ainda.',
                  )}
                </div>
                <Show when={sharedSnapshot().activeJobs.length > 0}>
                  <div
                    style={{
                      display: 'flex',
                      'justify-content': 'space-between',
                      'align-items': 'center',
                      'flex-wrap': 'wrap',
                      gap: '8px',
                      'padding-top': '6px',
                      'border-top': '1px solid var(--border-weak-base, #2e2e32)',
                    }}
                  >
                    <span style={{ 'font-size': '11.5px', color: 'inherit' }}>
                      {(() => {
                        const jobs = sharedSnapshot().activeJobs
                        const done = jobs.filter(
                          (j) => j.status === 'completed' || j.status === 'done',
                        ).length
                        const err = jobs.filter(
                          (j) => j.status === 'error' || j.status === 'failed',
                        ).length
                        const running = jobs.filter((j) => j.status === 'running').length
                        return tr(
                          `${jobs.length} subagent run(s): ${done} completed · ${running} running · ${err} error`,
                          `${jobs.length} execução(ões) de subagentes: ${done} concluída(s) · ${running} em execução · ${err} erro(s)`,
                        )
                      })()}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSubTab('ephemeral')}
                      style={pillButtonStyle(false)}
                    >
                      {tr(
                        'View runs in Runs & Subagents ›',
                        'Ver execuções em Execuções & Subagentes ›',
                      )}
                    </button>
                  </div>
                </Show>
              </div>
            }
          >
            {(st) => (
              <div style={{ ...cardStyle, padding: '10px 12px', gap: '6px' }}>
                <div
                  style={{
                    display: 'flex',
                    'justify-content': 'space-between',
                    'align-items': 'center',
                    gap: '8px',
                    'flex-wrap': 'wrap',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      'align-items': 'center',
                      gap: '6px',
                      'flex-wrap': 'wrap',
                    }}
                  >
                    <span
                      style={{
                        'font-family': 'var(--font-mono, monospace)',
                        'font-weight': 600,
                      }}
                    >
                      {st.stepKey}
                    </span>
                    <span style={badgeStyle('muted')}>{`@${st.agent}`}</span>
                    <Show when={(st.mutatedCount ?? 0) > 0}>
                      <span style={badgeStyle('info')}>
                        {`${st.mutatedCount} ${tr('files', 'arquivos')}`}
                      </span>
                    </Show>
                    <Show when={st.receiptId}>
                      <span
                        style={{
                          ...badgeStyle('ok'),
                          'font-family': 'var(--font-mono, monospace)',
                        }}
                      >
                        {st.receiptId}
                      </span>
                    </Show>
                  </div>
                  <span
                    style={badgeStyle(
                      st.state === 'done'
                        ? 'ok'
                        : st.state === 'blocked' || st.state === 'rolled_back'
                          ? 'bad'
                          : 'info2',
                    )}
                  >
                    {guiStatusLabel(st.state)}
                  </span>
                </div>
                <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                  {st.objective}
                </div>
                <Show when={st.bestOfN}>
                  {(bon) => (
                    <div
                      style={{
                        'font-family': 'var(--font-mono, monospace)',
                        'font-size': '11px',
                      }}
                    >
                      {`best-of-n: ${formatBestOfNOutcome(bon())}`}
                    </div>
                  )}
                </Show>
                <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(`${st.stepKey} (${st.state}) @${st.agent}: ${st.objective}`)
                    }
                    style={pillButtonStyle(false)}
                  >
                    {tr('Copy', 'Copiar')}
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMentionInComposer(st.agent)}
                    style={pillButtonStyle(false)}
                  >
                    {tr(`Insert @${st.agent}`, `Inserir @${st.agent}`)}
                  </button>
                </div>
              </div>
            )}
          </For>

          {/* F3/F5 read-only mirrors: Deepwork plans, Waterfall strip, Audit. */}
          <div style={sectionLabelStyle}>{tr('Deepwork Plans', 'Planos Deepwork')}</div>
          <div style={cardStyle}>
            <div style={rowStyle}>
              <span style={{ 'font-weight': 600 }}>
                {tr('Deepwork Plans (read-only)', 'Planos Deepwork (somente leitura)')}
              </span>
              <span
                style={{ ...badgeStyle('muted'), 'font-family': 'var(--font-mono, monospace)' }}
              >
                {sharedSnapshot().deepwork.totalPlans}
              </span>
            </div>
            <Show when={sharedSnapshot().deepwork.corruptCount > 0}>
              <div
                style={{
                  'border-left': `3px solid ${guiAccents().bad}`,
                  color: guiAccents().bad,
                  'font-size': '11.5px',
                }}
              >
                {tr(
                  `⚠ ${sharedSnapshot().deepwork.corruptCount} corrupt deepwork plan(s) — plan.json unreadable, state unknown (not empty)`,
                  `⚠ ${sharedSnapshot().deepwork.corruptCount} plano(s) deepwork corrompido(s) — plan.json ilegível, estado desconhecido (não vazio)`,
                )}
              </div>
            </Show>
            <For
              each={sharedSnapshot().deepwork.plans}
              fallback={
                <div style={{ color: 'var(--text-weak, #888)', 'font-size': '11.5px' }}>
                  {tr(
                    '○ no deepwork plans (plan.json) yet',
                    '○ nenhum plano deepwork (plan.json) ainda',
                  )}
                </div>
              }
            >
              {(plan) => {
                const expanded = () => expandedDeepwork() === plan.slug
                return (
                  <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                    <button
                      type="button"
                      aria-expanded={expanded()}
                      aria-label={plan.slug}
                      onClick={() =>
                        setExpandedDeepwork((cur) => (cur === plan.slug ? null : plan.slug))
                      }
                      style={{
                        ...pillButtonStyle(expanded()),
                        'min-height': '24px',
                        'text-align': 'left' as const,
                      }}
                    >
                      {`${expanded() ? '▾' : '▸'} ${plan.slug} — ${plan.title}`}
                    </button>
                    <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
                      <span style={badgeStyle('info2')}>
                        {`[${plan.tasksDone}/${plan.tasksTotal} ${tr('done', 'concluídas')}]`}
                      </span>
                      <span style={badgeStyle(plan.pendingDecisionCount > 0 ? 'warn' : 'ok')}>
                        {plan.pendingDecisionCount > 0
                          ? tr(
                              `⚠ ${plan.pendingDecisionCount} decision(s) pending`,
                              `⚠ ${plan.pendingDecisionCount} decisão(ões) pendente(s)`,
                            )
                          : tr('✓ decisions clear', '✓ decisões em dia')}
                      </span>
                      <Show when={plan.tasksBlocked > 0}>
                        <span style={badgeStyle('bad')}>
                          {tr(
                            `[blocked/failed ${plan.tasksBlocked}]`,
                            `[bloqueadas/falhas ${plan.tasksBlocked}]`,
                          )}
                        </span>
                      </Show>
                      <Show when={plan.state === 'corrupt'}>
                        <span style={badgeStyle('bad')}>{tr('[corrupt]', '[corrompido]')}</span>
                      </Show>
                      <Show when={plan.state === 'empty'}>
                        <span style={badgeStyle('muted')}>{tr('[empty]', '[vazio]')}</span>
                      </Show>
                      <Show when={plan.updatedAt}>
                        <span style={badgeStyle('muted')}>{`updated=${plan.updatedAt}`}</span>
                      </Show>
                    </div>
                    <Show when={plan.state === 'corrupt'}>
                      <div style={{ color: guiAccents().bad, 'font-size': '11.5px' }}>
                        {tr(
                          `⚠ corrupt plan.json — state unknown${plan.error ? `: ${plan.error}` : ''}`,
                          `⚠ plan.json corrompido — estado desconhecido${plan.error ? `: ${plan.error}` : ''}`,
                        )}
                      </div>
                    </Show>
                    <Show when={expanded()}>
                      <div style={{ display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
                        <For each={plan.tasks}>
                          {(task) => (
                            <div
                              style={{
                                'font-size': '11.5px',
                                color: 'var(--text-weak, #888)',
                              }}
                            >
                              {`[${task.state}] ${task.id} ${task.title}`}
                            </div>
                          )}
                        </For>
                        <Show when={plan.tasksTotal > plan.tasks.length}>
                          <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                            {tr(
                              `+${plan.tasksTotal - plan.tasks.length} more task(s) (showing ${plan.tasks.length} of ${plan.tasksTotal})`,
                              `+${plan.tasksTotal - plan.tasks.length} tarefa(s) a mais (mostrando ${plan.tasks.length} de ${plan.tasksTotal})`,
                            )}
                          </div>
                        </Show>
                        <Show when={plan.tasksTruncated}>
                          <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                            {tr('tasks capped at 50 in state', 'tarefas limitadas a 50 no estado')}
                          </div>
                        </Show>
                        <Show
                          when={plan.pendingDecisions.length > 0}
                          fallback={
                            <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                              {tr('✓ no pending decisions', '✓ nenhuma decisão pendente')}
                            </div>
                          }
                        >
                          <For each={plan.pendingDecisions}>
                            {(dec) => (
                              <div
                                style={{
                                  'font-size': '11.5px',
                                  color: guiAccents().warn,
                                }}
                              >
                                {`[pending ${dec.id}] ${dec.question}`}
                              </div>
                            )}
                          </For>
                          <Show when={plan.pendingDecisionCount > 5}>
                            <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                              {tr(
                                `+${plan.pendingDecisionCount - 5} more pending decision(s) (showing 5 of ${plan.pendingDecisionCount})`,
                                `+${plan.pendingDecisionCount - 5} mais decisão(ões) pendente(s) (mostrando 5 de ${plan.pendingDecisionCount})`,
                              )}
                            </div>
                          </Show>
                        </Show>
                        <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                          {tr(
                            `done_when: ${plan.doneWhenCount} completion criteria`,
                            `done_when: ${plan.doneWhenCount} critério(s) de conclusão`,
                          )}
                        </div>
                        <For each={plan.journalTail}>
                          {(ev) => (
                            <div
                              style={{
                                'font-size': '11.5px',
                                color: 'var(--text-weak, #888)',
                                'font-family': 'var(--font-mono, monospace)',
                              }}
                            >
                              {`journal: ${ev.type} @${ev.timestamp || '?'}${ev.taskId ? ` task=${ev.taskId}` : ''}`}
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                )
              }}
            </For>
            <Show when={sharedSnapshot().deepwork.overflowCount > 0}>
              <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                {tr(
                  `+${sharedSnapshot().deepwork.overflowCount} more deepwork plan(s) not listed (cap 20)`,
                  `+${sharedSnapshot().deepwork.overflowCount} plano(s) deepwork não listados (limite 20)`,
                )}
              </div>
            </Show>
          </div>

          <div style={sectionLabelStyle}>{tr('Waterfall / Traces', 'Cascata / Rastros')}</div>
          <div style={cardStyle}>
            <div style={rowStyle}>
              <span style={{ 'font-weight': 600 }}>
                {tr('Waterfall spans (read-only)', 'Spans da cascata (somente leitura)')}
              </span>
              <span
                style={{ ...badgeStyle('muted'), 'font-family': 'var(--font-mono, monospace)' }}
              >
                {sharedSnapshot().waterfall.spans.length}
              </span>
            </div>
            <Show when={sharedSnapshot().waterfall.state === 'corrupt'}>
              <div
                style={{
                  'border-left': `3px solid ${guiAccents().bad}`,
                  color: guiAccents().bad,
                  'font-size': '11.5px',
                }}
              >
                {tr(
                  `⚠ waterfall.jsonl corrupt — no valid spans (corrupt lines skipped: ${sharedSnapshot().waterfall.corruptLines})`,
                  `⚠ waterfall.jsonl corrompido — nenhum span válido (linhas corrompidas ignoradas: ${sharedSnapshot().waterfall.corruptLines})`,
                )}
              </div>
            </Show>
            <Show
              when={sharedSnapshot().waterfall.spans.length > 0}
              fallback={
                <div style={{ color: 'var(--text-weak, #888)', 'font-size': '11.5px' }}>
                  {tr('○ no waterfall spans yet', '○ nenhum span de cascata ainda')}
                </div>
              }
            >
              <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                <For each={sharedSnapshot().waterfall.spans}>
                  {(span) => (
                    <div
                      style={{
                        display: 'flex',
                        'align-items': 'center',
                        gap: '6px',
                        'flex-wrap': 'wrap',
                        'font-size': '11px',
                        'font-family': 'var(--font-mono, monospace)',
                        color: 'var(--text-weak, #888)',
                      }}
                    >
                      <span style={badgeStyle(span.status === 'error' ? 'bad' : 'ok')}>
                        {`${span.status === 'error' ? '✗' : '✓'} ${span.status}`}
                      </span>
                      <span>
                        {`${span.operationName} trace=${span.traceId.slice(0, 8)} span=${span.spanId.slice(0, 8)} parent=${span.parentSpanId ? span.parentSpanId.slice(0, 8) : 'root'} ${Math.round(span.durationMs)}ms`}
                      </span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
            <Show when={sharedSnapshot().waterfall.corruptLines > 0}>
              <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                {tr(
                  `corrupt lines skipped: ${sharedSnapshot().waterfall.corruptLines}`,
                  `linhas corrompidas ignoradas: ${sharedSnapshot().waterfall.corruptLines}`,
                )}
              </div>
            </Show>
          </div>

          <div style={sectionLabelStyle}>{t(I18N.cockpit.auditTitle, guiLang())}</div>
          <div style={cardStyle}>
            <div style={rowStyle}>
              <span style={{ 'font-weight': 600 }}>
                {`${t(I18N.cockpit.auditTitle, guiLang())} (${sharedSnapshot().audit.approvalsSummary.pendingCount} ${tr('pending', 'pendentes')})`}
              </span>
            </div>
            <div style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
              {t(I18N.cockpit.auditReadOnlyNote, guiLang())}
            </div>

            <div style={{ 'font-weight': 600, 'font-size': '12px' }}>
              {t(I18N.cockpit.approvalsTitle, guiLang())}
            </div>
            <Show when={sharedSnapshot().audit.approvalsSummary.corrupt}>
              <div style={{ color: guiAccents().bad, 'font-size': '11.5px' }}>
                {tr(
                  `⚠ approval-checkpoints.json corrupt — state unknown (not empty) (${sharedSnapshot().audit.approvalsSummary.corruptEntries} corrupt entr(ies))${sharedSnapshot().audit.approvalsError ? `: ${sharedSnapshot().audit.approvalsError}` : ''}`,
                  `⚠ approval-checkpoints.json corrompido — estado desconhecido (não vazio) (${sharedSnapshot().audit.approvalsSummary.corruptEntries} registro(s) corrompido(s))${sharedSnapshot().audit.approvalsError ? `: ${sharedSnapshot().audit.approvalsError}` : ''}`,
                )}
              </div>
            </Show>
            <For
              each={sharedSnapshot().audit.pending}
              fallback={
                <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                  {t(I18N.cockpit.noPendingApprovals, guiLang())}
                </div>
              }
            >
              {(cp) => (
                <div style={{ ...rowStyle, 'font-size': '11.5px' }}>
                  <span style={{ 'font-family': 'var(--font-mono, monospace)' }}>
                    {`[${cp.status}] ${cp.id.slice(0, 16)} ${cp.tool ?? cp.stepKey ?? 'approval'}${cp.stepKey && cp.tool ? ` · ${cp.stepKey}` : ''}`}
                  </span>
                  <span style={badgeStyle('warn')}>
                    {formatApprovalCountdown(cp.expiresInMs ?? 0, guiLang() === 'pt-BR')}
                  </span>
                </div>
              )}
            </For>
            <Show when={sharedSnapshot().audit.approvalsSummary.pendingCount > 5}>
              <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                {tr(
                  `+${sharedSnapshot().audit.approvalsSummary.pendingCount - 5} more pending approval(s) not listed`,
                  `+${sharedSnapshot().audit.approvalsSummary.pendingCount - 5} aprovação(ões) pendente(s) não listada(s)`,
                )}
              </div>
            </Show>
            <Show when={sharedSnapshot().audit.history.length > 0}>
              <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                {tr('History', 'Histórico')}
              </div>
              <For each={sharedSnapshot().audit.history}>
                {(cp) => (
                  <div
                    style={{
                      'font-size': '11.5px',
                      color: 'var(--text-weak, #888)',
                      'font-family': 'var(--font-mono, monospace)',
                    }}
                  >
                    {`[${cp.status}] ${cp.id.slice(0, 16)} ${cp.tool ?? cp.stepKey ?? 'approval'}${cp.stepKey && cp.tool ? ` · ${cp.stepKey}` : ''}${cp.approver ? ` · ${cp.approver}` : ''}${cp.reason ? ` · ${cp.reason}` : ''}`}
                  </div>
                )}
              </For>
            </Show>

            <div style={{ 'font-weight': 600, 'font-size': '12px' }}>
              {`${t(I18N.cockpit.policyReceiptsTitle, guiLang())} (${sharedSnapshot().audit.decisionsTotal})`}
            </div>
            <Show when={sharedSnapshot().audit.decisionsInvalidHash > 0}>
              <div style={{ color: guiAccents().bad, 'font-size': '11.5px' }}>
                {tr(
                  `⚠ ${sharedSnapshot().audit.decisionsInvalidHash} receipt(s) with invalid hash — listed, not trusted`,
                  `⚠ ${sharedSnapshot().audit.decisionsInvalidHash} recibo(s) com hash inválido — listados, não confiáveis`,
                )}
              </div>
            </Show>
            <For
              each={sharedSnapshot().audit.decisionsRecent}
              fallback={
                <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                  {t(I18N.cockpit.noPolicyDecisions, guiLang())}
                </div>
              }
            >
              {(d) => (
                <div
                  style={{
                    'font-size': '11.5px',
                    'font-family': 'var(--font-mono, monospace)',
                    color: d.hashValid ? 'var(--text-weak, #888)' : guiAccents().bad,
                  }}
                >
                  {`✓/✗ ${d.decision} → ${d.effect} · policy v${d.policyVersion} · ses ${d.sessionID.slice(0, 12)} · hash ${d.hashValid ? '✓' : '✗'}`}
                </div>
              )}
            </For>
            <Show
              when={
                sharedSnapshot().audit.decisionsTotal >
                sharedSnapshot().audit.decisionsRecent.length
              }
            >
              <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                {tr(
                  `+${sharedSnapshot().audit.decisionsTotal - sharedSnapshot().audit.decisionsRecent.length} more receipt(s) not listed`,
                  `+${sharedSnapshot().audit.decisionsTotal - sharedSnapshot().audit.decisionsRecent.length} recibo(s) não listados`,
                )}
              </div>
            </Show>

            <div style={{ 'font-weight': 600, 'font-size': '12px' }}>
              {`${t(I18N.cockpit.counselTitle, guiLang())} (${sharedSnapshot().audit.counselTotal})`}
            </div>
            <For
              each={sharedSnapshot().audit.counselRecent}
              fallback={
                <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                  {t(I18N.cockpit.noCounselReceipts, guiLang())}
                </div>
              }
            >
              {(c) => (
                <div
                  style={{
                    'font-size': '11.5px',
                    'font-family': 'var(--font-mono, monospace)',
                    color: c.hashValid ? 'var(--text-weak, #888)' : guiAccents().bad,
                  }}
                >
                  {`counsel ${c.tierLabel} · policy v${c.policyVersion} · ses ${c.sessionID.slice(0, 12)} · hash ${c.hashValid ? '✓' : '✗'}`}
                </div>
              )}
            </For>
            <Show when={sharedSnapshot().audit.teamwork !== undefined}>
              <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                {t(I18N.cockpit.teamworkSummary, guiLang()).replaceAll(
                  '{n}',
                  String(sharedSnapshot().audit.teamwork?.boardMessageCount ?? 0),
                )}
              </div>
            </Show>

            <div style={{ 'font-weight': 600, 'font-size': '12px' }}>
              {`${t(I18N.cockpit.reviewVerdictsTitle, guiLang())} (${sharedSnapshot().audit.verdictsRecent.length})`}
            </div>
            <For
              each={sharedSnapshot().audit.verdictsRecent}
              fallback={
                <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
                  {t(I18N.cockpit.noReviewVerdicts, guiLang())}
                </div>
              }
            >
              {(v) => (
                <div style={{ display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
                  <div
                    style={{
                      'font-size': '11.5px',
                      color: v.severity === 'error' ? guiAccents().bad : 'var(--text-weak, #888)',
                    }}
                  >
                    {`[${v.verdict}] @${v.agent}: ${v.summary}`}
                  </div>
                  <Show
                    when={(v.lensBreakdown?.length ?? 0) > 0}
                    fallback={
                      <div style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
                        {t(I18N.cockpit.summaryOnlyNoLens, guiLang())}
                      </div>
                    }
                  >
                    <For each={v.lensBreakdown ?? []}>
                      {(lens) => (
                        <div
                          style={{
                            'font-size': '11px',
                            color: 'var(--text-weak, #888)',
                            'font-family': 'var(--font-mono, monospace)',
                          }}
                        >
                          {`lens ${lens.lens}: ${lens.count} finding(s)${lens.ruleIds.length > 0 ? ` (${lens.ruleIds.join(', ')})` : ''}`}
                        </div>
                      )}
                    </For>
                  </Show>
                </div>
              )}
            </For>

            <div style={{ 'font-weight': 600, 'font-size': '12px' }}>
              {t(I18N.cockpit.designEvidenceTitle, guiLang())}
            </div>
            <div style={{ 'font-size': '11.5px', color: 'var(--text-weak, #888)' }}>
              {t(I18N.cockpit.designEvidenceEmpty, guiLang())}
            </div>
          </div>
        </div>
      </Show>

      {/* Tab: Artifacts — list with kind filter + rich HTML reader */}
      <Show when={subTab() === 'artifacts'}>
        <div
          style={{
            flex: 1,
            'min-height': 0,
            'min-width': 0,
            'overflow-y': 'auto',
            display: 'flex',
            'flex-direction': 'column',
            gap: '10px',
          }}
        >
          <Show
            when={openArtifact()}
            fallback={
              <>
                <div style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
                  {tr(
                    'Browse project plans, reports, and architecture decisions.',
                    'Explore planos, relatórios e decisões de arquitetura do projeto.',
                  )}
                </div>
                <div
                  style={{
                    display: 'flex',
                    'flex-shrink': 0,
                    'justify-content': 'space-between',
                    'align-items': 'center',
                    'flex-wrap': 'wrap',
                    gap: '6px',
                  }}
                >
                  <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
                    {(['all', 'plan', 'report', 'adr'] as const).map((kind) => (
                      <button
                        type="button"
                        onClick={() => setArtifactFilter(kind)}
                        style={pillButtonStyle(artifactFilter() === kind)}
                      >
                        {`${guiArtifactKindLabel(kind)} (${kind === 'all' ? sharedSnapshot().artifacts.length : sharedSnapshot().artifacts.filter((a) => a.kind === kind).length})`}
                      </button>
                    ))}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      'align-items': 'center',
                      gap: '6px',
                      flex: 1,
                      'justify-content': 'flex-end',
                      'min-width': '160px',
                    }}
                  >
                    <input
                      type="search"
                      value={artifactQuery()}
                      onInput={(e) => setArtifactQuery(e.currentTarget.value)}
                      placeholder={tr('Filter title or path…', 'Filtrar título ou caminho…')}
                      style={{
                        flex: '0 1 200px',
                        'min-width': '120px',
                        padding: '4px 8px',
                        'border-radius': '6px',
                        border: '1px solid var(--border-weak-base, #3f3f46)',
                        background: 'var(--input-base, transparent)',
                        color: 'inherit',
                        'font-size': '11px',
                      }}
                    />
                    <Show when={canPickFolder()}>
                      <button
                        type="button"
                        onClick={() => void pickWorkspaceFolder()}
                        style={pillButtonStyle(false)}
                      >
                        {tr('Pick folder', 'Trocar pasta')}
                      </button>
                    </Show>
                  </div>
                </div>
                <Show when={sharedSnapshot().workspaceMissing}>
                  <div
                    style={{
                      ...cardStyle,
                      'border-left': `3px solid ${guiAccents().warn}`,
                      color: guiAccents().warn,
                      'font-size': '11.5px',
                    }}
                  >
                    {tr(
                      `No active workspace directory resolved (fallback: ${sharedSnapshot().workspaceDirectory || 'cwd'}). Open a project session or pick a folder to discover .pantheon artifacts.`,
                      `Nenhum diretório de workspace ativo detectado (fallback: ${sharedSnapshot().workspaceDirectory || 'cwd'}). Abra uma sessão de projeto ou selecione uma pasta para descobrir artefatos .pantheon.`,
                    )}
                  </div>
                </Show>
                <For
                  each={filteredArtifacts()}
                  fallback={
                    <div style={{ ...cardStyle, color: 'var(--text-weak, #888)', gap: '6px' }}>
                      <div style={{ 'font-weight': 600, color: 'inherit' }}>
                        {tr(
                          'No plans, reports or ADRs yet.',
                          'Nenhum plano, relatório ou ADR ainda.',
                        )}
                      </div>
                      <div
                        style={{
                          'font-family': 'var(--font-mono, monospace)',
                          'font-size': '11px',
                        }}
                      >
                        {`${tr('Scanned folder', 'Pasta verificada')}: ${sharedSnapshot().workspaceDirectory || effectiveDirectory() || '—'}`}
                      </div>
                      <div style={{ 'font-size': '11px', 'line-height': '1.45' }}>
                        {tr('Scanned paths:', 'Caminhos verificados:')}
                        <div
                          style={{
                            'font-family': 'var(--font-mono, monospace)',
                            'margin-top': '2px',
                          }}
                        >
                          <div>• .pantheon/deepwork/&lt;slug&gt;/*.md</div>
                          <div>• .pantheon/reports/*.md</div>
                          <div>• docs/adr/*.md</div>
                          <div>• .pantheon/memory-bank/adr/*.md</div>
                        </div>
                      </div>
                      <Show when={canPickFolder()}>
                        <div>
                          <button
                            type="button"
                            onClick={() => void pickWorkspaceFolder()}
                            style={pillButtonStyle(false)}
                          >
                            {tr('Pick folder', 'Trocar pasta')}
                          </button>
                        </div>
                      </Show>
                    </div>
                  }
                >
                  {(art) => (
                    <button
                      type="button"
                      onClick={() => void loadArtifact(art.id)}
                      style={{
                        ...raisedCardStyle,
                        'text-align': 'left',
                        color: 'inherit',
                        cursor: 'pointer',
                        padding: '10px 12px',
                        gap: '4px',
                      }}
                    >
                      <div style={rowStyle}>
                        <div
                          style={{
                            display: 'flex',
                            'align-items': 'center',
                            gap: '8px',
                            'min-width': 0,
                          }}
                        >
                          <span
                            style={badgeStyle(
                              art.kind === 'plan' ? 'warn' : art.kind === 'report' ? 'info' : 'ok',
                            )}
                          >
                            {guiArtifactKindLabel(art.kind)}
                          </span>
                          <Show when={(art.tasksTotal ?? 0) > 0}>
                            <span
                              style={{
                                ...badgeStyle(
                                  (art.tasksDone ?? 0) >= (art.tasksTotal ?? 0) ? 'ok' : 'info2',
                                ),
                                'font-family': 'var(--font-mono, monospace)',
                              }}
                            >
                              {`[${art.tasksDone ?? 0}/${art.tasksTotal}]`}
                            </span>
                          </Show>
                          <span
                            style={{
                              'font-weight': 600,
                              overflow: 'hidden',
                              'text-overflow': 'ellipsis',
                              'white-space': 'nowrap',
                            }}
                          >
                            {art.title}
                          </span>
                        </div>
                        <span style={{ color: 'var(--text-weak, #888)', 'font-size': '14px' }}>
                          ›
                        </span>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          'justify-content': 'space-between',
                          'font-size': '11px',
                          color: 'var(--text-weak, #888)',
                          'font-family': 'var(--font-mono, monospace)',
                        }}
                      >
                        <span>{art.relPath}</span>
                        <span>
                          {`${art.age} · ${art.lineCount}L${art.bytes !== undefined ? ` · ${formatBytes(art.bytes)}` : ''}`}
                        </span>
                      </div>
                    </button>
                  )}
                </For>
                <Show when={artifactError()}>
                  <div style={{ color: guiAccents().bad }}>{artifactError()}</div>
                </Show>
                {/* F4 read-only subsections: memory stats/search (search box
                    above drives the runAction lookup) + playbook excerpts.
                    Anti-pattern rule content never reaches these lines. */}
                <Show
                  when={
                    memorySearchLines().length > 0 || sharedSnapshot().memorySectionLines.length > 0
                  }
                >
                  <div style={cardStyle}>
                    <div style={{ 'font-weight': 600 }}>
                      {tr('Memory (read-only)', 'Memória (somente leitura)')}
                    </div>
                    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
                      <For
                        each={
                          memorySearchLines().length > 0
                            ? memorySearchLines()
                            : sharedSnapshot().memorySectionLines
                        }
                      >
                        {(line) => (
                          <div
                            style={{
                              'font-family': 'var(--font-mono, monospace)',
                              'font-size': '11px',
                              'white-space': 'pre-wrap',
                              'overflow-wrap': 'anywhere',
                              color: 'var(--text-weak, #888)',
                            }}
                          >
                            {line}
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
                <Show when={sharedSnapshot().playbookSectionLines.length > 0}>
                  <div style={cardStyle}>
                    <div style={{ 'font-weight': 600 }}>
                      {tr('Playbooks (read-only)', 'Playbooks (somente leitura)')}
                    </div>
                    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
                      <For each={sharedSnapshot().playbookSectionLines.slice(0, 48)}>
                        {(line) => (
                          <div
                            style={{
                              'font-family': 'var(--font-mono, monospace)',
                              'font-size': '11px',
                              'white-space': 'pre-wrap',
                              'overflow-wrap': 'anywhere',
                              color: 'var(--text-weak, #888)',
                            }}
                          >
                            {line}
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </>
            }
          >
            {(art) => (
              <div
                style={{
                  flex: 1,
                  'min-height': 0,
                  'min-width': 0,
                  display: 'flex',
                  'flex-direction': 'column',
                  gap: '8px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    'flex-shrink': 0,
                    'justify-content': 'space-between',
                    'align-items': 'center',
                    gap: '8px',
                    'padding-bottom': '6px',
                    'border-bottom': '1px solid var(--border-weak-base, #2e2e32)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setOpenArtifact(null)}
                    style={pillButtonStyle(false)}
                  >
                    {`‹ ${tr('List', 'Lista')}`}
                  </button>
                  <strong
                    style={{
                      flex: 1,
                      'text-align': 'center',
                      overflow: 'hidden',
                      'text-overflow': 'ellipsis',
                      'white-space': 'nowrap',
                    }}
                  >
                    {art().title}
                  </strong>
                  <div
                    style={{
                      display: 'flex',
                      'align-items': 'center',
                      gap: '4px',
                      'flex-shrink': 0,
                    }}
                  >
                    <Show when={art().path && props.ctx.desktop}>
                      <button
                        type="button"
                        onClick={() => {
                          const p = art().path
                          if (!p) return
                          if (typeof props.ctx.desktop?.launch === 'function') {
                            void props.ctx.desktop.launch(p)
                          } else {
                            void props.ctx.desktop?.reveal?.(p)
                          }
                        }}
                        style={pillButtonStyle(false)}
                      >
                        {tr('Open', 'Abrir')}
                      </button>
                    </Show>
                    <Show when={art().path}>
                      <button
                        type="button"
                        onClick={() => copyText(art().path ?? '')}
                        style={pillButtonStyle(false)}
                      >
                        {tr('Copy path', 'Copiar caminho')}
                      </button>
                    </Show>
                    <Show when={art().content}>
                      <button
                        type="button"
                        onClick={() => copyText(art().content ?? '')}
                        style={pillButtonStyle(false)}
                      >
                        {tr('Copy Markdown', 'Copiar Markdown')}
                      </button>
                    </Show>
                  </div>
                </div>
                <Show
                  when={
                    art().tasksTotal !== undefined ||
                    art().lineCount !== undefined ||
                    art().bytes !== undefined ||
                    art().age
                  }
                >
                  <div
                    style={{
                      display: 'flex',
                      'flex-shrink': 0,
                      'flex-wrap': 'wrap',
                      gap: '8px',
                      'font-size': '11px',
                      'font-family': 'var(--font-mono, monospace)',
                      color: 'var(--text-weak, #888)',
                    }}
                  >
                    {[
                      (art().tasksTotal ?? 0) > 0
                        ? `${art().tasksDone ?? 0}/${art().tasksTotal} ${tr('tasks', 'tarefas')}`
                        : null,
                      art().lineCount !== undefined ? `${art().lineCount}L` : null,
                      art().bytes !== undefined ? formatBytes(art().bytes ?? 0) : null,
                      art().age || null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </Show>
                <div
                  style={{ flex: 1, 'min-height': 0, 'overflow-y': 'auto', 'padding-right': '2px' }}
                >
                  <Show
                    when={art().content}
                    fallback={
                      <For each={art().lines}>
                        {(line) => (
                          <div
                            style={{
                              'white-space': 'pre',
                              'font-family':
                                line.style === 'blank' ? 'inherit' : 'var(--font-mono, monospace)',
                              'line-height':
                                line.style === 'table' ||
                                line.style === 'table-header' ||
                                line.style === 'diagram'
                                  ? '1.05'
                                  : '1.4',
                              'min-height': '1.05em',
                              'font-weight':
                                line.style === 'h1' ||
                                line.style === 'h2' ||
                                line.style === 'table-header'
                                  ? 700
                                  : 400,
                              color:
                                line.style === 'h1'
                                  ? guiAccents().warn
                                  : line.style === 'alert-warn'
                                    ? guiAccents().warn
                                    : line.style === 'alert-info' ||
                                        line.style === 'diagram' ||
                                        line.style === 'diagram-label' ||
                                        line.style === 'code-label'
                                      ? guiAccents().info
                                      : line.style === 'task-done'
                                        ? guiAccents().ok
                                        : line.style === 'rule' || line.style === 'quote'
                                          ? guiIsLight()
                                            ? 'var(--text-weak, #52525b)'
                                            : 'var(--text-weak, #a1a1aa)'
                                          : 'inherit',
                              overflow: 'auto',
                            }}
                          >
                            {line.text === '' ? ' ' : line.text}
                          </div>
                        )}
                      </For>
                    }
                  >
                    {(md) => renderGuiMarkdownBlocks(md(), copyText)}
                  </Show>
                </div>
              </div>
            )}
          </Show>
        </div>
      </Show>

      {/* Tab 4: Settings & Cost */}
      <Show when={subTab() === 'settings'}>
        <div
          style={{
            flex: 1,
            'min-height': 0,
            'overflow-y': 'auto',
            display: 'flex',
            'flex-direction': 'column',
          }}
        >
          <PantheonSettingsControls
            ctx={props.ctx}
            directory={effectiveDirectory}
            onSaved={refresh}
          />
        </div>
      </Show>
    </div>
  )
}

type SettingsSectionTab =
  | 'overview'
  | 'gates'
  | 'preset'
  | 'decision'
  | 'ui'
  | 'autonomy'
  | 'updates'
  | 'doctor'

const cardStyle = {
  display: 'flex',
  'flex-direction': 'column' as const,
  gap: '8px',
  padding: '12px',
  'border-radius': '8px',
  background: 'var(--surface-base, transparent)',
  border: '1px solid var(--border-weak-base, #2e2e32)',
}

const raisedCardStyle = {
  display: 'flex',
  'flex-direction': 'column' as const,
  gap: '8px',
  padding: '12px',
  'border-radius': '8px',
  background: 'var(--surface-raised-base, var(--surface-base, transparent))',
  border: '1px solid var(--border-weak-base, #2e2e32)',
}

const sectionLabelStyle = {
  'font-size': '10.5px',
  'font-weight': 600,
  'letter-spacing': '0.05em',
  'text-transform': 'uppercase' as const,
  color: 'var(--text-weak, #888)',
}

type GuiBadgeTone = 'ok' | 'warn' | 'bad' | 'info' | 'info2' | 'muted'

function badgeStyle(tone: GuiBadgeTone) {
  const a = guiAccents()
  const light = guiIsLight()
  const bgMap: Record<GuiBadgeTone, string> = light
    ? {
        ok: 'rgba(4, 120, 87, 0.10)',
        warn: 'rgba(180, 83, 9, 0.10)',
        bad: 'rgba(185, 28, 28, 0.10)',
        info: 'rgba(91, 70, 229, 0.10)',
        info2: 'rgba(29, 78, 216, 0.10)',
        muted: 'rgba(71, 85, 105, 0.10)',
      }
    : {
        ok: 'rgba(73, 217, 171, 0.14)',
        warn: 'rgba(251, 191, 36, 0.14)',
        bad: 'rgba(248, 113, 113, 0.14)',
        info: 'rgba(168, 150, 255, 0.15)',
        info2: 'rgba(125, 211, 252, 0.14)',
        muted: 'rgba(102, 112, 133, 0.16)',
      }
  return {
    display: 'inline-flex',
    'align-items': 'center',
    gap: '4px',
    padding: '2px 7px',
    'border-radius': '999px',
    'font-size': '10.5px',
    'font-weight': 600,
    background: bgMap[tone],
    color: a[tone],
    'white-space': 'nowrap' as const,
  }
}

const rowStyle = {
  display: 'flex',
  'justify-content': 'space-between' as const,
  'align-items': 'center' as const,
  gap: '8px',
}

/** Long settings values (model refs): CSS ellipsis clamp; the FULL text rides
 *  the element `title` (F2 GUI mirror of the TUI middle-ellipsis). */
const ellipsisTitleStyle = {
  overflow: 'hidden' as const,
  'text-overflow': 'ellipsis' as const,
  'white-space': 'nowrap' as const,
  'min-width': '0px',
}

function pillButtonStyle(active: boolean) {
  const a = guiAccents()
  return {
    padding: '3px 9px',
    'border-radius': '6px',
    border: '1px solid var(--border-weak-base, #3f3f46)',
    background: active ? a.accentBg : 'transparent',
    color: active ? a.accentFg : 'inherit',
    'font-family': 'inherit',
    'font-size': '11px',
    'font-weight': active ? 600 : 500,
    cursor: 'pointer',
  }
}

type GuiMdBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'hr' }
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'mermaid'; code: string }
  | { kind: 'alert'; alertType: string; lines: string[] }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | {
      kind: 'list'
      ordered: boolean
      items: Array<{ text: string; checked?: boolean; indent: number; marker?: string }>
    }
  | { kind: 'paragraph'; text: string }

function parseTableRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
  return trimmed.split('|').map((cell) => cell.trim())
}

function isTableSeparatorLine(line: string): boolean {
  return /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line)
}

function parseMarkdownBlocks(markdown: string): GuiMdBlock[] {
  const rawLines = markdown.split(/\r?\n/)
  const blocks: GuiMdBlock[] = []
  let i = 0

  while (i < rawLines.length) {
    const line = rawLines[i] ?? ''
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)
    if (fenceMatch) {
      const fenceChar = fenceMatch[1]?.[0] ?? '`'
      const fenceLen = fenceMatch[1]?.length ?? 3
      const lang = (fenceMatch[2] ?? '').trim().toLowerCase()
      const codeLines: string[] = []
      i += 1
      while (i < rawLines.length) {
        const inner = rawLines[i] ?? ''
        const closeMatch = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`).test(inner)
        if (closeMatch) {
          i += 1
          break
        }
        codeLines.push(inner)
        i += 1
      }
      const code = codeLines.join('\n')
      if (lang === 'mermaid') blocks.push({ kind: 'mermaid', code })
      else blocks.push({ kind: 'code', lang, code })
      continue
    }

    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1]?.length ?? 1,
        text: headingMatch[2]?.trim() ?? '',
      })
      i += 1
      continue
    }

    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push({ kind: 'hr' })
      i += 1
      continue
    }

    if (
      trimmed.includes('|') &&
      i + 1 < rawLines.length &&
      isTableSeparatorLine(rawLines[i + 1] ?? '')
    ) {
      const headers = parseTableRow(line)
      i += 2
      const rows: string[][] = []
      while (i < rawLines.length) {
        const rowLine = rawLines[i] ?? ''
        if (!rowLine.trim() || !rowLine.includes('|')) break
        rows.push(parseTableRow(rowLine))
        i += 1
      }
      blocks.push({ kind: 'table', headers, rows })
      continue
    }

    if (/^>\s*/.test(trimmed)) {
      const quoteLines: string[] = []
      while (i < rawLines.length && /^\s*>/.test(rawLines[i] ?? '')) {
        quoteLines.push((rawLines[i] ?? '').replace(/^\s*>\s?/, ''))
        i += 1
      }
      const alertMatch = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(
        (quoteLines[0] ?? '').trim(),
      )
      if (alertMatch) {
        const rest = [alertMatch[2]?.trim() ?? '', ...quoteLines.slice(1)].filter(
          (l) => l.length > 0,
        )
        blocks.push({
          kind: 'alert',
          alertType: (alertMatch[1] ?? 'NOTE').toUpperCase(),
          lines: rest,
        })
      } else {
        blocks.push({ kind: 'quote', lines: quoteLines })
      }
      continue
    }

    const listMatch = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line)
    if (listMatch) {
      const ordered = /\d+[.)]/.test(listMatch[2] ?? '')
      const items: Array<{ text: string; checked?: boolean; indent: number; marker?: string }> = []
      while (i < rawLines.length) {
        const cur = rawLines[i] ?? ''
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(cur)
        if (!m) break
        const indent = Math.floor((m[1]?.length ?? 0) / 2)
        const rawText = m[3] ?? ''
        const taskMatch = /^\[([ xX])\]\s+(.*)$/.exec(rawText)
        if (taskMatch) {
          items.push({
            text: taskMatch[2] ?? '',
            checked: (taskMatch[1] ?? '').toLowerCase() === 'x',
            indent,
          })
        } else {
          items.push({ text: rawText, indent, marker: m[2] })
        }
        i += 1
      }
      blocks.push({ kind: 'list', ordered, items })
      continue
    }

    const paraLines: string[] = []
    while (i < rawLines.length) {
      const cur = rawLines[i] ?? ''
      const curTrim = cur.trim()
      if (
        !curTrim ||
        /^(?:#{1,6}\s+|`{3,}|~{3,}|>\s*|---+|\*\*\*+|___+)/.test(curTrim) ||
        /^\s*(?:[-*+]|\d+[.)])\s+/.test(cur) ||
        (curTrim.includes('|') &&
          i + 1 < rawLines.length &&
          isTableSeparatorLine(rawLines[i + 1] ?? ''))
      ) {
        break
      }
      paraLines.push(curTrim)
      i += 1
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: 'paragraph', text: paraLines.join(' ') })
    } else {
      i += 1
    }
  }

  return blocks
}

function renderInlineMarkdown(text: string): JSX.Element {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g)
  return (
    <>
      {parts.map((part) => {
        if (!part) return null
        if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
          return (
            <code
              style={{
                'font-family': 'var(--font-mono, monospace)',
                'font-size': '11px',
                padding: '1px 4px',
                'border-radius': '4px',
                background: 'var(--background-weak, rgba(128, 128, 128, 0.15))',
              }}
            >
              {part.slice(1, -1)}
            </code>
          )
        }
        if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
          return <strong>{part.slice(2, -2)}</strong>
        }
        const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part)
        if (linkMatch) {
          return (
            <span
              title={linkMatch[2]}
              style={{ color: guiAccents().info, 'text-decoration': 'underline' }}
            >
              {linkMatch[1]}
            </span>
          )
        }
        return part
      })}
    </>
  )
}

function renderGuiMarkdownBlocks(markdown: string, onCopy?: (text: string) => void): JSX.Element {
  const blocks = parseMarkdownBlocks(markdown)
  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '10px', 'line-height': '1.5' }}>
      <For each={blocks}>
        {(block) => {
          if (block.kind === 'heading') {
            const size =
              block.level === 1
                ? '15px'
                : block.level === 2
                  ? '13.5px'
                  : block.level === 3
                    ? '12.5px'
                    : '12px'
            return (
              <div
                style={{
                  'font-size': size,
                  'font-weight': 700,
                  color: block.level === 1 ? guiAccents().warn : 'inherit',
                  'border-bottom':
                    block.level <= 2 ? '1px solid var(--border-weak-base, #2e2e32)' : 'none',
                  'padding-bottom': block.level <= 2 ? '4px' : '0',
                  'margin-top': block.level <= 2 ? '4px' : '2px',
                }}
              >
                {renderInlineMarkdown(block.text)}
              </div>
            )
          }
          if (block.kind === 'hr') {
            return (
              <hr
                style={{
                  border: 'none',
                  'border-top': '1px solid var(--border-weak-base, #2e2e32)',
                  margin: '2px 0',
                }}
              />
            )
          }
          if (block.kind === 'alert') {
            const tone: GuiBadgeTone =
              block.alertType === 'CAUTION'
                ? 'bad'
                : block.alertType === 'WARNING'
                  ? 'warn'
                  : block.alertType === 'TIP'
                    ? 'ok'
                    : 'info'
            return (
              <div
                style={{
                  ...cardStyle,
                  'border-left': `3px solid ${guiAccents()[tone]}`,
                  gap: '4px',
                  padding: '8px 10px',
                }}
              >
                <div>
                  <span style={badgeStyle(tone)}>{block.alertType}</span>
                </div>
                <For each={block.lines}>
                  {(l) => <div style={{ 'font-size': '12px' }}>{renderInlineMarkdown(l)}</div>}
                </For>
              </div>
            )
          }
          if (block.kind === 'quote') {
            return (
              <div
                style={{
                  'border-left': '3px solid var(--border-weak-base, #3f3f46)',
                  'padding-left': '10px',
                  color: 'var(--text-weak, #888)',
                  display: 'flex',
                  'flex-direction': 'column',
                  gap: '2px',
                }}
              >
                <For each={block.lines}>{(l) => <div>{renderInlineMarkdown(l)}</div>}</For>
              </div>
            )
          }
          if (block.kind === 'table') {
            return (
              <div
                style={{
                  'overflow-x': 'auto',
                  'border-radius': '8px',
                  border: '1px solid var(--border-weak-base, #2e2e32)',
                }}
              >
                <table
                  style={{
                    width: '100%',
                    'border-collapse': 'collapse',
                    'font-size': '11.5px',
                  }}
                >
                  <thead>
                    <tr style={{ background: 'var(--surface-base, transparent)' }}>
                      <For each={block.headers}>
                        {(h) => (
                          <th
                            style={{
                              'text-align': 'left',
                              padding: '6px 8px',
                              'font-weight': 600,
                              'border-bottom': '1px solid var(--border-weak-base, #2e2e32)',
                            }}
                          >
                            {renderInlineMarkdown(h)}
                          </th>
                        )}
                      </For>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={block.rows}>
                      {(row) => (
                        <tr>
                          <For each={block.headers}>
                            {(_, idx) => (
                              <td
                                style={{
                                  padding: '5px 8px',
                                  'border-top': '1px solid var(--border-weak-base, #2e2e32)',
                                  'vertical-align': 'top',
                                }}
                              >
                                {renderInlineMarkdown(row[idx()] ?? '')}
                              </td>
                            )}
                          </For>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            )
          }
          if (block.kind === 'mermaid') {
            const rendered = renderMermaidToUnicode(block.code.split(/\r?\n/), 88)
            return (
              <div style={cardStyle}>
                <div style={rowStyle}>
                  <span style={badgeStyle('info')}>MERMAID</span>
                  <span style={{ 'font-size': '11px', color: 'var(--text-weak, #888)' }}>
                    {rendered.header}
                  </span>
                </div>
                <pre
                  style={{
                    margin: 0,
                    padding: '8px',
                    'border-radius': '6px',
                    background: 'var(--background-weak, rgba(128, 128, 128, 0.1))',
                    'font-family': 'var(--font-mono, monospace)',
                    'font-size': '11px',
                    'line-height': '1.2',
                    'overflow-x': 'auto',
                  }}
                >
                  {rendered.lines.join('\n')}
                </pre>
              </div>
            )
          }
          if (block.kind === 'code') {
            return (
              <div
                style={{
                  'border-radius': '8px',
                  border: '1px solid var(--border-weak-base, #2e2e32)',
                  background: 'var(--background-weak, rgba(128, 128, 128, 0.1))',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    'justify-content': 'space-between',
                    'align-items': 'center',
                    padding: '4px 8px',
                    background: 'var(--surface-base, transparent)',
                    'border-bottom': '1px solid var(--border-weak-base, #2e2e32)',
                  }}
                >
                  <span style={badgeStyle('muted')}>{block.lang || 'code'}</span>
                  <Show when={onCopy}>
                    <button
                      type="button"
                      onClick={() => onCopy?.(block.code)}
                      style={pillButtonStyle(false)}
                    >
                      {tr('Copy', 'Copiar')}
                    </button>
                  </Show>
                </div>
                <pre
                  style={{
                    margin: 0,
                    padding: '8px 10px',
                    'font-family': 'var(--font-mono, monospace)',
                    'font-size': '11px',
                    'line-height': '1.4',
                    'overflow-x': 'auto',
                  }}
                >
                  <code>{block.code}</code>
                </pre>
              </div>
            )
          }
          if (block.kind === 'list') {
            return (
              <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                <For each={block.items}>
                  {(item, idx) => (
                    <div
                      style={{
                        display: 'flex',
                        'align-items': 'flex-start',
                        gap: '6px',
                        'padding-left': `${item.indent * 14}px`,
                      }}
                    >
                      {item.checked !== undefined ? (
                        <span
                          style={{
                            'font-family': 'var(--font-mono, monospace)',
                            color: item.checked ? guiAccents().ok : 'var(--text-weak, #888)',
                            'font-weight': 700,
                          }}
                        >
                          {item.checked ? '☑' : '☐'}
                        </span>
                      ) : (
                        <span
                          style={{
                            color: 'var(--text-weak, #888)',
                            'font-family': 'var(--font-mono, monospace)',
                          }}
                        >
                          {block.ordered ? (item.marker ?? `${idx() + 1}.`) : '•'}
                        </span>
                      )}
                      <span
                        style={{
                          opacity: item.checked ? 0.75 : 1,
                          'text-decoration': item.checked ? 'line-through' : 'none',
                        }}
                      >
                        {renderInlineMarkdown(item.text)}
                      </span>
                    </div>
                  )}
                </For>
              </div>
            )
          }
          return (
            <div style={{ margin: 0, 'font-size': '12px' }}>{renderInlineMarkdown(block.text)}</div>
          )
        }}
      </For>
    </div>
  )
}

function PantheonSettingsControls(props: {
  ctx: SetupContext<any>
  directory: () => string
  onSaved: () => Promise<void>
}) {
  const [section, setSection] = createSignal<SettingsSectionTab>('overview')
  const [gateScope, setGateScope] = createSignal<OverridesScope>('project')
  const [editingAgent, setEditingAgent] = createSignal<string | null>(null)
  const [agentModelInput, setAgentModelInput] = createSignal('')
  const [agentVariantInput, setAgentVariantInput] = createSignal('default')
  const [busyAction, setBusyAction] = createSignal<string | null>(null)
  const [confirmPurge, setConfirmPurge] = createSignal(false)

  const savePatch = async (patch: Record<string, unknown>, notice?: string) => {
    try {
      const raw = await props.ctx.main(PantheonBridge).saveSettings(
        JSON.stringify({
          directory: props.directory(),
          ...patch,
        }),
      )
      const res = JSON.parse(raw) as { ok?: boolean; error?: string }
      if (res.ok === false) {
        setUiError(res.error ?? tr('Failed to save settings', 'Falha ao salvar configurações'))
        return
      }
      setUiError(null)
      if (patch.tuiPref && typeof patch.tuiPref === 'object') {
        const { id, value } = patch.tuiPref as { id: string; value: string }
        setSharedSnapshot((prev) => {
          const copy = JSON.parse(JSON.stringify(prev)) as GuiSnapshot
          applyTuiRow(copy.tuiPrefs, id, value)
          return copy
        })
      }
      if (notice) setUiNotice(notice)
      await props.onSaved()
    } catch (err) {
      setUiError(
        err instanceof Error
          ? err.message
          : tr('Settings IPC unavailable', 'IPC de configurações indisponível'),
      )
    }
  }

  const triggerAction = async (action: string) => {
    if (busyAction()) return
    if (action === 'legacy-purge' && !confirmPurge()) {
      setConfirmPurge(true)
      setUiNotice(
        tr(
          'Armed: click "Confirm Purge" again to erase local .pantheon stores',
          'Armado: clique em "Confirmar Limpeza Total" novamente para apagar os dados locais de .pantheon',
        ),
      )
      return
    }
    setConfirmPurge(false)
    setBusyAction(action)
    try {
      const raw = await props.ctx.main(PantheonBridge).runAction(
        JSON.stringify({
          directory: props.directory(),
          action,
          channel: sharedSnapshot().updateChannel,
        }),
      )
      const res = JSON.parse(raw) as { ok?: boolean; error?: string; message?: string }
      if (res.ok === false) {
        setUiError(res.error ?? tr('Action failed', 'Falha na ação'))
      } else {
        setUiError(null)
        if (res.message) setUiNotice(res.message)
      }
      await props.onSaved()
    } catch (err) {
      setUiError(
        err instanceof Error
          ? err.message
          : tr('Action IPC unavailable', 'IPC de ação indisponível'),
      )
    } finally {
      setBusyAction(null)
    }
  }

  const scopedBehaviors = () =>
    gateScope() === 'project' ? sharedSnapshot().behaviorsProject : sharedSnapshot().behaviorsGlobal

  const tui = () => sharedSnapshot().tuiPrefs

  const renderTuiCycle = (
    id: string,
    label: string,
    current: string,
    options: readonly string[],
  ) => (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
      <div style={rowStyle}>
        <span style={{ 'font-size': '12px' }}>{label}</span>
        <span style={{ opacity: 0.7, 'font-family': 'monospace', 'font-size': '11px' }}>
          {current}
        </span>
      </div>
      <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
        {options.map((opt) => (
          <button
            type="button"
            onClick={() => void savePatch({ tuiPref: { id, value: opt } })}
            style={pillButtonStyle(current === opt)}
          >
            {opt}
          </button>
        ))}
      </div>
    </div>
  )

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
      {/* Notice Banner */}
      <Show when={uiNotice() !== null}>
        <div
          style={{
            display: 'flex',
            'flex-shrink': 0,
            'justify-content': 'space-between',
            'align-items': 'center',
            padding: '6px 8px',
            'border-radius': '4px',
            border: `1px solid ${guiAccents().warn}`,
            color: guiAccents().warn,
            'font-size': '11px',
          }}
        >
          <span>{uiNotice()}</span>
          <button
            type="button"
            onClick={() => setUiNotice(null)}
            style={{
              border: 'none',
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
            }}
          >
            ✕
          </button>
        </div>
      </Show>

      {/* Section Pill Navigation */}
      <div style={{ display: 'flex', 'flex-shrink': 0, 'flex-wrap': 'wrap', gap: '4px' }}>
        {(
          [
            ['overview', tr('Overview & Costs', 'Visão Geral & Custos')],
            ['gates', tr('Safety Gates', 'Portões de Segurança')],
            ['preset', tr('Presets & Models', 'Presets & Modelos')],
            ['decision', tr('Smart Routing (Jev)', 'Roteamento Inteligente (Jev)')],
            ['ui', tr('UI & Cockpit', 'UI & Cockpit')],
            ['autonomy', tr('Autonomy & Risk Filter', 'Autonomia & Filtro de Risco')],
            ['updates', tr('Updates & Cleanup', 'Atualizações & Limpeza')],
            ['doctor', tr('Health & About', 'Saúde & Sobre')],
          ] as const
        ).map(([id, label]) => (
          <button
            type="button"
            onClick={() => {
              setConfirmPurge(false)
              setSection(id)
            }}
            style={pillButtonStyle(section() === id)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 1. Overview & Cost */}
      <Show when={section() === 'overview'}>
        <div style={cardStyle}>
          <div style={{ 'font-weight': 600 }}>
            {tr('OpenCode Spend (Today / 30d)', 'Gastos OpenCode (Hoje / 30d)')}
          </div>
          <div style={rowStyle}>
            <span>{tr('Total Cost', 'Custo Total')}</span>
            <span style={{ 'font-family': 'monospace', 'font-weight': 600 }}>
              {`$${sharedSnapshot().todayCostUSD.toFixed(2)} / $${sharedSnapshot().monthCostUSD.toFixed(2)}`}
            </span>
          </div>
          <Show when={sharedSnapshot().modelSpend.length > 0}>
            <div
              style={{
                display: 'flex',
                'flex-direction': 'column',
                gap: '4px',
                'border-top': '1px solid var(--border-weak-base, #2e2e32)',
                'padding-top': '6px',
              }}
            >
              <span style={{ opacity: 0.75, 'font-size': '11px' }}>
                {tr('30d Model Breakdown', 'Detalhamento por Modelo (30d)')}
              </span>
              <For each={sharedSnapshot().modelSpend}>
                {(m) => (
                  <div style={{ ...rowStyle, 'font-size': '11px', 'font-family': 'monospace' }}>
                    <span
                      title={`${m.providerID}/${m.modelID}`}
                      style={{ ...ellipsisTitleStyle, opacity: 0.9 }}
                    >
                      {`${m.providerID}/${m.modelID}`}
                    </span>
                    <span style={{ opacity: 0.75 }}>
                      {`${(m.tokens / 1000).toFixed(1)}k tok · ${m.estimatedUsd !== undefined ? `$${m.estimatedUsd.toFixed(2)}` : tr('unpriced', 'sem preço')}`}
                    </span>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>

        <div style={cardStyle}>
          <div style={rowStyle}>
            <span>{tr('Auto-Permissions Gate', 'Portão Auto-Permissões')}</span>
            <div style={{ display: 'flex', gap: '4px' }}>
              {(['shadow', 'enforce', 'off'] as const).map((mode) => (
                <button
                  type="button"
                  onClick={() => void savePatch({ gateMode: mode })}
                  style={pillButtonStyle(sharedSnapshot().gateMode === mode)}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
          <div style={rowStyle}>
            <span>{tr('Risk Filter (J1 Startup Env)', 'Filtro de Risco J1 (Startup Env)')}</span>
            <span style={{ 'font-family': 'monospace', 'font-size': '11px' }}>
              {`${guiJ1ModeLabel(sharedSnapshot().j1Mode)} (${sharedSnapshot().j1Threshold})`}
            </span>
          </div>
        </div>

        <div
          title={sharedSnapshot().presetProjectOverride ?? sharedSnapshot().activePreset}
          style={{ opacity: 0.75, 'font-size': '11px' }}
        >
          {`Preset: ${sharedSnapshot().presetProjectOverride ?? sharedSnapshot().activePreset} · ${tr('Decision', 'Decisão')}: ${sharedSnapshot().decisionEnabled ? sharedSnapshot().decisionMode : tr('off', 'desligado')} · ${tr('Overrides', 'Substituições')}: ${sharedSnapshot().overridesCount} · ${tr('Plans', 'Planos')}: ${sharedSnapshot().artifactsCount} · Jobs: ${sharedSnapshot().activeJobs.length}`}
        </div>
      </Show>

      {/* UI & Cockpit Preferences */}
      <Show when={section() === 'ui'}>
        <div style={cardStyle}>
          <div style={{ 'font-weight': 600 }}>
            {tr('Cockpit Behavior', 'Comportamento do Cockpit')}
          </div>
          <div style={rowStyle}>
            <span>{tr('Cockpit Auto-Open', 'Abrir Cockpit Automaticamente')}</span>
            <button
              type="button"
              onClick={() => void savePatch({ cockpitAutoOpen: !sharedSnapshot().cockpitAutoOpen })}
              style={{
                ...pillButtonStyle(false),
                color: sharedSnapshot().cockpitAutoOpen ? guiAccents().ok : guiAccents().bad,
              }}
            >
              {sharedSnapshot().cockpitAutoOpen
                ? tr('enabled', 'ativado')
                : tr('disabled', 'desativado')}
            </button>
          </div>
          <div style={rowStyle}>
            <span>{tr('Show Todo Block in Cockpit', 'Mostrar Bloco Todo no Cockpit')}</span>
            <button
              type="button"
              onClick={() => void savePatch({ cockpitShowTodo: !sharedSnapshot().cockpitShowTodo })}
              style={{
                ...pillButtonStyle(false),
                color: sharedSnapshot().cockpitShowTodo ? guiAccents().ok : guiAccents().bad,
              }}
            >
              {sharedSnapshot().cockpitShowTodo
                ? tr('enabled', 'ativado')
                : tr('disabled', 'desativado')}
            </button>
          </div>
        </div>

        <div style={cardStyle}>
          <div style={{ 'font-weight': 600 }}>
            {tr('Language, Theme & Accent', 'Idioma, Tema & Destaque')}
          </div>
          {renderTuiCycle(
            'tui.layout.language',
            tr('Language / Idioma', 'Idioma / Language'),
            tui().layout.language ?? 'auto',
            LANGUAGE_CYCLE,
          )}
          {renderTuiCycle(
            'tui.theme.accent',
            tr('Accent Color', 'Cor de Destaque'),
            tui().theme?.accent ?? 'host',
            ACCENT_COLORS_CYCLE,
          )}
          {renderTuiCycle(
            'tui.theme.mode',
            tr('Theme Mode', 'Modo do Tema'),
            tui().theme?.mode ?? 'auto',
            THEME_MODES_CYCLE,
          )}
          {renderTuiCycle(
            'tui.layout.preset',
            tr('Layout Density', 'Densidade do Layout'),
            tui().layout.preset ?? 'comfortable',
            LAYOUT_PRESETS_CYCLE,
          )}
        </div>
      </Show>

      {/* 2. Gates & Behavior Overrides */}
      <Show when={section() === 'gates'}>
        <div style={cardStyle}>
          <div style={rowStyle}>
            <span style={{ 'font-weight': 600 }}>
              {tr('Overrides Scope', 'Escopo de Substituições')}
            </span>
            <div style={{ display: 'flex', gap: '4px' }}>
              {(['project', 'global'] as const).map((sc) => (
                <button
                  type="button"
                  onClick={() => setGateScope(sc)}
                  style={pillButtonStyle(gateScope() === sc)}
                >
                  {sc === 'project'
                    ? tr('project (.pantheon)', 'projeto (.pantheon)')
                    : tr('global (~/.config)', 'global (~/.config)')}
                </button>
              ))}
            </div>
          </div>
          <Show when={gateScope() === 'global' && sharedSnapshot().corruptGlobalOverrides}>
            <span style={{ color: guiAccents().bad, 'font-size': '11px' }}>
              {tr(
                'Global overrides file is unreadable — repair with `doctor --fix` before editing.',
                'Arquivo global de substituições ilegível — repare com `doctor --fix` antes de editar.',
              )}
            </span>
          </Show>
        </div>

        {(['install', 'runtime'] as const).map((kind) => (
          <div style={cardStyle}>
            <div style={{ 'font-weight': 600 }}>
              {kind === 'install'
                ? tr('Install Skills', 'Skills Instaladas')
                : tr('Runtime Gates', 'Portões de Execução')}
            </div>
            <For each={scopedBehaviors().filter((b) => b.kind === kind)}>
              {(beh) => {
                const blockedByProject = () => gateScope() === 'global' && beh.projectOverride
                return (
                  <div style={rowStyle}>
                    <div style={{ display: 'flex', 'flex-direction': 'column' }}>
                      <span title={beh.title}>
                        {beh.title}
                        <Show when={beh.projectOverride}>
                          <span style={{ opacity: 0.65, 'font-size': '10px' }}>
                            {tr(' (project)', ' (projeto)')}
                          </span>
                        </Show>
                      </span>
                      <span style={{ opacity: 0.65, 'font-size': '10px' }}>{beh.description}</span>
                    </div>
                    <button
                      type="button"
                      disabled={blockedByProject()}
                      onClick={() =>
                        void savePatch({
                          overrideToggle: {
                            id: beh.id,
                            scope: gateScope(),
                            enabled: !beh.enabled,
                          },
                        })
                      }
                      style={{
                        ...pillButtonStyle(false),
                        opacity: blockedByProject() ? 0.45 : 1,
                        cursor: blockedByProject() ? 'not-allowed' : 'pointer',
                        color: beh.enabled ? guiAccents().ok : guiAccents().bad,
                      }}
                    >
                      {beh.enabled ? tr('enabled', 'ativado') : tr('disabled', 'desativado')}
                    </button>
                  </div>
                )
              }}
            </For>
          </div>
        ))}
      </Show>

      {/* 3. Presets & Per-Agent Models */}
      <Show when={section() === 'preset'}>
        <div style={cardStyle}>
          <div style={rowStyle}>
            <span style={{ 'font-weight': 600 }}>
              {tr('Model Preset (Global)', 'Preset de Modelo (Global)')}
            </span>
            <span
              title={sharedSnapshot().presetProjectOverride ?? sharedSnapshot().activePreset}
              style={{
                ...ellipsisTitleStyle,
                opacity: 0.7,
                'font-family': 'monospace',
                'font-size': '11px',
              }}
            >
              {sharedSnapshot().presetProjectOverride
                ? `${tr('project wins', 'projeto prevalece')}: ${sharedSnapshot().presetProjectOverride}`
                : sharedSnapshot().activePreset}
            </span>
          </div>
          <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
            {[PRESET_NONE, ...PRESET_NAMES].map((preset) => (
              <button
                type="button"
                onClick={() =>
                  void savePatch(
                    { preset },
                    tr(`Global preset set to ${preset}`, `Preset global definido para ${preset}`),
                  )
                }
                style={pillButtonStyle(sharedSnapshot().activePreset === preset)}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div style={cardStyle}>
          <div style={rowStyle}>
            <span style={{ 'font-weight': 600 }}>
              {tr('Vision Model (vision_describe)', 'Modelo de Visão (vision_describe)')}
            </span>
            <span
              title={sharedSnapshot().visionModel}
              style={{
                ...ellipsisTitleStyle,
                opacity: 0.7,
                'font-family': 'monospace',
                'font-size': '11px',
              }}
            >
              {sharedSnapshot().visionModel}
            </span>
          </div>
          <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
            {VISION_MODEL_OPTIONS.map((vm) => (
              <button
                type="button"
                onClick={() =>
                  void savePatch(
                    { visionModel: vm },
                    tr(`Vision model set to ${vm}`, `Modelo de visão definido para ${vm}`),
                  )
                }
                style={pillButtonStyle(sharedSnapshot().visionModel === vm)}
              >
                {vm}
              </button>
            ))}
          </div>
        </div>

        <div style={cardStyle}>
          <div style={{ 'font-weight': 600 }}>
            {tr(
              'Per-Agent Model Overrides (.pantheon/active-preset.json)',
              'Modelos por Agente (.pantheon/active-preset.json)',
            )}
          </div>
          <For each={sharedSnapshot().agentModels}>
            {(item) => (
              <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                <div style={rowStyle}>
                  <span style={{ 'font-family': 'monospace', 'font-weight': 600 }}>
                    {item.agent}
                  </span>
                  <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                    <span
                      title={item.model ? `${item.model} (${item.variant})` : undefined}
                      style={{
                        ...ellipsisTitleStyle,
                        opacity: 0.8,
                        'font-family': 'monospace',
                        'font-size': '11px',
                      }}
                    >
                      {item.model
                        ? `${item.model} (${item.variant})`
                        : tr('preset default', 'padrão do preset')}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (editingAgent() === item.agent) {
                          setEditingAgent(null)
                        } else {
                          setEditingAgent(item.agent)
                          setAgentModelInput(item.model)
                          setAgentVariantInput(item.variant || 'default')
                        }
                      }}
                      style={pillButtonStyle(editingAgent() === item.agent)}
                    >
                      {editingAgent() === item.agent
                        ? tr('Cancel', 'Cancelar')
                        : tr('Edit', 'Editar')}
                    </button>
                  </div>
                </div>
                <Show when={editingAgent() === item.agent}>
                  <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
                    <input
                      type="text"
                      placeholder={tr(
                        'provider/model-id (empty = clear)',
                        'provedor/id-modelo (vazio = limpar)',
                      )}
                      value={agentModelInput()}
                      onInput={(e) => setAgentModelInput(e.currentTarget.value)}
                      style={{
                        flex: 1,
                        padding: '3px 6px',
                        'border-radius': '4px',
                        border: '1px solid var(--border-weak-base, #3f3f46)',
                        background: 'transparent',
                        color: 'inherit',
                        'font-family': 'monospace',
                        'font-size': '11px',
                      }}
                    />
                    <select
                      value={agentVariantInput()}
                      onChange={(e) => setAgentVariantInput(e.currentTarget.value)}
                      style={{
                        padding: '3px 6px',
                        'border-radius': '4px',
                        border: '1px solid var(--border-weak-base, #3f3f46)',
                        background: guiIsLight()
                          ? 'var(--input-base, #ffffff)'
                          : 'var(--input-base, #18181b)',
                        color: 'inherit',
                        'font-size': '11px',
                      }}
                    >
                      <option value="default">default</option>
                      <option value="low">low</option>
                      <option value="medium">medium</option>
                      <option value="high">high</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const agent = item.agent
                        const model = agentModelInput()
                        const variant = agentVariantInput()
                        setEditingAgent(null)
                        void savePatch(
                          { agentModel: { agent, model, variant } },
                          tr(`Updated ${agent} model override`, `Modelo de ${agent} atualizado`),
                        )
                      }}
                      style={pillButtonStyle(true)}
                    >
                      {tr('Save', 'Salvar')}
                    </button>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>

      {/* 4. Decision Router (Jev) */}
      <Show when={section() === 'decision'}>
        <div style={cardStyle}>
          <div style={{ 'font-weight': 600 }}>
            {tr('Decision Assistant (Jev)', 'Assistente de Decisão (Jev)')}
          </div>
          <Show when={sharedSnapshot().decisionCorrupt}>
            <span style={{ color: guiAccents().bad, 'font-size': '11px' }}>
              {tr(
                'decision-router.json is corrupt — repair via `decision-router setup-model`.',
                'decision-router.json está corrompido — repare via `decision-router setup-model`.',
              )}
            </span>
          </Show>
          <div style={rowStyle}>
            <span>{tr('Jev Assistant', 'Assistente Jev')}</span>
            <button
              type="button"
              onClick={() => void savePatch({ decisionEnabled: !sharedSnapshot().decisionEnabled })}
              style={pillButtonStyle(sharedSnapshot().decisionEnabled)}
            >
              {sharedSnapshot().decisionEnabled
                ? tr('enabled', 'ativado')
                : tr('disabled', 'desativado')}
            </button>
          </div>
          <div style={rowStyle}>
            <span>{tr('Operation Mode', 'Modo de Operação')}</span>
            <div style={{ display: 'flex', gap: '4px' }}>
              {DECISION_SELECTION_CYCLE.map((mode) => (
                <button
                  type="button"
                  onClick={() => void savePatch({ decisionMode: mode })}
                  style={pillButtonStyle(sharedSnapshot().decisionMode === mode)}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
            <div style={rowStyle}>
              <span>{tr('Decision Model Target', 'Modelo de Decisão Alvo')}</span>
              <span
                title={sharedSnapshot().decisionTarget}
                style={{
                  ...ellipsisTitleStyle,
                  opacity: 0.7,
                  'font-family': 'monospace',
                  'font-size': '11px',
                }}
              >
                {sharedSnapshot().decisionMode === 'local'
                  ? tr('local (on-device)', 'local (no dispositivo)')
                  : sharedSnapshot().decisionTarget}
              </span>
            </div>
            <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
              {DECISION_TARGET_CYCLE.map((target) => (
                <button
                  type="button"
                  onClick={() => void savePatch({ decisionTarget: target })}
                  style={pillButtonStyle(sharedSnapshot().decisionTarget === target)}
                >
                  {target}
                </button>
              ))}
            </div>
          </div>
          <div style={rowStyle}>
            <span>{tr('Cloud API Egress Consent', 'Consentimento de API na Nuvem (Egress)')}</span>
            <button
              type="button"
              onClick={() => void savePatch({ decisionConsent: !sharedSnapshot().decisionConsent })}
              style={{
                ...pillButtonStyle(false),
                color: sharedSnapshot().decisionConsent ? guiAccents().ok : guiAccents().bad,
              }}
            >
              {sharedSnapshot().decisionConsent
                ? tr('granted', 'permitido')
                : tr('not granted', 'não permitido')}
            </button>
          </div>
          <Show when={sharedSnapshot().decisionCandidates.length > 0}>
            <div
              title={sharedSnapshot()
                .decisionCandidates.map((c) => `${c.provider}/${c.model}`)
                .join(', ')}
              style={{
                ...ellipsisTitleStyle,
                opacity: 0.75,
                'font-size': '11px',
                'font-family': 'monospace',
              }}
            >
              {`${tr('Candidates', 'Candidatos')}: ${sharedSnapshot()
                .decisionCandidates.map((c) => `${c.provider}/${c.model}`)
                .join(', ')}`}
            </div>
          </Show>
        </div>

        <div style={cardStyle}>
          <div style={{ 'font-weight': 600 }}>
            {tr('Provider Credentials (Status Only)', 'Credenciais de Provedores (Apenas Status)')}
          </div>
          <For each={sharedSnapshot().credentials}>
            {(cred) => (
              <div style={rowStyle}>
                <div style={{ display: 'flex', 'flex-direction': 'column' }}>
                  <span style={{ 'font-family': 'monospace', 'font-size': '11px' }}>
                    {cred.provider}
                  </span>
                  <span style={{ opacity: 0.65, 'font-size': '10px' }}>{cred.note}</span>
                </div>
                <span
                  style={{
                    'font-family': 'monospace',
                    'font-size': '11px',
                    color: cred.status === 'MISSING' ? guiAccents().bad : guiAccents().ok,
                  }}
                >
                  {cred.status}
                </span>
              </div>
            )}
          </For>
        </div>
      </Show>

      {/* 5. Autonomy & J1 Safety */}
      <Show when={section() === 'autonomy'}>
        <div style={cardStyle}>
          <div style={rowStyle}>
            <span style={{ 'font-weight': 600 }}>
              {tr('Auto-Continue Loop (goal_loop)', 'Loop de Continuação Automática (goal_loop)')}
            </span>
            <Show when={sharedSnapshot().goalLoopRestartPending}>
              <span style={{ color: guiAccents().warn, 'font-size': '11px' }}>
                {tr('Restart OpenCode to apply', 'Reinicie o OpenCode para aplicar')}
              </span>
            </Show>
          </div>
          <div style={rowStyle}>
            <span>{tr('Enabled', 'Ativado')}</span>
            <button
              type="button"
              onClick={() =>
                void savePatch({ goalLoop: { enabled: !sharedSnapshot().goalLoop.enabled } })
              }
              style={{
                ...pillButtonStyle(false),
                color: sharedSnapshot().goalLoop.enabled ? guiAccents().ok : guiAccents().bad,
              }}
            >
              {sharedSnapshot().goalLoop.enabled
                ? tr('enabled', 'ativado')
                : tr('disabled', 'desativado')}
            </button>
          </div>
          <div style={rowStyle}>
            <span>{tr('Max Continuations', 'Limite de Continuações')}</span>
            <div style={{ display: 'flex', gap: '4px' }}>
              {MAX_CONTINUATIONS_CYCLE.map((val) => (
                <button
                  type="button"
                  onClick={() => void savePatch({ goalLoop: { maxContinuations: Number(val) } })}
                  style={pillButtonStyle(
                    String(sharedSnapshot().goalLoop.maxContinuations) === val,
                  )}
                >
                  {val}
                </button>
              ))}
            </div>
          </div>
          <div style={rowStyle}>
            <span>{tr('Cooldown (ms)', 'Intervalo (ms)')}</span>
            <div style={{ display: 'flex', gap: '4px' }}>
              {COOLDOWN_MS_CYCLE.map((val) => (
                <button
                  type="button"
                  onClick={() => void savePatch({ goalLoop: { cooldownMs: Number(val) } })}
                  style={pillButtonStyle(String(sharedSnapshot().goalLoop.cooldownMs) === val)}
                >
                  {val}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div style={cardStyle}>
          <div style={{ 'font-weight': 600 }}>
            {tr('Decision Budgets (Jev)', 'Orçamentos de Decisão (Jev)')}
          </div>
          <div style={rowStyle}>
            <span>{tr('Monthly Cap (USD)', 'Teto Mensal (USD)')}</span>
            <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
              {MONTHLY_USD_CYCLE.map((val) => (
                <button
                  type="button"
                  onClick={() => void savePatch({ budgetMonthly: val })}
                  style={pillButtonStyle(formatUsd(sharedSnapshot().budgets.monthlyUsd) === val)}
                >
                  {val}
                </button>
              ))}
            </div>
          </div>
          <div style={rowStyle}>
            <span>{tr('Per-Decision Cap', 'Teto por Decisão')}</span>
            <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
              {PER_DECISION_USD_CYCLE.map((val) => (
                <button
                  type="button"
                  onClick={() => void savePatch({ budgetPerDecision: val })}
                  style={pillButtonStyle(
                    formatUsd(sharedSnapshot().budgets.perDecisionUsd) === val,
                  )}
                >
                  {val}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* F4 persisted goals/schedules (read-only mirror of the Autonomy tab groups). */}
        <For each={sharedSnapshot().autonomyReadOnlyGroups}>
          {(grp) => (
            <div style={cardStyle}>
              <div style={{ 'font-weight': 600 }}>{grp.title}</div>
              <div style={{ opacity: 0.75, 'font-size': '11px' }}>
                {tr(
                  'Read-only — persisted on disk; schedule/goal editing is not available here.',
                  'Somente leitura — persistido em disco; editar metas/agendamentos não está disponível aqui.',
                )}
              </div>
              <For each={grp.rows}>
                {(row) => (
                  <div style={{ display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
                    <div style={rowStyle}>
                      <span title={row.name} style={{ ...ellipsisTitleStyle }}>
                        {row.name}
                      </span>
                      <span style={{ 'font-family': 'monospace', 'font-size': '11px' }}>
                        {row.value}
                      </span>
                    </div>
                    <Show when={row.note}>
                      <span style={{ opacity: 0.65, 'font-size': '10px' }} title={row.note}>
                        {row.note}
                      </span>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          )}
        </For>

        <div style={cardStyle}>
          <div style={rowStyle}>
            <div style={{ 'font-weight': 600 }}>
              {tr('Risk Filter (J1)', 'Filtro de Risco (J1)')}
            </div>
            <button
              type="button"
              onClick={() =>
                void savePatch({
                  overrideToggle: {
                    id: 'gate-j1-risk-gate',
                    scope: gateScope(),
                    enabled: sharedSnapshot().j1DisabledByOverride,
                  },
                })
              }
              style={{
                ...pillButtonStyle(false),
                color: sharedSnapshot().j1DisabledByOverride ? guiAccents().bad : guiAccents().ok,
              }}
            >
              {sharedSnapshot().j1DisabledByOverride
                ? tr(`disabled (${gateScope()})`, `desativado (${gateScope()})`)
                : tr(`enabled (${gateScope()})`, `ativado (${gateScope()})`)}
            </button>
          </div>
          <div style={rowStyle}>
            <span>{tr('Mode', 'Modo')}</span>
            <div style={{ display: 'flex', gap: '4px', 'flex-wrap': 'wrap' }}>
              {(['off', 'shadow', 'warn', 'enforce'] as const).map((mode) => (
                <span style={badgeStyle(sharedSnapshot().j1Mode === mode ? 'info2' : 'muted')}>
                  {guiJ1ModeLabel(mode)}
                </span>
              ))}
            </div>
          </div>
          <div style={rowStyle}>
            <span>{tr('Enforce Threshold', 'Limite de Bloqueio')}</span>
            <span style={{ 'font-family': 'monospace' }}>{sharedSnapshot().j1Threshold}</span>
          </div>
          <div style={rowStyle}>
            <span>{tr('Gate Status', 'Status do Portão')}</span>
            <span style={{ 'font-family': 'monospace' }}>
              {sharedSnapshot().j1DisabledByOverride
                ? tr('disabled via overrides', 'desativado via substituições')
                : sharedSnapshot().j1Mode === 'off'
                  ? tr('off (env unset)', 'desligado (env não definida)')
                  : tr('active', 'ativo')}
            </span>
          </div>
          <div style={rowStyle}>
            <span style={{ opacity: 0.65, 'font-size': '10px' }}>
              {`${J1_FLAG_ENV} / ${J1_THRESHOLD_ENV} · ${tr('read once at startup', 'lido uma vez na inicialização')}`}
            </span>
            <button
              type="button"
              onClick={() => {
                const cmd = `${J1_FLAG_ENV}=enforce ${J1_THRESHOLD_ENV}=${sharedSnapshot().j1Threshold}`
                try {
                  if (typeof props.ctx.system?.copy === 'function') {
                    void props.ctx.system.copy(cmd)
                  } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                    void navigator.clipboard.writeText(cmd)
                  }
                  setUiNotice(tr('Copied J1 env vars', 'Variáveis J1 copiadas'))
                } catch {
                  /* ignore */
                }
              }}
              style={pillButtonStyle(false)}
            >
              {tr('Copy env', 'Copiar env')}
            </button>
          </div>
        </div>
      </Show>

      {/* 6. Updates & Legacy Cleanup */}
      <Show when={section() === 'updates'}>
        <div style={cardStyle}>
          <div style={{ 'font-weight': 600 }}>{tr('Plugin Updates', 'Atualizações do Plugin')}</div>
          <div style={rowStyle}>
            <span>{tr('Channel', 'Canal')}</span>
            <div style={{ display: 'flex', gap: '4px' }}>
              {(['stable', 'beta'] as const).map((ch) => (
                <button
                  type="button"
                  onClick={() => void savePatch({ updateChannel: ch })}
                  style={pillButtonStyle(sharedSnapshot().updateChannel === ch)}
                >
                  {ch}
                </button>
              ))}
            </div>
          </div>
          <div style={rowStyle}>
            <span>{tr('Latest Registry Version', 'Última Versão no Registro')}</span>
            <span style={{ 'font-family': 'monospace' }}>
              {sharedSnapshot().latestVersion
                ? `v${sharedSnapshot().latestVersion}`
                : tr('not checked', 'não verificado')}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
            <button
              type="button"
              disabled={busyAction() !== null}
              onClick={() => void triggerAction('update-check')}
              style={pillButtonStyle(false)}
            >
              {busyAction() === 'update-check'
                ? tr('Checking…', 'Verificando…')
                : tr('Check Now', 'Verificar Agora')}
            </button>
            <button
              type="button"
              disabled={busyAction() !== null}
              onClick={() => void triggerAction('update-run')}
              style={pillButtonStyle(true)}
            >
              {busyAction() === 'update-run'
                ? tr('Updating…', 'Atualizando…')
                : tr('Update / Refresh Plugin', 'Atualizar / Recarregar Plugin')}
            </button>
          </div>
        </div>

        <div style={cardStyle}>
          <div style={{ 'font-weight': 600 }}>
            {tr('Legacy, Drift & Cleanup', 'Legado, Drift & Limpeza')}
          </div>
          <div style={rowStyle}>
            <span>{tr('Audit Status', 'Status da Auditoria')}</span>
            <span style={{ 'font-family': 'monospace' }}>
              {sharedSnapshot().legacyAudit
                ? sharedSnapshot().legacyAudit?.total === 0
                  ? tr('clean (0 obsolete)', 'limpo (0 obsoletos)')
                  : `${sharedSnapshot().legacyAudit?.total ?? 0} ${tr('item(s)', 'item(ns)')} (${formatBytes(sharedSnapshot().legacyAudit?.totalBytes ?? 0)})`
                : tr('not scanned', 'não verificado')}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
            <button
              type="button"
              disabled={busyAction() !== null}
              onClick={() => void triggerAction('legacy-scan')}
              style={pillButtonStyle(false)}
            >
              {busyAction() === 'legacy-scan'
                ? tr('Scanning…', 'Verificando…')
                : tr('Scan Legacy & Drift', 'Verificar Legado & Drift')}
            </button>
            <button
              type="button"
              disabled={busyAction() !== null}
              onClick={() => void triggerAction('legacy-clean')}
              style={pillButtonStyle(false)}
            >
              {busyAction() === 'legacy-clean'
                ? tr('Cleaning…', 'Limpando…')
                : tr('Migrate & Clean Obsolete', 'Migrar & Limpar Obsoletos')}
            </button>
            <button
              type="button"
              disabled={busyAction() !== null}
              onClick={() => void triggerAction('legacy-purge')}
              style={{
                ...pillButtonStyle(confirmPurge()),
                border: `1px solid ${guiAccents().bad}`,
                color: confirmPurge() ? guiAccents().accentFg : guiAccents().bad,
                background: confirmPurge() ? guiAccents().bad : 'transparent',
              }}
            >
              {busyAction() === 'legacy-purge'
                ? tr('Purging…', 'Apagando…')
                : confirmPurge()
                  ? tr('Confirm Purge (.pantheon)', 'Confirmar Limpeza Total (.pantheon)')
                  : tr('Purge Pantheon Data', 'Apagar Dados do Pantheon')}
            </button>
          </div>
        </div>
      </Show>

      {/* 8. Doctor, Changelog & About */}
      <Show when={section() === 'doctor'}>
        <div style={cardStyle}>
          <div style={{ 'font-weight': 600 }}>
            {tr('Doctor Health (File-Derived)', 'Saúde Doctor (Baseado em Arquivos)')}
          </div>
          <div style={rowStyle}>
            <span>{tr('Install Version', 'Versão Instalada')}</span>
            <span style={{ 'font-family': 'monospace' }}>
              {`${sharedSnapshot().doctor.installVersion} (${sharedSnapshot().doctor.installStatus})`}
            </span>
          </div>
          <div style={rowStyle}>
            <span>{`${tr('Node Runtime', 'Runtime Node')} (>= ${MIN_SUPPORTED_NODE_VERSION})`}</span>
            <span
              style={{
                'font-family': 'monospace',
                color: sharedSnapshot().doctor.nodeSupported ? guiAccents().ok : guiAccents().bad,
              }}
            >
              {`v${sharedSnapshot().doctor.nodeVersion}`}
            </span>
          </div>
          <div style={rowStyle}>
            <span>{tr('Overrides Health', 'Saúde das Substituições')}</span>
            <span style={{ 'font-family': 'monospace' }}>
              {sharedSnapshot().doctor.overridesStatus}
            </span>
          </div>
          <div style={rowStyle}>
            <span>{tr('Decision Config', 'Configuração de Decisão')}</span>
            <span style={{ 'font-family': 'monospace' }}>
              {sharedSnapshot().doctor.decisionStatus}
            </span>
          </div>
        </div>

        <Show when={sharedSnapshot().changelogHighlights.length > 0}>
          <div style={cardStyle}>
            <div style={{ 'font-weight': 600 }}>
              {`${tr("What's New in v", 'Novidades na v')}${resolveRunningVersion()}`}
            </div>
            <For each={sharedSnapshot().changelogHighlights.slice(0, 8)}>
              {(hl) => (
                <div style={{ 'font-size': '11px' }}>
                  <strong title={hl.title} style={{ ...ellipsisTitleStyle }}>
                    {hl.title}
                  </strong>
                  <span style={{ opacity: 0.75 }}>{`: ${hl.detail}`}</span>
                </div>
              )}
            </For>
          </div>
        </Show>

        <div style={cardStyle}>
          <div style={{ 'font-weight': 600 }}>
            {sharedSnapshot().aboutToolsTitle || tr('Native tools', 'Ferramentas nativas')}
          </div>
          <For each={sharedSnapshot().aboutToolGroups}>
            {(grp) => (
              <div style={{ display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
                <div style={rowStyle}>
                  <span style={{ 'font-size': '11px', 'font-weight': 600 }}>{grp.name}</span>
                  <span style={{ 'font-family': 'monospace', 'font-size': '10px', opacity: 0.8 }}>
                    {grp.value}
                  </span>
                </div>
                <span style={{ opacity: 0.65, 'font-size': '10px', 'font-family': 'monospace' }}>
                  {grp.note}
                </span>
              </div>
            )}
          </For>
        </div>

        {/* F6 commands & automation (read-only mirror of the About group). */}
        <For each={sharedSnapshot().aboutCommandGroups}>
          {(grp) => (
            <div style={cardStyle}>
              <div style={{ 'font-weight': 600 }}>{grp.title}</div>
              <For each={grp.rows}>
                {(row) => (
                  <div style={{ display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
                    <div style={rowStyle}>
                      <span title={row.name} style={{ ...ellipsisTitleStyle }}>
                        {row.name}
                      </span>
                      <span
                        title={row.value}
                        style={{
                          ...ellipsisTitleStyle,
                          'font-family': 'monospace',
                          'font-size': '10px',
                          opacity: 0.8,
                        }}
                      >
                        {row.value}
                      </span>
                    </div>
                    <Show when={row.note}>
                      <span
                        style={{ opacity: 0.65, 'font-size': '10px', 'font-family': 'monospace' }}
                        title={row.note}
                      >
                        {row.note}
                      </span>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          )}
        </For>
      </Show>
    </div>
  )
}

function PantheonSettingsView(props: { ctx: SetupContext<any> }) {
  onCleanup(attachGuiThemeListeners())
  const effectiveDirectory = () => resolveActiveDirectory(props.ctx)

  const refresh = async () => {
    try {
      const dir = effectiveDirectory()
      if (dir) setActiveDirectory(dir)
      const raw = await props.ctx.main(PantheonBridge).snapshot(dir)
      setSharedSnapshot(JSON.parse(raw) as GuiSnapshot)
    } catch (err) {
      setUiError(err instanceof Error ? err.message : 'Settings IPC unavailable')
    }
  }

  createEffect(() => {
    void effectiveDirectory()
    void refresh()
  })

  return (
    <div
      style={{
        padding: '16px',
        display: 'flex',
        'flex-direction': 'column',
        gap: '12px',
        'min-height': 0,
        'overflow-y': 'auto',
      }}
    >
      <div
        style={{
          display: 'flex',
          'flex-shrink': 0,
          'justify-content': 'space-between',
          'align-items': 'center',
        }}
      >
        <h2
          style={{ 'font-size': '16px', 'font-weight': 600 }}
        >{`Pantheon v${resolveRunningVersion()}`}</h2>
        <button type="button" onClick={() => void refresh()} style={pillButtonStyle(false)}>
          {tr('Refresh', 'Atualizar')}
        </button>
      </div>
      <Show when={uiError() !== null}>
        <div
          style={{
            'flex-shrink': 0,
            padding: '6px 8px',
            'border-radius': '4px',
            border: `1px solid ${guiAccents().bad}`,
            color: guiAccents().bad,
            'font-size': '12px',
          }}
        >
          {uiError()}
        </div>
      </Show>
      <PantheonSettingsControls ctx={props.ctx} directory={effectiveDirectory} onSaved={refresh} />
      <p style={{ 'font-size': '12px', opacity: 0.7 }}>
        {tr(
          'Olympus Topology, interactive Agora Board, and Ephemeral Worker telemetry are active in the Pantheon side panel.',
          'Topologia Olympus, Board Agora interativo e telemetria de Workers Efêmeros estão ativos no painel lateral do Pantheon.',
        )}
      </p>
    </div>
  )
}

export default Plugin.define({
  main(ctx) {
    ctx.provide(PantheonBridge, {
      snapshot: async (directory) => JSON.stringify(await readSnapshotFromDisk(directory)),
      postBoardMessage: (payload) => appendBoardMessageToDisk(payload),
      saveSettings: (payload) => saveSettingsToDisk(payload),
      runAction: async (payload) => await runActionOnDisk(payload),
    })
  },
  setup(ctx) {
    onCleanup(attachGuiThemeListeners())
    createEffect(() => {
      try {
        const mode = ctx.appearance?.mode?.()
        setHostAppearanceMode(mode === 'light' || mode === 'dark' ? mode : null)
      } catch {
        setHostAppearanceMode(null)
      }
    })

    const cockpitTab: PanelTab = {
      id: 'pantheon-cockpit',
      title: 'Pantheon',
      pinned: true,
    }

    const openCockpit = (targetTab?: GuiSubTab) => {
      if (targetTab) setRequestedSubTab(targetTab)
      const session = ctx.sessions.current()
      if (session) {
        ctx.layout.open(`${ctx.id}:pantheon-cockpit`, session, { tab: 'open' })
      } else {
        ctx.dialogs.open((dialog) => (
          <div
            style={{
              width: 'min(1080px, 90vw)',
              height: 'min(760px, 85vh)',
              'min-height': 0,
              display: 'flex',
              'flex-direction': 'column',
              padding: '12px',
              gap: '8px',
            }}
          >
            <div
              style={{
                display: 'flex',
                'flex-shrink': 0,
                'justify-content': 'space-between',
                'align-items': 'center',
              }}
            >
              <strong>Pantheon Cockpit</strong>
              <button type="button" onClick={() => dialog.close()} style={pillButtonStyle(false)}>
                {tr('Close', 'Fechar')}
              </button>
            </div>
            <div style={{ flex: 1, 'min-height': 0, display: 'flex', 'flex-direction': 'column' }}>
              <PantheonCockpitView ctx={ctx} directory={() => resolveActiveDirectory(ctx)} />
            </div>
          </div>
        ))
      }
    }

    ctx.add(TitlebarItem, () => ({
      id: 'pantheon.cockpit',
      label: 'Pantheon',
      title: tr('Open Pantheon Cockpit', 'Abrir Cockpit Pantheon'),
      busy: sharedSnapshot().activeJobs.some((j) => j.status === 'running'),
      run: () => openCockpit(),
    }))

    ctx.add(Panel, () => ({
      id: 'cockpit',
      region: 'side' as const,
      wide: true,
      list: () => [cockpitTab],
      render: (props) => (
        <PantheonCockpitView
          ctx={ctx}
          directory={() =>
            pickNonEmptyDir(
              props.session?.directory,
              props.session?.location?.directory,
              props.screen?.file?.root,
              props.session?.listedProject?.worktree,
              props.session?.project?.worktree,
            )
          }
        />
      ),
    }))

    ctx.add(ComposerPill, () => ({
      id: 'pantheon.status',
      show: () => {
        const running = sharedSnapshot().activeJobs.filter((j) => j.status === 'running').length
        return {
          label:
            running > 0
              ? `Pantheon · ${running} ${tr('active', 'ativos')}`
              : `Pantheon · ${tr('ready', 'pronto')}`,
          tone: running > 0 ? 'success' : undefined,
          rows: [
            {
              id: 'open-cockpit',
              label: tr('Open Pantheon Cockpit', 'Abrir Cockpit Pantheon'),
              detail: `${sharedSnapshot().messages.length} msgs`,
              run: () => openCockpit(),
            },
            {
              id: 'open-artifacts',
              label: tr('Open Pantheon Docs & Plans', 'Abrir Docs & Planos Pantheon'),
              detail: `${sharedSnapshot().artifactsCount}`,
              run: () => openCockpit('artifacts'),
            },
            {
              id: 'open-settings',
              label: tr('Open Pantheon Settings', 'Abrir Configurações Pantheon'),
              detail: sharedSnapshot().gateMode,
              run: () => ctx.layout.settings('pantheon'),
            },
          ],
        }
      },
    }))

    ctx.add(SettingsPage, () => ({
      id: 'pantheon',
      title: 'Pantheon',
      entries: [
        {
          id: 'pantheon.overview',
          title: 'Pantheon',
          description: 'Team & Flow, Team Board, Safety & Steps, Docs & Plans, and Settings',
          keywords: 'pantheon cockpit team board runs safety plans docs todo',
        },
      ],
      render: () => <PantheonSettingsView ctx={ctx} />,
    }))

    ctx.add(Command, () => ({
      id: 'cockpit',
      title: 'Open Pantheon Cockpit',
      description: 'Open Team & Flow, Team Board, Runs, Safety & Docs',
      slash: { name: 'pantheon-cockpit' },
      run: () => openCockpit(),
    }))

    ctx.add(Command, () => ({
      id: 'artifacts',
      title: 'Open Pantheon Docs & Plans',
      description: 'Browse plans, reports, and architecture decisions in Cockpit',
      slash: { name: 'pantheon-artifacts' },
      run: () => openCockpit('artifacts'),
    }))

    ctx.add(Command, () => ({
      id: 'settings',
      title: 'Open Pantheon Settings',
      description: 'Open Pantheon safety, routing, and UI preferences',
      slash: { name: 'pantheon-settings' },
      run: () => {
        ctx.layout.settings('pantheon')
      },
    }))
  },
})
