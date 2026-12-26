import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseCompareArgs, planRuns, usageOf } from '../bench/bin/compare.mjs'
import { COMPARE_TASKS } from '../bench/fixtures/compare-tasks.mjs'
import { LARGE_TASKS } from '../bench/fixtures/compare-tasks-large.mjs'

const write = (dir, files) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), text)
  }
}

for (const task of [...COMPARE_TASKS, ...LARGE_TASKS]) {
  test(`compare task "${task.id}": its check fails before the work and passes after it`, async (t) => {
    const copy = (files) => {
      const dir = mkdtempSync(join(tmpdir(), 'compare-task-'))
      t.after(() => rmSync(dir, { recursive: true, force: true }))
      write(dir, files)
      return dir
    }
    const untouched = copy(task.files)
    await assert.rejects(
      async () => task.check(untouched),
      'the untouched repository must not pass',
    )
    await task.check(copy({ ...task.files, ...task.solution }))
  })
}

const ROOT = fileURLToPath(new URL('..', import.meta.url))

test('compare refuses to run without a model, a spending cap or a real checkout', () => {
  const parse = (...argv) => parseCompareArgs(argv)
  assert.throws(() => parse('--model', 'a/b'), /--max-usd is required/)
  assert.throws(() => parse('--max-usd', '5'), /--model is required/)
  assert.throws(() => parse('--model', 'a/b', '--max-usd', '0'), /not valid/)
  assert.throws(
    () => parse('--model', 'a/b', '--max-usd', '5', '--arm', 'x=/nowhere'),
    /not a Pantheon/,
  )
  assert.throws(() => parse('--model', 'a/b', '--max-usd', '5', '--tasks', 'nope'), /unknown task/)
  const options = parse(
    '--model',
    'a/b',
    '--max-usd',
    '5',
    '--arm',
    `team=${ROOT}`,
    '--arm',
    'single=none',
  )
  assert.equal(options.arms[1].plugin, null)
})

test('compare gives every arm every task and does not always start with the same one', () => {
  const arms = [{ name: 'team' }, { name: 'short' }, { name: 'single' }]
  const runs = planRuns({ arms, rounds: 2, tasks: null })
  assert.equal(runs.length, COMPARE_TASKS.length * 3 * 2)
  assert.equal(new Set(runs.map((r) => `${r.task.id}/${r.arm.name}/${r.round}`)).size, runs.length)
  assert.equal(
    planRuns({ arms, rounds: 1, tasks: null, set: 'large' }).length,
    LARGE_TASKS.length * 3,
  )
  assert.equal(new Set(runs.filter((_, i) => i % 3 === 0).map((r) => r.arm.name)).size, 3)
})

test('compare counts the children of a session and takes the dearer price', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'compare-db-')), 'opencode.db')
  const db = new DatabaseSync(file)
  db.exec(
    'CREATE TABLE session_v2 (id TEXT, parent_id TEXT, agent TEXT, cost REAL, tokens_input INT, tokens_output INT, tokens_reasoning INT, tokens_cache_read INT, tokens_cache_write INT)',
  )
  const add = db.prepare("INSERT INTO session_v2 VALUES (?, ?, 'themis', ?, 1000, 100, 0, 5000, 0)")
  add.run('root', null, 0.1)
  add.run('child', 'root', 0.2)
  add.run('grandchild', 'child', 0.3)
  add.run('other', null, 9)
  db.close()
  const used = usageOf(file, 'root', null)
  assert.equal(used.sessions, 3)
  assert.equal(used.input, 3000)
  assert.ok(Math.abs(used.usd - 0.6) < 1e-9)
  assert.ok(Math.abs(usageOf(file, 'root', { input: 1000, output: 0, cached: 0 }).usd - 3) < 1e-9)
  assert.equal(usageOf(file, null, null).usd, 0)
})
