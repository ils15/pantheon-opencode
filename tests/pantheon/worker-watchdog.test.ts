import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  bindWorkerSession,
  claimWorker,
  markWorkerProviderError,
  markWorkerTool,
  releaseWorker,
  touchWorkerSession,
} from '../../src/pantheon/active-workers.ts'
import { readBoardMessages } from '../../src/pantheon/board-messages.ts'
import { readCockpitBusEvents, wireCockpitBusRecorder } from '../../src/pantheon/cockpit-events.ts'
import { WorkerWatchdog } from '../../src/pantheon/worker-watchdog.ts'

const MIN = 60_000

function startWorker(now: number, sessionID?: string): string {
  const slot = claimWorker(
    { missionID: 'ses_w', kind: 'step', agent: 'brontes', rootDir: '/repo', stepKey: 'api' },
    now,
  )
  assert.ok(slot.ok)
  if (sessionID) bindWorkerSession(slot.worker.id, sessionID, now)
  return slot.worker.id
}

test('a quiet worker raises a few spaced alerts on the board and in the cockpit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-watchdog-'))
  const stopCockpit = wireCockpitBusRecorder(dir)
  const start = Date.now()
  let now = start
  const watchdog = new WorkerWatchdog({ workspaceDir: dir, now: () => now, maxAlertsPerWorker: 2 })
  const id = startWorker(now, 'ses_quiet')
  try {
    now = start + 4 * MIN
    assert.equal((await watchdog.checkOnce()).length, 0, 'still within the quiet time')
    now = start + 5 * MIN
    const [first] = await watchdog.checkOnce()
    assert.equal(first?.reason, 'no_progress')
    assert.equal(first?.stepKey, 'api')
    now += MIN
    assert.equal((await watchdog.checkOnce()).length, 0, 'backs off')
    now += 5 * MIN
    assert.equal((await watchdog.checkOnce())[0]?.attempt, 2)
    now += 60 * MIN
    assert.equal((await watchdog.checkOnce()).length, 0, 'then stops')

    const [alert] = readBoardMessages(dir, { tag: 'alert' }).messages
    assert.match(alert?.body ?? '', /brontes on api has shown no activity for 5 min/)
    const recorded = readCockpitBusEvents(dir, 20).find((ev) => ev.kind === 'worker:stalled')
    assert.equal(recorded?.attentionCategory, 'stuck')
  } finally {
    releaseWorker(id, 'completed')
    stopCockpit()
    watchdog.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('activity, a running tool and a finished worker keep it silent', async () => {
  const start = Date.now()
  let now = start
  const watchdog = new WorkerWatchdog({ now: () => now })
  const id = startWorker(now, 'ses_busy')
  try {
    now = start + 4 * MIN
    touchWorkerSession('ses_busy', now)
    now = start + 8 * MIN
    assert.equal((await watchdog.checkOnce()).length, 0, 'it wrote four minutes ago')
    markWorkerTool('ses_busy', true, now)
    now += 10 * MIN
    assert.equal((await watchdog.checkOnce()).length, 0, 'a long build is not a stall')
    now += 5 * MIN
    assert.equal((await watchdog.checkOnce()).length, 1, 'fifteen minutes is')
    markWorkerTool('ses_busy', false, now)
    now += 5 * MIN
    assert.equal((await watchdog.checkOnce())[0]?.attempt, 1, 'activity restarts the count')
  } finally {
    releaseWorker(id, 'completed')
  }
  now += 60 * MIN
  assert.equal((await watchdog.checkOnce()).length, 0)
})

test('a provider refusal alerts at once, and an unobservable worker never does', async () => {
  let now = Date.now()
  const watchdog = new WorkerWatchdog({ now: () => now })
  const refused = startWorker(now, 'ses_429')
  const unseen = startWorker(now)
  try {
    markWorkerProviderError('ses_429')
    assert.deepEqual(
      (await watchdog.checkOnce()).map((alert) => alert.reason),
      ['quota_exhausted'],
    )
    releaseWorker(refused, 'error')
    now += 60 * MIN
    assert.equal((await watchdog.checkOnce()).length, 0)
  } finally {
    releaseWorker(refused, 'error')
    releaseWorker(unseen, 'completed')
  }
})
