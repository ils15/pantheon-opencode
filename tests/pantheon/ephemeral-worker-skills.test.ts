import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { spawnEphemeralWorker } from '../../src/pantheon/ephemeral-worker.ts'

function initGitRepo(dir: string): void {
  execFileSync('git', ['init', '-q', dir])
  execFileSync('git', ['config', 'user.email', 't@p.dev'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'T'], { cwd: dir })
  writeFileSync(join(dir, 'index.ts'), 'export const ok = true\n')
  execFileSync('git', ['add', 'index.ts'], { cwd: dir })
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
}

function fakeDomain(onPrompt?: (text: string) => Promise<void> | void) {
  return {
    create: async () => ({ id: 'ses-1' }),
    prompt: async (i: { text: string }) => {
      await onPrompt?.(i.text)
      return {}
    },
    wait: async () => ({}),
    remove: async () => {},
  }
}

test('spawnEphemeralWorker injects absolute skill paths and rejects unknown skills', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-skill-'))
  const repo = join(parent, 'repo')
  try {
    initGitRepo(repo)
    const skillDir = join(repo, '.agents', 'skills', 'my-proj-skill')
    mkdirSync(skillDir, { recursive: true })
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      '---\nname: my-proj-skill\ndescription: x\n---\nbody\n',
    )

    let prompt = ''
    const ok = await spawnEphemeralWorker({
      sessionDomain: fakeDomain((t) => {
        prompt = t
      }),
      cwd: repo,
      stepKey: 'sk-1',
      role: 'hotfix',
      objective: 'use skill',
      skills: ['my-proj-skill'],
      maxTurns: 1,
    })
    assert.ok(ok.workerId)
    assert.match(prompt, new RegExp(`Skill: my-proj-skill \\(Path: ${skillDir}/SKILL\\.md\\)`))

    const bad = await spawnEphemeralWorker({
      sessionDomain: fakeDomain(),
      cwd: repo,
      stepKey: 'sk-2',
      role: 'hotfix',
      objective: 'x',
      skills: ['does-not-exist-zzz'],
    })
    assert.equal(bad.ok, false)
    assert.match(bad.error ?? '', /Unknown skill ID/)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('spawnEphemeralWorker resolves project .opencode/agents baseAgent and enforces readOnly', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-proj-'))
  const repo = join(parent, 'repo')
  try {
    initGitRepo(repo)
    const agents = join(repo, '.opencode', 'agents')
    mkdirSync(agents, { recursive: true })
    const fm = (name: string, edit: string) =>
      `---\nname: ${name}\nmode: subagent\npermission:\n  edit: ${edit}\n  bash: ${edit}\n  shell: ${edit}\n---\nbody\n`
    writeFileSync(join(agents, 'rw-spec.md'), fm('rw-spec', 'allow'))
    writeFileSync(join(agents, 'ro-spec.md'), fm('ro-spec', 'deny'))

    const unknown = await spawnEphemeralWorker({
      sessionDomain: fakeDomain(),
      cwd: repo,
      stepKey: 'pa-0',
      role: 'hotfix',
      objective: 'x',
      baseAgent: 'no-such-agent',
    })
    assert.equal(unknown.ok, false)
    assert.match(unknown.error ?? '', /project agent/)

    let prompt = ''
    await spawnEphemeralWorker({
      sessionDomain: fakeDomain((t) => {
        prompt = t
      }),
      cwd: repo,
      stepKey: 'pa-1',
      role: 'hotfix',
      objective: 'x',
      baseAgent: 'rw-spec',
      isolateWorktree: false,
      maxTurns: 1,
    })
    assert.match(prompt, /baseAgent: rw-spec/)
    assert.match(prompt, /projectAgent: .*rw-spec\.md/)

    const mutating = await spawnEphemeralWorker({
      sessionDomain: fakeDomain(),
      cwd: repo,
      stepKey: 'pa-2',
      role: 'audit',
      objective: 'x',
      baseAgent: 'rw-spec',
      readOnly: true,
    })
    assert.equal(mutating.ok, false)
    assert.match(mutating.error ?? '', /readOnly worker cannot use mutating baseAgent/)

    const brontes = await spawnEphemeralWorker({
      sessionDomain: fakeDomain(),
      cwd: repo,
      stepKey: 'pa-3',
      role: 'audit',
      objective: 'x',
      baseAgent: 'brontes',
      readOnly: true,
    })
    assert.equal(brontes.ok, false)
    assert.match(brontes.error ?? '', /readOnly worker cannot use mutating baseAgent/)

    let sawRoPrompt = false
    const ro = await spawnEphemeralWorker({
      sessionDomain: fakeDomain(() => {
        sawRoPrompt = true
      }),
      cwd: repo,
      stepKey: 'pa-4',
      role: 'audit',
      objective: 'x',
      baseAgent: 'ro-spec',
      readOnly: true,
      isolateWorktree: false,
      maxTurns: 1,
    })
    assert.equal(sawRoPrompt, true)
    assert.equal(ro.baseAgent, 'ro-spec')
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('spawnEphemeralWorker discards worktree mutations made by a readOnly worker', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-ro-'))
  const repo = join(parent, 'repo')
  try {
    initGitRepo(repo)
    const res = await spawnEphemeralWorker({
      sessionDomain: fakeDomain((t) => {
        const wt = /worktree:\s*(\S+)/.exec(t)?.[1]
        assert.ok(wt)
        writeFileSync(join(wt, 'evil.ts'), 'x\n')
      }),
      cwd: repo,
      stepKey: 'ro-mut',
      role: 'audit',
      objective: 'x',
      readOnly: true,
      maxTurns: 1,
    })
    assert.equal(res.ok, false)
    assert.match(res.error ?? '', /readOnly violation/)
    assert.equal(res.branch, undefined)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})
