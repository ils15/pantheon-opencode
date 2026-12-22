/**
 * A4 canary — OpenCode 2.6.0 Console workspace config precedence & defensive
 * agent-transform handling.
 *
 * The 2.6 host merges Console workspace config (`model`, `default_agent`,
 * `compaction`, `tool_output`, `media`, `warming`, `agents`) into its config
 * documents and also exposes a draft whose agents may already include
 * Console/host-defined entries. Decision D02: Pantheon mutates ONLY its own
 * roster agent IDs, preserves unknown agents and the host/Console default,
 * preserves object `system` Parts, and applies model overrides only to roster
 * IDs.
 *
 * Run with: npx tsx tests/pantheon/console-precedence.test.ts
 */
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import plugin, { getUnsupportedFeatures, setCanonicalRosterForTests } from '../../src/plugin.ts'

const ROSTER_IDS = [
  'aphrodite',
  'apollo',
  'athena',
  'demeter',
  'brontes',
  'iris',
  'themis',
  'zeus',
] as const
const ROSTER_ID_SET = new Set<string>(ROSTER_IDS)
const POLICY_MARKER = '<!-- pantheon-policy -->'

interface MockAgent {
  id: string
  mode?: string
  system?: unknown
  model?: Record<string, unknown>
  request?: { body?: Record<string, unknown> }
  description?: string
  name?: string
  temperature?: number
  [key: string]: unknown
}

interface MockDraft {
  list(): readonly MockAgent[]
  get(id: string): MockAgent | undefined
  default(id: string | undefined): void
  update(id: string, update: (agent: MockAgent) => void): void
  remove(id: string): void
}

function makeContext(
  draft: MockDraft,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const registration = { dispose: async () => {} }
  return {
    options: {},
    agent: {
      transform: async (callback: (draft: MockDraft) => void) => {
        callback(draft)
        return registration
      },
    },
    command: { transform: async () => registration },
    reference: { transform: async () => registration },
    skill: { transform: async () => registration },
    ...extra,
  }
}

async function withIsolatedWorkspace<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-console-precedence-'))
  const originalCwd = process.cwd()
  const savedEnv: Record<string, string | undefined> = {}
  const envKeys = [
    'HOME',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_STATE_HOME',
    'XDG_CACHE_HOME',
    'PANTHEON_MODEL_PRESET',
    'OPENCODE_CONFIG_DIR',
    'OPENCODE_CONFIG',
  ]
  for (const key of envKeys) {
    savedEnv[key] = process.env[key]
  }
  try {
    process.chdir(root)
    process.env.HOME = root
    process.env.XDG_CONFIG_HOME = join(root, '.config')
    process.env.XDG_DATA_HOME = join(root, '.local', 'share')
    process.env.XDG_STATE_HOME = join(root, '.local', 'state')
    process.env.XDG_CACHE_HOME = join(root, '.cache')
    delete process.env.PANTHEON_MODEL_PRESET
    delete process.env.OPENCODE_CONFIG_DIR
    delete process.env.OPENCODE_CONFIG
    return await fn(root)
  } finally {
    process.chdir(originalCwd)
    for (const key of envKeys) {
      const previous = savedEnv[key]
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    }
    rmSync(root, { recursive: true, force: true })
  }
}

function createMockDraft(
  initialAgents: MockAgent[],
  options: {
    explicitDefault?: string
    exposeGetDefault?: boolean
    metadata?: Record<string, unknown>
    extraFields?: Record<string, unknown>
  } = {},
) {
  const agents = [...initialAgents]
  const updatedIds: string[] = []
  const removedIds: string[] = []
  let currentDefault: string | undefined = options.explicitDefault
  const defaultCalls: Array<string | undefined> = []

  const base: MockDraft & Record<string, unknown> = {
    list: () => agents,
    get: (id: string) => agents.find((agent) => agent.id === id),
    default: (id: string | undefined) => {
      defaultCalls.push(id)
      currentDefault = id
    },
    update: (id: string, update: (agent: MockAgent) => void) => {
      updatedIds.push(id)
      let agent = agents.find((candidate) => candidate.id === id)
      if (!agent) {
        agent = { id }
        agents.push(agent)
      }
      update(agent)
    },
    remove: (id: string) => {
      removedIds.push(id)
      const index = agents.findIndex((candidate) => candidate.id === id)
      if (index >= 0) agents.splice(index, 1)
    },
    ...(options.exposeGetDefault ? { getDefault: () => currentDefault } : {}),
    ...(options.metadata !== undefined ? { metadata: options.metadata } : {}),
    ...(options.extraFields ?? {}),
  }

  return {
    draft: base,
    agents,
    updatedIds,
    removedIds,
    defaultCalls,
    getCurrentDefault: () => currentDefault,
  }
}

function writeActivePreset(root: string, overrides: Record<string, unknown>): void {
  mkdirSync(join(root, '.pantheon'), { recursive: true })
  writeFileSync(
    join(root, '.pantheon', 'active-preset.json'),
    JSON.stringify({ version: 1, overrides: { agents: overrides } }),
  )
}

test('console workspace config: Pantheon mutates only roster IDs, preserves unknown agents, default, Console fields, object system Parts, and roster-only model overrides', async () => {
  await withIsolatedWorkspace(async (root) => {
    writeActivePreset(root, {
      brontes: { model: 'deepseek/deepseek-v4-pro', variant: 'high' },
      'console-reviewer': { model: 'anthropic/claude-sonnet-4-6' },
    })

    const consoleSystemParts = [{ type: 'text', text: 'Console workspace system part.' }]
    const consoleAgent: MockAgent = {
      id: 'console-reviewer',
      name: 'Console Reviewer',
      description: 'Workspace-defined agent from Console.',
      mode: 'primary',
      system: 'Console reviewer system prompt.',
      model: { providerID: 'console', id: 'console-model', variant: 'console-variant' },
      request: { body: { consoleFlag: true } },
      customConsoleField: { nested: true },
    }
    const brontesAgent: MockAgent = {
      id: 'brontes',
      mode: 'subagent',
      description: 'Console brontes description.',
      system: consoleSystemParts,
      model: { providerID: 'console', id: 'brontes-console-model' },
      request: { body: { keep: true } },
      customConsoleField: 'keep-brontes',
    }
    const athenaAgent: MockAgent = {
      id: 'athena',
      mode: 'subagent',
      system: 'Console athena prompt.',
      customConsoleField: 'keep-athena',
    }
    const mock = createMockDraft([consoleAgent, brontesAgent, athenaAgent], {
      explicitDefault: 'console-reviewer',
      metadata: { defaultAgent: 'console-reviewer' },
      extraFields: {
        model: { providerID: 'console', id: 'workspace-default' },
        compaction: { auto: true, keep: { tokens: 4000 } },
        tool_output: { max_lines: 120, max_bytes: 8192 },
        media: { image: { auto_resize: true } },
        warming: { prompt: 'keep alive', interval: 'auto' },
      },
    })
    const draftFieldsBefore = {
      model: mock.draft.model,
      compaction: mock.draft.compaction,
      tool_output: mock.draft.tool_output,
      media: mock.draft.media,
      warming: mock.draft.warming,
    }

    await plugin.setup(makeContext(mock.draft) as never)

    // 1. Pantheon mutates only its own roster agent IDs. Unknown Console agents
    // are never updated, removed, or otherwise touched.
    assert.deepEqual(
      [...new Set(mock.updatedIds)].filter((id) => !ROSTER_ID_SET.has(id) && id !== 'hermes'),
      [],
      'draft.update must only be called for Pantheon roster agent IDs',
    )
    assert.deepEqual(
      mock.removedIds.filter((id) => id === 'console-reviewer'),
      [],
      'unknown Console agents must never be removed',
    )
    assert.deepEqual(consoleAgent, {
      id: 'console-reviewer',
      name: 'Console Reviewer',
      description: 'Workspace-defined agent from Console.',
      mode: 'primary',
      system: 'Console reviewer system prompt.',
      model: { providerID: 'console', id: 'console-model', variant: 'console-variant' },
      request: { body: { consoleFlag: true } },
      customConsoleField: { nested: true },
    })
    assert.equal(
      mock.updatedIds.includes('console-reviewer'),
      false,
      'Console-defined agent was passed to draft.update',
    )

    // 2. Explicit host/Console default is preserved: draft.default('zeus') is
    // not called (and the non-Zeus default remains in force).
    assert.equal(
      mock.defaultCalls.includes('zeus'),
      false,
      'draft.default("zeus") must not clobber an explicit non-Zeus host/Console default',
    )
    assert.equal(mock.getCurrentDefault(), 'console-reviewer')

    // 3. Console-supplied draft fields are untouched.
    assert.deepEqual(
      {
        model: mock.draft.model,
        compaction: mock.draft.compaction,
        tool_output: mock.draft.tool_output,
        media: mock.draft.media,
        warming: mock.draft.warming,
      },
      draftFieldsBefore,
      'Console workspace config fields on the host draft must be preserved',
    )

    // 4. Object `system` Parts are preserved verbatim; string systems are only
    // appended to (rope-safe, original text intact), never replaced.
    assert.deepEqual(
      brontesAgent.system,
      consoleSystemParts,
      'object/SystemPart system must be preserved without overwriting',
    )
    assert.equal(typeof athenaAgent.system, 'string')
    assert.match(athenaAgent.system, /^Console athena prompt\./)
    assert.match(athenaAgent.system, /Pantheon routing policy/)
    assert.match(athenaAgent.system, new RegExp(POLICY_MARKER))
    assert.equal(athenaAgent.customConsoleField, 'keep-athena')

    // 5. Active-preset model overrides hit only roster IDs. The override for
    // brontes applies; the override declared for a non-roster Console agent is
    // ignored and its Console model remains intact.
    assert.deepEqual(brontesAgent.model, {
      providerID: 'deepseek',
      id: 'deepseek-v4-pro',
      variant: 'high',
    })
    assert.deepEqual(brontesAgent.request, { body: { keep: true } })
    assert.equal(brontesAgent.customConsoleField, 'keep-brontes')
    assert.deepEqual(consoleAgent.model, {
      providerID: 'console',
      id: 'console-model',
      variant: 'console-variant',
    })
  })
})

test('draft.default("zeus") applies when an explicit host introspection reports no default configured', async () => {
  await withIsolatedWorkspace(async () => {
    const mock = createMockDraft([{ id: 'brontes', system: 'existing' }], {
      exposeGetDefault: true,
    })
    await plugin.setup(makeContext(mock.draft) as never)
    assert.deepEqual(mock.defaultCalls, ['zeus'])
    assert.equal(mock.getCurrentDefault(), 'zeus')
  })
})

test('draft.default("zeus") applies on a fresh install marker only when no explicit default exists', async () => {
  await withIsolatedWorkspace(async () => {
    const mock = createMockDraft([{ id: 'brontes', system: 'existing' }], {
      metadata: { freshInstall: true },
    })
    await plugin.setup(makeContext(mock.draft) as never)
    assert.deepEqual(mock.defaultCalls, ['zeus'])
  })
})

test('draft.default("zeus") preserves an explicit default exposed via the optional getter', async () => {
  await withIsolatedWorkspace(async () => {
    const mock = createMockDraft([{ id: 'brontes', system: 'existing' }], {
      explicitDefault: 'console-reviewer',
      exposeGetDefault: true,
    })
    await plugin.setup(makeContext(mock.draft) as never)
    assert.deepEqual(mock.defaultCalls, [])
    assert.equal(mock.getCurrentDefault(), 'console-reviewer')
  })
})

test('draft.default("zeus") is skipped conservatively when the host exposes no default introspection and no fresh-install marker', async () => {
  await withIsolatedWorkspace(async () => {
    const mock = createMockDraft([{ id: 'brontes', system: 'existing' }])
    await plugin.setup(makeContext(mock.draft) as never)
    assert.deepEqual(
      mock.defaultCalls,
      [],
      'without a positive signal that no explicit default exists, Pantheon must not clobber the host default',
    )
  })
})

test('active-preset model overrides are filtered against the canonical roster (isolates rosterOverrides)', async () => {
  await withIsolatedWorkspace(async (root) => {
    writeActivePreset(root, {
      brontes: { model: 'anthropic/claude-sonnet-4-6' },
    })
    const hostModel = { providerID: 'host', id: 'host-model' }
    const brontesAgent: MockAgent = {
      id: 'brontes',
      system: 'Host brontes prompt.',
      model: hostModel,
    }
    const mock = createMockDraft([brontesAgent], { explicitDefault: 'brontes' })
    // The canonical roster does NOT include brontes, while the model-override
    // reader (KNOWN_AGENTS) accepts it. Without the rosterOverrides filter,
    // applyModelOverrides would rewrite brontes' model from the preset.
    setCanonicalRosterForTests({
      zeus: { name: 'Zeus', description: 'Lead', mode: 'primary' },
    })
    try {
      await plugin.setup(makeContext(mock.draft) as never)
    } finally {
      setCanonicalRosterForTests(null)
    }
    assert.deepEqual(
      brontesAgent.model,
      hostModel,
      'override for an ID absent from the canonical roster must not be applied',
    )
    assert.equal(brontesAgent.system, 'Host brontes prompt.')
    assert.equal(mock.updatedIds.includes('brontes'), false)
    assert.ok(mock.updatedIds.includes('zeus'), 'roster zeus is still provisioned')
    assert.deepEqual(mock.defaultCalls, [])
  })
})

test('repeated agent transform is idempotent and does not duplicate the POLICY block', async () => {
  await withIsolatedWorkspace(async () => {
    const brontesAgent: MockAgent = { id: 'brontes', system: 'Existing host prompt.' }
    const mock = createMockDraft([brontesAgent], { explicitDefault: 'brontes' })
    let transformCallback: ((draft: MockDraft) => void) | undefined
    const registration = { dispose: async () => {} }
    const context = {
      ...makeContext(mock.draft),
      agent: {
        transform: async (callback: (draft: MockDraft) => void) => {
          transformCallback = callback
          callback(mock.draft)
          return registration
        },
      },
    }
    await plugin.setup(context as never)
    assert.ok(transformCallback, 'agent transform callback must be registered')
    transformCallback(mock.draft)
    transformCallback(mock.draft)
    const system = String(brontesAgent.system)
    const occurrences = system.split(POLICY_MARKER).length - 1
    assert.equal(occurrences, 1, 'repeated transforms must not duplicate the Pantheon POLICY block')
    assert.match(system, /^Existing host prompt\./)
  })
})

test('a throwing optional default getter preserves the host default and does not abort the transform', async () => {
  await withIsolatedWorkspace(async () => {
    const brontesAgent: MockAgent = { id: 'brontes', system: 'Existing' }
    const mock = createMockDraft([brontesAgent], {
      explicitDefault: 'console-reviewer',
      extraFields: {
        getDefault: () => {
          throw new Error('host default probe failed')
        },
      },
    })
    await plugin.setup(makeContext(mock.draft) as never)
    assert.deepEqual(mock.defaultCalls, [])
    assert.equal(mock.getCurrentDefault(), 'console-reviewer')
    assert.match(String(brontesAgent.system), new RegExp(POLICY_MARKER))
  })
})

test('V1 legacy cleanup still removes LEGACY_AGENT_IDS while preserving unknown Console agents', async () => {
  await withIsolatedWorkspace(async () => {
    const legacyAgent: MockAgent = { id: 'artemis', system: 'legacy prompt' }
    const consoleAgent: MockAgent = { id: 'console-reviewer', system: 'console prompt' }
    const mock = createMockDraft([legacyAgent, consoleAgent], {
      explicitDefault: 'console-reviewer',
    })
    await plugin.setup(makeContext(mock.draft) as never)
    assert.deepEqual(mock.removedIds, ['artemis'])
    assert.equal(
      mock.agents.some((agent) => agent.id === 'console-reviewer'),
      true,
      'unknown Console agents must not be removed by V1 cleanup',
    )
    assert.equal(mock.updatedIds.includes('console-reviewer'), false)
  })
})

test('agent transform provisions missing Pantheon roster agents and leaves Console agents untouched', async () => {
  await withIsolatedWorkspace(async () => {
    const consoleAgent: MockAgent = {
      id: 'console-reviewer',
      system: 'Console prompt.',
      mode: 'primary',
    }
    const mock = createMockDraft([consoleAgent], { explicitDefault: 'console-reviewer' })
    await plugin.setup(makeContext(mock.draft) as never)
    for (const id of ROSTER_IDS) {
      assert.ok(mock.updatedIds.includes(id), `missing roster agent ${id} must be provisioned`)
      const provisioned = mock.agents.find((agent) => agent.id === id)
      assert.ok(provisioned, `provisioned roster agent ${id} must exist on the draft`)
      assert.match(String(provisioned.system), new RegExp(POLICY_MARKER))
    }
    const zeus = mock.agents.find((agent) => agent.id === 'zeus')
    assert.equal(zeus?.mode, 'primary')
    assert.equal(mock.updatedIds.includes('console-reviewer'), false)
    assert.equal(consoleAgent.system, 'Console prompt.')
  })
})

test('draft.default("zeus") is not called when the canonical roster lacks zeus', async () => {
  await withIsolatedWorkspace(async () => {
    setCanonicalRosterForTests({
      brontes: { name: 'Brontes', description: 'Backend', mode: 'subagent' },
    })
    try {
      const mock = createMockDraft([{ id: 'brontes', system: 'existing' }], {
        exposeGetDefault: true,
      })
      await plugin.setup(makeContext(mock.draft) as never)
      assert.deepEqual(mock.defaultCalls, [], 'default must not point at a non-roster zeus agent')
      assert.equal(mock.getCurrentDefault(), undefined)
    } finally {
      setCanonicalRosterForTests(null)
    }
  })
})

test('an empty or corrupt canonical roster marks an agent-transform degradation and does not set the default', async () => {
  await withIsolatedWorkspace(async () => {
    setCanonicalRosterForTests({})
    try {
      const mock = createMockDraft([{ id: 'brontes', system: 'existing' }], {
        exposeGetDefault: true,
      })
      await plugin.setup(makeContext(mock.draft) as never)
      assert.deepEqual(mock.defaultCalls, [])
      assert.equal(
        getUnsupportedFeatures().includes('agent-transform-roster'),
        true,
        'empty/corrupt roster must be observable as a degradation marker',
      )
    } finally {
      setCanonicalRosterForTests(null)
    }
  })
})

test('hermes is provisioned as a hidden alias of brontes', async () => {
  await withIsolatedWorkspace(async (root) => {
    writeActivePreset(root, { hermes: { model: 'deepseek/deepseek-v4-pro', variant: 'high' } })
    const mock = createMockDraft([])
    await plugin.setup(makeContext(mock.draft) as never)
    const brontes = mock.agents.find((agent) => agent.id === 'brontes')
    const hermes = mock.agents.find((agent) => agent.id === 'hermes')
    assert.equal(hermes?.hidden, true)
    assert.equal(brontes?.hidden, undefined)
    assert.equal(hermes?.system, brontes?.system)
    assert.equal(brontes?.model?.id, 'deepseek-v4-pro')
    assert.deepEqual(hermes?.model, brontes?.model)
  })
})

test('an agent the user already defines as hermes is not replaced or hidden', async () => {
  await withIsolatedWorkspace(async () => {
    const mock = createMockDraft([{ id: 'hermes', mode: 'primary', system: 'Mine.' }])
    await plugin.setup(makeContext(mock.draft) as never)
    const hermes = mock.agents.find((agent) => agent.id === 'hermes')
    assert.match(String(hermes?.system), /^Mine\./)
    assert.equal(hermes?.mode, 'primary')
    assert.equal(hermes?.hidden, undefined)
  })
})
