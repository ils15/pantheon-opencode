/**
 * mcp-skills-extension.test.mjs — opt-in `io.modelcontextprotocol/skills`
 * capability for the Node MCP bridge (OpenCode v2.6 `<server>:<skill>`).
 *
 * Contract verified against the local opencode v2.6.0 binary:
 * - initialize advertises `capabilities.extensions["io.modelcontextprotocol/skills"]`
 * - `skills/list` + `skills/get` return static-resource entries with
 *   `frontmatter` and `resources[{uri,digest,size}]` including `SKILL.md`
 * - `resources/read` serves the listed skill files (size/digest verified by host)
 * Without `PANTHEON_MCP_SKILLS=1` the handshake and `pantheon://skills` fallback
 * stay unchanged.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MCP_SERVER_SCRIPT = fileURLToPath(
  new URL('../src/mcp/pantheon-mcp-server.mjs', import.meta.url),
)
const EXTENSION_ID = 'io.modelcontextprotocol/skills'

function runBridge(requests, { server = 'pantheon-resources', skillsFlag } = {}) {
  const lines = requests.map((request) =>
    typeof request === 'string' ? request : JSON.stringify(request),
  )
  const env = { ...process.env }
  if (skillsFlag === undefined) delete env.PANTHEON_MCP_SKILLS
  else env.PANTHEON_MCP_SKILLS = skillsFlag

  const result = spawnSync(process.execPath, [MCP_SERVER_SCRIPT, '--server', server], {
    cwd: ROOT,
    input: `${lines.join('\n')}\n`,
    encoding: 'utf8',
    timeout: 30_000,
    env,
  })
  assert.equal(result.status, 0, result.stderr)
  const messages = result.stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
  const byId = (id) => messages.find((message) => message.id === id)
  return { messages, byId }
}

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'mcp-skills-extension-test', version: '1' },
  },
}

test('without PANTHEON_MCP_SKILLS the handshake and pantheon://skills fallback are unchanged', () => {
  const { byId } = runBridge([
    INITIALIZE,
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'skills/list', params: {} },
    { jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'pantheon://skills' } },
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'resources/read',
      params: { uri: 'pantheon://skills/tdd-with-agents/SKILL.md' },
    },
  ])

  const init = byId(1)?.result
  assert.equal(init.protocolVersion, '2025-11-25')
  assert.deepEqual(init.capabilities, { tools: {}, resources: {} })

  const list = byId(2)
  assert.equal(list?.error?.code, -32601)
  assert.match(list.error.message, /Method not found: skills\/list/)

  const fallback = byId(3)?.result
  assert.match(fallback?.contents?.[0]?.text ?? '', /src\/skills\/tdd-with-agents\/SKILL\.md/)
  assert.equal(
    fallback.contents[0].text,
    readFileSync(new URL('../skills-lock.json', import.meta.url), 'utf8'),
  )

  const skillRead = byId(4)
  assert.equal(skillRead?.error?.code, -32603)
  assert.match(skillRead.error.message, /Resource not found/)
})

test('PANTHEON_MCP_SKILLS=1 advertises the skills extension and serves a host-valid catalog', () => {
  const { byId } = runBridge(
    [
      INITIALIZE,
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'skills/list', params: {} },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'skills/get',
        params: { uri: 'pantheon://skills/tdd-with-agents/SKILL.md' },
      },
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'resources/read',
        params: { uri: 'pantheon://skills/tdd-with-agents/SKILL.md' },
      },
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'resources/read',
        params: {
          uri: 'pantheon://skills/tdd-with-agents/references/testing-by-layer.md',
        },
      },
    ],
    { skillsFlag: '1' },
  )

  const init = byId(1)?.result
  assert.equal(init.protocolVersion, '2025-11-25')
  assert.ok(init.capabilities.resources, 'resources capability must stay advertised')
  assert.ok(Object.hasOwn(init.capabilities.extensions ?? {}, EXTENSION_ID))
  assert.deepEqual(init.capabilities.extensions[EXTENSION_ID], {})

  const listResult = byId(2)?.result
  assert.ok(Array.isArray(listResult?.skills), 'skills/list must return a skills array')
  assert.ok(listResult.skills.length > 0, 'skills/list must list bundled skills')
  assert.equal(typeof listResult.ttlMs, 'number')
  assert.ok(listResult.ttlMs >= 0)
  assert.ok(['public', 'private'].includes(listResult.cacheScope))

  for (const skill of listResult.skills) {
    const match = skill.uri.match(/^pantheon:\/\/skills\/([a-z0-9]+(?:-[a-z0-9]+)*)\/SKILL\.md$/)
    assert.ok(match, `skill uri must end in /SKILL.md inside a named directory: ${skill.uri}`)
    const name = match[1]
    assert.equal(skill.frontmatter?.name, name)
    const description = skill.frontmatter?.description
    assert.equal(typeof description, 'string')
    assert.ok([...description].length > 0 && [...description].length <= 1024)
    assert.ok(Array.isArray(skill.resources) && skill.resources.length > 0)
    assert.ok(
      skill.resources.some(
        (resource) =>
          resource.uri === skill.uri &&
          /^sha256:[0-9a-f]{64}$/.test(resource.digest) &&
          Number.isInteger(resource.size) &&
          resource.size >= 0,
      ),
      `${name} must list its SKILL.md manifest resource with digest and size`,
    )
    for (const resource of skill.resources) {
      assert.ok(
        resource.uri.startsWith(`pantheon://skills/${name}/`),
        `resource ${resource.uri} must stay inside the skill directory`,
      )
    }
  }

  const listed = listResult.skills.find(
    (skill) => skill.uri === 'pantheon://skills/tdd-with-agents/SKILL.md',
  )
  assert.ok(listed, 'tdd-with-agents must be listed')
  assert.ok(
    listed.resources.some(
      (resource) =>
        resource.uri === 'pantheon://skills/tdd-with-agents/references/testing-by-layer.md',
    ),
    'bundled reference file must be part of the manifest resources',
  )

  const getResult = byId(3)?.result
  assert.deepEqual(getResult?.skill, listed)
  assert.equal(getResult?.ttlMs, 0)
  assert.equal(getResult?.cacheScope, 'private')

  const skillFile = readFileSync(new URL('../src/skills/tdd-with-agents/SKILL.md', import.meta.url))
  const skillRead = byId(4)?.result
  assert.equal(skillRead?.contents?.[0]?.uri, 'pantheon://skills/tdd-with-agents/SKILL.md')
  assert.equal(typeof skillRead.contents[0].text, 'string')
  const readBytes = Buffer.from(skillRead.contents[0].text, 'utf8')
  assert.equal(readBytes.byteLength, skillFile.byteLength)
  assert.equal(
    `sha256:${createHash('sha256').update(readBytes).digest('hex')}`,
    listed.resources.find((resource) => resource.uri === listed.uri).digest,
  )

  const refRead = byId(5)?.result
  assert.equal(
    refRead?.contents?.[0]?.uri,
    'pantheon://skills/tdd-with-agents/references/testing-by-layer.md',
  )
  assert.equal(
    refRead.contents[0].text,
    readFileSync(
      new URL('../src/skills/tdd-with-agents/references/testing-by-layer.md', import.meta.url),
      'utf8',
    ),
  )
})

test('old clients keep their protocol version and malformed requests degrade safely', () => {
  const { byId } = runBridge(
    [
      {
        ...INITIALIZE,
        id: 1,
        params: { ...INITIALIZE.params, protocolVersion: '2024-11-05' },
      },
      '{not json',
      { jsonrpc: '2.0', id: 2, method: 'skills/get', params: {} },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'skills/get',
        params: { uri: 'pantheon://skills/nope/SKILL.md' },
      },
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'resources/read',
        params: { uri: 'pantheon://skills/tdd-with-agents/../../package.json' },
      },
      { jsonrpc: '2.0', id: 5, method: 'ping', params: {} },
    ],
    { skillsFlag: '1' },
  )

  const init = byId(1)?.result
  assert.equal(init.protocolVersion, '2024-11-05')
  assert.ok(Object.hasOwn(init.capabilities.extensions ?? {}, EXTENSION_ID))

  const missingUri = byId(2)
  assert.equal(missingUri?.error?.code, -32602)
  assert.match(missingUri.error.message, /Skill not found/)

  const unknown = byId(3)
  assert.equal(unknown?.error?.code, -32602)
  assert.match(unknown.error.message, /Skill not found: pantheon:\/\/skills\/nope\/SKILL\.md/)

  const traversal = byId(4)
  assert.equal(traversal?.error?.code, -32603)
  assert.match(traversal.error.message, /Resource not found/)

  assert.deepEqual(byId(5)?.result, {})
})

test('PANTHEON_MCP_SKILLS=1 on a non-resources server does not advertise skills', () => {
  const { byId } = runBridge(
    [INITIALIZE, { jsonrpc: '2.0', id: 2, method: 'skills/list', params: {} }],
    { server: 'pantheon-memory', skillsFlag: '1' },
  )
  const init = byId(1)?.result
  assert.equal(init.capabilities.extensions, undefined)
  assert.equal(byId(2)?.error?.code, -32601)
})
