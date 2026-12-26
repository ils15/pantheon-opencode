/**
 * Focused tests for the native Jev tool surface: route selection, request
 * preparation, response consumption, native usage settlement, and the gate
 * chain of `pantheon_jev_decide`. All checks are offline — the host's native
 * Decisions API is a typed stub, and `globalThis.fetch` is a throwing spy on
 * the success path to prove the route never touches a transport.
 */
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DECISION_ROUTER_MODELS,
  writeUserDecisionRouterConfig,
} from '../../scripts/install/decision-router-config.mjs'
import { inspectDecisionBudget } from '../../src/pantheon/decision-budget.ts'
import {
  createV2JevDecisionDefinition,
  nativeJevPermissionResource,
  runGatedNativeJevCall,
  runJevDecision,
  type V2JevDecisionRuntime,
} from '../../src/pantheon/jev-decision-tool.ts'
import {
  checkJevEnvelope,
  consumeJevDecisionResult,
  isJevDecisionPreset,
  isNativeJevProvider,
  JEV_DECISION_MAX_CHOICES,
  JEV_PRESET_ENVELOPE_KEYS,
  NATIVE_JEV_HOST_PROVIDERS,
  prepareJevDecisionRequest,
  prepareJevPresetRequest,
  resolveNativeJevRoute,
} from '../../src/pantheon/jev-decisions.ts'
import {
  openLocalDecisionBudgetLedger,
  resolveLocalDecisionBudgetDbPath,
} from '../../src/pantheon/local-decision-budget.ts'
import {
  getVerifiedUsageEvidenceDetails,
  verifyNativeUsageForReservation,
} from '../../src/pantheon/local-decision-usage-evidence.internal.ts'
import {
  PANTHEON_AGENT_CATALOG,
  PANTHEON_SKILL_CATALOG,
} from '../../src/pantheon/pantheon-decision-catalog.ts'
import { createV2ToolDefinitions } from '../../src/pantheon/tools.ts'

const CURRENT_PERIOD = new Date().toISOString().slice(0, 7)
const CAPS = { monthlyCapMicros: 5_000_000, perDecisionCapMicros: 1_000_000 }
const PROVIDER = 'opencode-console-jev'
const MODEL = DECISION_ROUTER_MODELS[PROVIDER][0] as string
const CATALOG = [
  { providerID: 'opencode', id: 'jev-1.13', type: 'decision' },
  { providerID: 'opencode', id: 'claude-haiku', type: 'chat' },
]
const ADMISSION_OK = () => true
const ADMISSION_DENIED = () => false

const TOOL_INPUT = {
  schemaVersion: 1,
  state: 'delegate a backend refactor with a narrow review gate',
  questions: [
    {
      type: 'choice',
      name: 'specialist',
      instructions: 'Pick one specialist or none.',
      choices: [{ value: 'brontes' }, { value: 'themis' }, { value: 'none' }],
    },
  ],
}

const HOST_RESULT = {
  answers: [
    {
      type: 'choice',
      name: 'specialist',
      choice: 'brontes',
      probabilities: [
        { value: 'brontes', probability: 0.9 },
        { value: 'none', probability: 0.1 },
      ],
      confidence: 0.9,
    },
  ],
  cost: 0.000002,
  tokens: { input: 10, output: 5 },
}

interface TestEnvironment {
  root: string
  config: string
  state: string
}

function sandbox(): TestEnvironment {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-jev-decisions-'))
  return { root, config: join(root, 'config'), state: join(root, 'state') }
}

async function withEnvironment(environment: TestEnvironment, run: () => Promise<void>) {
  const keys = ['HOME', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME'] as const
  const previous = new Map<string, string | undefined>()
  for (const key of keys) previous.set(key, process.env[key])
  process.env.HOME = environment.root
  process.env.XDG_CONFIG_HOME = environment.config
  process.env.XDG_STATE_HOME = environment.state
  try {
    await run()
  } finally {
    for (const key of keys) {
      const value = previous.get(key)
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(environment.root, { recursive: true, force: true })
  }
}

function writeEnabledConfig({ consent = true }: { consent?: boolean } = {}): void {
  writeUserDecisionRouterConfig({
    schema_version: 2,
    enabled: true,
    selection: { mode: 'explicit', provider: PROVIDER, model: MODEL },
    egress_consent: consent,
    enabled_candidates: [{ provider: PROVIDER, model: MODEL }],
  })
}

function confirmCaps(): void {
  const ledger = openLocalDecisionBudgetLedger({ dbPath: resolveLocalDecisionBudgetDbPath() })
  try {
    ledger.configureUserCaps(CAPS)
    ledger.configureProviderCaps('opencode-console', CAPS)
    ledger.configureModelCaps('opencode-console', MODEL, CAPS)
    assert.equal(ledger.confirmBudgetPeriod(null, CURRENT_PERIOD).status, 'confirmed')
  } finally {
    ledger.close()
  }
}

function stubRuntime(overrides: Partial<V2JevDecisionRuntime> = {}): {
  runtime: V2JevDecisionRuntime
  decideCalls: unknown[]
  permissionRequests: Record<string, unknown>[]
} {
  const decideCalls: unknown[] = []
  const permissionRequests: Record<string, unknown>[] = []
  const runtime: V2JevDecisionRuntime = {
    listModels: async () => CATALOG,
    decide: async (request) => {
      decideCalls.push(request)
      return HOST_RESULT
    },
    permissionAssert: async (request) => {
      permissionRequests.push(request)
      return undefined
    },
    ...overrides,
  }
  return { runtime, decideCalls, permissionRequests }
}

// ─── Route selection ────────────────────────────────────────────────────

function testProviderMapping(): void {
  assert.deepEqual(NATIVE_JEV_HOST_PROVIDERS, {
    'openrouter-jev': 'openrouter',
    'opencode-go-jev': 'opencode-go',
    'opencode-console-jev': 'opencode',
  })
  assert.equal(isNativeJevProvider('opencode-console-jev'), true)
  assert.equal(isNativeJevProvider('opencode-go-jev'), true)
  assert.equal(isNativeJevProvider('openrouter-jev'), true)
  assert.equal(isNativeJevProvider('openai-decisions'), false)
  assert.equal(isNativeJevProvider('typesafe-jev'), false)
  assert.equal(isNativeJevProvider('local'), false)
}

async function testToolEnvelopeAppliesToPresets(): Promise<void> {
  const environment = sandbox()
  await withEnvironment(environment, async () => {
    const toolContext = { sessionID: 'ses_env', messageID: 'msg_env', agent: 'zeus' }
    const cases: Array<[Record<string, unknown>, string, string]> = [
      [
        { schemaVersion: 99, mode: 'delegation', state: 'x' },
        'PRESET_INVALID',
        'SCHEMA_VERSION_INVALID',
      ],
      [
        { schemaVersion: 1, mode: 'delegation', state: 'x', bogus: true },
        'PRESET_INVALID',
        'UNKNOWN_INPUT_KEYS',
      ],
    ]
    for (const [input, reasonCode, detail] of cases) {
      const stub = stubRuntime()
      const output = JSON.parse(await runJevDecision(input, toolContext, stub.runtime)) as {
        reasonCode: string
        detail?: string
        advisory: boolean
        effect: string
      }
      assert.equal(output.reasonCode, reasonCode, JSON.stringify(input))
      assert.equal(output.detail, detail)
      assert.equal(output.advisory, false)
      assert.equal(output.effect, 'none')
      assert.equal(stub.decideCalls.length, 0, 'no host call for a rejected envelope')
    }
  })
}

function testRouteSelection(): void {
  const enabled = {
    schema_version: 2,
    enabled: true,
    selection: { mode: 'explicit', provider: PROVIDER, model: MODEL },
    egress_consent: true,
    enabled_candidates: [{ provider: PROVIDER, model: MODEL }],
  }
  const resolved = resolveNativeJevRoute(enabled, ADMISSION_OK)
  assert.ok(resolved.ok)
  assert.deepEqual(resolved.ok ? resolved.selection.route.model : null, {
    providerID: 'opencode',
    id: 'jev-1.13-free',
  })
  if (resolved.ok) {
    assert.equal(resolved.selection.accountingProvider, 'opencode-console')
    assert.equal(resolved.selection.model, 'jev-1.13-free')
  }

  assert.equal(resolveNativeJevRoute(enabled, ADMISSION_DENIED).ok, false)
  const disabled = { ...enabled, enabled: false }
  const disabledResult = resolveNativeJevRoute(disabled, ADMISSION_OK)
  assert.deepEqual(disabledResult, { ok: false, reasonCode: 'NO_ELIGIBLE_CANDIDATE' })
  const noConsent = { ...enabled, egress_consent: false }
  assert.deepEqual(resolveNativeJevRoute(noConsent, ADMISSION_OK), {
    ok: false,
    reasonCode: 'NO_ELIGIBLE_CANDIDATE',
  })

  const openAiOnly = {
    ...enabled,
    selection: { mode: 'explicit', provider: 'openai-decisions', model: 'gpt-6-luna' },
    enabled_candidates: [{ provider: 'openai-decisions', model: 'gpt-6-luna' }],
  }
  // Direct OpenAI has no native route, so the explicit selection cannot resolve.
  assert.deepEqual(resolveNativeJevRoute(openAiOnly, ADMISSION_OK), {
    ok: false,
    reasonCode: 'NO_ELIGIBLE_CANDIDATE',
  })

  // Auto with two cap-valid native candidates refuses to guess.
  const auto = {
    ...enabled,
    selection: { mode: 'auto' },
    enabled_candidates: [
      { provider: 'opencode-console-jev', model: 'jev-1.13-free' },
      { provider: 'openrouter-jev', model: 'typesafe/jev-1.14' },
    ],
  }
  assert.deepEqual(resolveNativeJevRoute(auto, ADMISSION_OK), {
    ok: false,
    reasonCode: 'NO_ELIGIBLE_CANDIDATE',
  })
  // Auto with exactly one cap-valid candidate resolves it.
  const singleAuto = { ...auto, enabled_candidates: [{ provider: PROVIDER, model: MODEL }] }
  assert.ok(resolveNativeJevRoute(singleAuto, ADMISSION_OK).ok)

  // The route does NOT consult the host chat catalog at all: decision models
  // are not chat models and never appear in model.list() (field evidence
  // 2.2.5: 561 entries, 0 jev, while the decisions API answers the same ref
  // directly). Resolution is config + admission only — empty catalog resolves.
  assert.ok(resolveNativeJevRoute(enabled, ADMISSION_OK).ok)
}

// ─── Request preparation ────────────────────────────────────────────────

function testPreparation(): void {
  const route = {
    model: { providerID: 'opencode', id: 'jev-1.13' },
    billing: 'OpenCode Console',
  }
  const prepared = prepareJevDecisionRequest(route, TOOL_INPUT)
  assert.ok(prepared.ok)
  if (prepared.ok) {
    assert.deepEqual(prepared.request.model, route.model)
    assert.deepEqual(prepared.request.input, [{ type: 'text', text: TOOL_INPUT.state }])
    assert.equal(prepared.request.questions.length, 1)
    assert.deepEqual(prepared.request.questions[0], {
      type: 'choice',
      name: 'specialist',
      instructions: 'Pick one specialist or none.',
      choices: [{ value: 'brontes' }, { value: 'themis' }, { value: 'none' }],
    })
  }

  assert.equal(prepareJevDecisionRequest(route, { ...TOOL_INPUT, state: '   ' }).ok, false)
  assert.equal(
    prepareJevDecisionRequest(route, { ...TOOL_INPUT, state: 'x'.repeat(12_001) }).ok,
    false,
  )
  assert.equal(prepareJevDecisionRequest(route, { ...TOOL_INPUT, questions: [] }).ok, false)
  // The validation bucket carries the per-cause token so an LLM caller can
  // converge on the next attempt without reading the source.
  assert.deepEqual(prepareJevDecisionRequest(route, { ...TOOL_INPUT, questions: [] }), {
    ok: false,
    reasonCode: 'QUESTIONS_INVALID',
    detail: 'QUESTION_COUNT_INVALID',
  })
  assert.deepEqual(
    prepareJevDecisionRequest(route, {
      ...TOOL_INPUT,
      questions: [
        { type: 'predicate', name: 'q1', instructions: 'yes or no', choices: [{ value: 'a' }] },
      ],
    }),
    { ok: false, reasonCode: 'QUESTIONS_INVALID', detail: 'PREDICATE_HAS_CHOICES_OR_LEVELS' },
  )
  assert.equal(prepareJevDecisionRequest(route, { state: 'a' }).ok, false)
  assert.equal(
    prepareJevDecisionRequest(route, {
      state: 'a',
      questions: [{ type: 'choice', name: 'q', instructions: 'i', choices: [{ value: 'a' }] }],
    }).ok,
    false,
    'a choice question needs at least two options',
  )
  assert.equal(
    prepareJevDecisionRequest(route, {
      state: 'a',
      questions: [
        {
          type: 'choice',
          name: 'q',
          instructions: 'i',
          choices: [{ value: 'a' }, { value: 'a' }],
        },
      ],
    }).ok,
    false,
    'duplicate option values are invalid',
  )
  assert.equal(
    prepareJevDecisionRequest(route, {
      state: 'a',
      questions: [
        {
          type: 'score',
          name: 'q',
          instructions: 'i',
          levels: [{ label: 'low' }, { label: 'low' }],
        },
      ],
    }).ok,
    false,
    'duplicate score labels are invalid',
  )
  assert.equal(
    prepareJevDecisionRequest(route, {
      state: 'a',
      questions: [
        {
          type: 'predicate',
          name: 'q',
          instructions: 'i',
          choices: [{ value: 'a' }, { value: 'b' }],
        },
      ],
    }).ok,
    false,
    'predicate questions carry no options',
  )
  assert.equal(
    prepareJevDecisionRequest(route, {
      state: 'a',
      questions: [
        { type: 'choice', name: 'q', instructions: 'i', choices: [{ value: 'a' }, { value: 'b' }] },
        { type: 'predicate', name: 'q', instructions: 'i' },
      ],
    }).ok,
    false,
    'question names must be unique',
  )
}

// ─── Presets: skill stacking and delegation ─────────────────────────────

function testPresets(): void {
  assert.equal(isJevDecisionPreset('skills'), true)
  assert.equal(isJevDecisionPreset('delegation'), true)
  assert.equal(isJevDecisionPreset('council'), false)
  const route = {
    model: { providerID: 'opencode', id: 'jev-1.13' },
    billing: 'OpenCode Console',
  }

  // Skills preset: the FULL local catalog (field report beta.15 §skills — the
  // lexical prefilter dropped the exact skill the state described; the
  // catalog is 12 entries and the choice bound is 24, so recall wins) + host
  // skills + `none`.
  const stacked = prepareJevPresetRequest(route, 'skills', {
    state: 'implement a FastAPI backend endpoint with pytest',
  })
  assert.ok(stacked.ok)
  if (stacked.ok) {
    const question = stacked.request.questions[0]
    assert.equal(question.type, 'choice')
    assert.equal(question.name === 'stack' && 'choices' in question, true)
    const choices = (question as { choices: Array<{ value: string }> }).choices
    assert.ok(
      choices.length >= 12 && choices.length <= PANTHEON_SKILL_CATALOG.length + 1,
      `catalog+none: ${choices.length}`,
    )
    assert.ok(choices.some((option) => option.value === 'none'))
    assert.ok(
      choices.some((option) => option.value === 'codemap'),
      'every local skill is offered — no lexical prefilter',
    )
    assert.equal(stacked.candidateSource, 'full-catalog')
  }

  // No local match: the whole skill catalog is offered instead, plus `none`.
  const fallback = prepareJevPresetRequest(route, 'skills', { state: 'qwertyuiop' })
  assert.ok(fallback.ok)
  if (fallback.ok) {
    const choices = (fallback.request.questions[0] as { choices: Array<{ value: string }> }).choices
    assert.equal(choices.length, PANTHEON_SKILL_CATALOG.length + 1)
  }

  // Delegation preset: every canonical specialist except Zeus, plus `none`.
  const delegated = prepareJevPresetRequest(route, 'delegation', {
    state: 'implement a backend endpoint',
  })
  assert.ok(delegated.ok)
  if (delegated.ok) {
    const question = delegated.request.questions[0] as {
      name: string
      choices: Array<{ value: string; description?: string }>
    }
    assert.equal(question.name, 'specialist')
    assert.equal(question.choices.length, PANTHEON_AGENT_CATALOG.length - 1 + 1)
    // Defect 1 (field report beta.11→12): descriptions ride with the values —
    // the model cannot pick a domain it cannot see.
    const brontes = question.choices.find((option) => option.value === 'brontes')
    assert.ok(brontes?.description?.includes('FastAPI'), 'brontes carries its catalog description')
    const none = question.choices.find((option) => option.value === 'none')
    assert.ok(none?.description, 'none is described, not a bare token')
    assert.equal(
      question.choices.some((option) => option.value === 'zeus'),
      false,
    )
    assert.ok(question.choices.some((option) => option.value === 'brontes'))
  }

  // Host-installed skills extend the pool after the catalog pool, deduped,
  // bounded, with descriptions carried through; malformed entries are skipped.
  const hostSkills = [
    { id: 'docker-build-strategies', description: 'Build optimized Docker images.' },
    { id: 'tdd-with-agents', description: 'duplicate of a catalog skill' },
    { id: 'x'.repeat(65) },
    null,
    'junk',
    42,
    { id: 'no-description' },
  ]
  const merged = prepareJevPresetRequest(
    route,
    'skills',
    {
      state: 'implement a FastAPI backend endpoint with pytest',
    },
    hostSkills,
  )
  assert.ok(merged.ok)
  if (merged.ok) {
    const choices = (
      merged.request.questions[0] as { choices: Array<{ value: string; description?: string }> }
    ).choices
    const docker = choices.find((option) => option.value === 'docker-build-strategies')
    assert.ok(docker, 'an installed host skill becomes decidable')
    assert.equal(docker?.description, 'Build optimized Docker images.')
    assert.equal(
      choices.filter((option) => option.value === 'tdd-with-agents').length,
      1,
      'installed skills dedupe against the catalog',
    )
    assert.equal(
      choices.some((option) => option.value === 'x'.repeat(65)),
      false,
      'over-long ids are skipped',
    )
    assert.ok(choices.some((option) => option.value === 'no-description'))
    assert.ok(choices.length <= JEV_DECISION_MAX_CHOICES)
  }

  // Full-catalog fallback still respects the bound with many host skills.
  const many = Array.from({ length: 30 }, (_, index) => ({ id: `host-skill-${index}` }))
  const capped = prepareJevPresetRequest(route, 'skills', { state: 'qwertyuiop' }, many)
  assert.ok(capped.ok)
  if (capped.ok) {
    const choices = (capped.request.questions[0] as { choices: Array<{ value: string }> }).choices
    assert.equal(
      choices.length,
      JEV_DECISION_MAX_CHOICES,
      'the bound is catalog pool + host skills + none',
    )
    assert.ok(choices.some((option) => option.value === 'none'))
  }

  // Deterministic catalog order: different state queries produce the exact same
  // choice ordering so the decision model's prompt/KV prefix stays cacheable.
  const crowded = Array.from({ length: 28 }, (_, index) => ({ id: `host-skill-${index}` }))
  const firstQuery = prepareJevPresetRequest(
    route,
    'skills',
    { state: 'plan an isolated worktree for parallel work' },
    crowded,
  )
  const secondQuery = prepareJevPresetRequest(
    route,
    'skills',
    { state: 'implement a FastAPI backend endpoint with pytest' },
    crowded,
  )
  assert.ok(firstQuery.ok && secondQuery.ok)
  if (firstQuery.ok && secondQuery.ok) {
    const firstChoices = (firstQuery.request.questions[0] as { choices: Array<{ value: string }> })
      .choices
    const secondChoices = (
      secondQuery.request.questions[0] as { choices: Array<{ value: string }> }
    ).choices
    assert.deepEqual(
      firstChoices.map((c) => c.value),
      secondChoices.map((c) => c.value),
      'catalog and host skill choice order is invariant across state queries',
    )
    assert.ok(firstChoices.length <= JEV_DECISION_MAX_CHOICES)
  }

  // Project/forged agents extend delegation, deduped and bounded.
  const withAgents = prepareJevPresetRequest(
    route,
    'delegation',
    { state: 'qwertyuiop' },
    undefined,
    [
      { id: 'forged-agent', description: 'A forged project agent.' },
      { id: 'brontes', description: 'duplicate' },
      { id: 'zeus' },
      { id: '' },
    ],
  )
  assert.ok(withAgents.ok)
  if (withAgents.ok) {
    const choices = (
      withAgents.request.questions[0] as { choices: Array<{ value: string; description?: string }> }
    ).choices
    assert.equal(
      choices.find((option) => option.value === 'forged-agent')?.description,
      'A forged project agent.',
    )
    assert.equal(choices.filter((option) => option.value === 'brontes').length, 1)
    assert.equal(
      choices.some((option) => option.value === 'zeus'),
      false,
    )
  }
  const manyAgents = Array.from({ length: 60 }, (_, index) => ({ id: `agent-${index}` }))
  const cappedAgents = prepareJevPresetRequest(
    route,
    'delegation',
    { state: 'qwertyuiop' },
    undefined,
    manyAgents,
  )
  assert.ok(cappedAgents.ok)
  if (cappedAgents.ok) {
    const choices = (cappedAgents.request.questions[0] as { choices: unknown[] }).choices
    assert.equal(choices.length, JEV_DECISION_MAX_CHOICES)
  }

  // A preset is exclusive with explicit questions; state bounds still apply.
  assert.equal(
    prepareJevPresetRequest(route, 'skills', { state: 'x', questions: [] }).ok,
    false,
    'mode and questions are mutually exclusive',
  )
  assert.equal(prepareJevPresetRequest(route, 'skills', { state: '' }).ok, false)

  // Defect 2: the candidate path is reported, never silent.
  const stackedSource = prepareJevPresetRequest(route, 'skills', { state: 'qwertyuiop' })
  assert.ok(stackedSource.ok)
  if (stackedSource.ok) assert.equal(stackedSource.candidateSource, 'full-catalog') // always now

  // Defect 3: the envelope applies to presets at the TOOL gate (the single
  // point before any builder) — schemaVersion required, no unknown keys.
  const missing = checkJevEnvelope({ mode: 'delegation', state: 'x' }, JEV_PRESET_ENVELOPE_KEYS)
  assert.ok(!missing.ok)
  if (!missing.ok) assert.equal(missing.detail, 'SCHEMA_VERSION_INVALID')
  const bogus = checkJevEnvelope(
    { schemaVersion: 1, mode: 'delegation', state: 'x', bogus: true },
    JEV_PRESET_ENVELOPE_KEYS,
  )
  assert.ok(!bogus.ok)
  if (!bogus.ok) assert.equal(bogus.detail, 'UNKNOWN_INPUT_KEYS')
  const wrongVersion = checkJevEnvelope(
    { schemaVersion: 99, mode: 'delegation', state: 'x' },
    JEV_PRESET_ENVELOPE_KEYS,
  )
  assert.ok(!wrongVersion.ok)
  if (!wrongVersion.ok) assert.equal(wrongVersion.detail, 'SCHEMA_VERSION_INVALID')
}

// ─── Response consumption ───────────────────────────────────────────────

function testConsumption(): void {
  const request = {
    model: { providerID: 'opencode', id: 'jev-1.13' },
    input: [{ type: 'text' as const, text: 'state' }],
    questions: [
      {
        type: 'choice' as const,
        name: 'specialist',
        instructions: 'Pick one.',
        choices: [{ value: 'brontes' }, { value: 'none' }],
      },
      { type: 'predicate' as const, name: 'urgent', instructions: 'Is it urgent?' },
    ],
  }

  const advice = consumeJevDecisionResult(HOST_RESULT, request)
  assert.equal(advice.effect, 'none')
  // HOST_RESULT answers only the choice question; the predicate stays missing.
  assert.deepEqual(advice.missing, ['urgent'])
  assert.equal(advice.costUsd, 0.000002)
  assert.deepEqual(advice.tokens, { input: 10, output: 5 })
  assert.deepEqual(advice.answers[0], {
    type: 'choice',
    name: 'specialist',
    choice: 'brontes',
    confidence: 0.9,
  })

  const withPredicate = consumeJevDecisionResult(
    {
      answers: [
        {
          type: 'choice',
          name: 'specialist',
          choice: 'none',
          probabilities: [{ value: 'none', probability: 0.6 }],
          confidence: 0.6,
        },
        { type: 'predicate', name: 'urgent', probability: 0.25 },
      ],
    },
    request,
  )
  assert.equal(withPredicate.missing.length, 0)
  assert.deepEqual(withPredicate.answers[1], {
    type: 'predicate',
    name: 'urgent',
    probability: 0.25,
  })

  // A choice outside the prepared options is dropped, not passed through.
  const injected = consumeJevDecisionResult(
    {
      answers: [
        {
          type: 'choice',
          name: 'specialist',
          choice: 'zeus',
          confidence: 0.99,
        },
      ],
    },
    request,
  )
  assert.deepEqual(injected.missing, ['specialist', 'urgent'])

  // Duplicated answers are untrustworthy and surface as errors.
  const duplicated = consumeJevDecisionResult(
    {
      answers: [
        { type: 'choice', name: 'specialist', choice: 'brontes', confidence: 0.9 },
        { type: 'choice', name: 'specialist', choice: 'none', confidence: 0.1 },
      ],
    },
    request,
  )
  assert.deepEqual(duplicated.answers[0], {
    type: 'error',
    name: 'specialist',
    reason: 'DUPLICATE_ANSWER',
  })

  const errored = consumeJevDecisionResult(
    { answers: [{ type: 'error', name: 'specialist', reason: 'model_unavailable' }] },
    request,
  )
  assert.deepEqual(errored.answers[0], {
    type: 'error',
    name: 'specialist',
    reason: 'model_unavailable',
  })
  assert.deepEqual(errored.missing, ['urgent'])

  const malformed = consumeJevDecisionResult('not-an-object', request)
  assert.equal(malformed.answers.length, 0)
  assert.deepEqual(malformed.missing, ['specialist', 'urgent'])
  assert.equal(malformed.effect, 'none')
}

// ─── Native usage settlement ────────────────────────────────────────────

function testNativeEvidence(): void {
  const binding = {
    reservationId: 'res-jev-1',
    provider: 'opencode-console',
    model: 'jev-1.13',
    period: CURRENT_PERIOD,
  }
  const evidence = verifyNativeUsageForReservation(binding, HOST_RESULT)
  assert.ok(evidence, 'a valid host result with cost mints evidence')
  const details = getVerifiedUsageEvidenceDetails(evidence)
  assert.ok(details)
  assert.equal(details?.actualCostMicros, 2)
  assert.equal(details?.pricingSnapshot, 'host-reported')
  assert.equal(details?.inputTokens, 10)

  const free = verifyNativeUsageForReservation(binding, { answers: [{}] })
  assert.ok(free, 'a result without cost is a real zero')
  assert.equal(getVerifiedUsageEvidenceDetails(free)?.actualCostMicros, 0)

  assert.equal(verifyNativeUsageForReservation(binding, { answers: [] }), null)
  assert.equal(verifyNativeUsageForReservation(binding, { answers: [{}], cost: -1 }), null)
  assert.equal(verifyNativeUsageForReservation(binding, { answers: [{}], cost: '2' }), null)
  assert.equal(
    verifyNativeUsageForReservation(
      { ...binding, provider: 'openai-decisions' },
      { answers: [{}] },
    ),
    null,
    'direct OpenAI has no native route to settle',
  )
  assert.equal(verifyNativeUsageForReservation({ ...binding, model: '' }, { answers: [{}] }), null)
}

function testLedgerSettlement(): void {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-jev-ledger-'))
  const dbPath = join(root, 'budget.db')
  try {
    const ledger = openLocalDecisionBudgetLedger({ dbPath })
    try {
      ledger.configureUserCaps(CAPS)
      ledger.configureProviderCaps('opencode-console', CAPS)
      ledger.configureModelCaps('opencode-console', MODEL, CAPS)
      assert.equal(ledger.confirmBudgetPeriod(null, CURRENT_PERIOD).status, 'confirmed')

      const reservation = ledger.reserve('opencode-console', MODEL)
      assert.ok(reservation.status === 'reserved')
      const evidence = verifyNativeUsageForReservation(
        {
          reservationId: reservation.reservationId,
          provider: 'opencode-console',
          model: MODEL,
          period: reservation.period,
        },
        HOST_RESULT,
      )
      assert.ok(evidence)
      const reconciled = ledger.reconcileVerified(reservation.reservationId, evidence)
      assert.ok(reconciled.status === 'reconciled' && !reconciled.frozen)
    } finally {
      ledger.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

// ─── Tool gate chain ────────────────────────────────────────────────────

async function testToolGateChain(): Promise<void> {
  const environment = sandbox()
  await withEnvironment(environment, async () => {
    const toolContext = { sessionID: 'ses_jev', messageID: 'msg_jev', agent: 'zeus' }

    // Without any configuration the tool is off.
    const off = stubRuntime()
    assertRefusal(await runJevDecision(TOOL_INPUT, toolContext, off.runtime), 'DISABLED')
    assert.equal(off.decideCalls.length, 0)

    // Non-Zeus callers are refused before anything else — with the remedy
    // named in the detail (field report beta.16: the refusal must teach the fix).
    const nonZeus = stubRuntime()
    const callerRefused = JSON.parse(
      await runJevDecision(TOOL_INPUT, { ...toolContext, agent: 'apollo' }, nonZeus.runtime),
    ) as { reasonCode: string; detail?: string }
    assert.equal(callerRefused.reasonCode, 'CALLER_NOT_ALLOWED')
    assert.match(callerRefused.detail ?? '', /PANTHEON_JEV_SPECIALIST_CALLERS/)
    assert.equal(nonZeus.decideCalls.length, 0)

    // Consent missing is a refusal, never a host call (checked before the ledger).
    writeEnabledConfig({ consent: false })
    const noConsent = stubRuntime()
    assertRefusal(
      await runJevDecision(TOOL_INPUT, toolContext, noConsent.runtime),
      'CONSENT_MISSING',
    )
    assert.equal(noConsent.decideCalls.length, 0)

    // Consent and budget caps are confirmed once for the period.
    writeEnabledConfig()
    confirmCaps()

    // A deny from the host kill-switch stops the call.
    const denied = stubRuntime({ permissionAssert: async () => 'deny' })
    assertRefusal(
      await runJevDecision(TOOL_INPUT, toolContext, denied.runtime),
      'PERMISSION_DENIED',
    )
    assert.equal(denied.decideCalls.length, 0)

    // A throwing host assertion is a deny, not a crash.
    const throwing = stubRuntime({
      permissionAssert: async () => {
        throw new Error('Permission denied: decision.egress')
      },
    })
    assertRefusal(
      await runJevDecision(TOOL_INPUT, toolContext, throwing.runtime),
      'PERMISSION_DENIED',
    )

    // A host without the permission API cannot authorize the call.
    const noPermission = stubRuntime({ permissionAssert: undefined })
    assertRefusal(
      await runJevDecision(TOOL_INPUT, toolContext, noPermission.runtime),
      'PERMISSION_UNAVAILABLE',
    )

    // The success path: exactly one native call, prepared request, advice out.
    const ok = stubRuntime()
    const originalFetch = globalThis.fetch
    globalThis.fetch = (() => {
      throw new Error('the native route must never fetch')
    }) as typeof fetch
    try {
      const output = await runJevDecision(TOOL_INPUT, toolContext, ok.runtime)
      assert.equal(ok.decideCalls.length, 1)
      assert.deepEqual(ok.permissionRequests.length, 1)
      assert.deepEqual(ok.permissionRequests[0]?.resources, [
        nativeJevPermissionResource('opencode', MODEL),
      ])
      assert.deepEqual(ok.permissionRequests[0]?.agent, 'zeus')
      const parsed = JSON.parse(output) as {
        advisory: boolean
        effect: string
        answers: Array<{ type: string; name: string; choice?: string }>
        usage: { costUsd: number | null }
        route: { providerID: string; id: string; billing: string }
      }
      assert.equal(parsed.advisory, true)
      assert.equal(parsed.effect, 'none')
      assert.deepEqual(parsed.route, {
        providerID: 'opencode',
        id: MODEL,
        billing: 'OpenCode Console',
      })
      assert.deepEqual(parsed.answers[0]?.choice, 'brontes')
      assert.equal(parsed.usage.costUsd, 0.000002)
    } finally {
      globalThis.fetch = originalFetch
    }

    // Preset mode: one prepared catalog question, refusal for unknown modes.
    // The host skill registry extends the pool; a hostile one degrades to
    // catalog-only.
    const preset = stubRuntime()
    preset.runtime.listSkills = async () => [
      { id: 'docker-build-strategies', description: 'Build optimized Docker images.' },
      'garbage',
      { id: '' },
    ]
    const presetOutput = await runJevDecision(
      { schemaVersion: 1, state: 'implement a FastAPI endpoint with pytest', mode: 'skills' },
      toolContext,
      preset.runtime,
    )
    assert.equal(preset.decideCalls.length, 1)
    const presetRequest = preset.decideCalls[0] as {
      questions: Array<{ name: string; choices?: Array<{ value: string }> }>
    }
    assert.equal(presetRequest.questions[0]?.name, 'stack')
    assert.ok(
      presetRequest.questions[0]?.choices?.some(
        (option) => option.value === 'docker-build-strategies',
      ),
      'installed host skills are offered to the decision model',
    )
    const hostileRegistry = stubRuntime({
      listSkills: async () => {
        throw new Error('registry unavailable')
      },
    })
    assert.equal(
      await runJevDecision(
        { schemaVersion: 1, state: 'implement a FastAPI endpoint with pytest', mode: 'skills' },
        toolContext,
        hostileRegistry.runtime,
      ).then((output) => (JSON.parse(output) as { effect: string }).effect),
      'none',
      'a throwing registry degrades to the catalog-only preset',
    )
    // Host skills reported as { name, description } / { slug, description }.
    const named = stubRuntime()
    named.runtime.listSkills = async () => [
      { name: 'named-skill', description: 'Reported by name.' },
      { slug: 'slug-skill', description: 'Reported by slug.' },
    ]
    await runJevDecision(
      { schemaVersion: 1, state: 'implement a FastAPI endpoint with pytest', mode: 'skills' },
      toolContext,
      named.runtime,
    )
    const namedChoices = (
      named.decideCalls[0] as { questions: Array<{ choices?: Array<{ value: string }> }> }
    ).questions[0]?.choices
    assert.ok(namedChoices?.some((option) => option.value === 'named-skill'))
    assert.ok(namedChoices?.some((option) => option.value === 'slug-skill'))

    // Registry absent → scanInstalledSkills fallback; agents dir → delegation.
    const fsRoot = mkdtempSync(join(tmpdir(), 'jev-fs-fallback-'))
    const previousCwd = process.cwd()
    try {
      mkdirSync(join(fsRoot, '.opencode', 'skills', 'fs-skill'), { recursive: true })
      writeFileSync(
        join(fsRoot, '.opencode', 'skills', 'fs-skill', 'SKILL.md'),
        '---\nname: fs-skill\ndescription: From disk.\n---\nbody\n',
      )
      mkdirSync(join(fsRoot, '.opencode', 'agents'), { recursive: true })
      writeFileSync(
        join(fsRoot, '.opencode', 'agents', 'forged.md'),
        '---\nname: forged-disk\ndescription: "Forged on disk."\n---\nbody\n',
      )
      process.chdir(fsRoot)
      const fsSkills = stubRuntime()
      await runJevDecision(
        { schemaVersion: 1, state: 'implement a FastAPI endpoint with pytest', mode: 'skills' },
        toolContext,
        fsSkills.runtime,
      )
      assert.ok(
        (
          fsSkills.decideCalls[0] as { questions: Array<{ choices?: Array<{ value: string }> }> }
        ).questions[0]?.choices?.some((option) => option.value === 'fs-skill'),
        'absent registry falls back to scanInstalledSkills',
      )
      const fsAgents = stubRuntime()
      await runJevDecision(
        { schemaVersion: 1, state: 'who should take this task', mode: 'delegation' },
        toolContext,
        fsAgents.runtime,
      )
      const agentChoices = (
        fsAgents.decideCalls[0] as { questions: Array<{ choices?: Array<{ value: string }> }> }
      ).questions[0]?.choices
      assert.ok(
        agentChoices?.some((option) => option.value === 'forged-disk'),
        'project .opencode/agents/*.md is discovered for delegation',
      )
    } finally {
      process.chdir(previousCwd)
      rmSync(fsRoot, { recursive: true, force: true })
    }
    const presetParsed = JSON.parse(presetOutput) as { preset?: string; missing: string[] }
    assert.equal(presetParsed.preset, 'skills')
    assert.deepEqual(presetParsed.missing, ['stack'])

    const unknownMode = stubRuntime()
    assertRefusal(
      await runJevDecision(
        { schemaVersion: 1, state: 'x', mode: 'council' },
        toolContext,
        unknownMode.runtime,
      ),
      'PRESET_INVALID',
    )
    assert.equal(unknownMode.decideCalls.length, 0)

    // A refused native call gives its reservation back and
    // surfaces only the sanitized error class plus the provider facts that
    // change what the user does next (rate_limit + retry window). The
    // message text (URLs, subscription prose) never crosses.
    const rateLimited = stubRuntime({
      decide: async () => {
        const err = new Error(
          'Free usage limit reached. subscribe to OpenCode Go: https://opencode.ai/go',
        )
        Object.assign(err, { reason: 'rate_limit', status: 429, retryAfterMs: 48152000 })
        throw err
      },
    })
    assert.deepEqual(
      JSON.parse(await runJevDecision(TOOL_INPUT, toolContext, rateLimited.runtime)),
      {
        advisory: false,
        effect: 'none',
        reasonCode: 'DECISION_CALL_FAILED',
        detail: 'Error',
        providerReason: 'rate_limit',
        status: 429,
        retryAfterMs: 48152000,
        hint: CALL_FAILED_HINT,
      },
    )

    // A provider error without the provider facts stays at the class alone.
    const failing = stubRuntime({
      decide: async () => {
        throw new Error('host transport failed')
      },
    })
    assert.deepEqual(JSON.parse(await runJevDecision(TOOL_INPUT, toolContext, failing.runtime)), {
      advisory: false,
      effect: 'none',
      reasonCode: 'DECISION_CALL_FAILED',
      detail: 'Error',
      hint: CALL_FAILED_HINT,
    })
    // The provider refused the first one, so nothing was charged and its money
    // is free again. Nobody knows about the second: that one stays held.
    const holds = () => {
      const ledger = openLocalDecisionBudgetLedger({ dbPath: resolveLocalDecisionBudgetDbPath() })
      try {
        return [ledger.listUncertainReservations().length, ledger.listReleasedHolds().length]
      } finally {
        ledger.close()
      }
    }
    assert.deepEqual(holds(), [1, 1])
    for (const error of [
      Object.assign(new Error('x'), { status: 500 }),
      Object.assign(new Error('x'), { name: 'Generate.ModelNotFoundError' }),
      Object.assign(new Error('x'), { name: 'Generate.UnavailableError' }),
    ]) {
      const refused = stubRuntime({ decide: () => Promise.reject(error) })
      await runJevDecision(TOOL_INPUT, toolContext, refused.runtime)
    }
    assert.deepEqual(holds(), [1, 4], 'a refused call never eats the month')
    // The provider answered 200 with something the host could not read: it may be charged.
    const unreadable = stubRuntime({
      decide: () => Promise.reject(Object.assign(new Error('x'), { status: 200 })),
    })
    await runJevDecision(TOOL_INPUT, toolContext, unreadable.runtime)
    assert.deepEqual(holds(), [2, 4])

    // An unusable response cannot settle and refuses.
    const unusable = stubRuntime({ decide: async () => ({ answers: [] }) })
    assertRefusal(
      await runJevDecision(TOOL_INPUT, toolContext, unusable.runtime),
      'USAGE_UNRECONCILED',
    )

    // Malformed tool input is refused at the preparer.
    const badInput = stubRuntime()
    assertRefusal(
      await runJevDecision(
        { schemaVersion: 1, state: '', questions: [] },
        toolContext,
        badInput.runtime,
      ),
      'STATE_INVALID',
    )
  })
}

/** A refusal names its reason and always says what to do about it. */
function assertRefusal(output: string, reasonCode: string, detail?: string): void {
  const { hint, ...rest } = JSON.parse(output) as { hint?: string }
  assert.deepEqual(rest, {
    advisory: false,
    effect: 'none',
    reasonCode,
    ...(detail === undefined ? {} : { detail }),
  })
  assert.ok((hint ?? '').length > 20, `${reasonCode} has no hint`)
}

const CALL_FAILED_HINT = 'Decide this one yourself; asking again now would fail the same way.'

/** Nobody waits for ever, and an answer that comes late still settles its money. */
async function testTimeLimit(): Promise<void> {
  await withEnvironment(sandbox(), async () => {
    writeEnabledConfig()
    confirmCaps()
    let answer: (value: unknown) => void = () => {}
    const slow = stubRuntime({ decide: () => new Promise((resolve) => (answer = resolve)) })
    const result = await runGatedNativeJevCall({
      sessionID: 'ses_slow',
      messageID: 'msg_slow',
      agent: 'zeus',
      runtime: slow.runtime,
      timeoutMs: 20,
      prepare: (route) => prepareJevDecisionRequest(route, TOOL_INPUT),
    })
    assert.ok(!result.ok)
    assert.equal(result.reasonCode, 'DECISION_CALL_FAILED')
    assert.equal(result.detail, 'DecisionTimeout')
    const pending = () => {
      const ledger = openLocalDecisionBudgetLedger({ dbPath: resolveLocalDecisionBudgetDbPath() })
      try {
        return ledger.listUncertainReservations().length
      } finally {
        ledger.close()
      }
    }
    assert.equal(pending(), 1, 'it may be charged, so the money stays held')
    answer(HOST_RESULT)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(pending(), 0, 'the late answer settled it')
  })
}

// ─── Registration contract ──────────────────────────────────────────────

function testRegistrationContract(): void {
  const { runtime } = stubRuntime()
  const withJev = createV2ToolDefinitions(undefined, {}, runtime)
  assert.ok(withJev.some((def) => def.name === 'pantheon_jev_decide'))
  const jevDef = withJev.find((def) => def.name === 'pantheon_jev_decide')
  assert.ok(jevDef)
  assert.equal(typeof jevDef?.input, 'object')
  assert.deepEqual(Object.keys(jevDef?.output ?? {}), [])

  const withoutJev = createV2ToolDefinitions(undefined, {}, undefined)
  assert.equal(
    withoutJev.some((def) => def.name === 'pantheon_jev_decide'),
    false,
  )

  const definition = createV2JevDecisionDefinition(runtime)
  assert.equal(definition.name, 'pantheon_jev_decide')
  const schema = definition.input as {
    type?: string
    required?: string[]
    properties?: Record<string, { enum?: string[] }>
    anyOf?: unknown
    oneOf?: unknown
    allOf?: unknown
  }
  // Upstream LLM function schema invariant: must be object at top level and
  // must not contain anyOf / oneOf / allOf at the root.
  assert.equal(schema.type, 'object')
  assert.equal(schema.anyOf, undefined, 'no top-level anyOf to prevent upstream llm rejection')
  assert.equal(schema.oneOf, undefined, 'no top-level oneOf')
  assert.equal(schema.allOf, undefined, 'no top-level allOf')
  assert.equal(schema.required, undefined)
  assert.deepEqual(schema.properties?.mode?.enum, [
    'skills',
    'delegation',
    'review',
    'rank',
    'verify',
    'order',
  ])
  assert.ok(schema.properties?.state, 'state property declared')
  assert.ok(schema.properties?.delegateId, 'delegateId property declared')
  assert.ok(schema.properties?.candidates, 'candidates property declared')
  assert.ok(schema.properties?.claims, 'claims property declared')
}

// ─── Source-level transport invariants ──────────────────────────────────

function testTransportInvariants(): void {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
  const core = read('../../src/pantheon/jev-decisions.ts')
  assert.doesNotMatch(core, /\bfetch\s*\(|process\.env|api\.typesafe\.ai|openrouter\.ai/)
  const tool = read('../../src/pantheon/jev-decision-tool.ts')
  assert.doesNotMatch(tool, /\bfetch\s*\(|process\.env|api\.typesafe\.ai|openrouter\.ai/)
}

/** Caller matrix: allowlist flag, preset restriction, real caller audit. */
async function testCallerMatrix(): Promise<void> {
  const environment = sandbox()
  await withEnvironment(environment, async () => {
    writeEnabledConfig()
    confirmCaps()
    const toolContext = (agent: string) => ({
      sessionID: 'ses_caller',
      messageID: 'msg_caller',
      agent,
    })
    const QUESTIONS_INPUT = {
      schemaVersion: 1,
      state: 'pick between two bounded options for this task',
      questions: [
        {
          type: 'choice',
          name: 'pick',
          instructions: 'pick one',
          choices: [{ value: 'a' }, { value: 'b' }],
        },
      ],
    }
    const SKILLS_INPUT = { schemaVersion: 1, mode: 'skills', state: 'pick skills' }

    // Flag off (default — no allowlist on the runtime): a specialist is
    // refused, Zeus passes.
    const refused = JSON.parse(
      await runJevDecision(QUESTIONS_INPUT, toolContext('apollo'), stubRuntime().runtime),
    )
    assert.equal(refused.reasonCode, 'CALLER_NOT_ALLOWED')

    // Allowlist via the runtime (the plugin wiring parses the flag): an
    // allowlisted specialist passes the caller gate for explicit questions,
    // the permission assertion carries the REAL caller, and the success
    // output names the caller for audit.
    {
      const allowed = stubRuntime({ specialistCallers: ['apollo', 'themis'] })
      const output = await runJevDecision(QUESTIONS_INPUT, toolContext('apollo'), allowed.runtime)
      const parsed = JSON.parse(output) as { advisory: boolean; caller?: string }
      assert.equal(parsed.advisory, true)
      assert.equal(parsed.caller, 'apollo')
      assert.deepEqual(allowed.permissionRequests[0]?.agent, 'apollo')

      // Preset modes stay orchestrator-owned even for allowlisted callers.
      const presetAttempt = JSON.parse(
        await runJevDecision(SKILLS_INPUT, toolContext('apollo'), stubRuntime().runtime),
      )
      assert.equal(presetAttempt.reasonCode, 'CALLER_NOT_ALLOWED')

      // A non-allowlisted specialist is still refused.
      const off = JSON.parse(
        await runJevDecision(QUESTIONS_INPUT, toolContext('brontes'), stubRuntime().runtime),
      )
      assert.equal(off.reasonCode, 'CALLER_NOT_ALLOWED')

      // Duplicated/invalid allowlist entries are dropped, not fatal.
      const stillAllowed = stubRuntime({ specialistCallers: ['apollo', 'apollo', '!!', 'themis'] })
      const still = JSON.parse(
        await runJevDecision(QUESTIONS_INPUT, toolContext('apollo'), stillAllowed.runtime),
      )
      assert.equal(still.advisory, true)
    }
  })
}

/** Throwing catalog/decide refusals carry the sanitized error CLASS only. */
async function testRefusalDetailIsSanitized(): Promise<void> {
  const environment = sandbox()
  await withEnvironment(environment, async () => {
    writeEnabledConfig()
    confirmCaps()
    const toolContext = { sessionID: 'ses_detail', messageID: 'msg_detail', agent: 'zeus' }

    // A throwing native Decisions call carries the sanitized error CLASS; the
    // message with provider detail stays out of the refusal.
    const brokenDecide = stubRuntime({
      decide: async () => {
        throw new RangeError('route unavailable: /v1/decisions typesafe-jev')
      },
    })
    assertRefusal(
      await runJevDecision(TOOL_INPUT, toolContext, brokenDecide.runtime),
      'DECISION_CALL_FAILED',
      'RangeError',
    )
  })
}

async function testSpecificAdmissionDenialReasons(): Promise<void> {
  // 1. A new month opens by itself, with the limit the user already has.
  const mismatchEnv = sandbox()
  await withEnvironment(mismatchEnv, async () => {
    const provider = 'openrouter-jev'
    const model = 'typesafe/jev-1.13'
    writeUserDecisionRouterConfig({
      schema_version: 2,
      enabled: true,
      selection: { mode: 'explicit', provider, model },
      egress_consent: true,
      enabled_candidates: [{ provider, model }],
    })
    const now = new Date()
    const prevDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15))
    const prevPeriod = prevDate.toISOString().slice(0, 7)
    const wallPeriod = now.toISOString().slice(0, 7)
    const ledger = openLocalDecisionBudgetLedger({
      dbPath: resolveLocalDecisionBudgetDbPath(),
      clock: () => prevDate.getTime(),
    })
    try {
      ledger.configureUserCaps({ monthlyCapMicros: 5_000_000, perDecisionCapMicros: 100_000 })
      ledger.configureProviderCaps('openrouter', {
        monthlyCapMicros: 5_000_000,
        perDecisionCapMicros: 100_000,
      })
      ledger.configureModelCaps('openrouter', model, {
        monthlyCapMicros: 5_000_000,
        perDecisionCapMicros: 100_000,
      })
      assert.equal(ledger.confirmBudgetPeriod(null, prevPeriod).status, 'confirmed')
    } finally {
      ledger.close()
    }
    const stub = stubRuntime()
    const out = JSON.parse(
      await runJevDecision(
        TOOL_INPUT,
        { sessionID: 'ses_pm', messageID: 'msg_pm', agent: 'zeus' },
        stub.runtime,
      ),
    ) as { reason: string }
    assert.equal(out.reason, 'JEV_DECISION', JSON.stringify(out))
    assert.equal(stub.decideCalls.length, 1)
    const after = inspectDecisionBudget(resolveLocalDecisionBudgetDbPath())
    assert.equal(after.period.activePeriod, wallPeriod)
    assert.equal(after.caps?.user?.monthlyCapMicros, 5_000_000, 'the limit stays')
  })

  // 2. The first question ever records the limit the settings windows show.
  const noCapEnv = sandbox()
  await withEnvironment(noCapEnv, async () => {
    writeEnabledConfig()
    const stub = stubRuntime()
    const out = JSON.parse(
      await runJevDecision(
        TOOL_INPUT,
        { sessionID: 'ses_nc', messageID: 'msg_nc', agent: 'zeus' },
        stub.runtime,
      ),
    ) as { reason: string }
    assert.equal(out.reason, 'JEV_DECISION', JSON.stringify(out))
    const limit = { monthlyCapMicros: 5_000_000, perDecisionCapMicros: 100_000 }
    assert.deepEqual(inspectDecisionBudget(resolveLocalDecisionBudgetDbPath()).caps, {
      user: limit,
      providers: { 'opencode-console': limit },
      models: { 'opencode-console/jev-1.13-free': limit },
    })
  })

  // 3. UnsupportedModelError carries actionable restart/credential hint.
  const unsupportedEnv = sandbox()
  await withEnvironment(unsupportedEnv, async () => {
    writeEnabledConfig()
    confirmCaps()
    const err = new Error('model not found')
    err.name = 'Generate.UnsupportedModelError'
    const stub = stubRuntime({
      decide: async () => {
        throw err
      },
    })
    const out = JSON.parse(
      await runJevDecision(
        TOOL_INPUT,
        { sessionID: 'ses_um', messageID: 'msg_um', agent: 'zeus' },
        stub.runtime,
      ),
    ) as { reasonCode: string; detail?: string; hint?: string }
    assert.equal(out.reasonCode, 'DECISION_CALL_FAILED')
    assert.equal(out.detail, 'Generate.UnsupportedModelError')
    assert.ok(out.hint?.includes('restart OpenCode'))
  })

  // 4. opencode-go-jev resolves to opencode-go and reconciles usage.
  const goEnv = sandbox()
  await withEnvironment(goEnv, async () => {
    writeUserDecisionRouterConfig({
      schema_version: 2,
      enabled: true,
      selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'jev-1.14' },
      egress_consent: true,
      enabled_candidates: [{ provider: 'opencode-go-jev', model: 'jev-1.14' }],
    })
    const ledger = openLocalDecisionBudgetLedger({
      dbPath: resolveLocalDecisionBudgetDbPath(),
    })
    try {
      const period = new Date().toISOString().slice(0, 7)
      ledger.configureUserCaps({ monthlyCapMicros: 5_000_000, perDecisionCapMicros: 100_000 })
      ledger.configureProviderCaps('opencode-go', {
        monthlyCapMicros: 5_000_000,
        perDecisionCapMicros: 100_000,
      })
      ledger.configureModelCaps('opencode-go', 'jev-1.14', {
        monthlyCapMicros: 5_000_000,
        perDecisionCapMicros: 100_000,
      })
      assert.equal(ledger.confirmBudgetPeriod(null, period).status, 'confirmed')
    } finally {
      ledger.close()
    }
    const stub = stubRuntime()
    const out = JSON.parse(
      await runJevDecision(
        TOOL_INPUT,
        { sessionID: 'ses_go', messageID: 'msg_go', agent: 'zeus' },
        stub.runtime,
      ),
    ) as { advisory: boolean; route?: { providerID: string; id: string } }
    assert.equal(out.advisory, true)
    assert.deepEqual(out.route, {
      providerID: 'opencode-go',
      id: 'jev-1.14',
      billing: 'OpenCode Go',
    })
  })
}

testProviderMapping()
testRouteSelection()
testPreparation()
testPresets()
testConsumption()
testNativeEvidence()
testLedgerSettlement()
await testToolGateChain()
await testToolEnvelopeAppliesToPresets()
await testRefusalDetailIsSanitized()
await testSpecificAdmissionDenialReasons()
await testCallerMatrix()
await testTimeLimit()

testRegistrationContract()
testTransportInvariants()

console.log('Native Jev decisions tool: all offline checks passed')
