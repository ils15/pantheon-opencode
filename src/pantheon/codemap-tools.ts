/**
 * Native In-Process Codebase Structural Graph & Symbol Indexer (`codemap-tools.ts`).
 *
 * Replaces the legacy Python `mcp_codemap_module.py` with a fast, polyglot
 * TypeScript symbol and dependency graph indexer backed by `node:sqlite`.
 * Extracts functions, methods, classes, interfaces and types from TypeScript,
 * JavaScript, Python, Go and Rust, and who imports or extends whom from the
 * first three.
 *
 * `code_query` and `code_neighbors` bring the map up to date before they answer:
 * an empty map used to look the same as "this symbol does not exist".
 *
 * @module pantheon/codemap-tools
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { extname, join, posix, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createHostBreaks, listSourceFiles, MAX_SOURCE_BYTES, plainFile } from './source-files.ts'
import { resolveToolCwd } from './tool-context.ts'
import type { PantheonToolDef, PantheonToolResult } from './tools.ts'

export interface CodeEntity {
  readonly name: string
  readonly kind: 'function' | 'method' | 'class' | 'interface' | 'type' | 'variable'
  readonly file: string
  readonly line: number
  readonly signature: string
}

export interface CodeRelation {
  readonly source: string
  readonly target: string
  readonly kind: 'imports' | 'extends'
  readonly file: string
  readonly line: number
  /** Imports only: the file asked for, without extension. A leading `/` is the project root. */
  readonly path?: string
  /** Imports only: the names brought in. */
  readonly names?: readonly string[]
}

const SUPPORTED_EXT_LANG: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
}
const SOURCE_EXTENSIONS: ReadonlySet<string> = new Set(Object.keys(SUPPORTED_EXT_LANG))

const codemapDbCache = new Map<string, DatabaseSync>()

/** Raise it when the tables or the extraction change: an older map is thrown away and built again. */
const MAP_VERSION = 1

/** Up to 2.12 the map lived beside the user's memories; it only takes up space there now. */
function dropOldMap(workspaceDir: string): void {
  const memory = join(workspaceDir, '.pantheon', 'memory', 'memory.db')
  if (!existsSync(memory)) return
  const db = new DatabaseSync(memory, { timeout: 1_000 })
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'code_files'").get()) return
    db.exec(
      'DROP TABLE IF EXISTS code_entities; DROP TABLE IF EXISTS code_relations; DROP TABLE IF EXISTS code_files;',
    )
  } finally {
    db.close()
  }
}

function getCodemapDb(workspaceDir: string): DatabaseSync {
  const cacheDir = join(workspaceDir, '.pantheon', 'cache')
  mkdirSync(cacheDir, { recursive: true })
  const canonicalBase = realpathSync(cacheDir)
  if (!canonicalBase.startsWith(`${realpathSync(workspaceDir)}${sep}`)) {
    throw new Error('Path traversal denied for codemap database')
  }
  const dbPath = join(canonicalBase, 'code-map.db')
  const cached = codemapDbCache.get(dbPath)
  if (cached && existsSync(dbPath)) return cached

  const db = new DatabaseSync(dbPath, { timeout: 5_000 })
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as {
    user_version: number
  }
  if (version !== MAP_VERSION) {
    inTransaction(db, () => {
      db.exec(`
        DROP TABLE IF EXISTS entities; DROP TABLE IF EXISTS relations; DROP TABLE IF EXISTS files;
        CREATE TABLE files (
          id INTEGER PRIMARY KEY,
          path TEXT NOT NULL UNIQUE,
          hash TEXT NOT NULL,
          stamp TEXT NOT NULL
        );
        CREATE TABLE entities (
          file INTEGER NOT NULL,
          name TEXT NOT NULL,
          kind TEXT NOT NULL,
          line INTEGER NOT NULL,
          signature TEXT NOT NULL
        );
        CREATE INDEX entities_file ON entities(file);
        CREATE TABLE relations (
          file INTEGER NOT NULL,
          line INTEGER NOT NULL,
          kind TEXT NOT NULL,
          source TEXT,
          target TEXT NOT NULL,
          path TEXT,
          names TEXT
        );
        CREATE INDEX relations_file ON relations(file);
        CREATE INDEX relations_path ON relations(path) WHERE path IS NOT NULL;
        PRAGMA user_version = ${MAP_VERSION};
      `)
    })
    try {
      dropOldMap(workspaceDir)
    } catch {
      // Memory busy or unreadable: the leftover tables harm nothing.
    }
  }
  codemapDbCache.set(dbPath, db)
  return db
}

const JS_EXTENSION = /\.(?:[cm]?[jt]s|[jt]sx)$/
const JS_IMPORT =
  /^[ \t]*(?:import\s+(?:type\s+)?(?:([^'"`;()]{1,4000}?)\s*from\s*)?|export\s+(?:type\s+)?(\*(?:\s+as\s+[\w$]+)?|\{[^}'"`]{0,4000}\})\s*from\s*)['"]([^'"\n]+)['"]|\b(?:require|import)\(\s*['"]([^'"\n]+)['"]\s*\)/gm
const NOT_A_METHOD: ReadonlySet<string> = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'function',
  'return',
  'with',
  'constructor',
])

/** The file an import asks for, without extension; `undefined` for a package. */
function importedPath(fromFile: string, specifier: string): string | undefined {
  const bare = specifier.split('?')[0] ?? specifier
  const relativeTo = /^\.{1,2}(?:\/|$)/.test(bare)
  if (!relativeTo && !bare.includes('/')) return undefined
  const path = relativeTo
    ? posix.join('/', posix.dirname(fromFile), bare)
    : bare.replace(/^[@~#]?\//, '')
  return path.replace(JS_EXTENSION, '').replace(/\/index$/, '')
}

function importedNames(clause: string | undefined): string[] {
  if (clause === undefined) return []
  return clause
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    .split(/[{},]/)
    .map((part) => part.trim().replace(/^type\s+/, ''))
    .map((part) => (part.startsWith('*') ? '' : (part.split(/\s+as\s+/)[0] ?? '')))
    .filter((name) => /^[\w$]+$/.test(name))
}

function lineCounter(content: string): (offset: number) => number {
  let line = 1
  let from = 0
  return (offset) => {
    for (let at = content.indexOf('\n', from); at !== -1 && at < offset; ) {
      line += 1
      from = at + 1
      at = content.indexOf('\n', from)
    }
    return line
  }
}

function jsImports(relPath: string, content: string): CodeRelation[] {
  const relations: CodeRelation[] = []
  const lineAt = lineCounter(content)
  for (const match of content.matchAll(JS_IMPORT)) {
    const target = match[3] ?? match[4]
    if (target === undefined) continue
    const start = match.index + (match[0].length - match[0].trimStart().length)
    const path = importedPath(relPath, target)
    relations.push({
      source: relPath,
      target,
      kind: 'imports',
      file: relPath,
      line: lineAt(start),
      names: importedNames(match[1] ?? match[2]),
      ...(path === undefined ? {} : { path }),
    })
  }
  return relations
}

/** `a.b` is a path from some root; each leading dot of `..a` climbs one folder. */
function pythonPath(fromFile: string, module: string): string {
  const dots = /^\.*/.exec(module)?.[0].length ?? 0
  const rest = module.slice(dots).replaceAll('.', '/')
  if (dots === 0) return rest
  return posix.join('/', posix.dirname(fromFile), '../'.repeat(dots - 1), rest)
}

/** `name(args) {` with the parentheses closed on the line: a call with a callback never fits. */
function methodName(trimmed: string): string | undefined {
  if (!trimmed.endsWith('{')) return undefined
  const head =
    /^(?:(?:public|private|protected|static|async|override|abstract|get|set)\s+)*\*?([A-Za-z_$#][\w$]*)\s*(?:<[^()]*>)?\(/.exec(
      trimmed,
    )
  if (!head?.[1] || NOT_A_METHOD.has(head[1])) return undefined
  let depth = 1
  let at = head[0].length
  for (; at < trimmed.length && depth > 0; at += 1) {
    if (trimmed[at] === '(') depth += 1
    else if (trimmed[at] === ')') depth -= 1
  }
  return depth === 0 && /^\s*(?::.*)?\{$/.test(trimmed.slice(at)) ? head[1] : undefined
}

export function extractSymbolsAndRelations(
  relPath: string,
  content: string,
  language: string,
): { entities: CodeEntity[]; relations: CodeRelation[] } {
  const entities: CodeEntity[] = []
  const script = language === 'typescript' || language === 'javascript'
  const relations: CodeRelation[] = script ? jsImports(relPath, content) : []
  const lines = content.split(/\r?\n/)

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i] ?? ''
    const trimmed = rawLine.trim()
    const lineNo = i + 1
    if (
      !trimmed ||
      trimmed.startsWith('//') ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('*')
    ) {
      continue
    }

    if (script) {
      const fnMatch =
        trimmed.match(
          /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[(<]/,
        ) ??
        (/^\s/.test(rawLine)
          ? null
          : trimmed.match(
              /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*$|\([^)]*\)[^=;]*=>|<|[\w$]+\s*=>)/,
            ))
      if (fnMatch?.[1]) {
        entities.push({
          name: fnMatch[1],
          kind: 'function',
          file: relPath,
          line: lineNo,
          signature: trimmed.slice(0, 120),
        })
        continue
      }
      const classMatch = trimmed.match(
        /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)(?:<.*?>)?(?:\s+extends\s+([A-Za-z_$][\w$.]*))?/,
      )
      if (classMatch?.[1]) {
        entities.push({
          name: classMatch[1],
          kind: 'class',
          file: relPath,
          line: lineNo,
          signature: trimmed.slice(0, 120),
        })
        if (classMatch[2]) {
          relations.push({
            source: classMatch[1],
            target: classMatch[2],
            kind: 'extends',
            file: relPath,
            line: lineNo,
          })
        }
        continue
      }
      const ifaceMatch = trimmed.match(
        /^(?:export\s+)?(?:declare\s+)?(?:const\s+)?(interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
      )
      if (ifaceMatch?.[1] && ifaceMatch[2]) {
        entities.push({
          name: ifaceMatch[2],
          kind: ifaceMatch[1] === 'interface' ? 'interface' : 'type',
          file: relPath,
          line: lineNo,
          signature: trimmed.slice(0, 120),
        })
        continue
      }
      const constMatch = trimmed.match(/^export\s+(?:const|let)\s+([A-Za-z_$][\w$]*)\s*[:=]/)
      if (constMatch?.[1]) {
        entities.push({
          name: constMatch[1],
          kind: 'variable',
          file: relPath,
          line: lineNo,
          signature: trimmed.slice(0, 120),
        })
        continue
      }
      const method = /^\s/.test(rawLine) ? methodName(trimmed) : undefined
      if (method !== undefined) {
        entities.push({
          name: method,
          kind: 'method',
          file: relPath,
          line: lineNo,
          signature: trimmed.slice(0, 120),
        })
      }
    } else if (language === 'python') {
      const defMatch = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/)
      if (defMatch?.[1]) {
        entities.push({
          name: defMatch[1],
          kind: 'function',
          file: relPath,
          line: lineNo,
          signature: trimmed.slice(0, 120),
        })
        continue
      }
      const pyClassMatch = trimmed.match(/^class\s+([A-Za-z_]\w*)(?:\(([^)]+)\))?:/)
      if (pyClassMatch?.[1]) {
        entities.push({
          name: pyClassMatch[1],
          kind: 'class',
          file: relPath,
          line: lineNo,
          signature: trimmed.slice(0, 120),
        })
        if (pyClassMatch[2]) {
          relations.push({
            source: pyClassMatch[1],
            target: pyClassMatch[2].split(',')[0]?.trim() ?? pyClassMatch[2],
            kind: 'extends',
            file: relPath,
            line: lineNo,
          })
        }
        continue
      }
      const from = /^from\s+([\w.]+)\s+import\s+\(?\s*([^)#]*)/.exec(trimmed)
      const modules = from?.[1]
        ? [from[1]]
        : (/^import\s+([\w., ]+)/.exec(trimmed)?.[1] ?? '').split(',')
      const names = (from?.[2] ?? '')
        .split(',')
        .map((name) => name.trim().split(/\s+as\s+/)[0] ?? '')
        .filter((name) => /^\w+$/.test(name))
      for (const entry of modules) {
        const module = entry.trim().split(/\s+as\s+/)[0] ?? ''
        if (!module) continue
        relations.push({
          source: relPath,
          target: module,
          kind: 'imports',
          file: relPath,
          line: lineNo,
          path: pythonPath(relPath, module),
          names,
        })
      }
    } else if (language === 'go') {
      const goFnMatch = trimmed.match(/^func\s+(?:\([^)]+\)\s+)?([A-Za-z_]\w*)\s*\(/)
      if (goFnMatch?.[1]) {
        entities.push({
          name: goFnMatch[1],
          kind: 'function',
          file: relPath,
          line: lineNo,
          signature: trimmed.slice(0, 120),
        })
      }
      const goType = trimmed.match(/^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)\b/)
      if (goType?.[1]) {
        entities.push({
          name: goType[1],
          kind: 'type',
          file: relPath,
          line: lineNo,
          signature: trimmed.slice(0, 120),
        })
      }
    } else if (language === 'rust') {
      const rsType = trimmed.match(
        /^(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+([A-Za-z_]\w*)/,
      )
      if (rsType?.[1]) {
        entities.push({
          name: rsType[1],
          kind: 'type',
          file: relPath,
          line: lineNo,
          signature: trimmed.slice(0, 120),
        })
      }
      const rsFnMatch = trimmed.match(
        /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/,
      )
      if (rsFnMatch?.[1]) {
        entities.push({
          name: rsFnMatch[1],
          kind: 'function',
          file: relPath,
          line: lineNo,
          signature: trimmed.slice(0, 120),
        })
      }
    }
  }

  return { entities, relations }
}

function jsonResult(payload: unknown): PantheonToolResult {
  return { output: JSON.stringify(payload) }
}

interface MapRefresh {
  readonly indexed: number
  readonly skipped: number
  readonly pruned: number
  readonly entities: number
  readonly relations: number
  /** Files left out because they are over {@link MAX_SOURCE_BYTES}. */
  readonly tooLarge: number
  readonly truncated: boolean
}

interface MappedFile {
  readonly file: string
  readonly hash: string
  readonly stamp: string
  /** `undefined` when only the date changed. */
  readonly symbols?: ReturnType<typeof extractSymbolsAndRelations>
}

const FILES_PER_SAVE = 100

function saveMappedFiles(db: DatabaseSync, batch: readonly MappedFile[]): void {
  if (batch.length === 0) return
  const addFile = db.prepare(
    `INSERT INTO files (path, hash, stamp) VALUES (?, ?, ?)
     ON CONFLICT(path) DO UPDATE SET hash = excluded.hash, stamp = excluded.stamp RETURNING id`,
  )
  const dropEntities = db.prepare('DELETE FROM entities WHERE file = ?')
  const dropRelations = db.prepare('DELETE FROM relations WHERE file = ?')
  const addEntity = db.prepare(
    'INSERT INTO entities (file, name, kind, line, signature) VALUES (?, ?, ?, ?, ?)',
  )
  const addRelation = db.prepare(
    'INSERT INTO relations (file, line, kind, source, target, path, names) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
  inTransaction(db, () => {
    for (const { file, hash, stamp, symbols } of batch) {
      const { id } = addFile.get(file, hash, stamp) as { id: number }
      if (!symbols) continue
      dropEntities.run(id)
      dropRelations.run(id)
      for (const e of symbols.entities) addEntity.run(id, e.name, e.kind, e.line, e.signature)
      for (const r of symbols.relations) {
        const names = r.names?.length ? `,${r.names.join(',')},` : null
        const source = r.source === file ? null : r.source
        addRelation.run(id, r.line, r.kind, source, r.target, r.path ?? null, names)
      }
    }
  })
}

function inTransaction(db: DatabaseSync, work: () => void): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    work()
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function forgetFiles(db: DatabaseSync, ids: readonly number[]): void {
  if (ids.length === 0) return
  inTransaction(db, () => {
    for (const from of ['entities WHERE file', 'relations WHERE file', 'files WHERE id']) {
      const drop = db.prepare(`DELETE FROM ${from} = ?`)
      for (const id of ids) drop.run(id)
    }
  })
}

/** Reads what changed under `scope` into the map. Other conversations keep running meanwhile. */
async function refreshCodeMap(
  db: DatabaseSync,
  root: string,
  scope: string,
  force: boolean,
): Promise<MapRefresh> {
  const pause = createHostBreaks()
  const { files, truncated } = await listSourceFiles(root, scope, SOURCE_EXTENSIONS)
  const known = new Map(
    (
      db.prepare('SELECT id, path, hash, stamp FROM files').all() as Array<{
        id: number
        path: string
        hash: string
        stamp: string
      }>
    ).map((row) => [row.path, row]),
  )
  const kept = new Set<string>()
  let batch: MappedFile[] = []
  const save = (): void => {
    saveMappedFiles(db, batch)
    batch = []
  }
  let indexed = 0
  let skipped = 0
  let entities = 0
  let relations = 0
  let tooLarge = 0
  for (const file of files) {
    await pause()
    const path = join(root, file)
    const found = plainFile(path)
    if (!found) continue
    if (found.size > MAX_SOURCE_BYTES) {
      tooLarge += 1
      continue
    }
    kept.add(file)
    const stamp = `${found.mtimeMs}:${found.size}`
    const before = known.get(file)
    if (!force && before?.stamp === stamp) {
      skipped += 1
      continue
    }
    const content = readFileSync(path, 'utf8')
    const hash = createHash('sha256').update(content).digest('hex')
    const language = SUPPORTED_EXT_LANG[extname(file).toLowerCase()] ?? ''
    if (!force && before?.hash === hash) {
      batch.push({ file, hash, stamp })
      skipped += 1
    } else {
      const symbols = extractSymbolsAndRelations(file, content, language)
      batch.push({ file, hash, stamp, symbols })
      indexed += 1
      entities += symbols.entities.length
      relations += symbols.relations.length
    }
    if (batch.length >= FILES_PER_SAVE) save()
  }
  save()
  const inScope = (file: string): boolean =>
    scope === '.' || file === scope || file.startsWith(`${scope}/`)
  const gone = [...known.values()]
    .filter(({ path }) => inScope(path) && !kept.has(path))
    .map(({ id }) => id)
  forgetFiles(db, gone)
  return { indexed, skipped, pruned: gone.length, entities, relations, tooLarge, truncated }
}

const refreshing = new Map<string, Promise<MapRefresh>>()

/** The map of the whole project, up to date. Calls made at the same time share one scan. */
async function currentMap(
  root: string,
): Promise<{ db: DatabaseSync; coverage: Record<string, unknown> }> {
  const db = getCodemapDb(root)
  let running = refreshing.get(root)
  if (!running) {
    running = refreshCodeMap(db, root, '.', false).finally(() => refreshing.delete(root))
    refreshing.set(root, running)
  }
  const { truncated } = await running
  const { files } = db.prepare('SELECT COUNT(*) AS files FROM files').get() as {
    files: number
  }
  return { db, coverage: { filesInMap: files, ...(truncated ? { truncated: true } : {}) } }
}

/** Every way an import may name this file: from the root, or by the end of its path. */
function importPathsOf(file: string): string[] {
  const ext = extname(file).toLowerCase()
  const bare = file.slice(0, file.length - ext.length).replace(/\/(?:index|__init__)$/, '')
  const parts = bare.split('/')
  const shortest = ext === '.py' ? 1 : 2
  const ends = parts
    .slice(0, Math.max(0, parts.length - shortest + 1))
    .map((_, i) => parts.slice(i).join('/'))
  return [`/${bare}`, ...ends]
}

const NEIGHBOR_LIMIT = 50

interface Edges {
  readonly shown: unknown[]
  readonly total: number
}

function edges(db: DatabaseSync, where: string, values: readonly string[]): Edges {
  const from = `FROM relations JOIN files ON files.id = relations.file WHERE ${where}`
  const { total } = db.prepare(`SELECT COUNT(*) AS total ${from}`).get(...values) as {
    total: number
  }
  const shown = db
    .prepare(
      `SELECT COALESCE(source, files.path) AS source, target, kind, files.path AS file, line
       ${from} ORDER BY kind, files.path, line LIMIT ${NEIGHBOR_LIMIT}`,
    )
    .all(...values)
  return { shown, total }
}

const NO_EDGES: Edges = { shown: [], total: 0 }

function outgoingEdges(db: DatabaseSync, target: string, isFile: boolean): Edges {
  return edges(db, isFile ? 'files.path = ?' : 'source = ?', [target])
}

function incomingEdges(db: DatabaseSync, target: string, isFile: boolean): Edges {
  if (isFile) {
    const paths = importPathsOf(target)
    const holes = paths.map(() => '?').join(', ')
    return edges(db, `relations.path IN (${holes}) AND files.path <> ?`, [...paths, target])
  }
  return edges(db, "(target = ? OR names LIKE ? ESCAPE '\\')", [
    target,
    `%,${target.replace(/[\\%_]/g, '\\$&')},%`,
  ])
}

export function createCodemapTools(fallbackDir?: string): PantheonToolDef[] {
  const rootOf = (context: unknown): string => realpathSync(resolveToolCwd(context, fallbackDir))
  const answer = async (work: () => Promise<unknown>): Promise<PantheonToolResult> => {
    try {
      return jsonResult(await work())
    } catch (err) {
      return jsonResult({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return [
    {
      name: 'code_index',
      description:
        'Build the code map again, for the whole project or one folder. Rarely needed: code_query ' +
        'and code_neighbors already bring the map up to date before they answer.',
      input: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: {
            type: 'string',
            description:
              'Optional relative subdirectory or file path within the workspace to index',
          },
          force: { type: 'boolean', description: 'Read every file again, even unchanged ones' },
        },
      },
      output: {},
      execute: (input, context) =>
        answer(async () => {
          const root = rootOf(context)
          const asked =
            typeof input.path === 'string' && input.path.trim() ? input.path.trim() : '.'
          const target = resolve(root, asked)
          if (target !== root && !target.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)) {
            return { ok: false, error: 'path escapes workspace root' }
          }
          if (!existsSync(target)) return { ok: false, error: `path not found: ${asked}` }
          const scope = relative(root, target).replace(/\\/g, '/') || '.'
          return {
            ok: true,
            ...(await refreshCodeMap(getCodemapDb(root), root, scope, input.force === true)),
          }
        }),
    },
    {
      name: 'code_query',
      description:
        'Find where a function, method, class, interface or type is defined, by name or part of it. ' +
        'Covers TypeScript, JavaScript, Python, Go and Rust; files git ignores are left out.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['query'],
        properties: {
          query: { type: 'string', description: 'Symbol name or substring to search for' },
          kind: {
            type: 'string',
            description: 'Optional filter: function, method, class, interface, type, variable',
          },
          limit: { type: 'number', description: 'Max results (default 25)' },
        },
      },
      output: {},
      execute: (input, context) =>
        answer(async () => {
          const q = typeof input.query === 'string' ? input.query.trim() : ''
          if (!q) return { ok: false, error: 'query is required', results: [] }
          const limit =
            typeof input.limit === 'number' && Number.isFinite(input.limit) && input.limit > 0
              ? Math.min(Math.floor(input.limit), 100)
              : 25
          const { db, coverage } = await currentMap(rootOf(context))
          const escaped = q.replace(/[\\%_]/g, '\\$&')
          const kind = typeof input.kind === 'string' ? input.kind.trim() : ''
          const results = db
            .prepare(
              `SELECT name, kind, files.path AS file, line, signature
               FROM entities JOIN files ON files.id = entities.file
               WHERE name LIKE ? ESCAPE '\\' ${kind ? 'AND kind = ?' : ''}
               ORDER BY CASE WHEN name = ? THEN 0 WHEN name LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END, files.path, line
               LIMIT ?`,
            )
            .all(`%${escaped}%`, ...(kind ? [kind] : []), q, `${escaped}%`, limit)
          return { ok: true, count: results.length, results, ...coverage }
        }),
    },
    {
      name: 'code_neighbors',
      description:
        'For a file: what it imports and which files import it. For a symbol: which files import it, ' +
        'and which classes extend it. TypeScript, JavaScript and Python. For calls, use grep.',
      input: {
        type: 'object',
        additionalProperties: false,
        required: ['target'],
        properties: {
          target: { type: 'string', description: 'Symbol name or relative file path' },
          direction: {
            type: 'string',
            enum: ['both', 'outgoing', 'incoming'],
            description: 'Edge direction to traverse (default both)',
          },
        },
      },
      output: {},
      execute: (input, context) =>
        answer(async () => {
          const target = typeof input.target === 'string' ? input.target.trim() : ''
          if (!target) return { ok: false, error: 'target is required', neighbors: [] }
          const { db, coverage } = await currentMap(rootOf(context))
          const file = target.replace(/\\/g, '/').replace(/^\.\//, '')
          const isFile = db.prepare('SELECT 1 FROM files WHERE path = ?').get(file) !== undefined
          const name = isFile ? file : target
          const outgoing =
            input.direction === 'incoming' ? NO_EDGES : outgoingEdges(db, name, isFile)
          const incoming =
            input.direction === 'outgoing' ? NO_EDGES : incomingEdges(db, name, isFile)
          return {
            ok: true,
            target,
            outgoing: outgoing.shown,
            incoming: incoming.shown,
            // The lists stop at a limit; these say how many there really are.
            totals: { outgoing: outgoing.total, incoming: incoming.total },
            ...coverage,
          }
        }),
    },
  ]
}
