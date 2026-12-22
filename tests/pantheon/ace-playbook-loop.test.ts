/**
 * ACE playbook loop (v2.8 PR4) — Reflector → Curator → Injector.
 *
 * Step N failure (via the existing `recordStrategyRunSafe` / Themis seams)
 * must produce one structured, curated delta in `.pantheon/playbooks/<stack>.md`
 * that step N+1 can inject into the DYNAMIC suffix only: the static KV-cache
 * prefix (identity/tools/conventions per prompt-cache-order.ts) is hashed
 * before/after and must not change.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildCompactionContext } from '../../src/pantheon/compaction-context.ts'
import {
  applyPlaybookDelta,
  buildPlaybookContextBlock,
  gcPlaybooks,
  getPlaybookExcerpt,
  reflectAndCurate,
  reflectOnFailure,
  withPlaybookInDynamicSuffix,
} from '../../src/pantheon/playbook-loop.ts'
import { buildPrefixCachedPrompt } from '../../src/pantheon/prompt-cache-order.ts'
import {
  attachThemisVerdictSafe,
  recordStrategyRunSafe,
} from '../../src/pantheon/strategy-store.ts'
import { createStrategyTool } from '../../src/pantheon/strategy-tool.ts'

const createdDirs: string[] = []
test.after(() => {
  for (const dir of createdDirs) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* open handles on some platforms */
    }
  }
})

function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-ace-'))
  createdDirs.push(dir)
  return dir
}

function playbookPath(ws: string, stack: string): string {
  return join(ws, '.pantheon', 'playbooks', `${stack}.md`)
}

function ruleLines(content: string): string[] {
  return content.split('\n').filter((l) => l.startsWith('- ['))
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')

test('step N failure produces curated delta injected at step N+1, static prefix hash unchanged', async () => {
  const ws = workspace()
  const layers = {
    identity: 'STATIC IDENTITY pantheon agents',
    tools: ['## Tool Specifications\npantheon_strategy'],
    conventions: ['## Project Standards & Gates\nTDD RED GREEN'],
    currentTurn: 'stepKey: step-2 objective: add feature',
  }
  const before = buildPrefixCachedPrompt(layers)
  const prefixHashBefore = sha(before.prompt.slice(0, before.prefixBoundaryIndex))

  // Step N: a test failure recorded through the existing safe seam.
  const recorded = recordStrategyRunSafe(ws, {
    strategyId: 'brontes:typescript',
    agent: 'brontes',
    success: false,
    taskType: 'typescript',
    stepKey: 'step-1',
    errorClass: 'test-failure',
    summary: 'tsx ace test failed: missing targeted slice',
    stack: 'typescript',
  })
  assert.equal(recorded.recorded, true)
  assert.equal(recorded.playbook?.applied, true, JSON.stringify(recorded))

  const file = playbookPath(ws, 'typescript')
  assert.ok(existsSync(file), 'curator must write .pantheon/playbooks/typescript.md')
  const content = readFileSync(file, 'utf8')
  assert.match(content, /^---\nstack: typescript\nstatus: /m)
  assert.match(content, /^maxLines: /m)
  assert.equal(ruleLines(content).length, 1)

  // Step N+1: injector returns a bounded excerpt; it lands in the dynamic
  // suffix (currentTurn) only — the invariant prefix bytes are identical.
  const excerpt = getPlaybookExcerpt(ws, { stack: 'typescript' })
  assert.ok(excerpt.length > 0)
  assert.match(excerpt, /targeted test slice/i)
  const after = buildPrefixCachedPrompt(withPlaybookInDynamicSuffix(layers, excerpt))
  assert.equal(after.prefixBoundaryIndex, before.prefixBoundaryIndex)
  assert.equal(sha(after.prompt.slice(0, after.prefixBoundaryIndex)), prefixHashBefore)
  assert.ok(after.prompt.includes(excerpt))
  assert.ok(after.prompt.indexOf(excerpt) >= after.prefixBoundaryIndex)

  // The same block survives compaction via the existing context seam.
  const blocks = await buildCompactionContext({
    playbooks: {
      enabled: true,
      load: async () => buildPlaybookContextBlock(ws, { stack: 'typescript' }),
    },
  })
  assert.ok(
    blocks.some((b) => b.includes('targeted test slice')),
    blocks.join('\n---\n'),
  )
})

test('Themis BLOCK via attachThemisVerdictSafe automatically reflects', () => {
  const ws = workspace()
  const rec = recordStrategyRunSafe(ws, {
    strategyId: 'brontes:typescript',
    agent: 'brontes',
    success: true,
    taskType: 'typescript',
    stepKey: 'step-block',
    stack: 'typescript',
  })
  assert.equal(rec.recorded, true)
  const attach = attachThemisVerdictSafe(ws, {
    verdict: 'BLOCK',
    stepKey: 'step-block',
    agent: 'brontes',
  })
  assert.equal(attach.attached, true, JSON.stringify(attach))
  assert.equal(attach.playbook?.applied, true, JSON.stringify(attach))
  assert.match(getPlaybookExcerpt(ws, { stack: 'typescript' }), /Themis BLOCK/i)
})

test('curator idempotence: same delta twice (and a token-identical variant) dedupes', () => {
  const ws = workspace()
  const delta = {
    stack: 'go',
    rule: 'Run targeted go test for the touched package',
    rootCause: 'full suite ran instead of slice',
    source: 'test-failure' as const,
  }
  const first = applyPlaybookDelta(ws, delta)
  const second = applyPlaybookDelta(ws, delta)
  const variant = applyPlaybookDelta(ws, {
    ...delta,
    rule: 'run targeted go test for the touched package!',
  })
  assert.equal(first.applied, true)
  assert.equal(second.deduplicated, true)
  assert.equal(variant.deduplicated, true)
  assert.equal(ruleLines(readFileSync(playbookPath(ws, 'go'), 'utf8')).length, 1)
})

test('GC caps: line cap keeps proven + newest, file cap drops oldest, gc prunes anti_pattern/expired', () => {
  const ws = workspace()
  applyPlaybookDelta(
    ws,
    {
      stack: 'rust',
      rule: 'PROVEN keep cargo clippy clean',
      rootCause: 'clippy gate',
      status: 'proven',
    },
    { maxLines: 12 },
  )
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
  for (let i = 0; i < 10; i += 1) {
    applyPlaybookDelta(
      ws,
      {
        stack: 'rust',
        rule: `candidate rule ${words[i]} distinct`,
        rootCause: `cause ${words[i]}`,
      },
      { maxLines: 12 },
    )
  }
  const rust = readFileSync(playbookPath(ws, 'rust'), 'utf8')
  assert.ok(
    rust.trimEnd().split('\n').length <= 12,
    `total lines ${rust.trimEnd().split('\n').length} > 12:\n${rust}`,
  )
  assert.match(rust, /PROVEN keep cargo clippy clean/)
  assert.match(rust, /candidate rule nine/)

  // File cap: oldest stack file is evicted.
  applyPlaybookDelta(ws, { stack: 'aaa', rule: 'aaa rule', rootCause: 'x' }, { maxFiles: 2 })
  applyPlaybookDelta(ws, { stack: 'bbb', rule: 'bbb rule', rootCause: 'x' }, { maxFiles: 2 })
  const files = readdirSync(join(ws, '.pantheon', 'playbooks')).sort()
  assert.equal(files.length, 2, files.join(','))
  assert.ok(files.includes('bbb.md'))

  // Expired + anti-pattern pruning.
  const ws2 = workspace()
  applyPlaybookDelta(ws2, {
    stack: 'python',
    rule: 'old expired rule',
    rootCause: 'stale',
    createdAt: '2020-01-01T00:00:00.000Z',
  })
  applyPlaybookDelta(ws2, {
    stack: 'python',
    rule: 'never do the bad thing',
    rootCause: 'bad outcome',
    status: 'anti_pattern',
  })
  const report = gcPlaybooks(ws2, { now: new Date('2026-12-15T00:00:00Z'), ttlDays: 90 })
  assert.ok(report.rulesRemoved >= 2, JSON.stringify(report))
  const afterGc = readFileSync(playbookPath(ws2, 'python'), 'utf8')
  assert.doesNotMatch(afterGc, /old expired rule/)
  assert.doesNotMatch(afterGc, /never do the bad thing/)
})

test('injector excludes anti_pattern rules and is bounded', () => {
  const ws = workspace()
  applyPlaybookDelta(ws, {
    stack: 'typescript',
    rule: 'good rule run targeted slice first',
    rootCause: 'slice',
    status: 'proven',
  })
  applyPlaybookDelta(ws, {
    stack: 'typescript',
    rule: 'BADPATTERN skip tests entirely',
    rootCause: 'bad',
    status: 'anti_pattern',
  })
  const excerpt = getPlaybookExcerpt(ws, { stack: 'typescript', maxLines: 5, maxChars: 200 })
  assert.match(excerpt, /good rule/)
  assert.doesNotMatch(excerpt, /BADPATTERN/)
  assert.ok(excerpt.split('\n').length <= 8)
  assert.ok(excerpt.length <= 240)
})

test('reflector: structured single-rule delta, null on success, rollback source', () => {
  const delta = reflectOnFailure({
    source: 'rollback',
    stack: 'typescript',
    stepKey: 's1',
    summary:
      'rollback restored checkpoint after broken edit\nsecond line prose dump should not leak',
  })
  assert.ok(delta)
  assert.equal(delta.rule.includes('\n'), false)
  assert.equal(delta.rootCause.includes('\n'), false)
  assert.match(delta.rule, /rollback/i)
  assert.ok(delta.id && delta.id.length >= 12)
  assert.equal(reflectOnFailure({ source: 'test-failure', stack: 'x', success: true }), null)
  const curated = reflectAndCurate(workspace(), {
    source: 'test-failure',
    stack: 'go',
    errorClass: 'test-failure',
    summary: 'go test ./... failed',
  })
  assert.equal(curated?.applied, true)
})

test('strategy tool: record failure auto-curates, playbook action injects at next step', async () => {
  const ws = workspace()
  const tool = createStrategyTool(ws)
  const call2 = async (input: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const res = await tool.execute(input, { directory: ws, sessionID: 'ses_ace' } as never)
    return JSON.parse(res.output) as Record<string, unknown>
  }
  const rec = await call2({
    action: 'record',
    strategyId: 'brontes:typescript',
    agent: 'brontes',
    success: false,
    taskType: 'typescript',
    stepKey: 'step-tool',
    errorClass: 'test-failure',
    stack: 'typescript',
    summary: 'targeted slice missing',
  })
  assert.equal(rec.ok, true, JSON.stringify(rec))
  const pb = await call2({ action: 'playbook', stack: 'typescript' })
  assert.equal(pb.ok, true, JSON.stringify(pb))
  assert.match(String(pb.excerpt ?? ''), /targeted test slice/i)
})
