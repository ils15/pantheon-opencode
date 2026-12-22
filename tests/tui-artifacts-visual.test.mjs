import assert from 'node:assert/strict'
import test from 'node:test'
import {
  artifactCountsByKind,
  artifactListWindow,
  filterArtifactsByKind,
  formatArtifactAge,
  formatArtifactBlocks,
  formatArtifactLines,
  paginateArtifactBlocks,
} from '../src/plugins/tui/src/artifacts-state.ts'

test('formatArtifactBlocks tags every rendered line with a semantic style', () => {
  const md = [
    '# Plan Title',
    '## Phase 1',
    '### Detail',
    '',
    '- plain bullet',
    '- [ ] open task',
    '- [x] done task',
    '1. numbered',
    '',
    '> [!WARNING]',
    '> careful',
    '',
    '> [!NOTE]',
    '> fyi',
    '',
    '```ts',
    'const a = 1',
    '```',
    '',
    '---',
    '',
    '```mermaid',
    'flowchart TD',
    '  A["Start"] --> B["Gate"]',
    '```',
  ].join('\n')
  const blocks = formatArtifactBlocks(md, 60)
  const style = (text) => blocks.find((b) => b.text === text)?.style
  assert.equal(style('PLAN TITLE'), 'h1')
  assert.equal(style('Phase 1'), 'h2')
  assert.equal(style('· Detail'), 'h3')
  assert.equal(style('• plain bullet'), 'bullet')
  assert.equal(style('☐ open task'), 'task-open')
  assert.equal(style('☑ done task'), 'task-done')
  assert.equal(style('1. numbered'), 'bullet')
  assert.equal(style('[WARNING]'), 'alert-warn')
  assert.equal(style('  careful'), 'alert-warn')
  assert.equal(style('[NOTE]'), 'alert-info')
  assert.equal(style('  fyi'), 'alert-info')
  assert.equal(style('[Code: ts]'), 'code-label')
  assert.equal(style('  const a = 1'), 'code')
  assert.equal(style('[Diagram: Flowchart]'), 'diagram-label')
  assert.ok(blocks.some((b) => b.style === 'diagram' && b.text.includes('│ Start │')))
  assert.ok(blocks.some((b) => b.style === 'rule'))
  // Lines belonging to one diagram share a block id so pagination can keep them together.
  const diagramIds = new Set(
    blocks.filter((b) => b.style === 'diagram' || b.style === 'diagram-label').map((b) => b.block),
  )
  assert.equal(diagramIds.size, 1)
  // Plain-text compatibility view stays a string[] of the same text.
  assert.deepEqual(
    formatArtifactLines(md, 60),
    blocks.map((b) => b.text),
  )
})

test('markdown tables render as aligned box-drawn tables within the width budget', () => {
  const md = [
    '| Step | Agent | Status |',
    '| --- | :---: | ---: |',
    '| T1 | @brontes | done |',
    '| T2: a much longer objective cell | @aphrodite | in_progress |',
  ].join('\n')
  const blocks = formatArtifactBlocks(md, 48)
  const rows = blocks.filter((b) => b.style === 'table' || b.style === 'table-header')
  assert.ok(rows.length >= 5, 'top border, header, separator, 2 rows, bottom border')
  assert.ok(rows[0].text.startsWith('┌') && rows[0].text.endsWith('┐'))
  assert.ok(rows.at(-1).text.startsWith('└') && rows.at(-1).text.endsWith('┘'))
  const header = rows.find((b) => b.style === 'table-header')
  assert.match(header.text, /│ Step\s*│ Agent\s*│ Status\s*│/)
  for (const row of rows) assert.ok([...row.text].length <= 48, `row too wide: ${row.text}`)
  // Every row has the same visual width (aligned columns).
  const widths = new Set(rows.map((r) => [...r.text].length))
  assert.equal(widths.size, 1)
  assert.ok(
    rows.some((r) => r.text.includes('…')),
    'overflowing cell is truncated with …',
  )
  assert.equal(new Set(rows.map((r) => r.block)).size, 1)
})

test('paginateArtifactBlocks keeps a diagram or table together when it fits on one page', () => {
  const lines = [
    ...Array.from({ length: 5 }, (_, i) => ({ text: `p${i}`, style: 'body', block: 0 })),
    ...Array.from({ length: 4 }, (_, i) => ({ text: `d${i}`, style: 'diagram', block: 1 })),
    { text: 'tail', style: 'body', block: 2 },
  ]
  const pages = paginateArtifactBlocks(lines, 7)
  assert.equal(pages.length, 2)
  assert.deepEqual(
    pages[0].map((l) => l.text),
    ['p0', 'p1', 'p2', 'p3', 'p4'],
  )
  assert.deepEqual(
    pages[1].map((l) => l.text),
    ['d0', 'd1', 'd2', 'd3', 'tail'],
  )
  // A block larger than a page is split instead of looping forever.
  const huge = Array.from({ length: 10 }, (_, i) => ({ text: `h${i}`, style: 'diagram', block: 3 }))
  const split = paginateArtifactBlocks(huge, 4)
  assert.equal(split.length, 3)
  assert.ok(split.every((p) => p.length <= 4))
  assert.deepEqual(paginateArtifactBlocks([], 4), [[]])
})

test('artifact list helpers filter by kind, count kinds, age labels, and scroll window', () => {
  const entries = [
    { kind: 'plan', id: 'a' },
    { kind: 'report', id: 'b' },
    { kind: 'adr', id: 'c' },
    { kind: 'plan', id: 'd' },
  ]
  assert.equal(filterArtifactsByKind(entries, 'all').length, 4)
  assert.deepEqual(
    filterArtifactsByKind(entries, 'plan').map((e) => e.id),
    ['a', 'd'],
  )
  assert.deepEqual(artifactCountsByKind(entries), { all: 4, plan: 2, report: 1, adr: 1 })

  const now = 1_000_000_000_000
  assert.equal(formatArtifactAge(now - 10_000, now), 'now')
  assert.equal(formatArtifactAge(now - 10_000, now, true), 'agora')
  assert.equal(formatArtifactAge(now - 5 * 60_000, now), '5m')
  assert.equal(formatArtifactAge(now - 3 * 3_600_000, now), '3h')
  assert.equal(formatArtifactAge(now - 2 * 86_400_000, now), '2d')
  assert.equal(formatArtifactAge(now - 70 * 86_400_000, now), '2mo')
  assert.equal(formatArtifactAge(Number.NaN, now), '')

  // The visible window always contains the selected row.
  assert.deepEqual(artifactListWindow(0, 30, 10), { start: 0, end: 10 })
  assert.deepEqual(artifactListWindow(15, 30, 10), { start: 10, end: 20 })
  assert.deepEqual(artifactListWindow(29, 30, 10), { start: 20, end: 30 })
  assert.deepEqual(artifactListWindow(3, 4, 10), { start: 0, end: 4 })
})

test('inline markdown that the terminal cannot style is cleaned instead of leaking raw markers', () => {
  const md = [
    'Use `npm test` and *italic* or _also italic_ with ~~old~~ and **bold**.',
    'Image ![diagram](./a.png) and <https://example.com> plus <br> html.',
    'Escaped \\*star\\* and a footnote[^1] and snake_case_name stays.',
    '- item with `code` and [link](https://x.dev)',
    '| a | b |',
    '| - | - |',
    '| `x` | **y** |',
  ].join('\n')
  const text = formatArtifactLines(md, 100).join('\n')
  assert.ok(text.includes('Use npm test and italic or also italic with old and bold.'), text)
  assert.ok(
    text.includes('Image [img: diagram] and https://example.com plus html.') ||
      text.includes('Image [img: diagram] and https://example.com plus  html.'),
    text,
  )
  assert.ok(text.includes('Escaped *star* and a footnote and snake_case_name stays.'), text)
  assert.ok(text.includes('• item with code and link'), text)
  assert.ok(
    !text.includes('`') && !text.includes('~~') && !text.includes('![') && !text.includes('[^1]'),
  )
  assert.ok(text.includes('│ x '), 'table cells are cleaned too')
})

test('artifact reader opens in an extra-large dialog sized to the terminal width', async () => {
  const { artifactLineWidthForColumns } = await import('../src/plugins/tui/src/artifacts-state.ts')
  assert.equal(artifactLineWidthForColumns(undefined), 76)
  assert.equal(artifactLineWidthForColumns(80), 60)
  assert.equal(artifactLineWidthForColumns(160), 132)
  assert.equal(artifactLineWidthForColumns(400), 160)
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../src/plugins/tui/src/artifacts.tsx', import.meta.url), 'utf8')
  assert.match(src, /size: 'xlarge'/)
  assert.match(src, /<scrollbox/)

  const {
    artifactFullscreenLineWidthForColumns,
    artifactLineWrapMode,
    artifactModalLineWidthForColumns,
  } = await import('../src/plugins/tui/src/artifacts-state.ts')
  assert.equal(artifactModalLineWidthForColumns(260), 84)
  assert.equal(artifactModalLineWidthForColumns(80), 52)
  assert.equal(artifactFullscreenLineWidthForColumns(260), 132)
  assert.equal(artifactFullscreenLineWidthForColumns(80), 72)
  assert.equal(artifactLineWrapMode('body'), 'word')
  assert.equal(artifactLineWrapMode('h1'), 'word')
  assert.equal(artifactLineWrapMode('table'), 'none')
  assert.equal(artifactLineWrapMode('diagram'), 'none')
  assert.equal(artifactLineWrapMode('code'), 'none')
})

test('artifact task progress, byte size, query filter, and page indicator helpers work cleanly', async () => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const {
    filterArtifactsByQuery,
    formatArtifactBytes,
    formatPageIndicator,
    formatTaskProgress,
    scanPantheonArtifacts,
  } = await import('../src/plugins/tui/src/artifacts-state.ts')

  assert.equal(formatTaskProgress(undefined), '')
  assert.equal(formatTaskProgress({ tasksDone: 0, tasksTotal: 0 }), '')
  assert.equal(formatTaskProgress({ tasksDone: 2, tasksTotal: 5 }), '2/5')
  assert.equal(formatTaskProgress({ tasksDone: 9, tasksTotal: 4 }), '4/4')

  assert.equal(formatArtifactBytes(904), '904 B')
  assert.equal(formatArtifactBytes(4300), '4.2 KB')
  assert.equal(formatArtifactBytes(2 * 1024 * 1024), '2.0 MB')

  const list = [
    { title: 'OAuth2 Plan', relPath: '.pantheon/deepwork/oauth/PLAN.md' },
    { title: 'Security Audit', relPath: '.pantheon/reports/audit.md' },
  ]
  assert.equal(filterArtifactsByQuery(list, '').length, 2)
  assert.deepEqual(
    filterArtifactsByQuery(list, 'audit').map((e) => e.title),
    ['Security Audit'],
  )
  assert.deepEqual(
    filterArtifactsByQuery(list, 'deepwork/oauth').map((e) => e.title),
    ['OAuth2 Plan'],
  )

  assert.equal(formatPageIndicator(0, 1), '1/1')
  assert.equal(formatPageIndicator(0, 5, 5), '●──── 1/5')
  assert.equal(formatPageIndicator(2, 5, 5), '━━●── 3/5')
  assert.equal(formatPageIndicator(4, 5, 5), '━━━━● 5/5')

  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-art-tasks-'))
  try {
    mkdirSync(join(tmp, '.pantheon', 'deepwork', 'demo'), { recursive: true })
    writeFileSync(
      join(tmp, '.pantheon', 'deepwork', 'demo', 'PLAN.md'),
      [
        '# Demo Plan',
        '- [x] Done step',
        '- [X] Also done',
        '- [ ] Open step',
        '```md',
        '- [x] Fake task inside code fence',
        '- [ ] Fake open inside code fence',
        '```',
      ].join('\n'),
    )
    const scanned = scanPantheonArtifacts(tmp)
    assert.equal(scanned.length, 1)
    assert.equal(scanned[0].tasksDone, 2)
    assert.equal(scanned[0].tasksTotal, 3)
    assert.equal(formatTaskProgress(scanned[0]), '2/3')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
