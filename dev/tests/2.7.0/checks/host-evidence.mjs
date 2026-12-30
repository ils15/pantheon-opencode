/**
 * host-evidence — OPT-IN leg.
 *
 * A real OpenCode binary loads the repository plugin from an absolute path.
 * This check makes NO model call at all, which is stricter than mocking the
 * model: the host is real, and nothing about the observation depends on a
 * provider, credential, or network route.
 *
 * Evidence produced: every reachable config source lives inside the sandbox,
 * the probe plugin's `ctx.tool.list()` contains the 2.7.0 tool surfaces, and a
 * second sandbox without the Pantheon plugin contains none of them.
 *
 * If the opt-in or the binary is missing, this check reports SKIP. The runner
 * then exits NON-ZERO: a skip is never a PASS.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const HOST_TIMEOUT_MS = 30_000
const REQUIRED_TOOLS = ['pantheon_board', 'pantheon_step_ledger']

function freePort() {
  return new Promise((done, fail) => {
    const probe = createServer()
    probe.once('error', fail)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address ? address.port : 0
      probe.close(() => done(port))
    })
  })
}

function makeSandbox(scratchBase, label) {
  const root = mkdtempSync(join(scratchBase, `pantheon-acceptance-host-${label}-`))
  const sandbox = {
    root,
    home: join(root, 'home'),
    configHome: join(root, 'xdg-config'),
    dataHome: join(root, 'xdg-data'),
    stateHome: join(root, 'xdg-state'),
    cacheHome: join(root, 'xdg-cache'),
    project: join(root, 'project'),
    configDir: join(root, 'xdg-config', 'opencode'),
    probeDir: join(root, 'xdg-config', 'opencode', 'plugins', 'probe'),
    proofFile: join(root, 'tools-proof.json'),
  }
  for (const dir of [
    sandbox.home,
    sandbox.configHome,
    sandbox.dataHome,
    sandbox.stateHome,
    sandbox.cacheHome,
    sandbox.project,
    sandbox.probeDir,
  ]) {
    mkdirSync(dir, { recursive: true })
  }
  return sandbox
}

function writeProbe(sandbox) {
  writeFileSync(
    join(sandbox.probeDir, 'index.js'),
    [
      "import { writeFileSync } from 'node:fs'",
      'export default {',
      "  id: 'pantheon-acceptance-probe',",
      '  async setup(ctx) {',
      '    const dump = async () => {',
      '      try {',
      '        const list = await ctx.tool?.list?.()',
      '        writeFileSync(',
      `          ${JSON.stringify(sandbox.proofFile)},`,
      '          JSON.stringify({',
      '            names: (list ?? []).map((tool) => tool.id ?? tool.name),',
      '            directory: ctx.location?.directory,',
      '          }),',
      '        )',
      '      } catch (error) {',
      `        writeFileSync(${JSON.stringify(sandbox.proofFile)}, JSON.stringify({ error: String(error) }))`,
      '      }',
      '    }',
      '    setTimeout(() => void dump(), 800)',
      '  },',
      '}',
      '',
    ].join('\n'),
  )
}

function writeConfig(sandbox, plugins) {
  writeFileSync(
    join(sandbox.configDir, 'opencode.json'),
    JSON.stringify({ $schema: 'https://opencode.ai/config.json', plugins }, null, 2),
  )
  writeFileSync(
    join(sandbox.project, 'opencode.json'),
    JSON.stringify({ $schema: 'https://opencode.ai/config.json' }, null, 2),
  )
}

function hostEnv(sandbox) {
  const env = { ...process.env }
  for (const key of [
    'OPENCODE_PASSWORD',
    'OPENCODE_SERVER_PASSWORD',
    'OPENCODE_CONFIG',
    'OPENCODE_CONFIG_CONTENT',
    'OPENCODE_CONFIG_DIR',
    'OPENCODE_ENABLE_EXA',
    'OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS',
  ]) {
    delete env[key]
  }
  env.HOME = sandbox.home
  env.XDG_CONFIG_HOME = sandbox.configHome
  env.XDG_DATA_HOME = sandbox.dataHome
  env.XDG_STATE_HOME = sandbox.stateHome
  env.XDG_CACHE_HOME = sandbox.cacheHome
  // The host can resolve its config root from the passwd entry rather than
  // `$HOME`. Pin both override hooks so a machine-level config cannot leak in.
  env.OPENCODE_CONFIG_DIR = sandbox.configDir
  env.OPENCODE_CONFIG = join(sandbox.configDir, 'opencode.json')
  return env
}

async function startHost(bin, sandbox) {
  const port = await freePort()
  const child = spawn(bin, ['serve', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: sandbox.project,
    env: hostEnv(sandbox),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => {
    stdout += String(chunk)
  })
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk)
  })
  const diagnose = () =>
    `host pid ${child.pid} stdout=${JSON.stringify(stdout.slice(-800))} stderr=${JSON.stringify(
      stderr.slice(-800),
    )}`

  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        resolve()
      }, 2000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      child.kill('SIGTERM')
    })
  }

  try {
    const deadline = Date.now() + HOST_TIMEOUT_MS
    let password
    while (!password && Date.now() < deadline) {
      password = /server password (\S+)/.exec(stdout)?.[1]
      if (!password) await delay(100)
    }
    if (!password) throw new Error(`host did not print a password (${diagnose()})`)

    const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`
    const headers = {
      'content-type': 'application/json',
      authorization,
      accept: 'application/json',
      'x-opencode-directory': encodeURIComponent(sandbox.project),
    }
    const request = async (method, path, body) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(HOST_TIMEOUT_MS),
      })
      const text = await response.text()
      if (!response.ok) {
        throw new Error(`${method} ${path} -> HTTP ${response.status}: ${text.slice(0, 400)}`)
      }
      return text === '' ? undefined : JSON.parse(text)
    }

    // Creating a session materialises the instance and loads its plugins.
    const created = await request('POST', '/api/session', { title: 'pantheon-acceptance' })
    if (typeof created?.data?.id !== 'string') throw new Error('host did not create a session')
    return { request, stop, diagnose }
  } catch (error) {
    await stop()
    throw new Error(`${String(error)}; ${diagnose()}`)
  }
}

async function waitForProof(sandbox) {
  const deadline = Date.now() + 12_000
  let lastError
  while (Date.now() < deadline) {
    if (existsSync(sandbox.proofFile)) {
      try {
        const proof = JSON.parse(readFileSync(sandbox.proofFile, 'utf8'))
        assert.equal(proof.error, undefined, `probe failed: ${proof.error}`)
        assert.ok(Array.isArray(proof.names), 'probe reported no tool list')
        return proof
      } catch (error) {
        lastError = error
      }
    }
    await delay(100)
  }
  throw new Error(`probe plugin never reported ctx.tool.list() (${String(lastError)})`)
}

async function startSandbox({ bin, scratchBase, label, pluginPath }) {
  const sandbox = makeSandbox(scratchBase, label)
  writeProbe(sandbox)
  writeConfig(sandbox, pluginPath ? [pluginPath, './plugins/probe'] : ['./plugins/probe'])
  try {
    const host = await startHost(bin, sandbox)
    const config = await host.request('GET', '/api/config')
    return { sandbox, config, ...host }
  } catch (error) {
    rmSync(sandbox.root, { recursive: true, force: true })
    throw error
  }
}

export async function run(ctx) {
  const bin = process.env.PANTHEON_ACCEPTANCE_OPENCODE_BIN || 'opencode'
  if (!ctx.hostEnabled) {
    ctx.record.skip(
      'host loads the plugin and exposes the 2.7.0 tool surfaces',
      'opt-in not enabled: set PANTHEON_ACCEPTANCE_HOST=1',
    )
    return
  }

  const version = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 15_000 })
  if (version.error || version.status !== 0) {
    ctx.record.skip(
      'host loads the plugin and exposes the 2.7.0 tool surfaces',
      `host binary not usable: ${bin} (${version.error?.message ?? `status ${version.status}`})`,
    )
    return
  }
  const hostVersion = String(version.stdout).trim()

  let positive
  let negative
  try {
    // The plugin entry is the repository's own `src/plugin` directory.
    const repoPlugin = join(ctx.repoRoot, 'src', 'plugin')
    positive = await startSandbox({
      bin,
      scratchBase: ctx.scratchBase,
      label: 'positive',
      pluginPath: repoPlugin,
    })
    const positiveProof = await waitForProof(positive.sandbox)

    ctx.record.assertion(`host binary reports ${hostVersion || 'a version'}`, () => {
      assert.match(hostVersion, /\bv?\d+\.\d+\.\d+\b/, 'host version must be a semantic version')
    })

    ctx.record.assertion('every reachable host config source is inside the sandbox', () => {
      assert.ok(Array.isArray(positive.config), 'host returned no config sources')
      assert.ok(positive.config.length > 0, 'host reported no config sources')
      const outside = positive.config
        .map((source) => String(source.path ?? ''))
        .filter((path) => !path.startsWith(positive.sandbox.root))
      assert.deepEqual(outside, [], 'host read a config source outside the sandbox')
    })

    ctx.record.assertion('host loads the repository plugin and exposes 2.7.0 tool surfaces', () => {
      for (const name of REQUIRED_TOOLS) {
        assert.ok(positiveProof.names.includes(name), `missing ${name}`)
      }
      const pantheonTools = positiveProof.names.filter((name) => name.startsWith('pantheon_'))
      assert.ok(
        pantheonTools.length >= 4,
        `expected at least four pantheon_* tools, saw ${pantheonTools.join(', ')}`,
      )
      assert.equal(
        positiveProof.directory,
        positive.sandbox.project,
        'probe ran against the wrong project directory',
      )
    })

    negative = await startSandbox({
      bin,
      scratchBase: ctx.scratchBase,
      label: 'negative',
      pluginPath: null,
    })
    const negativeProof = await waitForProof(negative.sandbox)

    ctx.record.control(
      'without the Pantheon plugin, the same probe sees no pantheon_* tools',
      () => {
        const pantheonTools = negativeProof.names.filter((name) => name.startsWith('pantheon_'))
        assert.ok(
          pantheonTools.length > 0,
          'the plugin was removed, so the presence assertion must go RED',
        )
      },
      /presence assertion must go RED/,
    )
  } finally {
    await positive?.stop?.()
    await negative?.stop?.()
    if (positive) rmSync(positive.sandbox.root, { recursive: true, force: true })
    if (negative) rmSync(negative.sandbox.root, { recursive: true, force: true })
  }
}
