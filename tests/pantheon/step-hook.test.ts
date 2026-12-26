/**
 * B2 — `experimental.step` single step-hook adapter tests.
 *
 * Decision D01 policy: feature-detect + fallback. The adapter prefers a direct
 * structural/direct marker for the 2.6 `experimental.step` session hook and
 * treats the `app.version >= 2.6.0` heuristic as tentative until the hook
 * actually fires. Legacy hosts never register the step hook, and legacy
 * handlers stay untouched when the hook surface is absent.
 *
 * Run with: npx tsx tests/pantheon/step-hook.test.ts
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  createStepHookAdapter,
  detectStepHookSurface,
  normalizeStepHookEvent,
  registerStepHook,
  type StepHandlerEntry,
  type StepHookTelemetry,
} from '../../src/pantheon/step-hook-adapter.ts'

type HookHandler = (event: unknown) => void | Promise<void>

function mockHost(
  options: {
    version?: string
    explicitMarker?: boolean
    hooksList?: string[]
    hookThrows?: Error
  } = {},
): {
  host: Record<string, unknown>
  registrations: Array<{ name: string; handler: HookHandler }>
} {
  const registrations: Array<{ name: string; handler: HookHandler }> = []
  const session: Record<string, unknown> = {
    hook: async (name: string, handler: HookHandler) => {
      if (options.hookThrows !== undefined) throw options.hookThrows
      registrations.push({ name, handler })
      return { dispose: async () => {} }
    },
  }
  if (options.hooksList !== undefined) session.hooks = options.hooksList
  const host: Record<string, unknown> = {
    ...(options.version !== undefined ? { app: { version: options.version } } : {}),
    session,
  }
  if (options.explicitMarker === true) host.experimental = { step: {} }
  return { host, registrations }
}

test('normalizeStepHookEvent tolerates missing, malformed and throwing payloads', () => {
  const throwing = Object.defineProperty({}, 'sessionID', {
    enumerable: true,
    get() {
      throw new Error('boom')
    },
  })

  const payloads: unknown[] = [
    undefined,
    null,
    0,
    'step',
    true,
    [],
    {},
    { sessionID: 42, first: 'yes', messages: 'bad' },
    { sessionID: 'ses_1', stepID: 'step_1', first: true, messages: [{ text: 'x' }, null, 3] },
    { session: { id: 'ses_nested' }, properties: { stepID: 'legacy_step' }, data: { stepId: 'x' } },
    throwing,
  ]

  for (const payload of payloads) {
    const normalized = normalizeStepHookEvent(payload)
    assert.equal(typeof normalized.messageCount, 'number')
    assert.ok(Array.isArray(normalized.payloadKeys))
    assert.ok(normalized.messageCount >= 0)
  }

  const withMessages = normalizeStepHookEvent({
    sessionID: 'ses_1',
    stepID: 'step_1',
    first: true,
    messages: [{ text: 'x' }, null, 3],
  })
  assert.equal(withMessages.sessionID, 'ses_1')
  assert.equal(withMessages.stepID, 'step_1')
  assert.equal(withMessages.first, true)
  assert.equal(withMessages.messageCount, 3)

  const nested = normalizeStepHookEvent({
    session: { id: 'ses_nested' },
    properties: { sessionID: 'ses_props', stepID: 'legacy_step' },
    data: { stepId: 'data_step' },
  })
  assert.equal(nested.sessionID, 'ses_nested')
  assert.equal(nested.stepID, 'legacy_step')

  const noId = normalizeStepHookEvent({ sessionID: 'ses_anon' })
  assert.equal(noId.stepID, undefined)
  assert.equal(noId.sessionID, 'ses_anon')
  assert.equal(noId.first, undefined)
})

test('detectStepHookSurface prefers explicit markers and requires a real hook registrar', () => {
  const legacy = mockHost({ version: '2.5.0' })
  assert.deepEqual(detectStepHookSurface(legacy.host), {
    available: false,
    registrar: true,
    source: 'absent',
  })

  const heuristic = mockHost({ version: '2.6.0' })
  assert.deepEqual(detectStepHookSurface(heuristic.host), {
    available: true,
    registrar: true,
    source: 'version-heuristic',
  })

  const explicit = mockHost({ explicitMarker: true })
  assert.deepEqual(detectStepHookSurface(explicit.host), {
    available: true,
    registrar: true,
    source: 'explicit-marker',
  })

  const listed = mockHost({ hooksList: ['experimental.step'] })
  assert.equal(detectStepHookSurface(listed.host).source, 'explicit-marker')

  const noRegistrar = { app: { version: '2.6.0' }, session: {} }
  assert.deepEqual(detectStepHookSurface(noRegistrar), {
    available: false,
    registrar: false,
    source: 'absent',
  })
  assert.equal(detectStepHookSurface(undefined).available, false)
  assert.equal(detectStepHookSurface({ session: { hook: 'nope' } }).available, false)
})

test('step-capable host: one adapter fans out exactly once per step and dedupes duplicates', async () => {
  const { host, registrations } = mockHost({ version: '2.6.0' })
  const calls: Array<string> = []
  const handlers: StepHandlerEntry[] = [
    {
      name: 'alpha',
      handler: (step) => {
        calls.push(`alpha:${step.sessionID ?? '-'}:${step.stepID ?? '-'}`)
      },
    },
    {
      name: 'beta',
      handler: (step) => {
        calls.push(`beta:${step.sessionID ?? '-'}:${step.stepID ?? '-'}`)
      },
    },
  ]

  const registration = await registerStepHook({ context: host, handlers })
  assert.equal(registration.registered, true)
  assert.equal(registration.detection.source, 'version-heuristic')
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0]?.name, 'experimental.step')
  const handler = registrations[0]?.handler
  assert.equal(typeof handler, 'function')

  const first = { sessionID: 'ses_1', stepID: 'step-1', first: true, messages: [{ text: 'hi' }] }
  const second = { sessionID: 'ses_1', stepID: 'step-2', messages: [{ text: 'next' }] }
  const third = { sessionID: 'ses_2', id: 'turn-9' }

  await handler?.(first)
  await handler?.(second)
  await handler?.(third)

  assert.deepEqual(calls, [
    'alpha:ses_1:step-1',
    'beta:ses_1:step-1',
    'alpha:ses_1:step-2',
    'beta:ses_1:step-2',
    'alpha:ses_2:turn-9',
    'beta:ses_2:turn-9',
  ])
  assert.equal(registration.adapter.isActive(), true, 'a firing hook is proven active')

  // A repeated identical step event is deduped; no handler fires twice.
  await handler?.(first)
  assert.equal(calls.length, 6, 'duplicate step event must not re-run handlers')

  // The same step arriving on the legacy path shares the key space and is deduped too.
  const legacyOverlap = await registration.adapter.dispatch(
    {
      type: 'session.execution.succeeded',
      properties: { sessionID: 'ses_1' },
      data: { stepID: 'step-1' },
    },
    'legacy-event',
  )
  assert.equal(legacyOverlap.deduped, true)
  assert.equal(legacyOverlap.dispatched, false)
  assert.equal(calls.length, 6, 'legacy + step adapter must not double-fire')

  const telemetry: StepHookTelemetry = registration.adapter.telemetry()
  assert.equal(telemetry.received, 5)
  assert.equal(telemetry.dispatched, 3)
  assert.equal(telemetry.deduped, 2)
  assert.equal(telemetry.handled, 6)
  assert.equal(telemetry.handlerFailures, 0)
  assert.equal(telemetry.active, true)
  assert.equal(telemetry.registered, true)
  assert.equal(telemetry.detection.source, 'version-heuristic')
  assert.equal(telemetry.sessions.length, 2)
})

test('handler failures are isolated and malformed events never throw through the hook', async () => {
  const { host, registrations } = mockHost({ version: '2.6.0' })
  let healthyCalls = 0
  let failed = 0
  const adapter = createStepHookAdapter({
    handlers: [
      {
        name: 'broken',
        handler: () => {
          failed += 1
          throw new Error('handler boom')
        },
      },
      {
        name: 'healthy',
        handler: () => {
          healthyCalls += 1
        },
      },
    ],
  })
  const registration = await registerStepHook({ context: host, adapter })
  assert.equal(registration.adapter, adapter)
  const handler = registrations[0]?.handler
  assert.equal(typeof handler, 'function')

  await handler?.({ sessionID: 'ses_1', stepID: 'step-1' })
  assert.equal(failed, 1)
  assert.equal(healthyCalls, 1)

  const throwing = Object.defineProperty({}, 'sessionID', {
    enumerable: true,
    get() {
      throw new Error('boom')
    },
  })
  await handler?.(throwing)
  await handler?.(undefined)
  await handler?.(null)
  await handler?.({ sessionID: 'ses_1', stepID: 'step-2', messages: 'bad' })

  const telemetry = adapter.telemetry()
  assert.equal(telemetry.dispatched, 5)
  assert.equal(telemetry.handlerFailures, 5, 'one failure per unique step')
  assert.equal(healthyCalls, 5)
  assert.equal(telemetry.handled, 5, 'the healthy handler still runs when a sibling fails')
  assert.equal(telemetry.active, true)
})

test('legacy host without the step hook surface never registers the hook', async () => {
  const { host, registrations } = mockHost({ version: '2.5.0' })
  const handlers: StepHandlerEntry[] = [{ name: 'noop', handler: () => {} }]
  const registration = await registerStepHook({ context: host, handlers })
  assert.equal(registration.registered, false)
  assert.equal(registration.detection.source, 'absent')
  assert.equal(registrations.length, 0, 'legacy host hook registrar must stay untouched')

  const missingSession = await registerStepHook({ context: {}, handlers })
  assert.equal(missingSession.registered, false)

  const unreliable = mockHost({ explicitMarker: true, hookThrows: new Error('unsupported') })
  const failed = await registerStepHook({ context: unreliable.host, handlers })
  assert.equal(failed.registered, false)
  assert.equal(failed.detection.source, 'explicit-marker')
  assert.equal(failed.adapter.telemetry().active, false)
})

test('plugin registers one step adapter on 2.6, keeps legacy hooks, and tolerates a silent step hook', async () => {
  const pluginModule = await import('../../src/plugin.ts')
  const plugin = pluginModule.default
  const root = mkdtempSync(join(tmpdir(), 'pantheon-step-hook-'))
  const originalCwd = process.cwd()
  const previousHome = process.env.HOME
  const previousXdg = process.env.XDG_CONFIG_HOME
  const previousProof = process.env.PANTHEON_HOOK_CANARY_LIFETIME_PROOF
  const proofPath = join(root, 'hook-proof.log')
  const registration = { dispose: async () => {} }

  const baseContext = (overrides: Record<string, unknown>): Record<string, unknown> => ({
    options: {},
    location: { directory: root },
    agent: { transform: async () => registration },
    command: { transform: async () => registration },
    reference: { transform: async () => registration },
    skill: { transform: async () => registration },
    ...overrides,
  })

  try {
    process.chdir(root)
    process.env.HOME = root
    process.env.XDG_CONFIG_HOME = join(root, '.config')
    process.env.PANTHEON_HOOK_CANARY_LIFETIME_PROOF = proofPath

    // Legacy host: existing hooks register once, no experimental.step.
    const legacyHooks: string[] = []
    await plugin.setup(
      baseContext({
        app: { version: '2.5.0' },
        session: {
          hook: async (name: string) => {
            legacyHooks.push(name)
            return registration
          },
        },
      }) as never,
    )
    assert.deepEqual(legacyHooks, ['context', 'experimental.idle', 'prompt', 'compaction'])
    assert.equal(legacyHooks.filter((name) => name === 'experimental.step').length, 0)
    assert.equal(pluginModule.getStepHookTelemetryForTests()?.registered ?? false, false)
    pluginModule.v2Dispose()

    // 2.6 host: one experimental.step hook, fan-out once per step, dedup repeats.
    const stepHost: Record<string, HookHandler> = {}
    const hookNames: string[] = []
    await plugin.setup(
      baseContext({
        app: { version: '2.6.0' },
        session: {
          hook: async (name: string, handler: HookHandler) => {
            hookNames.push(name)
            stepHost[name] = handler
            return registration
          },
        },
      }) as never,
    )
    assert.deepEqual(hookNames, [
      'context',
      'experimental.idle',
      'prompt',
      'experimental.step',
      'compaction',
    ])
    const stepHandler = stepHost['experimental.step']
    assert.equal(typeof stepHandler, 'function')

    await stepHandler?.({ sessionID: 'ses_plugin_1', stepID: 'step-a', first: true })
    await stepHandler?.({ sessionID: 'ses_plugin_1', stepID: 'step-b' })
    await stepHandler?.({ sessionID: 'ses_plugin_1', stepID: 'step-a', first: true })
    await stepHandler?.({})
    await stepHandler?.(undefined)

    const telemetry = pluginModule.getStepHookTelemetryForTests()
    assert.ok(telemetry, 'setup must expose step-hook telemetry')
    assert.equal(telemetry.registered, true)
    assert.equal(telemetry.active, true)
    assert.equal(telemetry.dispatched, 4)
    assert.equal(telemetry.deduped, 1)
    assert.equal(telemetry.handlerFailures, 0)
    assert.equal(telemetry.handled, 4)
    assert.equal(telemetry.pluginHandlerCount, 4, 'the plugin fan-out handler runs once per step')
    assert.equal(telemetry.pluginHandlerLastSessionID, undefined)

    const proof = await import('node:fs').then((fs) =>
      fs.existsSync(proofPath) ? fs.readFileSync(proofPath, 'utf8') : '',
    )
    assert.match(proof, /plugin:session\.hook:experimental\.step/m)
  } finally {
    pluginModule.v2Dispose()
    process.chdir(originalCwd)
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
    if (previousXdg === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previousXdg
    if (previousProof === undefined) delete process.env.PANTHEON_HOOK_CANARY_LIFETIME_PROOF
    else process.env.PANTHEON_HOOK_CANARY_LIFETIME_PROOF = previousProof
    rmSync(root, { recursive: true, force: true })
  }
})
