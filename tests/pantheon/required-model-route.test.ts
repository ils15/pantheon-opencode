import assert from 'node:assert/strict'
import test from 'node:test'
import {
  normalizeHostModelCatalog,
  validateRequiredModelRoute,
} from '../../src/pantheon/host-model-catalog.ts'
import { runAtomicStepSubSession } from '../../src/pantheon/step-runner.ts'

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
    get: async () => ({ model: { providerID: 'acme', id: 'old' } }),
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
