/**
 * mcp-bridge-external-agents.test.mjs — contract of the Node MCP bridge as seen
 * by an external orchestrator (Hermes Agent) that only speaks stdio MCP.
 *
 * Run: node --test tests/mcp-bridge-external-agents.test.mjs
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { load as parseYaml } from 'js-yaml'

const SERVER = fileURLToPath(new URL('../src/mcp/pantheon-mcp-server.mjs', import.meta.url))
const text = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const HERMES_GUIDE = text('docs/guides/hermes-integration.md')
const EXTERNAL_DOCS = [
  HERMES_GUIDE,
  text('docs/guides/external-agents.md'),
  text('docs/pt-BR/guides/external-agents.md'),
  text('integrations/pantheon-opencode/SKILL.md'),
]

function makeProject(t) {
  const project = mkdtempSync(join(tmpdir(), 'pantheon-bridge-'))
  t.after(() => rmSync(project, { recursive: true, force: true }))
  return project
}

function rpc(project, requests, server = 'all') {
  const input = requests
    .map((request, index) => JSON.stringify({ jsonrpc: '2.0', id: index + 1, ...request }))
    .join('\n')
  const result = spawnSync(process.execPath, [SERVER, '--server', server], {
    cwd: project,
    input: `${input}\n`,
    encoding: 'utf8',
    timeout: 30_000,
    env: { PATH: process.env.PATH, HOME: project, PANTHEON_PROJECT: project },
  })
  assert.equal(result.status, 0, result.stderr)
  const messages = result.stdout.trim().split('\n').filter(Boolean).map(JSON.parse)
  return requests.map((_, index) => messages.find((message) => message.id === index + 1))
}

const call = (name, args = {}) => ({ method: 'tools/call', params: { name, arguments: args } })
const read = (uri) => ({ method: 'resources/read', params: { uri } })
const payload = (message) => JSON.parse(message.result.content[0].text)
const sha256 = (text) => createHash('sha256').update(text).digest('hex')

function writeScript(project, manifest, body = 'echo ran\n') {
  const dir = join(project, '.pantheon', 'code-mode')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'job.sh'), body)
  if (manifest !== undefined) writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
}

test('execute_code_script fails closed unless the manifest approves the exact content', (t) => {
  const cases = [
    ['no manifest', undefined],
    ['script not listed', { version: 1, scripts: {} }],
    ['documented manifest, stale hash', { version: 1, scripts: { 'job.sh': sha256('old') } }],
    ['object manifest, stale hash', { scripts: { 'job.sh': { sha256: sha256('old') } } }],
  ]
  for (const [label, manifest] of cases) {
    const project = makeProject(t)
    writeScript(project, manifest)
    const [response] = rpc(project, [call('execute_code_script', { script: 'job.sh' })])
    assert.match(response.error?.message ?? '', /approve/, label)
  }
})

test('execute_code_script runs content approved in either manifest shape', (t) => {
  const digest = sha256('echo ran\n')
  for (const entry of [digest, { sha256: digest }]) {
    const project = makeProject(t)
    writeScript(project, { version: 1, scripts: { 'job.sh': entry } })
    const [response] = rpc(project, [call('execute_code_script', { script: 'job.sh' })])
    assert.deepEqual(payload(response), { exitCode: 0, stdout: 'ran\n' })
  }
})

test('approve_code_script writes the documented manifest shape', (t) => {
  const project = makeProject(t)
  writeScript(project)
  rpc(project, [call('approve_code_script', { script: 'job.sh' })])
  const manifest = readFileSync(join(project, '.pantheon/code-mode/manifest.json'), 'utf8')
  assert.deepEqual(JSON.parse(manifest), {
    version: 1,
    scripts: { 'job.sh': sha256('echo ran\n') },
  })
  const [response] = rpc(project, [call('execute_code_script', { script: 'job.sh' })])
  assert.equal(payload(response).exitCode, 0)
})

test('tool calls with missing or non-scalar required arguments are rejected and not stored', (t) => {
  const project = makeProject(t)
  const [missing, nonScalar, empty] = rpc(project, [
    call('memory_store', { namespace: 'n' }),
    call('memory_store', { namespace: 'n', key: 'k', value: { a: 1 } }),
    call('memory_store', { namespace: 'n', key: 'empty', value: '' }),
  ])
  assert.equal(missing.error?.code, -32602)
  assert.match(missing.error.message, /key, value/)
  assert.equal(nonScalar.error?.code, -32602)
  assert.equal(payload(empty).status, 'stored')
  const [list] = rpc(project, [call('memory_list', { namespace: 'n' })])
  assert.doesNotMatch(list.result.content[0].text, /undefined|"k"/)
})

test('the memory server indexes and queries the code graph', (t) => {
  const project = makeProject(t)
  writeFileSync(join(project, 'base.ts'), 'export class Base {}\n')
  writeFileSync(
    join(project, 'child.ts'),
    "import { Base } from './base'\nexport class Child extends Base {}\n",
  )
  assert.equal(payload(rpc(project, [call('code_index')], 'pantheon-memory')[0]).ok, true)
  const [query, neighbors] = rpc(project, [
    call('code_query', { query: 'Child' }),
    call('code_neighbors', { target: 'Base' }),
  ])
  assert.equal(payload(query).results[0].file, 'child.ts')
  assert.ok(payload(neighbors).incoming.length > 0)
})

test('deepwork plan and status resources are templated, readable and confined', (t) => {
  const project = makeProject(t)
  const root = join(project, '.pantheon', 'deepwork')
  for (const slug of ['task', 'fresh', 'linked']) mkdirSync(join(root, slug), { recursive: true })
  writeFileSync(join(root, 'task', 'PLAN.md'), '# Plan\n')
  writeFileSync(join(root, 'task', 'STATUS.md'), 'DONE\n')
  writeFileSync(join(project, 'secret.txt'), 'secret')
  symlinkSync(join(project, 'secret.txt'), join(root, 'linked', 'PLAN.md'))

  const [templates, plan, status, fresh, ...rejected] = rpc(project, [
    { method: 'resources/templates/list' },
    read('pantheon://deepwork/task'),
    read('pantheon://deepwork/task/status'),
    read('pantheon://deepwork/fresh/status'),
    read('pantheon://deepwork/unknown/status'),
    read('pantheon://deepwork/..'),
    read('pantheon://deepwork/linked'),
  ])
  assert.deepEqual(
    templates.result.resourceTemplates.map((template) => template.uriTemplate),
    ['pantheon://deepwork/{slug}', 'pantheon://deepwork/{slug}/status'],
  )
  assert.equal(plan.result.contents[0].text, '# Plan\n')
  assert.equal(status.result.contents[0].text, 'DONE\n')
  assert.match(fresh.result.contents[0].text, /IN PROGRESS/)
  for (const response of rejected) assert.ok(response.error, JSON.stringify(response))
})

test('only tools without side effects advertise readOnlyHint', (t) => {
  const [list] = rpc(makeProject(t), [{ method: 'tools/list' }])
  const readOnly = list.result.tools
    .filter((tool) => tool.annotations?.readOnlyHint === true)
    .map((tool) => tool.name)
  assert.deepEqual(readOnly.sort(), [
    'code_neighbors',
    'code_query',
    'context_get',
    'goal_get',
    'memory_list',
    'memory_recall',
    'memory_search',
    'memory_stats',
    'memory_traverse',
    'persistence_list',
    'persistence_load',
  ])
})

test('external-agent docs only reference tools the bridge serves', (t) => {
  const [list] = rpc(makeProject(t), [{ method: 'tools/list' }])
  const served = new Set(list.result.tools.map((tool) => tool.name))
  const config = parseYaml(HERMES_GUIDE.match(/```yaml\n(mcp_servers:[\s\S]*?)```/)[1])
  const include = config.mcp_servers.pantheon.tools.include
  assert.ok(!include.some((name) => /code_script/.test(name)), 'script tools stay off by default')
  const mentioned = EXTERNAL_DOCS.flatMap(
    (doc) => doc.match(/`(?:memory|code|goal|vision|context|persistence)_[a-z_]+`/g) ?? [],
  ).map((name) => name.slice(1, -1))
  assert.deepEqual(
    [...include, ...mentioned].filter((name) => !served.has(name)),
    [],
  )
})

test('headless recipes start a private server and select the agent with --agent', () => {
  for (const doc of EXTERNAL_DOCS.slice(1)) {
    const recipes = doc.match(/PANTHEON_NON_INTERACTIVE=1 opencode run[\s\S]*?```/g) ?? []
    assert.ok(recipes.length > 0)
    for (const recipe of recipes) {
      assert.match(recipe, /--standalone/)
      assert.match(recipe, /--agent \w+/)
    }
  }
})

test('the documented Node bridge signatures match the served schemas', (t) => {
  const [list] = rpc(makeProject(t), [{ method: 'tools/list' }])
  const served = list.result.tools.map((tool) => {
    const required = new Set(tool.inputSchema.required ?? [])
    const args = Object.keys(tool.inputSchema.properties ?? {})
      .map((name) => (required.has(name) ? name : `${name}?`))
      .join(', ')
    const readOnly = tool.annotations?.readOnlyHint ? 'Yes' : 'No'
    return `| \`${tool.name}\` | ${args ? `\`${args}\`` : 'none'} | ${readOnly} |`
  })
  const section = text('docs/mcp-tools.md').match(/### Node bridge signatures[\s\S]*?\n### /)[0]
  const documented = section.split('\n').filter((line) => line.startsWith('| `'))
  assert.deepEqual(documented, served)
})
