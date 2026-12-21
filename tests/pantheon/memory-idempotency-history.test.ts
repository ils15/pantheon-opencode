/**
 * Memory idempotency, update history & strict project isolation tests (Issue #586).
 *
 * Exercises two fictional projects (`alpha-ledger`, `beta-forge`) through both
 * `memory-store.mjs` (`storeMemoryEntry` / `getMemoryHistory`) and the native
 * `memory_store` / `memory_recall` / `memory_search` tools:
 * - Strict cross-project isolation (zero leakage across recall, search, history, event_id).
 * - Optional `event_id` replay deduplication (replaying never duplicates rows or history).
 * - Lightweight revision trail preserving prior values across updates.
 * - Restart recovery (close DB, reopen fresh handle from disk).
 * - Duplicate & injection measurement (0 duplicates, 0 cross-project leaks).
 * - Non-destructive schema upgrade on an existing DB without deleting rows.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import {
  ensureUnifiedSchema,
  getMemoryHistory,
  openUnifiedMemoryStore,
  storeMemoryEntry,
} from '../../src/pantheon/memory-store.mjs'
import { createNativeMemoryAndPersistenceTools } from '../../src/pantheon/native-memory-tools.ts'
import type { V2ToolDef } from '../../src/pantheon/tools.ts'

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

function makeTempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-mem-586-'))
  t.after(() => {
    rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

function nativeTools(dir: string): Map<string, V2ToolDef> {
  return new Map(createNativeMemoryAndPersistenceTools(dir).map((tool) => [tool.name, tool]))
}

test('#586: event_id replay is idempotent and never duplicates rows or history', (t) => {
  const dir = makeTempDir(t)
  const dbPath = join(dir, 'memory.db')
  const db = new DatabaseSync(dbPath)
  try {
    ensureUnifiedSchema(db)

    const first = storeMemoryEntry(db, {
      namespace: 'alpha-ledger',
      key: 'adr-001',
      value: 'Use double-entry immutable ledger rows',
      metadata: '{"author":"zeus"}',
      event_id: 'evt-alpha-001',
      nowIso: '2026-12-20T10:00:00.000Z',
    })
    assert.equal(first.status, 'stored')
    assert.equal(first.replayed, false)
    assert.equal(first.version, 1)

    // Replay the same event_id with the same or even mutated payload
    for (let i = 0; i < 5; i++) {
      const replay = storeMemoryEntry(db, {
        namespace: 'alpha-ledger',
        key: 'adr-001',
        value: `MUTATED REPLAY ${i} — must be ignored`,
        event_id: 'evt-alpha-001',
        nowIso: '2026-12-20T10:05:00.000Z',
      })
      assert.equal(replay.status, 'replayed')
      assert.equal(replay.replayed, true)
      assert.equal(replay.version, null)
    }

    const rowCount = db
      .prepare('SELECT COUNT(*) AS c FROM memories WHERE namespace = ? AND key = ?')
      .get('alpha-ledger', 'adr-001') as { c: number }
    assert.equal(Number(rowCount.c), 1)

    const current = db
      .prepare('SELECT value FROM memories WHERE namespace = ? AND key = ?')
      .get('alpha-ledger', 'adr-001') as { value: string }
    assert.equal(current.value, 'Use double-entry immutable ledger rows')

    const history = getMemoryHistory(db, { namespace: 'alpha-ledger', key: 'adr-001' })
    assert.equal(history.length, 1, 'replayed events must not create duplicate history entries')
    assert.equal(history[0]?.previous_value, null)
    assert.equal(history[0]?.new_value, 'Use double-entry immutable ledger rows')
    assert.equal(history[0]?.event_id, 'evt-alpha-001')
  } finally {
    db.close()
  }
})

test('#586: update history preserves prior values across multiple revisions', (t) => {
  const dir = makeTempDir(t)
  const db = new DatabaseSync(join(dir, 'memory.db'))
  try {
    ensureUnifiedSchema(db)

    const v1 = storeMemoryEntry(db, {
      namespace: 'beta-forge',
      key: 'retry-policy',
      value: 'max_retries=2',
      metadata: '{"rev":1}',
      event_id: 'evt-beta-1',
      nowIso: '2026-12-20T11:00:00.000Z',
    })
    const v2 = storeMemoryEntry(db, {
      namespace: 'beta-forge',
      key: 'retry-policy',
      value: 'max_retries=3;backoff=exponential',
      metadata: '{"rev":2}',
      event_id: 'evt-beta-2',
      nowIso: '2026-12-20T11:10:00.000Z',
    })
    // Update without event_id still records history
    const v3 = storeMemoryEntry(db, {
      namespace: 'beta-forge',
      key: 'retry-policy',
      value: 'max_retries=3;backoff=exponential;cap=30s',
      metadata: '{"rev":3}',
      nowIso: '2026-12-20T11:20:00.000Z',
    })

    assert.equal(v1.version, 1)
    assert.equal(v2.version, 2)
    assert.equal(v3.version, 3)

    const history = getMemoryHistory(db, { namespace: 'beta-forge', key: 'retry-policy' })
    assert.equal(history.length, 3)
    assert.equal(history[0]?.previous_value, null)
    assert.equal(history[0]?.new_value, 'max_retries=2')
    assert.equal(history[1]?.previous_value, 'max_retries=2')
    assert.equal(history[1]?.new_value, 'max_retries=3;backoff=exponential')
    assert.equal(history[1]?.previous_metadata, '{"rev":1}')
    assert.equal(history[1]?.new_metadata, '{"rev":2}')
    assert.equal(history[2]?.previous_value, 'max_retries=3;backoff=exponential')
    assert.equal(history[2]?.new_value, 'max_retries=3;backoff=exponential;cap=30s')
    assert.equal(history[2]?.event_id, null)
  } finally {
    db.close()
  }
})

test('#586: strict isolation between alpha-ledger and beta-forge (zero leakage + restart recovery)', async (t) => {
  const dir = makeTempDir(t)
  const tools = nativeTools(dir)
  const ctx = { directory: dir, sessionID: 'ses_iso_586' }

  // Same key and same event_id in two distinct fictional projects must be isolated
  const a1 = await callTool(
    tools,
    'memory_store',
    {
      namespace: 'alpha-ledger',
      key: 'shared-key',
      value: 'ALPHA_SECRET_SETTLEMENT_TOKEN_987',
      event_id: 'evt-shared-001',
    },
    ctx,
  )
  const b1 = await callTool(
    tools,
    'memory_store',
    {
      namespace: 'beta-forge',
      key: 'shared-key',
      value: 'BETA_FOUNDRY_CONFIG_123',
      event_id: 'evt-shared-001',
    },
    ctx,
  )
  assert.equal(a1.status, 'stored')
  assert.equal(
    b1.status,
    'stored',
    'event_id must be scoped per namespace, never blocking another project',
  )

  // Replaying alpha event_id must NOT affect beta
  const aReplay = await callTool(
    tools,
    'memory_store',
    {
      namespace: 'alpha-ledger',
      key: 'shared-key',
      value: 'ALPHA_OVERWRITE_ATTEMPT',
      event_id: 'evt-shared-001',
    },
    ctx,
  )
  assert.equal(aReplay.status, 'replayed')
  assert.equal(aReplay.replayed, true)

  // P1 regression: reusing event_id for a different key in same namespace returns conflict
  const keyCollision = await callTool(
    tools,
    'memory_store',
    {
      namespace: 'alpha-ledger',
      key: 'other-key',
      value: 'COLLISION_VALUE',
      event_id: 'evt-shared-001',
    },
    ctx,
  )
  assert.equal(keyCollision.ok, false)
  assert.equal(keyCollision.status, 'conflict')
  assert.equal(keyCollision.code, 'event_id_collision')
  assert.equal(keyCollision.existing_key, 'shared-key')

  const otherRecall = await callTool(
    tools,
    'memory_recall',
    { namespace: 'alpha-ledger', key: 'other-key' },
    ctx,
  )
  assert.equal(otherRecall.ok, false)
  assert.equal(otherRecall.value, undefined)

  // Scoped recall & search return only the owning project's data
  const alphaRecall = await callTool(
    tools,
    'memory_recall',
    { namespace: 'alpha-ledger', key: 'shared-key' },
    ctx,
  )
  const betaRecall = await callTool(
    tools,
    'memory_recall',
    { namespace: 'beta-forge', key: 'shared-key' },
    ctx,
  )
  assert.equal(alphaRecall.value, 'ALPHA_SECRET_SETTLEMENT_TOKEN_987')
  assert.equal(betaRecall.value, 'BETA_FOUNDRY_CONFIG_123')

  const betaSearchForAlpha = await callTool(
    tools,
    'memory_search',
    { namespace: 'beta-forge', query: 'ALPHA_SECRET_SETTLEMENT_TOKEN_987', federated: false },
    ctx,
  )
  assert.equal(
    betaSearchForAlpha.count,
    0,
    'search in beta-forge must never leak alpha-ledger rows',
  )

  const alphaSearchForBeta = await callTool(
    tools,
    'memory_search',
    { namespace: 'alpha-ledger', query: 'BETA_FOUNDRY_CONFIG_123', federated: false },
    ctx,
  )
  assert.equal(
    alphaSearchForBeta.count,
    0,
    'search in alpha-ledger must never leak beta-forge rows',
  )

  // Restart recovery: open a brand-new SQLite handle from disk
  const dbPath = join(dir, '.pantheon', 'memory', 'memory.db')
  const reopened = new DatabaseSync(dbPath)
  try {
    ensureUnifiedSchema(reopened)
    const alphaHist = getMemoryHistory(reopened, { namespace: 'alpha-ledger', key: 'shared-key' })
    const betaHist = getMemoryHistory(reopened, { namespace: 'beta-forge', key: 'shared-key' })
    assert.equal(alphaHist.length, 1)
    assert.equal(betaHist.length, 1)
    assert.equal(alphaHist[0]?.new_value, 'ALPHA_SECRET_SETTLEMENT_TOKEN_987')
    assert.equal(betaHist[0]?.new_value, 'BETA_FOUNDRY_CONFIG_123')

    // Replaying after restart still deduplicates
    const postRestartReplay = storeMemoryEntry(reopened, {
      namespace: 'alpha-ledger',
      key: 'shared-key',
      value: 'POST_RESTART_DUPLICATE',
      event_id: 'evt-shared-001',
    })
    assert.equal(postRestartReplay.status, 'replayed')
    assert.equal(postRestartReplay.replayed, true)
  } finally {
    reopened.close()
  }
})

test('#586: duplicate & SQL/FTS injection measurement yields 0 duplicates and 0 leaks', (t) => {
  const dir = makeTempDir(t)
  const db = new DatabaseSync(join(dir, 'memory.db'))
  try {
    // Seed an existing legacy DB shape first to prove non-destructive upgrade
    db.exec(`
      CREATE TABLE memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        namespace TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        metadata TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT,
        UNIQUE(namespace, key)
      );
    `)
    db.prepare(
      'INSERT INTO memories (namespace, key, value, metadata, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(
      'alpha-ledger',
      'legacy-keep',
      'must survive schema upgrade',
      null,
      '2026-01-01T00:00:00Z',
    )

    ensureUnifiedSchema(db)

    const legacy = db
      .prepare('SELECT value FROM memories WHERE namespace = ? AND key = ?')
      .get('alpha-ledger', 'legacy-keep') as { value: string } | undefined
    assert.equal(legacy?.value, 'must survive schema upgrade')

    const totalEvents = 25
    const replaysPerEvent = 3
    let storedCount = 0
    let replayedCount = 0

    for (let i = 0; i < totalEvents; i++) {
      const eventId = `evt-batch-${i}`
      const first = storeMemoryEntry(db, {
        namespace: 'alpha-ledger',
        key: `decision-${i}`,
        value: `Decision #${i}`,
        event_id: eventId,
      })
      if (first.status === 'stored') storedCount++
      for (let r = 0; r < replaysPerEvent; r++) {
        const dup = storeMemoryEntry(db, {
          namespace: 'alpha-ledger',
          key: `decision-${i}`,
          value: `Decision #${i} duplicate ${r}`,
          event_id: eventId,
        })
        if (dup.status === 'replayed') replayedCount++
      }
    }

    assert.equal(storedCount, totalEvents)
    assert.equal(replayedCount, totalEvents * replaysPerEvent)

    const decisionRows = db
      .prepare(
        "SELECT COUNT(*) AS c FROM memories WHERE namespace = 'alpha-ledger' AND key LIKE 'decision-%'",
      )
      .get() as { c: number }
    const historyRows = db
      .prepare(
        "SELECT COUNT(*) AS c FROM memory_history WHERE namespace = 'alpha-ledger' AND key LIKE 'decision-%'",
      )
      .get() as { c: number }
    assert.equal(Number(decisionRows.c), totalEvents, 'duplicate count must be 0')
    assert.equal(Number(historyRows.c), totalEvents, 'duplicate history count must be 0')

    // Injection-shaped value/event_id/namespace must be stored strictly as bound data
    const injectionPayload = "x' OR '1'='1'; DROP TABLE memories; --"
    const injResult = storeMemoryEntry(db, {
      namespace: 'beta-forge',
      key: 'inj-test',
      value: injectionPayload,
      event_id: "evt' OR 1=1 --",
    })
    assert.equal(injResult.status, 'stored')

    const injHist = getMemoryHistory(db, { namespace: 'beta-forge', key: 'inj-test' })
    assert.equal(injHist.length, 1)
    assert.equal(injHist[0]?.new_value, injectionPayload)

    // Verify alpha-ledger table and rows remain intact
    const alphaStillIntact = db
      .prepare("SELECT COUNT(*) AS c FROM memories WHERE namespace = 'alpha-ledger'")
      .get() as { c: number }
    assert.equal(Number(alphaStillIntact.c), totalEvents + 1)
  } finally {
    db.close()
  }
})

test('#586 P1 regression: memory_forget purges history values while preserving replay dedup and sibling keys', async (t) => {
  const dir = makeTempDir(t)
  const tools = nativeTools(dir)
  const ctx = { directory: dir, sessionID: 'ses_forget_586' }

  await callTool(
    tools,
    'memory_store',
    { namespace: 'demo', key: 'secret-key', value: 'old-value', event_id: 'evt-secret-1' },
    ctx,
  )
  await callTool(
    tools,
    'memory_store',
    { namespace: 'demo', key: 'secret-key', value: 'new-value', event_id: 'evt-secret-2' },
    ctx,
  )
  await callTool(
    tools,
    'memory_store',
    { namespace: 'demo', key: 'sibling-key', value: 'keep-me', event_id: 'evt-sibling-1' },
    ctx,
  )

  const forgotten = await callTool(
    tools,
    'memory_forget',
    { namespace: 'demo', key: 'secret-key' },
    ctx,
  )
  assert.equal(forgotten.ok, true)
  assert.equal(forgotten.deleted, true)
  assert.equal(forgotten.history_deleted, 2)

  // Reopen DB to verify persistence across restart
  const db = openUnifiedMemoryStore(dir)
  try {
    assert.deepEqual(getMemoryHistory(db, { namespace: 'demo', key: 'secret-key' }), [])
    const siblingHistory = getMemoryHistory(db, { namespace: 'demo', key: 'sibling-key' })
    assert.equal(siblingHistory.length, 1)
    assert.equal(siblingHistory[0]?.new_value, 'keep-me')

    // Replaying forgotten key's event_id still dedups without recreating content
    const replay = storeMemoryEntry(db, {
      namespace: 'demo',
      key: 'secret-key',
      value: 'old-value',
      event_id: 'evt-secret-1',
    })
    assert.equal(replay.status, 'replayed')
    assert.deepEqual(getMemoryHistory(db, { namespace: 'demo', key: 'secret-key' }), [])
  } finally {
    db.close()
  }
})
