import assert from 'node:assert/strict'
import test from 'node:test'
import { createBriefContext } from '../../src/pantheon/brief-context.ts'

test('a worker gets the words of the user as they were written', () => {
  const context = createBriefContext()
  context.newRequest('s', 'answers type "text/csv"')
  assert.match(context.forWorker('s', 'brontes', 'All of it.') ?? '', /answers type "text\/csv"$/)
  assert.equal(context.forWorker('s', 'brontes', 'Do: answers type "text/csv"'), undefined, 'twice')
  assert.equal(context.forWorker('s', 'apollo', 'Where is the login?'), undefined, 'a question')
  assert.equal(context.forWorker('other', 'brontes', 'x'), undefined)
  context.newRequest('s', 'and now in blue')
  assert.match(context.forWorker('s', 'brontes', 'x') ?? '', /and now in blue$/)
  context.forget('s')
  assert.equal(context.forWorker('s', 'brontes', 'x'), undefined)
})

test('a very long message is cut and says so', () => {
  const context = createBriefContext()
  context.newRequest('s', 'x'.repeat(9_000))
  assert.match(context.forWorker('s', 'brontes', 'y') ?? '', /\[cut: 1000 characters more\]/)
})
