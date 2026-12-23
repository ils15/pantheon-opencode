/**
 * Unified memory store (`memory-store.mjs`) — v2.8.0 PR3.
 *
 * One SQLite WAL database (`.pantheon/memory/memory.db`) holds the durable
 * memories, the session context checkpoints and the manual `goal_*` records,
 * plus light typed graph edges. Plain ESM (with a `.d.mts` twin) so both the
 * TypeScript native tools and the Node MCP bridge (`pantheon-mcp-server.mjs`)
 * share exactly one implementation — same pattern as
 * `legacy-store-migration.mjs`.
 *
 * Compatibility contract:
 * - The `memories` table and its FTS5/trigger setup are unchanged, so
 *   `memory_store`/`memory_search` behave byte-for-byte as before (including
 *   on Python-shaped databases, whose FTS variant is detected by the
 *   try/catch around FTS creation).
 * - Context checkpoints and manual goals keep their legacy JSON shapes in the
 *   `record_json` column, and writes still mirror to the legacy files under
 *   `.pantheon/persistence/` and `.pantheon/goals/` so file readers and
 *   rollback to the previous release keep working. Migration imports files
 *   with INSERT OR IGNORE and never deletes or rewrites a source file, so it
 *   is idempotent and rerunnable.
 * - GoalStore files (session-scoped `.pantheon/goals/<sessionID>.json`, left by
 *   the removed goal loop) are NEVER migrated, surfaced as manual goals, or
 *   overwritten by a mirror write. They are recognized by shape
 *   (`sessionID` + `objective` + numeric `createdAt`), which the manual
 *   `goal_*` record shape never has.
 *
 * @module pantheon/memory-store
 */

import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._:-]{1,128}$/
export const MAX_EDGE_DEPTH = 5
export const DEFAULT_EDGE_DEPTH = 2

function isSafeSegment(value) {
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

function confinedPath(baseDir, ...segments) {
  mkdirSync(baseDir, { recursive: true })
  const canonicalBase = realpathSync(baseDir)
  const candidate = resolve(canonicalBase, ...segments)
  const prefix = canonicalBase.endsWith(sep) ? canonicalBase : `${canonicalBase}${sep}`
  if (candidate !== canonicalBase && !candidate.startsWith(prefix)) {
    throw new Error('Path traversal denied: target escapes confined directory')
  }
  return candidate
}

/**
 * True when a parsed `.pantheon/goals/*.json` document is a GoalStore
 * (removed goal loop) record rather than a manual `goal_*` record. The two
 * surfaces share the directory but never the shape: GoalStore records carry
 * `sessionID`, `objective` and numeric `createdAt`/`updatedAt` timestamps.
 */
export function isGoalStoreRecord(record) {
  return (
    record !== null &&
    typeof record === 'object' &&
    typeof record.sessionID === 'string' &&
    typeof record.objective === 'string' &&
    typeof record.createdAt === 'number' &&
    typeof record.updatedAt === 'number'
  )
}

// ── Schema ───────────────────────────────────────────────────────────────

export function ensureUnifiedSchema(db) {
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      namespace TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      metadata TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT,
      UNIQUE(namespace, key)
    );
    CREATE INDEX IF NOT EXISTS idx_memories_ns_key ON memories(namespace, key);
    CREATE TABLE IF NOT EXISTS context_checkpoints (
      namespace TEXT NOT NULL,
      session_id TEXT NOT NULL,
      content TEXT NOT NULL,
      record_json TEXT NOT NULL,
      created_at TEXT,
      updated_at TEXT,
      PRIMARY KEY (namespace, session_id)
    );
    CREATE TABLE IF NOT EXISTS manual_goals (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      record_json TEXT NOT NULL,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS memory_edges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_type TEXT NOT NULL,
      from_id TEXT NOT NULL,
      edge TEXT NOT NULL,
      to_type TEXT NOT NULL,
      to_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(from_type, from_id, edge, to_type, to_id)
    );
    CREATE INDEX IF NOT EXISTS idx_memory_edges_from ON memory_edges(from_type, from_id);
    CREATE INDEX IF NOT EXISTS idx_memory_edges_to ON memory_edges(to_type, to_id);
    CREATE TABLE IF NOT EXISTS memory_events (
      namespace TEXT NOT NULL,
      event_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value_digest TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (namespace, event_id)
    );
    CREATE TABLE IF NOT EXISTS memory_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      namespace TEXT NOT NULL,
      key TEXT NOT NULL,
      version INTEGER NOT NULL,
      previous_value TEXT,
      new_value TEXT NOT NULL,
      previous_metadata TEXT,
      new_metadata TEXT,
      event_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_memory_history_ns_key ON memory_history(namespace, key, version);
  `)
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        namespace,
        key,
        value,
        content='memories',
        content_rowid='id',
        tokenize='porter unicode61'
      );
      CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
        INSERT INTO memories_fts(rowid, namespace, key, value)
        VALUES (new.id, new.namespace, new.key, new.value);
      END;
      CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, namespace, key, value)
        VALUES ('delete', old.id, old.namespace, old.key, old.value);
      END;
      CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, namespace, key, value)
        VALUES ('delete', old.id, old.namespace, old.key, old.value);
        INSERT INTO memories_fts(rowid, namespace, key, value)
        VALUES (new.id, new.namespace, new.key, new.value);
      END;
    `)
  } catch {
    /* FTS5 optional fallback (e.g. Python-shaped 4-column FTS already present) */
  }
}

const dbCache = new Map()

/** Open (and cache) the unified store for a workspace directory. */
export function openUnifiedMemoryStore(workspaceDir) {
  const memoryDir = join(workspaceDir, '.pantheon', 'memory')
  mkdirSync(memoryDir, { recursive: true })
  const dbPath = confinedPath(memoryDir, 'memory.db')
  const cached = dbCache.get(dbPath)
  if (cached) return cached
  const db = new DatabaseSync(dbPath)
  ensureUnifiedSchema(db)
  dbCache.set(dbPath, db)
  return db
}

// ── Memories: optional event_id idempotency & update history (#586) ──────

/**
 * Store a durable memory entry atomically with optional `event_id` idempotency
 * (scoped to `namespace`) and a revision trail in `memory_history`.
 *
 * Existing schemas and rows are preserved untouched: when `event_id` is omitted,
 * behavior matches direct `INSERT ... ON CONFLICT DO UPDATE` while still
 * recording prior values in `memory_history`.
 */
export function storeMemoryEntry(db, input) {
  const namespace = String(input.namespace).trim()
  const key = String(input.key).trim()
  const value = String(input.value)
  const metadata = typeof input.metadata === 'string' ? input.metadata : null
  const expiresAt = typeof input.expires_at === 'string' ? input.expires_at : null
  const eventId =
    typeof input.event_id === 'string' && input.event_id.trim().length > 0
      ? input.event_id.trim()
      : null
  const nowIso = typeof input.nowIso === 'string' ? input.nowIso : new Date().toISOString()

  db.exec('BEGIN IMMEDIATE')
  try {
    if (eventId !== null) {
      const seen = db
        .prepare('SELECT key, value_digest FROM memory_events WHERE namespace = ? AND event_id = ?')
        .get(namespace, eventId)
      if (seen) {
        const existingKey = String(seen.key)
        if (existingKey !== key) {
          db.exec('COMMIT')
          return {
            ok: false,
            status: 'conflict',
            code: 'event_id_collision',
            replayed: false,
            namespace,
            key,
            existing_key: existingKey,
            version: null,
            event_id: eventId,
          }
        }
        db.exec('COMMIT')
        return {
          ok: true,
          status: 'replayed',
          replayed: true,
          namespace,
          key,
          version: null,
          event_id: eventId,
        }
      }
    }

    const existing = db
      .prepare('SELECT value, metadata FROM memories WHERE namespace = ? AND key = ?')
      .get(namespace, key)

    const maxRow = db
      .prepare('SELECT MAX(version) AS max_ver FROM memory_history WHERE namespace = ? AND key = ?')
      .get(namespace, key)
    const nextVersion = (typeof maxRow?.max_ver === 'number' ? maxRow.max_ver : 0) + 1

    db.prepare(
      `INSERT INTO memories (namespace, key, value, metadata, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(namespace, key) DO UPDATE SET
         value = excluded.value,
         metadata = excluded.metadata,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at`,
    ).run(namespace, key, value, metadata, nowIso, expiresAt)

    db.prepare(
      `INSERT INTO memory_history
         (namespace, key, version, previous_value, new_value, previous_metadata, new_metadata, event_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      namespace,
      key,
      nextVersion,
      existing ? String(existing.value) : null,
      value,
      existing && existing.metadata !== null && existing.metadata !== undefined
        ? String(existing.metadata)
        : null,
      metadata,
      eventId,
      nowIso,
    )

    if (eventId !== null) {
      const digest = createHash('sha256').update(value, 'utf8').digest('hex')
      db.prepare(
        `INSERT INTO memory_events (namespace, event_id, key, value_digest, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(namespace, eventId, key, digest, nowIso)
    }

    db.exec('COMMIT')
    return {
      ok: true,
      status: 'stored',
      replayed: false,
      namespace,
      key,
      version: nextVersion,
      event_id: eventId,
    }
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* ignore rollback error after failed transaction */
    }
    throw error
  }
}

/**
 * Delete a memory entry and purge its historical values/metadata in the same
 * transaction so `memory_forget` leaves no readable content behind in
 * `memory_history` while keeping `memory_events` intact for replay dedup.
 */
export function forgetMemoryEntry(db, { namespace, key }) {
  const ns = String(namespace).trim()
  const k = String(key).trim()
  db.exec('BEGIN IMMEDIATE')
  try {
    const info = db.prepare('DELETE FROM memories WHERE namespace = ? AND key = ?').run(ns, k)
    const historyInfo = db
      .prepare('DELETE FROM memory_history WHERE namespace = ? AND key = ?')
      .run(ns, k)
    db.exec('COMMIT')
    return {
      ok: true,
      deleted: info.changes > 0,
      history_deleted: historyInfo.changes,
      namespace: ns,
      key: k,
    }
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* ignore rollback error after failed transaction */
    }
    throw error
  }
}

/**
 * Retrieve ordered revision history for a single `(namespace, key)` entry.
 * Scoped strictly to `namespace` so projects never leak history across tenants.
 */
export function getMemoryHistory(db, { namespace, key, limit = 50 }) {
  const safeLimit =
    typeof limit === 'number' && Number.isFinite(limit) && limit > 0
      ? Math.min(Math.floor(limit), 500)
      : 50
  const rows = db
    .prepare(
      `SELECT id, namespace, key, version, previous_value, new_value,
              previous_metadata, new_metadata, event_id, created_at
       FROM memory_history
       WHERE namespace = ? AND key = ?
       ORDER BY version ASC
       LIMIT ?`,
    )
    .all(String(namespace).trim(), String(key).trim(), safeLimit)
  return rows.map((row) => ({
    id: Number(row.id),
    namespace: String(row.namespace),
    key: String(row.key),
    version: Number(row.version),
    previous_value: row.previous_value === null ? null : String(row.previous_value),
    new_value: String(row.new_value),
    previous_metadata: row.previous_metadata === null ? null : String(row.previous_metadata),
    new_metadata: row.new_metadata === null ? null : String(row.new_metadata),
    event_id: row.event_id === null ? null : String(row.event_id),
    created_at: String(row.created_at),
  }))
}

// ── Context checkpoints ──────────────────────────────────────────────────

function contextColumns(record) {
  const content =
    typeof record.content === 'string' ? record.content : JSON.stringify(record.content ?? '')
  return {
    namespace: String(record.namespace ?? 'checkpoints'),
    sessionId: String(record.session_id ?? ''),
    content,
    recordJson: JSON.stringify(record),
    createdAt: typeof record.created_at === 'string' ? record.created_at : null,
    updatedAt: typeof record.updated_at === 'string' ? record.updated_at : null,
  }
}

export function saveContextCheckpoint(db, record) {
  const c = contextColumns(record)
  db.prepare(
    `INSERT INTO context_checkpoints (namespace, session_id, content, record_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(namespace, session_id) DO UPDATE SET
       content = excluded.content,
       record_json = excluded.record_json,
       created_at = COALESCE(context_checkpoints.created_at, excluded.created_at),
       updated_at = excluded.updated_at`,
  ).run(c.namespace, c.sessionId, c.content, c.recordJson, c.createdAt, c.updatedAt)
}

export function getContextCheckpoint(db, namespace, sessionId) {
  const row = db
    .prepare('SELECT record_json FROM context_checkpoints WHERE namespace = ? AND session_id = ?')
    .get(namespace, sessionId)
  if (!row) return null
  try {
    return JSON.parse(String(row.record_json))
  } catch {
    return null
  }
}

/** MCP `persistence_*` payloads share the checkpoints table (payload verbatim). */
export function savePersistenceRecord(db, namespace, key, payload) {
  const payloadJson = JSON.stringify(payload)
  db.prepare(
    `INSERT INTO context_checkpoints (namespace, session_id, content, record_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, NULL)
     ON CONFLICT(namespace, session_id) DO UPDATE SET
       content = excluded.content,
       record_json = excluded.record_json`,
  ).run(namespace, key, payloadJson, payloadJson)
}

export function getPersistenceRecord(db, namespace, key) {
  const row = db
    .prepare('SELECT record_json FROM context_checkpoints WHERE namespace = ? AND session_id = ?')
    .get(namespace, key)
  if (!row) return null
  try {
    return JSON.parse(String(row.record_json))
  } catch {
    return null
  }
}

export function listPersistenceKeys(db, namespace) {
  const rows = db
    .prepare('SELECT session_id FROM context_checkpoints WHERE namespace = ? ORDER BY session_id')
    .all(namespace)
  return rows.map((r) => String(r.session_id))
}

// ── Manual goals (`goal_*` surface; NOT GoalStore) ───────────────────────

export function saveManualGoal(db, goal) {
  db.prepare(
    `INSERT INTO manual_goals (id, title, status, record_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       status = excluded.status,
       record_json = excluded.record_json,
       created_at = COALESCE(manual_goals.created_at, excluded.created_at),
       updated_at = excluded.updated_at`,
  ).run(
    String(goal.id),
    typeof goal.title === 'string' ? goal.title : '',
    typeof goal.status === 'string' ? goal.status : 'active',
    JSON.stringify(goal),
    typeof goal.created_at === 'string' ? goal.created_at : null,
    typeof goal.updated_at === 'string' ? goal.updated_at : null,
  )
}

export function getManualGoal(db, id) {
  const row = db.prepare('SELECT record_json FROM manual_goals WHERE id = ?').get(id)
  if (!row) return null
  try {
    return JSON.parse(String(row.record_json))
  } catch {
    return null
  }
}

/** Latest manual goal by id — same ordering the legacy filename sort produced. */
export function getLatestManualGoal(db) {
  const row = db.prepare('SELECT record_json FROM manual_goals ORDER BY id DESC LIMIT 1').get()
  if (!row) return null
  try {
    return JSON.parse(String(row.record_json))
  } catch {
    return null
  }
}

// ── Typed graph edges ────────────────────────────────────────────────────

export function addMemoryEdge(db, { fromType, fromId, edge, toType, toId }) {
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO memory_edges (from_type, from_id, edge, to_type, to_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(fromType, fromId, edge, toType, toId, new Date().toISOString())
  return { created: info.changes > 0 }
}

export function clampEdgeDepth(maxDepth) {
  const n =
    typeof maxDepth === 'number' && Number.isFinite(maxDepth)
      ? Math.floor(maxDepth)
      : DEFAULT_EDGE_DEPTH
  return Math.min(Math.max(n, 1), MAX_EDGE_DEPTH)
}

/**
 * Bounded multi-hop traversal from a `(fromType, fromId)` node following
 * outgoing edges. Depth is clamped to [1, MAX_EDGE_DEPTH]; cycles terminate
 * because the recursive CTE is depth-bounded.
 */
export function traverseMemoryEdges(db, { fromType, fromId, maxDepth }) {
  const depth = clampEdgeDepth(maxDepth)
  const rows = db
    .prepare(
      `WITH RECURSIVE walk(from_type, from_id, edge, to_type, to_id, depth) AS (
         SELECT from_type, from_id, edge, to_type, to_id, 1
           FROM memory_edges
          WHERE from_type = ? AND from_id = ?
         UNION ALL
         SELECT e.from_type, e.from_id, e.edge, e.to_type, e.to_id, w.depth + 1
           FROM memory_edges e
           JOIN walk w ON e.from_type = w.to_type AND e.from_id = w.to_id
          WHERE w.depth < ?
       )
       SELECT from_type, from_id, edge, to_type, to_id, depth FROM walk ORDER BY depth LIMIT 1001`,
    )
    .all(fromType, fromId, depth)

  const nodes = [{ type: fromType, id: fromId, depth: 0 }]
  const seenNodes = new Set([`${fromType}\u0000${fromId}`])
  const edges = []
  const seenEdges = new Set()
  for (const row of rows) {
    const edgeKey = `${row.from_type}\u0000${row.from_id}\u0000${row.edge}\u0000${row.to_type}\u0000${row.to_id}`
    if (!seenEdges.has(edgeKey)) {
      seenEdges.add(edgeKey)
      edges.push({
        from_type: row.from_type,
        from_id: row.from_id,
        edge: row.edge,
        to_type: row.to_type,
        to_id: row.to_id,
        depth: Number(row.depth),
      })
    }
    const nodeKey = `${row.to_type}\u0000${row.to_id}`
    if (!seenNodes.has(nodeKey) && nodes.length < 1000) {
      seenNodes.add(nodeKey)
      nodes.push({ type: row.to_type, id: row.to_id, depth: Number(row.depth) })
    }
  }
  return { nodes, edges, max_depth: depth }
}

// ── Legacy file mirrors / fallbacks ──────────────────────────────────────

function persistenceBase(workspaceDir) {
  return join(workspaceDir, '.pantheon', 'persistence')
}

function goalsBase(workspaceDir) {
  return join(workspaceDir, '.pantheon', 'goals')
}

export function readContextFile(workspaceDir, namespace, sessionId) {
  if (!isSafeSegment(namespace) || !isSafeSegment(sessionId)) return null
  const base = persistenceBase(workspaceDir)
  const filePath = join(base, namespace, `${sessionId}.json`)
  if (!existsSync(filePath)) return null
  try {
    return JSON.parse(readFileSync(confinedPath(base, namespace, `${sessionId}.json`), 'utf8'))
  } catch {
    return null
  }
}

export function writeContextFile(workspaceDir, record) {
  const ns = String(record.namespace ?? 'checkpoints')
  const sessionId = String(record.session_id ?? '')
  if (!isSafeSegment(ns) || !isSafeSegment(sessionId)) return false
  const base = persistenceBase(workspaceDir)
  const dir = confinedPath(base, ns)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${sessionId}.json`), JSON.stringify(record, null, 2), 'utf8')
  return true
}

export function writePersistenceFile(workspaceDir, namespace, key, payload) {
  if (!isSafeSegment(namespace) || !isSafeSegment(key)) return false
  const base = persistenceBase(workspaceDir)
  const dir = confinedPath(base, namespace)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${key}.json`), JSON.stringify(payload, null, 2), 'utf8')
  return true
}

export function readPersistenceFile(workspaceDir, namespace, key) {
  if (!isSafeSegment(namespace) || !isSafeSegment(key)) return null
  const filePath = join(persistenceBase(workspaceDir), namespace, `${key}.json`)
  if (!existsSync(filePath)) return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

/** Read a manual-goal file; GoalStore-shaped documents are never returned. */
export function readGoalFile(workspaceDir, id) {
  if (!isSafeSegment(id)) return null
  const filePath = join(goalsBase(workspaceDir), `${id}.json`)
  if (!existsSync(filePath)) return null
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    return isGoalStoreRecord(parsed) ? null : parsed
  } catch {
    return null
  }
}

/**
 * Mirror a manual goal to its legacy file. Returns false (and writes nothing)
 * when the existing file is a GoalStore record — the DB row still stands.
 */
export function writeGoalFile(workspaceDir, goal) {
  const id = String(goal.id ?? '')
  if (!isSafeSegment(id)) return false
  const dir = goalsBase(workspaceDir)
  mkdirSync(dir, { recursive: true })
  const filePath = join(dir, `${id}.json`)
  if (existsSync(filePath)) {
    try {
      if (isGoalStoreRecord(JSON.parse(readFileSync(filePath, 'utf8')))) return false
    } catch {
      /* unparseable existing file: fall through to overwrite, as before */
    }
  }
  writeFileSync(filePath, JSON.stringify(goal, null, 2), 'utf8')
  return true
}

/** Latest manual goal from files (filename order), skipping GoalStore files. */
export function readLatestGoalFile(workspaceDir) {
  const dir = goalsBase(workspaceDir)
  if (!existsSync(dir)) return null
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
  for (let i = files.length - 1; i >= 0; i--) {
    const file = files[i]
    if (!file) continue
    try {
      const parsed = JSON.parse(readFileSync(join(dir, file), 'utf8'))
      if (!isGoalStoreRecord(parsed)) return parsed
    } catch {
      /* keep scanning older files */
    }
  }
  return null
}

// ── File-backed migration (idempotent, no-loss) ─────────────────────────

function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * Import legacy file-backed checkpoints and manual goals into the unified
 * store. INSERT OR IGNORE: existing DB rows always win, source files are
 * never deleted or rewritten, and GoalStore-shaped goal files are skipped.
 * Safe to run any number of times; counts report NEWLY inserted rows.
 */
export function migrateFileBackedStores(workspaceDir) {
  const db = openUnifiedMemoryStore(workspaceDir)
  const report = { contextsMigrated: 0, goalsMigrated: 0, goalStoreSkipped: 0, invalidSkipped: 0 }

  const insertContext = db.prepare(
    `INSERT OR IGNORE INTO context_checkpoints (namespace, session_id, content, record_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
  const persistenceDir = persistenceBase(workspaceDir)
  if (existsSync(persistenceDir)) {
    for (const ns of readdirSync(persistenceDir)) {
      if (!isSafeSegment(ns)) continue
      const nsDir = join(persistenceDir, ns)
      let files
      try {
        files = readdirSync(nsDir)
      } catch {
        continue
      }
      for (const file of files) {
        if (!file.endsWith('.json')) continue
        const record = readJsonFile(join(nsDir, file))
        if (record === undefined || record === null || typeof record !== 'object') {
          report.invalidSkipped++
          continue
        }
        const sessionId =
          typeof record.session_id === 'string' && record.session_id.trim()
            ? record.session_id.trim()
            : file.slice(0, -'.json'.length)
        if (!isSafeSegment(sessionId)) {
          report.invalidSkipped++
          continue
        }
        const normalized = { ...record, namespace: ns, session_id: sessionId }
        const c = contextColumns(normalized)
        const info = insertContext.run(
          c.namespace,
          c.sessionId,
          c.content,
          c.recordJson,
          c.createdAt,
          c.updatedAt,
        )
        if (info.changes > 0) report.contextsMigrated++
      }
    }
  }

  const insertGoal = db.prepare(
    `INSERT OR IGNORE INTO manual_goals (id, title, status, record_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
  const goalsDir = goalsBase(workspaceDir)
  if (existsSync(goalsDir)) {
    for (const file of readdirSync(goalsDir)) {
      if (!file.endsWith('.json')) continue
      const record = readJsonFile(join(goalsDir, file))
      if (record === undefined || record === null || typeof record !== 'object') {
        report.invalidSkipped++
        continue
      }
      if (isGoalStoreRecord(record)) {
        report.goalStoreSkipped++
        continue
      }
      const id =
        typeof record.id === 'string' && record.id.trim()
          ? record.id.trim()
          : file.slice(0, -'.json'.length)
      if (!isSafeSegment(id)) {
        report.invalidSkipped++
        continue
      }
      const info = insertGoal.run(
        id,
        typeof record.title === 'string' ? record.title : '',
        typeof record.status === 'string' ? record.status : 'active',
        JSON.stringify(record),
        typeof record.created_at === 'string' ? record.created_at : null,
        typeof record.updated_at === 'string' ? record.updated_at : null,
      )
      if (info.changes > 0) report.goalsMigrated++
    }
  }

  return report
}
