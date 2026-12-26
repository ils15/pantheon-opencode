/** The forms a model writes by itself reach Jev as the documented one. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prepareJevDecisionRequest } from '../../src/pantheon/jev-decisions.ts'
import { carriesSecret, isUnsafeLine, normalizeJevInput } from '../../src/pantheon/jev-input.ts'
import { buildJevRankRequest, buildJevVerifyRequest } from '../../src/pantheon/jev-rank-verify.ts'

const ROUTE = {
  model: { providerID: 'opencode-go', id: 'jev-1.16' },
  billing: 'OpenCode Go',
} as const

function questions(input: unknown) {
  const prepared = prepareJevDecisionRequest(ROUTE, normalizeJevInput(input) as object)
  assert.ok(prepared.ok, JSON.stringify([input, prepared]))
  return prepared.request.questions
}

test('the documented form goes through untouched', () => {
  const input = {
    schemaVersion: 1,
    state: 'adds a column',
    questions: [
      { type: 'predicate', name: 'needs_review', instructions: 'Review?' },
      {
        type: 'choice',
        name: 'size',
        instructions: 'Which size?',
        choices: [{ value: 'small', description: 'one file' }, { value: 'large' }],
      },
      {
        type: 'score',
        name: 'risk',
        instructions: 'Risk?',
        levels: [{ label: '1' }, { label: '2' }],
      },
    ],
  }
  assert.deepEqual(normalizeJevInput(input), input)
  const verify = { schemaVersion: 1, mode: 'verify', claims: [{ name: 'a', claim: 'b' }] }
  assert.deepEqual(normalizeJevInput(verify), verify)
})

test('a yes or no question in the words a model uses', () => {
  const asked = { type: 'predicate', name: 'needs_review', instructions: 'Review?' }
  for (const question of [
    { type: 'boolean', name: 'needs_review', question: 'Review?' },
    { type: 'yes/no', name: 'needs review', prompt: 'Review?', choices: ['yes', 'no'] },
    { id: 'needs_review', text: 'Review?' },
  ]) {
    assert.deepEqual(questions({ state: 's', questions: [question] }), [asked])
    assert.deepEqual(questions({ state: 's', questions: question }), [asked])
  }
  const plain = [{ type: 'predicate', name: 'question_1', instructions: 'Review?' }]
  assert.deepEqual(questions({ state: 's', questions: ['Review?'] }), plain)
  assert.deepEqual(questions({ state: 's', question: 'Review?' }), plain)
  assert.deepEqual(questions({ state: 's', mode: 'predicate', question: 'Review?' }), plain)
})

test('options as plain text, as a list of names or as a map', () => {
  const choices = [{ value: 'small', description: 'one file' }, { value: 'large' }]
  for (const options of [
    [{ label: 'small', description: 'one file' }, 'large'],
    { small: 'one file', large: '' },
  ]) {
    const [asked] = questions({ state: 's', mode: 'choice', question: 'Size?', options })
    assert.deepEqual(asked, { type: 'choice', name: 'question_1', instructions: 'Size?', choices })
  }
  const [score] = questions({
    state: { files: 2 },
    questions: [{ name: 'Risk level', type: 'rating', instructions: 'Risk?', levels: ['low', 3] }],
  })
  assert.deepEqual(score, {
    type: 'score',
    name: 'Risk_level',
    instructions: 'Risk?',
    levels: [{ label: 'low' }, { label: '3' }],
  })
})

test('candidates and claims as plain text', () => {
  const rank = buildJevRankRequest(
    normalizeJevInput({
      mode: 'rank',
      state: 's',
      candidates: ['Add an index', { name: 'cache' }],
    }),
  )
  assert.ok(rank.ok)
  assert.deepEqual(
    rank.request.questions[0]?.type === 'choice' && rank.request.questions[0].choices,
    [{ value: 'Add_an_index', description: 'Add an index' }, { value: 'cache' }],
  )
  const pick = { state: 's', candidates: [{ id: 'a' }, { id: 'b' }] }
  assert.equal((normalizeJevInput({ ...pick, mode: 'choice' }) as { mode: string }).mode, 'rank')
  const verify = buildJevVerifyRequest(
    normalizeJevInput({ mode: 'verify', state: 'src/a.ts\n+1', claims: ['src/a.ts\nhas a test'] }),
  )
  assert.ok(verify.ok)
  assert.match(verify.request.questions[0]?.instructions ?? '', /"src\/a\.ts has a test"/)
})

test('an unclear question is still refused, with the cause', () => {
  for (const [input, detail] of [
    [{ schemaVersion: 2, state: 's', questions: ['a?'] }, 'SCHEMA_VERSION_INVALID'],
    [{ state: 's', questions: [{ type: 'essay', instructions: 'a' }] }, 'QUESTION_TYPE_INVALID'],
    [{ state: 's', questions: [{ type: 'choice', instructions: 'a' }] }, 'CHOICE_INVALID'],
    [
      {
        state: 's',
        questions: [{ type: 'predicate', instructions: 'a', choices: ['a', 'b', 'c'] }],
      },
      'PREDICATE_HAS_CHOICES_OR_LEVELS',
    ],
    [{ state: 's', questions: [{ name: 'a' }] }, 'QUESTION_INSTRUCTIONS_INVALID'],
    [{ state: 's', extra: 1, questions: ['a?'] }, 'UNKNOWN_INPUT_KEYS'],
  ] as const) {
    const prepared = prepareJevDecisionRequest(ROUTE, normalizeJevInput(input) as object)
    assert.ok(!prepared.ok)
    assert.equal(prepared.detail, detail, JSON.stringify(input))
  }
  for (const input of [undefined, null, 'x', [1]]) assert.equal(normalizeJevInput(input), input)
})

test('secrets are recognized, file paths and prose are not', () => {
  for (const text of [
    'password=hunter2',
    'postgres://app:hunter2@db/x',
    // Joined here so that the repository's own scan does not take it for a real one.
    ['xoxb', '1234567890', 'abc'].join('-'),
    '-----BEGIN RSA PRIVATE KEY-----',
  ]) {
    assert.ok(carriesSecret(text), text)
  }
  for (const text of ['src/db.js:12', 'https://example.com/a', 'handles secrets without echoing']) {
    assert.ok(!isUnsafeLine(text), text)
  }
  assert.ok(isUnsafeLine('two\nlines'))
})
