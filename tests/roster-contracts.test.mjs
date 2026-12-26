import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { formatFrontmatter, lintRoster } from '../scripts/build-roster.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ROSTER_PATH = fileURLToPath(new URL('../src/agents/roster.json', import.meta.url))
const BUILD_ROSTER_SCRIPT = fileURLToPath(new URL('../scripts/build-roster.mjs', import.meta.url))
const MCP_SERVER_SCRIPT = fileURLToPath(
  new URL('../src/mcp/pantheon-mcp-server.mjs', import.meta.url),
)

const roster = JSON.parse(readFileSync(ROSTER_PATH, 'utf8'))

test('roster.json declares schema_version >= 2 and passes lintRoster', () => {
  assert.equal(typeof roster.schema_version, 'number')
  assert.ok(roster.schema_version >= 2)
  assert.deepEqual(lintRoster(roster), [])
})

test('every canonical agent declares suggested_model and scopes', () => {
  const names = Object.keys(roster.agents ?? {}).sort()
  assert.deepEqual(names, [
    'aphrodite',
    'apollo',
    'athena',
    'brontes',
    'demeter',
    'iris',
    'themis',
    'zeus',
  ])

  for (const name of names) {
    const agent = roster.agents[name]
    assert.match(
      agent.suggested_model,
      /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:+-]*$/,
      `${name} must have a valid provider/model-id suggested_model`,
    )
    assert.ok(Array.isArray(agent.scopes?.write_scope), `${name} must declare scopes.write_scope`)
    assert.ok(
      Array.isArray(agent.scopes?.allowed_shell_patterns),
      `${name} must declare scopes.allowed_shell_patterns`,
    )
  }
})

test('read-only agents deny edit, bash, shell, and execute with empty scopes', () => {
  for (const name of ['apollo', 'athena']) {
    const agent = roster.agents[name]
    assert.deepEqual(agent.scopes.write_scope, [], `${name} write_scope must be empty`)
    assert.deepEqual(
      agent.scopes.allowed_shell_patterns,
      [],
      `${name} allowed_shell_patterns must be empty`,
    )
    for (const tool of ['edit', 'bash', 'shell', 'execute']) {
      assert.equal(agent.permission[tool], 'deny', `${name} must deny ${tool}`)
    }
  }
})

test('lintRoster rejects missing schema_version, missing suggested_model, and unsafe read-only permissions', () => {
  const badSchema = structuredClone(roster)
  badSchema.schema_version = 1
  assert.ok(lintRoster(badSchema).some((e) => e.includes('schema_version')))

  const badModel = structuredClone(roster)
  badModel.agents.zeus.suggested_model = 'not-a-model-ref'
  assert.ok(lintRoster(badModel).some((e) => e.includes('suggested_model')))

  for (const tool of ['edit', 'bash', 'shell', 'execute']) {
    const badPerm = structuredClone(roster)
    badPerm.agents.apollo.permission[tool] = 'allow'
    const errors = lintRoster(badPerm)
    assert.ok(
      errors.some((e) => e.includes(`permission.${tool}`)),
      `expected lintRoster to reject apollo permission.${tool}=allow`,
    )
  }

  const badWriteScope = structuredClone(roster)
  badWriteScope.agents.themis.scopes.write_scope = ['src/**']
  assert.ok(lintRoster(badWriteScope).some((e) => e.includes('write_scope must be empty')))

  const badShellScope = structuredClone(roster)
  badShellScope.agents.apollo.scopes.allowed_shell_patterns = ['git *']
  assert.ok(lintRoster(badShellScope).some((e) => e.includes('allowed_shell_patterns')))
})

test('formatFrontmatter emits suggested_model and scopes', () => {
  const fm = formatFrontmatter(roster.agents.zeus)
  assert.match(fm, /^suggested_model: opencode-go\/gpt-5\.6-sol$/m)
  assert.match(fm, /^scopes:\n {2}write_scope:\n {4}- "src\/\*\*"$/m)
  assert.match(fm, /^ {2}execute: deny$/m)
  assert.match(
    formatFrontmatter(roster.agents.athena),
    /^scopes:\n {2}write_scope: \[\]\n {2}allowed_shell_patterns: \[\]$/m,
  )
})

test('build-roster.mjs --check exits 0 on the synchronized repo', () => {
  const result = spawnSync(process.execPath, [BUILD_ROSTER_SCRIPT, '--check'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /All 8 agents are synchronized with roster\.json/)
})

test('pantheon-mcp-server.mjs pantheon://agents resource exposes compiled roster contracts', () => {
  const input = `${[
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'roster-test', version: '1' },
      },
    }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'resources/read',
      params: { uri: 'pantheon://agents' },
    }),
  ].join('\n')}\n`

  const result = spawnSync(
    process.execPath,
    [MCP_SERVER_SCRIPT, '--server', 'pantheon-resources'],
    { cwd: ROOT, input, encoding: 'utf8' },
  )
  assert.equal(result.status, 0, result.stderr)
  const messages = result.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const readResp = messages.find((m) => m.id === 2)
  const text = readResp?.result?.contents?.[0]?.text ?? ''
  assert.match(text, /### zeus/)
  assert.match(text, /suggested_model: opencode-go\/gpt-5\.6-sol/)
  assert.match(text, /write_scope: \[\]/)
  assert.match(text, /execute: deny/)
})
