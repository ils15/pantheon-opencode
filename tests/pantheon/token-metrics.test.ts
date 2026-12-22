import { strict as assert } from 'node:assert'
import {
  createTokenMetricsTracker,
  normalizeTokenUsage,
  TokenMetricsTracker,
} from '../../src/pantheon/token-metrics.ts'

// 1. normalizeTokenUsage sanitizes invalid/negative numbers and computes total
const clean = normalizeTokenUsage({
  inputTokens: 1200,
  outputTokens: 350,
  cacheReadTokens: 400,
})
assert.equal(clean.inputTokens, 1200)
assert.equal(clean.outputTokens, 350)
assert.equal(clean.cacheReadTokens, 400)
assert.equal(clean.cacheWriteTokens, 0)
assert.equal(clean.totalTokens, 1950)

const clamped = normalizeTokenUsage({
  inputTokens: -10,
  outputTokens: Number.NaN,
  cacheReadTokens: 25.9,
})
assert.equal(clamped.inputTokens, 0)
assert.equal(clamped.outputTokens, 0)
assert.equal(clamped.cacheReadTokens, 25)
assert.equal(clamped.totalTokens, 25)

// 2. Per-agent, per-phase, and per-session tracking
const tracker = createTokenMetricsTracker()
tracker.record({
  sessionId: 'sess-1',
  agent: 'zeus',
  phase: 'routing',
  workflow: 'fast-path',
  timestamp: 1000,
  usage: { inputTokens: 800, outputTokens: 150 },
})
tracker.record({
  sessionId: 'sess-1',
  agent: 'brontes',
  phase: 'implement',
  workflow: 'fast-path',
  timestamp: 2000,
  usage: { inputTokens: 2000, outputTokens: 600, cacheReadTokens: 500 },
})
tracker.record({
  sessionId: 'sess-1',
  agent: 'themis',
  phase: 'review',
  workflow: 'fast-path',
  timestamp: 3000,
  usage: { inputTokens: 1100, outputTokens: 250 },
})
tracker.record({
  sessionId: 'sess-2',
  agent: 'brontes',
  phase: 'implement',
  workflow: 'deep-track',
  timestamp: 4000,
  usage: { inputTokens: 3000, outputTokens: 900 },
})

const sess1 = tracker.getSessionSummary('sess-1')
assert.equal(sess1.totals.turns, 3)
assert.equal(sess1.totals.inputTokens, 3900)
assert.equal(sess1.totals.outputTokens, 1000)
assert.equal(sess1.totals.cacheReadTokens, 500)
assert.equal(sess1.totals.totalTokens, 5400)
assert.equal(sess1.byAgent.brontes.totalTokens, 3100)
assert.equal(sess1.byPhase.review.totalTokens, 1350)
assert.equal(sess1.byAgentPhase['themis:review'].turns, 1)

// 3. Cross-session vs session-scoped agent & phase totals
const brontesAll = tracker.getAgentTotals('brontes')
assert.equal(brontesAll.turns, 2)
assert.equal(brontesAll.totalTokens, 7000)

const brontesSess2 = tracker.getAgentTotals('brontes', 'sess-2')
assert.equal(brontesSess2.turns, 1)
assert.equal(brontesSess2.totalTokens, 3900)

const implementAll = tracker.getPhaseTotals('implement')
assert.equal(implementAll.turns, 2)
assert.equal(implementAll.totalTokens, 7000)

// 4. Aggregate summary & all sessions
const agg = tracker.getAggregateSummary()
assert.equal(agg.totals.turns, 4)
assert.equal(agg.totals.totalTokens, 9300)
assert.equal(Object.keys(agg.bySession).length, 2)
assert.equal(tracker.getAllSessions().length, 2)

// 5. Markdown report formatting
const report = tracker.formatMarkdownReport('sess-1')
assert.match(report, /Token Metrics \(Session sess-1\)/)
assert.match(report, /\| brontes \| 1 \| 2000 \| 600 \| 500 \| 3100 \|/)
assert.match(report, /\| review \| 1 \| 1100 \| 250 \| 0 \| 1350 \|/)

// 6. JSON roundtrip & clear
const serialized = tracker.toJSON()
const restored = TokenMetricsTracker.fromJSON(serialized)
assert.equal(restored.getAggregateSummary().totals.totalTokens, 9300)

restored.clear('sess-1')
assert.equal(restored.getSessionSummary('sess-1').totals.turns, 0)
assert.equal(restored.getAggregateSummary().totals.turns, 1)

restored.clear()
assert.equal(restored.getAggregateSummary().totals.turns, 0)

console.log('token-metrics: all checks passed')
