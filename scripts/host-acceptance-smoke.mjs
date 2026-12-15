#!/usr/bin/env node
/**
 * host-acceptance-smoke.mjs — non-interactive OpenCode host-leg smoke.
 *
 * Proves, in a real host environment, that (1) an `opencode` binary is
 * locatable and runnable, (2) the binary starts under a pseudo-TTY via
 * `script(1)`, and (3) `opencode serve` loads this repository's plugin and
 * creates a session — all with stdin closed (`/dev/null` semantics), bounded
 * timeouts, and no prompts. `--full` additionally runs the complete 2.7.0
 * acceptance suite in host mode (`dev/tests/2.7.0/run-acceptance.mjs`).
 *
 * Honesty contract (mirrors the acceptance runner):
 *   - binary missing      -> DEPENDENCY_MISSING, exit 1. Never a fake PASS.
 *   - `script` unavailable -> SKIP-TTY-UNAVAILABLE, exit 1. Never a PASS.
 *   - any leg failing     -> RESULT: FAIL, exit 1.
 *   - RESULT: PASS requires every leg to PASS.
 *
 * Required environment:
 *   OPENCODE_BIN                      absolute or PATH-relative opencode
 *                                     binary (highest precedence).
 *   PANTHEON_ACCEPTANCE_OPENCODE_BIN  legacy fallback, shared with
 *                                     dev/tests/2.7.0/run-acceptance.mjs.
 *   PATH                              must contain `opencode` (when no env
 *                                     override is set) and `script` for the
 *                                     TTY leg.
 *   PANTHEON_HOST_SMOKE_TIMEOUT_MS    serve/health wait bound (default 30000).
 *   PANTHEON_HOST_SMOKE_FULL=1        same as --full.
 *   PANTHEON_HOST_SMOKE_FULL_TIMEOUT_MS  --full acceptance bound (default 600000).
 *   PANTHEON_ACCEPTANCE_TMP           scratch base (default /tmp/opencode).
 *
 * Usage:
 *   node scripts/host-acceptance-smoke.mjs [--full]
 *   npm run test:acceptance:host
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  accessSync,
  constants,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRATCH_BASE = process.env.PANTHEON_ACCEPTANCE_TMP || '/tmp/opencode'

function isExecutableFile(path) {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function lookupOnPath(command, pathValue) {
  if (command.includes('/')) return isExecutableFile(command) ? command : null
  for (const dir of String(pathValue).split(delimiter)) {
    if (dir === '') continue
    const candidate = join(dir, command)
    if (isExecutableFile(candidate)) return candidate
  }
  return null
}

/**
 * Resolve the opencode binary: OPENCODE_BIN, then the legacy
 * PANTHEON_ACCEPTANCE_OPENCODE_BIN, then `opencode` on PATH.
 * Returns `{ requested, binary, source }`; `binary` is null when missing.
 */
export function resolveOpencodeBinary(env = process.env) {
  const fromOpenCodeBin = typeof env.OPENCODE_BIN === 'string' ? env.OPENCODE_BIN.trim() : ''
  const fromLegacy =
    typeof env.PANTHEON_ACCEPTANCE_OPENCODE_BIN === 'string'
      ? env.PANTHEON_ACCEPTANCE_OPENCODE_BIN.trim()
      : ''
  if (fromOpenCodeBin !== '') {
    return {
      requested: fromOpenCodeBin,
      binary: lookupOnPath(fromOpenCodeBin, env.PATH ?? ''),
      source: 'OPENCODE_BIN',
    }
  }
  if (fromLegacy !== '') {
    return {
      requested: fromLegacy,
      binary: lookupOnPath(fromLegacy, env.PATH ?? ''),
      source: 'PANTHEON_ACCEPTANCE_OPENCODE_BIN',
    }
  }
  return {
    requested: 'opencode',
    binary: lookupOnPath('opencode', env.PATH ?? ''),
    source: 'PATH',
  }
}

/** Locate util-linux `script(1)` for the pseudo-TTY leg, or null. */
export function detectTtyRunner(pathValue = process.env.PATH ?? '') {
  return lookupOnPath('script', pathValue)
}

function boundedInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

function oneLine(value, max = 400) {
  const flat = String(value).replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

function tailLines(text, count) {
  const lines = String(text)
    .split('\n')
    .filter((line) => line.trim() !== '')
  return lines.slice(-count).join('\n')
}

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

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

function runTtySmoke(binary, scriptPath, timeoutMs) {
  const result = spawnSync(scriptPath, ['-qec', `${shellQuote(binary)} --version`, '/dev/null'], {
    encoding: 'utf8',
    timeout: timeoutMs,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 1024 * 1024,
  })
  if (result.error) return { ok: false, detail: oneLine(result.error.message) }
  if (result.status !== 0) {
    return {
      ok: false,
      detail: oneLine(result.stderr || result.stdout || `script exited ${result.status}`),
    }
  }
  return { ok: true, detail: oneLine(result.stdout) || 'binary ran under pseudo-TTY' }
}

async function runServeProbe(binary, timeoutMs) {
  mkdirSync(SCRATCH_BASE, { recursive: true })
  const root = mkdtempSync(join(SCRATCH_BASE, 'pantheon-host-smoke-'))
  const sandbox = {
    root,
    home: join(root, 'home'),
    configHome: join(root, 'xdg-config'),
    configDir: join(root, 'xdg-config', 'opencode'),
    project: join(root, 'project'),
  }
  for (const dir of [sandbox.home, sandbox.configDir, sandbox.project]) {
    mkdirSync(dir, { recursive: true })
  }
  writeFileSync(
    join(sandbox.configDir, 'opencode.json'),
    JSON.stringify(
      { $schema: 'https://opencode.ai/config.json', plugins: [join(REPO, 'src', 'plugin')] },
      null,
      2,
    ),
    'utf8',
  )
  writeFileSync(
    join(sandbox.project, 'opencode.json'),
    JSON.stringify({ $schema: 'https://opencode.ai/config.json' }, null, 2),
    'utf8',
  )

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
  env.XDG_DATA_HOME = join(root, 'xdg-data')
  env.XDG_STATE_HOME = join(root, 'xdg-state')
  env.XDG_CACHE_HOME = join(root, 'xdg-cache')
  env.OPENCODE_CONFIG_DIR = sandbox.configDir
  env.OPENCODE_CONFIG = join(sandbox.configDir, 'opencode.json')

  const port = await freePort()
  const child = spawn(binary, ['serve', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: sandbox.project,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => {
    stdout = (stdout + String(chunk)).slice(-8192)
  })
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + String(chunk)).slice(-8192)
  })
  const diagnose = () =>
    `host pid ${child.pid} stdout=${JSON.stringify(stdout.slice(-500))} stderr=${JSON.stringify(stderr.slice(-500))}`
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    await new Promise((done) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        done()
      }, 2000)
      child.once('exit', () => {
        clearTimeout(timer)
        done()
      })
      child.kill('SIGTERM')
    })
  }

  try {
    const deadline = Date.now() + timeoutMs
    let password
    while (!password && Date.now() < deadline) {
      password = /server password (\S+)/.exec(stdout)?.[1]
      if (!password) {
        if (child.exitCode !== null || child.signalCode !== null) break
        await delay(100)
      }
    }
    if (!password) throw new Error(`host did not print a password (${diagnose()})`)

    const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`
    const response = await fetch(`http://127.0.0.1:${port}/api/session`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization,
        accept: 'application/json',
        'x-opencode-directory': encodeURIComponent(sandbox.project),
      },
      body: JSON.stringify({ title: 'pantheon-host-smoke' }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await response.text()
    if (!response.ok) {
      throw new Error(`POST /api/session -> HTTP ${response.status}: ${text.slice(0, 400)}`)
    }
    const created = text === '' ? undefined : JSON.parse(text)
    if (typeof created?.data?.id !== 'string') {
      throw new Error('host did not create a session')
    }
    return { ok: true, detail: `session ${created.data.id} created with repo plugin loaded` }
  } catch (error) {
    return {
      ok: false,
      detail: oneLine(`${error instanceof Error ? error.message : String(error)}; ${diagnose()}`),
    }
  } finally {
    await stop()
    rmSync(root, { recursive: true, force: true })
  }
}

function runAcceptanceFull(binary, timeoutMs) {
  const runner = join(REPO, 'dev', 'tests', '2.7.0', 'run-acceptance.mjs')
  const result = spawnSync(process.execPath, [runner], {
    cwd: REPO,
    env: {
      ...process.env,
      PANTHEON_ACCEPTANCE_HOST: '1',
      PANTHEON_ACCEPTANCE_OPENCODE_BIN: binary,
    },
    encoding: 'utf8',
    timeout: timeoutMs,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  })
  const tail = tailLines(`${result.stdout ?? ''}\n${result.stderr ?? ''}`, 25)
  if (result.error) return { ok: false, detail: `${oneLine(result.error.message)}\n${tail}` }
  return {
    ok: result.status === 0,
    detail: `run-acceptance exited ${result.status}\n${tail}`,
  }
}

async function main() {
  const args = process.argv.slice(2)
  const unknown = args.filter((arg) => arg !== '--full' && arg !== '--help' && arg !== '-h')
  if (unknown.length > 0 || args.includes('--help') || args.includes('-h')) {
    console.log('usage: node scripts/host-acceptance-smoke.mjs [--full]')
    console.log('env: OPENCODE_BIN | PANTHEON_ACCEPTANCE_OPENCODE_BIN | PATH(opencode, script)')
    process.exitCode = unknown.length > 0 ? 2 : 0
    return
  }

  const legs = []
  const record = (leg, status, detail) => {
    legs.push({ leg, status, detail })
    console.log(`${status} ${leg}${detail ? ` — ${detail}` : ''}`)
  }

  const resolved = resolveOpencodeBinary()
  if (resolved.binary === null) {
    console.log(
      `DEPENDENCY_MISSING: opencode binary not found (requested: ${resolved.requested}, source: ${resolved.source})`,
    )
    console.log('Install OpenCode (see docs/INSTALLATION.md) or point OPENCODE_BIN at a binary:')
    console.log('  OPENCODE_BIN=/path/to/opencode node scripts/host-acceptance-smoke.mjs')
    console.log('RESULT: FAIL (dependency missing — never a PASS)')
    process.exitCode = 1
    return
  }
  const binary = resolved.binary
  console.log(`host smoke: binary=${binary} (source: ${resolved.source})`)

  const version = spawnSync(binary, ['--version'], {
    encoding: 'utf8',
    timeout: 15_000,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 1024 * 1024,
  })
  if (version.error || version.status !== 0) {
    record(
      'version',
      'FAIL',
      oneLine(version.error?.message ?? version.stderr ?? `status ${version.status}`),
    )
    console.log('RESULT: FAIL')
    process.exitCode = 1
    return
  }
  record('version', 'PASS', oneLine(version.stdout) || String(version.status))

  const scriptPath = detectTtyRunner()
  if (scriptPath === null) {
    record(
      'tty',
      'SKIP-TTY-UNAVAILABLE',
      'util-linux `script` not on PATH — install util-linux or run inside a real TTY; never counted as PASS',
    )
  } else {
    const tty = runTtySmoke(binary, scriptPath, 15_000)
    record('tty', tty.ok ? 'PASS' : 'FAIL', tty.detail)
  }

  const serveTimeoutMs = boundedInt(process.env.PANTHEON_HOST_SMOKE_TIMEOUT_MS, 30_000)
  const serve = await runServeProbe(binary, serveTimeoutMs)
  record('serve', serve.ok ? 'PASS' : 'FAIL', serve.detail)

  const fullRequested = args.includes('--full') || process.env.PANTHEON_HOST_SMOKE_FULL === '1'
  if (fullRequested) {
    const fullTimeoutMs = boundedInt(process.env.PANTHEON_HOST_SMOKE_FULL_TIMEOUT_MS, 600_000)
    const full = runAcceptanceFull(binary, fullTimeoutMs)
    record('acceptance-full', full.ok ? 'PASS' : 'FAIL', full.detail)
  }

  const failed = legs.some((entry) => entry.status === 'FAIL')
  const skipped = legs.some((entry) => entry.status.startsWith('SKIP'))
  if (failed) {
    console.log('RESULT: FAIL')
    process.exitCode = 1
    return
  }
  if (skipped) {
    console.log('RESULT: INCOMPLETE (a SKIP-TTY-UNAVAILABLE is never a PASS)')
    process.exitCode = 1
    return
  }
  console.log(`scratch used: ${tmpdir()} (host sandboxes under ${SCRATCH_BASE})`)
  console.log('RESULT: PASS')
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isDirectRun) {
  await main()
}
