/**
 * mcp-bridge-server-info.test.mjs — serverInfo.version of the Node MCP bridge
 * must track package.json (single source of truth), never a hardcoded copy.
 *
 * Regression: the bridge advertised version '2.2.0' while the package was
 * 2.7.2 (sandbox T03). The bridge now reads package.json at startup.
 *
 * Run: node --test tests/mcp-bridge-server-info.test.mjs
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MCP_SERVER_SCRIPT = fileURLToPath(
  new URL('../src/mcp/pantheon-mcp-server.mjs', import.meta.url),
)
const packageVersion = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version

test('bridge serverInfo.version equals package.json version over stdio', () => {
  const input = `${[
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'server-info-test', version: '1' },
      },
    }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
  ].join('\n')}\n`

  const result = spawnSync(process.execPath, [MCP_SERVER_SCRIPT, '--server', 'all'], {
    cwd: ROOT,
    input,
    encoding: 'utf8',
    timeout: 30_000,
  })
  assert.equal(result.status, 0, result.stderr)

  const messages = result.stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))

  const initResp = messages.find((m) => m.id === 1)
  assert.ok(
    initResp?.result?.serverInfo,
    `initialize response missing serverInfo: ${result.stdout}`,
  )
  assert.equal(
    initResp.result.serverInfo.version,
    packageVersion,
    'serverInfo.version must equal package.json version',
  )

  const toolsResp = messages.find((m) => m.id === 2)
  assert.ok(Array.isArray(toolsResp?.result?.tools), 'tools/list must return a tools array')
  assert.ok(toolsResp.result.tools.length > 0, 'tools/list must be non-empty')
})

function rpc(server, ...requests) {
  const input = requests
    .map((request, i) => JSON.stringify({ jsonrpc: '2.0', id: i + 1, ...request }))
    .join('\n')
  const result = spawnSync(process.execPath, [MCP_SERVER_SCRIPT, '--server', server], {
    cwd: ROOT,
    input: `${input}\n`,
    encoding: 'utf8',
    timeout: 30_000,
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).result)
}

test('every server says what it is for in its initialize instructions', () => {
  for (const server of [
    'pantheon-resources',
    'pantheon-memory',
    'pantheon-persistence',
    'pantheon-code-mode',
    'pantheon-vision',
    'all',
  ]) {
    const [init] = rpc(server, { method: 'initialize', params: {} })
    assert.ok(init.instructions, `${server} has no instructions`)
    assert.ok(init.instructions.length <= 200, `${server} instructions cost every prompt`)
  }
  const [unknown] = rpc('constructor', { method: 'initialize', params: {} })
  assert.equal('instructions' in unknown, false)
})

test('all leaves out the vision stub that only works inside OpenCode', () => {
  const names = (server) => rpc(server, { method: 'tools/list' })[0].tools.map((tool) => tool.name)
  assert.equal(names('all').includes('vision_describe'), false)
  assert.deepEqual(names('pantheon-vision'), ['vision_describe'])
})
