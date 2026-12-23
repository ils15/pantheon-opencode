/**
 * memory_store / memory_search / memory_forget with opt-in embeddings, against
 * a stubbed `fetch` (no network).
 *
 * Run with: npx tsx tests/pantheon/memory-hybrid-search.test.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createNativeMemoryAndPersistenceTools,
  openMemoryDb,
} from '../../src/pantheon/native-memory-tools.ts'

const dir = mkdtempSync(join(tmpdir(), 'pantheon-hybrid-'))
process.env.HOME = dir
process.env.XDG_CONFIG_HOME = join(dir, 'config')
Object.assign(process.env, {
  PANTHEON_MEMORY_EMBEDDINGS: '1',
  PANTHEON_MEMORY_EMBEDDINGS_CONSENT: '1',
  PANTHEON_MEMORY_EMBEDDINGS_DIMS: '4',
  OPENROUTER_API_KEY: 'test-only',
})

const vectors: Record<string, number[]> = {
  'alpha database pool': [1, 0, 0, 0],
  'beta cooking recipe': [0, 1, 0, 0],
  receita: [0, 1, 0, 0],
}
let beforeReply: (() => void) | undefined
const realFetch = globalThis.fetch
globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
  const input = (JSON.parse(init.body) as { input: string[] }).input[0] ?? ''
  beforeReply?.()
  const vector = new Float32Array(vectors[input] ?? [0, 0, 0, 1])
  return new Response(
    JSON.stringify({
      data: [{ index: 0, embedding: Buffer.from(vector.buffer).toString('base64') }],
    }),
  )
}) as unknown as typeof fetch

const tools = createNativeMemoryAndPersistenceTools(dir)
// biome-ignore lint/suspicious/noExplicitAny: test-only access to JSON tool output
async function call(name: string, input: Record<string, unknown>): Promise<any> {
  const tool = tools.find((candidate) => candidate.name === name)
  assert.ok(tool, name)
  const result = await tool.execute(input, { directory: dir } as never)
  return JSON.parse((result as { output: string }).output)
}
const db = openMemoryDb(dir)
const vectorCount = (namespace: string): number =>
  Number(
    db.prepare('SELECT count(*) AS n FROM memory_embeddings_v2 WHERE namespace = ?').get(namespace)
      ?.n,
  )

try {
  // 1. The same key in two namespaces stays two memories through the fusion.
  await call('memory_store', { namespace: 'a', key: 'notes', value: 'alpha database pool' })
  await call('memory_store', { namespace: 'b', key: 'notes', value: 'beta cooking recipe' })
  const found = await call('memory_search', { query: 'receita', federated: false })
  assert.equal(found.retrieval_mode, 'hybrid-rrf')
  assert.equal(found.results[0].namespace, 'b', 'the semantic hit keeps its own namespace')
  assert.deepEqual(
    found.results.map((row: { namespace: string }) => row.namespace),
    ['b', 'a'],
  )
  const both = await call('memory_search', { query: 'alpha recipe', federated: false })
  assert.equal(both.count, 2, 'no lexical row is lost to a key collision')

  // 2. Forgetting a memory removes its vector and content hash.
  assert.equal(vectorCount('a'), 1)
  await call('memory_forget', { namespace: 'a', key: 'notes' })
  assert.equal(vectorCount('a'), 0)

  // 3. A value changed while embeddings are off cannot answer with the old vector.
  process.env.PANTHEON_MEMORY_EMBEDDINGS = '0'
  await call('memory_store', { namespace: 'b', key: 'notes', value: 'beta cooking recipe' })
  assert.equal(vectorCount('b'), 1, 'an identical value keeps its vector')
  await call('memory_store', { namespace: 'b', key: 'notes', value: 'something else' })
  assert.equal(vectorCount('b'), 0)

  // 4. A memory forgotten while its embedding is in flight leaves no vector.
  process.env.PANTHEON_MEMORY_EMBEDDINGS = '1'
  beforeReply = () => {
    db.prepare("DELETE FROM memories WHERE namespace = 'c'").run()
  }
  await call('memory_store', { namespace: 'c', key: 'gone', value: 'short lived' })
  assert.equal(vectorCount('c'), 0)
} finally {
  globalThis.fetch = realFetch
  rmSync(dir, { recursive: true, force: true })
}

console.log('hybrid memory search checks: all passed')
