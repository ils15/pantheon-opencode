import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  AGENT_MODEL_IDS,
  AGENT_MODEL_OPTIONS,
  buildPresetTab,
  clearActivePreset,
  clearAgentModelOverride,
  globalActivePresetPath,
  PRESET_NAMES,
  projectActivePresetPath,
  readActivePresetMarker,
  readAgentModelOverrides,
  readConfiguredVisionModel,
  VISION_MODEL_OPTIONS,
  writeActivePreset,
  writeAgentModelOverride,
  writeConfiguredVisionModel,
} from '../src/plugins/tui/src/preset-state.ts'

describe('preset names (drift pin)', () => {
  it('mirrors routing.yml `presets:` exactly', async () => {
    const { loadPresetDefs } = await import('../src/pantheon/presets.mjs')
    const canonical = Object.keys(loadPresetDefs()).sort()
    assert.deepEqual([...PRESET_NAMES].sort(), canonical)
  })

  it('the global path resolves under <config>/opencode/.pantheon', () => {
    const path = globalActivePresetPath({ XDG_CONFIG_HOME: '/x' })
    assert.equal(path, join('/x', 'opencode', '.pantheon', 'active-preset.json'))
    assert.equal(projectActivePresetPath(), join(process.cwd(), '.pantheon', 'active-preset.json'))
  })
})

describe('marker I/O', () => {
  it('writes the version-1 marker with the tui-settings source, .bak on rewrite', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-preset-'))
    try {
      const path = join(dir, 'active-preset.json')
      writeActivePreset(path, 'go-fast', '2026-11-09T12:00:00.000Z')
      const raw = JSON.parse(readFileSync(path, 'utf8'))
      assert.deepEqual(raw, {
        version: 1,
        preset: 'go-fast',
        source: 'tui-settings',
        updated_at: '2026-11-09T12:00:00.000Z',
      })
      assert.equal(existsSync(`${path}.bak`), false, 'no backup before a rewrite exists')

      writeActivePreset(path, 'anthropic', '2026-11-09T13:00:00.000Z')
      assert.equal(JSON.parse(readFileSync(`${path}.bak`, 'utf8')).preset, 'go-fast')
      assert.equal(readActivePresetMarker(path)?.name, 'anthropic')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('clear deletes the marker with a .bak backup (the `none` contract)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-preset-'))
    try {
      const path = join(dir, 'active-preset.json')
      writeActivePreset(path, 'go-free', '2026-11-09T12:00:00.000Z')
      clearActivePreset(path)
      assert.equal(existsSync(path), false, 'the CLI contract deletes, not writes "none"')
      assert.equal(JSON.parse(readFileSync(`${path}.bak`, 'utf8')).preset, 'go-free')
      assert.equal(readActivePresetMarker(path), null)
      clearActivePreset(path) // idempotent when already gone
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses unknown preset names — a typo must not strand the runtime', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'pantheon-preset-')), 'active-preset.json')
    try {
      assert.throws(() => writeActivePreset(path, 'go-ultimate'), /unknown preset/)
      assert.equal(existsSync(path), false)
    } finally {
      rmSync(join(path, '..'), { recursive: true, force: true })
    }
  })

  it('reads tolerate a corrupt marker as no preset', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-preset-'))
    try {
      const path = join(dir, 'active-preset.json')
      writeFileSync(path, '{oops', 'utf8')
      assert.equal(readActivePresetMarker(path), null)
      writeFileSync(path, JSON.stringify({ preset: 'none' }), 'utf8')
      assert.equal(readActivePresetMarker(path), null, '"none" reads as no preset')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('preset section rows', () => {
  it('one cycler row carries none + every preset name, showing the active value', () => {
    const section = buildPresetTab({ globalName: 'go-fast', projectName: null })
    const rows = section.groups.flatMap((g) => g.rows)
    const preset = rows.find((row) => row.id === 'preset')
    assert.equal(preset.value, 'go-fast')
    assert.deepEqual(preset.cycle, ['none', ...PRESET_NAMES])
    assert.match(preset.note, /\.bak/)
    assert.equal(rows.length, 1, 'no project override — one row only')
  })

  it('shows a project override as read-only context', () => {
    const section = buildPresetTab({ globalName: 'go-fast', projectName: 'anthropic' })
    const project = section.groups.flatMap((g) => g.rows).find((row) => row.id === 'preset.project')
    assert.equal(project.cycle, undefined, 'read-only here')
    assert.equal(project.value, 'anthropic')
    assert.match(project.note, /wins over the global marker/)
  })

  it('renders a vision model cycler row when visionModel is supplied', () => {
    const section = buildPresetTab({
      globalName: 'go-fast',
      projectName: null,
      visionModel: 'google/gemini-2.5-flash',
    })
    const rows = section.groups.flatMap((g) => g.rows)
    const vision = rows.find((row) => row.id === 'preset.vision_model')
    assert.ok(vision, 'vision model row present')
    assert.equal(vision.value, 'google/gemini-2.5-flash')
    assert.deepEqual(vision.cycle, VISION_MODEL_OPTIONS)
  })
})

describe('per-agent Models parity (Settings <-> pantheon_model semantics)', () => {
  it('agent ids mirror KNOWN_AGENTS exactly (drift pin)', async () => {
    const { KNOWN_AGENTS } = await import('../src/pantheon/model-agents.ts')
    assert.deepEqual([...AGENT_MODEL_IDS], [...KNOWN_AGENTS])
  })

  it('set/read/clear round-trips overrides.agents, preserves preset, backs up .bak', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-agent-model-'))
    try {
      const path = join(dir, 'active-preset.json')
      writeActivePreset(path, 'go-fast', '2026-11-09T12:00:00.000Z')
      writeAgentModelOverride(path, 'brontes', 'opencode-go/gpt-5.6-terra', { variant: 'medium' })
      assert.deepEqual(readAgentModelOverrides(path), {
        brontes: { model: 'opencode-go/gpt-5.6-terra', variant: 'medium' },
      })
      const raw = JSON.parse(readFileSync(path, 'utf8'))
      assert.equal(raw.preset, 'go-fast', 'preset marker preserved')
      assert.equal(JSON.parse(readFileSync(`${path}.bak`, 'utf8')).preset, 'go-fast')

      assert.equal(clearAgentModelOverride(path, 'brontes'), true)
      assert.deepEqual(readAgentModelOverrides(path), {})
      assert.equal(
        clearAgentModelOverride(path, 'brontes'),
        false,
        'reset of absent override is a no-op',
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('global scope requires confirm + authorizeGlobal, mirroring pantheon_model', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-agent-model-global-'))
    try {
      const path = join(dir, 'active-preset.json')
      assert.throws(
        () => writeAgentModelOverride(path, 'zeus', 'opencode-go/gpt-5.6-sol', { scope: 'global' }),
        /confirm.*authorize|authorization/i,
      )
      assert.throws(
        () =>
          writeAgentModelOverride(path, 'zeus', 'opencode-go/gpt-5.6-sol', {
            scope: 'global',
            confirm: true,
          }),
        /confirm.*authorize|authorization/i,
      )
      assert.equal(existsSync(path), false, 'refused global write must not create the file')
      writeAgentModelOverride(path, 'zeus', 'opencode-go/gpt-5.6-sol', {
        scope: 'global',
        confirm: true,
        authorizeGlobal: true,
      })
      assert.equal(readAgentModelOverrides(path).zeus?.model, 'opencode-go/gpt-5.6-sol')
      assert.throws(
        () => clearAgentModelOverride(path, 'zeus', { scope: 'global' }),
        /authorization/i,
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses unknown agents, malformed model refs, and bad variants without writing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-agent-model-invalid-'))
    try {
      const path = join(dir, 'active-preset.json')
      assert.throws(
        () => writeAgentModelOverride(path, 'gaia', 'opencode-go/gpt-5.6-sol'),
        /agent/i,
      )
      assert.throws(() => writeAgentModelOverride(path, 'zeus', 'no-slash'), /provider\/model/i)
      assert.throws(
        () =>
          writeAgentModelOverride(path, 'zeus', 'opencode-go/gpt-5.6-sol', { variant: 'ultra' }),
        /variant|effort/i,
      )
      assert.equal(existsSync(path), false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('Preset tab renders one status row per agent when overrides are supplied', () => {
    const section = buildPresetTab({
      globalName: 'go-fast',
      projectName: null,
      agentOverrides: { brontes: { model: 'opencode-go/gpt-5.6-terra', variant: 'medium' } },
    })
    const rows = section.groups.flatMap((g) => g.rows)
    assert.equal(
      rows.filter((r) => r.id.startsWith('preset.agent.')).length,
      AGENT_MODEL_IDS.length,
    )
    const brontes = rows.find((r) => r.id === 'preset.agent.brontes')
    assert.equal(brontes.value, 'opencode-go/gpt-5.6-terra')
    assert.ok(brontes.cycle.includes('none'))
    assert.ok(brontes.cycle.includes('opencode-go/gpt-5.6-terra'), 'current model stays cyclable')
    for (const option of AGENT_MODEL_OPTIONS) assert.ok(brontes.cycle.includes(option))
    const zeus = rows.find((r) => r.id === 'preset.agent.zeus')
    assert.equal(zeus.value, 'none', 'no override = inherit (status parity)')
    assert.match(zeus.note, /inherit|override/i)
  })

  it('reads tolerate corrupt/missing files as no overrides', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-agent-model-corrupt-'))
    try {
      const path = join(dir, 'active-preset.json')
      assert.deepEqual(readAgentModelOverrides(path), {})
      writeFileSync(path, '{oops', 'utf8')
      assert.deepEqual(readAgentModelOverrides(path), {})
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('vision model configuration I/O', () => {
  it('reads auto by default and persists updates atomically', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-vision-conf-'))
    const env = { XDG_CONFIG_HOME: join(dir, 'config'), HOME: dir }
    try {
      assert.equal(readConfiguredVisionModel(dir, env), 'auto')
      writeConfiguredVisionModel('google/gemini-2.5-flash', dir, env)
      assert.equal(readConfiguredVisionModel(dir, env), 'google/gemini-2.5-flash')
      writeConfiguredVisionModel('auto', dir, env)
      assert.equal(readConfiguredVisionModel(dir, env), 'auto')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
