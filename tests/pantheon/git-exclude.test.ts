import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { keepPantheonOutOfGit } from '../../src/pantheon/git-exclude.ts'

async function inFolder(work: (dir: string, git: (...args: string[]) => string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-exclude-'))
  try {
    mkdirSync(join(dir, '.pantheon', 'ledger'), { recursive: true })
    writeFileSync(join(dir, '.pantheon', 'ledger', 'step-ledger.json'), '{}')
    await work(dir, (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('the folder leaves git status once, and .gitignore is not touched', async () => {
  await inFolder(async (dir, git) => {
    git('init', '-q')
    writeFileSync(join(dir, 'a.txt'), 'a')
    writeFileSync(join(dir, '.git', 'info', 'exclude'), 'mine.txt')
    assert.equal(await keepPantheonOutOfGit(dir), true)
    assert.equal(git('status', '--porcelain').trim(), '?? a.txt')
    assert.equal(await keepPantheonOutOfGit(dir), false)
    assert.equal(
      readFileSync(join(dir, '.git', 'info', 'exclude'), 'utf8'),
      "mine.txt\n# Pantheon's plans, memories and logs\n.pantheon/\n",
    )
  })
})

test('nothing changes outside git, with a rule of your own, or when the project commits the folder', async () => {
  await inFolder(async (dir) => {
    assert.equal(await keepPantheonOutOfGit(dir), false)
  })
  await inFolder(async (dir, git) => {
    git('init', '-q')
    writeFileSync(join(dir, '.gitignore'), '.pantheon/*\n')
    assert.equal(await keepPantheonOutOfGit(dir), false)
  })
  await inFolder(async (dir, git) => {
    git('init', '-q')
    writeFileSync(join(dir, '.pantheon', 'overrides.json'), '{}')
    git('add', '.pantheon/overrides.json')
    assert.equal(await keepPantheonOutOfGit(dir), false)
  })
})
