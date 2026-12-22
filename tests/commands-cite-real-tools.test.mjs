import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFileSync(join(root, path), 'utf8')

test('commands never tell an agent to call an internal function', () => {
  const sources = readdirSync(join(root, 'src/pantheon'), { recursive: true })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => read(join('src/pantheon', file)))
    .join('\n')
  const internal = new Set(
    [...sources.matchAll(/^export (?:async )?function (\w+)/gm)].map((match) => match[1]),
  )
  assert.ok(internal.has('verifyEphemeralBranches'), 'the export scan found nothing useful')
  const found = readdirSync(join(root, 'commands')).flatMap((file) =>
    [...read(join('commands', file)).matchAll(/`(\w+)(?:\([^`]*)?`/g)]
      .filter((match) => internal.has(match[1]))
      .map((match) => `${file}: ${match[1]}`),
  )
  assert.deepEqual(found, [])
})

test('every pantheon_* tool a command cites is registered', () => {
  const bundle = read('src/plugin/index.js')
  const cited = readdirSync(join(root, 'commands')).flatMap((file) =>
    [...read(join('commands', file)).matchAll(/`(pantheon_\w+)`/g)].map((match) => match[1]),
  )
  assert.ok(cited.includes('pantheon_step_ledger'))
  // `<server>_<tool>` names belong to MCP servers, not to the plugin.
  const missing = cited.filter(
    (name) => !name.startsWith('pantheon_vision_') && !bundle.includes(`name: "${name}"`),
  )
  assert.deepEqual([...new Set(missing)], [])
})
