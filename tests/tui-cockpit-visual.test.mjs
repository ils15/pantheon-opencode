import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  buildCockpitSnapshot,
  formatTimelineAxis,
  formatWorkerActivity,
} from '../src/plugins/tui/src/cockpit-state.ts'
import { cockpitSource, guiViewSource } from './helpers/tui-source.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const NOW = 1_800_000_000_000

function child(overrides) {
  return {
    id: 'ses_a',
    agent: 'brontes',
    kind: 'task',
    status: 'completed',
    cost: 0.01,
    startedAt: NOW - 60_000,
    updatedAt: NOW - 30_000,
    tokens: 1_000,
    ...overrides,
  }
}

test('team rows carry the task description and live activity of each subagent', () => {
  const snap = buildCockpitSnapshot({
    workspaceDir: '',
    now: NOW,
    children: [
      child({
        id: 'ses_run',
        status: 'running',
        description: 'Implement passkey API',
        activity: { verb: 'editing', tool: 'edit', files: ['auth.ts', 'api.ts'] },
        startedAt: NOW - 20_000,
        updatedAt: NOW - 15_000,
      }),
      child({ id: 'ses_done', description: 'Review diff' }),
    ],
  })
  const run = snap.team.rows.find((r) => r.id === 'ses_run')
  assert.equal(run.description, 'Implement passkey API')
  assert.equal(run.activityLine, 'editing · auth.ts, api.ts')
  // A running child is measured up to `now`, not to its last update.
  assert.equal(run.durationSec, 20)
  const done = snap.team.rows.find((r) => r.id === 'ses_done')
  assert.equal(done.activityLine, '')
  assert.equal(done.durationSec, 30)
})

test('formatWorkerActivity and formatTimelineAxis render compact, width-stable strings', () => {
  assert.equal(formatWorkerActivity(undefined), '')
  assert.equal(formatWorkerActivity({ tool: 'bash' }), 'bash')
  assert.equal(
    formatWorkerActivity({ verb: 'reading', files: ['a.ts', 'b.ts', 'c.ts'] }),
    'reading · a.ts, b.ts +1',
  )
  const axis = formatTimelineAxis(204.8, 24)
  assert.equal([...axis].length, 24)
  assert.ok(axis.startsWith('0s'))
  assert.ok(axis.endsWith('3m25s'))
  assert.equal([...formatTimelineAxis(8, 24)].length, 24)
  assert.ok(formatTimelineAxis(8, 24).endsWith('8s'))
})

test('subagents waiting on permission or a question surface as decisions in the attention queue', () => {
  const snap = buildCockpitSnapshot({
    workspaceDir: '',
    now: NOW,
    children: [
      child({
        id: 'ses_perm',
        status: 'running',
        attention: 'permission',
        description: 'Run migrations',
      }),
      child({ id: 'ses_q', status: 'running', agent: 'athena', attention: 'question' }),
      child({ id: 'ses_err', status: 'running', agent: 'apollo', attention: 'error' }),
    ],
  })
  const cats = snap.attention.map((a) => `${a.category}:${a.agent}`)
  assert.ok(cats.includes('decision:brontes'))
  assert.ok(cats.includes('decision:athena'))
  assert.ok(cats.includes('failure:apollo'))
  const perm = snap.attention.find((a) => a.agent === 'brontes')
  assert.match(perm.detail, /Run migrations/)
  assert.equal(snap.team.waitingCount, 2)
})

test('overview never fabricates velocity and lists recent artifacts with counts', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-cockpit-vis-'))
  try {
    mkdirSync(join(tmp, '.pantheon', 'deepwork', 'passkey'), { recursive: true })
    mkdirSync(join(tmp, '.pantheon', 'reports'), { recursive: true })
    const plan = join(tmp, '.pantheon', 'deepwork', 'passkey', 'PLAN.md')
    const report = join(tmp, '.pantheon', 'reports', 'audit.md')
    writeFileSync(plan, '# Passkey Plan\n')
    writeFileSync(report, '# Audit Report\n')
    utimesSync(plan, new Date(NOW - 7_200_000), new Date(NOW - 7_200_000))
    utimesSync(report, new Date(NOW - 60_000 * 5), new Date(NOW - 60_000 * 5))

    const empty = buildCockpitSnapshot({ workspaceDir: tmp, now: NOW, children: [] })
    assert.equal(empty.overview.velocityBars, '')
    assert.deepEqual(empty.overview.artifactCounts, { all: 2, plan: 1, report: 1, adr: 0 })
    assert.deepEqual(
      empty.overview.recentArtifacts.map((a) => `${a.kind}:${a.title}:${a.age}`),
      ['report:Audit Report:5m', 'plan:Passkey Plan:2h'],
    )
    const surface = empty.overview.surfaces.find((s) => s.label.startsWith('Documents'))
    assert.equal(surface.status, '1 plan · 1 report · 0 ADR')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('cockpit.tsx renders descriptions, activity, axis, recent artifacts and the artifacts shortcut', () => {
  const src = cockpitSource()
  assert.match(src, /row\.description/)
  assert.match(src, /activityText\(/)
  assert.match(src, /timelineSpan\(/)
  assert.match(src, /overview\.recentArtifacts/)
  assert.match(src, /id: 'pantheon\.cockpit\.artifacts'/)
  // The V1 accessors removed in OpenCode 2.x must no longer feed the cockpit.
  assert.doesNotMatch(src, /session\?\.messages\?\.\(/)
  assert.doesNotMatch(src, /session\?\.info\?\.\(/)
  const indexSrc = readFileSync(join(root, 'src/plugins/tui/src/index.tsx'), 'utf8')
  assert.match(indexSrc, /setupPantheonCockpit\(context, \(\) => resolveSidebarCwd\(context\), \{/)
  assert.match(indexSrc, /export function collectCockpitChildren/)
})

test('Psychoscript cockpit exposes Flightdeck and Artifacts tabs backed by confined Workspace reads', () => {
  const view = readFileSync(join(root, 'src/plugins/tui/gui/view.js'), 'utf8')
  const init = readFileSync(join(root, 'src/plugins/tui/gui/init.js'), 'utf8')
  assert.match(view, /'flightdeck'/)
  assert.match(view, /'artifacts'/)
  assert.match(init, /Workspace\.ListDirAsync/)
  assert.match(init, /Workspace\.ReadFileAsync/)
  assert.match(init, /\.pantheon\/deepwork/)
  assert.match(init, /\.pantheon\/reports/)
  assert.match(init, /docs\/adr/)
  // The old count read a directory Pantheon never writes plans to.
  assert.doesNotMatch(init, /'\.pantheon', 'plans'/)
  assert.doesNotMatch(init, /node:fs/)
  assert.match(view, /ui\.markdown/)
})

test('sidebar has no dead text: every row action is wired and used', () => {
  const idx = readFileSync(join(root, 'src/plugins/tui/src/index.tsx'), 'utf8')
  const view = readFileSync(join(root, 'src/plugins/tui/src/sidebar-view.tsx'), 'utf8')
  // Every action the view asks for is wired, and every wired action is used by a row.
  const wanted = [...view.matchAll(/props\.actions\.(\w+)/g)].map((m) => m[1])
  const block = idx.slice(idx.indexOf('actions={{'), idx.indexOf('/** Panel actions that only'))
  const wired = [...block.matchAll(/^ {8}(\w+):/gm)].map((m) => m[1])
  assert.deepEqual([...new Set(wanted)].sort(), [...wired].sort())
  assert.match(block, /history: \(\) => openDispatchPanel\(context\)/)
  assert.match(block, /tasks: \(\) => openTodoPanel\(context\)/)
})

test('the team timeline is windowed to the last 30 minutes so old runs cannot squeeze live ones', () => {
  const old = child({
    id: 'old',
    startedAt: NOW - 5 * 86_400_000,
    updatedAt: NOW - 5 * 86_400_000 + 60_000,
  })
  const live = child({
    id: 'live',
    status: 'running',
    startedAt: NOW - 20_000,
    updatedAt: NOW - 2_000,
  })
  const snap = buildCockpitSnapshot({
    workspaceDir: '',
    now: NOW,
    ascii: false,
    children: [old, live],
  })
  const liveRow = snap.team.rows.find((r) => r.id === 'live')
  const oldRow = snap.team.rows.find((r) => r.id === 'old')
  // The live run owns visible cells at the right edge, the old one is clamped left.
  assert.ok((liveRow.ganttBar.match(/█/g) ?? []).length >= 1)
  assert.ok(liveRow.ganttBar.endsWith('█'))
  assert.ok(oldRow.ganttBar.startsWith('█'))
  assert.equal(snap.team.timelineAxis.startsWith('-30m'), true)
  assert.equal(snap.team.timelineAxis.endsWith('now'), true)
  assert.equal([...snap.team.timelineAxis].length, 24)
  // Short histories keep the plain 0s axis.
  const flat = buildCockpitSnapshot({ workspaceDir: '', now: NOW, children: [live] })
  assert.ok(flat.team.timelineAxis.startsWith('0s'))
})

test('Psychoscript cockpit uses host semantic tokens and service signals instead of DOM theme detection', () => {
  const view = guiViewSource()
  const init = readFileSync(join(root, 'src/plugins/tui/gui/init.js'), 'utf8')
  for (const token of ['bg-base', 'surface-1', 'text-weak', 'border-weak', 'status-danger']) {
    assert.ok(view.includes(token), `missing semantic token: ${token}`)
  }
  assert.doesNotMatch(view, /guiIsLight|guiAccents|backgroundColor|#[0-9a-fA-F]{6}/)
  assert.match(init, /service\(ctx, 'Theme'\)/)
  assert.match(init, /service\(ctx, 'App'\)/)
  assert.match(init, /Theme\?\.Changed/)
  assert.match(init, /App\?\.LocaleChanged/)
})
