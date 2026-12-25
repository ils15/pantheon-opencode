import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { renderMermaidToUnicode } from '../src/plugins/tui/src/mermaid-ascii.ts'
import { cellWidth } from '../src/plugins/tui/src/sidebar-width.ts'

const SRC = join(import.meta.dirname, '..', 'src', 'plugins', 'tui', 'src')
const read = (name) => readFileSync(join(SRC, name), 'utf8')

test('mermaid-ascii aligns CJK and emoji labels by terminal cellWidth', () => {
  const result = renderMermaidToUnicode(['flowchart TD', '  A[日本語] --> B[🚀 Launch]'], 40)
  assert.equal(result.header, '[Diagram: Flowchart]')
  assert.ok(result.lines.length >= 6)
  // Top, middle, and bottom lines of each box must have identical cell width.
  assert.equal(cellWidth(result.lines[0]), cellWidth(result.lines[1]))
  assert.equal(cellWidth(result.lines[1]), cellWidth(result.lines[2]))
})

test('mermaid-ascii renders sequenceDiagram self-messages cleanly without backwards arrow', () => {
  const result = renderMermaidToUnicode(
    [
      'sequenceDiagram',
      '  participant A as Alpha',
      '  participant B as Beta',
      '  A->>A: self check',
    ],
    60,
  )
  assert.equal(result.header, '[Diagram: Sequence]')
  const joined = result.lines.join('\n')
  assert.ok(joined.includes('↻ self check'), `expected self-message marker in:\n${joined}`)
  assert.ok(!joined.includes('◄┤'), 'self-message must not render backwards arrow')
})

test('mermaid-ascii fallback clamps lines to maxWidth', () => {
  const longLine = `  ${'x'.repeat(120)}`
  const result = renderMermaidToUnicode(['pie', longLine], 30)
  assert.equal(result.header, '[Mermaid Diagram]')
  for (const line of result.lines) {
    assert.ok(cellWidth(line) <= 30, `fallback line exceeded maxWidth: ${cellWidth(line)}`)
  }
})

test('artifacts.tsx and todo.tsx clear backgroundColor explicitly instead of conditional spread', () => {
  const artifacts = read('artifacts.tsx')
  assert.ok(
    !artifacts.includes('{...(active()\n                      ? { backgroundColor:'),
    'artifacts.tsx filter chip must not use conditional backgroundColor spread',
  )
  assert.ok(
    !artifacts.includes('{...(isSelected()\n                        ? { backgroundColor:'),
    'artifacts.tsx row must not use conditional backgroundColor spread',
  )
  assert.ok(artifacts.includes('backgroundColor={active() ?'))
  assert.match(artifacts, /backgroundColor=\{\s*isSelected\(\)\s*\?/)
  assert.ok(artifacts.includes('clipToCellWidth(entry().title, titleLimit)'))
  assert.ok(artifacts.includes('resolveThemeIsLight('))
  assert.ok(artifacts.includes('cleanupLayer()'))

  const todo = read('todo.tsx')
  assert.ok(!todo.includes('{...(active() ? { backgroundColor: selectedBg } : {})}'))
  assert.ok(!todo.includes('{...(sel() ? { backgroundColor: selectedBg } : {})}'))
  assert.ok(todo.includes('backgroundColor={active() ? selectedBg : undefined}'))
  assert.ok(todo.includes('backgroundColor={sel() ? selectedBg : undefined}'))
  assert.ok(todo.includes('<scrollbox'))
  assert.ok(todo.includes('resolveThemeIsLight('))
  assert.ok(todo.includes('cleanupLayer()'))
})

test('whats-new.tsx supports light theme, dynamic width, localized badge, and keymap cleanup', () => {
  const whatsNew = read('whats-new.tsx')
  assert.ok(whatsNew.includes('useTerminalDimensions'))
  assert.ok(whatsNew.includes('whatsNewWidthForColumns'))
  assert.ok(whatsNew.includes("isPt() ? 'NOVIDADES' : \"WHAT'S NEW\""))
  assert.ok(whatsNew.includes('resolveThemeIsLight('))
  assert.ok(whatsNew.includes('cleanupLayer()'))
  assert.ok(!whatsNew.includes('Deliberately V2-only:'))
})

test('index.tsx propagates parentID, clamps sidebar lines, handles NO_COLOR/ASCII, 50-col HomeStatus, and PT-BR/EN PromptFooter', () => {
  const index = read('index.tsx')
  // parentID propagation
  assert.ok(index.includes('...(entry.parentID ? { parentID: entry.parentID } : {}),'))
  // sidebar single-line clamping
  assert.ok(index.includes('export function formatSidebarUpdateBadge('))
  assert.ok(index.includes('export function formatSidebarActivePlan('))
  // NO_COLOR / ASCII fallback (#605)
  assert.ok(index.includes('export function isNoColorEnv('))
  assert.ok(index.includes('export function formatStatusGlyph('))
  // 50-col HomeStatus
  assert.ok(index.includes('export function formatHomeCommandHints('))
  assert.ok(index.includes('/cockpit · /artifacts · /todo · /settings'))
  // PromptFooter PT-BR / EN localization
  assert.ok(index.includes('export function formatPromptFooterText('))
  assert.ok(index.includes("'ativos'"))
  assert.ok(index.includes("'active'"))
  // tui.theme.mode
  assert.ok(index.includes('resolveThemeIsLight('))
})
