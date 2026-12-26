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
import { DatabaseSync } from 'node:sqlite'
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
  applyDecisionChoice,
  buildDecisionTab,
  credentialStatus,
  DECISION_CONFIG_KEYS,
  DECISION_CONFIG_SCHEMA_VERSION,
  DECISION_KNOWN_MODEL_LISTS,
  DECISION_KNOWN_PROVIDERS,
  DECISION_PROVIDER_CREDENTIALS,
  DECISION_TARGET_CYCLE,
  DEFAULT_DECISION_CONFIG,
  decisionChoice,
  decisionChoiceLabel,
  isValidDecisionConfig,
  isValidDecisionRouterModelId,
  readAuthProviders,
  readDecisionRouterConfig,
  serializeDecisionConfig,
  writeDecisionRouterConfig,
} from '../src/plugins/tui/src/decision-router-state.ts'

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
      routes: {},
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

const REMOTE = { provider: 'opencode-go-jev', model: 'gemini-decision-2' }
const ON = 'opencode-go-jev/gemini-decision-2'

describe('the one choice: off, or the model that answers', () => {
  it('choosing a model turns it on, with consent for that model only', () => {
    const on = applyDecisionChoice(config(), ON)
    assert.deepEqual(on, {
      ...config(),
      enabled: true,
      egress_consent: true,
      selection: { mode: 'explicit', ...REMOTE },
      enabled_candidates: [REMOTE],
    })
    assert.deepEqual(migrateUserDecisionRouterConfig(on), on, 'the runtime reads the same')
    assert.equal(decisionChoice(on), ON)
  })

  it('off takes the consent back', () => {
    const off = applyDecisionChoice(applyDecisionChoice(config(), ON), 'off')
    assert.equal(off.enabled, false)
    assert.equal(off.egress_consent, false)
    assert.equal(decisionChoice(off), 'off')
    assert.deepEqual(migrateUserDecisionRouterConfig(off), off)
  })

  it('reads as off whenever nothing may be sent, and as auto when the CLI set it', () => {
    const on = applyDecisionChoice(config(), ON)
    assert.equal(decisionChoice({ ...on, enabled: false }), 'off')
    assert.equal(decisionChoice({ ...on, egress_consent: false }), 'off')
    assert.equal(decisionChoice({ ...on, selection: { mode: 'local' } }), 'off')
    assert.equal(decisionChoice({ ...on, selection: { mode: 'auto' } }), 'auto')
  })

  it('refuses unknown services and malformed models', () => {
    for (const invalid of [
      'bogus/jev-9',
      'auto',
      'openrouter-jev/',
      'openrouter-jev/ leading',
      'openrouter-jev/foo..bar',
      'openrouter-jev/foo//bar',
      `opencode-console-jev/${'a'.repeat(161)}`,
    ]) {
      assert.equal(applyDecisionChoice(config(), invalid), null, JSON.stringify(invalid))
    }
  })
})

describe('disk I/O', () => {
  it('writes 0600, atomic, and reads back identical', () => {
    const home = mkdtempSync(join(tmpdir(), 'pantheon-decision-'))
    try {
      const env = { XDG_CONFIG_HOME: join(home, 'config') }
      const enabled = applyDecisionChoice(config(), ON)
      writeDecisionRouterConfig(enabled, env)
      const path = join(home, 'config', 'pantheon', 'decision-router.json')
      const mode = statSync(path).mode & 0o777
      assert.equal(mode, 0o600, 'the canonical writer persists 0600')
      const read = readDecisionRouterConfig(env)
      assert.equal(read.corrupt, false)
      assert.equal(read.config.enabled, true)
      assert.deepEqual(read.config, enabled)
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
      writeDecisionRouterConfig(applyDecisionChoice(read.config, 'off'), env)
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
  const row = (tab) => tab.groups.flatMap((g) => g.rows).find((r) => r.id === 'decision.model')

  it('shows the service and the model instead of the id', () => {
    assert.equal(
      decisionChoiceLabel('opencode-go-jev/gemini-decision-2'),
      'OpenCode Go · gemini-decision-2',
    )
    assert.equal(
      decisionChoiceLabel('openrouter-jev/typesafe/jev-1.16'),
      'OpenRouter · typesafe/jev-1.16',
    )
    for (const other of ['off', 'auto', 'opencode-go/deepseek-v4.1-flash']) {
      assert.equal(decisionChoiceLabel(other), other)
    }
    const names = buildDecisionTab({ config: config(), corrupt: false })
      .groups.flatMap((g) => g.rows)
      .filter((r) => r.id.startsWith('decision.key.'))
      .map((r) => r.name)
    assert.deepEqual(names, ['OpenRouter', 'OpenCode Go', 'OpenCode'])
  })

  it('has one row to change, and it says who receives the question', () => {
    const on = applyDecisionChoice(config(), ON)
    const tab = buildDecisionTab({ config: on, corrupt: false })
    const writable = tab.groups.flatMap((g) => g.rows).filter((r) => r.cycle !== undefined)
    assert.deepEqual(
      writable.map((r) => r.id),
      ['decision.model'],
    )
    assert.equal(row(tab).value, ON)
    assert.match(row(tab).note, /sends the question, or the changed lines, to OpenCode Go/)
    assert.deepEqual(row(tab).cycle, ['off', ...DECISION_TARGET_CYCLE])

    const off = buildDecisionTab(
      { config: config(), corrupt: false },
      {},
      new Set(),
      new Set(),
      'pt-BR',
    )
    assert.equal(row(off).value, 'off')
    assert.match(row(off).note, /limite de gasto/)
  })

  it('keeps a model chosen elsewhere in the cycle', () => {
    const custom = applyDecisionChoice(config(), 'opencode-go-jev/custom-go-decision-9')
    const tab = buildDecisionTab({ config: custom, corrupt: false })
    assert.equal(row(tab).cycle[1], 'opencode-go-jev/custom-go-decision-9')
  })

  it('an unreadable file reads as off, and picking a model writes a new one', () => {
    const tab = buildDecisionTab({ config: DEFAULT_DECISION_CONFIG, corrupt: true })
    assert.equal(row(tab).value, 'off')
    assert.ok(row(tab).cycle.length > 1)
    assert.match(row(tab).note, /pick a model/)
  })

  it('model ID validation matches the canonical one', () => {
    for (const sample of [
      'gemini-decision-2',
      '~typesafe/jev-latest',
      'perplexity/pplx-decider-v1.3:free',
      '',
      ' leading-space',
      'trailing-space ',
      '../escape',
      'vendor//double-slash',
      'model with spaces',
      'model;injection',
      '-starts-with-dash',
      'a'.repeat(161),
    ]) {
      assert.equal(isValidDecisionRouterModelId(sample), canonicalIsValidModelId(sample), sample)
    }
  })

  it('per-type models from an older file are read and dropped', () => {
    const home = mkdtempSync(join(tmpdir(), 'pantheon-decision-routes-'))
    try {
      const env = { XDG_CONFIG_HOME: join(home, 'config') }
      const old = {
        ...applyDecisionChoice(config(), ON),
        routes: { J1: { mode: 'auto' } },
      }
      mkdirSync(join(home, 'config', 'pantheon'), { recursive: true })
      writeFileSync(join(home, 'config', 'pantheon', 'decision-router.json'), JSON.stringify(old))
      const read = readDecisionRouterConfig(env)
      assert.equal(read.corrupt, false)
      assert.deepEqual(read.config, migrateUserDecisionRouterConfig(old))
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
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
      assert.match(missingWrite.reason, /after the first question/)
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

  it('a login kept by OpenCode 2.x counts, by its name only', () => {
    const data = mkdtempSync(join(tmpdir(), 'pantheon-logins-'))
    try {
      const env = { XDG_DATA_HOME: data }
      assert.deepEqual([...readAuthProviders(env)], [])
      mkdirSync(join(data, 'opencode'))
      const db = new DatabaseSync(join(data, 'opencode', 'opencode.db'))
      db.exec('CREATE TABLE credential (id TEXT, integration_id TEXT, value TEXT, active INTEGER)')
      const add = db.prepare('INSERT INTO credential VALUES (?, ?, ?, ?)')
      add.run('1', 'opencode-go', 'sk-secret', 1)
      add.run('2', 'openrouter', 'sk-old', 0)
      db.close()
      assert.deepEqual([...readAuthProviders(env)], ['opencode-go'])
      writeFileSync(join(data, 'opencode', 'auth.json'), '{"openrouter":{"key":"sk-x"}}')
      assert.deepEqual([...readAuthProviders(env)].sort(), ['opencode-go', 'openrouter'])
    } finally {
      rmSync(data, { recursive: true, force: true })
    }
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
