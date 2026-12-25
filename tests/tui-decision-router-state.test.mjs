import assert from 'node:assert/strict'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  isValidDecisionRouterModelId as canonicalIsValidModelId,
  DECISION_ROUTER_MODELS,
  DECISION_ROUTER_PROVIDERS,
  migrateUserDecisionRouterConfig,
} from '../scripts/install/decision-router-config.mjs'
import { readDecisionCapFacts } from '../src/pantheon/decision-budget.ts'
import { openLocalDecisionBudgetLedger } from '../src/pantheon/local-decision-budget.ts'
import {
  DEFAULT_DECISION_BUDGETS,
  decisionBudgetDbPath,
  readDecisionBudgets,
  writeDecisionBudgets,
} from '../src/plugins/tui/src/autonomy-state.ts'
import {
  applyDecisionRow,
  buildDecisionTab,
  credentialStatus,
  DECISION_CONFIG_KEYS,
  DECISION_CONFIG_SCHEMA_VERSION,
  DECISION_KNOWN_MODEL_LISTS,
  DECISION_KNOWN_PROVIDERS,
  DECISION_PROVIDER_CREDENTIALS,
  DECISION_ROUTE_NONE,
  DECISION_TARGET_CYCLE,
  DECISION_TYPES,
  DEFAULT_DECISION_CONFIG,
  isValidDecisionConfig,
  isValidDecisionRouterModelId,
  orderDecisionDraft,
  readDecisionRouterConfig,
  serializeDecisionConfig,
  setDecisionEnabled,
  writeDecisionRouterConfig,
} from '../src/plugins/tui/src/decision-router-state.ts'
import { applyDraft } from '../src/plugins/tui/src/pantheon-settings-state.ts'

const SOURCE = new URL('../scripts/install/decision-router-config.mjs', import.meta.url)

const config = (overrides = {}) => ({
  ...structuredClone(DEFAULT_DECISION_CONFIG),
  ...overrides,
})

describe('decision router config schema (TUI-local replica)', () => {
  it('drift pins schema version, key set and defaults against the installer source', () => {
    const source = readFileSync(SOURCE, 'utf8')
    assert.ok(
      source.includes(
        `USER_DECISION_ROUTER_CONFIG_SCHEMA_VERSION = ${DECISION_CONFIG_SCHEMA_VERSION}`,
      ),
      'schema version drifted',
    )
    for (const key of DECISION_CONFIG_KEYS) {
      assert.ok(
        source.includes(`'${key}'`),
        `config key '${key}' no longer exists in the canonical schema`,
      )
    }
    assert.equal(DEFAULT_DECISION_CONFIG.schema_version, DECISION_CONFIG_SCHEMA_VERSION)
    assert.equal(DEFAULT_DECISION_CONFIG.enabled, false)
    assert.equal(DEFAULT_DECISION_CONFIG.egress_consent, false)
    assert.deepEqual(DEFAULT_DECISION_CONFIG.enabled_candidates, [])
  })

  it('the known providers, curated model lists and target cycle match the canonical matrix', () => {
    assert.deepEqual(
      [...DECISION_KNOWN_PROVIDERS].sort(),
      Object.keys(DECISION_ROUTER_MODELS).sort(),
    )
    for (const provider of DECISION_KNOWN_PROVIDERS) {
      assert.deepEqual(
        DECISION_KNOWN_MODEL_LISTS[provider],
        DECISION_ROUTER_MODELS[provider],
        `curated model list drifted for ${provider}`,
      )
    }
    assert.ok(
      DECISION_KNOWN_MODEL_LISTS['opencode-go-jev'].includes('gemini-decision-2'),
      'PR #627: opencode-go-jev includes gemini-decision-2',
    )
    assert.ok(
      DECISION_TARGET_CYCLE.includes('opencode-go-jev/gemini-decision-2'),
      'PR #627: target cycle includes opencode-go-jev/gemini-decision-2',
    )
    const expectedCycle = DECISION_KNOWN_PROVIDERS.flatMap((provider) =>
      DECISION_ROUTER_MODELS[provider].map((model) => `${provider}/${model}`),
    )
    assert.deepEqual(DECISION_TARGET_CYCLE, expectedCycle)
    // The legacy installer-state provider list is a DIFFERENT surface (names
    // like 'jev'/'auto') — the user-level config never carries those.
    assert.equal(DECISION_KNOWN_PROVIDERS.includes('jev'), false)
    assert.equal(DECISION_KNOWN_PROVIDERS.includes('auto'), false)
    assert.ok(DECISION_ROUTER_PROVIDERS.includes('local'))
  })
})

describe('validation (the exact-key rule is load-bearing)', () => {
  it('accepts the default config', () => {
    assert.equal(isValidDecisionConfig(config()), true)
  })

  it('rejects an unknown key — the runtime would fail-close', () => {
    assert.equal(isValidDecisionConfig({ ...config(), channel: 'beta' }), false)
  })

  it('rejects a missing key', () => {
    const { egress_consent: _dropped, ...rest } = config()
    assert.equal(isValidDecisionConfig(rest), false)
  })

  it('rejects wrong types and legacy schema versions', () => {
    assert.equal(isValidDecisionConfig({ ...config(), enabled: 'yes' }), false)
    assert.equal(isValidDecisionConfig({ ...config(), schema_version: 1 }), false)
    assert.equal(isValidDecisionConfig({ ...config(), selection: { mode: 'yolo' } }), false)
    assert.equal(
      isValidDecisionConfig({ ...config(), enabled_candidates: [{ provider: 'x' }] }),
      false,
    )
  })
  it('rejects illegal budget key and invalid selection shapes (canonical parity)', () => {
    assert.equal(
      isValidDecisionConfig({ ...config(), budget: { monthlyUsd: 5, perDecisionUsd: 0.1 } }),
      false,
    )
    assert.equal(
      isValidDecisionConfig({ ...config(), selection: { mode: 'auto', model: 'jev-1.13' } }),
      false,
      'auto selection cannot carry model/provider keys',
    )
    assert.equal(
      isValidDecisionConfig({
        ...config(),
        selection: { mode: 'local', provider: 'openrouter-jev', model: 'typesafe/jev-1.16' },
      }),
      false,
      'local selection cannot carry provider/model keys',
    )
    assert.equal(
      isValidDecisionConfig({ ...config(), selection: { mode: 'explicit' } }),
      false,
      'explicit selection requires provider and model',
    )
  })
})

describe('serialize round-trip', () => {
  it('is stable, sorted and revalidates against canonical migrator', () => {
    const rich = {
      schema_version: DECISION_CONFIG_SCHEMA_VERSION,
      enabled: true,
      selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'gemini-decision-2' },
      egress_consent: true,
      enabled_candidates: [
        { provider: 'opencode-console-jev', model: 'jev-1.13' },
        { provider: 'opencode-go-jev', model: 'gemini-decision-2' },
      ],
      routes: {
        J1: { mode: 'explicit', provider: 'openrouter-jev', model: 'google/gemini-decision-2' },
      },
    }
    const text = serializeDecisionConfig(rich)
    assert.equal(text, serializeDecisionConfig(rich), 'stable bytes')
    assert.ok(text.startsWith('{\n  "egress_consent"'), 'sorted keys')
    assert.ok(text.endsWith('\n'))
    const parsed = JSON.parse(text)
    assert.deepEqual(parsed, rich, 'round-trips')
    assert.equal(isValidDecisionConfig(parsed), true)
    assert.deepEqual(migrateUserDecisionRouterConfig(parsed), parsed, 'canonical migrator agrees')
  })
})

describe('the enable guard', () => {
  it('enables freely when local-only', () => {
    const result = setDecisionEnabled(config(), true)
    assert.equal(result.ok, true)
    if (result.ok) assert.equal(result.config.enabled, true)
  })

  it('refuses to enable remote candidates without egress consent', () => {
    const remote = config({
      selection: { mode: 'auto' },
      enabled_candidates: [{ provider: 'opencode-go-jev', model: 'gemini-decision-2' }],
      egress_consent: false,
    })
    const result = setDecisionEnabled(remote, true)
    assert.equal(result.ok, false)
    if (!result.ok) assert.match(result.reason, /egress consent/)
  })

  it('enables remote candidates once consent is granted', () => {
    const remote = config({
      selection: { mode: 'auto' },
      enabled_candidates: [{ provider: 'opencode-go-jev', model: 'gemini-decision-2' }],
      egress_consent: true,
    })
    assert.equal(setDecisionEnabled(remote, true).ok, true)
  })

  it('never touches egress_consent', () => {
    const result = setDecisionEnabled(config({ egress_consent: false }), true)
    if (result.ok) assert.equal(result.config.egress_consent, false)
  })
})

describe('disk I/O', () => {
  it('writes 0600, atomic, and reads back identical', () => {
    const home = mkdtempSync(join(tmpdir(), 'pantheon-decision-'))
    try {
      const env = { XDG_CONFIG_HOME: join(home, 'config') }
      const enabled = setDecisionEnabled(config(), true)
      assert.equal(enabled.ok, true)
      if (enabled.ok) writeDecisionRouterConfig(enabled.config, env)
      const path = join(home, 'config', 'pantheon', 'decision-router.json')
      const mode = statSync(path).mode & 0o777
      assert.equal(mode, 0o600, 'the canonical writer persists 0600')
      const read = readDecisionRouterConfig(env)
      assert.equal(read.corrupt, false)
      assert.equal(read.config.enabled, true)
      assert.deepEqual(read.config, enabled.ok ? enabled.config : {})
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('a corrupt file reads as corrupt + defaults, never a guess', () => {
    const home = mkdtempSync(join(tmpdir(), 'pantheon-decision-'))
    try {
      const env = { XDG_CONFIG_HOME: join(home, 'config') }
      mkdirSync(join(home, 'config', 'pantheon'), { recursive: true })
      writeFileSync(join(home, 'config', 'pantheon', 'decision-router.json'), '{oops', 'utf8')
      const read = readDecisionRouterConfig(env)
      assert.equal(read.corrupt, true)
      assert.equal(read.config.enabled, false)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('a valid v2 file is migrated in memory, never reported corrupt', () => {
    const home = mkdtempSync(join(tmpdir(), 'pantheon-decision-'))
    try {
      const env = { XDG_CONFIG_HOME: join(home, 'config') }
      const path = join(home, 'config', 'pantheon', 'decision-router.json')
      const target = { provider: 'openrouter-jev', model: 'typesafe/jev-1.14' }
      const v2 = {
        schema_version: 2,
        enabled: true,
        selection: { mode: 'explicit', ...target },
        egress_consent: true,
        enabled_candidates: [target],
      }
      mkdirSync(join(home, 'config', 'pantheon'), { recursive: true })
      const seed = (value) => writeFileSync(path, JSON.stringify(value), 'utf8')

      seed(v2)
      const read = readDecisionRouterConfig(env)
      assert.equal(read.corrupt, false)
      assert.deepEqual(read.config, { ...v2, schema_version: 3, routes: {} })
      assert.deepEqual(read.config, migrateUserDecisionRouterConfig(v2), 'same as the runtime')

      // Consent stays revocable from the TUI on an upgraded install.
      writeDecisionRouterConfig(
        applyDecisionRow(read.config, 'decision.consent', 'not granted'),
        env,
      )
      const revoked = readDecisionRouterConfig(env)
      assert.equal(revoked.corrupt, false)
      assert.equal(revoked.config.schema_version, 3)
      assert.equal(revoked.config.egress_consent, false)

      // Local never carries consent, and a malformed v2 stays corrupt.
      seed({ ...v2, selection: { mode: 'local' } })
      assert.equal(readDecisionRouterConfig(env).config.egress_consent, false)
      for (const bad of [
        { ...v2, routes: {} },
        { ...v2, egress_consent: 'yes' },
      ]) {
        seed(bad)
        assert.equal(readDecisionRouterConfig(env).corrupt, true)
        assert.equal(readDecisionRouterConfig(env).config.egress_consent, false)
      }
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('a valid v1 file is migrated in memory to v3, matching canonical migrator', () => {
    const home = mkdtempSync(join(tmpdir(), 'pantheon-decision-v1-'))
    try {
      const env = { XDG_CONFIG_HOME: join(home, 'config') }
      const path = join(home, 'config', 'pantheon', 'decision-router.json')
      const target = { provider: 'openrouter-jev', model: 'typesafe/jev-1.14' }
      const v1 = {
        schema_version: 1,
        selection: { mode: 'explicit', ...target },
        egress_consent: true,
        enabled_candidates: [target],
      }
      mkdirSync(join(home, 'config', 'pantheon'), { recursive: true })
      writeFileSync(path, JSON.stringify(v1), 'utf8')
      const read = readDecisionRouterConfig(env)
      assert.equal(read.corrupt, false)
      assert.deepEqual(read.config, migrateUserDecisionRouterConfig(v1))
      assert.equal(read.config.schema_version, 3)
      assert.equal(read.config.enabled, true)
      assert.deepEqual(read.config.routes, {})
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('a missing file reads as the default, not corrupt', () => {
    const home = mkdtempSync(join(tmpdir(), 'pantheon-decision-'))
    try {
      const read = readDecisionRouterConfig({ XDG_CONFIG_HOME: join(home, 'config') })
      assert.equal(read.corrupt, false)
      assert.deepEqual(read.config, DEFAULT_DECISION_CONFIG)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('decision section rows', () => {
  it('surfaces live-apply and refuses writes on a corrupt file', () => {
    const clean = buildDecisionTab({ config: config({ enabled: true }), corrupt: false })
    const enabledRow = clean.groups
      .flatMap((g) => g.rows)
      .find((row) => row.id === 'decision.enabled')
    assert.equal(enabledRow.value, 'enabled')
    assert.deepEqual(enabledRow.cycle, ['enabled', 'disabled'])
    assert.match(enabledRow.note, /applies live/)

    const corrupt = buildDecisionTab({ config: DEFAULT_DECISION_CONFIG, corrupt: true })
    const corruptRow = corrupt.groups
      .flatMap((g) => g.rows)
      .find((row) => row.id === 'decision.enabled')
    assert.equal(corruptRow.cycle, undefined, 'no staging on a corrupt file')
    assert.match(corruptRow.note, /fail-closes/)
    assert.match(corruptRow.note, /setup-model/)
  })
})

describe('selection / consent staging (applyDecisionRow)', () => {
  it('selection.mode strips provider/model for local/auto, populates valid candidate for explicit, and matches canonical migrator', () => {
    const remote = config({
      selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'gemini-decision-2' },
      enabled_candidates: [{ provider: 'opencode-go-jev', model: 'gemini-decision-2' }],
      egress_consent: true,
    })

    // explicit -> auto strips provider/model and revokes consent (D9)
    const toAuto = applyDecisionRow(remote, 'decision.selection.mode', 'auto')
    assert.deepEqual(toAuto.selection, { mode: 'auto' })
    assert.equal(Object.keys(toAuto.selection).length, 1)
    assert.equal(toAuto.egress_consent, false)
    assert.equal(isValidDecisionConfig(toAuto), true)
    assert.deepEqual(migrateUserDecisionRouterConfig(toAuto), toAuto, 'canonical accepts auto')

    // auto -> explicit populates valid candidate from enabled_candidates (never bare { mode: 'explicit' })
    const backToExplicit = applyDecisionRow(toAuto, 'decision.selection.mode', 'explicit')
    assert.deepEqual(backToExplicit.selection, {
      mode: 'explicit',
      provider: 'opencode-go-jev',
      model: 'gemini-decision-2',
    })
    assert.equal(Object.keys(backToExplicit.selection).length, 3)
    assert.equal(isValidDecisionConfig(backToExplicit), true)
    assert.deepEqual(
      migrateUserDecisionRouterConfig(backToExplicit),
      backToExplicit,
      'canonical accepts explicit from auto',
    )

    // explicit -> local strips provider/model, clears candidates, forces egress_consent=false
    const toLocal = applyDecisionRow(remote, 'decision.selection.mode', 'local')
    assert.deepEqual(toLocal.selection, { mode: 'local' })
    assert.equal(Object.keys(toLocal.selection).length, 1)
    assert.deepEqual(toLocal.enabled_candidates, [])
    assert.equal(toLocal.egress_consent, false)
    assert.equal(isValidDecisionConfig(toLocal), true)
    assert.deepEqual(migrateUserDecisionRouterConfig(toLocal), toLocal, 'canonical accepts local')

    // local (empty candidates) -> explicit populates canonical fallback candidate
    const localToExplicit = applyDecisionRow(toLocal, 'decision.selection.mode', 'explicit')
    assert.equal(localToExplicit.selection.mode, 'explicit')
    assert.equal(Object.keys(localToExplicit.selection).length, 3)
    assert.ok(DECISION_KNOWN_PROVIDERS.includes(localToExplicit.selection.provider))
    assert.equal(localToExplicit.enabled_candidates.length, 1)
    assert.equal(isValidDecisionConfig(localToExplicit), true)
    assert.deepEqual(
      migrateUserDecisionRouterConfig(localToExplicit),
      localToExplicit,
      'canonical accepts local -> explicit',
    )
  })

  it('selection.target stages explicit provider/model, accepts arbitrary valid Go/Zen/OpenRouter IDs, and revokes egress_consent (D9)', () => {
    const consented = config({
      selection: { mode: 'explicit', provider: 'openrouter-jev', model: 'typesafe/jev-1.16' },
      enabled_candidates: [{ provider: 'openrouter-jev', model: 'typesafe/jev-1.16' }],
      egress_consent: true,
    })

    for (const [provider, model] of [
      ['openrouter-jev', 'typesafe/jev-1.14'],
      ['opencode-go-jev', 'gemini-decision-2'],
      ['opencode-go-jev', 'custom-go-decision-v3.1:fast'],
      ['opencode-console-jev', 'zen/custom_embed-2026'],
      ['openrouter-jev', '~vendor/arbitrary-model:free'],
    ]) {
      const next = applyDecisionRow(consented, 'decision.selection.target', `${provider}/${model}`)
      assert.deepEqual(next.selection, { mode: 'explicit', provider, model })
      assert.deepEqual(next.enabled_candidates, [{ provider, model }])
      assert.equal(
        next.egress_consent,
        false,
        `D9: changing target to ${provider}/${model} revokes consent`,
      )
      assert.equal(isValidDecisionConfig(next), true)
      assert.deepEqual(
        migrateUserDecisionRouterConfig(next),
        next,
        `canonical accepts ${provider}/${model}`,
      )
    }
  })

  it('model ID structural validation matches canonical and rejects unknown providers / malformed IDs', () => {
    const samples = [
      'gemini-decision-2',
      'typesafe/jev-1.16',
      '~typesafe/jev-latest',
      'perplexity/pplx-decider-v1.3:free',
      '',
      ' ',
      ' leading-space',
      'trailing-space ',
      '../escape',
      'vendor//double-slash',
      'model with spaces',
      'model;injection',
      '-starts-with-dash',
      'a'.repeat(161),
    ]
    for (const sample of samples) {
      assert.equal(
        isValidDecisionRouterModelId(sample),
        canonicalIsValidModelId(sample),
        `structural validator parity for ${JSON.stringify(sample)}`,
      )
    }

    const base = config()
    for (const invalidTarget of [
      'bogus/jev-9',
      'openrouter-jev/',
      'openrouter-jev/ leading',
      'openrouter-jev/foo..bar',
      'openrouter-jev/foo//bar',
      'opencode-go-jev/model with spaces',
      `opencode-console-jev/${'a'.repeat(161)}`,
    ]) {
      assert.equal(
        applyDecisionRow(base, 'decision.selection.target', invalidTarget),
        base,
        `rejects malformed target ${JSON.stringify(invalidTarget)}`,
      )
    }
  })

  it('buildDecisionTab preserves arbitrary valid custom Go/Zen model IDs in its cycle', () => {
    const custom = config({
      selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'custom-go-decision-9' },
      enabled_candidates: [{ provider: 'opencode-go-jev', model: 'custom-go-decision-9' }],
    })
    const tab = buildDecisionTab({ config: custom, corrupt: false })
    const row = tab.groups.flatMap((g) => g.rows).find((r) => r.id === 'decision.selection.target')
    assert.equal(row.value, 'opencode-go-jev/custom-go-decision-9')
    assert.equal(row.cycle[0], 'opencode-go-jev/custom-go-decision-9')
    assert.ok(row.cycle.includes('opencode-go-jev/gemini-decision-2'))
  })

  it('consent stages granted/not-granted on remote configs and refuses granting on local-only', () => {
    const localBase = config()
    assert.equal(
      applyDecisionRow(localBase, 'decision.consent', 'granted'),
      localBase,
      'local-only cannot grant egress consent',
    )

    const remoteBase = config({
      selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'gemini-decision-2' },
      enabled_candidates: [{ provider: 'opencode-go-jev', model: 'gemini-decision-2' }],
    })
    const next = applyDecisionRow(remoteBase, 'decision.consent', 'granted')
    assert.equal(next.egress_consent, true)
    assert.equal(next.enabled, false, 'consent alone never enables the router')
    assert.deepEqual(migrateUserDecisionRouterConfig(next), next)
    const off = applyDecisionRow(next, 'decision.consent', 'not granted')
    assert.equal(off.egress_consent, false)
    assert.deepEqual(migrateUserDecisionRouterConfig(off), off)
  })

  it('orderDecisionDraft applies selection and consent BEFORE enabled so single Ctrl+S succeeds', () => {
    const staged = {
      'decision.enabled': 'enabled',
      'decision.consent': 'granted',
      'decision.selection.target': 'opencode-go-jev/gemini-decision-2',
    }
    const ordered = orderDecisionDraft(staged)
    assert.deepEqual(Object.keys(ordered), [
      'decision.selection.target',
      'decision.consent',
      'decision.enabled',
    ])

    let current = config()
    const { applied, failed } = applyDraft(ordered, (id, value) => {
      if (id === 'decision.enabled') {
        const guarded = setDecisionEnabled(current, value === 'enabled')
        if (!guarded.ok) return { ok: false, reason: guarded.reason }
        current = guarded.config
        return { ok: true }
      }
      const next = applyDecisionRow(current, id, value)
      if (next === current) return { ok: false, reason: 'invalid' }
      current = next
      return { ok: true }
    })

    assert.deepEqual(failed, [], 'single save pass succeeds without needing a second Ctrl+S')
    assert.deepEqual(applied, ['decision.selection.target', 'decision.consent', 'decision.enabled'])
    assert.equal(current.enabled, true)
    assert.equal(current.egress_consent, true)
    assert.deepEqual(current.selection, {
      mode: 'explicit',
      provider: 'opencode-go-jev',
      model: 'gemini-decision-2',
    })
    assert.deepEqual(migrateUserDecisionRouterConfig(current), current)
  })

  it('unknown rows are no-ops', () => {
    const base = structuredClone(DEFAULT_DECISION_CONFIG)
    assert.equal(applyDecisionRow(base, 'decision.bogus', 'x'), base)
  })
})

describe('autonomy budget persistence (canonical SQLite ledger, never decision-router.json)', () => {
  it('reads/persists user caps in decision-budget.sqlite without ever injecting budget into decision-router.json', () => {
    const home = mkdtempSync(join(tmpdir(), 'pantheon-budget-tui-'))
    try {
      const env = {
        HOME: home,
        XDG_CONFIG_HOME: join(home, 'config'),
        XDG_STATE_HOME: join(home, 'state'),
      }
      const routerConfig = config({
        enabled: true,
        selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'gemini-decision-2' },
        egress_consent: true,
        enabled_candidates: [{ provider: 'opencode-go-jev', model: 'gemini-decision-2' }],
      })
      writeDecisionRouterConfig(routerConfig, env)
      const routerPath = join(home, 'config', 'pantheon', 'decision-router.json')
      const routerBefore = readFileSync(routerPath, 'utf8')

      // Missing SQLite ledger: read falls back cleanly, write fails safely without touching decision-router.json
      assert.deepEqual(readDecisionBudgets(env), DEFAULT_DECISION_BUDGETS)
      const missingWrite = writeDecisionBudgets({ monthlyUsd: 20, perDecisionUsd: 0.25 }, env)
      assert.equal(missingWrite.ok, false)
      assert.match(missingWrite.reason, /budget ledger not initialized/)
      assert.equal(
        readFileSync(routerPath, 'utf8'),
        routerBefore,
        'failed budget write must never touch decision-router.json',
      )

      // Initialize canonical SQLite budget ledger and verify TUI read/write round-trip
      const dbPath = decisionBudgetDbPath(env)
      const ledger = openLocalDecisionBudgetLedger({ dbPath })
      try {
        ledger.configureUserCaps({ monthlyCapMicros: 10_000_000, perDecisionCapMicros: 50_000 })
      } finally {
        ledger.close()
      }

      assert.deepEqual(readDecisionBudgets(env), { monthlyUsd: 10, perDecisionUsd: 0.05 })
      const okWrite = writeDecisionBudgets({ monthlyUsd: 50, perDecisionUsd: 0.5 }, env)
      assert.deepEqual(okWrite, { ok: true })
      assert.deepEqual(readDecisionBudgets(env), { monthlyUsd: 50, perDecisionUsd: 0.5 })

      // Canonical runtime budget reader sees exact written micros
      const facts = readDecisionCapFacts(dbPath)
      assert.deepEqual(facts?.user, {
        monthlyCapMicros: 50_000_000,
        perDecisionCapMicros: 500_000,
      })

      // decision-router.json remains exact 6-key valid config with NO `budget` key
      const routerAfter = readFileSync(routerPath, 'utf8')
      assert.equal(routerAfter, routerBefore)
      const parsedRouter = JSON.parse(routerAfter)
      assert.equal(Object.hasOwn(parsedRouter, 'budget'), false)
      assert.deepEqual(Object.keys(parsedRouter).sort(), [...DECISION_CONFIG_KEYS])
      assert.equal(readDecisionRouterConfig(env).corrupt, false)
      assert.deepEqual(migrateUserDecisionRouterConfig(parsedRouter), parsedRouter)

      // Read-only SQLite ledger fails safely without touching decision-router.json
      chmodSync(dbPath, 0o400)
      try {
        const readonlyWrite = writeDecisionBudgets({ monthlyUsd: 100, perDecisionUsd: 1 }, env)
        assert.equal(readonlyWrite.ok, false)
        assert.match(readonlyWrite.reason, /budget ledger write failed/)
        assert.equal(readFileSync(routerPath, 'utf8'), routerBefore)
      } finally {
        chmodSync(dbPath, 0o600)
      }
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('pantheon-settings.tsx no longer mutates doc.budget in decision-router.json', () => {
    const settingsSrc = readFileSync(
      new URL('../src/plugins/tui/src/pantheon-settings.tsx', import.meta.url),
      'utf8',
    )
    assert.doesNotMatch(settingsSrc, /doc\.budget\s*=/)
    assert.doesNotMatch(settingsSrc, /function writeDecisionBudget\b/)
    assert.match(settingsSrc, /orderDecisionDraft\(draft\(\)\)/)
  })
})

describe('credential status surface', () => {
  it('drift pins the env var names against the installer/runtime sources', () => {
    const installer = readFileSync(
      new URL('../scripts/decision-router.mjs', import.meta.url),
      'utf8',
    )
    assert.ok(installer.includes('OPENROUTER_API_KEY'), 'OPENROUTER_API_KEY drifted')
    assert.equal(DECISION_PROVIDER_CREDENTIALS['openrouter-jev'].env, 'OPENROUTER_API_KEY')
  })

  it('console-jev and opencode-go-jev ride the login (no env) — never invent a key var', () => {
    assert.equal(DECISION_PROVIDER_CREDENTIALS['opencode-console-jev'].env, undefined)
    assert.match(DECISION_PROVIDER_CREDENTIALS['opencode-console-jev'].note, /OpenCode login/)
    assert.equal(DECISION_PROVIDER_CREDENTIALS['opencode-go-jev'].env, undefined)
    assert.match(DECISION_PROVIDER_CREDENTIALS['opencode-go-jev'].note, /OpenCode Go login/)
  })

  it('schema v3 per-type routes render, edit, clear, and revoke consent (D9)', () => {
    const consented = config({
      enabled: true,
      selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'gemini-decision-2' },
      enabled_candidates: [{ provider: 'opencode-go-jev', model: 'gemini-decision-2' }],
      egress_consent: true,
      routes: {},
    })
    const tab = buildDecisionTab({ config: consented, corrupt: false })
    const rows = tab.groups.flatMap((g) => g.rows)
    for (const type of DECISION_TYPES) {
      const r = rows.find((row) => row.id === `decision.route.${type}`)
      assert.ok(r !== undefined, `route row present for ${type}`)
      assert.equal(r.value, DECISION_ROUTE_NONE)
      assert.ok(Array.isArray(r.cycle) && r.cycle.includes('opencode-go-jev/gemini-decision-2'))
    }

    const withRoute = applyDecisionRow(
      consented,
      'decision.route.J1',
      'openrouter-jev/google/gemini-decision-2',
    )
    assert.deepEqual(withRoute.routes.J1, {
      mode: 'explicit',
      provider: 'openrouter-jev',
      model: 'google/gemini-decision-2',
    })
    assert.equal(withRoute.egress_consent, false, 'D9: setting a route revokes consent')
    assert.equal(isValidDecisionConfig(withRoute), true)
    assert.deepEqual(migrateUserDecisionRouterConfig(withRoute), withRoute)

    const cleared = applyDecisionRow(
      { ...withRoute, egress_consent: true },
      'decision.route.J1',
      DECISION_ROUTE_NONE,
    )
    assert.equal(Object.hasOwn(cleared.routes, 'J1'), false)
    assert.equal(cleared.egress_consent, false, 'D9: clearing a route revokes consent')

    const ordered = orderDecisionDraft({
      'decision.enabled': 'enabled',
      'decision.consent': 'granted',
      'decision.route.J1': 'opencode-go-jev/gemini-decision-2',
    })
    assert.deepEqual(Object.keys(ordered), [
      'decision.route.J1',
      'decision.consent',
      'decision.enabled',
    ])
  })

  it('the tab renders SET/MISSING from the injected env, never values', () => {
    const tab = buildDecisionTab(
      { config: structuredClone(DEFAULT_DECISION_CONFIG), corrupt: false },
      {
        OPENROUTER_API_KEY: 'sk-secret-should-never-appear',
      },
    )
    const rows = tab.groups.flatMap((g) => g.rows)
    const openrouter = rows.find((row) => row.id === 'decision.key.openrouter-jev')
    assert.equal(openrouter.value, 'env')
    assert.equal(
      credentialStatus('opencode-go-jev', {}, new Set(), new Set()),
      'missing',
      'honest MISSING when auth store has no matching login',
    )
    assert.equal(
      credentialStatus('opencode-go-jev', {}, new Set(['opencode']), new Set()),
      'auth store',
    )
    const whole = JSON.stringify(tab)
    assert.doesNotMatch(whole, /sk-secret-should-never-appear/, 'key values NEVER enter the window')
  })
})
