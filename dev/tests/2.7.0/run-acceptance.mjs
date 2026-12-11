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
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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

/** True when a package `files` entry would publish the development tree. */
export function filesEntryShipsDev(entry) {
  const raw = String(entry).trim()
  if (raw.startsWith('!')) return false
  const normalized = raw.replace(/\/$/, '').replace(/\\/g, '/')
  return normalized === 'dev' || normalized.startsWith('dev/')
}

/** True when any other suite script would collect the acceptance runner. */
export function suiteCollectsAcceptance(script) {
  const command = String(script)
  if (command.includes('dev/tests')) return true
  if (command.includes('test:acceptance:2.7.0')) return true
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

function writeReport({ results, guards, guardsNegative, hostState, totalMs, version }) {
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
  mkdirSync(SCRATCH_BASE, { recursive: true })

  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
  const guards = runGuard({ files: pkg.files, scripts: pkg.scripts })
  const guardControl = runGuard({
    files: [...pkg.files, 'dev/tests'],
    scripts: { ...pkg.scripts, 'test:node': "node --test 'dev/tests/2.7.0/**/*.mjs'" },
  })
  const guardsNegative =
    guardControl.shipped.length === 1 && guardControl.collected.includes('test:node')
  const scriptsWired = typeof pkg.scripts['test:acceptance:2.7.0'] === 'string'

  console.log('='.repeat(72))
  console.log('2.7.0 acceptance — in-process + scratch-mutant + opt-in host')
  console.log(`repo: ${REPO}  head: ${gitHead()}`)
  console.log('='.repeat(72))

  const shared = {
    repoRoot: REPO,
    scratchBase: SCRATCH_BASE,
    record: createRecorder(),
    hostEnabled: hostEnabled(),
    readRepo(relativePath) {
      return readFileSync(join(REPO, relativePath), 'utf8')
    },
  }

  const results = []
  for (const id of CHECK_IDS) {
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
  const hostSkipped = hostResult.entries.some((entry) => entry.status === 'skip')
  const hostState = hostSkipped
    ? {
        label: 'SKIPPED',
        reason:
          hostResult.entries.find((entry) => entry.status === 'skip')?.detail ?? 'not attempted',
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

  const totalMs = Math.round(performance.now() - started)
  writeReport({ results, guards, guardsNegative, hostState, totalMs, version: pkg.version })

  console.log('')
  console.log('-'.repeat(72))
  console.log(`guard scripts wired: ${scriptsWired ? 'PASS' : 'FAIL'}`)
  console.log(`guard dev/ absent from files: ${guards.shipped.length === 0 ? 'PASS' : 'FAIL'}`)
  console.log(
    `guard acceptance outside other suite globs: ${guards.collected.length === 0 ? 'PASS' : 'FAIL'}`,
  )
  console.log(`guard goes RED on a synthetic dev/ entry: ${guardsNegative ? 'PASS' : 'FAIL'}`)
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
    console.log('RESULT: INCOMPLETE (a host skip is never a PASS)')
    process.exitCode = 1
    return
  }

  console.log('')
  console.log('RESULT: PASS')
}

await main()
