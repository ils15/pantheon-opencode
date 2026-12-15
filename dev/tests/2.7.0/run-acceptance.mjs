#!/usr/bin/env node
/**
 * 2.7.0 acceptance runner.
 *
 * Runs every check in `checks/`, prints one line per assertion and negative
 * control, writes `REPORT.md`, and exits non-zero on any failure.
 *
 * Evidence levels are fixed and printed, never inferred:
 *   in-process     — the real repo modules run in this Node process
 *   scratch-mutant — a scratch COPY of a real module is broken on purpose and
 *                    the same assertion must go RED
 *   host           — a real OpenCode host binary loads the plugin; no model
 *                    is called at all. SKIP is never PASS.
 *
 * Usage:
 *   node dev/tests/2.7.0/run-acceptance.mjs
 *   PANTHEON_ACCEPTANCE_HOST=1 node dev/tests/2.7.0/run-acceptance.mjs
 *   node dev/tests/2.7.0/run-acceptance.mjs --host
 *   node dev/tests/2.7.0/run-acceptance.mjs --in-process
 *
 * `--host` is the CLI equivalent of `PANTHEON_ACCEPTANCE_HOST=1`. The host
 * binary is `PANTHEON_ACCEPTANCE_OPENCODE_BIN`, falling back to
 * `OPENCODE_BIN`, then `opencode` on PATH. For a bounded, non-interactive
 * host-leg smoke without the full suite, use
 * `node scripts/host-acceptance-smoke.mjs` (`npm run test:acceptance:host`);
 * it exits non-zero with DEPENDENCY_MISSING when no binary is locatable.
 *
 * `--in-process` is the host-free mode for CI: every check that does not need
 * a live OpenCode host runs, the runner prints `host leg not run (in-process
 * mode)`, and it exits 0 on success. It never claims host coverage. Full
 * mode keeps the stricter contract: a skipped host leg exits non-zero
 * because a SKIP is never a PASS.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..', '..', '..')
const REPORT_PATH = join(HERE, 'REPORT.md')
const SCRATCH_BASE = process.env.PANTHEON_ACCEPTANCE_TMP || '/tmp/opencode'

const CHECK_IDS = [
  'council-contract',
  'ledger-instrumentation',
  'skill-grants',
  'delegation-matrix',
  'host-evidence',
]

// ── packaging guards (fail if `dev/` ever ships) ──────────────────────────

/** One path segment (`*`/`?` wildcards, no `/`) against a literal segment. */
function segmentMatches(patternSegment, segment) {
  const regexSource = [...patternSegment]
    .map((char) => {
      if (char === '*') return '.*'
      if (char === '?') return '.'
      return char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    })
    .join('')
  return new RegExp(`^${regexSource}$`).test(segment)
}

/**
 * Minimal glob match over `/`-separated paths: `**` spans zero or more
 * segments, `*`/`?` stay inside one segment. Enough to judge whether a
 * `node --test` glob or a `files` entry can reach `dev/tests/...`.
 */
export function globMatches(pattern, path) {
  const patternSegments = String(pattern)
    .split('/')
    .filter((part) => part !== '' && part !== '.')
  const pathSegments = String(path)
    .split('/')
    .filter((part) => part !== '')
  const memo = new Map()
  const walk = (patternIndex, pathIndex) => {
    const key = `${patternIndex}:${pathIndex}`
    if (memo.has(key)) return memo.get(key)
    let matched
    if (patternIndex === patternSegments.length) {
      matched = pathIndex === pathSegments.length
    } else if (patternSegments[patternIndex] === '**') {
      matched = false
      for (let skip = pathIndex; skip <= pathSegments.length && !matched; skip += 1) {
        matched = walk(patternIndex + 1, skip)
      }
    } else if (pathIndex >= pathSegments.length) {
      matched = false
    } else {
      matched =
        segmentMatches(patternSegments[patternIndex], pathSegments[pathIndex]) &&
        walk(patternIndex + 1, pathIndex + 1)
    }
    memo.set(key, matched)
    return matched
  }
  return walk(0, 0)
}

/**
 * True when a package `files` entry would publish the development tree.
 *
 * A literal `dev/…` entry is the obvious case, but wildcards are just as
 * dangerous: `files: ["*"]` (or `"**"`, `"./*"`, `"d*"`) ships the whole
 * tree including `dev/`. The first segment is therefore tested as a glob
 * against the literal segment `dev`, which catches every spelling that can
 * match the directory name instead of only the literal one.
 */
export function filesEntryShipsDev(entry) {
  const raw = String(entry).trim()
  if (raw.startsWith('!')) return false
  let normalized = raw.replace(/\\/g, '/')
  while (normalized.startsWith('./')) normalized = normalized.slice(2)
  normalized = normalized.replace(/\/+$/, '')
  if (normalized === '' || normalized === '.') return true
  const firstSegment = normalized.split('/')[0]
  return segmentMatches(firstSegment, 'dev')
}

const ACCEPTANCE_SAMPLE_PATHS = [
  'dev/tests/2.7.0/run-acceptance.mjs',
  'dev/tests/2.7.0/checks/council-contract.mjs',
]

/**
 * True when any other suite script would collect the acceptance runner.
 *
 * Beyond the literal `dev/tests` path, broad glob test scripts collect the
 * suite too: a recursive `node --test` glob over every `.mjs` file in the tree,
 * this suite included. Each whitespace/quote-separated token is therefore
 * also tested as a glob against the acceptance entry points.
 */
export function suiteCollectsAcceptance(script) {
  const command = String(script)
  if (command.includes('dev/tests')) return true
  if (command.includes('test:acceptance:2.7.0')) return true
  const tokens = command
    .split(/[\s'";|&]+/)
    .map((token) => token.trim())
    .filter(Boolean)
  for (const token of tokens) {
    const candidate = token.includes('=') ? token.slice(token.indexOf('=') + 1) : token
    const normalized = candidate.replace(/^\.\//, '')
    if (!normalized.includes('/') && !normalized.includes('*') && !normalized.includes('?')) {
      continue
    }
    if (ACCEPTANCE_SAMPLE_PATHS.some((sample) => globMatches(normalized, sample))) return true
  }
  return false
}

function runGuard({ files, scripts }) {
  const shipped = files.filter(filesEntryShipsDev)
  const collected = Object.entries(scripts)
    .filter(([name]) => name !== 'test:acceptance:2.7.0')
    .filter(([, command]) => suiteCollectsAcceptance(command))
    .map(([name]) => name)
  return { shipped, collected }
}

/** Paths under `dev/` in an `npm pack --dry-run --json` file list. */
export function packListShipsDev(packJson) {
  const entry = Array.isArray(packJson) ? packJson[0] : packJson
  const files = Array.isArray(entry?.files) ? entry.files : []
  return files
    .map((file) => String(file?.path ?? ''))
    .filter((path) => path === 'dev' || path.startsWith('dev/'))
}

/**
 * Real packaging guard: ask npm itself which files would ship.
 *
 * `npm pack --dry-run --json` only — nothing is published. `--ignore-scripts`
 * keeps the repo's `prepack` build out of a listing check (the file list is
 * what is under test, not the build) and keeps the guard side-effect free in
 * CI and locally.
 */
export function runNpmPackGuard(cwd) {
  const output = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd,
    encoding: 'utf8',
  })
  return packListShipsDev(JSON.parse(output))
}

/**
 * Prove the pack guard discriminates: a scratch package whose `files` is
 * `["*"]` must be caught shipping `dev/`. Scratch only — the repo's real
 * `package.json` is never mutated.
 */
function packGuardGoesRedOnWildcard(scratchBase) {
  const dir = mkdtempSync(join(scratchBase, 'pantheon-acceptance-pack-'))
  try {
    mkdirSync(join(dir, 'dev', 'tests', '2.7.0'), { recursive: true })
    writeFileSync(
      join(dir, 'package.json'),
      `${JSON.stringify(
        { name: 'pantheon-pack-fixture', version: '0.0.0', files: ['*'] },
        null,
        2,
      )}\n`,
    )
    writeFileSync(join(dir, 'dev', 'tests', '2.7.0', 'run-acceptance.mjs'), '// fixture\n')
    return runNpmPackGuard(dir).length > 0
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ── assertion recorder ───────────────────────────────────────────────────

function createRecorder() {
  const entries = []
  const push = (kind, label, status, detail) => {
    const entry = { kind, label, status }
    if (detail !== undefined) entry.detail = detail
    entries.push(entry)
  }
  const message = (error) => (error instanceof Error ? error.message : String(error))
  const detailOf = (value) => {
    const flat = String(value).replace(/\s+/g, ' ').trim()
    return flat.length > 240 ? `${flat.slice(0, 237)}...` : flat
  }
  const assessControl = (label, error, expect) => {
    const text = message(error)
    if (expect instanceof RegExp && !expect.test(text)) {
      push('negative-control', label, 'fail', `RED for the wrong reason: ${detailOf(text)}`)
      return
    }
    push('negative-control', label, 'pass', `observed RED: ${detailOf(text)}`)
  }
  return {
    entries,
    assertion(label, fn) {
      try {
        fn()
        push('assertion', label, 'pass')
      } catch (error) {
        push('assertion', label, 'fail', detailOf(message(error)))
      }
    },
    async assertionAsync(label, fn) {
      try {
        await fn()
        push('assertion', label, 'pass')
      } catch (error) {
        push('assertion', label, 'fail', detailOf(message(error)))
      }
    },
    control(label, fn, expect) {
      try {
        fn()
        push('negative-control', label, 'fail', 'the mechanism accepted the mutation (no RED)')
      } catch (error) {
        assessControl(label, error, expect)
      }
    },
    async controlAsync(label, fn, expect) {
      try {
        await fn()
        push('negative-control', label, 'fail', 'the mechanism accepted the mutation (no RED)')
      } catch (error) {
        assessControl(label, error, expect)
      }
    },
    skip(label, reason) {
      push('assertion', label, 'skip', reason)
    },
  }
}

// ── run ─────────────────────────────────────────────────────────────────

function gitHead() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: REPO,
      encoding: 'utf8',
    }).trim()
  } catch {
    return 'unknown'
  }
}

function hostEnabled() {
  const value = String(process.env.PANTHEON_ACCEPTANCE_HOST ?? '')
    .trim()
    .toLowerCase()
  return value === '1' || value === 'true'
}

async function runCheck(id, shared) {
  const modulePath = join(HERE, 'checks', `${id}.mjs`)
  const ctx = { ...shared, id }
  const startedAt = performance.now()
  try {
    const mod = await import(pathToFileURL(modulePath).href)
    await mod.run(ctx)
  } catch (error) {
    ctx.record.assertion(`${id} executed`, () => {
      throw error
    })
  }
  return { id, durationMs: Math.round(performance.now() - startedAt), entries: ctx.record.entries }
}

function writeReport({ results, guards, guardsNegative, packGuard, hostState, totalMs, version }) {
  const now = new Date().toISOString()
  const statusOf = (result) => {
    const failed = result.entries.some((entry) => entry.status === 'fail')
    const skipped = result.entries.some((entry) => entry.status === 'skip')
    if (failed) return 'FAIL'
    if (skipped) return 'SKIP'
    return 'PASS'
  }
  const lines = [
    '# 2.7.0 acceptance report',
    '',
    `Generated: ${now}`,
    `Repository: pantheon-opencode v${version} @ ${gitHead()}`,
    `Runner: dev/tests/2.7.0/run-acceptance.mjs`,
    `Host evidence: ${hostState.label}${hostState.reason ? ` (${hostState.reason})` : ''}`,
    `Total duration: ${totalMs}ms`,
    '',
    '## Evidence levels',
    '',
    '| level | meaning |',
    '| :--- | :--- |',
    '| in-process | The real repository modules run in this Node process. |',
    '| scratch-mutant | A scratch COPY of a real module is broken on purpose; the same assertion must go RED. |',
    '| host | A real OpenCode host binary loads the plugin. No model is called at all. |',
    '',
    'A SKIP is never a PASS. When the host leg is skipped the runner exits non-zero.',
    '',
    '## Packaging guards',
    '',
    `- \`dev/\` absent from package.json \`files\`: ${guards.shipped.length === 0 ? 'PASS' : 'FAIL'}`,
    `- acceptance script outside test:node/test:ts/test:quick/test:install globs: ${
      guards.collected.length === 0 ? 'PASS' : 'FAIL'
    }`,
    `- guards go RED on a synthetic \`dev/\` entry: ${guardsNegative ? 'PASS' : 'FAIL'}`,
    `- \`npm pack --dry-run --json\` ships no \`dev/\` file: ${packGuard.shipped.length === 0 && !packGuard.error ? 'PASS' : 'FAIL'}`,
    `- pack guard go RED on a scratch \`files: ["*"]\` package: ${packGuard.negative ? 'PASS' : 'FAIL'}`,
    '',
    '## Checks',
    '',
  ]

  for (const result of results) {
    lines.push(`### ${result.id} — ${statusOf(result)} (${result.durationMs}ms)`, '')
    for (const entry of result.entries) {
      const kind = entry.kind === 'negative-control' ? 'NEGATIVE-CONTROL' : 'assertion'
      const detail = entry.detail ? ` — ${entry.detail}` : ''
      lines.push(`- ${entry.status.toUpperCase()} [${kind}] ${entry.label}${detail}`)
    }
    lines.push('')
  }

  lines.push(
    '## What this suite does NOT prove',
    '',
    '- It cannot prove the model follows the council protocol; it proves the contract text and board machinery hold.',
    '- It cannot prove a real host enforces plugin permissions end to end; the host leg loads the plugin and observes its tool surface.',
    '- It cannot prove roster grants are semantically correct; it proves routing.yml is derived from roster.json.',
    '- Scratch mutants prove the assertions are falsifiable for the copied code path, not for every branch.',
    '',
  )

  writeFileSync(REPORT_PATH, lines.join('\n'), 'utf8')
}

async function main() {
  const started = performance.now()
  const args = process.argv.slice(2)
  const unknown = args.filter((arg) => arg !== '--in-process' && arg !== '--host')
  if (unknown.length > 0) {
    console.error(`unknown argument(s): ${unknown.join(', ')}`)
    console.error('usage: node dev/tests/2.7.0/run-acceptance.mjs [--in-process|--host]')
    process.exitCode = 2
    return
  }
  const inProcess = args.includes('--in-process')
  mkdirSync(SCRATCH_BASE, { recursive: true })

  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
  const guards = runGuard({ files: pkg.files, scripts: pkg.scripts })
  const guardControl = runGuard({
    files: [...pkg.files, 'dev/tests'],
    scripts: { ...pkg.scripts, 'test:node': "node --test 'dev/tests/2.7.0/**/*.mjs'" },
  })
  const wildcardControl = runGuard({ files: ['*'], scripts: {} })
  const globControl = runGuard({
    files: pkg.files,
    scripts: { 'test:node': "node --test '**/*.mjs'" },
  })
  const guardsNegative =
    guardControl.shipped.length === 1 &&
    guardControl.collected.includes('test:node') &&
    wildcardControl.shipped.includes('*') &&
    globControl.collected.includes('test:node')
  const scriptsWired = typeof pkg.scripts['test:acceptance:2.7.0'] === 'string'

  // Real packaging guard: npm itself lists what would ship. A failure to run
  // npm is a guard failure, never a silent pass.
  const packGuard = { shipped: [], negative: false, error: null }
  try {
    packGuard.shipped = runNpmPackGuard(REPO)
  } catch (error) {
    packGuard.error = error instanceof Error ? error.message : String(error)
  }
  try {
    packGuard.negative = packGuardGoesRedOnWildcard(SCRATCH_BASE)
  } catch (error) {
    packGuard.error = packGuard.error ?? (error instanceof Error ? error.message : String(error))
  }

  console.log('='.repeat(72))
  console.log(
    inProcess
      ? '2.7.0 acceptance — in-process + scratch-mutant (host-free)'
      : '2.7.0 acceptance — in-process + scratch-mutant + opt-in host',
  )
  console.log(`repo: ${REPO}  head: ${gitHead()}`)
  if (inProcess) console.log('host leg not run (in-process mode)')
  console.log('='.repeat(72))

  // OPENCODE_BIN is the documented override for the host smoke; bridge it
  // into the legacy name the host-evidence check reads.
  if (!process.env.PANTHEON_ACCEPTANCE_OPENCODE_BIN && process.env.OPENCODE_BIN) {
    process.env.PANTHEON_ACCEPTANCE_OPENCODE_BIN = process.env.OPENCODE_BIN
  }
  const hostFlag = args.includes('--host')

  const shared = {
    repoRoot: REPO,
    scratchBase: SCRATCH_BASE,
    record: createRecorder(),
    // In-process mode is host-free by definition, whatever the env says.
    hostEnabled: inProcess ? false : hostFlag || hostEnabled(),
    readRepo(relativePath) {
      return readFileSync(join(REPO, relativePath), 'utf8')
    },
  }

  const results = []
  const checkIds = inProcess ? CHECK_IDS.filter((id) => id !== 'host-evidence') : CHECK_IDS
  for (const id of checkIds) {
    // Each check gets a fresh recorder so its entries stay attributable.
    shared.record = createRecorder()
    const result = await runCheck(id, shared)
    results.push(result)

    console.log('')
    console.log(`▸ ${id} [${result.durationMs}ms]`)
    for (const entry of result.entries) {
      const tag = entry.kind === 'negative-control' ? 'NEGATIVE-CONTROL' : 'assertion'
      const status = entry.status.toUpperCase()
      const detail = entry.detail ? ` — ${entry.detail}` : ''
      console.log(`  ${status.padEnd(4)} ${tag}: ${entry.label}${detail}`)
    }
  }

  const hostResult = results.find((r) => r.id === 'host-evidence')
  const hostSkipped =
    !inProcess && (hostResult?.entries.some((entry) => entry.status === 'skip') ?? true)
  const hostState = inProcess
    ? { label: 'NOT RUN', reason: 'host leg not run (in-process mode)' }
    : hostSkipped
      ? {
          label: 'SKIPPED',
          reason:
            hostResult?.entries.find((entry) => entry.status === 'skip')?.detail ?? 'not attempted',
        }
      : { label: 'RUN' }

  const failures = results.flatMap((result) =>
    result.entries
      .filter((entry) => entry.status === 'fail')
      .map((entry) => `${result.id}: ${entry.label} — ${entry.detail ?? ''}`),
  )
  const guardProblems = []
  if (!scriptsWired) guardProblems.push('package.json is missing test:acceptance:2.7.0')
  if (guards.shipped.length > 0) {
    guardProblems.push(`package.json files ships dev/: ${guards.shipped.join(', ')}`)
  }
  if (guards.collected.length > 0) {
    guardProblems.push(`acceptance is collected by: ${guards.collected.join(', ')}`)
  }
  if (!guardsNegative) guardProblems.push('the packaging guard did not go RED on a dev/ entry')
  if (packGuard.error) guardProblems.push(`npm pack guard could not run: ${packGuard.error}`)
  if (packGuard.shipped.length > 0) {
    guardProblems.push(`npm pack --dry-run ships dev/: ${packGuard.shipped.slice(0, 5).join(', ')}`)
  }
  if (!packGuard.negative) {
    guardProblems.push('the npm pack guard did not go RED on a scratch files:["*"] package')
  }

  const totalMs = Math.round(performance.now() - started)
  writeReport({
    results,
    guards,
    guardsNegative,
    packGuard,
    hostState,
    totalMs,
    version: pkg.version,
  })

  console.log('')
  console.log('-'.repeat(72))
  console.log(`guard scripts wired: ${scriptsWired ? 'PASS' : 'FAIL'}`)
  console.log(`guard dev/ absent from files: ${guards.shipped.length === 0 ? 'PASS' : 'FAIL'}`)
  console.log(
    `guard acceptance outside other suite globs: ${guards.collected.length === 0 ? 'PASS' : 'FAIL'}`,
  )
  console.log(`guard goes RED on a synthetic dev/ entry: ${guardsNegative ? 'PASS' : 'FAIL'}`)
  console.log(
    `guard npm pack --dry-run ships no dev/: ${packGuard.shipped.length === 0 && !packGuard.error ? 'PASS' : 'FAIL'}`,
  )
  console.log(
    `guard npm pack goes RED on scratch files:["*"]: ${packGuard.negative ? 'PASS' : 'FAIL'}`,
  )
  if (inProcess) console.log('host leg not run (in-process mode)')
  console.log(`report: ${REPORT_PATH}`)
  console.log(`duration: ${totalMs}ms`)

  if (failures.length > 0 || guardProblems.length > 0) {
    console.log('')
    for (const problem of [...failures, ...guardProblems]) console.log(`FAIL ${problem}`)
    console.log('')
    console.log('RESULT: FAIL')
    process.exitCode = 1
    return
  }

  if (hostSkipped) {
    console.log('')
    console.log(`host evidence skipped: ${hostState.reason}`)
    console.log(
      'host-leg smoke (non-interactive): node scripts/host-acceptance-smoke.mjs — or: npm run test:acceptance:host',
    )
    console.log('set OPENCODE_BIN if opencode is not on PATH')
    console.log('RESULT: INCOMPLETE (a host skip is never a PASS)')
    process.exitCode = 1
    return
  }

  console.log('')
  if (inProcess) console.log('host leg not run (in-process mode) — no host coverage claimed')
  console.log('RESULT: PASS')
}

await main()
