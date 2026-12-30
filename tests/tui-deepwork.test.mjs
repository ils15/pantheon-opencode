import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  DEEPWORK_JOURNAL_TAIL_BYTES,
  DEEPWORK_MAX_PLANS,
  DEEPWORK_MAX_TASKS_PER_PLAN,
  listDeepworkPlans,
  readDeepworkJournal,
} from '../src/plugins/tui/src/deepwork-state.ts'

function writePlanDir(workspaceDir, slug, plan, journalEvents) {
  const planDir = join(workspaceDir, '.pantheon', 'deepwork', slug)
  mkdirSync(planDir, { recursive: true })
  if (plan !== null) {
    writeFileSync(
      join(planDir, 'plan.json'),
      typeof plan === 'string' ? plan : `${JSON.stringify(plan, null, 2)}\n`,
    )
  }
  if (journalEvents !== null) {
    const lines = journalEvents.map((ev) => (typeof ev === 'string' ? ev : JSON.stringify(ev)))
    writeFileSync(join(planDir, 'journal.ndjson'), `${lines.join('\n')}\n`)
  }
  return planDir
}

function validPlan(slug, overrides = {}) {
  return {
    plan_id: slug,
    title: 'Auth OAuth Plan',
    intent: 'Ship OAuth with PKCE',
    done_when: ['tests pass', 'docs updated'],
    decisions_needed: [
      { id: 'D01', question: 'PKCE or implicit?', options: ['pkce'], status: 'pending' },
      {
        id: 'D02',
        question: 'Storage backend?',
        options: ['memory'],
        chosen: 'memory',
        status: 'resolved',
      },
    ],
    risks: [],
    out_of_scope: [],
    tasks: [
      { id: 'T01', title: 'Design token flow', state: 'done', agent: 'athena', phase: 1 },
      { id: 'T02', title: 'Implement handler', state: 'in_progress', agent: 'brontes', phase: 1 },
      { id: 'T03', title: 'Add rate limit', state: 'blocked', agent: 'brontes', phase: 2 },
    ],
    metadata: {
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-02T00:00:00.000Z',
      version: 3,
    },
    ...overrides,
  }
}

const JOURNAL = [
  {
    type: 'plan_created',
    timestamp: '2026-01-01T00:00:00.000Z',
    payload: {},
  },
  {
    type: 'task_started',
    timestamp: '2026-01-02T00:00:00.000Z',
    payload: { taskId: 'T02' },
  },
  {
    type: 'task_finished',
    timestamp: '2026-01-03T00:00:00.000Z',
    payload: { taskId: 'T01' },
  },
]

test('listDeepworkPlans reads a valid plan.json + journal.ndjson (progress, decisions, done_when, updatedAt from journal tail)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-deepwork-'))
  try {
    const planDir = writePlanDir(dir, 'auth-oauth', validPlan('auth-oauth'), JOURNAL)

    const load = listDeepworkPlans(dir)
    assert.equal(load.state, 'ok')
    assert.equal(load.totalPlans, 1)
    assert.equal(load.overflowCount, 0)
    assert.equal(load.corruptCount, 0)
    assert.equal(load.plans.length, 1)

    const plan = load.plans[0]
    assert.equal(plan.slug, 'auth-oauth')
    assert.equal(plan.title, 'Auth OAuth Plan')
    assert.equal(plan.state, 'ok')
    assert.deepEqual(
      plan.tasks.map((t) => `${t.id}:${t.state}`),
      ['T01:done', 'T02:in_progress', 'T03:blocked'],
    )
    assert.equal(plan.tasksDone, 1)
    assert.equal(plan.tasksTotal, 3)
    assert.equal(plan.tasksTruncated, false)
    assert.equal(plan.tasksBlocked, 1)
    assert.equal(plan.pendingDecisionCount, 1)
    assert.equal(plan.decisionsTotal, 2)
    assert.deepEqual(
      plan.pendingDecisions.map((d) => `${d.id}:${d.question}`),
      ['D01:PKCE or implicit?'],
    )
    assert.equal(plan.doneWhenCount, 2)
    assert.deepEqual(plan.doneWhen, ['tests pass', 'docs updated'])
    // updatedAt comes from the journal tail, not metadata.updated_at.
    assert.equal(plan.updatedAt, '2026-01-03T00:00:00.000Z')
    assert.equal(plan.journalTail.length, 3)
    assert.deepEqual(
      plan.journalTail.map((ev) => ev.type),
      ['plan_created', 'task_started', 'task_finished'],
    )

    const journal = readDeepworkJournal(planDir, 2)
    assert.equal(journal.state, 'ok')
    assert.deepEqual(
      journal.events.map((ev) => `${ev.type}@${ev.timestamp}:${ev.taskId ?? ''}`),
      ['task_started@2026-01-02T00:00:00.000Z:T02', 'task_finished@2026-01-03T00:00:00.000Z:T01'],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('missing deepwork dir is empty (not corrupt); missing plan.json in a slug dir is an empty plan entry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-deepwork-empty-'))
  try {
    const missing = listDeepworkPlans(dir)
    assert.equal(missing.state, 'empty')
    assert.deepEqual(missing.plans, [])
    assert.equal(missing.totalPlans, 0)

    const missingJournal = readDeepworkJournal(join(dir, '.pantheon', 'deepwork', 'nope'))
    assert.equal(missingJournal.state, 'empty')
    assert.deepEqual(missingJournal.events, [])

    // Slug dir without plan.json (e.g. PLAN.md-only legacy dir): empty entry.
    writePlanDir(dir, 'legacy-only', null, JOURNAL)
    const load = listDeepworkPlans(dir)
    assert.equal(load.state, 'empty')
    assert.equal(load.plans.length, 1)
    assert.equal(load.plans[0].slug, 'legacy-only')
    assert.equal(load.plans[0].state, 'empty')
    assert.equal(load.plans[0].tasksTotal, 0)
    // Journal still readable for the empty plan (updatedAt from its tail).
    assert.equal(load.plans[0].updatedAt, '2026-01-03T00:00:00.000Z')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('corrupt plan.json surfaces as corrupt state (never empty, never thrown), journal tail still readable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-deepwork-corrupt-'))
  try {
    writePlanDir(dir, 'broken', '{ this is not json', JOURNAL)
    writePlanDir(dir, 'good', validPlan('good'), JOURNAL)

    const load = listDeepworkPlans(dir)
    assert.equal(load.state, 'corrupt')
    assert.equal(load.corruptCount, 1)
    assert.equal(load.totalPlans, 2)

    const broken = load.plans.find((p) => p.slug === 'broken')
    assert.ok(broken)
    assert.equal(broken.state, 'corrupt')
    assert.deepEqual(broken.tasks, [])
    assert.equal(typeof broken.error, 'string')
    assert.ok(broken.error.length > 0)
    assert.equal(broken.updatedAt, '2026-01-03T00:00:00.000Z')
    assert.equal(broken.journalTail.length, 3)

    const good = load.plans.find((p) => p.slug === 'good')
    assert.equal(good?.state, 'ok')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('caps: at most 20 plans listed with overflow reported; at most 50 tasks kept per plan', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-deepwork-caps-'))
  try {
    for (let i = 0; i < DEEPWORK_MAX_PLANS + 3; i += 1) {
      const slug = `plan-${String(i).padStart(2, '0')}`
      writePlanDir(dir, slug, validPlan(slug, { title: `Plan ${i}` }), [])
    }
    const manyTasks = Array.from({ length: DEEPWORK_MAX_TASKS_PER_PLAN + 10 }, (_, i) => ({
      id: `T${String(i + 1).padStart(2, '0')}`,
      title: `Task ${i + 1}`,
      state: i === 0 ? 'done' : 'pending',
    }))
    writePlanDir(dir, 'big', validPlan('big', { tasks: manyTasks }), [])

    const load = listDeepworkPlans(dir)
    assert.equal(load.totalPlans, DEEPWORK_MAX_PLANS + 4)
    assert.equal(load.plans.length, DEEPWORK_MAX_PLANS)
    assert.equal(load.overflowCount, 4)

    // 'big' sorts first on the updated_at tie (slug asc), so its task cap
    // is pinned from the same capped listing.
    const big = load.plans.find((p) => p.slug === 'big')
    assert.ok(big)
    assert.equal(big.tasks.length, DEEPWORK_MAX_TASKS_PER_PLAN)
    assert.equal(big.tasksTotal, DEEPWORK_MAX_TASKS_PER_PLAN + 10)
    assert.equal(big.tasksTruncated, true)
    assert.equal(big.tasksDone, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readDeepworkJournal bounds the tail at 50 lines and reads only the last 256KB of large files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-deepwork-tail-'))
  try {
    // 80 small events: asking for 500 still scans at most 50 lines.
    const small = Array.from({ length: 80 }, (_, i) => ({
      type: 'task_state_changed',
      timestamp: new Date(Date.UTC(2026, 0, 1, 0, i, 0)).toISOString(),
      payload: { taskId: `T${String(i + 1).padStart(2, '0')}` },
    }))
    const smallDir = writePlanDir(dir, 'small', validPlan('small'), small)
    const smallLoad = readDeepworkJournal(smallDir, 500)
    assert.equal(smallLoad.events.length, 50)
    assert.equal(smallLoad.scannedLines, 50)
    assert.equal(smallLoad.events[0].taskId, 'T31')
    assert.equal(smallLoad.events[49].taskId, 'T80')
    assert.equal(smallLoad.corruptLines, 0)

    // Large file (>256KB of padding): bounded tail read returns the last
    // 50 complete events with no partial-line corruption counted.
    const big = Array.from({ length: 200 }, (_, i) => ({
      type: 'task_state_changed',
      timestamp: new Date(Date.UTC(2026, 0, 1, 0, i, 0)).toISOString(),
      payload: { taskId: `T${String(i + 1).padStart(3, '0')}`, pad: 'x'.repeat(2000) },
    }))
    const bigDir = writePlanDir(dir, 'bigjournal', validPlan('bigjournal'), big)
    const bigLoad = readDeepworkJournal(bigDir, 50)
    assert.ok(bigLoad.events.length <= 50)
    assert.equal(bigLoad.events.length, 50)
    assert.equal(bigLoad.events[0].taskId, 'T151')
    assert.equal(bigLoad.events[49].taskId, 'T200')
    assert.equal(bigLoad.corruptLines, 0)
    assert.ok(DEEPWORK_JOURNAL_TAIL_BYTES === 256 * 1024)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('malformed journal lines are skipped and counted, valid events survive', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-deepwork-journal-'))
  try {
    const planDir = writePlanDir(dir, 'auth', validPlan('auth'), [
      JOURNAL[0],
      '{bad json line',
      '42',
      JOURNAL[1],
      { payload: { taskId: 'T99' } },
      JOURNAL[2],
    ])
    const load = readDeepworkJournal(planDir, 50)
    assert.equal(load.state, 'ok')
    assert.equal(load.events.length, 3)
    assert.equal(load.corruptLines, 3)
    assert.equal(load.scannedLines, 6)
    assert.equal(load.events[2].taskId, 'T01')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('workspace literally named deepwork resolves to its .pantheon/deepwork plans, not its own src/tests dirs', () => {
  const base = mkdtempSync(join(tmpdir(), 'pantheon-deepwork-named-'))
  try {
    const workspace = join(base, 'deepwork')
    mkdirSync(join(workspace, 'src'), { recursive: true })
    mkdirSync(join(workspace, 'tests'), { recursive: true })
    writePlanDir(workspace, 'real-plan', validPlan('real-plan'), JOURNAL)

    const load = listDeepworkPlans(workspace)
    assert.equal(load.state, 'ok')
    assert.equal(load.totalPlans, 1)
    assert.deepEqual(
      load.plans.map((p) => p.slug),
      ['real-plan'],
    )
    assert.equal(load.plans[0].state, 'ok')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('linked worktree reads shared Deepwork state by default and local state only when isolation is enabled', () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-deepwork-worktree-'))
  const main = join(parent, 'repo')
  const worktree = join(parent, 'worktree')
  const previousIsolation = process.env.PANTHEON_ISOLATE_WORKTREE_MEMORY
  try {
    mkdirSync(main, { recursive: true })
    execFileSync('git', ['init', '-q', main])
    execFileSync('git', ['config', 'user.email', 'test@pantheon.dev'], { cwd: main })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: main })
    writeFileSync(join(main, 'README.md'), '# test\n')
    execFileSync('git', ['add', 'README.md'], { cwd: main })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: main })
    execFileSync('git', ['worktree', 'add', '--detach', worktree], { cwd: main })
    writePlanDir(main, 'shared-plan', validPlan('shared-plan'), JOURNAL)
    writePlanDir(worktree, 'stale-local-plan', validPlan('stale-local-plan'), JOURNAL)

    delete process.env.PANTHEON_ISOLATE_WORKTREE_MEMORY
    assert.deepEqual(
      listDeepworkPlans(worktree).plans.map((plan) => plan.slug),
      ['shared-plan'],
    )

    process.env.PANTHEON_ISOLATE_WORKTREE_MEMORY = '1'
    assert.deepEqual(
      listDeepworkPlans(worktree).plans.map((plan) => plan.slug),
      ['stale-local-plan'],
    )
  } finally {
    if (previousIsolation === undefined) delete process.env.PANTHEON_ISOLATE_WORKTREE_MEMORY
    else process.env.PANTHEON_ISOLATE_WORKTREE_MEMORY = previousIsolation
    rmSync(parent, { recursive: true, force: true })
  }
})
