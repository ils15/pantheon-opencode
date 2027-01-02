import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { createNativeMemoryAndPersistenceTools } from '../src/pantheon/native-memory-tools.ts'
import { createStepLedgerTool } from '../src/pantheon/step-ledger.ts'
import { runAtomicStepSubSession } from '../src/pantheon/step-runner.ts'

const base = mkdtempSync(join(tmpdir(), 'pantheon-586-prompt-measure-'))
const projects = [
  {
    name: 'alpha-ledger',
    sentence: 'Alpha ledger retains the copper bridge audit trail until closure.',
  },
  {
    name: 'beta-forge',
    sentence: 'Beta forge keeps the cobalt kiln calibration record through release.',
  },
].map((item) => ({ ...item, dir: join(base, item.name) }))
const toolsFor = (dir) =>
  new Map(createNativeMemoryAndPersistenceTools(dir).map((tool) => [tool.name, tool]))
const call = async (tools, name, input, dir) => {
  const tool = tools.get(name)
  assert.ok(tool, `${name} must be registered`)
  return JSON.parse(
    (await tool.execute(input, { directory: dir, sessionID: 'measure-586' })).output,
  )
}
const occurrences = (text, needle) => text.split(needle).length - 1

try {
  for (const project of projects) {
    mkdirSync(project.dir, { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: project.dir })
    execFileSync('git', ['config', 'user.email', 'measure@example.test'], { cwd: project.dir })
    execFileSync('git', ['config', 'user.name', 'Local Measure'], { cwd: project.dir })
    const tools = toolsFor(project.dir)
    const stored = await call(
      tools,
      'memory_store',
      {
        namespace: 'mission',
        key: 'decision-586',
        value: project.sentence,
        event_id: 'shared-synthetic-event',
      },
      project.dir,
    )
    assert.equal(stored.status, 'stored')
    const saved = await call(
      tools,
      'context_save',
      {
        namespace: 'mission',
        session_id: 'resume-586',
        content: project.sentence,
      },
      project.dir,
    )
    assert.equal(saved.status, 'saved')
  }

  const measurements = []
  for (const project of projects) {
    const tools = toolsFor(project.dir)
    const recalled = await call(
      tools,
      'memory_recall',
      {
        namespace: 'mission',
        key: 'decision-586',
      },
      project.dir,
    )
    const checkpoint = await call(
      tools,
      'context_get',
      {
        namespace: 'mission',
        session_id: 'resume-586',
      },
      project.dir,
    )
    assert.equal(recalled.value, project.sentence)
    assert.equal(checkpoint.content, project.sentence)

    const cases = [
      { name: 'no-brief', extraContext: undefined, expectedOccurrences: 0 },
      {
        name: 'one-recalled-decision',
        extraContext: `Recalled decision: ${recalled.value}`,
        expectedOccurrences: 1,
      },
      {
        name: 'decision-plus-checkpoint',
        extraContext: `Recalled decision: ${recalled.value}\nCheckpoint: ${checkpoint.content}`,
        expectedOccurrences: 2,
      },
    ]

    for (const [index, scenario] of cases.entries()) {
      let capturedPrompt
      const ledger = createStepLedgerTool(project.dir)
      const sessionDomain = {
        create: async () => ({ id: `measure-${project.name}-${index}` }),
        prompt: async ({ text }) => {
          capturedPrompt = text
          await ledger.execute(
            { action: 'record_mutation', stepKey: `measure-${index}`, files: [] },
            { directory: project.dir },
          )
          await ledger.execute(
            {
              action: 'record_verification',
              stepKey: `measure-${index}`,
              command: 'local prompt capture',
              exitCode: 0,
            },
            { directory: project.dir },
          )
          await ledger.execute(
            { action: 'complete_step', stepKey: `measure-${index}` },
            { directory: project.dir },
          )
          return { ok: true }
        },
        wait: async () => ({ status: 'completed' }),
      }
      const run = await runAtomicStepSubSession({
        sessionDomain,
        cwd: project.dir,
        ledgerRoot: project.dir,
        stepKey: `measure-${index}`,
        objective: `Inspect the synthetic ${project.name} project state.`,
        agent: 'brontes',
        extraContext: scenario.extraContext,
        maxTurns: 1,
        wallClockMs: 2_000,
        cleanupSession: false,
        otelExporter: { exportSpans: async () => undefined },
      })
      assert.equal(run.ok, true)
      assert.equal(typeof capturedPrompt, 'string')
      const count = occurrences(capturedPrompt, project.sentence)
      const otherSentence = projects.find((candidate) => candidate.name !== project.name).sentence
      assert.equal(count, scenario.expectedOccurrences)
      assert.equal(capturedPrompt.includes(otherSentence), false)
      measurements.push({
        project: project.name,
        scenario: scenario.name,
        promptBytesUtf8: Buffer.byteLength(capturedPrompt, 'utf8'),
        sentenceOccurrences: count,
      })
    }
  }

  const storage = projects.map(({ name, dir }) => {
    const db = new DatabaseSync(join(dir, '.pantheon', 'memory', 'memory.db'))
    try {
      return {
        project: name,
        memoryRows: Number(
          db
            .prepare('SELECT COUNT(*) AS c FROM memories WHERE namespace = ? AND key = ?')
            .get('mission', 'decision-586').c,
        ),
        historyRows: Number(
          db
            .prepare('SELECT COUNT(*) AS c FROM memory_history WHERE namespace = ? AND key = ?')
            .get('mission', 'decision-586').c,
        ),
        checkpointRows: Number(
          db
            .prepare(
              'SELECT COUNT(*) AS c FROM context_checkpoints WHERE namespace = ? AND session_id = ?',
            )
            .get('mission', 'resume-586').c,
        ),
      }
    } finally {
      db.close()
    }
  })

  for (const { memoryRows, historyRows, checkpointRows } of storage) {
    assert.deepEqual([memoryRows, historyRows, checkpointRows], [1, 1, 1])
  }
  console.log(JSON.stringify({ measurements, storage }, null, 2))
} finally {
  rmSync(base, { recursive: true, force: true })
}
