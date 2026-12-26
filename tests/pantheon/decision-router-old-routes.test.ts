import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  migrateUserDecisionRouterConfig,
  updateUserDecisionRouterConfig,
} from '../../scripts/install/decision-router-config.mjs'
import { resolveNativeJevRoute } from '../../src/pantheon/jev-decisions.ts'

const MAIN = { provider: 'openrouter-jev', model: 'typesafe/jev-1.16' }
const OTHER = { provider: 'openrouter-jev', model: 'liquid/d1.3-ultra' }

/** A 2.12 file: one model for everything, another one for a single decision type. */
const saved = {
  schema_version: 3,
  enabled: true,
  selection: { mode: 'explicit', ...MAIN },
  egress_consent: true,
  enabled_candidates: [MAIN, OTHER],
  routes: { J1: { mode: 'explicit', ...OTHER } },
}

test('a file with per-type models keeps its choice and its consent, and drops the types', () => {
  const read = migrateUserDecisionRouterConfig(saved)
  assert.deepEqual(read, { ...saved, routes: {} })
  const route = resolveNativeJevRoute(read, () => true)
  assert.ok(route.ok)
  if (route.ok) assert.equal(route.selection.model, MAIN.model)
})

test('consent given only for a per-type model does not carry over to a local choice', () => {
  const read = migrateUserDecisionRouterConfig({ ...saved, selection: { mode: 'local' } })
  assert.equal(read.egress_consent, false)
})

test('per-type models cannot be set any more', () => {
  assert.throws(
    () => updateUserDecisionRouterConfig(saved, { routes: {} }),
    /Unsupported decision-router configuration field/,
  )
})
