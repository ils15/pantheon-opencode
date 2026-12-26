import assert from 'node:assert/strict'
import {
  chmodSync,
  chownSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  createDecisionRouterConfig,
  DECISION_PROVIDER_BUDGET_MAPPING,
  DECISION_ROUTER_MODELS,
  DEFAULT_DECISION_ROUTER_CONFIG,
  DEFAULT_USER_DECISION_ROUTER_CONFIG,
  diffDecisionRouterSurfaces,
  explainUserDecisionRouterAutoSelection,
  isUserDecisionRouterEnabled,
  migrateDecisionRouterConfig,
  migrateUserDecisionRouterConfig,
  projectDecisionRouterInstallState,
  REMOTELY_ELIGIBLE_DECISION_PROVIDERS,
  readUserDecisionRouterConfig,
  resolveUserDecisionRouterCandidate,
  resolveUserDecisionRouterConfigPath,
  updateUserDecisionRouterConfig,
  writeUserDecisionRouterConfig,
} from '../scripts/install/decision-router-config.mjs'
import { createInitialState, readState, writeState } from '../scripts/install/state.mjs'

test('missing and malformed legacy config migrates to Local with external egress disabled', () => {
  assert.deepEqual(migrateDecisionRouterConfig(undefined), DEFAULT_DECISION_ROUTER_CONFIG)
  assert.deepEqual(migrateDecisionRouterConfig({ provider: 'openai-decisions' }), {
    schema_version: 1,
    provider: 'local',
    egress_consent: false,
  })
})

test('versioned preferences preserve provider and only an explicit boolean consent', () => {
  assert.deepEqual(
    migrateDecisionRouterConfig({
      schema_version: 1,
      provider: 'jev',
      egress_consent: true,
    }),
    { schema_version: 1, provider: 'jev', egress_consent: true },
  )
  assert.deepEqual(createDecisionRouterConfig('local', true), {
    schema_version: 1,
    provider: 'local',
    egress_consent: false,
  })
  assert.deepEqual(createDecisionRouterConfig('auto', false), {
    schema_version: 1,
    provider: 'auto',
    egress_consent: false,
  })
})

test('install-state migration gives old installs Local/disabled and persists versioned preference', () => {
  const target = mkdtempSync(join(tmpdir(), 'pantheon-decision-router-state-'))
  try {
    const stateDir = join(target, '.pantheon')
    mkdirSync(stateDir)
    const statePath = join(stateDir, 'install-state.json')
    writeFileSync(statePath, `${JSON.stringify({ pantheon_version: 'legacy' })}\n`)

    assert.deepEqual(readState(target).decision_router, DEFAULT_DECISION_ROUTER_CONFIG)
    const state = createInitialState('test-version', '2026-10-29T00:00:00.000Z')
    state.decision_router = createDecisionRouterConfig('jev', true)
    writeState(target, state, { updatedAt: '2026-10-29T00:00:00.000Z' })

    const persisted = JSON.parse(readFileSync(statePath, 'utf8'))
    assert.deepEqual(persisted.decision_router, {
      schema_version: 1,
      provider: 'jev',
      egress_consent: true,
    })
    assert.deepEqual(readState(target).decision_router, persisted.decision_router)
    assert.doesNotMatch(readFileSync(statePath, 'utf8'), /api[_-]?key|token|secret/i)
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
})

test('user-level config migrates invalid data to local-only without consent', () => {
  assert.deepEqual(migrateUserDecisionRouterConfig(undefined), DEFAULT_USER_DECISION_ROUTER_CONFIG)
  assert.deepEqual(
    migrateUserDecisionRouterConfig({
      schema_version: 1,
      selection: { mode: 'explicit', provider: 'openrouter-jev', model: 'invalid model/../bad' },
      egress_consent: true,
      enabled_candidates: [{ provider: 'openrouter-jev', model: 'typesafe/jev-1.14' }],
    }),
    DEFAULT_USER_DECISION_ROUTER_CONFIG,
  )
})

test('user config uses a private user-level path and survives atomic read/write', () => {
  const home = mkdtempSync(join(tmpdir(), 'pantheon-user-router-'))
  try {
    const env = { HOME: home, XDG_CONFIG_HOME: join(home, '.config') }
    const config = {
      schema_version: 2,
      enabled: true,
      selection: { mode: 'explicit', provider: 'openrouter-jev', model: 'typesafe/jev-1.14' },
      egress_consent: true,
      enabled_candidates: [{ provider: 'openrouter-jev', model: 'typesafe/jev-1.14' }],
    }
    const target = writeUserDecisionRouterConfig(config, { env })
    assert.equal(target, resolveUserDecisionRouterConfigPath(env))
    assert.equal(readUserDecisionRouterConfig({ env }).selection.provider, 'openrouter-jev')
    assert.equal(readFileSync(target, 'utf8').includes('secret'), false)
    assert.equal(statSync(target).mode & 0o777, 0o600)
    assert.equal(statSync(join(home, '.config', 'pantheon')).mode & 0o777, 0o700)
    assert.notEqual(target.includes('install-state.json'), true)
    // A choice is not a secret: a file made by hand is readable by others.
    chmodSync(target, 0o644)
    assert.equal(readUserDecisionRouterConfig({ env }).enabled, true)
    chmodSync(target, 0o666)
    assert.throws(() => readUserDecisionRouterConfig({ env }), /writable by other users/)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('provider selection, egress consent, candidate enablement, and cap validity are independent', () => {
  const enabled = [{ provider: 'openrouter-jev', model: 'typesafe/jev-1.14' }]
  const selectedButNoConsent = {
    schema_version: 1,
    selection: { mode: 'explicit', provider: 'openrouter-jev', model: 'typesafe/jev-1.14' },
    egress_consent: false,
    enabled_candidates: enabled,
  }
  assert.equal(resolveUserDecisionRouterCandidate(selectedButNoConsent, enabled), null)
  assert.equal(
    resolveUserDecisionRouterCandidate(
      {
        ...selectedButNoConsent,
        egress_consent: true,
        enabled_candidates: [],
      },
      enabled,
    ),
    null,
  )
  assert.equal(
    resolveUserDecisionRouterCandidate(
      {
        ...selectedButNoConsent,
        egress_consent: true,
      },
      [],
    ),
    null,
  )
  assert.deepEqual(
    resolveUserDecisionRouterCandidate({ ...selectedButNoConsent, egress_consent: true }, enabled),
    enabled[0],
  )
})

test('Auto cardinality counts exact provider/model candidates and excludes unverified Console variants', () => {
  // The removed Console free-variant alias must not re-enter the matrix: a stale
  // candidate for it is unknown data and fails the legacy migration closed.
  assert.equal(DECISION_ROUTER_MODELS['opencode-console-jev-free'], undefined)
  const config = {
    schema_version: 1,
    selection: { mode: 'auto' },
    egress_consent: true,
    enabled_candidates: [
      { provider: 'openrouter-jev', model: 'typesafe/jev-1.14' },
      { provider: 'openrouter-jev', model: 'typesafe/jev-1.13' },
      { provider: 'opencode-go-jev', model: 'jev-1.14' },
      { provider: 'opencode-console-jev', model: 'jev-1.13-free' },
    ],
  }
  assert.equal(resolveUserDecisionRouterCandidate(config, config.enabled_candidates), null)
  assert.deepEqual(
    resolveUserDecisionRouterCandidate(config, [config.enabled_candidates[0]]),
    config.enabled_candidates[0],
  )
})

test('config update does not couple explicit provider selection to consent or enablement', () => {
  const next = updateUserDecisionRouterConfig(DEFAULT_USER_DECISION_ROUTER_CONFIG, {
    selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'jev-1.14' },
  })
  assert.equal(next.selection.provider, 'opencode-go-jev')
  assert.equal(next.egress_consent, false)
  assert.deepEqual(next.enabled_candidates, [])
})

test('turn selection stays off unless explicitly enabled, even with consent and candidates', () => {
  const config = {
    schema_version: 2,
    enabled: false,
    selection: { mode: 'explicit', provider: 'openrouter-jev', model: 'typesafe/jev-1.14' },
    egress_consent: true,
    enabled_candidates: [{ provider: 'openrouter-jev', model: 'typesafe/jev-1.14' }],
  }
  assert.equal(isUserDecisionRouterEnabled(config), false)
  assert.equal(resolveUserDecisionRouterCandidate(config, config.enabled_candidates), null)
  assert.equal(isUserDecisionRouterEnabled({ ...config, enabled: true }), true)
})

test('legacy v1 user config migrates intent to the explicit enabled switch', () => {
  const migrated = migrateUserDecisionRouterConfig({
    schema_version: 1,
    selection: { mode: 'explicit', provider: 'jev', model: 'jev-1.13-free' },
    egress_consent: true,
    enabled_candidates: [{ provider: 'jev', model: 'jev-1.13-free' }],
  })
  assert.equal(migrated.schema_version, 3)
  assert.deepEqual(migrated.routes, {})
  assert.equal(migrated.enabled, true)
  assert.deepEqual(migrated.selection, {
    mode: 'explicit',
    provider: 'opencode-console-jev',
    model: 'jev-1.13-free',
  })
  assert.deepEqual(migrated.enabled_candidates, [
    { provider: 'opencode-console-jev', model: 'jev-1.13-free' },
  ])
  assert.equal(
    migrateUserDecisionRouterConfig({
      schema_version: 1,
      selection: { mode: 'local' },
      egress_consent: true,
      enabled_candidates: [],
    }).enabled,
    false,
  )
})

test('the user provider matrix maps onto ledger accounting providers exactly once', async () => {
  const { LOCAL_DECISION_BUDGET_PROVIDERS } = await import(
    '../src/pantheon/local-decision-budget.ts'
  )
  const ledgerProviders = new Set(LOCAL_DECISION_BUDGET_PROVIDERS)
  for (const [provider, accounting] of Object.entries(DECISION_PROVIDER_BUDGET_MAPPING)) {
    assert.ok(DECISION_ROUTER_MODELS[provider], `${provider} is missing from the model matrix`)
    assert.ok(DECISION_ROUTER_MODELS[provider].length >= 1)
    assert.ok(ledgerProviders.has(accounting), `${provider} maps outside the ledger`)
  }
  assert.deepEqual(REMOTELY_ELIGIBLE_DECISION_PROVIDERS, [
    'openrouter-jev',
    'opencode-go-jev',
    'opencode-console-jev',
  ])
})

test('expanded decision-router models and opencode-go-jev survive migration', () => {
  const cases = [
    { provider: 'openrouter-jev', model: 'typesafe/jev-1.14' },
    { provider: 'openrouter-jev', model: 'typesafe/jev-1.13' },
    { provider: 'openrouter-jev', model: '~typesafe/jev-latest' },
    { provider: 'opencode-go-jev', model: 'jev-1.14' },
    { provider: 'opencode-console-jev', model: 'jev-1.13-free' },
  ]
  for (const candidate of cases) {
    const migrated = migrateUserDecisionRouterConfig({
      schema_version: 2,
      enabled: true,
      selection: { mode: 'explicit', ...candidate },
      egress_consent: true,
      enabled_candidates: [candidate],
    })
    assert.equal(migrated.enabled, true, JSON.stringify(candidate))
    assert.deepEqual(migrated.selection, { mode: 'explicit', ...candidate })
    assert.deepEqual(migrated.enabled_candidates, [candidate])
  }
})

test('the decision-router declaration provider union stays in parity with the runtime matrix', () => {
  const declaration = readFileSync(
    join(process.cwd(), 'scripts/install/decision-router-config.d.mts'),
    'utf8',
  )
  const providerType = declaration.match(
    /export type UserDecisionRouterProvider =([\s\S]*?)\n\nexport type UserDecisionRouterCandidate/,
  )?.[1]
  assert.ok(providerType, 'provider union declaration must be present')
  const declaredProviders = [...providerType.matchAll(/'([^']+)'/g)].map((match) => match[1])
  assert.deepEqual(declaredProviders.sort(), Object.keys(DECISION_ROUTER_MODELS).sort())
})

/** D7: install-state is a projection of the user config and round-trips. */
test('install-state projection round-trips and reports divergence instead of drifting', () => {
  const userConfig = {
    schema_version: 2,
    enabled: true,
    selection: { mode: 'explicit', provider: 'openrouter-jev', model: 'typesafe/jev-1.14' },
    egress_consent: true,
    enabled_candidates: [{ provider: 'openrouter-jev', model: 'typesafe/jev-1.14' }],
  }
  const projection = projectDecisionRouterInstallState(userConfig)
  assert.deepEqual(projection, {
    schema_version: 1,
    provider: 'openrouter-jev',
    egress_consent: true,
  })
  // The canonical id must survive a read/write round trip instead of resetting
  // to Local, which is what made setup and install-state disagree.
  assert.deepEqual(migrateDecisionRouterConfig(projection), projection)
  assert.deepEqual(diffDecisionRouterSurfaces(userConfig, projection).differences, [])

  // A stale record that claims consent the config does not have is reported.
  const stale = { schema_version: 1, provider: 'auto', egress_consent: true }
  const noConsent = { ...userConfig, egress_consent: false }
  const diff = diffDecisionRouterSurfaces(noConsent, stale)
  assert.deepEqual(diff.differences.map((entry) => entry.field).sort(), [
    'egress_consent',
    'provider',
  ])
  assert.equal(
    diff.differences.find((entry) => entry.field === 'egress_consent')?.installState,
    true,
  )
  assert.equal(
    diff.differences.find((entry) => entry.field === 'egress_consent')?.userConfig,
    false,
  )
  assert.equal(projectDecisionRouterInstallState(noConsent).egress_consent, false)

  // A local selection can never carry consent in the projected record.
  assert.deepEqual(
    projectDecisionRouterInstallState({ ...userConfig, selection: { mode: 'local' } }),
    { schema_version: 1, provider: 'local', egress_consent: false },
  )
})

/** D9: `select` cannot transfer a consent decision to a different target. */
test('changing the selection revokes the previous consent and never enables', () => {
  const consented = {
    schema_version: 2,
    enabled: false,
    selection: { mode: 'explicit', provider: 'openrouter-jev', model: 'typesafe/jev-1.14' },
    egress_consent: true,
    enabled_candidates: [{ provider: 'openrouter-jev', model: 'typesafe/jev-1.14' }],
  }
  const moved = updateUserDecisionRouterConfig(consented, {
    selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'jev-1.14' },
  })
  assert.equal(moved.egress_consent, false)
  assert.equal(moved.enabled, false, 'select never enables')
  assert.deepEqual(moved.enabled_candidates, consented.enabled_candidates)

  // Re-selecting the same target keeps the recorded consent.
  const same = updateUserDecisionRouterConfig(consented, {
    selection: { mode: 'explicit', provider: 'openrouter-jev', model: 'typesafe/jev-1.14' },
  })
  assert.equal(same.egress_consent, true)

  // A selection moving to Local also clears consent.
  assert.equal(
    updateUserDecisionRouterConfig(consented, { selection: { mode: 'local' } }).egress_consent,
    false,
  )
})

test('group-writable ancestor is rejected with actionable hint unless PANTHEON_ALLOW_GROUP_WRITABLE=1 or container env', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-group-writable-test-'))
  const home = join(root, 'jovyan')
  mkdirSync(home, { recursive: true, mode: 0o755 })
  // Simulate JupyterHub container home (writable by a group others are in)
  const shared = [process.getgid(), ...process.getgroups(), 100].find(
    (id) => id !== process.getuid(),
  )
  try {
    chownSync(home, process.getuid(), shared)
  } catch {
    t.skip('this user is in no shared group')
    rmSync(root, { recursive: true, force: true })
    return
  }
  chmodSync(home, 0o775)
  const env = { HOME: home, XDG_CONFIG_HOME: join(home, '.config') }
  const config = {
    schema_version: 2,
    enabled: true,
    selection: { mode: 'explicit', provider: 'openrouter-jev', model: 'typesafe/jev-1.14' },
    egress_consent: true,
    enabled_candidates: [{ provider: 'openrouter-jev', model: 'typesafe/jev-1.14' }],
  }

  try {
    // 1. Without flag: throws actionable hint
    assert.throws(
      () => writeUserDecisionRouterConfig(config, { env }),
      /In containers or JupyterHub, set PANTHEON_ALLOW_GROUP_WRITABLE=1/,
    )

    // 2. With PANTHEON_ALLOW_GROUP_WRITABLE=1: succeeds
    const envAllowed = { ...env, PANTHEON_ALLOW_GROUP_WRITABLE: '1' }
    const _target = writeUserDecisionRouterConfig(config, { env: envAllowed })
    assert.equal(
      readUserDecisionRouterConfig({ env: envAllowed }).selection.provider,
      'openrouter-jev',
    )

    // 3. With JUPYTERHUB_USER auto-detection: succeeds
    const envJupyter = { ...env, JUPYTERHUB_USER: 'jovyan' }
    assert.equal(
      readUserDecisionRouterConfig({ env: envJupyter }).selection.provider,
      'openrouter-jev',
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('opencode-go-jev gemini-decision-2 and arbitrary valid Go/Zen models survive migration', () => {
  assert.ok(DECISION_ROUTER_MODELS['opencode-go-jev'].includes('gemini-decision-2'))

  const candidates = [
    { provider: 'opencode-go-jev', model: 'gemini-decision-2' },
    { provider: 'opencode-go-jev', model: 'future-decision-9' },
    { provider: 'opencode-console-jev', model: 'text-embedding-zen-1' },
    { provider: 'openrouter-jev', model: 'liquid/d1.3-ultra' },
  ]
  const migrated = migrateUserDecisionRouterConfig({
    schema_version: 3,
    enabled: true,
    selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'gemini-decision-2' },
    egress_consent: true,
    enabled_candidates: candidates,
    routes: {
      J1: { mode: 'explicit', provider: 'opencode-console-jev', model: 'text-embedding-zen-1' },
    },
  })
  assert.equal(migrated.enabled, true)
  assert.equal(migrated.egress_consent, true)
  assert.deepEqual(migrated.selection, {
    mode: 'explicit',
    provider: 'opencode-go-jev',
    model: 'gemini-decision-2',
  })
  assert.deepEqual(migrated.enabled_candidates, candidates)
  assert.deepEqual(migrated.routes, {}, 'per-type models are dropped on read')

  const auto = explainUserDecisionRouterAutoSelection(
    {
      schema_version: 3,
      enabled: true,
      selection: { mode: 'auto' },
      egress_consent: true,
      enabled_candidates: [{ provider: 'opencode-go-jev', model: 'gemini-decision-2' }],
      routes: {},
    },
    [{ provider: 'opencode-go-jev', model: 'gemini-decision-2' }],
  )
  assert.deepEqual(auto, {
    outcome: 'single',
    reason: 'SINGLE_ELIGIBLE_CANDIDATE',
    count: 1,
    candidate: { provider: 'opencode-go-jev', model: 'gemini-decision-2' },
  })
})

test('malformed model IDs and unauthorized providers fail closed to local-only', () => {
  const badConfigs = [
    { provider: 'opencode-go-jev', model: '' },
    { provider: 'opencode-go-jev', model: ' gemini-decision-2' },
    { provider: 'opencode-go-jev', model: 'gemini/../decision' },
    { provider: 'opencode-go-jev', model: 'gemini//decision' },
    { provider: 'opencode-go-jev', model: 'a'.repeat(161) },
    { provider: 'openai', model: 'gpt-6-luna-decisions' },
    { provider: 'openai-decisions', model: 'gpt-6-luna-decisions' },
  ]
  for (const selection of badConfigs) {
    assert.deepEqual(
      migrateUserDecisionRouterConfig({
        schema_version: 3,
        enabled: true,
        selection: { mode: 'explicit', ...selection },
        egress_consent: true,
        enabled_candidates: [selection],
        routes: {},
      }),
      DEFAULT_USER_DECISION_ROUTER_CONFIG,
      `expected fail-closed for ${selection.provider}/${selection.model}`,
    )
  }
  assert.equal(DEFAULT_USER_DECISION_ROUTER_CONFIG.enabled, false)
  assert.equal(DEFAULT_USER_DECISION_ROUTER_CONFIG.egress_consent, false)
  assert.deepEqual(DEFAULT_USER_DECISION_ROUTER_CONFIG.selection, { mode: 'local' })
})

test('a home of the default Ubuntu permissions works: the group is the user alone', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-private-group-'))
  try {
    const env = { HOME: root, XDG_CONFIG_HOME: join(root, '.config') }
    mkdirSync(join(root, '.config'))
    try {
      chownSync(join(root, '.config'), process.getuid(), process.getuid())
    } catch {
      return t.skip('this user has no group of their own')
    }
    chmodSync(join(root, '.config'), 0o775)
    writeUserDecisionRouterConfig(DEFAULT_USER_DECISION_ROUTER_CONFIG, { env })
    assert.equal(readUserDecisionRouterConfig({ env }).enabled, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
