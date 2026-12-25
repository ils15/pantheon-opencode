import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  copyAgentPrompts,
  generateAgentPrompt,
  generateGlobalAgentsMd,
  parseInstruction,
  readInstructions,
} from '../scripts/build-agents-md.mjs'

const instructions = readInstructions()
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('applyTo remains a file glob and never acts as an agent selector', () => {
  const backend = instructions.find(
    (instruction) => instruction.file === 'backend-standards.instructions.md',
  )
  assert.equal(backend.applyTo, '**/*.py')
  assert.deepEqual(backend.agents, ['brontes'])
  assert.equal(backend.fallback, 'shared')
  assert.equal(backend.appliesToAgent('brontes'), true)
  assert.equal(backend.appliesToAgent('aphrodite'), false)

  const fileOnly = parseInstruction(`---\nname: Python-only example\napplyTo: "**/*.py"\n---\nRule`)
  assert.equal(fileOnly.applyTo, '**/*.py')
  assert.deepEqual(fileOnly.agents, [])
  assert.equal(fileOnly.appliesToAgent('brontes'), false)
  assert.ok(!generateGlobalAgentsMd([fileOnly]).includes('Python-only example'))
  assert.ok(!generateAgentPrompt('brontes', 'Brontes prompt', [fileOnly]).includes('Rule'))
})

test('shared global baseline excludes agent-scoped and language-specific instructions', () => {
  const baseline = generateGlobalAgentsMd(instructions)
  assert.ok(baseline.includes("Don't add abstractions before the third repetition"))
  assert.ok(!baseline.includes('INLINE COUNCIL SYNTHESIS'))
  assert.ok(!baseline.includes('Backend Development Standards (Brontes)'))
  assert.ok(!baseline.includes('Frontend Development Standards (Aphrodite)'))
})

test('agent prompts get only their explicit instructions and a safe shared fallback', () => {
  const brontes = generateAgentPrompt('brontes', '## Brontes prompt', instructions)
  assert.ok(brontes.includes('Backend Development Standards (Brontes)'))
  assert.ok(brontes.includes('Apply only when a target workspace file matches `**/*.py`'))
  assert.ok(!brontes.includes('Frontend Development Standards (Aphrodite)'))
  assert.ok(!brontes.includes('INLINE COUNCIL SYNTHESIS'))
  assert.equal(generateAgentPrompt('brontes', brontes, instructions), brontes)

  const aphrodite = generateAgentPrompt('aphrodite', '## Aphrodite prompt', instructions)
  assert.ok(aphrodite.includes('Frontend Development Standards (Aphrodite)'))
  assert.ok(!aphrodite.includes('Backend Development Standards (Brontes)'))

  const zeus = generateAgentPrompt('zeus', '## Zeus prompt', instructions)
  assert.ok(zeus.includes('INLINE COUNCIL SYNTHESIS'))
  assert.ok(zeus.includes('STALL DETECTION'))
  assert.ok(zeus.includes('Fallback Chain Definitions'))
  assert.ok(zeus.includes('one retry after the initial attempt'))
  assert.equal((zeus.match(/DelegationCacheDecision/g) ?? []).length, 1)
  assert.ok(!zeus.includes('Backend Development Standards (Brontes)'))
  assert.doesNotMatch(zeus, /GoalLoop/)

  const antiStall = read('../src/instructions/zeus-anti-stall.instructions.md')
  const frontend = read('../src/instructions/frontend-standards.instructions.md')
  const timeout = read('../src/instructions/zeus-timeout-retry.instructions.md')
  const themis = read('../src/agents/themis.md')
  assert.match(antiStall, /long-running or multi-phase tasks expected to run > 5 turns only/)
  assert.match(frontend, /Strict mode always/)
  assert.match(frontend, /Keyboard navigation support/)
  assert.match(frontend, /Test changed behavior proportionally/)
  assert.match(timeout, /only to a transient dispatch failure/)
  assert.match(timeout, /preserve specialist competence, Themis review, and human approval/)
  assert.match(timeout, /if an agent has no configured chain, stop[\s\S]*escalate/i)
  assert.match(themis, /applicable coverage requirements/)
  assert.match(themis, /BLOCK_INTENT/)

  const unknown = generateAgentPrompt('unknown', '## Unmapped prompt', instructions)
  assert.match(
    unknown,
    /No agent-specific instructions are assigned; follow the shared rules in AGENTS\.md/,
  )
  assert.ok(!unknown.includes('Backend Development Standards'))
  assert.ok(!unknown.includes('INLINE COUNCIL SYNTHESIS'))
  assert.equal(generateAgentPrompt('unknown', unknown, instructions), unknown)
})

test('agent-specific instructions are present in the actual installed agent prompt', () => {
  const target = mkdtempSync(join(tmpdir(), 'pantheon-selective-instructions-'))
  try {
    const srcAgents = new URL('../src/agents/', import.meta.url).pathname
    copyAgentPrompts(srcAgents, join(target, '.opencode', 'agents'))
    const installedBrontes = readFileSync(join(target, '.opencode', 'agents', 'brontes.md'), 'utf8')
    const installedZeus = readFileSync(join(target, '.opencode', 'agents', 'zeus.md'), 'utf8')
    assert.ok(installedBrontes.includes('Backend Development Standards (Brontes)'))
    assert.ok(
      installedBrontes.includes('Apply only when a target workspace file matches `**/*.py`'),
    )
    assert.ok(!installedBrontes.includes('INLINE COUNCIL SYNTHESIS'))
    assert.ok(installedZeus.includes('INLINE COUNCIL SYNTHESIS'))
    assert.ok(installedZeus.includes('Fallback Chain Definitions'))
    assert.ok(!installedZeus.includes('Backend Development Standards (Brontes)'))
    assert.match(installedBrontes, /Requested Artifact Completion/)
    assert.match(installedBrontes, /successful native `write` or `edit` tool call/)
    assert.match(installedBrontes, /MCP Code Mode catalog.*native file tools/)
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
})

test('instruction-only refresh updates existing agents without creating missing ones', () => {
  const target = mkdtempSync(join(tmpdir(), 'pantheon-selective-refresh-'))
  const installed = join(target, 'agents')
  mkdirSync(installed)
  writeFileSync(join(installed, 'brontes.md'), 'old Brontes prompt\n')
  try {
    const srcAgents = new URL('../src/agents/', import.meta.url).pathname
    copyAgentPrompts(srcAgents, installed, false, true)
    const brontes = readFileSync(join(installed, 'brontes.md'), 'utf8')
    assert.ok(brontes.includes('Backend Development Standards (Brontes)'))
    assert.ok(!readFileSync(join(installed, 'brontes.md'), 'utf8').includes('old Brontes prompt'))
    assert.ok(!existsSync(join(installed, 'zeus.md')))
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
})

test('generated Zeus prompt avoids duplicating canonical memory and stall protocols', () => {
  const zeusSource = read('../src/agents/zeus.md')
  assert.doesNotMatch(zeusSource, /^## Memory Protocol$/m)
  assert.doesNotMatch(zeusSource, /^## TODO Enforcer \(Auto-Retry\)$/m)
  assert.doesNotMatch(zeusSource, /^## Delegation Cache Instructions$/m)
  assert.doesNotMatch(zeusSource, /DelegationCacheDecision/)
  assert.match(
    zeusSource,
    /(?:Para um entregável delimitado, delegue uma vez ao especialista final; ele pode reunir os fatos necessários|For a bounded deliverable, delegate once to the final specialist; the specialist can gather the necessary facts)/i,
  )
  assert.match(
    zeusSource,
    /(?:Use Apollo à parte apenas se a pesquisa for o entregável ou bloquear a escolha do especialista|Use Apollo separately only if research is the deliverable itself or blocks choosing the specialist)/i,
  )
})

test('timeout instructions use the explicit routing fallback map as canonical', () => {
  const timeout = read('../src/instructions/zeus-timeout-retry.instructions.md')
  const routing = read('../src/routing.yml')
  assert.match(timeout, /routing\.yml.*fallback_chains.*canonical/s)
  assert.match(routing, /fallback_chains:\s*[\s\S]*?brontes:\s*\n\s*- athena/)
  assert.match(timeout, /if an agent has no configured chain, stop[\s\S]*escalate/i)
})

test('context_save guidance documents the object content contract', () => {
  // `content` is a JSON string whose DECODED top level must be an object:
  // nesting a bare string where `goal` (or another structured field) belongs is
  // rejected by the persistence server as an invalid checkpoint shape. The
  // guidance must say so, and must tell callers to OMIT an unset optional
  // `goal` instead of sending a string placeholder.
  const antiStall = read('../src/instructions/zeus-anti-stall.instructions.md')
  assert.match(antiStall, /JSON\.stringify/)
  assert.match(antiStall, /omit an unset `goal`/)

  // The checkpoint contract moved to references/ (cost inventory beta.27:
  // the SKILL.md body was 2,656 tokens; the detail is read under demand).
  const skillCore = read('../src/skills/agent-coordination/references/auto-continue.md')
  const skillDetails = read('../src/skills/agent-coordination/references/auto-continue-details.md')
  assert.match(skillCore, /checkpoint/, 'the core still points at checkpointing')
  assert.match(skillDetails, /JSON\.stringify\(state\)/)
  assert.match(skillDetails, /omit the key rather than passing a string/)

  const persistence = read('../docs/MEMORY.md')
  assert.match(persistence, /JSON-encoded string/)
  assert.match(persistence, /`goal` is optional/)
  assert.match(persistence, /`tail` is an array/)
})
