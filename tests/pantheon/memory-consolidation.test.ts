/**
 * Memory consolidation (v2.8.0 PR3) — unified SQLite store tests.
 *
 * Covers: V2 signature parity for the memory/context/goal tools, idempotent
 * no-loss migration from legacy file-backed persistence/goals + a Python-shaped
 * memory.db, typed graph edges with bounded multi-hop traversal, cross-surface
 * (native <-> Node MCP bridge) parity on the same store, and GoalStore
 * non-collision (session-scoped `.pantheon/goals/<sessionID>.json` untouched).
 *
 * Run: npx tsx tests/pantheon/memory-consolidation.test.ts
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { GoalStore } from '../../src/pantheon/goal-store.ts'
import { migrateFileBackedStores } from '../../src/pantheon/memory-store.mjs'
import { createNativeMemoryAndPersistenceTools } from '../../src/pantheon/native-memory-tools.ts'
import type { V2ToolDef } from '../../src/pantheon/tools.ts'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const MCP_SERVER_SCRIPT = join(ROOT, 'src/mcp/pantheon-mcp-server.mjs')

async function callTool(
  tools: Map<string, V2ToolDef>,
  name: string,
  input: Record<string, unknown>,
  ctx: unknown,
): Promise<Record<string, unknown>> {
  const tool = tools.get(name)
  assert.ok(tool, `expected tool ${name} to be registered`)
  const res = await tool.execute(input, ctx)
  return JSON.parse(res.output) as Record<string, unknown>
}

function makeWorkspace(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-consolidation-'))
  const prevHome = process.env.HOME
  const prevXdg = process.env.XDG_CONFIG_HOME
  process.env.HOME = join(dir, 'home')
  process.env.XDG_CONFIG_HOME = join(dir, 'home', '.config')
  t.after(() => {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = prevXdg
    rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

function nativeTools(dir: string): Map<string, V2ToolDef> {
  return new Map(createNativeMemoryAndPersistenceTools(dir).map((tool) => [tool.name, tool]))
}

test('V2 parity: memory/context/goal tools keep canonical shapes on the unified store', async (t) => {
  const dir = makeWorkspace(t)
  const tools = nativeTools(dir)
  const ctx = { directory: dir, sessionID: 'ses_cons_1' }

  const stored = await callTool(
    tools,
    'memory_store',
    { namespace: 'arch', key: 'wal-rule', value: 'Unified store uses WAL with busy timeout' },
    ctx,
  )
  assert.equal(stored.ok, true)
  assert.equal(stored.status, 'stored')

  const searched = await callTool(tools, 'memory_search', { query: 'WAL busy timeout' }, ctx)
  assert.equal(searched.ok, true)
  assert.equal(searched.count, 1)

  const saved = await callTool(
    tools,
    'context_save',
    { session_id: 'ses_123', content: JSON.stringify({ phase: { current: 2 } }) },
    ctx,
  )
  assert.equal(saved.ok, true)
  assert.equal(saved.status, 'saved')

  const got = await callTool(tools, 'context_get', { session_id: 'ses_123' }, ctx)
  assert.equal(got.session_id, 'ses_123')
  assert.equal(got.namespace, 'checkpoints')
  assert.match(String(got.content), /"current":2|"current": 2/)

  const created = await callTool(
    tools,
    'goal_create',
    { id: 'goal-parity', title: 'Consolidate stores', criteria: ['No record loss'] },
    ctx,
  )
  assert.equal(created.ok, true)
  assert.equal((created.goal as Record<string, unknown>).status, 'active')

  const updated = await callTool(
    tools,
    'goal_update',
    { id: 'goal-parity', status: 'paused', notes: 'halfway' },
    ctx,
  )
  assert.equal(updated.ok, true)
  assert.equal((updated.goal as Record<string, unknown>).notes, 'halfway')

  const done = await callTool(tools, 'goal_done', { id: 'goal-parity', summary: 'shipped' }, ctx)
  assert.equal((done.goal as Record<string, unknown>).status, 'completed')

  const latest = await callTool(tools, 'goal_get', {}, ctx)
  assert.equal(latest.id, 'goal-parity')

  // Records live in the unified SQLite store, not only in JSON files.
  const dbPath = join(dir, '.pantheon', 'memory', 'memory.db')
  assert.ok(existsSync(dbPath), 'unified memory.db must exist')
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const ctxRow = db
      .prepare('SELECT session_id FROM context_checkpoints WHERE namespace = ? AND session_id = ?')
      .get('checkpoints', 'ses_123')
    assert.ok(ctxRow, 'context checkpoint must be stored in SQLite')
    const goalRow = db
      .prepare('SELECT id, status FROM manual_goals WHERE id = ?')
      .get('goal-parity')
    assert.ok(goalRow, 'manual goal must be stored in SQLite')
    assert.equal((goalRow as Record<string, unknown>).status, 'completed')
    const journal = db.prepare('PRAGMA journal_mode').get() as Record<string, unknown>
    assert.equal(String(journal.journal_mode), 'wal')
  } finally {
    db.close()
  }
})

test('migration: legacy files + Python-shaped memory.db migrate without loss, idempotently', async (t) => {
  const dir = makeWorkspace(t)

  // Legacy file-backed checkpoint, in the shape legacy-store-migration writes
  // (extra key/value/revision fields preserved verbatim).
  const persistenceDir = join(dir, '.pantheon', 'persistence', 'checkpoints')
  mkdirSync(persistenceDir, { recursive: true })
  writeFileSync(
    join(persistenceDir, 'ses_legacy.json'),
    JSON.stringify(
      {
        session_id: 'ses_legacy',
        key: 'ses_legacy',
        namespace: 'checkpoints',
        content: '{"phase":"legacy"}',
        value: '{"phase":"legacy"}',
        revision: 3,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-02T00:00:00.000Z',
      },
      null,
      2,
    ),
  )

  // Legacy goal_* file shape.
  const goalsDir = join(dir, '.pantheon', 'goals')
  mkdirSync(goalsDir, { recursive: true })
  writeFileSync(
    join(goalsDir, 'goal-legacy.json'),
    JSON.stringify(
      {
        id: 'goal-legacy',
        title: 'Legacy goal',
        criteria: ['old'],
        status: 'active',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
      null,
      2,
    ),
  )

  // Python-shaped memory.db (memory_mcp.py schema: updated_at column, metadata
  // in FTS, UNIQUE via index rather than table constraint).
  const memoryDir = join(dir, '.pantheon', 'memory')
  mkdirSync(memoryDir, { recursive: true })
  const pyDb = new DatabaseSync(join(memoryDir, 'memory.db'))
  pyDb.exec(`
    CREATE TABLE memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      namespace TEXT NOT NULL DEFAULT 'default',
      key TEXT,
      value TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT
    );
    CREATE UNIQUE INDEX idx_memories_ns_key ON memories(namespace, key);
  `)
  pyDb
    .prepare('INSERT INTO memories (namespace, key, value, metadata) VALUES (?, ?, ?, ?)')
    .run('legacy', 'python-row', 'Python-era durable fact about consolidation', '{}')
  pyDb.close()

  const tools = nativeTools(dir)
  const ctx = { directory: dir, sessionID: 'ses_cons_2' }

  // First tool open triggers migration; explicit run must then be a no-op.
  const recalled = await callTool(
    tools,
    'memory_recall',
    { namespace: 'legacy', key: 'python-row' },
    ctx,
  )
  assert.equal(recalled.value, 'Python-era durable fact about consolidation')

  const searched = await callTool(
    tools,
    'memory_search',
    { query: 'durable fact consolidation', namespace: 'legacy' },
    ctx,
  )
  assert.equal(searched.count, 1)

  const checkpoint = await callTool(tools, 'context_get', { session_id: 'ses_legacy' }, ctx)
  assert.equal(checkpoint.session_id, 'ses_legacy')
  assert.equal(checkpoint.revision, 3)

  const goal = await callTool(tools, 'goal_get', { id: 'goal-legacy' }, ctx)
  assert.equal(goal.title, 'Legacy goal')

  const report = migrateFileBackedStores(dir)
  assert.equal(report.contextsMigrated, 0, 'second migration must not re-insert contexts')
  assert.equal(report.goalsMigrated, 0, 'second migration must not re-insert goals')

  // Source files are never deleted or rewritten by migration (rollback path).
  assert.ok(existsSync(join(persistenceDir, 'ses_legacy.json')))
  assert.ok(existsSync(join(goalsDir, 'goal-legacy.json')))
})

test('GoalStore non-collision: session goal files are neither migrated nor overwritten', async (t) => {
  const dir = makeWorkspace(t)
  const goalsDir = join(dir, '.pantheon', 'goals')
  mkdirSync(goalsDir, { recursive: true })

  const sessionGoal = {
    id: 'goal-loop-1',
    sessionID: 'ses_loop_1',
    objective: 'Finish the wave',
    status: 'in_progress',
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
    continuationCount: 2,
  }
  const sessionGoalPath = join(goalsDir, 'ses_loop_1.json')
  const originalBytes = JSON.stringify(sessionGoal, null, 2)
  writeFileSync(sessionGoalPath, originalBytes)

  const tools = nativeTools(dir)
  const ctx = { directory: dir, sessionID: 'ses_loop_1' }

  // goal_* must not surface the GoalStore record as a manual goal.
  const notFound = await callTool(tools, 'goal_get', { id: 'ses_loop_1' }, ctx)
  assert.equal(notFound.ok, false)
  assert.equal(notFound.error, 'not_found')

  // A manual goal whose id collides with the session filename must not
  // overwrite the GoalStore file (DB holds the record; mirror is guarded).
  const created = await callTool(
    tools,
    'goal_create',
    { id: 'ses_loop_1', title: 'Manual goal sharing a filename' },
    ctx,
  )
  assert.equal(created.ok, true)
  assert.equal(readFileSync(sessionGoalPath, 'utf8'), originalBytes)

  // GoalStore still reads its own goal, untouched.
  const store = new GoalStore({ dir: goalsDir })
  const loaded = await store.load('ses_loop_1')
  assert.equal(loaded?.objective, 'Finish the wave')
  assert.equal(loaded?.continuationCount, 2)

  const report = migrateFileBackedStores(dir)
  assert.ok(report.goalStoreSkipped >= 1, 'GoalStore-shaped files must be skipped by migration')
  assert.equal(readFileSync(sessionGoalPath, 'utf8'), originalBytes)
})

test('graph edges: typed links and bounded multi-hop traversal', async (t) => {
  const dir = makeWorkspace(t)
  const tools = nativeTools(dir)
  const ctx = { directory: dir, sessionID: 'ses_cons_3' }

  const link = (from_type: string, from_id: string, edge: string, to_type: string, to_id: string) =>
    callTool(tools, 'memory_link', { from_type, from_id, edge, to_type, to_id }, ctx)

  assert.equal(
    (await link('decision', 'd1', 'affects', 'file', 'src/pantheon/native-memory-tools.ts')).ok,
    true,
  )
  assert.equal((await link('bugfix', 'b1', 'caused_by', 'pattern', 'dual-write-drift')).ok, true)
  assert.equal((await link('step', 's1', 'superseded_by', 'step', 's2')).ok, true)
  assert.equal((await link('step', 's2', 'superseded_by', 'step', 's3')).ok, true)
  // A cycle must not hang traversal (depth bound guarantees termination).
  assert.equal((await link('step', 's3', 'superseded_by', 'step', 's1')).ok, true)
  // Idempotent re-link.
  const again = await link('step', 's1', 'superseded_by', 'step', 's2')
  assert.equal(again.ok, true)
  assert.equal(again.created, false)

  const shallow = await callTool(
    tools,
    'memory_traverse',
    { from_type: 'step', from_id: 's1', max_depth: 1 },
    ctx,
  )
  assert.equal(shallow.ok, true)
  const shallowIds = (shallow.nodes as Array<Record<string, unknown>>).map((n) => n.id)
  assert.ok(shallowIds.includes('s2'))
  assert.ok(!shallowIds.includes('s3'), 'depth 1 must not reach s3')

  const deep = await callTool(
    tools,
    'memory_traverse',
    { from_type: 'step', from_id: 's1', max_depth: 2 },
    ctx,
  )
  const deepIds = (deep.nodes as Array<Record<string, unknown>>).map((n) => n.id)
  assert.ok(deepIds.includes('s3'), 'depth 2 must reach s3')
  const deepEdges = deep.edges as Array<Record<string, unknown>>
  assert.ok(deepEdges.some((e) => e.edge === 'superseded_by' && e.to_id === 's3'))

  // Cross-type chain reaches a file node two hops from the decision.
  await link(
    'file',
    'src/pantheon/native-memory-tools.ts',
    'affects',
    'pattern',
    'dual-write-drift',
  )
  const fromDecision = await callTool(
    tools,
    'memory_traverse',
    { from_type: 'decision', from_id: 'd1', max_depth: 2 },
    ctx,
  )
  const reached = (fromDecision.nodes as Array<Record<string, unknown>>).map(
    (n) => `${n.type}:${n.id}`,
  )
  assert.ok(reached.includes('file:src/pantheon/native-memory-tools.ts'))
  assert.ok(reached.includes('pattern:dual-write-drift'))

  // Absurd depths are clamped, not honored literally.
  const clamped = await callTool(
    tools,
    'memory_traverse',
    { from_type: 'step', from_id: 's1', max_depth: 9999 },
    ctx,
  )
  assert.equal(clamped.ok, true)
  assert.equal(clamped.max_depth, 5)
})

test('cross-surface parity: Node MCP bridge and native tools share one store', async (t) => {
  const dir = makeWorkspace(t)
  const tools = nativeTools(dir)
  const ctx = { directory: dir, sessionID: 'ses_cons_4' }

  const rpc = (id: number, method: string, params: unknown) =>
    JSON.stringify({ jsonrpc: '2.0', id, method, params })
  const input = [
    rpc(1, 'initialize', {
      jsonrpc: '2.0',
      id: 0,
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'consolidation-test', version: '1' },
    }),
    rpc(2, 'notifications/initialized', {}),
    rpc(3, 'tools/call', {
      name: 'memory_store',
      arguments: {
        namespace: 'x-surface',
        key: 'bridge-row',
        value: 'Written through the MCP bridge',
      },
    }),
    rpc(4, 'tools/call', {
      name: 'goal_create',
      arguments: { id: 'goal-bridge', title: 'Bridge goal' },
    }),
    rpc(5, 'tools/call', {
      name: 'memory_link',
      arguments: {
        from_type: 'decision',
        from_id: 'd-bridge',
        edge: 'affects',
        to_type: 'goal',
        to_id: 'goal-bridge',
      },
    }),
  ].join('\n')

  const result = spawnSync(process.execPath, [MCP_SERVER_SCRIPT, '--server', 'all'], {
    cwd: dir,
    input,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, PANTHEON_PROJECT: dir },
  })
  assert.equal(result.status, 0, result.stderr)

  // Native tools read what the bridge wrote (same unified memory.db).
  const recalled = await callTool(
    tools,
    'memory_recall',
    { namespace: 'x-surface', key: 'bridge-row' },
    ctx,
  )
  assert.equal(recalled.value, 'Written through the MCP bridge')

  const goal = await callTool(tools, 'goal_get', { id: 'goal-bridge' }, ctx)
  assert.equal(goal.title, 'Bridge goal')

  const traversed = await callTool(
    tools,
    'memory_traverse',
    { from_type: 'decision', from_id: 'd-bridge', max_depth: 1 },
    ctx,
  )
  const ids = (traversed.nodes as Array<Record<string, unknown>>).map((n) => n.id)
  assert.ok(ids.includes('goal-bridge'), 'bridge-written edge must be visible natively')
})

test('legacy Python entrypoints marked DEPRECATED in docs (docs-only; removal is a follow-up)', async (t) => {
  const dir = makeWorkspace(t)
  assert.ok(dir)
  const memoryMd = readFileSync(join(ROOT, 'docs/MEMORY.md'), 'utf8')
  const mcpMd = readFileSync(join(ROOT, 'docs/MCP.md'), 'utf8')
  assert.match(memoryMd, /DEPRECATED/i)
  assert.match(mcpMd, /DEPRECATED/i)
  // The unified store is documented as one SQLite WAL store.
  assert.match(memoryMd, /memory\.db/)
  // Python sources are NOT deleted in this PR (removal is a follow-up).
  assert.ok(existsSync(join(ROOT, 'src/mcp/mcp_persistence.py')))
  assert.ok(existsSync(join(ROOT, 'src/mcp/memory_mcp.py')))
  // Sanity: MCP server script still parses (deprecation notes did not break it).
  const check = spawnSync(process.execPath, ['--check', MCP_SERVER_SCRIPT], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  assert.equal(check.status, 0, check.stderr)
  assert.ok(dirname(MCP_SERVER_SCRIPT).endsWith('src/mcp'))
})
