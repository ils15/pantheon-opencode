/**
 * decision-router-state.ts — the Decision Model section of the settings window.
 *
 * TUI-local replica of the user-level decision-router config
 * (scripts/install/decision-router-config.mjs — the bundle must stay
 * self-contained); tests/tui-decision-router-state.test.mjs pins the schema
 * version, the exact key set and the provider matrix against that source.
 *
 * The runtime re-reads this file on EVERY gated call (jev-decision-tool.ts),
 * so a write here applies live — no restart. The strict exact-key schema is
 * load-bearing: any unknown key fail-closes the runtime to disabled/local,
 * so the writer validates before persisting.
 *
 * Egress consent is CLI-owned: the window never writes `egress_consent`, and
 * refuses to enable the router while remote candidates exist without it.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { SettingsRow, SettingsTab } from './pantheon-settings-state.ts'

export const DECISION_ENABLED_CYCLE: readonly string[] = Object.freeze(['enabled', 'disabled'])

export const DECISION_CONFIG_SCHEMA_VERSION = 3

/** Allowed decision-type keys for per-route model overrides (drift-pinned against canonical config). */
export const DECISION_TYPES: readonly string[] = Object.freeze([
  'J1',
  'J2',
  'J3',
  'J4',
  'classification',
  'routing',
  'ranking',
  'verify',
  'review',
  'escalation',
])

/** Exact top-level key set — anything else fail-closes the runtime. */
export const DECISION_CONFIG_KEYS: readonly string[] = Object.freeze([
  'egress_consent',
  'enabled',
  'enabled_candidates',
  'routes',
  'schema_version',
  'selection',
])

export type DecisionSelectionMode = 'local' | 'auto' | 'explicit'

export interface DecisionSelection {
  mode: DecisionSelectionMode
  provider?: string
  model?: string
}

export interface DecisionCandidate {
  provider: string
  model: string
}

export interface DecisionRouterConfig {
  schema_version: number
  enabled: boolean
  selection: DecisionSelection
  egress_consent: boolean
  enabled_candidates: readonly DecisionCandidate[]
  routes: Readonly<Record<string, DecisionSelection>>
}

export const DEFAULT_DECISION_CONFIG: DecisionRouterConfig = Object.freeze({
  schema_version: DECISION_CONFIG_SCHEMA_VERSION,
  enabled: false,
  selection: Object.freeze({ mode: 'local' as const }),
  egress_consent: false,
  enabled_candidates: Object.freeze([]),
  routes: Object.freeze({}),
})

/** The runtime's provider→model matrix (drift-pinned against the installer source). */
export const DECISION_KNOWN_PROVIDERS: readonly string[] = Object.freeze([
  'openrouter-jev',
  'opencode-go-jev',
  'opencode-console-jev',
])

export const DECISION_CONSENT_CYCLE: readonly string[] = Object.freeze(['not granted', 'granted'])
/** provider → default model, straight from the runtime matrix (drift-pinned in tests). */
export const DECISION_KNOWN_MODELS: Readonly<Record<string, string>> = Object.freeze({
  'openrouter-jev': 'typesafe/jev-1.16',
  'opencode-go-jev': 'jev-1.16',
  'opencode-console-jev': 'jev-1.13-free',
})

/** provider → full allowed model list, straight from the runtime matrix (drift-pinned in tests). */
export const DECISION_KNOWN_MODEL_LISTS: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    'openrouter-jev': Object.freeze([
      'typesafe/jev-1.16',
      'typesafe/jev-1.14',
      'typesafe/jev-1.13',
      '~typesafe/jev-latest',
      'google/gemini-decision-2',
      'liquid/d1.3-ultra',
      'liquid/d1.3',
      'perplexity/pplx-decider-v1.3:free',
      'openai/gpt-6-luna-decisions',
    ]),
    'opencode-go-jev': Object.freeze([
      'jev-1.16',
      'jev-1.14',
      'gemini-decision-1',
      'gpt-6-luna-decision',
    ]),
    'opencode-console-jev': Object.freeze([
      'jev-1.13-free',
      'jev-1.16',
      'jev-1.14',
      'jev-1.13',
      'gemini-decision-2',
      'gemini-decision-1',
      'gpt-6-luna-decision',
    ]),
  })

/**
 * Credential surface per provider: the ENV VAR the host provider entry reads
 * (`{env:VAR}` indirection — the window NEVER holds key values) plus the setup
 * note. Drift-pinned against the installer/runtime sources in tests.
 */
export const DECISION_PROVIDER_CREDENTIALS: Readonly<
  Record<string, { env?: string; note: string; notePt?: string }>
> = Object.freeze({
  'openrouter-jev': {
    env: 'OPENROUTER_API_KEY',
    note: 'export OPENROUTER_API_KEY=… then restart',
    notePt: 'export OPENROUTER_API_KEY=… e depois reinicie',
  },
  'opencode-go-jev': {
    note: 'rides your OpenCode Go login — no separate key',
    notePt: 'utiliza login do OpenCode Go — sem chave separada',
  },
  'opencode-console-jev': {
    note: 'rides your OpenCode login — no separate key',
    notePt: 'utiliza login do OpenCode — sem chave separada',
  },
})

export const DECISION_TARGET_CYCLE: readonly string[] = Object.freeze([
  'openrouter-jev/typesafe/jev-1.16',
  'openrouter-jev/typesafe/jev-1.14',
  'openrouter-jev/typesafe/jev-1.13',
  'openrouter-jev/~typesafe/jev-latest',
  'openrouter-jev/google/gemini-decision-2',
  'openrouter-jev/liquid/d1.3-ultra',
  'openrouter-jev/liquid/d1.3',
  'openrouter-jev/perplexity/pplx-decider-v1.3:free',
  'openrouter-jev/openai/gpt-6-luna-decisions',
  'opencode-go-jev/jev-1.16',
  'opencode-go-jev/jev-1.14',
  'opencode-go-jev/gemini-decision-1',
  'opencode-go-jev/gpt-6-luna-decision',
  'opencode-console-jev/jev-1.13-free',
  'opencode-console-jev/jev-1.16',
  'opencode-console-jev/jev-1.14',
  'opencode-console-jev/jev-1.13',
  'opencode-console-jev/gemini-decision-2',
  'opencode-console-jev/gemini-decision-1',
  'opencode-console-jev/gpt-6-luna-decision',
])

export function decisionRouterConfigPath(env: Record<string, string | undefined> = process.env) {
  const xdg = env.XDG_CONFIG_HOME
  const home = env.HOME ?? ''
  const root = xdg ?? join(home, '.config')
  return join(root, 'pantheon', 'decision-router.json')
}

export interface DecisionConfigRead {
  config: DecisionRouterConfig
  /** The file exists but is neither a valid v3 nor v2 config — the runtime fail-closes. */
  corrupt: boolean
}

/** Fail-open read: a missing file is the default; an invalid one is reported, not guessed. */
export function readDecisionRouterConfig(
  env: Record<string, string | undefined> = process.env,
): DecisionConfigRead {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(decisionRouterConfigPath(env), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { config: cloneDefault(), corrupt: false }
    }
    return { config: cloneDefault(), corrupt: true }
  }
  if (isValidDecisionConfig(raw)) return { config: raw, corrupt: false }
  const migrated = migrateV2DecisionConfig(raw)
  if (migrated !== null) return { config: migrated, corrupt: false }
  return { config: cloneDefault(), corrupt: true }
}

/**
 * In-memory v2 → v3 upgrade mirroring the runtime's: the file on disk is
 * rewritten only by the next explicit edit. Returns null for anything that is
 * not a valid v2 config.
 */
function migrateV2DecisionConfig(raw: unknown): DecisionRouterConfig | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  if (record.schema_version !== 2 || Object.hasOwn(record, 'routes')) return null
  const upgraded: unknown = {
    ...record,
    schema_version: DECISION_CONFIG_SCHEMA_VERSION,
    routes: {},
  }
  if (!isValidDecisionConfig(upgraded)) return null
  return upgraded.selection.mode === 'local' ? { ...upgraded, egress_consent: false } : upgraded
}

function cloneDefault(): DecisionRouterConfig {
  return {
    schema_version: DEFAULT_DECISION_CONFIG.schema_version,
    enabled: DEFAULT_DECISION_CONFIG.enabled,
    selection: { ...DEFAULT_DECISION_CONFIG.selection },
    egress_consent: DEFAULT_DECISION_CONFIG.egress_consent,
    enabled_candidates: [...DEFAULT_DECISION_CONFIG.enabled_candidates],
    routes: {},
  }
}

/** The exact-key, exact-shape validation the runtime applies (fail-closed otherwise). */
export function isValidDecisionConfig(value: unknown): value is DecisionRouterConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  if (keys.length !== DECISION_CONFIG_KEYS.length) return false
  for (const key of DECISION_CONFIG_KEYS) {
    if (!keys.includes(key)) return false
  }
  if (record.schema_version !== DECISION_CONFIG_SCHEMA_VERSION) return false
  if (typeof record.enabled !== 'boolean') return false
  if (typeof record.egress_consent !== 'boolean') return false
  if (!isValidSelection(record.selection)) return false
  if (!Array.isArray(record.enabled_candidates)) return false
  for (const candidate of record.enabled_candidates) {
    if (typeof candidate !== 'object' || candidate === null) return false
    const entry = candidate as Record<string, unknown>
    if (typeof entry.provider !== 'string' || typeof entry.model !== 'string') return false
    if (Object.keys(entry).length !== 2) return false
  }
  if (typeof record.routes !== 'object' || record.routes === null || Array.isArray(record.routes)) {
    return false
  }
  for (const [decisionType, routeSelection] of Object.entries(
    record.routes as Record<string, unknown>,
  )) {
    if (!DECISION_TYPES.includes(decisionType)) return false
    if (!isValidSelection(routeSelection)) return false
  }
  return true
}

function isValidSelection(value: unknown): value is DecisionSelection {
  if (typeof value !== 'object' || value === null) return false
  const selection = value as Record<string, unknown>
  if (selection.mode !== 'local' && selection.mode !== 'auto' && selection.mode !== 'explicit') {
    return false
  }
  const keys = Object.keys(selection).sort()
  for (const key of keys) {
    if (key !== 'mode' && key !== 'provider' && key !== 'model') return false
  }
  if (selection.provider !== undefined && typeof selection.provider !== 'string') return false
  if (selection.model !== undefined && typeof selection.model !== 'string') return false
  return true
}

/** Stable serializer: exact keys in sorted order, 2-space, trailing newline. */
export function serializeDecisionConfig(config: DecisionRouterConfig): string {
  const routes: Record<string, DecisionSelection> = {}
  for (const key of Object.keys(config.routes).sort()) {
    const entry = config.routes[key]
    if (!entry) continue
    routes[key] = {
      mode: entry.mode,
      ...(entry.model !== undefined ? { model: entry.model } : {}),
      ...(entry.provider !== undefined ? { provider: entry.provider } : {}),
    }
  }
  const ordered = {
    egress_consent: config.egress_consent,
    enabled: config.enabled,
    enabled_candidates: config.enabled_candidates.map((candidate) => ({
      model: candidate.model,
      provider: candidate.provider,
    })),
    routes,
    schema_version: config.schema_version,
    selection: {
      mode: config.selection.mode,
      ...(config.selection.model !== undefined ? { model: config.selection.model } : {}),
      ...(config.selection.provider !== undefined ? { provider: config.selection.provider } : {}),
    },
  }
  return `${JSON.stringify(ordered, null, 2)}\n`
}

/**
 * Enable/disable the router in a config copy. The guard mirrors the runtime's
 * fail-close: with remote candidates and no egress consent, an enabled flag
 * would be a lie — enabling requires consent, or a local-only selection.
 * Never touches `egress_consent` (CLI-owned).
 */
export function setDecisionEnabled(
  config: DecisionRouterConfig,
  enabled: boolean,
): { ok: true; config: DecisionRouterConfig } | { ok: false; reason: string } {
  if (enabled) {
    const localOnly = config.selection.mode === 'local' || config.enabled_candidates.length === 0
    if (!localOnly && !config.egress_consent) {
      return {
        ok: false,
        reason:
          'remote candidates need egress consent — toggle Egress consent in this tab, then enable',
      }
    }
  }
  return { ok: true, config: { ...config, enabled } }
}

/** Atomic-ish write mirroring the canonical writer's privacy posture (0600). */
export function writeDecisionRouterConfig(
  config: DecisionRouterConfig,
  env: Record<string, string | undefined> = process.env,
): void {
  if (!isValidDecisionConfig(config)) {
    throw new TypeError('Refusing to persist an invalid decision-router configuration')
  }
  const path = decisionRouterConfigPath(env)
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temp = `${path}.tui.tmp`
  writeFileSync(temp, serializeDecisionConfig(config), { mode: 0o600 })
  renameSync(temp, path)
  chmodSync(path, 0o600)
}

export const DECISION_SELECTION_CYCLE: readonly string[] = Object.freeze([
  'local',
  'auto',
  'explicit',
])

/** Stage a selection/consent row into a config copy; unknown rows are no-ops. */
export function applyDecisionRow(
  config: DecisionRouterConfig,
  id: string,
  value: string,
): DecisionRouterConfig {
  const next: DecisionRouterConfig = {
    ...config,
    selection: { ...config.selection },
    enabled_candidates: [...config.enabled_candidates],
  }
  switch (id) {
    case 'decision.selection.mode': {
      const mode = value as DecisionSelectionMode
      if (mode !== 'local' && mode !== 'auto' && mode !== 'explicit') return config
      next.selection.mode = mode
      if (mode === 'local') next.enabled_candidates = []
      return next
    }
    case 'decision.selection.target': {
      const separator = value.indexOf('/')
      if (separator <= 0) return config
      const provider = value.slice(0, separator)
      const model = value.slice(separator + 1)
      if (!DECISION_KNOWN_PROVIDERS.includes(provider)) return config
      if (!(DECISION_KNOWN_MODEL_LISTS[provider] ?? []).includes(model)) return config
      next.selection = { mode: 'explicit', provider, model }
      next.enabled_candidates = [{ provider, model }]
      return next
    }
    case 'decision.consent': {
      next.egress_consent = value === 'granted'
      return next
    }
    default:
      return config
  }
}

/** The host's provider auth store (`opencode auth login` writes here). */
export function decisionAuthStorePath(env: Record<string, string | undefined> = process.env) {
  const xdgData = env.XDG_DATA_HOME
  const home = env.HOME ?? ''
  const root = xdgData ?? join(home, '.local', 'share')
  return join(root, 'opencode', 'auth.json')
}

/** Provider ids as they appear in the host auth store / config providers. */
const PROVIDER_AUTH_NAMES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'openrouter-jev': Object.freeze(['openrouter']),
  'opencode-go-jev': Object.freeze([]),
  'opencode-console-jev': Object.freeze([]),
})

export type CredentialForm = 'env' | 'auth store' | 'config' | 'missing'

/**
 * TWO recognition forms (field feedback beta.6: keys registered via
 * `opencode auth login` showed MISSING because only env vars were checked):
 * env var set → 'env'; provider present in the host auth store → 'auth
 * store'; provider entry in opencode.json providers → 'config'. Values are
 * NEVER read — existence only.
 */
export function credentialStatus(
  provider: string,
  env: Record<string, string | undefined>,
  authProviders: ReadonlySet<string>,
  configProviders: ReadonlySet<string>,
): CredentialForm {
  const credential = DECISION_PROVIDER_CREDENTIALS[provider]
  if (credential?.env !== undefined && env[credential.env]) return 'env'
  for (const name of PROVIDER_AUTH_NAMES[provider] ?? []) {
    if (authProviders.has(name)) return 'auth store'
  }
  for (const name of PROVIDER_AUTH_NAMES[provider] ?? []) {
    if (configProviders.has(name)) return 'config'
  }
  if (provider === 'opencode-console-jev' || provider === 'opencode-go-jev') return 'auth store'
  return 'missing'
}

export function buildDecisionTab(
  read: DecisionConfigRead,
  env: Record<string, string | undefined> = process.env,
  authProviders: ReadonlySet<string> = new Set(),
  configProviders: ReadonlySet<string> = new Set(),
  languagePref?: string | undefined,
): SettingsTab {
  const isPt = languagePref === 'pt-BR'
  const { config, corrupt } = read
  const rows: SettingsRow[] = [
    {
      id: 'decision.enabled',
      name: isPt ? 'Assistente Jev' : 'Jev Assistant',
      value: config.enabled ? 'enabled' : 'disabled',
      // Corrupt config → read-only; the notice (glue) carries the remedy.
      ...(corrupt ? {} : { cycle: DECISION_ENABLED_CYCLE }),
      note: corrupt
        ? isPt
          ? 'config inválida — runtime fail-closes; repare via `decision-router setup-model`'
          : 'config unreadable/invalid — runtime fail-closes; repair via `decision-router setup-model`'
        : isPt
          ? 'aplica em tempo real — arbitragem de decisões relida a cada chamada'
          : 'applies live — the runtime re-reads this on every gated call',
    },
    {
      id: 'decision.selection.mode',
      name: isPt ? 'Modo de Operação' : 'Operation Mode',
      value: config.selection.mode,
      ...(corrupt ? {} : { cycle: DECISION_SELECTION_CYCLE }),
      note: isPt
        ? 'local = no seu PC (grátis); auto/explícito = modelo nuvem (OpenRouter)'
        : 'local routes on-device; auto/explicit pick a remote decision model',
    },
  ]

  // Model selection row: always visible so the user can choose the decision model
  const explicitTarget = config.selection.provider
    ? `${config.selection.provider}/${config.selection.model ?? ''}`
    : (DECISION_TARGET_CYCLE[0] ?? 'openrouter-jev/typesafe/jev-1.13')
  rows.push({
    id: 'decision.selection.target',
    name: isPt ? 'Modelo de Decisão' : 'Decision Model',
    value:
      config.selection.mode === 'local'
        ? config.selection.provider
          ? `${config.selection.provider}/${config.selection.model ?? ''}`
          : 'local (on-device)'
        : explicitTarget,
    ...(corrupt ? {} : { cycle: DECISION_TARGET_CYCLE }),
    note: isPt
      ? config.selection.mode === 'local'
        ? 'ciclar seleciona modelo remoto e ativa modo explícito'
        : 'provedor/modelo ativo — define candidato para arbitragem'
      : config.selection.mode === 'local'
        ? 'cycle to select a remote model and activate explicit mode'
        : 'provider/model — sets the candidate list',
  })

  if ((config.enabled_candidates?.length ?? 0) > 0) {
    rows.push({
      id: 'decision.candidates',
      name: isPt ? 'Candidatos ativos' : 'Candidates',
      value: String(config.enabled_candidates.length),
      note: config.egress_consent
        ? config.enabled_candidates
            .map((candidate) => `${candidate.provider}/${candidate.model}`)
            .join(', ')
        : isPt
          ? 'egress consent NÃO concedido — rotas remotas bloqueadas'
          : 'egress consent NOT granted — remote routes fail closed',
    })
  }

  rows.push({
    id: 'decision.consent',
    name: isPt ? 'Acesso à Nuvem' : 'Cloud API Access',
    value: config.egress_consent ? 'granted' : 'not granted',
    ...(corrupt ? {} : { cycle: DECISION_CONSENT_CYCLE }),
    note: isPt
      ? config.egress_consent
        ? 'granted = rotas remotas podem consultar gateway de API (com teto de custo)'
        : 'not granted = chamadas remotas bloqueadas; requer granted para nuvem'
      : config.egress_consent
        ? 'granted = remote decision routes may call their gateway (budget-capped)'
        : 'not granted = remote routes fail closed; grant to allow cloud calls',
  })

  return {
    id: 'decision',
    title: isPt ? 'Decisão' : 'Decision',
    groups: [
      { title: isPt ? 'Assistente de Decisão (Jev)' : 'Decision Assistant (Jev)', rows },
      {
        title: isPt
          ? 'Credenciais (status apenas — valores nunca gravados na janela)'
          : 'Credentials (status only — values never enter the window)',
        rows: DECISION_KNOWN_PROVIDERS.map((provider) => {
          const status = credentialStatus(provider, env, authProviders, configProviders)
          const credential = DECISION_PROVIDER_CREDENTIALS[provider] ?? { note: '' }
          return {
            id: `decision.key.${provider}`,
            name: provider,
            value: status === 'missing' ? 'MISSING' : status,
            note: isPt ? (credential.notePt ?? credential.note) : credential.note,
          }
        }),
      },
    ],
  }
}
