/**
 * routing-skills-sync.test.mjs — the routing grant list is generated, not
 * hand-maintained.
 *
 * `agents.<id>.skills` in `src/agents/roster.json` is the single source of the
 * grant list. It is projected twice: into each agent's `skills:` frontmatter
 * (`scripts/build-roster.mjs`) and into `src/routing.yml` `agents.<id>.skills`
 * (`scripts/routing-skills.mjs`), which the local decision router reads at
 * runtime. This file pins three properties:
 *
 *   1. the projection is surgical — every byte of routing.yml outside the
 *      per-agent `skills:` blocks survives a rebuild unchanged;
 *   2. the committed routing.yml already matches the roster (zero drift);
 *   3. the drift gate is alive — perturbing one grant fails `--check`, and the
 *      rebuild restores the exact committed bytes.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  applyRoutingSkills,
  lintRoutingSkills,
  ROUTING_PATH,
  readRosterSkills,
} from '../scripts/routing-skills.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ROUTING_SOURCE = readFileSync(join(ROOT, ROUTING_PATH), 'utf8')
const packageJson = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const generatorScript = fileURLToPath(new URL('../scripts/routing-skills.mjs', import.meta.url))

const FIXTURE = [
  'version: 1.0',
  'agents:',
  '  zeus:',
  '    role: Orchestrator',
  '    capabilities:',
  '    - phase_management',
  '    skills:',
  '    - agent-coordination',
  '    - worktrees',
  '    handoffs_note: preserved',
  '  hermes:',
  '    role: Backend specialist',
  '    skills:',
  '    - tdd-with-agents',
  '',
  'handoffs:',
  '  zeus:',
  '    compress_context:',
  '      agent: iris',
  '',
].join('\n')

const skillsByAgent = {
  zeus: ['agent-coordination', 'codemap', 'worktrees'],
  hermes: ['simplify', 'tdd-with-agents'],
}

test('rebuild rewrites only the per-agent skill blocks', () => {
  const { text, errors } = applyRoutingSkills(FIXTURE, skillsByAgent)
  assert.deepEqual(errors, [])
  assert.equal(
    text,
    [
      'version: 1.0',
      'agents:',
      '  zeus:',
      '    role: Orchestrator',
      '    capabilities:',
      '    - phase_management',
      '    skills:',
      '    - agent-coordination',
      '    - codemap',
      '    - worktrees',
      '    handoffs_note: preserved',
      '  hermes:',
      '    role: Backend specialist',
      '    skills:',
      '    - simplify',
      '    - tdd-with-agents',
      '',
      'handoffs:',
      '  zeus:',
      '    compress_context:',
      '      agent: iris',
      '',
    ].join('\n'),
  )
})

test('rebuild is idempotent and reports drift only when grants differ', () => {
  const once = applyRoutingSkills(FIXTURE, skillsByAgent).text
  assert.equal(applyRoutingSkills(once, skillsByAgent).text, once)
  assert.deepEqual(lintRoutingSkills(once, skillsByAgent), [])
  assert.deepEqual(lintRoutingSkills(FIXTURE, skillsByAgent), [
    'src/routing.yml agents.zeus.skills differs from roster.json: expected ["agent-coordination","codemap","worktrees"], got ["agent-coordination","worktrees"]',
    'src/routing.yml agents.hermes.skills differs from roster.json: expected ["simplify","tdd-with-agents"], got ["tdd-with-agents"]',
  ])
})

test('rewrites preserve each line ending and the trailing-newline shape', () => {
  const crlf = FIXTURE.replaceAll('\n', '\r\n')
  const rewritten = applyRoutingSkills(crlf, skillsByAgent).text
  assert.equal(
    rewritten,
    FIXTURE.replaceAll('\n', '\r\n')
      .replace(
        '    - agent-coordination\r\n    - worktrees\r\n',
        '    - agent-coordination\r\n    - codemap\r\n    - worktrees\r\n',
      )
      .replace(
        '    skills:\r\n    - tdd-with-agents\r\n',
        '    skills:\r\n    - simplify\r\n    - tdd-with-agents\r\n',
      ),
  )
  assert.ok(rewritten.endsWith('\r\n'))
})

test('a missing agent block is reported, never guessed', () => {
  const { errors } = applyRoutingSkills(FIXTURE, { ...skillsByAgent, demeter: ['simplify'] })
  assert.equal(errors.length, 1)
  assert.match(errors[0], /no " {2}demeter:" block/)
})

test('the committed routing.yml skill grants match roster.json', () => {
  assert.deepEqual(lintRoutingSkills(ROUTING_SOURCE, readRosterSkills({ root: ROOT })), [])
  const { text } = applyRoutingSkills(ROUTING_SOURCE, readRosterSkills({ root: ROOT }))
  assert.equal(text, ROUTING_SOURCE, 'routing.yml must be byte-identical to its rendered form')
})

test('check:generated aggregates the routing-grant drift gate', () => {
  const script = packageJson.scripts['check:generated']
  assert.match(script, /check:routing-skills/, 'check:generated must run the routing-grant check')
  assert.equal(
    packageJson.scripts['check:routing-skills'],
    'node scripts/routing-skills.mjs --check',
    'check:routing-skills must run the generator in check mode',
  )
  assert.equal(
    packageJson.scripts['build:routing-skills'],
    'node scripts/routing-skills.mjs',
    'build:routing-skills must run the generator in write mode',
  )
  const buildRoster = readFileSync(join(ROOT, 'scripts', 'build-roster.mjs'), 'utf8')
  assert.match(
    buildRoster,
    /routing-skills\.mjs/,
    'build:roster must keep both grant projections (frontmatter + routing.yml) in sync',
  )
})

/**
 * The gate is proven by behaviour: a scratch tree holds copies of the generator,
 * routing.yml, and roster.json, so the real CLI runs with its own ROOT and the
 * working tree is never touched.
 */
function makeScratchRoot() {
  const base = mkdtempSync(join(tmpdir(), 'pantheon-routing-skills-'))
  mkdirSync(join(base, 'scripts'), { recursive: true })
  mkdirSync(join(base, 'src', 'agents'), { recursive: true })
  copyFileSync(generatorScript, join(base, 'scripts', 'routing-skills.mjs'))
  copyFileSync(join(ROOT, ROUTING_PATH), join(base, ROUTING_PATH))
  copyFileSync(
    join(ROOT, 'src', 'agents', 'roster.json'),
    join(base, 'src', 'agents', 'roster.json'),
  )
  return base
}

const run = (base, args) =>
  spawnSync(process.execPath, [join(base, 'scripts', 'routing-skills.mjs'), ...args], {
    cwd: base,
    encoding: 'utf8',
  })

test('--check fails on a perturbed grant and the rebuild restores the exact bytes', () => {
  const base = makeScratchRoot()
  try {
    const clean = readFileSync(join(base, ROUTING_PATH), 'utf8')
    assert.equal(run(base, ['--check']).status, 0)

    const perturbed = clean.replace(
      '    skills:\n    - clonedeps\n',
      '    skills:\n    - simplify\n',
    )
    assert.notEqual(perturbed, clean, 'the fixture must contain the hermes grant list')
    writeFileSync(join(base, ROUTING_PATH), perturbed, 'utf8')

    const checked = run(base, ['--check'])
    assert.equal(checked.status, 1, '--check must fail when routing.yml grants drift')
    assert.match(checked.stderr, /\[DRIFT\] src\/routing\.yml agents\.hermes\.skills differs/)
    assert.equal(
      readFileSync(join(base, ROUTING_PATH), 'utf8'),
      perturbed,
      '--check must not write',
    )

    const rebuilt = run(base, [])
    assert.equal(rebuilt.status, 0, rebuilt.stderr)
    assert.match(rebuilt.stdout, /Rendered agents\.<id>\.skills/)
    assert.equal(readFileSync(join(base, ROUTING_PATH), 'utf8'), clean)
    assert.equal(run(base, ['--check']).status, 0)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
