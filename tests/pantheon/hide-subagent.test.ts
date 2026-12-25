/** A child session never sees the `subagent` tool it may not use. */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createChildSessionLookup, hideSubagentFromChild } from '../../src/plugin.ts'

const request = (agent: string, sessionID = 'ses_1') => ({
  agent,
  sessionID,
  tools: { read: {}, subagent: {} } as Record<string, unknown>,
})

test('subagent is dropped for a Pantheon child and kept for a root session', async () => {
  const isChild = async (sessionID: string) => sessionID === 'ses_child'
  const child = request('brontes', 'ses_child')
  await hideSubagentFromChild(child, isChild)
  assert.deepEqual(Object.keys(child.tools), ['read'])

  const root = request('zeus', 'ses_root')
  await hideSubagentFromChild(root, isChild)
  assert.deepEqual(Object.keys(root.tools), ['read', 'subagent'])
})

test("other agents' sessions are never looked up", () => {
  const isChild = () => assert.fail('must not ask')
  assert.equal(hideSubagentFromChild(request('build'), isChild), undefined)
  assert.equal(hideSubagentFromChild({ agent: 'zeus', sessionID: 's' }, isChild), undefined)
  assert.equal(hideSubagentFromChild(null, isChild), undefined)
})

test('the host is asked once per session, and again after a failure', async () => {
  let calls = 0
  let fail = true
  const lookup = createChildSessionLookup({
    get: async () => {
      calls += 1
      if (fail) throw new Error('not yet')
      return { parentID: 'ses_parent' }
    },
  } as never)
  const event = request('athena')
  await hideSubagentFromChild(event, lookup)
  assert.ok('subagent' in event.tools, 'an unknown session keeps the tool')

  fail = false
  assert.equal(await lookup('ses_1'), true)
  assert.equal(await lookup('ses_1'), true)
  assert.equal(calls, 2)
})
