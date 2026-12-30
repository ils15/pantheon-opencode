import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { it } from 'node:test'
import { createNativeMemoryAndPersistenceTools } from '../../src/pantheon/native-memory-tools.ts'

it('two project stores isolate decisions and checkpoints; repeated event and checkpoint writes stay bounded', async () => {
  const base = mkdtempSync(join(tmpdir(), 'pantheon-memory-projects-'))
  const alpha = join(base, 'alpha-ledger')
  const beta = join(base, 'beta-forge')
  const toolsFor = (dir: string) =>
    new Map(createNativeMemoryAndPersistenceTools(dir).map((tool) => [tool.name, tool]))
  const call = async (
    tools: ReturnType<typeof toolsFor>,
    name: string,
    input: object,
    dir: string,
  ) => {
    const tool = tools.get(name)
    assert.ok(tool, `${name} must be registered`)
    return JSON.parse((await tool.execute(input, { directory: dir })).output) as Record<
      string,
      unknown
    >
  }
  try {
    const alphaTools = toolsFor(alpha)
    const betaTools = toolsFor(beta)
    const alphaWrite = {
      namespace: 'project',
      key: 'decision-1',
      value: 'alpha decision',
      event_id: 'same-event-id',
    }
    const betaWrite = { ...alphaWrite, value: 'beta decision' }

    assert.equal((await call(alphaTools, 'memory_store', alphaWrite, alpha)).status, 'stored')
    assert.equal(
      (await call(alphaTools, 'memory_store', { ...alphaWrite, value: 'replay' }, alpha)).status,
      'replayed',
    )
    assert.equal((await call(betaTools, 'memory_store', betaWrite, beta)).status, 'stored')

    await call(
      alphaTools,
      'context_save',
      { session_id: 'resume-1', content: '{"phase":"old"}' },
      alpha,
    )
    await call(
      alphaTools,
      'context_save',
      { session_id: 'resume-1', content: '{"phase":"new"}' },
      alpha,
    )
    await call(
      betaTools,
      'context_save',
      { session_id: 'resume-1', content: '{"phase":"beta"}' },
      beta,
    )
    const alphaCheckpoint = await call(alphaTools, 'context_get', { session_id: 'resume-1' }, alpha)
    const betaCheckpoint = await call(betaTools, 'context_get', { session_id: 'resume-1' }, beta)
    assert.equal(alphaCheckpoint.content, '{"phase":"new"}')
    assert.equal(betaCheckpoint.content, '{"phase":"beta"}')

    for (const dir of [alpha, beta]) {
      const db = new DatabaseSync(join(dir, '.pantheon', 'memory', 'memory.db'))
      try {
        const memories = db.prepare('SELECT COUNT(*) AS count FROM memories').get() as {
          count: number
        }
        const checkpoints = db
          .prepare('SELECT COUNT(*) AS count FROM context_checkpoints WHERE session_id = ?')
          .get('resume-1') as { count: number }
        assert.equal(Number(memories.count), 1)
        assert.equal(Number(checkpoints.count), 1)
      } finally {
        db.close()
      }
    }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
