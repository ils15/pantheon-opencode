/**
 * deepwork-state.ts — Pure read-only reader for Pantheon Deepwork plans in
 * the TUI (`cockpit-state` / `cockpit.tsx`).
 *
 * Self-contained by bundle rule: this module must NOT import from
 * `src/pantheon/**`. It replicates the read contract of the server-side
 * `deepwork/plan-tracker.ts` (`readPlan` / `listPlans` / `readJournal`) and
 * `deepwork/plan-schema.ts` (`DeepworkPlan`: `plan_id`, `title`,
 * `done_when`, `decisions_needed`, `tasks[]`, `metadata.updated_at`),
 * drift-pinned by `tests/tui-deepwork.test.mjs`.
 *
 * Three-state contract (replicating the step-ledger reader in
 * `cockpit-state.ts`): a missing plan is `empty`, a present-but-unreadable
 * plan is `corrupt` — never silently empty, never thrown. Corrupt plans
 * surface as banner data (`state: 'corrupt'`) so the UI can show them.
 *
 * Caps (documented, enforced here): at most {@link DEEPWORK_MAX_PLANS}
 * plans listed (overflow reported, never dropped silently), at most
 * {@link DEEPWORK_MAX_TASKS_PER_PLAN} tasks kept per plan, and the journal
 * tail scans at most {@link DEEPWORK_JOURNAL_MAX_TAIL} lines from the last
 * {@link DEEPWORK_JOURNAL_TAIL_BYTES} bytes of `journal.ndjson` (bounded
 * read — journal files are never read whole when large).
 *
 * Read-only: this module writes nothing.
 */

import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

export const DEEPWORK_MAX_PLANS = 20
export const DEEPWORK_MAX_TASKS_PER_PLAN = 50
export const DEEPWORK_JOURNAL_MAX_TAIL = 50
export const DEEPWORK_JOURNAL_TAIL_BYTES = 256 * 1024
export const DEEPWORK_DEFAULT_JOURNAL_TAIL = 5
export const DEEPWORK_MAX_DONE_WHEN = 20

export type DeepworkPlanLoadState = 'ok' | 'empty' | 'corrupt'

export interface DeepworkTaskEntry {
  readonly id: string
  readonly title: string
  readonly state: string
}

export interface DeepworkDecisionEntry {
  readonly id: string
  readonly question: string
  readonly status: string
  readonly chosen?: string
}

export interface DeepworkJournalEventEntry {
  readonly type: string
  /** Server journal `timestamp` (ISO string); `ts` accepted as an alias. */
  readonly timestamp: string
  readonly taskId?: string
}

export interface DeepworkJournalLoad {
  readonly state: DeepworkPlanLoadState
  readonly events: readonly DeepworkJournalEventEntry[]
  /** Malformed lines inside the scanned tail window (skipped, counted). */
  readonly corruptLines: number
  /** Non-empty lines considered inside the scanned tail window. */
  readonly scannedLines: number
}

export interface DeepworkPlanEntry {
  readonly slug: string
  readonly title: string
  readonly state: DeepworkPlanLoadState
  readonly tasks: readonly DeepworkTaskEntry[]
  readonly tasksTotal: number
  readonly tasksTruncated: boolean
  readonly tasksDone: number
  readonly tasksBlocked: number
  readonly pendingDecisions: readonly DeepworkDecisionEntry[]
  readonly pendingDecisionCount: number
  readonly decisionsTotal: number
  readonly doneWhen: readonly string[]
  readonly doneWhenCount: number
  /** Last journal event timestamp, falling back to `metadata.updated_at`. */
  readonly updatedAt: string
  readonly journalTail: readonly DeepworkJournalEventEntry[]
  /** Short parse error for corrupt plans (never secrets; parser message only). */
  readonly error?: string
}

export interface DeepworkPlansLoad {
  /** `corrupt` when any listed plan is corrupt; `empty` when no plan dir exists. */
  readonly state: DeepworkPlanLoadState
  readonly plans: readonly DeepworkPlanEntry[]
  readonly totalPlans: number
  readonly overflowCount: number
  readonly corruptCount: number
}

export function emptyDeepworkPlansLoad(): DeepworkPlansLoad {
  return { state: 'empty', plans: [], totalPlans: 0, overflowCount: 0, corruptCount: 0 }
}

const VALID_TASK_STATES: ReadonlySet<string> = new Set([
  'pending',
  'ready',
  'in_progress',
  'done',
  'failed',
  'blocked',
])

function clampTail(value: number | undefined, fallback: number, cap: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.max(0, Math.min(cap, Math.trunc(value)))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Shared (main-worktree) root for a worktree workspace, mirroring the
 * artifacts/cockpit scanners: plans written by the server live under the
 * main checkout's `.pantheon/deepwork`, visible from any linked worktree.
 */
function resolveSharedDeepworkRoot(workspaceDir: string): string {
  try {
    let cur = resolve(workspaceDir)
    for (let i = 0; i < 24; i += 1) {
      const gitEntry = join(cur, '.git')
      if (existsSync(gitEntry)) {
        const stat = statSync(gitEntry)
        if (stat.isFile()) {
          const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(gitEntry, 'utf8'))
          if (match?.[1]) {
            const gitDir = resolve(cur, match[1].trim())
            const commonPath = join(gitDir, 'commondir')
            if (existsSync(commonPath)) {
              const commonDir = resolve(gitDir, readFileSync(commonPath, 'utf8').trim())
              if (basename(commonDir) === '.git') return dirname(commonDir)
            }
          }
        }
        return cur
      }
      const parent = dirname(cur)
      if (parent === cur) break
      cur = parent
    }
  } catch {
    /* fail-open: fall back to the workspace itself */
  }
  return workspaceDir
}

function looksLikeDeepworkRoot(dir: string): boolean {
  try {
    return readdirSync(dir, { withFileTypes: true }).some(
      (entry) =>
        entry.isDirectory() &&
        (existsSync(join(dir, entry.name, 'plan.json')) ||
          existsSync(join(dir, entry.name, 'journal.ndjson'))),
    )
  } catch {
    return false
  }
}

/**
 * Resolve the deepwork root for `dir`. Accepts a workspace directory
 * (canonical `.pantheon/deepwork` inside it, or in its shared main
 * worktree) and, for direct callers, a deepwork root itself
 * (a canonical `.../.pantheon/deepwork` path, or any directory whose
 * children look like plan dirs). A workspace merely *named* `deepwork`
 * is not a deepwork root: it resolves to its own `.pantheon/deepwork`.
 */
function resolveDeepworkRoot(dir: string): string {
  const input = String(dir ?? '').trim()
  if (!input) return ''
  const resolvedInput = resolve(input)
  if (basename(resolvedInput) === 'deepwork' && basename(dirname(resolvedInput)) === '.pantheon') {
    return input
  }
  const isolated = process.env.PANTHEON_ISOLATE_WORKTREE_MEMORY === '1'
  const sharedRoot = isolated ? resolvedInput : resolveSharedDeepworkRoot(resolvedInput)
  const shared = join(sharedRoot, '.pantheon', 'deepwork')
  if (existsSync(shared)) return shared
  // A linked worktree must follow the same root choice as the writer even
  // when the shared directory does not exist yet. A stale local copy must not
  // shadow the canonical shared state.
  if (resolve(sharedRoot) !== resolvedInput) return shared
  const local = join(resolvedInput, '.pantheon', 'deepwork')
  if (existsSync(local)) return local
  if (looksLikeDeepworkRoot(resolvedInput)) return resolvedInput
  return local
}

function resolveJournalPath(planDir: string): string {
  const input = String(planDir ?? '').trim()
  if (!input) return ''
  if (basename(input) === 'journal.ndjson') return input
  try {
    if (existsSync(input) && statSync(input).isFile()) return input
  } catch {
    /* fall through to the canonical in-directory path */
  }
  return join(input, 'journal.ndjson')
}

/**
 * Bounded tail read: at most the last {@link DEEPWORK_JOURNAL_TAIL_BYTES}
 * bytes of the file. When the window starts mid-file its first (partial)
 * line is dropped — it is a window artefact, not a corrupt line. Throws
 * only on non-ENOENT errors; callers map those to the corrupt state.
 */
function readJournalTailText(journalPath: string): string {
  const size = statSync(journalPath).size
  if (size <= DEEPWORK_JOURNAL_TAIL_BYTES) return readFileSync(journalPath, 'utf8')
  const fd = openSync(journalPath, 'r')
  try {
    const buffer = Buffer.alloc(DEEPWORK_JOURNAL_TAIL_BYTES)
    const start = size - DEEPWORK_JOURNAL_TAIL_BYTES
    const read = readSync(fd, buffer, 0, DEEPWORK_JOURNAL_TAIL_BYTES, start)
    const text = buffer.subarray(0, read).toString('utf8')
    const firstNewline = text.indexOf('\n')
    return firstNewline >= 0 ? text.slice(firstNewline + 1) : ''
  } finally {
    closeSync(fd)
  }
}

function journalTaskId(parsed: Record<string, unknown>): string | undefined {
  const payload = isRecord(parsed.payload) ? parsed.payload : undefined
  const candidates = [payload?.taskId, payload?.task_id, parsed.taskId, parsed.task_id, payload?.id]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
  }
  return undefined
}

/**
 * Read the last `maxTail` events (at most {@link DEEPWORK_JOURNAL_MAX_TAIL})
 * from `<planDir>/journal.ndjson`. `planDir` is the plan directory
 * (`.pantheon/deepwork/<slug>`); a direct `journal.ndjson` file path is
 * also accepted. Missing file → `empty`; a scanned window with lines but
 * no parseable event → `corrupt`; malformed lines are skipped and counted
 * in `corruptLines`. Never throws.
 */
export function readDeepworkJournal(
  planDir: string,
  maxTail: number = DEEPWORK_JOURNAL_MAX_TAIL,
): DeepworkJournalLoad {
  const limit = clampTail(maxTail, DEEPWORK_JOURNAL_MAX_TAIL, DEEPWORK_JOURNAL_MAX_TAIL)
  const journalPath = resolveJournalPath(planDir)
  if (!journalPath || !existsSync(journalPath)) {
    return { state: 'empty', events: [], corruptLines: 0, scannedLines: 0 }
  }
  let text: string
  try {
    text = readJournalTailText(journalPath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { state: 'empty', events: [], corruptLines: 0, scannedLines: 0 }
    }
    return { state: 'corrupt', events: [], corruptLines: 1, scannedLines: 0 }
  }
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0)
  const window = limit === 0 ? [] : lines.slice(-limit)
  const events: DeepworkJournalEventEntry[] = []
  let corruptLines = 0
  for (const line of window) {
    try {
      const parsed: unknown = JSON.parse(line)
      if (!isRecord(parsed) || typeof parsed.type !== 'string' || !parsed.type.trim()) {
        corruptLines += 1
        continue
      }
      const timestamp =
        (typeof parsed.timestamp === 'string' ? parsed.timestamp : '') ||
        (typeof parsed.ts === 'string' ? parsed.ts : '')
      const taskId = journalTaskId(parsed)
      events.push({
        type: parsed.type.trim(),
        timestamp,
        ...(taskId !== undefined ? { taskId } : {}),
      })
    } catch {
      corruptLines += 1
    }
  }
  const state: DeepworkPlanLoadState =
    events.length > 0 ? 'ok' : window.length > 0 ? 'corrupt' : 'empty'
  return { state, events, corruptLines, scannedLines: window.length }
}

function parseTasks(raw: unknown): DeepworkTaskEntry[] {
  if (!Array.isArray(raw)) return []
  return raw.map((entry, idx) => {
    const task = isRecord(entry) ? entry : {}
    const id = stringField(task, 'id') || `T${String(idx + 1).padStart(2, '0')}`
    const title = stringField(task, 'title') || stringField(task, 'name') || `Task ${idx + 1}`
    const rawState = (
      stringField(task, 'state') ||
      stringField(task, 'status') ||
      'pending'
    ).toLowerCase()
    return { id, title, state: VALID_TASK_STATES.has(rawState) ? rawState : 'pending' }
  })
}

function parseDecisions(raw: unknown): DeepworkDecisionEntry[] {
  if (!Array.isArray(raw)) return []
  return raw.map((entry, idx) => {
    const decision = isRecord(entry) ? entry : {}
    const chosen = stringField(decision, 'chosen') || stringField(decision, 'choice') || undefined
    const status =
      stringField(decision, 'status').toLowerCase() === 'resolved' || chosen !== undefined
        ? 'resolved'
        : 'pending'
    return {
      id: stringField(decision, 'id') || `D${String(idx + 1).padStart(2, '0')}`,
      question:
        stringField(decision, 'question') || stringField(decision, 'title') || 'Decision needed',
      status,
      ...(chosen !== undefined ? { chosen } : {}),
    }
  })
}

function emptyPlanEntry(
  slug: string,
  state: DeepworkPlanLoadState,
  journalTail: readonly DeepworkJournalEventEntry[],
  updatedAt: string,
  error?: string,
): DeepworkPlanEntry {
  return {
    slug,
    title: slug,
    state,
    tasks: [],
    tasksTotal: 0,
    tasksTruncated: false,
    tasksDone: 0,
    tasksBlocked: 0,
    pendingDecisions: [],
    pendingDecisionCount: 0,
    decisionsTotal: 0,
    doneWhen: [],
    doneWhenCount: 0,
    updatedAt,
    journalTail,
    ...(error !== undefined ? { error } : {}),
  }
}

function readOnePlan(root: string, slugDir: string, journalTailLimit: number): DeepworkPlanEntry {
  const planDir = join(root, slugDir)
  const journal = readDeepworkJournal(planDir, Math.max(journalTailLimit, 1))
  const journalTail = journalTailLimit === 0 ? [] : journal.events.slice(-journalTailLimit)
  const lastJournal = journal.events[journal.events.length - 1]
  const updatedFromJournal = lastJournal?.timestamp ?? ''

  const planPath = join(planDir, 'plan.json')
  if (!existsSync(planPath)) {
    return emptyPlanEntry(slugDir, 'empty', journalTail, updatedFromJournal)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(planPath, 'utf8'))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return emptyPlanEntry(
      slugDir,
      'corrupt',
      journalTail,
      updatedFromJournal,
      message.slice(0, 160),
    )
  }
  if (!isRecord(parsed)) {
    return emptyPlanEntry(
      slugDir,
      'corrupt',
      journalTail,
      updatedFromJournal,
      'plan.json is not a JSON object',
    )
  }

  const slug = stringField(parsed, 'plan_id') || stringField(parsed, 'slug') || slugDir
  const title = stringField(parsed, 'title') || slug
  const tasksAll = parseTasks(parsed.tasks)
  const decisionsAll = parseDecisions(
    Array.isArray(parsed.decisions_needed) ? parsed.decisions_needed : parsed.decisions,
  )
  const pendingDecisions = decisionsAll.filter((d) => d.status === 'pending')
  const doneWhenAll = Array.isArray(parsed.done_when)
    ? parsed.done_when
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.trim())
        .filter(Boolean)
    : []
  const metadata = isRecord(parsed.metadata) ? parsed.metadata : {}
  const updatedAt =
    updatedFromJournal || stringField(metadata, 'updated_at') || stringField(metadata, 'updatedAt')

  return {
    slug,
    title,
    state: 'ok',
    tasks: tasksAll.slice(0, DEEPWORK_MAX_TASKS_PER_PLAN),
    tasksTotal: tasksAll.length,
    tasksTruncated: tasksAll.length > DEEPWORK_MAX_TASKS_PER_PLAN,
    tasksDone: tasksAll.filter((t) => t.state === 'done').length,
    tasksBlocked: tasksAll.filter((t) => t.state === 'blocked' || t.state === 'failed').length,
    pendingDecisions,
    pendingDecisionCount: pendingDecisions.length,
    decisionsTotal: decisionsAll.length,
    doneWhen: doneWhenAll.slice(0, DEEPWORK_MAX_DONE_WHEN),
    doneWhenCount: doneWhenAll.length,
    updatedAt,
    journalTail,
  }
}

/**
 * List deepwork plans under `dir` (a workspace directory, its shared main
 * worktree, or a deepwork root directly). Sorted most-recently-updated
 * first (journal tail timestamp, then `metadata.updated_at`), slug as
 * tie-break. At most {@link DEEPWORK_MAX_PLANS} entries are returned;
 * `overflowCount` reports the rest. Never throws.
 */
export function listDeepworkPlans(
  dir: string,
  opts?: { readonly journalTailLimit?: number },
): DeepworkPlansLoad {
  const journalTailLimit = clampTail(
    opts?.journalTailLimit,
    DEEPWORK_DEFAULT_JOURNAL_TAIL,
    DEEPWORK_JOURNAL_MAX_TAIL,
  )
  const root = resolveDeepworkRoot(dir)
  if (!root || !existsSync(root)) return emptyDeepworkPlansLoad()

  let slugDirs: string[]
  try {
    slugDirs = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return { state: 'corrupt', plans: [], totalPlans: 0, overflowCount: 0, corruptCount: 1 }
  }
  if (slugDirs.length === 0) return emptyDeepworkPlansLoad()

  const all = slugDirs.map((slugDir) => readOnePlan(root, slugDir, journalTailLimit))
  all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.slug.localeCompare(b.slug))
  const corruptCount = all.filter((plan) => plan.state === 'corrupt').length
  const anyOk = all.some((plan) => plan.state === 'ok')
  return {
    state: corruptCount > 0 ? 'corrupt' : anyOk ? 'ok' : 'empty',
    plans: all.slice(0, DEEPWORK_MAX_PLANS),
    totalPlans: all.length,
    overflowCount: Math.max(0, all.length - DEEPWORK_MAX_PLANS),
    corruptCount,
  }
}
