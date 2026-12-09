import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  spawnEphemeralWorker,
  verifyEphemeralBranches,
} from '../../src/pantheon/ephemeral-worker.ts'
import {
  readHostAgents,
  readHostSkills,
  type V2JevDecisionRuntime,
} from '../../src/pantheon/jev-decision-tool.ts'
import {
  mergeHostAgents,
  mergeHostSkills,
  prepareJevPresetRequest,
} from '../../src/pantheon/jev-decisions.ts'

const route = {
  model: { providerID: 'opencode', id: 'jev-1.13' },
  kind: 'opencode-console-jev' as const,
  billing: 'OpenCode Console',
}

test('prepareJevPresetRequest skills mode keeps choice order invariant across queries and host skill order', () => {
  const hostSkillsA = [
    { id: 'zeta-skill', description: 'Zeta' },
    { id: 'alpha-skill', description: 'Alpha' },
    { id: 'mid-skill', description: 'Mid' },
  ]
  const hostSkillsB = [...hostSkillsA].reverse()

  const reqA = prepareJevPresetRequest(
    route,
    'skills',
    { state: 'plan an isolated worktree for parallel work' },
    hostSkillsA,
  )
  const reqB = prepareJevPresetRequest(
    route,
    'skills',
    { state: 'implement a FastAPI backend endpoint with pytest' },
    hostSkillsB,
  )
  assert.ok(reqA.ok && reqB.ok)
  if (reqA.ok && reqB.ok) {
    const choicesA = (reqA.request.questions[0] as { choices: Array<{ value: string }> }).choices
    const choicesB = (reqB.request.questions[0] as { choices: Array<{ value: string }> }).choices
    assert.deepEqual(
      choicesA.map((c) => c.value),
      choicesB.map((c) => c.value),
    )
    const alphaIdx = choicesA.findIndex((c) => c.value === 'alpha-skill')
    const midIdx = choicesA.findIndex((c) => c.value === 'mid-skill')
    const zetaIdx = choicesA.findIndex((c) => c.value === 'zeta-skill')
    assert.ok(alphaIdx >= 0 && alphaIdx < midIdx && midIdx < zetaIdx)
  }
})

test('prepareJevPresetRequest delegation mode and mergeHostAgents sort hostAgents deterministically', () => {
  const agentsA = [
    { id: 'z-agent', description: 'Z' },
    { id: 'a-agent', description: 'A' },
    { id: 'm-agent', description: 'M' },
  ]
  const agentsB = [...agentsA].reverse()

  const reqA = prepareJevPresetRequest(route, 'delegation', { state: 'task A' }, undefined, agentsA)
  const reqB = prepareJevPresetRequest(route, 'delegation', { state: 'task B' }, undefined, agentsB)
  assert.ok(reqA.ok && reqB.ok)
  if (reqA.ok && reqB.ok) {
    const choicesA = (reqA.request.questions[0] as { choices: Array<{ value: string }> }).choices
    const choicesB = (reqB.request.questions[0] as { choices: Array<{ value: string }> }).choices
    assert.deepEqual(
      choicesA.map((c) => c.value),
      choicesB.map((c) => c.value),
    )
    const aIdx = choicesA.findIndex((c) => c.value === 'a-agent')
    const mIdx = choicesA.findIndex((c) => c.value === 'm-agent')
    const zIdx = choicesA.findIndex((c) => c.value === 'z-agent')
    assert.ok(aIdx >= 0 && aIdx < mIdx && mIdx < zIdx)
  }

  const mergedA = mergeHostAgents([{ value: 'apollo' }], agentsA)
  const mergedB = mergeHostAgents([{ value: 'apollo' }], agentsB)
  assert.deepEqual(mergedA, mergedB)

  const skillsA = mergeHostSkills(
    ['tdd-with-agents'],
    [{ id: 'z-skill' }, { id: 'a-skill' }],
    new Map(),
  )
  const skillsB = mergeHostSkills(
    ['tdd-with-agents'],
    [{ id: 'a-skill' }, { id: 'z-skill' }],
    new Map(),
  )
  assert.deepEqual(skillsA, skillsB)
})

test('readHostSkills and readHostAgents sort runtime results deterministically', async () => {
  const runtime: V2JevDecisionRuntime = {
    listSkills: async () => [
      { id: 'z-skill', description: 'Z' },
      { id: 'a-skill', description: 'A' },
      { id: 'm-skill', description: 'M' },
    ],
    listAgents: async () => [
      { id: 'z-agent', description: 'Z' },
      { id: 'a-agent', description: 'A' },
      { id: 'm-agent', description: 'M' },
    ],
  }
  const skills = await readHostSkills(runtime)
  assert.deepEqual(
    skills?.map((s) => s.id),
    ['a-skill', 'm-skill', 'z-skill'],
  )
  const agents = await readHostAgents(runtime)
  assert.deepEqual(
    agents?.map((a) => a.id),
    ['a-agent', 'm-agent', 'z-agent'],
  )
})

function initGitRepo(dir: string): void {
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir })
  writeFileSync(join(dir, 'README.md'), '# test\n')
  execFileSync('git', ['add', 'README.md'], { cwd: dir })
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
}

test('spawnEphemeralWorker sorts skill lines and places dynamic metadata after static context', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-cache-eph-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    for (const skillId of ['z-skill', 'a-skill']) {
      const skillDir = join(repoDir, '.opencode', 'skills', skillId)
      mkdirSync(skillDir, { recursive: true })
      writeFileSync(join(skillDir, 'SKILL.md'), `---\nname: ${skillId}\n---\n# ${skillId}\n`)
    }

    const prompts: string[] = []
    let counter = 0
    const sessionDomain = {
      create: async () => {
        counter += 1
        return { id: `ses-${counter}` }
      },
      prompt: async (input: { text: string }) => {
        prompts.push(input.text)
        return { ok: true }
      },
      wait: async () => ({ status: 'completed' }),
      messages: async () => [{ text: 'done' }],
      remove: async () => {},
    }

    await spawnEphemeralWorker({
      cwd: repoDir,
      sharedRoot: repoDir,
      sessionDomain,
      stepKey: 'cache-step',
      objective: 'Test cache order',
      role: 'cache-worker',
      readOnly: true,
      skills: ['z-skill', 'a-skill'],
    })

    assert.ok(prompts.length >= 1)
    const text = prompts[0] ?? ''
    const skillsHeaderIdx = text.indexOf('Skills:')
    const aSkillIdx = text.indexOf('a-skill')
    const zSkillIdx = text.indexOf('z-skill')
    const worktreeIdx = text.indexOf('worktree:')
    const boardSeqIdx = text.indexOf('boardSeq:')

    assert.ok(skillsHeaderIdx >= 0, 'Skills header present')
    assert.ok(
      aSkillIdx > skillsHeaderIdx && aSkillIdx < zSkillIdx,
      'skills sorted a-skill < z-skill',
    )
    assert.ok(worktreeIdx > zSkillIdx, 'worktree placed after static Skills block')
    assert.ok(boardSeqIdx > worktreeIdx, 'boardSeq placed after worktree')
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('verifyEphemeralBranches sorts input.branches deterministically', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-cache-verify-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    for (const name of ['pantheon/eph/b-step', 'pantheon/eph/a-step']) {
      execFileSync('git', ['checkout', '-q', '-b', name], { cwd: repoDir })
      writeFileSync(join(repoDir, `${name.split('/').pop()}.ts`), 'export const x = 1\n')
      execFileSync('git', ['add', '.'], { cwd: repoDir })
      execFileSync('git', ['commit', '-q', '-m', name], { cwd: repoDir })
      execFileSync('git', ['checkout', '-q', '-'], { cwd: repoDir })
    }

    const prompts: string[] = []
    const sessionDomain = {
      create: async () => ({ id: 'ses-ver' }),
      prompt: async (input: { text: string }) => {
        prompts.push(input.text)
        return { ok: true }
      },
      wait: async () => ({ status: 'completed' }),
      messages: async () => [
        { text: 'pantheon/eph/a-step: APPROVE\npantheon/eph/b-step: APPROVE' },
      ],
      remove: async () => {},
    }

    const res = await verifyEphemeralBranches({
      branches: ['pantheon/eph/b-step', 'pantheon/eph/a-step'],
      sharedRoot: repoDir,
      sessionDomain,
    })

    assert.equal(res.ok, true)
    assert.deepEqual(
      res.results.map((r) => r.branch),
      ['pantheon/eph/a-step', 'pantheon/eph/b-step'],
    )
    assert.ok(prompts.length >= 1)
    const promptText = prompts[0] ?? ''
    assert.ok(
      promptText.indexOf('pantheon/eph/a-step') < promptText.indexOf('pantheon/eph/b-step'),
      'verifier prompt orders branches deterministically',
    )
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})
