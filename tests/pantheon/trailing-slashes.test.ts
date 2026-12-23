import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stripTrailingSlashes } from '../../src/pantheon/trailing-slashes.ts'

test('strips only trailing slashes', () => {
  assert.equal(stripTrailingSlashes('a/b///'), 'a/b')
  assert.equal(stripTrailingSlashes('/a//b'), '/a//b')
  assert.equal(stripTrailingSlashes('///'), '')
  assert.equal(stripTrailingSlashes(''), '')
})

test('a long run of slashes in the middle stays fast', () => {
  const path = `${'/'.repeat(200_000)}x`
  const startedAt = performance.now()
  assert.equal(stripTrailingSlashes(path), path)
  assert.ok(performance.now() - startedAt < 1_000)
})
