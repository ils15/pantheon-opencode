/**
 * benchmark-subagents.test.mjs — Tests for Issue #537 Track 3 evaluation & ablation harness.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  BENCHMARK_TASKS,
  DEFAULT_TOKEN_BUDGETS,
  estimateTokens,
  formatMarkdownReport,
  measureRepoPromptFootprints,
  runAblationStudy,
  runBenchmarkSuite,
  runBudgetSweep,
  runSingleComparison,
} from '../../scripts/benchmark-subagents.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

test('estimateTokens and measureRepoPromptFootprints ground measurements in real repo files', () => {
  assert.equal(estimateTokens(''), 0)
  assert.equal(estimateTokens('abcd'), 1)
  assert.equal(estimateTokens('abcde'), 2)

  const footprints = measureRepoPromptFootprints(ROOT)
  assert.ok(footprints.agentTokens.zeus > 1000, 'zeus.md should be > 1000 tokens')
  assert.ok(footprints.agentTokens.brontes > 1000, 'brontes.md should be > 1000 tokens')
  assert.ok(footprints.agentTokens.themis > 1000, 'themis.md should be > 1000 tokens')
  assert.ok(
    footprints.fastPathSkillTokens > 500,
    'fast-path-execution skill should be > 500 tokens',
  )

  // Fallback on empty synthetic root must still return positive defaults
  const emptyDir = mkdtempSync(join(tmpdir(), 'pantheon-bench-empty-'))
  try {
    const fallback = measureRepoPromptFootprints(emptyDir)
    assert.equal(fallback.agentTokens.zeus, 2000)
    assert.equal(fallback.fastPathSkillTokens, 1200)
  } finally {
    rmSync(emptyDir, { recursive: true, force: true })
  }
})

test('equal-token-budget comparison favors fast-path at tight budgets and multi-agent on complex tasks when budget suffices', () => {
  const sweep = runBudgetSweep({ budgets: DEFAULT_TOKEN_BUDGETS })
  assert.equal(sweep.length, DEFAULT_TOKEN_BUDGETS.length)

  const tight = sweep[0] // 12,000 tokens
  assert.equal(tight.budgetTokens, 12_000)
  assert.ok(
    tight.overall.deltaPassRate > 0,
    'fast-path must outperform multi-agent under tight equal budget (12k)',
  )
  assert.ok(
    tight.overall.fastPath.budgetExhaustionRate < tight.overall.multiAgent.budgetExhaustionRate,
    'multi-agent should exhaust tight budget more often due to prompt/handoff overhead',
  )
  assert.ok(
    tight.overall.fastPath.avgEffectiveWorkRatio > tight.overall.multiAgent.avgEffectiveWorkRatio,
    'fast-path should devote a higher fraction of budget to actual work',
  )

  const medium = runSingleComparison({ budgetTokens: 20_000 })
  assert.ok(
    medium.byComplexity.bounded.fastPath.avgTokensUsed <
      medium.byComplexity.bounded.multiAgent.avgTokensUsed,
    'fast-path must use fewer tokens than multi-agent on bounded tasks',
  )

  const generous = sweep[sweep.length - 1] // 48,000 tokens
  assert.equal(generous.overall.multiAgent.budgetExhaustionRate, 0)
  assert.ok(
    generous.byComplexity.complex.multiAgent.passRate >
      generous.byComplexity.complex.fastPath.passRate,
    'with sufficient budget, multi-agent Themis review should raise complex task pass rate',
  )
})

test('2x2 factorial ablation separates role/persona effect from themis review-cycle effect', () => {
  const ablation = runAblationStudy({ budgetTokens: 24_000 })
  const { baseline, personaOnly, themisOnly, personaPlusThemis } = ablation.arms

  assert.equal(baseline.taskCount, BENCHMARK_TASKS.length)
  assert.equal(personaOnly.taskCount, BENCHMARK_TASKS.length)
  assert.equal(themisOnly.taskCount, BENCHMARK_TASKS.length)
  assert.equal(personaPlusThemis.taskCount, BENCHMARK_TASKS.length)

  // Persona adds token overhead
  assert.ok(
    ablation.effects.rolePersonaEffect.mainOverheadTokenDelta > 0,
    'role/persona prompts must show positive overhead token delta',
  )

  // Themis review cycle improves pass rate
  assert.ok(
    ablation.effects.themisReviewEffect.mainPassRateDelta > 0,
    'themis review cycle must show positive pass-rate delta',
  )

  // Review-cycle effect is larger than persona-only effect on pass rate
  assert.ok(
    ablation.effects.themisReviewEffect.mainPassRateDelta >
      ablation.effects.rolePersonaEffect.mainPassRateDelta,
    'review-cycle effect should exceed role/persona effect on task pass rate',
  )
})

test('formatMarkdownReport and CLI --json output structured results', () => {
  const report = runBenchmarkSuite()
  const md = formatMarkdownReport(report)
  assert.ok(md.includes('Equal-Token-Budget Comparison'))
  assert.ok(md.includes('2x2 Factorial Ablation'))
  assert.ok(md.includes('Role/Persona Effect'))
  assert.ok(md.includes('Review-Cycle (Themis) Effect'))

  const cliStdout = execFileSync(
    process.execPath,
    [join(ROOT, 'scripts', 'benchmark-subagents.mjs'), '--json', '--budget', '20000'],
    { cwd: ROOT, encoding: 'utf8' },
  )
  const parsed = JSON.parse(cliStdout)
  assert.equal(parsed.schemaVersion, '1.0.0')
  assert.equal(parsed.budgetSweep.length, 1)
  assert.equal(parsed.budgetSweep[0].budgetTokens, 20_000)
  assert.equal(parsed.ablation.budgetTokens, 20_000)
})
