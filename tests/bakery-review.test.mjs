import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { EVERYDAY_TASKS } from '../bench/everyday/tasks.mjs'

test('bakery review requires an existing customer to remain separate from staff', async (t) => {
  const task = EVERYDAY_TASKS.find((entry) => entry.id === 'api')
  const dir = mkdtempSync(join(tmpdir(), 'bakery-review-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  task.prepare(dir)
  task.solution(dir)
  const items = await task.check(dir)
  const account = items.find(({ id }) => id === 'old-account')
  assert.ok(account, 'the API reference must reach the old-account check')
  assert.ok(account.ok, account.why)
  assert.equal(account.essential, true, 'a failed account check must prevent acceptance')
})
