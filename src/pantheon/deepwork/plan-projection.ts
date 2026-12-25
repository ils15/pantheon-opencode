/**
 * plan-projection.ts — Generates projections from canonical Deepwork JSON plans.
 *
 * Rules:
 * - JSON is truth, Markdown is projection.
 * - STRICTLY NO HTML. Everything renders natively in OpenCode Desktop & TUI.
 * - Native OpenCode `question` tool formats for approval and decisions.
 * - DAG representation using Mermaid.
 */

import { join } from 'node:path'
import { type UserLanguage, userLanguage } from '../user-language.ts'
import {
  criterionHasEvidence,
  describeGoals,
  planGoals,
  taskHasEvidence,
  tasksCovering,
  uncoveredGoals,
} from './plan-rules.ts'
import type { DeepworkPlan, PlanAcceptanceCriterion, PlanDecision } from './plan-schema.ts'
import { type PlanTexts, planTexts } from './plan-texts.ts'

/**
 * Generate a compact status projection for chat (<= 15 lines).
 * Puts "Needs you" (decisions) first, followed by Next task, Blocked, and Progress.
 * Includes direct clickable deeplinks (file://) to open the complete PLAN.md and plan.json.
 */
export function generateChatProjection(
  plan: DeepworkPlan,
  cwd = process.cwd(),
  language: UserLanguage = userLanguage(),
): string {
  const t = planTexts(language)
  const pendingDecisions = plan.decisions_needed.filter((d) => d.status === 'pending')
  const totalTasks = plan.tasks.length
  const doneTasks = plan.tasks.filter((task) => task.state === 'done').length
  const inProgressTasks = plan.tasks.filter((t) => t.state === 'in_progress')
  const blockedTasks = plan.tasks.filter((t) => t.state === 'blocked')
  const readyTasks = plan.tasks.filter((t) => t.state === 'ready')

  const nextTask =
    inProgressTasks[0] || readyTasks[0] || plan.tasks.find((t) => t.state === 'pending')

  const percent = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0

  const absPlanMd = join(cwd, '.pantheon', 'deepwork', plan.plan_id, 'PLAN.md')
  const absPlanJson = join(cwd, '.pantheon', 'deepwork', plan.plan_id, 'plan.json')

  const lines: string[] = []
  lines.push(`### Deepwork: ${plan.title} (\`${plan.plan_id}\`)`)
  lines.push(
    `🔗 **Deeplink:** [${t.openPlan}](file://${absPlanMd}) · [plan.json](file://${absPlanJson})`,
  )

  if (pendingDecisions.length > 0) {
    lines.push(`🔴 **${t.decisionsNeeded(pendingDecisions.length)}**:`)
    for (const dec of pendingDecisions.slice(0, 3)) {
      lines.push(`- **[${dec.id}]** ${dec.question}`)
    }
  }

  if (nextTask) {
    lines.push(
      `🎯 **${t.nextTask}**: **[${nextTask.id}]** ${nextTask.title} (@${nextTask.agent} · ${t.phase} ${nextTask.phase})`,
    )
  } else if (doneTasks === totalTasks && totalTasks > 0) {
    lines.push(`🎉 **${t.allDone}**`)
  }

  if (blockedTasks.length > 0) {
    lines.push(`🟡 ${t.blocked(blockedTasks.length)}`)
  }

  const goals = uncoveredGoals(plan)
  if (goals.length > 0) lines.push(`🟡 ${t.uncovered(describeGoals(goals))}`)

  const unproven = plan.tasks.filter((task) => task.state === 'done' && !taskHasEvidence(task))
  if (unproven.length > 0) lines.push(`⚪ ${t.noEvidenceCount(unproven.length)}`)

  lines.push(
    `🟢 ${t.progress(doneTasks, totalTasks, percent)}` +
      (inProgressTasks.length > 0 ? ` · ${t.inProgress(inProgressTasks.length)}` : ''),
  )

  return lines.join('\n')
}

/**
 * Generate a Mermaid dependency DAG (`flowchart LR`) with state-based styling.
 */
export function generateMermaidDag(
  plan: DeepworkPlan,
  language: UserLanguage = userLanguage(),
): string {
  if (plan.tasks.length === 0) {
    return `\`\`\`mermaid\nflowchart LR\n  empty["${planTexts(language).emptyDag}"]\n\`\`\``
  }

  const lines: string[] = ['```mermaid', 'flowchart LR']

  // Nodes definition
  for (const task of plan.tasks) {
    const cleanTitle = task.title.replace(/["\\]/g, "'")
    lines.push(`  ${task.id}["[${task.id}] ${cleanTitle}"]`)
  }

  // Edges definition
  let hasEdges = false
  for (const task of plan.tasks) {
    for (const depId of task.depends_on) {
      if (plan.tasks.some((t) => t.id === depId)) {
        lines.push(`  ${depId} --> ${task.id}`)
        hasEdges = true
      }
    }
  }

  // If no dependencies specified, link sequentially across phases for readable visual flow
  if (!hasEdges && plan.tasks.length > 1) {
    for (let i = 0; i < plan.tasks.length - 1; i++) {
      const current = plan.tasks[i]
      const next = plan.tasks[i + 1]
      if (current && next) {
        lines.push(`  ${current.id} -.-> ${next.id}`)
      }
    }
  }

  // Classes styling
  lines.push('  classDef done fill:#22c55e,stroke:#15803d,color:#ffffff;')
  lines.push('  classDef in_progress fill:#3b82f6,stroke:#1d4ed8,color:#ffffff;')
  lines.push('  classDef blocked fill:#eab308,stroke:#a16207,color:#000000;')
  lines.push('  classDef failed fill:#ef4444,stroke:#b91c1c,color:#ffffff;')
  lines.push('  classDef ready fill:#64748b,stroke:#334155,color:#ffffff;')

  const byState: Record<string, string[]> = {
    done: [],
    in_progress: [],
    blocked: [],
    failed: [],
    ready: [],
  }

  for (const task of plan.tasks) {
    const stateList = byState[task.state]
    if (stateList) {
      stateList.push(task.id)
    }
  }

  for (const [state, ids] of Object.entries(byState)) {
    if (ids.length > 0) {
      lines.push(`  class ${ids.join(',')} ${state};`)
    }
  }

  lines.push('```')
  return lines.join('\n')
}

/** One line saying what proves a criterion, and who saw it. */
function evidenceLine(acc: PlanAcceptanceCriterion, t: PlanTexts): string | undefined {
  if (!criterionHasEvidence(acc)) return acc.verified ? `*${t.noEvidence}*` : undefined
  const { evidence } = acc
  const command =
    evidence?.command === undefined
      ? undefined
      : `${evidence.command}${evidence.exit_code === undefined ? '' : ` → exit ${evidence.exit_code}`}`
  const parts = [command, evidence?.note ?? (command === undefined ? acc.proof : undefined)]
    .filter((part) => part !== undefined)
    .map((part) => `\`${part}\``)
  if (evidence === undefined) return `*${t.evidence}:* ${parts.join(' · ')}`
  const who = evidence.source === 'observed' ? t.observed : t.declared
  const by = evidence.agent === undefined ? '' : `, @${evidence.agent}`
  return `*${t.evidence} (${who}${by}, ${evidence.recorded_at}):* ${parts.join(' · ')}`
}

/**
 * Generate full Markdown document for `PLAN.md`.
 * Strictly zero HTML. Renders in Markdown viewers, Desktop, and TUI.
 */
export function generateMarkdownDocument(
  plan: DeepworkPlan,
  language: UserLanguage = userLanguage(),
): string {
  const t = planTexts(language)
  const lines: string[] = []

  lines.push(`# Deepwork: ${plan.title}`)
  lines.push('')
  lines.push(`> **${t.planId}:** \`${plan.plan_id}\`  `)
  lines.push(
    `> **${t.createdAt}:** ${plan.metadata.created_at} · **${t.updatedAt}:** ${plan.metadata.updated_at}`,
  )
  lines.push('')

  lines.push(`## 1. ${t.intentHeading}`)
  lines.push(plan.intent.trim())
  lines.push('')

  if (plan.done_when.length > 0) {
    lines.push(`## 2. ${t.doneWhenHeading}`)
    for (const goal of planGoals(plan)) {
      const tasks = tasksCovering(plan, goal.id)
      const reached =
        tasks.length > 0 && tasks.every((task) => task.state === 'done' && taskHasEvidence(task))
      const coverage =
        tasks.length > 0 ? t.goalTasks(tasks.map((task) => task.id).join(', ')) : t.goalUncovered
      lines.push(`- [${reached ? 'x' : ' '}] **${goal.id}** ${goal.text} *(${coverage})*`)
    }
    lines.push('')
  }

  if (plan.decisions_needed.length > 0) {
    lines.push(`## 3. ${t.decisionsHeading}`)
    lines.push(t.decisionsTable)
    lines.push('|---|---|---|---|')
    for (const dec of plan.decisions_needed) {
      const statusIcon = dec.status === 'resolved' ? `✅ ${t.resolved}` : `🔴 ${t.pending}`
      const chosen = dec.chosen ?? t.awaiting
      lines.push(`| \`${dec.id}\` | ${dec.question} | ${statusIcon} | ${chosen} |`)
    }
    lines.push('')
  }

  lines.push(`## 4. ${t.dagHeading}`)
  lines.push(generateMermaidDag(plan, language))
  lines.push('')

  lines.push(`## 5. ${t.tasksHeading}`)
  for (const task of plan.tasks) {
    const stateIcon =
      task.state === 'done'
        ? '✅'
        : task.state === 'in_progress'
          ? '⏳'
          : task.state === 'blocked'
            ? '🚫'
            : task.state === 'failed'
              ? '❌'
              : '📋'
    lines.push(`### ${stateIcon} [${task.id}] ${task.title}`)
    const unproven = task.state === 'done' && !taskHasEvidence(task) ? ` (${t.noEvidence})` : ''
    lines.push(
      `- **${t.phase}:** ${task.phase} | **${t.agent}:** @${task.agent} | **${t.state}:** \`${task.state}\`${unproven}`,
    )
    if (task.depends_on.length > 0) {
      lines.push(`- **${t.dependsOn}:** ${task.depends_on.map((d) => `\`${d}\``).join(', ')}`)
    }
    if (task.covers && task.covers.length > 0) {
      lines.push(`- **${t.covers}:** ${task.covers.join(', ')}`)
    }
    if (task.parallel_safe) {
      lines.push(`- ${t.parallel}`)
    }
    if (task.description) {
      lines.push(`- **${t.description}:** ${task.description}`)
    }
    if (task.acceptance.length > 0) {
      lines.push(`- **${t.acceptance}:**`)
      for (const acc of task.acceptance) {
        const mark = acc.verified ? '[x]' : '[ ]'
        const failFirst = acc.fails_now ? ` *(${t.failsNow})*` : ''
        lines.push(`  - ${mark} \`${acc.kind}\`: ${acc.check}${failFirst}`)
        const evidence = evidenceLine(acc, t)
        if (evidence !== undefined) lines.push(`    - ${evidence}`)
      }
    }
    if (task.result?.summary) {
      lines.push(`- **${t.result}:** ${task.result.summary}`)
    }
    lines.push('')
  }

  if (plan.risks.length > 0) {
    lines.push(`## 6. ${t.risksHeading}`)
    for (const r of plan.risks) {
      lines.push(`- **${r.id}:** ${r.description}`)
      if (r.mitigation) lines.push(`  - *${t.mitigation}:* ${r.mitigation}`)
    }
    lines.push('')
  }

  if (plan.out_of_scope.length > 0) {
    lines.push(`## 7. ${t.outOfScopeHeading}`)
    for (const item of plan.out_of_scope) {
      lines.push(`- ${item}`)
    }
    lines.push('')
  }

  return lines.join('\n')
}

/**
 * Build parameters for the native OpenCode `question` tool for Gate 1 approval.
 */
export function buildApprovalQuestion(
  plan: DeepworkPlan,
  language: UserLanguage = userLanguage(),
): {
  question: string
  options: string[]
} {
  const t = planTexts(language)
  return { question: t.approve(plan.title, plan.tasks.length), options: [...t.approveOptions] }
}

/**
 * Build parameters for the native OpenCode `question` tool for a pending decision.
 */
export function buildDecisionQuestion(
  decision: PlanDecision,
  language: UserLanguage = userLanguage(),
): {
  question: string
  options: string[]
} {
  const t = planTexts(language)
  const options = decision.options.map((opt, index) =>
    index === 0 && !opt.startsWith('(') ? `${t.recommended} ${opt}` : opt,
  )
  return {
    question: `${t.defaultDecision} [${decision.id}]: ${decision.question}`,
    options,
  }
}
