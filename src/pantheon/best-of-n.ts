/**
 * Native `best_of_n` worktree orchestration (`best-of-n.ts`).
 *
 * Runs N sibling candidates in parallel, filters them by real test execution,
 * elects a winner through a blind council vote (or a deterministic fallback),
 * and cleans up losers deterministically. The pipeline is:
 *
 *   fan-out -> verify (test execution) -> blind elect -> cleanup -> receipts
 *
 * Election precedence (fixed, covered by tests):
 * 1. Only candidates whose injected verifier reports `passed` are eligible.
 *    Zero eligible candidates is a deterministic FAIL (`no_passing_candidate`)
 *    with every candidate cleaned up and per-candidate receipts recorded.
 * 2. Exactly one eligible candidate wins outright (`single_eligible`); the
 *    elector is not consulted.
 * 3. Otherwise the injected elector receives a blind ballot — shuffled
 *    `cand-<i>` ids and diffs with no author, model, agent, branch, stepKey, or
 *    worktree labels — and returns council votes (`{ model, choice }`, the
 *    existing verdict-tool shape). Tallying enforces 1 vote per model (the
 *    council-agora rule): repeat votes from the same model are recorded but
 *    not counted. A unique maximum wins (`council_majority`); a tied maximum
 *    falls through to the deterministic tie-break among the tied candidates
 *    only (`council_tie_break`).
 * 4. With no elector, no valid votes, or an elector failure, the deterministic
 *    tie-break decides among all eligible candidates (`fallback_tie_break`):
 *    higher passed-test count, then smaller diff (bytes), then lexicographically
 *    smaller diff hash.
 *
 * Bounds: at most {@link MAX_BEST_OF_N_CANDIDATES} candidates, an optional
 * total wall-clock budget, and an optional total cost budget (summed candidate
 * `costUsd`). Budget breaches after fan-out are a FAIL for the whole run with
 * all candidates cleaned up; the elector never sees over-budget candidates.
 *
 * Cleanup: loser worktrees and branches are removed; the winner's branch
 * (`pantheon/eph/<key>`, produced by the ephemeral seam) is retained while its
 * disposable worktree is removed. Cleanup failures are surfaced as outcome
 * warnings, never silently swallowed.
 *
 * Seams (flagged): this module needs NO edits in `ephemeral-worker.ts` or
 * `step-runner.ts`. The production runner factory
 * {@link createEphemeralWorkerBestOfNRunner} calls the existing
 * `spawnEphemeralWorker` with `isolateWorktree: true, keepWorktree: true`, which
 * already preserves `pantheon/eph/<stepKey>` branches; test execution is
 * delegated to the injected verifier ({@link createExecVerifier} runs a real
 * command in each candidate worktree). Wiring a `best_of_n` parameter into the
 * step-ledger tool / plugin registry is intentionally out of scope for this
 * slice — the orchestrator is library-level and its inputs are data only.
 *
 * @module pantheon/best-of-n
 */

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { spawnEphemeralWorker } from './ephemeral-worker.ts'
import type { SubSessionDomainLike } from './step-runner.ts'

const execFileAsync = promisify(execFile)

/** Hard cap on parallel candidates (1 verifier per 2–4 branches is the sibling pattern). */
export const MAX_BEST_OF_N_CANDIDATES = 4

export interface BestOfNCandidateSpec {
  readonly role?: string
  readonly baseAgent?: string
  readonly model?: string
}

export interface BestOfNCandidateRunInput {
  readonly index: number
  readonly stepKey: string
  readonly cwd: string
  readonly objective: string
  readonly role?: string
  readonly baseAgent?: string
  readonly model?: string
  readonly wallClockMs?: number
  readonly maxCostUsd?: number
  readonly extraContext?: string
}

export interface BestOfNCandidateRunResult {
  readonly ok: boolean
  readonly worktreeDir?: string
  readonly branch?: string
  readonly baseHead?: string
  readonly diff?: string
  readonly diffSummary?: string
  readonly costUsd?: number
  readonly elapsedMs?: number
  readonly sessionID?: string
  readonly role?: string
  readonly baseAgent?: string
  readonly model?: string
  readonly error?: string
}

export type BestOfNRunnerFn = (
  input: BestOfNCandidateRunInput,
) => Promise<BestOfNCandidateRunResult> | BestOfNCandidateRunResult

/** Author-known candidate record handed to the (trusted) verifier and cleanup. */
export interface BestOfNCandidateContext {
  readonly index: number
  readonly stepKey: string
  readonly cwd: string
  readonly role?: string
  readonly baseAgent?: string
  readonly model?: string
  readonly worktreeDir?: string
  readonly branch?: string
  readonly baseHead?: string
  readonly sessionID?: string
  readonly diff?: string
  readonly costUsd?: number
}

export interface BestOfNVerificationResult {
  readonly passed: boolean
  readonly command: string
  readonly output?: string
  readonly passedCount?: number
  readonly failedCount?: number
}

export type BestOfNVerifierFn = (
  candidate: BestOfNCandidateContext,
) => Promise<BestOfNVerificationResult> | BestOfNVerificationResult

/**
 * Blind ballot entry given to the elector. Deliberately carries ONLY the diff
 * and its test counts — no author, model, agent, branch, stepKey, or path
 * labels, so the council judgment cannot leak candidate identity.
 */
export interface BlindCandidate {
  readonly blindId: string
  readonly diff: string
  readonly diffHash: string
  readonly passedCount: number
  readonly failedCount: number
}

/** One council vote; `choice` is a blind id from the ballot. */
export interface CouncilVote {
  readonly model: string
  readonly choice: string
}

export type BestOfNElectorFn = (
  ballot: readonly BlindCandidate[],
) => Promise<readonly CouncilVote[]> | readonly CouncilVote[]

export interface BestOfNCleanupResult {
  readonly ok: boolean
  readonly warning?: string
  readonly worktreeRemoved?: boolean
  readonly branchRetained?: boolean
}

export type BestOfNCleanupFn = (
  candidate: BestOfNCandidateContext,
  opts: { readonly keepBranch: boolean; readonly isWinner: boolean },
) => Promise<BestOfNCleanupResult> | BestOfNCleanupResult

export type BestOfNOutcomeReason =
  | 'single_eligible'
  | 'council_majority'
  | 'council_tie_break'
  | 'fallback_tie_break'
  | 'no_passing_candidate'
  | 'wall_clock_exceeded'
  | 'max_cost_exceeded'

export interface BestOfNCountedVote extends CouncilVote {
  readonly counted: boolean
}

export interface BestOfNCandidateReceipt {
  readonly index: number
  readonly stepKey: string
  readonly role?: string
  readonly baseAgent?: string
  readonly model?: string
  readonly branch?: string
  readonly worktreeDir?: string
  readonly blindId?: string
  readonly workerOk: boolean
  readonly workerError?: string
  readonly verificationPassed: boolean
  readonly testCommand: string
  readonly testReceipt: string
  readonly passedCount: number
  readonly failedCount: number
  readonly diffHash: string
  readonly receiptHash: string
  readonly diffSizeBytes: number
  readonly elected: boolean
  readonly cleanup: {
    readonly attempted: boolean
    readonly ok: boolean
    readonly warning?: string
    readonly branchRetained: boolean
    readonly worktreeRemoved?: boolean
  }
}

export interface BestOfNOutcome {
  readonly ok: boolean
  readonly status: 'elected' | 'failed'
  readonly reason: BestOfNOutcomeReason
  readonly stepKey: string
  readonly winner?: {
    readonly stepKey: string
    readonly branch?: string
    readonly blindId?: string
    readonly diffHash: string
  }
  readonly candidates: readonly BestOfNCandidateReceipt[]
  readonly votes?: readonly BestOfNCountedVote[]
  readonly warnings: readonly string[]
  readonly elapsedMs: number
  readonly totalCostUsd?: number
}

export interface BestOfNInput {
  readonly cwd: string
  readonly stepKey: string
  readonly objective: string
  readonly n: number
  readonly runner: BestOfNRunnerFn
  readonly verifier: BestOfNVerifierFn
  readonly elector?: BestOfNElectorFn
  readonly cleanup?: BestOfNCleanupFn
  readonly candidateSpecs?: readonly BestOfNCandidateSpec[]
  /** Deterministic shuffle seed for blind ids (default: the base stepKey). */
  readonly seed?: string | number
  /** Total wall-clock budget across all phases, in ms. */
  readonly wallClockMs?: number
  /** Total cost budget; summed candidate `costUsd` must not exceed it. */
  readonly maxCostUsd?: number
  /** Per-candidate wall-clock passed through to the runner input. */
  readonly perCandidateWallClockMs?: number
  readonly extraContext?: string
  /** Injectable clock for deterministic tests. */
  readonly now?: () => number
}

export interface BlindTieBreakKey {
  readonly passedCount: number
  readonly diffSizeBytes: number
  readonly diffHash: string
}

/**
 * Deterministic fallback ordering: higher passed-test count first, then
 * smaller diff, then lexicographically smaller diff hash. Returns a negative
 * number when `a` should win over `b`.
 */
export function compareBlindTieBreak(a: BlindTieBreakKey, b: BlindTieBreakKey): number {
  if (a.passedCount !== b.passedCount) return b.passedCount - a.passedCount
  if (a.diffSizeBytes !== b.diffSizeBytes) return a.diffSizeBytes - b.diffSizeBytes
  if (a.diffHash < b.diffHash) return -1
  if (a.diffHash > b.diffHash) return 1
  return 0
}

async function runGit(cwd: string, args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', [...args], {
    cwd,
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  })
  return stdout
}

function hashSeed(seed: string | number): number {
  const text = String(seed)
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0
  }
  return hash
}

function mulberry32(state: number): () => number {
  let a = state >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled<T>(items: readonly T[], seed: string | number): T[] {
  const out = [...items]
  const rand = mulberry32(hashSeed(seed))
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1))
    const tmp = out[i]
    out[i] = out[j] as T
    out[j] = tmp as T
  }
  return out
}

async function captureCandidateDiff(result: BestOfNCandidateRunResult): Promise<string> {
  if (typeof result.diff === 'string') return result.diff
  if (result.worktreeDir) {
    try {
      if (result.baseHead && /^[0-9a-f]{4,64}$/i.test(result.baseHead)) {
        return await runGit(result.worktreeDir, ['diff', `${result.baseHead}..HEAD`])
      }
      return await runGit(result.worktreeDir, ['diff', 'HEAD'])
    } catch {
      /* fall through to the summary */
    }
  }
  return result.diffSummary ?? ''
}

async function defaultBestOfNCleanup(
  cwd: string,
  candidate: BestOfNCandidateContext,
  keepBranch: boolean,
): Promise<BestOfNCleanupResult> {
  const warnings: string[] = []
  let worktreeRemoved = false
  if (candidate.worktreeDir) {
    try {
      await runGit(cwd, ['worktree', 'remove', '--force', candidate.worktreeDir])
      worktreeRemoved = true
    } catch (err: unknown) {
      warnings.push(
        `git worktree remove failed for ${candidate.worktreeDir}: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }
  if (!keepBranch && candidate.branch && !candidate.branch.startsWith('-')) {
    try {
      await runGit(cwd, ['branch', '-D', candidate.branch])
    } catch (err: unknown) {
      warnings.push(
        `git branch -D failed for ${candidate.branch}: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }
  return {
    ok: warnings.length === 0,
    ...(warnings.length > 0 ? { warning: warnings.join('; ') } : {}),
    worktreeRemoved,
    branchRetained: keepBranch,
  }
}

interface InternalCandidate {
  readonly context: BestOfNCandidateContext
  readonly workerOk: boolean
  readonly workerError?: string
  readonly diff: string
  readonly diffHash: string
  readonly diffSizeBytes: number
  blindId?: string
  verificationPassed: boolean
  testCommand: string
  testReceipt: string
  passedCount: number
  failedCount: number
  cleanup: BestOfNCandidateReceipt['cleanup']
}

export async function runBestOfN(input: BestOfNInput): Promise<BestOfNOutcome> {
  if (!Number.isInteger(input.n) || input.n < 1) {
    throw new RangeError(
      `best_of_n requires a positive integer candidate count of at least 1 (received ${String(input.n)})`,
    )
  }
  if (input.n > MAX_BEST_OF_N_CANDIDATES) {
    throw new RangeError(
      `best_of_n candidate count ${input.n} exceeds MAX_BEST_OF_N_CANDIDATES (${MAX_BEST_OF_N_CANDIDATES}): at most ${MAX_BEST_OF_N_CANDIDATES} candidates are allowed`,
    )
  }
  if (typeof input.runner !== 'function') {
    throw new TypeError('best_of_n requires a runner function')
  }
  if (typeof input.verifier !== 'function') {
    throw new TypeError('best_of_n requires a verifier function')
  }

  const now = input.now ?? Date.now
  const start = now()
  const warnings: string[] = []
  const wallExceeded = (): boolean =>
    input.wallClockMs !== undefined && now() - start > input.wallClockMs

  // 1. Fan-out: N sibling candidates in parallel via the injected runner.
  const runResults = await Promise.all(
    Array.from({ length: input.n }, async (_, index) => {
      const spec = input.candidateSpecs?.[index]
      const candidateStepKey = `${input.stepKey}-c${index}`
      try {
        const result = await input.runner({
          index,
          stepKey: candidateStepKey,
          cwd: input.cwd,
          objective: input.objective,
          ...(spec?.role !== undefined ? { role: spec.role } : {}),
          ...(spec?.baseAgent !== undefined ? { baseAgent: spec.baseAgent } : {}),
          ...(spec?.model !== undefined ? { model: spec.model } : {}),
          ...(input.perCandidateWallClockMs !== undefined
            ? { wallClockMs: input.perCandidateWallClockMs }
            : input.wallClockMs !== undefined
              ? { wallClockMs: input.wallClockMs }
              : {}),
          ...(input.maxCostUsd !== undefined ? { maxCostUsd: input.maxCostUsd } : {}),
          ...(input.extraContext !== undefined ? { extraContext: input.extraContext } : {}),
        })
        return { index, spec, result }
      } catch (err: unknown) {
        return {
          index,
          spec,
          result: { ok: false, error: err instanceof Error ? err.message : String(err) },
        }
      }
    }),
  )

  const totalCostUsd = runResults.reduce((sum, r) => sum + (r.result.costUsd ?? 0), 0)
  const hasAnyCost = runResults.some((r) => r.result.costUsd !== undefined)

  const candidates: InternalCandidate[] = []
  for (const { index, spec, result } of runResults) {
    const diff = await captureCandidateDiff(result)
    const role = result.role ?? spec?.role
    const baseAgent = result.baseAgent ?? spec?.baseAgent
    const model = result.model ?? spec?.model
    const context: BestOfNCandidateContext = {
      index,
      stepKey: `${input.stepKey}-c${index}`,
      cwd: input.cwd,
      ...(role !== undefined ? { role } : {}),
      ...(baseAgent !== undefined ? { baseAgent } : {}),
      ...(model !== undefined ? { model } : {}),
      ...(result.worktreeDir !== undefined ? { worktreeDir: result.worktreeDir } : {}),
      ...(result.branch !== undefined ? { branch: result.branch } : {}),
      ...(result.baseHead !== undefined ? { baseHead: result.baseHead } : {}),
      ...(result.sessionID !== undefined ? { sessionID: result.sessionID } : {}),
      diff,
      ...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
    }
    candidates.push({
      context,
      workerOk: result.ok === true,
      ...(result.ok === true ? {} : { workerError: result.error ?? 'worker did not succeed' }),
      diff,
      diffHash: createHash('sha256').update(diff).digest('hex'),
      diffSizeBytes: Buffer.byteLength(diff, 'utf8'),
      verificationPassed: false,
      testCommand: '',
      testReceipt: result.ok === true ? 'not_verified' : '',
      passedCount: 0,
      failedCount: 0,
      cleanup: { attempted: false, ok: false, branchRetained: false },
    })
  }

  const finish = (
    status: 'elected' | 'failed',
    reason: BestOfNOutcomeReason,
    winner: InternalCandidate | undefined,
    votes?: readonly BestOfNCountedVote[],
  ): BestOfNOutcome => {
    const receipts: BestOfNCandidateReceipt[] = candidates.map((cand) => {
      const receiptHash = createHash('sha256')
        .update(`${cand.diff}\n${cand.testReceipt}`)
        .digest('hex')
      return {
        index: cand.context.index,
        stepKey: cand.context.stepKey,
        ...(cand.context.role !== undefined ? { role: cand.context.role } : {}),
        ...(cand.context.baseAgent !== undefined ? { baseAgent: cand.context.baseAgent } : {}),
        ...(cand.context.model !== undefined ? { model: cand.context.model } : {}),
        ...(cand.context.branch !== undefined ? { branch: cand.context.branch } : {}),
        ...(cand.context.worktreeDir !== undefined
          ? { worktreeDir: cand.context.worktreeDir }
          : {}),
        ...(cand.blindId !== undefined ? { blindId: cand.blindId } : {}),
        workerOk: cand.workerOk,
        ...(cand.workerError !== undefined ? { workerError: cand.workerError } : {}),
        verificationPassed: cand.verificationPassed,
        testCommand: cand.testCommand,
        testReceipt: cand.testReceipt,
        passedCount: cand.passedCount,
        failedCount: cand.failedCount,
        diffHash: cand.diffHash,
        receiptHash,
        diffSizeBytes: cand.diffSizeBytes,
        elected: winner !== undefined && cand === winner,
        cleanup: cand.cleanup,
      }
    })
    return {
      ok: status === 'elected',
      status,
      reason,
      stepKey: input.stepKey,
      ...(winner !== undefined
        ? {
            winner: {
              stepKey: winner.context.stepKey,
              ...(winner.context.branch !== undefined ? { branch: winner.context.branch } : {}),
              ...(winner.blindId !== undefined ? { blindId: winner.blindId } : {}),
              diffHash: winner.diffHash,
            },
          }
        : {}),
      candidates: receipts,
      ...(votes !== undefined ? { votes } : {}),
      warnings: [...warnings],
      elapsedMs: Math.max(0, now() - start),
      ...(hasAnyCost ? { totalCostUsd } : {}),
    }
  }

  const cleanupAll = async (winner: InternalCandidate | undefined): Promise<void> => {
    for (const cand of candidates) {
      const isWinner = winner !== undefined && cand === winner
      const keepBranch = isWinner
      let result: BestOfNCleanupResult
      try {
        result = input.cleanup
          ? await input.cleanup(cand.context, { keepBranch, isWinner })
          : await defaultBestOfNCleanup(input.cwd, cand.context, keepBranch)
      } catch (err: unknown) {
        result = {
          ok: false,
          warning: err instanceof Error ? err.message : String(err),
        }
      }
      cand.cleanup = {
        attempted: true,
        ok: result.ok,
        ...(result.warning !== undefined ? { warning: result.warning } : {}),
        branchRetained: result.branchRetained ?? keepBranch,
        ...(result.worktreeRemoved !== undefined
          ? { worktreeRemoved: result.worktreeRemoved }
          : {}),
      }
      if (!result.ok) {
        warnings.push(
          `cleanup_failed:${cand.context.stepKey}: ${result.warning ?? 'cleanup did not succeed'}`,
        )
      }
    }
  }

  const failRun = async (reason: BestOfNOutcomeReason): Promise<BestOfNOutcome> => {
    for (const cand of candidates) {
      if (!cand.workerOk) {
        cand.testReceipt = `worker_failed: ${cand.workerError ?? 'worker did not succeed'}`
      } else if (cand.testReceipt === 'not_verified') {
        cand.testReceipt = `not_verified: ${reason}`
      }
    }
    await cleanupAll(undefined)
    return finish('failed', reason, undefined)
  }

  // Budget gates between fan-out and verification.
  if (wallExceeded()) return failRun('wall_clock_exceeded')
  if (input.maxCostUsd !== undefined && totalCostUsd > input.maxCostUsd) {
    return failRun('max_cost_exceeded')
  }

  // 2. Verify: real test execution per worktree via the injected verifier.
  for (const cand of candidates) {
    if (!cand.workerOk) {
      cand.testReceipt = `worker_failed: ${cand.workerError ?? 'worker did not succeed'}`
      continue
    }
    try {
      const verification = await input.verifier(cand.context)
      cand.verificationPassed = verification.passed === true
      cand.testCommand = verification.command
      cand.passedCount = verification.passedCount ?? (verification.passed === true ? 1 : 0)
      cand.failedCount = verification.failedCount ?? (verification.passed === true ? 0 : 1)
      const output = verification.output?.trim().slice(0, 500)
      cand.testReceipt =
        `${verification.command}: ${verification.passed === true ? 'pass' : 'fail'} ` +
        `passed=${cand.passedCount} failed=${cand.failedCount}` +
        (output ? ` (${output})` : '')
    } catch (err: unknown) {
      cand.verificationPassed = false
      cand.testCommand = 'verifier'
      cand.passedCount = 0
      cand.failedCount = 1
      cand.testReceipt = `verifier: fail passed=0 failed=1 (${err instanceof Error ? err.message : String(err)})`
    }
  }

  if (wallExceeded()) return failRun('wall_clock_exceeded')

  const eligible = candidates.filter((c) => c.workerOk && c.verificationPassed)
  if (eligible.length === 0) return failRun('no_passing_candidate')

  // 3. Blind election.
  const blindOrder = shuffled(eligible, input.seed ?? input.stepKey)
  blindOrder.forEach((cand, i) => {
    cand.blindId = `cand-${i}`
  })

  let winner: InternalCandidate | undefined
  let reason: BestOfNOutcomeReason = 'fallback_tie_break'
  let countedVotes: BestOfNCountedVote[] | undefined

  if (eligible.length === 1) {
    winner = eligible[0]
    reason = 'single_eligible'
  } else {
    const byBlindId = new Map<string, InternalCandidate>()
    for (const cand of blindOrder) {
      if (cand.blindId) byBlindId.set(cand.blindId, cand)
    }
    const tieBreakWinner = (pool: readonly InternalCandidate[]): InternalCandidate => {
      const sorted = [...pool].sort((a, b) =>
        compareBlindTieBreak(
          {
            passedCount: a.passedCount,
            diffSizeBytes: a.diffSizeBytes,
            diffHash: a.diffHash,
          },
          {
            passedCount: b.passedCount,
            diffSizeBytes: b.diffSizeBytes,
            diffHash: b.diffHash,
          },
        ),
      )
      return sorted[0] as InternalCandidate
    }

    let rawVotes: readonly CouncilVote[] = []
    if (input.elector) {
      const ballot: BlindCandidate[] = blindOrder.map((cand) => ({
        blindId: cand.blindId as string,
        diff: cand.diff,
        diffHash: cand.diffHash,
        passedCount: cand.passedCount,
        failedCount: cand.failedCount,
      }))
      try {
        rawVotes = (await input.elector(ballot)) ?? []
      } catch (err: unknown) {
        warnings.push(`elector_failed: ${err instanceof Error ? err.message : String(err)}`)
        rawVotes = []
      }
    }

    if (rawVotes.length > 0) {
      const seenModels = new Set<string>()
      const tally = new Map<string, number>()
      countedVotes = rawVotes.map((vote) => {
        const model = typeof vote.model === 'string' ? vote.model.trim() : ''
        const validChoice = typeof vote.choice === 'string' && byBlindId.has(vote.choice)
        const counted = model.length > 0 && validChoice && !seenModels.has(model)
        if (model.length > 0) seenModels.add(model)
        if (!validChoice) {
          warnings.push(`invalid_vote:${String(vote.model)}:${String(vote.choice)}`)
        }
        if (counted) tally.set(vote.choice, (tally.get(vote.choice) ?? 0) + 1)
        return { model: vote.model, choice: vote.choice, counted }
      })
      const countedTotal = countedVotes.filter((v) => v.counted).length
      if (countedTotal > 0) {
        const maxVotes = Math.max(...tally.values())
        const leaders = [...tally.entries()]
          .filter(([, count]) => count === maxVotes)
          .map(([blindId]) => byBlindId.get(blindId) as InternalCandidate)
        if (leaders.length === 1) {
          winner = leaders[0]
          reason = 'council_majority'
        } else {
          winner = tieBreakWinner(leaders)
          reason = 'council_tie_break'
        }
      }
    }
    if (winner === undefined) {
      winner = tieBreakWinner(eligible)
      reason = 'fallback_tie_break'
    }
  }

  // 4. Cleanup losers (and the winner's disposable worktree), keep winner branch.
  await cleanupAll(winner)
  return finish('elected', reason, winner, countedVotes)
}

export interface ExecVerifierOptions {
  readonly commandLabel?: string
  readonly timeoutMs?: number
  readonly parseCounts?: (output: string) => {
    readonly passedCount?: number
    readonly failedCount?: number
  }
}

/**
 * Verifier that runs a real command (argv, no shell) inside each candidate
 * worktree — the test-execution filter for the production path.
 */
export function createExecVerifier(
  command: readonly string[],
  opts: ExecVerifierOptions = {},
): BestOfNVerifierFn {
  if (command.length === 0) {
    throw new RangeError('createExecVerifier requires a non-empty command argv')
  }
  const [exe, ...args] = command as [string, ...string[]]
  const label = opts.commandLabel ?? command.join(' ')
  return async (candidate) => {
    const cwd = candidate.worktreeDir ?? candidate.cwd
    try {
      const { stdout, stderr } = await execFileAsync(exe, [...args], {
        cwd,
        timeout: opts.timeoutMs ?? 120_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      })
      const output = `${stdout}${stderr}`.trim()
      const parsed = opts.parseCounts?.(output)
      return {
        passed: true,
        command: label,
        ...(output ? { output } : {}),
        passedCount: parsed?.passedCount ?? 1,
        failedCount: parsed?.failedCount ?? 0,
      }
    } catch (err: unknown) {
      const errObj = err as { stdout?: unknown; stderr?: unknown; message?: unknown }
      const output =
        `${typeof errObj.stdout === 'string' ? errObj.stdout : ''}` +
        `${typeof errObj.stderr === 'string' ? errObj.stderr : ''}` +
        `${typeof errObj.message === 'string' ? errObj.message : String(err)}`
      return {
        passed: false,
        command: label,
        ...(output.trim() ? { output: output.trim() } : {}),
        passedCount: opts.parseCounts?.(output)?.passedCount ?? 0,
        failedCount: opts.parseCounts?.(output)?.failedCount ?? 1,
      }
    }
  }
}

export interface EphemeralBestOfNRunnerOptions {
  readonly sessionDomain: SubSessionDomainLike
  readonly role?: string | ((index: number) => string)
  readonly baseAgent?: string | ((index: number) => string | undefined)
  readonly parentSessionID?: string
  readonly threadId?: string
  readonly goal?: string
  readonly workstream?: string
  readonly maxTurns?: number
  readonly getSessionCostUsd?: (
    sessionID: string,
  ) => Promise<number | undefined> | number | undefined
  readonly ownedFiles?: readonly string[]
  readonly forbiddenFiles?: readonly string[]
  readonly skills?: readonly string[]
}

/**
 * Production runner seam: adapts the existing `spawnEphemeralWorker` to the
 * best-of-n runner shape. `keepWorktree: true` leaves each candidate worktree
 * in place for verification/election; the orchestrator's cleanup phase removes
 * it afterwards. No changes to `ephemeral-worker.ts` are required.
 */
export function createEphemeralWorkerBestOfNRunner(
  opts: EphemeralBestOfNRunnerOptions,
): BestOfNRunnerFn {
  return async (input) => {
    const role =
      input.role ??
      (typeof opts.role === 'function' ? opts.role(input.index) : opts.role) ??
      'hotfix'
    const baseAgent =
      input.baseAgent ??
      (typeof opts.baseAgent === 'function' ? opts.baseAgent(input.index) : opts.baseAgent)
    const result = await spawnEphemeralWorker({
      sessionDomain: opts.sessionDomain,
      cwd: input.cwd,
      stepKey: input.stepKey,
      role,
      objective: input.objective,
      ...(baseAgent !== undefined ? { baseAgent } : {}),
      isolateWorktree: true,
      keepWorktree: true,
      autoVerify: false,
      ...(input.extraContext !== undefined ? { extraContext: input.extraContext } : {}),
      ...(opts.parentSessionID !== undefined ? { parentSessionID: opts.parentSessionID } : {}),
      ...(opts.threadId !== undefined ? { threadId: opts.threadId } : {}),
      ...(opts.goal !== undefined ? { goal: opts.goal } : {}),
      ...(opts.workstream !== undefined ? { workstream: opts.workstream } : {}),
      ...(opts.maxTurns !== undefined ? { maxTurns: opts.maxTurns } : {}),
      ...(input.wallClockMs !== undefined ? { wallClockMs: input.wallClockMs } : {}),
      ...(input.maxCostUsd !== undefined ? { maxCostUsd: input.maxCostUsd } : {}),
      ...(opts.ownedFiles !== undefined ? { ownedFiles: opts.ownedFiles } : {}),
      ...(opts.forbiddenFiles !== undefined ? { forbiddenFiles: opts.forbiddenFiles } : {}),
      ...(opts.skills !== undefined ? { skills: opts.skills } : {}),
      ...(opts.getSessionCostUsd !== undefined
        ? { getSessionCostUsd: opts.getSessionCostUsd }
        : {}),
    })
    return {
      ok: result.ok,
      ...(result.worktreeDir !== undefined ? { worktreeDir: result.worktreeDir } : {}),
      ...(result.branch !== undefined ? { branch: result.branch } : {}),
      ...(result.baseHead !== undefined ? { baseHead: result.baseHead } : {}),
      ...(result.diffSummary !== undefined ? { diffSummary: result.diffSummary } : {}),
      ...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
      ...(result.elapsedMs !== undefined ? { elapsedMs: result.elapsedMs } : {}),
      ...(result.sessionID !== undefined ? { sessionID: result.sessionID } : {}),
      role: result.role,
      baseAgent: result.baseAgent,
      ...(input.model !== undefined ? { model: input.model } : {}),
      ...(result.error !== undefined ? { error: result.error } : {}),
    }
  }
}
