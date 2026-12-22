/**
 * Tests for `src/pantheon/host-native-actions.ts` (B5, opencode-v26-alignment).
 *
 * Proves the two 2.6 native hook/action bridges:
 *   - `context.tool.call` lives on the TOOL EXECUTION context (Tool.Context),
 *     never on the plugin setup `ctx.tool` (ToolDomain = transform/hook/list).
 *     When present it routes native `question`/`read` calls; when absent or
 *     failing, callers keep their existing direct fallback unchanged.
 *   - `session.interrupt` is preferred for runaway sessions/sub-sessions with
 *     `session.abort` as the legacy fallback; a throwing/rejecting interrupt
 *     degrades to abort without bubbling.
 *
 * Run with: npx tsx tests/pantheon/host-native-actions.test.ts
 */
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { GoalLoopRunner } from '../../src/pantheon/goal-loop-runner.ts'
import {
  askQuestionThroughToolCall,
  callHostToolThroughContext,
  callHostToolWithFallback,
  interruptOrAbortSession,
  NATIVE_QUESTION_TOOL,
  NATIVE_READ_TOOL,
  readFileThroughToolCall,
} from '../../src/pantheon/host-native-actions.ts'
import { runAtomicStepSubSession } from '../../src/pantheon/step-runner.ts'

interface RecordedCall {
  readonly thisValue: unknown
  readonly name: string
  readonly input: unknown
}

function executionContextWithToolCall(impl?: {
  call?: (input: { name: string; input: unknown }) => unknown
}): { ctx: Record<string, unknown>; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  const tool = {
    async call(this: unknown, name: string, input: unknown) {
      calls.push({ thisValue: this, name, input })
      if (impl?.call !== undefined) return await impl.call({ name, input })
      return { output: `result:${name}` }
    },
  }
  return { ctx: { sessionID: 'ses_tool_ctx', tool }, calls }
}

// ─── tool.call routing ──────────────────────────────────────────────────

test('tool.call present: routes question and read through the execution context', async () => {
  const { ctx, calls } = executionContextWithToolCall()
  const payload = { path: 'README.md', offset: 1, limit: 20 }

  const readOutcome = await readFileThroughToolCall(ctx, payload)
  assert.equal(readOutcome.routed, true)
  assert.equal(readOutcome.ok, true)
  if (readOutcome.routed && readOutcome.ok) {
    assert.deepEqual(readOutcome.result, { output: `result:${NATIVE_READ_TOOL}` })
  }
  const questionOutcome = await askQuestionThroughToolCall(ctx, {
    marker: 'j1-approval-abcdef012345',
    question: 'Approve this exact call?',
  })
  assert.equal(questionOutcome.routed, true)
  assert.equal(questionOutcome.ok, true)

  assert.equal(calls.length, 2)
  assert.equal(calls[0]?.name, NATIVE_READ_TOOL)
  assert.deepEqual(calls[0]?.input, payload)
  // `this` binding stays on the host tool object (host validation may rely on it).
  assert.equal(calls[0]?.thisValue, ctx.tool)
  assert.equal(calls[1]?.name, NATIVE_QUESTION_TOOL)
  const questionInput = calls[1]?.input as { questions?: Array<{ question: string }> } | undefined
  const questions = questionInput?.questions
  assert.ok(Array.isArray(questions) && questions.length === 1)
  assert.match(questions[0]?.question ?? '', /j1-approval-abcdef012345/)
})

test('tool.call absent (legacy host / setup ctx.tool shape): callers keep the fallback', async () => {
  const legacyContexts: readonly unknown[] = [
    undefined,
    null,
    {},
    // Plugin setup `ctx.tool` is a ToolDomain (transform/hook/list), NOT Tool.Context.
    {
      tool: { transform: async () => undefined, hook: async () => undefined, list: async () => [] },
    },
    { tool: { call: 'not-a-function' } },
  ]
  for (const ctx of legacyContexts) {
    const outcome = await callHostToolThroughContext(ctx, NATIVE_QUESTION_TOOL, { questions: [] })
    assert.equal(outcome.routed, false)
    assert.equal(outcome.ok, false)

    let fallbackCalls = 0
    const wrapped = await callHostToolWithFallback(ctx, NATIVE_READ_TOOL, { path: 'a.md' }, () => {
      fallbackCalls += 1
      return 'direct-read'
    })
    assert.equal(fallbackCalls, 1)
    assert.equal(wrapped.source, 'fallback')
    assert.equal(wrapped.value, 'direct-read')
  }
})

test('tool.call throwing or rejecting degrades to the fallback without bubbling', async () => {
  const thrower = executionContextWithToolCall({
    call: () => {
      throw new Error('host validation failed')
    },
  })
  const rejecter = executionContextWithToolCall({
    call: async () => {
      throw new Error('permission denied')
    },
  })
  for (const { ctx } of [thrower, rejecter]) {
    const outcome = await callHostToolThroughContext(ctx, NATIVE_QUESTION_TOOL, { questions: [] })
    assert.equal(outcome.routed, true)
    assert.equal(outcome.ok, false)

    let fallbackCalls = 0
    const wrapped = await callHostToolWithFallback(ctx, NATIVE_READ_TOOL, { path: 'a.md' }, () => {
      fallbackCalls += 1
      return 'direct-read'
    })
    assert.equal(fallbackCalls, 1)
    assert.equal(wrapped.source, 'fallback')
    assert.equal(wrapped.value, 'direct-read')
    assert.ok(typeof wrapped.error === 'string' && wrapped.error.length > 0)
  }
})

test('hostile getter on context.tool never throws', async () => {
  const hostile = {
    get tool() {
      throw new Error('boom:tool')
    },
  }
  const outcome = await callHostToolThroughContext(hostile, NATIVE_QUESTION_TOOL, {})
  assert.equal(outcome.routed, false)
  assert.equal(outcome.ok, false)
})

// ─── session.interrupt / abort fallback ─────────────────────────────────

test('interrupt present: uses interrupt with the sessionID and does not call abort', async () => {
  const calls: Array<{ method: string; sessionID: string }> = []
  const sessionDomain = {
    interrupt: async (input: { sessionID: string }) => {
      calls.push({ method: 'interrupt', sessionID: input.sessionID })
      return { ok: true }
    },
    abort: async (input: { sessionID: string }) => {
      calls.push({ method: 'abort', sessionID: input.sessionID })
      return { ok: true }
    },
  }
  const outcome = await interruptOrAbortSession(sessionDomain, 'ses_runaway')
  assert.equal(outcome.method, 'interrupt')
  assert.deepEqual(calls, [{ method: 'interrupt', sessionID: 'ses_runaway' }])
})

test('interrupt absent (legacy host): falls back to abort', async () => {
  const calls: Array<{ method: string; sessionID: string }> = []
  const sessionDomain = {
    abort: async (input: { sessionID: string }) => {
      calls.push({ method: 'abort', sessionID: input.sessionID })
      return { ok: true }
    },
  }
  const outcome = await interruptOrAbortSession(sessionDomain, 'ses_legacy')
  assert.equal(outcome.method, 'abort')
  assert.deepEqual(calls, [{ method: 'abort', sessionID: 'ses_legacy' }])
})

test('interrupt rejecting or throwing degrades to abort without bubbling', async () => {
  for (const interrupt of [
    async () => {
      throw new Error('interrupt failed')
    },
    () => {
      throw new Error('interrupt threw')
    },
  ]) {
    const calls: Array<{ method: string; sessionID: string }> = []
    const sessionDomain = {
      interrupt,
      abort: async (input: { sessionID: string }) => {
        calls.push({ method: 'abort', sessionID: input.sessionID })
      },
    }
    const outcome = await interruptOrAbortSession(sessionDomain, 'ses_fallback')
    assert.equal(outcome.method, 'abort')
    assert.ok(typeof outcome.interruptError === 'string' && outcome.interruptError.length > 0)
    assert.deepEqual(calls, [{ method: 'abort', sessionID: 'ses_fallback' }])
  }
})

test('no interrupt/abort or invalid input returns none and never throws', async () => {
  assert.equal((await interruptOrAbortSession(undefined, 'ses_x')).method, 'none')
  assert.equal((await interruptOrAbortSession({}, 'ses_x')).method, 'none')
  assert.equal((await interruptOrAbortSession({ abort: 'nope' }, 'ses_x')).method, 'none')
  assert.equal(
    (await interruptOrAbortSession({ interrupt: async () => undefined }, '')).method,
    'none',
  )
  assert.equal(
    (
      await interruptOrAbortSession(
        {
          get interrupt() {
            throw new Error('boom:interrupt')
          },
        },
        'ses_x',
      )
    ).method,
    'none',
  )
})

// ─── wiring: step-runner wall-clock timeout ─────────────────────────────

function initGitRepo(dir: string): void {
  execFileSync('git', ['init', '-q', dir])
  execFileSync('git', ['config', 'user.email', 'test@pantheon.dev'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Pantheon Test'], { cwd: dir })
  writeFileSync(join(dir, 'app.ts'), 'export const x = 1\n')
  execFileSync('git', ['add', 'app.ts'], { cwd: dir })
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
}

async function runWallClockTimeoutStep(
  hooks: {
    interrupt?: (input: { sessionID: string }) => Promise<unknown>
    abort?: (input: { sessionID: string }) => Promise<unknown>
  },
  t: test.TestContext,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-native-interrupt-'))
  try {
    initGitRepo(dir)
    const realSetTimeout = globalThis.setTimeout
    let promptCalls = 0
    const sessionDomain = {
      create: async () => ({ id: 'ses-wc-native' }),
      prompt: async () => {
        promptCalls += 1
        await new Promise((r) => setTimeout(r, 25))
        return { ok: true }
      },
      wait: async () => ({ status: 'running' }),
      remove: async () => {},
      ...hooks,
    }
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const runPromise = runAtomicStepSubSession({
      sessionDomain,
      cwd: dir,
      stepKey: 'wc-native-1',
      objective: 'Slow step',
      agent: 'brontes',
      maxTurns: 5,
      wallClockMs: 10,
    })
    const readyDeadline = performance.now() + 10_000
    while (promptCalls === 0) {
      assert.ok(performance.now() < readyDeadline, 'runner never dispatched its first prompt')
      await new Promise((r) => realSetTimeout(r, 2))
    }
    await new Promise((r) => setImmediate(r))
    t.mock.timers.tick(10)
    const res = await runPromise
    assert.equal(res.haltedReason, 'wall_clock_exceeded')
    t.mock.timers.tick(15)
    await new Promise((r) => setImmediate(r))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('step-runner wall-clock timeout prefers session.interrupt when present', async (t) => {
  const calls: string[] = []
  await runWallClockTimeoutStep(
    {
      interrupt: async () => {
        calls.push('interrupt')
      },
      abort: async () => {
        calls.push('abort')
      },
    },
    t,
  )
  assert.deepEqual(calls, ['interrupt'])
})

test('step-runner wall-clock timeout falls back to session.abort on legacy hosts', async (t) => {
  const calls: string[] = []
  await runWallClockTimeoutStep(
    {
      abort: async () => {
        calls.push('abort')
      },
    },
    t,
  )
  assert.deepEqual(calls, ['abort'])
})

test('step-runner wall-clock timeout degrades from rejecting interrupt to abort', async (t) => {
  const calls: string[] = []
  await runWallClockTimeoutStep(
    {
      interrupt: async () => {
        calls.push('interrupt')
        throw new Error('interrupt rejected')
      },
      abort: async () => {
        calls.push('abort')
      },
    },
    t,
  )
  assert.deepEqual(calls, ['interrupt', 'abort'])
})

// ─── wiring: goal-loop runner stagnation/timeout ────────────────────────

function memoryGoalStore() {
  let goal: Record<string, unknown> | undefined
  return {
    async load(): Promise<never> {
      return goal as never
    },
    async save(next: Record<string, unknown>): Promise<void> {
      goal = { ...next }
    },
  }
}

test('goal-loop runner stops a stagnated session through interrupt/abort', async () => {
  const calls: string[] = []
  let ticks = 0
  let clock = 1_000_000
  const store = memoryGoalStore()
  const runner = new GoalLoopRunner({
    config: { enabled: true, maxContinuations: 10, cooldownMs: 1000 },
    store,
    now: () => clock,
    sessionDomain: {
      interrupt: async (input) => {
        calls.push(`interrupt:${input.sessionID}`)
      },
      abort: async (input) => {
        calls.push(`abort:${input.sessionID}`)
      },
    },
    onContinuation: async () => {
      ticks += 1
      return { changedFiles: [] }
    },
  })
  await runner.start('ses_stagnant', 'objective')
  const signal = { type: 'session.execution.succeeded', sessionID: 'ses_stagnant' } as const
  await runner.handleExecutionSucceeded(signal)
  clock += 1000
  const second = await runner.handleExecutionSucceeded(signal)
  assert.equal(second.status, 'stopped')
  assert.equal(second.reason, 'stagnation_no_diff')
  assert.equal(ticks, 2)
  assert.deepEqual(calls, ['interrupt:ses_stagnant'])
})

test('goal-loop runner wall-clock timeout prefers interrupt and degrades to abort', async () => {
  const calls: string[] = []
  let clock = 2_000_000
  const store = memoryGoalStore()
  const runner = new GoalLoopRunner({
    config: { enabled: true, maxContinuations: 10, cooldownMs: 1000 },
    store,
    now: () => clock,
    wallClockMs: 1,
    sessionDomain: {
      interrupt: async () => {
        calls.push('interrupt')
        throw new Error('no interrupt')
      },
      abort: async () => {
        calls.push('abort')
      },
    },
    onContinuation: () => new Promise(() => {}),
  })
  await runner.start('ses_timeout', 'objective')
  const pending = runner.handleExecutionSucceeded({
    type: 'session.execution.succeeded',
    sessionID: 'ses_timeout',
  })
  await new Promise((r) => setTimeout(r, 15))
  const result = await pending
  assert.equal(result.status, 'timeout')
  assert.deepEqual(calls, ['interrupt', 'abort'])
  clock += 1
})
