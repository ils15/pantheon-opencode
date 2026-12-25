import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { afterEach } from 'node:test'
import {
  bindNativeChild,
  bindWorkerSession,
  claimWorker,
  DEFAULT_MAX_WORKERS,
  endWorkerSession,
  listActiveWorkers,
  maxMissionCostUsd,
  maxWorkersPerMission,
  missionCostUsd,
  recordSessionCost,
  releaseNativeCall,
  releaseWorker,
  type WorkerClaimInput,
} from '../../src/pantheon/active-workers.ts'
import { getBoardStatus } from '../../src/pantheon/board-messages.ts'
import { getSharedBus, type WorkerRefusedEventPayload } from '../../src/pantheon/bus.ts'
import { checkFileLease, getFileLease } from '../../src/pantheon/file-leases.ts'
import { createStepLedgerTool, readStepLedger } from '../../src/pantheon/step-ledger.ts'

const claim = (over: Partial<WorkerClaimInput> = {}) =>
  claimWorker({
    missionID: 'ses_root',
    kind: 'step',
    agent: 'brontes',
    rootDir: '/repo',
    ...over,
  })

afterEach(() => {
  for (const worker of listActiveWorkers()) releaseWorker(worker.id, 'completed')
  delete process.env.PANTHEON_MAX_WORKERS
  delete process.env.PANTHEON_MAX_MISSION_COST_USD
})

test('limits come from the environment and ignore nonsense', () => {
  assert.equal(maxWorkersPerMission({}), DEFAULT_MAX_WORKERS)
  assert.equal(maxWorkersPerMission({ PANTHEON_MAX_WORKERS: '2' }), 2)
  assert.equal(maxWorkersPerMission({ PANTHEON_MAX_WORKERS: '0' }), Number.POSITIVE_INFINITY)
  for (const bad of ['-1', '33', 'many', '1.5']) {
    assert.equal(maxWorkersPerMission({ PANTHEON_MAX_WORKERS: bad }), DEFAULT_MAX_WORKERS, bad)
  }
  assert.equal(maxMissionCostUsd({}), undefined)
  assert.equal(maxMissionCostUsd({ PANTHEON_MAX_MISSION_COST_USD: '2.5' }), 2.5)
  assert.equal(maxMissionCostUsd({ PANTHEON_MAX_MISSION_COST_USD: '0' }), undefined)
})

test('the fifth worker of a mission is refused, names who is running, and tells the cockpit', () => {
  const refused: WorkerRefusedEventPayload[] = []
  const off = getSharedBus().on('worker:refused', (ev) => {
    refused.push(ev)
  })
  try {
    for (let i = 1; i <= DEFAULT_MAX_WORKERS; i += 1) {
      assert.equal(claim({ stepKey: `step-${i}` }).ok, true)
    }
    const fifth = claim({ stepKey: 'step-5' })
    assert.equal(fifth.ok, false)
    assert.ok(!fifth.ok && fifth.error === 'worker_limit')
    assert.match(fifth.message, /4 of 4 workers.*@brontes \(step-1\)/)
    assert.equal(refused[0]?.code, 'worker_limit')
    assert.equal(refused[0]?.stepKey, 'step-5')

    assert.equal(claim({ missionID: 'ses_other' }).ok, true, 'another mission has its own slots')
    const first = listActiveWorkers()[0]
    assert.ok(first)
    releaseWorker(first.id, 'completed')
    assert.equal(claim({ stepKey: 'step-5' }).ok, true, 'a finished worker frees its slot')
  } finally {
    off()
  }
})

test('a worker cannot start another worker', () => {
  const parent = claim()
  assert.ok(parent.ok)
  bindWorkerSession(parent.worker.id, 'ses_child')
  const byRegistry = claim({ missionID: 'ses_child' })
  assert.ok(!byRegistry.ok && byRegistry.error === 'worker_depth')
  const byHost = claim({ missionID: 'ses_unknown_child', callerIsWorker: true })
  assert.ok(!byHost.ok && byHost.error === 'worker_depth')
})

test('two active workers never hold the same file, and the refusal names the owner', () => {
  assert.equal(claim({ stepKey: 'api', ownedFiles: ['src/api'] }).ok, true)
  const same = claim({ stepKey: 'routes', ownedFiles: ['src/api/routes.ts'] })
  assert.ok(!same.ok && same.error === 'owned_files_taken')
  assert.equal(same.owner, '@brontes (api)')
  assert.deepEqual(same.files, ['src/api/routes.ts'])
  assert.equal(claim({ stepKey: 'web', ownedFiles: ['src/web/**'] }).ok, true)
  assert.equal(claim({ rootDir: '/elsewhere', ownedFiles: ['src/api'] }).ok, true)
})

test('an unknown cost is unknown, and a known one stops new workers at the ceiling', () => {
  process.env.PANTHEON_MAX_MISSION_COST_USD = '1'
  assert.equal(missionCostUsd('ses_cost'), undefined)
  const first = claim({ missionID: 'ses_cost' })
  assert.ok(first.ok, 'an unknown cost never blocks')
  bindWorkerSession(first.worker.id, 'ses_cost_child')
  recordSessionCost('ses_cost', 0.4)
  recordSessionCost('ses_cost_child', 0.3)
  recordSessionCost('ses_cost_child', 0.5)
  assert.ok(Math.abs((missionCostUsd('ses_cost') ?? 0) - 0.9) < 1e-9, 'totals, not deltas')
  releaseWorker(first.worker.id, 'completed')
  recordSessionCost('ses_cost_child', 0.7)
  const late = claim({ missionID: 'ses_cost' })
  assert.ok(!late.ok && late.error === 'worker_cost_limit', 'a late total still counts')
  assert.match(late.message, /\$1\.10 of its \$1\.00/)
})

test('a native subagent gives its slot back when its call or its session ends', () => {
  const native = (callID: string) => claim({ missionID: 'ses_n', kind: 'subagent', callID })
  const count = () => listActiveWorkers().length

  native('foreground')
  releaseNativeCall('foreground', false, Date.now() - 10_000)
  assert.equal(count(), 0, 'no child session showed up, so nothing is running')

  native('late')
  releaseNativeCall('late', false)
  bindNativeChild({ sessionID: 'ses_late', parentID: 'ses_n', agent: 'brontes' })
  assert.equal(count(), 1, 'the child event may arrive after the call returns')
  endWorkerSession('ses_late', false)

  native('refused')
  releaseNativeCall('refused', true)
  assert.equal(count(), 0)

  native('background')
  bindNativeChild({ sessionID: 'ses_bg', parentID: 'ses_n', agent: 'brontes' })
  releaseNativeCall('background', false)
  assert.equal(count(), 1, 'the call returned but the background child still works')
  endWorkerSession('ses_bg', false)
  assert.equal(count(), 0)

  native('interrupted')
  endWorkerSession('ses_n', true)
  assert.equal(count(), 0, 'interrupting the mission frees what never started')

  claimWorker(
    { missionID: 'ses_n', kind: 'subagent', agent: 'apollo', rootDir: '/repo', callID: 'lost' },
    Date.now() - 2 * 60 * 60_000,
  )
  assert.equal(count(), 0, 'a lost end event cannot hold a slot forever')
})

test('simultaneous execute_step calls respect the limit and leases, and refused steps stay ready', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-workers-'))
  try {
    execFileSync('git', ['init', '-q', dir])
    execFileSync('git', ['config', 'user.email', 'test@pantheon.dev'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Pantheon Test'], { cwd: dir })
    writeFileSync(join(dir, 'a.ts'), 'export {}\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })

    let opened = 0
    let peak = 0
    const sessions: string[] = []
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const tool = createStepLedgerTool(dir, {
      get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID }),
      create: async () => {
        opened += 1
        const id = `ses_w${opened}`
        sessions.push(id)
        return { id }
      },
      prompt: async ({ sessionID }: { sessionID: string }) => {
        const lease = getFileLease(sessionID)
        assert.ok(lease, 'the lease exists before the first prompt')
        assert.equal(checkFileLease(sessionID, 'elsewhere.ts').allowed, false)
        assert.equal(checkFileLease(sessionID, lease.ownedFiles[0] ?? '').allowed, true)
        peak = Math.max(peak, listActiveWorkers().length)
        await gate
        if (sessionID === 'ses_w1') throw new Error('provider down')
      },
      wait: async () => ({}),
      remove: async () => {},
    } as never)
    const ctx = { directory: dir, sessionID: 'ses_mission', agent: 'zeus' }
    const run = async (input: Record<string, unknown>, context: unknown = ctx) =>
      JSON.parse((await tool.execute(input, context as never)).output) as Record<string, unknown>

    for (let i = 1; i <= 6; i += 1) {
      await run({
        action: 'init_step',
        stepKey: `s${i}`,
        objective: `step ${i}`,
        agent: 'brontes',
        ownedFiles: [`src/m${i}/**`],
      })
    }
    // The files come from the ledger: the launch does not repeat them.
    const launches = [1, 2, 3, 4, 5, 6].map((i) =>
      run({ action: 'execute_step', stepKey: `s${i}`, wallClockMs: 20_000 }),
    )
    const refused = (await Promise.all(launches.slice(4))).map((result) => result.error)
    assert.deepEqual(refused, ['worker_limit', 'worker_limit'])

    assert.equal(readStepLedger(dir).steps.s5?.blockReason, 'worker_limit', 'the screens say why')

    const board = getBoardStatus(dir)
    assert.equal(board.workers.active.length, 4)
    assert.equal(board.workers.limit, 4)
    open()
    await Promise.all(launches)
    assert.equal(peak, 4)
    assert.equal(opened, 4)
    assert.equal(listActiveWorkers().length, 0, 'success and failure both free the slot')
    for (const id of sessions) assert.equal(getFileLease(id), undefined, 'and the files')
    await run({ action: 'execute_step', stepKey: 's5', wallClockMs: 20_000 })
    assert.equal(opened, 5, 'a refused step starts once there is room')
    assert.equal(readStepLedger(dir).steps.s5?.blockReason, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a child session cannot dispatch through the ledger', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-depth-'))
  try {
    const tool = createStepLedgerTool(dir, {
      get: async () => ({ id: 'ses_kid', parentID: 'ses_root' }),
      create: async () => assert.fail('must not start'),
      prompt: async () => assert.fail('must not start'),
    } as never)
    for (const action of ['execute_step', 'spawn_ephemeral']) {
      const { output } = await tool.execute(
        { action, stepKey: 'deep', objective: 'go deeper', role: 'digger' },
        { directory: dir, sessionID: 'ses_kid', agent: 'zeus' } as never,
      )
      assert.equal(JSON.parse(output).error, 'worker_depth', action)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
