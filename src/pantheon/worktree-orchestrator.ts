/**
 * Native Worktree Orchestration (`worktree-orchestrator.ts`).
 *
 * Implements OpenCode 2.x `WorktreeDefinition` (`ctx.worktree.transform`)
 * enforcing Pantheon's invariant that linked git worktrees live strictly outside
 * the main repository under `<project-parent>/.pantheon-worktrees/<repo-basename>/<task>`
 * (never inside `.pantheon/` or inside the working tree).
 */

import { execFile } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const SAFE_TASK_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/

export interface HostWorktreeCreateInput {
  readonly sourceDirectory: string
  readonly directory: string
  readonly branch?: string
}

export interface HostWorktreeRemoveInput {
  readonly directory: string
  readonly force: boolean
}

export interface HostWorktreeEntry {
  readonly directory: string
  readonly type: 'root' | 'worktree'
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

function sanitizeTaskSlug(raw: string): string {
  const base = basename(raw.trim()).replace(/[^a-zA-Z0-9._-]/g, '-')
  if (!base || !SAFE_TASK_RE.test(base) || base.includes('..')) {
    return `wt-${Date.now()}`
  }
  return base
}

/**
 * Compute the canonical sibling worktree path:
 * `<project-parent>/.pantheon-worktrees/<repo-basename>/<task>`.
 */
export function resolvePantheonWorktreePath(sourceDirectory: string, taskName: string): string {
  const sourceReal = existsSync(sourceDirectory)
    ? realpathSync(resolve(sourceDirectory))
    : resolve(sourceDirectory)
  const parent = dirname(sourceReal)
  const repoName = basename(sourceReal) || 'workspace'
  const taskSlug = sanitizeTaskSlug(taskName)
  return join(parent, '.pantheon-worktrees', repoName, taskSlug)
}

function isInsideOrDotPantheon(sourceDirectory: string, candidate: string): boolean {
  const srcReal = existsSync(sourceDirectory)
    ? realpathSync(resolve(sourceDirectory))
    : resolve(sourceDirectory)
  const candResolved = resolve(candidate)
  return (
    candResolved === srcReal ||
    candResolved.startsWith(`${srcReal}/`) ||
    candResolved.includes('/.pantheon/') ||
    candResolved.includes('\\.pantheon\\')
  )
}

/*
 * Hooks git is expected to run. A repository opts in by setting
 * `core.hooksPath`; that value lives in the SHARED .git/config, so linked
 * worktrees inherit the pointer while `git worktree add` materialises only
 * TRACKED files. When the pointer names a generated/untracked directory, git
 * skips every hook SILENTLY — commitlint and the pre-commit guards never ran in
 * any Pantheon worktree from v1.0 to 2.3.4. Creation is the last cheap moment
 * to fail loudly, so assert it there.
 */
const REQUIRED_WORKTREE_HOOKS = ['commit-msg', 'pre-commit'] as const

async function assertWorktreeHooks(
  source: string,
  targetDir: string,
  signal?: AbortSignal,
): Promise<void> {
  let configured = ''
  try {
    configured = (await runGit(source, ['config', '--get', 'core.hooksPath'], signal)).trim()
  } catch (err: unknown) {
    if (isAbortError(err)) throw err
    // Exit 1 simply means the repository does not opt into git hooks.
    return
  }
  if (!configured) return

  const hooksDir = resolve(
    targetDir,
    (await runGit(targetDir, ['rev-parse', '--git-path', 'hooks'], signal)).trim(),
  )
  const problems: string[] = []
  if (!existsSync(hooksDir)) {
    problems.push(`hooks directory ${hooksDir} does not exist`)
  } else {
    for (const hook of REQUIRED_WORKTREE_HOOKS) {
      const file = join(hooksDir, hook)
      if (!existsSync(file)) {
        problems.push(`${hook} is missing from ${hooksDir}`)
        continue
      }
      try {
        accessSync(file, constants.X_OK)
      } catch {
        problems.push(`${hook} is not executable`)
      }
    }
  }
  if (problems.length === 0) return
  throw new Error(
    `Refusing to create ${targetDir}: git would silently skip its hooks (${problems.join('; ')}). ` +
      `core.hooksPath=${configured} comes from the shared .git/config, but a fresh worktree only ` +
      `contains tracked files. Fix the source checkout (npm run prepare) and create the worktree again.`,
  )
}

async function runGit(cwd: string, args: readonly string[], signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) {
    const abortErr = new Error('Worktree operation aborted')
    abortErr.name = 'AbortError'
    throw abortErr
  }
  const { stdout } = await execFileAsync('git', [...args], {
    cwd,
    signal,
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  })
  return stdout
}

export function createPantheonWorktreeDefinition(): {
  readonly id: string
  readonly create: (
    input: HostWorktreeCreateInput,
    context: { readonly signal: AbortSignal },
  ) => Promise<{ readonly directory: string }>
  readonly remove: (
    input: HostWorktreeRemoveInput,
    context: { readonly signal: AbortSignal },
  ) => Promise<void>
  readonly list: (
    sourceDirectory: string,
    context: { readonly signal: AbortSignal },
  ) => Promise<readonly HostWorktreeEntry[]>
} {
  return {
    id: 'pantheon-worktree',
    create: async (input, context) => {
      const source = resolve(input.sourceDirectory)
      const requestedDir = input.directory ? resolve(input.directory) : ''
      const targetDir =
        !requestedDir || isInsideOrDotPantheon(source, requestedDir)
          ? resolvePantheonWorktreePath(source, basename(requestedDir) || `wt-${Date.now()}`)
          : requestedDir

      if (input.branch && (!SAFE_TASK_RE.test(input.branch) || input.branch.startsWith('-'))) {
        throw new Error(`Unsafe git ref "${input.branch}" for worktree creation`)
      }

      mkdirSync(dirname(targetDir), { recursive: true })
      const args = ['worktree', 'add', '--detach', targetDir]
      if (input.branch) args.push(input.branch)
      await runGit(source, args, context.signal)
      try {
        await assertWorktreeHooks(source, targetDir, context.signal)
      } catch (err: unknown) {
        if (isAbortError(err)) throw err
        // Never leave a lane behind that would commit unguarded.
        if (existsSync(targetDir)) {
          try {
            await runGit(source, ['worktree', 'remove', '--force', targetDir], context.signal)
          } catch {
            // Preserve the assertion error: it is the actionable one.
          }
        }
        throw err
      }
      return { directory: existsSync(targetDir) ? realpathSync(targetDir) : targetDir }
    },
    remove: async (input, context) => {
      const dir = resolve(input.directory)
      const parent = dirname(dir)
      const args = ['worktree', 'remove']
      if (input.force) args.push('--force')
      args.push(dir)
      try {
        await runGit(existsSync(dir) ? dir : parent, args, context.signal)
      } catch (err: unknown) {
        if (isAbortError(err)) throw err
        throw err
      }
    },
    list: async (sourceDirectory, context) => {
      const source = resolve(sourceDirectory)
      const raw = await runGit(source, ['worktree', 'list', '--porcelain'], context.signal)
      const entries: HostWorktreeEntry[] = []
      const srcReal = existsSync(source) ? realpathSync(source) : source
      for (const line of raw.split(/\r?\n/)) {
        if (!line.startsWith('worktree ')) continue
        const wtPath = line.slice('worktree '.length).trim()
        if (!wtPath) continue
        const wtReal = existsSync(wtPath) ? realpathSync(wtPath) : wtPath
        entries.push({
          directory: wtReal,
          type: wtReal === srcReal ? 'root' : 'worktree',
        })
      }
      return entries
    },
  }
}
