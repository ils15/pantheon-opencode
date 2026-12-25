/**
 * council-agora-contract.test.mjs — v2.3 Council/Agora, Peer Handoff,
 * Watchdog Integration, and Ephemeral Worker instruction contracts.
 *
 * Run: node --test tests/council-agora-contract.test.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { load } from 'js-yaml'

const ROOT = process.cwd()
const read = (relPath) => readFileSync(join(ROOT, relPath), 'utf8')

test('v2.3 council-agora skill exists, fits budget, and is wired to zeus + routing + README', () => {
  const skillPath = join(ROOT, 'src/skills/council-agora/SKILL.md')
  assert.equal(existsSync(skillPath), true, 'src/skills/council-agora/SKILL.md must exist')

  const skill = read('src/skills/council-agora/SKILL.md')
  assert.ok(skill.split('\n').length <= 120, 'council-agora SKILL.md must stay <= 120 lines')
  assert.match(skill, /^name:\s*council-agora$/m)
  assert.match(skill, /pantheon_board/)
  assert.match(skill, /replyToSeq/)
  assert.match(skill, /\[consensus\]/)
  assert.match(skill, /\[deadlock\]/)
  assert.match(skill, /skill: agent-coordination/, 'handoffs and workers live in one place')

  const skillsReadme = read('src/skills/README.md')
  assert.match(skillsReadme, /\*\*17 skills\*\*/)
  assert.match(skillsReadme, /council-agora/)

  const routing = load(read('src/routing.yml'))
  assert.ok(
    routing.agents?.zeus?.skills?.includes('council-agora'),
    'src/routing.yml zeus.skills must include council-agora',
  )

  const zeusMd = read('src/agents/zeus.md')
  assert.match(zeusMd, /pantheon_board:\s*allow/)
  assert.match(zeusMd, /^\s*- council-agora$/m)

  const roster = JSON.parse(read('src/agents/roster.json'))
  assert.equal(roster.agents?.zeus?.permission?.pantheon_board, 'allow')
  assert.ok(roster.agents?.zeus?.skills?.includes('council-agora'))
})

test('commands/pantheon.md and zeus-council-synthesis define #seq Agora protocol', () => {
  const cmd = read('commands/pantheon.md')
  assert.match(cmd, /pantheon_board/)
  assert.match(cmd, /#seq|replyToSeq/)
  assert.match(cmd, /\[consensus\]/)
  assert.match(cmd, /\[deadlock\]/)

  const synthesis = read('src/instructions/zeus-council-synthesis.instructions.md')
  assert.match(synthesis, /pantheon_board\(action="channel", channel="council"/)
  assert.match(synthesis, /#seq/)
  assert.match(synthesis, /replyToSeq/)
  assert.match(synthesis, /\[consensus\]/)
  assert.match(synthesis, /\[deadlock\]/)
  assert.match(synthesis, /attention|Cockpit/i)
  assert.match(synthesis, /question`? tool|native `question`/i)
})

test('agent-coordination, zeus-anti-stall, agent-return-format, and zeus cover peer handoffs, watchdog, and ephemeral workers', () => {
  const coordination = read('src/skills/agent-coordination/SKILL.md')
  assert.ok(
    coordination.split('\n').length <= 120,
    'agent-coordination SKILL.md must stay <= 120 lines',
  )
  assert.match(coordination, /pantheon_board/)
  assert.match(coordination, /replyToSeq|#seq/)
  assert.match(coordination, /spawn_ephemeral/)
  assert.match(coordination, /\[alert\]|watchdog/i)

  const antiStall = read('src/instructions/zeus-anti-stall.instructions.md')
  assert.match(antiStall, /worker:stalled/)
  assert.match(antiStall, /pantheon_board/)
  assert.match(antiStall, /\[alert\]/)
  assert.match(antiStall, /replyToSeq|#seq/)
  assert.match(antiStall, /spawn_ephemeral/)

  const returnFormat = read('src/instructions/agent-return-format.instructions.md')
  assert.match(returnFormat, /#seq|replyToSeq/)
  assert.match(returnFormat, /\[consensus\].*\[deadlock\]|\[deadlock\].*\[consensus\]/)

  const zeusMd = read('src/agents/zeus.md')
  assert.match(zeusMd, /pantheon_board/)
  assert.match(zeusMd, /spawn_ephemeral/)
  assert.match(zeusMd, /worker:stalled|watchdog/i)
})

/**
 * Council protocol homes: every shipped file that declares or enforces the
 * council agreement contract. A numeric agreement gate in ANY home breaks
 * the contract — agreement_rate/agreement_signals are descriptive only.
 * (1) always-on instruction, (2) full protocol, (3) council-agora skill,
 * (4) specialist-response return format, (5) /pantheon dispatch command.
 */
const COUNCIL_HOMES = [
  'src/instructions/zeus-council-synthesis.instructions.md',
  'src/skills/council-agora/references/council-synthesis-protocol.md',
  'src/skills/council-agora/SKILL.md',
  'src/instructions/agent-return-format.instructions.md',
  'commands/pantheon.md',
]

const AGREEMENT_GATE_PATTERNS = [
  /agreement_rate`?\s*(?:<|<=|>|>=)/i,
  /agreement_rate[^.\n]{0,40}\b(?:below|under)\s*\d+\s*%/i,
  /agreement_signals`?\s*(?:<|<=|>|>=|at least)/i,
  /\bif\b[^.\n]{0,40}agreement_(?:rate|signals)\b[^.\n]{0,40}\d/i,
]

function assertNoAgreementGate(text, home) {
  for (const re of AGREEMENT_GATE_PATTERNS) {
    assert.doesNotMatch(text, re, `${home} must not gate any decision on a numeric agreement value`)
  }
}

function assertCouncilHomesClean(textsByHome) {
  for (const home of Object.keys(textsByHome)) {
    assertNoAgreementGate(textsByHome[home], home)
  }
}

test('no numeric agreement gate in any council protocol home (scratch mutants)', () => {
  const realTexts = Object.fromEntries(COUNCIL_HOMES.map((home) => [home, read(home)]))
  assertCouncilHomesClean(realTexts)
  const scratch = mkdtempSync(join(tmpdir(), 'pantheon-council-mutant-'))
  try {
    for (const home of COUNCIL_HOMES) {
      const mutantPath = join(scratch, home.replaceAll('/', '_'))
      writeFileSync(
        mutantPath,
        `${read(home)}\nIf \`agreement_rate\` < 50%, escalate to a rebuttal round.\n`,
      )
      const texts = { ...realTexts, [home]: readFileSync(mutantPath, 'utf8') }
      assert.throws(
        () => assertCouncilHomesClean(texts),
        /must not gate/,
        `gate reintroduced in a scratch copy of ${home} must fail`,
      )
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})
