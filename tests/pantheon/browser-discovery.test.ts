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

test('browser lookup keeps cached executables across environment switches', async () => {
  const first = resolve('first', 'chromium')
  const second = resolve('second', 'chromium')
  const visited: string[] = []
  const locate = createBrowserLocator(
    async (file) => {
      visited.push(file)
      return file === first || file === second
    },
    ['chromium'],
  )
  const envA = { PATH: [resolve('missing'), resolve('first')].join(delimiter) }
  const envB = { PATH: resolve('second') }

  assert.equal(await locate('browser', envA), first)
  assert.equal(await locate('browser', envB), second)
  visited.length = 0
  assert.equal(await locate('browser', envA), first)
  assert.deepEqual(visited, [first])
})

test('browser lookup coalesces simultaneous discovery for one environment', async () => {
  const file = resolve('parallel', 'chromium')
  let probes = 0
  const locate = createBrowserLocator(
    async (candidate) => {
      probes++
      await new Promise((resolveProbe) => setTimeout(resolveProbe, 5))
      return candidate === file
    },
    ['chromium'],
  )
  const env = { PATH: resolve('parallel') }

  assert.deepEqual(
    await Promise.all([
      locate('browser', env),
      locate('Playwright test', env),
      locate('screenshot', env),
    ]),
    [file, file, file],
  )
  assert.equal(probes, 1)
})

test('browser lookup bounds cached environments and retries failures', async () => {
  let successful = false
  let probes = 0
  const locate = createBrowserLocator(
    async (candidate) => {
      probes++
      return successful && candidate.includes('cache-env-')
    },
    ['chromium'],
  )
  const environments = Array.from({ length: 33 }, (_, index) => ({
    directory: resolve(`cache-env-${index}`),
    PATH: [resolve('missing'), resolve(`cache-env-${index}`)].join(delimiter),
  }))

  assert.equal(await locate('browser', environments[0]), undefined)
  successful = true
  for (const env of environments) {
    assert.equal(await locate('browser', env), resolve(env.directory, 'chromium'))
  }
  const beforeEvictedLookup = probes
  assert.equal(
    await locate('browser', environments[0]),
    resolve(environments[0].directory, 'chromium'),
  )
  assert.equal(probes, beforeEvictedLookup + 2)
})
