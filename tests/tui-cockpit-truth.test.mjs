import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { buildCockpitSnapshot, selectedIndex } from '../src/plugins/tui/src/cockpit-state.ts'

test('a project with no recorded steps counts zero, whatever events and subagents exist', () => {
  const snap = buildCockpitSnapshot({
    workspaceDir: '',
    children: [
      {
        id: 'ses_a',
        agent: 'apollo',
        kind: 'task',
        status: 'completed',
        cost: 0,
        startedAt: 1,
        updatedAt: 2,
        tokens: 0,
      },
    ],
    events: [{ kind: 'lsp', timestamp: 1, agent: 'x', detail: 'clean', severity: 'ok' }],
  })
  assert.deepEqual(snap.flightdeck.stepSummary, {
    done: 0,
    withReceipt: 0,
    inProgress: 0,
    pending: 0,
    blocked: 0,
    rolledBack: 0,
  })
})

test('a cockpit opened in a worktree reads the ledger kept in the main checkout', () => {
  const base = mkdtempSync(join(tmpdir(), 'pantheon-cockpit-wt-'))
  try {
    const main = join(base, 'main')
    const worktree = join(base, 'wt')
    mkdirSync(join(main, '.pantheon', 'ledger'), { recursive: true })
    const git = (...args) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
        cwd: main,
        stdio: 'pipe',
      })
    git('init', '-q')
    git('commit', '-q', '--allow-empty', '-m', 'init')
    git('worktree', 'add', '-q', worktree)
    writeFileSync(
      join(main, '.pantheon', 'ledger', 'step-ledger.json'),
      JSON.stringify({ steps: { s1: { stepKey: 's1', state: 'pending', agent: 'apollo' } } }),
    )
    const read = () => buildCockpitSnapshot({ workspaceDir: worktree, children: [] })
    assert.deepEqual(
      read().flightdeck.steps.map((step) => step.stepKey),
      ['s1'],
    )
    // A ledger left behind by an isolated run is stale: the runtime keeps writing to main.
    mkdirSync(join(worktree, '.pantheon', 'ledger'), { recursive: true })
    writeFileSync(join(worktree, '.pantheon', 'ledger', 'step-ledger.json'), '{"steps":{}}')
    assert.equal(read().flightdeck.steps.length, 1)
    // An isolated worktree must not borrow the main checkout's steps.
    process.env.PANTHEON_ISOLATE_WORKTREE_MEMORY = '1'
    try {
      assert.equal(read().flightdeck.steps.length, 0)
    } finally {
      delete process.env.PANTHEON_ISOLATE_WORKTREE_MEMORY
    }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('built TUI: the safety line claims protection only when the gate blocks', async () => {
  const { resolveGateStatus } = await import('../src/plugins/tui/dist/tui.js')
  const line = (value) => resolveGateStatus(value ? { PANTHEON_J1_RISK_SCORE: value } : {})
  assert.equal(line(), '○ Safety: off')
  assert.equal(line('warn'), line('shadow'))
  assert.doesNotMatch(line('shadow'), /✓/)
  assert.match(line('enforce'), /^✓/)
  const overridden = resolveGateStatus({ PANTHEON_J1_RISK_SCORE: 'enforce' }, false, true)
  assert.equal(overridden, '○ Safety: off', 'the settings override turns the gate off')
})

test('the selection follows its row when the list is re-sorted, and never falls off the end', () => {
  assert.equal(selectedIndex(['b', 'a'], { index: 0, key: 'a' }), 1)
  assert.equal(selectedIndex(['b'], { index: 20, key: 'gone' }), 0)
  assert.equal(selectedIndex([], { index: 3, key: 'gone' }), 0)
})

test('cockpit keeps its header, tabs and footer outside the scrolling body', () => {
  const src = readFileSync(new URL('../src/plugins/tui/src/cockpit.tsx', import.meta.url), 'utf8')
  const open = src.indexOf('<scrollbox')
  const close = src.indexOf('</scrollbox>')
  assert.ok(open > 0 && close > open)
  const tabs = src.indexOf('<For each={TABS}>')
  assert.ok(tabs > 0 && (tabs < open || tabs > close), 'tabs never scroll away')
  const footer = src.lastIndexOf('footerHint()')
  assert.ok(footer > 0 && (footer < open || footer > close), 'the key hints never scroll away')
})
