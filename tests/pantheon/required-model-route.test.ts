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

test('required route detects a model change during generation and records the observed route', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const cwd = mkdtempSync(join(tmpdir(), 'route-post-prompt-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const requested = { providerID: 'acme', id: 'coder', variant: 'high' }
  const switched = { providerID: 'acme', id: 'other', variant: 'low' }
  let prompts = 0
  let observations = 0
  const result = await runAtomicStepSubSession({
    sessionDomain: {
      create: async () => ({ id: 'child' }),
      get: async () => {
        observations += 1
        return {
          id: 'child',
          agent: 'brontes',
          location: { directory: cwd },
          model: observations === 1 ? requested : switched,
        }
      },
      prompt: async () => {
        prompts += 1
      },
    },
    cwd,
    ledgerRoot: cwd,
    stepKey: 'required-route-post-prompt',
    objective: 'detect a route switch while generating',
    agent: 'brontes',
    hostModelCatalog: [{ providerID: 'acme', id: 'coder', variants: ['high'] }],
    requiredModelRoute: true,
    model: requested,
    cleanupSession: false,
  })

  assert.equal(prompts, 1)
  assert.equal(observations, 2)
  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /route mismatch after prompt/)
  assert.deepEqual(result.requestedRoute, requested)
  assert.deepEqual(result.observedRoute, switched)
  assert.equal(result.stepKey, 'required-route-post-prompt')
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

test('two projects with distinct catalogs and overrides stay isolated', async (t) => {
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { readModelConfiguration } = await import('../../src/pantheon/model-overrides.ts')
  const { createStepLedgerTool } = await import('../../src/pantheon/step-ledger.ts')

  const projectA = mkdtempSync(join(tmpdir(), 'route-project-a-'))
  const projectB = mkdtempSync(join(tmpdir(), 'route-project-b-'))
  t.after(() => {
    rmSync(projectA, { recursive: true, force: true })
    rmSync(projectB, { recursive: true, force: true })
  })

  mkdirSync(join(projectA, '.pantheon'), { recursive: true })
  mkdirSync(join(projectB, '.pantheon'), { recursive: true })
  writeFileSync(
    join(projectA, '.pantheon', 'active-preset.json'),
    JSON.stringify({
      overrides: { agents: { brontes: { model: 'acme/alpha', variant: 'high' } } },
    }),
  )
  writeFileSync(
    join(projectB, '.pantheon', 'active-preset.json'),
    JSON.stringify({
      overrides: { agents: { brontes: { model: 'beta/second', variant: 'low' } } },
    }),
  )

  const configA = readModelConfiguration({
    candidates: [join(projectA, '.pantheon', 'active-preset.json')],
    env: {},
  })
  const configB = readModelConfiguration({
    candidates: [join(projectB, '.pantheon', 'active-preset.json')],
    env: {},
  })
  assert.deepEqual(configA.overrides.brontes, { model: 'acme/alpha', variant: 'high' })
  assert.deepEqual(configB.overrides.brontes, { model: 'beta/second', variant: 'low' })

  const modelA = { providerID: 'acme', id: 'alpha', variant: 'high' }
  const modelB = { providerID: 'beta', id: 'second', variant: 'low' }
  const prompts: string[] = []
  const makeSessions = (dir: string, model: SessionModelRef) => ({
    create: async () => ({ id: `ses-${model.id}` }),
    get: async () => ({
      id: `ses-${model.id}`,
      agent: 'brontes',
      location: { directory: dir },
      model,
    }),
    prompt: async () => {
      prompts.push(`${model.providerID}/${model.id}`)
    },
  })

  const toolA = createStepLedgerTool(projectA, makeSessions(projectA, modelA), undefined, [
    { providerID: 'acme', id: 'alpha', variants: ['high'] },
  ])
  const toolB = createStepLedgerTool(projectB, makeSessions(projectB, modelB), undefined, [
    { providerID: 'beta', id: 'second', variants: ['low'] },
  ])

  const run = async (
    tool: ReturnType<typeof createStepLedgerTool>,
    dir: string,
    stepKey: string,
    model: SessionModelRef,
  ) => {
    const base = { stepKey, agent: 'brontes', objective: 'test project isolation' }
    await tool.execute({ ...base, action: 'init_step' }, { directory: dir })
    const res = await tool.execute({ ...base, action: 'execute_step', model }, { directory: dir })
    return JSON.parse(String(res.output))
  }

  const crossA = await run(toolA, projectA, 'reject-b', modelB)
  assert.equal(crossA.ok, false)
  assert.match(crossA.error ?? '', /not in the host catalog/)
  assert.equal(prompts.length, 0)

  const crossB = await run(toolB, projectB, 'reject-a', modelA)
  assert.equal(crossB.ok, false)
  assert.match(crossB.error ?? '', /not in the host catalog/)
  assert.equal(prompts.length, 0)

  const okA = await run(toolA, projectA, 'allow-a', modelA)
  assert.equal(okA.sessionID, 'ses-alpha')
  assert.equal(okA.turnsUsed, 1)
  assert.deepEqual(okA.requestedRoute, modelA)
  assert.deepEqual(okA.resolvedRoute, modelA)
  assert.deepEqual(okA.observedRoute, modelA)
  const okB = await run(toolB, projectB, 'allow-b', modelB)
  assert.equal(okB.sessionID, 'ses-second')
  assert.equal(okB.turnsUsed, 1)
  assert.deepEqual(okB.requestedRoute, modelB)
  assert.deepEqual(okB.resolvedRoute, modelB)
  assert.deepEqual(okB.observedRoute, modelB)
  assert.deepEqual(prompts, ['acme/alpha', 'beta/second'])
})

test('getHostModelCatalog refreshes per required-route call, fails closed on error, and skips when model is omitted', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createStepLedgerTool } = await import('../../src/pantheon/step-ledger.ts')

  const cwd = mkdtempSync(join(tmpdir(), 'route-dynamic-catalog-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))

  const staleModel = { providerID: 'acme', id: 'old', variant: 'high' }
  const freshModel = { providerID: 'acme', id: 'new', variant: 'low' }
  const prompts: string[] = []
  let activeModel: SessionModelRef = staleModel
  let catalogCalls = 0
  let liveCatalog:
    | (() => Promise<
        | readonly { providerID: string; id: string; variants?: string[]; enabled?: boolean }[]
        | undefined
      >)
    | undefined

  const sessions = {
    create: async () => ({ id: 'ses-dyn' }),
    get: async () => ({
      id: 'ses-dyn',
      agent: 'brontes',
      location: { directory: cwd },
      model: activeModel,
    }),
    prompt: async () => {
      prompts.push(`${activeModel.providerID}/${activeModel.id}`)
    },
  }

  const tool = createStepLedgerTool(
    cwd,
    sessions,
    undefined,
    [{ providerID: 'acme', id: 'old', variants: ['high'] }],
    () => {
      catalogCalls++
      return liveCatalog ? liveCatalog() : Promise.resolve(undefined)
    },
  )

  const run = async (stepKey: string, model?: SessionModelRef) => {
    const base = { stepKey, agent: 'brontes', objective: 'test dynamic catalog' }
    await tool.execute({ ...base, action: 'init_step' }, { directory: cwd })
    const res = await tool.execute(
      { ...base, action: 'execute_step', ...(model ? { model } : {}) },
      { directory: cwd },
    )
    return JSON.parse(String(res.output))
  }

  // Omitting model does not invoke the live catalog reader.
  await run('no-route')
  assert.equal(catalogCalls, 0)
  assert.equal(prompts.length, 1)

  // Refreshed catalog disables the stale model and enables the new one.
  liveCatalog = async () => [
    { providerID: 'acme', id: 'old', variants: ['high'], enabled: false },
    { providerID: 'acme', id: 'new', variants: ['low'], enabled: true },
  ]
  const rejectedStale = await run('reject-stale', staleModel)
  assert.equal(rejectedStale.ok, false)
  assert.match(rejectedStale.error ?? '', /disabled/)
  assert.equal(catalogCalls, 1)
  assert.equal(prompts.length, 1)

  activeModel = freshModel
  const acceptedFresh = await run('accept-fresh', freshModel)
  assert.equal(acceptedFresh.sessionID, 'ses-dyn')
  assert.deepEqual(acceptedFresh.observedRoute, freshModel)
  assert.equal(catalogCalls, 2)
  assert.equal(prompts.length, 2)

  // Throwing reader fails closed instead of falling back to the stale snapshot.
  liveCatalog = async () => {
    throw new Error('host catalog unavailable')
  }
  const failedClosed = await run('fail-closed', staleModel)
  assert.equal(failedClosed.ok, false)
  assert.match(failedClosed.error ?? '', /catalog is unavailable/)
  assert.equal(catalogCalls, 3)
  assert.equal(prompts.length, 2)
})
