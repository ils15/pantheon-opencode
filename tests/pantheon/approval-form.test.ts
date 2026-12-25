/**
 * Tests for `src/pantheon/approval-form.ts` (deepwork `opencode-v26-alignment`, B1).
 *
 * Proves the feature-detected `session.form` approval path:
 *   - a form-capable host runs create → poll → answer → normalized decision;
 *   - a legacy host (no form) signals fallthrough without throwing so the
 *     existing `question` handoff stays untouched;
 *   - a throwing/partial form API fails open to fallthrough, never throws;
 *   - malformed or unknown answers never auto-approve;
 *   - waits are bounded and cancellable via AbortSignal.
 *
 * Run with: npx tsx tests/pantheon/approval-form.test.ts
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  APPROVAL_FORM_DECISION_KEY,
  formatNonInteractiveApprovalError,
  isApprovedFormDecision,
  isNonInteractiveApprovalMode,
  requestApprovalViaForm,
} from '../../src/pantheon/approval-form.ts'

const REQUEST = {
  sessionID: 'ses_approval_1',
  actionHash: 'abcdef0123456789',
  kind: 'guardrail' as const,
  marker: 'guardrail-approval-abcdef012345',
  tool: 'edit',
  timeoutMs: 500,
  pollIntervalMs: 1,
}

type Recorded = Record<string, unknown>

function formHost(overrides: {
  create?: (input: Recorded) => unknown
  get?: (input: Recorded) => unknown
  read?: (input: Recorded) => unknown
  cancel?: (input: Recorded) => unknown
  list?: (input: Recorded) => unknown
  reply?: (input: Recorded) => unknown
  answer?: (input: Recorded) => unknown
}): Record<string, unknown> {
  const form: Recorded = {
    list: overrides.list ?? (async () => []),
    create: overrides.create ?? (async () => ({ id: 'form_1' })),
    cancel: overrides.cancel ?? (async () => undefined),
  }
  if (overrides.get !== undefined) form.get = overrides.get
  else if (overrides.read === undefined) form.get = async () => ({})
  if (overrides.read !== undefined) form.read = overrides.read
  if (overrides.reply !== undefined) form.reply = overrides.reply
  else if (overrides.answer !== undefined) form.answer = overrides.answer
  if (form.reply === undefined && form.answer === undefined) {
    form.reply = async () => undefined
  }
  return { session: { form } }
}

function scriptedForm(states: readonly unknown[]): {
  host: Record<string, unknown>
  created: Recorded[]
  reads: Recorded[]
  cancelled: Recorded[]
} {
  const created: Recorded[] = []
  const reads: Recorded[] = []
  const cancelled: Recorded[] = []
  let index = 0
  const host = formHost({
    create: async (input) => {
      created.push(input)
      return { id: 'form_42', sessionID: input.sessionID }
    },
    get: async (input) => {
      reads.push(input)
      const next = states[Math.min(index, states.length - 1)]
      index += 1
      return next
    },
    cancel: async (input) => {
      cancelled.push(input)
    },
  })
  return { host, created, reads, cancelled }
}

test('form-capable host: create → poll → affirmative answer → approved decision', async () => {
  const { host, created, reads } = scriptedForm([
    { id: 'form_42', state: { status: 'pending' } },
    { id: 'form_42', state: { status: 'answered', answer: { decision: 'approve' } } },
  ])

  const result = await requestApprovalViaForm(host, REQUEST)

  assert.equal(result.available, true)
  assert.equal(result.fallthrough, false)
  assert.equal(result.decision, 'approved')
  assert.equal(result.formID, 'form_42')
  assert.equal(isApprovedFormDecision(result), true)

  // Payload mapping is conservative and names the marker in metadata.
  assert.equal(created.length, 1)
  assert.equal(created[0]?.sessionID, 'ses_approval_1')
  assert.ok(typeof created[0]?.title === 'string' && created[0].title.length > 0)
  const metadata = created[0]?.metadata as Recorded
  assert.equal(metadata.marker, REQUEST.marker)
  assert.equal(metadata.actionHash, REQUEST.actionHash)
  assert.equal(metadata.approvalKind, 'guardrail')
  const fields = created[0]?.fields as Array<{ key: string; options?: unknown }>
  assert.ok(fields.some((field) => field.key === APPROVAL_FORM_DECISION_KEY))
  assert.ok(reads.length >= 2)
  assert.equal(reads[0]?.sessionID, 'ses_approval_1')
  assert.equal(reads[0]?.formID, 'form_42')
})

test('form-capable host: negative answer → denied decision, never approved', async () => {
  const { host } = scriptedForm([
    { id: 'form_42', state: { status: 'answered', answer: { decision: 'deny' } } },
  ])
  const result = await requestApprovalViaForm(host, REQUEST)
  assert.equal(result.available, true)
  assert.equal(result.decision, 'denied')
  assert.equal(isApprovedFormDecision(result), false)
})

test('legacy host without form signals fallthrough and never throws', async () => {
  for (const host of [
    undefined,
    null,
    {},
    { app: { version: '2.5.0' }, session: { hook: async () => undefined } },
    // Partial surface: missing reply/answer is not a form API.
    {
      session: {
        form: {
          list: async () => [],
          create: async () => ({ id: 'x' }),
          get: async () => ({}),
          cancel: async () => undefined,
        },
      },
    },
  ]) {
    const result = await requestApprovalViaForm(host, REQUEST)
    assert.equal(result.available, false, 'legacy/partial host is unavailable')
    assert.equal(result.fallthrough, true, 'caller falls back to the question path')
    assert.equal(result.decision, 'unavailable')
    assert.equal(isApprovedFormDecision(result), false)
  }
})

test('throwing form API fails open to fallthrough without throwing', async () => {
  const createThrows = formHost({
    create: async () => {
      throw new Error('boom:create')
    },
  })
  const createResult = await requestApprovalViaForm(createThrows, REQUEST)
  assert.equal(createResult.available, false)
  assert.equal(createResult.fallthrough, true)
  assert.equal(isApprovedFormDecision(createResult), false)

  const cancelled: Recorded[] = []
  const readThrows = formHost({
    get: async () => {
      throw new Error('boom:get')
    },
    cancel: async (input) => {
      cancelled.push(input)
    },
  })
  const readResult = await requestApprovalViaForm(readThrows, REQUEST)
  assert.equal(readResult.available, false)
  assert.equal(readResult.fallthrough, true)
  assert.equal(cancelled.length, 1, 'best-effort cancel cleans a dangling form')

  const getterTrap = {
    get session() {
      throw new Error('boom:session')
    },
  }
  const trapResult = await requestApprovalViaForm(getterTrap, REQUEST)
  assert.equal(trapResult.available, false)
  assert.equal(trapResult.fallthrough, true)
})

test('malformed or unknown form answers never auto-approve', async () => {
  const badStates: readonly unknown[] = [
    { state: { status: 'answered' } },
    { state: { status: 'answered', answer: null } },
    { state: { status: 'answered', answer: 'approve' } },
    { state: { status: 'answered', answer: { decision: 'maybe' } } },
    { state: { status: 'answered', answer: { decision: 'approve-please' } } },
    { state: { status: 'answered', answer: { decision: true } } },
    { state: { status: 'answered', answer: { decision: 1 } } },
    { state: { status: 'answered', answer: { decision: ['approve'] } } },
    { state: { status: 'answered', answer: { other: 'approve' } } },
  ]
  for (const state of badStates) {
    const { host } = scriptedForm([state])
    const result = await requestApprovalViaForm(host, REQUEST)
    assert.equal(
      isApprovedFormDecision(result),
      false,
      `must not approve: ${JSON.stringify(state)}`,
    )
    if (result.available) {
      assert.notEqual(result.decision, 'approved')
    }
  }
})

test('aliases read/answer are accepted and normalized case-insensitively', async () => {
  let reads = 0
  const host = {
    session: {
      form: {
        list: async () => [],
        create: async () => ({ id: 'form_alias' }),
        read: async () => {
          reads += 1
          return reads === 1
            ? { state: { status: 'pending' } }
            : { state: { status: 'answered', answer: { decision: '  APPROVE  ' } } }
        },
        answer: async () => undefined,
        cancel: async () => undefined,
      },
    },
  }
  const result = await requestApprovalViaForm(host, REQUEST)
  assert.equal(result.available, true)
  assert.equal(result.decision, 'approved')
  assert.equal(result.formID, 'form_alias')
})

test('pending forms are bounded by timeout and cancelled', async () => {
  const { host, cancelled } = scriptedForm([{ state: { status: 'pending' } }])
  const result = await requestApprovalViaForm(host, {
    ...REQUEST,
    timeoutMs: 25,
    pollIntervalMs: 2,
  })
  assert.equal(result.available, true)
  assert.equal(result.decision, 'timeout')
  assert.equal(isApprovedFormDecision(result), false)
  assert.ok(cancelled.length >= 1, 'timed-out form is cancelled best-effort')
})

test('host-cancelled form and pre-aborted signal are cancellable non-approvals', async () => {
  const { host } = scriptedForm([{ state: { status: 'cancelled' } }])
  const cancelled = await requestApprovalViaForm(host, REQUEST)
  assert.equal(cancelled.available, true)
  assert.equal(cancelled.decision, 'cancelled')
  assert.equal(isApprovedFormDecision(cancelled), false)

  let createCalls = 0
  const controller = new AbortController()
  controller.abort()
  const abortedHost = formHost({
    create: async () => {
      createCalls += 1
      return { id: 'never' }
    },
  })
  const aborted = await requestApprovalViaForm(abortedHost, {
    ...REQUEST,
    signal: controller.signal,
  })
  assert.equal(aborted.available, true)
  assert.equal(aborted.decision, 'cancelled')
  assert.equal(isApprovedFormDecision(aborted), false)
  assert.equal(createCalls, 0, 'aborted request never creates a form')
})

test('unsupported create/poll shapes fail open to fallthrough', async () => {
  const noId = formHost({ create: async () => ({ title: 'no id' }), get: async () => ({}) })
  const noIdResult = await requestApprovalViaForm(noId, REQUEST)
  assert.equal(noIdResult.available, false)
  assert.equal(noIdResult.fallthrough, true)

  const cancelled: Recorded[] = []
  const shapeless = formHost({
    create: async () => ({ id: 'form_shape' }),
    get: async () => 'not-a-detail',
    cancel: async (input) => {
      cancelled.push(input)
    },
  })
  const shapelessResult = await requestApprovalViaForm(shapeless, REQUEST)
  assert.equal(shapelessResult.available, false)
  assert.equal(shapelessResult.fallthrough, true)
  assert.equal(cancelled.length, 1)
})

test('isNonInteractiveApprovalMode recognizes truthy fail-closed values case-insensitively', () => {
  for (const value of [
    '1',
    'true',
    'TRUE',
    'True',
    'deny',
    'DENY',
    'fail-closed',
    'Fail-Closed',
    ' true ',
  ]) {
    assert.equal(
      isNonInteractiveApprovalMode({ PANTHEON_NON_INTERACTIVE: value }),
      true,
      `expected truthy for ${JSON.stringify(value)}`,
    )
  }
  for (const value of [undefined, '', '0', 'false', 'FALSE', 'off', 'interactive', 'no']) {
    assert.equal(
      isNonInteractiveApprovalMode({ PANTHEON_NON_INTERACTIVE: value }),
      false,
      `expected falsy for ${JSON.stringify(value)}`,
    )
  }
})

test('formatNonInteractiveApprovalError produces a deterministic structured error', () => {
  const msg = formatNonInteractiveApprovalError('guardrail-approval-abcdef012345')
  assert.equal(
    msg,
    '[non-interactive] approval required for guardrail-approval-abcdef012345 (set PANTHEON_NON_INTERACTIVE=0 or run interactively to approve)',
  )
  assert.equal(
    formatNonInteractiveApprovalError('   '),
    '[non-interactive] approval required for approval-required (set PANTHEON_NON_INTERACTIVE=0 or run interactively to approve)',
  )
})

test('PANTHEON_NON_INTERACTIVE skips ctx.session.form polling and fails closed without fallthrough', async () => {
  const previous = process.env.PANTHEON_NON_INTERACTIVE
  let createCalls = 0
  let getCalls = 0
  const host = formHost({
    create: async () => {
      createCalls += 1
      return { id: 'form_should_not_exist' }
    },
    get: async () => {
      getCalls += 1
      return { state: { status: 'pending' } }
    },
  })

  try {
    for (const value of ['1', 'true', 'deny', 'fail-closed', 'FAIL-CLOSED']) {
      process.env.PANTHEON_NON_INTERACTIVE = value
      const result = await requestApprovalViaForm(host, {
        ...REQUEST,
        timeoutMs: 60_000,
      })
      assert.equal(result.available, true)
      assert.equal(result.fallthrough, false, 'must not fall through to question handoff')
      assert.equal(result.decision, 'denied')
      assert.equal(result.reason, 'non-interactive')
      assert.equal(isApprovedFormDecision(result), false)
    }
    assert.equal(createCalls, 0, 'form.create must never be called in non-interactive mode')
    assert.equal(getCalls, 0, 'form.get must never be polled in non-interactive mode')
  } finally {
    if (previous === undefined) delete process.env.PANTHEON_NON_INTERACTIVE
    else process.env.PANTHEON_NON_INTERACTIVE = previous
  }
})

test('the choice is a string field with options, in the chosen language', async () => {
  for (const [language, allow] of [
    ['en', 'Allow this once'],
    ['pt-BR', 'Autorizar esta vez'],
  ] as const) {
    let field: Recorded = {}
    const host = formHost({
      create: (input) => {
        field = (input.fields as [Recorded])[0]
        return { id: 'frm_lang' }
      },
      get: () => ({ state: { status: 'answered', answer: { decision: 'approve' } } }),
    })
    const result = await requestApprovalViaForm(host, { ...REQUEST, language })
    assert.equal(isApprovedFormDecision(result), true)
    assert.equal(field.type, 'string', 'the host has no `select` type')
    assert.equal(field.custom, false)
    const [first] = field.options as Array<{ label: string }>
    assert.equal(first?.label, allow)
  }
})
