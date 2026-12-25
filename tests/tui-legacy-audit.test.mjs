import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, it } from 'node:test'
import {
  cleanLegacyArtifacts,
  formatBytes,
  scanLegacyArtifacts,
} from '../src/plugins/tui/src/legacy-audit.ts'

describe('tui legacy-audit scanner & cleaner', () => {
  it('formats human-readable byte sizes', () => {
    assert.equal(formatBytes(512), '512 B')
    assert.equal(formatBytes(2048), '2.0 KB')
    assert.equal(formatBytes(2 * 1024 * 1024), '2.00 MB')
  })

  it('scans global and project scopes, migrates stores before cleaning, and preserves custom files', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'pantheon-tui-legacy-'))
    try {
      const globalDir = join(tmp, 'global-opencode')
      const projectDir = join(tmp, 'project-ws')

      mkdirSync(join(globalDir, 'plugins', 'pantheon-tui'), { recursive: true })
      mkdirSync(join(globalDir, '.pantheon'), { recursive: true })
      mkdirSync(join(globalDir, 'skills', 'session-goal'), { recursive: true })
      mkdirSync(join(globalDir, 'skills', 'council-agora'), { recursive: true })
      mkdirSync(join(globalDir, 'skills', 'user-only-skill'), { recursive: true })
      mkdirSync(join(projectDir, '.opencode', 'agents'), { recursive: true })
      mkdirSync(join(projectDir, '.pantheon'), { recursive: true })

      writeFileSync(
        join(globalDir, 'plugins', 'pantheon-tui', 'package.json'),
        JSON.stringify({ name: 'pantheon-tui', version: '2.1.6' }),
      )
      writeFileSync(join(globalDir, 'plugins', 'pantheon-hooks.ts'), '// dead v1 hook')
      writeFileSync(join(globalDir, 'skills', 'session-goal', 'SKILL.md'), '# bundled copy')
      writeFileSync(join(globalDir, 'skills', 'council-agora', 'SKILL.md'), '# bundled copy')
      writeFileSync(join(globalDir, 'skills', 'user-only-skill', 'SKILL.md'), '# keep me')
      writeFileSync(join(projectDir, '.opencode', 'agents', 'brontes.md'), '# canonical copy')
      writeFileSync(join(projectDir, '.opencode', 'agents', 'talos.md'), '# retired canonical copy')
      writeFileSync(join(projectDir, '.opencode', 'agents', 'custom-ml.md'), '# forged agent')

      // Unmigrated flat memory.db in globalDir
      const db = new DatabaseSync(join(globalDir, '.pantheon', 'memory.db'))
      db.exec(
        'CREATE TABLE memories (id INTEGER PRIMARY KEY AUTOINCREMENT, namespace TEXT, key TEXT, value TEXT, created_at TEXT);',
      )
      db.prepare(
        'INSERT INTO memories (namespace, key, value, created_at) VALUES (?, ?, ?, ?)',
      ).run('default', 'rule-1', 'Always verify first', '2026-06-01T00:00:00.000Z')
      db.close()

      const scan = scanLegacyArtifacts({
        workspaceDir: projectDir,
        globalConfigDir: globalDir,
        runningVersion: '2.2.0-beta.4',
      })
      assert.ok(scan.summary.total >= 5)
      assert.ok(scan.summary.unmigratedStores >= 1)
      assert.equal(scan.summary.byCategory.drift, 1)
      assert.equal(scan.summary.byCategory.hooks, 1)
      assert.equal(
        scan.items.some(
          (i) => i.path.includes('custom-ml.md') || i.path.includes('user-only-skill'),
        ),
        false,
      )

      const cleaned = cleanLegacyArtifacts({
        workspaceDir: projectDir,
        globalConfigDir: globalDir,
        runningVersion: '2.2.0-beta.4',
      })
      assert.equal(cleaned.errors.length, 0)
      assert.ok(cleaned.migratedRecords >= 1)
      assert.ok(cleaned.removed.length >= 5)

      // Migrated global memory DB must exist and contain rule-1
      const canonicalDbPath = join(globalDir, '.pantheon', 'memory', 'memory.db')
      assert.equal(existsSync(canonicalDbPath), true)
      const dst = new DatabaseSync(canonicalDbPath, { readOnly: true })
      const row = dst.prepare('SELECT value FROM memories WHERE key = ?').get('rule-1')
      dst.close()
      assert.equal(row?.value, 'Always verify first')

      // Obsolete files removed
      assert.equal(existsSync(join(globalDir, '.pantheon', 'memory.db')), false)
      assert.equal(existsSync(join(globalDir, 'plugins', 'pantheon-tui')), false)
      assert.equal(existsSync(join(globalDir, 'plugins', 'pantheon-hooks.ts')), false)
      assert.equal(existsSync(join(globalDir, 'skills', 'session-goal')), false)
      assert.equal(existsSync(join(globalDir, 'skills', 'council-agora')), false)
      assert.equal(existsSync(join(projectDir, '.opencode', 'agents', 'brontes.md')), false)
      assert.equal(existsSync(join(projectDir, '.opencode', 'agents', 'talos.md')), false)

      // Custom user files untouched
      assert.equal(existsSync(join(globalDir, 'skills', 'user-only-skill', 'SKILL.md')), true)
      assert.equal(existsSync(join(projectDir, '.opencode', 'agents', 'custom-ml.md')), true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('detects and cleans stale coexisting OpenCode plugin caches while keeping the active bundle', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'pantheon-tui-cache-'))
    try {
      const globalDir = join(tmp, 'global-opencode')
      const cacheNpmDir = join(tmp, 'cache', 'opencode', 'npm')
      const oldRev = join(cacheNpmDir, 'pantheon-opencode', '1000000')
      const activeRev = join(cacheNpmDir, 'pantheon-opencode', '2000000')
      const betaCache = join(cacheNpmDir, 'pantheon-opencode@beta', '1500000')

      mkdirSync(globalDir, { recursive: true })
      mkdirSync(join(oldRev, 'node_modules', 'pantheon-opencode'), { recursive: true })
      mkdirSync(
        join(activeRev, 'node_modules', 'pantheon-opencode', 'src', 'plugins', 'tui', 'dist'),
        {
          recursive: true,
        },
      )
      mkdirSync(join(betaCache, 'node_modules', 'pantheon-opencode'), { recursive: true })

      writeFileSync(
        join(oldRev, 'node_modules', 'pantheon-opencode', 'package.json'),
        JSON.stringify({ name: 'pantheon-opencode', version: '2.1.6' }),
      )
      writeFileSync(
        join(activeRev, 'node_modules', 'pantheon-opencode', 'package.json'),
        JSON.stringify({ name: 'pantheon-opencode', version: '2.2.0' }),
      )
      writeFileSync(
        join(betaCache, 'node_modules', 'pantheon-opencode', 'package.json'),
        JSON.stringify({ name: 'pantheon-opencode', version: '2.2.0-beta.11' }),
      )
      const activeBundlePath = join(
        activeRev,
        'node_modules',
        'pantheon-opencode',
        'src',
        'plugins',
        'tui',
        'dist',
        'tui.js',
      )
      writeFileSync(activeBundlePath, '// active tui bundle')

      utimesSync(oldRev, new Date(1000), new Date(1000))
      utimesSync(activeRev, new Date(2000), new Date(2000))

      const scan = scanLegacyArtifacts({
        globalConfigDir: globalDir,
        cacheDir: cacheNpmDir,
        runningVersion: '2.2.0',
        activeBundlePath,
      })
      assert.equal(scan.summary.total, 2)
      assert.equal(scan.summary.byCategory.drift, 2)
      assert.equal(
        scan.items.some((item) => item.path === activeRev),
        false,
        'active running cache revision must never be flagged',
      )

      const cleaned = cleanLegacyArtifacts({
        globalConfigDir: globalDir,
        cacheDir: cacheNpmDir,
        runningVersion: '2.2.0',
        activeBundlePath,
      })
      assert.equal(cleaned.errors.length, 0)
      assert.equal(existsSync(oldRev), false)
      assert.equal(existsSync(join(cacheNpmDir, 'pantheon-opencode@beta')), false)
      assert.equal(existsSync(activeBundlePath), true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('unpins @1.5.2 plugin entries, cleans @next cache, and strips stale global AGENTS.md block preserving user rules', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'pantheon-tui-unpin-'))
    try {
      const globalDir = join(tmp, 'global-opencode')
      const cacheNpmDir = join(tmp, 'cache', 'opencode', 'npm')
      mkdirSync(globalDir, { recursive: true })
      mkdirSync(join(cacheNpmDir, 'pantheon-opencode@next', '100'), { recursive: true })

      writeFileSync(
        join(globalDir, 'opencode.json'),
        JSON.stringify({ plugins: ['pantheon-opencode@1.5.2', 'npx pantheon-tui'] }, null, 2),
      )
      writeFileSync(
        join(globalDir, 'AGENTS.md'),
        '# User Global Header\n\n<!-- pantheon:generated:begin -->\n| @talos | Old |\n<!-- pantheon:generated:end -->\n',
      )

      const scan = scanLegacyArtifacts({
        globalConfigDir: globalDir,
        cacheDir: cacheNpmDir,
        runningVersion: '2.3.1',
      })
      assert.ok(scan.items.some((i) => i.path.endsWith('#legacy-plugin')))
      assert.ok(scan.items.some((i) => i.path.endsWith('#pantheon-managed')))
      assert.ok(scan.items.some((i) => i.path.endsWith('pantheon-opencode@next')))

      const cleaned = cleanLegacyArtifacts({
        globalConfigDir: globalDir,
        cacheDir: cacheNpmDir,
        runningVersion: '2.3.1',
      })
      assert.equal(cleaned.errors.length, 0)
      assert.deepEqual(JSON.parse(readFileSync(join(globalDir, 'opencode.json'), 'utf8')).plugins, [
        'pantheon-opencode',
      ])
      assert.equal(readFileSync(join(globalDir, 'AGENTS.md'), 'utf8'), '# User Global Header\n')
      assert.equal(existsSync(join(cacheNpmDir, 'pantheon-opencode@next')), false)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('keeps a store whose data it could not copy', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'pantheon-tui-keep-'))
    try {
      const persistence = join(tmp, 'project', '.pantheon', 'persistence')
      mkdirSync(persistence, { recursive: true })
      mkdirSync(join(tmp, 'global'), { recursive: true })
      const goals = new DatabaseSync(join(persistence, 'project.db'))
      goals.exec(
        "CREATE TABLE pantheon_goals (goal_id TEXT); INSERT INTO pantheon_goals VALUES ('g')",
      )
      goals.close()
      writeFileSync(join(persistence, 'global.db'), 'not a database')
      const cleaned = cleanLegacyArtifacts({
        workspaceDir: join(tmp, 'project'),
        globalConfigDir: join(tmp, 'global'),
        cacheDir: join(tmp, 'cache'),
      })
      for (const name of ['project.db', 'global.db']) {
        assert.equal(existsSync(join(persistence, name)), true, name)
        assert.ok(
          cleaned.errors.some((error) => error.path.endsWith(name)),
          name,
        )
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
