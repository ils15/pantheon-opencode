/**
 * todo-state.ts — Pure helpers behind the interactive Todo panel and the
 * sidebar Todo block: real totals (not just the visible rows), a progress bar,
 * kind filter, wrapped rows and a scroll window. Zero JSX / host dependencies.
 */

export type TodoStatusLike = 'in_progress' | 'pending' | 'completed' | 'cancelled'
export interface TodoItemLike {
  readonly content: string
  readonly status: TodoStatusLike
}

export interface TodoSummary {
  readonly total: number
  readonly done: number
  readonly inProgress: number
  readonly pending: number
  readonly cancelled: number
  /** Completed share of the non-cancelled items, 0–100. */
  readonly percent: number
  readonly allDone: boolean
}

export function summarizeTodos(items: readonly TodoItemLike[]): TodoSummary {
  let done = 0
  let inProgress = 0
  let pending = 0
  let cancelled = 0
  for (const item of items) {
    if (item.status === 'completed') done += 1
    else if (item.status === 'in_progress') inProgress += 1
    else if (item.status === 'pending') pending += 1
    else cancelled += 1
  }
  const live = items.length - cancelled
  return {
    total: items.length,
    done,
    inProgress,
    pending,
    cancelled,
    percent: live > 0 ? Math.round((done / live) * 100) : 0,
    allDone: live > 0 && done === live,
  }
}

export function formatTodoProgressBar(percent: number, width = 12): string {
  const cells = Math.max(1, Math.floor(width))
  const clamped = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0
  const filled = Math.round((clamped / 100) * cells)
  return `${'▰'.repeat(filled)}${'▱'.repeat(cells - filled)}`
}

export type TodoFilter = 'all' | 'open' | 'done'

export function filterTodos<T extends TodoItemLike>(items: readonly T[], filter: TodoFilter): T[] {
  if (filter === 'open') {
    return items.filter((i) => i.status === 'in_progress' || i.status === 'pending')
  }
  if (filter === 'done') {
    return items.filter((i) => i.status === 'completed' || i.status === 'cancelled')
  }
  return [...items]
}

export function nextTodoFilter(filter: TodoFilter): TodoFilter {
  return filter === 'all' ? 'open' : filter === 'open' ? 'done' : 'all'
}

const MARKERS: Record<TodoStatusLike, string> = {
  in_progress: '▸',
  pending: '○',
  completed: '✓',
  cancelled: '✕',
}
const ORDER: readonly TodoStatusLike[] = ['in_progress', 'pending', 'completed', 'cancelled']

export interface TodoPanelRow {
  readonly status: TodoStatusLike
  /** Index into the source list (stable under re-ordering). */
  readonly index: number
  readonly lines: readonly string[]
}

function wrapWords(text: string, width: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let current = ''
  for (const raw of words) {
    let word = raw
    while ([...word].length > width) {
      if (current) {
        lines.push(current)
        current = ''
      }
      lines.push([...word].slice(0, width).join(''))
      word = [...word].slice(width).join('')
    }
    if (!current) current = word
    else if ([...current].length + 1 + [...word].length <= width) current = `${current} ${word}`
    else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines.length > 0 ? lines : ['']
}

/** Rows grouped live → open → closed, each wrapped to `width` cells with a
 *  marker on the first line and a hanging indent below. Pure. */
export function formatTodoPanelRows(items: readonly TodoItemLike[], width = 60): TodoPanelRow[] {
  const inner = Math.max(8, Math.floor(width) - 2)
  return items
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) => ORDER.indexOf(a.item.status) - ORDER.indexOf(b.item.status) || a.index - b.index,
    )
    .map(({ item, index }) => ({
      status: item.status,
      index,
      lines: wrapWords(item.content, inner).map(
        (line, i) => `${i === 0 ? MARKERS[item.status] : ' '} ${line}`,
      ),
    }))
}

/** Window of `size` rows that always contains `selected`, scrolling smoothly. */
export function todoListWindow(
  selected: number,
  total: number,
  size: number,
): { start: number; end: number } {
  const span = Math.max(1, Math.floor(size))
  const count = Math.max(0, Math.floor(total))
  if (count <= span) return { start: 0, end: count }
  const clamped = Math.min(Math.max(0, Math.floor(selected)), count - 1)
  const start = Math.min(Math.max(0, clamped - Math.floor(span / 2)), count - span)
  return { start, end: start + span }
}
