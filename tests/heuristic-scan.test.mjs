import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { scan } from '../scripts/heuristic-scan.mjs'

const SCRIPT = fileURLToPath(new URL('../scripts/heuristic-scan.mjs', import.meta.url))

function project(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-scan-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
      { cwd: dir, stdio: 'pipe' },
    )
  mkdirSync(join(dir, 'src'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  git('init', '-q')
  git('add', '-A')
  git('commit', '-qm', 'start')
  return dir
}

test('only changed files are scanned, and each finding names its line', (t) => {
  const dir = project(t, { 'src/old.ts': '// TODO: fix this\n', 'src/new.ts': 'export {}\n' })
  writeFileSync(join(dir, 'src/new.ts'), 'export {}\ndebugger\n')
  const result = scan(dir)
  assert.equal(result.files, 1)
  assert.deepEqual(result.notes, ['src/new.ts:2 debugger statement'])
  assert.equal(result.verdict, 'APPROVED')
  assert.equal(scan(dir, { all: true }).files, 2)
})

test('a merge conflict blocks, and the exit code says so', (t) => {
  const dir = project(t, { 'src/a.py': `${'<'.repeat(7)} HEAD\nx = 1\n` })
  assert.equal(scan(dir).verdict, 'BLOCKING')
  const run = spawnSync(process.execPath, [SCRIPT, `--path=${dir}`], { encoding: 'utf8' })
  assert.equal(run.status, 1)
  assert.match(run.stdout, /src\/a\.py:1 unresolved merge conflict/)
})

test('a folder outside git is scanned whole', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-scan-plain-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'a.js'), 'let x = 1\n')
  assert.deepEqual([scan(dir).files, scan(dir).score], [1, 100])
})

test('the audit command points at this script through a placeholder the plugin fills', () => {
  const command = readFileSync(new URL('../commands/pantheon-audit.md', import.meta.url), 'utf8')
  assert.match(command, /node "\{\{PANTHEON_SCRIPTS\}\}\/heuristic-scan\.mjs"/)
})
