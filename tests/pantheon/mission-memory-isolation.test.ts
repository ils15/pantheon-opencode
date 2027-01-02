import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, it } from 'node:test'
import { createNativeMemoryAndPersistenceTools } from '../../src/pantheon/native-memory-tools.ts'

// The workspace migration inherits the machine's global canonical memory store
// (`~/.config/opencode/.pantheon/memory/memory.db`) into a fresh project. Point
// the global config at an empty directory so the counts below measure only what
// these tests wrote, not the developer's real memories.
const isolatedHome = mkdtempSync(join(tmpdir(), 'pantheon-memory-home-'))
process.env.PANTHEON_HOME = isolatedHome
after(() => rmSync(isolatedHome, { recursive: true, force: true }))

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

it('fresh Node processes recover native memory and checkpoints in the matching project root', () => {
  const base = mkdtempSync(join(tmpdir(), 'pantheon-memory-restart-'))
  const alpha = join(base, 'alpha-ledger')
  const beta = join(base, 'beta-forge')
  const toolsModule = new URL('../../src/pantheon/native-memory-tools.ts', import.meta.url).href
  const child = `
    import assert from 'node:assert/strict'
    import { createNativeMemoryAndPersistenceTools } from ${JSON.stringify(toolsModule)}
    const [phase, alpha, beta] = process.argv.slice(1)
    const toolsFor = (dir) => new Map(createNativeMemoryAndPersistenceTools(dir).map((tool) => [tool.name, tool]))
    const call = async (tools, name, input, dir) => {
      const tool = tools.get(name)
      assert.ok(tool, name + ' must be registered')
      return JSON.parse((await tool.execute(input, { directory: dir, sessionID: 'restart-fixture' })).output)
    }
    for (const [dir, value, checkpoint] of [[alpha, 'alpha decision', 'alpha checkpoint'], [beta, 'beta decision', 'beta checkpoint']]) {
      const tools = toolsFor(dir)
      if (phase === 'seed') {
        assert.equal((await call(tools, 'memory_store', { namespace: 'project', key: 'decision', value, event_id: 'same-event' }, dir)).status, 'stored')
        assert.equal((await call(tools, 'context_save', { namespace: 'project', session_id: 'resume', content: checkpoint }, dir)).status, 'saved')
      } else {
        const recalled = await call(tools, 'memory_recall', { namespace: 'project', key: 'decision' }, dir)
        assert.equal(recalled.value, value)
        assert.equal((await call(tools, 'memory_store', { namespace: 'project', key: 'decision', value: 'replayed value', event_id: 'same-event' }, dir)).status, 'replayed')
        const saved = await call(tools, 'context_get', { namespace: 'project', session_id: 'resume' }, dir)
        assert.equal(saved.content, checkpoint)
      }
    }
  `
  try {
    for (const phase of ['seed', 'verify']) {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', child, phase, alpha, beta],
        {
          cwd: new URL('../../', import.meta.url),
          stdio: 'pipe',
          timeout: 10_000,
        },
      )
    }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
