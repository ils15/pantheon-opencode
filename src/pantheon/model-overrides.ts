import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { canonicalAgentName, canonicalAgentRecord } from './agent-names.mjs'
import { KNOWN_AGENTS } from './model-agents.ts'
import { type Effort, findCapability, normalizeCapability } from './presets.mjs'

export interface ModelOverride {
  model: string
  variant?: string
}

export interface ModelConfiguration {
  overrides: Record<string, ModelOverride>
  legacyPresetMarker: { source: 'env' | 'file' } | null
  warnings: string[]
}

export type ModelOverrideRejectionReason =
  | 'unsupported_agent'
  | 'invalid_entry'
  | 'invalid_variant'
  | 'unsupported_model_or_variant'

export interface ModelOverrideRejection {
  agent: string
  reason: ModelOverrideRejectionReason
}

export interface DetailedModelConfiguration extends ModelConfiguration {
  readFailure: boolean
  rejected: ModelOverrideRejection[]
}

export interface AgentDraftLike {
  list(): readonly { id: string }[]
  update(id: string, update: (agent: { id: string; model?: unknown }) => void): void
}

interface AgentModelLike {
  id: string
  model?: unknown
}

// Split only at the first slash. Gateways may namespace model IDs (org/model:tag).
const ID_SEGMENT = /^[\p{L}\p{N}_@][\p{L}\p{N}._:@+-]*$/u
export function validateModelRef(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const [provider, ...parts] = value.split('/')
  return (
    !!provider &&
    /^[\p{L}\p{N}_][\p{L}\p{N}._-]*$/u.test(provider) &&
    parts.length > 0 &&
    parts.every((part) => ID_SEGMENT.test(part))
  )
}

export function isStandardEffort(value: string): value is Effort {
  return value === 'low' || value === 'medium' || value === 'high' || value === 'max'
}

const KNOWN_AGENTS_SET = new Set<string>(KNOWN_AGENTS)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isVariant(value: unknown): value is string {
  return typeof value === 'string' && value !== 'unknown' && ID_SEGMENT.test(value)
}

export function isSupportedModelChoice(model: unknown, variant: unknown): model is string {
  if (!validateModelRef(model)) return false
  if (variant === undefined) return true
  if (!isVariant(variant)) return false
  // Custom names are opaque. Only OpenCode can confirm them at dispatch.
  if (!isStandardEffort(variant) || !findCapability(model)) return true
  const normalized = normalizeCapability(model, variant)
  return !normalized.clamped && normalized.variant === variant
}

interface PresetFileSystem {
  openSync(path: string, flags: number): number
  fstatSync(fileDescriptor: number): { isFile(): boolean }
  readFileSync(fileDescriptor: number, encoding: 'utf8'): string
  closeSync(fileDescriptor: number): void
}

class SecurePresetReadUnavailableError extends Error {
  constructor() {
    super('Secure preset-file opening is unavailable')
  }
}

class NonRegularPresetFileError extends Error {
  constructor() {
    super('Preset file is not a regular file')
  }
}

/** Open and read a regular preset file without following links or blocking on special files. */
export function readPresetFile(
  candidate: string,
  fileSystem: PresetFileSystem = { openSync, fstatSync, readFileSync, closeSync },
): string {
  const noFollowFlag = constants.O_NOFOLLOW
  const nonBlockFlag = constants.O_NONBLOCK
  if (
    noFollowFlag === undefined ||
    noFollowFlag === 0 ||
    nonBlockFlag === undefined ||
    nonBlockFlag === 0
  ) {
    throw new SecurePresetReadUnavailableError()
  }

  let fileDescriptor: number | undefined
  try {
    fileDescriptor = fileSystem.openSync(
      candidate,
      constants.O_RDONLY | noFollowFlag | nonBlockFlag,
    )
    if (!fileSystem.fstatSync(fileDescriptor).isFile()) {
      throw new NonRegularPresetFileError()
    }
    return fileSystem.readFileSync(fileDescriptor, 'utf8')
  } finally {
    if (fileDescriptor !== undefined) fileSystem.closeSync(fileDescriptor)
  }
}

function parseOverrides(
  value: Record<string, unknown>,
  warnings: string[],
  rejected?: ModelOverrideRejection[],
): Record<string, ModelOverride> {
  const parsed: Record<string, ModelOverride> = {}
  for (const [agent, raw] of Object.entries(canonicalAgentRecord(value))) {
    if (!KNOWN_AGENTS_SET.has(agent)) {
      warnings.push(
        'Override entry ignored for an unsupported agent; use one of the canonical Pantheon agent IDs.',
      )
      rejected?.push({ agent, reason: 'unsupported_agent' })
      continue
    }
    const entry = isRecord(raw) ? raw : undefined
    const hasVariant = entry !== undefined && Object.hasOwn(entry, 'variant')
    const variant = hasVariant ? entry?.variant : entry?.reasoning_effort
    const model = entry?.model
    if (!entry) {
      warnings.push(
        'Override entry ignored because its model or variant is unsupported; choose a supported model and reasoning variant.',
      )
      rejected?.push({ agent, reason: 'invalid_entry' })
      continue
    }
    if (hasVariant && !isVariant(variant)) {
      warnings.push(
        'Override entry ignored because its model or variant is unsupported; choose a supported model and reasoning variant.',
      )
      rejected?.push({ agent, reason: 'invalid_variant' })
      continue
    }
    if (!isSupportedModelChoice(model, variant)) {
      warnings.push(
        'Override entry ignored because its model or variant is unsupported; choose a supported model and reasoning variant.',
      )
      rejected?.push({ agent, reason: 'unsupported_model_or_variant' })
      continue
    }
    const override: ModelOverride = { model }
    if (isVariant(variant)) override.variant = variant
    parsed[agent] = override
  }
  return parsed
}

function defaultCandidates(): string[] {
  return [join(process.cwd(), '.pantheon', 'active-preset.json')]
}

/**
 * Read explicit per-agent project overrides along with read-failure and
 * per-agent rejection metadata so strict route validation can detect partially
 * accepted override files without altering the redacted `warnings` strings.
 */
export function readModelConfigurationDetailed(
  options: { candidates?: string[]; env?: NodeJS.ProcessEnv } = {},
): DetailedModelConfiguration {
  const env = options.env ?? process.env
  const envName = env.PANTHEON_MODEL_PRESET?.trim()
  let fileMarkerPresent = false
  const configurations: Array<Record<string, ModelOverride>> = []
  const warnings: string[] = []
  const rejected: ModelOverrideRejection[] = []
  let readFailure = false

  // `model-command` passes project before global candidates. Keep this reader
  // project-only even if a caller supplies the legacy candidate list.
  const candidates = options.candidates ?? defaultCandidates()
  for (const candidate of candidates.slice(0, 1)) {
    let rawContent: string
    try {
      rawContent = readPresetFile(candidate)
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue
      if (error instanceof SecurePresetReadUnavailableError) {
        warnings.push(
          'Project model configuration cannot be read securely on this platform; manual overrides were not applied.',
        )
        readFailure = true
        break
      }
      if (
        error instanceof NonRegularPresetFileError ||
        (error instanceof Error && 'code' in error && error.code === 'ELOOP')
      ) {
        warnings.push(
          'Project model configuration is not a regular file or is a symlink; check active-preset.json. Manual overrides were not applied.',
        )
        readFailure = true
        break
      }
      warnings.push(
        'Project model configuration could not be read; check active-preset.json file access. Manual overrides were not applied.',
      )
      readFailure = true
      break
    }

    let raw: unknown
    try {
      raw = JSON.parse(rawContent)
    } catch {
      warnings.push(
        'Project model configuration contains invalid JSON; correct active-preset.json. Manual overrides were not applied.',
      )
      readFailure = true
      break
    }
    if (!isRecord(raw)) {
      warnings.push(
        'Project model configuration has an invalid shape; correct active-preset.json. Manual overrides were not applied.',
      )
      readFailure = true
      break
    }

    if (Object.hasOwn(raw, 'preset')) fileMarkerPresent = true
    let parsedOverrides: Record<string, ModelOverride> = {}
    if (Object.hasOwn(raw, 'overrides')) {
      if (!isRecord(raw.overrides)) {
        warnings.push(
          'Project model configuration has an invalid `overrides` object; expected an object in active-preset.json. The project file contributed no manual overrides.',
        )
        readFailure = true
        break
      } else if (Object.hasOwn(raw.overrides, 'agents')) {
        if (!isRecord(raw.overrides.agents)) {
          warnings.push(
            'Project model configuration has invalid `overrides.agents`; expected an object in active-preset.json. The project file contributed no manual overrides.',
          )
          readFailure = true
          break
        } else {
          parsedOverrides = parseOverrides(raw.overrides.agents, warnings, rejected)
        }
      }
    }
    configurations.push(parsedOverrides)
  }

  const envMarkerPresent = typeof envName === 'string' && envName.length > 0
  const markerSource: 'env' | 'file' | null = envMarkerPresent
    ? 'env'
    : fileMarkerPresent
      ? 'file'
      : null

  // A project-file read/parse failure fails closed. Malformed entries warn but
  // leave other valid project entries available.
  const overrides: Record<string, ModelOverride> = {}
  if (!readFailure) {
    Object.assign(overrides, configurations[0] ?? {})
  }
  return {
    overrides,
    legacyPresetMarker: markerSource === null ? null : { source: markerSource },
    warnings,
    readFailure,
    rejected,
  }
}

/** Read explicit per-agent project overrides only. */
export function readModelConfiguration(
  options: { candidates?: string[]; env?: NodeJS.ProcessEnv } = {},
): ModelConfiguration {
  const { overrides, legacyPresetMarker, warnings } = readModelConfigurationDetailed(options)
  return { overrides, legacyPresetMarker, warnings }
}

/** Apply one explicit model override while leaving all other agent settings intact. */
export function applyModelOverride(
  agent: AgentModelLike,
  override: ModelOverride | undefined,
): void {
  if (
    !KNOWN_AGENTS_SET.has(canonicalAgentName(agent.id)) ||
    !override ||
    !isSupportedModelChoice(override.model, override.variant)
  ) {
    return
  }
  const separator = override.model.indexOf('/')
  const previous = isRecord(agent.model) ? agent.model : {}
  const model: Record<string, unknown> = {
    ...previous,
    providerID: override.model.slice(0, separator),
    id: override.model.slice(separator + 1),
  }
  if (override.variant !== undefined) {
    model.variant = override.variant
  } else {
    delete model.variant
  }
  agent.model = model
}

/** Apply explicit overrides to matching agents and leave unmatched host defaults untouched. */
export function applyModelOverrides(
  draft: AgentDraftLike,
  overrides: Record<string, ModelOverride>,
): void {
  for (const agent of draft.list()) {
    const override = overrides[canonicalAgentName(agent.id)]
    if (!override) continue
    draft.update(agent.id, (current) => applyModelOverride(current, override))
  }
}
