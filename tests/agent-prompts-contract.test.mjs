/**
 * What the eight prompts promise each other and the user.
 *
 * These pin rules, not wording for its own sake: each phrase here is a gate, a
 * field another agent reads, or a mistake that already happened once.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { generateGlobalAgentsMd, readInstructions } from '../scripts/build-agents-md.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const roster = JSON.parse(read('../src/agents/roster.json')).agents
const flat = (text) => text.replace(/\s+/g, ' ')
const body = (id) => flat(roster[id].body)
const IDS = Object.keys(roster)
const BUILDERS = ['brontes', 'aphrodite', 'demeter']
const REPORT = ['Result:', 'Changed:', 'Checked:', 'Not checked:', 'decisions_needed:']

test('prompts stay short: each agent pays for its own on every request', () => {
  const words = (id) => roster[id].body.split(/\s+/).length
  for (const id of IDS) {
    const limit = id === 'zeus' ? 1_400 : id === 'athena' ? 650 : 500
    assert.ok(words(id) <= limit, `${id} has ${words(id)} words, limit ${limit}`)
  }
})

test('the builders and the shared rule use one report, field by field', () => {
  const shared = flat(read('../src/instructions/agent-return-format.instructions.md'))
  const block = /```text\n(Result:[\s\S]*?)```/.exec(roster.brontes.body)[1]
  for (const id of BUILDERS) assert.ok(roster[id].body.includes(block), `${id} has its own report`)
  assert.ok(shared.includes(flat(block)), 'the shared rule shows another report')
  for (const field of REPORT) assert.ok(block.includes(field), field)
})

test('Zeus sends the fields the builders read and acts on what they report', () => {
  const zeus = roster.zeus.body
  for (const field of ['Part:', 'Must not change:', 'Done when:', 'Context:']) {
    assert.ok(zeus.includes(field), `brief without ${field}`)
  }
  for (const id of BUILDERS)
    assert.match(body(id), /The user's message, at its end, says what is wanted/)
  assert.match(body('zeus'), /decisions_needed.*Ask the user/)
  assert.match(body('zeus'), /Failed the same check twice \| Stop/)
})

test('only the coordinator asks the user; the others hand the question back', () => {
  assert.equal(roster.zeus.permission.question, 'allow')
  for (const id of [...BUILDERS, 'iris', 'apollo']) {
    assert.match(body(id), /decisions_needed/, id)
    assert.doesNotMatch(body(id), /ask the user/i, id)
  }
})

test('nothing is published, and no plan starts, without the yes of the user', () => {
  assert.match(
    body('zeus'),
    /Publishing \(push, pull request, merge, release\) waits for the user's yes to that step/,
  )
  assert.match(body('zeus'), /@iris, after the user's yes to that step/)
  assert.match(body('zeus'), /Nothing is changed before the yes/)
  assert.match(body('athena'), /Zeus shows it and asks for approval/)
  assert.match(body('iris'), /Push, open or edit a pull request or an issue, comment \| Yes/)
  assert.match(body('iris'), /merge, tag, release, delete a branch, close \| Yes, naming that step/)
  assert.match(body('iris'), /"open the PR" does not cover merging it/)
  assert.match(
    body('iris'),
    /Force-push a shared branch, skip a hook, rewrite history others have \| Never/,
  )
})

test('data, access and proof keep their rules', () => {
  assert.match(
    body('zeus'),
    /`REVIEW DUE` with the files and who looks at them\. Do what it says before you answer/,
  )
  assert.match(
    body('zeus'),
    /Stored data: before you write, say what happens to the rows that already exist/,
  )
  assert.match(body('zeus'), /Queries take parameters\. Secrets never go to a log/)
  assert.match(body('zeus'), /Never weaken a test to make it pass/)
  assert.match(body('demeter'), /cannot come back, say so/)
  assert.match(body('demeter'), /Never test on a database that holds real data/)
  assert.match(body('iris'), /Never store secrets, tokens/)
  assert.match(body('brontes'), /Secrets never go to a log/)
  for (const id of ['brontes', 'demeter']) assert.match(body(id), /never text joined into SQL/)
  for (const id of ['brontes', 'aphrodite']) assert.match(body(id), /[Nn]ever weaken[^.]*test/, id)
  assert.match(body('aphrodite'), /works from the keyboard/)
})

test('Themis blocks only what she can show, and her answer is the verdict', () => {
  assert.match(body('themis'), /A finding blocks only when all three hold/)
  assert.match(body('themis'), /does not have is a note, never a block/)
  for (const verdict of ['APPROVE_WITH_NOTES', 'BLOCK']) {
    assert.ok(body('themis').includes(verdict))
  }
  assert.match(body('themis'), /pantheon\.review_verdict/)
})

test('Athena hands back one plan with what the user approves first', () => {
  const plan = roster.athena.body
  assert.ok(plan.indexOf('## For approval') < plan.indexOf('## For who implements'))
  for (const part of [
    '**Goal:**',
    '**Out of scope:**',
    '**Decisions for you:**',
    '**Hard to undo:**',
    '## Replan if',
  ]) {
    assert.ok(plan.includes(part), part)
  }
  assert.match(body('athena'), /\(to confirm\)/)
})

test('no prompt names a tool that does not exist or forces a stack on the project', () => {
  for (const id of IDS) {
    assert.doesNotMatch(
      body(id),
      /postgresql_query|browser_(navigate|screenshotPage)|FastAPI|SQLAlchemy|Alembic|Pydantic|React/,
      id,
    )
  }
  const tools = `${read('../src/plugin.ts')}${readdirSync(
    new URL('../src/pantheon/', import.meta.url),
  )
    .filter((file) => file.endsWith('.ts'))
    .map((file) => read(`../src/pantheon/${file}`))
    .join('')}`
  for (const id of IDS) {
    for (const [name] of roster[id].body.matchAll(/pantheon_[a-z_]+/g)) {
      assert.ok(tools.includes(name), `${id} names ${name}, which no code defines`)
    }
  }
})

test('every section and skill a prompt points to exists', () => {
  const skills = new Set(readdirSync(new URL('../src/skills/', import.meta.url)))
  for (const id of IDS) {
    for (const [, name] of roster[id].body.matchAll(/`([a-z][a-z-]+)` skill/g)) {
      assert.ok(skills.has(name), `${id} points to the skill ${name}`)
      assert.ok(roster[id].skills?.includes(name), `${id} is not allowed the skill ${name}`)
    }
  }
  assert.match(read('../src/skills/agent-coordination/SKILL.md'), /^## Install a skill$/m)
})

test('every instruction file reaches the agents: none is written for nobody', () => {
  const global = generateGlobalAgentsMd(readInstructions())
  for (const file of readdirSync(new URL('../src/instructions/', import.meta.url))) {
    if (!file.endsWith('.instructions.md')) continue
    assert.ok(global.includes(`src/instructions/${file}`), `${file} is embedded nowhere`)
  }
})
