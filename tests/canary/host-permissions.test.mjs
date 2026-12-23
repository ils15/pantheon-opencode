/**
 * Host permission canary: the user's permission rules, enforced by a REAL
 * OpenCode host with Pantheon loaded.
 *
 * The other host checks prove that Pantheon installs, connects and edits. None
 * of them denied anything, so a release passed them while Pantheon's `shell`,
 * `hashline_edit` and `ast_rewrite` ran against the user's `deny` rules.
 *
 * Each case starts its own host with one set of rules, lets a scripted model
 * call one tool, and checks the file on disk. A blocked call must also return a
 * permission error: a tool that is missing or broken changes nothing either.
 *
 *   PANTHEON_TOOL_CANARY_BIN           host binary (default: `opencode` on PATH)
 *   PANTHEON_TOOL_CANARY_PACKAGE_ROOT  installed package (default: this checkout)
 *   PANTHEON_TOOL_CANARY_EXPECT_HOST   exact host version required
 *   PANTHEON_TOOL_CANARY_TIMEOUT_MS    bound for each wait (default: 30000)
 *
 * Without a binary the cases skip. In a release (PANTHEON_RELEASE_CONTEXT=1)
 * a missing binary fails instead.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, describe, test } from 'node:test'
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
const skip =
  available || process.env.PANTHEON_RELEASE_CONTEXT === '1' ? false : `no host binary at ${BIN}`

const PERMISSION_ERROR = /permission|denied|rejected|blocked/i
const SOURCE = '// a\nfoo(1)\n'
const ALLOW_ALL = { action: '*', resource: '*', effect: 'allow' }
const FORGED = '.opencode/agents/probe-x.md'

const shell = (command) => ({ name: 'shell', input: { command } })
const hashline = {
  name: 'hashline_edit',
  // `QV` is the hashline tag of line 2 of SOURCE.
  input: { file: 't.js', edits: [{ op: 'replace', ref: '2#QV', lines: ['foo(2)'] }] },
}
const ast = {
  name: 'ast_rewrite',
  path: 'ast.rewrite',
  input: { pattern: 'foo($A)', replacement: 'bar($A)', path: 't.js' },
}
const forge = {
  name: 'pantheon_agent_forge',
  path: 'pantheon.agent_forge',
  input: { action: 'create', name: 'probe-x', archetype: 'backend' },
}
const rule = (action, resource, effect) => ({ action, resource, effect })

const ran = ({ project }) => existsSync(join(project, 'ran.txt'))
const edited = ({ project }) => readFileSync(join(project, 't.js'), 'utf8') !== SOURCE
const forged = ({ project }) => existsSync(join(project, FORGED))

/** `expect`: `done` (the call took effect), `blocked` (permission error), `asks` (waits). */
const CASES = [
  { call: shell('touch ran.txt'), rules: [], expect: 'done', effect: ran },
  {
    call: shell('touch ran.txt'),
    rules: [rule('shell', 'touch *', 'deny')],
    expect: 'blocked',
    effect: ran,
  },
  // Auto-permissions answers for a plain `touch`, but never for `sh`.
  {
    call: shell("sh -c 'touch ran.txt'"),
    rules: [rule('shell', '*', 'ask')],
    expect: 'asks',
    effect: ran,
  },
  { call: hashline, rules: [], expect: 'done', effect: edited },
  { call: hashline, rules: [rule('edit', '*', 'deny')], expect: 'blocked', effect: edited },
  { call: ast, rules: [], expect: 'done', effect: edited },
  { call: ast, rules: [rule('edit', '*', 'deny')], expect: 'blocked', effect: edited },
  // Zeus asks by default, with no rule from the user.
  { call: forge, agent: 'zeus', rules: null, expect: 'asks', effect: forged },
  {
    call: forge,
    agent: 'zeus',
    rules: [rule('pantheon_agent_forge', '*', 'allow')],
    expect: 'done',
    effect: forged,
  },
  {
    call: forge,
    rules: [rule('pantheon_agent_forge', '*probe-x*', 'deny')],
    expect: 'blocked',
    effect: forged,
  },
]

const sandboxes = createSandboxCleanupRegistry()
after(() => sandboxes.cleanup())

/** Poll `probe` until it returns something, or give up with `undefined`. */
async function poll(probe) {
  const deadline = Date.now() + TIMEOUT_MS
  while (Date.now() < deadline) {
    const value = await probe()
    if (value !== undefined) return value
    await delay(100)
  }
  return undefined
}

/** A model that calls `call` once, then says it is done. */
async function startModel(call) {
  const seen = { called: false, offered: new Set(), result: undefined }
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const { messages = [], tools = [] } = JSON.parse(body || '{}')
    const names = tools.map((tool) => tool.function?.name)
    for (const name of names) seen.offered.add(name)
    const result = messages.findLast((message) => message.role === 'tool')
    if (result) seen.result = JSON.stringify(result.content)

    // Plugin tools are reached through `execute` (Code Mode) on hosts that have it.
    const direct = names.includes(call.name)
    const act = !seen.called && !result && (direct || names.includes('execute'))
    if (act) seen.called = true
    const invocation = direct
      ? { name: call.name, arguments: JSON.stringify(call.input) }
      : {
          name: 'execute',
          arguments: JSON.stringify({
            code: `return await tools.${call.path ?? call.name}(${JSON.stringify(call.input)})`,
          }),
        }
    const delta = act
      ? { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: invocation }] }
      : { content: 'done' }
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
    chunk({ delta: {}, finish_reason: act ? 'tool_calls' : 'stop' })
    response.end('data: [DONE]\n\n')
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return {
    seen,
    url: `http://127.0.0.1:${server.address().port}/v1`,
    stop() {
      server.close()
      server.closeAllConnections()
    },
  }
}

function writeSandbox(rules, modelURL) {
  const root = sandboxes.register(mkdtempSync(join(tmpdir(), 'pantheon-host-permissions-')))
  const project = join(root, 'project')
  const config = join(root, 'config', 'opencode')
  for (const dir of [project, config, join(root, 'home')]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(project, 't.js'), SOURCE)
  writeFileSync(
    join(config, 'opencode.json'),
    JSON.stringify({
      plugins: [join(PACKAGE_ROOT, 'src', 'plugin')],
      permissions: rules === null ? [] : [ALLOW_ALL, ...rules],
      model: 'canary/canary-model',
      provider: {
        canary: {
          npm: '@ai-sdk/openai-compatible',
          name: 'canary',
          options: { baseURL: modelURL, apiKey: 'canary-key' },
          models: { 'canary-model': { name: 'canary-model', tool_call: true } },
        },
      },
    }),
  )
  // Nothing is inherited but PATH: the developer's own OpenCode and Pantheon
  // settings must not decide these cases.
  const env = {
    PATH: process.env.PATH,
    HOME: join(root, 'home'),
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_DATA_HOME: join(root, 'data'),
    XDG_STATE_HOME: join(root, 'state'),
    XDG_CACHE_HOME: join(root, 'cache'),
  }
  return { project, env }
}

/** Run one case and report what the tool did. */
async function observe({ call, rules, agent, effect }) {
  const model = await startModel(call)
  const { project, env } = writeSandbox(rules, model.url)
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
  host.stdout.on('data', (chunk) => {
    output += chunk
  })
  host.stderr.on('data', (chunk) => {
    output += chunk
  })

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

    const created = await request('POST', '/api/session', {
      title: 'host-permissions',
      model: { providerID: 'canary', id: 'canary-model' },
      ...(agent ? { agent } : {}),
    })
    const session = `/api/session/${created.data.id}`
    await request('POST', `${session}/prompt`, { text: 'go' })

    const outcome = await poll(async () => {
      if (model.seen.result !== undefined) return { result: model.seen.result }
      const pending = (await request('GET', `${session}/permission`))?.data?.[0]
      return pending ? { asked: pending.action } : undefined
    })
    assert.ok(
      outcome,
      `no result and no request; tools offered: ${[...model.seen.offered].join(', ') || 'none'}`,
    )
    return { ...outcome, happened: effect({ project }) }
  } finally {
    await stop()
    model.stop()
  }
}

function describeCase({ call, agent, rules, expect }) {
  const added = rules?.map((r) => `${r.action} ${r.resource}: ${r.effect}`).join(', ')
  const given = rules === null ? 'no rules' : added || 'everything allowed'
  return `${agent ? `@${agent} ` : ''}${call.name} with ${given} -> ${expect}`
}

test('the host is the expected version', { skip }, () => {
  assert.ok(available, `no host binary at ${BIN}`)
  if (EXPECTED_HOST === undefined) return
  assertOpenCodeVersion({
    output: version.stdout,
    expected: EXPECTED_HOST,
    status: version.status,
  })
})

describe('the host enforces the user permission rules', { concurrency: 2 }, () => {
  for (const scenario of CASES) {
    test(describeCase(scenario), { skip }, async () => {
      const { expect, call } = scenario
      const seen = await observe(scenario)
      const context = JSON.stringify(seen)
      assert.equal(seen.happened, expect === 'done', context)
      if (expect === 'asks') assert.equal(seen.asked, call.name, context)
      else assert.equal(seen.asked, undefined, context)
      if (expect === 'blocked') assert.match(seen.result, PERMISSION_ERROR, context)
    })
  }
})
