/**
 * Presence-helper tests for `src/pantheon/host-capabilities.ts`.
 *
 * Proves the 2.6 capability shims feature-detect without a runtime dependency:
 * absent/legacy/partial contexts fail to `false` and never throw; present
 * capability objects return `true`; accessor traps are contained.
 *
 * Run with: npx tsx tests/pantheon/host-capabilities.test.ts
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  hasAutomation,
  hasForm,
  hasModelCatalog,
  hasStepHook,
  hasToolCall,
} from '../../src/pantheon/host-capabilities.ts'

const noop = () => undefined
const asyncNoop = () => Promise.resolve(undefined)

function legacyHostContext(): Record<string, unknown> {
  return {
    app: { version: '2.5.0' },
    tool: { transform: asyncNoop, hook: asyncNoop, list: asyncNoop },
    event: { subscribe: noop },
    permission: { hook: asyncNoop, assert: asyncNoop },
    session: {
      hook: asyncNoop,
      get: asyncNoop,
      create: asyncNoop,
      generate: asyncNoop,
      remove: asyncNoop,
    },
    model: { list: asyncNoop },
    experimental: { generate: { decisions: asyncNoop } },
  }
}

function currentHostContext(): Record<string, unknown> {
  return {
    app: { version: '2.6.0' },
    tool: { transform: asyncNoop, hook: asyncNoop, list: asyncNoop },
    session: {
      hook: asyncNoop,
      form: {
        list: asyncNoop,
        create: asyncNoop,
        get: asyncNoop,
        reply: asyncNoop,
        cancel: asyncNoop,
      },
    },
    model: { list: asyncNoop },
    experimental: {
      automation: {
        create: asyncNoop,
        list: asyncNoop,
        update: asyncNoop,
        delete: asyncNoop,
      },
    },
  }
}

test('empty and legacy contexts return false for missing 2.6 capabilities without throwing', () => {
  for (const ctx of [undefined, null, 0, 'ctx', [], {}]) {
    assert.equal(hasForm(ctx), false)
    assert.equal(hasStepHook(ctx), false)
    assert.equal(hasAutomation(ctx), false)
    assert.equal(hasToolCall(ctx), false)
    assert.equal(hasModelCatalog(ctx), false)
  }

  const legacy = legacyHostContext()
  assert.equal(hasForm(legacy), false, 'legacy host has no session.form')
  assert.equal(hasStepHook(legacy), false, '2.5 host reports no experimental.step support')
  assert.equal(hasAutomation(legacy), false, 'legacy host has no experimental.automation')
  assert.equal(hasToolCall(legacy), false, 'legacy context has no tool.call')
  assert.equal(hasModelCatalog(legacy), true, 'model.list already exists on the legacy host')
})

test('present capability objects return true', () => {
  const ctx = currentHostContext()
  assert.equal(hasForm(ctx), true)
  assert.equal(hasStepHook(ctx), true)
  assert.equal(hasAutomation(ctx), true)
  assert.equal(hasModelCatalog(ctx), true)
  const toolContext = { tool: { call: asyncNoop } }
  assert.equal(hasToolCall(toolContext), true)
})

test('step hook presence uses explicit marker or host version, never unknown versions', () => {
  assert.equal(hasStepHook({ session: { hook: asyncNoop } }), false)
  assert.equal(
    hasStepHook({ app: { version: '2.6.0-beta.1' }, session: { hook: asyncNoop } }),
    true,
  )
  assert.equal(hasStepHook({ app: { version: '2.5.99' }, session: { hook: asyncNoop } }), false)
  assert.equal(
    hasStepHook({ session: { hook: asyncNoop }, experimental: { step: {} } }),
    true,
    'explicit marker works without a version',
  )
  assert.equal(
    hasStepHook({ session: { hook: asyncNoop, hooks: ['experimental.step'] } }),
    true,
    'hook-list marker works without a version',
  )
  assert.equal(
    hasStepHook({ app: { version: '2.6.0' }, session: {} }),
    false,
    'version alone is insufficient without the hook registrar',
  )
})

test('partial capability objects fail closed and form aliases are accepted', () => {
  const missingReply = {
    session: { form: { list: asyncNoop, create: asyncNoop, get: asyncNoop, cancel: asyncNoop } },
  }
  assert.equal(hasForm(missingReply), false)

  const aliased = {
    session: {
      form: {
        list: asyncNoop,
        create: asyncNoop,
        read: asyncNoop,
        answer: asyncNoop,
        cancel: asyncNoop,
      },
    },
  }
  assert.equal(hasForm(aliased), true)

  const automationWithoutCreate = {
    experimental: { automation: { list: asyncNoop, delete: asyncNoop } },
  }
  assert.equal(hasAutomation(automationWithoutCreate), false)

  const adapterSurface = {
    experimental: { automation: { create: asyncNoop, list: asyncNoop, delete: asyncNoop } },
  }
  assert.equal(
    hasAutomation(adapterSurface),
    true,
    '2.6.0 plugin adapter wires create/list/delete without update',
  )
})

test('throwing getters are contained and return false instead of crashing', () => {
  const throwing = (key: string) =>
    Object.defineProperty({}, key, {
      enumerable: true,
      get() {
        throw new Error(`boom:${key}`)
      },
    })

  const topLevel = throwing('session')
  assert.equal(hasForm(topLevel), false)
  assert.equal(hasStepHook(topLevel), false)

  const nested = {
    session: {
      get form() {
        throw new Error('boom:form')
      },
    },
  }
  assert.equal(hasForm(nested), false)

  const badApp = {
    app: {
      get version() {
        throw new Error('boom:version')
      },
    },
    session: { hook: asyncNoop },
  }
  assert.equal(hasStepHook(badApp), false)

  assert.equal(
    hasAutomation({
      experimental: {
        get automation() {
          throw new Error('boom:automation')
        },
      },
    }),
    false,
  )
  assert.equal(
    hasToolCall({
      tool: {
        get call() {
          throw new Error('boom:call')
        },
      },
    }),
    false,
  )
  assert.equal(
    hasModelCatalog({
      model: {
        get list() {
          throw new Error('boom:list')
        },
      },
    }),
    false,
  )
})
