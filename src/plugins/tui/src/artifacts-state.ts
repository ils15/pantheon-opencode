/**
 * artifacts-state.ts — Pure scanner, formatter, and paginator for Pantheon
 * Markdown artifacts (`.pantheon/deepwork/<slug>/*.md`, `.pantheon/reports/*.md`,
 * `docs/adr/*.md`, `.pantheon/memory-bank/adr/*.md`).
 *
 * Zero JSX and zero host dependencies so the full scanning, formatting, and
 * pagination logic is directly unit-testable in Node.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { readMemoryStats, searchMemories, traverseMemory1Hop } from './memory-state.ts'
import { renderMermaidToUnicode } from './mermaid-ascii.ts'
import { listPlaybooks } from './playbooks-state.ts'
import { I18N, t } from './settings-i18n.ts'

export type ArtifactKind = 'plan' | 'report' | 'adr'

export interface PantheonArtifactEntry {
  readonly id: string
  readonly kind: ArtifactKind
  readonly badge: string
  readonly title: string
  readonly path: string
  readonly relPath: string
  readonly modifiedMs: number
  readonly lineCount: number
  readonly bytes: number
  readonly tasksDone?: number
  readonly tasksTotal?: number
}

export const ARTIFACT_PAGE_SIZE = 16
export const ARTIFACT_LINE_WIDTH = 76

const GFM_ALERT_RE = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i

function resolveArtifactRoots(workspaceDir: string): string[] {
  const roots: string[] = []
  const seen = new Set<string>()
  const pushRoot = (candidate: string) => {
    try {
      if (!existsSync(candidate)) return
      const real = realpathSync(candidate)
      if (!seen.has(real)) {
        seen.add(real)
        roots.push(real)
      }
    } catch {
      /* ignore inaccessible root */
    }
  }

  pushRoot(workspaceDir)
  try {
    let cur = resolve(workspaceDir)
    for (let depth = 0; depth < 24; depth += 1) {
      const dotGit = join(cur, '.git')
      if (existsSync(dotGit)) {
        const st = statSync(dotGit)
        if (st.isFile()) {
          const content = readFileSync(dotGit, 'utf8')
          const match = /^gitdir:\s*(.+)$/m.exec(content)
          if (match?.[1]) {
            const gitDir = resolve(cur, match[1].trim())
            const commonFile = join(gitDir, 'commondir')
            const commonGitDir = existsSync(commonFile)
              ? resolve(gitDir, readFileSync(commonFile, 'utf8').trim())
              : basename(dirname(gitDir)) === 'worktrees'
                ? dirname(dirname(gitDir))
                : null
            if (commonGitDir && basename(commonGitDir) === '.git') {
              pushRoot(dirname(commonGitDir))
            }
          }
        }
        break
      }
      const parent = dirname(cur)
      if (parent === cur) break
      cur = parent
    }
  } catch {
    /* fail-open */
  }
  return roots
}

function extractTitle(content: string, fallbackFile: string): string {
  for (const line of content.split(/\r?\n/)) {
    const match = /^#\s+(.+?)\s*$/.exec(line.trim())
    if (match?.[1]) return match[1].trim()
  }
  return fallbackFile.replace(/\.md$/i, '')
}

const TASK_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+/

function countMarkdownTasks(markdown: string): { done: number; total: number } {
  let done = 0
  let total = 0
  let fenceChar: '`' | '~' | null = null
  let fenceLen = 0
  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fenceMatch?.[1]) {
      const ch = fenceMatch[1][0] as '`' | '~'
      const len = fenceMatch[1].length
      if (!fenceChar) {
        fenceChar = ch
        fenceLen = len
      } else if (ch === fenceChar && len >= fenceLen) {
        fenceChar = null
        fenceLen = 0
      }
      continue
    }
    if (fenceChar) continue
    const taskMatch = TASK_ITEM_RE.exec(rawLine)
    if (taskMatch) {
      total += 1
      if (taskMatch[1] !== ' ') done += 1
    }
  }
  return { done, total }
}

function addArtifactFile(
  out: PantheonArtifactEntry[],
  seenPaths: Set<string>,
  root: string,
  filePath: string,
  kind: ArtifactKind,
): void {
  try {
    const real = realpathSync(filePath)
    if (seenPaths.has(real)) return
    const st = statSync(real)
    if (!st.isFile()) return
    const raw = readFileSync(real, 'utf8')
    const lineCount = raw === '' ? 0 : raw.split(/\r?\n/).length
    const relPath = relative(root, real).replace(/\\/g, '/')
    const badge = kind === 'plan' ? 'PLAN' : kind === 'report' ? 'REPORT' : 'ADR'
    const tasks = countMarkdownTasks(raw)
    seenPaths.add(real)
    out.push({
      id: real,
      kind,
      badge,
      title: extractTitle(raw, basename(real)),
      path: real,
      relPath,
      modifiedMs: st.mtimeMs,
      lineCount,
      bytes: st.size,
      ...(tasks.total > 0 ? { tasksDone: tasks.done, tasksTotal: tasks.total } : {}),
    })
  } catch {
    /* skip unreadable file */
  }
}

export function scanPantheonArtifacts(workspaceDir: string): PantheonArtifactEntry[] {
  if (!workspaceDir || !existsSync(workspaceDir)) return []
  const roots = resolveArtifactRoots(workspaceDir)
  const out: PantheonArtifactEntry[] = []
  const seenPaths = new Set<string>()

  for (const root of roots) {
    // 1. Deepwork plans & reports under .pantheon/deepwork/<slug>/*.md
    const deepworkDir = join(root, '.pantheon', 'deepwork')
    if (existsSync(deepworkDir)) {
      try {
        for (const entry of readdirSync(deepworkDir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue
          const slugDir = join(deepworkDir, entry.name)
          for (const file of readdirSync(slugDir, { withFileTypes: true })) {
            if (!file.isFile() || !file.name.endsWith('.md')) continue
            const kind: ArtifactKind = file.name.startsWith('VERIFICATION') ? 'report' : 'plan'
            addArtifactFile(out, seenPaths, root, join(slugDir, file.name), kind)
          }
        }
      } catch {
        /* ignore */
      }
    }

    // 2. Executive & audit reports under .pantheon/reports/*.md
    const reportsDir = join(root, '.pantheon', 'reports')
    if (existsSync(reportsDir)) {
      try {
        for (const file of readdirSync(reportsDir, { withFileTypes: true })) {
          if (!file.isFile() || !file.name.endsWith('.md')) continue
          addArtifactFile(out, seenPaths, root, join(reportsDir, file.name), 'report')
        }
      } catch {
        /* ignore */
      }
    }

    // 3. Architecture Decision Records under docs/adr/*.md and .pantheon/memory-bank/adr/*.md
    for (const adrDir of [
      join(root, 'docs', 'adr'),
      join(root, '.pantheon', 'memory-bank', 'adr'),
    ]) {
      if (!existsSync(adrDir)) continue
      try {
        for (const file of readdirSync(adrDir, { withFileTypes: true })) {
          if (!file.isFile() || !file.name.endsWith('.md')) continue
          if (file.name.toLowerCase() === 'readme.md') continue
          addArtifactFile(out, seenPaths, root, join(adrDir, file.name), 'adr')
        }
      } catch {
        /* ignore */
      }
    }
  }

  return out.sort((a, b) => b.modifiedMs - a.modifiedMs || a.relPath.localeCompare(b.relPath))
}

function wrapLine(text: string, width: number): string[] {
  const max = Number.isInteger(width) && width >= 20 ? width : ARTIFACT_LINE_WIDTH
  if (text.length <= max) return [text]
  const rows: string[] = []
  let rest = text
  while (rest.length > max) {
    let split = rest.lastIndexOf(' ', max)
    if (split < Math.floor(max * 0.4)) split = max
    rows.push(rest.slice(0, split).trimEnd())
    rest = rest.slice(split).trimStart()
  }
  if (rest.length > 0) rows.push(rest)
  return rows
}

function simplifyLinks(line: string): string {
  return line.replace(/(?<!!)\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, target: string) => {
    if (target.startsWith('file://')) {
      const clean = target.replace(/^file:\/\//, '')
      const hashIdx = clean.indexOf('#')
      const pathPart = hashIdx >= 0 ? clean.slice(0, hashIdx) : clean
      const anchor = hashIdx >= 0 ? clean.slice(hashIdx) : ''
      const base = basename(pathPart)
      return base === label ? `${label}${anchor}` : `${label} (${base}${anchor})`
    }
    return label
  })
}

/** Strip inline Markdown a terminal cannot style (code ticks, emphasis,
 *  strikethrough, images, autolinks, HTML tags, footnote refs, backslash
 *  escapes) while keeping the words. Applied after link simplification. */
export function cleanInlineMarkdown(line: string): string {
  const escaped: string[] = []
  let out = line.replace(/\\([\\`*_{}[\]()#+\-.!~|<>])/g, (_m, ch: string) => {
    escaped.push(ch)
    return `\uE000${escaped.length - 1}\uE001`
  })
  out = out
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => (alt ? `[img: ${alt}]` : '[img]'))
    .replace(/<(https?:\/\/[^>\s]+)>/g, '$1')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/`+([^`]+)`+/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, '$1$2')
    .replace(/(^|[^\w_])_([^_\s][^_]*?)_(?![\w_])/g, '$1$2')
    .replace(/[ \t]{2,}(?=\S)/g, (m) => (m.length > 2 ? ' ' : m))
  out = out.replace(/\uE000(\d+)\uE001/g, (_m, i: string) => escaped[Number(i)] ?? '')
  return out.replace(/ +$/, '')
}

/** Reader line width for a terminal of `columns` cells (xlarge dialog). */
export function artifactLineWidthForColumns(columns: number | undefined): number {
  if (typeof columns !== 'number' || !Number.isFinite(columns)) return ARTIFACT_LINE_WIDTH
  return Math.max(60, Math.min(160, Math.floor(columns) - 28))
}

/** Safe modal reader width capped <= 84 so OpenCode's xlarge dialog never clips. */
export function artifactModalLineWidthForColumns(columns: number | undefined): number {
  if (typeof columns !== 'number' || !Number.isFinite(columns)) return ARTIFACT_LINE_WIDTH
  return Math.max(52, Math.min(84, Math.floor(columns) - 28))
}

/** Full-screen routed reader line width matching the terminal viewport. */
export function artifactFullscreenLineWidthForColumns(columns: number | undefined): number {
  if (typeof columns !== 'number' || !Number.isFinite(columns)) return ARTIFACT_LINE_WIDTH
  return Math.max(58, Math.min(132, Math.floor(columns) - 8))
}

/** Semantic style of one rendered artifact line — the TUI/GUI map it to color. */
export type ArtifactLineStyle =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'body'
  | 'bullet'
  | 'task-open'
  | 'task-done'
  | 'quote'
  | 'alert-info'
  | 'alert-warn'
  | 'code-label'
  | 'code'
  | 'diagram-label'
  | 'diagram'
  | 'table-header'
  | 'table'
  | 'rule'
  | 'blank'

/** One rendered line. Lines of one atomic unit (a table, a code block, a
 *  diagram) share `block`, so pagination can keep the unit on one page. */
export interface ArtifactStyledLine {
  readonly text: string
  readonly style: ArtifactLineStyle
  readonly block: number
}

const TABLE_SEPARATOR_RE = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/

function visualLength(text: string): number {
  return [...text].length
}

function truncateCell(text: string, width: number): string {
  const chars = [...text]
  if (chars.length <= width) return text
  if (width <= 1) return '…'
  return `${chars.slice(0, width - 1).join('')}…`
}

function padCell(text: string, width: number, align: 'left' | 'center' | 'right'): string {
  const gap = Math.max(0, width - visualLength(text))
  if (align === 'right') return `${' '.repeat(gap)}${text}`
  if (align === 'center') {
    const left = Math.floor(gap / 2)
    return `${' '.repeat(left)}${text}${' '.repeat(gap - left)}`
  }
  return `${text}${' '.repeat(gap)}`
}

function splitTableRow(line: string): string[] {
  let body = line.trim()
  if (body.startsWith('|')) body = body.slice(1)
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1)
  return body
    .split(/(?<!\\)\|/)
    .map((cell) => cleanInlineMarkdown(simplifyLinks(cell.trim().replace(/\\\|/g, '|'))))
}

/** Render a GFM table as an aligned box-drawn table that fits `max` columns. */
export function renderMarkdownTable(
  rawRows: readonly string[],
  max: number,
): Array<{ text: string; header: boolean }> {
  const headerCells = splitTableRow(rawRows[0] ?? '')
  const alignCells = splitTableRow(rawRows[1] ?? '')
  const bodyRows = rawRows.slice(2).map(splitTableRow)
  const cols = Math.max(headerCells.length, ...bodyRows.map((r) => r.length))
  if (cols === 0) return []
  const align = Array.from({ length: cols }, (_, i): 'left' | 'center' | 'right' => {
    const spec = (alignCells[i] ?? '').trim()
    if (spec.startsWith(':') && spec.endsWith(':')) return 'center'
    if (spec.endsWith(':')) return 'right'
    return 'left'
  })
  const all = [headerCells, ...bodyRows]
  const widths = Array.from({ length: cols }, (_, i) =>
    Math.max(1, ...all.map((row) => visualLength(row[i] ?? ''))),
  )
  const total = () => widths.reduce((a, b) => a + b, 0) + cols * 3 + 1
  while (total() > max) {
    let widest = 0
    for (let i = 1; i < cols; i += 1) if ((widths[i] ?? 0) > (widths[widest] ?? 0)) widest = i
    if ((widths[widest] ?? 0) <= 3) break
    widths[widest] = (widths[widest] ?? 0) - 1
  }
  const border = (l: string, m: string, r: string) =>
    `${l}${widths.map((w) => '─'.repeat(w + 2)).join(m)}${r}`
  const row = (cells: readonly string[], header: boolean) =>
    `│${widths
      .map(
        (w, i) =>
          ` ${padCell(truncateCell(cells[i] ?? '', w), w, header ? 'left' : (align[i] ?? 'left'))} `,
      )
      .join('│')}│`
  const out: Array<{ text: string; header: boolean }> = [
    { text: border('┌', '┬', '┐'), header: false },
    { text: row(headerCells, true), header: true },
    { text: border('├', '┼', '┤'), header: false },
  ]
  for (const r of bodyRows) out.push({ text: row(r, false), header: false })
  out.push({ text: border('└', '┴', '┘'), header: false })
  return out
}

/** Markdown → styled terminal lines (headings, lists, tasks, alerts, code,
 *  Mermaid diagrams, tables). Pure; the TUI and the GUI both render from it. */
export function formatArtifactBlocks(
  markdown: string,
  width: number = ARTIFACT_LINE_WIDTH,
): ArtifactStyledLine[] {
  const max = Number.isInteger(width) && width >= 20 ? width : ARTIFACT_LINE_WIDTH
  const out: ArtifactStyledLine[] = []
  let blockSeq = 0
  const fresh = () => {
    blockSeq += 1
    return blockSeq
  }
  const push = (style: ArtifactLineStyle, texts: readonly string[], block = fresh()) => {
    for (const text of texts) out.push({ text, style, block })
  }
  const lastText = () => out[out.length - 1]?.text
  const blank = () => {
    if (out.length > 0 && lastText() !== '') push('blank', [''])
  }

  let inMermaid = false
  let mermaidBuffer: string[] = []
  let inCode = false
  let codeBlock = 0
  let activeAlert: string | null = null
  const rows = markdown.split(/\r?\n/)

  for (let index = 0; index < rows.length; index += 1) {
    const rawLine = rows[index] ?? ''
    const trimmed = rawLine.trim()

    if (!inCode && /^```mermaid/i.test(trimmed)) {
      inMermaid = true
      inCode = true
      codeBlock = fresh()
      mermaidBuffer = []
      continue
    }
    if (/^```/.test(trimmed)) {
      if (inCode) {
        if (inMermaid) {
          const rendered = renderMermaidToUnicode(mermaidBuffer, max)
          push('diagram-label', [rendered.header], codeBlock)
          push('diagram', rendered.lines, codeBlock)
          mermaidBuffer = []
        }
        inCode = false
        inMermaid = false
        push('blank', [''])
      } else {
        inCode = true
        codeBlock = fresh()
        const lang = trimmed.slice(3).trim()
        push('code-label', [lang ? `[Code: ${lang}]` : '[Code]'], codeBlock)
      }
      continue
    }
    if (inCode) {
      if (inMermaid) {
        mermaidBuffer.push(rawLine)
      } else {
        const kept = rawLine.replace(/\t/g, '  ').trimEnd()
        push('code', wrapLine(`  ${kept}`, max), codeBlock)
      }
      continue
    }

    // GFM table: a pipe row immediately followed by a separator row.
    if (trimmed.startsWith('|') && TABLE_SEPARATOR_RE.test((rows[index + 1] ?? '').trim())) {
      const tableRows: string[] = []
      let cursor = index
      while (cursor < rows.length && (rows[cursor] ?? '').trim().startsWith('|')) {
        tableRows.push((rows[cursor] ?? '').trim())
        cursor += 1
      }
      index = cursor - 1
      activeAlert = null
      const tableBlock = fresh()
      for (const line of renderMarkdownTable(tableRows, max)) {
        push(line.header ? 'table-header' : 'table', [line.text], tableBlock)
      }
      continue
    }

    const alertMatch = GFM_ALERT_RE.exec(trimmed)
    if (alertMatch?.[1]) {
      activeAlert = alertMatch[1].toUpperCase()
      push(alertStyle(activeAlert), [`[${activeAlert}]`])
      continue
    }
    if (trimmed.startsWith('>')) {
      const body = cleanInlineMarkdown(simplifyLinks(trimmed.replace(/^>\s?/, '')))
      if (body === '') continue
      const prefix = activeAlert ? '  ' : '> '
      push(activeAlert ? alertStyle(activeAlert) : 'quote', wrapLine(`${prefix}${body}`, max))
      continue
    }
    activeAlert = null

    if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
      push('rule', ['─'.repeat(Math.min(max, 64))])
      continue
    }
    if (trimmed === '') {
      blank()
      continue
    }

    const cleaned = cleanInlineMarkdown(simplifyLinks(rawLine))
    const hMatch = /^(#{1,6})\s+(.+)$/.exec(cleaned.trim())
    if (hMatch?.[1] && hMatch[2]) {
      const level = hMatch[1].length
      blank()
      if (level === 1) push('h1', wrapLine(hMatch[2].toUpperCase(), max))
      else if (level === 2) push('h2', wrapLine(hMatch[2], max))
      else push('h3', wrapLine(`· ${hMatch[2]}`, max))
      continue
    }

    const taskMatch = /^[-*+]\s+\[([ xX])\]\s+(.+)$/.exec(cleaned.trim())
    if (taskMatch?.[2]) {
      const done = taskMatch[1] !== ' '
      push(done ? 'task-done' : 'task-open', wrapLine(`${done ? '☑' : '☐'} ${taskMatch[2]}`, max))
      continue
    }

    const bulletMatch = /^([-*+])\s+(.+)$/.exec(cleaned.trim())
    if (bulletMatch?.[2]) {
      const depth = Math.min(3, Math.floor((cleaned.length - cleaned.trimStart().length) / 2))
      push('bullet', wrapLine(`${'  '.repeat(depth)}• ${bulletMatch[2]}`, max))
      continue
    }
    if (/^\d+[.)]\s+/.test(cleaned.trim())) {
      push('bullet', wrapLine(cleaned.trim(), max))
      continue
    }

    push('body', wrapLine(cleaned.trimEnd(), max))
  }

  while (out.length > 0 && out[out.length - 1]?.text === '') out.pop()
  return out
}

function alertStyle(kind: string): ArtifactLineStyle {
  return kind === 'NOTE' || kind === 'TIP' ? 'alert-info' : 'alert-warn'
}

/** Plain-text view of `formatArtifactBlocks` (kept for callers and exports). */
export function formatArtifactLines(
  markdown: string,
  width: number = ARTIFACT_LINE_WIDTH,
): string[] {
  return formatArtifactBlocks(markdown, width).map((line) => line.text)
}

/** Paginate styled lines, moving an atomic block (table, code, diagram) to the
 *  next page instead of splitting it whenever it fits on a page of its own. */
export function paginateArtifactBlocks(
  lines: readonly ArtifactStyledLine[],
  pageSize: number = ARTIFACT_PAGE_SIZE,
): ArtifactStyledLine[][] {
  const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : ARTIFACT_PAGE_SIZE
  if (lines.length === 0) return [[]]
  const pages: ArtifactStyledLine[][] = []
  let current: ArtifactStyledLine[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index] as ArtifactStyledLine
    let blockEnd = index
    while (blockEnd + 1 < lines.length && lines[blockEnd + 1]?.block === line.block) blockEnd += 1
    const blockLen = blockEnd - index + 1
    if (
      blockLen > 1 &&
      blockLen <= size &&
      current.length + blockLen > size &&
      current.length > 0
    ) {
      pages.push(current)
      current = []
    }
    current.push(line)
    if (current.length >= size) {
      pages.push(current)
      current = []
    }
    index += 1
  }
  if (current.length > 0) pages.push(current)
  // Never start a page with a blank spacer line.
  return pages.map((page) => (page[0]?.style === 'blank' && page.length > 1 ? page.slice(1) : page))
}

export function paginateArtifactLines(
  lines: readonly string[],
  pageSize: number = ARTIFACT_PAGE_SIZE,
): string[][] {
  const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : ARTIFACT_PAGE_SIZE
  if (lines.length === 0) return [[]]
  const pages: string[][] = []
  for (let i = 0; i < lines.length; i += size) {
    pages.push(lines.slice(i, i + size))
  }
  return pages
}

export function artifactKindLabel(kind: ArtifactKind, isPt = false): string {
  if (kind === 'plan') return isPt ? 'Plano' : 'Plan'
  if (kind === 'report') return isPt ? 'Relatório' : 'Report'
  return isPt ? 'Decisão (ADR)' : 'Decision (ADR)'
}

export function artifactKindBadge(kind: ArtifactKind, isPt = false): string {
  if (kind === 'plan') return isPt ? 'Plano' : 'Plan'
  if (kind === 'report') return isPt ? 'Relatório' : 'Report'
  return isPt ? 'Decisão' : 'Decision'
}

export type ArtifactKindFilter = ArtifactKind | 'all'
export const ARTIFACT_KIND_FILTERS: readonly ArtifactKindFilter[] = ['all', 'plan', 'report', 'adr']

export function filterArtifactsByKind<T extends { readonly kind: ArtifactKind }>(
  entries: readonly T[],
  filter: ArtifactKindFilter,
): T[] {
  return filter === 'all' ? [...entries] : entries.filter((entry) => entry.kind === filter)
}

export function artifactCountsByKind(
  entries: ReadonlyArray<{ readonly kind: ArtifactKind }>,
): Record<ArtifactKindFilter, number> {
  const counts: Record<ArtifactKindFilter, number> = {
    all: entries.length,
    plan: 0,
    report: 0,
    adr: 0,
  }
  for (const entry of entries) counts[entry.kind] += 1
  return counts
}

/** Compact relative age: `now`, `5m`, `3h`, `2d`, `2mo`. Empty for bad input. */
export function formatArtifactAge(modifiedMs: number, now = Date.now(), isPt = false): string {
  if (!Number.isFinite(modifiedMs) || !Number.isFinite(now)) return ''
  const sec = Math.max(0, Math.floor((now - modifiedMs) / 1000))
  if (sec < 60) return isPt ? 'agora' : 'now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  const months = Math.floor(days / 30)
  if (months < 12) return isPt ? `${months}m\u00EAs` : `${months}mo`
  return `${Math.floor(months / 12)}y`
}

/** Page-aligned visible window of a list that always contains `selected`. */
export function artifactListWindow(
  selected: number,
  total: number,
  size: number,
): { start: number; end: number } {
  const span = Math.max(1, Math.floor(size))
  const count = Math.max(0, Math.floor(total))
  if (count <= span) return { start: 0, end: count }
  const clamped = Math.min(Math.max(0, Math.floor(selected)), count - 1)
  const start = Math.floor(clamped / span) * span
  return { start, end: Math.min(count, start + span) }
}

/** Compact `done/total` progress string for artifacts containing Markdown tasks. */
export function formatTaskProgress(
  entry: { readonly tasksDone?: number; readonly tasksTotal?: number } | undefined,
): string {
  if (!entry || typeof entry.tasksTotal !== 'number' || entry.tasksTotal <= 0) return ''
  const done =
    typeof entry.tasksDone === 'number' && entry.tasksDone >= 0
      ? Math.min(entry.tasksDone, entry.tasksTotal)
      : 0
  return `${done}/${entry.tasksTotal}`
}

/** Human-readable byte size (`904 B`, `4.2 KB`, `1.5 MB`). */
export function formatArtifactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Case-insensitive substring filter over artifact `title` and `relPath`. */
export function filterArtifactsByQuery<
  T extends { readonly title: string; readonly relPath: string },
>(entries: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...entries]
  return entries.filter(
    (entry) => entry.title.toLowerCase().includes(q) || entry.relPath.toLowerCase().includes(q),
  )
}

/** Visual line wrapping mode: `'none'` only for pre-sized monospace blocks. */
export function artifactLineWrapMode(style: ArtifactLineStyle): 'none' | 'word' {
  switch (style) {
    case 'table':
    case 'table-header':
    case 'diagram':
    case 'diagram-label':
    case 'code':
    case 'code-label':
    case 'rule':
      return 'none'
    default:
      return 'word'
  }
}

/** Visual page progress bar + counter (e.g. `━━●──── 2/5`). */
export function formatPageIndicator(pageIndex: number, pageCount: number, width = 7): string {
  const total = Math.max(1, Math.floor(pageCount))
  if (total <= 1) return '1/1'
  const cur = Math.min(Math.max(0, Math.floor(pageIndex)), total - 1)
  const barWidth = Math.max(3, Math.floor(width))
  const pos = Math.round((cur / (total - 1)) * (barWidth - 1))
  const bar = `${'━'.repeat(pos)}●${'─'.repeat(barWidth - 1 - pos)}`
  return `${bar} ${cur + 1}/${total}`
}

// ── Memory & Playbooks read-only subsections (F4) ────────────────────────
// Additive builders consumed by `artifacts.tsx`: they render the unified
// memory store (`memory-state.ts`) and ACE playbooks (`playbooks-state.ts`)
// as plain lines. Corrupt surfaces banner as corrupt — never as empty —
// and anti-pattern playbook CONTENT never appears in these lines.

/**
 * Memory subsection lines: stats always (when readable), FTS search hits
 * when `query` is given (the Artifacts search box drives it), plus the
 * 1-hop neighbors of the first hit labeled `depth 1`.
 */
export function buildMemorySectionLines(
  workspaceDir: string,
  opts?: { readonly query?: string | undefined; readonly isPt?: boolean | undefined },
): string[] {
  const lang = opts?.isPt ? 'pt-BR' : 'en'
  const lines: string[] = [
    `◆ ${t(I18N.memoryPlaybooks.memoryTitle, lang)} — .pantheon/memory/memory.db`,
  ]
  const stats = readMemoryStats(workspaceDir)
  if (stats.state === 'corrupt') {
    lines.push(
      `⚠ ${t(I18N.memoryPlaybooks.memoryCorrupt, lang)}${stats.error ? `: ${stats.error}` : ''}`,
    )
    return lines
  }
  if (stats.state === 'empty') {
    lines.push(t(I18N.memoryPlaybooks.memoryMissing, lang))
    return lines
  }
  lines.push(
    `memories ${stats.counts.memories} · checkpoints ${stats.counts.contextCheckpoints} · manual goals ${stats.counts.manualGoals} · edges ${stats.counts.memoryEdges} · FTS ${stats.ftsPresent ? 'yes' : 'no'}`,
  )
  const query = (opts?.query ?? '').trim()
  if (query === '') {
    lines.push(t(I18N.memoryPlaybooks.memorySearchHint, lang))
    return lines
  }
  const search = searchMemories(workspaceDir, query)
  if (search.state === 'corrupt') {
    lines.push(
      `⚠ ${t(I18N.memoryPlaybooks.memoryCorrupt, lang)}${search.error ? `: ${search.error}` : ''}`,
    )
    return lines
  }
  if (search.hits.length === 0) {
    lines.push(t(I18N.memoryPlaybooks.memoryNoHits, lang))
    return lines
  }
  for (const hit of search.hits) {
    lines.push(`- [${hit.namespace}] ${hit.key}: ${hit.excerpt}`)
  }
  if (search.overflowCount > 0) {
    lines.push(`+${search.overflowCount} more (≤20 hits)`)
  }
  const first = search.hits[0] as (typeof search.hits)[number]
  const walk = traverseMemory1Hop(workspaceDir, 'memory', first.key)
  if (walk.state === 'corrupt') {
    lines.push(`⚠ 1-hop: ${walk.error ?? 'corrupt'}`)
  } else if (walk.neighbors.length === 0) {
    lines.push(`1-hop (depth 1) of memory:${first.key}: —`)
  } else {
    const rendered = walk.neighbors
      .map(
        (neighbor) =>
          `${neighbor.direction === 'out' ? '→' : '←'} ${neighbor.neighborType}:${neighbor.neighborId} (${neighbor.edge})`,
      )
      .join(' · ')
    lines.push(`1-hop (depth 1) of memory:${first.key}: ${rendered}`)
  }
  return lines
}

/**
 * Playbooks subsection lines: proven → candidate playbooks with bounded
 * excerpt previews, then anti-pattern-only playbooks visually separated
 * with status + rule count only (their rule text is excluded, mirroring
 * `getPlaybookExcerpt`). Corrupt files banner and list by filename.
 */
export function buildPlaybooksSectionLines(
  workspaceDir: string,
  opts?: { readonly isPt?: boolean | undefined },
): string[] {
  const lang = opts?.isPt ? 'pt-BR' : 'en'
  const lines: string[] = [
    `◆ ${t(I18N.memoryPlaybooks.playbooksTitle, lang)} — .pantheon/playbooks`,
  ]
  const load = listPlaybooks(workspaceDir)
  if (load.state === 'empty') {
    lines.push(t(I18N.memoryPlaybooks.playbooksMissing, lang))
    return lines
  }
  if (load.corruptCount > 0) {
    lines.push(`⚠ ${t(I18N.memoryPlaybooks.playbooksCorrupt, lang)} (${load.corruptCount})`)
    for (const corrupt of load.corruptEntries) {
      lines.push(`- ${corrupt.file}: ${corrupt.error}`)
    }
  }
  const main = load.playbooks.filter((entry) => !entry.antiPatternOnly)
  const antiPattern = load.playbooks.filter((entry) => entry.antiPatternOnly)
  for (const entry of main) {
    lines.push(
      `- [${entry.status}] ${entry.stack} · ${entry.ruleCounts.total} rule(s)${entry.updatedAt ? ` · ${entry.updatedAt}` : ''}`,
    )
    if (entry.excerpt !== '') {
      for (const excerptLine of entry.excerpt.split('\n')) lines.push(`  ${excerptLine}`)
    }
  }
  if (antiPattern.length > 0) {
    lines.push(t(I18N.memoryPlaybooks.antiPatternSection, lang))
    for (const entry of antiPattern) {
      lines.push(
        `- [anti_pattern] ${entry.stack} · ${entry.ruleCounts.antiPattern} anti-pattern rule(s) excluded · ${entry.ruleCounts.total} total`,
      )
    }
  }
  if (load.overflowCount > 0) {
    lines.push(`+${load.overflowCount} more playbook(s)`)
  }
  return lines
}
