/**
 * preset-state.ts — the Model Preset section of the settings window.
 *
 * TUI-local replica (the bundle must stay self-contained). The preset NAMES
 * mirror routing.yml's `presets:` and are drift-pinned by
 * tests/tui-preset-state.test.mjs against `loadPresetDefs()`. The marker file
 * shape mirrors scripts/install/model-picker.mjs's `buildActivePresetFile`
 * (version 1), and the readers (`resolveActivePreset`, vision.ts candidates)
 * only consult `.preset`, so the window writes `source: 'tui-settings'`.
 *
 * Scope note: the window writes the GLOBAL marker only
 * (`<config-dir>/opencode/.pantheon/active-preset.json`). A project marker
 * wins (it precedes the global path in every runtime candidate list), so it
 * is displayed read-only. `none` DELETES the marker with a .bak backup — the
 * same contract as the CLI's `set-tier none`.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { canonicalAgentRecord } from './agent-names.ts'
import {
  modelRefWithVariant,
  type SettingsRow,
  type SettingsTab,
} from './pantheon-settings-state.ts'

/** Mirrors routing.yml `presets:` — drift-pinned against loadPresetDefs(). */
export const PRESET_NAMES: readonly string[] = Object.freeze([
  'go-free',
  'go-fast',
  'go-premium',
  'go-hybrid',
  'anthropic',
  'openai',
])

export interface ActivePresetMarker {
  version: number
  preset: string
  source: string
  updated_at: string
}

export function globalActivePresetPath(env: Record<string, string | undefined> = process.env) {
  const xdg = env.XDG_CONFIG_HOME
  const home = env.HOME ?? ''
  const root = xdg ?? join(home, '.config')
  return join(root, 'opencode', '.pantheon', 'active-preset.json')
}

export function projectActivePresetPath(workspaceDir = process.cwd()) {
  return join(workspaceDir, '.pantheon', 'active-preset.json')
}

/** Fail-open read: missing/corrupt marker = no active preset. */
export function readActivePresetMarker(path: string): { name: string; updatedAt: string } | null {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { preset?: unknown; updated_at?: unknown }
    if (typeof raw?.preset !== 'string' || raw.preset === '' || raw.preset === 'none') return null
    return {
      name: raw.preset,
      updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : '',
    }
  } catch {
    return null
  }
}

function writeMarkerAtomically(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.tui.tmp`
  writeFileSync(temp, content)
  renameSync(temp, path)
}

/** Select a preset globally: .bak backup, atomic write, version-1 marker. */
export function writeActivePreset(
  path: string,
  name: string,
  nowIso = new Date().toISOString(),
): void {
  if (!PRESET_NAMES.includes(name)) {
    throw new TypeError(`Refusing to persist unknown preset "${name}"`)
  }
  backupMarker(path)
  const marker: ActivePresetMarker = {
    version: 1,
    preset: name,
    source: 'tui-settings',
    updated_at: nowIso,
  }
  writeMarkerAtomically(path, `${JSON.stringify(marker, null, 2)}\n`)
}

/** Clear the global marker (the `none` contract): .bak backup, then remove. */
export function clearActivePreset(path: string): void {
  backupMarker(path)
  rmSync(path, { force: true })
}

function backupMarker(path: string): void {
  if (!existsSync(path)) return
  mkdirSync(dirname(path), { recursive: true })
  copyFileSync(path, `${path}.bak`)
}

export const VISION_MODEL_OPTIONS: readonly string[] = Object.freeze([
  'auto',
  'opencode-go/mimo-v2.6-flash',
  'google/gemini-2.5-flash',
  'openai/gpt-5-mini',
  'anthropic/claude-3-5-haiku',
  'opencode-go/mimo-v2.5',
])

export function visionConfigPaths(
  cwd = process.cwd(),
  env: Record<string, string | undefined> = process.env,
): string[] {
  const home = env.HOME ?? ''
  const xdg = env.XDG_CONFIG_HOME ?? join(home, '.config')
  return [
    join(cwd, '.opencode', 'opencode-vision.json'),
    join(xdg, 'opencode', 'opencode-vision.json'),
  ]
}

export function readConfiguredVisionModel(
  cwd = process.cwd(),
  env: Record<string, string | undefined> = process.env,
): string {
  for (const path of visionConfigPaths(cwd, env)) {
    try {
      if (existsSync(path)) {
        const parsed = JSON.parse(readFileSync(path, 'utf8')) as { visionModel?: unknown }
        if (typeof parsed?.visionModel === 'string' && parsed.visionModel.trim()) {
          return parsed.visionModel.trim()
        }
      }
    } catch {
      // ignore corrupt/missing
    }
  }
  return 'auto'
}

export function writeConfiguredVisionModel(
  model: string,
  cwd = process.cwd(),
  env: Record<string, string | undefined> = process.env,
): void {
  const home = env.HOME ?? ''
  const xdg = env.XDG_CONFIG_HOME ?? join(home, '.config')
  const projectDir = join(cwd, '.opencode')
  const targetPath = existsSync(projectDir)
    ? join(projectDir, 'opencode-vision.json')
    : join(xdg, 'opencode', 'opencode-vision.json')

  let current: Record<string, unknown> = {}
  try {
    if (existsSync(targetPath)) {
      current = JSON.parse(readFileSync(targetPath, 'utf8')) as Record<string, unknown>
    }
  } catch {
    current = {}
  }

  if (model === 'auto' || !model.trim()) {
    delete current.visionModel
  } else {
    current.visionModel = model.trim()
  }

  mkdirSync(dirname(targetPath), { recursive: true })
  const temp = `${targetPath}.tui.tmp`
  writeFileSync(temp, `${JSON.stringify(current, null, 2)}\n`, 'utf8')
  renameSync(temp, targetPath)
}

/**
 * Per-agent model overrides (`overrides.agents[agent]` in active-preset.json)
 * — the Settings-side parity surface for the `pantheon_model` tool and the
 * (now deprecated) `/pantheon-model` slash front-end. Semantics mirror
 * `src/pantheon/model-command.ts`: known agents only, `provider/model-id`
 * refs, effort variants low|medium|high|max, project scope by default,
 * global scope requires explicit confirm + separate global authorization,
 * `.bak` backup + atomic write, and the file's other keys (e.g. `preset`)
 * are preserved. The Settings cycler writes the PROJECT marker; arbitrary
 * model ids and global scope stay with the `pantheon_model` tool.
 */
export const AGENT_MODEL_IDS: readonly string[] = Object.freeze([
  'zeus',
  'athena',
  'apollo',
  'brontes',
  'aphrodite',
  'demeter',
  'themis',
  'iris',
])

export type AgentModelVariant = 'low' | 'medium' | 'high' | 'max'

export interface AgentModelOverride {
  model: string
  variant?: AgentModelVariant
}

export type AgentModelScope = 'project' | 'global'

export interface AgentModelMutationOptions {
  variant?: AgentModelVariant
  /** Default 'project', mirroring pantheon_model. */
  scope?: AgentModelScope
  /** Required (with authorizeGlobal) for global scope. */
  confirm?: boolean
  /** Required (with confirm) for global scope. */
  authorizeGlobal?: boolean
}

/** Curated cycler ids for per-agent rows (the Vision row list minus 'auto'). */
export const AGENT_MODEL_OPTIONS: readonly string[] = Object.freeze(
  VISION_MODEL_OPTIONS.filter((model) => model !== 'auto'),
)

const AGENT_MODEL_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:+-]*$/
const AGENT_MODEL_VARIANTS: ReadonlySet<string> = new Set(['low', 'medium', 'high', 'max'])

function assertKnownAgent(agent: string): void {
  if (!AGENT_MODEL_IDS.includes(agent)) {
    throw new TypeError(
      `Unknown Pantheon agent "${agent}" — use one of: ${AGENT_MODEL_IDS.join(', ')}`,
    )
  }
}

function assertGlobalAuthorized(options: AgentModelMutationOptions = {}): void {
  if (options.scope !== 'global') return
  if (options.confirm !== true || options.authorizeGlobal !== true) {
    throw new TypeError(
      'global per-agent model changes require explicit confirmation and separate global authorization (confirm + authorizeGlobal)',
    )
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readPresetFileObject(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new TypeError('active-preset.json contains invalid JSON; file preserved')
  }
  if (!isRecord(parsed)) {
    throw new TypeError('active-preset.json contains invalid JSON; file preserved')
  }
  return parsed
}

function agentOverridesRecord(root: Record<string, unknown>): Record<string, unknown> {
  const overrides = isRecord(root.overrides) ? root.overrides : {}
  root.overrides = overrides
  const agents = canonicalAgentRecord(isRecord(overrides.agents) ? overrides.agents : {})
  overrides.agents = agents
  return agents
}

/** Fail-open read of per-agent overrides; corrupt/missing file = none. */
export function readAgentModelOverrides(path: string): Record<string, AgentModelOverride> {
  let root: Record<string, unknown>
  try {
    root = readPresetFileObject(path)
  } catch {
    return {}
  }
  const agents = canonicalAgentRecord(
    isRecord(root.overrides) && isRecord(root.overrides.agents) ? root.overrides.agents : {},
  )
  const out: Record<string, AgentModelOverride> = {}
  for (const agent of AGENT_MODEL_IDS) {
    const entry = agents[agent]
    if (!isRecord(entry) || typeof entry.model !== 'string') continue
    if (!AGENT_MODEL_REF_RE.test(entry.model)) continue
    const rawVariant = entry.variant ?? entry.reasoning_effort
    const override: AgentModelOverride = { model: entry.model }
    if (typeof rawVariant === 'string' && AGENT_MODEL_VARIANTS.has(rawVariant)) {
      override.variant = rawVariant as AgentModelVariant
    }
    out[agent] = override
  }
  return out
}

/** Set (or replace) one per-agent override: .bak backup, atomic write. */
export function writeAgentModelOverride(
  path: string,
  agent: string,
  model: string,
  options: AgentModelMutationOptions = {},
): void {
  assertKnownAgent(agent)
  assertGlobalAuthorized(options)
  if (!AGENT_MODEL_REF_RE.test(model)) {
    throw new TypeError(`Invalid model ref "${model}" — use provider/model-id`)
  }
  if (options.variant !== undefined && !AGENT_MODEL_VARIANTS.has(options.variant)) {
    throw new TypeError(`Invalid variant/effort "${options.variant}" — use low|medium|high|max`)
  }
  const root = readPresetFileObject(path)
  const agents = agentOverridesRecord(root)
  const entry: Record<string, unknown> = { model }
  if (options.variant !== undefined) entry.variant = options.variant
  agents[agent] = entry
  backupMarker(path)
  writeMarkerAtomically(path, `${JSON.stringify(root, null, 2)}\n`)
}

/** Remove one per-agent override. Returns false (no write) when absent. */
export function clearAgentModelOverride(
  path: string,
  agent: string,
  options: AgentModelMutationOptions = {},
): boolean {
  assertKnownAgent(agent)
  assertGlobalAuthorized(options)
  const root = readPresetFileObject(path)
  const agents = agentOverridesRecord(root)
  if (!Object.hasOwn(agents, agent)) return false
  delete agents[agent]
  backupMarker(path)
  writeMarkerAtomically(path, `${JSON.stringify(root, null, 2)}\n`)
  return true
}

export interface PresetSectionInput {
  globalName: string | null
  projectName: string | null
  visionModel?: string
  /** Per-agent overrides (project marker) — renders the Models status rows. */
  agentOverrides?: Record<string, AgentModelOverride>
  /** Workspace directory for resolving project-local marker paths. */
  workspaceDir?: string
}

/** The staged value 'none' means: delete the global marker (the CLI contract). */
export const PRESET_NONE = 'none'

export const PRESET_CYCLE: readonly string[] = Object.freeze([PRESET_NONE, ...PRESET_NAMES])

export function buildPresetTab(input: PresetSectionInput, languagePref?: string): SettingsTab {
  const isPt = languagePref === 'pt-BR'
  const rows: SettingsRow[] = [
    {
      id: 'preset',
      name: isPt ? 'Predefinição' : 'Preset',
      value: input.globalName ?? PRESET_NONE,
      cycle: PRESET_CYCLE,
      note: isPt
        ? 'marcador global · gravação atômica, backup .bak · none = padrão OpenCode'
        : 'global marker · atomic write, .bak backup · none = opencode defaults',
    },
  ]
  if (input.projectName !== null) {
    const projectPath = projectActivePresetPath(input.workspaceDir)
    rows.push({
      id: 'preset.project',
      name: isPt ? 'Projeto' : 'Project',
      value: input.projectName,
      note: isPt
        ? `${projectPath} tem precedência sobre o global — somente leitura aqui`
        : `${projectPath} wins over the global marker — read-only here`,
    })
  }
  if (input.visionModel !== undefined) {
    rows.push({
      id: 'preset.vision_model',
      name: isPt ? 'Modelo de Visão' : 'Vision Model',
      value: input.visionModel || 'auto',
      cycle: VISION_MODEL_OPTIONS,
      note: isPt
        ? 'modelo para inspeção de imagens (vision_describe) · salvo em opencode-vision.json'
        : 'model for image inspection (vision_describe) · saved in opencode-vision.json',
    })
  }
  const groups: SettingsTab['groups'] = [
    { title: isPt ? 'Predefinição de modelo' : 'Model preset', rows },
  ]
  if (input.agentOverrides !== undefined) {
    const agentRows: SettingsRow[] = AGENT_MODEL_IDS.map((agent) => {
      const override = input.agentOverrides?.[agent]
      const cycle = [
        ...new Set([PRESET_NONE, ...(override ? [override.model] : []), ...AGENT_MODEL_OPTIONS]),
      ]
      return {
        id: `preset.agent.${agent}`,
        name: agent,
        value: override?.model ?? PRESET_NONE,
        cycle,
        // Value stays the writable cycle member (bare model); the note carries
        // the FULL ref incl. :variant so a clamped value never hides it (F2).
        note: override
          ? isPt
            ? `override de projeto · ${modelRefWithVariant(override.model, override.variant)}${override.variant ? ` · effort ${override.variant}` : ''} — none remove; global via ferramenta pantheon_model`
            : `project override · ${modelRefWithVariant(override.model, override.variant)}${override.variant ? ` · effort ${override.variant}` : ''} — none removes; global via the pantheon_model tool`
          : isPt
            ? 'sem override — herda preset/modelo do chat; ciclar define override de projeto'
            : 'no override — inherits preset/chat model; cycle sets a project override',
      }
    })
    groups.push({
      title: isPt ? 'Modelos por agente' : 'Per-agent models',
      rows: agentRows,
    })
  }
  return {
    id: 'preset',
    title: 'Preset',
    groups,
  }
}
