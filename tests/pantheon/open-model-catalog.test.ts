import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { normalizeHostModelCatalog } from '../../src/pantheon/host-model-catalog.ts'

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

test('the catalog keeps variant IDs exact and drops disabled ones', () => {
  assert.deepEqual(normalizeHostModelCatalog(catalog)?.[0]?.variants, ['medium', 'customFast'])
})
