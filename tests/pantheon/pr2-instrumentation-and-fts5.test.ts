import assert from 'node:assert/strict'
import {
  buildMemoryFtsQuery,
  MEMORY_FTS_MIN_PREFIX_LEN,
} from '../../src/pantheon/native-memory-tools.ts'

// FTS5 query parity: EN + PT-BR stopwords dropped, short tokens exact, >=4 prefix
assert.equal(MEMORY_FTS_MIN_PREFIX_LEN, 4)
assert.equal(
  buildMemoryFtsQuery('por que o banco fica sem conexão?'),
  '"banco"* OR "conexão"*',
  'PT-BR stopwords and trailing punctuation must be stripped',
)
assert.equal(
  buildMemoryFtsQuery('the api and sql query'),
  '"api" OR "sql" OR "query"*',
  'short tokens match exactly while >=4 use prefix wildcard',
)
assert.equal(
  buildMemoryFtsQuery('the and for o de em'),
  '',
  'all-stopword query produces empty expression',
)
assert.equal(
  buildMemoryFtsQuery('pool" OR'),
  '"pool"""*',
  'double quotes must be escaped for FTS5 syntax safety',
)

console.log('FTS5 query checks: all passed')
