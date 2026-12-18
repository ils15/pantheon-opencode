/**
 * Pantheon pricing boundary.
 *
 * Re-exports the TUI models.dev pricing module (cache + 24h TTL + bounded
 * refresh) and adds the host-catalog-preferred path from deepwork
 * `opencode-v26-alignment` (decision D01: feature-detect + fallback):
 *
 *   - when a host model catalog (`ctx.model.list()` payload or normalized
 *     entries) is supplied and normalizes to at least one model, prices and
 *     `limit.context` limits come from it and no cache read, refresh, or
 *     network fetch happens;
 *   - an absent or malformed host catalog keeps the existing models.dev
 *     cache/fetch fallback untouched.
 */
import {
  type CostResult,
  computeModelCost,
  type FetchLike,
  forceRefreshPricing as forceRefreshModelsDevPricing,
  loadPricing as loadModelsDevPricing,
  lookupModelPrice,
  type ModelPrice,
  type PriceLookup,
  type PricingOptions,
  type PricingSnapshot,
  parseCatalogPayload,
  type TokenAmounts,
  type UnpricedReason,
} from '../plugins/tui/src/model-pricing.ts'
import { type NormalizedHostModel, normalizeHostModelCatalog } from './host-model-catalog.ts'

export {
  type CostResult,
  computeModelCost,
  type FetchLike,
  lookupModelPrice,
  type ModelPrice,
  type PriceLookup,
  type PricingOptions,
  type PricingSnapshot,
  parseCatalogPayload,
  type TokenAmounts,
  type UnpricedReason,
}

export interface ModelContextLimits {
  readonly context?: number
  readonly input?: number
  readonly output?: number
}

export interface HostPricingSnapshot extends PricingSnapshot {
  /** Where this snapshot's prices and limits came from. */
  readonly source: 'host-catalog' | 'models.dev'
  /** Explicit `provider/model` → limit map populated from a host catalog. */
  readonly limitsIndex?: ReadonlyMap<string, ModelContextLimits>
  /** Model id → distinct limits, for provider-less lookups. */
  readonly limitsModelIndex?: ReadonlyMap<string, readonly ModelContextLimits[]>
}

export interface HostPricingOptions extends PricingOptions {
  /**
   * Host model catalog payload (`ctx.model.list()` result or normalized
   * entries from `readHostModelCatalog`). When it normalizes to at least one
   * model, prices and limits are derived from it with no cache/network use.
   */
  readonly hostCatalog?: unknown
}

type ProviderPriceMap = NonNullable<ReturnType<typeof parseCatalogPayload>>

function priceKey(price: ModelPrice): string {
  return [
    price.inputPerMTok,
    price.outputPerMTok,
    price.cacheReadPerMTok ?? '-',
    price.cacheWritePerMTok ?? '-',
  ].join('/')
}

function buildPriceIndex(providers: ProviderPriceMap): {
  index: Map<string, ModelPrice>
  modelIndex: Map<string, ModelPrice[]>
} {
  const index = new Map<string, ModelPrice>()
  const modelIndex = new Map<string, ModelPrice[]>()
  const seen = new Map<string, Set<string>>()
  for (const [providerId, models] of Object.entries(providers)) {
    for (const [modelId, price] of Object.entries(models)) {
      index.set(`${providerId}/${modelId}`, price)
      const bucket = modelIndex.get(modelId) ?? []
      const keys = seen.get(modelId) ?? new Set<string>()
      const key = priceKey(price)
      if (!keys.has(key)) {
        keys.add(key)
        bucket.push(price)
        seen.set(modelId, keys)
        modelIndex.set(modelId, bucket)
      }
    }
  }
  return { index, modelIndex }
}

function hostModelsToProviderPayload(
  entries: readonly NormalizedHostModel[],
): Record<string, { models: Record<string, { cost: Record<string, number> }> }> {
  const providers: Record<string, { models: Record<string, { cost: Record<string, number> }> }> = {}
  for (const entry of entries) {
    const cost = entry.cost
    if (cost?.input === undefined || cost.output === undefined) continue
    const providerId = entry.providerID.toLowerCase()
    const modelId = entry.id.toLowerCase()
    const provider = providers[providerId] ?? { models: {} }
    providers[providerId] = provider
    const rawCost: Record<string, number> = { input: cost.input, output: cost.output }
    if (cost.cacheRead !== undefined) rawCost.cache_read = cost.cacheRead
    if (cost.cacheWrite !== undefined) rawCost.cache_write = cost.cacheWrite
    provider.models[modelId] = { cost: rawCost }
  }
  return providers
}

function buildLimitsIndex(entries: readonly NormalizedHostModel[]): {
  limitsIndex: Map<string, ModelContextLimits>
  limitsModelIndex: Map<string, ModelContextLimits[]>
} {
  const limitsIndex = new Map<string, ModelContextLimits>()
  const limitsModelIndex = new Map<string, ModelContextLimits[]>()
  const seen = new Map<string, Set<string>>()
  for (const entry of entries) {
    const limit = entry.limit
    if (
      limit === undefined ||
      (limit.context === undefined && limit.input === undefined && limit.output === undefined)
    ) {
      continue
    }
    const clean: ModelContextLimits = {
      ...(limit.context === undefined ? {} : { context: limit.context }),
      ...(limit.input === undefined ? {} : { input: limit.input }),
      ...(limit.output === undefined ? {} : { output: limit.output }),
    }
    const providerId = entry.providerID.toLowerCase()
    const modelId = entry.id.toLowerCase()
    const exactKey = `${providerId}/${modelId}`
    if (!limitsIndex.has(exactKey)) limitsIndex.set(exactKey, clean)
    const bucket = limitsModelIndex.get(modelId) ?? []
    const keys = seen.get(modelId) ?? new Set<string>()
    const limitKey = `${clean.context ?? '-'}/${clean.input ?? '-'}/${clean.output ?? '-'}`
    if (!keys.has(limitKey)) {
      keys.add(limitKey)
      bucket.push(clean)
      seen.set(modelId, keys)
      limitsModelIndex.set(modelId, bucket)
    }
  }
  return { limitsIndex, limitsModelIndex }
}

function buildHostCatalogPricing(
  hostCatalog: unknown,
  fetchedAt?: number,
): HostPricingSnapshot | undefined {
  const entries = normalizeHostModelCatalog(hostCatalog)
  if (entries === undefined) return undefined
  const providerPrices = parseCatalogPayload(hostModelsToProviderPayload(entries)) ?? {}
  const { index, modelIndex } = buildPriceIndex(providerPrices)
  const { limitsIndex, limitsModelIndex } = buildLimitsIndex(entries)
  const hasLimits = limitsIndex.size > 0
  return {
    index,
    modelIndex,
    stale: false,
    refreshing: false,
    ...(fetchedAt === undefined ? {} : { fetchedAt }),
    source: 'host-catalog',
    ...(hasLimits ? { limitsIndex, limitsModelIndex } : {}),
    ...(index.size === 0 ? { unavailableReason: 'host model catalog reported no prices' } : {}),
  }
}

/**
 * Load prices without blocking on the network.
 *
 * A usable host catalog wins over the models.dev cache/refresh path and never
 * touches the network. Otherwise falls back to the existing models.dev
 * behavior (cached catalog, background refresh, or pending fetch).
 */
export function loadPricing(options?: HostPricingOptions): {
  snapshot: HostPricingSnapshot
  pending?: Promise<void>
} {
  const fromHost = buildHostCatalogPricing(options?.hostCatalog, options?.now?.())
  if (fromHost !== undefined) return { snapshot: fromHost }
  const loaded = loadModelsDevPricing(options)
  const snapshot: HostPricingSnapshot = { ...loaded.snapshot, source: 'models.dev' }
  return loaded.pending === undefined ? { snapshot } : { snapshot, pending: loaded.pending }
}

/**
 * Await a refresh — only for an explicit `refreshPricing: true`.
 *
 * With a usable host catalog the snapshot is returned directly (the host is
 * the authoritative source and no network refresh is needed); otherwise the
 * existing bounded models.dev refresh runs.
 */
export async function forceRefreshPricing(
  options?: HostPricingOptions,
): Promise<HostPricingSnapshot> {
  const fromHost = buildHostCatalogPricing(options?.hostCatalog, options?.now?.())
  if (fromHost !== undefined) return fromHost
  const snapshot = await forceRefreshModelsDevPricing(options)
  return { ...snapshot, source: 'models.dev' }
}

/**
 * Resolve `limit.context` for a model from a host-catalog snapshot.
 *
 * Exact `provider/model` wins; a bare model id is accepted only when every
 * candidate limit agrees on one distinct context value. Absent, ambiguous, or
 * non-host snapshots return `undefined` (the caller reports "unknown" instead
 * of inventing a fixed context window).
 */
export function lookupModelContextLimit(
  snapshot: PricingSnapshot | undefined,
  providerId: string | undefined,
  modelId: string | undefined,
): number | undefined {
  if (snapshot === undefined) return undefined
  const host = snapshot as HostPricingSnapshot
  if (host.limitsIndex === undefined || host.limitsIndex.size === 0) return undefined
  const model = (modelId ?? '').trim().toLowerCase()
  if (model === '') return undefined
  const provider = (providerId ?? '').trim().toLowerCase()
  if (provider !== '') {
    const exact = host.limitsIndex.get(`${provider}/${model}`)
    if (exact?.context !== undefined) return exact.context
  }
  const candidates = host.limitsModelIndex?.get(model) ?? []
  const contexts = [
    ...new Set(
      candidates
        .map((limit) => limit.context)
        .filter((value): value is number => value !== undefined),
    ),
  ]
  return contexts.length === 1 ? contexts[0] : undefined
}
