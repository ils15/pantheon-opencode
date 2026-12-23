/**
 * A5 — Compaction hook fail-safe + measurement canary.
 *
 * Decision D03: the `session.hook('compaction')` handler must parse both id
 * carriers (`sessionID` and `session.id`), validate `messages`/`system` shapes,
 * perform a TOTAL no-op on unknown Fold/idle event shapes, never mutate
 * unexpected structures, and swallow any thrown error without disrupting host
 * compaction. Injection behavior for known shapes is preserved.
 *
 * The measurement canary (`PANTHEON_COMPACTION_CANARY=1`) logs only payload
 * shape (keys, carrier types, counts) — never values or secrets.
 *
 * Run with: npx tsx tests/pantheon/compaction-failsafe.test.ts
 */
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  appendCompactionSystemBlocks,
  COMPACTION_CANARY_ENV,
  compactionCanaryEnabled,
  describeCompactionPayloadForCanary,
  parseCompactionPayload,
  resolveCompactionSessionID,
} from '../../src/pantheon/compaction-payload.ts'
import { recordStrategyRunSafe } from '../../src/pantheon/strategy-store.ts'
import plugin from '../../src/plugin.ts'

function cloneEvent(event: unknown): unknown {
  if (event === null || typeof event !== 'object') return event
  return structuredClone(event)
}

async function withIsolatedWorkspace<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-compaction-failsafe-'))
  const originalCwd = process.cwd()
  const savedEnv: Record<string, string | undefined> = {}
  const envKeys = [
    'HOME',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_STATE_HOME',
    'XDG_CACHE_HOME',
    COMPACTION_CANARY_ENV,
  ]
  for (const key of envKeys) savedEnv[key] = process.env[key]
  try {
    process.chdir(root)
    process.env.HOME = root
    process.env.XDG_CONFIG_HOME = join(root, '.config')
    process.env.XDG_DATA_HOME = join(root, '.local', 'share')
    process.env.XDG_STATE_HOME = join(root, '.local', 'state')
    process.env.XDG_CACHE_HOME = join(root, '.cache')
    delete process.env[COMPACTION_CANARY_ENV]
    return await fn(root)
  } finally {
    process.chdir(originalCwd)
    for (const key of envKeys) {
      const previous = savedEnv[key]
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    }
    rmSync(root, { recursive: true, force: true })
  }
}

async function setupCompactionHook(
  root: string,
  options: Record<string, unknown> = {},
): Promise<{
  handler: (event: unknown) => void | Promise<void>
  cleanup: (() => void) | undefined
}> {
  let handler: ((event: unknown) => void | Promise<void>) | undefined
  const registration = { dispose: async () => {} }
  const context = {
    options,
    app: { version: '2.6.0' },
    location: { directory: root },
    agent: { transform: async () => registration },
    command: { transform: async () => registration },
    reference: { transform: async () => registration },
    skill: { transform: async () => registration },
    session: {
      hook: async (name: string, next: (event: unknown) => void | Promise<void>) => {
        if (name === 'compaction') handler = next
        return registration
      },
    },
  }
  const cleanup = (await plugin.setup(context as never)) as unknown as (() => void) | undefined
  assert.equal(typeof handler, 'function', 'plugin.setup must register the compaction hook')
  return { handler: handler as (event: unknown) => void | Promise<void>, cleanup }
}

/** One curated rule in the workspace: the content the hook must inject. */
function writePlaybook(root: string): void {
  const recorded = recordStrategyRunSafe(root, {
    strategyId: 'brontes:typescript',
    agent: 'brontes',
    success: false,
    taskType: 'typescript',
    stepKey: 'step-1',
    errorClass: 'test-failure',
    summary: 'missing targeted slice',
    stack: 'typescript',
  })
  assert.equal(recorded.playbook?.applied, true, JSON.stringify(recorded))
}

/** A session goal file left behind by the removed goal loop. */
function writeLegacyGoal(root: string, sessionID: string): void {
  const dir = join(root, '.pantheon', 'goals')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, `${sessionID}.json`),
    JSON.stringify({
      id: `goal-loop:${sessionID}`,
      sessionID,
      objective: 'Legacy loop objective',
      status: 'in_progress',
      createdAt: 1,
      updatedAt: 1,
      continuationCount: 0,
    }),
  )
}

test('parseCompactionPayload no-ops on unknown or malformed shapes and accepts both id carriers', () => {
  for (const unknown of [null, undefined, 42, 'idle', true, [], {}, { type: 'fold', items: [] }]) {
    assert.equal(
      parseCompactionPayload(unknown),
      null,
      `unknown shape must no-op: ${String(unknown)}`,
    )
    assert.equal(resolveCompactionSessionID(unknown), undefined)
  }

  const nonArrayMessages = { sessionID: 'ses_x', messages: 'not-an-array', system: [] }
  const nonArrayBefore = cloneEvent(nonArrayMessages)
  assert.equal(parseCompactionPayload(nonArrayMessages), null)
  assert.deepEqual(nonArrayMessages, nonArrayBefore)

  const objectSystem = { sessionID: 'ses_x', messages: [], system: { type: 'object' } }
  const objectSystemBefore = cloneEvent(objectSystem)
  assert.equal(parseCompactionPayload(objectSystem), null)
  assert.deepEqual(objectSystem, objectSystemBefore)

  const invalidSystemEntry = { sessionID: 'ses_x', messages: [], system: [1, null] }
  assert.equal(parseCompactionPayload(invalidSystemEntry), null)

  const topLevel = parseCompactionPayload({
    sessionID: 'ses_top',
    messages: [],
    system: [{ type: 'text', text: 'keep' }],
  })
  assert.ok(topLevel)
  assert.equal(topLevel?.sessionID, 'ses_top')
  assert.equal(
    topLevel?.messages,
    topLevel?.payload.messages,
    'messages array is the host reference',
  )

  const nested = parseCompactionPayload({
    session: { id: 'ses_nested' },
    messages: [],
    system: 'string system',
  })
  assert.ok(nested)
  assert.equal(nested?.sessionID, 'ses_nested')

  const both = parseCompactionPayload({
    sessionID: 'ses_top_wins',
    session: { id: 'ses_nested_loses' },
    messages: [],
    system: [],
    folded: true,
    extraFoldKey: { kept: true },
  })
  assert.ok(both, 'extra Fold keys do not invalidate a known compaction payload')
  assert.equal(both.sessionID, 'ses_top_wins', 'top-level sessionID wins over nested session.id')
  const bothPayload = both.payload as { extraFoldKey: unknown }
  assert.deepEqual(bothPayload.extraFoldKey, { kept: true })

  const missingIds = parseCompactionPayload({ messages: [], system: [] })
  assert.ok(missingIds)
  assert.equal(missingIds?.sessionID, undefined)
})

test('appendCompactionSystemBlocks preserves known-shape injection and never mutates unexpected structures', () => {
  const stringPayload = { system: 'base prompt' }
  assert.equal(appendCompactionSystemBlocks(stringPayload, ['block one']), true)
  assert.deepEqual(stringPayload.system, [
    { type: 'text', text: 'base prompt' },
    { type: 'text', text: 'block one' },
  ])

  const existing = { type: 'text', text: 'base' }
  const array = ['string part', existing]
  const arrayPayload = { system: array }
  assert.equal(appendCompactionSystemBlocks(arrayPayload, ['block two']), true)
  assert.equal(
    arrayPayload.system,
    array,
    'array carrier is mutated in place for host-held references',
  )
  assert.deepEqual(array, [
    { type: 'text', text: 'string part' },
    existing,
    { type: 'text', text: 'block two' },
  ])

  const objectPayload = { system: { type: 'object' } }
  const objectBefore = cloneEvent(objectPayload)
  assert.equal(appendCompactionSystemBlocks(objectPayload, ['block']), false)
  assert.deepEqual(objectPayload, objectBefore)

  const invalidArrayPayload = { system: ['ok', 123] }
  const invalidBefore = cloneEvent(invalidArrayPayload)
  assert.equal(appendCompactionSystemBlocks(invalidArrayPayload, ['block']), false)
  assert.deepEqual(invalidArrayPayload, invalidBefore, 'validation completes before any mutation')

  const frozenPayload = { system: Object.freeze([{ type: 'text', text: 'base' }]) }
  assert.equal(appendCompactionSystemBlocks(frozenPayload, ['block']), false)
})

test('compaction measurement canary is env-gated and never records values or secrets', () => {
  assert.equal(compactionCanaryEnabled({}), false)
  assert.equal(compactionCanaryEnabled({ [COMPACTION_CANARY_ENV]: '0' }), false)
  assert.equal(compactionCanaryEnabled({ [COMPACTION_CANARY_ENV]: 'false' }), false)
  assert.equal(compactionCanaryEnabled({ [COMPACTION_CANARY_ENV]: 'off' }), false)
  assert.equal(compactionCanaryEnabled({ [COMPACTION_CANARY_ENV]: '1' }), true)

  const secret = 'SECRET-TOKEN-DO-NOT-LOG'
  const line = describeCompactionPayloadForCanary({
    sessionID: 'ses_measure',
    session: { id: 'ses_nested' },
    messages: [{ role: 'user', content: secret }],
    system: [{ type: 'text', text: secret }],
    folded: true,
  })
  assert.equal(line.includes(secret), false, 'canary summary must never include payload values')
  const summary = JSON.parse(line) as {
    keys: string[]
    sessionID: string
    sessionIDType: string
    nestedSessionIDType: string
    messages: { kind: string; length: number }
    system: { kind: string; length: number }
  }
  assert.ok(summary.keys.includes('sessionID'))
  assert.equal(summary.sessionIDType, 'string')
  assert.equal(summary.nestedSessionIDType, 'string')
  assert.deepEqual(summary.messages, { kind: 'array', length: 1 })
  assert.equal(summary.system.kind, 'array')
  assert.equal(summary.system.length, 1)

  const unknownLine = describeCompactionPayloadForCanary({ type: 'fold', count: 3 })
  const unknownSummary = JSON.parse(unknownLine) as { keys: string[] }
  assert.deepEqual(unknownSummary.keys, ['count', 'type'])
  assert.equal(unknownLine.includes('fold'), false, 'canary records keys, never event values')
})

test('compaction hook no-ops unknown shapes, injects on known shapes via both id carriers, and preserves object system', async () => {
  await withIsolatedWorkspace(async (root) => {
    writePlaybook(root)
    writeLegacyGoal(root, 'ses-top')

    // `goal_loop` is an option of the removed goal loop: still accepted, ignored.
    const { handler, cleanup } = await setupCompactionHook(root, { goal_loop: { enabled: true } })
    try {
      const unknownEvents: unknown[] = [
        null,
        undefined,
        42,
        'idle',
        [],
        {},
        { type: 'fold', sessionID: 'ses-fold', count: 2 },
        { sessionID: 'ses-fold', system: [{ type: 'text', text: 'unknown fold system' }] },
        { sessionID: 'ses-bad', messages: 'not-an-array', system: ['keep'] },
        { sessionID: 'ses-bad', messages: [], system: { type: 'object' } },
        { sessionID: 'ses-bad', messages: [], system: [1, null] },
      ]
      for (const event of unknownEvents) {
        const before = cloneEvent(event)
        await assert.doesNotReject(
          async () => handler(event),
          `unknown event shape must never throw: ${() => JSON.stringify(event)}`,
        )
        assert.deepEqual(event, before, 'unknown/malformed event must be left byte-identical')
      }

      // Top-level carrier: the curated rule reaches the compaction payload's system array.
      const topPayload = {
        sessionID: 'ses-top',
        agent: 'zeus',
        system: [{ type: 'text', text: 'host system' }],
        messages: [],
        folded: true,
        extraFoldKey: 'preserved',
      }
      await handler(topPayload)
      const topTexts = topPayload.system.map((part) => part.text).join('\n')
      assert.match(topTexts, /<pantheon-context directive>/)
      assert.match(topTexts, /<playbook_context>/)
      assert.doesNotMatch(topTexts, /Legacy loop objective|<mission_context>/)
      assert.equal(topPayload.system[0]?.text, 'host system')
      assert.equal(topPayload.extraFoldKey, 'preserved', 'extra Fold keys remain untouched')

      // Nested carrier (`session.id`) is accepted as well.
      const nestedPayload = {
        session: { id: 'ses-nested' },
        agent: 'zeus',
        system: 'host string system',
        messages: [],
      }
      await handler(nestedPayload)
      assert.equal(Array.isArray(nestedPayload.system), true)
      const nestedTexts = (nestedPayload.system as Array<{ text: string }>)
        .map((p) => p.text)
        .join('\n')
      assert.match(nestedTexts, /<playbook_context>/)

      // Object `system` is never mutated even when blocks exist.
      const objectSystemPayload = {
        sessionID: 'ses-top',
        system: { type: 'object', value: 'keep' },
        messages: [],
      }
      const objectBefore = cloneEvent(objectSystemPayload)
      await assert.doesNotReject(async () => handler(objectSystemPayload))
      assert.deepEqual(objectSystemPayload, objectBefore)
    } finally {
      cleanup?.()
    }
  })
})

test('compaction hook writes a measurement line only when PANTHEON_COMPACTION_CANARY is enabled', async () => {
  await withIsolatedWorkspace(async (root) => {
    const { handler, cleanup } = await setupCompactionHook(root)
    try {
      const logPath = join(root, '.pantheon', 'logs', 'hooks.log')
      const logLines = (): string[] => {
        try {
          return readFileSync(logPath, 'utf8').split('\n').filter(Boolean)
        } catch {
          return []
        }
      }
      const canaryLines = () => logLines().filter((line) => line.includes('[compaction-canary]'))

      const payload = {
        sessionID: 'ses_canary',
        system: [{ type: 'text', text: 'canary-secret-text' }],
        messages: [],
      }
      await handler(payload)
      assert.equal(canaryLines().length, 0, 'canary must be inert when the env var is unset')

      process.env[COMPACTION_CANARY_ENV] = '1'
      await handler(payload)
      const recorded = canaryLines()
      assert.equal(recorded.length, 1, 'one canary line per compaction event when enabled')
      assert.match(recorded[0] ?? '', /"sessionIDType":"string"/)
      assert.equal(
        recorded[0]?.includes('canary-secret-text'),
        false,
        'no payload values in canary line',
      )

      // Unknown Fold/idle shapes are measured too (that is the point of the gate).
      await handler({ type: 'fold', sessionID: 'ses_fold' })
      assert.equal(canaryLines().length, 2)
      assert.match(canaryLines()[1] ?? '', /"keys":\["sessionID","type"\]/)
    } finally {
      cleanup?.()
    }
  })
})
