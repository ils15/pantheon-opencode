/**
 * Host model catalog consumption (deepwork `opencode-v26-alignment`, B3).
 *
 * Proves, entirely offline:
 *   1. a mock host catalog (`ctx.model.list()` / raw payload) drives pricing,
 *      `limit.context`, and decision-model discovery/routing while the
 *      models.dev fetch boundary stays untouched;
 *   2. an absent or malformed catalog falls back to the existing models.dev
 *      cache/fetch path;
 *   3. the reference doc lists the accepted `providers.<id>.discovery`
 *      formats and the `limit.context` source.
 *
 * Run with: npx tsx tests/pantheon/host-model-catalog.test.ts
 */
import { strict as assert } from 'node:assert'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  discoverNativeDecisionRoutesFromContext,
  resolveNativeDecisionRouteFromContext,
} from '../../src/pantheon/host-decision-routing.ts'
import {
  normalizeHostModelCatalog,
  readHostModelCatalog,
} from '../../src/pantheon/host-model-catalog.ts'
import { ACCEPTED_PROVIDER_DISCOVERY_FORMATS } from '../../src/pantheon/local-decision-provider-matrix.ts'
import {
  type FetchLike,
  forceRefreshPricing,
  loadPricing,
  lookupModelContextLimit,
  lookupModelPrice,
} from '../../src/pantheon/model-pricing.ts'
import {
  discoverNativeDecisionRoutes,
  resolveNativeDecisionRoute,
  resolveNativeDecisionRouteWithFallback,
} from '../../src/pantheon/native-decisions.ts'

const HOST_CATALOG = [
  {
    id: 'alpha',
    providerID: 'acme',
    type: 'chat',
    cost: { input: 1, output: 2, cache_read: 0.5, cache_write: 4 },
    limit: { context: 128_000, input: 120_000, output: 8_192 },
  },
  {
    id: 'jev-1.13',
    providerID: 'opencode',
    type: 'decision',
    cost: { input: 0, output: 0 },
    limit: { context: 200_000, output: 64_000 },
  },
  {
    id: 'jev-1.14',
    providerID: 'opencode-go',
    type: 'decision',
  },
  { id: 'broken-without-provider' },
  null,
] as const

const MODELS_DEV_CATALOG = {
  acme: {
    models: {
      alpha: { cost: { input: 9, output: 9 } },
    },
  },
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'pantheon-host-catalog-'))
}

test('normalizeHostModelCatalog accepts host shapes and drops malformed entries', () => {
  const direct = normalizeHostModelCatalog(HOST_CATALOG)
  assert.ok(direct, 'direct array catalog must normalize')
  assert.equal(direct.length, 3)
  assert.deepEqual(
    direct.map((entry) => `${entry.providerID}/${entry.id}`),
    ['acme/alpha', 'opencode/jev-1.13', 'opencode-go/jev-1.14'],
  )
  assert.deepEqual(direct[0]?.cost, { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 4 })
  assert.deepEqual(direct[0]?.limit, { context: 128_000, input: 120_000, output: 8_192 })

  for (const wrapped of [{ data: HOST_CATALOG }, { models: HOST_CATALOG }]) {
    const normalized = normalizeHostModelCatalog(wrapped)
    assert.equal(normalized?.length, 3, 'wrapped catalog must normalize')
  }

  const providerScoped = normalizeHostModelCatalog({
    providers: {
      acme: {
        models: {
          alpha: {
            id: 'alpha',
            cost: { input: 3, output: 4 },
            limit: { context: 64_000 },
          },
        },
      },
    },
  })
  assert.deepEqual(
    providerScoped?.map((entry) => ({
      providerID: entry.providerID,
      id: entry.id,
      cost: entry.cost,
      limit: entry.limit,
    })),
    [
      {
        providerID: 'acme',
        id: 'alpha',
        cost: { input: 3, output: 4 },
        limit: { context: 64_000 },
      },
    ],
  )

  for (const malformed of [
    undefined,
    null,
    0,
    'catalog',
    [],
    {},
    { data: 'nope' },
    { models: [{ id: '' }, { id: 'x' }] },
    { providers: 'nope' },
  ]) {
    assert.equal(normalizeHostModelCatalog(malformed), undefined)
  }
})

test('readHostModelCatalog is feature-detected, receiver-bound, and fails closed', async () => {
  const model = {
    seenThis: false,
    async list(this: { seenThis: boolean }) {
      this.seenThis = true
      return { data: HOST_CATALOG }
    },
  }
  const catalog = await readHostModelCatalog({ model })
  assert.equal(model.seenThis, true, 'model.list must be called with its owning domain as receiver')
  assert.equal(catalog?.length, 3)

  assert.equal(await readHostModelCatalog(undefined), undefined)
  assert.equal(await readHostModelCatalog({}), undefined)
  assert.equal(await readHostModelCatalog({ model: {} }), undefined)
  assert.equal(
    await readHostModelCatalog({
      model: {
        list: async () => {
          throw new Error('host catalog unavailable')
        },
      },
    }),
    undefined,
  )
  assert.equal(
    await readHostModelCatalog({ model: { list: async () => ({ nope: true }) } }),
    undefined,
  )
})

test('host catalog drives pricing and limit.context without any network fetch', async () => {
  const dir = tempDir()
  try {
    const cachePath = join(dir, 'cache', 'models-dev.json')
    let fetchCalls = 0
    const fetchImpl: FetchLike = async () => {
      fetchCalls += 1
      throw new Error('network must not be called when host catalog is present')
    }

    const loaded = loadPricing({
      hostCatalog: HOST_CATALOG,
      cachePath,
      fetchImpl,
      env: {},
      now: () => 1_700_000_000_000,
    })
    assert.equal(loaded.pending, undefined)
    assert.equal(fetchCalls, 0)
    assert.equal(existsSync(cachePath), false, 'host catalog must not touch the models.dev cache')
    assert.equal(loaded.snapshot.source, 'host-catalog')

    const priced = lookupModelPrice(loaded.snapshot, 'acme', 'alpha')
    assert.deepEqual(priced, {
      ok: true,
      price: {
        inputPerMTok: 1,
        outputPerMTok: 2,
        cacheReadPerMTok: 0.5,
        cacheWritePerMTok: 4,
      },
    })
    assert.deepEqual(lookupModelPrice(loaded.snapshot, 'opencode', 'jev-1.13'), {
      ok: true,
      price: { inputPerMTok: 0, outputPerMTok: 0 },
    })

    assert.equal(lookupModelContextLimit(loaded.snapshot, 'acme', 'alpha'), 128_000)
    assert.equal(lookupModelContextLimit(loaded.snapshot, undefined, 'alpha'), 128_000)
    assert.equal(lookupModelContextLimit(loaded.snapshot, 'OPENCODE', 'JEV-1.13'), 200_000)
    assert.equal(lookupModelContextLimit(loaded.snapshot, 'acme', 'unknown'), undefined)
    assert.equal(lookupModelContextLimit(loaded.snapshot, 'opencode-go', 'jev-1.14'), undefined)

    const wrapped = loadPricing({
      hostCatalog: { data: HOST_CATALOG },
      cachePath,
      fetchImpl,
      env: {},
    })
    assert.equal(wrapped.snapshot.source, 'host-catalog')
    assert.equal(lookupModelContextLimit(wrapped.snapshot, 'acme', 'alpha'), 128_000)

    const refreshed = await forceRefreshPricing({
      hostCatalog: HOST_CATALOG,
      cachePath,
      fetchImpl,
      env: {},
    })
    assert.equal(refreshed.source, 'host-catalog')
    assert.equal(fetchCalls, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('absent or malformed host catalog falls back to the mocked models.dev path', async () => {
  for (const hostCatalog of [undefined, { nope: true }, [null, { id: '' }]]) {
    const dir = tempDir()
    try {
      const cachePath = join(dir, 'cache', 'models-dev.json')
      let fetchCalls = 0
      const fetchImpl: FetchLike = async () => {
        fetchCalls += 1
        return { ok: true, status: 200, json: async () => MODELS_DEV_CATALOG }
      }

      const loaded = loadPricing({
        ...(hostCatalog === undefined ? {} : { hostCatalog }),
        cachePath,
        fetchImpl,
        env: {},
        now: () => 1_700_000_000_000,
      })
      assert.equal(loaded.snapshot.source, 'models.dev')
      assert.ok(loaded.pending, 'no cache must start the background models.dev refresh')
      await loaded.pending
      assert.equal(fetchCalls, 1)

      const cached = loadPricing({
        ...(hostCatalog === undefined ? {} : { hostCatalog }),
        cachePath,
        fetchImpl,
        env: {},
      })
      assert.equal(cached.snapshot.source, 'models.dev')
      assert.deepEqual(lookupModelPrice(cached.snapshot, 'acme', 'alpha'), {
        ok: true,
        price: { inputPerMTok: 9, outputPerMTok: 9 },
      })
      assert.equal(lookupModelContextLimit(cached.snapshot, 'acme', 'alpha'), undefined)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('decision-model discovery and routing consume the host catalog with stock fallback', () => {
  const stock = resolveNativeDecisionRoute({ providerID: 'opencode', id: 'jev-1.13' }, undefined, {
    data: HOST_CATALOG,
  })
  assert.equal(stock.ok, true)
  if (stock.ok) {
    assert.equal(stock.route.kind, 'opencode-console-jev')
    assert.equal(stock.route.billing, 'OpenCode Console')
  }

  const custom = resolveNativeDecisionRoute(
    { providerID: 'typesafe-ai', id: 'jev-latest' },
    undefined,
    [...HOST_CATALOG, { providerID: 'typesafe-ai', id: 'jev-latest', type: 'decision' }],
  )
  assert.equal(custom.ok, true)
  if (custom.ok) assert.equal(custom.route.kind, 'custom-decision')

  assert.deepEqual(
    resolveNativeDecisionRoute(
      { providerID: 'openrouter', id: 'typesafe/jev-1.13' },
      undefined,
      HOST_CATALOG,
    ),
    { ok: false, reasonCode: 'MODEL_NOT_IN_CATALOG' },
  )

  const discovered = discoverNativeDecisionRoutes({ data: HOST_CATALOG })
  assert.deepEqual(
    discovered.map((entry) => ({
      key: `${entry.providerID}/${entry.id}`,
      kind: entry.route.kind,
      source: entry.source,
    })),
    [
      { key: 'opencode/jev-1.13', kind: 'opencode-console-jev', source: 'host-catalog' },
      { key: 'opencode-go/jev-1.14', kind: 'custom-decision', source: 'host-catalog' },
    ],
  )

  const providerScoped = discoverNativeDecisionRoutes({
    providers: {
      opencode: {
        models: {
          'jev-1.13': { type: 'decision' },
        },
      },
    },
  })
  assert.deepEqual(
    providerScoped.map((entry) => `${entry.providerID}/${entry.id}`),
    ['opencode/jev-1.13'],
  )

  for (const absent of [undefined, null, {}, { models: [{ id: '' }] }]) {
    const fallback = discoverNativeDecisionRoutes(absent)
    assert.deepEqual(
      fallback.map((entry) => ({
        key: `${entry.providerID}/${entry.id}`,
        source: entry.source,
      })),
      [
        { key: 'opencode/jev-1.13', source: 'stock-fallback' },
        { key: 'openrouter/typesafe/jev-1.13', source: 'stock-fallback' },
      ],
    )
  }
})

test('reference docs list providers.<id>.discovery formats and limit.context source', () => {
  assert.deepEqual([...ACCEPTED_PROVIDER_DISCOVERY_FORMATS], ['openai', 'openrouter', 'litellm'])
  const doc = readFileSync(
    new URL('../../docs/reference/native-decisions.md', import.meta.url),
    'utf8',
  )
  assert.match(doc, /providers\.<id>\.discovery/)
  for (const format of ACCEPTED_PROVIDER_DISCOVERY_FORMATS) {
    assert.match(doc, new RegExp(`\`${format}\``), `doc must list discovery format ${format}`)
  }
  assert.match(doc, /limit\.context/)
})

test('host-decision-routing wiring reads ctx.model.list and falls back to the stock table', async () => {
  const hostCatalog = [
    { id: 'jev-host', providerID: 'typesafe-ai', type: 'decision' },
    { id: 'chat-only', providerID: 'acme', type: 'chat' },
  ]
  let listCalls = 0
  const ctx = {
    model: {
      list: async () => {
        listCalls += 1
        return { data: hostCatalog }
      },
    },
  }

  const discovered = await discoverNativeDecisionRoutesFromContext(ctx)
  assert.deepEqual(
    discovered.map((entry) => ({
      key: `${entry.providerID}/${entry.id}`,
      kind: entry.route.kind,
      source: entry.source,
    })),
    [{ key: 'typesafe-ai/jev-host', kind: 'custom-decision', source: 'host-catalog' }],
  )

  const resolved = await resolveNativeDecisionRouteFromContext(
    ctx,
    { providerID: 'typesafe-ai', id: 'jev-host' },
    undefined,
  )
  assert.equal(resolved.ok, true)
  if (resolved.ok) assert.equal(resolved.route.kind, 'custom-decision')

  // A usable host catalog that lacks the requested route must NOT silently
  // substitute a stock route.
  assert.deepEqual(
    await resolveNativeDecisionRouteFromContext(
      ctx,
      { providerID: 'opencode', id: 'jev-1.13' },
      undefined,
    ),
    { ok: false, reasonCode: 'MODEL_NOT_IN_CATALOG' },
  )
  assert.equal(listCalls, 3, 'each valid-context resolution reads the catalog once')

  for (const badCtx of [
    undefined,
    {},
    { model: {} },
    { model: { list: async () => ({ nope: true }) } },
    {
      model: {
        list: async () => {
          throw new Error('host catalog unavailable')
        },
      },
    },
  ]) {
    const fallback = await discoverNativeDecisionRoutesFromContext(badCtx)
    assert.deepEqual(
      fallback.map((entry) => `${entry.providerID}/${entry.id}:${entry.source}`),
      ['opencode/jev-1.13:stock-fallback', 'openrouter/typesafe/jev-1.13:stock-fallback'],
    )
    const stock = await resolveNativeDecisionRouteFromContext(
      badCtx,
      { providerID: 'opencode', id: 'jev-1.13' },
      undefined,
    )
    assert.equal(stock.ok, true)
    if (stock.ok) assert.equal(stock.route.kind, 'opencode-console-jev')
  }

  // The sync helper accepts raw or normalized catalogs; unusable input falls
  // back to the stock table, while a usable catalog stays authoritative.
  assert.equal(
    resolveNativeDecisionRouteWithFallback({ providerID: 'opencode', id: 'jev-1.13' }, undefined, {
      data: hostCatalog,
    }).ok,
    false,
  )
  assert.equal(
    resolveNativeDecisionRouteWithFallback(
      { providerID: 'opencode', id: 'jev-1.13' },
      undefined,
      undefined,
    ).ok,
    true,
  )
  assert.ok(listCalls >= 3, 'context resolutions go through the feature-detected catalog read')
})

test('host-model-catalog helper performs no network or ambient environment I/O', () => {
  const source = readFileSync(
    new URL('../../src/pantheon/host-model-catalog.ts', import.meta.url),
    'utf8',
  )
  assert.doesNotMatch(source, /\bfetch\s*\(/)
  assert.doesNotMatch(source, /process\.env/)
})
