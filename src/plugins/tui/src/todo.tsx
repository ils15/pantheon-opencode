// biome-ignore-all lint/suspicious/noExplicitAny: OpenCode exposes its TUI API at runtime.
// biome-ignore-all lint/a11y/noStaticElementInteractions: TUI elements, not DOM
/** @jsxImportSource @opentui/solid */

/**
 * todo.tsx — Interactive `/pantheon-todo` dialog.
 *
 * The sidebar block only fits ~6 truncated rows. This dialog shows the whole
 * `todowrite` list with wrapped text, a progress bar, an all/open/done filter,
 * keyboard + mouse selection, and re-reads the transcript while open so it
 * follows the agent live.
 */

import type { Context } from '@opencode/plugin/tui/context'
import { useTerminalDimensions } from '@opentui/solid'
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { handleMouseClick, stopMouseEvent } from './mouse-click'
import { resolveLanguage } from './settings-i18n'
import { resolveThemeIsLight } from './sidebar-width'
import {
  filterTodos,
  formatTodoPanelRows,
  formatTodoProgressBar,
  nextTodoFilter,
  summarizeTodos,
  type TodoFilter,
  type TodoItemLike,
  todoListWindow,
} from './todo-state.ts'
import { tuiPrefs } from './tui-prefs'

const PANEL_WIDTH = 72
const ROW_WINDOW = 9
const REFRESH_MS = 1000
const FILTERS: readonly TodoFilter[] = ['all', 'open', 'done']

export function todoPanelWidthForColumns(columns: number | undefined): number {
  if (typeof columns !== 'number' || !Number.isFinite(columns)) return PANEL_WIDTH
  return Math.max(44, Math.min(92, Math.floor(columns) - 24))
}

export function todoRowWindowForRows(rows: number | undefined): number {
  if (typeof rows !== 'number' || !Number.isFinite(rows)) return ROW_WINDOW
  return Math.max(6, Math.min(20, Math.floor(rows) - 16))
}

function TodoDialogHost(props: {
  readonly onWidth: (width: number) => void
  readonly onRowWindow: (rows: number) => void
  readonly children: any
}) {
  let dims: (() => { height: number; width: number }) | undefined
  try {
    dims = useTerminalDimensions()
  } catch {
    dims = undefined
  }
  createEffect(() => props.onWidth(todoPanelWidthForColumns(dims?.().width)))
  createEffect(() => props.onRowWindow(todoRowWindowForRows(dims?.().height)))
  return props.children
}

function filterLabel(filter: TodoFilter, isPt: boolean): string {
  if (filter === 'all') return isPt ? 'Todos' : 'All'
  if (filter === 'open') return isPt ? 'Abertos' : 'Open'
  return isPt ? 'Feitos' : 'Done'
}

export function TodoDialogContent(props: {
  items: () => readonly TodoItemLike[]
  filter: () => TodoFilter
  selected: () => number
  isPt: boolean
  light?: boolean
  panelWidth?: number
  rowWindow?: number
  fg?: any
  muted?: any
  accent?: any
  accentFg?: any
  success?: any
  info?: any
  selectedBg?: any
  onSelect: (index: number) => void
  onFilter: (filter: TodoFilter) => void
  onClose: () => void
}) {
  const accent = props.accent ?? (props.light ? '#5b46e5' : '#a896ff')
  const accentFg = props.accentFg ?? (props.light ? '#ffffff' : '#0b1020')
  const selectedBg = props.selectedBg ?? (props.light ? '#e4e4e7' : '#262626')
  const panelWidth = () => props.panelWidth ?? PANEL_WIDTH
  const rowWindow = () => props.rowWindow ?? ROW_WINDOW
  const summary = createMemo(() => summarizeTodos(props.items()))
  const rows = createMemo(() =>
    formatTodoPanelRows(filterTodos(props.items(), props.filter()), panelWidth()),
  )
  const win = createMemo(() => todoListWindow(props.selected(), rows().length, rowWindow()))
  const toneFor = (status: string) =>
    status === 'in_progress'
      ? (props.info ?? (props.light ? '#1d4ed8' : '#38bdf8'))
      : status === 'completed'
        ? (props.success ?? (props.light ? '#047857' : '#49d9ab'))
        : status === 'pending'
          ? props.fg
          : props.muted
  const rule = () => '─'.repeat(panelWidth())

  return (
    <box
      flexDirection="column"
      borderStyle="rounded"
      borderColor={accent}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
    >
      <box flexDirection="row" justifyContent="space-between">
        <box flexDirection="row">
          <box backgroundColor={accent} paddingLeft={1} paddingRight={1} marginRight={1}>
            <text fg={accentFg} attributes={1}>
              {props.isPt ? 'TAREFAS' : 'TASKS'}
            </text>
          </box>
          <text fg={props.fg} attributes={1}>
            {`${summary().done}/${summary().total}`}
          </text>
          <text
            fg={
              summary().allDone ? (props.success ?? (props.light ? '#047857' : '#49d9ab')) : accent
            }
          >
            {`  ${formatTodoProgressBar(summary().percent, 16)} ${summary().percent}%`}
          </text>
        </box>
        <box
          onMouseDown={stopMouseEvent}
          onMouseUp={(event: any) => handleMouseClick(event, () => props.onClose())}
        >
          <text fg={props.muted}>{'[ Esc / Q ]'}</text>
        </box>
      </box>

      <box flexDirection="row" marginTop={1} gap={1}>
        <For each={FILTERS}>
          {(filter) => {
            const active = () => props.filter() === filter
            const count = () =>
              filter === 'all'
                ? summary().total
                : filter === 'open'
                  ? summary().inProgress + summary().pending
                  : summary().done + summary().cancelled
            return (
              <box
                paddingLeft={1}
                paddingRight={1}
                backgroundColor={active() ? selectedBg : undefined}
                onMouseDown={stopMouseEvent}
                onMouseUp={(event: any) => handleMouseClick(event, () => props.onFilter(filter))}
              >
                <text
                  fg={active() ? accent : props.muted}
                  wrapMode="none"
                  {...(active() ? { attributes: 1 } : {})}
                >
                  {`${filterLabel(filter, props.isPt)} ${count()}`}
                </text>
              </box>
            )
          }}
        </For>
      </box>

      <text fg={props.muted} marginTop={1}>
        {rule()}
      </text>

      <scrollbox
        flexDirection="column"
        minHeight={rowWindow()}
        maxHeight={rowWindow() + 2}
        marginTop={1}
      >
        <Show
          when={rows().length > 0}
          fallback={
            <text fg={props.muted}>
              {props.items().length === 0
                ? props.isPt
                  ? 'Nenhuma tarefa ainda — o agente cria a lista com todowrite.'
                  : 'No tasks yet — the agent creates the list with todowrite.'
                : props.isPt
                  ? 'Nenhuma tarefa neste filtro.'
                  : 'No tasks in this filter.'}
            </text>
          }
        >
          <Show when={win().start > 0}>
            <text fg={props.muted}>{`  ↑ ${win().start} ${props.isPt ? 'acima' : 'more'}`}</text>
          </Show>
          <For each={rows().slice(win().start, win().end)}>
            {(row, local) => {
              const idx = () => win().start + local()
              const sel = () => idx() === props.selected()
              return (
                <box
                  flexDirection="column"
                  backgroundColor={sel() ? selectedBg : undefined}
                  onMouseDown={stopMouseEvent}
                  onMouseUp={(event: any) => handleMouseClick(event, () => props.onSelect(idx()))}
                >
                  <For each={row.lines}>
                    {(line) => (
                      <text
                        fg={toneFor(row.status)}
                        wrapMode="none"
                        {...(row.status === 'in_progress' || sel() ? { attributes: 1 } : {})}
                      >
                        {`${sel() ? '▌' : ' '}${line}`}
                      </text>
                    )}
                  </For>
                </box>
              )
            }}
          </For>
          <Show when={win().end < rows().length}>
            <text fg={props.muted}>
              {`  ↓ ${rows().length - win().end} ${props.isPt ? 'abaixo' : 'more'}`}
            </text>
          </Show>
        </Show>
      </scrollbox>

      <text fg={props.muted} marginTop={1}>
        {rule()}
      </text>
      <text fg={props.muted} wrapMode="none">
        {props.isPt
          ? '↑/↓ mover · f/tab filtro · atualiza ao vivo · esc fechar'
          : '↑/↓ move · f/tab filter · live updates · esc close'}
      </text>
    </box>
  )
}

export function openTodoDialog(context: Context, readItems: () => readonly TodoItemLike[]): void {
  const isPt = resolveLanguage(tuiPrefs().layout?.language) === 'pt-BR'
  const [open, setOpen] = createSignal(false)
  const [items, setItems] = createSignal<readonly TodoItemLike[]>(readItems())
  const [filter, setFilter] = createSignal<TodoFilter>('all')
  const [selected, setSelected] = createSignal(0)
  const [panelWidth, setPanelWidth] = createSignal(PANEL_WIDTH)
  const [rowWindow, setRowWindow] = createSignal(ROW_WINDOW)
  let dismiss = () => {}

  const visibleCount = () => filterTodos(items(), filter()).length
  const applyFilter = (next: TodoFilter) => {
    setFilter(next)
    setSelected(0)
  }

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
      enabled: () => open(),
      commands: [
        {
          id: 'pantheon.todo.close',
          title: 'Close todo panel',
          bind: 'escape,q',
          run: () => {
            if (!open()) return false
            dismiss()
            return undefined
          },
        },
        {
          id: 'pantheon.todo.up',
          title: 'Previous todo',
          bind: 'up,k',
          run: () => {
            if (!open()) return false
            setSelected((cur) => Math.max(0, cur - 1))
            return undefined
          },
        },
        {
          id: 'pantheon.todo.down',
          title: 'Next todo',
          bind: 'down,j',
          run: () => {
            if (!open()) return false
            setSelected((cur) => Math.min(Math.max(0, visibleCount() - 1), cur + 1))
            return undefined
          },
        },
        {
          id: 'pantheon.todo.filter',
          title: 'Cycle todo filter',
          bind: 'f,tab',
          run: () => {
            if (!open()) return false
            applyFilter(nextTodoFilter(filter()))
            return undefined
          },
        },
      ],
    }))
    if (typeof registered === 'function') disposeLayer = registered
    else if (typeof registered?.dispose === 'function') disposeLayer = () => registered.dispose()
  } catch {
    /* keymap unavailable — host chrome handles ESC */
  }

  const close = () => {
    setOpen(false)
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

  setOpen(true)
  try {
    const theme = context.theme?.text ?? {}
    const feedback = (theme?.feedback as any) ?? {}
    const light = resolveThemeIsLight(
      tuiPrefs().theme?.mode,
      (context as any).themeMode === 'light',
    )
    context.ui.dialog.show(() => {
      // Follow the agent: re-read the transcript while the dialog is mounted.
      onMount(() => {
        const timer = setInterval(() => {
          try {
            setItems(readItems())
            setSelected((cur) => Math.min(cur, Math.max(0, visibleCount() - 1)))
          } catch {
            /* keep the last good list */
          }
        }, REFRESH_MS)
        onCleanup(() => {
          clearInterval(timer)
          cleanupLayer()
        })
      })
      return (
        <TodoDialogHost onWidth={setPanelWidth} onRowWindow={setRowWindow}>
          <TodoDialogContent
            items={items}
            filter={filter}
            selected={selected}
            isPt={isPt}
            light={light}
            panelWidth={panelWidth()}
            rowWindow={rowWindow()}
            fg={theme.base}
            muted={theme.muted}
            accent={light ? '#5b46e5' : '#a896ff'}
            accentFg={light ? '#ffffff' : '#0b1020'}
            success={light ? '#047857' : (feedback?.success?.base ?? '#49d9ab')}
            info={light ? '#1d4ed8' : feedback?.info?.base}
            selectedBg={light ? '#e4e4e7' : '#262626'}
            onSelect={(idx) => setSelected(idx)}
            onFilter={applyFilter}
            onClose={dismiss}
          />
        </TodoDialogHost>
      )
    }, close)
    context.ui.dialog.set({ size: 'large', centered: true })
  } catch {
    close()
  }
}
