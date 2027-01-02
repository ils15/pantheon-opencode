/**
 * Tests for the C1b-RPC Pantheon GUI server-part RPC bridge.
 *
 * Covers the verified `context.rpc.register(Rpc.define(...), handlers)` shape
 * (both callable-function and object `context.rpc`), the six `pantheon.bridge`
 * methods the Psychoscript Cockpit client calls, multi-workspace registration,
 * feature-detection on legacy/hostile hosts, allowlists, workspace confinement,
 * read-only memory search, structured failures, and dispose/reload cleanup.
 *
 * Run with: npx tsx tests/pantheon/gui-rpc-bridge.test.ts
 */
import { strict as assert } from 'node:assert'
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import Ajv from 'ajv'
import { COCKPIT_SCHEMA } from '../../src/pantheon/cockpit-http.ts'
import {
  createGuiRpcDefinition,
  createGuiRpcHandlers,
  DEFAULT_MEMORY_RESULTS,
  disposeGuiRpcBridge,
  GUI_RPC_ID,
  GUI_RPC_METHODS,
  GUI_SETTINGS_STORAGE_KEY,
  type GuiRpcDefinition,
  type GuiRpcHandlers,
  MAX_ARTIFACT_BYTES,
  MAX_BOARD_BODY_LENGTH,
  MAX_MEMORY_QUERY_LENGTH,
  MAX_MEMORY_RESULTS,
  registerGuiRpcBridge,
} from '../../src/pantheon/gui-rpc-bridge.ts'
import { ensureUnifiedSchema } from '../../src/pantheon/memory-store.mjs'

function tempWorkspace(t: { after(fn: () => void): void }): { dir: string; root: string } {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-gui-rpc-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'workspace')
  mkdirSync(dir, { recursive: true })
  return { dir, root }
}

function mockRpcHost(options: { storage?: Record<string, unknown> } = {}) {
  const calls: Array<{ definition: GuiRpcDefinition; handlers: GuiRpcHandlers }> = []
  const disposed: number[] = []
  const context: Record<string, unknown> = {
    rpc: {
      register: async (definition: GuiRpcDefinition, handlers: GuiRpcHandlers) => {
        calls.push({ definition, handlers })
        return {
          dispose: async () => {
            disposed.push(1)
          },
        }
      },
    },
  }
  if (options.storage !== undefined) context.storage = options.storage
  return { context, calls, disposed }
}

function makeSettingsStorage(initial?: unknown) {
  let value = initial
  let sets = 0
  return {
    storage: {
      get: async (key: string) => {
        assert.equal(key, GUI_SETTINGS_STORAGE_KEY)
        return value
      },
      set: async (key: string, next: Record<string, unknown>) => {
        assert.equal(key, GUI_SETTINGS_STORAGE_KEY)
        sets += 1
        value = next
      },
    },
    get value() {
      return value
    },
    get sets() {
      return sets
    },
  }
}

test('registers pantheon.bridge with the six portable methods and disposes idempotently', async (t) => {
  t.after(async () => {
    await disposeGuiRpcBridge()
  })
  const { dir } = tempWorkspace(t)
  const host = mockRpcHost()
  const handle = await registerGuiRpcBridge(host.context, { workspaceDir: dir })
  assert.equal(handle.registered, true)
  assert.equal(host.calls.length, 1)

  const { definition, handlers } = host.calls[0] ?? {}
  assert.ok(definition)
  assert.ok(handlers)
  assert.equal(definition.id, GUI_RPC_ID)
  assert.deepEqual(Object.keys(definition.methods).sort(), [...GUI_RPC_METHODS].sort())
  assert.deepEqual(definition.events, {})
  for (const method of GUI_RPC_METHODS) {
    assert.deepEqual(Object.keys(definition.methods[method] ?? {}).sort(), ['input', 'output'])
    assert.equal(typeof handlers[method], 'function')
  }
  const fresh = createGuiRpcDefinition()
  assert.deepEqual(fresh.id, GUI_RPC_ID)

  type SchemaView = {
    additionalProperties?: unknown
    required?: unknown
    minProperties?: unknown
    properties?: Record<string, Record<string, unknown>>
    oneOf?: Array<{ properties?: Record<string, unknown> }>
  }
  const snapshotSchema = fresh.methods.snapshot?.input as SchemaView
  assert.equal(snapshotSchema.additionalProperties, false)
  assert.equal(snapshotSchema.properties?.full?.type, 'boolean')

  const missionSchema = fresh.methods.controlMission?.input as SchemaView
  assert.deepEqual(missionSchema.properties?.sessionID, { type: 'string', maxLength: 128 })

  const boardSchema = fresh.methods.postBoardMessage?.input as SchemaView
  assert.equal(boardSchema.additionalProperties, false)
  assert.deepEqual(boardSchema.required, ['body'])
  assert.equal(boardSchema.properties?.body?.maxLength, MAX_BOARD_BODY_LENGTH)
  assert.equal(boardSchema.properties?.channel?.maxLength, 64)
  const tagEnum = boardSchema.properties?.tag?.enum as string[] | undefined
  assert.ok(tagEnum?.includes('note'))

  const settingsSchema = fresh.methods.saveSettings?.input as SchemaView
  assert.equal(settingsSchema.additionalProperties, false)
  assert.equal(settingsSchema.minProperties, 1)
  assert.deepEqual(settingsSchema.properties?.tab?.enum, [
    'team',
    'board',
    'runs',
    'flightdeck',
    'artifacts',
    'settings',
  ])
  assert.deepEqual(settingsSchema.properties?.locale?.enum, ['auto', 'en', 'pt'])
  assert.equal(settingsSchema.properties?.full?.type, 'boolean')

  const applySchema = fresh.methods.applySettings?.input as SchemaView
  assert.equal(applySchema.additionalProperties, false)
  assert.equal(applySchema.minProperties, 1)
  assert.deepEqual(Object.keys(applySchema.properties ?? {}).sort(), [
    'autonomy',
    'decisionRouter',
    'gates',
    'presets',
    'tui',
    'updates',
  ])

  const actionSchema = fresh.methods.runAction?.input as SchemaView
  assert.equal(actionSchema.additionalProperties, false)
  assert.deepEqual(actionSchema.required, ['action', 'input'])
  assert.deepEqual(actionSchema.properties?.action?.enum, ['read-artifact', 'read-memory-search'])
  assert.equal(actionSchema.oneOf?.length, 2)
  const artifactBranch = actionSchema.oneOf?.find(
    (branch) =>
      (branch.properties?.action as { enum?: string[] } | undefined)?.enum?.[0] === 'read-artifact',
  )
  const memoryBranch = actionSchema.oneOf?.find(
    (branch) =>
      (branch.properties?.action as { enum?: string[] } | undefined)?.enum?.[0] ===
      'read-memory-search',
  )
  const artifactInput = artifactBranch?.properties?.input as SchemaView | undefined
  const memoryInput = memoryBranch?.properties?.input as SchemaView | undefined
  assert.equal(artifactInput?.additionalProperties, false)
  assert.equal(artifactInput?.properties?.path?.maxLength, 512)
  assert.equal(memoryInput?.additionalProperties, false)
  assert.equal(memoryInput?.properties?.query?.maxLength, MAX_MEMORY_QUERY_LENGTH)
  assert.equal(memoryInput?.properties?.namespace?.maxLength, 128)
  // top_k is relaxed at the schema layer (any positive finite number); the
  // handler clamps to [1, MAX_MEMORY_RESULTS]. No schema `maximum`.
  assert.equal(memoryInput?.properties?.top_k?.type, 'number')
  assert.equal(memoryInput?.properties?.top_k?.exclusiveMinimum, 0)
  assert.equal(memoryInput?.properties?.top_k?.maximum, undefined)

  await handle.dispose()
  await handle.dispose()
  assert.deepEqual(host.disposed, [1])
})

test('absent or hostile rpc domains are a safe no-op and registration failures never throw', async (t) => {
  t.after(async () => {
    await disposeGuiRpcBridge()
  })
  const { dir } = tempWorkspace(t)

  for (const context of [
    {},
    null,
    { rpc: null },
    { rpc: {} },
    { rpc: { register: 'not-a-function' } },
  ]) {
    const handle = await registerGuiRpcBridge(context, { workspaceDir: dir })
    assert.equal(handle.registered, false)
    assert.equal(handle.reason, 'rpc-domain-unavailable')
    await handle.dispose()
  }

  const hostileContext = {}
  Object.defineProperty(hostileContext, 'rpc', {
    get() {
      throw new Error('hostile rpc getter')
    },
  })
  const hostileHandle = await registerGuiRpcBridge(hostileContext, { workspaceDir: dir })
  assert.equal(hostileHandle.registered, false)
  assert.equal(hostileHandle.reason, 'rpc-domain-unavailable')

  const throwingHost = {
    rpc: {
      register: async () => {
        throw new Error('register rejected')
      },
    },
  }
  const throwingHandle = await registerGuiRpcBridge(throwingHost, { workspaceDir: dir })
  assert.equal(throwingHandle.registered, false)
  assert.equal(throwingHandle.reason, 'registration-failed')
  await throwingHandle.dispose()

  const invalidHost = {
    rpc: {
      register: async () => null,
    },
  }
  const invalidHandle = await registerGuiRpcBridge(invalidHost, { workspaceDir: dir })
  assert.equal(invalidHandle.registered, false)
  assert.equal(invalidHandle.reason, 'registration-invalid')
})

test('re-registration disposes the previous bridge for the same workspace (hot reload idempotence)', async (t) => {
  t.after(async () => {
    await disposeGuiRpcBridge()
  })
  const { dir } = tempWorkspace(t)
  const first = mockRpcHost()
  const second = mockRpcHost()
  const handleOne = await registerGuiRpcBridge(first.context, { workspaceDir: dir })
  assert.equal(handleOne.registered, true)
  assert.deepEqual(first.disposed, [])
  const handleTwo = await registerGuiRpcBridge(second.context, { workspaceDir: dir })
  assert.equal(handleTwo.registered, true)
  assert.deepEqual(first.disposed, [1])
  assert.deepEqual(second.disposed, [])
  await handleOne.dispose()
  assert.deepEqual(first.disposed, [1])
  await handleTwo.dispose()
  assert.deepEqual(second.disposed, [1])
})

test('accepts callable-function context.rpc (OpenCode 2.6.x Plugin.Rpc.fromEffect shape)', async (t) => {
  t.after(async () => {
    await disposeGuiRpcBridge()
  })
  const { dir } = tempWorkspace(t)
  const calls: Array<{ self: unknown; definition: GuiRpcDefinition; handlers: GuiRpcHandlers }> = []
  const disposed: number[] = []
  const rpcClientFn = Object.assign(
    function rpcClient() {
      return 'client'
    },
    {
      register: async function register(
        this: unknown,
        definition: GuiRpcDefinition,
        handlers: GuiRpcHandlers,
      ) {
        calls.push({ self: this, definition, handlers })
        return {
          dispose: async () => {
            disposed.push(1)
          },
        }
      },
    },
  )
  assert.equal(typeof rpcClientFn, 'function')

  const handle = await registerGuiRpcBridge({ rpc: rpcClientFn }, { workspaceDir: dir })
  assert.equal(handle.registered, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.self, rpcClientFn)
  assert.equal(calls[0]?.definition.id, GUI_RPC_ID)

  await handle.dispose()
  assert.deepEqual(disposed, [1])
})

test('multi-workspace registration keeps earlier workspaces active and supports targeted dispose', async (t) => {
  t.after(async () => {
    await disposeGuiRpcBridge()
  })
  const { dir: dirA } = tempWorkspace(t)
  const { dir: dirB } = tempWorkspace(t)
  const hostA1 = mockRpcHost()
  const hostB = mockRpcHost()
  const hostA2 = mockRpcHost()

  const handleA1 = await registerGuiRpcBridge(hostA1.context, { workspaceDir: dirA })
  assert.equal(handleA1.registered, true)

  // Registering workspace B must NOT dispose workspace A.
  const handleB = await registerGuiRpcBridge(hostB.context, { workspaceDir: dirB })
  assert.equal(handleB.registered, true)
  assert.deepEqual(hostA1.disposed, [])
  assert.deepEqual(hostB.disposed, [])

  // Hot-reloading workspace A disposes ONLY workspace A's previous registration.
  const handleA2 = await registerGuiRpcBridge(hostA2.context, { workspaceDir: dirA })
  assert.equal(handleA2.registered, true)
  assert.deepEqual(hostA1.disposed, [1])
  assert.deepEqual(hostB.disposed, [])
  assert.deepEqual(hostA2.disposed, [])

  // Targeted disposeGuiRpcBridge(dirA) leaves workspace B intact.
  await disposeGuiRpcBridge(dirA)
  assert.deepEqual(hostA2.disposed, [1])
  assert.deepEqual(hostB.disposed, [])

  // Calling disposeGuiRpcBridge() with no argument disposes all remaining workspaces.
  await disposeGuiRpcBridge()
  assert.deepEqual(hostB.disposed, [1])
})

test('registerGuiRpcBridge forwards readSettings and applySettings handlers and fails closed', async (t) => {
  t.after(async () => {
    await disposeGuiRpcBridge()
  })
  const { dir } = tempWorkspace(t)
  const host = mockRpcHost()
  const readCalls: string[] = []
  const applyCalls: Array<{ workspaceDir: string; patch: unknown }> = []
  const fakeSnapshot = {
    sections: [
      'gates',
      'decisionRouter',
      'presets',
      'tui',
      'autonomy',
      'updates',
      'changelog',
      'doctor',
      'about',
    ],
    gates: {
      scope: 'project' as const,
      overridePath: join(dir, '.pantheon', 'overrides.json'),
      projectOverridePath: join(dir, '.pantheon', 'overrides.json'),
      globalOverridePath: join(dir, 'pantheon-overrides.json'),
      behaviors: [],
      errors: [],
    },
    decisionRouter: {
      schemaVersion: 3,
      enabled: false,
      egressConsent: false,
      selection: { mode: 'local' as const },
      enabledCandidates: [],
      curatedModels: {},
      credentials: { OPENROUTER_API_KEY: 'MISSING' as const },
    },
    presets: { active: null, available: [], details: [], activePresetPath: '' },
    tui: {
      layoutPreset: 'comfortable',
      separator: 'spaces',
      surface: 'docked',
      language: 'auto',
      themeMode: 'auto',
      accent: 'host',
      barStyle: 'smooth',
      barWidth: 'standard',
      meterStyle: 'both',
      showSidebar: true,
      showFooter: true,
    },
    autonomy: {
      monthlyCapUsd: null,
      perCallCapUsd: null,
      spentTodayUsd: null,
      spentMonthUsd: null,
      ledgerStatus: 'missing' as const,
      budgetDbPath: '',
      schedules: { status: 'missing' as const, total: 0, items: [] },
    },
    updates: {
      currentVersion: '2.11.1',
      channel: 'stable' as const,
      updateCommand: 'opencode plugin update pantheon-opencode',
      legacyItemsCount: 0,
      legacyTotalBytes: 0,
      legacyGlobalCount: 0,
      legacyProjectCount: 0,
      legacyItems: [],
    },
    changelog: { entries: [] },
    doctor: {
      runningVersion: '2.11.1',
      nodeVersion: process.version,
      platform: process.platform,
      workspaceDir: dir,
      configPaths: {
        decisionRouter: '',
        activePreset: '',
        tuiPrefs: '',
        budgetDb: '',
        projectOverrides: '',
        globalOverrides: '',
      },
      checks: [],
      semanticMemory: {
        enabled: false,
        consent: false,
        provider: 'openrouter',
        model: 'qwen/qwen3-embedding-8b',
        dims: 1024,
        status: 'disabled' as const,
      },
    },
    about: {
      version: '2.11.1',
      contractVersion: '1.22' as const,
      agents: [],
      toolGroups: [],
      commands: [],
    },
  }

  const handle = await registerGuiRpcBridge(host.context, {
    workspaceDir: dir,
    readSettings: (workspaceDir) => {
      readCalls.push(workspaceDir)
      return fakeSnapshot
    },
    applySettings: (workspaceDir, patch) => {
      applyCalls.push({ workspaceDir, patch })
      if ((patch as { gates?: { bad?: boolean } }).gates?.bad === false) {
        return { ok: false, error: 'Unknown behavior gate: bad' }
      }
      return { ok: true, snapshot: fakeSnapshot }
    },
  })
  assert.equal(handle.registered, true)
  const handlers = host.calls[0]?.handlers
  assert.ok(handlers)

  const readRes = await handlers.readSettings({})
  assert.equal(readRes.ok, true)
  if (readRes.ok) {
    assert.deepEqual(readRes.json, fakeSnapshot)
  }
  assert.deepEqual(readCalls, [dir])

  const applied = await handlers.applySettings({ gates: { 'gate-a': false } })
  assert.equal(applied.ok, true)
  if (applied.ok) {
    assert.deepEqual(applied.json, fakeSnapshot)
  }
  assert.deepEqual(applyCalls, [{ workspaceDir: dir, patch: { gates: { 'gate-a': false } } }])

  const rejectedPatch = await handlers.applySettings({ gates: { bad: false } })
  assert.equal(rejectedPatch.ok, false)
  if (!rejectedPatch.ok) {
    assert.equal(rejectedPatch.status, 400)
    assert.equal(rejectedPatch.error, 'Unknown behavior gate: bad')
  }

  const nonObjectPatch = await handlers.applySettings('not-an-object')
  assert.equal(nonObjectPatch.ok, false)
  if (!nonObjectPatch.ok) {
    assert.equal(nonObjectPatch.status, 400)
    assert.equal(nonObjectPatch.error, 'invalid_settings_patch')
  }

  const unknownSectionPatch = await handlers.applySettings({ rogueSection: {} })
  assert.equal(unknownSectionPatch.ok, false)
  if (!unknownSectionPatch.ok) {
    assert.equal(unknownSectionPatch.status, 400)
    assert.equal(unknownSectionPatch.error, 'invalid_settings_patch')
  }

  const emptyPatch = await handlers.applySettings({})
  assert.equal(emptyPatch.ok, false)
  if (!emptyPatch.ok) {
    assert.equal(emptyPatch.status, 400)
    assert.equal(emptyPatch.error, 'invalid_settings_patch')
  }

  for (const sectionPatch of [
    { presets: { active: 'balanced' } },
    { tui: { layoutPreset: 'compact' } },
    { autonomy: { monthlyCapUsd: 10 } },
    { updates: { action: 'scan' } },
  ]) {
    const res = await handlers.applySettings(sectionPatch)
    assert.equal(res.ok, true, `expected section patch accepted: ${JSON.stringify(sectionPatch)}`)
  }

  const failingHost = mockRpcHost()
  await registerGuiRpcBridge(failingHost.context, {
    workspaceDir: dir,
    readSettings: () => {
      throw new Error('disk failure')
    },
    applySettings: () => {
      throw new Error('write failure')
    },
  })
  const failingHandlers = failingHost.calls[0]?.handlers
  assert.ok(failingHandlers)
  const failedRead = await failingHandlers.readSettings({})
  assert.equal(failedRead.ok, false)
  if (!failedRead.ok) {
    assert.equal(failedRead.status, 500)
    assert.equal(failedRead.error, 'readSettings_failed')
  }
  const failedApply = await failingHandlers.applySettings({ gates: {} })
  assert.equal(failedApply.ok, false)
  if (!failedApply.ok) {
    assert.equal(failedApply.status, 500)
    assert.equal(failedApply.error, 'applySettings_failed')
  }
})

test('snapshot reuses the headless cockpit builder, accepts only a boolean full flag and fails closed', async (t) => {
  t.after(async () => {
    await disposeGuiRpcBridge()
  })
  const { dir } = tempWorkspace(t)
  const host = mockRpcHost()
  await registerGuiRpcBridge(host.context, { workspaceDir: dir })
  const handlers = host.calls[0]?.handlers
  assert.ok(handlers)

  const plain = await handlers.snapshot({})
  assert.equal(plain.ok, true)
  if (plain.ok) {
    const snapshot = plain.json as Record<string, unknown>
    assert.equal(snapshot.schema, COCKPIT_SCHEMA)
    assert.equal(snapshot.kind, 'headless')
    assert.ok(Array.isArray(snapshot.steps))
  }

  const full = await handlers.snapshot({ full: true })
  assert.equal(full.ok, true)

  const badFlag = await handlers.snapshot({ full: 'yes' })
  assert.equal(badFlag.ok, false)
  if (!badFlag.ok) {
    assert.equal(badFlag.status, 400)
    assert.equal(badFlag.error, 'invalid_input')
  }
  const nonObject = await handlers.snapshot('full')
  assert.equal(nonObject.ok, false)

  const hostile = {}
  Object.defineProperty(hostile, 'full', {
    enumerable: true,
    get() {
      throw new Error('hostile arg')
    },
  })
  const hostileResult = await handlers.snapshot(hostile)
  assert.equal(hostileResult.ok, false)
  if (!hostileResult.ok) assert.equal(hostileResult.status, 400)

  const proxy = new Proxy(
    {},
    {
      ownKeys: () => {
        throw new Error('hostile keys')
      },
    },
  )
  const proxyResult = await handlers.snapshot(proxy)
  assert.equal(proxyResult.ok, false)

  const calls: Array<{ full?: boolean }> = []
  const injected = createGuiRpcHandlers({
    workspaceDir: dir,
    buildSnapshot: (_workspace, options) => {
      calls.push(options)
      return { schema: COCKPIT_SCHEMA }
    },
  })
  await injected.snapshot({ full: true })
  assert.deepEqual(calls, [{ full: true }])

  const failing = createGuiRpcHandlers({
    workspaceDir: dir,
    buildSnapshot: () => {
      throw new Error('builder exploded')
    },
  })
  const failed = await failing.snapshot({})
  assert.equal(failed.ok, false)
  if (!failed.ok) {
    assert.equal(failed.status, 500)
    assert.equal(failed.error, 'snapshot_failed')
  }
})

test('postBoardMessage validates input and delegates to the shared board module', async (t) => {
  t.after(async () => {
    await disposeGuiRpcBridge()
  })
  const { dir } = tempWorkspace(t)
  const host = mockRpcHost()
  await registerGuiRpcBridge(host.context, { workspaceDir: dir })
  const handlers = host.calls[0]?.handlers
  assert.ok(handlers)

  const posted = await handlers.postBoardMessage({
    body: 'hello @brontes',
    channel: 'general',
    tag: 'note',
  })
  assert.equal(posted.ok, true)
  if (posted.ok) {
    const json = posted.json as { ok: boolean; message: Record<string, unknown> }
    assert.equal(json.ok, true)
    assert.equal(json.message.body, 'hello @brontes')
    assert.equal(json.message.channel, 'general')
    assert.equal(json.message.tag, 'note')
    assert.equal(json.message.from, 'user')
    assert.equal(json.message.seq, 1)
  }
  const log = readFileSync(join(dir, '.pantheon', 'board', 'messages.ndjson'), 'utf8')
  assert.match(log, /hello @brontes/)
  assert.match(log, /"from":"user"/)

  const boundaryBody = await handlers.postBoardMessage({
    body: 'a'.repeat(MAX_BOARD_BODY_LENGTH),
  })
  assert.equal(boundaryBody.ok, true)
  const tooLongBody = await handlers.postBoardMessage({
    body: 'a'.repeat(MAX_BOARD_BODY_LENGTH + 1),
  })
  assert.equal(tooLongBody.ok, false)
  if (!tooLongBody.ok) {
    assert.equal(tooLongBody.status, 400)
    assert.equal(tooLongBody.error, 'invalid_input')
  }
  const boundaryChannel = await handlers.postBoardMessage({
    body: 'channel boundary',
    channel: 'c'.repeat(64),
  })
  assert.equal(boundaryChannel.ok, true)
  for (const channel of ['c'.repeat(65), 'bad\u0001channel', 'bad\nchannel']) {
    const result = await handlers.postBoardMessage({ body: 'x', channel })
    assert.equal(result.ok, false, `expected channel ${JSON.stringify(channel)} rejected`)
    if (!result.ok) {
      assert.equal(result.status, 400)
      assert.equal(result.error, 'invalid_input')
    }
  }

  const invalids: unknown[] = [
    {},
    { body: '   ' },
    // Schema and handler agree: values must already be trimmed (the client trims).
    { body: ' hello ' },
    { body: 'x', channel: ' general' },
    { body: 'x', channel: 'general ' },
    { body: 'x', tag: 'not-a-tag' },
    { body: 'x', channel: 'bad channel' },
    { body: 'x', channel: 42 },
    { body: 'x', unknown: true },
    { body: 42 },
    'hello',
  ]
  for (const input of invalids) {
    const result = await handlers.postBoardMessage(input)
    assert.equal(result.ok, false, `expected rejection for ${JSON.stringify(input)}`)
    if (!result.ok) {
      assert.equal(result.status, 400)
      assert.equal(result.error, 'invalid_input')
    }
  }

  const hostile = {}
  Object.defineProperty(hostile, 'body', {
    enumerable: true,
    get() {
      throw new Error('hostile body')
    },
  })
  const hostileResult = await handlers.postBoardMessage(hostile)
  assert.equal(hostileResult.ok, false)

  const rejecting = createGuiRpcHandlers({
    workspaceDir: dir,
    appendBoardMessage: async () => {
      throw new Error('disk full')
    },
  })
  const failed = await rejecting.postBoardMessage({ body: 'ok' })
  assert.equal(failed.ok, false)
  if (!failed.ok) {
    assert.equal(failed.status, 500)
    assert.equal(failed.error, 'board_write_failed')
  }
})

test('saveSettings persists only allowlisted Cockpit keys through host storage and rejects everything else', async (t) => {
  t.after(async () => {
    await disposeGuiRpcBridge()
  })
  const { dir } = tempWorkspace(t)
  const settings = makeSettingsStorage({ rogue: 'keep-out', tab: 'runs', full: 'nope' })
  const host = mockRpcHost({ storage: settings.storage })
  await registerGuiRpcBridge(host.context, { workspaceDir: dir })
  const handlers = host.calls[0]?.handlers
  assert.ok(handlers)

  const saved = await handlers.saveSettings({ tab: 'board', full: true })
  assert.equal(saved.ok, true)
  if (saved.ok) {
    assert.deepEqual((saved.json as { settings: unknown }).settings, {
      tab: 'board',
      full: true,
    })
  }
  assert.deepEqual(settings.value, { tab: 'board', full: true })
  assert.equal(settings.sets, 1)

  const merged = await handlers.saveSettings({ locale: 'pt' })
  assert.equal(merged.ok, true)
  assert.deepEqual(settings.value, { tab: 'board', full: true, locale: 'pt' })

  const rejected: unknown[] = [
    {},
    { theme: 'dark' },
    { tab: 'attack' },
    { tab: 'board', unknown: 1 },
    { locale: 'fr' },
    { full: 'yes' },
    null,
    [],
    'tab',
  ]
  for (const input of rejected) {
    const result = await handlers.saveSettings(input)
    assert.equal(result.ok, false, `expected rejection for ${JSON.stringify(input)}`)
    if (!result.ok) assert.equal(result.status, 400)
  }
  assert.equal(settings.sets, 2)

  const hostile = {}
  Object.defineProperty(hostile, 'tab', {
    enumerable: true,
    get() {
      throw new Error('hostile setting')
    },
  })
  const hostileResult = await handlers.saveSettings(hostile)
  assert.equal(hostileResult.ok, false)

  const hostileStored = {}
  Object.defineProperty(hostileStored, 'tab', {
    enumerable: true,
    get() {
      throw new Error('hostile stored setting')
    },
  })
  const hostileStorage = makeSettingsStorage(hostileStored)
  const hostileStoredHost = mockRpcHost({ storage: hostileStorage.storage })
  await registerGuiRpcBridge(hostileStoredHost.context, { workspaceDir: dir })
  const savedOverHostile = await hostileStoredHost.calls[0]?.handlers.saveSettings({
    full: true,
  })
  assert.ok(savedOverHostile)
  assert.equal(savedOverHostile.ok, true)
  assert.deepEqual(hostileStorage.value, { full: true })

  const proxyStored = new Proxy(
    {},
    {
      ownKeys: () => {
        throw new Error('hostile stored keys')
      },
    },
  )
  const proxyStorage = makeSettingsStorage(proxyStored)
  const proxyStoredHost = mockRpcHost({ storage: proxyStorage.storage })
  await registerGuiRpcBridge(proxyStoredHost.context, { workspaceDir: dir })
  const savedOverProxy = await proxyStoredHost.calls[0]?.handlers.saveSettings({
    tab: 'team',
  })
  assert.ok(savedOverProxy)
  assert.equal(savedOverProxy.ok, true)
  assert.deepEqual(proxyStorage.value, { tab: 'team' })

  const noStorageHost = mockRpcHost()
  await registerGuiRpcBridge(noStorageHost.context, { workspaceDir: dir })
  const noStorage = await noStorageHost.calls[0]?.handlers.saveSettings({ tab: 'team' })
  assert.ok(noStorage)
  assert.equal(noStorage.ok, false)
  if (!noStorage.ok) {
    assert.equal(noStorage.status, 503)
    assert.equal(noStorage.error, 'settings_store_unavailable')
  }

  const brokenGet = createGuiRpcHandlers({
    workspaceDir: dir,
    settingsStore: {
      get: async () => {
        throw new Error('read failed')
      },
      set: async () => {},
    },
  })
  const readFailure = await brokenGet.saveSettings({ tab: 'team' })
  assert.equal(readFailure.ok, false)
  if (!readFailure.ok) assert.equal(readFailure.status, 503)

  const brokenSet = createGuiRpcHandlers({
    workspaceDir: dir,
    settingsStore: {
      get: async () => ({ tab: 'team' }),
      set: async () => {
        throw new Error('write failed')
      },
    },
  })
  const writeFailure = await brokenSet.saveSettings({ tab: 'board' })
  assert.equal(writeFailure.ok, false)
  if (!writeFailure.ok) {
    assert.equal(writeFailure.status, 500)
    assert.equal(writeFailure.error, 'settings_save_failed')
  }
})

test('runAction enforces the server-side read-only allowlist and workspace-confined artifact reads', async (t) => {
  t.after(async () => {
    await disposeGuiRpcBridge()
  })
  const { dir, root } = tempWorkspace(t)
  const outsideFile = join(root, 'outside.txt')
  writeFileSync(outsideFile, 'outside secret')
  const deepworkDir = join(dir, '.pantheon', 'deepwork', 'x')
  const reportsDir = join(dir, '.pantheon', 'reports')
  const adrDir = join(dir, 'docs', 'adr')
  mkdirSync(deepworkDir, { recursive: true })
  mkdirSync(reportsDir, { recursive: true })
  mkdirSync(adrDir, { recursive: true })
  writeFileSync(join(deepworkDir, 'PLAN.md'), '# Plan\nline two\n')
  writeFileSync(join(reportsDir, 'a.md'), '# Report A\n')
  writeFileSync(join(reportsDir, 'notes.MARKDOWN'), '# Case Markdown\n')
  writeFileSync(join(adrDir, '0001.md'), '# ADR 1\n')
  symlinkSync(outsideFile, join(reportsDir, 'escape-link.md'))
  mkdirSync(join(reportsDir, 'dir.md'))
  writeFileSync(join(reportsDir, 'big.md'), 'x'.repeat(MAX_ARTIFACT_BYTES + 1))

  writeFileSync(join(dir, 'package.json'), '{"secret":"PKG_SECRET"}')
  writeFileSync(join(dir, '.env'), 'ENV_SECRET=1')
  writeFileSync(join(dir, '.npmrc'), '//registry/:_authToken=NPM_SECRET')
  mkdirSync(join(dir, '.git'), { recursive: true })
  writeFileSync(join(dir, '.git', 'config'), '[core]\nsecret=GIT_SECRET')
  mkdirSync(join(dir, '.pantheon', 'memory'), { recursive: true })
  writeFileSync(join(dir, '.pantheon', 'memory', 'memory.db'), 'SQLITE_SECRET')
  writeFileSync(join(dir, 'docs', 'notes.txt'), 'TXT_SECRET')
  writeFileSync(join(deepworkDir, 'PLAN.txt'), 'WRONG_EXT_SECRET')
  writeFileSync(join(reportsDir, 'notes.json'), '{"secret":"JSON_SECRET"}')
  mkdirSync(join(dir, 'other'), { recursive: true })
  writeFileSync(join(dir, 'other', 'PLAN.md'), 'OTHER_ROOT_SECRET')
  // Prefix-boundary lookalike roots (must never match `docs/adr/` or
  // `.pantheon/deepwork/`).
  mkdirSync(join(dir, '.pantheon', 'deepwork-evil'), { recursive: true })
  writeFileSync(join(dir, '.pantheon', 'deepwork-evil', 'x.md'), 'EVIL_PREFIX_SECRET')
  mkdirSync(join(dir, 'docs', 'adr-evil'), { recursive: true })
  writeFileSync(join(dir, 'docs', 'adr-evil', 'x.md'), 'EVIL_ADR_SECRET')
  // Intra-workspace symlinks from an allowed artifact root to files the
  // artifact policy must deny (regression: requested-path-only validation).
  symlinkSync(join(dir, '.env'), join(reportsDir, 'env-link.md'))
  symlinkSync(join(dir, 'docs', 'notes.txt'), join(reportsDir, 'notes-link.md'))
  symlinkSync(join(reportsDir, 'notes.json'), join(reportsDir, 'json-link.md'))
  symlinkSync(
    join(dir, '.pantheon', 'deepwork-evil', 'x.md'),
    join(reportsDir, 'evil-root-link.md'),
  )
  // Legitimate in-root symlink to an allowed markdown artifact is still accepted.
  symlinkSync(join(adrDir, '0001.md'), join(reportsDir, 'legit-link.md'))
  // Hard link inside an allowed root pointing at a secret file.
  linkSync(join(dir, '.env'), join(reportsDir, 'env-hardlink.md'))

  const host = mockRpcHost()
  await registerGuiRpcBridge(host.context, { workspaceDir: dir })
  const handlers = host.calls[0]?.handlers
  assert.ok(handlers)

  for (const action of ['approve', 'legacy-clean', 'update-run', 'read-session-summary', '']) {
    const result = await handlers.runAction({ action, input: {} })
    assert.equal(result.ok, false, `expected ${action} to be rejected`)
    if (!result.ok) {
      assert.equal(result.status, 403)
      assert.equal(result.error, 'action_not_allowed')
    }
  }
  const missingAction = await handlers.runAction({})
  assert.equal(missingAction.ok, false)
  if (!missingAction.ok) assert.equal(missingAction.status, 400)

  const accepted = [
    { path: '.pantheon/deepwork/x/PLAN.md', content: '# Plan\nline two\n', lines: 3 },
    { path: '.pantheon/reports/a.md', content: '# Report A\n', lines: 2 },
    { path: 'docs/adr/0001.md', content: '# ADR 1\n', lines: 2 },
    { path: '.pantheon/reports/notes.MARKDOWN', content: '# Case Markdown\n', lines: 2 },
    { path: '.pantheon/reports/legit-link.md', content: '# ADR 1\n', lines: 2 },
  ]
  for (const artifact of accepted) {
    const valid = await handlers.runAction({
      action: 'read-artifact',
      input: { path: artifact.path },
    })
    assert.equal(valid.ok, true, `expected ${artifact.path} accepted`)
    if (valid.ok) {
      const json = valid.json as {
        ok: boolean
        path: string
        content: string
        lineCount: number
      }
      assert.equal(json.ok, true)
      assert.equal(json.path, artifact.path)
      assert.equal(json.content, artifact.content)
      assert.equal(json.lineCount, artifact.lines)
    }
  }

  const deniedPaths = [
    '../outside.txt',
    outsideFile,
    '/etc/hosts',
    '.pantheon/reports/escape-link.md',
    '.',
    'a/../b',
    'docs/adr/../reports/a.md',
    'docs/adr/sub/../0001.md',
    'docs/adr-evil/x.md',
    '.pantheon/deepwork-evil/x.md',
  ]
  for (const path of deniedPaths) {
    const result = await handlers.runAction({ action: 'read-artifact', input: { path } })
    assert.equal(result.ok, false, `expected ${path} to be denied`)
    if (!result.ok) {
      assert.equal(result.status, 403)
      assert.equal(result.error, 'path_denied')
    }
  }

  const policyDenied = [
    'package.json',
    '.env',
    '.npmrc',
    '.git/config',
    '.pantheon/memory/memory.db',
    'docs/notes.txt',
    '.pantheon/deepwork/x/PLAN.txt',
    '.pantheon/reports/notes.json',
    'other/PLAN.md',
    'docs/adr',
    '.pantheon/deepwork',
    // Intra-workspace symlinks: resolved target must stay under an allowed
    // artifact root and end in .md/.markdown.
    '.pantheon/reports/env-link.md',
    '.pantheon/reports/notes-link.md',
    '.pantheon/reports/json-link.md',
    '.pantheon/reports/evil-root-link.md',
    // Hard link inside an allowed root to a secret file (nlink > 1 denied).
    '.pantheon/reports/env-hardlink.md',
  ]
  for (const path of policyDenied) {
    const result = await handlers.runAction({ action: 'read-artifact', input: { path } })
    assert.equal(result.ok, false, `expected ${path} denied by artifact policy`)
    if (!result.ok) {
      assert.equal(result.status, 403)
      assert.equal(result.error, 'path_denied')
    }
    assert.equal('json' in result, false, `denied ${path} must not return content`)
    assert.doesNotMatch(JSON.stringify(result), /SECRET/)
  }

  const tooLarge = await handlers.runAction({
    action: 'read-artifact',
    input: { path: '.pantheon/reports/big.md' },
  })
  assert.equal(tooLarge.ok, false)
  if (!tooLarge.ok) {
    assert.equal(tooLarge.status, 413)
    assert.equal(tooLarge.error, 'artifact_too_large')
  }
  assert.equal('json' in tooLarge, false)

  const directory = await handlers.runAction({
    action: 'read-artifact',
    input: { path: '.pantheon/reports/dir.md' },
  })
  assert.equal(directory.ok, false)
  if (!directory.ok) {
    assert.equal(directory.status, 400)
    assert.equal(directory.error, 'artifact_unreadable')
  }

  const missing = await handlers.runAction({
    action: 'read-artifact',
    input: { path: '.pantheon/reports/missing.md' },
  })
  assert.equal(missing.ok, false)
  if (!missing.ok) {
    assert.equal(missing.status, 404)
    assert.equal(missing.error, 'artifact_not_found')
  }

  const missingWorkspace = createGuiRpcHandlers({
    workspaceDir: join(root, 'missing-workspace'),
  })
  const unavailable = await missingWorkspace.runAction({
    action: 'read-artifact',
    input: { path: '.pantheon/reports/a.md' },
  })
  assert.equal(unavailable.ok, false)
  if (!unavailable.ok) {
    assert.equal(unavailable.status, 500)
    assert.equal(unavailable.error, 'workspace_unavailable')
  }
  assert.equal('json' in unavailable, false)

  const badArtifactInput: unknown[] = [
    { action: 'read-artifact' },
    { action: 'read-artifact', input: { path: 42 } },
    { action: 'read-artifact', input: { path: '.pantheon/reports/a.md', extra: true } },
    { action: 'read-artifact', input: 'PLAN.md' },
    { action: 'read-artifact', input: { path: 'x\0y' } },
  ]
  for (const input of badArtifactInput) {
    const result = await handlers.runAction(input)
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.status, 400)
  }

  const hostile = {}
  Object.defineProperty(hostile, 'action', {
    enumerable: true,
    get() {
      throw new Error('hostile action')
    },
  })
  const hostileResult = await handlers.runAction(hostile)
  assert.equal(hostileResult.ok, false)

  const hostilePathInput = {}
  Object.defineProperty(hostilePathInput, 'path', {
    enumerable: true,
    get() {
      throw new Error('hostile path')
    },
  })
  const hostilePath = await handlers.runAction({
    action: 'read-artifact',
    input: hostilePathInput,
  })
  assert.equal(hostilePath.ok, false)
  if (!hostilePath.ok) assert.equal(hostilePath.status, 400)

  const hostileMemoryInput = {}
  Object.defineProperty(hostileMemoryInput, 'query', {
    enumerable: true,
    get() {
      throw new Error('hostile query')
    },
  })
  const hostileMemory = await handlers.runAction({
    action: 'read-memory-search',
    input: hostileMemoryInput,
  })
  assert.equal(hostileMemory.ok, false)
  if (!hostileMemory.ok) assert.equal(hostileMemory.status, 400)

  const hostileInnerProxy = new Proxy(
    {},
    {
      ownKeys: () => {
        throw new Error('hostile inner keys')
      },
    },
  )
  const innerProxyResult = await handlers.runAction({
    action: 'read-artifact',
    input: hostileInnerProxy,
  })
  assert.equal(innerProxyResult.ok, false)
  if (!innerProxyResult.ok) assert.equal(innerProxyResult.status, 400)

  const proxy = new Proxy(
    {},
    {
      ownKeys: () => {
        throw new Error('hostile keys')
      },
    },
  )
  const proxyResult = await handlers.runAction(proxy)
  assert.equal(proxyResult.ok, false)
})

test('runAction read-memory-search is read-only, parameterized and never throws on corrupt/missing stores', async (t) => {
  t.after(async () => {
    await disposeGuiRpcBridge()
  })
  const { dir } = tempWorkspace(t)
  const { dir: emptyDir } = tempWorkspace(t)
  const host = mockRpcHost()
  await registerGuiRpcBridge(host.context, { workspaceDir: dir })
  const handlers = host.calls[0]?.handlers
  assert.ok(handlers)

  const empty = await handlers.runAction({
    action: 'read-memory-search',
    input: { query: 'anything' },
  })
  assert.equal(empty.ok, true)
  if (empty.ok) {
    assert.deepEqual(empty.json, { ok: true, count: 0, results: [] })
  }

  const memoryDir = join(dir, '.pantheon', 'memory')
  mkdirSync(memoryDir, { recursive: true })
  const dbPath = join(memoryDir, 'memory.db')
  const db = new DatabaseSync(dbPath)
  ensureUnifiedSchema(db)
  const insert = db.prepare(
    'INSERT INTO memories (namespace, key, value, metadata, created_at) VALUES (?, ?, ?, ?, ?)',
  )
  insert.run('test', 'alpha-entry', 'alpha searchable value', null, new Date().toISOString())
  insert.run('other', 'beta-entry', 'unrelated beta value', null, new Date().toISOString())
  db.close()

  const found = await handlers.runAction({
    action: 'read-memory-search',
    input: { query: 'alpha', namespace: 'test', top_k: 5 },
  })
  assert.equal(found.ok, true)
  if (found.ok) {
    const json = found.json as {
      ok: boolean
      count: number
      results: Array<{ namespace: string; key: string; value: string }>
    }
    assert.equal(json.ok, true)
    assert.equal(json.count, 1)
    assert.equal(json.results[0]?.namespace, 'test')
    assert.equal(json.results[0]?.key, 'alpha-entry')
    assert.equal(json.results[0]?.value, 'alpha searchable value')
  }

  const wrongNamespace = await handlers.runAction({
    action: 'read-memory-search',
    input: { query: 'alpha', namespace: 'other' },
  })
  assert.equal(wrongNamespace.ok, true)
  if (wrongNamespace.ok) {
    assert.equal((wrongNamespace.json as { count: number }).count, 0)
  }

  const invalidInputs: unknown[] = [
    { action: 'read-memory-search', input: {} },
    { action: 'read-memory-search', input: { query: '   ' } },
    { action: 'read-memory-search', input: { query: 42 } },
    { action: 'read-memory-search', input: { query: 'alpha', top_k: -1 } },
    { action: 'read-memory-search', input: { query: 'alpha', top_k: 0 } },
    { action: 'read-memory-search', input: { query: 'alpha', top_k: '5' } },
    { action: 'read-memory-search', input: { query: 'alpha', extra: true } },
    { action: 'read-memory-search', input: { query: 'q'.repeat(MAX_MEMORY_QUERY_LENGTH + 1) } },
    { action: 'read-memory-search', input: { query: 'alpha', namespace: 'n'.repeat(129) } },
    { action: 'read-memory-search', input: { query: 'alpha', namespace: 'bad\u0001ns' } },
  ]
  for (const input of invalidInputs) {
    const result = await handlers.runAction(input)
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.status, 400)
  }

  const limits: number[] = []
  const limitSpy = createGuiRpcHandlers({
    workspaceDir: dir,
    searchMemory: (_workspace, input) => {
      limits.push(input.limit)
      return { count: 0, results: [] }
    },
  })
  for (const input of [
    { query: 'alpha' },
    { query: 'alpha', top_k: 100 },
    { query: 'alpha', top_k: 0.5 },
  ]) {
    const result = await limitSpy.runAction({ action: 'read-memory-search', input })
    assert.equal(result.ok, true)
  }
  assert.deepEqual(limits, [DEFAULT_MEMORY_RESULTS, MAX_MEMORY_RESULTS, 1])

  const rejecting = createGuiRpcHandlers({
    workspaceDir: emptyDir,
    searchMemory: async () => {
      throw new Error('query failed')
    },
  })
  const failedSearch = await rejecting.runAction({
    action: 'read-memory-search',
    input: { query: 'alpha' },
  })
  assert.equal(failedSearch.ok, false)
  if (!failedSearch.ok) {
    assert.equal(failedSearch.status, 500)
    assert.equal(failedSearch.error, 'memory_search_failed')
  }

  const corruptDir = join(emptyDir, '.pantheon', 'memory')
  mkdirSync(corruptDir, { recursive: true })
  writeFileSync(join(corruptDir, 'memory.db'), 'not a sqlite database')
  const corruptHandlers = createGuiRpcHandlers({ workspaceDir: emptyDir })
  const corrupt = await corruptHandlers.runAction({
    action: 'read-memory-search',
    input: { query: 'alpha' },
  })
  assert.equal(corrupt.ok, false)
  if (!corrupt.ok) {
    assert.equal(corrupt.status, 500)
    assert.equal(corrupt.error, 'memory_search_failed')
  }
})

test('Desktop can activate stable automatic updates with an isolated action', async (t) => {
  const { dir } = tempWorkspace(t)
  const calls: string[] = []
  const handlers = createGuiRpcHandlers({
    workspaceDir: dir,
    enableAutomaticUpdates: async (workspace) => {
      calls.push(workspace)
    },
  })
  for (const patch of [
    { updates: { action: 'enable-auto-update', package: 'other-package' } },
    { updates: { action: 'enable-auto-update' }, gates: { example: true } },
  ]) {
    assert.equal((await handlers.applySettings(patch)).ok, false)
  }
  assert.deepEqual(calls, [])
  assert.equal(
    (await handlers.applySettings({ updates: { action: 'enable-auto-update' } })).ok,
    true,
  )
  assert.deepEqual(calls, [dir])
})
test('portable input schemas validate exact client payloads with Ajv', () => {
  const definition = createGuiRpcDefinition()
  const ajv = new Ajv({ strict: false, allErrors: true })
  const validators = new Map<string, { check: (data: unknown) => boolean; errors: string }>()
  for (const method of GUI_RPC_METHODS) {
    const schema = definition.methods[method]?.input
    assert.ok(schema, `missing input schema for ${method}`)
    const compiled = ajv.compile(schema)
    validators.set(method, {
      check: (data) => compiled(data) === true,
      errors: ajv.errorsText(compiled.errors),
    })
  }
  const accepts = (method: string, payload: unknown): void => {
    const validator = validators.get(method)
    assert.ok(validator, `unknown method ${method}`)
    assert.equal(
      validator.check(payload),
      true,
      `expected ${method} schema to accept ${JSON.stringify(payload)}: ${validator.errors}`,
    )
  }
  const rejects = (method: string, payload: unknown): void => {
    const validator = validators.get(method)
    assert.ok(validator, `unknown method ${method}`)
    assert.equal(
      validator.check(payload),
      false,
      `expected ${method} schema to reject ${JSON.stringify(payload)}`,
    )
  }

  // Exact payloads emitted by src/plugins/tui/gui/bridge.js.
  accepts('snapshot', { full: false })
  accepts('snapshot', { full: true })
  accepts('postBoardMessage', { body: 'hello' })
  accepts('postBoardMessage', { body: 'hello', channel: 'general', tag: 'note' })
  accepts('saveSettings', { tab: 'board' })
  accepts('saveSettings', { tab: 'board', locale: 'pt', full: true })
  accepts('readSettings', {})
  accepts('applySettings', { gates: { 'gate-context-pruner': false } })
  accepts('applySettings', { decisionRouter: { enabled: true } })
  accepts('runAction', {
    action: 'read-artifact',
    input: { path: '.pantheon/deepwork/x/PLAN.md' },
  })
  accepts('runAction', { action: 'read-memory-search', input: { query: 'alpha' } })
  accepts('runAction', {
    action: 'read-memory-search',
    input: { query: 'alpha', namespace: 'test', top_k: 5 },
  })
  // Handler clamps positive out-of-range top_k values instead of the schema
  // rejecting them (schema has exclusiveMinimum: 0 and no maximum).
  accepts('runAction', {
    action: 'read-memory-search',
    input: { query: 'alpha', top_k: 0.5 },
  })
  accepts('runAction', {
    action: 'read-memory-search',
    input: { query: 'alpha', top_k: 100 },
  })

  rejects('snapshot', { full: 'yes' })
  rejects('snapshot', { full: true, extra: 1 })
  rejects('postBoardMessage', { body: ' padded ' })
  rejects('postBoardMessage', { body: 'ok', channel: ' general' })
  rejects('postBoardMessage', { body: 'x'.repeat(MAX_BOARD_BODY_LENGTH + 1) })
  rejects('postBoardMessage', { body: 'ok', tag: 'not-a-tag' })
  rejects('saveSettings', {})
  rejects('saveSettings', { theme: 'dark' })
  rejects('readSettings', { extra: 1 })
  rejects('applySettings', {})
  rejects('applySettings', { unknown: {} })
  rejects('runAction', { action: 'read-artifact', input: { path: 'x'.repeat(513) } })
  rejects('runAction', { action: 'read-memory-search', input: { query: 'alpha', top_k: 0 } })
  rejects('runAction', { action: 'read-memory-search', input: { query: 'alpha', top_k: -1 } })
  rejects('runAction', { action: 'read-memory-search', input: { query: 'alpha', top_k: '5' } })
  rejects('runAction', { action: 'read-memory-search', input: { query: 'q'.repeat(257) } })
})
