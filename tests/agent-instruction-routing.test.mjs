import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { generateGlobalAgentsMd, parseInstruction } from '../scripts/build-agents-md.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('applyTo remains a file glob and never acts as an agent selector', () => {
  const fileOnly = parseInstruction(`---\nname: Python-only example\napplyTo: "**/*.py"\n---\nRule`)
  assert.equal(fileOnly.applyTo, '**/*.py')
  assert.deepEqual(fileOnly.agents, [])
  assert.equal(fileOnly.appliesToAgent('brontes'), false)
  assert.ok(!generateGlobalAgentsMd([fileOnly]).includes('Python-only example'))
})

test('a silent agent is continued or reported, never replaced by one that cannot do the work', () => {
  const details = read('../src/skills/agent-coordination/references/auto-continue-details.md')
  assert.match(details, /worker:stalled/)
  assert.match(details, /send it once more/)
  assert.match(details, /tell the user what was tried/)
  assert.doesNotMatch(read('../src/routing.yml'), /fallback_chains/)
})

test('context_save guidance documents the object content contract', () => {
  // `content` is a JSON string whose DECODED top level must be an object:
  // nesting a bare string where `goal` (or another structured field) belongs is
  // a checkpoint no reader can resume from.
  const core = read('../src/skills/agent-coordination/references/auto-continue.md')
  const details = read('../src/skills/agent-coordination/references/auto-continue-details.md')
  assert.match(core, /checkpoint/, 'the core still points at checkpointing')
  assert.match(details, /JSON\.stringify\(state\)/)
  assert.match(details, /omit the key rather than passing a string/)
  assert.match(read('../docs/MEMORY.md'), /JSON\.stringify\(state\)/)
})
