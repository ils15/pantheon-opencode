// biome-ignore-all lint/suspicious/noExplicitAny: OpenCode exposes its TUI API at runtime.
// biome-ignore-all lint/a11y/noStaticElementInteractions: TUI elements, not DOM
/** @jsxImportSource @opentui/solid */

/**
 * artifacts.tsx — Interactive `/pantheon-artifacts` (and `/artifacts`) TUI dialog.
 *
 * Scans `.pantheon/deepwork/<slug>/*.md`, `.pantheon/reports/*.md`, and
 * `docs/adr/*.md` (resolving linked git worktrees back to the main repository),
 * lets users browse artifacts with keyboard or mouse — filtered by kind, with a
 * scrolling list and relative ages — and renders a styled, paginated reader
 * (headings, task lists, alerts, code, box-drawn tables, Mermaid diagrams).
 */

import { readFileSync } from 'node:fs'
import type { Context, WindowRoute } from '@opencode/plugin/tui/context'
import { useKeyboard, useTerminalDimensions } from '@opentui/solid'
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import {
  ARTIFACT_KIND_FILTERS,
  ARTIFACT_LINE_WIDTH,
  ARTIFACT_PAGE_SIZE,
  type ArtifactKindFilter,
  type ArtifactLineStyle,
  type ArtifactStyledLine,
  artifactCountsByKind,
  artifactFullscreenLineWidthForColumns,
  artifactKindBadge,
  artifactKindLabel,
  artifactLineWrapMode,
  artifactListWindow,
  artifactModalLineWidthForColumns,
  buildMemorySectionLines,
  buildPlaybooksSectionLines,
  filterArtifactsByKind,
  filterArtifactsByQuery,
  formatArtifactAge,
  formatArtifactBlocks,
  formatArtifactBytes,
  formatPageIndicator,
  formatTaskProgress,
  type PantheonArtifactEntry,
  paginateArtifactBlocks,
  scanPantheonArtifacts,
} from './artifacts-state.ts'
import { handleMouseClick, stopMouseEvent } from './mouse-click'
import { resolveLanguage } from './settings-i18n'
import { cellWidth, clipToCellWidth, GRAPHEMES, resolveThemeIsLight } from './sidebar-width'
import { tuiPrefs } from './tui-prefs'

function clipTailToCellWidth(value: string, maxCells: number): string {
  const budget = Math.max(0, Math.floor(maxCells))
  if (budget === 0 || value === '') return ''
  if (cellWidth(value) <= budget) return value
  if (budget <= 1) return clipToCellWidth(value, budget, '')
  const segments = [...GRAPHEMES.segment(value)].map((s) => s.segment)
  let used = 1 // reserve 1 cell for leading '…'
  let start = segments.length
  while (start > 0) {
    const w = cellWidth(segments[start - 1] ?? '')
    if (used + w > budget) break
    used += w
    start -= 1
  }
  return `…${segments.slice(start).join('')}`
}

/** Rows of the list view before it scrolls. */
const LIST_WINDOW = 12
const ROUTE_NAME = 'pantheon.artifacts'
const ROUTE_MODE = 'pantheon-artifacts'

let routerReady = false
let pendingInitialArtifactId: string | undefined
let pendingWorkspaceDir = ''
const [routeOpen, setRouteOpen] = createSignal(false)

interface ArtifactsController {
  readonly open: () => boolean
  readonly mode: () => 'list' | 'read'
  readonly searching: () => boolean
  readonly hasSearchQuery: () => boolean
  readonly entriesLength: () => number
  readonly moveUp: () => void
  readonly moveDown: () => void
  readonly cycleFilter: () => void
  readonly enterSearch: () => void
  readonly clearSearch: () => void
  readonly finishSearchTyping: () => void
  readonly refresh: () => void
  readonly openSelected: () => void
  readonly backToList: () => void
  readonly nextPage: () => void
  readonly prevPage: () => void
  readonly firstPage: () => void
  readonly lastPage: () => void
  readonly toggleViewMode?: () => void
  readonly close: () => void
}

let activeRouteController: ArtifactsController | undefined

function readArtifactContent(entry: PantheonArtifactEntry): string {
  try {
    return readFileSync(entry.path, 'utf8')
  } catch {
    return ''
  }
}

export interface ArtifactPalette {
  readonly fg?: any
  readonly muted?: any
  readonly accent?: any
  /** Text color rendered on top of `accent` fills; follows the theme mode. */
  readonly accentFg?: any
  readonly info?: any
  readonly success?: any
  readonly error?: any
  /** Background of the selected row / active chip; follows the theme mode. */
  readonly selectedBg?: any
  /** Foreground of neutral footer action buttons; follows the theme mode. */
  readonly buttonFg?: any
}

/** Color + bold flag of one styled line. Pure so tests can pin the mapping. */
export function artifactLineAppearance(
  style: ArtifactLineStyle,
  palette: ArtifactPalette,
): { fg: any; bold: boolean } {
  const info = palette.info ?? '#60a5fa'
  const accent = palette.accent ?? '#a896ff'
  switch (style) {
    case 'h1':
      return { fg: accent, bold: true }
    case 'h2':
      return { fg: palette.fg, bold: true }
    case 'h3':
      return { fg: palette.fg, bold: false }
    case 'bullet':
    case 'body':
    case 'table':
    case 'code':
      return { fg: palette.fg, bold: false }
    case 'task-done':
      return { fg: palette.success ?? palette.fg, bold: false }
    case 'task-open':
      return { fg: palette.fg, bold: false }
    case 'alert-warn':
      return { fg: accent, bold: false }
    case 'alert-info':
    case 'code-label':
    case 'diagram-label':
      return { fg: info, bold: false }
    case 'diagram':
      return { fg: info, bold: false }
    case 'table-header':
      return { fg: palette.fg, bold: true }
    default:
      return { fg: palette.muted ?? palette.fg, bold: false }
  }
}

function kindColor(kind: PantheonArtifactEntry['kind'], palette: ArtifactPalette): any {
  if (kind === 'plan') return palette.accent ?? '#a896ff'
  if (kind === 'report') return palette.info ?? '#60a5fa'
  return palette.success ?? '#49d9ab'
}

function filterLabel(filter: ArtifactKindFilter, isPt: boolean): string {
  if (filter === 'all') return isPt ? 'Todos' : 'All'
  return artifactKindLabel(filter, isPt)
}

export function ArtifactsDialogContent(props: {
  entries: () => PantheonArtifactEntry[]
  allEntries: PantheonArtifactEntry[] | (() => PantheonArtifactEntry[])
  filter: () => ArtifactKindFilter
  selected: () => number
  mode: () => 'list' | 'read'
  page: () => number
  pages: () => ArtifactStyledLine[][]
  styledLines?: () => ArtifactStyledLine[]
  fullscreen?: boolean
  canToggleViewMode?: boolean
  isPt: boolean
  palette: ArtifactPalette
  lineWidth: number
  listWindowSize?: number
  searchQuery?: () => string
  searching?: () => boolean
  /** F4 read-only subsections (Memory + Playbooks lines; empty = hidden). */
  memoryLines?: readonly string[]
  playbookLines?: readonly string[]
  now: number
  onScrollRef?: (el: any) => void
  onSelect: (index: number) => void
  onOpen: (index?: number) => void
  onFilter: (filter: ArtifactKindFilter) => void
  onRefresh?: () => void
  onStartSearch?: () => void
  onClearSearch?: () => void
  onToggleViewMode?: () => void
  onBack: () => void
  onPrevPage: () => void
  onNextPage: () => void
  onClose: () => void
}) {
  const fg = props.palette.fg
  const muted = props.palette.muted
  const accent = props.palette.accent ?? '#a896ff'
  const accentFg = props.palette.accentFg ?? '#0b1020'
  const buttonBg = props.palette.selectedBg ?? '#262626'
  const buttonFg = props.palette.buttonFg ?? '#ffffff'
  const allEntries = () =>
    typeof props.allEntries === 'function' ? props.allEntries() : props.allEntries
  const activeEntry = () => props.entries()[props.selected()]
  const pageCount = () => Math.max(1, props.pages().length)
  const currentRows = () => props.pages()[Math.min(props.page(), pageCount() - 1)] ?? []
  const fullLines = () => props.styledLines?.() ?? currentRows()
  const counts = () => artifactCountsByKind(allEntries())
  const searchQuery = () => props.searchQuery?.() ?? ''
  const searching = () => props.searching?.() ?? false
  const listWindowSize = () => props.listWindowSize ?? LIST_WINDOW
  const listWindow = () =>
    artifactListWindow(props.selected(), props.entries().length, listWindowSize())
  const visibleEntries = () => props.entries().slice(listWindow().start, listWindow().end)
  const rule = () => '─'.repeat(props.lineWidth)
  const readerTitleMax = () => Math.max(18, props.lineWidth - (props.canToggleViewMode ? 40 : 28))
  const listColLayout = (progressWidth: number) => {
    const fixedCols = 23 + progressWidth // '▸ ' (2) + kindTag (13) + progress + ' ' (1) + age (5) + '  ' (2)
    const flexCols = Math.max(20, props.lineWidth - fixedCols)
    const pathMax = Math.max(10, Math.min(44, Math.floor(flexCols * 0.35)))
    const titleMax = Math.max(10, flexCols - pathMax)
    return { titleMax, pathMax }
  }

  return (
    <box
      flexDirection="column"
      {...(props.fullscreen
        ? { width: '100%' as const, height: '100%' as const }
        : { borderStyle: 'rounded' as const, borderColor: accent })}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
    >
      {/* Header */}
      <box flexDirection="row" alignItems="center" justifyContent="space-between">
        <box flexDirection="row" alignItems="center">
          <box backgroundColor={accent} paddingLeft={1} paddingRight={1} marginRight={1}>
            <text fg={accentFg} attributes={1}>
              {props.isPt ? 'DOCS & PLANOS' : 'DOCS & PLANS'}
            </text>
          </box>
          <Show
            when={props.mode() === 'read' && activeEntry()}
            fallback={
              <text attributes={1} fg={fg}>
                {props.isPt
                  ? `Planos, Relatórios & Decisões (${counts().all})`
                  : `Plans, Reports & Decisions (${counts().all})`}
              </text>
            }
          >
            {(entry) => {
              const titleLimit = readerTitleMax()
              return (
                <box flexDirection="row">
                  <text fg={kindColor(entry().kind, props.palette)} wrapMode="none">
                    {`[${artifactKindBadge(entry().kind, props.isPt).toUpperCase()}] `}
                  </text>
                  <text attributes={1} fg={fg} wrapMode="none">
                    {clipToCellWidth(entry().title, titleLimit)}
                  </text>
                </box>
              )
            }}
          </Show>
        </box>
        <box flexDirection="row" alignItems="center" gap={1}>
          <Show when={props.canToggleViewMode && props.onToggleViewMode}>
            <box
              onMouseDown={stopMouseEvent}
              onMouseUp={(event: any) => handleMouseClick(event, () => props.onToggleViewMode?.())}
            >
              <text fg={muted}>
                {props.fullscreen
                  ? props.isPt
                    ? '[ m: Modal ]'
                    : '[ m: Modal ]'
                  : props.isPt
                    ? '[ m: Tela cheia ]'
                    : '[ m: Full ]'}
              </text>
            </box>
          </Show>
          <Show when={props.onRefresh}>
            <box
              onMouseDown={stopMouseEvent}
              onMouseUp={(event: any) => handleMouseClick(event, () => props.onRefresh?.())}
            >
              <text fg={muted}>{props.isPt ? '[ ↻ Atualizar ]' : '[ ↻ Refresh ]'}</text>
            </box>
          </Show>
          <box
            onMouseDown={stopMouseEvent}
            onMouseUp={(event: any) => handleMouseClick(event, () => props.onClose())}
          >
            <text fg={muted}>{'[ Esc / Q ]'}</text>
          </box>
        </box>
      </box>

      {/* Kind filter chips + search bar (list mode) */}
      <Show when={props.mode() === 'list' && counts().all > 0}>
        <box flexDirection="row" alignItems="center" justifyContent="space-between" marginTop={1}>
          <box flexDirection="row" gap={1}>
            <For each={ARTIFACT_KIND_FILTERS}>
              {(filter) => {
                const active = () => props.filter() === filter
                return (
                  <box
                    paddingLeft={1}
                    paddingRight={1}
                    backgroundColor={active() ? (props.palette.selectedBg ?? '#262626') : undefined}
                    onMouseDown={stopMouseEvent}
                    onMouseUp={(event: any) =>
                      handleMouseClick(event, () => props.onFilter(filter))
                    }
                  >
                    <text
                      fg={active() ? accent : muted}
                      wrapMode="none"
                      {...(active() ? { attributes: 1 } : {})}
                    >
                      {`${filterLabel(filter, props.isPt)} ${counts()[filter]}`}
                    </text>
                  </box>
                )
              }}
            </For>
          </box>
          <Show when={props.onStartSearch && !searching() && searchQuery() === ''}>
            <box
              paddingLeft={1}
              paddingRight={1}
              onMouseDown={stopMouseEvent}
              onMouseUp={(event: any) => handleMouseClick(event, () => props.onStartSearch?.())}
            >
              <text fg={muted} wrapMode="none">
                {props.isPt ? '[ / buscar ]' : '[ / search ]'}
              </text>
            </box>
          </Show>
        </box>
        <Show when={searching() || searchQuery() !== ''}>
          <box flexDirection="row" alignItems="center" justifyContent="space-between" marginTop={1}>
            <box flexDirection="row" alignItems="center">
              <text fg={accent} attributes={1} wrapMode="none">
                {'/ '}
              </text>
              <text fg={fg} wrapMode="none">
                {`${searchQuery()}${searching() ? '▌' : ''}`}
              </text>
              <text fg={muted} wrapMode="none">
                {`  (${props.entries().length}/${counts().all})`}
              </text>
            </box>
            <Show when={props.onClearSearch && searchQuery() !== ''}>
              <box
                onMouseDown={stopMouseEvent}
                onMouseUp={(event: any) => handleMouseClick(event, () => props.onClearSearch?.())}
              >
                <text fg={muted} wrapMode="none">
                  {props.isPt ? '[× limpar]' : '[× clear]'}
                </text>
              </box>
            </Show>
          </box>
        </Show>
      </Show>

      <box flexDirection="row" height={1} marginTop={1} marginBottom={1}>
        <text fg={muted}>{rule()}</text>
      </box>

      {/* Body: List or Scrollable/Paginated Reader */}
      <Show
        when={props.mode() === 'read' && activeEntry() !== undefined}
        fallback={
          <box
            flexDirection="column"
            {...(props.fullscreen
              ? { flexGrow: 1, flexBasis: 0, minHeight: 0 }
              : { minHeight: Math.min(10, listWindowSize()) })}
          >
            <Show
              when={props.entries().length > 0}
              fallback={
                <box flexDirection="column">
                  <text fg={fg} attributes={1}>
                    {counts().all > 0
                      ? searchQuery() !== ''
                        ? props.isPt
                          ? 'Nenhum documento corresponde à busca.'
                          : 'No docs match this search.'
                        : props.isPt
                          ? 'Nenhum documento deste tipo.'
                          : 'No docs of this kind.'
                      : props.isPt
                        ? 'Nenhum documento ou plano encontrado neste workspace.'
                        : 'No docs or plans found in this workspace.'}
                  </text>
                  <text fg={muted} marginTop={1}>
                    {props.isPt
                      ? 'Onde o Pantheon salva docs e planos:'
                      : 'Where Pantheon stores docs & plans:'}
                  </text>
                  <text fg={muted}>
                    {'• .pantheon/deepwork/<slug>/PLAN.md  (/pantheon-deepwork / @athena)'}
                  </text>
                  <text fg={muted}>
                    {'• .pantheon/reports/*.md             (@apollo / @themis)'}
                  </text>
                  <text fg={muted}>{'• docs/adr/*.md                      (@iris)'}</text>
                </box>
              }
            >
              <Show when={listWindow().start > 0}>
                <text
                  fg={muted}
                >{`  ↑ ${listWindow().start} ${props.isPt ? 'acima' : 'more'}`}</text>
              </Show>
              <For each={visibleEntries()}>
                {(entry, localIdx) => {
                  const idx = () => listWindow().start + localIdx()
                  const isSelected = () => idx() === props.selected()
                  const progress = formatTaskProgress(entry)
                  const progressTag = progress ? `[${progress}] ` : ''
                  const { titleMax, pathMax } = listColLayout(progressTag.length)
                  const kindTag =
                    `[${artifactKindBadge(entry.kind, props.isPt).toUpperCase()}]`.padEnd(13)
                  const clippedTitle = clipToCellWidth(entry.title, titleMax)
                  const title = `${clippedTitle}${' '.repeat(Math.max(0, titleMax + 1 - cellWidth(clippedTitle)))}`
                  const age = formatArtifactAge(entry.modifiedMs, props.now, props.isPt).padStart(5)
                  const pathTail = clipTailToCellWidth(entry.relPath, pathMax)
                  const allDone =
                    progress !== '' &&
                    entry.tasksDone !== undefined &&
                    entry.tasksDone === entry.tasksTotal
                  return (
                    <box
                      flexDirection="row"
                      backgroundColor={
                        isSelected() ? (props.palette.selectedBg ?? '#262626') : undefined
                      }
                      onMouseDown={stopMouseEvent}
                      onMouseUp={(event: any) =>
                        handleMouseClick(event, () => {
                          if (isSelected()) props.onOpen(idx())
                          else props.onSelect(idx())
                        })
                      }
                    >
                      <text fg={isSelected() ? accent : muted} attributes={1} wrapMode="none">
                        {isSelected() ? '▸ ' : '  '}
                      </text>
                      <text fg={kindColor(entry.kind, props.palette)} wrapMode="none">
                        {kindTag}
                      </text>
                      <Show when={progressTag !== ''}>
                        <text
                          fg={allDone ? (props.palette.success ?? accent) : accent}
                          wrapMode="none"
                        >
                          {progressTag}
                        </text>
                      </Show>
                      <text
                        fg={isSelected() ? fg : muted}
                        wrapMode="none"
                        {...(isSelected() ? { attributes: 1 } : {})}
                      >
                        {title}
                      </text>
                      <text fg={muted} wrapMode="none">{`${age}  ${pathTail}`}</text>
                    </box>
                  )
                }}
              </For>
              <Show when={listWindow().end < props.entries().length}>
                <text fg={muted}>
                  {`  ↓ ${props.entries().length - listWindow().end} ${props.isPt ? 'abaixo' : 'more'}`}
                </text>
              </Show>
            </Show>
            <Show
              when={(props.memoryLines?.length ?? 0) > 0 || (props.playbookLines?.length ?? 0) > 0}
            >
              <box flexDirection="column" marginTop={1}>
                <For
                  each={[...(props.memoryLines ?? []), ...(props.playbookLines ?? [])].slice(0, 48)}
                >
                  {(line) => (
                    <text fg={muted} wrapMode="word">
                      {line === '' ? ' ' : line}
                    </text>
                  )}
                </For>
              </box>
            </Show>
          </box>
        }
      >
        <box
          flexDirection="column"
          {...(props.fullscreen
            ? { flexGrow: 1, flexBasis: 0, minHeight: 0, overflow: 'hidden' as const }
            : { minHeight: 12 })}
        >
          <text fg={muted} marginBottom={1}>
            {(() => {
              const entry = activeEntry()
              const progress = formatTaskProgress(entry)
              const size = entry ? formatArtifactBytes(entry.bytes) : ''
              return [
                entry?.relPath ?? '',
                progress ? `${progress} ${props.isPt ? 'tarefas' : 'tasks'}` : '',
                `${entry?.lineCount ?? 0} ${props.isPt ? 'linhas' : 'lines'}`,
                size,
                formatArtifactAge(entry?.modifiedMs ?? Number.NaN, props.now, props.isPt),
              ]
                .filter(Boolean)
                .join(' · ')
            })()}
          </text>
          <Show
            when={props.fullscreen}
            fallback={
              <For each={currentRows()}>
                {(line: ArtifactStyledLine) => {
                  const look = artifactLineAppearance(line.style, props.palette)
                  return (
                    <text
                      fg={look.fg}
                      wrapMode={artifactLineWrapMode(line.style)}
                      {...(look.bold ? { attributes: 1 } : {})}
                    >
                      {line.text === '' ? ' ' : line.text}
                    </text>
                  )
                }}
              </For>
            }
          >
            <scrollbox
              flexGrow={1}
              flexBasis={0}
              minHeight={0}
              ref={(el: any) => props.onScrollRef?.(el)}
            >
              <For each={fullLines()}>
                {(line: ArtifactStyledLine) => {
                  const look = artifactLineAppearance(line.style, props.palette)
                  return (
                    <text
                      fg={look.fg}
                      wrapMode={artifactLineWrapMode(line.style)}
                      {...(look.bold ? { attributes: 1 } : {})}
                    >
                      {line.text === '' ? ' ' : line.text}
                    </text>
                  )
                }}
              </For>
            </scrollbox>
          </Show>
        </box>
      </Show>

      <box flexDirection="row" height={1} marginTop={1}>
        <text fg={muted}>{rule()}</text>
      </box>

      {/* Footer Actions */}
      <box flexDirection="row" alignItems="center" justifyContent="space-between" marginTop={1}>
        <box flexDirection="row" alignItems="center" flexShrink={1}>
          <Show when={props.mode() === 'read'}>
            <box
              backgroundColor={buttonBg}
              paddingLeft={1}
              paddingRight={1}
              marginRight={1}
              flexShrink={0}
              onMouseDown={stopMouseEvent}
              onMouseUp={(event: any) => handleMouseClick(event, () => props.onBack())}
            >
              <text fg={buttonFg} wrapMode="none">
                {props.isPt ? '‹ Lista' : '‹ List'}
              </text>
            </box>
            <Show when={props.fullscreen || pageCount() > 1}>
              <box
                backgroundColor={buttonBg}
                paddingLeft={1}
                paddingRight={1}
                marginRight={1}
                flexShrink={0}
                onMouseDown={stopMouseEvent}
                onMouseUp={(event: any) => handleMouseClick(event, () => props.onPrevPage())}
              >
                <text fg={buttonFg} wrapMode="none">
                  {props.isPt ? '‹ Anterior' : '‹ Prev'}
                </text>
              </box>
              <Show when={!props.fullscreen}>
                <text fg={muted} marginRight={1} wrapMode="none">
                  {formatPageIndicator(props.page(), pageCount())}
                </text>
              </Show>
              <box
                backgroundColor={buttonBg}
                paddingLeft={1}
                paddingRight={1}
                marginRight={1}
                flexShrink={0}
                onMouseDown={stopMouseEvent}
                onMouseUp={(event: any) => handleMouseClick(event, () => props.onNextPage())}
              >
                <text fg={buttonFg} wrapMode="none">
                  {props.isPt ? 'Próxima ›' : 'Next ›'}
                </text>
              </box>
            </Show>
          </Show>
          <text fg={muted} wrapMode="none">
            {props.mode() === 'read'
              ? props.fullscreen
                ? '↑/↓/j/k scroll · n/p pg · g/G · r · b lista · esc'
                : 'b list · n/p · g/G · r · esc'
              : searching()
                ? props.isPt
                  ? 'digite · backspace · enter manter · esc limpar'
                  : 'type · backspace · enter keep · esc clear'
                : props.lineWidth < 72
                  ? '↑/↓ · / · f · r · enter · esc'
                  : props.isPt
                    ? '↑/↓ · / buscar · f filtro · r atualiz · enter · esc'
                    : '↑/↓ · / search · f filter · r refresh · enter · esc'}
          </text>
        </box>

        <box
          backgroundColor={accent}
          paddingLeft={2}
          paddingRight={2}
          flexShrink={0}
          onMouseDown={stopMouseEvent}
          onMouseUp={(event: any) =>
            handleMouseClick(event, () => {
              if (props.mode() === 'list' && props.entries().length > 0) props.onOpen()
              else props.onClose()
            })
          }
        >
          <text fg={accentFg} attributes={1} wrapMode="none">
            {props.mode() === 'list' && props.entries().length > 0
              ? props.isPt
                ? 'Abrir'
                : 'Open'
              : props.isPt
                ? 'Fechar'
                : 'Close'}
          </text>
        </box>
      </box>
    </box>
  )
}

/** Reader page height for a terminal of `rows` lines (dialog chrome ≈ 14 rows). */
export function artifactPageSizeForRows(rows: number | undefined): number {
  if (typeof rows !== 'number' || !Number.isFinite(rows)) return ARTIFACT_PAGE_SIZE
  return Math.max(ARTIFACT_PAGE_SIZE, Math.min(48, Math.floor(rows) - 16))
}

/** List rows visible before scrolling for a terminal of `rows` lines. */
export function artifactListWindowForRows(rows: number | undefined, fullscreen = false): number {
  if (typeof rows !== 'number' || !Number.isFinite(rows)) return LIST_WINDOW
  const chrome = fullscreen ? 12 : 16
  const cap = fullscreen ? 40 : 20
  return Math.max(6, Math.min(cap, Math.floor(rows) - chrome))
}

function resolveArtifactPalette(context: Context): ArtifactPalette {
  const theme = context.theme?.text ?? {}
  const feedback = (theme?.feedback as any) ?? {}
  const light = resolveThemeIsLight(tuiPrefs().theme?.mode, (context as any).themeMode === 'light')
  return {
    fg: theme.base,
    muted: theme.muted,
    accent: light ? '#5b46e5' : ((feedback as any)?.accent?.base ?? '#a896ff'),
    accentFg: light ? '#ffffff' : '#0b1020',
    info: light ? '#1d4ed8' : (feedback?.info?.base ?? '#60a5fa'),
    success: light ? '#047857' : (feedback?.success?.base ?? '#49d9ab'),
    error: light ? '#b91c1c' : (feedback?.error?.base ?? '#f87171'),
    selectedBg: light ? '#e4e4e7' : '#262626',
    buttonFg: light ? '#18181b' : '#ffffff',
  }
}

function plainReturnRoute(cur: any): WindowRoute | undefined {
  if (!cur || typeof cur.type !== 'string') return undefined
  if (cur.type === 'session' && typeof cur.sessionID === 'string') {
    return { type: 'session', sessionID: cur.sessionID }
  }
  if (cur.type === 'home') return { type: 'home' }
  return undefined
}

function buildArtifactsCommands(getCtrl: () => ArtifactsController | undefined) {
  return [
    {
      id: 'pantheon.artifacts.close',
      title: 'Close artifacts viewer or clear search',
      bind: 'escape',
      run: () => {
        const c = getCtrl()
        if (!c?.open()) return false
        if (c.searching() || (c.mode() === 'list' && c.hasSearchQuery())) {
          c.clearSearch()
          return undefined
        }
        c.close()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.close-q',
      title: 'Close artifacts viewer',
      bind: 'q',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.searching()) return false
        c.close()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.up',
      title: 'Previous artifact or scroll up',
      bind: 'up',
      run: () => {
        const c = getCtrl()
        if (!c?.open()) return false
        if (c.mode() === 'list' && c.entriesLength() === 0) return false
        c.moveUp()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.up-k',
      title: 'Previous artifact or scroll up',
      bind: 'k',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.searching()) return false
        if (c.mode() === 'list' && c.entriesLength() === 0) return false
        c.moveUp()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.down',
      title: 'Next artifact or scroll down',
      bind: 'down',
      run: () => {
        const c = getCtrl()
        if (!c?.open()) return false
        if (c.mode() === 'list' && c.entriesLength() === 0) return false
        c.moveDown()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.down-j',
      title: 'Next artifact or scroll down',
      bind: 'j',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.searching()) return false
        if (c.mode() === 'list' && c.entriesLength() === 0) return false
        c.moveDown()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.filter',
      title: 'Cycle artifact kind filter',
      bind: 'f,tab',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.mode() !== 'list' || c.searching()) return false
        c.cycleFilter()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.search',
      title: 'Search artifacts',
      bind: '/',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.mode() !== 'list' || c.searching()) return false
        c.enterSearch()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.refresh',
      title: 'Refresh artifacts',
      bind: 'r',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.searching()) return false
        c.refresh()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.toggle-mode',
      title: 'Toggle fullscreen or modal artifacts view',
      bind: 'm',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.searching() || !c.toggleViewMode) return false
        c.toggleViewMode()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.open-item',
      title: 'Open selected artifact',
      bind: 'enter',
      run: () => {
        const c = getCtrl()
        if (!c?.open()) return false
        if (c.searching()) {
          c.finishSearchTyping()
          return undefined
        }
        if (c.mode() === 'list' && c.entriesLength() > 0) c.openSelected()
        else c.close()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.open-space',
      title: 'Open selected artifact',
      bind: 'space',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.searching()) return false
        if (c.mode() === 'list' && c.entriesLength() > 0) c.openSelected()
        else c.close()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.back',
      title: 'Back to artifacts list',
      bind: 'b',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.searching()) return false
        if (c.mode() === 'read') c.backToList()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.back-backspace',
      title: 'Back to artifacts list',
      bind: 'backspace',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.mode() !== 'read') return false
        c.backToList()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.next-page',
      title: 'Next artifact page',
      bind: 'n,right,pagedown',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.mode() !== 'read') return false
        c.nextPage()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.prev-page',
      title: 'Previous artifact page',
      bind: 'p,left,pageup',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.mode() !== 'read') return false
        c.prevPage()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.first-page',
      title: 'First artifact page',
      bind: 'g,home',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.mode() !== 'read') return false
        c.firstPage()
        return undefined
      },
    },
    {
      id: 'pantheon.artifacts.last-page',
      title: 'Last artifact page',
      bind: 'shift+g,end',
      run: () => {
        const c = getCtrl()
        if (!c?.open() || c.mode() !== 'read') return false
        c.lastPage()
        return undefined
      },
    },
  ]
}

/** Tracks the terminal height and reports the reader page size it allows. */
function ArtifactsDialogHost(props: {
  readonly fullscreen?: boolean
  readonly onPageSize: (size: number) => void
  readonly onListWindow: (size: number) => void
  readonly onWidth: (width: number) => void
  readonly onSearchKey?: (key: {
    name?: string
    sequence?: string
    ctrl?: boolean
    meta?: boolean
  }) => boolean
  readonly children: any
}) {
  let dims: (() => { height: number; width: number }) | undefined
  try {
    dims = useTerminalDimensions()
  } catch {
    dims = undefined
  }
  try {
    useKeyboard((key) => {
      if (props.onSearchKey?.(key)) {
        key.preventDefault?.()
        key.stopPropagation?.()
      }
    })
  } catch {
    /* keyboard hook unavailable outside renderer */
  }
  createEffect(() => props.onPageSize(artifactPageSizeForRows(dims?.().height)))
  createEffect(() =>
    props.onListWindow(artifactListWindowForRows(dims?.().height, Boolean(props.fullscreen))),
  )
  createEffect(() =>
    props.onWidth(
      props.fullscreen
        ? artifactFullscreenLineWidthForColumns(dims?.().width)
        : artifactModalLineWidthForColumns(dims?.().width),
    ),
  )
  return props.children
}

function createArtifactsViewerSession(opts: {
  readonly context: Context
  readonly workspaceDir: string
  readonly initialArtifactId?: string
  readonly fullscreen: boolean
  readonly onDismiss: () => void
  readonly onToggleViewMode?: (activeArtifactId?: string) => void
}) {
  const initialEntries = scanPantheonArtifacts(opts.workspaceDir)
  const initialIndex = opts.initialArtifactId
    ? initialEntries.findIndex((entry) => entry.id === opts.initialArtifactId)
    : -1
  const resolvedIndex = Math.max(initialIndex, 0)
  const isPt = resolveLanguage(tuiPrefs().layout?.language) === 'pt-BR'
  const [open, setOpen] = createSignal(false)
  const [entriesVersion, setEntriesVersion] = createSignal(0)
  const [allEntries, setAllEntries] = createSignal<PantheonArtifactEntry[]>(initialEntries)
  const [filter, setFilter] = createSignal<ArtifactKindFilter>('all')
  const [searching, setSearching] = createSignal(false)
  const [searchQuery, setSearchQuery] = createSignal('')
  const [selected, setSelected] = createSignal(resolvedIndex)
  const [mode, setMode] = createSignal<'list' | 'read'>(
    initialIndex >= 0 || initialEntries.length === 1 ? 'read' : 'list',
  )
  const [page, setPage] = createSignal(0)
  const [pageSize, setPageSize] = createSignal(ARTIFACT_PAGE_SIZE)
  const [listWindowSize, setListWindowSize] = createSignal(LIST_WINDOW)
  const [lineWidth, setLineWidth] = createSignal(ARTIFACT_LINE_WIDTH)
  let scrollRef: any
  let skipNextSlash = false

  const entries = createMemo(() =>
    filterArtifactsByQuery(filterArtifactsByKind(allEntries(), filter()), searchQuery()),
  )

  // F4 read-only subsections: memory stats/search follow the artifacts
  // search box; playbooks are static per refresh. Both are pure line
  // builders over the disk readers — opening them never writes.
  const memoryLines = createMemo(() => {
    entriesVersion()
    return buildMemorySectionLines(opts.workspaceDir, { query: searchQuery(), isPt })
  })
  const playbookLines = createMemo(() => {
    entriesVersion()
    return buildPlaybooksSectionLines(opts.workspaceDir, { isPt })
  })

  const styled = createMemo(() => {
    entriesVersion()
    const entry = entries()[selected()]
    if (!entry || mode() !== 'read') return [] as ArtifactStyledLine[]
    return formatArtifactBlocks(readArtifactContent(entry), lineWidth())
  })
  const pages = createMemo(() => paginateArtifactBlocks(styled(), pageSize()))

  const openSelected = (idx?: number) => {
    if (entries().length === 0) return
    if (typeof idx === 'number') setSelected(Math.min(Math.max(idx, 0), entries().length - 1))
    setSearching(false)
    setPage(0)
    setMode('read')
    scrollRef?.scrollTo?.(0)
  }

  const applyFilter = (next: ArtifactKindFilter) => {
    setFilter(next)
    setSelected(0)
    setPage(0)
    setMode('list')
  }

  const cycleFilter = () => {
    const idx = ARTIFACT_KIND_FILTERS.indexOf(filter())
    applyFilter(ARTIFACT_KIND_FILTERS[(idx + 1) % ARTIFACT_KIND_FILTERS.length] ?? 'all')
  }

  const enterSearch = () => {
    skipNextSlash = true
    queueMicrotask(() => {
      skipNextSlash = false
    })
    setSearching(true)
  }

  const clearSearch = () => {
    setSearchQuery('')
    setSearching(false)
    setSelected(0)
  }

  const refreshEntries = () => {
    const prevId = entries()[selected()]?.id
    const rescanned = scanPantheonArtifacts(opts.workspaceDir)
    setAllEntries(rescanned)
    setEntriesVersion((v) => v + 1)
    const nextList = entries()
    const nextIdx = prevId ? nextList.findIndex((entry) => entry.id === prevId) : -1
    if (nextIdx >= 0) setSelected(nextIdx)
    else setSelected((cur) => Math.min(cur, Math.max(0, nextList.length - 1)))
    setPage((cur) => Math.min(cur, Math.max(0, pages().length - 1)))
  }

  const handleSearchKey = (key: {
    name?: string
    sequence?: string
    ctrl?: boolean
    meta?: boolean
  }): boolean => {
    if (!open() || mode() !== 'list' || !searching()) return false
    if (key.name === 'backspace') {
      setSearchQuery((cur) => {
        const chars = [...cur]
        chars.pop()
        return chars.join('')
      })
      setSelected(0)
      return true
    }
    if (key.ctrl || key.meta) return false
    const seq = key.sequence ?? ''
    if (skipNextSlash && seq === '/') {
      skipNextSlash = false
      return true
    }
    if ([...seq].length === 1 && seq >= ' ' && seq !== '\x7f') {
      setSearchQuery((cur) => `${cur}${seq}`)
      setSelected(0)
      return true
    }
    return false
  }

  const scrollStep = () => Math.max(5, pageSize() - 2)
  const controller: ArtifactsController = {
    open,
    mode,
    searching,
    hasSearchQuery: () => searchQuery() !== '',
    entriesLength: () => entries().length,
    moveUp: () => {
      if (mode() === 'read' && opts.fullscreen) {
        scrollRef?.scrollBy?.(-1)
      } else if (mode() === 'list') {
        setSelected((cur) => Math.max(0, cur - 1))
      }
    },
    moveDown: () => {
      if (mode() === 'read' && opts.fullscreen) {
        scrollRef?.scrollBy?.(1)
      } else if (mode() === 'list') {
        setSelected((cur) => Math.min(entries().length - 1, cur + 1))
      }
    },
    cycleFilter,
    enterSearch,
    clearSearch,
    finishSearchTyping: () => setSearching(false),
    refresh: refreshEntries,
    openSelected: () => openSelected(),
    backToList: () => setMode('list'),
    nextPage: () => {
      if (opts.fullscreen) scrollRef?.scrollBy?.(scrollStep())
      else setPage((cur) => Math.min(cur + 1, Math.max(0, pages().length - 1)))
    },
    prevPage: () => {
      if (opts.fullscreen) scrollRef?.scrollBy?.(-scrollStep())
      else setPage((cur) => Math.max(0, cur - 1))
    },
    firstPage: () => {
      if (opts.fullscreen) scrollRef?.scrollTo?.(0)
      else setPage(0)
    },
    lastPage: () => {
      if (opts.fullscreen) scrollRef?.scrollTo?.(Number.POSITIVE_INFINITY)
      else setPage(Math.max(0, pages().length - 1))
    },
    ...(opts.onToggleViewMode
      ? { toggleViewMode: () => opts.onToggleViewMode?.(entries()[selected()]?.id) }
      : {}),
    close: opts.onDismiss,
  }

  const palette = resolveArtifactPalette(opts.context)
  const renderView = () => (
    <ArtifactsDialogHost
      fullscreen={opts.fullscreen}
      onWidth={(width) => {
        if (width !== lineWidth()) {
          setLineWidth(width)
          setPage(0)
        }
      }}
      onListWindow={(size) => {
        if (size !== listWindowSize()) setListWindowSize(size)
      }}
      onPageSize={(size) => {
        if (size !== pageSize()) {
          setPageSize(size)
          setPage(0)
        }
      }}
      onSearchKey={handleSearchKey}
    >
      <ArtifactsDialogContent
        entries={entries}
        allEntries={allEntries}
        filter={filter}
        selected={selected}
        mode={mode}
        page={page}
        pages={pages}
        styledLines={styled}
        fullscreen={opts.fullscreen}
        canToggleViewMode={Boolean(opts.onToggleViewMode)}
        isPt={isPt}
        palette={palette}
        lineWidth={lineWidth()}
        listWindowSize={listWindowSize()}
        searchQuery={searchQuery}
        searching={searching}
        memoryLines={memoryLines()}
        playbookLines={playbookLines()}
        now={Date.now()}
        onScrollRef={(el) => {
          scrollRef = el
        }}
        onSelect={(idx) => setSelected(idx)}
        onOpen={(idx) => openSelected(idx)}
        onFilter={applyFilter}
        onRefresh={refreshEntries}
        onStartSearch={enterSearch}
        onClearSearch={clearSearch}
        onToggleViewMode={controller.toggleViewMode}
        onBack={() => setMode('list')}
        onPrevPage={controller.prevPage}
        onNextPage={controller.nextPage}
        onClose={opts.onDismiss}
      />
    </ArtifactsDialogHost>
  )

  return { setOpen, controller, renderView }
}

function ArtifactsFullscreenView(props: {
  readonly context: Context
  readonly workspaceDir: string
  readonly initialArtifactId?: string
  readonly onClose: () => void
  readonly onSwitchToModal: (activeId?: string) => void
}) {
  const session = createArtifactsViewerSession({
    context: props.context,
    workspaceDir: props.workspaceDir,
    initialArtifactId: props.initialArtifactId,
    fullscreen: true,
    onDismiss: props.onClose,
    onToggleViewMode: props.onSwitchToModal,
  })

  onMount(() => {
    setRouteOpen(true)
    session.setOpen(true)
    activeRouteController = session.controller
    let popMode: (() => void) | undefined
    try {
      popMode = (props.context as any)?.keymap?.mode?.push?.(ROUTE_MODE)
    } catch {
      /* ignore */
    }
    onCleanup(() => {
      session.setOpen(false)
      activeRouteController = undefined
      setRouteOpen(false)
      try {
        popMode?.()
      } catch {
        /* ignore */
      }
    })
  })

  return session.renderView()
}

export function setupPantheonArtifacts(context: Context, resolveCwd: () => string): void {
  const ui = (context as any)?.ui
  if (typeof ui?.router?.register === 'function') {
    try {
      ui.router.register({
        name: ROUTE_NAME,
        render: ({
          data,
        }: {
          data?: { returnRoute?: WindowRoute; initialArtifactId?: string }
        }) => {
          const ret = data?.returnRoute
          const initialArtifactId = data?.initialArtifactId ?? pendingInitialArtifactId
          pendingInitialArtifactId = undefined
          const cwd = pendingWorkspaceDir || resolveCwd()
          const onClose = () => {
            if (ret) ui.router.navigate(ret)
            else ui.router.navigate({ type: 'home' })
          }
          const onSwitchToModal = (activeId?: string) => {
            onClose()
            openArtifactsDialog(context, cwd, {
              modal: true,
              ...(activeId ? { initialArtifactId: activeId } : {}),
            })
          }
          return (
            <ArtifactsFullscreenView
              context={context}
              workspaceDir={cwd}
              initialArtifactId={initialArtifactId}
              onClose={onClose}
              onSwitchToModal={onSwitchToModal}
            />
          )
        },
      })
      routerReady = true
    } catch {
      routerReady = false
    }
  }

  const routeGated = () => {
    try {
      const r = ui?.router?.current?.()
      return r?.type === 'plugin' && r.name === ROUTE_NAME
    } catch {
      return false
    }
  }

  const commands = buildArtifactsCommands(() => activeRouteController)
  try {
    ;(context as any).keymap?.layer?.(() => ({
      mode: ROUTE_MODE,
      priority: 1,
      enabled: () => routeGated() || routeOpen(),
      commands,
    }))
    ;(context as any).keymap?.layer?.(() => ({
      mode: 'global' as const,
      priority: 1,
      enabled: () => routeGated() || routeOpen(),
      commands,
    }))
  } catch {
    /* keymap unavailable */
  }
}

export function openArtifactsDialog(
  context: Context,
  workspaceDir: string,
  options?: { initialArtifactId?: string; modal?: boolean },
): void {
  const ui = (context as any)?.ui
  if (routerReady && typeof ui?.router?.navigate === 'function' && !options?.modal) {
    try {
      ui?.dialog?.clear?.()
    } catch {
      /* no open dialog */
    }
    let returnRoute: WindowRoute | undefined
    try {
      const cur = ui.router.current()
      if (!(cur?.type === 'plugin' && cur.name === ROUTE_NAME)) {
        returnRoute = plainReturnRoute(cur)
      }
    } catch {
      returnRoute = undefined
    }
    pendingWorkspaceDir = workspaceDir
    pendingInitialArtifactId = options?.initialArtifactId
    ui.router.navigate({
      type: 'plugin',
      name: ROUTE_NAME,
      data: {
        ...(returnRoute ? { returnRoute } : {}),
        ...(options?.initialArtifactId ? { initialArtifactId: options.initialArtifactId } : {}),
      },
    })
    return
  }

  let dismiss = () => {}
  const session = createArtifactsViewerSession({
    context,
    workspaceDir,
    initialArtifactId: options?.initialArtifactId,
    fullscreen: false,
    onDismiss: () => dismiss(),
    ...(routerReady && typeof ui?.router?.navigate === 'function'
      ? {
          onToggleViewMode: (activeId?: string) => {
            dismiss()
            openArtifactsDialog(context, workspaceDir, {
              modal: false,
              ...(activeId ? { initialArtifactId: activeId } : {}),
            })
          },
        }
      : {}),
  })

  let disposeLayer: (() => void) | undefined
  const cleanupLayer = () => {
    try {
      disposeLayer?.()
    } catch {
      /* already disposed */
    }
    disposeLayer = undefined
  }
  try {
    const registered = (context.keymap as any).layer(() => ({
      mode: 'global',
      priority: 1,
      enabled: () => session.controller.open(),
      commands: buildArtifactsCommands(() => session.controller),
    }))
    if (typeof registered === 'function') disposeLayer = registered
    else if (typeof registered?.dispose === 'function') disposeLayer = () => registered.dispose()
  } catch {
    /* keymap unavailable — host chrome handles ESC */
  }

  const close = () => {
    session.setOpen(false)
    cleanupLayer()
  }
  dismiss = () => {
    try {
      context.ui.dialog.clear()
    } catch {
      /* already closed */
    }
    close()
  }

  session.setOpen(true)
  try {
    context.ui.dialog.show(session.renderView, close)
    context.ui.dialog.set({ size: 'xlarge', centered: true })
  } catch {
    close()
  }
}
