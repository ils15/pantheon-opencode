#!/usr/bin/env node
/**
 * pantheon-mcp-server.mjs — 100% Native Node.js MCP server for Pantheon.
 *
 * Replaces Python-based FastMCP servers with native ESM running on Node.js >= 26.
 * Zero Python dependencies, zero .venv required, 100% compatible with Windows Desktop,
 * macOS, and Linux. Speaks MCP JSON-RPC 2.0 over standard I/O.
 *
 * Usage:
 *   node src/mcp/pantheon-mcp-server.mjs --server pantheon-resources
 *   node src/mcp/pantheon-mcp-server.mjs --server pantheon-memory
 *   node src/mcp/pantheon-mcp-server.mjs --server pantheon-persistence
 *   node src/mcp/pantheon-mcp-server.mjs --server pantheon-code-mode
 *   node src/mcp/pantheon-mcp-server.mjs --server pantheon-vision
 *   node src/mcp/pantheon-mcp-server.mjs --server all
 */

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { load as parseYaml } from 'js-yaml'
import { ensureLegacyStoresMigratedOnce } from '../pantheon/legacy-store-migration.mjs'
import {
  addMemoryEdge,
  getContextCheckpoint,
  getLatestManualGoal,
  getManualGoal,
  getPersistenceRecord,
  listPersistenceKeys,
  migrateFileBackedStores,
  openUnifiedMemoryStore,
  readContextFile,
  readGoalFile,
  readLatestGoalFile,
  readPersistenceFile,
  saveContextCheckpoint,
  saveManualGoal,
  savePersistenceRecord,
  traverseMemoryEdges,
  writeContextFile,
  writeGoalFile,
  writePersistenceFile,
} from '../pantheon/memory-store.mjs'
import { createCodemapTools } from './codemap-tools.bundle.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..', '..')

// Single source of truth for the advertised server version: package.json.
// A hardcoded copy previously drifted to '2.2.0' while the package was 2.7.2.
const PACKAGE_VERSION = (() => {
  try {
    const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
    return typeof version === 'string' && version !== '' ? version : '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

// ── Security & Path Confinement Helpers ────────────────────────────────

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._:-]{1,128}$/

function assertSafeSegment(value, label) {
  if (
    typeof value !== 'string' ||
    !SAFE_SEGMENT_RE.test(value) ||
    value === '.' ||
    value === '..' ||
    value.includes('..') ||
    value.includes('/') ||
    value.includes('\\')
  ) {
    throw new Error(`Invalid ${label}: must be a safe identifier without path traversal`)
  }
  return value
}

function resolveConfinedPath(baseDir, ...segments) {
  mkdirSync(baseDir, { recursive: true })
  const canonicalBase = realpathSync(baseDir)
  const candidate = resolve(canonicalBase, ...segments)
  const prefix = canonicalBase.endsWith(sep) ? canonicalBase : `${canonicalBase}${sep}`
  if (candidate !== canonicalBase && !candidate.startsWith(prefix)) {
    throw new Error('Path traversal denied: target escapes confined directory')
  }
  return candidate
}

const CODE_MODE_ENV_ALLOWLIST = [
  'PATH',
  'HOME',
  'USER',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'TEMP',
  'TMP',
  'PANTHEON_PROJECT',
  'NODE_ENV',
]

function buildSandboxedEnv() {
  const env = {}
  for (const key of CODE_MODE_ENV_ALLOWLIST) {
    if (process.env[key] !== undefined) {
      env[key] = process.env[key]
    }
  }
  return env
}

// ── Argument Parsing ───────────────────────────────────────────────────

const args = process.argv.slice(2)
let serverType = 'all'
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--server' && args[i + 1]) {
    serverType = args[i + 1]
    i++
  }
}

// ── MCP skills extension (OpenCode v2.6 `io.modelcontextprotocol/skills`) ──
//
// OpenCode v2.6 discovers server skills through the MCP `skills` extension
// (`skills/list`, `skills/get`, and skill resource reads). Advertising it is
// opt-in (`PANTHEON_MCP_SKILLS=1`) so older hosts and the default `pantheon://skills`
// resource fallback keep their exact historical handshake and behavior.
const MCP_SKILLS_EXTENSION_ID = 'io.modelcontextprotocol/skills'

function isEnvEnabled(name) {
  const raw = process.env[name]
  if (typeof raw !== 'string') return false
  return ['1', 'true', 'on', 'yes'].includes(raw.trim().toLowerCase())
}

const SKILLS_EXTENSION_ENABLED =
  isEnvEnabled('PANTHEON_MCP_SKILLS') &&
  (serverType === 'all' || serverType === 'pantheon-resources')

// ── Server instructions ────────────────────────────────────────────────
//
// The host lists an MCP server by its bare name unless `initialize` returns
// instructions, so without these a model cannot tell what the server is for.
const SERVER_INSTRUCTIONS = {
  'pantheon-resources':
    'Read-only Pantheon metadata as resources: agents, skills, routing rules, Deepwork plans.',
  'pantheon-memory':
    'Durable project memory and code map. Same store as the native Pantheon plugin tools: when those are listed, use them instead.',
  'pantheon-persistence':
    'Session checkpoints, manual goals and key-value records. Checkpoints and goals share the store of the native Pantheon plugin tools: when those are listed, use them instead.',
  'pantheon-code-mode': 'Runs approved scripts from .pantheon/code-mode by file name.',
  'pantheon-vision':
    'Answers only that the native vision_describe tool must be used. Call that tool directly.',
  all: 'Pantheon project memory, code map, session checkpoints, manual goals and approved scripts, plus agents, skills and plans as resources.',
}

// ── Path Helpers ───────────────────────────────────────────────────────

function getProjectRoot() {
  return process.env.PANTHEON_PROJECT || process.cwd()
}

// ── SQLite Memory Setup (with FTS5 + TTL support) ──────────────────────

let dbInstance = null
let unifiedMigrated = false
function getMemoryDb() {
  if (dbInstance) return dbInstance
  const projectRoot = getProjectRoot()
  try {
    ensureLegacyStoresMigratedOnce(projectRoot)
  } catch {
    /* fail-open */
  }
  // Unified v2.8.0 store: same memory.db (WAL) plus context/goal/edge tables,
  // shared with the native plugin tools via memory-store.mjs.
  const db = openUnifiedMemoryStore(projectRoot)
  if (!unifiedMigrated) {
    unifiedMigrated = true
    try {
      migrateFileBackedStores(projectRoot)
    } catch {
      /* fail-open: file fallbacks still serve reads */
    }
  }
  dbInstance = db
  return db
}

// ── Tool Definitions ───────────────────────────────────────────────────

// Same native codemap implementation the plugin registers in-process.
const CODEMAP_TOOLS = createCodemapTools(getProjectRoot())

const READ_ONLY_TOOLS = new Set([
  'memory_search',
  'memory_recall',
  'memory_list',
  'memory_stats',
  'memory_traverse',
  'context_get',
  'goal_get',
  'persistence_load',
  'persistence_list',
  'code_query',
  'code_neighbors',
])

function getToolsForServer(type) {
  const tools = []

  if (type === 'all' || type === 'pantheon-memory') {
    tools.push(
      ...CODEMAP_TOOLS.map(({ name, description, input }) => ({
        name,
        description,
        inputSchema: input,
      })),
    )
  }

  if (type === 'all' || type === 'pantheon-memory') {
    tools.push(
      {
        name: 'memory_store',
        description:
          'Store a memory entry with namespace, key, value, and optional metadata string.',
        inputSchema: {
          type: 'object',
          properties: {
            namespace: { type: 'string' },
            key: { type: 'string' },
            value: { type: 'string' },
            metadata: { type: 'string' },
            expires_at: { type: 'string' },
          },
          required: ['namespace', 'key', 'value'],
        },
      },
      {
        name: 'memory_search',
        description: 'Search memories using FTS5 BM25 lexical matching (with keyword fallback).',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            namespace: { type: 'string' },
            top_k: { type: 'number' },
            limit: { type: 'number' },
          },
          required: ['query'],
        },
      },
      {
        name: 'memory_recall',
        description: 'Recall a specific memory entry by exact namespace and key.',
        inputSchema: {
          type: 'object',
          properties: {
            namespace: { type: 'string' },
            key: { type: 'string' },
          },
          required: ['namespace', 'key'],
        },
      },
      {
        name: 'memory_forget',
        description: 'Delete a memory entry by namespace and key.',
        inputSchema: {
          type: 'object',
          properties: {
            namespace: { type: 'string' },
            key: { type: 'string' },
          },
          required: ['namespace', 'key'],
        },
      },
      {
        name: 'memory_list',
        description: 'List active memory entries for a namespace.',
        inputSchema: {
          type: 'object',
          properties: {
            namespace: { type: 'string' },
            limit: { type: 'number' },
          },
        },
      },
      {
        name: 'memory_stats',
        description: 'Get memory storage statistics.',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'memory_link',
        description:
          'Add a typed edge between two memory-graph nodes (e.g. decision --affects--> file). Idempotent.',
        inputSchema: {
          type: 'object',
          properties: {
            from_type: { type: 'string' },
            from_id: { type: 'string' },
            edge: { type: 'string' },
            to_type: { type: 'string' },
            to_id: { type: 'string' },
          },
          required: ['from_type', 'from_id', 'edge', 'to_type', 'to_id'],
        },
      },
      {
        name: 'memory_traverse',
        description:
          'Traverse typed memory-graph edges from a node, up to max_depth hops (clamped to 5).',
        inputSchema: {
          type: 'object',
          properties: {
            from_type: { type: 'string' },
            from_id: { type: 'string' },
            max_depth: { type: 'number' },
          },
          required: ['from_type', 'from_id'],
        },
      },
    )
  }

  if (type === 'all' || type === 'pantheon-persistence') {
    tools.push(
      {
        name: 'context_save',
        description: 'Save a session checkpoint under a session_id key.',
        inputSchema: {
          type: 'object',
          properties: {
            session_id: { type: 'string' },
            content: { type: 'string' },
            namespace: { type: 'string' },
          },
          required: ['session_id', 'content'],
        },
      },
      {
        name: 'context_get',
        description: 'Retrieve a saved session checkpoint by session_id.',
        inputSchema: {
          type: 'object',
          properties: {
            session_id: { type: 'string' },
            namespace: { type: 'string' },
          },
          required: ['session_id'],
        },
      },
      {
        name: 'goal_create',
        description: 'Create a persistent session goal.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            criteria: { type: 'array', items: { type: 'string' } },
          },
          required: ['title'],
        },
      },
      {
        name: 'goal_get',
        description: 'Get active session goal by id or latest.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
        },
      },
      {
        name: 'goal_update',
        description: 'Update progress on an active session goal.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            status: { type: 'string' },
            notes: { type: 'string' },
          },
          required: ['id'],
        },
      },
      {
        name: 'goal_done',
        description: 'Mark a session goal as completed.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            summary: { type: 'string' },
          },
          required: ['id'],
        },
      },
      {
        name: 'persistence_save',
        description: 'Save durable state JSON to .pantheon/persistence/<namespace>/<key>.json',
        inputSchema: {
          type: 'object',
          properties: {
            namespace: { type: 'string' },
            key: { type: 'string' },
            payload: { type: 'object' },
          },
          required: ['namespace', 'key', 'payload'],
        },
      },
      {
        name: 'persistence_load',
        description: 'Load durable state JSON from .pantheon/persistence/<namespace>/<key>.json',
        inputSchema: {
          type: 'object',
          properties: {
            namespace: { type: 'string' },
            key: { type: 'string' },
          },
          required: ['namespace', 'key'],
        },
      },
      {
        name: 'persistence_list',
        description: 'List durable state keys for a given namespace.',
        inputSchema: {
          type: 'object',
          properties: {
            namespace: { type: 'string' },
          },
          required: ['namespace'],
        },
      },
    )
  }

  if (type === 'all' || type === 'pantheon-code-mode') {
    tools.push(
      {
        name: 'execute_code_script',
        description:
          'Execute a manifest-verified orchestration script from .pantheon/code-mode/ directory.',
        inputSchema: {
          type: 'object',
          properties: {
            script: { type: 'string' },
            args: { type: 'array', items: { type: 'string' } },
          },
          required: ['script'],
        },
      },
      {
        name: 'approve_code_script',
        description: 'Record SHA-256 approval for a script in .pantheon/code-mode/manifest.json.',
        inputSchema: {
          type: 'object',
          properties: {
            script: { type: 'string' },
          },
          required: ['script'],
        },
      },
    )
  }

  // Not in `all`: outside OpenCode there is no native tool for it to point at.
  if (type === 'pantheon-vision') {
    tools.push({
      name: 'vision_describe',
      description:
        'Fallback MCP bridge: delegates image analysis to OpenCode native vision_describe tool.',
      inputSchema: {
        type: 'object',
        properties: {
          image_path: { type: 'string' },
          prompt: { type: 'string' },
        },
        required: ['image_path'],
      },
    })
  }

  return tools.map((tool) =>
    READ_ONLY_TOOLS.has(tool.name) ? { ...tool, annotations: { readOnlyHint: true } } : tool,
  )
}

class InvalidParamsError extends Error {}

/** Reject calls whose required arguments would otherwise be coerced to junk. */
function assertRequiredArguments(name, params) {
  const schema = getToolsForServer('all').find((tool) => tool.name === name)?.inputSchema
  const required = schema?.required ?? []
  const missing = required.filter((key) => params[key] === undefined || params[key] === null)
  if (missing.length > 0) {
    throw new InvalidParamsError(`${name}: missing required argument(s): ${missing.join(', ')}`)
  }
  const nonScalar = required.filter(
    (key) => schema.properties?.[key]?.type === 'string' && typeof params[key] === 'object',
  )
  if (nonScalar.length > 0) {
    throw new InvalidParamsError(`${name}: argument(s) must be strings: ${nonScalar.join(', ')}`)
  }
}

// ── Resource Definitions ───────────────────────────────────────────────

function getResourcesForServer(type) {
  if (type !== 'all' && type !== 'pantheon-resources') return []
  return [
    {
      uri: 'pantheon://agents',
      name: 'Pantheon Agents',
      description: 'List of all Pantheon specialized agents and roles',
      mimeType: 'text/markdown',
    },
    {
      uri: 'pantheon://skills',
      name: 'Pantheon Skills',
      description: 'List of all Pantheon skills with descriptions',
      mimeType: 'text/markdown',
    },
    {
      uri: 'pantheon://routing',
      name: 'Pantheon Routing Rules',
      description: 'Canonical orchestration routing configuration',
      mimeType: 'text/yaml',
    },
  ]
}

function getResourceTemplatesForServer(type) {
  if (type !== 'all' && type !== 'pantheon-resources') return []
  return [
    {
      uriTemplate: 'pantheon://deepwork/{slug}',
      name: 'Pantheon Deepwork Plan',
      description: 'PLAN.md for a deepwork task',
      mimeType: 'text/markdown',
    },
    {
      uriTemplate: 'pantheon://deepwork/{slug}/status',
      name: 'Pantheon Deepwork Status',
      description: 'STATUS.md for a deepwork task',
      mimeType: 'text/markdown',
    },
  ]
}

/** Read a deepwork file; `null` when absent. Symlinks may not leave the store. */
function readDeepworkFile(slug, fileName) {
  const root = join(getProjectRoot(), '.pantheon', 'deepwork')
  const taskDir = join(root, assertSafeSegment(slug, 'deepwork slug'))
  if (!existsSync(taskDir)) throw new Error(`Resource not found: deepwork task ${slug}`)
  const file = join(taskDir, fileName)
  if (!existsSync(file)) return null
  const canonical = realpathSync(file)
  if (!canonical.startsWith(`${realpathSync(root)}${sep}`)) {
    throw new Error('Path traversal denied: target escapes confined directory')
  }
  return readFileSync(canonical, 'utf8')
}

// ── MCP Skills Extension Catalog ───────────────────────────────────────

const SKILL_DIR_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function parseSkillFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!match) return null
  try {
    const parsed = parseYaml(match[1])
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {
    /* malformed frontmatter: skip the skill instead of failing the handshake */
  }
  return null
}

function walkSkillFiles(dir) {
  const files = []
  const visit = (current) => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = join(current, entry.name)
      if (entry.isDirectory()) visit(full)
      else if (entry.isFile()) files.push(full)
    }
  }
  visit(dir)
  return files
}

function encodeUriPath(relativePath) {
  return relativePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

/**
 * Build the MCP skills extension catalog from bundled `src/skills/*`.
 * Each entry follows `io.modelcontextprotocol/skills` (skills/list entry):
 * `{ uri, frontmatter, resources: [{ uri, digest, size }] }`, with static
 * resources only (OpenCode rejects `resources: "dynamic"` and requires the
 * `SKILL.md` manifest resource). Returns the catalog plus a URI -> file map
 * for `resources/read`.
 */
function loadMcpSkillsCatalog() {
  const skillsDir = join(ROOT, 'src', 'skills')
  const skills = []
  const filesByUri = new Map()
  if (!existsSync(skillsDir)) return { skills, filesByUri }

  let skillNames
  try {
    skillNames = readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => SKILL_DIR_NAME_RE.test(name))
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return { skills, filesByUri }
  }

  for (const name of skillNames) {
    const skillDir = join(skillsDir, name)
    const skillMdPath = join(skillDir, 'SKILL.md')
    if (!existsSync(skillMdPath)) continue

    let skillMdText
    try {
      skillMdText = readFileSync(skillMdPath, 'utf8')
    } catch {
      continue
    }
    const frontmatter = parseSkillFrontmatter(skillMdText)
    if (
      !frontmatter ||
      frontmatter.name !== name ||
      typeof frontmatter.description !== 'string' ||
      frontmatter.description.length === 0 ||
      [...frontmatter.description].length > 1024
    ) {
      continue
    }

    const files = []
    for (const filePath of walkSkillFiles(skillDir)) {
      let data
      try {
        data = readFileSync(filePath)
      } catch {
        continue
      }
      const rel = relative(skillDir, filePath).split(sep).join('/')
      if (rel !== 'SKILL.md' && !rel.startsWith('references/')) continue
      const uri = `pantheon://skills/${encodeURIComponent(name)}/${encodeUriPath(rel)}`
      const digest = `sha256:${createHash('sha256').update(data).digest('hex')}`
      files.push({ rel, uri, digest, size: data.byteLength, path: filePath })
    }
    if (!files.some((file) => file.rel === 'SKILL.md')) continue

    skills.push({
      uri: `pantheon://skills/${encodeURIComponent(name)}/SKILL.md`,
      frontmatter,
      resources: files.map(({ uri, digest, size }) => ({ uri, digest, size })),
    })
    for (const file of files) {
      filesByUri.set(file.uri, {
        path: file.path,
        mimeType: file.rel.endsWith('.md') ? 'text/markdown' : 'application/octet-stream',
      })
    }
  }
  return { skills, filesByUri }
}

// ── Tool Execution Handler ─────────────────────────────────────────────

function isNotExpiredSql() {
  return '(expires_at IS NULL OR expires_at > ?)'
}

/** `PANTHEON_CODE_MODE_TIMEOUT`: whole seconds from 1 to 300; anything else keeps 30. */
function codeModeTimeoutMs(raw = process.env.PANTHEON_CODE_MODE_TIMEOUT) {
  const seconds = /^\d+$/.test(raw ?? '') ? Number(raw) : 30
  return Math.min(300, Math.max(1, seconds)) * 1000
}

async function handleToolCall(name, params = {}) {
  assertRequiredArguments(name, params)
  const nowIso = new Date().toISOString()
  try {
    ensureLegacyStoresMigratedOnce(getProjectRoot())
  } catch {
    /* fail-open */
  }

  switch (name) {
    case 'memory_store': {
      const db = getMemoryDb()
      const valueStr = String(params.value ?? '')
      if (Buffer.byteLength(valueStr, 'utf8') > 65536) {
        throw new Error('memory_store value exceeds maximum size of 64 KiB')
      }
      const stmt = db.prepare(`
        INSERT INTO memories (namespace, key, value, metadata, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(namespace, key) DO UPDATE SET
          value = excluded.value,
          metadata = excluded.metadata,
          created_at = excluded.created_at,
          expires_at = excluded.expires_at
      `)
      stmt.run(
        String(params.namespace),
        String(params.key),
        valueStr,
        params.metadata ? String(params.metadata) : null,
        nowIso,
        params.expires_at ? String(params.expires_at) : null,
      )
      return { status: 'stored', namespace: params.namespace, key: params.key }
    }
    case 'memory_recall': {
      const db = getMemoryDb()
      const row = db
        .prepare(
          `SELECT namespace, key, value, metadata, created_at, expires_at
           FROM memories
           WHERE namespace = ? AND key = ? AND ${isNotExpiredSql()}`,
        )
        .get(String(params.namespace), String(params.key), nowIso)
      return row || { error: 'not_found' }
    }
    case 'memory_search': {
      const db = getMemoryDb()
      const limit = Number(params.top_k ?? params.limit ?? 10)
      const rawQuery = String(params.query ?? '').trim()
      if (!rawQuery) return { count: 0, results: [] }

      // Try FTS5 BM25 first, fallback to tokenized LIKE
      const tokens = rawQuery
        .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
        .trim()
        .split(/\s+/)
        .filter((t) => t.length >= 2)
      if (tokens.length > 0) {
        try {
          const ftsExpr = tokens.map((t) => `"${t.replace(/"/g, '""')}"*`).join(' OR ')
          let ftsSql = `
            SELECT m.namespace, m.key, m.value, m.metadata, m.created_at, bm25(memories_fts) AS score
            FROM memories_fts
            JOIN memories m ON m.id = memories_fts.rowid
            WHERE memories_fts MATCH ? AND (m.expires_at IS NULL OR m.expires_at > ?)
          `
          const ftsParams = [ftsExpr, nowIso]
          if (params.namespace) {
            ftsSql += ' AND m.namespace = ?'
            ftsParams.push(String(params.namespace))
          }
          ftsSql += ' ORDER BY score LIMIT ?'
          ftsParams.push(limit)
          const rows = db.prepare(ftsSql).all(...ftsParams)
          if (rows.length > 0) {
            return { count: rows.length, results: rows }
          }
        } catch {
          /* fallback to LIKE below */
        }
      }

      const escaped = rawQuery.replace(/[\\%_]/g, '\\$&')
      let query = `
        SELECT namespace, key, value, metadata, created_at
        FROM memories
        WHERE (value LIKE ? ESCAPE '\\' OR key LIKE ? ESCAPE '\\')
          AND ${isNotExpiredSql()}
      `
      const queryParams = [`%${escaped}%`, `%${escaped}%`, nowIso]
      if (params.namespace) {
        query += ' AND namespace = ?'
        queryParams.push(String(params.namespace))
      }
      query += ' ORDER BY id DESC LIMIT ?'
      queryParams.push(limit)
      const rows = db.prepare(query).all(...queryParams)
      return { count: rows.length, results: rows }
    }
    case 'memory_forget': {
      const db = getMemoryDb()
      const info = db
        .prepare('DELETE FROM memories WHERE namespace = ? AND key = ?')
        .run(String(params.namespace), String(params.key))
      return { deleted: info.changes > 0, namespace: params.namespace, key: params.key }
    }
    case 'memory_list': {
      const db = getMemoryDb()
      const limit = Number(params.limit || 50)
      let query = `SELECT namespace, key, created_at FROM memories WHERE ${isNotExpiredSql()}`
      const queryParams = [nowIso]
      if (params.namespace) {
        query += ' AND namespace = ?'
        queryParams.push(String(params.namespace))
      }
      query += ' ORDER BY id DESC LIMIT ?'
      queryParams.push(limit)
      return db.prepare(query).all(...queryParams)
    }
    case 'memory_stats': {
      const db = getMemoryDb()
      const total = db
        .prepare(`SELECT count(*) as count FROM memories WHERE ${isNotExpiredSql()}`)
        .get(nowIso)
      const byNamespace = db
        .prepare(
          `SELECT namespace, count(*) as count FROM memories WHERE ${isNotExpiredSql()} GROUP BY namespace`,
        )
        .all(nowIso)
      return { total: total?.count || 0, byNamespace }
    }
    case 'context_save': {
      const ns = assertSafeSegment(params.namespace || 'checkpoints', 'namespace')
      const key = assertSafeSegment(params.session_id, 'session_id')
      const record = {
        session_id: key,
        namespace: ns,
        content:
          typeof params.content === 'string' ? params.content : JSON.stringify(params.content),
        updated_at: nowIso,
      }
      saveContextCheckpoint(getMemoryDb(), record)
      writeContextFile(getProjectRoot(), record)
      return { status: 'saved', session_id: key, updated_at: nowIso }
    }
    case 'context_get': {
      const ns = assertSafeSegment(params.namespace || 'checkpoints', 'namespace')
      const key = assertSafeSegment(params.session_id, 'session_id')
      const stored = getContextCheckpoint(getMemoryDb(), ns, key)
      if (stored) return stored
      const fileRecord = readContextFile(getProjectRoot(), ns, key)
      if (fileRecord) return fileRecord
      return { error: 'not_found', session_id: key }
    }
    case 'goal_create': {
      const id = assertSafeSegment(params.id || `goal-${Date.now()}`, 'id')
      const goal = {
        id,
        title: String(params.title ?? ''),
        criteria: Array.isArray(params.criteria) ? params.criteria.map(String) : [],
        status: 'active',
        created_at: nowIso,
        updated_at: nowIso,
      }
      saveManualGoal(getMemoryDb(), goal)
      writeGoalFile(getProjectRoot(), goal)
      return goal
    }
    case 'goal_get': {
      if (params.id) {
        const id = assertSafeSegment(params.id, 'id')
        const stored = getManualGoal(getMemoryDb(), id)
        if (stored) return stored
        const fileGoal = readGoalFile(getProjectRoot(), id)
        if (fileGoal) return fileGoal
        return { error: 'not_found', id }
      }
      const latest = getLatestManualGoal(getMemoryDb()) ?? readLatestGoalFile(getProjectRoot())
      if (!latest) return { error: 'no_active_goals' }
      return latest
    }
    case 'goal_update':
    case 'goal_done': {
      const id = assertSafeSegment(params.id, 'id')
      const existing = getManualGoal(getMemoryDb(), id) ?? readGoalFile(getProjectRoot(), id)
      if (!existing) return { error: 'not_found', id }
      const updated = {
        ...existing,
        status: name === 'goal_done' ? 'completed' : String(params.status ?? existing.status),
        notes: params.notes ?? params.summary ?? existing.notes,
        updated_at: nowIso,
      }
      saveManualGoal(getMemoryDb(), updated)
      writeGoalFile(getProjectRoot(), updated)
      return updated
    }
    case 'memory_link': {
      const fromType = assertSafeSegment(String(params.from_type ?? ''), 'from_type')
      const toType = assertSafeSegment(String(params.to_type ?? ''), 'to_type')
      const edge = assertSafeSegment(String(params.edge ?? ''), 'edge')
      const fromId = String(params.from_id ?? '').trim()
      const toId = String(params.to_id ?? '').trim()
      if (!fromId || fromId.length > 512 || !toId || toId.length > 512) {
        throw new Error('memory_link from_id and to_id must be non-empty strings (max 512 chars)')
      }
      const { created } = addMemoryEdge(getMemoryDb(), { fromType, fromId, edge, toType, toId })
      return { created, from_type: fromType, from_id: fromId, edge, to_type: toType, to_id: toId }
    }
    case 'memory_traverse': {
      const fromType = assertSafeSegment(String(params.from_type ?? ''), 'from_type')
      const fromId = String(params.from_id ?? '').trim()
      if (!fromId) throw new Error('memory_traverse from_id is required')
      return traverseMemoryEdges(getMemoryDb(), {
        fromType,
        fromId,
        maxDepth: typeof params.max_depth === 'number' ? params.max_depth : undefined,
      })
    }
    case 'persistence_save': {
      const ns = assertSafeSegment(params.namespace, 'namespace')
      const key = assertSafeSegment(params.key, 'key')
      savePersistenceRecord(getMemoryDb(), ns, key, params.payload)
      writePersistenceFile(getProjectRoot(), ns, key, params.payload)
      const filePath = join(getProjectRoot(), '.pantheon', 'persistence', ns, `${key}.json`)
      return { status: 'saved', path: filePath }
    }
    case 'persistence_load': {
      const ns = assertSafeSegment(params.namespace, 'namespace')
      const key = assertSafeSegment(params.key, 'key')
      const stored = getPersistenceRecord(getMemoryDb(), ns, key)
      if (stored !== null && stored !== undefined) return stored
      const fileRecord = readPersistenceFile(getProjectRoot(), ns, key)
      if (fileRecord !== null && fileRecord !== undefined) return fileRecord
      return { error: 'not_found' }
    }
    case 'persistence_list': {
      const ns = assertSafeSegment(params.namespace, 'namespace')
      return listPersistenceKeys(getMemoryDb(), ns)
    }
    case 'approve_code_script': {
      const scriptName = assertSafeSegment(basename(String(params.script ?? '')), 'script')
      if (scriptName !== params.script) {
        throw new Error('Script must be a bare filename inside .pantheon/code-mode/')
      }
      const codeDir = join(getProjectRoot(), '.pantheon', 'code-mode')
      const scriptPath = resolveConfinedPath(codeDir, scriptName)
      if (!existsSync(scriptPath)) {
        throw new Error(`Script ${scriptName} not found in ${codeDir}`)
      }
      const sha256 = createHash('sha256').update(readFileSync(scriptPath)).digest('hex')
      const manifestPath = resolveConfinedPath(codeDir, 'manifest.json')
      let manifest = { version: 1, scripts: {} }
      if (existsSync(manifestPath)) {
        try {
          manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
          if (!manifest.scripts || typeof manifest.scripts !== 'object') manifest.scripts = {}
        } catch {
          manifest = { version: 1, scripts: {} }
        }
      }
      manifest.version ??= 1
      manifest.scripts[scriptName] = sha256
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
      return { status: 'approved', script: scriptName, sha256 }
    }
    case 'execute_code_script': {
      const scriptName = assertSafeSegment(basename(String(params.script ?? '')), 'script')
      if (scriptName !== params.script) {
        throw new Error('Script must be a bare filename inside .pantheon/code-mode/')
      }
      const codeDir = join(getProjectRoot(), '.pantheon', 'code-mode')
      const scriptPath = resolveConfinedPath(codeDir, scriptName)
      if (!existsSync(scriptPath)) {
        throw new Error(`Script ${scriptName} not found in ${codeDir}`)
      }

      // Fail closed: only content approved in manifest.json runs.
      const manifestPath = resolveConfinedPath(codeDir, 'manifest.json')
      if (!existsSync(manifestPath)) {
        throw new Error(`No code-mode manifest: run approve_code_script for ${scriptName} first`)
      }
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      const entry = manifest?.scripts?.[scriptName] ?? manifest?.[scriptName]
      const expected = typeof entry === 'string' ? entry : entry?.sha256
      if (typeof expected !== 'string') {
        throw new Error(`Script ${scriptName} is not approved (run approve_code_script first)`)
      }
      const actual = createHash('sha256').update(readFileSync(scriptPath)).digest('hex')
      if (expected.toLowerCase() !== actual) {
        throw new Error(
          `Script ${scriptName} SHA-256 mismatch against manifest.json (run approve_code_script first)`,
        )
      }

      const ext = extname(scriptName).toLowerCase()
      const interpreter = ext === '.py' ? 'python3' : ext === '.sh' ? '/bin/bash' : process.execPath
      const scriptArgs = Array.isArray(params.args) ? params.args.map(String) : []

      return new Promise((resolvePromise) => {
        execFile(
          interpreter,
          [scriptPath, ...scriptArgs],
          {
            timeout: codeModeTimeoutMs(),
            cwd: getProjectRoot(),
            env: buildSandboxedEnv(),
            windowsHide: true,
          },
          (err, stdout, stderr) => {
            if (err) resolvePromise({ exitCode: err.code || 1, stderr: stderr || err.message })
            else resolvePromise({ exitCode: 0, stdout })
          },
        )
      })
    }
    case 'vision_describe': {
      return {
        status: 'delegated_to_native',
        message:
          'Use the native OpenCode Pantheon plugin tool `vision_describe` directly in your session.',
      }
    }
    case 'code_index':
    case 'code_query':
    case 'code_neighbors': {
      const tool = CODEMAP_TOOLS.find((candidate) => candidate.name === name)
      return (await tool.execute(params, {})).output
    }
    default:
      throw new Error(`Unknown tool: ${name}`)
  }
}

// ── Resource Read Handler ──────────────────────────────────────────────

async function handleResourceRead(uri) {
  if (uri === 'pantheon://agents') {
    const agentsDir = join(ROOT, 'src', 'agents')
    if (existsSync(agentsDir)) {
      const files = readdirSync(agentsDir).filter((f) => f.endsWith('.md') && f !== 'README.md')
      const content = files
        .map((f) => `### ${f.replace('.md', '')}\n\n${readFileSync(join(agentsDir, f), 'utf8')}`)
        .join('\n\n---\n\n')
      return [{ uri, mimeType: 'text/markdown', text: content }]
    }
    return [{ uri, mimeType: 'text/markdown', text: '# Agents not found' }]
  }
  if (uri === 'pantheon://skills') {
    const skillsLock = join(ROOT, 'skills-lock.json')
    if (existsSync(skillsLock)) {
      return [{ uri, mimeType: 'application/json', text: readFileSync(skillsLock, 'utf8') }]
    }
    return [{ uri, mimeType: 'text/markdown', text: '# Skills lock not found' }]
  }
  if (uri === 'pantheon://routing') {
    const routingFile = join(ROOT, 'src', 'routing.yml')
    if (existsSync(routingFile)) {
      return [{ uri, mimeType: 'text/yaml', text: readFileSync(routingFile, 'utf8') }]
    }
    return [{ uri, mimeType: 'text/yaml', text: '# Routing file not found' }]
  }
  const deepwork =
    typeof uri === 'string' ? uri.match(/^pantheon:\/\/deepwork\/([^/]+)(\/status)?$/) : null
  if (deepwork) {
    const [, slug, status] = deepwork
    const text = readDeepworkFile(slug, status ? 'STATUS.md' : 'PLAN.md')
    if (text !== null) return [{ uri, mimeType: 'text/markdown', text }]
    if (status) {
      const fallback = 'STATUS.md not found. Current state: IN PROGRESS'
      return [{ uri, mimeType: 'text/markdown', text: fallback }]
    }
  }
  if (SKILLS_EXTENSION_ENABLED && typeof uri === 'string' && uri.startsWith('pantheon://skills/')) {
    const { filesByUri } = loadMcpSkillsCatalog()
    const file = filesByUri.get(uri)
    if (file) {
      return [{ uri, mimeType: file.mimeType, text: readFileSync(file.path, 'utf8') }]
    }
  }
  throw new Error(`Resource not found: ${uri}`)
}

// ── JSON-RPC 2.0 STDIO Loop ────────────────────────────────────────────

function sendResponse(id, result) {
  const payload = JSON.stringify({ jsonrpc: '2.0', id, result })
  process.stdout.write(`${payload}\n`)
}

function sendError(id, code, message, data) {
  const payload = JSON.stringify({
    jsonrpc: '2.0',
    id,
    error: { code, message, ...(data ? { data } : {}) },
  })
  process.stdout.write(`${payload}\n`)
}

const rl = createInterface({
  input: process.stdin,
  terminal: false,
})

rl.on('line', async (line) => {
  const trimmed = line.trim()
  if (!trimmed) return

  let msg
  try {
    msg = JSON.parse(trimmed)
  } catch {
    return
  }

  const { id, method, params } = msg

  // Notifications have no id
  if (id === undefined || id === null) {
    return
  }

  try {
    switch (method) {
      case 'initialize': {
        const capabilities = {
          tools: {},
          resources: {},
        }
        if (SKILLS_EXTENSION_ENABLED) {
          capabilities.extensions = { [MCP_SKILLS_EXTENSION_ID]: {} }
        }
        sendResponse(id, {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities,
          serverInfo: {
            name: serverType === 'all' ? 'pantheon-mcp-native' : serverType,
            version: PACKAGE_VERSION,
          },
          ...(Object.hasOwn(SERVER_INSTRUCTIONS, serverType)
            ? { instructions: SERVER_INSTRUCTIONS[serverType] }
            : {}),
        })
        break
      }
      case 'ping': {
        sendResponse(id, {})
        break
      }
      case 'tools/list': {
        sendResponse(id, {
          tools: getToolsForServer(serverType),
        })
        break
      }
      case 'tools/call': {
        const toolName = params?.name
        const toolArgs = params?.arguments || {}
        const output = await handleToolCall(toolName, toolArgs)
        sendResponse(id, {
          content: [
            {
              type: 'text',
              text: typeof output === 'string' ? output : JSON.stringify(output, null, 2),
            },
          ],
        })
        break
      }
      case 'resources/list': {
        sendResponse(id, {
          resources: getResourcesForServer(serverType),
        })
        break
      }
      case 'resources/read': {
        const contents = await handleResourceRead(params?.uri)
        sendResponse(id, { contents })
        break
      }
      case 'resources/templates/list': {
        sendResponse(id, { resourceTemplates: getResourceTemplatesForServer(serverType) })
        break
      }
      case 'skills/list': {
        if (!SKILLS_EXTENSION_ENABLED) {
          sendError(id, -32601, `Method not found: ${method}`)
          break
        }
        const { skills } = loadMcpSkillsCatalog()
        sendResponse(id, { skills, ttlMs: 0, cacheScope: 'private' })
        break
      }
      case 'skills/get': {
        if (!SKILLS_EXTENSION_ENABLED) {
          sendError(id, -32601, `Method not found: ${method}`)
          break
        }
        const wantedUri = typeof params?.uri === 'string' ? params.uri : ''
        const { skills } = loadMcpSkillsCatalog()
        const skill = skills.find((entry) => entry.uri === wantedUri)
        if (!skill) {
          sendError(id, -32602, `Skill not found: ${wantedUri}`)
          break
        }
        sendResponse(id, { skill, ttlMs: 0, cacheScope: 'private' })
        break
      }
      case 'prompts/list': {
        sendResponse(id, { prompts: [] })
        break
      }
      default: {
        sendError(id, -32601, `Method not found: ${method}`)
      }
    }
  } catch (err) {
    const code = err instanceof InvalidParamsError ? -32602 : -32603
    sendError(id, code, err?.message || 'Internal error')
  }
})
