/**
 * A REAL OpenCode host with Pantheon loaded and a model that follows a script.
 *
 * The model costs nothing and always answers the same, so what a case observes
 * comes from the host and from Pantheon.
 *
 *   PANTHEON_TOOL_CANARY_BIN           host binary (default: `opencode` on PATH)
 *   PANTHEON_TOOL_CANARY_PACKAGE_ROOT  installed package (default: this checkout)
 *   PANTHEON_TOOL_CANARY_EXPECT_HOST   exact host version required
 *   PANTHEON_TOOL_CANARY_TIMEOUT_MS    bound for each wait (default: 30000)
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import {
  assertOpenCodeVersion,
  createChildProcessStopper,
  createSandboxCleanupRegistry,
} from './tool-canary-support.mjs'

const PACKAGE_ROOT = resolve(
  process.env.PANTHEON_TOOL_CANARY_PACKAGE_ROOT ??
    join(dirname(fileURLToPath(import.meta.url)), '../..'),
)
const BIN = process.env.PANTHEON_TOOL_CANARY_BIN ?? 'opencode'
const EXPECTED_HOST = process.env.PANTHEON_TOOL_CANARY_EXPECT_HOST
const TIMEOUT_MS = Number(process.env.PANTHEON_TOOL_CANARY_TIMEOUT_MS ?? 30000)

const version = spawnSync(BIN, ['--version'], { encoding: 'utf8' })
const available = version.error === undefined && version.status === 0

/**
 * Without a binary the cases skip. In a release (PANTHEON_RELEASE_CONTEXT=1) a
 * missing binary fails instead.
 */
export const skip =
  available || process.env.PANTHEON_RELEASE_CONTEXT === '1' ? false : `no host binary at ${BIN}`

export function assertExpectedHost() {
  assert.ok(available, `no host binary at ${BIN}`)
  if (EXPECTED_HOST === undefined) return
  assertOpenCodeVersion({ output: version.stdout, expected: EXPECTED_HOST, status: version.status })
}

const sandboxes = createSandboxCleanupRegistry()
after(() => sandboxes.cleanup())

/** Poll `probe` until it returns something, or give up with `undefined`. */
export async function poll(probe) {
  const deadline = Date.now() + TIMEOUT_MS
  while (Date.now() < deadline) {
    const value = await probe()
    if (value !== undefined) return value
    await delay(100)
  }
  return undefined
}

/**
 * `reply({ messages, tools })` answers with the calls to make, or nothing to
 * end the turn. A call is `{ name, path?, input }`; `path` is where Code Mode
 * finds a plugin tool.
 */
async function startModel(reply) {
  let served = 0
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const { messages = [], tools = [] } = JSON.parse(body || '{}')
    const names = tools.map((tool) => tool.function?.name)
    const calls = (await reply({ messages, tools: names })) ?? []
    served += 1
    const toolCalls = calls.map((call, index) => {
      // Plugin tools are reached through `execute` (Code Mode) on hosts that have it.
      const invocation = names.includes(call.name)
        ? { name: call.name, arguments: JSON.stringify(call.input) }
        : {
            name: 'execute',
            arguments: JSON.stringify({
              code: `return await tools.${call.path ?? call.name}(${JSON.stringify(call.input)})`,
            }),
          }
      return { index, id: `call_${served}_${index}`, type: 'function', function: invocation }
    })
    const delta = toolCalls.length > 0 ? { tool_calls: toolCalls } : { content: 'done' }
    const chunk = (choice) => {
      const event = {
        id: 'canary',
        object: 'chat.completion.chunk',
        created: 1,
        model: 'canary-model',
        choices: [{ index: 0, ...choice }],
      }
      response.write(`data: ${JSON.stringify(event)}\n\n`)
    }
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    chunk({ delta: { role: 'assistant', ...delta }, finish_reason: null })
    chunk({ delta: {}, finish_reason: toolCalls.length > 0 ? 'tool_calls' : 'stop' })
    response.end('data: [DONE]\n\n')
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return {
    url: `http://127.0.0.1:${server.address().port}/v1`,
    stop() {
      server.close()
      server.closeAllConnections()
    },
  }
}

function writeSandbox({ config, files, git }, modelURL) {
  const root = sandboxes.register(mkdtempSync(join(tmpdir(), 'pantheon-scripted-host-')))
  const project = join(root, 'project')
  const configDir = join(root, 'config', 'opencode')
  const home = join(root, 'home')
  for (const dir of [project, configDir, home]) mkdirSync(dir, { recursive: true })
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(project, file)), { recursive: true })
    writeFileSync(join(project, file), text)
  }
  if (git) {
    for (const args of [
      ['init', '-q', '-b', 'main'],
      ['config', 'user.email', 'canary@example.invalid'],
      ['config', 'user.name', 'canary'],
      ['add', '-A'],
      ['commit', '-qm', 'start'],
    ]) {
      const ran = spawnSync('git', args, { cwd: project, encoding: 'utf8' })
      assert.equal(ran.status, 0, ran.stderr)
    }
  }
  writeFileSync(
    join(configDir, 'opencode.json'),
    JSON.stringify({
      plugins: [join(PACKAGE_ROOT, 'src', 'plugin')],
      model: 'canary/canary-model',
      provider: {
        canary: {
          npm: '@ai-sdk/openai-compatible',
          name: 'canary',
          options: { baseURL: modelURL, apiKey: 'canary-key' },
          models: { 'canary-model': { name: 'canary-model', tool_call: true } },
        },
      },
      ...config,
    }),
  )
  // Nothing is inherited but PATH, and what Windows needs to start a process:
  // the developer's own OpenCode and Pantheon settings must not decide a case.
  const system =
    process.platform === 'win32'
      ? ['SystemRoot', 'SystemDrive', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'ProgramFiles']
      : []
  const env = {
    PATH: process.env.PATH,
    ...Object.fromEntries(system.map((name) => [name, process.env[name] ?? ''])),
    ...(process.platform === 'win32'
      ? { USERPROFILE: home, APPDATA: join(root, 'config'), LOCALAPPDATA: join(root, 'data') }
      : {}),
    HOME: home,
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_DATA_HOME: join(root, 'data'),
    XDG_STATE_HOME: join(root, 'state'),
    XDG_CACHE_HOME: join(root, 'cache'),
  }
  return { project, env }
}

/** Start a host in its own sandbox, hand it to `use`, and always stop it. */
export async function withScriptedHost({ reply, config = {}, files = {}, git = false }, use) {
  const model = await startModel(reply)
  const { project, env } = writeSandbox({ config, files, git }, model.url)
  const host = spawn(BIN, ['serve', '--hostname', '127.0.0.1', '--port', '0'], {
    cwd: project,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const closed = new Promise((done) => host.once('close', done))
  const stop = createChildProcessStopper(host, {
    waitForExit: (ms) => Promise.race([closed, delay(ms, undefined, { ref: false })]),
    timeoutMs: 3000,
  })
  let output = ''
  const collect = (chunk) => {
    output += chunk
  }
  host.stdout.on('data', collect)
  host.stderr.on('data', collect)

  try {
    const url = await poll(async () => /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0])
    const password = await poll(async () => /server password (\S+)/.exec(output)?.[1])
    assert.ok(url && password, 'the host did not start')
    const request = async (method, path, body) => {
      const response = await fetch(`${url}${path}`, {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`,
          'content-type': 'application/json',
          'x-opencode-directory': encodeURIComponent(project),
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      assert.ok(response.ok, `${method} ${path}: HTTP ${response.status}`)
      const text = await response.text()
      return text ? JSON.parse(text) : undefined
    }
    /** A conversation as the user opens it. Answers its path in the API. */
    const open = async (agent) => {
      const created = await request('POST', '/api/session', {
        title: 'canary',
        model: { providerID: 'canary', id: 'canary-model' },
        ...(agent ? { agent } : {}),
      })
      return `/api/session/${created.data.id}`
    }
    return await use({ project, request, open })
  } finally {
    await stop()
    model.stop()
  }
}
