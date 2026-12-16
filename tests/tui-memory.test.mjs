import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import {
  buildMemorySectionLines,
  buildPlaybooksSectionLines,
} from '../src/plugins/tui/src/artifacts-state.ts'
import {
  readMemoryStats,
  sanitizeFtsQuery,
  searchMemories,
  traverseMemory1Hop,
} from '../src/plugins/tui/src/memory-state.ts'
import { listPlaybooks } from '../src/plugins/tui/src/playbooks-state.ts'

function tmpWorkspace(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

function memoryDbPath(dir) {
  return join(dir, '.pantheon', 'memory', 'memory.db')
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/** Seed a unified-store-shaped DB (subset of memory-store.mjs DDL + triggers). */
function seedMemoryDb(dir, { withFts = true } = {}) {
  const dbPath = memoryDbPath(dir)
  mkdirSync(join(dir, '.pantheon', 'memory'), { recursive: true })
  const db = new DatabaseSync(dbPath)
  try {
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
      CREATE TABLE context_checkpoints (
        namespace TEXT NOT NULL,
        session_id TEXT NOT NULL,
        content TEXT NOT NULL,
        record_json TEXT NOT NULL,
        created_at TEXT,
        updated_at TEXT,
        PRIMARY KEY (namespace, session_id)
      );
      CREATE TABLE manual_goals (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        record_json TEXT NOT NULL,
        created_at TEXT,
        updated_at TEXT
      );
      CREATE TABLE memory_edges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        from_type TEXT NOT NULL,
        from_id TEXT NOT NULL,
        edge TEXT NOT NULL,
        to_type TEXT NOT NULL,
        to_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(from_type, from_id, edge, to_type, to_id)
      );
    `)
    if (withFts) {
      db.exec(`
        CREATE VIRTUAL TABLE memories_fts USING fts5(
          namespace, key, value,
          content='memories', content_rowid='id', tokenize='porter unicode61'
        );
        CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
          INSERT INTO memories_fts(rowid, namespace, key, value)
          VALUES (new.id, new.namespace, new.key, new.value);
        END;
      `)
    }
    const longValue = `oauth ${'verylongtoken '.repeat(12)}end`
    db.prepare('INSERT INTO memories (namespace, key, value, created_at) VALUES (?, ?, ?, ?)').run(
      'default',
      'auth-key',
      longValue,
      '2026-01-01T00:00:00.000Z',
    )
    db.prepare('INSERT INTO memories (namespace, key, value, created_at) VALUES (?, ?, ?, ?)').run(
      'default',
      'billing-key',
      'invoice retry policy for stripe webhooks',
      '2026-01-02T00:00:00.000Z',
    )
    db.prepare(
      `INSERT INTO context_checkpoints (namespace, session_id, content, record_json)
       VALUES ('default', 'ses_1', 'ctx', '{}')`,
    ).run()
    db.prepare(
      `INSERT INTO manual_goals (id, title, status, record_json)
       VALUES ('goal-1', 'Manual goal', 'active', '{}')`,
    ).run()
    const edge = db.prepare(
      `INSERT INTO memory_edges (from_type, from_id, edge, to_type, to_id, created_at)
       VALUES (?, ?, ?, ?, ?, '2026-01-01T00:00:00.000Z')`,
    )
    edge.run('memory', 'auth-key', 'affects', 'file', 'auth.ts')
    edge.run('decision', 'd1', 'caused_by', 'memory', 'auth-key')
    edge.run('memory', 'auth-key', 'related_to', 'memory', 'billing-key')
    for (let index = 0; index < 55; index += 1) {
      edge.run('hub', 'node', 'links', 'memory', `hub-${index}`)
    }
    return { dbPath, longValue }
  } finally {
    db.close()
  }
}

test('memory stats count every table; missing tables count 0 honestly', () => {
  const dir = tmpWorkspace('pantheon-memory-stats-')
  try {
    seedMemoryDb(dir)
    const stats = readMemoryStats(dir)
    assert.equal(stats.state, 'ok')
    assert.equal(stats.counts.memories, 2)
    assert.equal(stats.counts.contextCheckpoints, 1)
    assert.equal(stats.counts.manualGoals, 1)
    assert.equal(stats.counts.memoryEdges, 58)
    assert.equal(stats.ftsPresent, true)
    assert.equal(stats.total, 62)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  const partialDir = tmpWorkspace('pantheon-memory-partial-')
  try {
    const dbPath = memoryDbPath(partialDir)
    mkdirSync(join(partialDir, '.pantheon', 'memory'), { recursive: true })
    const db = new DatabaseSync(dbPath)
    db.exec(
      `CREATE TABLE memories (id INTEGER PRIMARY KEY, namespace TEXT, key TEXT, value TEXT, created_at TEXT);
       INSERT INTO memories VALUES (1, 'default', 'only-key', 'only value', '2026-01-01');`,
    )
    db.close()

    const stats = readMemoryStats(partialDir)
    assert.equal(stats.state, 'ok')
    assert.equal(stats.counts.memories, 1)
    assert.equal(stats.counts.contextCheckpoints, 0)
    assert.equal(stats.counts.manualGoals, 0)
    assert.equal(stats.counts.memoryEdges, 0)
    assert.equal(stats.ftsPresent, false)
  } finally {
    rmSync(partialDir, { recursive: true, force: true })
  }
})

test('missing memory DB is the empty state and readers never create the file', () => {
  const dir = tmpWorkspace('pantheon-memory-missing-')
  try {
    const stats = readMemoryStats(dir)
    assert.equal(stats.state, 'empty')
    assert.equal(stats.total, 0)

    const search = searchMemories(dir, 'oauth')
    assert.equal(search.state, 'empty')
    assert.deepEqual(search.hits, [])

    const walk = traverseMemory1Hop(dir, 'memory', 'auth-key')
    assert.equal(walk.state, 'empty')
    assert.equal(walk.depth, 1)

    assert.equal(
      existsSync(memoryDbPath(dir)),
      false,
      'read-only readers must not create memory.db',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('FTS search sanitizes hostile queries, clips excerpts, keeps full values, caps hits', () => {
  const dir = tmpWorkspace('pantheon-memory-search-')
  try {
    const { longValue } = seedMemoryDb(dir)

    assert.equal(sanitizeFtsQuery('"oauth" OR * (billing)'), '"oauth"* OR "OR"* OR "billing"*')

    const hitLoad = searchMemories(dir, 'oauth')
    assert.equal(hitLoad.state, 'ok')
    assert.equal(hitLoad.via, 'fts')
    assert.equal(hitLoad.hits.length, 1)
    const hit = hitLoad.hits[0]
    assert.equal(hit.key, 'auth-key')
    assert.equal(hit.value, longValue)
    assert.ok(hit.excerpt.endsWith('…'), 'excerpt clipped at 80 cells')
    assert.ok(hit.excerpt.length < 90)

    // Hostile syntax: quotes/operators/parens are tokenized away; the
    // table survives and the search simply runs as plain tokens. Tokens
    // with no hits give an honest empty; a legit token embedded in the
    // noise still matches (sanitization keeps words, drops syntax).
    const hostile = searchMemories(dir, '"; DROP TABLE memories; -- *')
    assert.equal(hostile.state, 'empty')
    assert.equal(readMemoryStats(dir).counts.memories, 2, 'hostile query cannot write')
    const hostileWithToken = searchMemories(dir, '"; DROP TABLE memories; -- "oauth" *')
    assert.equal(hostileWithToken.state, 'ok')
    assert.deepEqual(
      hostileWithToken.hits.map((entry) => entry.key),
      ['auth-key'],
    )
    assert.equal(readMemoryStats(dir).counts.memories, 2, 'hostile query cannot write')

    const both = searchMemories(dir, 'oauth billing')
    assert.equal(both.state, 'ok')
    assert.equal(both.hits.length, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('search falls back to LIKE when the FTS table is absent', () => {
  const dir = tmpWorkspace('pantheon-memory-like-')
  try {
    seedMemoryDb(dir, { withFts: false })
    const load = searchMemories(dir, 'stripe')
    assert.equal(load.state, 'ok')
    assert.equal(load.via, 'like')
    assert.deepEqual(
      load.hits.map((hit) => hit.key),
      ['billing-key'],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('traverse returns 1-hop neighbors in both directions, capped at 50', () => {
  const dir = tmpWorkspace('pantheon-memory-traverse-')
  try {
    seedMemoryDb(dir)
    const walk = traverseMemory1Hop(dir, 'memory', 'auth-key')
    assert.equal(walk.state, 'ok')
    assert.equal(walk.depth, 1)
    assert.equal(walk.neighbors.length, 3)
    const byNeighbor = new Map(
      walk.neighbors.map((n) => [`${n.direction}:${n.neighborType}:${n.neighborId}`, n]),
    )
    assert.equal(byNeighbor.get('out:file:auth.ts')?.edge, 'affects')
    assert.equal(byNeighbor.get('in:decision:d1')?.edge, 'caused_by')
    assert.equal(byNeighbor.get('out:memory:billing-key')?.edge, 'related_to')

    const hub = traverseMemory1Hop(dir, 'hub', 'node')
    assert.equal(hub.neighbors.length, 50)
    assert.equal(hub.overflowCount, 5)

    const none = traverseMemory1Hop(dir, 'memory', 'no-such-key')
    assert.equal(none.state, 'empty')
    assert.deepEqual(none.neighbors, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('memory readers are read-only: DB hash and mtime unchanged after stats/search/traverse', () => {
  const dir = tmpWorkspace('pantheon-memory-readonly-')
  try {
    const { dbPath } = seedMemoryDb(dir)
    const beforeHash = sha256(dbPath)
    const beforeMtime = statSync(dbPath).mtimeMs

    readMemoryStats(dir)
    searchMemories(dir, 'oauth billing')
    traverseMemory1Hop(dir, 'memory', 'auth-key')
    buildMemorySectionLines(dir, { query: 'oauth' })

    assert.equal(sha256(dbPath), beforeHash)
    assert.equal(statSync(dbPath).mtimeMs, beforeMtime)
    assert.equal(existsSync(`${dbPath}-wal`), false)
    assert.equal(existsSync(`${dbPath}-shm`), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('corrupt memory DB surfaces as corrupt state (never empty, never thrown)', () => {
  const dir = tmpWorkspace('pantheon-memory-corrupt-')
  try {
    const dbPath = memoryDbPath(dir)
    mkdirSync(join(dir, '.pantheon', 'memory'), { recursive: true })
    writeFileSync(dbPath, 'this is not a sqlite database at all')

    const stats = readMemoryStats(dir)
    assert.equal(stats.state, 'corrupt')
    assert.ok(stats.error && stats.error.length > 0)

    assert.equal(searchMemories(dir, 'oauth').state, 'corrupt')
    assert.equal(traverseMemory1Hop(dir, 'memory', 'auth-key').state, 'corrupt')

    const lines = buildMemorySectionLines(dir, { query: 'oauth' })
    assert.ok(
      lines.some((line) => line.includes('corrupt')),
      lines.join('\n'),
    )
    assert.equal(
      lines.some((line) => line.includes('No memory database yet')),
      false,
      'corrupt must never render as missing',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('memory section lines carry stats, hits, and labeled 1-hop neighbors (EN + PT)', () => {
  const dir = tmpWorkspace('pantheon-memory-section-')
  try {
    seedMemoryDb(dir)
    const lines = buildMemorySectionLines(dir, { query: 'oauth' })
    assert.ok(lines[0].includes('Memory (read-only)'))
    assert.ok(
      lines.some((line) => line.includes('memories 2')),
      lines.join('\n'),
    )
    assert.ok(
      lines.some((line) => line.includes('[default] auth-key:')),
      lines.join('\n'),
    )
    const hopLine = lines.find((line) => line.includes('1-hop (depth 1)'))
    assert.ok(hopLine?.includes('memory:auth-key'))
    assert.ok(hopLine.includes('file:auth.ts'), hopLine)
    assert.ok(hopLine.includes('decision:d1'), hopLine)

    const ptLines = buildMemorySectionLines(dir, { isPt: true })
    assert.ok(ptLines[0].includes('Memória (somente leitura)'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ── Playbooks ────────────────────────────────────────────────────────────

function writePlaybook(dir, filename, content) {
  const playbooksDir = join(dir, '.pantheon', 'playbooks')
  mkdirSync(playbooksDir, { recursive: true })
  writeFileSync(join(playbooksDir, filename), content)
}

function playbookFile({ stack, status, maxLines = 120, updatedAt, rules }) {
  return [
    '---',
    `stack: ${stack}`,
    `status: ${status}`,
    `maxLines: ${maxLines}`,
    `updatedAt: ${updatedAt}`,
    '---',
    '',
    `# Playbook: ${stack}`,
    '',
    ...rules,
    '',
  ].join('\n')
}

const RULE = {
  proven: (text, id, at) => `- [proven] ${text} :: cause: verified twice :: id:${id} :: at:${at}`,
  candidate: (text, id, at) =>
    `- [candidate] ${text} :: cause: single observation :: id:${id} :: at:${at}`,
  anti: (text, id, at) => `- [anti_pattern] ${text} :: cause: harmful :: id:${id} :: at:${at}`,
}

test('playbooks parse frontmatter, sort proven first, and exclude anti-pattern content from excerpts', () => {
  const dir = tmpWorkspace('pantheon-playbooks-')
  try {
    writePlaybook(
      dir,
      'node.md',
      playbookFile({
        stack: 'node',
        status: 'proven',
        updatedAt: '2026-01-03T00:00:00.000Z',
        rules: [
          RULE.candidate('Run targeted tests', 'aaaa1111bbbb2222', '2026-01-01T00:00:00.000Z'),
          RULE.proven(
            'Run typecheck before verification',
            'cccc3333dddd4444',
            '2026-01-02T00:00:00.000Z',
          ),
          RULE.anti(
            'SECRET-ANTI-PATTERN-RULE-TEXT',
            'eeee5555ffff6666',
            '2026-01-02T00:00:00.000Z',
          ),
        ],
      }),
    )
    writePlaybook(
      dir,
      'python.md',
      playbookFile({
        stack: 'python',
        status: 'candidate',
        updatedAt: '2026-01-02T00:00:00.000Z',
        rules: [
          RULE.candidate(
            'Use ruff on touched files',
            '1111aaaa2222bbbb',
            '2026-01-02T00:00:00.000Z',
          ),
        ],
      }),
    )
    writePlaybook(
      dir,
      'legacy.md',
      playbookFile({
        stack: 'legacy',
        status: 'anti_pattern',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rules: [RULE.anti('LEGACY-ONLY-ANTI-TEXT', '2222bbbb3333cccc', '2026-01-01T00:00:00.000Z')],
      }),
    )

    const load = listPlaybooks(dir)
    assert.equal(load.state, 'ok')
    assert.equal(load.corruptCount, 0)
    assert.deepEqual(
      load.playbooks.map((entry) => entry.stack),
      ['node', 'python', 'legacy'],
      'proven first, candidate next, anti-pattern-only last',
    )

    const node = load.playbooks[0]
    assert.equal(node.status, 'proven')
    assert.equal(node.maxLines, 120)
    assert.deepEqual(node.ruleCounts, { proven: 1, candidate: 1, antiPattern: 1, total: 3 })
    assert.ok(node.excerpt.includes('Run typecheck before verification'))
    assert.ok(node.excerpt.includes('Run targeted tests'))
    assert.equal(node.excerpt.includes('SECRET-ANTI-PATTERN-RULE-TEXT'), false)
    const excerptLines = node.excerpt.split('\n')
    assert.ok(excerptLines[0].startsWith('- [proven]'), 'proven rules sort first in the excerpt')

    assert.equal(load.playbooks[2].antiPatternOnly, true)

    const lines = buildPlaybooksSectionLines(dir)
    const joined = lines.join('\n')
    assert.equal(joined.includes('SECRET-ANTI-PATTERN-RULE-TEXT'), false)
    assert.equal(joined.includes('LEGACY-ONLY-ANTI-TEXT'), false)
    assert.ok(lines.some((line) => line.includes('Anti-pattern playbooks (content excluded')))
    assert.ok(
      lines.some((line) =>
        line.includes('[anti_pattern] legacy · 1 anti-pattern rule(s) excluded'),
      ),
    )
    assert.ok(
      lines.indexOf(lines.find((line) => line.includes('[proven] node'))) <
        lines.indexOf(lines.find((line) => line.includes('[anti_pattern] legacy'))),
      'anti-pattern section renders after proven/candidate entries',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('playbook excerpt bounds hold (≤20 lines / ≤2000 chars); stubs parse; PT labels render', () => {
  const dir = tmpWorkspace('pantheon-playbooks-bounds-')
  try {
    const rules = Array.from({ length: 30 }, (_, index) =>
      RULE.candidate(
        `Rule number ${index} ${'with extra words to fill the line '.repeat(2)}`,
        `${String(index).padStart(4, '0')}aaaa${String(index).padStart(4, '0')}bbbb`,
        '2026-01-01T00:00:00.000Z',
      ),
    )
    writePlaybook(
      dir,
      'big.md',
      playbookFile({
        stack: 'big',
        status: 'candidate',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rules,
      }),
    )
    writePlaybook(
      dir,
      'stub.md',
      playbookFile({
        stack: 'stub',
        status: 'candidate',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rules: [],
      }),
    )

    const load = listPlaybooks(dir)
    assert.equal(load.state, 'ok')
    const big = load.playbooks.find((entry) => entry.stack === 'big')
    const excerptLines = big.excerpt.split('\n')
    assert.ok(excerptLines.length <= 20, `lines ${excerptLines.length} <= 20`)
    assert.ok(big.excerpt.length <= 2000, `chars ${big.excerpt.length} <= 2000`)

    const stub = load.playbooks.find((entry) => entry.stack === 'stub')
    assert.equal(stub.ruleCounts.total, 0)
    assert.equal(stub.excerpt, '')

    const ptLines = buildPlaybooksSectionLines(dir, { isPt: true })
    assert.ok(ptLines[0].includes('Playbooks (somente leitura)'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('playbooks without valid frontmatter are corrupt entries; missing dir is empty (not created)', () => {
  const dir = tmpWorkspace('pantheon-playbooks-corrupt-')
  try {
    const missing = listPlaybooks(dir)
    assert.equal(missing.state, 'empty')
    assert.equal(existsSync(join(dir, '.pantheon', 'playbooks')), false)

    writePlaybook(
      dir,
      'good.md',
      playbookFile({
        stack: 'good',
        status: 'candidate',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rules: [RULE.candidate('Good rule', 'abc12345def67890', '2026-01-01T00:00:00.000Z')],
      }),
    )
    writePlaybook(dir, 'no-frontmatter.md', '# Just a heading\n\nNo frontmatter at all.\n')
    writePlaybook(dir, 'no-stack.md', '---\nstatus: candidate\nmaxLines: 120\n---\n\n# Playbook\n')
    writePlaybook(
      dir,
      'bad-maxlines.md',
      playbookFile({
        stack: 'badmax',
        status: 'candidate',
        maxLines: 'many',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rules: [],
      }),
    )
    writePlaybook(
      dir,
      'bad-status.md',
      playbookFile({
        stack: 'badstatus',
        status: 'bogus',
        updatedAt: '2026-01-01T00:00:00.000Z',
        rules: [],
      }),
    )
    writePlaybook(dir, 'unclosed.md', '---\nstack: unclosed\nstatus: candidate\n\n# Never closed\n')

    const load = listPlaybooks(dir)
    assert.equal(load.state, 'corrupt')
    assert.equal(load.corruptCount, 5)
    assert.deepEqual(
      load.playbooks.map((entry) => entry.stack),
      ['good'],
    )
    assert.deepEqual(load.corruptEntries.map((entry) => entry.file).sort(), [
      'bad-maxlines.md',
      'bad-status.md',
      'no-frontmatter.md',
      'no-stack.md',
      'unclosed.md',
    ])

    const lines = buildPlaybooksSectionLines(dir)
    assert.ok(
      lines.some((line) => line.includes('corrupt')),
      lines.join('\n'),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('memory-state contains no write statements and opens sqlite read-only', () => {
  const src = readFileSync(
    new URL('../src/plugins/tui/src/memory-state.ts', import.meta.url),
    'utf8',
  )
  assert.match(
    src,
    /readOnly:\s*true/,
    'DatabaseSync must open readOnly (cost-data/legacy-audit precedent)',
  )
  assert.doesNotMatch(src, /\bINSERT INTO\b|\bUPDATE\s+\w+\s+SET\b|\bDELETE FROM\b|\bDROP TABLE\b/i)
})
