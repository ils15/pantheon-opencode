#!/usr/bin/env node
/**
 * Fails when a module under src/pantheon is reached by no shipped entry point.
 *
 * Such a module passes its own unit tests, ships in the package and gets
 * described in docs, yet no user can ever run it. This check makes that state
 * visible at review time instead of in an audit months later.
 *
 * KNOWN_UNWIRED is a ratchet: it lists what already existed when the check was
 * added. An entry that gets wired up or deleted must leave the list, and adding
 * one is a decision a reviewer sees in the diff.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ENTRY_POINTS = [
  'src/plugin.ts',
  'src/pantheon/local-decision-router.ts',
  // Bundled by scripts/build-decision-router.mjs, which names them as paths, not imports.
  'src/pantheon/decision-budget.ts',
  'src/pantheon/decision-egress.ts',
  'src/mcp/pantheon-mcp-server.mjs',
  'src/plugins/tui/src/index.tsx',
  'src/plugins/tui/gui/init.js',
]

export const KNOWN_UNWIRED = [
  'src/pantheon/a2a-adapter.ts',
  'src/pantheon/best-of-n.ts',
  'src/pantheon/command-normalizer.ts',
  'src/pantheon/counsel-tiers.ts',
  'src/pantheon/decision-points/p10-claims.ts',
  'src/pantheon/decision-points/p4-memory.ts',
  'src/pantheon/decision-points/p5-themis-verify.ts',
  'src/pantheon/decision-points/p6-council.ts',
  'src/pantheon/decision-policy.ts',
  'src/pantheon/host-decision-routing.ts',
  'src/pantheon/plugin-once.ts',
  'src/pantheon/route-validation.ts',
  'src/pantheon/swe-eval-harness.ts',
  'src/pantheon/teamwork-orchestration.ts',
  'src/pantheon/token-metrics.ts',
  'src/pantheon/tui-version-check.ts',
  'src/pantheon/update-notifier.ts',
]

const SOURCE = /(?<!\.d)\.(ts|tsx|mts|mjs|js)$/
const IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*|\bnew URL\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g

function sourceFiles(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path)
    return SOURCE.test(entry.name) ? [path] : []
  })
}

function resolveImport(from, specifier) {
  const base = resolve(dirname(from), specifier)
  const stem = base.replace(/\.(js|jsx|mjs)$/, '')
  const candidates = [base, `${stem}.ts`, `${stem}.tsx`, `${base}.ts`, `${base}.tsx`]
  candidates.push(`${base}.js`, `${base}.mjs`, join(base, 'index.ts'), join(base, 'index.js'))
  return candidates.find((path) => existsSync(path) && statSync(path).isFile())
}

/** Modules under src/pantheon that no entry point or script imports, directly or not. */
export function findUnwiredModules(root, entryPoints = ENTRY_POINTS) {
  const queue = [
    ...entryPoints.map((path) => resolve(root, path)),
    ...sourceFiles(join(root, 'scripts')),
  ]
  const reached = new Set()
  while (queue.length > 0) {
    const file = queue.pop()
    if (reached.has(file) || !existsSync(file)) continue
    reached.add(file)
    // Comments are not stripped: an import quoted in one hides a finding, it never invents one.
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const target = resolveImport(file, specifier)
      if (target) queue.push(target)
    }
  }
  return sourceFiles(join(root, 'src', 'pantheon'))
    .filter((file) => !reached.has(file))
    .map((file) => relative(root, file).split(sep).join('/'))
    .sort()
}

/** Compare with the ratchet. Returns one message per problem. */
export function checkUnwired(unwired, known = KNOWN_UNWIRED) {
  return [
    ...unwired
      .filter((path) => !known.includes(path))
      .map((path) => `${path}: nothing shipped imports it. Wire it to an entry point or drop it.`),
    ...known
      .filter((path) => !unwired.includes(path))
      .map((path) => `${path}: now wired or deleted. Remove it from KNOWN_UNWIRED.`),
  ]
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const problems = checkUnwired(findUnwiredModules(root))
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) process.exitCode = 1
  else console.log(`check:unwired OK (${KNOWN_UNWIRED.length} known unwired modules, none new).`)
}
