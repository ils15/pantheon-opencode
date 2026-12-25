#!/usr/bin/env node
/**
 * context-cost.mjs — how much each agent's requests carry on a real OpenCode host.
 *
 * Starts `opencode serve` in a throwaway HOME against a local mock model, sends
 * one message as each agent and measures the request the host would have sent to
 * the provider: system prompt, tool definitions, and how much of one request is
 * an exact prefix of the next (what a provider can serve from its cache).
 * No credential, no paid call, nothing written outside a temporary folder.
 *
 * Usage:
 *   node bench/bin/context-cost.mjs --bin <opencode> [--plugin <dir>|none] [--agents zeus,apollo] [--json]
 *
 * Tokens are estimated as characters / 4.
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const REPO = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const TIMEOUT_MS = 30_000
const { values: args } = parseArgs({
  options: {
    bin: { type: 'string', default: 'opencode' },
    plugin: { type: 'string', default: REPO },
    agents: { type: 'string' },
    json: { type: 'boolean', default: false },
  },
})
const withPlugin = args.plugin !== 'none'
const agents = (
  args.agents ?? (withPlugin ? 'zeus,athena,apollo,brontes,aphrodite,demeter,themis,iris' : 'build')
).split(',')

const tokens = (text) => Math.ceil(text.length / 4)
const root = mkdtempSync(join(tmpdir(), 'pantheon-context-cost-'))
const dir = (name) => {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  return path
}

async function until(probe, label) {
  const deadline = Date.now() + TIMEOUT_MS
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((done) => setTimeout(done, 25))
  }
}

/** Requests that carry tools, in order: the host's own title request has none. */
const requests = []
const model = createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => {
    body += String(chunk)
  })
  req.on('end', () => {
    const parsed = JSON.parse(body || '{}')
    if (parsed.tools?.length > 0) requests.push(parsed)
    const base = { id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm' }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const choice of [
      { index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: null },
      { index: 0, delta: {}, finish_reason: 'stop' },
    ]) {
      res.write(`data: ${JSON.stringify({ ...base, choices: [choice] })}\n\n`)
    }
    res.end('data: [DONE]\n\n')
  })
})

let host
try {
  await new Promise((done) => model.listen(0, '127.0.0.1', done))
  const project = dir('project')
  spawnSync('git', ['init', '-q'], { cwd: project })
  writeFileSync(
    join(project, 'opencode.json'),
    JSON.stringify({
      plugins: withPlugin ? [resolve(args.plugin)] : [],
      provider: {
        mock: {
          npm: '@ai-sdk/openai-compatible',
          name: 'mock',
          id: 'mock',
          options: { baseURL: `http://127.0.0.1:${model.address().port}/v1`, apiKey: 'mock' },
          models: { m: { name: 'm', tool_call: true, limit: { context: 128000, output: 8192 } } },
        },
      },
      model: 'mock/m',
      small_model: 'mock/m',
    }),
  )
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith('OPENCODE') && !/^https?_proxy$/i.test(key),
    ),
  )
  Object.assign(env, {
    HOME: dir('home'),
    XDG_CONFIG_HOME: dir('config'),
    XDG_DATA_HOME: dir('data'),
    XDG_STATE_HOME: dir('state'),
    XDG_CACHE_HOME: dir('cache'),
    XDG_RUNTIME_DIR: dir('runtime'),
    OPENCODE_DISABLE_AUTOUPDATE: '1',
  })
  host = spawn(args.bin, ['serve', '--hostname', '127.0.0.1', '--port', '0'], {
    cwd: project,
    env,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  let output = ''
  host.stdout.on('data', (chunk) => {
    output += String(chunk)
  })
  host.on('error', (error) => {
    output += String(error)
  })
  const password = await until(() => /server password (\S+)/.exec(output)?.[1], 'the host to start')
  const port = /127\.0\.0\.1:(\d+)/.exec(output)?.[1]
  const headers = {
    authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`,
    'x-opencode-directory': encodeURIComponent(project),
    'content-type': 'application/json',
  }
  const call = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${text}`)
    return text === '' ? undefined : JSON.parse(text)
  }
  await until(async () => {
    const list = await call('GET', '/api/agent').catch(() => null)
    return JSON.stringify(list ?? '').includes(`"${agents[0]}"`)
  }, `agent ${agents[0]}`)

  const rows = []
  const ref = { providerID: 'mock', id: 'm' }
  for (const agent of agents) {
    const first = requests.length
    const { data: session } = await call('POST', '/api/session', {
      title: agent,
      model: ref,
      agent,
    })
    for (const text of ['one', 'two']) {
      await call('POST', `/api/session/${session.id}/prompt`, { text, agent, model: ref })
      await call('POST', `/api/experimental/session/${session.id}/wait`)
    }
    const [one, two] = requests.slice(first)
    if (!one || !two) throw new Error(`${agent}: the host sent no request`)
    const system = one.messages
      .filter((message) => message.role === 'system')
      .map((message) =>
        typeof message.content === 'string' ? message.content : JSON.stringify(message.content),
      )
      .join('\n')
    const tools = JSON.stringify(one.tools)
    rows.push({
      agent,
      system: tokens(system),
      tools: tokens(tools),
      total: tokens(system) + tokens(tools),
      toolNames: one.tools.map((tool) => tool.function.name),
      cacheable:
        tools === JSON.stringify(two.tools) &&
        JSON.stringify(two.messages).startsWith(JSON.stringify(one.messages).slice(0, -1)),
    })
  }
  if (args.json) console.log(JSON.stringify(rows, null, 2))
  else {
    console.log('agent       system   tools   total  next request reuses it')
    for (const row of rows) {
      console.log(
        `${row.agent.padEnd(10)} ${[row.system, row.tools, row.total].map((n) => String(n).padStart(7)).join(' ')}  ${row.cacheable ? 'yes' : 'NO'}`,
      )
    }
  }
  if (rows.some((row) => !row.cacheable)) process.exitCode = 1
} finally {
  if (host && host.exitCode === null) {
    host.kill('SIGTERM')
    await Promise.race([
      new Promise((done) => host.once('exit', done)),
      new Promise((done) => setTimeout(done, 5000)),
    ])
  }
  model.closeAllConnections()
  model.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
}
