/**
 * Shell limits for the agents that may run commands but not change source.
 *
 * `edit: deny` stops the edit tools only: with an open shell, `@iris` and
 * `@themis` could still write a file with `echo … > src/app.ts`. The files a
 * command names go through the host's own `edit` permission, so the agent's
 * notes paths and the user's rules apply here exactly as they do to an edit.
 *
 * `@iris` is also held to `git` and `gh` by native rules (role-permissions.ts).
 * `@themis` runs any check it needs, but nothing that rewrites the tree.
 *
 * @module shell-role-guard
 */

import { tmpdir } from 'node:os'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { EditPermissionGate } from './host-edit-permission.ts'
import { extractShellWriteTargets, listShellCommands } from './shell-write-guard.ts'

/** Agents whose roster entry denies `edit` and leaves the shell open. */
export const READ_ONLY_SHELL_AGENTS: ReadonlySet<string> = new Set(['iris', 'themis'])

/** Git subcommands that change files, the index, history or the remote. */
const GIT_CHANGES: ReadonlySet<string> = new Set([
  'add',
  'am',
  'apply',
  'checkout',
  'cherry-pick',
  'clean',
  'commit',
  'merge',
  'mv',
  'pull',
  'push',
  'rebase',
  'reset',
  'restore',
  'revert',
  'rm',
  'switch',
])
const GIT_OPTIONS_WITH_VALUE: ReadonlySet<string> = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
])
/** Formatters that rewrite files unless asked to only check. */
const REWRITES_BY_DEFAULT: ReadonlyArray<readonly string[]> = [
  ['ruff', 'format'],
  ['black'],
  ['isort'],
  ['cargo', 'fmt'],
]
const CHECK_ONLY = /^--(?:check|diff|check-only)$/
const FIX_FLAG = /^(?:--(?:fix|write|apply|apply-unsafe|unsafe-fixes|in-place)(?:=.*)?)$/

function gitChange(args: readonly string[]): string | undefined {
  let i = 0
  while (i < args.length && (args[i] ?? '').startsWith('-')) {
    i += GIT_OPTIONS_WITH_VALUE.has(args[i] ?? '') ? 2 : 1
  }
  const sub = args[i]
  if (sub === undefined) return undefined
  const next = args[i + 1]
  if (GIT_CHANGES.has(sub)) return `git ${sub}`
  if (sub === 'stash' && next !== 'list' && next !== 'show') return 'git stash'
  if (sub === 'worktree' && next !== 'list') return `git worktree ${next ?? ''}`.trim()
  return undefined
}

/** Why `@themis` may not run `command`, or `undefined` when it may. */
export function reviewCommandDenial(command: string): string | undefined {
  for (const [name = '', ...args] of listShellCommands(command)) {
    const change =
      name === 'git'
        ? gitChange(args)
        : (args.find((arg) => FIX_FLAG.test(arg)) ??
          REWRITES_BY_DEFAULT.find(
            ([tool, sub]) =>
              name === tool &&
              (sub === undefined || args[0] === sub) &&
              !args.some((arg) => CHECK_ONLY.test(arg)),
          )?.join(' '))
    if (change !== undefined) {
      return (
        `shell denied: \`${change}\` changes files or history, and a reviewer only reads and runs ` +
        'checks. Report what you found; the agent that owns the files applies the fix.'
      )
    }
  }
  return undefined
}

function insideTemp(path: string): boolean {
  return [tmpdir(), '/tmp', '/var/tmp'].some((dir) => {
    const rel = relative(dir, path)
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
  })
}

/** Directory the command's relative paths start from. */
function startingDirectory(baseDir: string, workdir: unknown, command: string): string {
  const dir = typeof workdir === 'string' && workdir.trim() !== '' ? workdir : '.'
  const base = resolve(baseDir, dir)
  const [first] = listShellCommands(command)
  return first?.[0] === 'cd' && first[1] !== undefined ? resolve(base, first[1]) : base
}

/**
 * Reject a shell call of a read-only agent that would write a file it may not
 * edit. The host's rejection names the rule; the message here says what to do.
 */
export async function assertRoleShellCall(options: {
  readonly agent: string
  readonly command: string
  readonly workdir?: unknown
  readonly baseDir: string
  readonly context: unknown
  readonly gate: EditPermissionGate
}): Promise<void> {
  const { agent, command, baseDir, context, gate } = options
  if (!READ_ONLY_SHELL_AGENTS.has(agent)) return
  if (agent === 'themis') {
    const denial = reviewCommandDenial(command)
    if (denial !== undefined) throw new Error(denial)
  }
  const start = startingDirectory(baseDir, options.workdir, command)
  const files = extractShellWriteTargets(command)
    .map((target) => resolve(start, target))
    .filter((path) => !insideTemp(path) && !path.startsWith('/dev/'))
  if (files.length === 0) return
  try {
    await gate(context, baseDir, files)
  } catch (error) {
    throw new Error(
      `shell denied: '${agent}' may not write ${files.map((file) => relative(baseDir, file) || file).join(', ')}. ` +
        'Leave the change to the agent that owns the file.',
      { cause: error },
    )
  }
}
