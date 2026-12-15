/**
 * ACE playbook loop (v2.8 PR4) — Reflector → Curator → Injector.
 *
 * Evolves the `pantheon_strategy` store into an automatic ACE loop without a
 * second memory: strategy runs stay the evidence, playbooks are the compact
 * working rules distilled from failures.
 *
 * - Reflector (`reflectOnFailure` / `reflectAndCurate*`): invoked AUTOMATICALLY
 *   by `recordStrategyRunSafe` / `attachThemisVerdictSafe` (strategy-store.ts)
 *   on failure signals — test failure, rollback, Themis BLOCK. Emits ONE
 *   structured delta `{stack, rule, rootCause, source, status}` — single-line,
 *   length-capped, never a prose dump.
 * - Curator (`applyPlaybookDelta` / `gcPlaybooks`): idempotently applies deltas
 *   to `.pantheon/playbooks/<stack>.md` (frontmatter `stack`/`status`/
 *   `maxLines`), dedupes identical/similar rules, and GCs: total-line cap,
 *   file-count cap, anti-pattern and expired-rule pruning.
 * - Injector (`getPlaybookExcerpt` / `buildPlaybookContextBlock` /
 *   `withPlaybookInDynamicSuffix`): returns a bounded excerpt (anti-pattern
 *   and expired rules excluded) for the DYNAMIC suffix only. It never touches
 *   the static KV-cache prefix (prompt-cache-order.ts Tier 1–3); callers place
 *   the excerpt in `currentTurn`/`history` or the compaction context.
 *
 * This module imports nothing from strategy-store at runtime (structural
 * types only), so strategy-store may import it without a cycle.
 *
 * @module pantheon/playbook-loop
 */

import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import type { PromptLayers } from './prompt-cache-order.ts'

export type PlaybookStatus = 'candidate' | 'proven' | 'anti_pattern'
export type PlaybookDeltaSource =
  | 'test-failure'
  | 'rollback'
  | 'themis-block'
  | 'strategy-failure'
  | 'manual'

export const DEFAULT_PLAYBOOK_MAX_LINES = 120
export const DEFAULT_PLAYBOOK_MAX_FILES = 20
export const DEFAULT_PLAYBOOK_TTL_DAYS = 90
export const DEFAULT_EXCERPT_MAX_LINES = 20
export const DEFAULT_EXCERPT_MAX_CHARS = 2000
const MAX_RULE_CHARS = 200
const MAX_CAUSE_CHARS = 240

export interface PlaybookDelta {
  readonly stack: string
  readonly rule: string
  readonly rootCause: string
  readonly status?: PlaybookStatus
  readonly source?: PlaybookDeltaSource
  readonly stepKey?: string
  readonly strategyId?: string
  readonly agent?: string
  readonly createdAt?: string
  readonly id?: string
}

export interface FailureSignal {
  readonly source: PlaybookDeltaSource | string
  readonly stack?: string | null
  readonly taskType?: string | null
  readonly strategyId?: string | null
  readonly agent?: string | null
  readonly stepKey?: string | null
  readonly errorClass?: string | null
  readonly summary?: string | null
  readonly message?: string | null
  /** Explicit success suppresses reflection (returns null). */
  readonly success?: boolean
  readonly status?: PlaybookStatus
}

export interface PlaybookApplyResult {
  readonly ok: boolean
  readonly applied: boolean
  readonly deduplicated: boolean
  readonly stack: string
  readonly path: string
  readonly id: string
  readonly rule: string
  readonly rootCause: string
  readonly ruleCount: number
  readonly error?: string
}

export interface PlaybookReflectionOutcome extends PlaybookApplyResult {
  readonly delta: PlaybookDelta
}

export interface PlaybookGcReport {
  readonly filesScanned: number
  readonly filesChanged: number
  readonly filesRemoved: number
  readonly rulesRemoved: number
  readonly remainingFiles: number
}

export interface PlaybookCuratorOptions {
  readonly maxLines?: number
  readonly maxFiles?: number
  readonly ttlDays?: number
  readonly pruneAntiPatterns?: boolean
  readonly now?: Date
}

export interface PlaybookExcerptOptions {
  readonly stack?: string
  readonly task?: string
  readonly maxLines?: number
  readonly maxChars?: number
  readonly ttlDays?: number
  readonly now?: Date
}

interface StoredRule {
  readonly status: PlaybookStatus
  readonly rule: string
  readonly rootCause: string
  readonly id: string
  readonly at: string
}

// ── Stack / text hygiene ─────────────────────────────────────────────────────

export function sanitizePlaybookStack(raw: string | null | undefined): string {
  const cleaned = (raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 64)
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'default'
}

function singleLine(raw: string, max: number): string {
  return raw.replace(/\s+/g, ' ').replace(/::/g, ':').replace(/--!?>/g, '').trim().slice(0, max)
}

export function normalizeRule(rule: string): string {
  return rule
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokens(text: string): Set<string> {
  return new Set(
    normalizeRule(text)
      .split(' ')
      .filter((t) => t.length > 1),
  )
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  for (const t of a) if (b.has(t)) intersection += 1
  const union = a.size + b.size - intersection
  return union === 0 ? 0 : intersection / union
}

export function playbookDeltaId(stack: string, rule: string): string {
  return createHash('sha256')
    .update(`${sanitizePlaybookStack(stack)}\n${normalizeRule(rule)}`)
    .digest('hex')
    .slice(0, 16)
}

export function playbooksDir(cwd: string): string {
  return join(cwd, '.pantheon', 'playbooks')
}

export function playbookPath(cwd: string, stack: string): string {
  return join(playbooksDir(cwd), `${sanitizePlaybookStack(stack)}.md`)
}

// ── Reflector ────────────────────────────────────────────────────────────────

function rootCauseFrom(signal: FailureSignal): string {
  const raw = (signal.summary ?? signal.message ?? signal.errorClass ?? '').trim()
  const firstLine = raw.split('\n')[0] ?? ''
  return singleLine(firstLine || signal.errorClass || signal.source, MAX_CAUSE_CHARS)
}

function deriveStack(signal: FailureSignal): string {
  if (signal.stack?.trim()) return sanitizePlaybookStack(signal.stack)
  if (signal.taskType?.trim()) return sanitizePlaybookStack(signal.taskType)
  const fromStrategy = signal.strategyId?.split(':').pop()
  if (fromStrategy?.trim()) return sanitizePlaybookStack(fromStrategy)
  if (signal.agent?.trim()) return sanitizePlaybookStack(signal.agent)
  return 'default'
}

/**
 * Distill one failure signal into ONE structured delta (single-line rule +
 * root cause). Returns null for explicit successes — reflection is for
 * failures only. Deterministic templates keep deltas auditable and dedupable.
 */
export function reflectOnFailure(signal: FailureSignal): PlaybookDelta | null {
  if (signal.success === true) return null
  const haystack =
    `${signal.source} ${signal.errorClass ?? ''} ${signal.summary ?? ''} ${signal.message ?? ''}`.toLowerCase()
  let rule: string
  let source: PlaybookDeltaSource
  if (
    signal.source === 'themis-block' ||
    haystack.includes('themis') ||
    /\bblock\b/.test(haystack)
  ) {
    source = 'themis-block'
    rule = 'Address the Themis BLOCK objection before re-attempting the step'
  } else if (signal.source === 'rollback' || haystack.includes('rollback')) {
    source = 'rollback'
    rule = 'Verify the rollback path (checkpoint restore) before retrying a rolled-back step'
  } else if (
    haystack.includes('typecheck') ||
    haystack.includes('tsc') ||
    haystack.includes('type-error')
  ) {
    source = 'test-failure'
    rule = 'Run typecheck on touched files before recording verification'
  } else if (haystack.includes('lint')) {
    source = 'test-failure'
    rule = 'Run lint on touched files before recording verification'
  } else {
    source = signal.source === 'test-failure' ? 'test-failure' : 'strategy-failure'
    rule = 'Run the targeted test slice for the touched file before recording verification'
  }
  const stack = deriveStack(signal)
  const cleanRule = singleLine(rule, MAX_RULE_CHARS)
  return {
    stack,
    rule: cleanRule,
    rootCause: rootCauseFrom(signal),
    status: signal.status ?? 'candidate',
    source,
    ...(signal.stepKey ? { stepKey: signal.stepKey } : {}),
    ...(signal.strategyId ? { strategyId: signal.strategyId } : {}),
    ...(signal.agent ? { agent: signal.agent } : {}),
    id: playbookDeltaId(stack, cleanRule),
  }
}

// ── Store format (curator-owned) ─────────────────────────────────────────────

const RULE_RE =
  /^- \[(candidate|proven|anti_pattern)\]\s+(.+?)\s+:: cause:\s*(.+?)\s+:: id:([0-9a-f]{8,64})\s*(?::: at:(\S+))?\s*$/

interface ParsedPlaybook {
  readonly stack: string
  readonly maxLines: number
  readonly updatedAt: string
  readonly rules: StoredRule[]
}

function parsePlaybook(content: string, fallbackStack: string): ParsedPlaybook {
  let maxLines = DEFAULT_PLAYBOOK_MAX_LINES
  let updatedAt = ''
  let stack = fallbackStack
  const rules: StoredRule[] = []
  for (const line of content.split('\n')) {
    const fm = /^(stack|maxLines|updatedAt):\s*(.+)$/.exec(line)
    if (fm) {
      if (fm[1] === 'stack') stack = fm[2]?.trim() || stack
      if (fm[1] === 'maxLines') {
        const n = Number(fm[2])
        if (Number.isFinite(n) && n > 0) maxLines = Math.floor(n)
      }
      if (fm[1] === 'updatedAt') updatedAt = fm[2]?.trim() ?? ''
    }
    const m = RULE_RE.exec(line)
    if (m) {
      rules.push({
        status: m[1] as PlaybookStatus,
        rule: m[2] ?? '',
        rootCause: m[3] ?? '',
        id: m[4] ?? '',
        at: m[5] ?? updatedAt,
      })
    }
  }
  return { stack: sanitizePlaybookStack(stack), maxLines, updatedAt, rules }
}

function deriveFileStatus(rules: readonly StoredRule[]): PlaybookStatus {
  return rules.some((r) => r.status === 'proven') ? 'proven' : 'candidate'
}

function renderPlaybook(
  stack: string,
  rules: readonly StoredRule[],
  maxLines: number,
  updatedAt: string,
): string {
  const lines = [
    '---',
    `stack: ${stack}`,
    `status: ${deriveFileStatus(rules)}`,
    `maxLines: ${maxLines}`,
    `updatedAt: ${updatedAt}`,
    '---',
    '',
    `# Playbook: ${stack}`,
    '',
    ...rules.map(
      (r) =>
        `- [${r.status}] ${r.rule} :: cause: ${r.rootCause} :: id:${r.id}${r.at ? ` :: at:${r.at}` : ''}`,
    ),
  ]
  return `${lines.join('\n')}\n`
}

function readPlaybookFile(path: string, fallbackStack: string): ParsedPlaybook | null {
  if (!existsSync(path)) return null
  try {
    return parsePlaybook(readFileSync(path, 'utf8'), fallbackStack)
  } catch {
    return null
  }
}

function listPlaybookFiles(cwd: string): string[] {
  const dir = playbooksDir(cwd)
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .sort()
      .map((f) => join(dir, f))
  } catch {
    return []
  }
}

const STATUS_PRIORITY: Record<PlaybookStatus, number> = { anti_pattern: 0, candidate: 1, proven: 2 }

/** Drop lowest-priority oldest rules (never `protectId`) until total lines fit. */
function enforceLineCap(
  rules: StoredRule[],
  overheadLines: number,
  maxLines: number,
  protectId?: string,
): { kept: StoredRule[]; removed: number } {
  const kept = [...rules]
  let removed = 0
  while (kept.length + overheadLines > maxLines && kept.length > 0) {
    let victim = -1
    let victimKey: [number, string] = [Number.MAX_SAFE_INTEGER, '']
    kept.forEach((r, i) => {
      if (r.id === protectId) return
      const key: [number, string] = [STATUS_PRIORITY[r.status], r.at]
      if (key[0] < victimKey[0] || (key[0] === victimKey[0] && key[1] < victimKey[1])) {
        victim = i
        victimKey = key
      }
    })
    if (victim === -1) break
    kept.splice(victim, 1)
    removed += 1
  }
  return { kept, removed }
}

function enforceFileCap(cwd: string, maxFiles: number, protectPath: string): number {
  const files = listPlaybookFiles(cwd)
  if (files.length <= maxFiles) return 0
  const scored = files
    .filter((f) => f !== protectPath)
    .map((f) => {
      let updated = ''
      try {
        updated = parsePlaybook(readFileSync(f, 'utf8'), '').updatedAt
      } catch {
        /* fall through to mtime */
      }
      let mtime = 0
      try {
        mtime = statSync(f).mtimeMs
      } catch {
        /* ignore */
      }
      return { f, updated, mtime }
    })
    .sort((a, b) => (a.updated < b.updated ? -1 : a.updated > b.updated ? 1 : a.mtime - b.mtime))
  let removed = 0
  for (const entry of scored) {
    if (listPlaybookFiles(cwd).length <= maxFiles) break
    try {
      rmSync(entry.f, { force: true })
      removed += 1
    } catch {
      /* best-effort GC */
    }
  }
  return removed
}

// ── Curator ──────────────────────────────────────────────────────────────────

/**
 * Idempotently apply one delta. Re-applying the same delta (same id, same
 * normalized rule, or a token-similar rule) is a no-op reported as
 * `deduplicated: true`. Line/file caps are enforced on every write.
 */
export function applyPlaybookDelta(
  cwd: string,
  delta: PlaybookDelta,
  opts: PlaybookCuratorOptions = {},
): PlaybookApplyResult {
  const stack = sanitizePlaybookStack(delta.stack)
  const path = playbookPath(cwd, stack)
  const rule = singleLine(delta.rule, MAX_RULE_CHARS)
  const rootCause = singleLine(delta.rootCause, MAX_CAUSE_CHARS)
  const id = delta.id ?? playbookDeltaId(stack, rule)
  const base = { ok: true, stack, path, id, rule, rootCause }
  if (!rule)
    return {
      ...base,
      ok: false,
      applied: false,
      deduplicated: false,
      ruleCount: 0,
      error: 'rule is required',
    }

  const existing = readPlaybookFile(path, stack)
  const maxLines = opts.maxLines ?? existing?.maxLines ?? DEFAULT_PLAYBOOK_MAX_LINES
  const maxFiles = opts.maxFiles ?? DEFAULT_PLAYBOOK_MAX_FILES
  const nowIso = (opts.now ?? new Date()).toISOString()
  const at = delta.createdAt ?? nowIso
  const rules = existing ? [...existing.rules] : []

  const ruleTokens = tokens(rule)
  const duplicate = rules.some(
    (r) =>
      r.id === id ||
      normalizeRule(r.rule) === normalizeRule(rule) ||
      jaccard(tokens(r.rule), ruleTokens) >= 0.8,
  )
  if (duplicate) {
    return { ...base, applied: false, deduplicated: true, ruleCount: rules.length }
  }

  const next: StoredRule = {
    status: delta.status ?? 'candidate',
    rule,
    rootCause,
    id,
    at,
  }
  const { kept } = enforceLineCap([...rules, next], 9, maxLines, id)
  mkdirSync(playbooksDir(cwd), { recursive: true })
  writeFileSync(path, renderPlaybook(stack, kept, maxLines, nowIso), 'utf8')
  enforceFileCap(cwd, maxFiles, path)
  return { ...base, applied: true, deduplicated: false, ruleCount: kept.length }
}

function isExpired(rule: StoredRule, now: Date, ttlDays: number): boolean {
  const t = Date.parse(rule.at)
  if (!Number.isFinite(t)) return false
  return now.getTime() - t > ttlDays * 86_400_000
}

/**
 * GC pass over `.pantheon/playbooks/`: prune anti-pattern rules (unless
 * disabled), expired rules, enforce per-file line caps and the file cap.
 * Files left with no rules are kept as frontmatter-only stubs (deleting a
 * playbook a caller is reading would be worse than an empty stub).
 */
export function gcPlaybooks(cwd: string, opts: PlaybookCuratorOptions = {}): PlaybookGcReport {
  const now = opts.now ?? new Date()
  const ttlDays = opts.ttlDays ?? DEFAULT_PLAYBOOK_TTL_DAYS
  const pruneAntiPatterns = opts.pruneAntiPatterns ?? true
  const files = listPlaybookFiles(cwd)
  let filesChanged = 0
  let rulesRemoved = 0
  for (const file of files) {
    const stack = file.split('/').pop()?.replace(/\.md$/, '') ?? 'default'
    const parsed = readPlaybookFile(file, stack)
    if (!parsed) continue
    const maxLines = opts.maxLines ?? parsed.maxLines
    let removedHere = 0
    let kept = parsed.rules.filter((r) => {
      const drop = (pruneAntiPatterns && r.status === 'anti_pattern') || isExpired(r, now, ttlDays)
      if (drop) removedHere += 1
      return !drop
    })
    const capped = enforceLineCap(kept, 9, maxLines)
    kept = capped.kept
    removedHere += capped.removed
    if (removedHere > 0) {
      rulesRemoved += removedHere
      filesChanged += 1
      writeFileSync(file, renderPlaybook(parsed.stack, kept, maxLines, now.toISOString()), 'utf8')
    }
  }
  const filesRemoved = opts.maxFiles ? enforceFileCap(cwd, opts.maxFiles, '') : 0
  if (filesRemoved > 0) filesChanged += filesRemoved
  return {
    filesScanned: files.length,
    filesChanged,
    filesRemoved,
    rulesRemoved,
    remainingFiles: listPlaybookFiles(cwd).length,
  }
}

// ── Reflector → Curator auto seams ───────────────────────────────────────────

export function reflectAndCurate(
  cwd: string,
  signal: FailureSignal,
  opts: PlaybookCuratorOptions = {},
): PlaybookReflectionOutcome | null {
  const delta = reflectOnFailure(signal)
  if (!delta) return null
  const applied = applyPlaybookDelta(cwd, delta, opts)
  return { ...applied, delta }
}

interface StrategyRunLike {
  readonly strategyId?: string | null
  readonly agent?: string | null
  readonly taskType?: string | null
  readonly stack?: string | null
  readonly stepKey?: string | null
  readonly success?: boolean | null
  readonly errorClass?: string | null
  readonly summary?: string | null
  readonly themisVerdict?: string | null
}

interface StrategyRunResultLike {
  readonly recorded?: boolean
  readonly success?: boolean
  readonly forcedSuccessZero?: boolean
  readonly runId?: string
}

/** Auto-reflect a failed strategy run. Called only from the *Safe seams. */
export function reflectAndCurateFromStrategyRun(
  cwd: string,
  run: StrategyRunLike,
  result?: StrategyRunResultLike,
): PlaybookReflectionOutcome | null {
  const failed = result?.success === false || (run.success === false && result?.recorded !== false)
  const blocked =
    (run.themisVerdict ?? '').trim().toUpperCase() === 'BLOCK' || result?.forcedSuccessZero === true
  if (!failed && !blocked) return null
  return reflectAndCurate(cwd, {
    source: blocked ? 'themis-block' : 'test-failure',
    ...(run.stack !== undefined ? { stack: run.stack } : {}),
    ...(run.taskType !== undefined ? { taskType: run.taskType } : {}),
    ...(run.strategyId !== undefined ? { strategyId: run.strategyId } : {}),
    ...(run.agent !== undefined ? { agent: run.agent } : {}),
    ...(run.stepKey !== undefined ? { stepKey: run.stepKey } : {}),
    ...(run.errorClass !== undefined ? { errorClass: run.errorClass } : {}),
    ...(run.summary !== undefined ? { summary: run.summary } : {}),
  })
}

/** Auto-reflect a Themis BLOCK. Called only from `attachThemisVerdictSafe`. */
export function reflectAndCurateFromThemisBlock(
  cwd: string,
  input: {
    readonly verdict: string
    readonly stepKey?: string
    readonly strategyId?: string
    readonly agent?: string
  },
  result?: { readonly attached?: boolean; readonly strategyId?: string; readonly agent?: string },
): PlaybookReflectionOutcome | null {
  if (input.verdict.trim().toUpperCase() !== 'BLOCK') return null
  return reflectAndCurate(cwd, {
    source: 'themis-block',
    ...((result?.strategyId ?? input.strategyId) !== undefined
      ? { strategyId: result?.strategyId ?? input.strategyId }
      : {}),
    ...((result?.agent ?? input.agent) !== undefined
      ? { agent: result?.agent ?? input.agent }
      : {}),
    ...(input.stepKey !== undefined ? { stepKey: input.stepKey } : {}),
    summary: 'Themis BLOCK verdict attached to step',
  })
}

// ── Injector ─────────────────────────────────────────────────────────────────

/**
 * Bounded playbook excerpt for a stack/task. Anti-pattern and expired rules
 * are ALWAYS excluded. Proven rules sort first, then newest candidates.
 * Without `stack`, rules from every playbook file are aggregated (used by the
 * compaction seam, which has no stack context) — still bounded by
 * maxLines/maxChars.
 */
export function getPlaybookExcerpt(cwd: string, opts: PlaybookExcerptOptions = {}): string {
  const now = opts.now ?? new Date()
  const ttlDays = opts.ttlDays ?? DEFAULT_PLAYBOOK_TTL_DAYS
  const maxLines = Math.max(1, Math.floor(opts.maxLines ?? DEFAULT_EXCERPT_MAX_LINES))
  const maxChars = Math.max(40, Math.floor(opts.maxChars ?? DEFAULT_EXCERPT_MAX_CHARS))
  const paths = opts.stack ? [playbookPath(cwd, opts.stack)] : listPlaybookFiles(cwd)
  const eligible: StoredRule[] = []
  for (const path of paths) {
    const parsed = readPlaybookFile(path, opts.stack ?? '')
    if (!parsed) continue
    for (const r of parsed.rules) {
      if (r.status === 'anti_pattern') continue
      if (isExpired(r, now, ttlDays)) continue
      eligible.push(r)
    }
  }
  const taskTokens = opts.task ? tokens(opts.task) : new Set<string>()
  const score = (r: StoredRule): number => {
    let s = r.status === 'proven' ? 1000 : 0
    if (taskTokens.size > 0) {
      const rt = tokens(`${r.rule} ${r.rootCause}`)
      for (const t of taskTokens) if (rt.has(t)) s += 10
    }
    return s
  }
  eligible.sort((a, b) => {
    const byScore = score(b) - score(a)
    if (byScore !== 0) return byScore
    return a.at < b.at ? 1 : a.at > b.at ? -1 : 0
  })
  const lines: string[] = []
  let chars = 0
  for (const r of eligible) {
    if (lines.length >= maxLines) break
    const line = `- [${r.status}] ${r.rule}`
    if (chars + line.length + 1 > maxChars && lines.length > 0) break
    lines.push(line)
    chars += line.length + 1
  }
  if (lines.length === 0) return ''
  return lines.join('\n')
}

/**
 * Compaction-ready block, or undefined when there is nothing to inject.
 * This is the ONE production injection seam (plugin.ts compaction hook →
 * compaction-context `<playbook_context>`): dynamic context rebuilt per
 * compaction, never part of the static prompt prefix.
 */
export function buildPlaybookContextBlock(
  cwd: string,
  opts: PlaybookExcerptOptions = {},
): string | undefined {
  const excerpt = getPlaybookExcerpt(cwd, opts)
  if (!excerpt) return undefined
  const label = opts.stack ? ` stack="${sanitizePlaybookStack(opts.stack)}"` : ''
  return `<playbook_context${label}>\n${excerpt}\n</playbook_context>`
}

/**
 * Place a playbook excerpt in a prompt's DYNAMIC suffix (Tier 5 currentTurn).
 * Identity/tools/conventions (the Tier 1–3 static prefix) are returned
 * untouched — the prefix hash is invariant under this operation.
 */
export function withPlaybookInDynamicSuffix(layers: PromptLayers, excerpt: string): PromptLayers {
  const clean = excerpt.trim()
  if (!clean) return layers
  return { ...layers, currentTurn: `${clean}\n\n${layers.currentTurn}` }
}
