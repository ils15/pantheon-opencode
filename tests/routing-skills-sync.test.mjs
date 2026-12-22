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
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { lintSkillGrants } from '../scripts/build-roster.mjs'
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
  '  brontes:',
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
  brontes: ['simplify', 'tdd-with-agents'],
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
      '  brontes:',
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
    'src/routing.yml agents.brontes.skills differs from roster.json: expected ["simplify","tdd-with-agents"], got ["tdd-with-agents"]',
  ])
})

test('inline skills: [] replaced by non-empty grants keeps the skills key', () => {
  const fixture = ['agents:', '  zeus:', '    skills: []', ''].join('\n')
  const grants = { zeus: ['worktrees'] }
  const { text, errors } = applyRoutingSkills(fixture, grants)
  assert.deepEqual(errors, [])
  assert.equal(text, ['agents:', '  zeus:', '    skills:', '    - worktrees', ''].join('\n'))
  // The rendered output must satisfy the module's own --check and re-render
  // byte-identically (items alone would be invalid YAML with no key line).
  assert.deepEqual(lintRoutingSkills(text, grants), [])
  assert.equal(applyRoutingSkills(text, grants).text, text)
})

test('empty grants in block form collapse to one inline skills: [] line', () => {
  const fixture = ['agents:', '  zeus:', '    skills:', '    - old-grant', ''].join('\n')
  const grants = { zeus: [] }
  const { text, errors } = applyRoutingSkills(fixture, grants)
  assert.deepEqual(errors, [])
  assert.equal(text, ['agents:', '  zeus:', '    skills: []', ''].join('\n'))
  assert.deepEqual(lintRoutingSkills(text, grants), [])
  assert.equal(applyRoutingSkills(text, grants).text, text)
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

test('a missing trailing newline is preserved when the skills block ends the file', () => {
  // Block form: the last item is the final line and carries no eol. Rewriting
  // it must not invent a trailing newline.
  const blockFixture = ['agents:', '  zeus:', '    skills:', '    - old-grant'].join('\n')
  const blockGrants = { zeus: ['old-grant', 'new-grant'] }
  const blockResult = applyRoutingSkills(blockFixture, blockGrants)
  assert.deepEqual(blockResult.errors, [])
  assert.equal(
    blockResult.text,
    ['agents:', '  zeus:', '    skills:', '    - old-grant', '    - new-grant'].join('\n'),
  )
  assert.ok(!blockResult.text.endsWith('\n'), 'no trailing newline may be invented')
  assert.deepEqual(lintRoutingSkills(blockResult.text, blockGrants), [])
  assert.equal(applyRoutingSkills(blockResult.text, blockGrants).text, blockResult.text)

  // Inline form at EOF without a trailing newline.
  const inlineFixture = ['agents:', '  zeus:', '    skills: []'].join('\n')
  const inlineGrants = { zeus: ['worktrees'] }
  const inlineResult = applyRoutingSkills(inlineFixture, inlineGrants)
  assert.deepEqual(inlineResult.errors, [])
  assert.equal(
    inlineResult.text,
    ['agents:', '  zeus:', '    skills:', '    - worktrees'].join('\n'),
  )
  assert.deepEqual(lintRoutingSkills(inlineResult.text, inlineGrants), [])

  // Empty grants collapsing a block at EOF without a trailing newline.
  const collapseResult = applyRoutingSkills(blockFixture, { zeus: [] })
  assert.deepEqual(collapseResult.errors, [])
  assert.equal(collapseResult.text, ['agents:', '  zeus:', '    skills: []'].join('\n'))
  assert.deepEqual(lintRoutingSkills(collapseResult.text, { zeus: [] }), [])

  // Bare `skills:` key at EOF (no items, no trailing newline): inserting the
  // first grant must terminate the key line, and only that line.
  const bareFixture = ['agents:', '  zeus:', '    skills:'].join('\n')
  const bareResult = applyRoutingSkills(bareFixture, { zeus: ['worktrees'] })
  assert.deepEqual(bareResult.errors, [])
  assert.equal(bareResult.text, ['agents:', '  zeus:', '    skills:', '    - worktrees'].join('\n'))
  assert.deepEqual(lintRoutingSkills(bareResult.text, { zeus: ['worktrees'] }), [])
})

test('a missing agent block is reported, never guessed', () => {
  const { errors } = applyRoutingSkills(FIXTURE, { ...skillsByAgent, demeter: ['simplify'] })
  assert.equal(errors.length, 1)
  assert.match(errors[0], /no " {2}demeter:" block/)
})

// `handoffs:` also nests a `  zeus:` key. Before the rewrite was anchored to
// the top-level `agents:` mapping, reordering the sections made the generator
// rewrite `handoffs.zeus.skills` — silently corrupting a hand-edited section.
const REORDERED_FIXTURE = [
  'version: 1.0',
  'handoffs:',
  '  zeus:',
  '    compress_context:',
  '      agent: iris',
  '    skills:',
  '    - handoff-placeholder',
  'agents:',
  '  zeus:',
  '    role: Orchestrator',
  '    skills:',
  '    - agent-coordination',
  '',
].join('\n')

test('the rewrite is anchored to agents: even when handoffs: comes first', () => {
  const { text, errors } = applyRoutingSkills(REORDERED_FIXTURE, {
    zeus: ['agent-coordination', 'worktrees'],
  })
  assert.deepEqual(errors, [])

  const agentsOffset = REORDERED_FIXTURE.indexOf('agents:\n')
  assert.ok(agentsOffset > 0, 'the fixture must put handoffs: before agents:')
  assert.equal(
    text.slice(0, agentsOffset),
    REORDERED_FIXTURE.slice(0, agentsOffset),
    'every byte before the agents: mapping — including handoffs.zeus — must be identical',
  )
  assert.equal(
    text,
    REORDERED_FIXTURE.replace(
      '    - agent-coordination\n',
      '    - agent-coordination\n    - worktrees\n',
    ),
  )
  assert.deepEqual(lintRoutingSkills(text, { zeus: ['agent-coordination', 'worktrees'] }), [])
})

test('a file without a top-level agents: mapping is rejected', () => {
  const text = 'version: 1.0\nhandoffs:\n  zeus:\n    agent: iris\n'
  const { text: result, errors } = applyRoutingSkills(text, { zeus: ['worktrees'] })
  assert.equal(result, text, 'nothing may be rewritten without the agents: anchor')
  assert.equal(errors.length, 1)
  assert.match(errors[0], /no top-level "agents:" mapping/)
})

test('an agent header outside the agents: mapping is named, never rewritten', () => {
  const text = [
    'version: 1.0',
    'handoffs:',
    '  zeus:',
    '    skills:',
    '    - stale-grant',
    'agents:',
    '  iris:',
    '    skills:',
    '    - worktrees',
    '',
  ].join('\n')
  const { text: result, errors } = applyRoutingSkills(text, { zeus: ['worktrees'] })
  assert.equal(result, text, 'a misplaced header must not cause a partial rewrite')
  assert.equal(errors.length, 1)
  assert.match(errors[0], /" {2}zeus:" header appears outside the top-level "agents:" mapping/)
})

/**
 * Shapes the old scanner silently tolerated: it skipped the stray line, spliced
 * canonical items *before* the leftovers, and left duplicated or misplaced
 * grants behind, while the old `--check` was too permissive to report it. Each
 * fixture must now name its shape in the error and render output that satisfies
 * `--check` with no leftover grants.
 */
function malformedFixture(itemLines) {
  return [
    'version: 1.0',
    'agents:',
    '  zeus:',
    '    role: Orchestrator',
    '    skills:',
    ...itemLines,
    '    handoffs_note: preserved',
    '  brontes:',
    '    skills:',
    '    - simplify',
    '',
    'handoffs:',
    '  zeus:',
    '    agent: iris',
    '',
  ].join('\n')
}

const MALFORMED_SHAPES = {
  'six-space item': {
    itemLines: ['    - agent-coordination', '      - worktrees'],
    error: /6-space item/,
  },
  'comment between items': {
    itemLines: ['    - agent-coordination', '    # keep this?', '    - worktrees'],
    error: /comment between items/,
  },
  'mixed 4/6-space items': {
    itemLines: ['    - agent-coordination', '      - codemap', '    - worktrees'],
    error: /6-space item/,
  },
  'blank line between items': {
    itemLines: ['    - agent-coordination', '', '    - worktrees'],
    error: /blank line between items/,
  },
}

test('malformed skill lists fail loudly and never leave duplicated grants', () => {
  const grants = { zeus: ['agent-coordination', 'worktrees'], brontes: ['simplify'] }
  for (const [shape, { itemLines, error }] of Object.entries(MALFORMED_SHAPES)) {
    const fixture = malformedFixture(itemLines)
    const { text, errors } = applyRoutingSkills(fixture, grants)
    assert.ok(errors.length > 0, `${shape}: the generator must report the shape, not accept it`)
    assert.match(errors[0], /src\/routing\.yml/, `${shape}: the error must name the file`)
    assert.match(errors[0], error, `${shape}: the error must name the malformation`)
    assert.deepEqual(
      lintRoutingSkills(text, grants),
      [],
      `${shape}: rendered output must satisfy the generator's own --check`,
    )
  }
})

test('a comment above the skills: key stays, a comment inside the list is rejected', () => {
  const grants = { zeus: ['agent-coordination', 'worktrees'], brontes: ['simplify'] }
  const withComment = FIXTURE.replace(
    '    capabilities:\n    - phase_management\n    skills:',
    '    capabilities:\n    - phase_management\n    # roster-owned grants\n    skills:',
  )
  const above = applyRoutingSkills(withComment, grants)
  assert.deepEqual(above.errors, [])
  assert.match(above.text, / {4}# roster-owned grants\n {4}skills:\n {4}- agent-coordination/)

  const inside = malformedFixture([
    '    - agent-coordination',
    '    # keep this?',
    '    - worktrees',
  ])
  const { errors } = applyRoutingSkills(inside, grants)
  assert.match(errors[0], /comment between items/)
})

/**
 * A comment indented below the item level ends the grant list; it is not an
 * item. It must survive byte-for-byte and must not raise "comment between
 * items", or the generator silently deletes hand-written document comments.
 */
test('a comment after the grant list at indent 0 is preserved, not swallowed as an item', () => {
  const grants = { zeus: ['agent-coordination', 'worktrees'], brontes: ['simplify'] }
  const fixture = [
    'version: 1.0',
    'agents:',
    '  zeus:',
    '    role: Orchestrator',
    '    skills:',
    '    - agent-coordination',
    '    - worktrees',
    '# end of agents',
    '  brontes:',
    '    skills:',
    '    - simplify',
    '',
    'handoffs:',
    '  zeus:',
    '    agent: iris',
    '',
  ].join('\n')
  const { text, errors } = applyRoutingSkills(fixture, grants)
  assert.deepEqual(errors, [], 'an indent-0 comment ends the list; it is not an item')
  assert.equal(text, fixture, 'the indent-0 comment must survive verbatim')
  assert.deepEqual(lintRoutingSkills(text, grants), [], 'output must satisfy --check')
})

test('a comment at indent 2 between agent blocks is preserved, not swallowed as an item', () => {
  const grants = { zeus: ['agent-coordination', 'worktrees'], brontes: ['simplify'] }
  const fixture = [
    'version: 1.0',
    'agents:',
    '  zeus:',
    '    role: Orchestrator',
    '    skills:',
    '    - agent-coordination',
    '    - worktrees',
    '  # --- apollo ---',
    '  brontes:',
    '    skills:',
    '    - simplify',
    '',
    'handoffs:',
    '  zeus:',
    '    agent: iris',
    '',
  ].join('\n')
  const { text, errors } = applyRoutingSkills(fixture, grants)
  assert.deepEqual(errors, [], 'an indent-2 comment ends the list; it is not an item')
  assert.equal(text, fixture, 'the indent-2 comment must survive verbatim')
  assert.deepEqual(lintRoutingSkills(text, grants), [], 'output must satisfy --check')
})

/**
 * The terminator is strictly "indent < 4". A comment at the item indentation
 * still sits between grants and must be reported, so the re-render replaces it
 * instead of leaving a duplicate grant behind it.
 */
test('an indent-4 comment between grants is still rejected and never duplicated', () => {
  const grants = { zeus: ['agent-coordination', 'worktrees'], brontes: ['simplify'] }
  const fixture = malformedFixture([
    '    - agent-coordination',
    '    # keep this?',
    '    - worktrees',
  ])
  const { text, errors } = applyRoutingSkills(fixture, grants)
  assert.equal(errors.length, 1, 'an indent-4 comment is between items, not a terminator')
  assert.match(errors[0], /comment between items/)
  assert.equal(
    text.match(/^ {4}- worktrees$/gm)?.length,
    1,
    'the replaced span must not leave a duplicate grant behind',
  )
  assert.deepEqual(lintRoutingSkills(text, grants), [])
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
    assert.notEqual(perturbed, clean, 'the fixture must contain the brontes grant list')
    writeFileSync(join(base, ROUTING_PATH), perturbed, 'utf8')

    const checked = run(base, ['--check'])
    assert.equal(checked.status, 1, '--check must fail when routing.yml grants drift')
    assert.match(checked.stderr, /\[DRIFT\] src\/routing\.yml agents\.brontes\.skills differs/)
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

test('the generator refuses to write a malformed skill list', () => {
  const base = makeScratchRoot()
  try {
    const clean = readFileSync(join(base, ROUTING_PATH), 'utf8')
    const malformed = clean.replace(
      '    skills:\n    - agent-coordination\n    - agent-forge\n',
      '    skills:\n    - agent-coordination\n      - agent-forge\n',
    )
    assert.notEqual(malformed, clean, 'the fixture must contain the zeus grant list')
    writeFileSync(join(base, ROUTING_PATH), malformed, 'utf8')

    const result = run(base, [])
    assert.equal(result.status, 1, 'a malformed list must fail the generator, not be rewritten')
    assert.match(result.stderr, /6-space item/)
    assert.equal(
      readFileSync(join(base, ROUTING_PATH), 'utf8'),
      malformed,
      'the refused shape must be left byte-identical',
    )
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

/** A scratch tree holding the real build-roster + routing-skills pair. */
function makeRosterScratch() {
  const base = mkdtempSync(join(tmpdir(), 'pantheon-build-roster-'))
  mkdirSync(join(base, 'scripts'), { recursive: true })
  mkdirSync(join(base, 'src', 'agents'), { recursive: true })
  mkdirSync(join(base, 'src', 'skills', 'worktrees'), { recursive: true })
  for (const name of ['build-roster.mjs', 'routing-skills.mjs']) {
    copyFileSync(join(ROOT, 'scripts', name), join(base, 'scripts', name))
  }
  writeFileSync(
    join(base, 'src', 'skills', 'worktrees', 'SKILL.md'),
    '---\nname: worktrees\ndescription: fixture skill\n---\n',
  )
  writeFileSync(join(base, ROUTING_PATH), 'agents:\n  zeus:\n    skills:\n    - worktrees\n')
  return base
}

function rosterManifest(skills) {
  return JSON.stringify(
    {
      schema_version: 2,
      version: '1.0.0',
      agents: {
        zeus: {
          name: 'zeus',
          mode: 'all',
          description: 'fixture agent',
          reasoning_effort: 'medium',
          suggested_model: 'opencode-go/kimi-k2.7-code',
          scopes: { write_scope: ['src/**'], allowed_shell_patterns: [] },
          skills,
          permission: { read: 'allow', edit: 'allow', bash: 'allow', shell: 'allow' },
        },
      },
    },
    null,
    2,
  )
}

const runBuildRoster = (base) =>
  spawnSync(process.execPath, [join(base, 'scripts', 'build-roster.mjs')], {
    cwd: base,
    encoding: 'utf8',
  })

test('lintSkillGrants names a missing skill and a duplicated grant', () => {
  const skillsDir = mkdtempSync(join(tmpdir(), 'pantheon-skills-'))
  try {
    mkdirSync(join(skillsDir, 'worktrees'))
    writeFileSync(
      join(skillsDir, 'worktrees', 'SKILL.md'),
      '---\nname: worktrees\ndescription: fixture skill\n---\n',
    )
    const manifest = {
      agents: {
        zeus: { skills: ['worktrees', 'ghost-skill'] },
        iris: { skills: ['worktrees', 'worktrees'] },
      },
    }
    assert.deepEqual(lintSkillGrants(manifest, skillsDir), [
      'agent iris references skill worktrees more than once',
      'agent zeus references missing skill ghost-skill',
    ])
  } finally {
    rmSync(skillsDir, { recursive: true, force: true })
  }
})

test('build-roster fails before writing when a grant has no installed skill', () => {
  const base = makeRosterScratch()
  try {
    writeFileSync(
      join(base, 'src', 'agents', 'roster.json'),
      rosterManifest(['worktrees', 'ghost-skill']),
    )
    const failed = runBuildRoster(base)
    assert.equal(failed.status, 1, 'a grant with no SKILL.md must fail the build')
    assert.match(failed.stderr, /agent zeus references missing skill ghost-skill/)
    assert.equal(
      existsSync(join(base, 'src', 'agents', 'zeus.md')),
      false,
      'a rejected roster must not be written',
    )

    writeFileSync(join(base, 'src', 'agents', 'roster.json'), rosterManifest(['worktrees']))
    const ok = runBuildRoster(base)
    assert.equal(ok.status, 0, ok.stderr)
    assert.ok(existsSync(join(base, 'src', 'agents', 'zeus.md')))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
