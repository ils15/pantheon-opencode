/**
 * Checks that run right after a worker branch lands (`merge-check.ts`).
 *
 * Two slices can each pass alone and break together, and a worker can report a
 * test it never ran. So `merge_ephemeral(mode:"apply")` runs the checks again on
 * the merged files, and undoes the merge when one fails.
 *
 * The command recorded by a worker is text written by a model, so only a plain
 * call to a known test, lint or type runner is accepted: no shell, no pipes, no
 * flags that rewrite files. `PANTHEON_MERGE_CHECK` is written by the user and may
 * name any single command.
 */

import { spawn } from 'node:child_process'
import { autoPermissionsEnabled, strictCommand } from './auto-permissions.ts'
import type { StepLedgerStore } from './step-ledger.ts'

export const MERGE_CHECK_ENV = 'PANTHEON_MERGE_CHECK'
/** All checks of one merge together: the merge lock is held while they run. */
export const MERGE_CHECK_BUDGET_MS = 120_000
const MAX_COMMANDS = 4
const MAX_OUTPUT_CHARS = 2_000

export interface MergeCheckCommand {
  readonly command: string
  /** Steps whose recorded verification this is; absent for the user's own command. */
  readonly stepKeys?: readonly string[]
}

export interface MergeCheckRun {
  readonly command: string
  readonly exitCode: number | null
  readonly durationMs: number
}

export interface MergeCheckResult {
  /** `not_run` and `timed_out` prove nothing either way, so they never undo a merge. */
  readonly status: 'passed' | 'failed' | 'timed_out' | 'not_run'
  readonly runs?: readonly MergeCheckRun[]
  /** End of the output of the check that failed or timed out. */
  readonly output?: string
  readonly reason?: string
}

const SCRIPT_RE = /^(?:test|check|lint|typecheck|type-check)(?:[:_-][\w:.-]+)?$/
const TEST_FILE_RE = /(?:^|[./_-])(?:test|tests|spec)(?:[./_-]|$)/
/** Flags that make a runner change files, or keep it running. */
const REWRITE_FLAG_RE =
  /^(?:--fix(?:-.*)?|--write|--unsafe|--apply(?:-.*)?|-u|--update(?:-?snapshots?)?|--snapshot-update|--watch(?:All)?)(?:=|$)/i
const NODE_TOOLS: Readonly<Record<string, (args: readonly string[]) => boolean>> = {
  vitest: () => true,
  jest: () => true,
  mocha: () => true,
  tsc: () => true,
  eslint: () => true,
  biome: (args) => ['check', 'ci', 'lint'].includes(args[0] ?? ''),
  playwright: (args) => args[0] === 'test',
  tsx: (args) => args.some((arg) => arg === '--test' || TEST_FILE_RE.test(arg)),
}

/**
 * Argument vector of a recorded verification that is safe to repeat, or
 * `undefined`. `npx` never downloads a tool here.
 */
export function repeatableCheck(command: string): string[] | undefined {
  const parsed = strictCommand(command)
  if (!parsed) return undefined
  const [bin = '', ...args] = parsed
  if (args.some((arg) => REWRITE_FLAG_RE.test(arg))) return undefined
  switch (bin) {
    case 'node':
      return args.includes('--test') &&
        !args.some((arg) => /^(?:-[^-]*[epr]|--(?:eval|print|require|import|loader))/.test(arg))
        ? parsed
        : undefined
    case 'npm':
    case 'pnpm':
    case 'yarn':
    case 'bun': {
      const script = args[0] === 'run' ? args[1] : args[0]
      return script && SCRIPT_RE.test(script) ? parsed : undefined
    }
    case 'npx': {
      const rest = args[0] === '--no-install' || args[0] === '--no' ? args.slice(1) : args
      const tool = NODE_TOOLS[rest[0] ?? '']
      return tool?.(rest.slice(1)) ? ['npx', '--no-install', ...rest] : undefined
    }
    case 'python':
    case 'python3':
      return args[0] === '-m' && args[1] === 'pytest' ? parsed : undefined
    case 'pytest':
      return parsed
    case 'ruff':
      return args[0] === 'check' ? parsed : undefined
    case 'cargo':
      return ['test', 'check', 'clippy'].includes(args[0] ?? '') ? parsed : undefined
    case 'go':
      return ['test', 'vet'].includes(args[0] ?? '') ? parsed : undefined
    default:
      return NODE_TOOLS[bin]?.(args) ? parsed : undefined
  }
}

export type MergeCheckPlan =
  | { readonly kind: 'run'; readonly commands: readonly MergeCheckCommand[] }
  | { readonly kind: 'skip'; readonly reason: string }

/**
 * What to run for `stepKey`: the user's command when there is one, otherwise the
 * step's own verification plus those of the slices already merged on this base.
 */
export function planMergeCheck(
  ledger: StepLedgerStore,
  stepKey: string,
  baseHead: string,
  env: Record<string, string | undefined> = process.env,
): MergeCheckPlan {
  const setting = (env[MERGE_CHECK_ENV] ?? 'auto').trim()
  if (/^(?:off|0|false)$/i.test(setting))
    return { kind: 'skip', reason: `${MERGE_CHECK_ENV} is off` }
  if (setting && !/^auto$/i.test(setting)) return { kind: 'run', commands: [{ command: setting }] }
  if (!autoPermissionsEnabled(env)) {
    return {
      kind: 'skip',
      reason: 'PANTHEON_AUTO_PERMISSIONS is off, so nothing runs without your yes',
    }
  }
  const neighbours = Object.values(ledger.steps).filter(
    (step) =>
      step.stepKey !== stepKey && step.ephemeral?.mergedAt && step.ephemeral.baseHead === baseHead,
  )
  const byCommand = new Map<string, string[]>()
  for (const step of [ledger.steps[stepKey], ...neighbours]) {
    const command = step?.verificationCommand?.trim()
    if (!step || !command || !repeatableCheck(command)) continue
    byCommand.set(command, [...(byCommand.get(command) ?? []), step.stepKey])
  }
  const commands = [...byCommand]
    .slice(0, MAX_COMMANDS)
    .map(([command, stepKeys]) => ({ command, stepKeys }))
  return commands.length > 0
    ? { kind: 'run', commands }
    : {
        kind: 'skip',
        reason: 'the step recorded no test, lint or type command that can be repeated',
      }
}

type ProcessOutcome = {
  readonly exitCode: number | null
  readonly output: string
  readonly timedOut: boolean
  readonly startError?: string
}

function runProcess(
  argv: readonly string[],
  cwd: string,
  timeoutMs: number,
): Promise<ProcessOutcome> {
  return new Promise((resolve) => {
    let output = ''
    let timedOut = false
    const [bin = '', ...args] = argv
    // Its own process group, so a timeout also ends what the runner started.
    const group = process.platform !== 'win32'
    const child = spawn(bin, args, {
      cwd,
      detached: group,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Inherited, this one makes a nested `node --test` report success without running.
      env: { ...process.env, CI: process.env.CI ?? '1', NODE_TEST_CONTEXT: undefined },
    })
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-MAX_OUTPUT_CHARS * 4)
    }
    child.stdout?.on('data', keep)
    child.stderr?.on('data', keep)
    const timer = setTimeout(() => {
      timedOut = true
      try {
        if (group && child.pid) process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {
        /* already gone */
      }
    }, timeoutMs)
    child.once('error', (error) => {
      clearTimeout(timer)
      resolve({ exitCode: null, output, timedOut, startError: error.message })
    })
    child.once('close', (exitCode) => {
      clearTimeout(timer)
      resolve({ exitCode, output, timedOut })
    })
  })
}

export async function runMergeCheck(
  plan: MergeCheckPlan,
  cwd: string,
  budgetMs: number = MERGE_CHECK_BUDGET_MS,
): Promise<MergeCheckResult> {
  if (plan.kind === 'skip') return { status: 'not_run', reason: plan.reason }
  const deadline = Date.now() + budgetMs
  const runs: MergeCheckRun[] = []
  for (const { command, stepKeys } of plan.commands) {
    const argv = stepKeys ? repeatableCheck(command) : strictCommand(command)
    if (!argv) {
      return {
        status: 'not_run',
        runs,
        reason: `${MERGE_CHECK_ENV} must be one plain command, without pipes, redirects or "&&"`,
      }
    }
    const startedAt = Date.now()
    const outcome = await runProcess(argv, cwd, Math.max(1, deadline - startedAt))
    if (outcome.startError) {
      return {
        status: 'not_run',
        runs,
        reason: `"${command}" could not start: ${outcome.startError}`,
      }
    }
    runs.push({ command, exitCode: outcome.exitCode, durationMs: Date.now() - startedAt })
    const output = outcome.output.trim().slice(-MAX_OUTPUT_CHARS)
    if (outcome.timedOut) {
      return {
        status: 'timed_out',
        runs,
        output,
        reason: `the checks took over ${budgetMs / 1000} s`,
      }
    }
    if (outcome.exitCode !== 0) return { status: 'failed', runs, output }
  }
  return { status: 'passed', runs }
}
