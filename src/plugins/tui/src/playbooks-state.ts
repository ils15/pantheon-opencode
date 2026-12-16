/**
 * playbooks-state.ts — Pure read-only reader for ACE playbooks in the TUI
 * Artifacts tab (`.pantheon/playbooks/<stack>.md`).
 *
 * Self-contained by bundle rule: this module must NOT import from
 * `src/pantheon/**`. It replicates the read contract of the server-side
 * `playbook-loop.ts`: YAML frontmatter between `---` lines
 * (`stack`/`status`/`maxLines`/`updatedAt`), rule lines
 * `- [<status>] <rule> :: cause: <cause> :: id:<hex>[ :: at:<iso>]`, and
 * the injector bounds of `getPlaybookExcerpt` (20 lines / 2000 chars,
 * anti-pattern rules EXCLUDED, proven first). There is no server
 * `listPlaybooks` export, so this file reader is the lister — drift-pinned
 * by `tests/tui-memory.test.mjs` (playbook cases).
 *
 * Validity (stricter than the server's lenient parser, on purpose for a
 * browser surface): a file needs an opening `---`, a closing `---`, and a
 * non-empty `stack:`; a present `maxLines:` must be a positive integer
 * and a present `status:` must be `candidate|proven|anti_pattern`.
 * Anything else is a corrupt entry (counted, banner via the load state),
 * never silently dropped. A valid frontmatter with zero rules is an ok
 * stub entry (the server keeps frontmatter-only stubs after GC).
 *
 * Sorting: proven playbooks first (any proven rule, or frontmatter
 * `status: proven`), then candidate, then anti-pattern-only playbooks
 * last — the Artifacts section renders those separated, showing status +
 * rule count INSTEAD of anti-pattern content (mirroring the excerpt
 * exclusion: anti-pattern rule text never enters an excerpt).
 *
 * Three-state contract: missing dir/no `.md` files = `empty`; any corrupt
 * file = `corrupt` (valid playbooks still list); otherwise `ok`. Never
 * throws, never writes.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

export type PlaybooksLoadState = 'ok' | 'empty' | 'corrupt'
export type PlaybookRuleStatus = 'candidate' | 'proven' | 'anti_pattern'

/** Cap on playbooks listed by the reader (overflow is reported). */
export const PLAYBOOKS_MAX_LISTED = 50
/** Injector bounds mirrored from `getPlaybookExcerpt` defaults. */
export const PLAYBOOK_EXCERPT_MAX_LINES = 20
export const PLAYBOOK_EXCERPT_MAX_CHARS = 2000
const DEFAULT_PLAYBOOK_MAX_LINES = 120

export interface PlaybookRuleEntry {
  readonly status: PlaybookRuleStatus
  readonly rule: string
  readonly rootCause: string
  readonly id: string
  readonly at: string
}

export interface PlaybookEntry {
  readonly stack: string
  readonly file: string
  /** Frontmatter `status:` when present and valid, else derived. */
  readonly status: PlaybookRuleStatus
  /** Derived from rules: proven if any proven rule, else candidate (or anti_pattern-only). */
  readonly derivedStatus: PlaybookRuleStatus
  readonly maxLines: number
  readonly updatedAt: string
  readonly rules: readonly PlaybookRuleEntry[]
  readonly ruleCounts: {
    readonly proven: number
    readonly candidate: number
    readonly antiPattern: number
    readonly total: number
  }
  /**
   * Bounded excerpt (≤20 lines / ≤2000 chars) EXCLUDING anti-pattern
   * rules; proven rules first, then newest. Anti-pattern content never
   * appears here — only its count (see `ruleCounts.antiPattern`).
   */
  readonly excerpt: string
  /** True for playbooks whose rules are anti-pattern only (rendered last, separated). */
  readonly antiPatternOnly: boolean
}

export interface PlaybookCorruptEntry {
  readonly file: string
  readonly error: string
}

export interface PlaybooksLoad {
  readonly state: PlaybooksLoadState
  readonly playbooks: readonly PlaybookEntry[]
  readonly corruptEntries: readonly PlaybookCorruptEntry[]
  readonly corruptCount: number
  readonly overflowCount: number
  readonly totalFiles: number
}

const RULE_RE =
  /^- \[(candidate|proven|anti_pattern)\]\s+(.+?)\s+:: cause:\s*(.+?)\s+:: id:([0-9a-f]{8,64})\s*(?::: at:(\S+))?\s*$/
const VALID_STATUSES: ReadonlySet<string> = new Set(['candidate', 'proven', 'anti_pattern'])

function sortRank(entry: PlaybookEntry): number {
  if (entry.antiPatternOnly) return 2
  if (entry.status === 'proven' || entry.derivedStatus === 'proven') return 0
  return 1
}

/** Bounded excerpt for parsed rules — mirrors `getPlaybookExcerpt` semantics. */
export function playbookRulesExcerpt(
  rules: readonly PlaybookRuleEntry[],
  maxLines = PLAYBOOK_EXCERPT_MAX_LINES,
  maxChars = PLAYBOOK_EXCERPT_MAX_CHARS,
): string {
  const eligible = rules.filter((rule) => rule.status !== 'anti_pattern')
  const sorted = [...eligible].sort((a, b) => {
    const rank = (rule: PlaybookRuleEntry) => (rule.status === 'proven' ? 0 : 1)
    const byStatus = rank(a) - rank(b)
    if (byStatus !== 0) return byStatus
    return a.at < b.at ? 1 : a.at > b.at ? -1 : 0
  })
  const lines: string[] = []
  let chars = 0
  for (const rule of sorted) {
    if (lines.length >= maxLines) break
    const line = `- [${rule.status}] ${rule.rule}`
    if (chars + line.length + 1 > maxChars && lines.length > 0) break
    lines.push(line)
    chars += line.length + 1
  }
  return lines.join('\n')
}

type ParseResult =
  | { readonly ok: true; readonly entry: PlaybookEntry }
  | { readonly ok: false; readonly error: string }

function parsePlaybookFile(content: string, file: string): ParseResult {
  const lines = content.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return { ok: false, error: 'missing frontmatter opening ---' }
  const closeIndex = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
  if (closeIndex < 0) return { ok: false, error: 'missing frontmatter closing ---' }

  let stack = ''
  let status: PlaybookRuleStatus | undefined
  let maxLines = DEFAULT_PLAYBOOK_MAX_LINES
  let updatedAt = ''
  for (const line of lines.slice(1, closeIndex)) {
    const match = /^(stack|status|maxLines|updatedAt):\s*(.+)$/.exec(line.trim())
    if (!match) continue
    const key = match[1] as string
    const value = (match[2] ?? '').trim()
    if (key === 'stack') stack = value.replace(/^["']|["']$/g, '')
    else if (key === 'status') {
      if (!VALID_STATUSES.has(value))
        return { ok: false, error: `invalid frontmatter status: ${value}` }
      status = value as PlaybookRuleStatus
    } else if (key === 'maxLines') {
      const parsed = Number(value)
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return { ok: false, error: `invalid frontmatter maxLines: ${value}` }
      }
      maxLines = parsed
    } else if (key === 'updatedAt') updatedAt = value
  }
  if (stack === '') return { ok: false, error: 'frontmatter stack is missing or empty' }

  const rules: PlaybookRuleEntry[] = []
  for (const line of lines.slice(closeIndex + 1)) {
    const match = RULE_RE.exec(line)
    if (!match) continue
    rules.push({
      status: match[1] as PlaybookRuleStatus,
      rule: match[2] ?? '',
      rootCause: match[3] ?? '',
      id: match[4] ?? '',
      at: match[5] ?? updatedAt,
    })
  }

  const proven = rules.filter((rule) => rule.status === 'proven').length
  const candidate = rules.filter((rule) => rule.status === 'candidate').length
  const antiPattern = rules.filter((rule) => rule.status === 'anti_pattern').length
  const antiPatternOnly = rules.length > 0 && proven === 0 && candidate === 0 && antiPattern > 0
  const derivedStatus: PlaybookRuleStatus = antiPatternOnly
    ? 'anti_pattern'
    : proven > 0
      ? 'proven'
      : 'candidate'

  return {
    ok: true,
    entry: {
      stack,
      file,
      status: status ?? derivedStatus,
      derivedStatus,
      maxLines,
      updatedAt,
      rules,
      ruleCounts: { proven, candidate, antiPattern, total: rules.length },
      excerpt: playbookRulesExcerpt(rules),
      antiPatternOnly: status === 'anti_pattern' ? true : antiPatternOnly,
    },
  }
}

/**
 * List `.pantheon/playbooks/*.md` read-only, sorted proven → candidate →
 * anti-pattern-only. Files without valid frontmatter are corrupt entries.
 * Never throws, never writes.
 */
export function listPlaybooks(workspaceDir: string): PlaybooksLoad {
  const dir = join(workspaceDir, '.pantheon', 'playbooks')
  if (!workspaceDir || !existsSync(dir)) {
    return {
      state: 'empty',
      playbooks: [],
      corruptEntries: [],
      corruptCount: 0,
      overflowCount: 0,
      totalFiles: 0,
    }
  }

  let names: readonly string[]
  try {
    names = readdirSync(dir)
      .filter((name) => name.endsWith('.md'))
      .sort()
  } catch {
    return {
      state: 'corrupt',
      playbooks: [],
      corruptEntries: [{ file: basename(dir), error: 'playbooks directory unreadable' }],
      corruptCount: 1,
      overflowCount: 0,
      totalFiles: 0,
    }
  }
  if (names.length === 0) {
    return {
      state: 'empty',
      playbooks: [],
      corruptEntries: [],
      corruptCount: 0,
      overflowCount: 0,
      totalFiles: 0,
    }
  }

  const playbooks: PlaybookEntry[] = []
  const corruptEntries: PlaybookCorruptEntry[] = []
  for (const name of names) {
    let content: string
    try {
      content = readFileSync(join(dir, name), 'utf8')
    } catch (err) {
      corruptEntries.push({
        file: name,
        error: err instanceof Error ? err.message : 'unreadable file',
      })
      continue
    }
    const parsed = parsePlaybookFile(content, name)
    if (!parsed.ok) corruptEntries.push({ file: name, error: parsed.error })
    else playbooks.push(parsed.entry)
  }

  const sorted = [...playbooks].sort((a, b) => {
    const byRank = sortRank(a) - sortRank(b)
    if (byRank !== 0) return byRank
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1
    return a.stack.localeCompare(b.stack)
  })
  const listed = sorted.slice(0, PLAYBOOKS_MAX_LISTED)
  return {
    state: corruptEntries.length > 0 ? 'corrupt' : listed.length > 0 ? 'ok' : 'empty',
    playbooks: listed,
    corruptEntries,
    corruptCount: corruptEntries.length,
    overflowCount: Math.max(0, playbooks.length - listed.length),
    totalFiles: names.length,
  }
}
