/**
 * Tests for the C2 host automations bridge (opencode-v26-alignment, D01:
 * feature-detect + fallback).
 *
 * Covers:
 *   - pure schedule <-> host automation descriptor mapping;
 *   - timeout translation (absent stays host default, shell clamped to the
 *     10-minute foreground cap, code automations no longer clamped at 30s,
 *     min 1s, invalid omitted);
 *   - idempotent sync create/update/delete with and without optional host
 *     `update`, marker persistence and duplicate collapse;
 *   - disabled mirrored entries delete their host automation, unsupported
 *     actions stay local;
 *   - hostile/missing/throwing host APIs never throw and leave the legacy
 *     scheduler + store untouched byte-for-byte;
 *   - TriggerScheduler skips mirrored entries (no timer, no event, fire ->
 *     skipped_mirrored) while non-mirrored entries keep scheduling;
 *   - importHostAutomations marker recovery + foreign/hostile shape handling.
 *
 * Run with: npx tsx tests/pantheon/host-automations.test.ts
 */
import { strict as assert } from 'node:assert'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { PantheonBus } from '../../src/pantheon/bus.ts'
import {
  createHostAutomationsBridge,
  createHostAutomationsToolDefinition,
  HOST_AUTOMATION_TOOL_NAME,
  HOST_SHELL_TIMEOUT_CAP_MS,
  hashHostAutomationDescriptor,
  hostAutomationDiscoveryGuidance,
  importHostAutomations,
  mapHostAutomationToSchedule,
  mapScheduleToHostAutomation,
  mapTimeoutToHost,
  parseHostDurationMs,
  syncSchedulesWithHost,
} from '../../src/pantheon/host-automations-bridge.ts'
import {
  type ScheduleRecord,
  ScheduleStore,
  TriggerScheduler,
} from '../../src/pantheon/trigger-scheduler.ts'

const NOW = 1_800_000_000_000

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function tempStore(t: { after(fn: () => void): void }): { store: ScheduleStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-host-automations-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return { store: new ScheduleStore({ filePath: join(dir, 'schedules.json') }), dir }
}

function shellSchedule(overrides: Partial<ScheduleRecord> = {}): ScheduleRecord {
  return {
    id: 'nightly',
    cron: '0 3 * * *',
    timezone: 'America/Sao_Paulo',
    wallClockMs: 90_000,
    action: { kind: 'shell', payload: { command: 'echo ok' } },
    enabled: true,
    ...overrides,
  }
}

interface HostAutomationRecord {
  id: string
  name: string
  trigger: Record<string, unknown>
  action: Record<string, unknown>
  [key: string]: unknown
}

interface HostCall {
  method: string
  input: unknown
  thisBound: boolean
}

interface MockHost {
  ctx: Record<string, unknown>
  calls: HostCall[]
  automations: Map<string, HostAutomationRecord>
  api: Record<string, unknown>
}

function createMockHost(
  options: {
    withUpdate?: boolean
    createError?: string
    listError?: string
    listShape?: 'array' | 'data'
    listValue?: unknown
    updateError?: string
    deleteError?: string
    ignoreListDirectory?: boolean
    projectID?: string
  } = {},
): MockHost {
  const calls: HostCall[] = []
  const automations = new Map<string, HostAutomationRecord>()
  let counter = 0
  const api: Record<string, unknown> = {}
  api.create = async function (this: unknown, input: Record<string, unknown>) {
    calls.push({ method: 'create', input: structuredClone(input), thisBound: this === api })
    if (options.createError !== undefined) throw new Error(options.createError)
    counter += 1
    const trigger = structuredClone((input.trigger ?? {}) as Record<string, unknown>)
    const record: HostAutomationRecord = {
      id: `aut_${counter}`,
      name: String(input.name),
      trigger,
      action: structuredClone((input.action ?? {}) as Record<string, unknown>),
      ...(typeof input.directory === 'string' ? { directory: input.directory } : {}),
      ...(options.projectID !== undefined ? { projectID: options.projectID } : {}),
      status: 'active',
      tz: typeof trigger.tz === 'string' ? trigger.tz : 'UTC',
    }
    automations.set(record.id, record)
    return structuredClone(record)
  }
  api.list = async function (this: unknown, ...args: unknown[]) {
    calls.push({ method: 'list', input: args, thisBound: this === api })
    if (options.listError !== undefined) throw new Error(options.listError)
    if (options.listValue !== undefined) return options.listValue
    const requestedDirectory =
      args[0] !== null && typeof args[0] === 'object'
        ? (args[0] as { directory?: unknown }).directory
        : undefined
    const items = [...automations.values()]
      .filter((entry) => {
        if (options.ignoreListDirectory === true) return true
        if (typeof requestedDirectory !== 'string') return true
        if (entry.directory === undefined) return true
        return entry.directory === requestedDirectory
      })
      .map((entry) => structuredClone(entry))
    return options.listShape === 'data' ? { data: items } : items
  }
  api.delete = async function (this: unknown, input: { automationID: string }) {
    calls.push({ method: 'delete', input: structuredClone(input), thisBound: this === api })
    if (options.deleteError !== undefined) throw new Error(options.deleteError)
    automations.delete(input.automationID)
    return undefined
  }
  if (options.withUpdate !== false) {
    api.update = async function (this: unknown, input: Record<string, unknown>) {
      calls.push({ method: 'update', input: structuredClone(input), thisBound: this === api })
      if (options.updateError !== undefined) throw new Error(options.updateError)
      const id = String(input.automationID)
      const existing = automations.get(id)
      if (existing === undefined) throw new Error(`not found: ${id}`)
      const trigger = structuredClone(
        (input.trigger ?? existing.trigger) as Record<string, unknown>,
      )
      const updated: HostAutomationRecord = {
        ...existing,
        id,
        name: String(input.name ?? existing.name),
        trigger,
        action: structuredClone((input.action ?? existing.action) as Record<string, unknown>),
        tz: typeof trigger.tz === 'string' ? trigger.tz : (existing.tz ?? 'UTC'),
      }
      automations.set(id, updated)
      return structuredClone(updated)
    }
  }
  return {
    ctx: {
      experimental: { automation: api },
      ...(options.projectID !== undefined
        ? { location: { project: { id: options.projectID } } }
        : {}),
    },
    calls,
    automations,
    api,
  }
}

class FakeTimers {
  private nextId = 1
  private timers = new Map<number, () => void>()

  setTimeout = (fn: () => void, _ms: number): unknown => {
    const id = this.nextId++
    this.timers.set(id, fn)
    return { id, unref() {} }
  }

  clearTimeout = (handle: unknown): void => {
    if (handle !== null && typeof handle === 'object' && 'id' in handle) {
      this.timers.delete((handle as { id: number }).id)
    }
  }

  pendingCount(): number {
    return this.timers.size
  }

  fireAll(): void {
    const entries = [...this.timers.entries()]
    this.timers.clear()
    for (const [, fn] of entries) fn()
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

// ---------------------------------------------------------------------------
// Pure mapping + timeout translation
// ---------------------------------------------------------------------------

test('mapping: cron/interval schedules map to host descriptors (shell/code/prompt actions)', () => {
  const shell = mapScheduleToHostAutomation(shellSchedule())
  assert.equal(shell.ok, true)
  if (!shell.ok) return
  assert.equal(shell.descriptor.name, 'pantheon:nightly')
  assert.deepEqual(shell.descriptor.trigger, {
    type: 'cron',
    cron: '0 3 * * *',
    tz: 'America/Sao_Paulo',
  })
  assert.deepEqual(shell.descriptor.action, {
    type: 'shell',
    command: 'echo ok',
    timeout: '90 seconds',
  })

  const code = mapScheduleToHostAutomation({
    id: 'code-tick',
    intervalMs: 30_000,
    wallClockMs: 45_000,
    action: { kind: 'code', payload: { code: 'return { done: true }', args: { a: 1 } } },
  })
  assert.equal(code.ok, true)
  if (!code.ok) return
  assert.deepEqual(code.descriptor.trigger, { type: 'every', every: '30 seconds', tz: 'UTC' })
  assert.deepEqual(code.descriptor.action, {
    type: 'code',
    code: 'return { done: true }',
    args: { a: 1 },
    timeout: '45 seconds',
  })

  const prompt = mapScheduleToHostAutomation({
    id: 'prompt-job',
    cron: '*/5 * * * *',
    action: {
      kind: 'prompt',
      payload: { prompt: 'Check the board', to: { subagent: 'zeus' } },
    },
  })
  assert.equal(prompt.ok, true)
  if (!prompt.ok) return
  assert.deepEqual(prompt.descriptor.action, {
    type: 'prompt',
    prompt: 'Check the board',
    to: { subagent: 'zeus' },
  })
  assert.equal('timeout' in prompt.descriptor.action, false, 'no invented timeout')
})

test('mapping: unsupported triggers/actions fail closed with a reason', () => {
  const eventOnly = mapScheduleToHostAutomation({
    id: 'evt',
    on: 'board:message',
    action: { kind: 'shell', payload: { command: 'echo hi' } },
  })
  assert.equal(eventOnly.ok, false)
  if (!eventOnly.ok) assert.equal(eventOnly.reason, 'unsupported-trigger')

  const noTrigger = mapScheduleToHostAutomation({
    id: 'none',
    action: { kind: 'shell', payload: { command: 'echo hi' } },
  })
  assert.equal(noTrigger.ok, false)

  const noCommand = mapScheduleToHostAutomation({
    id: 'bad-shell',
    cron: '* * * * *',
    action: { kind: 'shell', payload: {} },
  })
  assert.equal(noCommand.ok, false)
  if (!noCommand.ok) assert.equal(noCommand.reason, 'unsupported-action')

  const generic = mapScheduleToHostAutomation({
    id: 'poll',
    intervalMs: 60_000,
    action: { kind: 'poll-step' },
  })
  assert.equal(generic.ok, false)
  if (!generic.ok) assert.equal(generic.reason, 'unsupported-action')
})

test('timeout mapping: absent stays host default, shell clamps to 10 min, code keeps >30s, invalid omitted', () => {
  const absent = mapTimeoutToHost(undefined, 'shell')
  assert.equal(absent.omitted, true)
  assert.equal(absent.timeout, undefined)

  const shell90 = mapTimeoutToHost(90_000, 'shell')
  assert.equal(shell90.timeout, '90 seconds')
  assert.equal(shell90.clamped, false)

  const clamped = mapTimeoutToHost(900_000, 'shell')
  assert.equal(clamped.timeout, '600 seconds')
  assert.equal(clamped.clamped, true)
  assert.equal(HOST_SHELL_TIMEOUT_CAP_MS, 600_000)

  // 2.6 no longer caps code automations at 30 seconds.
  const code45 = mapTimeoutToHost(45_000, 'code')
  assert.equal(code45.timeout, '45 seconds')
  assert.equal(code45.clamped, false)

  const codeLong = mapTimeoutToHost(700_000, 'code')
  assert.equal(codeLong.timeout, '700 seconds')
  assert.equal(codeLong.clamped, false)

  const tooSmall = mapTimeoutToHost(400, 'shell')
  assert.equal(tooSmall.timeout, '1 second')
  assert.equal(tooSmall.clamped, true)

  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, '5000', null]) {
    const mapped = mapTimeoutToHost(bad, 'shell')
    assert.equal(mapped.omitted, true, `invalid timeout ${String(bad)} must be omitted`)
    assert.equal(mapped.timeout, undefined)
  }
})

// ---------------------------------------------------------------------------
// Sync with/without update
// ---------------------------------------------------------------------------

test('sync: create, idempotent re-sync, and in-place update when host update exists', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: true })
  store.saveAll([
    shellSchedule(),
    {
      id: 'code-tick',
      intervalMs: 30_000,
      wallClockMs: 45_000,
      action: { kind: 'code', payload: { code: 'return { done: true }' } },
      enabled: true,
    },
    {
      id: 'event-local',
      on: 'board:message',
      action: { kind: 'react' },
      enabled: true,
    },
  ])

  const first = await syncSchedulesWithHost({
    context: host.ctx,
    store,
    now: () => NOW,
  })
  assert.equal(first.status, 'synced')
  assert.equal(first.created, 2)
  assert.equal(first.skipped, 1)
  assert.equal(first.failed, 0)
  assert.equal(host.automations.size, 2)

  const persisted = store.load()
  const nightly = persisted.find((s) => s.id === 'nightly')
  const code = persisted.find((s) => s.id === 'code-tick')
  assert.ok(nightly?.hostAutomationId)
  assert.equal(nightly?.hostAutomationSyncedAt, NOW)
  assert.ok(code?.hostAutomationId)
  assert.equal(
    persisted.find((s) => s.id === 'event-local')?.hostAutomationId,
    undefined,
    'unsupported local entry is left legacy-scheduled',
  )
  for (const call of host.calls) assert.equal(call.thisBound, true, 'host methods keep `this`')
  const createCall = host.calls.find((c) => c.method === 'create')
  assert.ok(createCall)
  assert.equal(
    (createCall.input as { action?: { timeout?: string } }).action?.timeout,
    '90 seconds',
  )

  // Re-sync: no duplicates, no extra host calls beyond list.
  const callsBefore = host.calls.length
  const second = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 1000 })
  assert.equal(second.status, 'synced')
  assert.equal(second.created, 0)
  assert.equal(second.updated, 0)
  assert.equal(second.recreated, 0)
  assert.equal(second.unchanged, 2)
  assert.equal(host.automations.size, 2)
  assert.deepEqual(
    host.calls.slice(callsBefore).map((c) => c.method),
    ['list'],
  )

  // Change shell command -> update in place (no delete/create churn).
  const oldId = nightly.hostAutomationId
  store.saveAll([
    shellSchedule({
      action: { kind: 'shell', payload: { command: 'echo changed' } },
      ...(nightly?.hostAutomationId !== undefined
        ? {
            hostAutomationId: nightly.hostAutomationId,
            hostAutomationHash: nightly.hostAutomationHash,
            hostAutomationSyncedAt: nightly.hostAutomationSyncedAt,
          }
        : {}),
    }),
    {
      ...(code as ScheduleRecord),
    },
    {
      id: 'event-local',
      on: 'board:message',
      action: { kind: 'react' },
      enabled: true,
    },
  ])
  const callsBeforeUpdate = host.calls.length
  const third = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 2000 })
  assert.equal(third.updated, 1)
  assert.equal(third.created, 0)
  assert.equal(third.recreated, 0)
  assert.equal(host.automations.size, 2)
  const updateMethods = host.calls.slice(callsBeforeUpdate).map((c) => c.method)
  assert.ok(updateMethods.includes('update'))
  assert.equal(updateMethods.includes('delete'), false)
  assert.equal(updateMethods.includes('create'), false)
  assert.equal(host.automations.get(oldId as string)?.action.command, 'echo changed')
  const afterUpdate = store.load().find((s) => s.id === 'nightly')
  assert.equal(afterUpdate?.hostAutomationId, oldId)
  assert.notEqual(afterUpdate?.hostAutomationHash, nightly.hostAutomationHash)
})

test('sync: without optional update, changed entries are recreated (delete+create) without duplicates', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: false })
  store.saveAll([shellSchedule()])

  const first = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  assert.equal(first.created, 1)
  assert.equal(host.automations.size, 1)
  const firstId = store.load()[0]?.hostAutomationId
  assert.ok(firstId)

  const marker = store.load()[0]
  assert.ok(marker)
  store.saveAll([
    shellSchedule({
      action: { kind: 'shell', payload: { command: 'echo v2' } },
      hostAutomationId: marker.hostAutomationId,
      hostAutomationHash: marker.hostAutomationHash,
      hostAutomationSyncedAt: marker.hostAutomationSyncedAt,
    }),
  ])
  const callsBefore = host.calls.length
  const second = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 1000 })
  assert.equal(second.recreated, 1)
  assert.equal(second.updated, 0)
  assert.equal(host.automations.size, 1, 'old automation deleted, new one created')
  const methods = host.calls.slice(callsBefore).map((c) => c.method)
  const deleteAt = methods.indexOf('delete')
  const createAt = methods.indexOf('create')
  assert.ok(deleteAt >= 0 && createAt > deleteAt, 'delete before create')
  const newId = store.load()[0]?.hostAutomationId
  assert.ok(newId)
  assert.notEqual(newId, firstId)
  assert.equal(host.automations.get(newId as string)?.action.command, 'echo v2')

  const third = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 2000 })
  assert.equal(third.unchanged, 1)
  assert.equal(host.automations.size, 1)
})

test('sync: update failure keeps the old hash and retries on a later sync', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: true })
  store.saveAll([shellSchedule()])
  await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  const marker = store.load()[0]
  assert.ok(marker?.hostAutomationId)
  const hostId = marker.hostAutomationId
  store.saveAll([
    shellSchedule({
      action: { kind: 'shell', payload: { command: 'echo v2' } },
      hostAutomationId: marker.hostAutomationId,
      hostAutomationHash: marker.hostAutomationHash,
      hostAutomationSyncedAt: marker.hostAutomationSyncedAt,
    }),
  ])
  const originalUpdate = host.api.update
  host.api.update = async () => {
    throw new Error('update boom')
  }
  const failed = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 1000 })
  assert.equal(failed.failed, 1)
  assert.equal(failed.updated, 0)
  assert.equal(host.automations.get(hostId)?.action.command, 'echo ok', 'host left untouched')
  assert.equal(
    store.load()[0]?.hostAutomationHash,
    marker.hostAutomationHash,
    'old hash kept so the next sync retries',
  )
  host.api.update = originalUpdate
  const retried = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 2000 })
  assert.equal(retried.updated, 1)
  assert.equal(host.automations.get(hostId)?.action.command, 'echo v2')
})

test('sync: lost local marker adopts by deterministic host name and collapses duplicates', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: true })
  const descriptor = mapScheduleToHostAutomation(shellSchedule())
  assert.equal(descriptor.ok, true)
  if (!descriptor.ok) return
  // Two host automations with the same Pantheon-owned name (simulating dupes).
  host.automations.set('aut_dup1', {
    id: 'aut_dup1',
    name: descriptor.descriptor.name,
    trigger: structuredClone(descriptor.descriptor.trigger as Record<string, unknown>),
    action: structuredClone(descriptor.descriptor.action as Record<string, unknown>),
  })
  host.automations.set('aut_dup2', {
    id: 'aut_dup2',
    name: descriptor.descriptor.name,
    trigger: structuredClone(descriptor.descriptor.trigger as Record<string, unknown>),
    action: structuredClone(descriptor.descriptor.action as Record<string, unknown>),
  })
  store.saveAll([shellSchedule()]) // no hostAutomationId marker

  const summary = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  assert.equal(summary.status, 'synced')
  assert.equal(summary.created, 0, 'no duplicate created')
  assert.equal(host.automations.size, 1)
  const remainingId = [...host.automations.keys()][0]
  assert.ok(remainingId)
  const local = store.load()[0]
  assert.equal(local?.hostAutomationId, remainingId)
  assert.ok(local?.hostAutomationHash)
  assert.equal(summary.entries.filter((e) => e.action === 'deleted').length, 1)
})

test('sync: disabled mirrored entries delete their host automation; disabled local entries skip', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: true })
  store.saveAll([shellSchedule(), shellSchedule({ id: 'off', enabled: false })])
  await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  assert.equal(host.automations.size, 1)

  const mirrored = store.load()[0]
  assert.ok(mirrored)
  store.saveAll([
    {
      ...mirrored,
      enabled: false,
    },
    shellSchedule({ id: 'off', enabled: false }),
  ])
  const summary = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 1000 })
  assert.equal(summary.deleted, 1)
  assert.equal(host.automations.size, 0)
  const persisted = store.load().find((s) => s.id === 'nightly')
  assert.equal(persisted?.hostAutomationId, undefined)
  assert.equal(persisted?.hostAutomationHash, undefined)
  const skippedDisabled = summary.entries.find((e) => e.scheduleId === 'off')
  assert.equal(skippedDisabled?.action, 'skipped')
  assert.equal(skippedDisabled?.reason, 'disabled')
})

test('sync: mapping changes to unsupported actions delete stale host mirrors', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: true })
  store.saveAll([shellSchedule()])
  await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  const mirrored = store.load()[0]
  assert.ok(mirrored?.hostAutomationId)

  store.saveAll([
    {
      ...mirrored,
      action: { kind: 'poll-step' },
    },
  ])
  const summary = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 1000 })
  assert.equal(summary.deleted, 1)
  assert.equal(host.automations.size, 0)
  assert.equal(store.load()[0]?.hostAutomationId, undefined)
})

// ---------------------------------------------------------------------------
// Host unavailable / hostile / no-throw
// ---------------------------------------------------------------------------

test('sync: missing/partial/throwing host API is a no-op that leaves store and legacy scheduler unchanged', async (t) => {
  const { store, dir } = tempStore(t)
  store.saveAll([shellSchedule()])
  const filePath = join(dir, 'schedules.json')
  const beforeBytes = readFileSync(filePath, 'utf8')

  const throwing = Object.defineProperty({}, 'experimental', {
    enumerable: true,
    get() {
      throw new Error('boom:experimental')
    },
  })
  const contexts: readonly unknown[] = [
    undefined,
    null,
    {},
    { experimental: {} },
    { experimental: { automation: { list: async () => [], delete: async () => undefined } } },
    throwing,
  ]
  for (const ctx of contexts) {
    const summary = await syncSchedulesWithHost({ context: ctx, store, now: () => NOW })
    assert.equal(summary.status, 'host-unavailable')
    assert.equal(summary.created, 0)
    assert.equal(summary.updated, 0)
    assert.equal(summary.recreated, 0)
    assert.equal(summary.deleted, 0)
    assert.deepEqual(summary.entries, [])
  }
  assert.equal(readFileSync(filePath, 'utf8'), beforeBytes, 'store untouched without host API')

  // Legacy scheduler behavior is completely unchanged: the entry still arms a timer and fires.
  const timers = new FakeTimers()
  let fires = 0
  const scheduler = new TriggerScheduler({
    enabled: true,
    store,
    timers,
    now: () => NOW,
    onFire: async () => {
      fires += 1
      return { changedFiles: ['ok'] }
    },
  })
  scheduler.start()
  assert.equal(timers.pendingCount(), 1)
  timers.fireAll()
  await scheduler.settled()
  assert.equal(fires, 1)
  scheduler.dispose()
})

test('sync: throwing/malformed host calls never throw, keep markers accurate and allow retry', async (t) => {
  const { store } = tempStore(t)
  store.saveAll([shellSchedule()])

  const throwingCreate = createMockHost({ withUpdate: true, createError: 'create boom' })
  const failed = await syncSchedulesWithHost({
    context: throwingCreate.ctx,
    store,
    now: () => NOW,
  })
  assert.equal(failed.status, 'partial')
  assert.equal(failed.failed, 1)
  assert.equal(failed.created, 0)
  assert.equal(store.load()[0]?.hostAutomationId, undefined, 'failed create must not mark mirrored')

  const malformedList = createMockHost({ withUpdate: true, listValue: 'not-a-list' })
  const malformed = await syncSchedulesWithHost({
    context: malformedList.ctx,
    store,
    now: () => NOW,
  })
  assert.equal(malformed.status, 'error')
  assert.ok(malformed.error !== undefined)

  const throwingList = createMockHost({ withUpdate: true, listError: 'list boom' })
  const listFailed = await syncSchedulesWithHost({
    context: throwingList.ctx,
    store,
    now: () => NOW,
  })
  assert.equal(listFailed.status, 'error')
  assert.equal(store.load()[0]?.hostAutomationId, undefined)

  // Retry succeeds after the host recovers.
  const healthy = createMockHost({ withUpdate: true })
  const retried = await syncSchedulesWithHost({ context: healthy.ctx, store, now: () => NOW })
  assert.equal(retried.created, 1)
  assert.ok(store.load()[0]?.hostAutomationId)
})

test('sync: corrupt store fails closed without throwing or calling the host', async (t) => {
  const { store, dir } = tempStore(t)
  const filePath = join(dir, 'schedules.json')
  const host = createMockHost({ withUpdate: true })
  const { writeFileSync } = await import('node:fs')
  writeFileSync(
    filePath,
    `${JSON.stringify({ version: 1, schedules: [{ id: 'bad' }] }, null, 2)}\n`,
    'utf8',
  )
  const summary = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  assert.equal(summary.status, 'error')
  assert.ok(summary.error?.includes('schedules.json'))
  assert.equal(host.automations.size, 0)
})

// ---------------------------------------------------------------------------
// Scheduler: single source of truth (no double-schedule)
// ---------------------------------------------------------------------------

test('scheduler: mirrored entries are skipped (no timer/event/fire) while non-mirrored schedule normally', async (t) => {
  const { store } = tempStore(t)
  store.saveAll([
    shellSchedule({
      id: 'mirror',
      intervalMs: 10_000,
      cron: undefined,
      hostAutomationId: 'aut_1',
      hostAutomationHash: 'hash-1',
      hostAutomationSyncedAt: NOW,
    }),
    {
      id: 'mirror-evt',
      on: 'board:message',
      action: { kind: 'react' },
      hostAutomationId: 'aut_2',
    },
    {
      id: 'local',
      intervalMs: 10_000,
      action: { kind: 'poll-step' },
      enabled: true,
    },
  ])
  const timers = new FakeTimers()
  const bus = new PantheonBus()
  const fired: string[] = []
  const scheduler = new TriggerScheduler({
    enabled: true,
    store,
    bus,
    timers,
    now: () => NOW,
    onFire: async (ctx) => {
      fired.push(ctx.scheduleId)
      return { changedFiles: ['ok'] }
    },
  })
  scheduler.start()
  assert.equal(timers.pendingCount(), 1, 'only the non-mirrored local entry arms a timer')
  assert.equal(scheduler.nextRunAt('mirror'), undefined)
  assert.equal((await scheduler.fire('mirror')).status, 'skipped_mirrored')

  bus.emit('board:message', {
    seq: 1,
    channel: 'c',
    threadId: 't',
    from: 'apollo',
    mentions: [],
    tag: 'note',
    summary: 's',
    timestamp: NOW,
  })
  await flushMicrotasks()
  assert.deepEqual(fired, [], 'mirrored event entry is not subscribed')

  timers.fireAll()
  await flushMicrotasks()
  await scheduler.settled()
  assert.deepEqual(fired, ['local'])
  scheduler.dispose()
})

test('scheduler: a schedule mirrored by sync is not double-scheduled by Pantheon', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: true })
  store.saveAll([
    shellSchedule({ id: 'paired', intervalMs: 10_000, cron: undefined }),
    { id: 'local', intervalMs: 10_000, action: { kind: 'poll-step' }, enabled: true },
  ])
  await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  const timers = new FakeTimers()
  const scheduler = new TriggerScheduler({
    enabled: true,
    store,
    timers,
    now: () => NOW,
    onFire: async () => ({ changedFiles: ['ok'] }),
  })
  scheduler.start()
  assert.equal(timers.pendingCount(), 1, 'only the unmirrored entry is timer-scheduled')
  assert.ok(scheduler.getSchedule('paired')?.hostAutomationId)
  scheduler.dispose()
})

// ---------------------------------------------------------------------------
// Import host automations
// ---------------------------------------------------------------------------

test('import: recovers markers, imports Pantheon-managed entries, skips foreign/hostile shapes, idempotent', async (t) => {
  const { store } = tempStore(t)
  store.saveAll([
    shellSchedule({
      id: 'nightly',
      intervalMs: 30_000,
      cron: undefined,
      wallClockMs: 90_000,
    }),
  ])
  const descriptor = mapScheduleToHostAutomation(
    shellSchedule({ id: 'nightly', intervalMs: 30_000, cron: undefined, wallClockMs: 90_000 }),
  )
  assert.equal(descriptor.ok, true)
  if (!descriptor.ok) return

  const hostileGetter = Object.defineProperty({}, 'name', {
    enumerable: true,
    get() {
      throw new Error('boom:name')
    },
  })
  const host = createMockHost({
    withUpdate: true,
    listShape: 'data',
    listValue: [
      // Existing Pantheon-owned automation whose local marker was lost.
      {
        id: 'aut_existing',
        name: descriptor.descriptor.name,
        trigger: structuredClone(descriptor.descriptor.trigger),
        action: structuredClone(descriptor.descriptor.action),
      },
      // New Pantheon-owned automation (cron + shell).
      {
        id: 'aut_new',
        name: 'pantheon:new-job',
        trigger: { type: 'cron', cron: '*/10 * * * *', tz: 'UTC' },
        action: { type: 'shell', command: 'echo new' },
      },
      // Foreign host automation: left to the host /automation UI.
      {
        id: 'aut_foreign',
        name: 'daily-report',
        trigger: { type: 'cron', cron: '0 8 * * *' },
        action: { type: 'shell', command: 'echo report' },
      },
      // Hostile/malformed entries.
      null,
      42,
      {},
      {
        id: 'aut_bad_trigger',
        name: 'pantheon:bad',
        trigger: { type: 'at', at: 'in 5 minutes' },
        action: { type: 'shell', command: 'x' },
      },
      {
        id: 'aut_bad_action',
        name: 'pantheon:bad2',
        trigger: { type: 'cron', cron: '* * * * *' },
        action: { type: 'nope' },
      },
      hostileGetter,
    ],
  })

  const summary = await importHostAutomations({ context: host.ctx, store, now: () => NOW })
  assert.equal(summary.status, 'ok')
  assert.equal(summary.imported, 2, 'one marker recovery + one new entry')
  assert.ok(summary.skipped >= 6)

  const schedules = store.load()
  const nightly = schedules.find((s) => s.id === 'nightly')
  assert.equal(nightly?.hostAutomationId, 'aut_existing')
  assert.ok(nightly?.hostAutomationHash)
  const imported = schedules.find((s) => s.id === 'new-job')
  assert.ok(imported)
  assert.equal(imported?.hostAutomationId, 'aut_new')
  assert.equal(imported?.cron, '*/10 * * * *')
  assert.equal(imported?.timezone, 'UTC')
  assert.deepEqual(imported?.action, { kind: 'shell', payload: { command: 'echo new' } })
  assert.equal(imported?.enabled, true)
  assert.equal(
    schedules.find((s) => s.id === 'daily-report'),
    undefined,
  )

  const repeat = await importHostAutomations({ context: host.ctx, store, now: () => NOW + 1000 })
  assert.equal(repeat.status, 'ok')
  assert.equal(repeat.imported, 0)
  assert.equal(repeat.failed, 0)
  assert.equal(store.load().length, 2)
})

test('mapHostAutomationToSchedule: hostile shapes never throw and reject foreign/invalid entries', () => {
  const throwing = Object.defineProperty({}, 'id', {
    get() {
      throw new Error('boom:id')
    },
  })
  const shapes: readonly unknown[] = [
    undefined,
    null,
    0,
    'str',
    [],
    {},
    throwing,
    {
      id: 'aut_1',
      name: 'foreign',
      trigger: { type: 'cron', cron: '* * * * *' },
      action: { type: 'shell', command: 'x' },
    },
    {
      id: 'aut_2',
      name: 'pantheon:x',
      trigger: { type: 'event', server: 'mcp', event: 'push' },
      action: { type: 'shell', command: 'x' },
    },
    {
      id: 'aut_3',
      name: 'pantheon:x',
      trigger: { type: 'every', every: 'nonsense' },
      action: { type: 'shell', command: 'x' },
    },
    {
      id: 'aut_4',
      name: 'pantheon:x',
      trigger: { type: 'cron', cron: '* * * * *' },
      action: { type: 'shell', command: '' },
    },
  ]
  for (const shape of shapes) {
    const mapped = mapHostAutomationToSchedule(shape)
    assert.equal(mapped.ok, false)
  }

  const valid = mapHostAutomationToSchedule({
    id: 'aut_ok',
    name: 'pantheon:ok',
    trigger: { type: 'every', every: '2 minutes', tz: 'UTC' },
    action: { type: 'code', code: 'return', args: { k: 1 }, timeout: '5 seconds' },
  })
  assert.equal(valid.ok, true)
  if (!valid.ok) return
  assert.equal(valid.schedule.id, 'ok')
  assert.equal(valid.schedule.intervalMs, 120_000)
  assert.equal(valid.schedule.timezone, 'UTC')
  assert.equal(valid.schedule.wallClockMs, 5000)
  assert.deepEqual(valid.schedule.action, {
    kind: 'code',
    payload: { code: 'return', args: { k: 1 } },
  })
})

test('import: unavailable host or malformed list is reported without throwing or writing', async (t) => {
  const { store, dir } = tempStore(t)
  store.saveAll([shellSchedule()])
  const before = readFileSync(join(dir, 'schedules.json'), 'utf8')

  const unavailable = await importHostAutomations({ context: {}, store, now: () => NOW })
  assert.equal(unavailable.status, 'host-unavailable')
  assert.equal(unavailable.imported, 0)

  const malformedHost = createMockHost({ listValue: { nope: true } })
  const malformed = await importHostAutomations({
    context: malformedHost.ctx,
    store,
    now: () => NOW,
  })
  assert.equal(malformed.status, 'error')
  assert.equal(readFileSync(join(dir, 'schedules.json'), 'utf8'), before)
})

// ---------------------------------------------------------------------------
// C2-fix regressions: tz default, ms precision, safe ids, scoping, orphans,
// live scheduler coordination, status/tz/hash import, explicit trigger
// ---------------------------------------------------------------------------

test('mapping: cron timezone defaults to UTC; durations keep ms precision without upward rounding', () => {
  const defaultTz = mapScheduleToHostAutomation(
    shellSchedule({ timezone: undefined, cron: '0 3 * * *' }),
  )
  assert.equal(defaultTz.ok, true)
  if (!defaultTz.ok) return
  assert.deepEqual(defaultTz.descriptor.trigger, {
    type: 'cron',
    cron: '0 3 * * *',
    tz: 'UTC',
  })

  const interval = mapScheduleToHostAutomation({
    id: 'fast',
    intervalMs: 1500,
    timezone: undefined,
    action: { kind: 'shell', payload: { command: 'echo fast' } },
  })
  assert.equal(interval.ok, true)
  if (!interval.ok) return
  assert.deepEqual(interval.descriptor.trigger, {
    type: 'every',
    every: '1.5 seconds',
    tz: 'UTC',
  })

  const timeout = mapTimeoutToHost(1500, 'code')
  assert.equal(timeout.timeout, '1.5 seconds')
  assert.equal(timeout.timeoutMs, 1500)
  const timeout2500 = mapTimeoutToHost(2500, 'shell')
  assert.equal(timeout2500.timeout, '2.5 seconds')
  assert.equal(timeout2500.timeoutMs, 2500)
  assert.equal(parseHostDurationMs('1.5 seconds'), 1500)
  assert.equal(parseHostDurationMs('1500 millis'), 1500)
  assert.equal(parseHostDurationMs('500 millis'), 500)
})

test('mapping: unsafe schedule ids are rejected before host naming', () => {
  for (const id of ['bad:id', 'bad id', 'bad\nid', ' leading', '', 'pantheon:x']) {
    const mapped = mapScheduleToHostAutomation({
      id,
      cron: '* * * * *',
      action: { kind: 'shell', payload: { command: 'echo x' } },
    })
    assert.equal(mapped.ok, false, `id ${JSON.stringify(id)} must be rejected`)
    if (!mapped.ok) assert.equal(mapped.reason, 'invalid-schedule-id')
  }
})

test('reverse mapping: tz falls back to Info.tz, missing tz for cron rejects, status paused/done skipped, hash uses listed descriptor', () => {
  const fromRecordTz = mapHostAutomationToSchedule({
    id: 'aut_tz',
    name: 'pantheon:tz-job',
    status: 'active',
    trigger: { type: 'cron', cron: '0 3 * * *' },
    tz: 'Europe/Paris',
    action: { type: 'shell', command: 'echo tz' },
  })
  assert.equal(fromRecordTz.ok, true)
  if (!fromRecordTz.ok) return
  assert.equal(fromRecordTz.schedule.timezone, 'Europe/Paris')

  const missingTz = mapHostAutomationToSchedule({
    id: 'aut_notz',
    name: 'pantheon:no-tz',
    trigger: { type: 'cron', cron: '0 3 * * *' },
    action: { type: 'shell', command: 'echo tz' },
  })
  assert.equal(missingTz.ok, false)
  if (!missingTz.ok) assert.equal(missingTz.reason, 'missing-timezone')

  for (const status of ['paused', 'done'] as const) {
    const skipped = mapHostAutomationToSchedule({
      id: 'aut_status',
      name: 'pantheon:status',
      status,
      trigger: { type: 'cron', cron: '* * * * *', tz: 'UTC' },
      action: { type: 'shell', command: 'echo status' },
    })
    assert.equal(skipped.ok, false)
    if (!skipped.ok) assert.equal(skipped.reason, `host-status-${status}`)
  }

  const listed = {
    id: 'aut_hash',
    name: 'pantheon:hash-job',
    status: 'active',
    trigger: { type: 'cron', cron: '0 3 * * *', tz: 'Europe/Paris' },
    action: { type: 'shell', command: 'echo listed', timeout: '3 seconds' },
  }
  const mapped = mapHostAutomationToSchedule(listed)
  assert.equal(mapped.ok, true)
  if (!mapped.ok) return
  const expectedHash = hashHostAutomationDescriptor({
    name: 'pantheon:hash-job',
    trigger: { type: 'cron', cron: '0 3 * * *', tz: 'Europe/Paris' },
    action: { type: 'shell', command: 'echo listed', timeout: '3 seconds' },
  })
  assert.equal(mapped.descriptorHash, expectedHash, 'hash comes from the listed host descriptor')

  // `every` with timezone only in top-level `Info.tz`: the normalized
  // descriptor must carry the resolved zone so the hash matches the forward
  // map (otherwise every sync would see drift and rewrite the host job).
  const everyTz = mapHostAutomationToSchedule({
    id: 'aut_every_tz',
    name: 'pantheon:every-tz',
    status: 'active',
    trigger: { type: 'every', every: '30 seconds' },
    tz: 'Asia/Tokyo',
    action: { type: 'shell', command: 'echo every' },
  })
  assert.equal(everyTz.ok, true)
  if (!everyTz.ok) return
  assert.equal(everyTz.schedule.timezone, 'Asia/Tokyo')
  const forwardEvery = mapScheduleToHostAutomation(everyTz.schedule)
  assert.equal(forwardEvery.ok, true)
  if (!forwardEvery.ok) return
  assert.deepEqual(forwardEvery.descriptor.trigger, {
    type: 'every',
    every: '30 seconds',
    tz: 'Asia/Tokyo',
  })
  assert.equal(
    everyTz.descriptorHash,
    hashHostAutomationDescriptor(forwardEvery.descriptor),
    'every round-trip hash uses the resolved Info.tz timezone',
  )

  const localDescriptor = mapScheduleToHostAutomation(
    shellSchedule({
      id: 'hash-job',
      action: { kind: 'shell', payload: { command: 'echo local' } },
    }),
  )
  assert.equal(localDescriptor.ok, true)
  if (localDescriptor.ok) {
    assert.notEqual(
      hashHostAutomationDescriptor(localDescriptor.descriptor),
      mapped.descriptorHash,
      'host drift is observable from the listed descriptor hash',
    )
  }
})

test('sync: deleting a local schedule sweeps its host automation and import does not resurrect it', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: true })
  store.saveAll([shellSchedule()])
  await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  assert.equal(host.automations.size, 1)

  // Local deletion: schedules.json no longer has the entry.
  store.saveAll([])
  const swept = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 1000 })
  assert.equal(swept.status, 'synced')
  assert.equal(swept.deleted, 1)
  assert.equal(host.automations.size, 0, 'orphan host automation deleted')
  const orphanEntry = swept.entries.find((entry) => entry.reason === 'orphan')
  assert.equal(orphanEntry?.scheduleId, 'nightly')
  assert.equal(orphanEntry?.action, 'deleted')

  const imported = await importHostAutomations({ context: host.ctx, store, now: () => NOW + 2000 })
  assert.equal(imported.imported, 0)
  assert.equal(store.load().length, 0, 'deleted schedule is not resurrected by import')
})

test('sync: directory scope isolates worktrees sharing a project and passes directory on list/create', async (t) => {
  const { store: storeA, dir: dirA } = tempStore(t)
  const { store: storeB, dir: dirB } = tempStore(t)
  // ignoreListDirectory forces the bridge's own Info.directory verification;
  // both directories also share one host projectID.
  const host = createMockHost({
    withUpdate: true,
    projectID: 'proj_shared',
    ignoreListDirectory: true,
  })
  storeA.saveAll([
    shellSchedule({ id: 'shared', action: { kind: 'shell', payload: { command: 'echo A' } } }),
  ])
  storeB.saveAll([
    shellSchedule({ id: 'shared', action: { kind: 'shell', payload: { command: 'echo B' } } }),
  ])

  const first = await syncSchedulesWithHost({
    context: host.ctx,
    store: storeA,
    workspaceDir: dirA,
    now: () => NOW,
  })
  assert.equal(first.created, 1)
  const listCall = host.calls.find((call) => call.method === 'list')
  assert.ok(listCall)
  const listInput = Array.isArray(listCall.input)
    ? (listCall.input[0] as { directory?: string } | undefined)
    : undefined
  assert.equal(listInput?.directory, resolve(dirA), 'list receives the workspace directory')
  const createA = host.calls.find((call) => call.method === 'create')
  assert.ok(createA)
  assert.equal((createA.input as { directory?: string }).directory, resolve(dirA))

  const second = await syncSchedulesWithHost({
    context: host.ctx,
    store: storeB,
    workspaceDir: dirB,
    now: () => NOW,
  })
  assert.equal(second.created, 1)
  assert.equal(host.automations.size, 2, 'same schedule id in two directories does not collide')
  const actionsByDir = [...host.automations.values()]
    .map((entry) => [entry.directory, entry.action.command] as const)
    .sort((left, right) => String(left[0]).localeCompare(String(right[0])))
  const expectedByDir = [
    [resolve(dirA), 'echo A'],
    [resolve(dirB), 'echo B'],
  ].sort((left, right) => String(left[0]).localeCompare(String(right[0])))
  assert.deepEqual(actionsByDir, expectedByDir)

  // Updating A must not touch B's automation with the same schedule id.
  const currentA = storeA.load()[0]
  assert.ok(currentA)
  storeA.saveAll([
    {
      ...currentA,
      action: { kind: 'shell', payload: { command: 'echo A2' } },
    },
  ])
  const third = await syncSchedulesWithHost({
    context: host.ctx,
    store: storeA,
    workspaceDir: dirA,
    now: () => NOW + 1000,
  })
  assert.equal(third.updated, 1)
  assert.equal(host.automations.size, 2)
  const entryB = [...host.automations.values()].find((entry) => entry.directory === resolve(dirB))
  assert.equal(entryB?.action.command, 'echo B', 'directory B automation untouched')

  // Import in a third empty workspace ignores out-of-scope host entries.
  const { store: storeC } = tempStore(t)
  const imported = await importHostAutomations({
    context: host.ctx,
    store: storeC,
    workspaceDir: join(dirA, 'other-workspace'),
    now: () => NOW + 2000,
  })
  assert.equal(imported.imported, 0)
  assert.equal(storeC.load().length, 0)
})

test('sync: lost marker adopts in place without delete/create/update when host descriptor matches', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: false })
  const descriptor = mapScheduleToHostAutomation(shellSchedule())
  assert.equal(descriptor.ok, true)
  if (!descriptor.ok) return
  host.automations.set('aut_keep', {
    id: 'aut_keep',
    name: descriptor.descriptor.name,
    trigger: structuredClone(descriptor.descriptor.trigger as Record<string, unknown>),
    action: structuredClone(descriptor.descriptor.action as Record<string, unknown>),
    status: 'active',
    tz: 'America/Sao_Paulo',
  })
  store.saveAll([shellSchedule()])

  const summary = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  assert.equal(summary.status, 'synced')
  assert.equal(summary.unchanged, 1)
  assert.equal(summary.created, 0)
  assert.equal(summary.updated, 0)
  assert.equal(summary.recreated, 0)
  assert.equal(summary.deleted, 0)
  assert.deepEqual(
    host.calls.map((call) => call.method),
    ['list'],
    'matching host descriptor adopts the marker without any host mutation',
  )
  assert.equal(host.automations.size, 1)
  assert.equal(store.load()[0]?.hostAutomationId, 'aut_keep')
  assert.equal(summary.entries[0]?.reason, 'marker-adopted')
})

test('sync: host drift on an unchanged local entry is detected and restored', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: true })
  store.saveAll([shellSchedule()])
  await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  assert.equal(host.automations.size, 1)
  const id = [...host.automations.keys()][0] as string
  const drifted = host.automations.get(id)
  assert.ok(drifted)
  host.automations.set(id, {
    ...drifted,
    action: { ...drifted.action, command: 'echo drifted' },
  })

  const repaired = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 1000 })
  assert.equal(repaired.updated, 1)
  assert.equal(host.automations.get(id)?.action.command, 'echo ok')
})

test('sync: re-enabling a disabled mirrored schedule creates and remirrors it', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: true })
  store.saveAll([shellSchedule()])
  await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  const mirrored = store.load()[0]
  assert.ok(mirrored?.hostAutomationId)

  store.saveAll([{ ...mirrored, enabled: false }])
  const disabled = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 1000 })
  assert.equal(disabled.deleted, 1)
  assert.equal(host.automations.size, 0)
  assert.equal(store.load()[0]?.hostAutomationId, undefined)

  const reenabledLocal = store.load()[0]
  assert.ok(reenabledLocal)
  store.saveAll([{ ...reenabledLocal, enabled: true }])
  const reenabled = await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW + 2000 })
  assert.equal(reenabled.created, 1)
  assert.equal(host.automations.size, 1)
  assert.ok(store.load()[0]?.hostAutomationId)
})

test('import: paused/done statuses are skipped, Info.tz fallback is kept, and hash matches listed descriptor', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({
    withUpdate: true,
    listShape: 'data',
    listValue: [
      {
        id: 'aut_paused',
        name: 'pantheon:paused-job',
        status: 'paused',
        trigger: { type: 'cron', cron: '* * * * *', tz: 'UTC' },
        action: { type: 'shell', command: 'echo paused' },
      },
      {
        id: 'aut_done',
        name: 'pantheon:done-job',
        status: 'done',
        trigger: { type: 'cron', cron: '* * * * *', tz: 'UTC' },
        action: { type: 'shell', command: 'echo done' },
      },
      {
        id: 'aut_tz',
        name: 'pantheon:tz-fallback',
        status: 'active',
        trigger: { type: 'cron', cron: '* * * * *' },
        tz: 'Asia/Tokyo',
        action: { type: 'shell', command: 'echo tz', timeout: '2.5 seconds' },
      },
    ],
  })
  const summary = await importHostAutomations({ context: host.ctx, store, now: () => NOW })
  assert.equal(summary.status, 'ok')
  assert.equal(summary.imported, 1)
  assert.ok(summary.skipped >= 2)
  const schedules = store.load()
  assert.equal(
    schedules.some((s) => s.id === 'paused-job'),
    false,
  )
  assert.equal(
    schedules.some((s) => s.id === 'done-job'),
    false,
  )
  const imported = schedules.find((s) => s.id === 'tz-fallback')
  assert.ok(imported)
  assert.equal(imported.timezone, 'Asia/Tokyo')
  assert.equal(imported.wallClockMs, 2500)
  assert.equal(
    imported.hostAutomationHash,
    hashHostAutomationDescriptor({
      name: 'pantheon:tz-fallback',
      trigger: { type: 'cron', cron: '* * * * *', tz: 'Asia/Tokyo' },
      action: { type: 'shell', command: 'echo tz', timeout: '2.5 seconds' },
    }),
  )
})

test('scheduler: a live scheduler reloads mirror markers after sync and later persist keeps them', async (t) => {
  const { store } = tempStore(t)
  const host = createMockHost({ withUpdate: true })
  store.saveAll([
    shellSchedule({ id: 'paired', intervalMs: 10_000, cron: undefined }),
    { id: 'local', intervalMs: 10_000, action: { kind: 'poll-step' }, enabled: true },
  ])
  const timers = new FakeTimers()
  const scheduler = new TriggerScheduler({
    enabled: true,
    store,
    timers,
    now: () => NOW,
    onFire: async () => ({ changedFiles: ['ok'] }),
  })
  scheduler.start()
  assert.equal(timers.pendingCount(), 2)

  await syncSchedulesWithHost({ context: host.ctx, store, now: () => NOW })
  assert.ok(scheduler.getSchedule('paired')?.hostAutomationId, 'live scheduler sees the marker')
  assert.equal(timers.pendingCount(), 1, 'mirrored entry timer is cleared after reload')
  assert.equal(scheduler.nextRunAt('paired'), undefined)
  assert.equal((await scheduler.fire('paired')).status, 'skipped_mirrored')

  // A scheduler-driven persist must not drop the bridge markers.
  scheduler.setEnabled('local', true)
  const persisted = store.load()
  assert.ok(persisted.find((s) => s.id === 'paired')?.hostAutomationId)
  assert.ok(persisted.find((s) => s.id === 'paired')?.hostAutomationHash)
  scheduler.dispose()

  // Constructed before sync, started after sync: start reloads and skips it.
  const { store: store2 } = tempStore(t)
  const host2 = createMockHost({ withUpdate: true })
  store2.saveAll([
    shellSchedule({ id: 'paired2', intervalMs: 10_000, cron: undefined }),
    { id: 'local2', intervalMs: 10_000, action: { kind: 'poll-step' }, enabled: true },
  ])
  const scheduler2 = new TriggerScheduler({
    enabled: true,
    store: store2,
    timers: new FakeTimers(),
    now: () => NOW,
    onFire: async () => ({ changedFiles: ['ok'] }),
  })
  await syncSchedulesWithHost({ context: host2.ctx, store: store2, now: () => NOW })
  scheduler2.start()
  // FakeTimers instance was not retained; verify via scheduler state instead.
  assert.equal(scheduler2.nextRunAt('paired2'), undefined)
  assert.ok(scheduler2.getSchedule('paired2')?.hostAutomationId)
  scheduler2.dispose()
})

test('scheduler: reload during an in-flight fire preserves run accounting on the live record', async (t) => {
  const { store } = tempStore(t)
  store.saveAll([{ id: 'job', intervalMs: 10_000, action: { kind: 'poll' }, enabled: true }])
  const timers = new FakeTimers()
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate
  })
  const scheduler = new TriggerScheduler({
    enabled: true,
    store,
    timers,
    now: () => NOW,
    onFire: async () => {
      await gate
      return { changedFiles: ['ok'] }
    },
  })
  scheduler.start()
  const firing = scheduler.fire('job')
  await flushMicrotasks()

  // Reload while the handler is suspended; disk has no runtime accounting yet.
  assert.equal(scheduler.reloadFromStore(), true)
  release?.()
  const result = await firing
  assert.equal(result.status, 'ran')

  const after = scheduler.getSchedule('job')
  assert.equal(after?.runCount, 1, 'in-flight run count survives reload')
  assert.equal(after?.lastRunAt, NOW, 'in-flight lastRunAt survives reload')
  assert.equal(after?.lastOutcome, 'ran')
  assert.deepEqual(after?.recentRunAts, [NOW])
  assert.equal(scheduler.stats('job').runs, 1)
  assert.equal(store.load()[0]?.runCount, 1, 'persisted accounting includes the in-flight run')
  scheduler.dispose()
})

test('scheduler: reload with a changed trigger requeues the timer instead of keeping the stale one', async (t) => {
  const { store } = tempStore(t)
  store.saveAll([{ id: 'job', intervalMs: 10_000, action: { kind: 'poll' }, enabled: true }])
  const timers = new FakeTimers()
  const scheduler = new TriggerScheduler({
    enabled: true,
    store,
    timers,
    now: () => NOW,
    onFire: async () => ({ changedFiles: ['ok'] }),
  })
  scheduler.start()
  assert.equal(timers.pendingCount(), 1)
  assert.equal(scheduler.nextRunAt('job'), NOW + 10_000)

  store.saveAll([{ id: 'job', intervalMs: 60_000, action: { kind: 'poll' }, enabled: true }])
  assert.equal(scheduler.reloadFromStore(), true)
  assert.equal(timers.pendingCount(), 1, 'stale timer cleared, new timer armed without duplication')
  assert.equal(scheduler.nextRunAt('job'), NOW + 60_000)
  assert.equal(scheduler.getSchedule('job')?.intervalMs, 60_000)
  scheduler.dispose()
})

test('bridge: construction is I/O-free and the tool is the explicit status/sync/import trigger', async (t) => {
  const { store, dir } = tempStore(t)
  const host = createMockHost({ withUpdate: true })
  const bridge = createHostAutomationsBridge({
    context: host.ctx,
    workspaceDir: dir,
    store,
    now: () => NOW,
  })
  assert.ok(bridge)
  assert.equal(host.calls.length, 0, 'construction performs no host calls')
  assert.equal(existsSync(store.filePath), false, 'construction performs no store I/O')
  assert.equal(bridge.hasUpdate, true)
  assert.match(bridge.guidance() ?? '', /host automation API detected/)

  const tool = createHostAutomationsToolDefinition(bridge)
  assert.equal(tool.name, HOST_AUTOMATION_TOOL_NAME)
  const status = JSON.parse((await tool.execute({}, {})).output)
  assert.equal(status.hostAvailable, true)
  assert.equal(host.calls.length, 0, 'status reads no host state')

  store.saveAll([shellSchedule()])
  const synced = JSON.parse((await tool.execute({ action: 'sync' }, {})).output)
  assert.equal(synced.action, 'sync')
  assert.equal(synced.status, 'synced')
  assert.equal(synced.created, 1)
  assert.equal(host.automations.size, 1)

  const invalid = JSON.parse((await tool.execute({ action: 'bogus' }, {})).output)
  assert.equal(invalid.status, 'error')
  assert.equal(invalid.error, 'unsupported-action')

  assert.equal(createHostAutomationsBridge({ context: {}, workspaceDir: dir, store }), undefined)
  assert.equal(hostAutomationDiscoveryGuidance({}), undefined)
})
