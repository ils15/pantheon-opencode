/**
 * bench/lib/runner.mjs — non-interactive `opencode run` execution for the
 * beta-10 latency baseline harness (Phase 0).
 *
 * Contract highlights (locked by tests/bench-runner.test.mjs):
 *   - the child is spawned NON-interactively: `opencode run --format json
 *     --standalone --auto --archived --log-level debug --agent <selected>
 *     --title … --model <model> <prompt>` — no shell, the prompt rides as the
 *     final positional argument. Two flags are REQUIRED, not cosmetic:
 *       · `--log-level debug` — observed on opencode 2.0.27, the V2 tool-hook
 *         registration only completes under debug logging (without it the
 *         session runs with tools but the plugin's execute.before/after hooks
 *         never fire — reproducible 4/4 vs 0/2)
 *       · `--agent zeus` — headless runs without an agent create sessions with
 *         agent=NULL and the V2 delegation policy then denies EVERY subagent
 *         spawn ("caller or target is not allowed"), which is NOT the user's
 *         real profile (the TUI starts sessions on the default agent)
 *   - resolveBenchEnv never mutates the host env; it strips stale session and
 *     config-override vars and points XDG_CONFIG_HOME at the bench shadow
 *     config dir (built by the CLI: host content, repo plugin pinned)
 *   - a timed-out child is killed and the run is recorded with timedOut=true;
 *     completion semantics are decided later by aggregate.runIsCompleted
 *   - `--archived` (host >= 2.2.6) keeps each measured session out of the host's
 *     session lists. The bench shares the global `opencode.db` on purpose (it is
 *     the auth source), so without the flag every benchmark run would appear as a
 *     real session in the user's UI. The flag is unconditional here, so the CLI
 *     REFUSES to start on a host below {@link MIN_ARCHIVED_HOST_VERSION} with one
 *     explicit preflight message (see `hostSupportsArchived`) — and refuses with
 *     a DIFFERENT message when `opencode --version` cannot be parsed at all (the
 *     floor is unverified, not violated): an unknown flag would otherwise make
 *     every run incomplete, and dropping the flag silently would pollute the
 *     user's session lists.
 *
 * @module bench/lib/runner
 */

import { spawn as nodeSpawn } from 'node:child_process'
import { performance } from 'node:perf_hooks'

const TAIL_CHARS = 2000

/**
 * The oldest OpenCode host that accepts `opencode run --archived`. Below it the
 * flag is unknown and EVERY run would be recorded incomplete, so the CLI
 * refuses to start instead of measuring nothing.
 */
export const MIN_ARCHIVED_HOST_VERSION = '2.2.6'

/**
 * Extract the semantic version triplet from a reported OpenCode version.
 *
 * The input is the RAW output of `opencode --version`, which is not a bare
 * semver: the real CLI prints a product prefix — `opencode v2.5.0`. Matching is
 * therefore unanchored instead of `^v?\d+\.\d+\.\d+`, which rejected the real
 * string and made the preflight refuse a supported host.
 *
 * The OpenCode-labelled triplet wins when present: wrapper banners can put
 * other version-like numbers first (`node 22.1.0\nopencode v2.5.0`), and
 * taking the first triplet would false-accept a below-floor host. Only when
 * the banner carries no `opencode` version at all does the first triplet
 * serve as the fallback. Tolerates the observed shapes: `opencode v2.5.0`,
 * `v2.2.6`, `2.2.6`, `2.2.6-beta.1`, `2.5.0 (node 22.1.0)`. Anything without a
 * triplet is `null` — never a guess.
 *
 * @param {unknown} version
 * @returns {[number, number, number] | null}
 */
export function parseHostVersion(version) {
  const text = String(version ?? '').trim()
  const match = /opencode\s+v?(\d+)\.(\d+)\.(\d+)/i.exec(text) ?? /(\d+)\.(\d+)\.(\d+)/.exec(text)
  if (match === null) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/**
 * Whether a reported OpenCode version supports `run --archived`.
 *
 * Pure and exported so the preflight is testable without spawning the CLI. An
 * unparseable version returns `false`: the bench cannot verify the floor, and
 * guessing "probably fine" is how a whole run set ends up incomplete. Callers
 * that report the refusal must DISTINGUISH "below the floor" from "could not be
 * verified" (`parseHostVersion(...) === null`) — different diagnosis, different
 * user action.
 *
 * @param {unknown} version
 * @returns {boolean}
 */
export function hostSupportsArchived(version) {
  const parsed = parseHostVersion(version)
  if (parsed === null) return false
  const minimum = MIN_ARCHIVED_HOST_VERSION.split('.').map(Number)
  for (let index = 0; index < 3; index += 1) {
    if (parsed[index] !== minimum[index]) return parsed[index] > minimum[index]
  }
  return true
}

/**
 * Build the child env for one bench run.
 *
 * - OPENCODE_SESSION_ID: a stale value would attach the run to a foreign
 *   session — always stripped.
 * - OPENCODE_CONFIG / OPENCODE_CONFIG_CONTENT / OPENCODE_CONFIG_DIR: host
 *   config overrides would race the bench shadow config — always stripped.
 * - XDG_CONFIG_HOME: pointed at the bench shadow config dir, so the private
 *   (`--standalone`) server loads the REPO plugin from the shadow opencode.json
 *   instead of the globally installed copy (config merge is additive, so
 *   pinning plugins inside a shadow dir — not a config override — is what
 *   guarantees the instrumented plugin is the one that registers its hooks).
 * - PWD/OLDPWD: the host shell's PWD would disagree with the spawn cwd, and
 *   project/workspace resolution that consults PWD would resolve the run to
 *   the WRONG directory (observed: sessions attributed to the repo). PWD is
 *   pinned to the run directory and OLDPWD dropped.
 * - OPENCODE_DB is deliberately NOT set: provider credentials live in the
 *   global opencode.db `credential` table, and the collector scopes sessions
 *   by their unique sessionID — the global db is both the auth source and the
 *   metric source, read STRICTLY read-only.
 * Everything else is inherited verbatim (provider auth, PATH, proxy…).
 */
export function resolveBenchEnv(hostEnv, { configDir, cwd }) {
  const env = { ...hostEnv }
  delete env.OPENCODE_SESSION_ID
  delete env.OPENCODE_CONFIG
  delete env.OPENCODE_CONFIG_CONTENT
  delete env.OPENCODE_CONFIG_DIR
  delete env.OLDPWD
  env.XDG_CONFIG_HOME = configDir
  env.PWD = cwd
  return env
}

/** NDJSON stdout → event objects (non-JSON lines skipped, never thrown). */
export function parseEvents(stdout) {
  const events = []
  for (const line of String(stdout ?? '').split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    try {
      events.push(JSON.parse(trimmed))
    } catch {
      // progress/noise lines are expected — ignore
    }
  }
  return events
}

/** First sessionID found across the NDJSON events, or null. */
export function extractSessionId(events) {
  for (const event of events) {
    if (event && typeof event === 'object' && typeof event.sessionID === 'string') {
      return event.sessionID
    }
  }
  return null
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Default spawn adapter: resolves an {stdout, stderr, exitCode, timedOut,
 * killed} handle when the child closes. SIGKILLs the child after timeoutMs.
 */
function spawnAndWait({ cmd, args, cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    const child = nodeSpawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill('SIGKILL')
      } catch {
        // already gone
      }
    }, timeoutMs)
    child.stdout?.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr?.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ stdout, stderr, exitCode: null, timedOut, killed: false })
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ stdout, stderr, exitCode: code, timedOut, killed: child.killed || timedOut })
    })
  })
}

/**
 * Run ONE non-interactive bench run and measure its wall time.
 *
 * `spawn` is injectable for tests: either a function returning a promise of
 * the result handle (async path) or a synchronous handle
 * {stdout, stderr, exitCode, killed, onKill?} whose completion is polled up
 * to timeoutMs (stub path — onKill fires instead of a real signal).
 */
export async function runOnce({
  cwd,
  prompt,
  model,
  title,
  timeoutMs,
  env,
  spawn,
  agent = 'zeus',
  monotonicNow = () => performance.now(),
}) {
  const args = [
    'run',
    '--format',
    'json',
    '--standalone',
    '--auto',
    // Keep the measured session out of the host's session lists: this harness
    // intentionally shares the global opencode.db, so a benchmark session would
    // otherwise look like a real one. Host >= 2.2.6 (see the module header).
    '--archived',
    '--log-level',
    'debug',
    '--agent',
    agent,
    '--title',
    title ?? 'pantheon-bench',
    '--model',
    model,
    prompt,
  ]
  // setTimeout uses a monotonic clock, so elapsed time must too. Date.now can
  // jump when the system clock is adjusted and otherwise misreports timeouts.
  const startedAt = monotonicNow()
  let result
  if (typeof spawn === 'function') {
    const handle = spawn('opencode', args, { cwd, env })
    if (handle && typeof handle.then === 'function') {
      result = await handle
    } else {
      // Synchronous stub handle: poll for an exit code until the timeout.
      const deadline = monotonicNow() + timeoutMs
      while (handle.exitCode === null && monotonicNow() < deadline) {
        await sleep(5)
      }
      if (handle.exitCode === null) {
        handle.timedOut = true
        handle.onKill?.()
      }
      result = handle
    }
  } else {
    result = await spawnAndWait({ cmd: 'opencode', args, cwd, env, timeoutMs })
  }
  const events = parseEvents(result.stdout)
  return {
    exitCode: result.exitCode,
    timedOut: result.timedOut === true,
    wallMs: monotonicNow() - startedAt,
    events,
    sessionId: extractSessionId(events),
    stdoutTail: String(result.stdout ?? '').slice(-TAIL_CHARS),
    stderrTail: String(result.stderr ?? '').slice(-TAIL_CHARS),
  }
}
