/**
 * doctor-state.ts — the Doctor section of the settings window (read-only).
 *
 * TUI-local replica (the bundle must stay self-contained — the installed copy
 * physically lacks the repo tree, so doctor.mjs itself is unreachable). Only
 * the FILE-DERIVABLE checks are mirrored here; everything that spawns
 * processes, reads the network, or writes (MCP smoke, python validators, git,
 * venv pins, --fix quarantines) stays in the CLI and the section says so.
 *
 * The install-state path mirrors doctor's checkInstallVersionDrift
 * (`<config>/opencode/.pantheon/install-state.json`); the Node floor is
 * drift-pinned against scripts/node-engine-policy.mjs by
 * tests/tui-doctor-state.test.mjs.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readDecisionRouterConfig } from './decision-router-state.ts'
import type { OverridesLoad } from './pantheon-settings-state.ts'
import {
  SETTINGS_BEHAVIORS,
  type SettingsRow,
  type SettingsTab,
} from './pantheon-settings-state.ts'
import { resolveLanguage } from './settings-i18n.ts'
import { comparePantheonVersions } from './update-notice.ts'

/** Drift-pinned against scripts/node-engine-policy.mjs MIN_SUPPORTED_NODE_VERSION. */
export const MIN_SUPPORTED_NODE_VERSION = '26.3.0'

export function opencodePantheonDir(env: Record<string, string | undefined> = process.env) {
  const xdg = env.XDG_CONFIG_HOME
  const home = env.HOME ?? ''
  const root = xdg ?? join(home, '.config')
  return join(root, 'opencode', '.pantheon')
}

export interface InstallVersionHealth {
  status: 'ok' | 'older' | 'newer' | 'unknown'
  installed: string | null
}

/**
 * H2: the installed package version (install-state) vs the running one.
 * Fail-open: a missing/unreadable state file means "unknown", not a failure —
 * pre-2.0 installs may not have one.
 */
export function classifyInstallVersion(
  runningVersion: string,
  env: Record<string, string | undefined> = process.env,
): InstallVersionHealth {
  let installed: string | null = null
  try {
    const path = join(opencodePantheonDir(env), 'install-state.json')
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { pantheon_version?: unknown }
    if (typeof raw?.pantheon_version === 'string' && raw.pantheon_version !== '') {
      installed = raw.pantheon_version
    }
  } catch {
    installed = null
  }
  if (installed === null) return { status: 'unknown', installed: null }
  const compared = comparePantheonVersions(installed, runningVersion)
  if (compared === 0) return { status: 'ok', installed }
  return { status: compared < 0 ? 'older' : 'newer', installed }
}

export function isSupportedNodeFloor(version: string): boolean {
  // Same shape as the canonical parser: a prerelease is outside the floor.
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([^+]+))?(?:\+([\w.-]+))?$/.exec(String(version))
  const minimum = /^v?(\d+)\.(\d+)\.(\d+)/.exec(MIN_SUPPORTED_NODE_VERSION)
  if (!match || !minimum) return false
  const [, major = '', minor = '', patch = '', prerelease = ''] = match
  if (prerelease !== '') return false
  const [, minMajor = '0', minMinor = '0', minPatch = '0'] = minimum
  const currentParts = [+major, +minor, +patch]
  const minimumParts = [+minMajor, +minMinor, +minPatch]
  for (let index = 0; index < 3; index += 1) {
    const currentPart = currentParts[index] ?? 0
    const minimumPart = minimumParts[index] ?? 0
    if (currentPart !== minimumPart) return currentPart > minimumPart
  }
  return true
}

export interface OverridesHealth {
  status: 'clean' | 'unknown-ids' | 'corrupt'
  unknownIds: string[]
}

/** K: validate both overrides files against the window's registry. */
export function classifyOverridesHealth(load: OverridesLoad): OverridesHealth {
  if (load.corruptGlobal) return { status: 'corrupt', unknownIds: [] }
  const known = new Set(SETTINGS_BEHAVIORS.map((behavior) => behavior.id))
  const unknownIds = Object.keys({ ...load.global, ...load.project }).filter((id) => !known.has(id))
  return { status: unknownIds.length > 0 ? 'unknown-ids' : 'clean', unknownIds }
}

export interface DecisionConfigHealth {
  status: 'ok' | 'corrupt' | 'absent'
}

export function classifyDecisionConfigHealth(
  env: Record<string, string | undefined> = process.env,
): DecisionConfigHealth {
  if (
    !existsSync(
      join(
        env.XDG_CONFIG_HOME ?? join(env.HOME ?? '', '.config'),
        'pantheon',
        'decision-router.json',
      ),
    )
  ) {
    return { status: 'absent' }
  }
  return readDecisionRouterConfig(env).corrupt ? { status: 'corrupt' } : { status: 'ok' }
}

export interface SemanticMemoryStatus {
  enabled: boolean
  consent: boolean
  provider: string
  model: string
  dimensions: number
}

const FLAG_ENABLED = new Set(['1', 'true', 'on', 'yes'])
const DEFAULT_EMBEDDING_DIMENSIONS = 1536

/**
 * Read-only, secret-free summary of Semantic Memory opt-in env config.
 * Matches `readMemoryEmbeddingConfig` in `src/pantheon/native-memory-tools.ts`,
 * without ever reading or returning API key values.
 */
export function classifySemanticMemoryConfig(
  env: Record<string, string | undefined> = process.env,
): SemanticMemoryStatus {
  const flag = (env.PANTHEON_MEMORY_EMBEDDINGS ?? '').trim().toLowerCase()
  const consentRaw = (env.PANTHEON_MEMORY_EMBEDDINGS_CONSENT ?? '').trim().toLowerCase()
  const providerRaw = (env.PANTHEON_MEMORY_EMBEDDINGS_PROVIDER ?? 'openrouter').trim()
  const provider = providerRaw === 'opencode-go' ? 'opencode-go' : 'openrouter'
  const model =
    (env.PANTHEON_MEMORY_EMBEDDINGS_MODEL ?? '').trim() ||
    (provider === 'opencode-go' ? 'qwen3-embedding-8b' : 'qwen/qwen3-embedding-8b')
  const dimsRaw = Number((env.PANTHEON_MEMORY_EMBEDDINGS_DIMS ?? '').trim())
  const dimensions =
    Number.isInteger(dimsRaw) && dimsRaw > 0 ? dimsRaw : DEFAULT_EMBEDDING_DIMENSIONS
  return {
    enabled: FLAG_ENABLED.has(flag),
    consent: FLAG_ENABLED.has(consentRaw),
    provider,
    model,
    dimensions,
  }
}

export interface DoctorSectionInput {
  runningVersion: string
  nodeVersion: string
  load: OverridesLoad
  env?: Record<string, string | undefined>
  languagePref?: string | undefined
}

export function buildDoctorTab(input: DoctorSectionInput): SettingsTab {
  const env = input.env ?? process.env
  const isPt = resolveLanguage(input.languagePref, env) === 'pt-BR'
  const rows: SettingsRow[] = []

  const version = classifyInstallVersion(input.runningVersion, env)
  const hasRunningVersion =
    typeof input.runningVersion === 'string' &&
    input.runningVersion !== '' &&
    input.runningVersion !== 'unknown'
  rows.push({
    id: 'doctor.version',
    name: isPt ? 'Versão instalada' : 'Install version',
    value:
      version.status === 'ok'
        ? isPt
          ? `v${version.installed} — atual`
          : `v${version.installed} — matches`
        : version.status === 'older'
          ? isPt
            ? `v${version.installed} antiga`
            : `v${version.installed} older`
          : version.status === 'newer'
            ? isPt
              ? `v${version.installed} mais nova`
              : `v${version.installed} newer`
            : hasRunningVersion
              ? isPt
                ? `v${input.runningVersion} — atual`
                : `v${input.runningVersion} — current`
              : isPt
                ? 'desconhecida'
                : 'unknown',
    note:
      version.status === 'older'
        ? isPt
          ? 'atualize com `opencode plugin update pantheon-opencode`'
          : 'refresh with `opencode plugin update pantheon-opencode`'
        : version.status === 'unknown'
          ? isPt
            ? 'instalação zero-init (sem install-state.json legado)'
            : 'zero-init install (no legacy install-state.json)'
          : isPt
            ? 'lido de <config>/opencode/.pantheon/install-state.json'
            : 'read from <config>/opencode/.pantheon/install-state.json',
  })

  const nodeOk = isSupportedNodeFloor(input.nodeVersion)
  rows.push({
    id: 'doctor.node',
    name: isPt ? 'Runtime Node' : 'Node runtime',
    value: input.nodeVersion.replace(/^v/, ''),
    note: nodeOk
      ? isPt
        ? `atende ao mínimo >= ${MIN_SUPPORTED_NODE_VERSION}`
        : `meets the >= ${MIN_SUPPORTED_NODE_VERSION} floor`
      : isPt
        ? `abaixo do mínimo >= ${MIN_SUPPORTED_NODE_VERSION} — ferramentas podem recusar`
        : `below the >= ${MIN_SUPPORTED_NODE_VERSION} floor — tooling may refuse`,
  })

  const overrides = classifyOverridesHealth(input.load)
  rows.push({
    id: 'doctor.overrides',
    name: isPt ? 'Overrides' : 'Overrides',
    value:
      overrides.status === 'clean'
        ? isPt
          ? 'válido'
          : 'valid'
        : overrides.status === 'corrupt'
          ? isPt
            ? 'ilegível'
            : 'unreadable'
          : isPt
            ? `${overrides.unknownIds.length} id(s) desconhecido(s)`
            : `${overrides.unknownIds.length} unknown id(s)`,
    note:
      overrides.status === 'unknown-ids'
        ? isPt
          ? `${overrides.unknownIds.join(', ')} — inofensivo; revise em Configurações -> Atualizações -> Legado e Deriva ou <config>/opencode/pantheon-overrides.json`
          : `${overrides.unknownIds.join(', ')} — harmless; review in Settings -> Updates -> Legacy & Drift or <config>/opencode/pantheon-overrides.json`
        : overrides.status === 'corrupt'
          ? isPt
            ? 'gravações bloqueadas até reparar <config>/opencode/pantheon-overrides.json (Configurações -> Atualizações -> Legado e Deriva)'
            : 'writes are refused until <config>/opencode/pantheon-overrides.json is repaired (Settings -> Updates -> Legacy & Drift)'
          : isPt
            ? 'ambos os arquivos válidos perante o registro de comportamentos'
            : 'both files parse against the behavior registry',
  })

  const decision = classifyDecisionConfigHealth(env)
  rows.push({
    id: 'doctor.decision',
    name: isPt ? 'Config de decisão' : 'Decision config',
    value:
      decision.status === 'ok'
        ? isPt
          ? 'válido'
          : 'valid'
        : decision.status === 'corrupt'
          ? isPt
            ? 'corrompido'
            : 'corrupt'
          : isPt
            ? 'ausente'
            : 'absent',
    note:
      decision.status === 'corrupt'
        ? isPt
          ? 'runtime desativa por segurança · lido de <config>/pantheon/decision-router.json'
          : 'runtime fail-closes to disabled · read from <config>/pantheon/decision-router.json'
        : isPt
          ? 'lido de <config>/pantheon/decision-router.json'
          : 'read from <config>/pantheon/decision-router.json',
  })

  const semantic = classifySemanticMemoryConfig(env)
  const memoryRows: SettingsRow[] = [
    {
      id: 'doctor.memory.enabled',
      name: isPt ? 'Memória semântica' : 'Semantic memory',
      value: semantic.enabled ? (isPt ? 'ativado' : 'enabled') : isPt ? 'desativado' : 'disabled',
      note: isPt
        ? 'opt-in via PANTHEON_MEMORY_EMBEDDINGS (somente leitura)'
        : 'opt-in via PANTHEON_MEMORY_EMBEDDINGS (read-only)',
    },
    {
      id: 'doctor.memory.consent',
      name: isPt ? 'Consentimento' : 'Consent',
      value: semantic.consent
        ? isPt
          ? 'concedido'
          : 'granted'
        : isPt
          ? 'não concedido'
          : 'not granted',
      note: isPt
        ? 'PANTHEON_MEMORY_EMBEDDINGS_CONSENT (sem chaves expostas)'
        : 'PANTHEON_MEMORY_EMBEDDINGS_CONSENT (no keys exposed)',
    },
    {
      id: 'doctor.memory.provider',
      name: isPt ? 'Provedor / modelo' : 'Provider / model',
      value: `${semantic.provider}/${semantic.model}`,
      note: isPt
        ? 'PANTHEON_MEMORY_EMBEDDINGS_PROVIDER & _MODEL'
        : 'PANTHEON_MEMORY_EMBEDDINGS_PROVIDER & _MODEL',
    },
    {
      id: 'doctor.memory.dims',
      name: isPt ? 'Dimensões' : 'Dimensions',
      value: String(semantic.dimensions),
      note: isPt ? 'PANTHEON_MEMORY_EMBEDDINGS_DIMS' : 'PANTHEON_MEMORY_EMBEDDINGS_DIMS',
    },
  ]

  return {
    id: 'doctor',
    title: isPt ? 'Diagnóstico' : 'Doctor',
    groups: [
      {
        title: isPt ? 'Saúde (derivada de arquivos)' : 'Health (file-derived)',
        rows,
      },
      {
        title: isPt
          ? 'Memória Semântica (opt-in, somente leitura)'
          : 'Semantic Memory (opt-in, read-only)',
        rows: memoryRows,
      },
      {
        rows: [
          {
            id: 'doctor.cli',
            name: isPt ? 'Verificação completa' : 'Full check',
            value: isPt
              ? 'Configurações -> Atualizações -> Legado e Deriva'
              : 'Settings -> Updates -> Legacy & Drift',
            note: isPt
              ? 'Varre e limpa arquivos/MCPs obsoletos ou purga stores do Pantheon no app'
              : 'Scan & clean obsolete files/MCPs or purge Pantheon stores in-app',
          },
        ],
      },
    ],
  }
}
