/** A turn that ends on a promise is told so, once, and nothing else is. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  announcesWork,
  createUnfinishedTurn,
  lastAnswer,
} from '../../src/pantheon/unfinished-turn.ts'

const PROMISE =
  'Vou montar o site como uma página única, com HTML, CSS e JavaScript embutidos, usando só os arquivos locais da pasta `marca`. Depois abro no navegador em tamanho de celular e desktop para conferir o visual e os links.'

test('an answer that only announces work', () => {
  for (const text of [
    PROMISE,
    'Perfeito! Agora vou criar os três arquivos.',
    "I'll build the page now, then check it on a phone size.",
    'Great. Let me write the tests first.',
    "**Now** I'm going to add the index.",
    'Voy a crear el archivo.',
  ]) {
    assert.ok(announcesWork(text), text)
  }
})

test('questions, waits, plans and reports are left alone', () => {
  for (const text of [
    '',
    'Pronto. O site está em `index.html`.',
    'Vou precisar de uma decisão: prefere azul ou verde?',
    'Vou aplicar a mudança assim que você confirmar.',
    "I'll apply it once you approve the plan.",
    "I'll need your approval before publishing.",
    'The build passes. I will not commit it.',
    `Vou montar o site.\n\n${'- um passo do plano, com o motivo\n'.repeat(30)}`,
    'Let me know what you prefer.',
    'Let me explain how the cache works.',
    'Não vou mexer no banco.',
  ]) {
    assert.ok(!announcesWork(text), text)
  }
})

test('the last answer, and nothing when the user spoke last', () => {
  const say = (text: string) => ({ type: 'assistant', content: [{ type: 'text', text }] })
  assert.equal(lastAnswer([say('a'), { type: 'user', text: 'x' }, say('b')]), 'b')
  assert.equal(lastAnswer([say('a'), { type: 'user', text: 'x' }]), '')
  assert.equal(lastAnswer([say('a'), { type: 'idle' }]), 'a')
  assert.equal(lastAnswer(undefined), '')
})

test('told once per request, never after an edit, and quiet when nothing can be read', async () => {
  const turn = createUnfinishedTurn()
  const read = async () => [{ type: 'assistant', content: [{ type: 'text', text: PROMISE }] }]
  assert.equal(await turn.notice('s', read), undefined, 'no request seen')
  turn.newRequest('s')
  assert.match((await turn.notice('s', read)) ?? '', /NOT DONE YET/)
  assert.equal(await turn.notice('s', read), undefined)
  turn.newRequest('s')
  turn.edited('s')
  assert.equal(await turn.notice('s', read), undefined)
  turn.newRequest('s')
  assert.equal(await turn.notice('s', () => Promise.reject(new Error('gone'))), undefined)
})
