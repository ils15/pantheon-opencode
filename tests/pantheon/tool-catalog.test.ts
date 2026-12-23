import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CATALOG_NAMESPACES, placeInCatalog } from '../../src/pantheon/tool-catalog.ts'

const id = (tool: string): string => {
  const { name, options } = placeInCatalog(tool)
  return options?.namespace === undefined ? name : `${options.namespace}_${name}`
}

test('a grouped tool keeps its registered id', () => {
  for (const tool of ['memory_store', 'pantheon_step_ledger', 'code_query', 'shell', 'todowrite']) {
    assert.equal(id(tool), tool)
  }
  assert.deepEqual(placeInCatalog('memory_store'), {
    name: 'store',
    options: { namespace: 'memory' },
  })
})

test('a tool outside every namespace stays top level', () => {
  assert.deepEqual(placeInCatalog('hashline_edit'), { name: 'hashline_edit' })
  assert.deepEqual(placeInCatalog('codemap'), { name: 'codemap' })
})

test('only the two most-named tools are pinned', () => {
  assert.deepEqual(placeInCatalog('memory_search').options, {
    namespace: 'memory',
    codemode: { pinned: true },
  })
  assert.deepEqual(placeInCatalog('todowrite').options, { codemode: { pinned: true } })
})

test('namespaces are valid path segments with one-line descriptions', () => {
  for (const { name, description } of CATALOG_NAMESPACES) {
    assert.match(name, /^[a-z]+$/)
    assert.doesNotMatch(description, /\n/)
  }
})
