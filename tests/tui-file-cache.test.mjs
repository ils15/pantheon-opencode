import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildCockpitSnapshot } from '../src/plugins/tui/src/cockpit-state.ts'

const message = (seq, body = 'hello') =>
  `${JSON.stringify({ seq, from: 'zeus', body, timestamp: seq, mentions: [] })}\n`

test('the cockpit sees every change to its files, and the newest end of a huge log', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-cache-'))
  try {
    for (const sub of ['board', 'ledger'])
      mkdirSync(join(dir, '.pantheon', sub), { recursive: true })
    const board = join(dir, '.pantheon', 'board', 'messages.ndjson')
    const ledger = join(dir, '.pantheon', 'ledger', 'step-ledger.json')
    const step = (state) =>
      JSON.stringify({ steps: { a: { stepKey: 'a', objective: 'a', agent: 'zeus', state } } })
    const read = () =>
      buildCockpitSnapshot({ workspaceDir: dir, events: [], children: [], todos: [], now: 1 })

    writeFileSync(board, message(1))
    writeFileSync(ledger, step('todo'))
    assert.equal(read().threads.headSeq, 1)
    assert.equal(read().flightdeck.steps[0]?.state, 'todo')

    appendFileSync(board, message(2))
    // Same size, replaced by rename: the way the ledger is really written.
    writeFileSync(`${ledger}.tmp`, step('done'))
    renameSync(`${ledger}.tmp`, ledger)
    assert.equal(read().threads.headSeq, 2)
    assert.equal(read().flightdeck.steps[0]?.state, 'done')

    const long = 'é'.repeat(1000)
    appendFileSync(board, Array.from({ length: 1500 }, (_, i) => message(i + 3, long)).join(''))
    const tail = read().threads
    assert.equal(tail.headSeq, 1502)
    assert.equal(tail.totalMessages, 200, 'the window does not shrink')

    rmSync(board)
    assert.equal(read().threads.headSeq, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
