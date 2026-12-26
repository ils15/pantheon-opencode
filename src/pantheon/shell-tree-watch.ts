/**
 * What a shell call really changed, for the agents held to certain files.
 *
 * The checks before a call read the command's text, so a script that writes
 * files passes them. Git knows better: the changed files are listed before and
 * after the call, and the agent is told about the ones outside its limits while
 * it can still undo them. This informs and never blocks, because a build may
 * touch files nobody meant to keep.
 *
 * Only calls of `@themis` and of workers with declared files are compared, and
 * only when no other worker shares the checkout, since git cannot say who wrote
 * a file.
 *
 * @module shell-tree-watch
 */

import { execFile } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { listActiveWorkers } from './active-workers.ts'
import { checkFileLease, getFileLease } from './file-leases.ts'

const STATUS_TIMEOUT_MS = 2_000
const MAX_PENDING = 64
const MAX_LISTED = 10

type Snapshot = ReadonlyMap<string, string>

interface Watch {
  readonly rootDir: string
  readonly before: Snapshot
}

function gitStatus(cwd: string): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(
      'git',
      ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '-uall', '--no-renames'],
      { cwd, timeout: STATUS_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => done(error ? undefined : stdout),
    )
  })
}

/** What identifies a file's content on disk, whatever git's index says about it. */
export function fileStamp(rootDir: string, path: string): string {
  try {
    const stat = lstatSync(join(rootDir, path))
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return 'absent'
  }
}

/**
 * Changed paths with a fingerprint, so a second change to a dirty file shows.
 * Staging or unstaging a file changes nothing in it, so it does not count.
 */
export async function snapshot(rootDir: string): Promise<Snapshot | undefined> {
  const status = await gitStatus(rootDir)
  if (status === undefined) return undefined
  const files = new Map<string, string>()
  for (const entry of status.split('\0')) {
    if (entry.length < 4) continue
    const path = entry.slice(3)
    files.set(path, fileStamp(rootDir, path))
  }
  return files
}

export function changedPaths(before: Snapshot, after: Snapshot): string[] {
  const paths = new Set([...before.keys(), ...after.keys()])
  return [...paths].filter((path) => before.get(path) !== after.get(path)).sort()
}

export interface ShellTreeWatch {
  before(call: {
    readonly callID: string
    readonly sessionID: string
    readonly agent: string
    readonly rootDir: string
  }): Promise<void>
  /** Notice to add to the call's result, or `undefined` when there is nothing to say. */
  after(call: { readonly callID: string; readonly sessionID: string }): Promise<string | undefined>
}

export function createShellTreeWatch(): ShellTreeWatch {
  const pending = new Map<string, Watch>()

  return {
    async before({ callID, sessionID, agent, rootDir }) {
      const lease = getFileLease(sessionID)
      if (callID === '' || (agent !== 'themis' && lease === undefined)) return
      const root = lease?.rootDir ?? rootDir
      const shared = listActiveWorkers().some(
        (worker) => worker.sessionID !== sessionID && worker.rootDir === root,
      )
      if (shared) return
      const state = await snapshot(root)
      if (state === undefined) return
      pending.set(callID, { rootDir: root, before: state })
      if (pending.size > MAX_PENDING) pending.delete([...pending.keys()][0] ?? '')
    },

    async after({ callID, sessionID }) {
      const watch = pending.get(callID)
      if (watch === undefined) return undefined
      pending.delete(callID)
      const now = await snapshot(watch.rootDir)
      if (now === undefined) return undefined
      const lease = getFileLease(sessionID)
      const outside = changedPaths(watch.before, now).filter(
        (path) =>
          lease === undefined || !checkFileLease(sessionID, join(watch.rootDir, path)).allowed,
      )
      if (outside.length === 0) return undefined
      const listed = outside.slice(0, MAX_LISTED).join(', ')
      const more = outside.length > MAX_LISTED ? ` and ${outside.length - MAX_LISTED} more` : ''
      const files = `${listed}${more}`
      return lease === undefined
        ? `[Pantheon] This command changed files, and a reviewer changes none: ${files}. ` +
            'Name them in your report so they can be undone.'
        : `[Pantheon] This command changed files outside your step: ${files}. ` +
            'Undo what you did not mean to change, and name the rest in your report.'
    },
  }
}

/** Append `notice` to a tool result the model reads, keeping its shape. */
export function appendResultNotice(event: unknown, notice: string): void {
  const result = (event as { result?: unknown } | null)?.result
  if (result === null || typeof result !== 'object') return
  const target = result as { content?: unknown; output?: unknown }
  if (Array.isArray(target.content)) {
    target.content = [...target.content, { type: 'text', text: notice }]
  } else if (typeof target.content === 'string') {
    target.content = `${target.content}\n${notice}`
  } else if (typeof target.output === 'string') {
    target.output = `${target.output}\n${notice}`
  }
}
