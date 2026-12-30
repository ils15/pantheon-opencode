/**
 * Host model catalog read + defensive normalization.
 *
 * OpenCode exposes its live model catalog through `ctx.model.list()`
 * (feature-detected by `hasModelCatalog`). Pantheon consumes that catalog as
 * the preferred source for model prices, context limits (`limit.context`), and
 * decision-model discovery. When the capability is absent, the host call
 * throws, or the payload carries no usable model entry, callers fall back to
 * the existing models.dev cache/refresh path.
 *
 * This module performs no network I/O and reads no ambient environment:
 * `normalizeHostModelCatalog` is pure and `readHostModelCatalog` only invokes
 * the already-available host method bound to its owning domain.
 */
import { hasModelCatalog } from './host-capabilities.ts'

/** Maximum sane per-million-token price, mirrored from the pricing module. */
const MAX_SANE_PRICE_PER_MTOK = 100_000

/** Maximum sane context window, guarding against absurd/malicious values. */
const MAX_SANE_CONTEXT_LIMIT = 100_000_000

export interface HostModelCatalogCost {
  readonly input?: number
  readonly output?: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
}

export interface HostModelCatalogLimit {
  readonly context?: number
  readonly input?: number
  readonly output?: number
}

/** One host catalog model after defensive normalization. */
export interface NormalizedHostModel {
  readonly providerID: string
  readonly id: string
  readonly cost?: HostModelCatalogCost
  readonly limit?: HostModelCatalogLimit
  readonly type?: string
  readonly enabled?: boolean
  readonly variants?: readonly string[]
}

export interface RequiredModelRoute {
  readonly providerID: string
  readonly id: string
  readonly variant?: string
}

/** Validate a required route against the host's live catalog, when available. */
export function validateRequiredModelRoute(
  route: RequiredModelRoute,
  catalog: readonly NormalizedHostModel[] | undefined,
): string | undefined {
  if (!route.providerID.trim() || !route.id.trim())
    return 'provider and model IDs must be non-empty'
  if (!catalog) return 'host model catalog is unavailable; required route cannot be verified'
  const model = catalog.find(
    (entry) => entry.providerID === route.providerID && entry.id === route.id,
  )
  if (!model) return `required model ${route.providerID}/${route.id} is not in the host catalog`
  if (model.enabled === false) return `required model ${route.providerID}/${route.id} is disabled`
  if (route.variant && !model.variants?.includes(route.variant)) {
    return `required variant ${route.variant} is unavailable for ${route.providerID}/${route.id}`
  }
  return undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function nonNegativePrice(value: unknown): number | undefined {
  const parsed = finiteNumber(value)
  if (parsed === undefined || parsed < 0 || parsed > MAX_SANE_PRICE_PER_MTOK) return undefined
  return parsed
}

function positiveLimit(value: unknown): number | undefined {
  const parsed = finiteNumber(value)
  if (parsed === undefined || parsed <= 0 || parsed > MAX_SANE_CONTEXT_LIMIT) return undefined
  return Math.floor(parsed)
}

function readCost(raw: unknown): HostModelCatalogCost | undefined {
  if (!isRecord(raw)) return undefined
  const input = nonNegativePrice(raw.input ?? raw.inputPerMTok)
  const output = nonNegativePrice(raw.output ?? raw.outputPerMTok)
  if (input === undefined || output === undefined) return undefined
  const cacheRead = nonNegativePrice(raw.cache_read ?? raw.cacheRead ?? raw.cacheReadPerMTok)
  const cacheWrite = nonNegativePrice(raw.cache_write ?? raw.cacheWrite ?? raw.cacheWritePerMTok)
  return {
    input,
    output,
    ...(cacheRead === undefined ? {} : { cacheRead }),
    ...(cacheWrite === undefined ? {} : { cacheWrite }),
  }
}

function readLimit(raw: unknown): HostModelCatalogLimit | undefined {
  if (!isRecord(raw)) return undefined
  const context = positiveLimit(raw.context)
  const input = positiveLimit(raw.input)
  const output = positiveLimit(raw.output)
  if (context === undefined && input === undefined && output === undefined) return undefined
  return {
    ...(context === undefined ? {} : { context }),
    ...(input === undefined ? {} : { input }),
    ...(output === undefined ? {} : { output }),
  }
}

function readVariants(raw: unknown): readonly string[] | undefined {
  // V2 uses objects with an id. Older hosts also supply strings or keyed maps.
  // Retain only IDs, never vendor headers, request bodies or settings.
  const ids = new Set<string>()
  function add(id: unknown, value: unknown): void {
    if (typeof id !== 'string' || !id.trim()) return
    if (value !== true && !isRecord(value)) return
    if (isRecord(value) && (value.disabled === true || value.enabled === false)) return
    ids.add(id.trim())
  }
  if (Array.isArray(raw)) {
    for (const value of raw) {
      if (typeof value === 'string') add(value, true)
      else if (isRecord(value)) add(value.id, value)
    }
  } else if (isRecord(raw)) {
    for (const [id, value] of Object.entries(raw)) add(id, value)
  } else return undefined
  return [...ids]
}

function parseModelEntry(
  value: unknown,
  containerProviderID?: string,
): NormalizedHostModel | undefined {
  if (!isRecord(value)) return undefined
  const rawID = value.id ?? value.modelID ?? value.modelId
  const rawProvider =
    value.providerID ??
    value.providerId ??
    value.provider ??
    value.provider_id ??
    containerProviderID
  if (
    typeof rawID !== 'string' ||
    rawID.trim() === '' ||
    typeof rawProvider !== 'string' ||
    rawProvider.trim() === ''
  ) {
    return undefined
  }
  const id = rawID.trim()
  const providerID = rawProvider.trim()
  const cost = readCost(value.cost)
  const limit = readLimit(value.limit)
  const rawType = value.type ?? (isRecord(value.capabilities) ? value.capabilities.type : undefined)
  const type = typeof rawType === 'string' && rawType.trim() !== '' ? rawType.trim() : undefined
  const enabled =
    value.disabled === true ? false : typeof value.enabled === 'boolean' ? value.enabled : undefined
  const variants = readVariants(value.variants)
  return {
    providerID,
    id,
    ...(cost === undefined ? {} : { cost }),
    ...(limit === undefined ? {} : { limit }),
    ...(type === undefined ? {} : { type }),
    ...(enabled === undefined ? {} : { enabled }),
    ...(variants === undefined ? {} : { variants }),
  }
}

interface ScopedEntry {
  readonly value: unknown
  readonly providerID?: string
}

function scopedModelEntries(models: unknown, providerID: string | undefined): ScopedEntry[] {
  const scoped: ScopedEntry[] = []
  const providerKey =
    providerID !== undefined && providerID.trim() !== '' ? providerID.trim() : undefined
  if (Array.isArray(models)) {
    for (const value of models) {
      scoped.push(providerKey === undefined ? { value } : { value, providerID: providerKey })
    }
    return scoped
  }
  if (!isRecord(models)) return scoped
  for (const [modelKey, value] of Object.entries(models)) {
    if (isRecord(value) && value.id === undefined && value.modelID === undefined) {
      scoped.push({
        value: { id: modelKey, ...value },
        ...(providerKey === undefined ? {} : { providerID: providerKey }),
      })
    } else {
      scoped.push({
        value,
        ...(providerKey === undefined ? {} : { providerID: providerKey }),
      })
    }
  }
  return scoped
}

function providerScopedEntries(providers: unknown): ScopedEntry[] | undefined {
  const scoped: ScopedEntry[] = []
  if (Array.isArray(providers)) {
    for (const provider of providers) {
      if (!isRecord(provider)) continue
      const providerID =
        typeof provider.id === 'string'
          ? provider.id
          : typeof provider.providerID === 'string'
            ? provider.providerID
            : undefined
      scoped.push(...scopedModelEntries(provider.models, providerID))
    }
    return scoped
  }
  if (!isRecord(providers)) return undefined
  for (const [providerID, provider] of Object.entries(providers)) {
    if (!isRecord(provider)) continue
    scoped.push(...scopedModelEntries(provider.models, providerID))
  }
  return scoped
}

function catalogEntries(payload: unknown): ScopedEntry[] | undefined {
  if (Array.isArray(payload)) return payload.map((value) => ({ value }))
  if (!isRecord(payload)) return undefined
  if (Array.isArray(payload.data)) return payload.data.map((value) => ({ value }))
  if (Array.isArray(payload.models)) return payload.models.map((value) => ({ value }))
  if (payload.providers !== undefined) return providerScopedEntries(payload.providers)
  return undefined
}

/**
 * Normalize a host model catalog payload into model records, or `undefined`
 * when the shape is unusable (callers then fall back to models.dev).
 *
 * Accepted shapes: a bare host list, `{ data: [...] }`, `{ models: [...] }`,
 * `{ providers: { id: { models: [...] | { key: entry } } } }`, and
 * `{ providers: [{ id, models }] }` (models.dev / host-config style).
 * Malformed entries are dropped individually; a payload with zero valid
 * entries is treated as malformed.
 */
export function normalizeHostModelCatalog(
  payload: unknown,
): readonly NormalizedHostModel[] | undefined {
  try {
    const scoped = catalogEntries(payload)
    if (scoped === undefined) return undefined
    const normalized: NormalizedHostModel[] = []
    for (const entry of scoped) {
      const parsed = parseModelEntry(entry.value, entry.providerID)
      if (parsed !== undefined) normalized.push(parsed)
    }
    return normalized.length === 0 ? undefined : normalized
  } catch {
    return undefined
  }
}

/**
 * Read the host model catalog through the feature-detected `ctx.model.list()`
 * capability. Returns `undefined` when the capability is absent, the call
 * throws, or the payload normalizes to zero entries — never throws.
 */
export async function readHostModelCatalog(
  ctx: unknown,
): Promise<readonly NormalizedHostModel[] | undefined> {
  try {
    if (!hasModelCatalog(ctx)) return undefined
    const model = (ctx as { model?: { list?: () => unknown } }).model
    const list = model?.list
    if (model === undefined || typeof list !== 'function') return undefined
    const payload = await list.call(model)
    return normalizeHostModelCatalog(payload)
  } catch {
    return undefined
  }
}
