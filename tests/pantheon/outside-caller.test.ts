import { strict as assert } from 'node:assert'
import test from 'node:test'
import {
  isOutsideCaller,
  type OutsideCallerHost,
  outsideCallerRefusal,
  outsideCallerRuleRefusal,
  resolveOutsideCaller,
} from '../../src/pantheon/outside-caller.ts'

const rule = (action: string, resource: string, effect: string) => ({ action, resource, effect })
const ALL = rule('*', '*', 'allow')

/** As host 2.6.7 answers them. */
const AGENTS: Record<string, unknown> = {
  build: { permissions: [ALL, rule('question', '*', 'allow')] },
  plan: {
    permissions: [
      ALL,
      rule('edit', '*', 'deny'),
      rule('edit', '/home/u/.opencode/plan/*', 'allow'),
    ],
  },
  docs: { permissions: [ALL, rule('edit', '*', 'deny'), rule('edit', 'docs/*', 'allow')] },
  careful: { permissions: [ALL, rule('edit', '*', 'ask'), rule('edit', 'secrets/*', 'deny')] },
  bare: {},
}

const host: OutsideCallerHost = {
  getSession: async ({ sessionID }) =>
    ({
      root: { id: 'root' },
      child: { id: 'child', parentID: 'root' },
      empty: { id: 'empty', parentID: '' },
      other: { id: 'root' },
    })[sessionID],
  getAgent: async ({ agentID }) => (AGENTS[agentID] ? { data: AGENTS[agentID] } : undefined),
}
const from = (caller: string, sessionID: string | undefined = 'root', on = host) =>
  resolveOutsideCaller(on, caller, sessionID)

const SPECIALISTS = ['athena', 'apollo', 'brontes', 'aphrodite', 'demeter', 'themis', 'iris']

test('only names outside the roster are outside callers', () => {
  for (const name of ['build', 'plan', 'My-Agent', ' @Build ']) assert.ok(isOutsideCaller(name))
  for (const name of ['zeus', '@Zeus', 'brontes', 'hermes', '', undefined, 3]) {
    assert.ok(!isOutsideCaller(name), String(name))
  }
})

test('an agent that edits starts every specialist and the project agents', async () => {
  for (const name of ['build', 'careful']) {
    const caller = await from(name)
    assert.equal(caller.reach, 'team', name)
    for (const target of [...SPECIALISTS, '@Hermes', 'my-project-agent']) {
      assert.equal(outsideCallerRefusal(caller, target), undefined, target)
    }
  }
})

test('nobody starts @zeus or the host built-ins as a Pantheon worker', async () => {
  const build = await from('build')
  assert.match(outsideCallerRefusal(build, 'zeus') ?? '', /leads a conversation/)
  for (const target of ['general', 'explore']) {
    assert.match(outsideCallerRefusal(build, target) ?? '', /OpenCode's own agent/)
  }
})

test('an agent that does not edit the project has only the reader', async () => {
  for (const name of ['plan', 'docs']) {
    const caller = await from(name)
    assert.equal(caller.because, 'read-only', name)
    assert.equal(outsideCallerRefusal(caller, 'apollo'), undefined)
    for (const target of [...SPECIALISTS.filter((agent) => agent !== 'apollo'), 'my-agent']) {
      assert.match(outsideCallerRefusal(caller, target) ?? '', /only @apollo can start/, target)
    }
  }
})

test('what the host does not say narrows the reach, and never throws', async () => {
  const failing = async () => {
    throw new Error('host down')
  }
  for (const [name, on] of [
    ['bare', host],
    ['gone', host],
    ['build', { getSession: host.getSession }],
    ['build', { getSession: host.getSession, getAgent: failing }],
  ] as const) {
    assert.equal((await from(name, 'root', on)).because, 'unknown-rules', name)
  }
  for (const [sessionID, on] of [
    [undefined, host],
    ['missing', host],
    ['other', host],
    ['root', { getAgent: host.getAgent }],
    ['root', { getAgent: host.getAgent, getSession: failing }],
  ] as const) {
    const caller = await resolveOutsideCaller(on, 'build', sessionID)
    assert.equal(caller.because, 'unknown-session', String(sessionID))
    assert.notEqual(outsideCallerRefusal(caller, 'apollo'), undefined)
  }
})

test('a child session starts nobody, the reader included', async () => {
  for (const sessionID of ['child', 'empty']) {
    const caller = await from('build', sessionID)
    assert.equal(caller.reach, 'none')
    assert.match(outsideCallerRefusal(caller, 'apollo') ?? '', /Only the main conversation/)
  }
})

test("the user's own `subagent` rules hold for step workers, the last one deciding", async () => {
  const withRules = (...rules: ReturnType<typeof rule>[]) =>
    from('build', 'root', { ...host, getAgent: async () => ({ permissions: [ALL, ...rules] }) })
  const denied = await withRules(rule('subagent', 'dem*', 'deny'))
  assert.match(outsideCallerRuleRefusal(denied, 'demeter') ?? '', /do not let @build/)
  assert.equal(outsideCallerRuleRefusal(denied, 'brontes'), undefined)
  const asks = await withRules(rule('subagent', '*', 'ask'))
  assert.match(outsideCallerRuleRefusal(asks, 'iris') ?? '', /`subagent` tool/)
  const back = await withRules(rule('subagent', '*', 'deny'), rule('subagent', 'iris', 'allow'))
  assert.equal(outsideCallerRuleRefusal(back, 'iris'), undefined)
})
