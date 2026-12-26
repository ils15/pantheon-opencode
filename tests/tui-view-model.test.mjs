import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activityText,
  attentionText,
  messageTagLabel,
  missionNotice,
  reasonText,
  stepProgressSegments,
  stepStateLabel,
  stopQuestion,
  timelineSpan,
  workerStateLabel,
} from '../src/plugins/tui/src/cockpit-view-model.ts'

const summary = (counts) => ({
  done: 0,
  inProgress: 0,
  blocked: 0,
  rolledBack: 0,
  interrupted: 0,
  pending: 0,
  ...counts,
})

test('states read as words in both languages, and an unknown one still reads', () => {
  assert.equal(stepStateLabel('in_progress', false), 'in progress')
  assert.equal(stepStateLabel('in_progress', true), 'em andamento')
  assert.equal(stepStateLabel('future_state', true), 'future state')
  // "unknown" must never look like success.
  assert.equal(workerStateLabel('unknown', false), 'unknown')
  assert.notEqual(workerStateLabel('unknown', true), workerStateLabel('completed', true))
})

test('activity names what the worker does and counts the files it leaves out', () => {
  assert.equal(activityText(undefined, false), '')
  assert.equal(activityText({ verb: 'editing', files: ['a.ts'] }, true), 'editando a.ts')
  assert.equal(
    activityText({ tool: 'read', files: ['a', 'b', 'c', 'd'] }, false),
    'reading a, b +2',
  )
})

test('attention drops the tag, the mentions and the session id, and keeps the question', () => {
  const item = { detail: '[question] @brontes @zeus fixed or sliding TTL? (ses_123)' }
  assert.equal(attentionText(item), 'fixed or sliding TTL?')
})

test('reasons and tags become words; a sentence passes unchanged', () => {
  assert.equal(reasonText('missing_evidence', true), 'faltam as evidências')
  assert.equal(reasonText('some_new_code', false), 'some new code')
  assert.equal(
    reasonText('owned_files_taken: src/api.ts → @brontes (api)', true),
    'outro agente está com estes arquivos: src/api.ts → @brontes (api)',
  )
  assert.equal(reasonText('waiting for auth_api', false), 'waiting for auth_api')
  assert.equal(messageTagLabel('handoff', true), 'passou adiante')
  assert.equal(messageTagLabel('custom', true), 'custom')
})

test('the progress bar always fills its width and never hides a state that has steps', () => {
  for (const width of [4, 7, 28, 113]) {
    const segments = stepProgressSegments(
      summary({ done: 500, inProgress: 1, blocked: 1, pending: 1 }),
      width,
    )
    assert.equal(
      segments.reduce((sum, segment) => sum + segment.cells, 0),
      width,
    )
    assert.equal(segments.length, 4, `width ${width}`)
  }
  assert.deepEqual(stepProgressSegments(summary({}), 10), [{ kind: 'empty', cells: 10 }])
})

test('a timeline span stays inside the window, even for a run outside it', () => {
  const window = { from: 1000, to: 2000 }
  for (const row of [
    { startedAt: 1000, updatedAt: 2000, status: 'completed' },
    { startedAt: 1999, updatedAt: 2000, status: 'completed' },
    { startedAt: 0, updatedAt: 500, status: 'completed' },
    { startedAt: 1500, updatedAt: 1500, status: 'running' },
  ]) {
    const span = timelineSpan(row, window, 20)
    assert.equal(span.before + span.length + span.after, 20)
    assert.ok(span.length >= 1 && span.before >= 0 && span.after >= 0)
  }
  assert.equal(
    timelineSpan({ startedAt: 1500, updatedAt: 1500, status: 'running' }, window, 20).after,
    0,
  )
})

test('a pause, a stop and a resume each read as one plain sentence', () => {
  const now = Date.parse('2026-12-25T12:00:00Z')
  const at = '2026-12-25T11:59:50Z'
  const counts = { running: 1, open: 2 }
  const paused = { paused: { at, by: 'user' }, journal: [] }
  assert.equal(
    missionNotice(paused, counts, now, false),
    'Paused. No new agent starts; 1 still finishing a step.',
  )
  assert.equal(
    missionNotice(paused, { running: 0, open: 2 }, now, true),
    'Pausada. Nenhum agente novo começa.',
  )
  const stopping = { cancel: { id: 'x', at, by: 'user' }, journal: [] }
  assert.equal(missionNotice(stopping, counts, now, false), 'Stopping…')
  const stopped = { cancel: { ...stopping.cancel, doneAt: at }, journal: [] }
  assert.match(missionNotice(stopped, counts, now, false), /^Everything stopped/)
  assert.equal(missionNotice(stopped, counts, now + 120_000, false), undefined, 'then it goes away')
  const resumed = { journal: [{ at, action: 'resumed', by: 'user' }] }
  assert.match(missionNotice(resumed, counts, now, true), /^Retomada/)
  assert.equal(missionNotice({ journal: [] }, counts, now, true), undefined)
  assert.equal(
    stopQuestion({ running: 1, open: 0 }, true),
    'Parar tudo? Isso para 1 agente. Os arquivos já alterados ficam.',
  )
  assert.equal(
    stopQuestion(counts, false),
    'Stop everything? This stops 1 agent and cancels 2 steps. Files already changed stay.',
  )
})
