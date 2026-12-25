/**
 * Role limits reach the host as native rules, and what they hide is only what
 * the agent may not use.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { isCallerAllowedToTarget } from '../../src/pantheon/delegation-policy.ts'
import {
  type HostPermissionRule,
  rolePermissionRules,
} from '../../src/pantheon/role-permissions.ts'

const roster = JSON.parse(
  readFileSync(new URL('../../src/agents/roster.json', import.meta.url), 'utf8'),
).agents as Record<string, { permission: Record<string, unknown> }>
const ids = Object.keys(roster)
const rulesOf = (id: string) => rolePermissionRules(id, roster[id]?.permission)

/** The host's evaluation: the last matching rule wins, default allow. */
function effect(rules: readonly HostPermissionRule[], action: string, resource: string): string {
  const matches = (pattern: string) =>
    new RegExp(
      `^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`,
      's',
    ).test(resource)
  return (
    rules.findLast((rule) => rule.action === action && matches(rule.resource))?.effect ?? 'allow'
  )
}

test('an agent whose roster entry denies edit cannot edit source', () => {
  for (const id of ids) {
    const expected = roster[id]?.permission.edit === 'deny' ? 'deny' : 'allow'
    assert.equal(effect(rulesOf(id), 'edit', 'src/app.ts'), expected, id)
  }
  for (const id of ['zeus', 'athena', 'themis', 'iris', 'apollo']) {
    assert.equal(effect(rulesOf(id), 'edit', 'src/app.ts'), 'deny', id)
  }
})

test('plans and records stay writable for the agents that keep them', () => {
  assert.equal(effect(rulesOf('zeus'), 'edit', '.pantheon/deepwork/x/PLAN.md'), 'allow')
  assert.equal(effect(rulesOf('iris'), 'edit', '.pantheon/memory-bank/a.md'), 'allow')
  assert.equal(effect(rulesOf('iris'), 'edit', 'docs/adr/001-x.md'), 'allow')
  assert.equal(effect(rulesOf('athena'), 'edit', '.pantheon/deepwork/x/PLAN.md'), 'deny')
  assert.equal(effect(rulesOf('themis'), 'edit', '.pantheon/reports/x.md'), 'deny')
})

test('@iris runs git and gh, reads their output, and runs nothing else', () => {
  const rules = rulesOf('iris')
  for (const command of ['git status', 'gh pr list', 'head -3', 'cat', 'grep x']) {
    assert.equal(effect(rules, 'shell', command), 'allow', command)
  }
  for (const command of ['node x.js', 'npm test', 'python3 -c x', 'gitx', 'sed -i s/a/b/ f']) {
    assert.equal(effect(rules, 'shell', command), 'deny', command)
  }
})

test('shell is denied exactly where the roster denies it', () => {
  for (const id of ids) {
    const expected = roster[id]?.permission.shell === 'deny' ? 'deny' : 'allow'
    assert.equal(effect(rulesOf(id), 'shell', 'git status'), expected, id)
  }
})

test('delegation rules agree with the delegation policy for every pair', () => {
  for (const caller of ids) {
    for (const target of ids) {
      const host = effect(rulesOf(caller), 'subagent', target)
      if (isCallerAllowedToTarget(caller, target))
        assert.equal(host, 'allow', `${caller}→${target}`)
      else if (caller !== 'zeus') assert.equal(host, 'deny', `${caller}→${target}`)
    }
    for (const builtin of ['general', 'explore']) {
      assert.equal(effect(rulesOf(caller), 'subagent', builtin), 'deny', `${caller}→${builtin}`)
    }
  }
  assert.equal(effect(rulesOf('zeus'), 'subagent', 'my-project-agent'), 'allow')
})

test('Code Mode is never denied, because the host would expose every tool directly', () => {
  for (const id of ids) assert.equal(effect(rulesOf(id), 'execute', '*'), 'allow', id)
})

test('image and video tools stay with the agents whose prompts use them', () => {
  for (const id of ids) {
    const uses = id === 'zeus' || id === 'aphrodite'
    assert.equal(effect(rulesOf(id), 'generate_image', '*'), uses ? 'allow' : 'deny', id)
  }
})

test('each Pantheon tool goes to the roles that use it, and every role keeps the shared ones', () => {
  const allowed = (tool: string) => ids.filter((id) => effect(rulesOf(id), tool, '*') === 'allow')
  assert.deepEqual(allowed('pantheon_agent_forge'), ['zeus'])
  assert.deepEqual(allowed('goal_*'), ['zeus'])
  assert.deepEqual(allowed('pantheon_review_verdict').sort(), ['themis', 'zeus'])
  assert.deepEqual(allowed('memory_store').sort(), ['iris', 'zeus'])
  for (const shared of ['pantheon_board', 'pantheon_step_ledger', 'memory_search', 'code_query']) {
    assert.deepEqual(allowed(shared), ids, shared)
  }
  // What a roster entry grants by name must reach the agent.
  for (const id of ids) {
    for (const [tool, value] of Object.entries(roster[id]?.permission ?? {})) {
      if (tool.startsWith('pantheon_') && value !== 'deny') {
        assert.equal(effect(rulesOf(id), tool, '*'), 'allow', `${id} ${tool}`)
      }
    }
  }
})

test('only the orchestrator gets worktrees, scheduled jobs and the skills about OpenCode', () => {
  for (const id of ids) {
    const expected = id === 'zeus' ? 'allow' : 'deny'
    assert.equal(effect(rulesOf(id), 'opencode_worktree_remove', '*'), expected, id)
    assert.equal(effect(rulesOf(id), 'automation_*', '*'), expected, id)
    assert.equal(effect(rulesOf(id), 'skill', 'opencode'), expected, id)
    assert.equal(effect(rulesOf(id), 'skill', 'made-up-skill'), 'allow', id)
  }
})

test('a malformed roster entry adds no rule', () => {
  for (const value of [undefined, null, 'deny', ['edit']]) {
    assert.deepEqual(rolePermissionRules('zeus', value), [])
  }
})
