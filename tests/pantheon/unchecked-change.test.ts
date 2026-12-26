import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createUncheckedChange } from '../../src/pantheon/unchecked-change.ts'

test('code changed after the last command is told once per request', () => {
  const watch = createUncheckedChange()
  watch.newRequest('s')
  watch.edited('s', 'src/a.ts')
  assert.match(watch.notice('s') ?? '', /NOT CHECKED[\s\S]*src\/a\.ts/)
  assert.equal(watch.notice('s'), undefined)
  watch.newRequest('s')
  watch.edited('s', 'src/b.ts')
  assert.match(watch.notice('s') ?? '', /src\/b\.ts/)
})

test('a command after the change, words and notes need no notice', () => {
  const watch = createUncheckedChange()
  watch.newRequest('s')
  watch.edited('s', 'src/a.ts')
  watch.ran('s')
  for (const file of ['README.md', 'web/site.css', '.pantheon/plan.json', '']) {
    watch.edited('s', file)
  }
  assert.equal(watch.notice('s'), undefined)
  watch.edited('child', 'src/a.ts')
  assert.equal(watch.notice('child'), undefined, 'only sessions with a request of the user')
})
