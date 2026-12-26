import assert from 'node:assert/strict'
import { test } from 'node:test'
import { leanShellOutput } from '../../src/pantheon/lean-results.ts'

const file = Array.from({ length: 60 }, (_, i) => `${i + 1}: const value${i} = ${i}`).join('\n')

test('passing tests go, failures stay whole', () => {
  const pass = Array.from({ length: 40 }, (_, i) => `✔ saves the form number ${i} (0.4ms)`)
  const fail = ['✖ keeps the old rows (1.2ms)', "  AssertionError: Expected 'a'", '  at file.ts:3']
  const lean = leanShellOutput([...pass, ...fail, 'ℹ pass 40', 'ℹ fail 1'].join('\n'))
  assert.match(lean, /40 lines of passing tests not shown/)
  assert.doesNotMatch(lean, /saves the form/)
  for (const line of [...fail, 'ℹ pass 40', 'ℹ fail 1']) assert.ok(lean.includes(line), line)
})

test('TAP: details of what passed go, details of what failed stay', () => {
  const ok = (i: number) => [
    `# Subtest: case ${i}`,
    `ok ${i} - case ${i}`,
    '  ---',
    '  duration_ms: 0.5',
    "  type: 'test'",
    '  ...',
  ]
  const bad = ['not ok 21 - breaks', '  ---', '  duration_ms: 3.1', "  error: 'boom'", '  ...']
  const text = [...Array.from({ length: 20 }, (_, i) => ok(i + 1)).flat(), ...bad, '# fail 1']
  const lean = leanShellOutput(text.join('\n'))
  assert.ok(lean.endsWith([...bad, '# fail 1'].join('\n')))
  assert.doesNotMatch(lean, /case 3/)
})

test('skipped and todo tests stay visible', () => {
  const pass = Array.from({ length: 30 }, (_, i) => `ok ${i + 1} - a test with a name ${i}`)
  const lean = leanShellOutput([...pass, 'ok 31 - later # SKIP no database'].join('\n'))
  assert.match(lean, /ok 31 - later # SKIP/)
})

test('colors, overwritten progress and repeated lines go', () => {
  const bar = Array.from({ length: 50 }, (_, i) => `downloading ${i}%`).join('\r')
  const lean = leanShellOutput(
    `\x1b[32mstart\x1b[0m\r\n${bar}\n${'waiting for it\n'.repeat(30)}done`,
  )
  assert.equal(
    lean,
    'start\ndownloading 49%\nwaiting for it\n[Pantheon: the line above 30 times in a row]\ndone',
  )
})

test('ordinary output is untouched', () => {
  const text = `${file}\n\n\n\n\n\nend`
  assert.equal(leanShellOutput(text), text)
  assert.equal(leanShellOutput('ok 1 - a\nok 2 - b'), 'ok 1 - a\nok 2 - b')
})
