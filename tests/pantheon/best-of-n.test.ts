import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  type BestOfNCandidateContext,
  type BestOfNRunnerFn,
  type BestOfNVerifierFn,
  type BlindCandidate,
  type CouncilVote,
  createExecVerifier,
  MAX_BEST_OF_N_CANDIDATES,
  runBestOfN,
} from '../../src/pantheon/best-of-n.ts'

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...args], { cwd, encoding: 'utf8' })
}

function initGitRepo(dir: string): string {
  execFileSync('git', ['init', '-q', dir])
  git(dir, ['config', 'user.email', 'test@pantheon.dev'])
  git(dir, ['config', 'user.name', 'Pantheon Test'])
  writeFileSync(join(dir, 'index.ts'), 'export const ok = true\n')
  git(dir, ['add', 'index.ts'])
  git(dir, ['commit', '-q', '-m', 'init'])
  return git(dir, ['rev-parse', 'HEAD']).trim()
}

/**
 * Fake runner: creates a real sibling worktree on `pantheon/eph/<stepKey>`,
 * writes an outcome marker plus a candidate-specific payload, and commits.
 * `outcome.txt` is the file the injected exec verifier checks.
 */
function makeGitRunner(
  parent: string,
  outcomes: readonly { result: 'pass' | 'fail'; payload: string; costUsd?: number }[],
): { runner: BestOfNRunnerFn; dirs: string[] } {
  const dirs: string[] = []
  const runner: BestOfNRunnerFn = async (input) => {
    const outcome = outcomes[input.index]
    assert.ok(outcome, `no fake outcome for index ${input.index}`)
    const worktreeDir = join(parent, `wt-${input.stepKey}`)
    const branch = `pantheon/eph/${input.stepKey}`
    git(input.cwd, ['worktree', 'add', '-q', '-b', branch, worktreeDir, 'HEAD'])
    dirs.push(worktreeDir)
    writeFileSync(join(worktreeDir, 'outcome.txt'), `${outcome.result}\n`)
    writeFileSync(join(worktreeDir, `candidate-${input.index}.txt`), outcome.payload)
    git(worktreeDir, ['add', '-A'])
    git(worktreeDir, ['commit', '-q', '-m', `candidate ${input.index}`])
    const baseHead = git(worktreeDir, ['rev-parse', 'HEAD~1']).trim()
    return {
      ok: true,
      worktreeDir,
      branch,
      baseHead,
      ...(outcome.costUsd !== undefined ? { costUsd: outcome.costUsd } : {}),
      ...(input.model !== undefined ? { model: input.model } : {}),
      ...(input.baseAgent !== undefined ? { baseAgent: input.baseAgent } : {}),
      ...(input.role !== undefined ? { role: input.role } : {}),
    }
  }
  return { runner, dirs }
}

/** Real test-execution verifier: exits 0 only when outcome.txt says `pass`. */
function makeOutcomeVerifier(): BestOfNVerifierFn {
  return createExecVerifier(
    [
      'node',
      '-e',
      "const fs=require('node:fs');process.exit(fs.readFileSync('outcome.txt','utf8').trim()==='pass'?0:1)",
    ],
    { commandLabel: 'node -e check-outcome' },
  )
}

function branchExists(repo: string, branch: string): boolean {
  const out = git(repo, ['branch', '--list', branch]).trim()
  return out.length > 0
}

test('best_of_n E2E: 2 worktrees, 1 pass / 1 fail -> passing winner elected, loser branch+worktree cleaned, winner branch retained', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-bestofn-'))
  const repo = join(parent, 'repo')
  try {
    initGitRepo(repo)
    const { runner } = makeGitRunner(parent, [
      { result: 'fail', payload: 'loser payload line\n' },
      { result: 'pass', payload: 'winner payload line\n' },
    ])
    const outcome = await runBestOfN({
      cwd: repo,
      stepKey: 'fix-login',
      objective: 'fix login',
      n: 2,
      runner,
      verifier: makeOutcomeVerifier(),
      seed: 'seed-e2e',
      candidateSpecs: [
        { role: 'hotfix', baseAgent: 'brontes', model: 'model-alpha' },
        { role: 'hotfix', baseAgent: 'brontes', model: 'model-beta' },
      ],
    })

    assert.equal(outcome.status, 'elected')
    assert.equal(outcome.ok, true)
    assert.equal(outcome.reason, 'single_eligible')
    assert.equal(outcome.winner?.stepKey, 'fix-login-c1')
    assert.equal(outcome.winner?.branch, 'pantheon/eph/fix-login-c1')
    assert.equal(branchExists(repo, 'pantheon/eph/fix-login-c1'), true)
    assert.equal(branchExists(repo, 'pantheon/eph/fix-login-c0'), false)
    assert.equal(existsSync(join(parent, 'wt-fix-login-c0')), false)
    assert.equal(existsSync(join(parent, 'wt-fix-login-c1')), false)
    assert.equal(outcome.candidates.length, 2)
    for (const cand of outcome.candidates) {
      assert.match(cand.diffHash, /^[0-9a-f]{64}$/)
      assert.match(cand.receiptHash, /^[0-9a-f]{64}$/)
      assert.ok(cand.testReceipt.length > 0)
    }
    const loser = outcome.candidates.find((c) => c.stepKey === 'fix-login-c0')
    const winner = outcome.candidates.find((c) => c.stepKey === 'fix-login-c1')
    assert.equal(loser?.verificationPassed, false)
    assert.equal(winner?.verificationPassed, true)
    assert.equal(loser?.cleanup.ok, true)
    assert.equal(winner?.cleanup.branchRetained, true)
    assert.deepEqual([...outcome.warnings], [])
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('best_of_n zero-pass -> deterministic FAIL, no winner, all branches+worktrees cleaned', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-bestofn-zero-'))
  const repo = join(parent, 'repo')
  try {
    initGitRepo(repo)
    const { runner } = makeGitRunner(parent, [
      { result: 'fail', payload: 'a\n' },
      { result: 'fail', payload: 'b\n' },
    ])
    const outcome = await runBestOfN({
      cwd: repo,
      stepKey: 'zero-case',
      objective: 'never passes',
      n: 2,
      runner,
      verifier: makeOutcomeVerifier(),
      seed: 'seed-zero',
    })
    assert.equal(outcome.status, 'failed')
    assert.equal(outcome.ok, false)
    assert.equal(outcome.reason, 'no_passing_candidate')
    assert.equal(outcome.winner, undefined)
    assert.equal(branchExists(repo, 'pantheon/eph/zero-case-c0'), false)
    assert.equal(branchExists(repo, 'pantheon/eph/zero-case-c1'), false)
    assert.equal(existsSync(join(parent, 'wt-zero-case-c0')), false)
    assert.equal(existsSync(join(parent, 'wt-zero-case-c1')), false)
    assert.equal(outcome.candidates.length, 2)
    for (const cand of outcome.candidates) assert.equal(cand.cleanup.ok, true)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('best_of_n blind election: elector input carries no author/model/branch/stepKey/worktree labels', async () => {
  const captured: BlindCandidate[] = []
  const ballots: BlindCandidate[][] = []
  const runner: BestOfNRunnerFn = async (input) => ({
    ok: true,
    branch: `pantheon/eph/${input.stepKey}`,
    baseHead: 'base0',
    worktreeDir: `/secret-path/${input.stepKey}`,
    diff: `diff body for candidate ${input.index}`,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.baseAgent !== undefined ? { baseAgent: input.baseAgent } : {}),
    ...(input.role !== undefined ? { role: input.role } : {}),
  })
  const verifier: BestOfNVerifierFn = async () => ({
    passed: true,
    command: 'fake-verify',
    passedCount: 2,
    failedCount: 0,
  })
  const elector = async (ballot: readonly BlindCandidate[]): Promise<readonly CouncilVote[]> => {
    ballots.push([...ballot])
    captured.push(...ballot)
    // Vote for cand-1 regardless of mapping; winner must follow the ballot.
    return [{ model: 'judge-model', choice: 'cand-1' }]
  }
  const cleaned: string[] = []
  const outcome = await runBestOfN({
    cwd: '/repo',
    stepKey: 'blind-case',
    objective: 'blind',
    n: 2,
    runner,
    verifier,
    elector,
    seed: 'seed-blind',
    candidateSpecs: [
      { role: 'hotfix', baseAgent: 'brontes', model: 'model-alpha' },
      { role: 'backend', baseAgent: 'demeter', model: 'model-beta' },
    ],
    cleanup: async (cand: BestOfNCandidateContext) => {
      cleaned.push(cand.stepKey)
      return { ok: true }
    },
  })
  assert.equal(ballots.length, 1)
  const serialized = JSON.stringify(ballots[0])
  for (const forbidden of [
    'model-alpha',
    'model-beta',
    'brontes',
    'demeter',
    'hotfix',
    'backend',
    'blind-case-c0',
    'blind-case-c1',
    'pantheon/eph',
    '/secret-path',
    'worktreeDir',
    'baseAgent',
    'stepKey',
    'branch',
  ]) {
    assert.equal(serialized.includes(forbidden), false, `ballot leaked: ${forbidden}`)
  }
  assert.deepEqual(ballots[0]?.map((b) => b.blindId).sort(), ['cand-0', 'cand-1'])
  assert.equal(outcome.status, 'elected')
  assert.equal(outcome.reason, 'council_majority')
  // Winner must be whichever real candidate was anonymized as cand-1.
  const mapped = outcome.candidates.find((c) => c.blindId === 'cand-1')
  assert.equal(outcome.winner?.stepKey, mapped?.stepKey)
  assert.equal(cleaned.length, 2)
})

test('best_of_n council votes: 1 vote per model (duplicates do not double-count)', async () => {
  const runner: BestOfNRunnerFn = async (input) => ({
    ok: true,
    diff: `payload-${input.index}`,
  })
  const verifier: BestOfNVerifierFn = async () => ({
    passed: true,
    command: 'fake-verify',
    passedCount: 1,
    failedCount: 0,
  })
  const elector = async (): Promise<readonly CouncilVote[]> => [
    { model: 'model-x', choice: 'cand-0' },
    { model: 'model-x', choice: 'cand-0' },
    { model: 'model-x', choice: 'cand-0' },
    { model: 'model-y', choice: 'cand-1' },
  ]
  const outcome = await runBestOfN({
    cwd: '/repo',
    stepKey: 'dedupe-case',
    objective: 'dedupe',
    n: 2,
    runner,
    verifier,
    elector,
    seed: 'seed-dedupe',
    cleanup: async () => ({ ok: true }),
  })
  // Deduped tally is 1-1, so the deterministic fallback decides among the tied
  // candidates instead of a fabricated 3-1 majority. Both have equal counts and
  // equal-size payloads except index digit, so lexical diffHash breaks the tie.
  assert.equal(outcome.status, 'elected')
  assert.equal(outcome.reason, 'council_tie_break')
  const counted = outcome.votes?.filter((v) => v.counted) ?? []
  assert.equal(counted.length, 2)
  assert.equal(outcome.votes?.length, 4)
})

test('best_of_n tie-break determinism: passedCount > diff size > lexical diffHash, stable across runs with fixed seed', async () => {
  const makeRun = async (diffs: readonly string[], counts: readonly number[]) => {
    const runner: BestOfNRunnerFn = async (input) => ({
      ok: true,
      diff: diffs[input.index] ?? '',
    })
    const verifier: BestOfNVerifierFn = async (cand) => ({
      passed: true,
      command: 'fake-verify',
      passedCount: counts[cand.index] ?? 0,
      failedCount: 0,
    })
    return runBestOfN({
      cwd: '/repo',
      stepKey: 'tie-case',
      objective: 'tie',
      n: diffs.length,
      runner,
      verifier,
      seed: 'seed-tie',
      cleanup: async () => ({ ok: true }),
    })
  }

  // Higher passedCount wins even with a larger diff.
  const byCount = await makeRun(['small', 'much larger diff body here'], [1, 5])
  assert.equal(byCount.winner?.stepKey, 'tie-case-c1')

  // Equal counts: smaller diff wins.
  const bySize = await makeRun(['tiny', 'a considerably larger diff body'], [2, 2])
  assert.equal(bySize.winner?.stepKey, 'tie-case-c0')

  // Equal counts and sizes: lexical (smaller) diffHash wins, and repeats identically.
  const first = await makeRun(['aaaa', 'bbbb'], [1, 1])
  const second = await makeRun(['aaaa', 'bbbb'], [1, 1])
  assert.equal(first.winner?.stepKey, second.winner?.stepKey)
  const winnerCand = first.candidates.find((c) => c.stepKey === first.winner?.stepKey)
  const loserCand = first.candidates.find((c) => c.stepKey !== first.winner?.stepKey)
  assert.ok(winnerCand && loserCand)
  assert.ok(winnerCand.diffHash < loserCand.diffHash)
})

test('best_of_n cap enforcement: n above MAX or below 1 rejects before any fan-out', async () => {
  assert.equal(MAX_BEST_OF_N_CANDIDATES, 4)
  let runnerCalls = 0
  const runner: BestOfNRunnerFn = async () => {
    runnerCalls += 1
    return { ok: true, diff: 'x' }
  }
  const verifier: BestOfNVerifierFn = async () => ({ passed: true, command: 'v' })
  await assert.rejects(
    runBestOfN({ cwd: '/repo', stepKey: 'cap', objective: 'x', n: 5, runner, verifier }),
    /MAX_BEST_OF_N_CANDIDATES|at most 4/i,
  )
  await assert.rejects(
    runBestOfN({ cwd: '/repo', stepKey: 'cap', objective: 'x', n: 0, runner, verifier }),
    /at least 1|positive integer/i,
  )
  assert.equal(runnerCalls, 0)
})

test('best_of_n cleanup failure surfaces as warning, not silent success', async () => {
  const runner: BestOfNRunnerFn = async (input) => ({
    ok: true,
    diff: `payload-${input.index}`,
    branch: `pantheon/eph/cleanup-case-c${input.index}`,
  })
  const verifier: BestOfNVerifierFn = async (cand) => ({
    passed: true,
    command: 'fake-verify',
    passedCount: cand.index === 0 ? 3 : 1,
    failedCount: 0,
  })
  const outcome = await runBestOfN({
    cwd: '/repo',
    stepKey: 'cleanup-case',
    objective: 'cleanup warning',
    n: 2,
    runner,
    verifier,
    seed: 'seed-cleanup',
    cleanup: async (cand) => {
      if (cand.stepKey === 'cleanup-case-c1') {
        return { ok: false, warning: 'worktree remove failed: busy' }
      }
      return { ok: true }
    },
  })
  assert.equal(outcome.status, 'elected')
  assert.equal(outcome.winner?.stepKey, 'cleanup-case-c0')
  assert.ok(outcome.warnings.some((w) => w.includes('cleanup-case-c1')))
  const loser = outcome.candidates.find((c) => c.stepKey === 'cleanup-case-c1')
  assert.equal(loser?.cleanup.ok, false)
  assert.match(loser?.cleanup.warning ?? '', /busy/)
})

test('best_of_n budget bounds: maxCostUsd exceeded after fan-out -> FAIL + cleanup all; wall clock exceeded -> FAIL + cleanup all', async () => {
  const cleaned: string[] = []
  const costlyRunner: BestOfNRunnerFn = async (input) => ({
    ok: true,
    diff: `payload-${input.index}`,
    costUsd: 0.9,
  })
  const verifier: BestOfNVerifierFn = async () => ({ passed: true, command: 'v', passedCount: 1 })
  const costOutcome = await runBestOfN({
    cwd: '/repo',
    stepKey: 'cost-case',
    objective: 'cost',
    n: 2,
    runner: costlyRunner,
    verifier,
    maxCostUsd: 1.0,
    seed: 'seed-cost',
    cleanup: async (cand) => {
      cleaned.push(cand.stepKey)
      return { ok: true }
    },
  })
  assert.equal(costOutcome.status, 'failed')
  assert.equal(costOutcome.reason, 'max_cost_exceeded')
  assert.equal(costOutcome.winner, undefined)
  assert.deepEqual(cleaned.sort(), ['cost-case-c0', 'cost-case-c1'])

  let tick = 0
  const clockOutcome = await runBestOfN({
    cwd: '/repo',
    stepKey: 'clock-case',
    objective: 'clock',
    n: 2,
    runner: async (input) => ({ ok: true, diff: `payload-${input.index}` }),
    verifier,
    wallClockMs: 100,
    seed: 'seed-clock',
    now: () => {
      tick += 1
      return tick <= 2 ? 0 : 10_000
    },
    cleanup: async () => ({ ok: true }),
  })
  assert.equal(clockOutcome.status, 'failed')
  assert.equal(clockOutcome.reason, 'wall_clock_exceeded')
  assert.equal(clockOutcome.winner, undefined)
})

test('best_of_n worker failure: failed runner candidate is ineligible, other passing candidate elected', async () => {
  const runner: BestOfNRunnerFn = async (input) =>
    input.index === 1 ? { ok: false, error: 'boom', diff: '' } : { ok: true, diff: 'good payload' }
  const verifier: BestOfNVerifierFn = async () => ({
    passed: true,
    command: 'fake-verify',
    passedCount: 1,
  })
  const outcome = await runBestOfN({
    cwd: '/repo',
    stepKey: 'worker-fail-case',
    objective: 'worker fail',
    n: 2,
    runner,
    verifier,
    seed: 'seed-worker-fail',
    cleanup: async () => ({ ok: true }),
  })
  assert.equal(outcome.status, 'elected')
  assert.equal(outcome.winner?.stepKey, 'worker-fail-case-c0')
  const failed = outcome.candidates.find((c) => c.stepKey === 'worker-fail-case-c1')
  assert.equal(failed?.workerOk, false)
  assert.equal(failed?.verificationPassed, false)
  assert.match(failed?.testReceipt ?? '', /worker_failed/)
})
