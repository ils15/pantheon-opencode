import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import {
  computeContentHash,
  cosineSimilarityNormalized,
  decodeBase64Float32,
  ensureMemoryEmbeddingsV2Schema,
  fetchEmbeddings,
  getStoredEmbeddingHash,
  l2Normalize,
  MEMORY_EMBEDDINGS_TABLE,
  reciprocalRankFusion,
  searchMemoryEmbeddingsV2,
  truncateAndNormalize,
  upsertMemoryEmbeddingV2,
} from '../../src/pantheon/memory-embeddings.ts'

function encodeFloat32Base64(values: number[]): string {
  const arr = new Float32Array(values)
  return Buffer.from(arr.buffer).toString('base64')
}

// 1. Base64 decode + L2 normalization + MRL truncation
const decoded = decodeBase64Float32(encodeFloat32Base64([3, 4, 0, 0]))
assert.equal(decoded.length, 4)
const norm = l2Normalize(decoded)
assert.ok(Math.abs((norm[0] ?? 0) - 0.6) < 1e-6)
assert.ok(Math.abs((norm[1] ?? 0) - 0.8) < 1e-6)
const truncated = truncateAndNormalize([3, 4, 10, 20], 2)
assert.equal(truncated.length, 2)
assert.ok(Math.abs(cosineSimilarityNormalized(truncated, truncated) - 1) < 1e-6)

// 2. SQLite memory_embeddings_v2 schema + mismatch isolation + content_hash skip
assert.equal(MEMORY_EMBEDDINGS_TABLE, 'memory_embeddings_v2')
const db = new DatabaseSync(':memory:')
ensureMemoryEmbeddingsV2Schema(db)

const pgText = 'PostgreSQL connections exhausted due to missing pool release'
const pgHash = computeContentHash(pgText)
upsertMemoryEmbeddingV2(db, {
  namespace: 'proj',
  memoryId: 'mem-pg',
  modelId: 'qwen/qwen3-embedding-8b',
  contentHash: pgHash,
  vector: new Float32Array([1, 0, 0, 0]),
})
upsertMemoryEmbeddingV2(db, {
  namespace: 'proj',
  memoryId: 'mem-ui',
  modelId: 'qwen/qwen3-embedding-8b',
  contentHash: computeContentHash('CSS button padding misaligned'),
  vector: new Float32Array([0, 1, 0, 0]),
})
// Incompatible model vector — must NEVER be mixed into qwen results
upsertMemoryEmbeddingV2(db, {
  namespace: 'proj',
  memoryId: 'mem-other-model',
  modelId: 'openai/text-embedding-3-small',
  contentHash: computeContentHash('other model vector'),
  vector: new Float32Array([1, 0, 0, 0]),
})

assert.equal(
  getStoredEmbeddingHash(db, {
    namespace: 'proj',
    memoryId: 'mem-pg',
    modelId: 'qwen/qwen3-embedding-8b',
    dimensions: 4,
  }),
  pgHash,
)
assert.equal(
  getStoredEmbeddingHash(db, {
    namespace: 'proj',
    memoryId: 'mem-pg',
    modelId: 'qwen/qwen3-embedding-8b',
    dimensions: 4,
    embeddingVersion: 2,
  }),
  null,
)

const hits = searchMemoryEmbeddingsV2(db, {
  queryVector: new Float32Array([0.98, 0.02, 0, 0]),
  modelId: 'qwen/qwen3-embedding-8b',
  namespace: 'proj',
  limit: 5,
})
assert.deepEqual(
  hits.map((h) => h.id),
  ['mem-pg', 'mem-ui'],
  'must rank semantically close match first and exclude incompatible model_id',
)

// 3. Reciprocal Rank Fusion (hybrid BM25 + semantic)
const fused = reciprocalRankFusion([
  [
    { id: 'exact-id-match', score: 10 },
    { id: 'mem-ui', score: 2 },
  ],
  [
    { id: 'mem-pg', score: 0.99 },
    { id: 'exact-id-match', score: 0.5 },
  ],
])
assert.equal(fused[0]?.id, 'exact-id-match', 'item present in both rankings wins RRF')
assert.ok(
  fused.some((item) => item.id === 'mem-pg'),
  'semantic-only PT->EN hit is preserved',
)

// 4. Fail-open gates + OpenRouter base64 ZDR fetch mock
const denied = await fetchEmbeddings(['hello'], {
  provider: 'openrouter',
  modelId: 'qwen/qwen3-embedding-8b',
  egressConsent: false,
  apiKey: 'sk-test',
})
assert.deepEqual(denied, { ok: false, fallbackReason: 'consent-denied' })

const noKey = await fetchEmbeddings(['hello'], {
  provider: 'openrouter',
  modelId: 'qwen/qwen3-embedding-8b',
  egressConsent: true,
})
assert.deepEqual(noKey, { ok: false, fallbackReason: 'missing-api-key' })

const badModel = await fetchEmbeddings(['hello'], {
  provider: 'opencode-go',
  modelId: 'unknown-model',
  egressConsent: true,
  apiKey: 'sk-test',
})
assert.equal(badModel.ok, false)
assert.equal(badModel.fallbackReason, 'unsupported-model')

let capturedBody: Record<string, unknown> | undefined
const mocked = await fetchEmbeddings(
  ['por que o banco fica sem conexão?'],
  {
    provider: 'openrouter',
    modelId: 'qwen/qwen3-embedding-8b',
    dimensions: 2,
    egressConsent: true,
    apiKey: 'sk-test',
  },
  (async (_url, init) => {
    capturedBody = JSON.parse(String(init?.body))
    return new Response(
      JSON.stringify({
        model: 'qwen/qwen3-embedding-8b',
        usage: { prompt_tokens: 9 },
        data: [{ index: 0, embedding: encodeFloat32Base64([3, 4, 9, 9]) }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof fetch,
)
assert.equal(mocked.ok, true)
if (mocked.ok) {
  assert.equal(mocked.dimensions, 2)
  assert.equal(mocked.inputTokens, 9)
  assert.ok(Math.abs((mocked.vectors[0]?.[0] ?? 0) - 0.6) < 1e-6)
}
assert.equal(capturedBody?.encoding_format, 'base64')
assert.deepEqual(capturedBody?.provider, { data_collection: 'deny', zdr: true })

console.log('PR 3 memory_embeddings_v2 & RRF checks: all passed')
