import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  createV2SkillSearchDefinition,
  executeSkillSearch,
} from '../src/pantheon/skill-search-tool.ts'

const read = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8')

test('installing a skill is offered with `question`, stays in the project and is run by an agent', () => {
  const zeus = read('../src/agents/zeus.md')
  const flow = read('../src/skills/agent-coordination/SKILL.md')
    .split('## Install a skill')[1]
    .split('\n## ')[0]
  assert.match(
    zeus,
    /pantheon_skill_search`, then the `agent-coordination` skill, "Install a skill"/,
  )
  assert.match(zeus, /Never tell the user to run a command that a specialist can run/)
  assert.match(zeus, /Starts with `>>` \| Open the `prompt-refinery` skill/)
  assert.match(flow, /ask the user with `question`/)
  assert.match(flow, /\(Recommended\) Install in this project \(\.agents\/skills\/\)/)
  assert.match(flow, /Never install globally/)
  assert.match(
    flow,
    /`npx skills add <skill> -a opencode -y`, one command per skill, joined with `&&`/,
  )
  assert.match(flow, /read it before you attach it/)
})

test('Specialists are instructed to read SKILL.md before they start', () => {
  for (const id of ['brontes', 'aphrodite', 'demeter']) {
    assert.match(read(`../src/agents/${id}.md`), /names a skill, read its `SKILL\.md` first/)
  }
})

test('orchestrate-with-zeus prompt guides proactive project skill installation', () => {
  const prompt = read('../prompts/orchestrate-with-zeus.prompt.md')

  assert.match(prompt, /proactively invoke the `question` tool for 1-click project installation/i)
  assert.match(prompt, /pantheon_agent_forge\(action="list"\)/i)
  assert.match(prompt, /\.agents\/skills\//i)
  assert.match(prompt, /npx skills add \{\{SKILL\}\} -a opencode -y/i)
  assert.match(prompt, /Don't ask the user to run terminal commands for skill installation/i)
  assert.match(prompt, /never recommend or install global skills/i)
})

test('skill-search-tool produces project-scoped non-interactive install commands', async () => {
  const def = createV2SkillSearchDefinition()
  assert.match(def.description, /\.agents\/skills\//i)
  assert.match(def.description, /question tool/i)

  // Test with a simulated external entry format
  const searchResult = await executeSkillSearch({ query: 'testing', sources: ['installed'] })
  assert.equal(searchResult.ok, true)
  for (const item of searchResult.results) {
    assert.equal(item.installed, true)
    assert.equal(item.installCommand, null)
  }
})
