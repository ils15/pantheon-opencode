/**
 * Keeps `.pantheon/` out of the user's commits. Plans, memories and logs showed
 * up as new files, and one `git add -A` was enough to publish them.
 */

import { execFile } from 'node:child_process'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

const RULE = '.pantheon/'

function git(cwd: string, args: readonly string[]): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    execFile('git', [...args], { cwd, timeout: 5_000 }, (error, stdout) => {
      const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0
      done({ code, out: String(stdout).trim() })
    })
  })
}

/**
 * Adds `.pantheon/` to `.git/info/exclude`, git's own private ignore list: it is
 * never committed, and `.gitignore` stays as the team wrote it. Does nothing
 * outside git, where a rule already covers the folder, and where the project
 * commits part of it on purpose. Answers whether the rule was added.
 */
export async function keepPantheonOutOfGit(root: string): Promise<boolean> {
  const ignored = await git(root, ['check-ignore', '-q', `${RULE}ledger/step-ledger.json`])
  // 1 is "not ignored"; anything else is ignored already, or not a git project.
  if (ignored.code !== 1) return false
  const tracked = await git(root, ['ls-files', '--', RULE])
  if (tracked.code !== 0 || tracked.out !== '') return false
  const located = await git(root, ['rev-parse', '--git-path', 'info/exclude'])
  if (located.code !== 0 || located.out === '') return false
  const file = resolve(root, located.out)
  const current = await readFile(file, 'utf8').catch(() => '')
  if (current.split(/\r?\n/).includes(RULE)) return false
  await mkdir(dirname(file), { recursive: true })
  const gap = current === '' || current.endsWith('\n') ? '' : '\n'
  await appendFile(file, `${gap}# Pantheon's plans, memories and logs\n${RULE}\n`, 'utf8')
  return true
}
