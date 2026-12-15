#!/usr/bin/env node

/**
 * validate-workflows.mjs — CI gate for declarative workflow manifests (PR9).
 *
 * Validates every manifest JSON with the same validator the plugin loader
 * uses (`src/pantheon/declarative-workflows.ts`): schema shape, roster /
 * ephemeral-archetype membership, duplicate stages, unknown dependencies,
 * DAG cycles, the closed precondition vocabulary, and gate kinds.
 *
 * Default directories: `src/workflows/` (shipped manifests, when present)
 * and `tests/fixtures/workflows/` (the example fixture). Pass one or more
 * directory paths to validate those instead:
 *
 *   node scripts/validate-workflows.mjs [dir ...]
 *
 * Wired into `check:generated` via the `check:workflows` npm script.
 * Requires Node >= 26.3 (repo engines) for native TypeScript stripping; when
 * the direct import is unavailable it re-execs once through tsx if present.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const argvDirs = process.argv.slice(2).map((arg) => resolve(ROOT, arg))
const dirs =
  argvDirs.length > 0
    ? argvDirs
    : [join(ROOT, 'src', 'workflows'), join(ROOT, 'tests', 'fixtures', 'workflows')]

let mod
try {
  mod = await import('../src/pantheon/declarative-workflows.ts')
} catch (error) {
  if (process.env.PANTHEON_VALIDATE_WORKFLOWS_VIA_TSX === '1') throw error
  const tsxCli = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  if (!existsSync(tsxCli)) {
    console.error(
      `[FAIL] cannot import declarative-workflows.ts and tsx is not installed: ${error.message}`,
    )
    process.exit(1)
  }
  const rerun = spawnSync(
    process.execPath,
    ['--import', 'tsx', fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, PANTHEON_VALIDATE_WORKFLOWS_VIA_TSX: '1' },
    },
  )
  process.exit(rerun.status ?? 1)
}

const { loadWorkflowManifestFile } = mod

let failures = 0
let checked = 0
const seenIds = new Map()

for (const dir of dirs) {
  if (!existsSync(dir)) {
    if (argvDirs.length > 0) {
      console.error(`[FAIL] directory not found: ${dir}`)
      failures++
    }
    continue
  }
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
  for (const file of files) {
    const filePath = join(dir, file)
    checked++
    const result = loadWorkflowManifestFile(filePath)
    if (!result.ok || result.manifest === undefined) {
      failures++
      console.error(`[FAIL] ${filePath}`)
      for (const err of result.errors) console.error(`  - ${err}`)
      continue
    }
    const previous = seenIds.get(result.manifest.id)
    if (previous !== undefined) {
      failures++
      console.error(
        `[FAIL] ${filePath}: duplicate workflow id '${result.manifest.id}' (also in ${previous})`,
      )
      continue
    }
    seenIds.set(result.manifest.id, filePath)
    console.log(`[OK] ${filePath} — ${result.manifest.id} v${result.manifest.version}`)
  }
}

if (checked === 0) {
  console.error('[FAIL] no workflow manifests found to validate')
  process.exit(1)
}
if (failures > 0) {
  console.error(`[FAIL] ${failures} workflow manifest problem(s) across ${checked} file(s)`)
  process.exit(1)
}
console.log(`[OK] ${checked} workflow manifest(s) valid`)
