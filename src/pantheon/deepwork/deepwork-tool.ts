/**
 * deepwork-tool.ts — OpenCode V2 tool for Pantheon Deepwork.
 *
 * Implements canonical JSON-driven plan tracking, DAG generation,
 * fail-first acceptance verification, and native OpenCode gates.
 */

import { z } from 'zod'
import { resolveToolCwd } from '../tool-context.ts'
import type { V2ToolDef, V2ToolResult } from '../tools.ts'
import { type UserLanguage, userLanguage } from '../user-language.ts'
import {
  buildApprovalQuestion,
  generateChatProjection,
  generateMermaidDag,
} from './plan-projection.ts'
import { describeGoals, missingForDone, uncoveredGoals } from './plan-rules.ts'
import { planTexts } from './plan-texts.ts'
import {
  addPlanTasks,
  appendJournal,
  deepworkPlanJsonPath,
  deepworkPlanMdPath,
  listPlans,
  normalizePlanData,
  readPlan,
  resolvePlanDecision,
  updateTaskState,
  verifyTaskAcceptance,
  withPlanLock,
  writePlan,
} from './plan-tracker.ts'

const DeepworkToolInputSchema = z.object({
  action: z
    .enum([
      'init',
      'status',
      'update_task',
      'verify_acceptance',
      'resolve_decision',
      'add_tasks',
      'list',
      'get_approval_question',
    ])
    .default('list'),
  slug: z.string().optional(),
  title: z.string().optional(),
  intent: z.string().optional(),
  tasks: z.array(z.record(z.string(), z.unknown())).optional(),
  decisions: z.array(z.record(z.string(), z.unknown())).optional(),
  done_when: z.array(z.string()).optional(),
  taskId: z.string().optional(),
  state: z.enum(['pending', 'ready', 'in_progress', 'done', 'failed', 'blocked']).optional(),
  checkIndex: z.number().int().min(0).optional(),
  verified: z.boolean().optional(),
  proof: z.string().optional(),
  command: z.string().optional(),
  exitCode: z.number().int().optional(),
  covers: z.array(z.union([z.string(), z.number()])).optional(),
  decisionId: z.string().optional(),
  choice: z.string().optional(),
  summary: z.string().optional(),
  force: z.boolean().optional(),
})

export type DeepworkToolInput = z.infer<typeof DeepworkToolInputSchema>

function stringField(context: unknown, key: string): string | undefined {
  const value = (context as Record<string, unknown> | null | undefined)?.[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

export function createDeepworkTool(
  cwd = process.cwd(),
  languageOf: () => UserLanguage = userLanguage,
): V2ToolDef {
  return {
    name: 'pantheon_deepwork',
    description:
      'Manage canonical Deepwork plans (.pantheon/deepwork/<slug>/plan.json, journal.ndjson, PLAN.md). Track DAG dependencies, update task states, verify acceptance criteria with evidence, and inspect compact chat projections. Every `done_when` goal needs a task that covers it before work starts, and a task is done only with its dependencies done and evidence for each criterion.',
    input: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'init',
            'status',
            'update_task',
            'verify_acceptance',
            'resolve_decision',
            'add_tasks',
            'list',
            'get_approval_question',
          ],
          description: 'The Deepwork plan management action to perform.',
        },
        slug: {
          type: 'string',
          description: 'Unique plan slug / directory name (e.g. auth-jwt, dashboard-ui).',
        },
        title: {
          type: 'string',
          description: 'Human-readable title of the deepwork plan (for init).',
        },
        intent: {
          type: 'string',
          description: 'The intent, problem description, and objectives (for init).',
        },
        tasks: {
          type: 'array',
          description:
            'Structured tasks with acceptance criteria (for init and add_tasks). In each, `covers` lists the done_when goals it delivers: G1 is the first one.',
        },
        decisions: {
          type: 'array',
          description: 'List of required architectural decisions (for init).',
        },
        done_when: {
          type: 'array',
          description: 'List of done criteria strings (for init).',
        },
        taskId: {
          type: 'string',
          description: 'Target task ID (e.g. T01, T02) for updates or verification.',
        },
        state: {
          type: 'string',
          enum: ['pending', 'ready', 'in_progress', 'done', 'failed', 'blocked'],
          description: 'New state for the specified task.',
        },
        checkIndex: {
          type: 'number',
          description: 'Zero-based index of the acceptance criterion to verify.',
        },
        verified: {
          type: 'boolean',
          description: 'Whether the acceptance criterion check passed.',
        },
        proof: {
          type: 'string',
          description: 'What was checked and what came out, when no command proves it.',
        },
        command: {
          type: 'string',
          description:
            'The exact command that proves the criterion. Run it first: Pantheon compares it with what it saw run.',
        },
        exitCode: { type: 'number', description: 'Exit code of `command`.' },
        covers: {
          type: 'array',
          description: 'For update_task: done_when goals the task delivers (G1, G2…).',
        },
        decisionId: {
          type: 'string',
          description: 'Target decision ID (e.g. D01) for resolution.',
        },
        choice: {
          type: 'string',
          description: 'The chosen option for the decision.',
        },
        summary: {
          type: 'string',
          description: 'Summary of results or deliverable for a completed task.',
        },
        force: {
          type: 'boolean',
          description: 'Explicitly allow init to overwrite an existing Deepwork plan.',
        },
      },
      required: [],
    },
    output: {},
    async execute(input: Record<string, unknown>, context: unknown): Promise<V2ToolResult> {
      const parsed = DeepworkToolInputSchema.parse(input)
      const effectiveCwd = resolveToolCwd(context, cwd)
      const language = languageOf()
      const t = planTexts(language)
      const required = (name: string): Error => new Error(t.paramRequired(name, parsed.action))
      const evidence = {
        command: parsed.command,
        exitCode: parsed.exitCode,
        agent: stringField(context, 'agent'),
        sessionID: stringField(context, 'sessionID'),
        language,
      }

      if (parsed.action === 'list') {
        const plans = await listPlans(effectiveCwd)
        if (plans.length === 0) {
          return {
            output: t.noPlans,
            title: 'Deepwork: List',
          }
        }
        const lines = [`### ${t.plansHeading}`, t.plansTable, '|---|---|---|---|']
        for (const p of plans) {
          lines.push(
            `| \`${p.slug}\` | ${p.title} | ${t.planTasks(p.done_count, p.tasks_count)} | ${p.updated_at} |`,
          )
        }
        return {
          output: lines.join('\n'),
          title: 'Deepwork: List',
        }
      }

      const slug = parsed.slug?.trim()
      if (!slug) {
        throw new Error(t.slugRequired(parsed.action))
      }

      if (parsed.action === 'init') {
        const initialPlan = normalizePlanData(
          {
            plan_id: slug,
            title: parsed.title,
            intent: parsed.intent,
            done_when: parsed.done_when,
            decisions_needed: parsed.decisions,
            tasks: parsed.tasks,
            metadata: { goals_need_tasks: true },
          },
          slug,
          language,
        )
        // A new plan starts from what is proven, not from what is claimed.
        const reopened = initialPlan.tasks.filter(
          (task) => task.state === 'done' && missingForDone(initialPlan, task).length > 0,
        )
        for (const task of reopened) task.state = 'pending'

        await withPlanLock(effectiveCwd, slug, async () => {
          const existingPlan = await readPlan(effectiveCwd, slug)
          if (existingPlan && !parsed.force) {
            const doneCount = existingPlan.tasks.filter((task) => task.state === 'done').length
            throw new Error(t.planExists(slug, doneCount, existingPlan.tasks.length))
          }
          await writePlan(effectiveCwd, initialPlan, language)
          await appendJournal(effectiveCwd, slug, {
            type: 'plan_created',
            timestamp: new Date().toISOString(),
            payload: {
              slug,
              title: initialPlan.title,
              tasks_count: initialPlan.tasks.length,
              ...(existingPlan ? { forced: true } : {}),
            },
          })
        })

        const projection = generateChatProjection(initialPlan, effectiveCwd, language)
        const goals = uncoveredGoals(initialPlan)
        const approvalQ = buildApprovalQuestion(initialPlan, language)
        const todoPayload = {
          todos: initialPlan.tasks.map((task) => ({
            content: `[${task.id}] ${task.title}`,
            status:
              task.state === 'done'
                ? 'completed'
                : task.state === 'in_progress'
                  ? 'in_progress'
                  : 'pending',
          })),
        }

        return {
          output: [
            `✅ ${t.planCreated(initialPlan.title, slug)}`,
            `- 🔗 [${t.openPlan}](file://${deepworkPlanMdPath(effectiveCwd, slug)})`,
            `- 🔗 [${t.openJson}](file://${deepworkPlanJsonPath(effectiveCwd, slug)})`,
            ...(goals.length > 0 ? [`⚠️ ${t.uncoveredAtStart(describeGoals(goals))}`] : []),
            ...(reopened.length > 0
              ? [`⚠️ ${t.reopened(reopened.map((task) => task.id).join(', '))}`]
              : []),
            '',
            projection,
            '',
            t.todoSync,
            `\`\`\`json\n${JSON.stringify(todoPayload, null, 2)}\n\`\`\``,
            '',
            `**${t.approvalQuestion}**`,
            `\`${JSON.stringify(approvalQ)}\``,
          ].join('\n'),
          title: `Deepwork Init: ${slug}`,
        }
      }

      const currentPlan = await readPlan(effectiveCwd, slug)
      if (!currentPlan) {
        throw new Error(t.planMissing(slug))
      }

      if (parsed.action === 'status') {
        const projection = generateChatProjection(currentPlan, effectiveCwd, language)
        const dag = generateMermaidDag(currentPlan, language)
        return {
          output: [projection, '', `#### ${t.dagHeading}`, dag].join('\n'),
          title: `Deepwork Status: ${slug}`,
        }
      }

      if (parsed.action === 'get_approval_question') {
        const q = buildApprovalQuestion(currentPlan, language)
        return {
          output: JSON.stringify(q, null, 2),
          title: `Deepwork Approval Question: ${slug}`,
        }
      }

      if (parsed.action === 'update_task') {
        if (!parsed.taskId) throw required('taskId')
        if (!parsed.state && !parsed.covers) throw required('state')

        const resultMeta: { summary?: string } = {}
        if (parsed.summary !== undefined) {
          resultMeta.summary = parsed.summary
        }
        const updated = await updateTaskState(
          effectiveCwd,
          slug,
          parsed.taskId,
          parsed.state,
          resultMeta,
          { ...evidence, proof: parsed.proof, covers: parsed.covers },
        )
        const covers = updated.tasks.find((task) => task.id === parsed.taskId)?.covers ?? []
        const projection = generateChatProjection(updated, effectiveCwd, language)
        return {
          output: [
            ...(parsed.state ? [t.taskUpdated(parsed.taskId, parsed.state)] : []),
            ...(parsed.covers ? [t.taskCovers(parsed.taskId, covers.join(', '))] : []),
            '',
            projection,
          ].join('\n'),
          title: `Deepwork Task: ${parsed.taskId} -> ${parsed.state ?? covers.join(', ')}`,
        }
      }

      if (parsed.action === 'verify_acceptance') {
        if (!parsed.taskId) throw required('taskId')
        if (parsed.checkIndex === undefined) throw required('checkIndex')
        if (parsed.verified === undefined) throw required('verified')

        const updated = await verifyTaskAcceptance(
          effectiveCwd,
          slug,
          parsed.taskId,
          parsed.checkIndex,
          parsed.verified,
          parsed.proof,
          evidence,
        )
        const task = updated.tasks.find((item) => item.id === parsed.taskId)
        const recorded = task?.acceptance[parsed.checkIndex]?.evidence
        const missing =
          task && task.state !== 'done' && task.acceptance.every((item) => item.verified)
            ? missingForDone(updated, task)
            : []
        const projection = generateChatProjection(updated, effectiveCwd, language)
        return {
          output: [
            t.criterionVerified(parsed.checkIndex, parsed.taskId, parsed.verified),
            ...(recorded
              ? [
                  `*${t.evidence} (${recorded.source === 'observed' ? t.observed : t.declared}):* ` +
                    `\`${recorded.command ?? recorded.note ?? ''}\``,
                ]
              : []),
            ...(missing.length > 0 ? [t.stillOpen(parsed.taskId, missing.join('; '))] : []),
            '',
            projection,
          ].join('\n'),
          title: `Deepwork Verify: ${parsed.taskId} [${parsed.checkIndex}]`,
        }
      }

      if (parsed.action === 'add_tasks') {
        if (!parsed.tasks || parsed.tasks.length === 0) throw required('tasks')
        const { plan, added } = await addPlanTasks(effectiveCwd, slug, parsed.tasks, language)
        return {
          output: [
            t.tasksAdded(added.join(', ')),
            '',
            generateChatProjection(plan, effectiveCwd, language),
          ].join('\n'),
          title: `Deepwork Add: ${added.join(', ')}`,
        }
      }

      if (parsed.action === 'resolve_decision') {
        if (!parsed.decisionId) throw required('decisionId')
        if (!parsed.choice) throw required('choice')

        const updated = await resolvePlanDecision(
          effectiveCwd,
          slug,
          parsed.decisionId,
          parsed.choice,
          language,
        )
        const projection = generateChatProjection(updated, effectiveCwd, language)
        return {
          output: [t.decisionResolved(parsed.decisionId, parsed.choice), '', projection].join('\n'),
          title: `Deepwork Decision: ${parsed.decisionId}`,
        }
      }

      throw new Error(`Unknown Deepwork action '${parsed.action}'.`)
    },
  }
}
