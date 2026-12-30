import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { readRunResult } from '../integrations/pantheon-opencode/read-run.mjs'

const sessionID = 'ses_local'
function event(type, part = {}) {
  return { type, sessionID, part: { sessionID, messageID: 'msg_answer', ...part } }
}
const start = event('step_start')
const finish = event('step_finish', { reason: 'stop' })
const answer = event('text', { text: '{"planet":"Earth","moons":1}' })
const stream = (...events) => events.map((entry) => JSON.stringify(entry)).join('\n')
const command = fileURLToPath(
  new URL('../integrations/pantheon-opencode/read-run.mjs', import.meta.url),
)

test('the final answer may be split or wrapped in one JSON fence', () => {
  const result = { sessionID, data: { planet: 'Earth', moons: 1 } }
  assert.deepEqual(readRunResult(stream(start, answer, finish), 0), result)
  assert.deepEqual(
    readRunResult(
      stream(
        start,
        event('text', { text: 'working' }),
        event('step_finish', { reason: 'tool-calls' }),
        start,
        event('text', { text: '```json\n' }),
        answer,
        event('text', { text: '\n```' }),
        finish,
      ),
      0,
    ),
    result,
  )
})

test('a model success claim, an approval denial or an incomplete stream cannot substitute for a finished run', () => {
  for (const text of [
    '',
    '{"status":"success","result":{}}',
    stream(answer, finish),
    stream(start, answer),
    stream(start, answer, event('step_finish', { reason: 'length' })),
    stream(start, answer, finish, event('error')),
    stream(start, event('error'), answer, finish),
    stream(start, answer, { ...finish, sessionID: 'ses_other' }),
    stream(start, event('text', { text: '{}', sessionID: 'ses_other' }), finish),
    stream(start, event('text', { text: '{}', messageID: 'msg_other' }), finish),
    stream(start, event('text', { text: '[non-interactive] approval required' }), finish),
    stream(start, event('text', { text: '[]' }), finish),
    stream(
      start,
      event('tool_use', {
        state: { status: 'completed', output: '[non-interactive] approval required for edit' },
      }),
      answer,
      finish,
    ),
    stream(start, event('tool_use', { state: { status: 'error' } }), answer, finish),
    stream(start, answer, answer, finish),
    `${stream(start, answer, finish)}\ntrailing data`,
  ])
    assert.throws(() => readRunResult(text, 0))
  assert.throws(() => readRunResult(stream(start, answer, finish), 1))
})

test('the CLI requires an actual zero exit code and does not echo rejected content', () => {
  for (const args of [[], ['1'], ['124'], ['bad']]) {
    const p = spawnSync(process.execPath, [command, ...args], {
      input: stream(start, answer, finish),
      encoding: 'utf8',
    })
    assert.notEqual(p.status, 0)
    assert.equal(p.stdout, '')
    assert.doesNotMatch(p.stderr, /Earth/)
  }
  const p = spawnSync(process.execPath, [command, '0'], {
    input: stream(start, answer, finish),
    encoding: 'utf8',
  })
  assert.equal(p.status, 0)
  assert.equal(JSON.parse(p.stdout).data.moons, 1)
})
