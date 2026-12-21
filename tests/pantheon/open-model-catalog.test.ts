import { strict as assert } from 'node:assert'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { normalizeHostModelCatalog } from '../../src/pantheon/host-model-catalog.ts'
import {
  applyModelOverride,
  readModelConfigurationDetailed,
} from '../../src/pantheon/model-overrides.ts'
import {
  dispatchDelegationWithHostValidation,
  validateRoute,
} from '../../src/pantheon/route-validation.ts'
import { createV2ToolDefinitions } from '../../src/pantheon/tools.ts'

const lab = {
  providerID: 'lab',
  id: 'team/community-v1:Q4_K_M',
  enabled: true,
  variants: [
    { id: 'medium' },
    { id: 'customFast', headers: { secret: 'never-echo' } },
    { id: 'high', disabled: true },
    { id: 'max', enabled: false },
  ],
}
const hosted = {
  providerID: 'opencode-go',
  id: 'muse-ember-1.1',
  enabled: true,
  variants: ['medium'],
}
const local = { providerID: 'private', id: 'text-only', enabled: true, variants: [] }
const catalog = [lab, hosted, local, { ...local, id: 'offline', enabled: false }]
const entry = { agent: 'zeus', role: 'entry', mode: 'primary', mandatory: true } as const
const model = 'lab/team/community-v1:Q4_K_M'
const child = {
  agent: 'aphrodite',
  role: 'child',
  mode: 'subagent',
  mandatory: true,
  parent: { agent: 'zeus' },
} as const

test('V2 lists the host snapshot without secrets and accepts new models through the actual tool', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-open-catalog-'))
  try {
    const tool = createV2ToolDefinitions(
      undefined,
      {},
      undefined,
      dir,
      normalizeHostModelCatalog(catalog),
    ).find((t) => t.name === 'pantheon_model')
    assert.ok(tool)
    const noHost = createV2ToolDefinitions(undefined, {}, undefined, dir).find(
      (t) => t.name === 'pantheon_model',
    )
    assert.ok(noHost)
    assert.match((await noHost.execute({ action: 'catalog' }, {})).output, /catalog unavailable/i)
    const listing = await tool.execute({ action: 'catalog' }, {})
    assert.match(listing.output, /lab\/team\/community-v1:Q4_K_M/)
    assert.match(listing.output, /customFast/)
    assert.match(listing.output, /private\/offline/)
    assert.doesNotMatch(listing.output, /never-echo|high|max/)
    for (const [agent, id, effort] of [
      ['zeus', model, 'customFast'],
      ['aphrodite', 'opencode-go/muse-ember-1.1', 'medium'],
      ['iris', 'private/text-only', undefined],
    ] as const) {
      const result = await tool.execute({ action: 'set', agent, model: id, effort }, {})
      assert.match(result.output, /Model override set/)
    }
    const file = join(dir, '.pantheon', 'active-preset.json')
    const cfg = readModelConfigurationDetailed({ candidates: [file], env: {} })
    assert.deepEqual(cfg.rejected, [])
    const status = await tool.execute({ action: 'status' }, {})
    assert.match(status.output, /aphrodite: opencode-go\/muse-ember-1.1/)
    assert.match(status.output, /zeus: lab\/team\/community-v1:Q4_K_M.*customFast/)
    assert.deepEqual(cfg.overrides.iris, { model: 'private/text-only' })
    const agent = { id: 'zeus', model: { variant: 'stale' } }
    applyModelOverride(agent, cfg.overrides.zeus)
    assert.deepEqual(agent.model, { providerID: 'lab', id: lab.id, variant: 'customFast' })
    const plan = {
      configCandidates: [file],
      env: {},
      entry,
      children: [child],
      host: { model: { list: async () => catalog } },
    }
    let sends = 0
    const result = await dispatchDelegationWithHostValidation(plan, async ({ entry, children }) => {
      assert.equal(entry.resolved.model, model)
      assert.equal(entry.resolved.variant, 'customFast')
      assert.equal(children[0]?.resolved.model, 'opencode-go/muse-ember-1.1')
      return { result: ++sends }
    })
    assert.equal(result.dispatched, true)
    assert.equal(sends, 1)
    assert.equal(result.validation.entry.observed.model, 'unknown')
    assert.equal(result.validation.entry.resolved.authorization, 'unknown')
    assert.equal(result.validation.children[0]?.resolved.cost, 'unknown')
    for (const models of [
      [],
      [lab],
      [lab, { ...hosted, enabled: false }],
      [lab, { ...hosted, enabled: undefined }],
      [lab, { ...hosted, variants: undefined }],
      [lab, { ...hosted, variants: [{ id: 'medium', enabled: false }] }],
      [lab, hosted, { ...hosted, enabled: false }],
    ]) {
      const refused = await dispatchDelegationWithHostValidation(
        { ...plan, host: { model: { list: async () => models } } },
        async () => ({ result: ++sends }),
      )
      assert.equal(refused.dispatched, false)
      assert.equal(sends, 1)
    }
    const before = readFileSync(file, 'utf8')
    for (const bad of [
      'lab//id',
      'lab/../model',
      'lab/with space',
      'lab/model#variant',
      'lab/',
      'lab/model\n',
      'https://host',
    ]) {
      assert.match(
        (await tool.execute({ action: 'set', agent: 'iris', model: bad }, {})).output,
        /failed/i,
      )
    }
    assert.equal(readFileSync(file, 'utf8'), before)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('provider and variant IDs stay exact, including case, namespaces and explicit no-effort models', () => {
  const host = normalizeHostModelCatalog(catalog)
  assert.deepEqual(host?.[0]?.variants, ['medium', 'customFast'])
  const check = (model: string, variant?: string) =>
    validateRoute({ ...entry, explicitCall: { model, variant }, catalog: host })
  assert.equal(check('private/text-only').allowed, true)
  assert.equal(check('private/text-only', 'low').allowed, false)
  assert.equal(check(model, 'customfast').allowed, false)
  assert.equal(check(model, 'high').allowed, false)
  assert.equal(check(`other/${lab.id}`, 'medium').allowed, false)
  assert.equal(check(model, 'medium').allowed, true)
})
