/** `@iris` and `@themis` cannot write source through the shell. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { acquireFileLease, releaseFileLease } from '../../src/pantheon/file-leases.ts'
import {
  assertRoleShellCall,
  READ_ONLY_SHELL_AGENTS,
  reviewCommandDenial,
} from '../../src/pantheon/shell-role-guard.ts'
import { appendResultNotice, createShellTreeWatch } from '../../src/pantheon/shell-tree-watch.ts'

const roster = JSON.parse(
  readFileSync(new URL('../../src/agents/roster.json', import.meta.url), 'utf8'),
).agents as Record<string, { permission: Record<string, unknown> }>

test('the guarded agents are the ones the roster lets run commands but not edit', () => {
  const expected = Object.keys(roster).filter(
    (id) => roster[id]?.permission.edit === 'deny' && roster[id]?.permission.shell !== 'deny',
  )
  assert.deepEqual([...READ_ONLY_SHELL_AGENTS].sort(), expected.sort())
})

/** Run the guard and return what the host was asked to allow. */
async function asked(agent: string, command: string, workdir?: string): Promise<string[]> {
  const files: string[] = []
  await assertRoleShellCall({
    agent,
    command,
    ...(workdir === undefined ? {} : { workdir }),
    baseDir: '/repo',
    context: {},
    gate: async (_context, _base, wanted) => {
      files.push(...wanted)
    },
  })
  return files
}

test('files a command writes go through the edit permission of the agent', async () => {
  assert.deepEqual(await asked('iris', 'git log > docs/a.md'), ['/repo/docs/a.md'])
  assert.deepEqual(await asked('iris', "cat > src/a.ts <<'EOF'\nx\nEOF"), ['/repo/src/a.ts'])
  assert.deepEqual(await asked('iris', 'echo x > a.ts', 'src'), ['/repo/src/a.ts'])
  assert.deepEqual(await asked('themis', 'cd src && touch a.ts'), ['/repo/src/a.ts'])
  assert.deepEqual(await asked('themis', 'env A=1 dd if=x of=src/a.ts'), ['/repo/src/a.ts'])
  assert.deepEqual(await asked('themis', "bash -c 'cp x src/a.ts'"), ['/repo/src/a.ts'])
})

test('scratch files, /dev/null and the other agents are not asked about', async () => {
  assert.deepEqual(await asked('themis', 'npm test > /tmp/out.txt 2>/dev/null'), [])
  assert.deepEqual(await asked('themis', 'git diff --stat | head -5'), [])
  assert.deepEqual(
    await asked('themis', "node <<'EOF'\nconsole.log([1].map((x) => x + 1))\nEOF"),
    [],
  )
  assert.deepEqual(
    await asked('themis', 'TMP=$(mktemp -d); node server.js > $TMP/server.log 2>&1 & sleep 1'),
    [],
  )
  assert.deepEqual(await asked('brontes', 'echo x > src/a.ts'), [])
})

test('a refusal says which file and who should change it', async () => {
  await assert.rejects(
    assertRoleShellCall({
      agent: 'iris',
      command: 'echo x > src/a.ts',
      baseDir: '/repo',
      context: {},
      gate: async () => {
        throw new Error('Permission denied: edit')
      },
    }),
    /'iris' may not write src\/a\.ts.*agent that owns the file/s,
  )
})

test('a reviewer runs checks and reads git, but changes neither files nor history', () => {
  for (const command of [
    'git checkout -b x',
    'git -C sub reset --hard',
    'git stash',
    'npm test && git commit -am x',
    'npx biome check --write src',
    'npx eslint --fix src',
    'ruff format src',
    'black src',
    'GIT_DIR=x git apply fix.patch',
  ]) {
    assert.match(reviewCommandDenial(command) ?? '', /reviewer only reads/, command)
  }
  for (const command of [
    'git diff main..HEAD',
    'git show HEAD:src/a.ts',
    'git stash list',
    'git worktree list',
    'npx biome check src',
    'npx eslint --fix-dry-run src',
    'ruff format --check src',
    'npm test -- tests/a.test.ts',
  ]) {
    assert.equal(reviewCommandDenial(command), undefined, command)
  }
})

test('files a script changed outside the role or the step are named to the agent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-tree-'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
  try {
    git('init')
    writeFileSync(join(dir, 'mine.ts'), 'a')
    writeFileSync(join(dir, 'other.ts'), 'a')
    git('add', '-A')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'i')
    writeFileSync(join(dir, 'other.ts'), 'already dirty')

    const watch = createShellTreeWatch()
    const run = async (agent: string, sessionID: string, change: () => void) => {
      await watch.before({ callID: 'c', sessionID, agent, rootDir: dir })
      change()
      return watch.after({ callID: 'c', sessionID })
    }

    assert.equal(await run('themis', 'ses_r', () => {}), undefined)
    const review = await run('themis', 'ses_r', () => writeFileSync(join(dir, 'new.ts'), 'x'))
    assert.match(review ?? '', /reviewer changes none: new\.ts\./)
    // A file that was already dirty and changes again counts too.
    const again = await run('themis', 'ses_r', () => writeFileSync(join(dir, 'other.ts'), 'yy'))
    assert.match(again ?? '', /other\.ts/)

    acquireFileLease('ses_w', { role: 'brontes', ownedFiles: ['mine.ts'], rootDir: dir })
    const own = await run('brontes', 'ses_w', () => writeFileSync(join(dir, 'mine.ts'), 'zz'))
    assert.equal(own, undefined)
    const outside = await run('brontes', 'ses_w', () => writeFileSync(join(dir, 'new.ts'), 'yyy'))
    assert.match(outside ?? '', /outside your step: new\.ts\./)

    const free = await run('brontes', 'ses_free', () => writeFileSync(join(dir, 'new.ts'), '1'))
    assert.equal(free, undefined, 'an agent with no declared files is not compared')
  } finally {
    releaseFileLease('ses_w')
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the notice joins the result in the shape it has', () => {
  const parts = { result: { content: [{ type: 'text', text: 'ok' }] } }
  appendResultNotice(parts, 'n')
  assert.deepEqual(parts.result.content.at(-1), { type: 'text', text: 'n' })
  const plain = { result: { content: 'ok' } }
  appendResultNotice(plain, 'n')
  assert.equal(plain.result.content, 'ok\nn')
})
