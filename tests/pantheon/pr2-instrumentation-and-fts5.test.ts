import assert from 'node:assert/strict'
import { mirrorProjection } from '../../src/pantheon/j-telemetry-file.ts'
import {
  buildMemoryFtsQuery,
  MEMORY_FTS_MIN_PREFIX_LEN,
} from '../../src/pantheon/native-memory-tools.ts'

// 1. FTS5 query parity: EN + PT-BR stopwords dropped, short tokens exact, >=4 prefix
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

// 2. j-telemetry-file mirrorProjection: accepts optional Phase D fields
const projected = mirrorProjection({
  point: 'J1',
  mode: 'shadow',
  effect: 'none',
  decision: 'observe',
  reason: 'risk-1.00-intent-yes',
  requestedModel: 'opencode-go-jev/jev-1.16',
  effectiveModel: 'jev-1.16',
  latencyMs: 83.4,
  inputTokens: 408,
  outputTokens: 132,
  cachedTokens: 0,
  allowance: 0.0001,
  providerCostUsd: 0.0000113,
  recommendedDecision: 'allow',
  executedDecision: 'allow',
  outcome: 'ok',
  fallbackReason: 'none',
  embeddingModel: 'qwen/qwen3-embedding-8b',
  embeddingDimensions: 512,
  secretDoNotEmit: 'MUST_BE_DROPPED',
})
assert.ok(projected !== null)
assert.equal(projected.requestedModel, 'opencode-go-jev/jev-1.16')
assert.equal(projected.effectiveModel, 'jev-1.16')
assert.equal(projected.latencyMs, 83.4)
assert.equal(projected.inputTokens, 408)
assert.equal(projected.outputTokens, 132)
assert.equal(projected.cachedTokens, 0)
assert.equal(projected.allowance, 0.0001)
assert.equal(projected.providerCostUsd, 0.0000113)
assert.equal(projected.recommendedDecision, 'allow')
assert.equal(projected.executedDecision, 'allow')
assert.equal(projected.outcome, 'ok')
assert.equal(projected.fallbackReason, 'none')
assert.equal(projected.embeddingModel, 'qwen/qwen3-embedding-8b')
assert.equal(projected.embeddingDimensions, 512)
assert.equal('secretDoNotEmit' in projected, false)

// Reject invalid numeric / string values
assert.equal(mirrorProjection({ point: 'J1', latencyMs: -1 }), null)
assert.equal(mirrorProjection({ point: 'J1', inputTokens: Number.NaN }), null)
assert.equal(mirrorProjection({ point: 'J1', requestedModel: 'x'.repeat(201) }), null)

console.log('PR 2 instrumentation & FTS5 checks: all passed')
