/**
 * Zero-weight semantic embeddings (`memory_embeddings_v2`) & Hybrid RRF search.
 *
 * Uses zero extra npm dependencies and zero native binaries:
 * - `globalThis.fetch` for OpenRouter / OpenCode Go embeddings API
 * - `encoding_format: "base64"` decoded directly to `Float32Array`
 * - L2-normalized vectors stored in SQLite table `memory_embeddings_v2`
 *   (deliberately distinct from legacy `memory_embeddings` which
 *   `legacy-store-migration.mjs` drops)
 * - Exact in-memory cosine similarity (dot product on L2-normalized vectors)
 * - Reciprocal Rank Fusion (RRF) combining FTS5/BM25 + semantic rankings
 * - Fail-open to FTS5 BM25 on missing consent, missing key, timeout, or error
 *
 * @module pantheon/memory-embeddings
 */

import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export const MEMORY_EMBEDDINGS_TABLE = 'memory_embeddings_v2'
export const DEFAULT_EMBEDDING_VERSION = 1
export const DEFAULT_EMBEDDING_DIMENSIONS = 512
export const DEFAULT_EMBEDDING_TIMEOUT_MS = 5_000
export const DEFAULT_RRF_K = 60

export type EmbeddingProviderId = 'openrouter' | 'opencode-go'

export const EMBEDDING_PROVIDER_ENDPOINTS: Readonly<Record<EmbeddingProviderId, string>> =
  Object.freeze({
    openrouter: 'https://openrouter.ai/api/v1/embeddings',
    'opencode-go': 'https://opencode.ai/inference/go/openai/v1/embeddings',
  })

export const ALLOWED_EMBEDDING_MODELS: Readonly<Record<EmbeddingProviderId, readonly string[]>> =
  Object.freeze({
    openrouter: Object.freeze([
      'qwen/qwen3-embedding-8b',
      'perplexity/pplx-embed-v1-0.6b',
      'mongodb/voyage-code-4',
      'openai/text-embedding-3-small',
      'baai/bge-m3',
    ]),
    'opencode-go': Object.freeze([
      'qwen3-embedding-8b',
      'text-embedding-3-small',
      'gemini-embedding-2',
    ]),
  })

export interface EmbeddingConfig {
  readonly provider: EmbeddingProviderId
  readonly modelId: string
  readonly dimensions?: number
  readonly embeddingVersion?: number
  readonly egressConsent: boolean
  readonly apiKey?: string
  readonly zdr?: boolean
  readonly timeoutMs?: number
}

export interface EmbeddingCallResult {
  readonly ok: true
  readonly vectors: readonly Float32Array[]
  readonly modelId: string
  readonly dimensions: number
  readonly latencyMs: number
  readonly inputTokens?: number
}

export interface EmbeddingCallFailure {
  readonly ok: false
  readonly fallbackReason:
    | 'consent-denied'
    | 'missing-api-key'
    | 'unsupported-model'
    | 'timeout'
    | 'http-error'
    | 'network-error'
    | 'invalid-response'
  readonly detail?: string
}

export type EmbeddingResponse = EmbeddingCallResult | EmbeddingCallFailure

export interface StoredEmbeddingMeta {
  readonly memoryId: string
  readonly namespace: string
  readonly modelId: string
  readonly dimensions: number
  readonly contentHash: string
  readonly embeddingVersion: number
  readonly updatedAt: string
}

export interface RankedItem {
  readonly id: string
  readonly score: number
}

/** A semantic hit. `id` (the memory key) is only unique within `namespace`. */
export interface SemanticHit extends RankedItem {
  readonly namespace: string
}

export function computeContentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function isAllowedEmbeddingModel(provider: EmbeddingProviderId, modelId: string): boolean {
  return ALLOWED_EMBEDDING_MODELS[provider]?.includes(modelId) ?? false
}

/**
 * Normalize a vector to unit L2 length (returns a new Float32Array).
 * Zero-norm or non-finite inputs return a zero-filled vector of the same length.
 */
export function l2Normalize(input: Float32Array | readonly number[]): Float32Array {
  const out = new Float32Array(input.length)
  let sumSq = 0
  for (let i = 0; i < input.length; i++) {
    const v = input[i] ?? 0
    if (!Number.isFinite(v)) return new Float32Array(input.length)
    sumSq += v * v
  }
  const norm = Math.sqrt(sumSq)
  if (norm === 0 || !Number.isFinite(norm)) return out
  for (let i = 0; i < input.length; i++) {
    out[i] = (input[i] ?? 0) / norm
  }
  return out
}

/** Truncate (Matryoshka/MRL) if requested and re-normalize to unit L2 length. */
export function truncateAndNormalize(
  input: Float32Array | readonly number[],
  targetDimensions?: number,
): Float32Array {
  const len =
    targetDimensions !== undefined && targetDimensions > 0 && targetDimensions < input.length
      ? targetDimensions
      : input.length
  const slice = input instanceof Float32Array ? input.subarray(0, len) : input.slice(0, len)
  return l2Normalize(slice)
}

/** Decode base64-encoded little-endian Float32 vector into Float32Array. */
export function decodeBase64Float32(encoded: string): Float32Array {
  const buf = Buffer.from(encoded, 'base64')
  if (buf.byteLength === 0 || buf.byteLength % 4 !== 0) {
    throw new RangeError('Invalid base64 Float32 embedding payload length')
  }
  const copy = new Uint8Array(buf.byteLength)
  copy.set(buf)
  return new Float32Array(copy.buffer)
}

/** Exact cosine similarity for L2-normalized Float32Arrays (dot product). */
export function cosineSimilarityNormalized(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0
  let dot = 0
  for (let i = 0; i < a.length; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0)
  }
  return dot
}

export function float32ToBlob(vector: Float32Array): Uint8Array {
  return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength)
}

export function blobToFloat32(blob: Uint8Array): Float32Array {
  const copy = new Uint8Array(blob.byteLength)
  copy.set(blob)
  return new Float32Array(copy.buffer)
}

/**
 * Create the `memory_embeddings_v2` table if absent.
 * Includes the 5 safety/evolution metadata columns:
 * `model_id`, `dimensions`, `content_hash`, `embedding_version`, `updated_at`.
 *
 * When the store has a `memories` table, triggers on it drop the vectors of a
 * deleted or changed memory. They live in the database file, so every writer
 * (native tools, MCP servers) is covered.
 */
export function ensureMemoryEmbeddingsV2Schema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${MEMORY_EMBEDDINGS_TABLE} (
      namespace TEXT NOT NULL,
      memory_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      dimensions INTEGER NOT NULL,
      content_hash TEXT NOT NULL,
      embedding_version INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      vector BLOB NOT NULL,
      PRIMARY KEY (namespace, memory_id, model_id, dimensions, embedding_version)
    );
    CREATE INDEX IF NOT EXISTS idx_memory_embeddings_v2_lookup
      ON ${MEMORY_EMBEDDINGS_TABLE} (namespace, model_id, dimensions, embedding_version);
  `)
  const hasMemories = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memories'")
    .get()
  if (hasMemories === undefined) return
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS memory_embeddings_v2_ad AFTER DELETE ON memories BEGIN
      DELETE FROM ${MEMORY_EMBEDDINGS_TABLE}
      WHERE namespace = old.namespace AND memory_id = old.key;
    END;
    CREATE TRIGGER IF NOT EXISTS memory_embeddings_v2_au AFTER UPDATE ON memories
    WHEN old.value IS NOT new.value
      OR old.namespace IS NOT new.namespace
      OR old.key IS NOT new.key
    BEGIN
      DELETE FROM ${MEMORY_EMBEDDINGS_TABLE}
      WHERE namespace = old.namespace AND memory_id = old.key;
    END;
  `)
}

/** Return stored `content_hash` if this exact vector slot already exists. */
export function getStoredEmbeddingHash(
  db: DatabaseSync,
  key: {
    namespace: string
    memoryId: string
    modelId: string
    dimensions: number
    embeddingVersion?: number
  },
): string | null {
  const version = key.embeddingVersion ?? DEFAULT_EMBEDDING_VERSION
  const row = db
    .prepare(
      `SELECT content_hash FROM ${MEMORY_EMBEDDINGS_TABLE}
       WHERE namespace = ? AND memory_id = ? AND model_id = ? AND dimensions = ? AND embedding_version = ?`,
    )
    .get(key.namespace, key.memoryId, key.modelId, key.dimensions, version) as
    | { content_hash: string }
    | undefined
  return row?.content_hash ?? null
}

/** Upsert a normalized embedding vector with full metadata into `memory_embeddings_v2`. */
export function upsertMemoryEmbeddingV2(
  db: DatabaseSync,
  entry: {
    namespace: string
    memoryId: string
    modelId: string
    contentHash: string
    vector: Float32Array
    embeddingVersion?: number
    updatedAt?: string
  },
): StoredEmbeddingMeta {
  const version = entry.embeddingVersion ?? DEFAULT_EMBEDDING_VERSION
  const normalized = l2Normalize(entry.vector)
  const dimensions = normalized.length
  const updatedAt = entry.updatedAt ?? new Date().toISOString()
  db.prepare(
    `INSERT INTO ${MEMORY_EMBEDDINGS_TABLE}
       (namespace, memory_id, model_id, dimensions, content_hash, embedding_version, updated_at, vector)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(namespace, memory_id, model_id, dimensions, embedding_version)
     DO UPDATE SET
       content_hash = excluded.content_hash,
       updated_at = excluded.updated_at,
       vector = excluded.vector`,
  ).run(
    entry.namespace,
    entry.memoryId,
    entry.modelId,
    dimensions,
    entry.contentHash,
    version,
    updatedAt,
    float32ToBlob(normalized),
  )
  return {
    memoryId: entry.memoryId,
    namespace: entry.namespace,
    modelId: entry.modelId,
    dimensions,
    contentHash: entry.contentHash,
    embeddingVersion: version,
    updatedAt,
  }
}

/**
 * Exact in-memory cosine similarity search over `memory_embeddings_v2`.
 * Strictly filters by `model_id`, `dimensions`, and `embedding_version` so
 * incompatible vectors are NEVER mixed.
 */
export function searchMemoryEmbeddingsV2(
  db: DatabaseSync,
  query: {
    queryVector: Float32Array
    modelId: string
    dimensions?: number
    embeddingVersion?: number
    namespace?: string
    limit?: number
  },
): SemanticHit[] {
  const version = query.embeddingVersion ?? DEFAULT_EMBEDDING_VERSION
  const limit = query.limit ?? 20
  const normalizedQuery = truncateAndNormalize(query.queryVector, query.dimensions)
  const dims = normalizedQuery.length
  if (dims === 0) return []

  const sql = query.namespace
    ? `SELECT namespace, memory_id, vector FROM ${MEMORY_EMBEDDINGS_TABLE}
       WHERE namespace = ? AND model_id = ? AND dimensions = ? AND embedding_version = ?`
    : `SELECT namespace, memory_id, vector FROM ${MEMORY_EMBEDDINGS_TABLE}
       WHERE model_id = ? AND dimensions = ? AND embedding_version = ?`
  const params = query.namespace
    ? [query.namespace, query.modelId, dims, version]
    : [query.modelId, dims, version]
  const rows = db.prepare(sql).all(...params) as Array<{
    namespace: string
    memory_id: string
    vector: Uint8Array
  }>

  const scored: SemanticHit[] = []
  for (const row of rows) {
    const vec = blobToFloat32(row.vector)
    if (vec.length !== dims) continue
    scored.push({
      namespace: row.namespace,
      id: row.memory_id,
      score: cosineSimilarityNormalized(normalizedQuery, vec),
    })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit)
}

/**
 * Reciprocal Rank Fusion (RRF) combining lexical (FTS5/BM25) and semantic
 * rankings into a single score list without fragile score normalization.
 * Items are matched by `id` alone, so callers must pass ids that are unique
 * across every ranking (namespace included).
 */
export function reciprocalRankFusion(
  rankings: readonly (readonly RankedItem[])[],
  options: { k?: number; limit?: number } = {},
): RankedItem[] {
  const k = options.k ?? DEFAULT_RRF_K
  const limit = options.limit ?? 20
  const scores = new Map<string, number>()

  for (const list of rankings) {
    for (let rank = 0; rank < list.length; rank++) {
      const item = list[rank]
      if (!item) continue
      scores.set(item.id, (scores.get(item.id) ?? 0) + 1 / (k + rank + 1))
    }
  }

  return Array.from(scores.entries())
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

/**
 * Call OpenRouter or OpenCode Go embeddings API via `globalThis.fetch`
 * using `encoding_format: "base64"` (fail-open: never throws).
 */
export async function fetchEmbeddings(
  inputs: readonly string[],
  config: EmbeddingConfig,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<EmbeddingResponse> {
  if (!config.egressConsent) {
    return { ok: false, fallbackReason: 'consent-denied' }
  }
  if (!config.apiKey || config.apiKey.trim().length === 0) {
    return { ok: false, fallbackReason: 'missing-api-key' }
  }
  if (!isAllowedEmbeddingModel(config.provider, config.modelId)) {
    return {
      ok: false,
      fallbackReason: 'unsupported-model',
      detail: `${config.provider}/${config.modelId}`,
    }
  }

  const endpoint = EMBEDDING_PROVIDER_ENDPOINTS[config.provider]
  const body: Record<string, unknown> = {
    model: config.modelId,
    input: inputs,
    encoding_format: 'base64',
  }
  if (config.dimensions !== undefined && config.dimensions > 0) {
    body.dimensions = config.dimensions
  }
  if (config.provider === 'openrouter' && config.zdr !== false) {
    body.provider = { data_collection: 'deny', zdr: true }
  }

  const controller = new AbortController()
  const timeoutMs = config.timeoutMs ?? DEFAULT_EMBEDDING_TIMEOUT_MS
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const startedAt = performance.now()

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const latencyMs = performance.now() - startedAt
    if (!response.ok) {
      return {
        ok: false,
        fallbackReason: 'http-error',
        detail: `HTTP ${response.status}`,
      }
    }
    const payload = (await response.json()) as {
      data?: Array<{ embedding?: string | number[]; index?: number }>
      model?: string
      usage?: { prompt_tokens?: number }
    }
    if (!Array.isArray(payload.data) || payload.data.length !== inputs.length) {
      return { ok: false, fallbackReason: 'invalid-response' }
    }

    const sorted = [...payload.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    const vectors: Float32Array[] = []
    for (const row of sorted) {
      const raw = row.embedding
      if (typeof raw === 'string') {
        vectors.push(truncateAndNormalize(decodeBase64Float32(raw), config.dimensions))
      } else if (Array.isArray(raw)) {
        vectors.push(truncateAndNormalize(raw, config.dimensions))
      } else {
        return { ok: false, fallbackReason: 'invalid-response' }
      }
    }
    const dims = vectors[0]?.length ?? 0
    return {
      ok: true,
      vectors,
      modelId: typeof payload.model === 'string' ? payload.model : config.modelId,
      dimensions: dims,
      latencyMs,
      ...(typeof payload.usage?.prompt_tokens === 'number'
        ? { inputTokens: payload.usage.prompt_tokens }
        : {}),
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { ok: false, fallbackReason: 'timeout' }
    }
    return {
      ok: false,
      fallbackReason: 'network-error',
      detail: error instanceof Error ? error.message : String(error),
    }
  } finally {
    clearTimeout(timer)
  }
}
