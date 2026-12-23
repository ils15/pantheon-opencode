/**
 * run-ts-tests.test.mjs — process-level contract of the parallel TypeScript runner.
 *
 * Run: node --test tests/run-ts-tests.test.mjs
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const RUNNER = join(ROOT, 'scripts/run-ts-tests.mjs')

function run(args) {
  const result = spawnSync(process.execPath, [RUNNER, ...args], { cwd: ROOT, encoding: 'utf8' })
  assert.ok(!result.error, `runner must start: ${result.error?.message}`)
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

function withFiles(files, fn) {
  const dir = mkdtempSync(join(ROOT, 'tests/.ts-runner-selftest-'))
  try {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
    fn(`tests/${basename(dir)}/*.test.ts`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('fails when no file matches', () => {
  const { status, output } = run(['tests/.no-such-dir-xyz/*.test.ts'])
  assert.equal(status, 1)
  assert.match(output, /matched 0 test files/)
})

test('runs every file, shows the output of the failing one and exits non-zero', () => {
  const files = {
    'a-fails.test.ts': "console.log('detail-from-a'); process.exit(3)\n",
    'b-passes.test.ts': 'const n: number = 1\nif (n !== 1) process.exit(1)\n',
    'c-killed.test.ts': "process.kill(process.pid, 'SIGKILL')\n",
  }
  withFiles(files, (glob) => {
    const { status, output } = run([glob])
    assert.equal(status, 1)
    assert.match(output, /detail-from-a/)
    assert.match(output, /1 passed, 2 failed/)
    assert.match(output, /a-fails\.test\.ts \(exit 3\)/)
    assert.match(output, /c-killed\.test\.ts \((SIGKILL|exit 137)\)/)
  })
})

test('exits zero when every file passes', () => {
  withFiles({ 'ok.test.ts': 'export {}\n' }, (glob) => {
    const { status, output } = run([glob])
    assert.equal(status, 0, output)
    assert.match(output, /1 passed, 0 failed/)
  })
})

test('npm run test:ts covers every tests/pantheon/*.test.ts through this runner', () => {
  const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  assert.equal(scripts['test:ts'], "node scripts/run-ts-tests.mjs 'tests/pantheon/*.test.ts'")
})
