import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  CANONICAL_SWE_EVAL_TASKS,
  detectToolchain,
  formatSweEvalBaselineMarkdown,
  PANTHEON_REGRESSION_TASKS,
  POLYGLOT_SWE_EVAL_TASKS,
  runCapabilityEval,
  runCapabilitySuiteEval,
  runPolyglotTask,
  runRegressionTask,
  runSweEvalBaseline,
  toSweEvalBaselineSummary,
  V28_CAPABILITY_EVALS,
} from '../../src/pantheon/swe-eval-harness.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

interface HostSmokeModule {
  readonly resolveOpencodeBinary: (env?: Record<string, string | undefined>) => {
    readonly requested: string
    readonly binary: string | null
    readonly source: string
  }
  readonly detectTtyRunner: (pathValue?: string) => string | null
}

async function loadHostSmoke(): Promise<HostSmokeModule> {
  return (await import('../../scripts/host-acceptance-smoke.mjs')) as HostSmokeModule
}

function makeStubBin(name: string, body: string): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr12-stub-'))
  const path = join(dir, name)
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return { dir, path }
}

test('canonical SWE tasks stay byte-compatible (ids and order)', () => {
  assert.deepEqual(
    CANONICAL_SWE_EVAL_TASKS.map((task) => task.id),
    ['swe-01-token-expiry-boundary', 'swe-02-invoice-cents-rounding'], // gitleaks:allow
  )
})

test('polyglot toolchain detection is honest under a stubbed PATH', async () => {
  assert.deepEqual(detectToolchain('python3', ''), {
    command: 'python3',
    available: false,
    resolvedPath: null,
  })

  const stub = makeStubBin('python3', 'echo stub-python3; exit 0')
  try {
    const found = detectToolchain('python3', stub.dir)
    assert.equal(found.available, true)
    assert.equal(found.resolvedPath, stub.path)
  } finally {
    rmSync(stub.dir, { recursive: true, force: true })
  }

  const pythonTask = POLYGLOT_SWE_EVAL_TASKS.find((task) => task.language === 'python')
  assert.ok(pythonTask)
  const missing = await runPolyglotTask(pythonTask, { env: { PATH: '' } })
  assert.equal(missing.status, 'UNAVAILABLE')
  assert.match(missing.reason ?? '', /not found on PATH/)
})

test('polyglot fixtures report PASS only when their toolchain really ran', async () => {
  for (const task of POLYGLOT_SWE_EVAL_TASKS) {
    const detection = detectToolchain(task.toolchain)
    const result = await runPolyglotTask(task)
    if (!detection.available) {
      assert.equal(
        result.status,
        'UNAVAILABLE',
        `${task.id} must be UNAVAILABLE without ${task.toolchain}`,
      )
      assert.match(result.reason ?? '', new RegExp(task.toolchain))
    } else {
      assert.equal(
        result.status,
        'PASS',
        `${task.id} fixture must pass when ${task.toolchain} is present`,
      )
    }
  }
})

test('regression tasks invoke real modules and never fake PASS', async () => {
  for (const task of PANTHEON_REGRESSION_TASKS) {
    assert.ok(
      existsSync(join(ROOT, task.moduleRelPath)),
      `${task.id} module must exist on this base: ${task.moduleRelPath}`,
    )
    const result = await runRegressionTask(task)
    assert.notEqual(result.status, 'UNAVAILABLE', `${task.id} ran against a present module`)
  }

  // Behavioral ground truth, computed independently via the real module.
  const routing = (await import(pathToFileURL(join(ROOT, 'scripts/routing-skills.mjs')).href)) as {
    applyRoutingSkills: (
      text: string,
      grants: Record<string, string[]>,
    ) => { text: string; errors: string[] }
  }
  const fixture = ['agents:', '  zeus:', '    skills:', '    - old-grant'].join('\n')
  const expected = ['agents:', '  zeus:', '    skills:', '    - old-grant', '    - new-grant'].join(
    '\n',
  )
  const rewritten = routing.applyRoutingSkills(fixture, { zeus: ['old-grant', 'new-grant'] })
  const routingShouldPass =
    rewritten.errors.length === 0 && rewritten.text === expected && !rewritten.text.endsWith('\n')
  const routingTask = PANTHEON_REGRESSION_TASKS.find(
    (task) => task.id === 'regression-routing-eof-no-newline',
  )
  assert.ok(routingTask)
  const routingResult = await runRegressionTask(routingTask)
  assert.equal(
    routingResult.status === 'PASS',
    routingShouldPass,
    'harness status must match the real applyRoutingSkills behavior',
  )

  // Static ground truth for the two source-textual checks.
  const manifestSource = readFileSync(join(ROOT, 'src/plugins/tui/gui/plugin.toml'), 'utf8')
  const manifestShouldPass =
    /^id\s*=\s*"pantheon"$/m.test(manifestSource) &&
    /^contract\s*=\s*"\d+\.\d+"$/m.test(manifestSource) &&
    /^entry\s*=\s*"init\.js"$/m.test(manifestSource) &&
    /^capabilities\s*=\s*\["network"\]$/m.test(manifestSource)
  const manifestTask = PANTHEON_REGRESSION_TASKS.find(
    (task) => task.id === 'regression-gui-psychoscript-manifest',
  )
  assert.ok(manifestTask)
  assert.equal(manifestTask.kind, 'static')
  assert.match(manifestTask.title, /static/i)
  const manifestResult = await runRegressionTask(manifestTask)
  assert.equal(manifestResult.status === 'PASS', manifestShouldPass)
  if (manifestResult.status === 'FAIL') assert.match(manifestResult.reason ?? '', /static/)

  const optimizeSource = readFileSync(join(ROOT, 'scripts/optimize.mjs'), 'utf8')
  const argvShouldPass =
    !optimizeSource.includes('execSync(`git ls-files') &&
    /execFileSync\(\s*['"]git['"]\s*,\s*\[\s*['"]ls-files['"]/.test(optimizeSource)
  const argvTask = PANTHEON_REGRESSION_TASKS.find(
    (task) => task.id === 'regression-optimize-argv-slug',
  )
  assert.ok(argvTask)
  const argvResult = await runRegressionTask(argvTask)
  assert.equal(argvResult.status === 'PASS', argvShouldPass)
})

test('capability evals probe present modules and UNAVAILABLE the absent PR16 module', async () => {
  for (const capability of V28_CAPABILITY_EVALS) {
    const result = await runCapabilityEval(capability)
    if (
      capability.id === 'capability-design-evidence' &&
      !existsSync(join(ROOT, capability.moduleRelPath))
    ) {
      assert.equal(result.status, 'UNAVAILABLE')
      assert.match(result.reason ?? '', /PR16/)
    } else {
      assert.equal(
        result.status,
        'PASS',
        `${capability.id} structural probe must pass on this base`,
      )
    }
  }

  const policy = V28_CAPABILITY_EVALS.find(
    (capability) => capability.id === 'capability-policy-gates',
  )
  assert.ok(policy)
  const suiteMissing = await runCapabilitySuiteEval(policy, {
    capabilityTsxPath: '/nonexistent/tsx',
  })
  assert.equal(suiteMissing.status, 'UNAVAILABLE')
  assert.match(suiteMissing.reason ?? '', /tsx/)
})

test('baseline summary ordering and markdown printer are deterministic', async () => {
  const markdown = formatSweEvalBaselineMarkdown([
    { task: 'b-task', status: 'PASS', durationMs: 5 },
    { task: 'a-task', status: 'UNAVAILABLE', durationMs: 0, reason: 'missing | toolchain' },
  ])
  assert.equal(
    markdown,
    [
      '| Task | Status | Duration (ms) | Reason |',
      '| :--- | :--- | ---: | :--- |',
      '| a-task | UNAVAILABLE | 0 | missing \\| toolchain |',
      '| b-task | PASS | 5 | — |',
      '',
    ].join('\n'),
  )

  const options = { env: { PATH: '' } }
  const first = await runSweEvalBaseline(options)
  const second = await runSweEvalBaseline(options)
  assert.deepEqual(
    first.map((entry) => entry.task),
    second.map((entry) => entry.task),
    'task order must be deterministic across runs',
  )
  assert.deepEqual(
    first.map((entry) => entry.status),
    second.map((entry) => entry.status),
    'statuses must be identical across runs under the same stubbed PATH',
  )
  for (const entry of first) {
    assert.ok(Number.isInteger(entry.durationMs) && entry.durationMs >= 0)
    if (entry.task.startsWith('polyglot-')) {
      assert.equal(entry.status, 'UNAVAILABLE', `${entry.task} must be UNAVAILABLE with empty PATH`)
    }
    if (entry.task.startsWith('swe-')) {
      assert.equal(entry.status, 'PASS', `${entry.task} canonical task must still PASS`)
    }
  }

  const summary = toSweEvalBaselineSummary(first)
  const bare = summary.tasks.find((entry) => entry.reason === undefined)
  assert.ok(bare, 'PASS entries carry no reason')
  assert.deepEqual(Object.keys(bare), ['task', 'status', 'durationMs'])
})

test('host smoke resolves OPENCODE_BIN honestly and fails DEPENDENCY_MISSING', async () => {
  const smoke = await loadHostSmoke()
  const missing = smoke.resolveOpencodeBinary({ OPENCODE_BIN: '/nonexistent/opencode', PATH: '' })
  assert.equal(missing.binary, null)
  assert.equal(missing.requested, '/nonexistent/opencode')

  const stub = makeStubBin('opencode', 'echo 1.2.3; exit 0')
  try {
    const found = smoke.resolveOpencodeBinary({ PATH: stub.dir })
    assert.equal(found.binary, stub.path)
    assert.equal(smoke.detectTtyRunner(''), null)
    const fakeScript = makeStubBin('script', 'exit 0')
    try {
      assert.equal(smoke.detectTtyRunner(fakeScript.dir), fakeScript.path)
    } finally {
      rmSync(fakeScript.dir, { recursive: true, force: true })
    }
  } finally {
    rmSync(stub.dir, { recursive: true, force: true })
  }

  const scriptPath = join(ROOT, 'scripts/host-acceptance-smoke.mjs')
  const missingRun = spawnSync(process.execPath, [scriptPath], {
    cwd: ROOT,
    env: { OPENCODE_BIN: '/nonexistent/opencode', PATH: '' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
  })
  const missingOut = `${missingRun.stdout}\n${missingRun.stderr}`
  assert.equal(missingRun.status, 1)
  assert.match(missingOut, /DEPENDENCY_MISSING/)
  assert.match(missingOut, /OPENCODE_BIN=/)
  assert.doesNotMatch(missingOut, /RESULT: PASS/)
})

test('host smoke reports SKIP-TTY-UNAVAILABLE honestly with a stub binary', async () => {
  const stub = makeStubBin(
    'opencode',
    'if [ "$1" = "--version" ]; then echo 1.2.3; exit 0; fi\nexit 0',
  )
  try {
    const scriptPath = join(ROOT, 'scripts/host-acceptance-smoke.mjs')
    const run = spawnSync(process.execPath, [scriptPath], {
      cwd: ROOT,
      env: {
        PATH: stub.dir,
        OPENCODE_BIN: stub.path,
        PANTHEON_HOST_SMOKE_TIMEOUT_MS: '3000',
        PANTHEON_ACCEPTANCE_TMP: tmpdir(),
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    })
    const out = `${run.stdout}\n${run.stderr}`
    assert.equal(run.status, 1)
    assert.match(out, /SKIP-TTY-UNAVAILABLE/)
    assert.match(out, /FAIL serve/)
    assert.doesNotMatch(out, /RESULT: PASS/)
  } finally {
    rmSync(stub.dir, { recursive: true, force: true })
  }
})
