import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const WORKFLOWS_DIR = fileURLToPath(new URL('../.github/workflows/', import.meta.url))

const workflow = readFileSync(
  fileURLToPath(new URL('../.github/workflows/ci.yml', import.meta.url)),
  'utf8',
)

const packageJson = JSON.parse(
  readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
)
const packageLock = JSON.parse(
  readFileSync(fileURLToPath(new URL('../package-lock.json', import.meta.url)), 'utf8'),
)

const TUI_WORKSPACE = 'src/plugins/tui'

test('CI dependency installation and required gates are fail-closed', () => {
  assert.doesNotMatch(workflow, /npm ci[^\n]*\|\|[^\n]*npm install/)
  assert.doesNotMatch(workflow, /npm audit[^\n]*\|\|/)
  for (const command of [
    'npm run lint',
    'npm run typecheck',
    'npm run test:node',
    'npm run test:ts',
    'npm run doctor',
    'npm run audit',
    'npm run package:validate',
    'npm run package:evidence -- ',
  ]) {
    assert.ok(workflow.includes(command), `CI must run ${command}`)
  }
  // `npm test` delegates to `test:all`; the unified runner must still cover
  // node and ts so the single CI step cannot silently drop a suite.
  const testAll = packageJson.scripts['test:all']
  for (const step of ['npm run test:node', 'npm run test:ts']) {
    assert.ok(testAll.includes(step), `test:all must include ${step}`)
  }
})

test('CI package validation and evidence preserve failures and remain blocking', () => {
  const validationMatch = workflow.match(/- name: Validate publishable package\n\s+run: ([^\n]+)/)
  assert.ok(validationMatch, 'CI must define a package validation step')
  assert.equal(validationMatch[1].trim(), 'npm run package:validate')

  const match = workflow.match(/- name: Verify tarball\/package evidence\n\s+run: ([^\n]+)/)
  assert.ok(match, 'CI must define a tarball/package evidence step')
  const command = match[1].trim()
  const packageStep = workflow.match(
    /- name: Verify tarball\/package evidence\n[\s\S]*?(?=\n {2}[a-z][a-z0-9-]*:|\n*$)/,
  )
  assert.ok(packageStep, 'CI package evidence step must be present in the validate job')
  assert.ok(
    workflow.indexOf('- name: Verify tarball/package evidence') > workflow.indexOf('validate:'),
    'CI package evidence step must live inside the validate job',
  )

  assert.match(command, /^npm run package:evidence -- /)
  assert.match(command, /--target-sha="\$\(git rev-parse HEAD\)"/)
  assert.doesNotMatch(
    command,
    /\|(?:\s|$)/,
    'package evidence must not be piped to a masking command',
  )
  assert.doesNotMatch(
    command,
    /\|\|/,
    'package evidence must not have a fallback that masks failure',
  )
  assert.doesNotMatch(packageStep[0], /continue-on-error:\s*true/)

  const binDir = mkdtempSync(join(tmpdir(), 'ci-pack-contract-'))
  const fakeNpm = join(binDir, 'npm')
  writeFileSync(fakeNpm, '#!/bin/sh\nexit 37\n')
  chmodSync(fakeNpm, 0o755)

  try {
    const result = spawnSync('bash', ['-c', command], {
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` },
      encoding: 'utf8',
    })
    assert.equal(result.status, 37, 'package evidence failure must fail the workflow step')
  } finally {
    rmSync(binDir, { recursive: true, force: true })
  }
})

test('CI installs locked dependencies only, and no Python', () => {
  assert.doesNotMatch(workflow, /python|pytest|pip install|requirements/i)
  assert.match(workflow, /npm ci --ignore-scripts/)
  // The TUI plugin used to need its own `npm ci --prefix src/plugins/tui`
  // step. It is removed because it is now REDUNDANT, not because `--prefix`
  // is invalid — that step does operate in the given directory. Under
  // `workspaces` the single root `npm ci` above already installs the TUI from
  // the committed root lockfile.
  //
  // That step was, however, an accidental validator: `npm ci` refuses to run
  // when a manifest and lock disagree, so it would have caught drift in the
  // nested TUI lock. That role is now filled explicitly by
  // tests/tui-workspace-lock.test.mjs, which compares
  // src/plugins/tui/package.json against
  // src/plugins/tui/package-lock.json's packages[""] — the lock users
  // actually install from, which no npm command validates under a workspace
  // parent. What must stay locked is that the root lock actually resolves the
  // workspace; otherwise a root-only install would silently leave solid-js
  // unresolvable and test:ts would fail late.
  assert.ok(
    packageJson.workspaces?.includes(TUI_WORKSPACE),
    `package.json must declare the TUI plugin as a workspace (${TUI_WORKSPACE}) so a single root npm ci installs it`,
  )
  assert.equal(
    packageLock.packages?.['node_modules/pantheon-tui']?.link,
    true,
    'root package-lock.json must link node_modules/pantheon-tui to the TUI workspace',
  )
  assert.equal(
    packageLock.packages?.[TUI_WORKSPACE]?.name,
    'pantheon-tui',
    'root package-lock.json must carry a package entry for the TUI workspace itself',
  )
  assert.doesNotMatch(workflow, /npm install(?!.*--dry-run)/)
  assert.doesNotMatch(workflow, /\|\| true/)
  assert.doesNotMatch(workflow, /echo ["']?(?:test|audit) warnings/i)
})

test('root workspace lock provides TUI test dependencies without vector packages', () => {
  assert.deepEqual(packageJson.workspaces, ['src/plugins/tui'])
  assert.ok(packageLock.packages['src/plugins/tui'], 'TUI must be represented in the root lockfile')
  assert.ok(
    packageLock.packages['node_modules/solid-js'],
    'root npm ci must make solid-js available to test:ts',
  )
  const lockedNames = Object.keys(packageLock.packages).join('\n').toLowerCase()
  assert.doesNotMatch(lockedNames, /sqlite[-_]vec|fastembed|vector_memory/)
})

test('CI wires explicit coverage and V2 isolation gates', () => {
  const testJob = workflow.match(/^ {2}test-suite:[\s\S]*?(?=^ {2}plugin-ts-coverage:)/m)
  assert.ok(testJob, 'CI must run the test suite in its own parallel job')
  assert.match(testJob[0], /fetch-depth: 0/)
  assert.match(testJob[0], /npm run test:node/)
  assert.match(testJob[0], /npm run test:ts/)
  assert.match(testJob[0], /npm run test:install/)
  assert.match(workflow, /npm run coverage:plugin/)
  const validateJob = workflow.match(/^ {2}validate:[\s\S]*?(?=^ {2}test-suite:)/m)
  assert.ok(validateJob, 'CI must keep packaging and sandbox validation separate')
  assert.doesNotMatch(validateJob[0], /npm test|coverage run/)

  const sandboxStep = workflow.match(
    /- name: V2 sandbox \(isolated database and dedicated port\)\n[\s\S]*?(?=\n {2}[a-z][a-z0-9-]*:|\n*$)/,
  )
  assert.ok(sandboxStep, 'CI must define an explicit V2 sandbox gate')
  assert.match(
    sandboxStep[0],
    /PANTHEON_SANDBOX_ROOT:\s+\$\{\{\s*runner\.temp\s*\}\}\/pantheon-sandbox-v2/,
  )
  assert.match(
    sandboxStep[0],
    /OPENCODE_DB:\s+\$\{\{\s*runner\.temp\s*\}\}\/pantheon-sandbox-v2\/opencode\.db/,
  )
  assert.doesNotMatch(
    sandboxStep[0],
    /OPENCODE_CONFIG:\s+/,
    'the workflow must not select a V2 config file through the legacy variable',
  )
  assert.match(sandboxStep[0], /PANTHEON_V2_PORT:\s+'49376'/)
  assert.match(sandboxStep[0], /PORT:\s+'49376'/)
  assert.match(sandboxStep[0], /bash scripts\/test-opencode-sandbox\.sh --prepare --run v2/)
  assert.doesNotMatch(
    sandboxStep[0],
    /serve --hostname 127\.0\.0\.1/,
    'the harness owns the dedicated service lifecycle and handshake wait',
  )
  assert.doesNotMatch(sandboxStep[0], /continue-on-error:\s*true/)
})

test('V2 harness isolates config, database, port, and never reuses another service', () => {
  const harness = readFileSync(
    fileURLToPath(new URL('../scripts/test-opencode-sandbox.sh', import.meta.url)),
    'utf8',
  )
  const envHelper = readFileSync(
    fileURLToPath(new URL('../scripts/sandbox-env.sh', import.meta.url)),
    'utf8',
  )
  assert.equal(
    (harness.match(/pantheon_sandbox_env \\\n/g) ?? []).length,
    3,
    'direct CI, generated test runner, and interactive launcher must share sandbox environment setup',
  )
  assert.match(
    envHelper,
    /export OPENCODE_CONFIG_DIR="\$opencode_config_dir"/,
    'the shared environment helper must select the OpenCode 2 config directory',
  )
  assert.doesNotMatch(
    harness,
    /export OPENCODE_CONFIG="\$V2_CONFIG"/,
    'the legacy file-valued OPENCODE_CONFIG selector must not be used',
  )
  assert.equal(
    (
      envHelper.match(
        /unset OPENCODE_CONFIG OPENCODE_CONFIG_CONTENT OPENCODE_CONFIG_PROJECT_DISABLE/g,
      ) ?? []
    ).length,
    1,
    'the shared sandbox environment must clear inherited OpenCode selectors',
  )
  assert.doesNotMatch(
    envHelper,
    /unset OPENCODE_CONFIG_CONTENT OPENCODE_CONFIG_DIR OPENCODE_CONFIG_PROJECT_DISABLE/,
    'the selected config directory must not be unset after it is established',
  )
  assert.match(harness, /export OPENCODE_DB="\$V2_DB"/)
  assert.match(harness, /export PORT="\$V2_PORT"/)
  assert.match(envHelper, /export XDG_STATE_HOME="\$sandbox_home\/\.local\/state"/)
  assert.match(envHelper, /export XDG_CONFIG_HOME="\$sandbox_home\/\.config"/)
  assert.match(envHelper, /export XDG_DATA_HOME="\$HOME\/\.local\/share"/)
  assert.match(envHelper, /LOG_PATH="\$XDG_DATA_HOME\/opencode\/log\/opencode\.log"/)
  assert.match(envHelper, /export PANTHEON_HOME="\$XDG_CONFIG_HOME\/opencode"/)
  assert.match(envHelper, /export TMPDIR="\$sandbox_root\/tmp"/)
  assert.match(
    harness,
    /V2_SERVICE_STATE="\$SANDBOX_HOME\/\.local\/state\/opencode\/service\.json"/,
  )
  assert.match(harness, /MCP connectivity check failed/)
  assert.match(harness, /refusing to reuse an unrelated service/)
})

test('V2 harness passes only when the plugin needs no MCP server', () => {
  const harness = readFileSync(
    fileURLToPath(new URL('../scripts/test-opencode-sandbox.sh', import.meta.url)),
    'utf8',
  )
  const serviceBody = harness.match(/start_v2_service\(\) \{[\s\S]*?\n\}/)?.[0]
  assert.ok(serviceBody, 'V2 service helper must be present')
  assert.match(serviceBody, /global\/health/)
  assert.match(
    serviceBody,
    /wait_for_v2_service_registration/,
    'healthcheck helper must wait for the dedicated service registration before mcp list',
  )
  assert.doesNotMatch(harness, /wait_for_v2_handshakes/)

  for (const [name, launch] of [
    [
      'generated runner',
      '(cd "$project" && timeout --foreground "$V2_MCP_LIST_TIMEOUT" "$bin" mcp list)',
    ],
    [
      'main runner',
      '(cd "$(project_dir)" && timeout --foreground "$V2_MCP_LIST_TIMEOUT" "$bin" mcp list)',
    ],
  ]) {
    const launchIndex = harness.indexOf(`${launch} \\`)
    assert.ok(launchIndex >= 0, `${name} must launch mcp list under a timeout`)
  }
  assert.match(
    harness,
    /connected_count" -eq 0 \]; then[\s\S]*?"PASS"/,
    'any connected MCP server fails the gate: Pantheon registers none',
  )
  assert.match(harness, /V2_LOOPBACK_HOST="\$\{PANTHEON_V2_HOST:-127\.0\.0\.1\}"/)
  assert.match(harness, /registration_url.*http:\/\/\$V2_LOOPBACK_HOST:\$V2_PORT/)
  assert.match(harness, /registration_pid.*\$V2_SERVER_PID/)
})

test('no workflow installs the TUI plugin separately from the root lockfile', () => {
  const files = readdirSync(WORKFLOWS_DIR).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
  assert.ok(files.length > 0, 'expected at least one workflow to scan')

  const offenders = []
  for (const f of files) {
    const src = readFileSync(join(WORKFLOWS_DIR, f), 'utf8')
    for (const [i, line] of src.split('\n').entries()) {
      // Install verbs only. `npm run build --prefix src/plugins/tui` is the
      // TUI dist-freshness gate and legitimately stays prefix-scoped — a
      // blanket "no --prefix" rule would be wrong and would delete that gate.
      if (!/\bnpm\s+(?:ci|install)\b/.test(line)) continue
      if (!line.includes(TUI_WORKSPACE)) continue
      offenders.push(`${f}:${i + 1}: ${line.trim()}`)
    }
  }

  assert.deepEqual(
    offenders,
    [],
    'The TUI plugin is a root workspace (package.json "workspaces" + a linked\n' +
      'entry in the root lockfile), so the root `npm ci` already installs its\n' +
      'dependencies from the committed root lock. A second, prefix-scoped\n' +
      'install would bypass that single source of truth and re-introduce the\n' +
      'dual-lock drift the workspace move removed. Offending lines:\n  - ' +
      offenders.join('\n  - '),
  )

  // Guard the other direction: the dist-freshness build is NOT an install and
  // must survive, or the "stale TUI bundle" check would silently disappear.
  // The build itself now lives in `scripts/check-tui-dist.mjs` (one
  // implementation shared by the npm script and CI), so pin both halves: the
  // workflow must still run that step, and the step must still build.
  assert.match(
    workflow,
    /node scripts\/check-tui-dist\.mjs/,
    'the TUI dist-freshness step must remain; it is a build, not an install',
  )
  const tuiDistCheckScript = readFileSync(
    fileURLToPath(new URL('../scripts/check-tui-dist.mjs', import.meta.url)),
    'utf8',
  )
  assert.match(
    tuiDistCheckScript,
    /npm run build --prefix src\/plugins\/tui/,
    'the TUI dist-freshness build must survive inside check-tui-dist.mjs; it is a build, not an install',
  )
})

test('CI proves git hook reachability inside a linked worktree, not the primary checkout', () => {
  // The defect this locks: `core.hooksPath` lives in the shared .git/config, so
  // a linked worktree inherits it while `git worktree add` materialises only
  // TRACKED files. A verifier that only runs in the primary checkout therefore
  // proves nothing about the place the hooks were silently skipped (v1.0 -> 2.3.4).
  const step = workflow.match(
    /- name: Git hooks reachable and dispatched inside a linked worktree\n([\s\S]*?)(?=\n {6}- name: )/,
  )
  assert.ok(step, 'CI must keep the worktree hook-reachability step')
  const [block, body] = step

  assert.match(
    body,
    /node scripts\/verify-git-hooks\.mjs --apply/,
    'hooks must be provisioned first',
  )
  assert.match(
    body,
    /git worktree add --detach "\$worktree" HEAD/,
    'it must run in a real worktree',
  )
  assert.match(
    body,
    /\( cd "\$worktree" && node scripts\/verify-git-hooks\.mjs \)/,
    'the verifier must execute INSIDE the worktree, not from the primary checkout',
  )
  assert.match(
    body,
    /node --test tests\/hooks-worktree\.test\.mjs/,
    'existence is not dispatch: a real `git commit` must prove the hook ran',
  )
  assert.doesNotMatch(block, /continue-on-error:\s*true/, 'a skipped hook check must fail the job')
})
