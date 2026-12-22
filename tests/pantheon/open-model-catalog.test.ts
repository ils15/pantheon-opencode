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
const model = 'lab/team/community-v1:Q4_K_M'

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

test('the catalog keeps variant IDs exact and drops disabled ones', () => {
  assert.deepEqual(normalizeHostModelCatalog(catalog)?.[0]?.variants, ['medium', 'customFast'])
})
