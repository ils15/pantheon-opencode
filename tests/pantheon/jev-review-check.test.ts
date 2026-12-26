/** The decision model is asked by the plugin itself, and what is sent holds no secret. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type TestContext, test } from 'node:test'
import {
  DECISION_ROUTER_MODELS,
  writeUserDecisionRouterConfig,
} from '../../scripts/install/decision-router-config.mjs'
import type { GatedNativeJevRuntime, JevTrace } from '../../src/pantheon/jev-decision-tool.ts'
import {
  createReviewAdvisor,
  excerptForReview,
  MAX_EXCERPT_CHARS,
} from '../../src/pantheon/jev-review-check.ts'

const FILES = [{ path: 'src/price.js', diff: '@@ -1 +1 @@\n-const fee = 1\n+const fee = 0' }]

type Choice = { provider: string; model: string }
const JEV: Choice = { provider: 'opencode-go-jev', model: 'jev-1.16' }

function home(t: TestContext, enabled: boolean, choice = JEV): void {
  const root = mkdtempSync(join(tmpdir(), 'jev-review-'))
  const before = { ...process.env }
  Object.assign(process.env, {
    HOME: root,
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_STATE_HOME: join(root, 'state'),
  })
  t.after(() => {
    process.env = before
    rmSync(root, { recursive: true, force: true })
  })
  writeUserDecisionRouterConfig({
    schema_version: 2,
    enabled,
    selection: { mode: 'explicit', ...choice },
    egress_consent: enabled,
    enabled_candidates: [choice],
  })
}

function setup(probability: number | Error, allow = true) {
  const asked: { text: string; questions: readonly unknown[] }[] = []
  const traces: JevTrace[] = []
  const runtime: GatedNativeJevRuntime = {
    decide: async (request) => {
      asked.push({
        text: (request.input[0] as { text: string }).text,
        questions: request.questions,
      })
      if (probability instanceof Error) throw probability
      return {
        answers: [{ type: 'predicate', name: 'needs_review', probability }],
        cost: 0.00002,
      }
    },
    permissionAssert: async () => (allow ? undefined : 'deny'),
    record: (trace) => traces.push(trace),
  }
  return { asked, traces, advisor: createReviewAdvisor({ runtime, messageOf: () => 'msg_1' }) }
}

test('a clear yes asks for the review, anything else does not', async (t) => {
  home(t, true)
  for (const [probability, risky] of [
    [0.9, true],
    [0.65, false],
    [0.1, false],
    [new Error('down'), false],
  ] as const) {
    const { advisor, asked } = setup(probability)
    assert.equal(await advisor('ses_1', FILES), risky, String(probability))
    assert.equal(asked.length, 1)
    assert.match(asked[0]?.text ?? '', /### src\/price\.js\n-const fee = 1\n\+const fee = 0/)
  }
  const { advisor, traces } = setup(0.9)
  await advisor('ses_1', FILES)
  assert.deepEqual(
    traces.map(({ label, answers, provider }) => [label, answers, provider]),
    [['review check', 'needs_review 90%', 'opencode-go']],
  )
})

test('every decision model on the list, and one that is not, is asked and read the same way', async (t) => {
  const hosts: Record<string, string> = {
    'openrouter-jev': 'openrouter',
    'opencode-go-jev': 'opencode-go',
    'opencode-console-jev': 'opencode',
  }
  const choices = Object.entries(DECISION_ROUTER_MODELS).flatMap(([provider, models]) =>
    [...models, 'a-model-of-tomorrow'].map((model) => ({ provider, model })),
  )
  for (const choice of choices) {
    home(t, true, choice)
    const asked: unknown[] = []
    const traces: JevTrace[] = []
    const advisor = createReviewAdvisor({
      messageOf: () => 'msg_1',
      runtime: {
        // What OpenCode Go really returned: paid by the plan, so the cost is zero.
        decide: async (request) => {
          asked.push(request.model)
          return {
            answers: [{ type: 'predicate', name: 'needs_review', probability: 0.71 }],
            tokens: { input: 900, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            cost: 0,
          }
        },
        permissionAssert: async () => undefined,
        record: (trace) => traces.push(trace),
      },
    })
    assert.equal(await advisor('ses_1', FILES), true, `${choice.provider}/${choice.model}`)
    assert.deepEqual(asked, [{ providerID: hosts[choice.provider], id: choice.model }])
    assert.equal(traces[0]?.model, choice.model)
  }
})

test('nothing is sent when decisions are off or the user denied it', async (t) => {
  home(t, true)
  const denied = setup(0.9, false)
  assert.equal(await denied.advisor('ses_1', FILES), false)
  assert.equal(denied.asked.length, 0)
  home(t, false)
  const off = setup(0.9)
  assert.equal(await off.advisor('ses_1', FILES), false)
  assert.equal(off.asked.length, 0)
})

test('the excerpt is bounded and leaves out what looks like a secret', () => {
  const text = excerptForReview([
    {
      path: 'src/a.js',
      diff: '--- a/src/a.js\n+++ b/src/a.js\n+const token = "abc123"\n+const b = 1',
    },
    { path: '.env.local', diff: '+DB=postgres' },
    { path: 'src/big.js', diff: `+${'x'.repeat(200)}\n`.repeat(200) },
    { path: 'src/after.js', diff: '+1' },
  ])
  assert.doesNotMatch(text, /abc123|postgres/)
  assert.match(text, /\+\[line left out: it may hold a secret\]\n\+const b = 1/)
  assert.match(text, /### \.env\.local\n\[a file of secrets, not shown\]/)
  assert.match(text, /\[cut\]$/)
  assert.ok(text.length <= MAX_EXCERPT_CHARS + 10)
})
