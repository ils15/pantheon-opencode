/**
 * Sanitized settings snapshot & allowlisted writer for the Desktop Cockpit GUI
 * (`pantheon.bridge` `readSettings` / `applySettings`).
 *
 * Security invariants:
 * - Zero secrets: credential status returns only `'SET' | 'MISSING'`.
 * - Fail-closed egress: changing decision-router `selection` or `routes`
 *   without explicit `egress_consent: true` in the same patch revokes consent
 *   (delegated directly to `updateUserDecisionRouterConfig`).
 * - Allowlisted behaviors only: `gates` patches accept only behavior IDs
 *   declared in `src/routing.yml`.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load as loadYaml } from 'js-yaml'
import {
  DECISION_ROUTER_MODELS,
  DECISION_TYPES,
  readUserDecisionRouterConfig,
  type UserDecisionRouterConfig,
  updateUserDecisionRouterConfig,
  writeUserDecisionRouterConfig,
} from '../../scripts/install/decision-router-config.mjs'
import { type EffectiveOverrides, parseOverridesFile } from './behavior-overrides.ts'

function writeOverridesAtomically(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 })
  renameSync(tmpPath, targetPath)
}

export const GUI_SETTINGS_SECTIONS = Object.freeze([
  'gates',
  'decisionRouter',
  'presets',
  'j1',
] as const)

const J1_FLAG_ENV = 'PANTHEON_J1_RISK_SCORE'
const J1_THRESHOLD_ENV = 'PANTHEON_J1_ENFORCE_THRESHOLD'
const J1_THRESHOLD_DEFAULT = 0.8
const J1_FLAG_ON = new Set(['1', 'on', 'true', 'shadow'])
const CREDENTIAL_ENV_VARS = Object.freeze(['OPENROUTER_API_KEY'] as const)
const DECISION_PATCH_KEYS = new Set([
  'enabled',
  'egress_consent',
  'selection',
  'enabled_candidates',
  'routes',
])

export type J1GateMode = 'off' | 'shadow' | 'warn' | 'enforce'
export type CredentialState = 'SET' | 'MISSING'

export interface GuiBehaviorEntry {
  readonly id: string
  readonly kind: 'install' | 'runtime'
  readonly owner: string
  readonly enabled: boolean
}

export interface GuiSettingsSnapshot {
  readonly sections: readonly string[]
  readonly gates: {
    readonly behaviors: readonly GuiBehaviorEntry[]
    readonly overridePath: string
    readonly errors: readonly string[]
  }
  readonly decisionRouter: {
    readonly schemaVersion: number
    readonly enabled: boolean
    readonly egressConsent: boolean
    readonly selection: UserDecisionRouterConfig['selection']
    readonly enabledCandidates: UserDecisionRouterConfig['enabled_candidates']
    readonly routes: UserDecisionRouterConfig['routes']
    readonly curatedModels: Readonly<Record<string, readonly string[]>>
    readonly decisionTypes: readonly string[]
    readonly credentials: Readonly<Record<string, CredentialState>>
  }
  readonly presets: {
    readonly active: string | null
    readonly available: readonly string[]
  }
  readonly j1: {
    readonly mode: J1GateMode
    readonly threshold: number
    readonly envVar: string
    readonly thresholdEnvVar: string
    readonly readOnly: true
  }
}

export interface GuiSettingsIoOptions {
  readonly workspaceDir: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly routingPath?: string
  readonly platform?: NodeJS.Platform
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function defaultRoutingPath(workspaceDir: string): string {
  const local = join(workspaceDir, 'src', 'routing.yml')
  if (existsSync(local)) return local
  return join(dirname(dirname(fileURLToPath(import.meta.url))), 'routing.yml')
}

function readRoutingCatalog(routingPath: string): {
  behaviors: Array<{ id: string; kind: 'install' | 'runtime'; owner: string }>
  presets: string[]
  activePreset: string | null
} {
  try {
    if (!existsSync(routingPath)) return { behaviors: [], presets: [], activePreset: null }
    const parsed = loadYaml(readFileSync(routingPath, 'utf8'))
    if (!isPlainRecord(parsed)) return { behaviors: [], presets: [], activePreset: null }
    const behaviors: Array<{ id: string; kind: 'install' | 'runtime'; owner: string }> = []
    if (Array.isArray(parsed.behaviors)) {
      for (const entry of parsed.behaviors) {
        if (!isPlainRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()) continue
        const kind = entry.kind === 'install' ? 'install' : 'runtime'
        const owner = typeof entry.owner === 'string' ? entry.owner : 'pantheon'
        behaviors.push({ id: entry.id.trim(), kind, owner })
      }
    }
    const presets: string[] = []
    if (isPlainRecord(parsed.presets)) {
      for (const key of Object.keys(parsed.presets)) {
        if (key.trim().length > 0) presets.push(key.trim())
      }
    }
    const activePreset =
      typeof parsed.active_preset === 'string' && parsed.active_preset.trim().length > 0
        ? parsed.active_preset.trim()
        : null
    return { behaviors, presets, activePreset }
  } catch {
    return { behaviors: [], presets: [], activePreset: null }
  }
}

function readProjectOverrides(workspaceDir: string): {
  entries: EffectiveOverrides
  errors: string[]
  overridePath: string
} {
  const overridePath = join(workspaceDir, '.pantheon', 'overrides.json')
  try {
    if (!existsSync(overridePath)) return { entries: {}, errors: [], overridePath }
    const parsed = parseOverridesFile(readFileSync(overridePath, 'utf8'), overridePath)
    return { entries: parsed.entries, errors: parsed.errors, overridePath }
  } catch (error) {
    return {
      entries: {},
      errors: [error instanceof Error ? error.message : String(error)],
      overridePath,
    }
  }
}

function readJ1Status(
  env: Readonly<Record<string, string | undefined>>,
): GuiSettingsSnapshot['j1'] {
  const raw = (env[J1_FLAG_ENV] ?? '').trim().toLowerCase()
  const mode: J1GateMode =
    raw === 'enforce' ? 'enforce' : raw === 'warn' ? 'warn' : J1_FLAG_ON.has(raw) ? 'shadow' : 'off'
  const thresholdRaw = (env[J1_THRESHOLD_ENV] ?? '').trim()
  const parsedThreshold = thresholdRaw === '' ? NaN : Number(thresholdRaw)
  const threshold =
    Number.isFinite(parsedThreshold) && parsedThreshold >= 0 && parsedThreshold <= 1
      ? parsedThreshold
      : J1_THRESHOLD_DEFAULT
  return {
    mode,
    threshold,
    envVar: J1_FLAG_ENV,
    thresholdEnvVar: J1_THRESHOLD_ENV,
    readOnly: true,
  }
}

function readCredentialStates(
  env: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, CredentialState>> {
  const out: Record<string, CredentialState> = {}
  for (const name of CREDENTIAL_ENV_VARS) {
    const value = env[name]
    out[name] = typeof value === 'string' && value.trim().length > 0 ? 'SET' : 'MISSING'
  }
  return out
}

/** Build the sanitized, secret-free settings snapshot for PR 1 GUI tabs. */
export function readGuiSettingsSnapshot(options: GuiSettingsIoOptions): GuiSettingsSnapshot {
  const env = options.env ?? process.env
  const routingPath = options.routingPath ?? defaultRoutingPath(options.workspaceDir)
  const catalog = readRoutingCatalog(routingPath)
  const overrides = readProjectOverrides(options.workspaceDir)
  const decision = readUserDecisionRouterConfig({
    env,
    ...(options.platform === undefined ? {} : { platform: options.platform }),
  })

  return {
    sections: [...GUI_SETTINGS_SECTIONS],
    gates: {
      behaviors: catalog.behaviors.map((spec) => ({
        id: spec.id,
        kind: spec.kind,
        owner: spec.owner,
        enabled: overrides.entries[spec.id]?.action !== 'disable',
      })),
      overridePath: overrides.overridePath,
      errors: overrides.errors,
    },
    decisionRouter: {
      schemaVersion: decision.schema_version,
      enabled: decision.enabled,
      egressConsent: decision.egress_consent,
      selection: decision.selection,
      enabledCandidates: decision.enabled_candidates,
      routes: decision.routes,
      curatedModels: Object.fromEntries(
        Object.entries(DECISION_ROUTER_MODELS).map(([provider, models]) => [provider, [...models]]),
      ),
      decisionTypes: [...DECISION_TYPES],
      credentials: readCredentialStates(env),
    },
    presets: {
      active: catalog.activePreset,
      available: catalog.presets,
    },
    j1: readJ1Status(env),
  }
}

/** Validate and apply an allowlisted settings patch from the Desktop GUI. */
export function applyGuiSettingsPatch(
  rawPatch: unknown,
  options: GuiSettingsIoOptions,
): { ok: true; snapshot: GuiSettingsSnapshot } | { ok: false; error: string } {
  if (!isPlainRecord(rawPatch)) {
    return { ok: false, error: 'Settings patch must be a plain object' }
  }
  const keys = Object.keys(rawPatch)
  if (keys.length === 0) {
    return { ok: false, error: 'Settings patch must not be empty' }
  }
  for (const key of keys) {
    if (key !== 'decisionRouter' && key !== 'gates') {
      return { ok: false, error: `Unsupported settings section: ${key}` }
    }
  }

  const env = options.env ?? process.env
  const routingPath = options.routingPath ?? defaultRoutingPath(options.workspaceDir)

  if (rawPatch.decisionRouter !== undefined) {
    if (!isPlainRecord(rawPatch.decisionRouter)) {
      return { ok: false, error: 'decisionRouter patch must be an object' }
    }
    for (const field of Object.keys(rawPatch.decisionRouter)) {
      if (!DECISION_PATCH_KEYS.has(field)) {
        return { ok: false, error: `Unsupported decisionRouter field: ${field}` }
      }
    }
    try {
      const routerIo = {
        env,
        ...(options.platform === undefined ? {} : { platform: options.platform }),
      }
      const current = readUserDecisionRouterConfig(routerIo)
      const updated = updateUserDecisionRouterConfig(current, rawPatch.decisionRouter)
      writeUserDecisionRouterConfig(updated, routerIo)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  if (rawPatch.gates !== undefined) {
    if (!isPlainRecord(rawPatch.gates)) {
      return { ok: false, error: 'gates patch must be an object' }
    }
    const catalog = readRoutingCatalog(routingPath)
    const knownIds = new Set(catalog.behaviors.map((b) => b.id))
    const current = readProjectOverrides(options.workspaceDir)
    const nextEntries: EffectiveOverrides = { ...current.entries }
    for (const [id, enabled] of Object.entries(rawPatch.gates)) {
      if (!knownIds.has(id)) {
        return { ok: false, error: `Unknown behavior gate: ${id}` }
      }
      if (typeof enabled !== 'boolean') {
        return { ok: false, error: `Behavior gate "${id}" must be a boolean` }
      }
      if (enabled) {
        if (nextEntries[id]?.action === 'disable') delete nextEntries[id]
      } else {
        nextEntries[id] = { action: 'disable', reason: 'gui-settings' }
      }
    }
    try {
      const overrideDir = dirname(current.overridePath)
      mkdirSync(overrideDir, { recursive: true, mode: 0o700 })
      writeOverridesAtomically(current.overridePath, `${JSON.stringify(nextEntries, null, 2)}\n`)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  return { ok: true, snapshot: readGuiSettingsSnapshot(options) }
}
