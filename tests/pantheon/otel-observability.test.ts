import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { getSharedBus } from '../../src/pantheon/bus.ts'
import {
  appendWaterfallSpan,
  readCockpitBusEvents,
  readWaterfallSpans,
  wireCockpitBusRecorder,
} from '../../src/pantheon/cockpit-events.ts'
import {
  createChildTraceContext,
  createSpanRecord,
  OtelHttpExporter,
  type OtelSpanRecord,
  parseTraceparent,
  sanitizeSpanAttributes,
  toOtlpJsonPayload,
} from '../../src/pantheon/otel-exporter.ts'
import { createStepLedgerTool } from '../../src/pantheon/step-ledger.ts'
import { runAtomicStepSubSession } from '../../src/pantheon/step-runner.ts'

const SECRET = 'sk-live-SECRETVALUE1234567890'
const PASSWORD = 'hunter2secretvalue'

function initGitRepo(dir: string): void {
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'test@pantheon.dev'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Pantheon Test'], { cwd: dir })
  writeFileSync(join(dir, 'app.ts'), 'export const version = 1\n')
  execFileSync('git', ['add', 'app.ts'], { cwd: dir })
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
}

function makeDomain(dir: string, captured?: { prompts: string[] }) {
  const ledger = createStepLedgerTool(dir)
  return {
    create: async () => ({ id: `ses_${Math.random().toString(16).slice(2)}` }),
    prompt: async (input: { sessionID: string; text: string }) => {
      captured?.prompts.push(input.text)
      const targetKey = /stepKey:\s*(\S+)/.exec(input.text)?.[1] ?? 'step-1'
      await ledger.execute(
        { action: 'record_mutation', stepKey: targetKey, files: ['app.ts'] },
        { directory: dir },
      )
      await ledger.execute(
        { action: 'record_verification', stepKey: targetKey, command: 'node --test', exitCode: 0 },
        { directory: dir },
      )
      await ledger.execute({ action: 'complete_step', stepKey: targetKey }, { directory: dir })
      return { ok: true }
    },
    wait: async () => ({ status: 'completed' }),
    remove: async () => {},
  }
}

function capturingExporter() {
  const spans: OtelSpanRecord[] = []
  return {
    spans,
    exportSpans: async (batch: readonly OtelSpanRecord[]) => {
      spans.push(...batch)
      return { exported: batch.length, failed: 0 }
    },
  }
}

test('trace propagation: parent traceparent -> child span parentSpanId, same traceId', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-otel-prop-'))
  const prompts: string[] = []
  try {
    initGitRepo(dir)
    const domain = makeDomain(dir, { prompts })
    const parent = await runAtomicStepSubSession({
      sessionDomain: domain,
      cwd: dir,
      stepKey: 'otel-parent',
      objective: 'parent objective',
      agent: 'brontes',
    })
    assert.equal(parent.ok, true)
    assert.ok(parent.traceContext)
    assert.match(parent.traceContext.traceId, /^[0-9a-f]{32}$/)
    assert.match(parent.traceContext.spanId, /^[0-9a-f]{16}$/)
    assert.equal(parent.traceContext.parentSpanId, undefined)
    assert.equal(
      parent.traceContext.traceparent,
      `00-${parent.traceContext.traceId}-${parent.traceContext.spanId}-01`,
    )
    assert.deepEqual(parseTraceparent(parent.traceContext.traceparent), {
      traceId: parent.traceContext.traceId,
      spanId: parent.traceContext.spanId,
      sampled: true,
    })

    const exporter = capturingExporter()
    const child = await runAtomicStepSubSession({
      sessionDomain: domain,
      cwd: dir,
      stepKey: 'otel-child',
      objective: 'child objective',
      agent: 'brontes',
      parentTraceContext: parent.traceContext,
      otelExporter: exporter,
    })
    assert.equal(child.ok, true)
    assert.equal(child.traceContext?.traceId, parent.traceContext.traceId)
    assert.equal(child.traceContext?.parentSpanId, parent.traceContext?.spanId)
    assert.notEqual(child.traceContext?.spanId, parent.traceContext?.spanId)

    const stepSpan = exporter.spans.find((s) => s.name === 'step.execute')
    assert.ok(stepSpan, 'step.execute span exported')
    assert.equal(stepSpan.traceId, parent.traceContext.traceId)
    assert.equal(stepSpan.spanId, child.traceContext?.spanId)
    assert.equal(stepSpan.parentSpanId, parent.traceContext.spanId)
    assert.equal(stepSpan.attributes['gen_ai.operation.name'], 'step.execute')
    const handoff = exporter.spans.find((s) => s.name === 'agent.handoff')
    assert.ok(handoff, 'agent.handoff span exported')
    assert.equal(handoff.parentSpanId, child.traceContext?.spanId)
    assert.equal(handoff.traceId, parent.traceContext.traceId)

    // String traceparent form resolves identically.
    const viaString = createChildTraceContext(parent.traceContext.traceparent)
    assert.equal(viaString.traceId, parent.traceContext.traceId)
    assert.equal(viaString.parentSpanId, parent.traceContext.spanId)

    // Child prompt carries this step's traceparent (step context propagation).
    assert.ok(prompts.some((p) => p.includes(`traceparent: ${child.traceContext?.traceparent}`)))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('redaction: secrets in objective/extraContext never appear in spans, waterfall, or OTLP payload', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-otel-redact-'))
  try {
    initGitRepo(dir)
    const exporter = capturingExporter()
    const res = await runAtomicStepSubSession({
      sessionDomain: makeDomain(dir),
      cwd: dir,
      stepKey: 'otel-redact',
      objective: `use key ${SECRET} and password=${PASSWORD}`,
      agent: 'brontes',
      extraContext: `context ${SECRET} Bearer ${SECRET}`,
      otelExporter: exporter,
    })
    assert.equal(res.ok, true)
    assert.ok(exporter.spans.length > 0)
    const spansJson = JSON.stringify(exporter.spans)
    const otlpJson = JSON.stringify(toOtlpJsonPayload(exporter.spans))
    const waterfallPath = join(dir, '.pantheon', 'telemetry', 'waterfall.jsonl')
    assert.ok(existsSync(waterfallPath), 'waterfall.jsonl written')
    const waterfall = readFileSync(waterfallPath, 'utf8')
    for (const secret of [SECRET, PASSWORD]) {
      assert.equal(spansJson.includes(secret), false, 'secret not in spans')
      assert.equal(otlpJson.includes(secret), false, 'secret not in OTLP payload')
      assert.equal(waterfall.includes(secret), false, 'secret not in waterfall')
    }
    const records = readWaterfallSpans(dir)
    assert.ok(
      records.some((r) => r.name === 'step.execute' && r.traceId === res.traceContext?.traceId),
    )

    // Direct sanitizer: denylisted keys dropped, secret-like values redacted, counts kept.
    const clean = sanitizeSpanAttributes({
      prompt: SECRET,
      objective: 'anything',
      note: `token=${SECRET}`,
      steps: 3,
      ok: true,
    })
    assert.equal(clean.prompt, undefined)
    assert.equal(clean.objective, undefined)
    assert.equal(JSON.stringify(clean).includes(SECRET), false)
    assert.equal(clean.steps, 3)
    assert.equal(clean.ok, true)

    // appendWaterfallSpan re-sanitizes on write even for caller-built spans.
    const span = createSpanRecord({
      name: 'tool.call',
      traceContext: res.traceContext ?? createChildTraceContext(undefined),
      startMs: Date.now(),
      endMs: Date.now() + 1,
      status: 'ok',
      attributes: { detail: SECRET, tool: 'bash' },
    })
    appendWaterfallSpan(dir, span)
    assert.equal(readFileSync(waterfallPath, 'utf8').includes(SECRET), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('exporter off by default: zero network calls', async () => {
  let fetchCalls = 0
  const countingFetch = (async () => {
    fetchCalls += 1
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  const exporter = new OtelHttpExporter({ fetchFn: countingFetch })
  assert.equal(exporter.enabled, false)
  const span = createSpanRecord({
    name: 'step.execute',
    traceContext: createChildTraceContext(undefined),
    startMs: Date.now(),
    endMs: Date.now(),
    status: 'ok',
    attributes: {},
  })
  const result = await exporter.exportSpans([span])
  assert.equal(fetchCalls, 0)
  assert.deepEqual(result, { exported: 0, failed: 0 })

  // Default (env) exporter inside a step also stays silent when endpoint unset.
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-otel-off-'))
  const prevEndpoint = process.env.PANTHEON_OTEL_ENDPOINT
  const prevFetch = globalThis.fetch
  delete process.env.PANTHEON_OTEL_ENDPOINT
  let globalCalls = 0
  globalThis.fetch = (async () => {
    globalCalls += 1
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  try {
    initGitRepo(dir)
    const res = await runAtomicStepSubSession({
      sessionDomain: makeDomain(dir),
      cwd: dir,
      stepKey: 'otel-off',
      objective: 'no network expected',
      agent: 'brontes',
    })
    assert.equal(res.ok, true)
    assert.equal(globalCalls, 0)
  } finally {
    globalThis.fetch = prevFetch
    if (prevEndpoint === undefined) delete process.env.PANTHEON_OTEL_ENDPOINT
    else process.env.PANTHEON_OTEL_ENDPOINT = prevEndpoint
    rmSync(dir, { recursive: true, force: true })
  }
})

test('exporter failure never fails the step (throwing exporter + rejected fetch + non-2xx)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-otel-failopen-'))
  try {
    initGitRepo(dir)
    const throwing = {
      exportSpans: async () => {
        throw new Error('collector exploded')
      },
    }
    const res = await runAtomicStepSubSession({
      sessionDomain: makeDomain(dir),
      cwd: dir,
      stepKey: 'otel-failopen',
      objective: 'step must survive telemetry failure',
      agent: 'brontes',
      otelExporter: throwing,
    })
    assert.equal(res.ok, true)
    assert.equal(res.stepState, 'done')
    assert.ok(res.traceContext)

    const span = createSpanRecord({
      name: 'tool.call',
      traceContext: createChildTraceContext(undefined),
      startMs: Date.now(),
      endMs: Date.now(),
      status: 'error',
      attributes: {},
    })
    const rejecting = new OtelHttpExporter({
      endpoint: 'http://collector.invalid',
      timeoutMs: 250,
      fetchFn: (async () => {
        throw new Error('network down')
      }) as typeof fetch,
    })
    assert.deepEqual(await rejecting.exportSpans([span]), { exported: 0, failed: 1 })
    assert.equal(rejecting.stats.failures, 1)

    const http500 = new OtelHttpExporter({
      endpoint: 'http://collector.invalid/',
      timeoutMs: 250,
      fetchFn: (async () => new Response('nope', { status: 500 })) as typeof fetch,
    })
    assert.deepEqual(await http500.exportSpans([span]), { exported: 0, failed: 1 })
    assert.equal(http500.stats.failures, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('OTLP/HTTP enabled: hand-rolled payload posted to /v1/traces', async () => {
  const seen: { url: string; body: string }[] = []
  const exporter = new OtelHttpExporter({
    endpoint: 'http://collector.test:4318',
    timeoutMs: 250,
    fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), body: String(init?.body ?? '') })
      return new Response('{}', { status: 200 })
    }) as typeof fetch,
  })
  assert.equal(exporter.enabled, true)
  const ctx = createChildTraceContext(undefined)
  const span = createSpanRecord({
    name: 'step.execute',
    traceContext: ctx,
    startMs: 1_700_000_000_000,
    endMs: 1_700_000_000_050,
    status: 'ok',
    attributes: { stepKey: 's1', turnsUsed: 1 },
  })
  const result = await exporter.exportSpans([span])
  assert.deepEqual(result, { exported: 1, failed: 0 })
  assert.equal(seen.length, 1)
  assert.equal(seen[0]?.url, 'http://collector.test:4318/v1/traces')
  const payload = JSON.parse(seen[0]?.body ?? '{}') as {
    resourceSpans: Array<{
      scopeSpans: Array<{ spans: Array<Record<string, unknown>> }>
    }>
  }
  const posted = payload.resourceSpans[0]?.scopeSpans[0]?.spans[0]
  assert.equal(posted?.name, 'step.execute')
  assert.equal(posted?.traceId, ctx.traceId)
  assert.equal(posted?.spanId, ctx.spanId)
  assert.match(String(posted?.startTimeUnixNano), /^[0-9]+$/)
  assert.equal(exporter.stats.exported, 1)
})

test('bus + cockpit: step:executed carries trace fields, recorder persists them additively', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-otel-bus-'))
  const stop = wireCockpitBusRecorder(dir)
  const seen: Array<{ stepKey: string; traceId?: string }> = []
  const off = getSharedBus().on('step:executed', (ev) => seen.push(ev))
  try {
    initGitRepo(dir)
    const res = await runAtomicStepSubSession({
      sessionDomain: makeDomain(dir),
      cwd: dir,
      stepKey: 'otel-bus',
      objective: 'bus mirror',
      agent: 'brontes',
      otelExporter: capturingExporter(),
    })
    assert.equal(res.ok, true)
    assert.equal(seen.length, 1)
    assert.equal(seen[0]?.traceId, res.traceContext?.traceId)
    const events = readCockpitBusEvents(dir, 10)
    const persisted = events.find((e) => e.kind === 'step:executed')
    assert.ok(persisted, 'cockpit persisted step:executed')
    assert.equal(persisted.traceId, res.traceContext?.traceId)
    assert.equal(persisted.spanId, res.traceContext?.spanId)
    assert.equal(persisted.traceparent, res.traceContext?.traceparent)
  } finally {
    off()
    stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
