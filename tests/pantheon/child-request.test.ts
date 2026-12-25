/** A child session never sees the tools only the user's conversation may use. */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  CHILD_DECISION_NOTE,
  createParentSessionLookup,
  limitChildRequest,
} from '../../src/plugin.ts'

const request = (agent: string, sessionID = 'ses_1') => ({
  agent,
  sessionID,
  tools: { read: {}, subagent: {}, question: {} } as Record<string, unknown>,
  system: [{ type: 'text', text: 'prompt' }],
})
const parentOf = async (sessionID: string) => (sessionID === 'ses_child' ? 'ses_parent' : undefined)

test('a Pantheon child cannot delegate or ask the user, whichever agent it is', async () => {
  for (const agent of ['athena', 'aphrodite', 'brontes', 'apollo', 'themis']) {
    const child = request(agent, 'ses_child')
    await limitChildRequest(child, parentOf)
    assert.deepEqual(Object.keys(child.tools), ['read'], agent)
    assert.equal(child.system.at(-1)?.text, CHILD_DECISION_NOTE, 'it hands decisions back')
  }
})

test('the conversation the user is in keeps both tools and gets no note', async () => {
  for (const agent of ['zeus', 'brontes']) {
    const root = request(agent, 'ses_root')
    await limitChildRequest(root, parentOf)
    assert.deepEqual(Object.keys(root.tools), ['read', 'subagent', 'question'], agent)
    assert.equal(root.system.length, 1)
  }
})

test("other agents' sessions are never looked up", () => {
  const never = () => assert.fail('must not ask')
  assert.equal(limitChildRequest(request('build'), never), undefined)
  assert.equal(limitChildRequest({ agent: 'zeus', sessionID: 's' }, never), undefined)
  assert.equal(
    limitChildRequest({ agent: 'zeus', sessionID: 's', tools: { read: {} } }, never),
    undefined,
  )
  assert.equal(limitChildRequest(null, never), undefined)
})

test('the host is asked once per session, and again after a failure', async () => {
  let calls = 0
  let fail = true
  const lookup = createParentSessionLookup({
    get: async () => {
      calls += 1
      if (fail) throw new Error('not yet')
      return { parentID: 'ses_parent' }
    },
  } as never)
  const event = request('athena')
  await limitChildRequest(event, lookup)
  assert.ok('question' in event.tools, 'an unknown session keeps its tools')

  fail = false
  assert.equal(await lookup('ses_1'), 'ses_parent')
  assert.equal(await lookup('ses_1'), 'ses_parent')
  assert.equal(calls, 2)
  assert.equal(await createParentSessionLookup(undefined)('ses_1'), undefined)
})
