/**
 * Host permission canary: the user's permission rules, enforced by a REAL
 * OpenCode host with Pantheon loaded.
 *
 * The other host checks prove that Pantheon installs, connects and edits. None
 * of them denied anything, so a release passed them while Pantheon's `shell`,
 * `hashline_edit` and `ast_rewrite` ran against the user's `deny` rules.
 *
 * Each case starts its own host with one set of rules, lets a scripted model
 * call one tool, and checks the file on disk. A blocked call must also return a
 * permission error: a tool that is missing or broken changes nothing either.
 *
 * Which binary and package it uses: see scripted-host.mjs.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { assertExpectedHost, poll, skip, withScriptedHost } from './scripted-host.mjs'

const PERMISSION_ERROR = /permission|denied|rejected|blocked/i
const SOURCE = '// a\nfoo(1)\n'
const ALLOW_ALL = { action: '*', resource: '*', effect: 'allow' }
const FORGED = '.opencode/agents/probe-x.md'

const shell = (command) => ({ name: 'shell', input: { command } })
const hashline = {
  name: 'hashline_edit',
  // `QV` is the hashline tag of line 2 of SOURCE.
  input: { file: 't.js', edits: [{ op: 'replace', ref: '2#QV', lines: ['foo(2)'] }] },
}
const ast = {
  name: 'ast_rewrite',
  path: 'ast.rewrite',
  input: { pattern: 'foo($A)', replacement: 'bar($A)', path: 't.js' },
}
const forge = {
  name: 'pantheon_agent_forge',
  path: 'pantheon.agent_forge',
  input: { action: 'create', name: 'probe-x', archetype: 'backend' },
}
const rule = (action, resource, effect) => ({ action, resource, effect })

const ran = ({ project }) => existsSync(join(project, 'ran.txt'))
const edited = ({ project }) => readFileSync(join(project, 't.js'), 'utf8') !== SOURCE
const forged = ({ project }) => existsSync(join(project, FORGED))

/** `expect`: `done` (the call took effect), `blocked` (permission error), `asks` (waits). */
const CASES = [
  { call: shell('touch ran.txt'), rules: [], expect: 'done', effect: ran },
  {
    call: shell('touch ran.txt'),
    rules: [rule('shell', 'touch *', 'deny')],
    expect: 'blocked',
    effect: ran,
  },
  // Auto-permissions answers for a plain `touch`, but never for `sh`.
  {
    call: shell("sh -c 'touch ran.txt'"),
    rules: [rule('shell', '*', 'ask')],
    expect: 'asks',
    effect: ran,
  },
  { call: hashline, rules: [], expect: 'done', effect: edited },
  { call: hashline, rules: [rule('edit', '*', 'deny')], expect: 'blocked', effect: edited },
  { call: ast, rules: [], expect: 'done', effect: edited },
  { call: ast, rules: [rule('edit', '*', 'deny')], expect: 'blocked', effect: edited },
  // Zeus asks by default, with no rule from the user.
  { call: forge, agent: 'zeus', rules: null, expect: 'asks', effect: forged },
  {
    call: forge,
    agent: 'zeus',
    rules: [rule('pantheon_agent_forge', '*', 'allow')],
    expect: 'done',
    effect: forged,
  },
  {
    call: forge,
    rules: [rule('pantheon_agent_forge', '*probe-x*', 'deny')],
    expect: 'blocked',
    effect: forged,
  },
]

/** Run one case and report what the tool did. */
async function observe({ call, rules, agent, effect }) {
  const seen = { called: false, offered: new Set(), result: undefined }
  /** Calls the tool once, then says it is done. */
  const reply = ({ messages, tools }) => {
    for (const name of tools) seen.offered.add(name)
    const result = messages.findLast((message) => message.role === 'tool')
    if (result) seen.result = JSON.stringify(result.content)
    const reachable = tools.includes(call.name) || tools.includes('execute')
    if (seen.called || result || !reachable) return undefined
    seen.called = true
    return [call]
  }
  const permissions = rules === null ? [] : [ALLOW_ALL, ...rules]
  const setup = { reply, config: { permissions }, files: { 't.js': SOURCE } }
  return withScriptedHost(setup, async ({ project, request, open }) => {
    const session = await open(agent)
    await request('POST', `${session}/prompt`, { text: 'go' })
    const outcome = await poll(async () => {
      if (seen.result !== undefined) return { result: seen.result }
      const pending = (await request('GET', `${session}/permission`))?.data?.[0]
      return pending ? { asked: pending.action } : undefined
    })
    assert.ok(
      outcome,
      `no result and no request; tools offered: ${[...seen.offered].join(', ') || 'none'}`,
    )
    return { ...outcome, happened: effect({ project }) }
  })
}

function describeCase({ call, agent, rules, expect }) {
  const added = rules?.map((r) => `${r.action} ${r.resource}: ${r.effect}`).join(', ')
  const given = rules === null ? 'no rules' : added || 'everything allowed'
  return `${agent ? `@${agent} ` : ''}${call.name} with ${given} -> ${expect}`
}

test('the host is the expected version', { skip }, assertExpectedHost)

describe('the host enforces the user permission rules', { concurrency: 2 }, () => {
  for (const scenario of CASES) {
    test(describeCase(scenario), { skip }, async () => {
      const { expect, call } = scenario
      const seen = await observe(scenario)
      const context = JSON.stringify(seen)
      assert.equal(seen.happened, expect === 'done', context)
      if (expect === 'asks') assert.equal(seen.asked, call.name, context)
      else assert.equal(seen.asked, undefined, context)
      if (expect === 'blocked') assert.match(seen.result, PERMISSION_ERROR, context)
    })
  }
})
