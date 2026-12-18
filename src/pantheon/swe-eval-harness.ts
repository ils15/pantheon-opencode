/**
 * Multi-File Engineering Evaluation Harness (`swe-eval-harness.ts`).
 *
 * Replaces synthetic string-match benchmarks ("ZEUS_OK") with reproducible,
 * multi-file software engineering tasks evaluated against hidden test suites
 * in isolated workspaces (RED before patch -> GREEN after patch), integrated
 * with `createExecutionReceipt` and `StepLedger`.
 *
 * @module pantheon/swe-eval-harness
 */

import { execFile } from 'node:child_process'
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { createExecutionReceipt } from './execution-receipt.ts'

const execFileAsync = promisify(execFile)

export interface SweEvalTask {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly initialFiles: Readonly<Record<string, string>>
  readonly hiddenTestFile: {
    readonly path: string
    readonly content: string
  }
  readonly referencePatch: Readonly<Record<string, string>>
}

export interface SweEvalTaskResult {
  readonly taskId: string
  readonly failedBeforePatch: boolean
  readonly passedAfterPatch: boolean
  readonly durationMs: number
  readonly receiptId: string
}

export const CANONICAL_SWE_EVAL_TASKS: readonly SweEvalTask[] = [
  {
    id: 'swe-01-token-expiry-boundary',
    title: 'Fix off-by-one boundary & clock skew in multi-file token validator',
    description:
      'Tokens expiring at the exact current second or with negative TTL must be rejected across token.mjs and validator.mjs.',
    initialFiles: {
      'src/token.mjs': [
        'export function parseToken(raw) {',
        '  const parts = String(raw || "").split(":");',
        '  if (parts.length !== 2) return null;',
        '  return { subject: parts[0], expiresAt: Number(parts[1]) };',
        '}',
      ].join('\n'),
      'src/validator.mjs': [
        "import { parseToken } from './token.mjs';",
        'export function isTokenValid(raw, nowMs) {',
        '  const parsed = parseToken(raw);',
        '  if (!parsed || !parsed.subject) return false;',
        '  // BUG: allows expired tokens when expiresAt === nowMs or NaN',
        '  return parsed.expiresAt >= nowMs || Number.isNaN(parsed.expiresAt);',
        '}',
      ].join('\n'),
    },
    hiddenTestFile: {
      path: 'tests/validator.test.mjs',
      content: [
        "import assert from 'node:assert/strict';",
        "import test from 'node:test';",
        "import { isTokenValid } from '../src/validator.mjs';",
        "test('rejects expired at boundary and malformed timestamps', () => {",
        "  assert.equal(isTokenValid('user1:1000', 1000), false);",
        "  assert.equal(isTokenValid('user1:abc', 1000), false);",
        "  assert.equal(isTokenValid('user1:1001', 1000), true);",
        '});',
      ].join('\n'),
    },
    referencePatch: {
      'src/validator.mjs': [
        "import { parseToken } from './token.mjs';",
        'export function isTokenValid(raw, nowMs) {',
        '  const parsed = parseToken(raw);',
        '  if (!parsed || !parsed.subject) return false;',
        '  if (!Number.isFinite(parsed.expiresAt) || !Number.isFinite(nowMs)) return false;',
        '  return parsed.expiresAt > nowMs;',
        '}',
      ].join('\n'),
    },
  },
  {
    id: 'swe-02-invoice-cents-rounding',
    title: 'Eliminate floating-point drift in multi-item invoice aggregation',
    description:
      'Invoice subtotal and tax computation across line-item.mjs and invoice.mjs must compute in integer cents.',
    initialFiles: {
      'src/line-item.mjs': [
        'export function lineTotalUsd(priceUsd, qty) {',
        '  return priceUsd * qty;',
        '}',
      ].join('\n'),
      'src/invoice.mjs': [
        "import { lineTotalUsd } from './line-item.mjs';",
        'export function computeInvoiceTotal(items) {',
        '  // BUG: raw float addition yields 0.30000000000000004',
        '  return items.reduce((sum, it) => sum + lineTotalUsd(it.price, it.qty), 0);',
        '}',
      ].join('\n'),
    },
    hiddenTestFile: {
      path: 'tests/invoice.test.mjs',
      content: [
        "import assert from 'node:assert/strict';",
        "import test from 'node:test';",
        "import { computeInvoiceTotal } from '../src/invoice.mjs';",
        "test('computes exact two-decimal USD total without IEEE-754 drift', () => {",
        '  const total = computeInvoiceTotal([{ price: 0.1, qty: 1 }, { price: 0.2, qty: 1 }]);',
        '  assert.equal(total, 0.3);',
        '});',
      ].join('\n'),
    },
    referencePatch: {
      'src/line-item.mjs': [
        'export function lineTotalCents(priceUsd, qty) {',
        '  return Math.round(priceUsd * 100) * qty;',
        '}',
      ].join('\n'),
      'src/invoice.mjs': [
        "import { lineTotalCents } from './line-item.mjs';",
        'export function computeInvoiceTotal(items) {',
        '  const cents = items.reduce((sum, it) => sum + lineTotalCents(it.price, it.qty), 0);',
        '  return Number((cents / 100).toFixed(2));',
        '}',
      ].join('\n'),
    },
  },
]

async function runHiddenTest(workspaceDir: string, testRelPath: string): Promise<number> {
  const childEnv = { ...process.env }
  delete childEnv.NODE_TEST_CONTEXT
  try {
    await execFileAsync(process.execPath, ['--test', join(workspaceDir, testRelPath)], {
      cwd: workspaceDir,
      env: childEnv,
      timeout: 15_000,
      windowsHide: true,
    })
    return 0
  } catch (err) {
    const code = (err as { code?: unknown })?.code
    return typeof code === 'number' ? code : 1
  }
}

function writeWorkspaceFiles(workspaceDir: string, files: Readonly<Record<string, string>>): void {
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = join(workspaceDir, relPath)
    mkdirSync(dirname(absPath), { recursive: true })
    writeFileSync(absPath, content, 'utf8')
  }
}

/**
 * Execute a multi-file SWE evaluation task in an isolated workspace:
 * 1. Verifies the initial buggy codebase FAILS the hidden test suite (RED).
 * 2. Applies the candidate patch.
 * 3. Verifies the patched codebase PASSES the hidden test suite (GREEN).
 * 4. Mints a cryptographic Execution Proof Receipt.
 */
export async function evaluateSweTask(
  task: SweEvalTask,
  candidatePatch: Readonly<Record<string, string>> = task.referencePatch,
): Promise<SweEvalTaskResult> {
  const workDir = mkdtempSync(join(tmpdir(), `pantheon-swe-eval-${task.id}-`))
  const start = Date.now()
  try {
    writeWorkspaceFiles(workDir, task.initialFiles)
    writeWorkspaceFiles(workDir, { [task.hiddenTestFile.path]: task.hiddenTestFile.content })

    const preExit = await runHiddenTest(workDir, task.hiddenTestFile.path)
    const failedBeforePatch = preExit !== 0

    writeWorkspaceFiles(workDir, candidatePatch)
    const postExit = await runHiddenTest(workDir, task.hiddenTestFile.path)
    const passedAfterPatch = postExit === 0
    const durationMs = Date.now() - start

    const receipt = createExecutionReceipt({
      taskID: task.id,
      agent: 'swe-eval-harness',
      files: Object.keys(candidatePatch).map((relPath) => ({
        path: relPath,
        content: readFileSync(join(workDir, relPath), 'utf8'),
      })),
      testSlice: {
        command: `node --test ${task.hiddenTestFile.path}`,
        exitCode: postExit,
        durationMs,
      },
    })

    return {
      taskId: task.id,
      failedBeforePatch,
      passedAfterPatch,
      durationMs,
      receiptId: receipt.receiptId,
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// v2 baseline: polyglot fixtures, Pantheon regression tasks, capability
// evals. Everything below is additive: CANONICAL_SWE_EVAL_TASKS and
// evaluateSweTask above are unchanged. Statuses are honest by construction —
// a missing toolchain, module, or runner is UNAVAILABLE (never PASS), and a
// check that ran and failed is FAIL.
// ---------------------------------------------------------------------------

export type SweEvalTaskStatus = 'PASS' | 'FAIL' | 'UNAVAILABLE'

export interface SweEvalBaselineEntry {
  readonly task: string
  readonly status: SweEvalTaskStatus
  readonly durationMs: number
  readonly reason?: string
}

export interface SweEvalBaselineSummary {
  readonly tasks: readonly SweEvalBaselineEntry[]
}

export interface SweEvalRunOptions {
  /** Child-process env overrides; `PATH` here also drives toolchain detection. */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** Repository root; defaults to two levels above this module. */
  readonly rootDir?: string
  /** Per-command timeout for fixture/suite subprocesses. */
  readonly timeoutMs?: number
  /** Also run each capability eval's existing test suite as a harness step. */
  readonly includeCapabilitySuites?: boolean
  /** tsx binary override for suite steps (test injection point). */
  readonly capabilityTsxPath?: string
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

function repoRootOf(options?: SweEvalRunOptions): string {
  return options?.rootDir ?? REPO_ROOT
}

function childEnvOf(options?: SweEvalRunOptions): Record<string, string | undefined> {
  return { ...process.env, ...(options?.env ?? {}) }
}

function oneLine(value: string, max = 300): string {
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Deterministic ordering: by task id, ties broken by status then reason. */
function sortBaselineEntries(
  entries: readonly SweEvalBaselineEntry[],
): readonly SweEvalBaselineEntry[] {
  return [...entries].sort((a, b) => {
    if (a.task !== b.task) return a.task < b.task ? -1 : 1
    if (a.status !== b.status) return a.status < b.status ? -1 : 1
    const reasonA = a.reason ?? ''
    const reasonB = b.reason ?? ''
    return reasonA < reasonB ? -1 : reasonA > reasonB ? 1 : 0
  })
}

/** JSON summary with a fixed key order: task, status, durationMs, reason?. */
export function toSweEvalBaselineSummary(
  entries: readonly SweEvalBaselineEntry[],
): SweEvalBaselineSummary {
  return {
    tasks: sortBaselineEntries(entries).map((entry) => ({
      task: entry.task,
      status: entry.status,
      durationMs: entry.durationMs,
      ...(entry.reason !== undefined ? { reason: entry.reason } : {}),
    })),
  }
}

function mdCell(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\s*\n\s*/g, ' ')
}

/** Markdown table printer for baseline entries (deterministic ordering). */
export function formatSweEvalBaselineMarkdown(entries: readonly SweEvalBaselineEntry[]): string {
  const lines = ['| Task | Status | Duration (ms) | Reason |', '| :--- | :--- | ---: | :--- |']
  for (const entry of sortBaselineEntries(entries)) {
    lines.push(
      `| ${mdCell(entry.task)} | ${entry.status} | ${entry.durationMs} | ${mdCell(entry.reason ?? '—')} |`,
    )
  }
  return `${lines.join('\n')}\n`
}

// ---------------------------------------------------------------------------
// Toolchain detection (PATH-stubbable for honest UNAVAILABLE tests)
// ---------------------------------------------------------------------------

export interface ToolchainDetection {
  readonly command: string
  readonly available: boolean
  readonly resolvedPath: string | null
}

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export function detectToolchain(
  command: string,
  pathValue: string = process.env.PATH ?? '',
): ToolchainDetection {
  if (command.includes('/') || command.includes('\\')) {
    return isExecutableFile(command)
      ? { command, available: true, resolvedPath: command }
      : { command, available: false, resolvedPath: null }
  }
  for (const dir of pathValue.split(delimiter)) {
    if (dir === '') continue
    const candidate = join(dir, command)
    if (isExecutableFile(candidate)) {
      return { command, available: true, resolvedPath: candidate }
    }
  }
  return { command, available: false, resolvedPath: null }
}

async function execFileResult(
  file: string,
  args: readonly string[],
  options: {
    readonly cwd?: string
    readonly env: Record<string, string | undefined>
    readonly timeoutMs?: number
  },
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(file, [...args], {
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      env: options.env,
      timeout: options.timeoutMs ?? 15_000,
      windowsHide: true,
    })
    return { exitCode: 0, stdout: String(stdout), stderr: String(stderr) }
  } catch (error) {
    const record = error as { code?: unknown; stdout?: unknown; stderr?: unknown }
    return {
      exitCode: typeof record.code === 'number' ? record.code : 1,
      stdout: typeof record.stdout === 'string' ? record.stdout : '',
      stderr: typeof record.stderr === 'string' ? record.stderr : errorDetail(error),
    }
  }
}

// ---------------------------------------------------------------------------
// Polyglot fixture tasks (in-repo programs under tests/fixtures/swe-eval/)
// ---------------------------------------------------------------------------

export interface PolyglotSweEvalTask {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly language: 'python' | 'go' | 'rust'
  readonly toolchain: string
  /** Fixture path relative to tests/fixtures/swe-eval/. */
  readonly fixtureRelPath: string
}

export const POLYGLOT_SWE_EVAL_TASKS: readonly PolyglotSweEvalTask[] = [
  {
    id: 'polyglot-python-token-expiry',
    title: 'Python token-expiry boundary (swe-01 equivalent)',
    description:
      'Fixture program asserts the boundary rule: reject at/before now, malformed timestamps, and negative TTL.',
    language: 'python',
    toolchain: 'python3',
    fixtureRelPath: 'python-token-expiry/token_expiry.py',
  },
  {
    id: 'polyglot-go-invoice-cents',
    title: 'Go invoice cents rounding (swe-02 equivalent)',
    description:
      'Fixture program asserts integer-cents invoice totals with no IEEE-754 drift (0.1 + 0.2 = 30 cents).',
    language: 'go',
    toolchain: 'go',
    fixtureRelPath: 'go-invoice/main.go',
  },
  {
    id: 'polyglot-rust-boundary',
    title: 'Rust token-expiry boundary (swe-01 equivalent)',
    description:
      'Fixture program asserts expiry must be strictly after now; compiled with rustc into a temp binary.',
    language: 'rust',
    toolchain: 'rustc',
    fixtureRelPath: 'rust-boundary/main.rs',
  },
]

export async function runPolyglotTask(
  task: PolyglotSweEvalTask,
  options?: SweEvalRunOptions,
): Promise<SweEvalBaselineEntry> {
  const startedAt = Date.now()
  const env = childEnvOf(options)
  const detection = detectToolchain(task.toolchain, env.PATH ?? '')
  if (!detection.available || detection.resolvedPath === null) {
    return {
      task: task.id,
      status: 'UNAVAILABLE',
      durationMs: Date.now() - startedAt,
      reason: `toolchain '${task.toolchain}' not found on PATH — install it or extend PATH; never fabricated`,
    }
  }
  const fixtureAbs = join(repoRootOf(options), 'tests', 'fixtures', 'swe-eval', task.fixtureRelPath)
  if (!existsSync(fixtureAbs)) {
    return {
      task: task.id,
      status: 'UNAVAILABLE',
      durationMs: Date.now() - startedAt,
      reason: `fixture missing on this base: tests/fixtures/swe-eval/${task.fixtureRelPath}`,
    }
  }
  const timeoutMs = options?.timeoutMs ?? 60_000
  try {
    if (task.language === 'rust') {
      const outDir = mkdtempSync(join(tmpdir(), 'pantheon-swe-eval-rust-'))
      try {
        const binary = join(outDir, 'fixture')
        const compiled = await execFileResult(detection.resolvedPath, [fixtureAbs, '-o', binary], {
          env,
          timeoutMs,
        })
        if (compiled.exitCode !== 0) {
          return {
            task: task.id,
            status: 'FAIL',
            durationMs: Date.now() - startedAt,
            reason: oneLine(compiled.stderr || compiled.stdout || 'rustc failed'),
          }
        }
        const ran = await execFileResult(binary, [], { env, timeoutMs })
        return {
          task: task.id,
          status: ran.exitCode === 0 ? 'PASS' : 'FAIL',
          durationMs: Date.now() - startedAt,
          ...(ran.exitCode === 0
            ? {}
            : { reason: oneLine(ran.stderr || ran.stdout || `fixture exited ${ran.exitCode}`) }),
        }
      } finally {
        rmSync(outDir, { recursive: true, force: true })
      }
    }
    const args = task.language === 'go' ? ['run', fixtureAbs] : [fixtureAbs]
    const ran = await execFileResult(detection.resolvedPath, args, {
      cwd: dirname(fixtureAbs),
      env,
      timeoutMs,
    })
    return {
      task: task.id,
      status: ran.exitCode === 0 ? 'PASS' : 'FAIL',
      durationMs: Date.now() - startedAt,
      ...(ran.exitCode === 0
        ? {}
        : { reason: oneLine(ran.stderr || ran.stdout || `fixture exited ${ran.exitCode}`) }),
    }
  } catch (error) {
    return {
      task: task.id,
      status: 'FAIL',
      durationMs: Date.now() - startedAt,
      reason: oneLine(errorDetail(error)),
    }
  }
}

// ---------------------------------------------------------------------------
// Pantheon regression tasks (derived from the PR1 roadmap defects). Each
// invokes the REAL module on this base when present; the Psychoscript GUI
// manifest check is honestly static (TOML manifest, no runtime import).
// ---------------------------------------------------------------------------

export interface PantheonRegressionTask {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly kind: 'behavioral' | 'static'
  /** Real module invoked (behavioral) or inspected (static), repo-relative. */
  readonly moduleRelPath: string
  /** Where the fix lands; used in FAIL reasons until stacks merge. */
  readonly stackNote: string
}

export const PANTHEON_REGRESSION_TASKS: readonly PantheonRegressionTask[] = [
  {
    id: 'regression-gui-psychoscript-manifest',
    title: 'Psychoscript GUI manifest replaces the legacy Electron entry (static)',
    description:
      'src/plugins/tui/gui/plugin.toml must declare the Pantheon Psychoscript manifest (id, contract, entry, minimal network capability) now that the legacy gui.tsx was retired.',
    kind: 'static',
    moduleRelPath: 'src/plugins/tui/gui/plugin.toml',
    stackNote: 'fix lands in PR1 stack; flips PASS at integration',
  },
  {
    id: 'regression-routing-eof-no-newline',
    title: 'Routing skills rewrite preserves EOF without trailing newline',
    description:
      'applyRoutingSkills must not invent a trailing newline (or glue lines) when the skills block ends the file without one.',
    kind: 'behavioral',
    moduleRelPath: 'scripts/routing-skills.mjs',
    stackNote: 'fix lands in PR1 stack; flips PASS at integration',
  },
  {
    id: 'regression-optimize-argv-slug',
    title: 'optimize.mjs argv safety for slug directories (static)',
    description:
      'git ls-files must receive the slug directory as an argv entry (execFileSync), never interpolated into a shell string.',
    kind: 'static',
    moduleRelPath: 'scripts/optimize.mjs',
    stackNote: 'fix lands in PR1 stack; flips PASS at integration',
  },
]

type ApplyRoutingSkillsFn = (
  routingText: string,
  skillsByAgent: Readonly<Record<string, readonly string[]>>,
) => { readonly text: string; readonly errors: readonly string[] }

const ROUTING_EOF_FIXTURE = ['agents:', '  zeus:', '    skills:', '    - old-grant'].join('\n')
const ROUTING_EOF_EXPECTED = [
  'agents:',
  '  zeus:',
  '    skills:',
  '    - old-grant',
  '    - new-grant',
].join('\n')

function readRepoText(rootDir: string, relPath: string): string | null {
  const absPath = join(rootDir, relPath)
  return existsSync(absPath) ? readFileSync(absPath, 'utf8') : null
}

export async function runRegressionTask(
  task: PantheonRegressionTask,
  options?: SweEvalRunOptions,
): Promise<SweEvalBaselineEntry> {
  const startedAt = Date.now()
  const rootDir = repoRootOf(options)
  const done = (status: SweEvalTaskStatus, reason?: string): SweEvalBaselineEntry => ({
    task: task.id,
    status,
    durationMs: Date.now() - startedAt,
    ...(reason !== undefined ? { reason } : {}),
  })

  if (task.kind === 'behavioral' && task.id === 'regression-routing-eof-no-newline') {
    const moduleAbs = join(rootDir, task.moduleRelPath)
    if (!existsSync(moduleAbs)) {
      return done('UNAVAILABLE', `module missing on this base: ${task.moduleRelPath}`)
    }
    try {
      const mod = (await import(pathToFileURL(moduleAbs).href)) as {
        applyRoutingSkills?: ApplyRoutingSkillsFn
      }
      if (typeof mod.applyRoutingSkills !== 'function') {
        return done('FAIL', `expected export applyRoutingSkills absent in ${task.moduleRelPath}`)
      }
      const result = mod.applyRoutingSkills(ROUTING_EOF_FIXTURE, {
        zeus: ['old-grant', 'new-grant'],
      })
      const pass =
        result.errors.length === 0 &&
        result.text === ROUTING_EOF_EXPECTED &&
        !result.text.endsWith('\n')
      return pass
        ? done('PASS')
        : done(
            'FAIL',
            `EOF-without-newline rewrite drifted (${task.stackNote}): got ${JSON.stringify(result.text)}`,
          )
    } catch (error) {
      return done('FAIL', oneLine(errorDetail(error)))
    }
  }

  const source = readRepoText(rootDir, task.moduleRelPath)
  if (source === null) {
    return done('UNAVAILABLE', `module missing on this base: ${task.moduleRelPath}`)
  }
  const staticNote = `static source check on ${task.moduleRelPath} (surface not importable by harness)`
  if (task.id === 'regression-gui-psychoscript-manifest') {
    const manifestShape =
      /^id\s*=\s*"pantheon"$/m.test(source) &&
      /^contract\s*=\s*"\d+\.\d+"$/m.test(source) &&
      /^entry\s*=\s*"init\.js"$/m.test(source) &&
      /^capabilities\s*=\s*\["network"\]$/m.test(source)
    return manifestShape
      ? done('PASS', staticNote)
      : done('FAIL', `${staticNote}; Psychoscript GUI manifest shape drifted (${task.stackNote})`)
  }
  if (task.id === 'regression-optimize-argv-slug') {
    const shellInterpolated = /execSync\(\s*`git ls-files/.test(source)
    const argvSafe = /execFileSync\(\s*['"]git['"]\s*,\s*\[\s*['"]ls-files['"]/.test(source)
    return !shellInterpolated && argvSafe
      ? done('PASS', staticNote)
      : done(
          'FAIL',
          `${staticNote}; slug still interpolated into a shell string (${task.stackNote})`,
        )
  }
  return done('FAIL', `no regression runner wired for ${task.id}`)
}

// ---------------------------------------------------------------------------
// v2.8 capability evals. Structural probes call only modules present on this
// base (via dynamic import of an absolute path — missing modules are never
// imported statically). Absent modules emit UNAVAILABLE with the stack note
// naming where the module lands; existing test suites can additionally run
// as harness steps via `includeCapabilitySuites`.
// ---------------------------------------------------------------------------

export type SweEvalCapabilityProbe =
  | 'counsel-tier'
  | 'policy-gates'
  | 'teamwork-waves'
  | 'module-load'

export interface SweEvalCapabilityEval {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly probe: SweEvalCapabilityProbe
  readonly moduleRelPath: string
  readonly suiteRelPath: string
  readonly stackNote: string
}

export const V28_CAPABILITY_EVALS: readonly SweEvalCapabilityEval[] = [
  {
    id: 'capability-counsel-tier',
    title: 'CounselQuestion signal to tier table',
    description:
      'decideCounselTier golden rows: low/single Tier0, manual override Tier1, irreversible Tier2, abstain ask-first.',
    probe: 'counsel-tier',
    moduleRelPath: 'src/pantheon/counsel-tiers.ts',
    suiteRelPath: 'tests/pantheon/teamwork-counsel.test.ts',
    stackNote: 'module present on this base',
  },
  {
    id: 'capability-policy-gates',
    title: 'Policy gates layered resolution',
    description: 'resolvePolicyDecision: OS tools ask by default; hard-deny is supreme.',
    probe: 'policy-gates',
    moduleRelPath: 'src/pantheon/policy-gates.ts',
    suiteRelPath: 'tests/pantheon/policy-gates.test.ts',
    stackNote: 'module lands in PR17 stack',
  },
  {
    id: 'capability-teamwork-waves',
    title: 'Teamwork roster and wave planning',
    description:
      'composeRoster includes canonical zeus; planTeamworkWaves orders deps and rejects duplicates.',
    probe: 'teamwork-waves',
    moduleRelPath: 'src/pantheon/teamwork-orchestration.ts',
    suiteRelPath: 'tests/pantheon/teamwork-counsel.test.ts',
    stackNote: 'module lands in PR8 stack',
  },
  {
    id: 'capability-design-evidence',
    title: 'Design evidence gates',
    description: 'Design-evidence module probe; wired at integration when the PR16 stack merges.',
    probe: 'module-load',
    moduleRelPath: 'src/pantheon/design-evidence.ts',
    suiteRelPath: 'tests/pantheon/design-evidence.test.ts',
    stackNote: 'module lands in PR16 stack; wired at integration',
  },
]

interface CounselTierProbeModule {
  readonly buildCounselQuestion?: (input: {
    readonly objective: string
    readonly domains: readonly string[]
    readonly risk?: string
  }) => unknown
  readonly decideCounselTier?: (
    question: unknown,
    signals?: Readonly<Record<string, unknown>>,
  ) => { readonly tier: number | null; readonly action: string }
}

interface PolicyGateProbeModule {
  readonly resolvePolicyDecision?: (input: {
    readonly tool: string
    readonly hardDeny?: boolean
  }) => { readonly effect: string }
}

interface TeamworkProbeModule {
  readonly composeRoster?: (
    input?: unknown,
  ) => Array<{ readonly id: string; readonly source: string }>
  readonly planTeamworkWaves?: (
    tasks: readonly { readonly id: string; readonly dependsOn?: readonly string[] }[],
  ) => { readonly ok: boolean; readonly waves: readonly (readonly string[])[] }
}

async function probeCounselTier(moduleAbs: string): Promise<boolean> {
  const mod = (await import(pathToFileURL(moduleAbs).href)) as CounselTierProbeModule
  if (
    typeof mod.buildCounselQuestion !== 'function' ||
    typeof mod.decideCounselTier !== 'function'
  ) {
    return false
  }
  const low = mod.buildCounselQuestion({ objective: 'probe', domains: ['backend'], risk: 'low' })
  const broad = mod.buildCounselQuestion({ objective: 'probe', domains: ['a', 'b'], risk: 'high' })
  const rows: Array<readonly [unknown, Readonly<Record<string, unknown>>, number | null, string]> =
    [
      [low, {}, 0, 'dispatch'],
      [low, { manualOverride: true }, 1, 'dispatch'],
      [low, { irreversible: true }, 2, 'dispatch'],
      [low, { routerAbstain: true }, null, 'ask-first'],
      [broad, {}, 1, 'dispatch'],
    ]
  return rows.every(([question, signals, tier, action]) => {
    const decision = mod.decideCounselTier?.(question, signals)
    return decision?.tier === tier && decision?.action === action
  })
}

async function probePolicyGates(moduleAbs: string): Promise<boolean> {
  const mod = (await import(pathToFileURL(moduleAbs).href)) as PolicyGateProbeModule
  if (typeof mod.resolvePolicyDecision !== 'function') return false
  const osTool = mod.resolvePolicyDecision({ tool: 'shell' })
  const hardDenied = mod.resolvePolicyDecision({ tool: 'shell', hardDeny: true })
  return osTool.effect === 'ask' && hardDenied.effect === 'deny'
}

async function probeTeamworkWaves(moduleAbs: string): Promise<boolean> {
  const mod = (await import(pathToFileURL(moduleAbs).href)) as TeamworkProbeModule
  if (typeof mod.composeRoster !== 'function' || typeof mod.planTeamworkWaves !== 'function') {
    return false
  }
  const roster = mod.composeRoster({})
  const hasZeus = roster.some((entry) => entry.id === 'zeus' && entry.source === 'canonical')
  const ordered = mod.planTeamworkWaves([{ id: 'a' }, { id: 'b', dependsOn: ['a'] }])
  const orderedOk =
    ordered.ok &&
    ordered.waves.length === 2 &&
    ordered.waves[0]?.[0] === 'a' &&
    ordered.waves[1]?.[0] === 'b'
  const duplicate = mod.planTeamworkWaves([{ id: 'a' }, { id: 'a' }])
  return hasZeus && orderedOk && !duplicate.ok
}

export async function runCapabilityEval(
  capability: SweEvalCapabilityEval,
  options?: SweEvalRunOptions,
): Promise<SweEvalBaselineEntry> {
  const startedAt = Date.now()
  const rootDir = repoRootOf(options)
  const moduleAbs = join(rootDir, capability.moduleRelPath)
  if (!existsSync(moduleAbs)) {
    return {
      task: capability.id,
      status: 'UNAVAILABLE',
      durationMs: Date.now() - startedAt,
      reason: `${capability.stackNote}; module absent on this base (${capability.moduleRelPath})`,
    }
  }
  try {
    let pass: boolean
    if (capability.probe === 'counsel-tier') pass = await probeCounselTier(moduleAbs)
    else if (capability.probe === 'policy-gates') pass = await probePolicyGates(moduleAbs)
    else if (capability.probe === 'teamwork-waves') pass = await probeTeamworkWaves(moduleAbs)
    else {
      const mod = (await import(pathToFileURL(moduleAbs).href)) as Record<string, unknown>
      pass = Object.keys(mod).length > 0
    }
    return {
      task: capability.id,
      status: pass ? 'PASS' : 'FAIL',
      durationMs: Date.now() - startedAt,
      ...(pass
        ? {}
        : {
            reason: `structural probe '${capability.probe}' failed against ${capability.moduleRelPath}`,
          }),
    }
  } catch (error) {
    return {
      task: capability.id,
      status: 'FAIL',
      durationMs: Date.now() - startedAt,
      reason: oneLine(errorDetail(error)),
    }
  }
}

/** Run a capability eval's existing test suite as a harness step (via tsx). */
export async function runCapabilitySuiteEval(
  capability: SweEvalCapabilityEval,
  options?: SweEvalRunOptions,
): Promise<SweEvalBaselineEntry> {
  const startedAt = Date.now()
  const rootDir = repoRootOf(options)
  const task = `${capability.id}-suite`
  const unavailable = (reason: string): SweEvalBaselineEntry => ({
    task,
    status: 'UNAVAILABLE',
    durationMs: Date.now() - startedAt,
    reason,
  })
  if (!existsSync(join(rootDir, capability.moduleRelPath))) {
    return unavailable(
      `${capability.stackNote}; module absent on this base (${capability.moduleRelPath})`,
    )
  }
  const suiteAbs = join(rootDir, capability.suiteRelPath)
  if (!existsSync(suiteAbs)) {
    return unavailable(`suite missing on this base: ${capability.suiteRelPath}`)
  }
  const tsxPath = options?.capabilityTsxPath ?? join(rootDir, 'node_modules', '.bin', 'tsx')
  if (!isExecutableFile(tsxPath)) {
    return unavailable(`tsx runner not installed at ${tsxPath} — run npm ci first`)
  }
  const ran = await execFileResult(tsxPath, [suiteAbs], {
    cwd: rootDir,
    env: childEnvOf(options),
    timeoutMs: options?.timeoutMs ?? 120_000,
  })
  return {
    task,
    status: ran.exitCode === 0 ? 'PASS' : 'FAIL',
    durationMs: Date.now() - startedAt,
    ...(ran.exitCode === 0
      ? {}
      : { reason: oneLine(ran.stderr || ran.stdout || `suite exited ${ran.exitCode}`) }),
  }
}

// ---------------------------------------------------------------------------
// Baseline runner + CLI
// ---------------------------------------------------------------------------

/**
 * Run the full v2 baseline in a deterministic group order (canonical,
 * polyglot, regression, capability probes, optional capability suites) and
 * return entries sorted by task id. A failing or unavailable step never
 * aborts the remaining steps.
 */
export async function runSweEvalBaseline(
  options?: SweEvalRunOptions,
): Promise<readonly SweEvalBaselineEntry[]> {
  const entries: SweEvalBaselineEntry[] = []

  for (const task of CANONICAL_SWE_EVAL_TASKS) {
    const startedAt = Date.now()
    try {
      const result = await evaluateSweTask(task)
      const pass = result.failedBeforePatch && result.passedAfterPatch
      entries.push({
        task: task.id,
        status: pass ? 'PASS' : 'FAIL',
        durationMs: result.durationMs,
        ...(pass
          ? {}
          : {
              reason: `RED before patch: ${String(result.failedBeforePatch)}; GREEN after: ${String(result.passedAfterPatch)}`,
            }),
      })
    } catch (error) {
      entries.push({
        task: task.id,
        status: 'FAIL',
        durationMs: Date.now() - startedAt,
        reason: oneLine(errorDetail(error)),
      })
    }
  }

  for (const task of POLYGLOT_SWE_EVAL_TASKS) {
    entries.push(await runPolyglotTask(task, options))
  }
  for (const task of PANTHEON_REGRESSION_TASKS) {
    entries.push(await runRegressionTask(task, options))
  }
  for (const capability of V28_CAPABILITY_EVALS) {
    entries.push(await runCapabilityEval(capability, options))
    if (options?.includeCapabilitySuites === true) {
      entries.push(await runCapabilitySuiteEval(capability, options))
    }
  }

  return sortBaselineEntries(entries)
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isDirectRun) {
  const args = process.argv.slice(2)
  const unknown = args.filter(
    (arg) => arg !== '--markdown' && arg !== '--suites' && arg !== '--json',
  )
  if (unknown.length > 0) {
    console.error(`unknown argument(s): ${unknown.join(', ')}`)
    console.error('usage: tsx src/pantheon/swe-eval-harness.ts [--json|--markdown] [--suites]')
    process.exitCode = 2
  } else {
    const entries = await runSweEvalBaseline({
      includeCapabilitySuites:
        args.includes('--suites') || process.env.SWE_EVAL_INCLUDE_SUITES === '1',
    })
    if (args.includes('--markdown')) {
      process.stdout.write(formatSweEvalBaselineMarkdown(entries))
    } else {
      process.stdout.write(`${JSON.stringify(toSweEvalBaselineSummary(entries), null, 2)}\n`)
    }
    if (entries.some((entry) => entry.status === 'FAIL')) process.exitCode = 1
  }
}
