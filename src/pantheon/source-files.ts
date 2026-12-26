/**
 * Lists the source files of a project and keeps a long scan from freezing the
 * host: the plugin runs inside OpenCode's process, so a synchronous walk over
 * a large project stops every conversation until it ends.
 */

import { execFile } from 'node:child_process'
import { lstatSync, type Stats } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { extname, join, relative, resolve } from 'node:path'

/** Folders nobody searches, for projects without git. Git projects use their own ignore rules. */
const SKIPPED_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '__pycache__',
])

export const MAX_SOURCE_FILES = 50_000
/** Bundles and generated files: slow to read, and nobody looks for a symbol there. */
export const MAX_SOURCE_BYTES = 1_000_000

const SLICE_MS = 12

/** Gives the host its turn when this scan has used up its slice. */
export function createHostBreaks(): () => Promise<void> {
  let since = performance.now()
  return async () => {
    if (performance.now() - since < SLICE_MS) return
    await new Promise<void>((done) => setImmediate(done))
    since = performance.now()
  }
}

function git(root: string, args: readonly string[]): Promise<string[] | undefined> {
  return new Promise((done) => {
    execFile(
      'git',
      ['--literal-pathspecs', 'ls-files', '-z', ...args],
      { cwd: root, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } },
      (error, stdout) => done(error ? undefined : stdout.split('\0').filter(Boolean)),
    )
  })
}

/** What git tracks plus what is new and not ignored; `undefined` outside git. */
async function gitFiles(root: string, scope: string): Promise<string[] | undefined> {
  const [tracked, added] = await Promise.all([
    git(root, ['--cached', '--recurse-submodules', '--', scope]),
    git(root, ['--others', '--exclude-standard', '--', scope]),
  ])
  if (!tracked || !added) return undefined
  const files = new Set([...tracked, ...added])
  // A folder asked for by name is searched even when git ignores it.
  return files.size === 0 && scope !== '.' ? undefined : [...files]
}

async function walkedFiles(root: string, scope: string): Promise<string[]> {
  const found: string[] = []
  const pending = [resolve(root, scope)]
  for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.name.startsWith('.') || SKIPPED_DIRS.has(entry.name)) continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) pending.push(path)
      else if (entry.isFile()) found.push(relative(root, path))
    }
    if (found.length > MAX_SOURCE_FILES * 4) break
  }
  return found
}

/** Its details when it is a file of its own: a link could lead outside the project. */
export function plainFile(path: string): Stats | undefined {
  try {
    const found = lstatSync(path)
    return found.isFile() ? found : undefined
  } catch {
    return undefined
  }
}

export interface SourceFiles {
  /** Paths relative to the root, with `/`, sorted. */
  readonly files: string[]
  /** The project has more than {@link MAX_SOURCE_FILES} source files. */
  readonly truncated: boolean
}

/**
 * Source files under `scope` (a folder or a file, relative to `root`). A path
 * may be a link that git tracks: check with {@link plainFile} before reading.
 */
export async function listSourceFiles(
  root: string,
  scope: string,
  extensions: ReadonlySet<string>,
): Promise<SourceFiles> {
  const target = await stat(resolve(root, scope))
  if (target.isFile()) return { files: [scope.replace(/\\/g, '/')], truncated: false }
  const listed = (await gitFiles(root, scope)) ?? (await walkedFiles(root, scope))
  const files = listed
    .map((path) => path.replace(/\\/g, '/'))
    .filter((path) => extensions.has(extname(path).toLowerCase()) && !path.startsWith('.pantheon/'))
    .sort()
  return { files: files.slice(0, MAX_SOURCE_FILES), truncated: files.length > MAX_SOURCE_FILES }
}
