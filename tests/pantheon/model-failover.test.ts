import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createModelFailover,
  describeSwitch,
  type FailedAttempt,
  failureKind,
  type ModelSwitch,
  REST_MS,
  type ReserveModel,
  resolveReserveModels,
} from '../../src/pantheon/model-failover.ts'

const ref = (value: string): ReserveModel => {
  const slash = value.indexOf('/')
  return { providerID: value.slice(0, slash), id: value.slice(slash + 1) }
}
const name = (model: ReserveModel) => `${model.providerID}/${model.id}`

const QUOTA = { type: 'provider.rate-limit', status: 429, message: 'You exceeded your quota' }
const RATE = { type: 'provider.rate-limit', status: 429, message: 'Rate limit reached' }

function setup(fallback_models: unknown, extra: { available?: string[]; refuse?: string } = {}) {
  const { reserves } = resolveReserveModels({ fallback_models })
  assert.ok(reserves)
  let clock = 1_000
  let current: ReserveModel | undefined
  const switched: string[] = []
  const notes: ModelSwitch[] = []
  const failover = createModelFailover({
    reserves,
    now: () => clock,
    switchModel: async ({ model }) => {
      if (name(model) === extra.refuse) throw new Error('refused')
      switched.push(name(model))
      current = model
    },
    currentModel: async () => current,
    ...(extra.available
      ? { availableModels: async () => (extra.available ?? []).map((entry) => ref(entry)) }
      : {}),
    onSwitch: (change) => notes.push(change),
  })
  const fail = async (
    model: string,
    error: FailedAttempt['error'],
    options: { agent?: string; attempt?: number; sessionID?: string; retry?: boolean } = {},
  ) => {
    const event: FailedAttempt = {
      sessionID: options.sessionID ?? 'ses_1',
      agent: options.agent ?? 'brontes',
      model: ref(model),
      error,
      attempt: options.attempt ?? 2,
      decision: options.retry === false ? { retry: false } : { retry: true, delay: 2_000 },
    }
    await failover.onRetry(event)
    return event.decision
  }
  return {
    failover,
    fail,
    switched,
    notes,
    pass: (ms: number) => {
      clock += ms
    },
    use: (model: string) => {
      current = ref(model)
    },
  }
}

import {
  reserveRequiredRouteSession,
  switchUnreservedModel,
  waitForPendingModelSwitches,
} from '../../src/pantheon/required-route-reservation.ts'

test('a new route waits for a model switch already in flight', async () => {
  const id = 'in-flight-session'
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const result = switchUnreservedModel(id, async () => {
    started.resolve()
    await finish.promise
  })
  await started.promise
  const release = reserveRequiredRouteSession(id)
  try {
    let observed = false
    const ready = waitForPendingModelSwitches(id).then(() => {
      observed = true
    })
    assert.equal(await switchUnreservedModel(id, async () => assert.fail('second switch')), false)
    assert.equal(observed, false)
    finish.resolve()
    await ready
    assert.equal(await result, true)
  } finally {
    finish.resolve()
    release()
  }
})

test('nothing is switched without a list, and bad entries are named', () => {
  assert.equal(resolveReserveModels(undefined).reserves, undefined)
  assert.equal(resolveReserveModels({}).reserves, undefined)
  assert.equal(resolveReserveModels({ fallback_models: [] }).reserves, undefined)
  assert.equal(resolveReserveModels({ fallback_models: { zeus: [] } }).reserves, undefined)
  const mixed = resolveReserveModels({
    fallback_models: {
      hermes: ['a/b', 'no-slash', { model: 'c/d/e', variant: 'high' }],
      '*': 'f/g',
    },
  })
  assert.deepEqual(mixed.reserves, {
    brontes: [
      { providerID: 'a', id: 'b' },
      { providerID: 'c', id: 'd/e', variant: 'high' },
    ],
    '*': [{ providerID: 'f', id: 'g' }],
  })
  assert.deepEqual(mixed.invalid, ['hermes: "no-slash"'])
})

test('only a failure that another model can fix counts', () => {
  assert.equal(failureKind(QUOTA), 'spent')
  assert.equal(failureKind(RATE), 'busy')
  assert.equal(failureKind({ type: 'provider.auth', status: 401 }), 'spent')
  assert.equal(failureKind({ status: 402, message: 'Payment required' }), 'spent')
  assert.equal(failureKind({ type: 'provider.internal', status: 503 }), 'down')
  assert.equal(failureKind({ type: 'provider.transport', message: 'ECONNREFUSED' }), 'down')
  assert.equal(failureKind({ status: 404, message: 'The model `x` does not exist' }), 'gone')
  assert.equal(failureKind({ status: 400, message: 'Your credit balance is too low' }), 'spent')
  for (const error of [
    { type: 'provider.invalid-request', status: 400, message: 'messages: invalid role' },
    { type: 'provider.context-overflow', status: 400, message: 'prompt is too long' },
    { type: 'provider.content-filter', message: 'blocked' },
    { type: 'unknown', message: 'something odd' },
  ]) {
    assert.equal(failureKind(error), undefined, JSON.stringify(error))
  }
})

test('a spent provider is left at once; a busy one gets another try first', async () => {
  const spent = setup(['one/reserve', 'two/reserve'])
  assert.deepEqual(await spent.fail('one/main', QUOTA), { retry: true, delay: 250 })
  assert.deepEqual(spent.switched, ['two/reserve'], 'the same provider would refuse again')

  const busy = setup(['two/reserve'])
  assert.deepEqual(await busy.fail('one/main', RATE), { retry: true, delay: 2_000 })
  assert.deepEqual(busy.switched, [])
  await busy.fail('one/main', RATE, { attempt: 3 })
  assert.deepEqual(busy.switched, ['two/reserve'])

  const far = setup(['two/reserve'])
  await far.fail('one/main', { ...RATE, retryAfterMs: 3_600_000 })
  assert.deepEqual(far.switched, ['two/reserve'], 'an hour of waiting is not a retry')
})

test('it walks the list once, skips what the host cannot call, and then leaves the host decision', async () => {
  const run = setup(['x/missing', 'two/a', 'three/refused', 'four/b'], {
    available: ['two/a', 'three/refused', 'four/b'],
    refuse: 'three/refused',
  })
  await run.fail('one/main', QUOTA, { retry: false })
  await run.fail('two/a', QUOTA, { retry: false })
  assert.deepEqual(run.switched, ['two/a'], 'a switch the host refused is not a retry')
  await run.fail('two/a', QUOTA, { retry: false })
  assert.deepEqual(run.switched, ['two/a', 'four/b'])
  assert.deepEqual(await run.fail('four/b', QUOTA, { retry: false }), { retry: false })
  assert.equal(run.switched.length, 2)
})

test('each agent has its own list, and an empty one opts out of the common list', async () => {
  const run = setup({ zeus: ['two/big'], iris: [], '*': ['two/small'] })
  await run.fail('one/main', QUOTA, { agent: 'zeus', sessionID: 'a' })
  await run.fail('one/main', QUOTA, { agent: 'themis', sessionID: 'b' })
  await run.fail('one/main', QUOTA, { agent: 'iris', sessionID: 'c' })
  assert.deepEqual(run.switched, ['two/big', 'two/small'])
  assert.equal(
    describeSwitch(run.notes[0] as ModelSwitch),
    '@zeus went on with two/big, because one/main is out of quota or refused the account.',
  )
})

test('the session returns to its first model after the rest, unless the user picked another', async () => {
  const run = setup(['two/reserve'])
  await run.fail('one/main', QUOTA)
  await run.failover.onSuccess('ses_1')
  assert.deepEqual(run.switched, ['two/reserve'], 'too soon')
  run.pass(REST_MS + 1)
  await run.failover.onSuccess('ses_1')
  assert.deepEqual(run.switched, ['two/reserve', 'one/main'])
  assert.equal(run.notes[1]?.restored, true)

  await run.fail('one/main', QUOTA)
  run.use('user/choice')
  run.pass(REST_MS + 1)
  await run.failover.onSuccess('ses_1')
  assert.equal(run.switched.at(-1), 'two/reserve', 'the choice of the user stays')
})

test('a route reserved during async catalog lookup blocks retry switch and ordinary fallback resumes after release', async () => {
  let catalogReady: ((models: readonly ReserveModel[]) => void) | undefined
  let catalogStarted: (() => void) | undefined
  const started = new Promise<void>((resolve) => {
    catalogStarted = resolve
  })
  const catalog = new Promise<readonly ReserveModel[]>((resolve) => {
    catalogReady = resolve
  })
  const switched: string[] = []
  const { reserves } = resolveReserveModels({ fallback_models: ['two/reserve'] })
  assert.ok(reserves)
  const failover = createModelFailover({
    reserves,
    availableModels: async () => {
      catalogStarted?.()
      return catalog
    },
    switchModel: async ({ model }) => {
      switched.push(name(model))
    },
  })
  const event: FailedAttempt = {
    sessionID: 'ses_reserved',
    agent: 'brontes',
    model: ref('one/main'),
    error: QUOTA,
    attempt: 2,
    decision: { retry: false },
  }
  const pending = failover.onRetry(event)
  await started
  const release = reserveRequiredRouteSession('ses_reserved')
  catalogReady?.([ref('two/reserve')])
  await pending
  assert.deepEqual(switched, [])
  release()
  await failover.onRetry({ ...event, decision: { retry: false } })
  assert.deepEqual(switched, ['two/reserve'])
})

test('a route reserved during current-model lookup blocks restore and overlapping reservations release independently', async () => {
  let clock = 1_000
  let currentReady: (() => void) | undefined
  const currentStarted = new Promise<void>((resolve) => {
    currentReady = resolve
  })
  let resolveCurrent: ((model: ReserveModel) => void) | undefined
  const current = new Promise<ReserveModel>((resolve) => {
    resolveCurrent = resolve
  })
  const switched: string[] = []
  const { reserves } = resolveReserveModels({ fallback_models: ['two/reserve'] })
  assert.ok(reserves)
  const failover = createModelFailover({
    reserves,
    now: () => clock,
    currentModel: async () => {
      currentReady?.()
      return current
    },
    switchModel: async ({ model }) => {
      switched.push(name(model))
    },
  })
  await failover.onRetry({
    sessionID: 'ses_restore',
    agent: 'brontes',
    model: ref('one/main'),
    error: QUOTA,
    attempt: 2,
    decision: { retry: false },
  })
  clock += REST_MS + 1
  const restoring = failover.onSuccess('ses_restore')
  await currentStarted
  const releaseFirst = reserveRequiredRouteSession('ses_restore')
  const releaseSecond = reserveRequiredRouteSession('ses_restore')
  resolveCurrent?.(ref('two/reserve'))
  await restoring
  assert.deepEqual(switched, ['two/reserve'])
  releaseFirst()
  const blocked = failover.onSuccess('ses_restore')
  await blocked
  assert.deepEqual(switched, ['two/reserve'])
  releaseSecond()
  const restored = failover.onSuccess('ses_restore')
  await restored
  assert.deepEqual(switched, ['two/reserve', 'one/main'])
})
