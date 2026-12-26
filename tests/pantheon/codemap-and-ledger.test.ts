import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createCodemapTools, extractSymbolsAndRelations } from '../../src/pantheon/codemap-tools.ts'
import { createStepLedgerTool } from '../../src/pantheon/step-ledger.ts'
import type { PantheonToolDef } from '../../src/pantheon/tools.ts'

async function callTool(
  tools: Map<string, PantheonToolDef>,
  name: string,
  input: Record<string, unknown>,
  ctx: unknown,
): Promise<Record<string, unknown>> {
  const tool = tools.get(name)
  assert.ok(tool, `expected tool ${name} to be registered`)
  const res = await tool.execute(input, ctx)
  return JSON.parse(res.output) as Record<string, unknown>
}

test('codemap tools index TypeScript and Python files, query symbols, and traverse neighbors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-codemap-'))
  try {
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(
      join(dir, 'src', 'auth.ts'),
      [
        "import { hashToken } from './crypto.ts'",
        'export interface AuthSession { id: string }',
        'export class SessionManager extends BaseManager {}',
        'export async function verifySessionToken(token: string): Promise<boolean> {',
        '  return Boolean(hashToken(token))',
        '}',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      join(dir, 'src', 'worker.py'),
      [
        'from services.queue import TaskQueue',
        'class JobRunner(BaseRunner):',
        '    pass',
        'async def run_batch_jobs(items):',
        '    return len(items)',
      ].join('\n'),
      'utf8',
    )

    const tools = new Map(createCodemapTools(dir).map((t) => [t.name, t]))
    const ctx = { directory: dir }

    const idxRes = await callTool(tools, 'code_index', {}, ctx)
    assert.equal(idxRes.ok, true)
    assert.equal(idxRes.indexed, 2)
    assert.ok((idxRes.entities as number) >= 5)

    // Second run without force skips unchanged hashes
    const idxSkip = await callTool(tools, 'code_index', {}, ctx)
    assert.equal(idxSkip.skipped, 2)

    const queryFn = await callTool(
      tools,
      'code_query',
      { query: 'verifySessionToken', kind: 'function' },
      ctx,
    )
    assert.equal(queryFn.ok, true)
    assert.equal(queryFn.count, 1)
    const fnResults = queryFn.results as Array<Record<string, unknown>>
    assert.equal(fnResults[0]?.file, 'src/auth.ts')

    const neighbors = await callTool(
      tools,
      'code_neighbors',
      { target: 'SessionManager', direction: 'outgoing' },
      ctx,
    )
    assert.equal(neighbors.ok, true)
    const outgoing = neighbors.outgoing as Array<Record<string, unknown>>
    assert.equal(outgoing[0]?.target, 'BaseManager')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('step-ledger enforces mechanical completion gate and invalidates verification on subsequent mutation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-step-ledger-'))
  try {
    const tool = createStepLedgerTool(dir)
    const tools = new Map([[tool.name, tool]])
    const ctx = { directory: dir }

    const init = await callTool(
      tools,
      'pantheon_step_ledger',
      {
        action: 'init_step',
        stepKey: 'step-1-auth',
        objective: 'Implement token verifier',
        agent: 'brontes',
      },
      ctx,
    )
    assert.equal(init.ok, true)

    // Cannot complete before verification
    const premature = await callTool(
      tools,
      'pantheon_step_ledger',
      { action: 'complete_step', stepKey: 'step-1-auth' },
      ctx,
    )
    assert.equal(premature.ok, false)

    // Record file mutation
    await callTool(
      tools,
      'pantheon_step_ledger',
      {
        action: 'record_mutation',
        stepKey: 'step-1-auth',
        files: ['src/auth.ts'],
      },
      ctx,
    )

    // Failed verification triggers ThemisReflexController retry directive
    const failedVerify = await callTool(
      tools,
      'pantheon_step_ledger',
      {
        action: 'record_verification',
        stepKey: 'step-1-auth',
        command: 'node --test tests/auth.test.mjs',
        exitCode: 1,
        durationMs: 120,
      },
      ctx,
    )
    assert.equal(failedVerify.ok, false)
    assert.equal((failedVerify.reflex as Record<string, unknown>).action, 'retry')

    // Passing verification mints a cryptographic receipt
    const passedVerify = await callTool(
      tools,
      'pantheon_step_ledger',
      {
        action: 'record_verification',
        stepKey: 'step-1-auth',
        command: 'node --test tests/auth.test.mjs',
        exitCode: 0,
        durationMs: 95,
      },
      ctx,
    )
    assert.equal(passedVerify.ok, true)
    assert.match(String(passedVerify.receiptId), /^rcpt_[0-9a-f]{16}$/)

    // Now complete_step succeeds
    const completed = await callTool(
      tools,
      'pantheon_step_ledger',
      { action: 'complete_step', stepKey: 'step-1-auth' },
      ctx,
    )
    assert.equal(completed.ok, true)
    assert.equal(completed.status, 'done')

    // Mutating files AFTER completion re-opens step and blocks completion until re-verified
    await new Promise((r) => setTimeout(r, 5))
    await callTool(
      tools,
      'pantheon_step_ledger',
      {
        action: 'record_mutation',
        stepKey: 'step-1-auth',
        files: ['src/auth.ts'],
      },
      ctx,
    )
    const blockedAfterMutate = await callTool(
      tools,
      'pantheon_step_ledger',
      { action: 'complete_step', stepKey: 'step-1-auth' },
      ctx,
    )
    assert.equal(blockedAfterMutate.ok, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('codemap prunes deleted files on query, neighbors, and re-index', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-codemap-prune-'))
  try {
    const fileA = join(dir, 'probe.mjs')
    const fileB = join(dir, 'probe.test.mjs')
    writeFileSync(fileA, 'export function orphanSum(a, b) { return a + b }\n', 'utf8')
    writeFileSync(fileB, "import { orphanSum } from './probe.mjs'\n", 'utf8')

    const tools = new Map(createCodemapTools(dir).map((t) => [t.name, t]))
    const ctx = { directory: dir }
    const idx1 = await callTool(tools, 'code_index', {}, ctx)
    assert.equal(idx1.indexed, 2)

    // Delete probe.mjs and probe.test.mjs from disk
    rmSync(fileA)
    rmSync(fileB)

    // Query and neighbors must prune missing files instead of returning stale symbols
    const q = await callTool(tools, 'code_query', { query: 'orphanSum' }, ctx)
    assert.equal(q.count, 0)
    assert.deepEqual(q.results, [])

    const n = await callTool(tools, 'code_neighbors', { target: 'probe.mjs' }, ctx)
    assert.deepEqual(n.outgoing, [])
    assert.deepEqual(n.incoming, [])

    // Re-create one file, delete it, then verify code_index reports pruned >= 1
    writeFileSync(fileA, 'export function orphanSum2(a, b) { return a + b }\n', 'utf8')
    await callTool(tools, 'code_index', {}, ctx)
    rmSync(fileA)
    const idx2 = await callTool(tools, 'code_index', {}, ctx)
    assert.equal(idx2.ok, true)
    assert.ok((idx2.pruned as number) >= 1, `expected pruned >= 1, got ${String(idx2.pruned)}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** A git project holding `files`, removed after `work`. */
async function inProject(
  files: Record<string, string>,
  work: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-codemap-project-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir })
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      writeFileSync(join(dir, file), content, 'utf8')
    }
    await work(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const files = (edges: unknown): string[] =>
  (edges as Array<{ file: string }>).map((edge) => edge.file)

test('a query finds a symbol past the 500th file, without an index call, and skips ignored files', async () => {
  const many = Object.fromEntries(
    Array.from({ length: 620 }, (_, i) => [`src/m${i}.ts`, `export function made${i}() {}\n`]),
  )
  await inProject(
    {
      ...many,
      'src/zz.ts': 'export function theLast() {}\n',
      '.gitignore': 'out/\n',
      'out/gen.ts': 'export function theLast() {}\n',
    },
    async (dir) => {
      const tools = new Map(createCodemapTools(dir).map((t) => [t.name, t]))
      const found = await callTool(tools, 'code_query', { query: 'theLast' }, { directory: dir })
      assert.deepEqual(files(found.results), ['src/zz.ts'])
      assert.equal(found.filesInMap, 621)
      writeFileSync(join(dir, 'src', 'zz.ts'), 'export function renamed() {}\n', 'utf8')
      const after = await callTool(tools, 'code_query', { query: 'renamed' }, { directory: dir })
      assert.equal(after.count, 1)
      assert.equal(existsSync(join(dir, '.pantheon', 'memory')), false)
    },
  )
})

test('neighbors name the files that import a file or a symbol, however the import is written', async () => {
  await inProject(
    {
      'src/auth/token.ts': 'export function verify() {}\nexport class Base {}\n',
      'src/auth/index.ts': "export { verify } from './token.js'\n",
      'src/app.ts': "import {\n  verify,\n  type Base as Root,\n} from './auth/token'\n",
      'src/alias.ts': "import * as all from '@/auth/token'\n",
      'src/lazy.js': "const t = await import('./auth/token.ts')\nconst u = require('./auth')\n",
      'other/token.ts': 'export const verify = 1\n',
      'other/near.ts': "import { nothing } from './token'\n",
      'py/pkg/queue.py': 'class Queue:\n    pass\n',
      'py/pkg/run.py': 'from .queue import Queue\nfrom pkg.queue import Queue as Q\n',
    },
    async (dir) => {
      const tools = new Map(createCodemapTools(dir).map((t) => [t.name, t]))
      const incoming = async (target: string): Promise<string[]> => {
        const near = await callTool(tools, 'code_neighbors', { target }, { directory: dir })
        assert.equal((near.totals as { incoming: number }).incoming, files(near.incoming).length)
        return files(near.incoming).sort()
      }
      assert.deepEqual(await incoming('src/auth/token.ts'), [
        'src/alias.ts',
        'src/app.ts',
        'src/auth/index.ts',
        'src/lazy.js',
      ])
      assert.deepEqual(await incoming('./src/auth/index.ts'), ['src/lazy.js'])
      assert.deepEqual(await incoming('other/token.ts'), ['other/near.ts'])
      assert.deepEqual(await incoming('verify'), ['src/app.ts', 'src/auth/index.ts'])
      assert.deepEqual(await incoming('Base'), ['src/app.ts'])
      assert.deepEqual(await incoming('py/pkg/queue.py'), ['py/pkg/run.py', 'py/pkg/run.py'])
    },
  )
})

test('methods, arrow functions, enums and Go and Rust types are found', () => {
  const names = (file: string, language: string, lines: string[]): string[] =>
    extractSymbolsAndRelations(file, lines.join('\n'), language).entities.map(
      (entity) => `${entity.kind} ${entity.name}`,
    )
  assert.deepEqual(
    names('a.ts', 'typescript', [
      'export class Store<T> extends Base<T> {',
      '  private async load(id: string, done: () => void): Promise<void> {',
      '    if (id) {',
      '    items.forEach((item) => {',
      '    describe("x", () => {',
      '  }',
      '}',
      'export const run = async (a: number) => a',
      'const pick = (a) => a',
      'export const LIMIT = 3',
      'export enum Kind {}',
      'export function make<T>(x: T) {}',
    ]),
    [
      'class Store',
      'method load',
      'function run',
      'function pick',
      'variable LIMIT',
      'type Kind',
      'function make',
    ],
  )
  assert.deepEqual(names('a.go', 'go', ['type Server struct {', 'func (s *Server) Run() {']), [
    'type Server',
    'function Run',
  ])
  assert.deepEqual(names('a.rs', 'rust', ['pub struct Node {', 'pub(crate) async fn go() {']), [
    'type Node',
    'function go',
  ])
})

test('an older map leaves the memory database, and the memories stay', async () => {
  await inProject({ 'a.ts': 'export function one() {}\n' }, async (dir) => {
    const memory = join(dir, '.pantheon', 'memory')
    mkdirSync(memory, { recursive: true })
    const old = new DatabaseSync(join(memory, 'memory.db'))
    old.exec(
      "CREATE TABLE code_files (path TEXT); CREATE TABLE code_entities (name TEXT); CREATE TABLE kept (note TEXT); INSERT INTO kept VALUES ('mine')",
    )
    old.close()
    const tools = new Map(createCodemapTools(dir).map((t) => [t.name, t]))
    await callTool(tools, 'code_query', { query: 'one' }, { directory: dir })
    const now = new DatabaseSync(join(memory, 'memory.db'))
    const tables = now.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    assert.deepEqual(
      tables.map((row) => row.name),
      ['kept'],
    )
    assert.equal(now.prepare('SELECT note FROM kept').get()?.note, 'mine')
    now.close()
  })
})
