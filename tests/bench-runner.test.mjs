/**
 * bench-runner.test.mjs — TDD contract tests for bench/lib/runner.mjs
 * (beta-10 latency slice, Phase 0 baseline harness).
 *
 * Locked contracts:
 *   - resolveBenchEnv isolates the child WITHOUT touching the host process env:
 *     strips stale session/config-override vars and points XDG_CONFIG_HOME at
 *     the bench shadow config dir, preserving everything else
 *   - runOnce measures wall time, parses NDJSON events, and records a TIMEOUT
 *     as a failed run (kills the child) — a timed-out child can never count as
 *     a completed run
 *   - the spawned command is exactly [opencode, run, --format, json,
 *     --standalone, --auto, --archived, --log-level, debug, --agent, zeus,
 *     --title, …, --model, …, <prompt>] (non-interactive, no shell
 *     interpolation)
 *   - hostSupportsArchived gates the CLI preflight: `--archived` is always
 *     passed, so a host below 2.2.6 must be refused instead of measured
 *
 * Run: node --test tests/bench-runner.test.mjs
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'

const {
  extractSessionId,
  hostSupportsArchived,
  MIN_ARCHIVED_HOST_VERSION,
  parseHostVersion,
  resolveBenchEnv,
  runOnce,
} = await import('../bench/lib/runner.mjs')

// ─── host preflight ─────────────────────────────────────────────────────

test('hostSupportsArchived refuses a host below the --archived floor', () => {
  assert.equal(MIN_ARCHIVED_HOST_VERSION, '2.2.6')
  // Below the floor: the unknown flag would make every run incomplete.
  assert.equal(hostSupportsArchived('2.2.5'), false)
  assert.equal(hostSupportsArchived('v2.1.3'), false)
  assert.equal(hostSupportsArchived('1.18.33'), false)
  // At or above it, including a prerelease suffix (shape floor, not a channel gate).
  assert.equal(hostSupportsArchived('2.2.6'), true)
  assert.equal(hostSupportsArchived('2.3.2'), true)
  assert.equal(hostSupportsArchived('2.5.0-beta.1'), true)
  // Unparseable is NOT optimistically true: the bench cannot verify the floor.
  assert.equal(hostSupportsArchived(''), false)
  assert.equal(hostSupportsArchived(undefined), false)
  assert.equal(hostSupportsArchived('unknown'), false)
})

test('parseHostVersion prefers the opencode-labelled version over earlier triplets', () => {
  // A wrapper/node banner line before the real version must not be mistaken
  // for the host: 22.1.0 would false-accept any floor.
  assert.deepEqual(parseHostVersion('node 22.1.0\nopencode v2.5.0'), [2, 5, 0])
  assert.equal(hostSupportsArchived('node 22.1.0\nopencode v2.1.0'), false)
  assert.deepEqual(parseHostVersion('wrapper banner ready\nopencode v2.5.0'), [2, 5, 0])
  assert.deepEqual(parseHostVersion('junk 9.9.9 numbers 1.2.3\nopencode 2.5.0'), [2, 5, 0])
  assert.deepEqual(parseHostVersion('OPENCODE V2.5.0'), [2, 5, 0])
})

test('parseHostVersion tolerates suffixes and falls back to the first triplet', () => {
  assert.deepEqual(parseHostVersion('opencode v2.5.0-beta.1'), [2, 5, 0])
  assert.deepEqual(parseHostVersion('2.2.6-beta.1'), [2, 2, 6])
  assert.deepEqual(parseHostVersion('v2.2.6'), [2, 2, 6])
  assert.deepEqual(parseHostVersion('2.5.0 (node 22.1.0)'), [2, 5, 0])
  assert.equal(parseHostVersion(''), null)
  assert.equal(parseHostVersion(undefined), null)
  assert.equal(parseHostVersion('no version here'), null)
})

test('hostSupportsArchived accepts the exact `opencode --version` output shape', () => {
  // The real CLI prints a product prefix, not bare semver:
  //   $ opencode --version
  //   opencode v2.5.0
  // This exact shape is what reaches the preflight, so it must pass.
  assert.equal(hostSupportsArchived('opencode v2.5.0'), true)
  assert.equal(hostSupportsArchived('opencode v2.5.0\n'), true)
  assert.equal(hostSupportsArchived('opencode v2.2.6'), true)
  assert.equal(hostSupportsArchived('opencode v2.2.5'), false)
  assert.equal(hostSupportsArchived('opencode v2.2.6-beta.1'), true)
  // Same shape with an extra suffix stays parseable; junk stays unparseable.
  assert.equal(hostSupportsArchived('opencode v2.5.0 (node 22.1.0)'), true)
  assert.equal(hostSupportsArchived('opencode unknown'), false)
})

// ─── resolveBenchEnv ─────────────────────────────────────────────────────

test('resolveBenchEnv strips stale session/config vars and pins the shadow config dir', () => {
  const host = {
    PATH: '/usr/bin:/bin',
    OPENCODE_SESSION_ID: 'ses_stale',
    OPENCODE_CONFIG: '/host/config.json',
    OPENCODE_CONFIG_CONTENT: '{"plugins":["host"]}',
    OPENCODE_CONFIG_DIR: '/host/cfgdir',
    XDG_CONFIG_HOME: '/home/user/.config',
    PWD: '/home/ils15/pantheon',
    OLDPWD: '/home/user',
    HOME: '/home/user',
  }
  const env = resolveBenchEnv(host, { configDir: '/sandbox/shadow-config', cwd: '/sandbox/run-1' })
  assert.equal('OPENCODE_SESSION_ID' in env, false, 'stale session id must not leak into the run')
  assert.equal('OPENCODE_CONFIG' in env, false, 'host config file override must not leak')
  assert.equal(
    'OPENCODE_CONFIG_CONTENT' in env,
    false,
    'host config content override must not leak',
  )
  assert.equal('OPENCODE_CONFIG_DIR' in env, false, 'host config dir override must not leak')
  assert.equal('OLDPWD' in env, false, 'stale OLDPWD must not leak')
  assert.equal(env.XDG_CONFIG_HOME, '/sandbox/shadow-config')
  assert.equal(
    env.PWD,
    '/sandbox/run-1',
    'PWD must match the run dir or workspace resolution breaks',
  )
  assert.equal(env.PATH, '/usr/bin:/bin')
  assert.equal(env.HOME, '/home/user')
})

test('resolveBenchEnv never mutates the host env object', () => {
  const host = { PATH: '/bin', OPENCODE_SESSION_ID: 'ses_stale' }
  resolveBenchEnv(host, { configDir: '/sandbox/shadow-config', cwd: '/sandbox/run-1' })
  assert.deepEqual(host, { PATH: '/bin', OPENCODE_SESSION_ID: 'ses_stale' })
})

// ─── spawn contract ──────────────────────────────────────────────────────

test('runOnce spawns opencode run non-interactively with json format, auto-approve and model pin', async () => {
  const calls = []
  const fakeSpawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts })
    return {
      stdout: '{"type":"step_start","sessionID":"ses_1"}\n',
      stderr: '',
      exitCode: 0,
      killed: false,
    }
  }
  const result = await runOnce({
    cwd: '/sandbox/run-1',
    prompt: 'hello',
    model: 'p/m',
    timeoutMs: 5_000,
    spawn: fakeSpawn,
  })
  assert.equal(calls.length, 1)
  const { cmd, args, opts } = calls[0]
  assert.equal(cmd, 'opencode')
  assert.equal(args[0], 'run')
  assert.equal(args[1], '--format')
  assert.equal(args[2], 'json')
  assert.equal(args[3], '--standalone')
  assert.equal(args[4], '--auto')
  // `--archived` keeps a measured session out of the host's session lists; the
  // harness shares the global opencode.db, so an unarchived run is user-visible
  // noise. Host >= 2.2.6 only — this harness is a scripted, repo-owned run.
  assert.equal(args[5], '--archived')
  assert.equal(args[6], '--log-level')
  assert.equal(args[7], 'debug')
  assert.equal(args[8], '--agent')
  assert.equal(args[9], 'zeus')
  assert.equal(args.join(' ').includes('--model p/m'), true)
  assert.equal(args.at(-1), 'hello', 'prompt rides as the final positional argument')
  assert.equal(opts.cwd, '/sandbox/run-1')
  assert.equal(result.exitCode, 0)
  assert.equal(result.timedOut, false)
  assert.ok(result.wallMs >= 0)
})

test('runOnce measures elapsed wall time with its monotonic clock', async () => {
  const ticks = [100, 101, 145]
  const result = await runOnce({
    cwd: '/sandbox/run-clock',
    prompt: 'hello',
    model: 'p/m',
    timeoutMs: 5_000,
    spawn: () => ({ stdout: '', stderr: '', exitCode: 0, killed: false }),
    monotonicNow: () => ticks.shift(),
  })
  assert.equal(result.wallMs, 45)
})

test('runOnce honors the explicitly selected specialist root agent', async () => {
  let argsSeen
  await runOnce({
    cwd: '/sandbox/run-talos',
    prompt: 'hello',
    model: 'p/m',
    agent: 'talos',
    timeoutMs: 5_000,
    spawn: (_cmd, args) => {
      argsSeen = args
      return { stdout: '', stderr: '', exitCode: 0, killed: false }
    },
  })
  const agentIndex = argsSeen.indexOf('--agent')
  assert.notEqual(agentIndex, -1)
  assert.equal(argsSeen[agentIndex + 1], 'talos')
})

test('runOnce parses NDJSON events and extractSessionId picks the first sessionID', async () => {
  const result = await runOnce({
    cwd: '/sandbox/run-2',
    prompt: 'hello',
    model: 'p/m',
    timeoutMs: 5_000,
    spawn: () => ({
      stdout:
        '{"type":"step_start","sessionID":"ses_a"}\nnot json at all\n{"type":"step_finish","sessionID":"ses_a"}\n',
      stderr: '',
      exitCode: 0,
      killed: false,
    }),
  })
  assert.equal(result.events.length, 2)
  assert.equal(extractSessionId(result.events), 'ses_a')
})

test('a timed-out child is killed and the run is marked timedOut (never completed)', async () => {
  let killed = false
  const slowSpawn = () => ({
    stdout: '',
    stderr: '',
    exitCode: null,
    killed: false,
    onKill: () => {
      killed = true
    },
  })
  const result = await runOnce({
    cwd: '/sandbox/run-3',
    prompt: 'hello',
    model: 'p/m',
    timeoutMs: 10,
    spawn: slowSpawn,
  })
  assert.equal(result.timedOut, true)
  assert.equal(killed, true, 'runOnce must kill the hung child')
})

test('a non-zero exit is surfaced as a failed exit code, events still collected', async () => {
  const result = await runOnce({
    cwd: '/sandbox/run-4',
    prompt: 'hello',
    model: 'p/m',
    timeoutMs: 5_000,
    spawn: () => ({
      stdout: '{"type":"error","sessionID":"ses_b"}\n',
      stderr: 'boom',
      exitCode: 1,
      killed: false,
    }),
  })
  assert.equal(result.exitCode, 1)
  assert.equal(result.stderrTail, 'boom')
  assert.equal(extractSessionId(result.events), 'ses_b')
})
