import assert from 'node:assert/strict'
import test from 'node:test'
import {
  normalizeHostModelCatalog,
  validateRequiredModelRoute,
} from '../../src/pantheon/host-model-catalog.ts'
import { isRequiredRouteSessionReserved } from '../../src/pantheon/required-route-reservation.ts'
import { runAtomicStepSubSession, type SessionModelRef } from '../../src/pantheon/step-runner.ts'

test('required route validates provider, model, and host variant without maintaining a second catalog', () => {
  const catalog = normalizeHostModelCatalog([
    { providerID: 'acme', id: 'coder', variants: ['high', 'low'] },
  ])
  assert.ok(catalog)
  assert.equal(
    validateRequiredModelRoute({ providerID: 'acme', id: 'coder', variant: 'high' }, catalog),
    undefined,
  )
  assert.match(
    validateRequiredModelRoute({ providerID: 'other', id: 'coder' }, catalog) ?? '',
    /not in the host catalog/,
  )
  assert.match(
    validateRequiredModelRoute({ providerID: 'acme', id: 'coder', variant: 'max' }, catalog) ?? '',
    /variant max is unavailable/,
  )
})

test('required route fails closed before create or prompt when the effective session cannot be observed', async () => {
  let transportCalls = 0
  const result = await runAtomicStepSubSession({
    sessionDomain: {
      create: async () => {
        transportCalls += 1
        return { id: 'child' }
      },
      prompt: async () => {
        transportCalls += 1
      },
    },
    cwd: process.cwd(),
    stepKey: 'required-route-preflight',
    objective: 'must not dispatch',
    agent: 'brontes',
    hostModelCatalog: [{ providerID: 'acme', id: 'coder', variants: ['high'] }],
    requiredModelRoute: true,
    model: { providerID: 'acme', id: 'coder', variant: 'high' },
  })
  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /session.get is unavailable/)
  assert.equal(transportCalls, 0)
})

test('required route verifies a newly created session before prompting the requested agent', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const cwd = mkdtempSync(join(tmpdir(), 'route-success-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const model = { providerID: 'acme', id: 'coder', variant: 'high' }
  let promptedAgent: string | undefined
  let promptCount = 0
  let reservedAtObservation = false
  let reservedAtDispatch = false
  let modelAtCreate: SessionModelRef | undefined
  const result = await runAtomicStepSubSession({
    sessionDomain: {
      create: async (input) => {
        modelAtCreate = input.model
        return { id: 'child' }
      },
      get: async () => {
        reservedAtObservation = isRequiredRouteSessionReserved('child')
        return {
          id: 'child',
          agent: 'brontes',
          location: { directory: cwd },
          model,
        }
      },
      prompt: async (input) => {
        promptCount++
        reservedAtDispatch = isRequiredRouteSessionReserved('child')
        promptedAgent = input.agents?.[0]?.name
      },
    },
    cwd,
    ledgerRoot: cwd,
    stepKey: 'required-route-success',
    objective: 'dispatch to the selected agent',
    agent: 'brontes',
    hostModelCatalog: [{ providerID: 'acme', id: 'coder', variants: ['high'] }],
    requiredModelRoute: true,
    model,
    cleanupSession: false,
  })

  assert.equal(result.sessionID, 'child')
  assert.equal(promptCount, 1)
  assert.equal(promptedAgent, 'brontes')
  assert.equal(reservedAtObservation, true)
  assert.equal(reservedAtDispatch, true)
  assert.equal(isRequiredRouteSessionReserved('child'), false)
  assert.deepEqual(modelAtCreate, model)
  assert.equal(result.requestedRoute?.id, 'coder')
  assert.equal(result.resolvedRoute?.id, 'coder')
  assert.equal(result.observedRoute?.variant, 'high')
})

test('required route accepts OpenCode default variant and preserves the reported value', async (t) => {
  const { mkdirSync, mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const cwd = mkdtempSync(join(tmpdir(), 'route-default-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const sessionDirectory = join(cwd, 'worker')
  mkdirSync(sessionDirectory)
  let prompts = 0
  let currentDirectory = cwd
  const result = await runAtomicStepSubSession({
    sessionDomain: {
      create: async () => ({ id: 'child' }),
      move: async ({ directory }) => {
        currentDirectory = directory
      },
      get: async () => ({
        id: 'child',
        agent: 'brontes',
        location: { directory: currentDirectory },
        model: { providerID: 'acme', id: 'coder', variant: 'default' },
      }),
      prompt: async () => {
        prompts++
      },
    },
    cwd,
    ledgerRoot: cwd,
    stepKey: 'required-route-default',
    objective: 'use the host default variant',
    agent: 'brontes',
    sessionDirectory,
    hostModelCatalog: [{ providerID: 'acme', id: 'coder' }],
    requiredModelRoute: true,
    model: { providerID: 'acme', id: 'coder' },
    cleanupSession: false,
  })

  assert.equal(result.sessionID, 'child')
  assert.equal(currentDirectory, sessionDirectory)
  assert.equal(prompts, 1)
  assert.equal(result.observedRoute?.variant, 'default')
})

test('required route rejects wrong or missing reported location before prompting', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const cwd = mkdtempSync(join(tmpdir(), 'route-location-'))
  const otherDirectory = mkdtempSync(join(tmpdir(), 'route-other-'))
  t.after(() => {
    rmSync(cwd, { recursive: true, force: true })
    rmSync(otherDirectory, { recursive: true, force: true })
  })
  let prompts = 0
  for (const [stepKey, location] of [
    ['wrong-location', { directory: otherDirectory }],
    ['relative-location', { directory: '.' }],
    ['missing-location', undefined],
  ] as const) {
    const result = await runAtomicStepSubSession({
      sessionDomain: {
        get: async () => ({
          id: 'restored',
          agent: 'brontes',
          parentID: 'expected-parent',
          ...(location ? { location } : {}),
          model: { providerID: 'acme', id: 'coder', variant: 'high' },
        }),
        prompt: async () => {
          prompts++
        },
      },
      cwd,
      ledgerRoot: cwd,
      stepKey,
      objective: 'must stay in the expected directory',
      agent: 'brontes',
      reuseSessionID: 'restored',
      parentSessionID: 'expected-parent',
      sessionDirectory: cwd,
      hostModelCatalog: [{ providerID: 'acme', id: 'coder', variants: ['high'] }],
      requiredModelRoute: true,
      model: { providerID: 'acme', id: 'coder', variant: 'high' },
    })
    assert.equal(result.ok, false)
    assert.match(result.error ?? '', /directory mismatch/)
    assert.equal(result.sessionID, undefined)
  }
  assert.equal(prompts, 0)
})

test('required route still rejects default when a named variant was requested', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const cwd = mkdtempSync(join(tmpdir(), 'route-named-variant-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  let prompts = 0
  const result = await runAtomicStepSubSession({
    sessionDomain: {
      get: async () => ({
        id: 'restored',
        agent: 'brontes',
        location: { directory: cwd },
        model: { providerID: 'acme', id: 'coder', variant: 'default' },
      }),
      prompt: async () => {
        prompts++
      },
    },
    cwd,
    ledgerRoot: cwd,
    stepKey: 'required-route-named-variant',
    objective: 'keep the named variant',
    agent: 'brontes',
    reuseSessionID: 'restored',
    hostModelCatalog: [{ providerID: 'acme', id: 'coder', variants: ['high'] }],
    requiredModelRoute: true,
    model: { providerID: 'acme', id: 'coder', variant: 'high' },
  })

  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /route mismatch/)
  assert.equal(result.observedRoute?.variant, 'default')
  assert.equal(prompts, 0)
})

test('explicit default variant requires catalog support and an exact observed value', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const cwd = mkdtempSync(join(tmpdir(), 'route-explicit-default-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const model = { providerID: 'acme', id: 'coder', variant: 'default' }
  let prompts = 0
  const invoke = (catalogVariants: string[], observedVariant?: string) =>
    runAtomicStepSubSession({
      sessionDomain: {
        get: async () => ({
          id: 'restored',
          agent: 'brontes',
          location: { directory: cwd },
          model: {
            providerID: 'acme',
            id: 'coder',
            ...(observedVariant ? { variant: observedVariant } : {}),
          },
        }),
        prompt: async () => {
          prompts++
        },
      },
      cwd,
      ledgerRoot: cwd,
      stepKey: `explicit-default-${catalogVariants.length}-${observedVariant ?? 'omitted'}`,
      objective: 'require the explicit default variant',
      agent: 'brontes',
      reuseSessionID: 'restored',
      hostModelCatalog: [{ providerID: 'acme', id: 'coder', variants: catalogVariants }],
      requiredModelRoute: true,
      model,
    })

  const unavailable = await invoke(['high'], 'default')
  assert.equal(unavailable.ok, false)
  assert.match(unavailable.error ?? '', /variant default is unavailable/)
  const omitted = await invoke(['default'], undefined)
  assert.equal(omitted.ok, false)
  assert.match(omitted.error ?? '', /route mismatch/)
  const matched = await invoke(['default'], 'default')
  assert.equal(matched.observedRoute?.variant, 'default')
  assert.equal(prompts, 1)
})

test('execute_step honors its explicit route and refuses unavailable catalogs or stale reused sessions before prompt', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createStepLedgerTool, readStepLedger } = await import('../../src/pantheon/step-ledger.ts')
  const cwd = mkdtempSync(join(tmpdir(), 'routes-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const model = { providerID: 'acme', id: 'child', variant: 'high' }
  const catalog = [{ providerID: 'acme', id: 'child', variants: ['high'] }]
  let prompts = 0
  let creates = 0
  const sessions = {
    create: async () => {
      creates++
      return { id: 'new' }
    },
    get: async () => ({
      id: 'restored',
      agent: 'brontes',
      model: { providerID: 'acme', id: 'old' },
    }),
    prompt: async () => {
      prompts++
    },
  }
  const invoke = async (tool: ReturnType<typeof createStepLedgerTool>, stepKey: string) => {
    const base = { stepKey, agent: 'brontes', objective: 'test' }
    await tool.execute({ ...base, action: 'init_step' }, { directory: cwd })
    const res = await tool.execute(
      { ...base, action: 'execute_step', reuseSessionID: 'restored', model },
      { directory: cwd },
    )
    return JSON.parse(String(res.output))
  }
  assert.equal((await invoke(createStepLedgerTool(cwd, sessions), 'absent')).ok, false)
  assert.equal(
    (await invoke(createStepLedgerTool(cwd, sessions, undefined, catalog), 'stale')).ok,
    false,
  )
  assert.equal(prompts, 0)
  assert.equal(creates, 0)
  const step = readStepLedger(cwd).steps.stale
  assert.deepEqual(step?.requestedRoute, model)
  assert.equal(step?.observedRoute?.id, 'old')
})

test('required route rejects reused sessions with the wrong agent or parent without binding or cleaning them up', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createStepLedgerTool, readStepLedger } = await import('../../src/pantheon/step-ledger.ts')
  const cwd = mkdtempSync(join(tmpdir(), 'route-identity-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  let prompts = 0
  let removes = 0
  const sessions = {
    get: async () => ({
      id: 'restored',
      agent: 'aphrodite',
      parentID: 'other-parent',
      model: { providerID: 'acme', id: 'child', variant: 'high' },
    }),
    prompt: async () => {
      prompts++
    },
    remove: async () => {
      removes++
    },
  }
  const tool = createStepLedgerTool(cwd, sessions, undefined, [
    { providerID: 'acme', id: 'child', variants: ['high'] },
  ])
  await tool.execute(
    { action: 'init_step', stepKey: 'wrong-identity', agent: 'brontes', objective: 'test' },
    { directory: cwd },
  )
  const result = await runAtomicStepSubSession({
    sessionDomain: sessions,
    cwd,
    ledgerRoot: cwd,
    stepKey: 'wrong-identity',
    agent: 'brontes',
    objective: 'test',
    reuseSessionID: 'restored',
    parentSessionID: 'expected-parent',
    requiredModelRoute: true,
    model: { providerID: 'acme', id: 'child', variant: 'high' },
    hostModelCatalog: [{ providerID: 'acme', id: 'child', variants: ['high'] }],
  })
  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /identity mismatch.*agent brontes/)
  assert.equal(result.sessionID, undefined)
  assert.equal(result.requestedRoute?.id, 'child')
  assert.equal(result.observedRoute?.id, 'child')
  assert.equal(prompts, 0)
  assert.equal(removes, 0)
  assert.equal(readStepLedger(cwd).steps['wrong-identity']?.sessionID, undefined)
  const parentMismatch = await runAtomicStepSubSession({
    sessionDomain: {
      ...sessions,
      get: async () => ({
        id: 'restored',
        agent: 'brontes',
        parentID: 'other-parent',
        model: { providerID: 'acme', id: 'child', variant: 'high' },
      }),
    },
    cwd,
    ledgerRoot: cwd,
    stepKey: 'wrong-parent',
    agent: 'brontes',
    objective: 'test',
    reuseSessionID: 'restored',
    parentSessionID: 'expected-parent',
    requiredModelRoute: true,
    model: { providerID: 'acme', id: 'child', variant: 'high' },
    hostModelCatalog: [{ providerID: 'acme', id: 'child', variants: ['high'] }],
  })
  assert.match(parentMismatch.error ?? '', /requested parent expected-parent/)
  assert.equal(parentMismatch.sessionID, undefined)
  assert.equal(prompts, 0)
  assert.equal(removes, 0)
})
