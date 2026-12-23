import assert from 'node:assert/strict'
import {
  DECISION_TYPES,
  migrateUserDecisionRouterConfig,
  resolveSelectionForDecisionType,
  USER_DECISION_ROUTER_CONFIG_SCHEMA_VERSION,
  updateUserDecisionRouterConfig,
} from '../../scripts/install/decision-router-config.mjs'
import { resolveNativeJevRoute } from '../../src/pantheon/jev-decisions.ts'

assert.equal(USER_DECISION_ROUTER_CONFIG_SCHEMA_VERSION, 3)
assert.ok(DECISION_TYPES.includes('J1'))
assert.ok(DECISION_TYPES.includes('classification'))

// 1. Seamless v2 -> v3 migration preserves selection, consent, and candidates
const v2 = {
  schema_version: 2,
  enabled: true,
  selection: { mode: 'explicit', provider: 'openrouter-jev', model: 'typesafe/jev-1.16' },
  egress_consent: true,
  enabled_candidates: [{ provider: 'openrouter-jev', model: 'typesafe/jev-1.16' }],
}
const migratedV2 = migrateUserDecisionRouterConfig(v2)
assert.equal(migratedV2.schema_version, 3)
assert.equal(migratedV2.enabled, true)
assert.equal(migratedV2.egress_consent, true)
assert.deepEqual(migratedV2.routes, {})

// 2. Per-decision-type overrides in schema v3
// Moving a route moves the egress target, so consent is given again here.
const v3 = updateUserDecisionRouterConfig(migratedV2, {
  egress_consent: true,
  enabled_candidates: [
    { provider: 'openrouter-jev', model: 'typesafe/jev-1.16' },
    { provider: 'openrouter-jev', model: 'google/gemini-decision-2' },
    { provider: 'openrouter-jev', model: 'liquid/d1.3-ultra' },
    { provider: 'openrouter-jev', model: 'perplexity/pplx-decider-v1.3:free' },
  ],
  routes: {
    J1: { mode: 'explicit', provider: 'openrouter-jev', model: 'google/gemini-decision-2' },
    J3: { mode: 'explicit', provider: 'openrouter-jev', model: 'liquid/d1.3-ultra' },
    classification: {
      mode: 'explicit',
      provider: 'openrouter-jev',
      model: 'perplexity/pplx-decider-v1.3:free',
    },
  },
})

assert.deepEqual(resolveSelectionForDecisionType(v3, 'J1'), {
  mode: 'explicit',
  provider: 'openrouter-jev',
  model: 'google/gemini-decision-2',
})
assert.deepEqual(resolveSelectionForDecisionType(v3, 'J3'), {
  mode: 'explicit',
  provider: 'openrouter-jev',
  model: 'liquid/d1.3-ultra',
})
assert.deepEqual(resolveSelectionForDecisionType(v3, 'classification'), {
  mode: 'explicit',
  provider: 'openrouter-jev',
  model: 'perplexity/pplx-decider-v1.3:free',
})
// Unmapped decision type falls back cleanly to global selection
assert.deepEqual(resolveSelectionForDecisionType(v3, 'review'), {
  mode: 'explicit',
  provider: 'openrouter-jev',
  model: 'typesafe/jev-1.16',
})

// 3. resolveNativeJevRoute honors per-decision-type override and budget gate
const j1Route = resolveNativeJevRoute(v3, () => true, 'J1')
assert.equal(j1Route.ok, true)
if (j1Route.ok) {
  assert.equal(j1Route.selection.model, 'google/gemini-decision-2')
}

const fallbackRoute = resolveNativeJevRoute(v3, () => true, 'review')
assert.equal(fallbackRoute.ok, true)
if (fallbackRoute.ok) {
  assert.equal(fallbackRoute.selection.model, 'typesafe/jev-1.16')
}

// 4. Reject unknown decision types & invalid route selections (fail-closed)
assert.throws(
  () =>
    updateUserDecisionRouterConfig(v3, {
      routes: {
        unknown_type: { mode: 'explicit', provider: 'openrouter-jev', model: 'typesafe/jev-1.16' },
      },
    }),
  /Invalid decision-router per-type routes/,
)
const badMigrated = migrateUserDecisionRouterConfig({
  ...v3,
  routes: {
    J1: { mode: 'explicit', provider: 'openrouter-jev', model: 'invalid model/../bad' },
  },
})
assert.equal(badMigrated.enabled, false)
assert.equal(badMigrated.selection.mode, 'local')
assert.deepEqual(badMigrated.routes, {})

console.log('Schema v3 per-decision-type routing checks: all passed')
