/** A task is done with proof and finished dependencies; a goal needs a task. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { createDeepworkTool } from '../../src/pantheon/deepwork/deepwork-tool.ts'
import { generateMarkdownDocument } from '../../src/pantheon/deepwork/plan-projection.ts'
import { deepworkPlanJsonPath, readPlan } from '../../src/pantheon/deepwork/plan-tracker.ts'
import {
  findObservedCommand,
  observeShellResult,
  resetObservedCommands,
} from '../../src/pantheon/observed-commands.ts'

const shell = (command: string, exit: number | undefined, sessionID = 'ses_a') =>
  observeShellResult({
    tool: 'shell',
    sessionID,
    agent: 'brontes',
    input: { command },
    result: { metadata: exit === undefined ? { status: 'running' } : { exit } },
  })

async function withPlan(
  init: Record<string, unknown>,
  body: (
    run: (input: Record<string, unknown>) => Promise<string>,
    dir: string,
    first: string,
  ) => Promise<void>,
  language: 'en' | 'pt-BR' = 'en',
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-evidence-'))
  try {
    const tool = createDeepworkTool(dir, () => language)
    const context = { directory: dir, agent: 'zeus', sessionID: 'ses_z' }
    const run = async (input: Record<string, unknown>) =>
      String((await tool.execute({ slug: 'p', ...input }, context)).output)
    const first = await run({ action: 'init', title: 'P', ...init })
    await body(run, dir, first)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const TWO_TASKS = {
  done_when: ['API answers', 'Docs updated'],
  tasks: [
    {
      id: 'T01',
      title: 'API',
      covers: ['G1'],
      acceptance: [{ kind: 'test', check: 'npm test api' }],
    },
    { id: 'T02', title: 'Docs', covers: ['Docs updated'], depends_on: ['T01'] },
  ],
}

beforeEach(() => resetObservedCommands())

test('done is refused with an open dependency, an unverified criterion or no proof', async () => {
  await withPlan(TWO_TASKS, async (run) => {
    await assert.rejects(
      run({ action: 'update_task', taskId: 'T02', state: 'done', summary: 'x' }),
      /T02" is not done yet: depends on T01, not done yet/,
    )
    await assert.rejects(
      run({ action: 'update_task', taskId: 'T01', state: 'done' }),
      /criterion #0 \(npm test api\) not verified/,
    )
    await assert.rejects(
      run({ action: 'verify_acceptance', taskId: 'T01', checkIndex: 0, verified: true }),
      /Evidence is missing/,
    )
    await assert.rejects(
      run({ action: 'update_task', taskId: 'T02', state: 'in_progress' }),
      /T02 depends on T01, not done yet/,
    )
  })
})

test('what the plugin saw run is evidence, and a failed run is not', async () => {
  await withPlan(TWO_TASKS, async (run, dir) => {
    const verify = { action: 'verify_acceptance', taskId: 'T01', checkIndex: 0, verified: true }
    shell('npm test api', 1)
    await assert.rejects(
      run({ ...verify, command: 'npm test api', exitCode: 0, proof: 'all green' }),
      /ended with exit code 1/,
    )
    shell('cd app && npm  test api', 0)
    assert.match(await run(verify), /Evidence \(seen by Pantheon\):\* `npm test api`/)
    const task = (await readPlan(dir, 'p'))?.tasks[0]
    assert.equal(task?.state, 'done')
    const evidence = task?.acceptance[0]?.evidence
    assert.equal(evidence?.source, 'observed')
    assert.equal(evidence?.exit_code, 0)
    assert.equal(evidence?.agent, 'brontes')
    assert.ok(evidence?.recorded_at)

    // Without criteria, the summary is the agent's own evidence.
    await run({ action: 'update_task', taskId: 'T02', state: 'done', summary: 'README rewritten' })
    const plan = await readPlan(dir, 'p')
    assert.equal(plan?.tasks[1]?.result?.evidence?.source, 'declared')
    const page = readFileSync(join(dir, '.pantheon/deepwork/p/PLAN.md'), 'utf8')
    assert.match(page, /- \[x\] \*\*G1\*\* API answers \*\(covered by T01\)\*/)
    assert.match(page, /Evidence \(seen by Pantheon, @brontes, [^)]+\):\* `npm test api → exit 0`/)
  })
})

test('evidence nobody saw is kept as declared, and a later failure reopens the task', async () => {
  await withPlan(TWO_TASKS, async (run, dir) => {
    const verify = { action: 'verify_acceptance', taskId: 'T01', checkIndex: 0 }
    await run({ ...verify, verified: true, command: 'npm test api', exitCode: 0 })
    let task = (await readPlan(dir, 'p'))?.tasks[0]
    assert.equal(task?.acceptance[0]?.evidence?.source, 'declared')
    assert.equal(task?.state, 'done')
    await run({ ...verify, verified: false, proof: 'broke again' })
    task = (await readPlan(dir, 'p'))?.tasks[0]
    assert.equal(task?.state, 'in_progress')
    assert.equal(task?.acceptance[0]?.evidence, undefined)
  })
})

test('each session has its own runs, and a passing one is enough for the others', () => {
  shell('npm test', 1, 'ses_a')
  shell('npm test', 0, 'ses_b')
  shell('npm run build', undefined)
  assert.equal(findObservedCommand('npm test', 'ses_a')?.exitCode, 1)
  assert.equal(findObservedCommand('npm test', 'ses_c')?.exitCode, 0)
  assert.equal(findObservedCommand('npm run build'), undefined, 'still running')
})

test('no task starts while a goal has no task', async () => {
  const tasks = [
    { id: 'T01', title: 'API', covers: ['G1'] },
    { id: 'T02', title: 'Other' },
  ]
  await withPlan({ done_when: TWO_TASKS.done_when, tasks }, async (run, dir, first) => {
    assert.match(first, /Goals without a task: G2 "Docs updated"/)
    const start = { action: 'update_task', taskId: 'T01', state: 'in_progress' }
    await assert.rejects(run(start), /goal\(s\) without a task: G2 "Docs updated"/)
    await assert.rejects(
      run({ action: 'update_task', taskId: 'T02', covers: ['G7'] }),
      /Goal "G7" is not in done_when/,
    )
    const added = await run({ action: 'add_tasks', tasks: [{ title: 'Docs', covers: [2] }] })
    assert.match(added, /Added to the plan: T03/)
    await run(start)
    await run({ action: 'update_task', taskId: 'T02', covers: ['G2'] })
    const plan = await readPlan(dir, 'p')
    assert.equal(plan?.tasks[0]?.state, 'in_progress')
    assert.deepEqual(plan?.tasks[1]?.covers, ['G2'])
  })
})

test('a new plan does not start with tasks nobody proved', async () => {
  const tasks = [{ id: 'T01', title: 'API', state: 'done', acceptance: ['npm test api'] }]
  await withPlan({ tasks }, async (_run, dir, first) => {
    assert.match(first, /Started as pending because nothing proves they are done: T01/)
    assert.equal((await readPlan(dir, 'p'))?.tasks[0]?.state, 'pending')
  })
})

test('a plan from before 2.13 still opens, keeps going and shows what has no evidence', async () => {
  await withPlan(TWO_TASKS, async (run, dir) => {
    const old = {
      plan_id: 'p',
      title: 'Plano antigo',
      intent: 'Plano de deepwork estruturado.',
      done_when: ['A', 'B'],
      tasks: [
        {
          id: 'T01',
          title: 'Feita',
          state: 'done',
          acceptance: [{ kind: 'test', check: 'npm test', verified: true }],
        },
        { id: 'T02', title: 'Falta', depends_on: ['T01'], acceptance: [] },
      ],
      metadata: { created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' },
    }
    writeFileSync(deepworkPlanJsonPath(dir, 'p'), JSON.stringify(old))
    assert.match(await run({ action: 'status' }), /\*\*No evidence\*\*: 1 done task/)
    await run({ action: 'update_task', taskId: 'T02', state: 'in_progress' })
    const plan = await readPlan(dir, 'p')
    assert.ok(plan)
    assert.match(generateMarkdownDocument(plan, 'pt-BR'), /`done` \(sem evidência\)/)
    assert.match(generateMarkdownDocument(plan, 'en'), /`done` \(no evidence\)/)
  })
})

test('everything around the plan follows the chosen language', async () => {
  const words = /[áàâãéêíóôõúç]|\b(?:tarefa|plano|objetivo|Fase|Abrir)\b/i
  for (const language of ['en', 'pt-BR'] as const) {
    await withPlan(
      { ...TWO_TASKS, decisions: [{ options: ['a'] }] },
      async (run, dir, first) => {
        const page = readFileSync(join(dir, '.pantheon/deepwork/p/PLAN.md'), 'utf8')
        const all = [first, page, await run({ action: 'status' }), await run({ action: 'list' })]
        for (const text of all) assert.equal(words.test(text), language === 'pt-BR', text)
      },
      language,
    )
  }
})
