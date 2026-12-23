/**
 * Native In-Process Memory & Persistence Tools for Pantheon OpenCode Plugin.
 *
 * Replaces external stdio MCP servers (`pantheon-memory`, `pantheon-persistence`)
 * with zero-overhead, in-process TypeScript tools backed by `node:sqlite` (with
 * FTS5 BM25 lexical search and TTL expiration) and confined JSON checkpoints/goals.
 *
 * @module pantheon/native-memory-tools
 */

import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import {
  ensureLegacyStoresMigratedOnce,
  resolveSafeGlobalConfigDir,
} from './legacy-store-migration.mjs'
import {
  computeContentHash,
  DEFAULT_EMBEDDING_DIMENSIONS,
  type EmbeddingConfig,
  type EmbeddingProviderId,
  ensureMemoryEmbeddingsV2Schema,
  fetchEmbeddings,
  getStoredEmbeddingHash,
  reciprocalRankFusion,
  searchMemoryEmbeddingsV2,
  upsertMemoryEmbeddingV2,
} from './memory-embeddings.ts'
import { getFederatedStats, searchFederatedMemories } from './memory-federation.ts'
import {
  addMemoryEdge,
  forgetMemoryEntry,
  getContextCheckpoint,
  getLatestManualGoal,
  getManualGoal,
  migrateFileBackedStores,
  openUnifiedMemoryStore,
  readContextFile,
  readGoalFile,
  readLatestGoalFile,
  saveContextCheckpoint,
  saveManualGoal,
  storeMemoryEntry,
  traverseMemoryEdges,
  writeContextFile,
  writeGoalFile,
} from './memory-store.mjs'
import { resolveMemoryStoreCwd } from './tool-context.ts'
import type { V2ToolDef, V2ToolResult } from './tools.ts'

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._:-]{1,128}$/
const MAX_MEMORY_VALUE_BYTES = 65_536

export const MEMORY_FTS_MIN_PREFIX_LEN = 4

export const MEMORY_FTS_STOPWORDS: ReadonlySet<string> = new Set([
  // English function words
  'a',
  'about',
  'above',
  'after',
  'again',
  'against',
  'all',
  'am',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'because',
  'been',
  'before',
  'being',
  'below',
  'between',
  'both',
  'but',
  'by',
  'can',
  'cannot',
  'could',
  'did',
  'do',
  'does',
  'doing',
  'down',
  'during',
  'each',
  'few',
  'for',
  'from',
  'further',
  'had',
  'has',
  'have',
  'having',
  'he',
  'her',
  'here',
  'hers',
  'herself',
  'him',
  'himself',
  'his',
  'how',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'itself',
  'just',
  'me',
  'more',
  'most',
  'my',
  'myself',
  'no',
  'nor',
  'not',
  'now',
  'of',
  'off',
  'on',
  'once',
  'only',
  'or',
  'other',
  'our',
  'ours',
  'ourselves',
  'out',
  'over',
  'own',
  'same',
  'she',
  'should',
  'so',
  'some',
  'such',
  'than',
  'that',
  'the',
  'their',
  'theirs',
  'them',
  'themselves',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'through',
  'to',
  'too',
  'under',
  'until',
  'up',
  'very',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'while',
  'who',
  'whom',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
  'yours',
  // Portuguese (PT-BR) function words
  'ao',
  'aos',
  'aquilo',
  'as',
  'ate',
  'até',
  'com',
  'como',
  'da',
  'das',
  'de',
  'depois',
  'do',
  'dos',
  'em',
  'essa',
  'esse',
  'esta',
  'este',
  'estao',
  'estão',
  'está',
  'fica',
  'ficar',
  'foi',
  'isso',
  'isto',
  'ja',
  'já',
  'mais',
  'mas',
  'menos',
  'meu',
  'minha',
  'muito',
  'na',
  'nao',
  'nas',
  'nem',
  'no',
  'nos',
  'nossa',
  'nosso',
  'não',
  'num',
  'numa',
  'o',
  'onde',
  'os',
  'ou',
  'para',
  'pela',
  'pelas',
  'pelo',
  'pelos',
  'por',
  'porque',
  'quais',
  'qual',
  'quando',
  'que',
  'quem',
  'sao',
  'são',
  'se',
  'sem',
  'ser',
  'seu',
  'sim',
  'sob',
  'sobre',
  'sua',
  'tambem',
  'também',
  'tem',
  'ter',
  'têm',
  'um',
  'uma',
  'umas',
  'uns',
  'à',
  'às',
])

/**
 * Build a safe FTS5 MATCH expression matching `memory_mcp.py`:
 * drops EN+PT-BR stopwords, uses exact match for short tokens (< 4 chars),
 * prefix match (`*`) only for tokens >= 4 chars, and escapes quotes (`""`).
 */
export function buildMemoryFtsQuery(rawQuery: string): string {
  const words = rawQuery
    .split(/\s+/)
    .map((raw) => raw.replace(/^[?!.,;:()[\]{}<>]+|[?!.,;:()[\]{}<>]+$/g, ''))
    .filter((word) => word.length >= 2)
    .filter((word) => !MEMORY_FTS_STOPWORDS.has(word.toLowerCase()))
  if (words.length === 0) return ''
  return words
    .map((word) => {
      const escaped = word.replace(/"/g, '""')
      return word.length >= MEMORY_FTS_MIN_PREFIX_LEN ? `"${escaped}"*` : `"${escaped}"`
    })
    .join(' OR ')
}

const FLAG_ENABLED = new Set(['1', 'true', 'on', 'yes'])

/**
 * Read opt-in embedding config from env. Returns null unless BOTH
 * `PANTHEON_MEMORY_EMBEDDINGS=1` and `PANTHEON_MEMORY_EMBEDDINGS_CONSENT=1`
 * are explicitly set — preserving zero-network offline default.
 */
export function readMemoryEmbeddingConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): EmbeddingConfig | null {
  const flag = (env.PANTHEON_MEMORY_EMBEDDINGS ?? '').trim().toLowerCase()
  const consent = (env.PANTHEON_MEMORY_EMBEDDINGS_CONSENT ?? '').trim().toLowerCase()
  if (!FLAG_ENABLED.has(flag) || !FLAG_ENABLED.has(consent)) return null
  const providerRaw = (env.PANTHEON_MEMORY_EMBEDDINGS_PROVIDER ?? 'openrouter').trim()
  const provider: EmbeddingProviderId = providerRaw === 'opencode-go' ? 'opencode-go' : 'openrouter'
  const modelId =
    (env.PANTHEON_MEMORY_EMBEDDINGS_MODEL ?? '').trim() ||
    (provider === 'opencode-go' ? 'qwen3-embedding-8b' : 'qwen/qwen3-embedding-8b')
  const dimsRaw = Number((env.PANTHEON_MEMORY_EMBEDDINGS_DIMS ?? '').trim())
  const dimensions =
    Number.isInteger(dimsRaw) && dimsRaw > 0 ? dimsRaw : DEFAULT_EMBEDDING_DIMENSIONS
  const apiKey =
    provider === 'opencode-go'
      ? (env.OPENCODE_API_KEY ?? env.OPENCODE_GO_API_KEY)
      : env.OPENROUTER_API_KEY
  if (!apiKey || apiKey.trim().length === 0) return null
  return {
    provider,
    modelId,
    dimensions,
    egressConsent: true,
    apiKey: apiKey.trim(),
  }
}

function isSafeSegment(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    SAFE_SEGMENT_RE.test(value) &&
    value !== '.' &&
    value !== '..' &&
    !value.includes('..') &&
    !value.includes('/') &&
    !value.includes('\\')
  )
}

function resolveConfinedPath(baseDir: string, ...segments: string[]): string {
  mkdirSync(baseDir, { recursive: true })
  const canonicalBase = realpathSync(baseDir)
  const candidate = resolve(canonicalBase, ...segments)
  const prefix = canonicalBase.endsWith(sep) ? canonicalBase : `${canonicalBase}${sep}`
  if (candidate !== canonicalBase && !candidate.startsWith(prefix)) {
    throw new Error('Path traversal denied: target escapes confined directory')
  }
  return candidate
}

const migratedWorkspaces = new Set<string>()

function runAutoMigration(workspaceDir: string): void {
  try {
    const globalConfigDir = resolveSafeGlobalConfigDir()
    ensureLegacyStoresMigratedOnce(workspaceDir, globalConfigDir ? { globalConfigDir } : {})
  } catch {
    /* fail-open */
  }
}

function getMemoryDb(workspaceDir: string): DatabaseSync {
  runAutoMigration(workspaceDir)
  const db = openUnifiedMemoryStore(workspaceDir)
  // Import legacy file-backed checkpoints/goals once per workspace per
  // process (idempotent INSERT OR IGNORE; GoalStore files are skipped).
  // Runs after the legacy-store migration above, which materializes Python
  // kv_store/pantheon_goals rows as those same files.
  if (!migratedWorkspaces.has(workspaceDir)) {
    migratedWorkspaces.add(workspaceDir)
    try {
      migrateFileBackedStores(workspaceDir)
    } catch {
      /* fail-open: file fallbacks still serve reads */
    }
  }
  return db
}

/**
 * Open the workspace memory database (`.pantheon/memory/memory.db`) using the
 * same per-path cache the `memory_*` tools share.
 *
 * Thin, contract-preserving export for adjacent stores that must live in the
 * same file (e.g. `strategy-store.ts`). It opens the unified store
 * (`memory-store.mjs`): the `memories` schema and FTS setup are unchanged, so
 * `memory_store`/`memory_search` behaviour is preserved; the unified
 * checkpoint/goal/edge tables are created alongside and simply never read by
 * the memory statements.
 */
export function openMemoryDb(workspaceDir: string): DatabaseSync {
  return getMemoryDb(workspaceDir)
}

function jsonResult(payload: unknown): V2ToolResult {
  return { output: JSON.stringify(payload) }
}

/** Collision-free identity of a memory across namespaces. */
function memoryIdentity(namespace: unknown, key: unknown): string {
  return JSON.stringify([namespace, key])
}

const NOT_EXPIRED_SQL = '(expires_at IS NULL OR expires_at > ?)'

export function createNativeMemoryAndPersistenceTools(fallbackDir?: string): V2ToolDef[] {
  return [
    {
      name: 'memory_store',
      description:
        'Store a durable memory entry in .pantheon/memory/memory.db with FTS5 indexing and optional TTL.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['namespace', 'key', 'value'],
        properties: {
          namespace: { type: 'string', description: 'Project or domain namespace' },
          key: { type: 'string', description: 'Unique key within the namespace' },
          value: { type: 'string', description: 'Durable fact, ADR, or convention text (<=64KiB)' },
          metadata: { type: 'string', description: 'Optional JSON metadata string' },
          expires_at: { type: 'string', description: 'Optional ISO-8601 expiration timestamp' },
          event_id: {
            type: 'string',
            description:
              'Optional idempotency key (scoped to namespace). Replaying the same event_id returns status="replayed" without duplicating writes or history.',
          },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const ns = input.namespace
          const key = input.key
          const value = input.value
          if (typeof ns !== 'string' || !ns.trim() || typeof key !== 'string' || !key.trim()) {
            return jsonResult({
              ok: false,
              error: 'namespace and key are required non-empty strings',
            })
          }
          if (typeof value !== 'string' || !value.trim()) {
            return jsonResult({
              ok: false,
              error: 'value is required and must be a non-empty string',
            })
          }
          if (Buffer.byteLength(value, 'utf8') > MAX_MEMORY_VALUE_BYTES) {
            return jsonResult({ ok: false, error: 'value exceeds maximum size of 64 KiB' })
          }
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const result = storeMemoryEntry(db, {
            namespace: ns.trim(),
            key: key.trim(),
            value,
            metadata: typeof input.metadata === 'string' ? input.metadata : null,
            expires_at: typeof input.expires_at === 'string' ? input.expires_at : null,
            event_id: typeof input.event_id === 'string' ? input.event_id : null,
          })
          if (!result.ok) {
            return jsonResult({
              ok: false,
              status: result.status,
              code: result.code,
              error: `event_id "${result.event_id}" is already bound to key "${result.existing_key}" in namespace "${result.namespace}"`,
              namespace: result.namespace,
              key: result.key,
              existing_key: result.existing_key,
              event_id: result.event_id,
            })
          }
          const embeddingConfig = readMemoryEmbeddingConfig()
          if (embeddingConfig !== null && !result.replayed && typeof input.value === 'string') {
            try {
              const db = getMemoryDb(cwd)
              ensureMemoryEmbeddingsV2Schema(db)
              const dims = embeddingConfig.dimensions ?? DEFAULT_EMBEDDING_DIMENSIONS
              const contentHash = computeContentHash(input.value)
              const existingHash = getStoredEmbeddingHash(db, {
                namespace: result.namespace,
                memoryId: result.key,
                modelId: embeddingConfig.modelId,
                dimensions: dims,
              })
              if (existingHash !== contentHash) {
                const embedded = await fetchEmbeddings([input.value], embeddingConfig)
                const vector = embedded.ok ? embedded.vectors[0] : undefined
                // The memory may have been forgotten or rewritten while the
                // request was in flight; never store a vector for a value
                // that is no longer there.
                const current = db
                  .prepare('SELECT value FROM memories WHERE namespace = ? AND key = ?')
                  .get(result.namespace, result.key)
                if (vector !== undefined && current?.value === input.value) {
                  upsertMemoryEmbeddingV2(db, {
                    namespace: result.namespace,
                    memoryId: result.key,
                    modelId: embeddingConfig.modelId,
                    contentHash,
                    vector,
                  })
                }
              }
            } catch {
              /* fail-open: FTS5 memory_store always succeeds */
            }
          }
          return jsonResult(
            result.replayed
              ? {
                  ok: true,
                  status: 'replayed',
                  replayed: true,
                  namespace: result.namespace,
                  key: result.key,
                  event_id: result.event_id,
                }
              : {
                  ok: true,
                  status: 'stored',
                  namespace: result.namespace,
                  key: result.key,
                  version: result.version,
                  ...(result.event_id !== null ? { event_id: result.event_id } : {}),
                },
          )
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'memory_recall',
      description: 'Recall a specific memory entry by exact namespace and key.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['namespace', 'key'],
        properties: {
          namespace: { type: 'string', description: 'Memory namespace' },
          key: { type: 'string', description: 'Memory key' },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const ns = input.namespace
          const key = input.key
          if (typeof ns !== 'string' || !ns.trim() || typeof key !== 'string' || !key.trim()) {
            return jsonResult({ ok: false, error: 'namespace and key are required' })
          }
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const nowIso = new Date().toISOString()
          const row = db
            .prepare(
              `SELECT namespace, key, value, metadata, created_at, expires_at
               FROM memories
               WHERE namespace = ? AND key = ? AND ${NOT_EXPIRED_SQL}`,
            )
            .get(ns.trim(), key.trim(), nowIso)
          return jsonResult(row ?? { ok: false, error: 'not_found' })
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'memory_search',
      description: 'Search durable memories using SQLite FTS5 BM25 ranking with lexical fallback.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['query'],
        properties: {
          query: { type: 'string', description: 'Search query terms' },
          namespace: { type: 'string', description: 'Optional namespace filter' },
          top_k: { type: 'number', description: 'Maximum results to return (default 10)' },
          federated: {
            type: 'boolean',
            description: 'Include federated peer repositories (default true when configured)',
          },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const rawQuery = typeof input.query === 'string' ? input.query.trim() : ''
          if (!rawQuery) {
            return jsonResult({ ok: false, error: 'query is required', count: 0, results: [] })
          }
          const limit =
            typeof input.top_k === 'number' && Number.isFinite(input.top_k) && input.top_k > 0
              ? Math.min(Math.floor(input.top_k), 100)
              : 10
          const ns =
            typeof input.namespace === 'string' && input.namespace.trim()
              ? input.namespace.trim()
              : undefined
          const useFederated = input.federated !== false
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const nowIso = new Date().toISOString()

          const ftsExpr = buildMemoryFtsQuery(rawQuery)

          let localRows: Record<string, unknown>[] = []
          let matchedFts = false
          if (ftsExpr.length > 0) {
            try {
              let ftsSql = `
                SELECT m.namespace, m.key, m.value, m.metadata, m.created_at, bm25(memories_fts) AS score
                FROM memories_fts
                JOIN memories m ON m.id = memories_fts.rowid
                WHERE memories_fts MATCH ? AND (m.expires_at IS NULL OR m.expires_at > ?)
              `
              const ftsParams: Array<string | number> = [ftsExpr, nowIso]
              if (ns) {
                ftsSql += ' AND m.namespace = ?'
                ftsParams.push(ns)
              }
              ftsSql += ' ORDER BY score LIMIT ?'
              ftsParams.push(limit)
              const rows = db.prepare(ftsSql).all(...ftsParams) as Record<string, unknown>[]
              if (rows.length > 0) {
                localRows = rows
                matchedFts = true
              }
            } catch {
              /* fallback to LIKE */
            }
          }

          if (!matchedFts) {
            const escaped = rawQuery.replace(/[\\%_]/g, '\\$&')
            let sql = `
              SELECT namespace, key, value, metadata, created_at
              FROM memories
              WHERE (value LIKE ? ESCAPE '\\' OR key LIKE ? ESCAPE '\\')
                AND ${NOT_EXPIRED_SQL}
            `
            const params: Array<string | number> = [`%${escaped}%`, `%${escaped}%`, nowIso]
            if (ns) {
              sql += ' AND namespace = ?'
              params.push(ns)
            }
            sql += ' ORDER BY id DESC LIMIT ?'
            params.push(limit)
            localRows = db.prepare(sql).all(...params) as Record<string, unknown>[]
          }

          let retrievalMode = matchedFts ? 'fts5' : 'like'
          const embeddingConfig = readMemoryEmbeddingConfig()
          if (embeddingConfig !== null) {
            try {
              ensureMemoryEmbeddingsV2Schema(db)
              const embedded = await fetchEmbeddings([rawQuery], embeddingConfig)
              const queryVector = embedded.ok ? embedded.vectors[0] : undefined
              if (queryVector !== undefined) {
                const semanticHits = searchMemoryEmbeddingsV2(db, {
                  queryVector,
                  modelId: embeddingConfig.modelId,
                  ...(embeddingConfig.dimensions !== undefined
                    ? { dimensions: embeddingConfig.dimensions }
                    : {}),
                  ...(ns ? { namespace: ns } : {}),
                  limit: Math.max(limit * 2, 20),
                })
                if (semanticHits.length > 0) {
                  // A key is unique only within its namespace: fuse on both.
                  const rowById = new Map<string, Record<string, unknown>>()
                  const lexicalRanking = localRows.map((row, idx) => {
                    const id = memoryIdentity(row.namespace, row.key)
                    rowById.set(id, row)
                    return { id, score: localRows.length - idx }
                  })
                  const lookup = db.prepare(
                    `SELECT namespace, key, value, metadata, created_at FROM memories WHERE namespace = ? AND key = ? AND ${NOT_EXPIRED_SQL}`,
                  )
                  const semanticRanking = semanticHits.map((hit) => {
                    const id = memoryIdentity(hit.namespace, hit.id)
                    if (!rowById.has(id)) {
                      const row = lookup.get(hit.namespace, hit.id, nowIso) as
                        | Record<string, unknown>
                        | undefined
                      if (row !== undefined) rowById.set(id, row)
                    }
                    return { id, score: hit.score }
                  })
                  // Expired hits have no row: drop them before applying the limit.
                  const fusedRows = reciprocalRankFusion([lexicalRanking, semanticRanking], {
                    limit: lexicalRanking.length + semanticRanking.length,
                  })
                    .map((item) => rowById.get(item.id))
                    .filter((row) => row !== undefined)
                    .slice(0, limit)
                  if (fusedRows.length > 0) {
                    localRows = fusedRows
                    retrievalMode = 'hybrid-rrf'
                  }
                }
              }
            } catch {
              /* fail-open: preserve lexical FTS5/LIKE results */
            }
          }

          const remaining = Math.max(0, limit - localRows.length)
          const peerRows =
            useFederated && remaining > 0
              ? searchFederatedMemories(cwd, rawQuery, {
                  ...(ns ? { namespace: ns } : {}),
                  limit: remaining,
                })
              : []
          const combined = [...localRows, ...peerRows]
          return jsonResult({
            ok: true,
            count: combined.length,
            retrieval_mode: retrievalMode,
            results: combined,
          })
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'memory_forget',
      description: 'Delete a durable memory entry by namespace and key.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['namespace', 'key'],
        properties: {
          namespace: { type: 'string', description: 'Memory namespace' },
          key: { type: 'string', description: 'Memory key to delete' },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const ns = input.namespace
          const key = input.key
          if (typeof ns !== 'string' || !ns.trim() || typeof key !== 'string' || !key.trim()) {
            return jsonResult({ ok: false, error: 'namespace and key are required' })
          }
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const result = forgetMemoryEntry(db, { namespace: ns.trim(), key: key.trim() })
          return jsonResult(result)
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'memory_list',
      description: 'List active memory keys in a namespace.',
      input: {
        type: 'object',
        additionalProperties: false,
        properties: {
          namespace: { type: 'string', description: 'Optional namespace filter' },
          limit: { type: 'number', description: 'Maximum entries to list (default 50)' },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const nowIso = new Date().toISOString()
          const limit =
            typeof input.limit === 'number' && Number.isFinite(input.limit) && input.limit > 0
              ? Math.min(Math.floor(input.limit), 200)
              : 50
          let sql = `SELECT namespace, key, created_at FROM memories WHERE ${NOT_EXPIRED_SQL}`
          const params: Array<string | number> = [nowIso]
          if (typeof input.namespace === 'string' && input.namespace.trim()) {
            sql += ' AND namespace = ?'
            params.push(input.namespace.trim())
          }
          sql += ' ORDER BY id DESC LIMIT ?'
          params.push(limit)
          const rows = db.prepare(sql).all(...params)
          return jsonResult({ ok: true, count: rows.length, entries: rows })
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'memory_stats',
      description: 'Get counts of active durable memory entries by namespace.',
      input: {
        type: 'object',
        additionalProperties: false,
        properties: {
          namespace: { type: 'string', description: 'Optional namespace filter' },
        },
      },
      output: {},
      execute: async (_input, context) => {
        try {
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const nowIso = new Date().toISOString()
          const total = db
            .prepare(`SELECT count(*) as count FROM memories WHERE ${NOT_EXPIRED_SQL}`)
            .get(nowIso) as { count?: number } | undefined
          const byNamespace = db
            .prepare(
              `SELECT namespace, count(*) as count FROM memories WHERE ${NOT_EXPIRED_SQL} GROUP BY namespace`,
            )
            .all(nowIso)
          const fed = getFederatedStats(cwd)
          return jsonResult({
            ok: true,
            total: total?.count ?? 0,
            byNamespace,
            ...(fed.repos.length > 0 ? { federated: fed } : {}),
          })
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'context_save',
      description:
        'Save a milestone session checkpoint in the unified memory store (.pantheon/memory/memory.db), mirrored to .pantheon/persistence.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['session_id', 'content'],
        properties: {
          session_id: { type: 'string', description: 'Session identifier' },
          content: { type: 'string', description: 'Serialized JSON state object' },
          namespace: { type: 'string', description: 'Optional checkpoint namespace' },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const sessionId = input.session_id
          const ns = input.namespace ?? 'checkpoints'
          if (!isSafeSegment(sessionId) || !isSafeSegment(ns)) {
            return jsonResult({
              ok: false,
              error: 'session_id and namespace must be safe identifiers without path traversal',
            })
          }
          if (typeof input.content !== 'string' || !input.content.trim()) {
            return jsonResult({ ok: false, error: 'content must be a non-empty string' })
          }
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const nowIso = new Date().toISOString()
          const record = {
            session_id: sessionId,
            namespace: ns,
            content: input.content,
            updated_at: nowIso,
          }
          saveContextCheckpoint(db, record)
          // Legacy mirror file: keeps file readers and rollback working.
          writeContextFile(cwd, record)
          return jsonResult({
            ok: true,
            status: 'saved',
            session_id: sessionId,
            updated_at: nowIso,
          })
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'context_get',
      description: 'Retrieve a saved session checkpoint by session_id.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['session_id'],
        properties: {
          session_id: { type: 'string', description: 'Session identifier' },
          namespace: { type: 'string', description: 'Optional checkpoint namespace' },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const sessionId = input.session_id
          const ns = input.namespace ?? 'checkpoints'
          if (!isSafeSegment(sessionId) || !isSafeSegment(ns)) {
            return jsonResult({
              ok: false,
              error: 'session_id and namespace must be safe identifiers without path traversal',
            })
          }
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const stored = getContextCheckpoint(db, ns, sessionId)
          if (stored) return jsonResult(stored)
          const fileRecord = readContextFile(cwd, ns, sessionId)
          if (fileRecord) return jsonResult(fileRecord)
          const globalDir = resolveSafeGlobalConfigDir()
          if (globalDir) {
            const globalNsDir = join(globalDir, '.pantheon', 'persistence', ns)
            if (existsSync(join(globalNsDir, `${sessionId}.json`))) {
              const globalFile = resolveConfinedPath(globalNsDir, `${sessionId}.json`)
              if (existsSync(globalFile)) {
                return jsonResult(JSON.parse(readFileSync(globalFile, 'utf8')))
              }
            }
          }
          return jsonResult({ ok: false, error: 'not_found', session_id: sessionId })
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'goal_create',
      description:
        'Create a persistent manual session goal in the unified memory store (mirrored to .pantheon/goals). It is a record only: it does not continue the session; the host /goal command does.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['title'],
        properties: {
          id: { type: 'string', description: 'Optional goal identifier' },
          title: { type: 'string', description: 'Concise goal statement' },
          criteria: {
            type: 'array',
            items: { type: 'string' },
            description: 'Completion criteria checklist',
          },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const title = typeof input.title === 'string' ? input.title.trim() : ''
          if (!title) return jsonResult({ ok: false, error: 'title is required' })
          const rawId =
            typeof input.id === 'string' && input.id.trim() ? input.id.trim() : `goal-${Date.now()}`
          if (!isSafeSegment(rawId)) {
            return jsonResult({ ok: false, error: 'id must be a safe identifier' })
          }
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const nowIso = new Date().toISOString()
          const goal = {
            id: rawId,
            title,
            criteria: Array.isArray(input.criteria) ? input.criteria.map(String) : [],
            status: 'active',
            created_at: nowIso,
            updated_at: nowIso,
          }
          saveManualGoal(db, goal)
          // Legacy mirror file (skipped when a GoalStore record owns the name).
          writeGoalFile(cwd, goal)
          return jsonResult({ ok: true, goal })
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'goal_get',
      description: 'Retrieve an active session goal by id or latest.',
      input: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string', description: 'Optional goal id (defaults to latest)' },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          if (typeof input.id === 'string' && input.id.trim()) {
            const id = input.id.trim()
            if (!isSafeSegment(id)) {
              return jsonResult({ ok: false, error: 'id must be a safe identifier' })
            }
            const stored = getManualGoal(db, id)
            if (stored) return jsonResult(stored)
            const fileGoal = readGoalFile(cwd, id)
            if (fileGoal) return jsonResult(fileGoal)
            return jsonResult({ ok: false, error: 'not_found', id })
          }
          const latestGoal = getLatestManualGoal(db) ?? readLatestGoalFile(cwd)
          if (!latestGoal) return jsonResult({ ok: false, error: 'no_active_goals' })
          return jsonResult(latestGoal)
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'goal_update',
      description:
        'Update progress notes or status on an active session goal. Use "notes" (not "progress") for progress text.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Goal identifier' },
          status: { type: 'string', description: 'Updated status (active, paused, completed)' },
          notes: { type: 'string', description: 'Progress notes (use "notes", not "progress")' },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const id = typeof input.id === 'string' ? input.id.trim() : ''
          if (!isSafeSegment(id)) {
            return jsonResult({ ok: false, error: 'valid goal id is required' })
          }
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const existing = getManualGoal(db, id) ?? readGoalFile(cwd, id)
          if (!existing) return jsonResult({ ok: false, error: 'not_found', id })
          const updated = {
            ...existing,
            status: typeof input.status === 'string' ? input.status : existing.status,
            ...(typeof input.notes === 'string' ? { notes: input.notes } : {}),
            updated_at: new Date().toISOString(),
          }
          saveManualGoal(db, updated)
          writeGoalFile(cwd, updated)
          return jsonResult({ ok: true, goal: updated })
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'goal_done',
      description: 'Mark a session goal as completed.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Goal identifier' },
          summary: { type: 'string', description: 'Completion summary' },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const id = typeof input.id === 'string' ? input.id.trim() : ''
          if (!isSafeSegment(id)) {
            return jsonResult({ ok: false, error: 'valid goal id is required' })
          }
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const existing = getManualGoal(db, id) ?? readGoalFile(cwd, id)
          if (!existing) return jsonResult({ ok: false, error: 'not_found', id })
          const updated = {
            ...existing,
            status: 'completed',
            ...(typeof input.summary === 'string' ? { summary: input.summary } : {}),
            updated_at: new Date().toISOString(),
          }
          saveManualGoal(db, updated)
          writeGoalFile(cwd, updated)
          return jsonResult({ ok: true, goal: updated })
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'memory_link',
      description:
        'Add a typed edge between two nodes in the unified memory graph (e.g. decision --affects--> file, bugfix --caused_by--> pattern, step --superseded_by--> step). Idempotent.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['from_type', 'from_id', 'edge', 'to_type', 'to_id'],
        properties: {
          from_type: {
            type: 'string',
            description:
              'Source node type (decision, bugfix, step, file, pattern, memory, goal, context)',
          },
          from_id: { type: 'string', description: 'Source node id (may be a file path)' },
          edge: {
            type: 'string',
            description: 'Edge name (affects, caused_by, superseded_by, ...)',
          },
          to_type: { type: 'string', description: 'Target node type' },
          to_id: { type: 'string', description: 'Target node id (may be a file path)' },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const fromType = typeof input.from_type === 'string' ? input.from_type.trim() : ''
          const toType = typeof input.to_type === 'string' ? input.to_type.trim() : ''
          const edge = typeof input.edge === 'string' ? input.edge.trim() : ''
          const fromId = typeof input.from_id === 'string' ? input.from_id.trim() : ''
          const toId = typeof input.to_id === 'string' ? input.to_id.trim() : ''
          const validId = (v: string) =>
            v.length >= 1 &&
            v.length <= 512 &&
            !v.split('').some((ch) => {
              const code = ch.charCodeAt(0)
              return code < 0x20 || code === 0x7f
            })
          if (!isSafeSegment(fromType) || !isSafeSegment(toType) || !isSafeSegment(edge)) {
            return jsonResult({
              ok: false,
              error: 'from_type, to_type and edge must be safe identifiers',
            })
          }
          if (!validId(fromId) || !validId(toId)) {
            return jsonResult({
              ok: false,
              error: 'from_id and to_id must be non-empty strings (max 512 chars)',
            })
          }
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const { created } = addMemoryEdge(db, {
            fromType,
            fromId,
            edge,
            toType,
            toId,
          })
          return jsonResult({
            ok: true,
            created,
            from_type: fromType,
            from_id: fromId,
            edge,
            to_type: toType,
            to_id: toId,
          })
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
    {
      name: 'memory_traverse',
      description:
        'Traverse typed memory-graph edges from a node, up to max_depth hops (default 2, clamped to 5). Returns reachable nodes and edges.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['from_type', 'from_id'],
        properties: {
          from_type: { type: 'string', description: 'Start node type' },
          from_id: { type: 'string', description: 'Start node id' },
          max_depth: { type: 'number', description: 'Maximum hops (default 2, clamped to [1, 5])' },
        },
      },
      output: {},
      execute: async (input, context) => {
        try {
          const fromType = typeof input.from_type === 'string' ? input.from_type.trim() : ''
          const fromId = typeof input.from_id === 'string' ? input.from_id.trim() : ''
          if (!isSafeSegment(fromType) || !fromId) {
            return jsonResult({ ok: false, error: 'valid from_type and from_id are required' })
          }
          const cwd = resolveMemoryStoreCwd(context, fallbackDir)
          const db = getMemoryDb(cwd)
          const result = traverseMemoryEdges(db, {
            fromType,
            fromId,
            maxDepth: typeof input.max_depth === 'number' ? input.max_depth : undefined,
          })
          return jsonResult({ ok: true, ...result })
        } catch (err) {
          return jsonResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      },
    },
  ]
}
