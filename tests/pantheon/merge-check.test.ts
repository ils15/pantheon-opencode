import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { mergeEphemeralStep } from '../../src/pantheon/ephemeral-merge.ts'
import {
  MERGE_CHECK_ENV,
  planMergeCheck,
  repeatableCheck,
  runMergeCheck,
} from '../../src/pantheon/merge-check.ts'
import {
  createStepLedgerTool,
  readStepLedger,
  updateStepLedger,
} from '../../src/pantheon/step-ledger.ts'

test('only a plain call to a test, lint or type runner is repeated', () => {
  for (const command of [
    'node --test tests/a.test.mjs',
    'CI=1 npm run test:slice -- tests/a.test.ts',
    'pnpm test tests/a.test.ts',
    'npx tsx tests/pantheon/a.test.ts',
    'npx vitest run src/a.test.ts',
    'python3 -m pytest tests/test_a.py -k one -q',
    'pytest tests/test_a.py',
    'ruff check src',
    'biome check src/a.ts',
    'tsc --noEmit',
    'cargo test one',
    'go test ./pkg',
  ]) {
    assert.ok(repeatableCheck(command), command)
  }
  for (const command of [
    '',
    'echo ok',
    'node scripts/deploy.mjs',
    'node -e "process.exit(0)" --test',
    'node --import ./x.mjs --test tests/a.test.mjs',
    'npm run deploy',
    'npm publish',
    'npx some-package --test',
    'npx tsx scripts/release.ts',
    'pytest tests && rm -rf build',
    'pytest tests | tee out.txt',
    'pytest $(cat list)',
    'bash -c "npm test"',
    'NODE_OPTIONS=--import=./x.mjs npm test',
    'biome check --write src',
    'npx jest -u',
    'npx vitest --watch',
    '/tmp/pytest tests',
  ]) {
    assert.equal(repeatableCheck(command), undefined, command)
  }
  assert.deepEqual(repeatableCheck('npx jest a.test.js')?.slice(0, 2), ['npx', '--no-install'])
})

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function write(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), content)
  }
}

/** Two slices whose tests pass alone: `one` renames what the test of `two` still calls. */
async function twoSlices(): Promise<{ parent: string; repo: string }> {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-merge-check-'))
  const repo = join(parent, 'app')
  git(parent, 'init', '-q', '-b', 'main', repo)
  git(repo, 'config', 'user.email', 'check@pantheon.test')
  git(repo, 'config', 'user.name', 'Check')
  write(repo, { '.gitignore': '.pantheon/\n', 'lib.mjs': 'export const price = () => 1\n' })
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'init')
  const base = git(repo, 'rev-parse', 'HEAD')
  const slices = {
    one: {
      'lib.mjs': 'export const cost = () => 1\n',
      'one.test.mjs':
        "import { test } from 'node:test'\nimport { cost } from './lib.mjs'\ntest('one', () => { if (cost() !== 1) throw Error('one') })\n",
    },
    two: {
      'two.test.mjs':
        "import { test } from 'node:test'\nimport * as lib from './lib.mjs'\ntest('two', () => { if (lib.price?.() !== 1) throw Error('price is gone') })\n",
    },
  }
  const ledger = createStepLedgerTool(repo)
  for (const [stepKey, files] of Object.entries(slices)) {
    await ledger.execute(
      { action: 'init_step', stepKey, objective: stepKey, agent: 'brontes' },
      { directory: repo },
    )
    const branch = `pantheon/eph/${stepKey}`
    git(repo, 'checkout', '-q', '-b', branch)
    write(repo, files)
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', stepKey)
    const reviewedSha = git(repo, 'rev-parse', 'HEAD')
    git(repo, 'checkout', '-q', 'main')
    updateStepLedger(repo, (store) => {
      const entry = store.steps[stepKey]
      assert.ok(entry)
      entry.verificationCommand = `node --test ${stepKey}.test.mjs`
      entry.ephemeral = { branch, baseHead: base, verdict: 'APPROVE', reviewedSha }
    })
  }
  return { parent, repo }
}

async function land(repo: string, stepKey: string, extra: Record<string, unknown> = {}) {
  const options = { cwd: repo, stepKey, allowDirty: true, ...extra }
  const preview = await mergeEphemeralStep({ ...options, mode: 'preview' })
  return mergeEphemeralStep({ ...options, mode: 'apply', confirmToken: preview.token })
}

test('a slice that breaks another one already merged is undone, with the branch and the earlier work kept', async () => {
  const { parent, repo } = await twoSlices()
  try {
    const first = await land(repo, 'two')
    assert.equal(first.ok, true, first.message)
    assert.equal(first.check?.status, 'passed')

    const second = await land(repo, 'one')
    assert.equal(second.ok, false)
    assert.equal(second.error, 'check_failed')
    assert.match(String(second.message), /node --test two\.test\.mjs/)
    assert.match(String(second.check?.output), /price is gone/)
    assert.equal(second.treeRestored, true)
    assert.equal(readFileSync(join(repo, 'lib.mjs'), 'utf8'), 'export const price = () => 1\n')
    assert.equal(existsSync(join(repo, 'one.test.mjs')), false)
    assert.equal(existsSync(join(repo, 'two.test.mjs')), true, 'the first slice is still there')
    assert.ok(git(repo, 'rev-parse', '--verify', 'refs/heads/pantheon/eph/one'))
    assert.equal(readStepLedger(repo).steps.one?.ephemeral?.mergedAt, undefined)

    const forced = await land(repo, 'one', { allowFailedCheck: true })
    assert.equal(forced.ok, true)
    assert.equal(readStepLedger(repo).steps.one?.ephemeral?.mergeCheck, 'failed')
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('the user can switch the checks off or name one command; the rest proves nothing and undoes nothing', async () => {
  const { parent, repo } = await twoSlices()
  try {
    const ledger = readStepLedger(repo)
    const base = git(repo, 'rev-parse', 'HEAD')
    const plan = (env: Record<string, string>) => planMergeCheck(ledger, 'one', base, env)
    assert.deepEqual(plan({}), {
      kind: 'run',
      commands: [{ command: 'node --test one.test.mjs', stepKeys: ['one'] }],
    })
    assert.equal(plan({ [MERGE_CHECK_ENV]: 'off' }).kind, 'skip')
    assert.equal(plan({ PANTHEON_AUTO_PERMISSIONS: 'off' }).kind, 'skip')
    const own = plan({ [MERGE_CHECK_ENV]: 'git status' })
    assert.deepEqual(own, { kind: 'run', commands: [{ command: 'git status' }] })
    assert.equal((await runMergeCheck(own, repo)).status, 'passed')

    const run = (command: string, budgetMs?: number) =>
      runMergeCheck({ kind: 'run', commands: [{ command }] }, repo, budgetMs)
    assert.equal((await run('no-such-binary-here')).status, 'not_run')
    assert.equal((await run('git status && git log')).status, 'not_run')
    write(repo, { 'slow.mjs': 'setTimeout(() => {}, 60_000)\n' })
    const startedAt = Date.now()
    assert.equal((await run('node slow.mjs', 300)).status, 'timed_out')
    assert.ok(Date.now() - startedAt < 10_000)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})
