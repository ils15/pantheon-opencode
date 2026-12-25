#!/usr/bin/env node
/**
 * Layer 1 of /pantheon-audit: a quick scan with no model call.
 *
 * Usage: node scripts/heuristic-scan.mjs [--path=<dir>] [--all]
 *
 * It looks at the files changed since the last commit, or at the whole project
 * with --all or when nothing changed. It runs the project's own linter, when it
 * has one, and flags patterns worth a second look. Exit code 1 means BLOCKING.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_FILES = 200
const MAX_BYTES = 512 * 1024
const BLOCKING_BELOW = 60
const JS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'])
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'venv', '__pycache__', 'coverage'])

/** `blocking` patterns fail the scan alone; the others only cost points. */
const PATTERNS = [
  { test: /^(?:<{7} |>{7} )/, label: 'unresolved merge conflict', blocking: true },
  { test: /(?:\/\/|#) ?TODO:? (?:fix|implement|add|remove)\b/i, label: 'generic TODO' },
  {
    test: /(?:\/\/|#) (?:This|A) (?:function|method|class) (?:is used|is responsible|handles)/,
    label: 'comment that repeats the code',
  },
  {
    test: /(?:\/\/|#) (?:Getter|Setter) for |(?:\/\/|#) (?:Initialize|Cleanup)$/,
    label: 'comment that repeats the code',
  },
  { test: /\bdebugger\b;?\s*$/, label: 'debugger statement', js: true },
  { test: /\bexcept\s*:\s*$/, label: 'bare except', py: true },
  { test: /from ['"](?:moment|request)['"]/, label: 'deprecated dependency', js: true },
]

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.split('\0').filter(Boolean) : undefined
}

function changedFiles(root) {
  const changed = git(root, ['diff', '--name-only', '--relative', '-z', 'HEAD', '--', '.'])
  if (changed === undefined) return []
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.']) ?? []
  return [...changed, ...untracked]
}

function walk(root, dir = root, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (found.length >= MAX_FILES) break
    if (entry.name.startsWith('.')) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(root, path, found)
    } else if (entry.isFile() && isSource(entry.name)) found.push(relative(root, path))
  }
  return found
}

const isSource = (name) => JS.has(extname(name)) || extname(name) === '.py'

function lint(name, command, args, root) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout: 30_000 })
  if (result.error) return { note: `${name}: not available`, points: 0 }
  if (result.status === 0) return { note: `${name}: clean`, points: 0 }
  return { note: `${name}: reported problems`, points: 15 }
}

export function scan(target, { all = false } = {}) {
  const root = resolve(target)
  const isFile = (file) => {
    const stat = statSync(join(root, file), { throwIfNoEntry: false })
    return stat?.isFile() === true && stat.size <= MAX_BYTES
  }
  const changed = all ? [] : changedFiles(root).filter((file) => isSource(file) && isFile(file))
  const scope = changed.length > 0 ? 'changed files' : 'project'
  const files = (changed.length > 0 ? changed : walk(root)).slice(0, MAX_FILES)
  const notes = []
  let points = 0
  let blocking = false

  for (const file of files) {
    if (!isFile(file)) continue
    const js = JS.has(extname(file))
    const lines = readFileSync(join(root, file), 'utf8').split('\n')
    for (const [index, line] of lines.entries()) {
      for (const pattern of PATTERNS) {
        if ((pattern.js && !js) || (pattern.py && js) || !pattern.test.test(line)) continue
        notes.push(`${file}:${index + 1} ${pattern.label}`)
        points += 2
        if (pattern.blocking) blocking = true
      }
    }
  }

  const jsFiles = files.filter((file) => JS.has(extname(file)))
  const biome = join(root, 'node_modules', '.bin', 'biome')
  const hasBiome = ['biome.json', 'biome.jsonc'].some((name) => existsSync(join(root, name)))
  const linters = []
  if (jsFiles.length > 0 && hasBiome && existsSync(biome)) {
    linters.push(lint('biome', biome, ['lint', '--no-errors-on-unmatched', ...jsFiles], root))
  }
  const pyFiles = files.filter((file) => file.endsWith('.py'))
  if (pyFiles.length > 0) linters.push(lint('ruff', 'ruff', ['check', ...pyFiles], root))
  for (const result of linters) points += result.points

  const score = Math.max(0, 100 - points)
  return {
    scope,
    files: files.length,
    notes: [...linters.map((result) => result.note), ...notes],
    score,
    verdict: blocking || score < BLOCKING_BELOW ? 'BLOCKING' : 'APPROVED',
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const path = args.find((arg) => arg.startsWith('--path='))?.slice('--path='.length) ?? '.'
  const result = scan(path, { all: args.includes('--all') })
  console.log(`Heuristic scan: ${result.files} file(s), ${result.scope}`)
  for (const note of result.notes) console.log(`- ${note}`)
  console.log(`Score: ${result.score}/100 | Verdict: ${result.verdict}`)
  if (result.verdict === 'BLOCKING') process.exitCode = 1
}
