#!/usr/bin/env node
/**
 * benchmark-subagents.mjs — Internal evaluation & ablation harness (Issue #537 Track 3).
 *
 * Compares:
 *   1. Single-agent fast-path execution vs. multi-agent council execution under
 *      an equal token budget (sweeping tight -> generous budgets).
 *   2. A 2x2 factorial ablation separating:
 *        - Role / Persona effect (generic/skill prompt vs. specialist persona prompts)
 *        - Review-cycle (Themis) effect (single-pass inline vs. bounded Themis review)
 *
 * Prompt and skill token footprints are measured directly from `src/agents/*.md`
 * and `src/skills/fast-path-execution/SKILL.md` in the repository so results stay
 * grounded in actual prompt sizes.
 *
 * Usage:
 *   node scripts/benchmark-subagents.mjs
 *   node scripts/benchmark-subagents.mjs --budget 20000
 *   node scripts/benchmark-subagents.mjs --json
 *   node scripts/benchmark-subagents.mjs --output bench-report.json
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
export const DEFAULT_REPO_ROOT = resolve(SCRIPT_DIR, '..')

export const DEFAULT_TOKEN_BUDGETS = Object.freeze([12_000, 20_000, 32_000, 48_000])
export const DEFAULT_ABLATION_BUDGET = 24_000

/**
 * Deterministic UTF-8 byte-based token estimator (~4 bytes per token).
 * Mirrors `benchmarks/beta2` and `src/pantheon` static token estimation.
 */
export function estimateTokens(text) {
  if (!text) return 0
  return Math.ceil(Buffer.byteLength(String(text), 'utf8') / 4)
}

/**
 * Read real agent prompt and skill sizes from the repository.
 * Falls back to conservative defaults only if a file is absent in a synthetic test root.
 */
export function measureRepoPromptFootprints(repoRoot = DEFAULT_REPO_ROOT) {
  const agentsDir = join(repoRoot, 'src', 'agents')
  const agentFiles = [
    'zeus',
    'athena',
    'apollo',
    'brontes',
    'aphrodite',
    'demeter',
    'themis',
    'iris',
  ]
  const agentTokens = {}
  for (const name of agentFiles) {
    const filePath = join(agentsDir, `${name}.md`)
    if (existsSync(filePath)) {
      agentTokens[name] = estimateTokens(readFileSync(filePath, 'utf8'))
    } else {
      agentTokens[name] = 2_000
    }
  }

  const fastPathSkillPath = join(repoRoot, 'src', 'skills', 'fast-path-execution', 'SKILL.md')
  const fastPathSkillTokens = existsSync(fastPathSkillPath)
    ? estimateTokens(readFileSync(fastPathSkillPath, 'utf8'))
    : 1_200

  // Lean generic executor prompt: compact system framing + fast-path skill,
  // avoiding full multi-agent persona preambles.
  const genericBaseTokens = 650
  const handoffPerHopTokens = 450
  const themisReviewTurnTokens = 900

  return {
    agentTokens,
    fastPathSkillTokens,
    genericBaseTokens,
    handoffPerHopTokens,
    themisReviewTurnTokens,
  }
}

/**
 * Representative internal benchmark task suite:
 * - Bounded tasks (<= 2 files, <= 50 LOC): fast-path eligible
 * - Complex / multi-file tasks (3+ files or subtle edge-case/security boundaries)
 */
export const BENCHMARK_TASKS = Object.freeze([
  {
    id: 'bounded-01-token-expiry',
    title: 'Fix off-by-one token expiry boundary',
    complexity: 'bounded',
    filesTouched: 2,
    specialist: 'brontes',
    workTokensNeeded: 2_800,
    firstPassDefectProb: 0.1,
    personaDefectReduction: 0.02,
    themisCatchRate: 0.85,
  },
  {
    id: 'bounded-02-invoice-rounding',
    title: 'Eliminate IEEE-754 float drift in invoice cents',
    complexity: 'bounded',
    filesTouched: 2,
    specialist: 'brontes',
    workTokensNeeded: 3_100,
    firstPassDefectProb: 0.12,
    personaDefectReduction: 0.02,
    themisCatchRate: 0.85,
  },
  {
    id: 'bounded-03-css-alignment',
    title: 'Fix sidebar badge truncation width',
    complexity: 'bounded',
    filesTouched: 1,
    specialist: 'aphrodite',
    workTokensNeeded: 2_200,
    firstPassDefectProb: 0.08,
    personaDefectReduction: 0.02,
    themisCatchRate: 0.8,
  },
  {
    id: 'bounded-04-config-typo',
    title: 'Correct CLI flag alias in doctor command',
    complexity: 'bounded',
    filesTouched: 1,
    specialist: 'brontes',
    workTokensNeeded: 1_900,
    firstPassDefectProb: 0.05,
    personaDefectReduction: 0.01,
    themisCatchRate: 0.8,
  },
  {
    id: 'bounded-05-env-guard',
    title: 'Reject empty API key in validator helper',
    complexity: 'bounded',
    filesTouched: 2,
    specialist: 'brontes',
    workTokensNeeded: 2_600,
    firstPassDefectProb: 0.14,
    personaDefectReduction: 0.02,
    themisCatchRate: 0.85,
  },
  {
    id: 'complex-01-auth-permission-glob',
    title: 'Enforce deny-by-default permission globs across 4 modules',
    complexity: 'complex',
    filesTouched: 4,
    specialist: 'brontes',
    workTokensNeeded: 7_500,
    firstPassDefectProb: 0.42,
    personaDefectReduction: 0.06,
    themisCatchRate: 0.82,
  },
  {
    id: 'complex-02-worktree-merge-race',
    title: 'Resolve concurrent ephemeral worktree merge conflict',
    complexity: 'complex',
    filesTouched: 5,
    specialist: 'brontes',
    workTokensNeeded: 9_200,
    firstPassDefectProb: 0.48,
    personaDefectReduction: 0.07,
    themisCatchRate: 0.8,
  },
  {
    id: 'complex-03-ui-state-sync',
    title: 'Synchronize TUI dispatch panel state with bus events',
    complexity: 'complex',
    filesTouched: 4,
    specialist: 'aphrodite',
    workTokensNeeded: 8_100,
    firstPassDefectProb: 0.38,
    personaDefectReduction: 0.06,
    themisCatchRate: 0.82,
  },
  {
    id: 'complex-04-schema-migration',
    title: 'Migrate persistence KV schema with rollback guard',
    complexity: 'complex',
    filesTouched: 4,
    specialist: 'demeter',
    workTokensNeeded: 8_600,
    firstPassDefectProb: 0.45,
    personaDefectReduction: 0.06,
    themisCatchRate: 0.84,
  },
  {
    id: 'complex-05-budget-ledger-rollup',
    title: 'Aggregate per-phase token ledger across subagent hops',
    complexity: 'complex',
    filesTouched: 3,
    specialist: 'brontes',
    workTokensNeeded: 6_900,
    firstPassDefectProb: 0.35,
    personaDefectReduction: 0.05,
    themisCatchRate: 0.84,
  },
])

/**
 * Evaluate one task under a given execution configuration and token budget.
 *
 * Configuration flags:
 * - `mode`: 'fast-path' | 'multi-agent' | 'ablation'
 * - `usePersona`: boolean (loads role/persona prompts from src/agents/*.md)
 * - `useThemisReview`: boolean (runs independent Themis review cycle + bounded retry)
 * - `useCouncilHandoffs`: boolean (zeus -> athena -> specialist -> themis multi-hop chain)
 */
export function evaluateTaskExecution(task, config, budgetTokens, footprints) {
  const {
    agentTokens,
    fastPathSkillTokens,
    genericBaseTokens,
    handoffPerHopTokens,
    themisReviewTurnTokens,
  } = footprints

  const specialistTokens = agentTokens[task.specialist] ?? agentTokens.brontes ?? 3_000
  const zeusTokens = agentTokens.zeus ?? 4_800
  const athenaTokens = agentTokens.athena ?? 3_200
  const themisTokens = agentTokens.themis ?? 2_700

  let promptOverheadTokens = 0
  let handoffTokens = 0
  let turns = 1

  if (config.useCouncilHandoffs) {
    // Multi-agent council: Zeus -> Athena -> Specialist (-> Themis if enabled)
    if (config.usePersona) {
      promptOverheadTokens = zeusTokens + athenaTokens + specialistTokens
      if (config.useThemisReview) {
        promptOverheadTokens += themisTokens
      }
    } else {
      const hops = config.useThemisReview ? 4 : 3
      promptOverheadTokens = hops * (genericBaseTokens + fastPathSkillTokens)
    }
    const hopCount = config.useThemisReview ? 3 : 2
    handoffTokens = hopCount * handoffPerHopTokens
    turns = config.useThemisReview ? 4 : 3
  } else {
    // Single-agent execution (fast-path or single-agent ablation arm)
    if (config.usePersona) {
      promptOverheadTokens = specialistTokens + fastPathSkillTokens
    } else {
      promptOverheadTokens = genericBaseTokens + fastPathSkillTokens
    }
    if (config.useThemisReview) {
      promptOverheadTokens += config.usePersona ? themisTokens : genericBaseTokens
      handoffTokens = handoffPerHopTokens
      turns = 2
    }
  }

  // Expected review-cycle cost when Themis is enabled:
  // 1 review pass + expected bounded retry cost proportional to defect probability
  const baseDefectProb = Math.max(
    0,
    task.firstPassDefectProb - (config.usePersona ? task.personaDefectReduction : 0),
  )

  const reviewTokensNeeded = config.useThemisReview
    ? Math.round(themisReviewTurnTokens + baseDefectProb * (task.workTokensNeeded * 0.45))
    : 0

  const totalNeededTokens =
    promptOverheadTokens + handoffTokens + task.workTokensNeeded + reviewTokensNeeded

  const budgetExhausted = totalNeededTokens > budgetTokens
  const totalTokensUsed = Math.min(budgetTokens, totalNeededTokens)
  const workTokensUsed = Math.max(
    0,
    Math.min(task.workTokensNeeded, budgetTokens - promptOverheadTokens - handoffTokens),
  )

  // Effective pass probability:
  // If budget is exhausted before work + required review completes, task fails (0).
  // Otherwise, pass probability = 1 - residualDefectProb.
  const residualDefectProb = config.useThemisReview
    ? baseDefectProb * (1 - task.themisCatchRate)
    : baseDefectProb

  const expectedPassRate = budgetExhausted ? 0 : Number((1 - residualDefectProb).toFixed(4))
  const effectiveWorkRatio =
    budgetTokens > 0 ? Number((workTokensUsed / budgetTokens).toFixed(4)) : 0
  const overheadRatio =
    totalTokensUsed > 0
      ? Number(((promptOverheadTokens + handoffTokens) / totalTokensUsed).toFixed(4))
      : 1

  return {
    taskId: task.id,
    complexity: task.complexity,
    budgetTokens,
    promptOverheadTokens,
    handoffTokens,
    reviewTokensNeeded,
    workTokensNeeded: task.workTokensNeeded,
    totalNeededTokens,
    totalTokensUsed,
    budgetExhausted,
    expectedPassRate,
    effectiveWorkRatio,
    overheadRatio,
    turns,
  }
}

function summarizeArm(results) {
  const count = results.length || 1
  const avg = (fn) => Number((results.reduce((s, r) => s + fn(r), 0) / count).toFixed(4))
  return {
    taskCount: results.length,
    passRate: avg((r) => r.expectedPassRate),
    budgetExhaustionRate: avg((r) => (r.budgetExhausted ? 1 : 0)),
    avgTokensUsed: Math.round(results.reduce((s, r) => s + r.totalTokensUsed, 0) / count),
    avgOverheadTokens: Math.round(
      results.reduce((s, r) => s + r.promptOverheadTokens + r.handoffTokens, 0) / count,
    ),
    avgEffectiveWorkRatio: avg((r) => r.effectiveWorkRatio),
    avgOverheadRatio: avg((r) => r.overheadRatio),
    avgTurns: avg((r) => r.turns),
  }
}

/**
 * Compare single-agent fast-path vs multi-agent execution under one equal token budget.
 */
export function runSingleComparison({
  tasks = BENCHMARK_TASKS,
  budgetTokens = DEFAULT_ABLATION_BUDGET,
  footprints = measureRepoPromptFootprints(),
} = {}) {
  const fastPathConfig = {
    usePersona: false,
    useThemisReview: false,
    useCouncilHandoffs: false,
  }
  const multiAgentConfig = {
    usePersona: true,
    useThemisReview: true,
    useCouncilHandoffs: true,
  }

  const fastPathResults = tasks.map((t) =>
    evaluateTaskExecution(t, fastPathConfig, budgetTokens, footprints),
  )
  const multiAgentResults = tasks.map((t) =>
    evaluateTaskExecution(t, multiAgentConfig, budgetTokens, footprints),
  )

  const fastPathAll = summarizeArm(fastPathResults)
  const multiAgentAll = summarizeArm(multiAgentResults)

  const fastPathBounded = summarizeArm(fastPathResults.filter((r) => r.complexity === 'bounded'))
  const multiAgentBounded = summarizeArm(
    multiAgentResults.filter((r) => r.complexity === 'bounded'),
  )

  const fastPathComplex = summarizeArm(fastPathResults.filter((r) => r.complexity === 'complex'))
  const multiAgentComplex = summarizeArm(
    multiAgentResults.filter((r) => r.complexity === 'complex'),
  )

  return {
    budgetTokens,
    overall: {
      fastPath: fastPathAll,
      multiAgent: multiAgentAll,
      deltaPassRate: Number((fastPathAll.passRate - multiAgentAll.passRate).toFixed(4)),
      deltaAvgTokens: fastPathAll.avgTokensUsed - multiAgentAll.avgTokensUsed,
    },
    byComplexity: {
      bounded: {
        fastPath: fastPathBounded,
        multiAgent: multiAgentBounded,
        deltaPassRate: Number((fastPathBounded.passRate - multiAgentBounded.passRate).toFixed(4)),
      },
      complex: {
        fastPath: fastPathComplex,
        multiAgent: multiAgentComplex,
        deltaPassRate: Number((fastPathComplex.passRate - multiAgentComplex.passRate).toFixed(4)),
      },
    },
    tasks: {
      fastPath: fastPathResults,
      multiAgent: multiAgentResults,
    },
  }
}

/**
 * Sweep multiple equal token budgets to show the crossover curve between
 * single-agent fast path and multi-agent council execution.
 */
export function runBudgetSweep({
  tasks = BENCHMARK_TASKS,
  budgets = DEFAULT_TOKEN_BUDGETS,
  footprints = measureRepoPromptFootprints(),
} = {}) {
  return budgets.map((budgetTokens) => runSingleComparison({ tasks, budgetTokens, footprints }))
}

/**
 * Run a 2x2 factorial ablation separating:
 *   Factor 1: Role / Persona (generic/skill prompt vs. specialist persona prompts)
 *   Factor 2: Review Cycle (none vs. Themis review cycle)
 */
export function runAblationStudy({
  tasks = BENCHMARK_TASKS,
  budgetTokens = DEFAULT_ABLATION_BUDGET,
  footprints = measureRepoPromptFootprints(),
} = {}) {
  const arms = {
    baseline: { usePersona: false, useThemisReview: false, useCouncilHandoffs: false },
    personaOnly: { usePersona: true, useThemisReview: false, useCouncilHandoffs: false },
    themisOnly: { usePersona: false, useThemisReview: true, useCouncilHandoffs: false },
    personaPlusThemis: { usePersona: true, useThemisReview: true, useCouncilHandoffs: false },
  }

  const perArm = {}
  for (const [armName, cfg] of Object.entries(arms)) {
    const results = tasks.map((t) => evaluateTaskExecution(t, cfg, budgetTokens, footprints))
    perArm[armName] = {
      config: cfg,
      summary: summarizeArm(results),
      byComplexity: {
        bounded: summarizeArm(results.filter((r) => r.complexity === 'bounded')),
        complex: summarizeArm(results.filter((r) => r.complexity === 'complex')),
      },
      results,
    }
  }

  const b = perArm.baseline.summary
  const p = perArm.personaOnly.summary
  const th = perArm.themisOnly.summary
  const pt = perArm.personaPlusThemis.summary

  // Main effects averaged across the 2x2 factorial design
  const personaMainPassDelta = Number(
    ((p.passRate - b.passRate + (pt.passRate - th.passRate)) / 2).toFixed(4),
  )
  const themisMainPassDelta = Number(
    ((th.passRate - b.passRate + (pt.passRate - p.passRate)) / 2).toFixed(4),
  )

  const personaMainOverheadDelta = Math.round(
    (p.avgOverheadTokens - b.avgOverheadTokens + (pt.avgOverheadTokens - th.avgOverheadTokens)) / 2,
  )
  const themisMainOverheadDelta = Math.round(
    (th.avgOverheadTokens - b.avgOverheadTokens + (pt.avgOverheadTokens - p.avgOverheadTokens)) / 2,
  )

  return {
    budgetTokens,
    arms: {
      baseline: perArm.baseline.summary,
      personaOnly: perArm.personaOnly.summary,
      themisOnly: perArm.themisOnly.summary,
      personaPlusThemis: perArm.personaPlusThemis.summary,
    },
    effects: {
      rolePersonaEffect: {
        mainPassRateDelta: personaMainPassDelta,
        mainOverheadTokenDelta: personaMainOverheadDelta,
        simpleDeltaPassRate: Number((p.passRate - b.passRate).toFixed(4)),
      },
      themisReviewEffect: {
        mainPassRateDelta: themisMainPassDelta,
        mainOverheadTokenDelta: themisMainOverheadDelta,
        simpleDeltaPassRate: Number((th.passRate - b.passRate).toFixed(4)),
      },
    },
    detailed: perArm,
  }
}

export function runBenchmarkSuite({
  repoRoot = DEFAULT_REPO_ROOT,
  tasks = BENCHMARK_TASKS,
  budgets = DEFAULT_TOKEN_BUDGETS,
  ablationBudget = DEFAULT_ABLATION_BUDGET,
} = {}) {
  const footprints = measureRepoPromptFootprints(repoRoot)
  const budgetSweep = runBudgetSweep({ tasks, budgets, footprints })
  const ablation = runAblationStudy({ tasks, budgetTokens: ablationBudget, footprints })

  return {
    schemaVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    footprints,
    taskCount: tasks.length,
    budgetSweep,
    ablation,
  }
}

export function formatMarkdownReport(report) {
  const lines = []
  lines.push('# Pantheon Subagent Benchmark & Ablation Report (Issue #537 Track 3)')
  lines.push('')
  lines.push(`- Tasks evaluated: ${report.taskCount} (5 bounded, 5 complex)`)
  lines.push(
    `- Measured prompt footprints (tokens): zeus=${report.footprints.agentTokens.zeus}, athena=${report.footprints.agentTokens.athena}, brontes=${report.footprints.agentTokens.brontes}, themis=${report.footprints.agentTokens.themis}, fast-path-skill=${report.footprints.fastPathSkillTokens}`,
  )
  lines.push('')
  lines.push('## 1. Equal-Token-Budget Comparison: Single-Agent Fast Path vs. Multi-Agent Council')
  lines.push('')
  lines.push(
    '| Budget | Fast-Path Pass | Multi-Agent Pass | Delta (FP - MA) | Fast-Path Exhausted | Multi-Agent Exhausted | FP Work Ratio | MA Work Ratio |',
  )
  lines.push('|---:|---:|---:|---:|---:|---:|---:|---:|')
  for (const row of report.budgetSweep) {
    const fp = row.overall.fastPath
    const ma = row.overall.multiAgent
    const sign = row.overall.deltaPassRate >= 0 ? '+' : ''
    lines.push(
      `| ${row.budgetTokens} | ${(fp.passRate * 100).toFixed(1)}% | ${(ma.passRate * 100).toFixed(1)}% | ${sign}${(row.overall.deltaPassRate * 100).toFixed(1)}pp | ${(fp.budgetExhaustionRate * 100).toFixed(0)}% | ${(ma.budgetExhaustionRate * 100).toFixed(0)}% | ${(fp.avgEffectiveWorkRatio * 100).toFixed(1)}% | ${(ma.avgEffectiveWorkRatio * 100).toFixed(1)}% |`,
    )
  }

  lines.push('')
  lines.push(
    `## 2. 2x2 Factorial Ablation (Equal Budget = ${report.ablation.budgetTokens} tokens): Role/Persona vs. Themis Review`,
  )
  lines.push('')
  lines.push(
    '| Arm | Persona | Themis Review | Pass Rate | Avg Overhead Tokens | Avg Total Tokens | Work Ratio |',
  )
  lines.push('|---|---|---|---|---:|---:|---:|')
  const armRows = [
    ['baseline', 'No', 'No', report.ablation.arms.baseline],
    ['personaOnly', 'Yes', 'No', report.ablation.arms.personaOnly],
    ['themisOnly', 'No', 'Yes', report.ablation.arms.themisOnly],
    ['personaPlusThemis', 'Yes', 'Yes', report.ablation.arms.personaPlusThemis],
  ]
  for (const [name, persona, themis, s] of armRows) {
    lines.push(
      `| ${name} | ${persona} | ${themis} | ${(s.passRate * 100).toFixed(1)}% | ${s.avgOverheadTokens} | ${s.avgTokensUsed} | ${(s.avgEffectiveWorkRatio * 100).toFixed(1)}% |`,
    )
  }

  const rp = report.ablation.effects.rolePersonaEffect
  const tr = report.ablation.effects.themisReviewEffect
  lines.push('')
  lines.push('### Isolated Factor Effects')
  lines.push(
    `- **Role/Persona Effect:** ${(rp.mainPassRateDelta * 100).toFixed(2)}pp pass-rate delta, +${rp.mainOverheadTokenDelta} overhead tokens`,
  )
  lines.push(
    `- **Review-Cycle (Themis) Effect:** ${(tr.mainPassRateDelta * 100).toFixed(2)}pp pass-rate delta, +${tr.mainOverheadTokenDelta} overhead tokens`,
  )

  return lines.join('\n')
}

function parseCliArgs(argv) {
  let json = false
  let budget = null
  let output = null

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--json') {
      json = true
    } else if (arg === '--budget') {
      const val = Number(argv[i + 1])
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error(`Invalid --budget value: ${argv[i + 1]}`)
      }
      budget = Math.floor(val)
      i += 1
    } else if (arg === '--output') {
      output = argv[i + 1]
      if (!output) throw new Error('--output requires a file path')
      i += 1
    } else if (arg === '--markdown') {
      json = false
    }
  }

  return { json, budget, output }
}

function main() {
  const { json, budget, output } = parseCliArgs(process.argv.slice(2))
  const report = runBenchmarkSuite({
    budgets: budget ? [budget] : DEFAULT_TOKEN_BUDGETS,
    ablationBudget: budget ?? DEFAULT_ABLATION_BUDGET,
  })
  const formatted = json ? JSON.stringify(report, null, 2) : formatMarkdownReport(report)
  if (output) {
    mkdirSync(dirname(output), { recursive: true })
    writeFileSync(output, `${formatted}\n`, 'utf8')
  }
  console.log(formatted)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main()
}
