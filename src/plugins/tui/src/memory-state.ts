/**
 * memory-state.ts — Pure read-only browser for the unified memory store
 * (`.pantheon/memory/memory.db`) in the TUI Artifacts tab.
 *
 * Self-contained by bundle rule: this module must NOT import from
 * `src/pantheon/**`. It replicates the READ contract of the server-side
 * `memory-store.mjs` (tables `memories` + FTS5 `memories_fts` with
 * columns namespace/key/value, `context_checkpoints`, `manual_goals`,
 * `memory_edges`) and the FTS query construction of
 * `native-memory-tools.ts` (`memory_search`: quoted prefix terms joined
 * with OR, BM25 ordered), drift-pinned by `tests/tui-memory.test.mjs`.
 *
 * Read-only enforcement: the database is opened with node:sqlite
 * `DatabaseSync(path, { readOnly: true })` — the same mechanism as
 * `cost-data.ts` (`new DatabaseSync(dbPath, { readOnly: true })`) and
 * `legacy-audit.ts` (createRequire + readOnly option). No write path
 * exists in this module: every statement is a SELECT (plus the
 * `sqlite_master` probes), the file is never created (missing DB is the
 * empty state, checked before opening), and connections are closed in
 * `finally`. The sqlite load is deliberately spelled through `req(...)`
 * like `legacy-audit.ts` so the GUI bundle (which must not pull a static
 * sqlite require) is unaffected.
 *
 * Three-state contract (precedent `cockpit-state.ts`): missing DB =
 * `empty`, readable DB = `ok` (missing tables count 0, honestly), open or
 * query failure on a present file = `corrupt` (banner data, never thrown,
 * never shown as empty). Search/traverse follow the same contract.
 */

import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite'
import { ellipsizeEnd } from './pantheon-settings-state.ts'

export type MemoryLoadState = 'ok' | 'empty' | 'corrupt'

/** Cap on memory search hits (overflow is reported via `overflowCount`). */
export const MEMORY_SEARCH_MAX_HITS = 20
/** Cap on 1-hop neighbors listed by traverse. */
export const MEMORY_TRAVERSE_MAX_NEIGHBORS = 50
/** Excerpt budget in terminal cells for search hit previews (full value kept). */
export const MEMORY_EXCERPT_WIDTH = 80

export interface MemoryStats {
  readonly state: MemoryLoadState
  readonly counts: {
    readonly memories: number
    readonly contextCheckpoints: number
    readonly manualGoals: number
    readonly memoryEdges: number
  }
  /** True when the FTS5 virtual table `memories_fts` exists. */
  readonly ftsPresent: boolean
  readonly total: number
  readonly error: string | undefined
}

export interface MemorySearchHit {
  readonly id: number | undefined
  readonly namespace: string
  readonly key: string
  /** Full stored value (unclipped). */
  readonly value: string
  /** Clipped preview for list rows (full text stays in `value`). */
  readonly excerpt: string
  readonly createdAt: string | undefined
}

export interface MemorySearchLoad {
  readonly state: MemoryLoadState
  readonly hits: readonly MemorySearchHit[]
  /** Owned by the query: `fts` (MATCH) or `like` (lexical fallback). */
  readonly via: 'fts' | 'like' | 'none'
  readonly overflowCount: number
  readonly error: string | undefined
}

export interface MemoryNeighbor {
  readonly direction: 'out' | 'in'
  readonly edge: string
  readonly fromType: string
  readonly fromId: string
  readonly toType: string
  readonly toId: string
  /** The other endpoint (where a 1-hop walk from the node lands/leaves). */
  readonly neighborType: string
  readonly neighborId: string
}

export interface MemoryTraverseLoad {
  readonly state: MemoryLoadState
  /** Fixed at 1 in this phase (multi-hop traversal is a later surface). */
  readonly depth: 1
  readonly neighbors: readonly MemoryNeighbor[]
  readonly overflowCount: number
  readonly error: string | undefined
}

const KNOWN_TABLES = ['memories', 'context_checkpoints', 'manual_goals', 'memory_edges'] as const

function openReadOnlyDb(dbPath: string): DatabaseSyncType {
  const req = typeof require === 'function' ? require : createRequire(import.meta.url)
  const { DatabaseSync } = req('node:sqlite') as typeof import('node:sqlite')
  return new DatabaseSync(dbPath, { readOnly: true })
}

function memoryDbPath(workspaceDir: string): string {
  return join(workspaceDir, '.pantheon', 'memory', 'memory.db')
}

function tableExists(db: DatabaseSyncType, name: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name = ?")
    .get(name) as { name?: unknown } | undefined
  return typeof row?.name === 'string'
}

function countRows(db: DatabaseSyncType, table: string): number {
  const row = db.prepare(`SELECT count(*) AS cnt FROM "${table}"`).get() as
    | { cnt?: unknown }
    | undefined
  const value = Number(row?.cnt ?? 0)
  return Number.isFinite(value) ? value : 0
}

function shortError(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function emptyStats(error?: string): MemoryStats {
  return {
    state: error !== undefined ? 'corrupt' : 'empty',
    counts: { memories: 0, contextCheckpoints: 0, manualGoals: 0, memoryEdges: 0 },
    ftsPresent: false,
    total: 0,
    error,
  }
}

/**
 * Open the memory DB read-only once and run `fn`. Missing file short-
 * circuits to `null` (empty). Any open/query failure propagates to the
 * caller, which maps it to the corrupt state — this helper never writes
 * and always closes.
 */
function withReadOnlyDb<T>(workspaceDir: string, fn: (db: DatabaseSyncType) => T): T | null {
  if (!workspaceDir) return null
  const dbPath = memoryDbPath(workspaceDir)
  if (!existsSync(dbPath)) return null
  const db = openReadOnlyDb(dbPath)
  try {
    return fn(db)
  } finally {
    try {
      db.close()
    } catch {
      /* best-effort close */
    }
  }
}

/**
 * Per-table counts for the unified memory store. Missing tables count 0
 * (honest empty). Missing DB = `empty`; unreadable present DB = `corrupt`.
 * Never throws, never writes.
 */
export function readMemoryStats(workspaceDir: string): MemoryStats {
  try {
    const stats = withReadOnlyDb(workspaceDir, (db) => {
      const present = new Set(KNOWN_TABLES.filter((table) => tableExists(db, table)))
      const counts = {
        memories: present.has('memories') ? countRows(db, 'memories') : 0,
        contextCheckpoints: present.has('context_checkpoints')
          ? countRows(db, 'context_checkpoints')
          : 0,
        manualGoals: present.has('manual_goals') ? countRows(db, 'manual_goals') : 0,
        memoryEdges: present.has('memory_edges') ? countRows(db, 'memory_edges') : 0,
      }
      const ftsPresent = tableExists(db, 'memories_fts')
      const total =
        counts.memories + counts.contextCheckpoints + counts.manualGoals + counts.memoryEdges
      return {
        state: present.size > 0 ? ('ok' as const) : ('empty' as const),
        counts,
        ftsPresent,
        total,
        error: undefined,
      } satisfies MemoryStats
    })
    return stats ?? emptyStats()
  } catch (err) {
    return emptyStats(shortError(err))
  }
}

/**
 * Sanitize a free-text query into a safe FTS5 MATCH expression: only word
 * tokens survive (every FTS operator/quote/paren char is dropped), each
 * token becomes a quoted prefix term, terms join with OR — mirroring
 * `memory_search` in `native-memory-tools.ts`. Returns `''` when the
 * query has no usable tokens (callers must not run an empty MATCH).
 */
export function sanitizeFtsQuery(query: string): string {
  const tokens = String(query ?? '').match(/[\p{L}\p{N}_]+/gu) ?? []
  return tokens.map((token) => `"${token.replace(/"/g, '""')}"*`).join(' OR ')
}

function toHit(row: Record<string, unknown>): MemorySearchHit {
  const value = typeof row.value === 'string' ? row.value : String(row.value ?? '')
  const id = typeof row.id === 'number' ? row.id : Number(row.id)
  return {
    id: Number.isFinite(id) ? id : undefined,
    namespace: typeof row.namespace === 'string' ? row.namespace : String(row.namespace ?? ''),
    key: typeof row.key === 'string' ? row.key : String(row.key ?? ''),
    value,
    excerpt: ellipsizeEnd(value.replace(/\s+/g, ' ').trim(), MEMORY_EXCERPT_WIDTH),
    createdAt: typeof row.created_at === 'string' ? row.created_at : undefined,
  }
}

/**
 * Bounded FTS5 search (≤ {@link MEMORY_SEARCH_MAX_HITS} hits, full values
 * kept on each hit, clipped excerpts for display). Falls back to a
 * parameterized LIKE search when the FTS table/MATCH is unavailable on a
 * readable DB (`via: 'like'`). Missing DB = `empty`; unreadable DB =
 * `corrupt`. Never throws — hostile queries (`"`, `OR`, `*`, parens) are
 * sanitized to plain tokens first.
 */
export function searchMemories(workspaceDir: string, query: string): MemorySearchLoad {
  const ftsExpr = sanitizeFtsQuery(query)
  if (ftsExpr === '') {
    return { state: 'empty', hits: [], via: 'none', overflowCount: 0, error: undefined }
  }
  try {
    return (
      withReadOnlyDb(workspaceDir, (db) => {
        const hasMemories = tableExists(db, 'memories')
        if (!hasMemories) {
          return {
            state: 'empty',
            hits: [],
            via: 'none',
            overflowCount: 0,
            error: undefined,
          } satisfies MemorySearchLoad
        }

        if (tableExists(db, 'memories_fts')) {
          try {
            const totalRow = db
              .prepare(
                `SELECT count(*) AS cnt FROM memories_fts
                 JOIN memories m ON m.id = memories_fts.rowid
                 WHERE memories_fts MATCH ?`,
              )
              .get(ftsExpr) as { cnt?: unknown } | undefined
            const totalHits = Number(totalRow?.cnt ?? 0)
            const rows = db
              .prepare(
                `SELECT m.id, m.namespace, m.key, m.value, m.created_at
                 FROM memories_fts
                 JOIN memories m ON m.id = memories_fts.rowid
                 WHERE memories_fts MATCH ?
                 ORDER BY bm25(memories_fts) LIMIT ?`,
              )
              .all(ftsExpr, MEMORY_SEARCH_MAX_HITS + 1) as Array<Record<string, unknown>>
            if (rows.length > 0) {
              return {
                state: 'ok',
                hits: rows.slice(0, MEMORY_SEARCH_MAX_HITS).map(toHit),
                via: 'fts',
                overflowCount: Math.max(
                  0,
                  (Number.isFinite(totalHits) ? totalHits : rows.length) - MEMORY_SEARCH_MAX_HITS,
                ),
                error: undefined,
              } satisfies MemorySearchLoad
            }
            // FTS ran but matched nothing — that is an honest empty result,
            // not a reason to silently change semantics with LIKE.
            return {
              state: 'empty',
              hits: [],
              via: 'fts',
              overflowCount: 0,
              error: undefined,
            } satisfies MemorySearchLoad
          } catch {
            /* fall through to the lexical LIKE fallback below */
          }
        }

        const tokens = String(query ?? '').match(/[\p{L}\p{N}_]+/gu) ?? []
        const clauses = tokens
          .map(() => '(m.key LIKE ? OR m.value LIKE ? OR m.namespace LIKE ?)')
          .join(' OR ')
        const params: string[] = []
        for (const token of tokens) {
          const pattern = `%${token}%`
          params.push(pattern, pattern, pattern)
        }
        const totalRow = db
          .prepare(`SELECT count(*) AS cnt FROM memories m WHERE ${clauses}`)
          .get(...params) as { cnt?: unknown } | undefined
        const totalHits = Number(totalRow?.cnt ?? 0)
        const rows = db
          .prepare(
            `SELECT m.id, m.namespace, m.key, m.value, m.created_at
             FROM memories m WHERE ${clauses} LIMIT ?`,
          )
          .all(...params, MEMORY_SEARCH_MAX_HITS + 1) as Array<Record<string, unknown>>
        return {
          state: rows.length > 0 ? ('ok' as const) : ('empty' as const),
          hits: rows.slice(0, MEMORY_SEARCH_MAX_HITS).map(toHit),
          via: 'like',
          overflowCount: Math.max(
            0,
            (Number.isFinite(totalHits) ? totalHits : rows.length) - MEMORY_SEARCH_MAX_HITS,
          ),
          error: undefined,
        } satisfies MemorySearchLoad
      }) ?? {
        state: 'empty',
        hits: [],
        via: 'none',
        overflowCount: 0,
        error: undefined,
      }
    )
  } catch (err) {
    return { state: 'corrupt', hits: [], via: 'none', overflowCount: 0, error: shortError(err) }
  }
}

/**
 * 1-hop neighbors of a `(type, id)` node, both directions
 * (outgoing `from_* = node` and incoming `to_* = node`), ≤
 * {@link MEMORY_TRAVERSE_MAX_NEIGHBORS}. Depth is fixed at 1 in this
 * phase and labeled as such on the load. SELECT-only; missing DB/edges
 * table = `empty`; unreadable DB = `corrupt`. Never throws.
 */
export function traverseMemory1Hop(
  workspaceDir: string,
  nodeType: string,
  nodeId: string,
): MemoryTraverseLoad {
  try {
    return (
      withReadOnlyDb(workspaceDir, (db) => {
        if (!tableExists(db, 'memory_edges')) {
          return {
            state: 'empty',
            depth: 1,
            neighbors: [],
            overflowCount: 0,
            error: undefined,
          } satisfies MemoryTraverseLoad
        }
        const totalRow = db
          .prepare(
            `SELECT count(*) AS cnt FROM memory_edges
             WHERE (from_type = ? AND from_id = ?) OR (to_type = ? AND to_id = ?)`,
          )
          .get(nodeType, nodeId, nodeType, nodeId) as { cnt?: unknown } | undefined
        const totalNeighbors = Number(totalRow?.cnt ?? 0)
        const rows = db
          .prepare(
            `SELECT 'out' AS direction, from_type, from_id, edge, to_type, to_id
             FROM memory_edges WHERE from_type = ? AND from_id = ?
             UNION ALL
             SELECT 'in' AS direction, from_type, from_id, edge, to_type, to_id
             FROM memory_edges WHERE to_type = ? AND to_id = ?
             LIMIT ?`,
          )
          .all(nodeType, nodeId, nodeType, nodeId, MEMORY_TRAVERSE_MAX_NEIGHBORS + 1) as Array<
          Record<string, unknown>
        >
        const neighbors: MemoryNeighbor[] = rows
          .slice(0, MEMORY_TRAVERSE_MAX_NEIGHBORS)
          .map((row) => {
            const direction = row.direction === 'in' ? 'in' : 'out'
            return {
              direction: direction as MemoryNeighbor['direction'],
              edge: String(row.edge ?? ''),
              fromType: String(row.from_type ?? ''),
              fromId: String(row.from_id ?? ''),
              toType: String(row.to_type ?? ''),
              toId: String(row.to_id ?? ''),
              neighborType:
                direction === 'out' ? String(row.to_type ?? '') : String(row.from_type ?? ''),
              neighborId: direction === 'out' ? String(row.to_id ?? '') : String(row.from_id ?? ''),
            }
          })
        return {
          state: neighbors.length > 0 ? ('ok' as const) : ('empty' as const),
          depth: 1,
          neighbors,
          overflowCount: Math.max(
            0,
            (Number.isFinite(totalNeighbors) ? totalNeighbors : rows.length) -
              MEMORY_TRAVERSE_MAX_NEIGHBORS,
          ),
          error: undefined,
        } satisfies MemoryTraverseLoad
      }) ?? { state: 'empty', depth: 1, neighbors: [], overflowCount: 0, error: undefined }
    )
  } catch (err) {
    return { state: 'corrupt', depth: 1, neighbors: [], overflowCount: 0, error: shortError(err) }
  }
}
