import assert from 'node:assert/strict'
import { delimiter, resolve } from 'node:path'
import test from 'node:test'
import { createBrowserLocator } from '../../src/pantheon/browser-discovery.ts'

test('browser lookup caches a working executable per environment and evicts stale results', async () => {
  const available = new Set([resolve('first', 'chromium'), resolve('second', 'chromium')])
  const visited: string[] = []
  const locate = createBrowserLocator(
    async (file) => {
      visited.push(file)
      return available.has(file)
    },
    ['chromium'],
  )
  const env = { PATH: ['empty', 'first', 'second'].map((dir) => resolve(dir)).join(delimiter) }
  assert.equal(await locate('verify browser', env), resolve('first', 'chromium'))
  assert.deepEqual(visited, [resolve('empty', 'chromium'), resolve('first', 'chromium')])
  visited.length = 0
  assert.equal(await locate('Playwright smoke', env), resolve('first', 'chromium'))
  assert.deepEqual(visited, [resolve('first', 'chromium')])
  available.delete(resolve('first', 'chromium'))
  assert.equal(await locate('screenshot', env), resolve('second', 'chromium'))
  assert.equal(await locate('browser', { PATH: resolve('empty') }), undefined)
  visited.length = 0
  assert.equal(await locate('refactor DB', env), undefined)
  assert.deepEqual(visited, [])
})
