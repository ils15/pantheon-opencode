import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  filterTodos,
  formatTodoPanelRows,
  formatTodoProgressBar,
  nextTodoFilter,
  summarizeTodos,
  todoListWindow,
} from '../src/plugins/tui/src/todo-state.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

const items = [
  { content: 'Write failing test', status: 'completed' },
  {
    content: 'Implement the passkey registration endpoint with attestation verification',
    status: 'in_progress',
  },
  { content: 'Add UI', status: 'pending' },
  { content: 'Drop legacy flow', status: 'cancelled' },
  { content: 'Docs', status: 'pending' },
]

test('summarizeTodos counts every item and ignores cancelled in the percentage', () => {
  const s = summarizeTodos(items)
  assert.deepEqual(
    { total: s.total, done: s.done, active: s.inProgress, open: s.pending, cancelled: s.cancelled },
    { total: 5, done: 1, active: 1, open: 2, cancelled: 1 },
  )
  assert.equal(s.percent, 25) // 1 of the 4 non-cancelled items
  assert.equal(s.allDone, false)
  assert.equal(summarizeTodos([]).percent, 0)
  assert.equal(summarizeTodos([{ content: 'x', status: 'completed' }]).allDone, true)
  assert.equal(summarizeTodos([{ content: 'x', status: 'cancelled' }]).allDone, false)
})

test('formatTodoProgressBar is fixed width and monotonic', () => {
  assert.equal(formatTodoProgressBar(0, 10), '▱▱▱▱▱▱▱▱▱▱')
  assert.equal(formatTodoProgressBar(50, 10), '▰▰▰▰▰▱▱▱▱▱')
  assert.equal(formatTodoProgressBar(100, 10), '▰▰▰▰▰▰▰▰▰▰')
  assert.equal([...formatTodoProgressBar(33, 12)].length, 12)
  assert.equal(formatTodoProgressBar(Number.NaN, 4), '▱▱▱▱')
  assert.equal(formatTodoProgressBar(250, 4), '▰▰▰▰')
})

test('filterTodos and nextTodoFilter cycle all → open → done', () => {
  assert.equal(filterTodos(items, 'all').length, 5)
  assert.deepEqual(
    filterTodos(items, 'open').map((i) => i.content),
    ['Implement the passkey registration endpoint with attestation verification', 'Add UI', 'Docs'],
  )
  assert.deepEqual(
    filterTodos(items, 'done').map((i) => i.status),
    ['completed', 'cancelled'],
  )
  assert.equal(nextTodoFilter('all'), 'open')
  assert.equal(nextTodoFilter('open'), 'done')
  assert.equal(nextTodoFilter('done'), 'all')
})

test('formatTodoPanelRows wraps long items instead of truncating and orders by status', () => {
  const rows = formatTodoPanelRows(items, 40)
  const first = rows[0]
  assert.equal(first.status, 'in_progress')
  assert.ok(first.lines.length >= 2, 'long content wraps')
  assert.ok(first.lines[0].startsWith('▸ '))
  assert.ok(first.lines.slice(1).every((l) => l.startsWith('  ')))
  assert.ok(first.lines.every((l) => [...l].length <= 40))
  assert.equal(
    first.lines
      .map((l) => l.trim())
      .join(' ')
      .replace('▸ ', ''),
    'Implement the passkey registration endpoint with attestation verification',
  )
  assert.deepEqual(
    rows.map((r) => r.status),
    ['in_progress', 'pending', 'pending', 'completed', 'cancelled'],
  )
  // Index points back into the source list so selection survives re-ordering.
  assert.equal(rows[0].index, 1)
  assert.equal(rows.at(-1).index, 3)
})

test('todoListWindow keeps the selected row visible', () => {
  assert.deepEqual(todoListWindow(0, 20, 8), { start: 0, end: 8 })
  assert.deepEqual(todoListWindow(10, 20, 8), { start: 6, end: 14 })
  assert.deepEqual(todoListWindow(19, 20, 8), { start: 12, end: 20 })
  assert.deepEqual(todoListWindow(2, 3, 8), { start: 0, end: 3 })
})

test('sidebar Todo block reports the real total and opens the interactive panel', () => {
  const idx = readFileSync(join(root, 'src/plugins/tui/src/index.tsx'), 'utf8')
  assert.match(idx, /summarizeTodos\(model\.todoAll\(\)\)/)
  assert.match(idx, /openTodoDialog/)
  assert.match(idx, /id: 'pantheon\.todo\.open'/)
  assert.match(idx, /name: 'pantheon-todo'/)
  const dlg = readFileSync(join(root, 'src/plugins/tui/src/todo.tsx'), 'utf8')
  assert.match(dlg, /pantheon\.todo\.filter/)
  assert.match(dlg, /setInterval/)
})

test('latestTodoItems reads the todowrite list from the host shape seen in a real session (execute → content/metadata)', async () => {
  const { pathToFileURL } = await import('node:url')
  const { latestTodoItems } = await import(
    pathToFileURL(join(root, 'src/plugins/tui/dist/tui.js')).href
  )
  const list = [
    { id: 'p1', content: 'Audit auth flow', status: 'completed', priority: 'high' },
    {
      id: 'p2',
      content: 'Implement registration endpoint',
      status: 'in_progress',
      priority: 'high',
    },
    { id: 'p3', content: 'Build UI', status: 'pending', priority: 'medium' },
  ]
  // Code with unquoted keys AND a trailing comma — not parseable as JSON.
  const code = `return await tools.todowrite({ todos: [\n  { id: "p1", content: "Audit auth flow", status: "completed" },\n  { id: "p3", content: "Build UI", status: "pending" },\n]});`
  const part = (state) => ({
    type: 'tool',
    name: 'execute',
    state: { status: 'completed', input: { code }, ...state },
  })
  const msg = (state) => [{ type: 'assistant', content: [part(state)] }]

  const viaContent = latestTodoItems(
    msg({ content: [{ type: 'text', text: JSON.stringify({ todos: list }) }] }),
  )
  assert.deepEqual(
    viaContent?.map((i) => i.status),
    ['completed', 'in_progress', 'pending'],
  )

  const viaMetadata = latestTodoItems(
    msg({
      metadata: { toolCalls: [{ tool: 'todowrite', status: 'completed', input: { todos: list } }] },
    }),
  )
  assert.equal(viaMetadata?.length, 3)

  // Fallback: the code alone, tolerating the trailing comma.
  const viaCode = latestTodoItems(msg({}))
  assert.deepEqual(
    viaCode?.map((i) => i.content),
    ['Audit auth flow', 'Build UI'],
  )
})

test('selection backgrounds follow the theme mode so the light theme stays legible', () => {
  for (const file of ['artifacts.tsx', 'todo.tsx']) {
    const src = readFileSync(join(root, 'src/plugins/tui/src', file), 'utf8')
    assert.match(src, /(themeMode === 'light'|light) \? '#e4e4e7' : '#262626'/, file)
    // The only fixed dark fill left is the fallback or a white-text button.
    assert.doesNotMatch(src, /\{ backgroundColor: '#262626' \}/, file)
  }
})

test('light theme swaps the pastel greens/blues for AA-contrast ones (artifacts, todo, cockpit)', () => {
  for (const file of ['artifacts.tsx', 'todo.tsx', 'cockpit.tsx']) {
    const src = readFileSync(join(root, 'src/plugins/tui/src', file), 'utf8')
    assert.match(src, /#047857/, `${file} light success`)
    assert.match(src, /#5b46e5/, `${file} light olympus accent`)
  }
  const cockpit = readFileSync(join(root, 'src/plugins/tui/src/cockpit.tsx'), 'utf8')
  assert.match(cockpit, /swarmStatusColor\(row\.status, isLight\(\)\)/)
})
