import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('the J1 enforce block is a handoff contract, not a bare error', () => {
  // The message is assembled from concatenated string chunks in the source;
  // each requirement is asserted as its own fragment (drift here regresses
  // the field requirement: risk hands off to the human, never a workaround).
  const source = readFileSync(
    fileURLToPath(new URL('../../src/plugin.ts', import.meta.url)),
    'utf8',
  )
  assert.ok(
    source.includes('EXPLICIT APPROVAL NEEDED'),
    'demands explicit approval (field beta.20→21: the deny must be askable)',
  )
  assert.ok(source.includes('use the question tool named'), 'names the question channel')
  assert.ok(/j1-approval-/, 'carries the approval marker')
  assert.ok(
    source.includes('without running or working around it'),
    'forbids executing or working around',
  )
  assert.ok(source.includes('retry the SAME call'), 'the approved retry passes')
})
