/**
 * PR11 A2A adapter (EXPERIMENTAL, library-level v1): Agent Card builder +
 * hand-rolled validator from the real roster, forward StepState -> A2A
 * task-state mapping (authoritative), reverse A2A -> StepState mapping
 * (partial, lossy cases documented in src), and PR13 durable-checkpoint
 * derivation across a fresh-store "restart".
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  A2A_PROTOCOL_VERSION,
  A2A_TASK_STATES,
  type A2aCheckpointLike,
  type A2aStepRecordLike,
  A2aValidationError,
  buildA2aAgentCard,
  buildA2aAgentCards,
  fromA2aTaskState,
  toA2aTask,
  toA2aTaskFromStore,
  toA2aTaskState,
  validateA2aAgentCard,
} from '../../src/pantheon/a2a-adapter.ts'
import {
  ApprovalCheckpointStore,
  computeActionHash,
} from '../../src/pantheon/approval-checkpoint-store.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const roster = JSON.parse(readFileSync(join(HERE, '../../src/agents/roster.json'), 'utf8')) as {
  agents: Record<
    string,
    {
      name?: string
      mode?: string
      description?: string
      skills?: string[]
    }
  >
}

const URL_OK = 'https://example.invalid/pantheon'

function step(overrides: Partial<A2aStepRecordLike> = {}): A2aStepRecordLike {
  return {
    stepKey: 'a2a-step-1',
    objective: 'ship the adapter',
    agent: 'brontes',
    state: 'pending',
    updatedAt: '2026-12-15T00:00:00.000Z',
    ...overrides,
  }
}

function pendingApprovalCheckpoint(overrides: Partial<A2aCheckpointLike> = {}): A2aCheckpointLike {
  return {
    id: 'apc-test-1',
    status: 'pending',
    stepKey: 'a2a-step-1',
    blockedReason: 'awaiting_approval',
    createdAt: 1_000_000,
    // Far-future so pure-mapping tests do not depend on the wall clock;
    // the expiry cases below override expiresAt/now explicitly.
    expiresAt: 9_999_999_999_999,
    ...overrides,
  }
}

describe('agent card builder: real roster, honest capabilities', () => {
  it('builds one valid card per canonical roster agent', () => {
    const cards = buildA2aAgentCards(roster, { url: URL_OK })
    assert.equal(cards.length, 8)
    assert.deepEqual(
      cards.map((c) => c.name),
      ['aphrodite', 'apollo', 'athena', 'demeter', 'brontes', 'iris', 'themis', 'zeus'],
    )
    for (const card of cards) {
      const agent = roster.agents[card.name]
      assert.ok(agent, `roster entry for ${card.name}`)
      assert.equal(card.description, agent.description)
      assert.equal(card.url, URL_OK)
      assert.equal(card.preferredTransport, 'JSONRPC', 'spec default when omitted')
      assert.equal(card.protocolVersion, A2A_PROTOCOL_VERSION)
      assert.equal(A2A_PROTOCOL_VERSION, '1.0.0')
      // v1 has NO streaming/push wire transport: capabilities must not lie.
      assert.deepEqual(card.capabilities, { streaming: false, pushNotifications: false })
      assert.deepEqual(
        card.skills.map((s) => s.id),
        agent.skills ?? [],
      )
      for (const skill of card.skills) {
        assert.ok(skill.name.length > 0)
        assert.ok(skill.description.length > 0)
        assert.ok(skill.tags.includes(card.name), 'tags derive from the roster agent')
      }
      assert.equal(
        validateA2aAgentCard(card).ok,
        true,
        validateA2aAgentCard(card).errors.join('; '),
      )
    }
  })

  it('single-agent builder honors a caller-supplied preferredTransport', () => {
    const card = buildA2aAgentCard(roster, 'zeus', {
      url: URL_OK,
      preferredTransport: 'HTTP+JSON',
    })
    assert.equal(card.name, 'zeus')
    assert.equal(card.preferredTransport, 'HTTP+JSON')
    assert.equal(validateA2aAgentCard(card).ok, true)
  })

  it('missing url is a validation error (never an invented default)', () => {
    assert.throws(
      () => buildA2aAgentCards(roster, { url: '' }),
      (err: unknown) => err instanceof A2aValidationError && /url/.test(err.message),
    )
    assert.throws(
      () => buildA2aAgentCard(roster, 'zeus', {} as { url: string }),
      (err: unknown) => err instanceof A2aValidationError && /url/.test(err.message),
    )
    assert.throws(() => buildA2aAgentCard(roster, 'nobody', { url: URL_OK }), /not found in roster/)
  })
})

describe('agent card validator table', () => {
  const valid = () => buildA2aAgentCard(roster, 'brontes', { url: URL_OK })

  it('accepts a built card and each transport enum value', () => {
    assert.equal(validateA2aAgentCard(valid()).ok, true)
    assert.deepEqual(
      [...A2A_TASK_STATES],
      [
        'SUBMITTED',
        'WORKING',
        'INPUT_REQUIRED',
        'AUTH_REQUIRED',
        'COMPLETED',
        'CANCELED',
        'FAILED',
        'REJECTED',
      ],
    )
  })

  it('rejects missing url, duplicate skill ids, and bad transport', () => {
    const noUrl = { ...valid(), url: '' }
    const urlResult = validateA2aAgentCard(noUrl)
    assert.equal(urlResult.ok, false)
    assert.ok(urlResult.errors.some((e) => e.includes('url')))

    const dup = valid()
    const dupCard = {
      ...dup,
      skills: [...dup.skills, dup.skills[0] as (typeof dup.skills)[number]],
    }
    const dupResult = validateA2aAgentCard(dupCard)
    assert.equal(dupResult.ok, false)
    assert.ok(dupResult.errors.some((e) => e.includes('duplicate skill id')))

    const badTransport = { ...valid(), preferredTransport: 'SMOKE_SIGNAL' }
    const transportResult = validateA2aAgentCard(badTransport)
    assert.equal(transportResult.ok, false)
    assert.ok(transportResult.errors.some((e) => e.includes('preferredTransport')))
  })

  it('rejects missing required fields and mistyped capabilities', () => {
    const cases: Array<{ card: Record<string, unknown>; includes: string }> = [
      { card: { ...valid(), name: '' }, includes: 'name' },
      { card: { ...valid(), description: '' }, includes: 'description' },
      { card: { ...valid(), protocolVersion: '0.3.0' }, includes: 'protocolVersion' },
      { card: { ...valid(), capabilities: { streaming: 'yes' } }, includes: 'capabilities' },
      { card: { ...valid(), skills: 'tdd-with-agents' }, includes: 'skills' },
      { card: [] as never, includes: 'card' },
    ]
    for (const { card, includes } of cases) {
      const result = validateA2aAgentCard(card)
      assert.equal(result.ok, false, JSON.stringify(card))
      assert.ok(
        result.errors.some((e) => e.includes(includes)),
        `expected '${includes}' in ${result.errors.join('; ')}`,
      )
    }
  })
})

describe('forward mapping: StepState -> A2A task state (authoritative)', () => {
  it('maps the base states', () => {
    assert.equal(toA2aTaskState(step({ state: 'pending' })), 'SUBMITTED')
    assert.equal(toA2aTaskState(step({ state: 'in_progress' })), 'WORKING')
    assert.equal(toA2aTaskState(step({ state: 'done' })), 'COMPLETED')
    assert.equal(toA2aTaskState(step({ state: 'rolled_back' })), 'CANCELED')
    assert.equal(toA2aTaskState(step({ state: 'blocked' })), 'FAILED')
    assert.equal(
      toA2aTaskState(step({ state: 'blocked', blockedReason: 'dependency_failed' })),
      'FAILED',
    )
  })

  it('blocked + awaiting_approval (step metadata) -> INPUT_REQUIRED', () => {
    assert.equal(
      toA2aTaskState(step({ state: 'blocked', blockedReason: 'awaiting_approval' })),
      'INPUT_REQUIRED',
    )
  })

  it('blocked + awaiting_auth -> AUTH_REQUIRED (step metadata and checkpoint-like)', () => {
    assert.equal(
      toA2aTaskState(step({ state: 'blocked', blockedReason: 'awaiting_auth' })),
      'AUTH_REQUIRED',
    )
    assert.equal(
      toA2aTaskState(
        step({ state: 'blocked' }),
        pendingApprovalCheckpoint({ blockedReason: 'awaiting_auth' }),
      ),
      'AUTH_REQUIRED',
    )
  })

  it('blocked + live pending approval checkpoint -> INPUT_REQUIRED', () => {
    assert.equal(
      toA2aTaskState(step({ state: 'blocked' }), pendingApprovalCheckpoint()),
      'INPUT_REQUIRED',
    )
    const task = toA2aTask(step({ state: 'blocked' }), pendingApprovalCheckpoint())
    assert.equal(task.id, 'a2a-step-1')
    assert.equal(task.status.state, 'INPUT_REQUIRED')
    assert.equal(task.metadata?.checkpointId, 'apc-test-1')
    assert.equal(task.metadata?.checkpointStatus, 'pending')
  })

  it('rejected checkpoint -> REJECTED (wins over awaiting_approval)', () => {
    assert.equal(
      toA2aTaskState(
        step({ state: 'blocked', blockedReason: 'awaiting_approval' }),
        pendingApprovalCheckpoint({ status: 'rejected', reason: 'denied by user' }),
      ),
      'REJECTED',
    )
  })

  it('expired awaiting_approval checkpoint -> FAILED with reason', () => {
    const expired = pendingApprovalCheckpoint({ status: 'expired' })
    assert.equal(
      toA2aTaskState(step({ state: 'blocked', blockedReason: 'awaiting_approval' }), expired),
      'FAILED',
    )
    const task = toA2aTask(step({ state: 'blocked' }), expired)
    assert.equal(task.status.state, 'FAILED')
    assert.match(task.status.message ?? '', /expired/i)
    // A pending checkpoint past its TTL at `now` is expired even if the
    // caller did not re-list through the store's lazy expiry.
    assert.equal(
      toA2aTaskState(
        step({ state: 'blocked' }),
        pendingApprovalCheckpoint({ expiresAt: 1_000_000 + 15 * 60 * 1000 }),
        { now: 1_000_000 + 16 * 60 * 1000 },
      ),
      'FAILED',
    )
  })

  it('expiry only fails a task blocked awaiting approval (base mapping otherwise)', () => {
    assert.equal(
      toA2aTaskState(step({ state: 'pending' }), pendingApprovalCheckpoint({ status: 'expired' })),
      'SUBMITTED',
    )
  })
})

describe('reverse mapping: A2A task state -> StepState (partial, lossy)', () => {
  it('maps lossless and documented-lossy states', () => {
    assert.deepEqual(fromA2aTaskState('SUBMITTED'), { state: 'pending' })
    assert.deepEqual(fromA2aTaskState('WORKING'), { state: 'in_progress' })
    assert.deepEqual(fromA2aTaskState('INPUT_REQUIRED'), {
      state: 'blocked',
      blockedReason: 'awaiting_approval',
    })
    assert.deepEqual(fromA2aTaskState('AUTH_REQUIRED'), {
      state: 'blocked',
      blockedReason: 'awaiting_auth',
    })
    assert.deepEqual(fromA2aTaskState('COMPLETED'), { state: 'done' })
    // Lossy: A2A CANCELED has no git-rollback semantics; FAILED/REJECTED
    // causes live outside the five-state StepState union (see src comments).
    assert.deepEqual(fromA2aTaskState('CANCELED'), { state: 'rolled_back' })
    assert.deepEqual(fromA2aTaskState('FAILED'), { state: 'blocked' })
    assert.deepEqual(fromA2aTaskState('REJECTED'), { state: 'blocked' })
  })

  it('rejects unknown A2A states fail-closed', () => {
    assert.throws(() => fromA2aTaskState('SOMEWHAT_DONE' as never), /unknown A2A task state/)
  })
})

describe('PR13 durable checkpoints across a fresh-store restart', () => {
  function tempStore(t: { after(fn: () => void): void }) {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-a2a-checkpoints-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const filePath = join(dir, 'ledger', 'approval-checkpoints.json')
    return { dir, filePath, store: new ApprovalCheckpointStore({ filePath }) }
  }

  it('persisted pending checkpoint still yields INPUT_REQUIRED after reimport', (t) => {
    const { filePath, store } = tempStore(t)
    const pending = store.createPendingCheckpoint({
      sessionID: 'ses-a2a',
      actionHash: computeActionHash({ command: 'a2a-restart' }),
      stepKey: 'a2a-step-1',
      tool: 'shell',
      now: 2_000_000,
    })
    assert.equal(pending.status, 'pending')

    // Fresh store instance over the same file = process restart for the
    // durable layer: only the persisted checkpoint can vouch.
    const fresh = new ApprovalCheckpointStore({ filePath })
    const listed = fresh.listCheckpoints(2_000_001).filter((c) => c.stepKey === 'a2a-step-1')
    assert.equal(listed.length, 1)
    assert.equal(listed[0]?.status, 'pending')

    const blockedStep = step({ state: 'blocked', blockedReason: 'awaiting_approval' })
    assert.equal(toA2aTaskState(blockedStep, listed[0], { now: 2_000_001 }), 'INPUT_REQUIRED')
    const task = toA2aTaskFromStore(blockedStep, fresh, { now: 2_000_001 })
    assert.equal(task.status.state, 'INPUT_REQUIRED')
    assert.equal(task.metadata?.checkpointId, pending.id)
  })

  it('rejected checkpoint persisted in the store yields REJECTED after reimport', (t) => {
    const { filePath, store } = tempStore(t)
    const pending = store.createPendingCheckpoint({
      sessionID: 'ses-a2a',
      actionHash: computeActionHash({ command: 'a2a-reject' }),
      stepKey: 'a2a-step-1',
      now: 3_000_000,
    })
    const consumed = store.consumeCheckpoint({
      id: pending.id,
      sessionID: 'ses-a2a',
      action: 'reject',
      reason: 'denied by user',
      now: 3_000_100,
    })
    assert.equal(consumed.checkpoint?.status, 'rejected')

    const fresh = new ApprovalCheckpointStore({ filePath })
    const task = toA2aTaskFromStore(step({ state: 'blocked' }), fresh, { now: 3_000_200 })
    assert.equal(task.status.state, 'REJECTED')
  })

  it('expired pending checkpoint in the store yields FAILED after reimport', (t) => {
    const { filePath, store } = tempStore(t)
    store.createPendingCheckpoint({
      sessionID: 'ses-a2a',
      actionHash: computeActionHash({ command: 'a2a-expire' }),
      stepKey: 'a2a-step-1',
      ttlMs: 1_000,
      now: 4_000_000,
    })
    const fresh = new ApprovalCheckpointStore({ filePath })
    // listCheckpoints(now past TTL) lazily flips the row to `expired`.
    const task = toA2aTaskFromStore(step({ state: 'blocked' }), fresh, { now: 4_002_000 })
    assert.equal(task.status.state, 'FAILED')
    assert.match(task.status.message ?? '', /expired/i)
  })
})
