import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  buildCockpitSnapshot,
  loadWaterfallProjection,
  readWaterfallSpans,
} from '../src/plugins/tui/src/cockpit-state.ts'

const TRACE_ID = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'
const SPAN_ID = 'a1b2c3d4e5f6a1b2'
const CHILD_SPAN_ID = 'ffeeddccbbaa9988'
const PARENT_SPAN_ID = '0011223344556677'

function spanLine(overrides = {}) {
  return JSON.stringify({
    kind: 'span',
    timestamp: 1_700_000_000_000,
    name: 'step.execute',
    traceId: TRACE_ID,
    spanId: SPAN_ID,
    parentSpanId: PARENT_SPAN_ID,
    traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
    startTimeUnixNano: '1700000000000000000',
    endTimeUnixNano: '1700000001000000000',
    durationMs: 42,
    status: 'ok',
    attributes: { 'gen_ai.operation.name': 'step.execute', attempts: 1 },
    ...overrides,
  })
}

function writeWaterfall(dir, lines) {
  const telemetryDir = join(dir, '.pantheon', 'telemetry')
  mkdirSync(telemetryDir, { recursive: true })
  writeFileSync(join(telemetryDir, 'waterfall.jsonl'), `${lines.join('\n')}\n`)
}

test('loadWaterfallProjection parses valid spans with operation name, trace/parent linkage and duration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-waterfall-'))
  try {
    writeWaterfall(dir, [
      spanLine(),
      spanLine({
        name: 'tool.call',
        spanId: CHILD_SPAN_ID,
        parentSpanId: SPAN_ID,
        traceparent: `00-${TRACE_ID}-${CHILD_SPAN_ID}-01`,
        durationMs: 7,
        status: 'error',
        attributes: { 'gen_ai.operation.name': 'tool.call' },
      }),
    ])

    const projection = loadWaterfallProjection(dir)
    assert.equal(projection.state, 'ok')
    assert.equal(projection.corruptLines, 0)
    assert.equal(projection.scannedLines, 2)
    assert.equal(projection.spans.length, 2)

    const [root, child] = projection.spans
    assert.equal(root.operationName, 'step.execute')
    assert.equal(root.traceId, TRACE_ID)
    assert.equal(root.spanId, SPAN_ID)
    assert.equal(root.parentSpanId, PARENT_SPAN_ID)
    assert.equal(root.durationMs, 42)
    assert.equal(root.status, 'ok')

    assert.equal(child.operationName, 'tool.call')
    assert.equal(child.parentSpanId, SPAN_ID)
    assert.equal(child.status, 'error')

    assert.deepEqual(
      readWaterfallSpans(dir).map((s) => s.spanId),
      [SPAN_ID, CHILD_SPAN_ID],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('corrupt waterfall lines are skipped and counted (bad JSON, bad trace ids, wrong kind)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-waterfall-corrupt-'))
  try {
    writeWaterfall(dir, [
      '{ this is not json',
      spanLine({ kind: 'event' }),
      spanLine({ traceId: 'xyz-not-hex' }),
      spanLine({ traceId: '0'.repeat(32) }),
      spanLine({ spanId: 'short' }),
      spanLine(),
    ])

    const projection = loadWaterfallProjection(dir)
    assert.equal(projection.state, 'ok')
    assert.equal(projection.spans.length, 1)
    assert.equal(projection.spans[0].spanId, SPAN_ID)
    assert.equal(projection.corruptLines, 5)
    assert.equal(projection.scannedLines, 6)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('waterfall attributes pass through redaction: denylisted keys dropped, secrets replaced, scalars kept, nothing invented', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-waterfall-redact-'))
  try {
    // Assembled from parts so the fixture never contains a literal
    // provider-key-shaped string (gitleaks blocks those even as fakes).
    const fakeApiKey = ['sk', 'abcdefgh12345678'].join('-')
    writeWaterfall(dir, [
      spanLine({
        attributes: {
          prompt: 'the full user prompt text',
          api_key: fakeApiKey,
          note: 'denylisted key, dropped by the server redaction',
          annotation: 'token=supersecretvalue123',
          'gen_ai.operation.name': 'agent.handoff',
          attempts: 3,
          sampled: true,
          nested: { secret: 'inside-object' },
          long: 'y'.repeat(200),
        },
      }),
    ])

    const projection = loadWaterfallProjection(dir)
    assert.equal(projection.spans.length, 1)
    const span = projection.spans[0]
    assert.equal(span.operationName, 'agent.handoff')
    assert.equal(span.attributes.prompt, undefined)
    assert.equal(span.attributes.api_key, undefined)
    assert.equal(span.attributes.note, undefined)
    assert.equal(span.attributes.annotation, '[REDACTED]')
    assert.equal(span.attributes.attempts, 3)
    assert.equal(span.attributes.sampled, true)
    assert.equal(span.attributes.nested, undefined)
    assert.equal(span.attributes.long.length, 128)

    const serialized = JSON.stringify(span)
    assert.doesNotMatch(serialized, /supersecretvalue123/)
    assert.ok(!serialized.includes(fakeApiKey))
    assert.doesNotMatch(serialized, /user prompt text/)
    assert.doesNotMatch(serialized, /inside-object/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('missing waterfall file is empty; a file with only corrupt lines is corrupt (not empty)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-waterfall-empty-'))
  try {
    const missing = loadWaterfallProjection(dir)
    assert.equal(missing.state, 'empty')
    assert.deepEqual(missing.spans, [])
    assert.equal(missing.corruptLines, 0)

    writeWaterfall(dir, ['{bad', '{"kind":"span","traceId":"nope"}'])
    const corrupt = loadWaterfallProjection(dir)
    assert.equal(corrupt.state, 'corrupt')
    assert.deepEqual(corrupt.spans, [])
    assert.equal(corrupt.corruptLines, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cockpit snapshot carries the waterfall projection additively alongside deepwork state', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-waterfall-snap-'))
  try {
    writeWaterfall(dir, [spanLine(), '{corrupt'])
    const snapshot = buildCockpitSnapshot({ workspaceDir: dir, children: [] })
    assert.equal(snapshot.flightdeck.waterfall?.state, 'ok')
    assert.equal(snapshot.flightdeck.waterfall?.spans.length, 1)
    assert.equal(snapshot.flightdeck.waterfall?.corruptLines, 1)
    assert.equal(snapshot.deepwork?.state, 'empty')
    assert.deepEqual(snapshot.deepwork?.plans, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
