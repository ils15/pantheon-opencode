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
 * One row decides everything: off, or the model that answers. Picking a model
 * and saving is the user's consent to send the question, and the changed lines it
 * is about, there. The row says where they go. Turning it off takes the consent back.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite'
import type { SettingsRow, SettingsTab } from './pantheon-settings-state.ts'

export const DECISION_CONFIG_SCHEMA_VERSION = 3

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
  /** Always empty: per-type models were removed; the key stays for schema v3. */
  routes: Readonly<Record<string, never>>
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

/** provider → default model, straight from the runtime matrix (drift-pinned in tests). */
export const DECISION_KNOWN_MODELS: Readonly<Record<string, string>> = Object.freeze({
  'openrouter-jev': 'typesafe/jev-1.16',
  'opencode-go-jev': 'gemini-decision-2',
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
      'gemini-decision-2',
      'gemini-decision-1',
      'jev-1.16',
      'jev-1.14',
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
  'opencode-go-jev/gemini-decision-2',
  'opencode-go-jev/gemini-decision-1',
  'opencode-go-jev/jev-1.16',
  'opencode-go-jev/jev-1.14',
  'opencode-go-jev/gpt-6-luna-decision',
  'opencode-console-jev/jev-1.13-free',
  'opencode-console-jev/jev-1.16',
  'opencode-console-jev/jev-1.14',
  'opencode-console-jev/jev-1.13',
  'opencode-console-jev/gemini-decision-2',
  'opencode-console-jev/gemini-decision-1',
  'opencode-console-jev/gpt-6-luna-decision',
])

/** The value that turns the assistant off. */
export const DECISION_OFF = 'off'

const LEGACY_V1_CONFIG_KEYS: readonly string[] = Object.freeze([
  'egress_consent',
  'enabled_candidates',
  'schema_version',
  'selection',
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
  if (isValidDecisionConfig(raw)) {
    // Per-type models from older files are accepted and dropped, as the runtime does.
    const egress_consent = raw.selection.mode === 'local' ? false : raw.egress_consent
    return { config: { ...raw, egress_consent, routes: {} }, corrupt: false }
  }
  const migratedV2 = migrateV2DecisionConfig(raw)
  if (migratedV2 !== null) return { config: migratedV2, corrupt: false }
  const migratedV1 = migrateV1DecisionConfig(raw)
  if (migratedV1 !== null) return { config: migratedV1, corrupt: false }
  return { config: cloneDefault(), corrupt: true }
}

/**
 * In-memory v1 → v3 upgrade mirroring `migrateLegacyUserConfig` in
 * `scripts/install/decision-router-config.mjs`.
 */
function migrateV1DecisionConfig(raw: unknown): DecisionRouterConfig | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  if (record.schema_version !== 1) return null
  const keys = Object.keys(record).sort()
  if (keys.length !== LEGACY_V1_CONFIG_KEYS.length) return null
  for (const key of LEGACY_V1_CONFIG_KEYS) {
    if (!keys.includes(key)) return null
  }
  if (typeof record.egress_consent !== 'boolean' || !Array.isArray(record.enabled_candidates)) {
    return null
  }
  if (!isValidSelection(record.selection)) return null
  const candidates = record.enabled_candidates
  const selection = record.selection
  const egressConsent = selection.mode === 'local' ? false : record.egress_consent
  const upgraded: unknown = {
    schema_version: DECISION_CONFIG_SCHEMA_VERSION,
    enabled: selection.mode !== 'local' && egressConsent && candidates.length > 0,
    selection,
    egress_consent: egressConsent,
    enabled_candidates: candidates,
    routes: {},
  }
  return isValidDecisionConfig(upgraded) ? upgraded : null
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

const MODEL_ID_PATTERN = /^[A-Za-z0-9~][A-Za-z0-9._/:~-]{0,159}$/

/**
 * Structural validator for decision/embedding model IDs served by OpenCode Go,
 * OpenCode Zen (Console), or OpenRouter — mirrors canonical
 * `isValidDecisionRouterModelId` in `scripts/install/decision-router-config.mjs`.
 */
export function isValidDecisionRouterModelId(model: unknown): model is string {
  if (typeof model !== 'string') return false
  if (model.length === 0 || model.length > 160 || model.trim() !== model) return false
  if (model.includes('..') || model.includes('//')) return false
  return MODEL_ID_PATTERN.test(model)
}

/** True when `{ provider, model }` targets a supported provider with a valid model ID. */
export function isKnownDecisionRouterCandidate(value: unknown): value is DecisionCandidate {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry.provider === 'string' &&
    typeof entry.model === 'string' &&
    DECISION_KNOWN_PROVIDERS.includes(entry.provider) &&
    isValidDecisionRouterModelId(entry.model)
  )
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
  const seenCandidates = new Set<string>()
  for (const candidate of record.enabled_candidates) {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
      return false
    }
    const entry = candidate as Record<string, unknown>
    if (Object.keys(entry).length !== 2) return false
    if (!isKnownDecisionRouterCandidate(entry)) return false
    const key = `${entry.provider}/${entry.model}`
    if (seenCandidates.has(key)) return false
    seenCandidates.add(key)
  }
  if (typeof record.routes !== 'object' || record.routes === null || Array.isArray(record.routes)) {
    return false
  }
  return true
}

function isValidSelection(value: unknown): value is DecisionSelection {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const selection = value as Record<string, unknown>
  if (selection.mode === 'local' || selection.mode === 'auto') {
    return Object.keys(selection).length === 1
  }
  if (selection.mode !== 'explicit') return false
  if (Object.keys(selection).length !== 3) return false
  return isKnownDecisionRouterCandidate({ provider: selection.provider, model: selection.model })
}

/** Stable serializer: exact keys in sorted order, 2-space, trailing newline. */
export function serializeDecisionConfig(config: DecisionRouterConfig): string {
  const ordered = {
    egress_consent: config.egress_consent,
    enabled: config.enabled,
    enabled_candidates: config.enabled_candidates.map((candidate) => ({
      model: candidate.model,
      provider: candidate.provider,
    })),
    routes: {},
    schema_version: config.schema_version,
    selection: {
      mode: config.selection.mode,
      ...(config.selection.model !== undefined ? { model: config.selection.model } : {}),
      ...(config.selection.provider !== undefined ? { provider: config.selection.provider } : {}),
    },
  }
  return `${JSON.stringify(ordered, null, 2)}\n`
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

/** The row's current value: off, `provider/model`, or `auto` when the CLI set it. */
export function decisionChoice(config: DecisionRouterConfig): string {
  const { selection } = config
  if (!config.enabled || !config.egress_consent || selection.mode === 'local') return DECISION_OFF
  if (selection.mode === 'auto') return 'auto'
  return `${selection.provider ?? ''}/${selection.model ?? ''}`
}

/**
 * Turn the row's value into a config: `off`, or a model that is then enabled,
 * the only candidate, and allowed to receive the question. Null = not a choice.
 */
export function applyDecisionChoice(
  config: DecisionRouterConfig,
  value: string,
): DecisionRouterConfig | null {
  if (value === DECISION_OFF) return { ...config, enabled: false, egress_consent: false }
  const separator = value.indexOf('/')
  if (separator <= 0) return null
  const candidate = { provider: value.slice(0, separator), model: value.slice(separator + 1) }
  if (!isKnownDecisionRouterCandidate(candidate)) return null
  return {
    ...config,
    enabled: true,
    egress_consent: true,
    selection: { mode: 'explicit', ...candidate },
    enabled_candidates: [candidate],
  }
}

/** Who receives the question, by provider id. */
export const DECISION_SERVICE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'openrouter-jev': 'OpenRouter',
  'opencode-go-jev': 'OpenCode Go',
  'opencode-console-jev': 'OpenCode',
})

/** What the window shows for a stored choice: the service and the model, not the id. */
export function decisionChoiceLabel(value: string): string {
  const slash = value.indexOf('/')
  const service = DECISION_SERVICE_NAMES[value.slice(0, Math.max(0, slash))]
  return service === undefined ? value : `${service} · ${value.slice(slash + 1)}`
}

/** The host's provider auth store (`opencode auth login` writes here). */
export function decisionAuthStorePath(env: Record<string, string | undefined> = process.env) {
  const xdgData = env.XDG_DATA_HOME
  const home = env.HOME ?? ''
  const root = xdgData ?? join(home, '.local', 'share')
  return join(root, 'opencode', 'auth.json')
}

/**
 * Provider ids the user signed in to, by existence only: the keys themselves
 * are never read. OpenCode 2.x keeps them in a table of `opencode.db`; older
 * versions and other tools leave them in `auth.json`.
 */
export function readAuthProviders(
  env: Record<string, string | undefined> = process.env,
): Set<string> {
  const names = new Set<string>()
  const file = decisionAuthStorePath(env)
  try {
    for (const key of Object.keys(JSON.parse(readFileSync(file, 'utf8')))) names.add(key)
  } catch {
    // No such file.
  }
  let db: DatabaseSyncType | undefined
  try {
    const load = typeof require === 'function' ? require : createRequire(import.meta.url)
    const { DatabaseSync } = load('node:sqlite') as typeof import('node:sqlite')
    db = new DatabaseSync(join(dirname(file), 'opencode.db'), { readOnly: true })
    const rows = db
      .prepare('SELECT DISTINCT integration_id AS id FROM credential WHERE active = 1')
      .all() as { id?: unknown }[]
    for (const { id } of rows) if (typeof id === 'string') names.add(id)
  } catch {
    // No database, or a host that keeps its logins elsewhere.
  } finally {
    db?.close()
  }
  return names
}

/** Provider ids as they appear in the host auth store / config providers. */
const PROVIDER_AUTH_NAMES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'openrouter-jev': Object.freeze(['openrouter']),
  'opencode-go-jev': Object.freeze(['opencode-go', 'opencode']),
  'opencode-console-jev': Object.freeze(['opencode-console', 'opencode']),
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
  const value = decisionChoice(config)
  const service = DECISION_SERVICE_NAMES[value.slice(0, Math.max(0, value.indexOf('/')))]
  const cycle = [DECISION_OFF, ...DECISION_TARGET_CYCLE]
  if (!cycle.includes(value)) cycle.splice(1, 0, value)
  const note = corrupt
    ? isPt
      ? 'arquivo inválido, por isso está desligado · escolha um modelo para refazer'
      : 'invalid file, so it stays off · pick a model to write it again'
    : value === DECISION_OFF
      ? isPt
        ? 'escolha um modelo para ligar · o limite de gasto fica em Autonomia'
        : 'pick a model to turn it on · the spending limit is in Autonomy'
      : isPt
        ? `envia a pergunta, ou as linhas mudadas, para ${service ?? 'o serviço escolhido'} · respeita o limite de gasto`
        : `sends the question, or the changed lines, to ${service ?? 'the chosen service'} · stays within your spending limit`
  const rows: SettingsRow[] = [
    {
      id: 'decision.model',
      name: isPt ? 'Assistente' : 'Assistant',
      value,
      cycle,
      note,
    },
  ]

  return {
    id: 'decision',
    title: isPt ? 'Decisão' : 'Decision',
    groups: [
      { title: isPt ? 'Assistente de decisão' : 'Decision assistant', rows },
      {
        title: isPt
          ? 'Chaves (a janela só mostra se existem)'
          : 'Keys (the window only shows if they exist)',
        rows: DECISION_KNOWN_PROVIDERS.map((provider) => {
          const status = credentialStatus(provider, env, authProviders, configProviders)
          const credential = DECISION_PROVIDER_CREDENTIALS[provider] ?? { note: '' }
          return {
            id: `decision.key.${provider}`,
            name: DECISION_SERVICE_NAMES[provider] ?? provider,
            value: status === 'missing' ? 'MISSING' : status,
            note: isPt ? (credential.notePt ?? credential.note) : credential.note,
          }
        }),
      },
    ],
  }
}
