/**
 * Contract test for the `Reconcile and assert npm dist-tags` step in
 * `.github/workflows/release.yml`.
 *
 * Run 46120900422 published successfully and then failed at this step with
 * `E401` **five times** — an authentication failure was classified as a
 * propagation race and retried for ~20 s before reporting the same thing.
 * Retrying a deterministic auth failure is not resilience; it hides the cause.
 *
 * These tests pin the honest contract:
 *   - retry only transient conditions (propagation, E404, 5xx, timeouts);
 *   - E401 / E403 / EOTP fail immediately, naming the cause and the remedy;
 *   - the end-state assertion survives and prints the tags it actually read;
 *   - on the latest (stable) channel `latest` is fail-closed, while `beta`
 *     and `next` are best-effort: a stale beta/next (e.g. trusted publishing
 *     refusing the dist-tag move with E403, leaving them at 2.4.0) warns
 *     loudly but must not fail a release whose `latest` is correct.
 *
 * Anti-vacuity: every behavioural test depends on the extractor finding the
 * step and its helper functions. If the step is deleted the extractor returns
 * null and these tests fail rather than passing an empty string.
 */

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const WORKFLOW = fileURLToPath(new URL('../.github/workflows/release.yml', import.meta.url))
const STEP_NAME = 'Reconcile and assert npm dist-tags'
const workflow = readFileSync(WORKFLOW, 'utf8')

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Extract one workflow step (header + body, indentation preserved) by its
 * `- name:`. Returns null when the step is absent, so a deleted step is a
 * visible failure instead of an empty-string pass.
 */
export function extractStep(source, name) {
  const lines = source.split('\n')
  const header = new RegExp(`^(\\s*)- name: ${escapeRegex(name)}\\s*$`)
  let start = -1
  let indent = -1
  for (let index = 0; index < lines.length; index += 1) {
    const match = header.exec(lines[index])
    if (match) {
      start = index
      indent = match[1].length
      break
    }
  }
  if (start === -1) return null

  const body = [lines[start]]
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.trim() !== '' && line.search(/\S/) <= indent) break
    body.push(line)
  }
  return body.join('\n')
}

/**
 * The comment block attached immediately above a step.
 *
 * Workflow rationale lives in YAML comments above the `- name:` line, so a
 * contract assertion has to read both to keep the proof next to the pin.
 */
export function extractLeadingComments(source, name) {
  const lines = source.split('\n')
  const header = new RegExp(`^\\s*- name: ${escapeRegex(name)}\\s*$`)
  const start = lines.findIndex((line) => header.test(line))
  if (start === -1) return null
  const block = []
  for (let index = start - 1; index >= 0; index -= 1) {
    if (!/^\s*#/.test(lines[index])) break
    block.unshift(lines[index])
  }
  return block.join('\n')
}

/** Remove the common leading indentation so shell functions sit at column 0. */
function dedent(text) {
  const lines = text.split('\n')
  const widths = lines.filter((line) => line.trim() !== '').map((line) => line.search(/\S/))
  const min = widths.length > 0 ? Math.min(...widths) : 0
  return lines.map((line) => (line.trim() === '' ? line : line.slice(min))).join('\n')
}

/**
 * Extract every shell function defined before the first heredoc in a step.
 *
 * The `env:` block and `run: |` header are stripped first: they are shallower
 * than the shell body, so leaving them in would defeat the dedent. Only the
 * preamble is scanned, because the embedded `node <<'NODE'` programs contain
 * bare `}` lines that would otherwise terminate a function body early.
 */
export function extractShellFunctions(stepBody) {
  const lines = stepBody.split('\n')
  const runIndex = lines.findIndex((line) => /^\s*run:\s*\|/.test(line))
  const shell = runIndex === -1 ? stepBody : lines.slice(runIndex + 1).join('\n')
  const preamble = dedent(shell).split(/^\s*\S.*<<'NODE'\s*$/m)[0]
  const shellLines = preamble.split('\n')
  const functions = []
  for (let index = 0; index < shellLines.length; index += 1) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*\(\)\s*\{$/.test(shellLines[index])) continue
    const block = [shellLines[index]]
    let closed = false
    for (let cursor = index + 1; cursor < shellLines.length; cursor += 1) {
      block.push(shellLines[cursor])
      if (shellLines[cursor] === '}') {
        closed = true
        index = cursor
        break
      }
    }
    if (!closed) throw new Error(`unterminated shell function: ${shellLines[index]}`)
    functions.push(block.join('\n'))
  }
  return functions
}

const step = extractStep(workflow, STEP_NAME)

/** Every helper the step defines, or a hard failure that names what is missing. */
function stepShell() {
  assert.ok(step, `the workflow no longer defines the "${STEP_NAME}" step`)
  const functions = extractShellFunctions(step)
  assert.ok(functions.length > 0, `the "${STEP_NAME}" step defines no shell functions`)
  return { step, functions, source: functions.join('\n\n') }
}

/**
 * Run a shell snippet with the step's helpers sourced into it.
 *
 * stderr is folded into stdout so the `::error::` annotations the step emits
 * can be asserted on, exactly as the Actions log shows them.
 */
function runWithHelpers(body, { overrides = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-dist-tag-'))
  try {
    const script = join(dir, 'probe.sh')
    const { source } = stepShell()
    writeFileSync(
      script,
      ['#!/usr/bin/env bash', 'set -uo pipefail', 'exec 2>&1', source, overrides, body, ''].join(
        '\n',
      ),
      'utf8',
    )
    return execFileSync('bash', [script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Run the step's own end-state assertion program (the final
 * `node <<'NODE'` heredoc, fed by AFTER_JSON) in isolation.
 *
 * This exercises the exact JavaScript that ships in the workflow — not a
 * reimplementation — with stubbed dist-tags, so the exit code and the
 * `::error::` / `::warning::` annotations can be asserted directly.
 */
function runEndStateAssertion({ tags, target = '2.7.1', releaseTag = 'latest' }) {
  assert.ok(step, `the workflow no longer defines the "${STEP_NAME}" step`)
  const after = step.slice(step.indexOf('AFTER_JSON='))
  const heredoc = /<<'NODE'\n([\s\S]*?)\n\s*NODE(?:\s|$)/.exec(after)
  assert.ok(heredoc, "the end-state assertion must be a node <<'NODE' heredoc")
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-dist-tag-endstate-'))
  try {
    const script = join(dir, 'assert.mjs')
    writeFileSync(script, heredoc[1], 'utf8')
    const result = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        AFTER_JSON: JSON.stringify(tags),
        TARGET_VER: target,
        RELEASE_TAG: releaseTag,
      },
    })
    return {
      status: result.status,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
      output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Classify one registry failure string through the step's own classifier. */
function classify(message) {
  const output = runWithHelpers(`failure_class ${JSON.stringify(message)}\n`, {
    overrides: "REGISTRY='https://registry.npmjs.org'\nTARGET_VER='2.4.0'",
  }).trim()
  const [kind, ...rest] = output.split(' ')
  return { kind, detail: rest.join(' ') }
}

test('the dist-tag step is extracted, so the assertions below cannot pass vacuously', () => {
  assert.ok(step, `expected a "${STEP_NAME}" step in release.yml`)
  assert.match(step, /dist-tag add/, 'the extracted step must be the dist-tag reconciler')

  // Negative control: the extractor must report absence for an unknown step,
  // otherwise a renamed/deleted step would satisfy every test with ''.
  assert.equal(extractStep(workflow, 'Reconcile and assert npm dist-tags (deleted)'), null)
  assert.equal(extractStep(workflow, 'No such step'), null)
})

test('E401, E403 and EOTP are classified as fatal auth, never as retryable', () => {
  const failures = [
    'npm error code E401\nnpm error Incorrect or missing password.',
    'npm error code ENEEDAUTH\nnpm error need auth This command requires you to be logged in.',
    'npm error code E403\nnpm error 403 Forbidden - PUT https://registry.npmjs.org/-/package/pantheon-opencode/dist-tags',
    'npm error code EOTP\nnpm error This operation requires a one-time password.',
  ]
  for (const failure of failures) {
    const { kind, detail } = classify(failure)
    assert.equal(kind, 'auth', `${failure.split('\n')[0]} must not be retryable`)
    assert.doesNotMatch(kind, /transient|propagation/)
    assert.ok(detail.length > 0, 'an auth failure must name its cause')
  }
})

test('auth failures name the cause and the remediation', () => {
  assert.match(classify('npm error code E401').detail, /NPM_TOKEN/)
  assert.match(classify('npm error code E401').detail, /[Rr]otate|expired|revoked/)
  assert.match(classify('npm error code E403').detail, /publish|read-write|permission/)
  assert.match(classify('npm error code EOTP').detail, /[Aa]utomation token|2FA/)
})

test('propagation, 5xx and timeouts stay retryable', () => {
  assert.equal(classify('npm error code E404\nnpm error 404 Not Found').kind, 'propagation')
  assert.equal(
    classify('npm error code E500\nnpm error 500 Internal Server Error').kind,
    'transient',
  )
  assert.equal(classify('npm error 503 Service Unavailable').kind, 'transient')
  assert.equal(classify('npm error code ETIMEDOUT').kind, 'transient')
  assert.equal(classify('npm error code ECONNRESET').kind, 'transient')
  assert.equal(classify('npm error socket hang up').kind, 'transient')
})

test('an unclassified failure is fatal instead of retried forever', () => {
  assert.equal(classify('npm error code E409\nnpm error 409 Conflict').kind, 'fatal')
  assert.equal(classify('npm error something new and unexplained').kind, 'fatal')
})

/**
 * Drive `dist_tag_write` with a fake npm command.
 *
 * The fake records its invocation in a file: `dist_tag_write` runs commands in
 * a command substitution, so an in-shell counter would never survive.
 */
function probeWrite({ emit, exitCode, versionPresent }) {
  const output = runWithHelpers(
    [
      'COUNTER=$(mktemp)',
      `fake() { echo x >> "$COUNTER"; ${emit}; return ${exitCode}; }`,
      "sleep() { echo 'SLEPT' >&2; }",
      `version_present() { return ${versionPresent}; }`,
      'read_dist_tags() { echo \'{"latest":"2.3.4"}\'; }',
      "if dist_tag_write fake; then echo 'RESULT=success'; else echo 'RESULT=failure'; fi",
      'echo "CALLS=$(wc -l < "$COUNTER" | tr -d \' \')"',
      '',
    ].join('\n'),
  )
  const match = /CALLS=(\d+)/.exec(output)
  return { output, calls: match ? Number(match[1]) : -1 }
}

test('dist_tag_write attempts an E401 failure exactly once', () => {
  const { output, calls } = probeWrite({
    emit: "echo 'npm error code E401' >&2",
    exitCode: 1,
    versionPresent: 0,
  })
  assert.match(output, /RESULT=failure/, 'an auth failure must fail the step')
  assert.equal(calls, 1, `E401 must not be retried (saw ${output.trim()})`)
  assert.doesNotMatch(output, /SLEPT/, 'E401 must not reach a retry sleep')
  assert.equal(
    /SLEPT/.test(output),
    false,
    'no retry delay may elapse before an auth failure is reported',
  )
  assert.match(output, /::error::[^\n]*authentication[^\n]*/i)
  assert.match(output, /NPM_TOKEN/)
})

test('dist_tag_write still retries a transient failure up to the 5-attempt cap', () => {
  const { output, calls } = probeWrite({
    emit: "echo 'npm error 503 Service Unavailable' >&2",
    exitCode: 1,
    versionPresent: 0,
  })
  assert.match(output, /RESULT=failure/)
  assert.equal(calls, 5, 'a transient failure keeps the bounded retry')
  assert.match(output, /SLEPT/)
})

test('dist_tag_write stops retrying a 404 once the version is not present', () => {
  const { output, calls } = probeWrite({
    emit: "echo 'npm error code E404' >&2",
    exitCode: 1,
    versionPresent: 1,
  })
  assert.match(output, /RESULT=failure/)
  assert.equal(calls, 1, 'a missing version is not a propagation race')
})

test('dist_tag_write succeeds without retrying when the write works', () => {
  const { output, calls } = probeWrite({
    emit: 'true',
    exitCode: 0,
    versionPresent: 0,
  })
  assert.match(output, /RESULT=success/)
  assert.equal(calls, 1)
})

test('the end-state assertion survives and prints the dist-tags it actually read', () => {
  const afterIndex = step.indexOf('AFTER_JSON=')
  assert.ok(afterIndex > 0, 'the step must read the end-state dist-tags')
  const endState = step.slice(afterIndex)
  assert.match(endState, /Expected dist-tags\.latest=\$\{target\}, got \$\{tags\.latest\}/)
  assert.match(endState, /Expected dist-tags\.beta=\$\{target\}, got \$\{tags\.beta\}/)
  assert.match(endState, /Expected dist-tags\.next=\$\{target\}, got \$\{tags\.next\}/)
  // `latest` is fail-closed (::error::); `beta`/`next` on the latest channel
  // are best-effort (::warning::). Every line must report the full object it
  // read, not just the single field that happened to differ.
  const assertionLines = endState
    .split('\n')
    .filter((line) => /::(?:error|warning)::.*dist-tags/.test(line))
  assert.ok(assertionLines.length >= 4, 'expected the dist-tag assertions to remain')
  for (const line of assertionLines) {
    assert.match(
      line,
      /JSON\.stringify\(tags\)/,
      `assertion must print the actual tags: ${line.trim()}`,
    )
  }
  assert.match(
    endState,
    /::error::[^\n]*Expected dist-tags\.latest=/,
    'a latest mismatch must stay a hard error',
  )
  assert.match(
    endState,
    /::warning::[^\n]*Expected dist-tags\.beta=/,
    'a stale beta on the latest channel must warn, not error',
  )
  assert.match(
    endState,
    /::warning::[^\n]*Expected dist-tags\.next=/,
    'a stale next on the latest channel must warn, not error',
  )
  assert.match(endState, /Verified npm dist-tags:/)
})

test('beta and next are checked by exact equality, not by an ordering guess', () => {
  const endState = step.slice(step.indexOf('AFTER_JSON='))
  // A stale or unparseable tag must be reported: `lt()` returned false for
  // anything it could not parse, and `dist-tag add` short-circuits before
  // the PUT when the tag already holds the target version. On the latest
  // channel that report is a warning for beta/next; `latest` still fails.
  assert.doesNotMatch(endState, /\blt\(tags\.(?:beta|next)/)
  assert.match(
    endState,
    /if \(tags\.beta !== target\) \{[\s\S]*?Expected dist-tags\.beta=\$\{target\}, got \$\{tags\.beta\}/,
  )
  assert.match(
    endState,
    /if \(tags\.next !== target\) \{[\s\S]*?Expected dist-tags\.next=\$\{target\}, got \$\{tags\.next\}/,
  )
})

test('end-state assertion fails closed when latest is wrong (beta/next wrong too)', () => {
  const { status, output } = runEndStateAssertion({
    tags: { latest: '2.4.0', beta: '2.4.0', next: '2.4.0' },
    target: '2.7.1',
    releaseTag: 'latest',
  })
  assert.equal(status, 1, `a wrong latest must fail the step:\n${output}`)
  assert.match(output, /::error::[^\n]*Expected dist-tags\.latest=2\.7\.1, got 2\.4\.0/)
  assert.match(output, /"latest":"2\.4\.0"/, 'the actual dist-tags must be printed')
})

test('end-state assertion passes with warnings when latest is correct but beta/next are stale', () => {
  const { status, output } = runEndStateAssertion({
    tags: { latest: '2.7.1', beta: '2.4.0', next: '2.4.0' },
    target: '2.7.1',
    releaseTag: 'latest',
  })
  assert.equal(status, 0, `stale beta/next alone must not fail the step:\n${output}`)
  assert.doesNotMatch(output, /::error::/, 'no error annotation may fire for beta/next alone')
  assert.match(
    output,
    /::warning::[^\n]*Expected dist-tags\.beta=2\.7\.1, got 2\.4\.0[^\n]*"beta":"2\.4\.0"/,
  )
  assert.match(
    output,
    /::warning::[^\n]*Expected dist-tags\.next=2\.7\.1, got 2\.4\.0[^\n]*"next":"2\.4\.0"/,
  )
  assert.match(output, /Verified npm dist-tags:/)
  assert.match(output, /"latest":"2\.7\.1"/)
})

test('end-state assertion passes cleanly when every dist-tag is correct', () => {
  const { status, output } = runEndStateAssertion({
    tags: { latest: '2.7.1', beta: '2.7.1', next: '2.7.1' },
    target: '2.7.1',
    releaseTag: 'latest',
  })
  assert.equal(status, 0, output)
  assert.doesNotMatch(output, /::warning::|::error::/)
  assert.match(output, /Verified npm dist-tags:/)
})

test('end-state assertion still fails closed for a beta-channel release', () => {
  // A beta-channel release publishes under `beta`; that tag is its primary
  // tag (the analogue of `latest` on the stable channel), so it stays
  // fail-closed. Only beta/next on the *latest* channel are best-effort.
  const { status, output } = runEndStateAssertion({
    tags: { latest: '2.7.0', beta: '2.4.0', next: '2.4.0' },
    target: '2.7.1-beta.1',
    releaseTag: 'beta',
  })
  assert.equal(status, 1, `a wrong beta on the beta channel must fail:\n${output}`)
  assert.match(output, /::error::[^\n]*Expected dist-tags\.beta=2\.7\.1-beta\.1, got 2\.4\.0/)
})

test('beta/next write failures on the latest channel are tolerated as warnings', () => {
  // The attempt itself is unchanged (same cmds, same dist-tag add), but a
  // trusted-publishing E403 on a beta/next move must not fail the step
  // before the end-state assertion ever runs. A `latest` write failure
  // still exits the step.
  assert.match(step, /cmds\.push\('latest'\)/)
  assert.match(step, /cmds\.push\('beta'\)/)
  assert.match(step, /cmds\.push\('next'\)/)
  assert.match(step, /if ! dist_tag_write npm dist-tag add/)
  assert.match(step, /::warning::[^\n]*[Bb]est-effort/)
  assert.match(step, /\[ "\$TAG" = 'beta' \] \|\| \[ "\$TAG" = 'next' \]/)

  // Execute the step's own write loop (not just its text): `latest` succeeds,
  // the beta/next moves are refused with E403 by a fake npm, and the loop
  // must suppress the helper's error annotation while its own continuation
  // notice carries the ::warning:: — a best-effort move may emit no
  // ::error:: at all.
  const loopStart = step.indexOf('while IFS= read -r TAG; do')
  const loopEndMarker = 'done <<< "$ACTIONS"'
  const loopEnd = step.indexOf(loopEndMarker, loopStart)
  assert.ok(loopStart > 0 && loopEnd > loopStart, 'expected the dist-tag write loop in the step')
  const writeLoop = dedent(step.slice(loopStart, loopEnd + loopEndMarker.length))
  const output = runWithHelpers(
    [
      "TARGET_VER='2.7.1'",
      "REGISTRY='https://registry.npmjs.org'",
      "RELEASE_TAG='latest'",
      "ACTIONS=$'latest\\nbeta\\nnext'",
      writeLoop,
      "echo 'LOOP_COMPLETED'",
      '',
    ].join('\n'),
    {
      overrides: [
        "npm() { if [ \"$4\" = 'beta' ] || [ \"$4\" = 'next' ]; then echo 'npm error code E403' >&2; return 1; fi; return 0; }",
        'read_dist_tags() { echo \'{"latest":"2.7.1","beta":"2.4.0","next":"2.4.0"}\'; }',
        '',
      ].join('\n'),
    },
  )
  assert.match(output, /LOOP_COMPLETED/, `the loop must continue past beta/next:\n${output}`)
  assert.match(output, /::warning::[^\n]*Best-effort dist-tag move for 'beta' to 2\.7\.1 failed/)
  assert.match(output, /::warning::[^\n]*Best-effort dist-tag move for 'next' to 2\.7\.1 failed/)
  assert.match(
    output,
    /(?:^|\n)npm [^\n]*failed with an authentication error and was not retried/,
    'the helper must still report the classified failure (as plain log text)',
  )
  assert.doesNotMatch(
    output,
    /::(?:error|warning)::npm /,
    'the helper must emit no annotation at all for a best-effort move; the loop notice below is the annotation',
  )
  assert.doesNotMatch(
    output,
    /::error::/,
    'a best-effort beta/next move must not emit ::error:: anywhere',
  )
})

test('a stale next tag is advanced with dist-tag add, never removed', () => {
  // DELETE .../dist-tags/next answers 403 for this credential class
  // (2FA-bypass GAT restriction, 2026-07-31) while PUT succeeds, so the only
  // working reconciliation is to advance the tag.
  assert.match(step, /cmds\.push\('next'\)/)
  assert.doesNotMatch(step, /dist-tag rm/)
  assert.doesNotMatch(step, /'rm'/)
  assert.match(step, /dist_tag_write npm dist-tag add "pantheon-opencode@\$\{TARGET_VER\}"/)
})

test('the release job pins an npm whose dist-tag performs the OIDC exchange', () => {
  const pinStep = extractStep(workflow, 'Pin npm for OIDC-capable dist-tag')
  assert.ok(pinStep, 'expected the release job to pin its npm version')
  // The rationale lives in the YAML comment block attached to the step; assert
  // against both so the proof cannot drift away from the pin.
  const pinRegion = `${extractLeadingComments(workflow, 'Pin npm for OIDC-capable dist-tag')}${pinStep}`

  const pinned = /npm i -g npm@(\d+)\.(\d+)\.(\d+)/.exec(pinStep)
  assert.ok(pinned, `the pin step must install an exact npm version: ${pinStep.slice(0, 200)}`)
  const [major, minor, patch] = pinned.slice(1).map(Number)
  // 11.21.0 is the first release whose lib/commands/dist-tag.js calls
  // `await this.#oidc(spec, opts)`; anything below it sends NODE_AUTH_TOKEN.
  assert.ok(
    major > 11 || (major === 11 && (minor > 21 || (minor === 21 && patch >= 0))),
    `npm ${major}.${minor}.${patch} predates the dist-tag OIDC exchange`,
  )

  // The pin must carry its own proof and verify itself at runtime.
  assert.match(pinRegion, /#oidc\(spec, opts\)/)
  assert.match(pinRegion, /11\.21\.0/)
  assert.match(pinRegion, /11\.20\.0/)
  assert.match(pinRegion, /lib\/commands\/dist-tag\.js/)
  assert.match(pinStep, /grep -q 'this\.#oidc\(spec, opts\)'/)

  // ci.yml and local dev keep the npm that ships with Node.
  const ci = readFileSync(
    fileURLToPath(new URL('../.github/workflows/ci.yml', import.meta.url)),
    'utf8',
  )
  assert.doesNotMatch(ci, /npm i(?:nstall)? -g npm@/)
  assert.doesNotMatch(workflow.slice(0, workflow.indexOf('  release:')), /npm i(?:nstall)? -g npm@/)
})

test('a failed write also reports the dist-tags it read', () => {
  const { output } = probeWrite({
    emit: "echo 'npm error code E401' >&2",
    exitCode: 1,
    versionPresent: 0,
  })
  assert.match(
    output,
    /::error::dist-tags read immediately after the failure: \{"latest":"2\.3\.4"\}/,
  )
})

test('the retry path is gated by the classifier and the version probe', () => {
  assert.match(step, /failure_class "\$output"/)
  assert.match(step, /case "\$class" in/)
  assert.match(step, /version_present/)
  // The old blanket retryable set is gone: it retried auth failures.
  assert.doesNotMatch(step, /retryable_error/)
  // The only classes that can set retry='yes' are transient and propagation.
  const gate = /case "\$class" in([\s\S]*?)\n\s*esac/.exec(step)
  assert.ok(gate, 'expected the retry gate case statement')
  const arms = gate[1]
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^[a-z_]+\)/.test(line))
    .map((line) => line.split(')')[0])
  assert.deepEqual(
    arms,
    ['transient', 'propagation'],
    'no auth/fatal class may reach the retry branch',
  )
})
