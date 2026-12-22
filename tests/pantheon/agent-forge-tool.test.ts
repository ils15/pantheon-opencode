import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAgentForgeTool } from '../../src/pantheon/agent-forge-tool.ts'

test('pantheon_agent_forge creates, lists, inspects, and removes custom domain specialists while protecting canonical names', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-agent-forge-'))
  try {
    const tool = createAgentForgeTool(dir)
    const ctx = { directory: dir }

    // Canonical agent name is protected by default
    const blockedCanonical = JSON.parse(
      (
        await tool.execute(
          {
            action: 'create',
            name: 'brontes',
            description: 'Attempt to overwrite brontes',
          },
          ctx,
        )
      ).output,
    )
    assert.equal(blockedCanonical.ok, false)

    // Create a custom Rust embedded specialist
    const created = JSON.parse(
      (
        await tool.execute(
          {
            action: 'create',
            name: 'rust-embedded',
            description: 'Rust no_std & embedded firmware specialist',
            archetype: 'backend',
            stack: ['Rust', 'embassy', 'probe-rs'],
            testCommand: 'cargo test --lib',
            conventions: ['Forbid unsafe blocks without SAFETY comments'],
          },
          ctx,
        )
      ).output,
    )
    assert.equal(created.ok, true)
    assert.equal(created.path, '.opencode/agents/rust-embedded.md')

    // List custom agents
    const listed = JSON.parse((await tool.execute({ action: 'list' }, ctx)).output)
    assert.equal(listed.ok, true)
    assert.equal(listed.count, 1)
    assert.equal(listed.agents[0].name, 'rust-embedded')

    // Inspect created agent
    const inspected = JSON.parse(
      (await tool.execute({ action: 'inspect', name: 'rust-embedded' }, ctx)).output,
    )
    assert.equal(inspected.ok, true)
    assert.match(inspected.content, /Rust, embassy, probe-rs/)
    assert.match(inspected.content, /Forbid unsafe blocks without SAFETY comments/)

    // Remove custom agent
    const removed = JSON.parse(
      (await tool.execute({ action: 'remove', name: 'rust-embedded' }, ctx)).output,
    )
    assert.equal(removed.ok, true)
    assert.equal(removed.removed, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function run(
  tool: ReturnType<typeof createAgentForgeTool>,
  dir: string,
  input: Record<string, unknown>,
) {
  return JSON.parse((await tool.execute(input, { directory: dir })).output)
}

test('pantheon_agent_forge rejects invalid archetype, unknown skills, and bad scope', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-forge-val-'))
  try {
    const tool = createAgentForgeTool(dir)
    const a = await run(tool, dir, { action: 'create', name: 'odd-agent', archetype: 'nope' })
    assert.equal(a.ok, false)
    assert.match(a.error, /Invalid archetype/)
    const s = await run(tool, dir, { action: 'create', name: 'odd-agent', skills: ['zzz-missing'] })
    assert.equal(s.ok, false)
    assert.deepEqual(s.unknownSkills, ['zzz-missing'])
    const sc = await run(tool, dir, { action: 'create', name: 'odd-agent', scope: 'galaxy' })
    assert.equal(sc.ok, false)
    assert.equal(existsSync(join(dir, '.opencode', 'agents', 'odd-agent.md')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('pantheon_agent_forge refuses overwrite unless overwrite:true and emits skills/readOnly/mcp frontmatter', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-forge-ow-'))
  try {
    const tool = createAgentForgeTool(dir)
    const base = {
      action: 'create',
      name: 'audit-bot',
      readOnly: true,
      skills: ['agent-forge'],
      reasoningEffort: 'low',
      mcpTools: { 'pantheon-memory': ['memory_search'] },
    }
    const first = await run(tool, dir, base)
    assert.equal(first.ok, true)
    const md = readFileSync(join(dir, '.opencode', 'agents', 'audit-bot.md'), 'utf8')
    assert.match(md, / {2}execute: deny/)
    assert.match(md, / {2}subagent:\n {4}"\*": deny/)
    assert.doesNotMatch(md, /\n {2}task:/)
    assert.match(md, /reasoning_effort: low/)
    assert.match(md, /mcp_tools:\n {2}pantheon-memory: \["memory_search"\]/)
    assert.match(md, /skills:\n {2}- agent-forge/)

    const dup = await run(tool, dir, base)
    assert.equal(dup.ok, false)
    assert.equal(dup.exists, true)
    const again = await run(tool, dir, { ...base, overwrite: true })
    assert.equal(again.ok, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('pantheon_agent_forge scope:global writes to XDG opencode agents dir', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-forge-gl-'))
  const xdg = mkdtempSync(join(tmpdir(), 'pantheon-forge-xdg-'))
  const prev = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = xdg
  try {
    const tool = createAgentForgeTool(dir)
    const res = await run(tool, dir, { action: 'create', name: 'global-spec', scope: 'global' })
    assert.equal(res.ok, true)
    assert.equal(existsSync(join(xdg, 'opencode', 'agents', 'global-spec.md')), true)
    assert.equal(existsSync(join(dir, '.opencode', 'agents', 'global-spec.md')), false)
  } finally {
    if (prev === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = prev
    rmSync(dir, { recursive: true, force: true })
    rmSync(xdg, { recursive: true, force: true })
  }
})

test('pantheon_agent_forge blocks traversal names and allows canonical override only when asked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-forge-tr-'))
  try {
    const tool = createAgentForgeTool(dir)
    const t = await run(tool, dir, { action: 'create', name: '../evil' })
    assert.equal(t.ok, false)
    const o = await run(tool, dir, {
      action: 'create',
      name: 'brontes',
      allowOverrideCanonical: true,
    })
    assert.equal(o.ok, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('forged project agent resolves as a valid custom delegation target', async () => {
  const { resolveDelegationTarget } = await import('../../src/pantheon/project-agent-resolver.ts')
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-forge-resolve-'))
  try {
    const tool = createAgentForgeTool(dir)
    const created = await run(tool, dir, {
      action: 'create',
      name: 'rust-embedded',
      description: 'Rust no_std & embedded firmware specialist',
      archetype: 'backend',
    })
    assert.equal(created.ok, true)
    const res = resolveDelegationTarget(dir, 'rust-embedded')
    assert.equal(res.kind, 'custom')
    assert.equal(
      res.allowed,
      true,
      'forge output must satisfy the delegation resolver (name + mode)',
    )
    // And the pre-fix denial shape is gone only for this valid file: a
    // hand-broken copy (mode flipped to primary) denies again.
    const path = join(dir, '.opencode', 'agents', 'rust-embedded.md')
    writeFileSync(path, readFileSync(path, 'utf8').replace('mode: subagent', 'mode: primary'))
    const t = new Date(Date.now() + 5000)
    utimesSync(path, t, t)
    assert.equal(resolveDelegationTarget(dir, 'rust-embedded').allowed, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
