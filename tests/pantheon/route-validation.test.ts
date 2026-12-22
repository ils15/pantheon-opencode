import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  type NormalizedHostModel,
  normalizeHostModelCatalog,
} from '../../src/pantheon/host-model-catalog.ts'
import { readModelConfigurationDetailed } from '../../src/pantheon/model-overrides.ts'
import {
  dispatchDelegationWithHostValidation,
  dispatchWithRouteValidation,
  ROUTE_PRECEDENCE_ORDER,
  validateDelegationPlan,
  validateRoute,
} from '../../src/pantheon/route-validation.ts'

const MOCK_CATALOG: readonly NormalizedHostModel[] = [
  {
    providerID: 'openai',
    id: 'gpt-5.6',
    enabled: true,
    variants: ['low', 'medium', 'high'],
    cost: { input: 2.5, output: 10 },
    limit: { context: 128_000 },
  },
  {
    providerID: 'deepseek',
    id: 'deepseek-v4-pro',
    enabled: true,
    variants: ['low', 'medium', 'high'],
    cost: { input: 1, output: 3 },
    limit: { context: 128_000 },
  },
  {
    providerID: 'opencode',
    id: 'deepseek-v4-flash-free',
    enabled: true,
  },
  {
    providerID: 'anthropic',
    id: 'claude-sonnet-4-6',
    enabled: false,
  },
  {
    providerID: 'custom',
    id: 'mystery-model-x',
    enabled: true,
    cost: { input: 0.1, output: 0.2 },
  },
]

async function main(): Promise<void> {
  // 1. Precedence order documentation contract:
  //    explicit-call > project-config > plugin-config > restored-session > parent-inherit > none
  assert.deepEqual(ROUTE_PRECEDENCE_ORDER, [
    'explicit-call',
    'project-config',
    'plugin-config',
    'restored-session',
    'parent-inherit',
    'none',
  ])

  const precedenceBase = {
    agent: 'brontes',
    role: 'child' as const,
    mode: 'subagent' as const,
    parent: { agent: 'zeus', mode: 'primary' as const },
    mandatory: false,
    catalog: MOCK_CATALOG,
  }

  const fromExplicit = validateRoute({
    ...precedenceBase,
    explicitCall: { model: 'openai/gpt-5.6', variant: 'medium' },
    projectConfig: { override: { model: 'deepseek/deepseek-v4-pro', variant: 'high' } },
    pluginConfig: { model: 'opencode/deepseek-v4-flash-free', variant: 'low' },
    restoredSession: { model: 'openai/gpt-5.6', variant: 'low' },
  })
  assert.equal(fromExplicit.allowed, true)
  assert.equal(fromExplicit.resolved.source, 'explicit-call')
  assert.equal(fromExplicit.resolved.model, 'openai/gpt-5.6')
  assert.equal(fromExplicit.resolved.variant, 'medium')

  const fromProject = validateRoute({
    ...precedenceBase,
    projectConfig: { override: { model: 'deepseek/deepseek-v4-pro', variant: 'high' } },
    pluginConfig: { model: 'opencode/deepseek-v4-flash-free', variant: 'low' },
    restoredSession: { model: 'openai/gpt-5.6', variant: 'low' },
  })
  assert.equal(fromProject.allowed, true)
  assert.equal(fromProject.resolved.source, 'project-config')
  assert.equal(fromProject.resolved.model, 'deepseek/deepseek-v4-pro')

  const fromPlugin = validateRoute({
    ...precedenceBase,
    pluginConfig: { model: 'opencode/deepseek-v4-flash-free', variant: 'low' },
    restoredSession: { model: 'openai/gpt-5.6', variant: 'low' },
  })
  assert.equal(fromPlugin.allowed, true)
  assert.equal(fromPlugin.resolved.source, 'plugin-config')
  assert.equal(fromPlugin.resolved.model, 'opencode/deepseek-v4-flash-free')

  const fromSession = validateRoute({
    ...precedenceBase,
    restoredSession: { model: 'openai/gpt-5.6', variant: 'low' },
  })
  assert.equal(fromSession.allowed, true)
  assert.equal(fromSession.resolved.source, 'restored-session')
  assert.equal(fromSession.resolved.model, 'openai/gpt-5.6')

  // 2. Distinct parent and child routes + separate requested/resolved/observed
  //    + auth/cost never inferred from catalog presence.
  let transportCalls = 0
  const distinctDispatch = await dispatchWithRouteValidation(
    {
      entry: {
        agent: 'zeus',
        role: 'entry',
        mode: 'primary',
        mandatory: true,
        explicitCall: { model: 'openai/gpt-5.6', variant: 'medium' },
        catalog: MOCK_CATALOG,
      },
      children: [
        {
          agent: 'brontes',
          role: 'child',
          mode: 'subagent',
          parent: { agent: 'zeus', mode: 'primary' },
          mandatory: true,
          projectConfig: { override: { model: 'deepseek/deepseek-v4-pro', variant: 'high' } },
          catalog: MOCK_CATALOG,
        },
      ],
    },
    async () => {
      transportCalls += 1
      return {
        result: 'ok',
        observed: {
          entry: { model: 'openai/gpt-5.6', variant: 'medium' },
          // Deliberately omit variant on child to verify missing fields are marked 'unknown'.
          children: { brontes: { providerID: 'deepseek', model: 'deepseek-v4-pro' } },
        },
      }
    },
  )
  assert.equal(distinctDispatch.dispatched, true)
  assert.equal(transportCalls, 1)
  assert.equal(distinctDispatch.validation.entry.resolved.model, 'openai/gpt-5.6')
  assert.equal(distinctDispatch.validation.entry.resolved.authorization, 'unknown')
  assert.equal(distinctDispatch.validation.entry.resolved.cost, 'unknown')
  assert.equal(distinctDispatch.validation.children[0]?.resolved.model, 'deepseek/deepseek-v4-pro')
  assert.equal(distinctDispatch.validation.children[0]?.observed.providerID, 'deepseek')
  assert.equal(distinctDispatch.validation.children[0]?.observed.model, 'deepseek/deepseek-v4-pro')
  assert.equal(distinctDispatch.validation.children[0]?.observed.variant, 'unknown')
  assert.equal(distinctDispatch.validation.children[0]?.observed.authorization, 'unknown')
  assert.equal(distinctDispatch.validation.children[0]?.observed.cost, 'unknown')

  // 3. Preserve intentional inheritance when no mandatory route is defined.
  const inheritedPlan = validateDelegationPlan({
    entry: {
      agent: 'zeus',
      role: 'entry',
      mode: 'primary',
      mandatory: false,
      pluginConfig: { model: 'openai/gpt-5.6', variant: 'medium' },
      catalog: MOCK_CATALOG,
    },
    children: [
      {
        agent: 'apollo',
        role: 'child',
        mode: 'subagent',
        parent: { agent: 'zeus', mode: 'primary' },
        mandatory: false,
        catalog: MOCK_CATALOG,
      },
    ],
  })
  assert.equal(inheritedPlan.allowed, true)
  assert.equal(inheritedPlan.children[0]?.inheritedFromParent, true)
  assert.equal(inheritedPlan.children[0]?.resolved.source, 'parent-inherit')
  assert.equal(inheritedPlan.children[0]?.resolved.model, 'openai/gpt-5.6')

  // 4. Refuse parent fallback when child has a mandatory route (0 transport calls).
  transportCalls = 0
  const noFallback = await dispatchWithRouteValidation(
    {
      entry: {
        agent: 'zeus',
        role: 'entry',
        mode: 'primary',
        mandatory: false,
        pluginConfig: { model: 'openai/gpt-5.6', variant: 'medium' },
        catalog: MOCK_CATALOG,
      },
      children: [
        {
          agent: 'brontes',
          role: 'child',
          mode: 'subagent',
          parent: { agent: 'zeus', mode: 'primary' },
          mandatory: true,
          catalog: MOCK_CATALOG,
        },
      ],
    },
    async () => {
      transportCalls += 1
      return { result: 'should-not-run' }
    },
  )
  assert.equal(noFallback.dispatched, false)
  assert.equal(transportCalls, 0)
  assert.ok(noFallback.validation.issues.some((i) => i.code === 'parent_fallback_forbidden'))

  // 5. Invalid variant and unsupported (would-clamp) variant refused (0 transport calls).
  transportCalls = 0
  const invalidVariant = await dispatchWithRouteValidation(
    {
      entry: {
        agent: 'zeus',
        role: 'entry',
        mode: 'primary',
        mandatory: true,
        explicitCall: { model: 'openai/gpt-5.6', variant: 'turbo' },
        catalog: MOCK_CATALOG,
      },
      children: [],
    },
    async () => {
      transportCalls += 1
      return { result: 'nope' }
    },
  )
  assert.equal(invalidVariant.dispatched, false)
  assert.equal(transportCalls, 0)
  assert.ok(invalidVariant.validation.issues.some((i) => i.code === 'invalid_variant'))

  transportCalls = 0
  const clampedVariant = await dispatchWithRouteValidation(
    {
      entry: {
        agent: 'zeus',
        role: 'entry',
        mode: 'primary',
        mandatory: true,
        explicitCall: { model: 'opencode/deepseek-v4-flash-free', variant: 'high' },
        catalog: MOCK_CATALOG,
      },
      children: [],
    },
    async () => {
      transportCalls += 1
      return { result: 'nope' }
    },
  )
  assert.equal(clampedVariant.dispatched, false)
  assert.equal(transportCalls, 0)
  assert.ok(
    clampedVariant.validation.issues.some((i) => i.code === 'variant_unsupported_for_model'),
  )

  // 6. Host models work without a preset entry. Disabled models remain unavailable.
  const hostOnly = validateRoute({
    agent: 'zeus',
    role: 'entry',
    mode: 'primary',
    mandatory: true,
    explicitCall: { model: 'custom/mystery-model-x' },
    catalog: MOCK_CATALOG,
  })
  assert.equal(hostOnly.allowed, true)
  assert.equal(hostOnly.hasPresetMetadata, false)
  assert.equal(hostOnly.resolved.model, 'custom/mystery-model-x')
  assert.equal(
    hostOnly.issues.some((i) => i.code === 'model_unavailable_in_provider'),
    false,
  )

  const disabledInProvider = validateRoute({
    agent: 'zeus',
    role: 'entry',
    mode: 'primary',
    mandatory: true,
    explicitCall: { model: 'anthropic/claude-sonnet-4-6' },
    catalog: MOCK_CATALOG,
  })
  assert.equal(disabledInProvider.allowed, false)
  assert.ok(disabledInProvider.issues.some((i) => i.code === 'model_unavailable_in_provider'))
  assert.equal(
    disabledInProvider.issues.some((i) => i.code === 'invalid_model_ref'),
    false,
  )

  const missingInProvider = validateRoute({
    agent: 'zeus',
    role: 'entry',
    mode: 'primary',
    mandatory: true,
    explicitCall: { model: 'openai/gpt-5.6-sol' },
    catalog: MOCK_CATALOG,
  })
  assert.equal(missingInProvider.allowed, false)
  assert.ok(missingInProvider.issues.some((i) => i.code === 'model_unavailable_in_provider'))

  // 7. Provider mismatch + role/mode/parent checks + requireCatalog.
  const mismatch = validateRoute({
    agent: 'zeus',
    role: 'entry',
    mode: 'primary',
    mandatory: true,
    explicitCall: { providerID: 'anthropic', model: 'openai/gpt-5.6' },
    catalog: MOCK_CATALOG,
  })
  assert.equal(mismatch.allowed, false)
  assert.ok(mismatch.issues.some((i) => i.code === 'provider_mismatch'))

  const badMode = validateRoute({
    agent: 'zeus',
    role: 'entry',
    mode: 'subagent',
    mandatory: false,
  })
  assert.equal(badMode.allowed, false)
  assert.ok(badMode.issues.some((i) => i.code === 'invalid_mode'))

  const missingParent = validateRoute({
    agent: 'brontes',
    role: 'child',
    mode: 'subagent',
    mandatory: false,
  })
  assert.equal(missingParent.allowed, false)
  assert.ok(missingParent.issues.some((i) => i.code === 'invalid_parent'))

  const catalogMissing = validateRoute({
    agent: 'zeus',
    role: 'entry',
    mode: 'primary',
    mandatory: true,
    explicitCall: { model: 'openai/gpt-5.6' },
    requireCatalog: true,
  })
  assert.equal(catalogMissing.allowed, false)
  assert.ok(catalogMissing.issues.some((i) => i.code === 'catalog_unavailable'))

  // 8. Partially accepted override + two distinct projects with different configs.
  const root = mkdtempSync(join(tmpdir(), 'pantheon-route-validation-'))
  try {
    const projectADir = join(root, 'project-a', '.pantheon')
    const projectBDir = join(root, 'project-b', '.pantheon')
    mkdirSync(projectADir, { recursive: true })
    mkdirSync(projectBDir, { recursive: true })
    const projectAFile = join(projectADir, 'active-preset.json')
    const projectBFile = join(projectBDir, 'active-preset.json')

    // Project A: valid demeter override, rejected brontes override (unsupported variant).
    writeFileSync(
      projectAFile,
      JSON.stringify({
        overrides: {
          agents: {
            demeter: { model: 'openai/gpt-5.6', variant: 'medium' },
            brontes: { model: 'opencode/deepseek-v4-flash-free', variant: 'high' },
          },
        },
      }),
    )
    // Project B: valid brontes override on deepseek-v4-pro.
    writeFileSync(
      projectBFile,
      JSON.stringify({
        overrides: {
          agents: {
            brontes: { model: 'deepseek/deepseek-v4-pro', variant: 'high' },
          },
        },
      }),
    )

    const configA = readModelConfigurationDetailed({ candidates: [projectAFile], env: {} })
    const configB = readModelConfigurationDetailed({ candidates: [projectBFile], env: {} })

    assert.deepEqual(configA.overrides.demeter, { model: 'openai/gpt-5.6', variant: 'medium' })
    assert.equal(configA.overrides.brontes, undefined)
    assert.deepEqual(configA.rejected, [
      { agent: 'brontes', reason: 'unsupported_model_or_variant' },
    ])
    assert.deepEqual(configB.overrides.brontes, {
      model: 'deepseek/deepseek-v4-pro',
      variant: 'high',
    })
    assert.deepEqual(configB.rejected, [])

    transportCalls = 0
    const projectADispatch = await dispatchWithRouteValidation(
      {
        entry: {
          agent: 'zeus',
          role: 'entry',
          mode: 'primary',
          mandatory: true,
          pluginConfig: { model: 'openai/gpt-5.6', variant: 'medium' },
          catalog: MOCK_CATALOG,
        },
        children: [
          {
            agent: 'brontes',
            role: 'child',
            mode: 'subagent',
            parent: { agent: 'zeus', mode: 'primary' },
            mandatory: true,
            projectConfig: {
              override: configA.overrides.brontes,
              readFailed: configA.readFailure,
              rejected: configA.rejected,
            },
            pluginConfig: { model: 'openai/gpt-5.6', variant: 'medium' },
            catalog: MOCK_CATALOG,
          },
        ],
      },
      async () => {
        transportCalls += 1
        return { result: 'should-not-run' }
      },
    )
    assert.equal(projectADispatch.dispatched, false)
    assert.equal(transportCalls, 0)
    assert.ok(
      projectADispatch.validation.issues.some((i) => i.code === 'override_rejected_partial'),
    )

    transportCalls = 0
    const projectBDispatch = await dispatchWithRouteValidation(
      {
        entry: {
          agent: 'zeus',
          role: 'entry',
          mode: 'primary',
          mandatory: true,
          pluginConfig: { model: 'openai/gpt-5.6', variant: 'medium' },
          catalog: MOCK_CATALOG,
        },
        children: [
          {
            agent: 'brontes',
            role: 'child',
            mode: 'subagent',
            parent: { agent: 'zeus', mode: 'primary' },
            mandatory: true,
            projectConfig: {
              override: configB.overrides.brontes,
              readFailed: configB.readFailure,
              rejected: configB.rejected,
            },
            catalog: MOCK_CATALOG,
          },
        ],
      },
      async () => {
        transportCalls += 1
        return { result: 'ok-project-b' }
      },
    )
    assert.equal(projectBDispatch.dispatched, true)
    assert.equal(transportCalls, 1)
    assert.equal(
      projectBDispatch.validation.children[0]?.resolved.model,
      'deepseek/deepseek-v4-pro',
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }

  // 9. Restored session with old model: refused when mandatory & unverified, allowed when verified.
  transportCalls = 0
  const staleSessionRefused = await dispatchWithRouteValidation(
    {
      entry: {
        agent: 'zeus',
        role: 'entry',
        mode: 'primary',
        mandatory: true,
        explicitCall: { model: 'openai/gpt-5.6', variant: 'medium' },
        restoredSession: { model: 'deepseek/deepseek-v4-pro', variant: 'high' },
        catalog: MOCK_CATALOG,
      },
      children: [],
    },
    async () => {
      transportCalls += 1
      return { result: 'should-not-run' }
    },
  )
  assert.equal(staleSessionRefused.dispatched, false)
  assert.equal(transportCalls, 0)
  assert.ok(staleSessionRefused.validation.issues.some((i) => i.code === 'session_model_mismatch'))

  const staleSessionVerified = validateRoute({
    agent: 'zeus',
    role: 'entry',
    mode: 'primary',
    mandatory: true,
    explicitCall: { model: 'openai/gpt-5.6', variant: 'medium' },
    restoredSession: { model: 'deepseek/deepseek-v4-pro', variant: 'high' },
    sessionOverrideVerified: true,
    catalog: MOCK_CATALOG,
  })
  assert.equal(staleSessionVerified.allowed, true)
  assert.equal(staleSessionVerified.resolved.model, 'openai/gpt-5.6')

  // 10. P1 regression: mandatory route without catalog refuses even with requireCatalog: false (0 transport calls).
  for (const requireCatalogOpt of [undefined, true, false] as const) {
    transportCalls = 0
    const mandatoryNoCatalog = await dispatchWithRouteValidation(
      {
        entry: {
          agent: 'zeus',
          role: 'entry',
          mode: 'primary',
          mandatory: true,
          ...(requireCatalogOpt !== undefined ? { requireCatalog: requireCatalogOpt } : {}),
          explicitCall: { model: 'openai/gpt-5.6', variant: 'medium' },
        },
        children: [],
      },
      async () => {
        transportCalls += 1
        return { result: 'should-not-run' }
      },
    )
    assert.equal(mandatoryNoCatalog.dispatched, false)
    assert.equal(transportCalls, 0)
    assert.ok(mandatoryNoCatalog.validation.issues.some((i) => i.code === 'catalog_unavailable'))
  }

  // 11. P1 regression: host catalog variant mismatch blocks mandatory child with 0 sends.
  transportCalls = 0
  const variantCatalog = normalizeHostModelCatalog({
    providers: {
      openai: {
        models: {
          'gpt-5.6': { enabled: true, variants: ['medium', 'high'] },
        },
      },
      'opencode-go': {
        models: {
          'deepseek-v4.1-flash': { enabled: true, variants: ['high'] },
        },
      },
    },
  })
  assert.ok(variantCatalog)
  const childVariantRefused = await dispatchWithRouteValidation(
    {
      entry: {
        agent: 'zeus',
        role: 'entry',
        mode: 'primary',
        mandatory: true,
        explicitCall: { model: 'openai/gpt-5.6', variant: 'medium' },
        catalog: variantCatalog,
      },
      children: [
        {
          agent: 'brontes',
          role: 'child',
          mode: 'subagent',
          mandatory: true,
          parent: { agent: 'zeus' },
          explicitCall: { model: 'opencode-go/deepseek-v4.1-flash', variant: 'medium' },
          catalog: variantCatalog,
        },
      ],
    },
    async () => {
      transportCalls += 1
      return { result: 'should-not-run' }
    },
  )
  assert.equal(childVariantRefused.dispatched, false)
  assert.equal(transportCalls, 0)
  assert.ok(
    childVariantRefused.validation.issues.some((i) => i.code === 'variant_unsupported_for_model'),
  )

  // 13. P1 regression: variants: { medium: false } and variants: [] stay empty (0 sends).
  for (const rawVariants of [{ medium: false }, []]) {
    transportCalls = 0
    const emptyVariantCatalog = normalizeHostModelCatalog({
      providers: {
        'opencode-go': {
          models: {
            'deepseek-v4.1-flash': { enabled: true, variants: rawVariants },
          },
        },
      },
    })
    assert.ok(emptyVariantCatalog)
    assert.deepEqual(emptyVariantCatalog[0]?.variants, [])
    const blockedEmpty = await dispatchWithRouteValidation(
      {
        entry: {
          agent: 'brontes',
          role: 'entry',
          mode: 'primary',
          mandatory: true,
          explicitCall: { model: 'opencode-go/deepseek-v4.1-flash', variant: 'medium' },
          catalog: emptyVariantCatalog,
        },
        children: [],
      },
      async () => {
        transportCalls += 1
        return { result: 'should-not-run' }
      },
    )
    assert.equal(blockedEmpty.dispatched, false)
    assert.equal(transportCalls, 0)
    assert.ok(
      blockedEmpty.validation.issues.some((i) => i.code === 'variant_unsupported_for_model'),
    )
  }

  // 12. P1 regression: overrides.agents: [] sets readFailure: true.
  const badShapeDir = mkdtempSync(join(tmpdir(), 'pantheon-rv-bad-shape-'))
  try {
    const badFile = join(badShapeDir, 'active-preset.json')
    writeFileSync(badFile, JSON.stringify({ overrides: { agents: [] } }))
    const detailed = readModelConfigurationDetailed({ candidates: [badFile], env: {} })
    assert.equal(detailed.readFailure, true)
  } finally {
    rmSync(badShapeDir, { recursive: true, force: true })
  }

  // 13. #583 host boundary wrapper: readModelConfigurationDetailed + readHostModelCatalog
  //     proves zero transport calls on incompatible mandatory child and allows
  //     distinct parent/child positive control.
  const boundaryDir = mkdtempSync(join(tmpdir(), 'pantheon-rv-host-boundary-'))
  try {
    const presetFile = join(boundaryDir, 'active-preset.json')
    writeFileSync(
      presetFile,
      JSON.stringify({
        overrides: {
          agents: {
            zeus: { model: 'openai/gpt-5.6', variant: 'medium' },
            brontes: { model: 'deepseek/deepseek-v4-pro', variant: 'high' },
          },
        },
      }),
    )

    const hostWithDisabledChild = {
      model: {
        list: async () => [
          { providerID: 'openai', id: 'gpt-5.6', enabled: true },
          { providerID: 'deepseek', id: 'deepseek-v4-pro', enabled: false },
        ],
      },
    }

    let boundarySends = 0
    const refused = await dispatchDelegationWithHostValidation(
      {
        host: hostWithDisabledChild,
        configCandidates: [presetFile],
        env: {},
        entry: { agent: 'zeus', role: 'entry', mode: 'primary', mandatory: true },
        children: [
          {
            agent: 'brontes',
            role: 'child',
            mode: 'subagent',
            parent: { agent: 'zeus', mode: 'primary' },
            mandatory: true,
          },
        ],
      },
      async () => {
        boundarySends += 1
        return { result: 'should-never-dispatch' }
      },
    )
    assert.equal(refused.dispatched, false)
    assert.equal(boundarySends, 0, 'incompatible mandatory child must trigger zero sends')
    assert.ok(
      refused.validation.issues.some(
        (i) => i.agent === 'brontes' && i.code === 'model_unavailable_in_provider',
      ),
    )

    // Positive control: distinct parent/child models both enabled with explicit variants
    const hostWithBothEnabled = {
      model: {
        list: async () => [
          { providerID: 'openai', id: 'gpt-5.6', enabled: true, variants: { medium: {} } },
          {
            providerID: 'deepseek',
            id: 'deepseek-v4-pro',
            enabled: true,
            variants: { high: {} },
          },
        ],
      },
    }
    const allowed = await dispatchDelegationWithHostValidation(
      {
        host: hostWithBothEnabled,
        configCandidates: [presetFile],
        env: {},
        entry: { agent: 'zeus', role: 'entry', mode: 'primary', mandatory: true },
        children: [
          {
            agent: 'brontes',
            role: 'child',
            mode: 'subagent',
            parent: { agent: 'zeus', mode: 'primary' },
            mandatory: true,
          },
        ],
      },
      async () => {
        boundarySends += 1
        return {
          result: 'ok',
          observed: {
            entry: { model: 'openai/gpt-5.6', variant: 'medium' },
            children: { brontes: { model: 'deepseek/deepseek-v4-pro', variant: 'high' } },
          },
        }
      },
    )
    // P1 regression: mismatched child.parent.agent refuses with 0 sends
    let mismatchSends = 0
    const parentMismatch = await dispatchDelegationWithHostValidation(
      {
        host: hostWithBothEnabled,
        configCandidates: [presetFile],
        env: {},
        entry: { agent: 'zeus', role: 'entry', mode: 'primary', mandatory: true },
        children: [
          {
            agent: 'brontes',
            role: 'child',
            mode: 'subagent',
            parent: { agent: 'athena', mode: 'primary' },
            mandatory: true,
          },
        ],
      },
      async () => {
        mismatchSends += 1
        return { result: 'should-not-send' }
      },
    )
    assert.equal(parentMismatch.dispatched, false)
    assert.equal(mismatchSends, 0)
    assert.ok(parentMismatch.validation.issues.some((i) => i.code === 'parent_fallback_forbidden'))

    // P1 regression: omitted variants and { high: { disabled: true } } refuse mandatory variant
    for (const childVariants of [undefined, { high: { disabled: true } }]) {
      let unconfirmedSends = 0
      const unconfirmedHost = {
        model: {
          list: async () => [
            { providerID: 'openai', id: 'gpt-5.6', enabled: true, variants: { medium: {} } },
            {
              providerID: 'deepseek',
              id: 'deepseek-v4-pro',
              enabled: true,
              ...(childVariants !== undefined ? { variants: childVariants } : {}),
            },
          ],
        },
      }
      const unconfirmed = await dispatchDelegationWithHostValidation(
        {
          host: unconfirmedHost,
          configCandidates: [presetFile],
          env: {},
          entry: { agent: 'zeus', role: 'entry', mode: 'primary', mandatory: true },
          children: [
            {
              agent: 'brontes',
              role: 'child',
              mode: 'subagent',
              parent: { agent: 'zeus', mode: 'primary' },
              mandatory: true,
            },
          ],
        },
        async () => {
          unconfirmedSends += 1
          return { result: 'should-not-send' }
        },
      )
      assert.equal(unconfirmed.dispatched, false)
      assert.equal(unconfirmedSends, 0)
      assert.ok(
        unconfirmed.validation.issues.some((i) => i.code === 'variant_unsupported_for_model'),
      )
    }

    assert.equal(allowed.dispatched, true)
    assert.equal(boundarySends, 1)
    assert.equal(allowed.validation.entry.resolved.model, 'openai/gpt-5.6')
    assert.equal(allowed.validation.children[0]?.resolved.model, 'deepseek/deepseek-v4-pro')
    assert.equal(allowed.validation.entry.observed.model, 'openai/gpt-5.6')
    assert.equal(allowed.validation.children[0]?.observed.model, 'deepseek/deepseek-v4-pro')
  } finally {
    rmSync(boundaryDir, { recursive: true, force: true })
  }

  console.log(
    '✅ Route validation: precedence, mandatory guarantees, catalog checks, and zero-transport refusal verified',
  )
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
