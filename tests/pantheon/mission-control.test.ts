import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { claimWorker, listActiveWorkers } from '../../src/pantheon/active-workers.ts'
import { createBoardTool, readBoardMessages } from '../../src/pantheon/board-messages.ts'
import { buildHeadlessSnapshot } from '../../src/pantheon/cockpit-http.ts'
import { createGuiRpcHandlers } from '../../src/pantheon/gui-rpc-bridge.ts'
import { recoverInterruptedSteps, wireMissionControl } from '../../src/pantheon/mission-control.ts'
import {
  createStepLedgerTool,
  readStepLedger,
  type StepState,
  updateStepLedger,
} from '../../src/pantheon/step-ledger.ts'
import type { SubSessionDomainLike } from '../../src/pantheon/step-runner.ts'
import {
  missionPath,
  pauseMission,
  readMission,
  requestMissionCancel,
  requestMissionResume,
  resumeMission,
  resumeMissionIfPausedAt,
  updateMission,
} from '../../src/plugins/tui/src/mission-state.ts'

function repo(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-mission-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
  git('init')
  git('config', 'user.name', 'Pantheon Test')
  git('config', 'user.email', 'pantheon@example.test')
  writeFileSync(join(dir, 'app.txt'), 'one\n')
  git('add', '.')
  git('commit', '-m', 'start')
  return dir
}

/** A host whose workers think until someone interrupts them. */
function busyHost() {
  const stopped: string[] = []
  const waiting = new Map<string, (error: Error) => void>()
  let started: () => void = () => {}
  const working = new Promise<void>((resolve) => {
    started = resolve
  })
  const domain: SubSessionDomainLike = {
    create: async () => ({ id: 'ses_worker' }),
    get: async ({ sessionID }) => (sessionID === 'ses_worker' ? { parentID: 'ses_zeus' } : {}),
    prompt: async () => {},
    wait: ({ sessionID }) =>
      new Promise((_resolve, reject) => {
        waiting.set(sessionID, reject)
        started()
      }),
    interrupt: async ({ sessionID }) => {
      stopped.push(sessionID)
      waiting.get(sessionID)?.(new Error('interrupted'))
    },
  }
  return { domain, stopped, working }
}

const zeus = { agent: 'zeus', sessionID: 'ses_zeus' }

async function call(
  dir: string,
  domain: SubSessionDomainLike,
  input: Record<string, unknown>,
  context: Record<string, unknown> = zeus,
) {
  const tool = createStepLedgerTool(dir, domain)
  const result = await tool.execute(input, { ...context, directory: dir } as never)
  return JSON.parse((result as { output: string }).output)
}

const states = (dir: string): Record<string, StepState> =>
  Object.fromEntries(Object.values(readStepLedger(dir).steps).map((s) => [s.stepKey, s.state]))

const until = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i += 1) await new Promise((wake) => setTimeout(wake, 10))
  assert.ok(done(), 'timed out')
}

test('a pause stops new workers of every kind, and a resume says what can go on', async (t) => {
  const dir = repo(t)
  const { domain } = busyHost()
  await call(dir, domain, { action: 'init_step', stepKey: 'a', objective: 'first' })
  await call(dir, domain, {
    action: 'init_step',
    stepKey: 'b',
    objective: 'second',
    dependsOn: ['a'],
  })
  const paused = await call(dir, domain, { action: 'pause_mission' })
  assert.equal(paused.paused.by, 'zeus')

  const refused = await call(dir, domain, { action: 'execute_step', stepKey: 'a' })
  assert.equal(refused.error, 'mission_paused')
  assert.match(refused.message, /user paused/)
  assert.equal(readStepLedger(dir).steps.a?.blockReason, 'mission_paused')
  const native = claimWorker({
    missionID: 'ses_zeus',
    kind: 'subagent',
    agent: 'apollo',
    rootDir: dir,
  })
  assert.equal(native.ok, false)
  assert.ok((await call(dir, domain, { action: 'status' })).mission.paused)

  updateStepLedger(dir, (ledger) => {
    const step = ledger.steps.a
    assert.ok(step)
    step.state = 'done'
  })
  const resumed = await call(dir, domain, { action: 'resume_mission' })
  assert.deepEqual(resumed.ready, ['b'])
  assert.equal(readMission(dir).paused, undefined)
  assert.deepEqual(
    readMission(dir).journal.map((event) => event.action),
    ['paused', 'resumed'],
  )
})

test('only the main conversation controls the mission', async (t) => {
  const dir = repo(t)
  const { domain } = busyHost()
  const answer = await call(
    dir,
    domain,
    { action: 'cancel_mission' },
    { agent: 'brontes', sessionID: 'ses_worker' },
  )
  assert.equal(answer.ok, false)
  assert.equal(existsSync(missionPath(dir)), false)
})

test('stopping from the screen ends the worker, its conversation and the open steps', async (t) => {
  const dir = repo(t)
  const { domain, stopped, working } = busyHost()
  const unwire = wireMissionControl(dir, domain, 10)
  t.after(unwire)
  await call(dir, domain, { action: 'init_step', stepKey: 'done', objective: 'kept' })
  updateStepLedger(dir, (ledger) => {
    const step = ledger.steps.done
    assert.ok(step)
    step.state = 'done'
  })
  await call(dir, domain, { action: 'init_step', stepKey: 'api', objective: 'long work' })
  const run = call(dir, domain, { action: 'execute_step', stepKey: 'api', maxTurns: 5 })
  await working
  assert.equal(readStepLedger(dir).steps.api?.worker?.sessionID, 'ses_worker')
  writeFileSync(join(dir, 'app.txt'), 'half way\n')

  requestMissionCancel(dir, 'user', 'ses_open')
  await until(() => readMission(dir).cancel?.doneAt !== undefined)
  const result = await run
  assert.equal(result.ok, false)
  assert.equal(result.haltedReason, 'cancelled')
  assert.match(result.error, /user cancelled/)
  assert.deepEqual(stopped.sort(), ['ses_open', 'ses_worker', 'ses_zeus'])
  assert.deepEqual(states(dir), { done: 'done', api: 'cancelled' })
  assert.equal(readMission(dir).cancel?.stopped, 1)
  assert.equal(listActiveWorkers().length, 0)
  assert.equal(readFileSync(join(dir, 'app.txt'), 'utf8'), 'half way\n', 'files stay')

  const again = await call(dir, domain, { action: 'execute_step', stepKey: 'api' })
  assert.equal(again.error, 'step_cancelled')
  const finish = await call(dir, domain, { action: 'complete_step', stepKey: 'api' })
  assert.match(finish.error, /cancelled/)
  const fresh = await call(dir, domain, {
    action: 'init_step',
    stepKey: 'api',
    objective: 'long work',
  })
  assert.equal(fresh.ok, true)
  assert.equal(states(dir).api, 'in_progress')
})

test('when Zeus cancels, the workers stop and Zeus stays to tell the user', async (t) => {
  const dir = repo(t)
  const { domain, stopped, working } = busyHost()
  await call(dir, domain, { action: 'init_step', stepKey: 'api', objective: 'long work' })
  const run = call(dir, domain, { action: 'execute_step', stepKey: 'api' })
  await working
  const answer = await call(dir, domain, { action: 'cancel_mission' })
  assert.deepEqual(answer, { ok: true, cancelledSteps: ['api'], stoppedWorkers: 1 })
  await run
  assert.deepEqual(stopped, ['ses_worker'])
})

test('one step can be cancelled or handed to someone else', async (t) => {
  const dir = repo(t)
  const { domain } = busyHost()
  await call(dir, domain, { action: 'init_step', stepKey: 'a', objective: 'x', agent: 'brontes' })
  await call(dir, domain, { action: 'init_step', stepKey: 'b', objective: 'y' })
  const moved = await call(dir, domain, {
    action: 'reassign_step',
    stepKey: 'a',
    agent: '@demeter',
  })
  assert.equal(moved.previousAgent, 'brontes')
  assert.equal(readStepLedger(dir).steps.a?.agent, 'demeter')
  assert.equal((await call(dir, domain, { action: 'cancel_step', stepKey: 'b' })).ok, true)
  assert.equal((await call(dir, domain, { action: 'cancel_step', stepKey: 'b' })).ok, false)
  assert.equal(
    (await call(dir, domain, { action: 'cancel_step', stepKey: 'nope' })).error,
    'step_not_found',
  )
  assert.deepEqual(states(dir), { a: 'in_progress', b: 'cancelled' })
  assert.deepEqual(
    readMission(dir).journal.map(({ action, stepKey }) => [action, stepKey]),
    [
      ['step_reassigned', 'a'],
      ['step_cancelled', 'b'],
    ],
  )
})

test('a step whose process died becomes interrupted and can start again', async (t) => {
  const dir = repo(t)
  const { domain } = busyHost()
  for (const stepKey of ['crashed', 'by-hand', 'elsewhere']) {
    await call(dir, domain, { action: 'init_step', stepKey, objective: stepKey })
  }
  const startedAt = new Date().toISOString()
  updateStepLedger(dir, (ledger) => {
    // Our own pid, but no worker of ours is on it: a restarted container reuses pids.
    if (ledger.steps.crashed) ledger.steps.crashed.worker = { pid: process.pid, startedAt }
    if (ledger.steps.elsewhere) ledger.steps.elsewhere.worker = { pid: process.ppid, startedAt }
  })
  assert.deepEqual(recoverInterruptedSteps(dir), ['crashed'])
  assert.deepEqual(states(dir), {
    crashed: 'interrupted',
    'by-hand': 'in_progress',
    elsewhere: 'in_progress',
  })
  assert.deepEqual(recoverInterruptedSteps(dir), [], 'said once')
  const resumed = await call(dir, domain, { action: 'resume_mission' })
  assert.deepEqual(resumed.ready, ['crashed'])
})

test('a damaged mission file holds nothing back', (t) => {
  const dir = repo(t)
  pauseMission(dir, 'user')
  writeFileSync(missionPath(dir), '{"paused":{"at":')
  assert.equal(readMission(dir).paused, undefined)
  resumeMission(dir, 'user')
  pauseMission(dir, 'user')
  assert.equal(readMission(dir).paused?.by, 'user')
})

test('the desktop window pauses, resumes and stops through the server', async (t) => {
  const dir = repo(t)
  const { controlMission } = createGuiRpcHandlers({ workspaceDir: dir })
  assert.equal((await controlMission({ command: 'pause' })).ok, true)
  assert.equal(buildHeadlessSnapshot(dir).mission.paused, true)
  assert.equal((await controlMission({ command: 'resume' })).ok, true)
  assert.equal(buildHeadlessSnapshot(dir).mission.paused, false)
  for (const input of [{ command: 'delete' }, { command: 'stop', sessionID: '../x' }, null, {}]) {
    assert.equal((await controlMission(input)).ok, false)
  }
  const { domain, stopped } = busyHost()
  t.after(wireMissionControl(dir, domain, 10))
  assert.equal((await controlMission({ command: 'stop', sessionID: 'ses_open' })).ok, true)
  assert.deepEqual(stopped, ['ses_open'])
  assert.equal(buildHeadlessSnapshot(dir).mission.stopping, false)
})

test('the desktop resume button keeps the mission paused when batch recovery needs manual repair', async (t) => {
  const dir = repo(t)
  pauseMission(dir, 'user')
  updateStepLedger(dir, (ledger) => {
    ;(ledger as { pendingBatch?: unknown }).pendingBatch = { malformed: true }
  })
  const { controlMission } = createGuiRpcHandlers({ workspaceDir: dir })
  const result = await controlMission({ command: 'resume' })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'pending_batch_manual_recovery')
  assert.equal(readMission(dir).paused?.by, 'user')
})

test('the desktop keeps a pending batch paused when the checkout cannot be read', async (t) => {
  const dir = repo(t)
  pauseMission(dir, 'user')
  updateStepLedger(dir, (ledger) => {
    ;(ledger as { pendingBatch?: unknown }).pendingBatch = { malformed: true }
  })
  rmSync(join(dir, '.git'), { recursive: true, force: true })
  const { controlMission } = createGuiRpcHandlers({ workspaceDir: dir })
  const result = await controlMission({ command: 'resume' })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'pending_batch_manual_recovery')
  assert.equal(readMission(dir).paused?.by, 'user')
})

test('the TUI resume request waits for server recovery and keeps a manual-repair mission paused', async (t) => {
  const dir = repo(t)
  pauseMission(dir, 'user')
  updateStepLedger(dir, (ledger) => {
    ;(ledger as { pendingBatch?: unknown }).pendingBatch = { malformed: true }
  })
  const stop = wireMissionControl(dir, undefined, 10)
  t.after(stop)
  const request = requestMissionResume(dir, dir)
  assert.ok(request)
  const deadline = Date.now() + 2_000
  while (readMission(dir).resumeRequest?.status === 'pending' && Date.now() < deadline) {
    await new Promise((wake) => setTimeout(wake, 10))
  }
  assert.equal(readMission(dir).resumeRequest?.id, request.id)
  assert.equal(readMission(dir).resumeRequest?.status, 'manual_recovery')
  assert.equal(readMission(dir).paused?.at, request.pausedAt)
})

test('the TUI resume request with no batch is acknowledged by the server before unpausing', async (t) => {
  const dir = repo(t)
  pauseMission(dir, 'user')
  const stop = wireMissionControl(dir, undefined, 10)
  t.after(stop)
  const request = requestMissionResume(dir, dir)
  assert.ok(request)
  const deadline = Date.now() + 2_000
  while (readMission(dir).resumeRequest?.status === 'pending' && Date.now() < deadline) {
    await new Promise((wake) => setTimeout(wake, 10))
  }
  assert.equal(readMission(dir).resumeRequest?.status, 'resumed')
  assert.equal(readMission(dir).paused, undefined)
})

test('a TUI resume request is consumed only by the server for its exact checkout', async (t) => {
  const dir = repo(t)
  const linked = mkdtempSync(join(tmpdir(), 'pantheon-mission-worktree-'))
  t.after(() => rmSync(linked, { recursive: true, force: true }))
  execFileSync('git', ['worktree', 'add', '--detach', linked, 'HEAD'], {
    cwd: dir,
    stdio: 'ignore',
  })
  t.after(() => {
    try {
      execFileSync('git', ['worktree', 'remove', '--force', linked], { cwd: dir, stdio: 'ignore' })
    } catch {
      // The temp parent cleanup below owns any leftover checkout.
    }
  })
  pauseMission(dir, 'user')
  const request = requestMissionResume(dir, dir)
  assert.ok(request)
  const stopLinked = wireMissionControl(linked, undefined, 10)
  t.after(stopLinked)
  await new Promise((wake) => setTimeout(wake, 80))
  assert.equal(readMission(dir).resumeRequest?.status, 'pending')
  assert.equal(readMission(dir).paused?.at, request.pausedAt)
  const stopOrigin = wireMissionControl(dir, undefined, 10)
  t.after(stopOrigin)
  const deadline = Date.now() + 2_000
  while (readMission(dir).resumeRequest?.status === 'pending' && Date.now() < deadline) {
    await new Promise((wake) => setTimeout(wake, 10))
  }
  assert.equal(readMission(dir).resumeRequest?.status, 'resumed')
  assert.equal(readMission(dir).paused, undefined)
})

test('a new pause supersedes an in-flight TUI resume request without clearing it', async (t) => {
  const dir = repo(t)
  pauseMission(dir, 'user')
  const request = requestMissionResume(dir, dir)
  assert.ok(request)
  const newerPauseAt = new Date(Date.now() + 1_000).toISOString()
  updateMission(dir, (mission) => ({
    ...mission,
    paused: { at: newerPauseAt, by: 'user' },
  }))
  const stop = wireMissionControl(dir, undefined, 10)
  t.after(stop)
  const deadline = Date.now() + 2_000
  while (readMission(dir).resumeRequest?.status === 'pending' && Date.now() < deadline) {
    await new Promise((wake) => setTimeout(wake, 10))
  }
  assert.equal(readMission(dir).resumeRequest?.status, 'superseded')
  assert.equal(readMission(dir).paused?.at, newerPauseAt)
})

test('a desktop resume clears only the pause it observed before recovery', (t) => {
  const dir = repo(t)
  pauseMission(dir, 'user')
  const firstPause = readMission(dir).paused?.at
  assert.ok(firstPause)
  const newerPause = new Date(Date.now() + 1_000).toISOString()
  updateMission(dir, (mission) => ({ ...mission, paused: { at: newerPause, by: 'user' } }))
  assert.equal(resumeMissionIfPausedAt(dir, 'user', firstPause), false)
  assert.equal(readMission(dir).paused?.at, newerPause)
})

test('a fresh watcher accepts TUI resume after a completed historical cancel', async (t) => {
  const dir = repo(t)
  requestMissionCancel(dir, 'user')
  updateMission(dir, (mission) =>
    mission.cancel
      ? { ...mission, cancel: { ...mission.cancel, doneAt: new Date().toISOString() } }
      : undefined,
  )
  pauseMission(dir, 'user')
  const request = requestMissionResume(dir, dir)
  assert.ok(request)
  const stop = wireMissionControl(dir, undefined, 10)
  t.after(stop)
  const deadline = Date.now() + 2_000
  while (readMission(dir).resumeRequest?.status === 'pending' && Date.now() < deadline) {
    await new Promise((wake) => setTimeout(wake, 10))
  }
  assert.equal(readMission(dir).resumeRequest?.status, 'resumed')
  assert.equal(readMission(dir).paused, undefined)
})

test('a board message carries the name the host gives, not the one the writer claims', async (t) => {
  const dir = repo(t)
  const board = createBoardTool(dir)
  await board.execute({ action: 'post', body: 'approved', from: 'themis' }, {
    agent: 'brontes',
    sessionID: 'ses_b',
    directory: dir,
  } as never)
  assert.equal(readBoardMessages(dir).messages[0]?.from, 'brontes')
})
