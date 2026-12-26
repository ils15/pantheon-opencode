import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  buildDoctorTab,
  classifyDecisionConfigHealth,
  classifyInstallVersion,
  classifyOverridesHealth,
  classifySemanticMemoryConfig,
  isSupportedNodeFloor,
  MIN_SUPPORTED_NODE_VERSION,
} from '../src/plugins/tui/src/doctor-state.ts'

const POLICY_SOURCE = new URL('../scripts/node-engine-policy.mjs', import.meta.url)

const EMPTY_LOAD = { global: {}, project: {}, corruptGlobal: false }

describe('node floor (drift pin)', () => {
  it('pins the floor against the canonical policy source', () => {
    const source = readFileSync(POLICY_SOURCE, 'utf8')
    assert.ok(
      source.includes(`MIN_SUPPORTED_NODE_VERSION = '${MIN_SUPPORTED_NODE_VERSION}'`),
      'the node floor drifted from scripts/node-engine-policy.mjs',
    )
  })

  it('accepts the floor and above, rejects below and prereleases', () => {
    assert.equal(isSupportedNodeFloor('26.3.0'), true)
    assert.equal(isSupportedNodeFloor('v26.4.1'), true)
    assert.equal(isSupportedNodeFloor('27.0.0'), true)
    assert.equal(isSupportedNodeFloor('26.2.9'), false)
    assert.equal(isSupportedNodeFloor('24.10.0'), false)
    assert.equal(isSupportedNodeFloor('26.3.0-rc.1'), false, 'prerelease below the floor')
    assert.equal(isSupportedNodeFloor('junk'), false)
  })
})

describe('install version health (H2)', () => {
  it('reads pantheon_version from install-state and classifies drift', () => {
    const home = mkdtempSync(join(tmpdir(), 'pantheon-doctor-'))
    try {
      const env = { XDG_CONFIG_HOME: join(home, 'config') }
      const dir = join(home, 'config', 'opencode', '.pantheon')
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        join(dir, 'install-state.json'),
        JSON.stringify({ pantheon_version: '2.0.0-beta.1' }),
        'utf8',
      )
      const older = classifyInstallVersion('2.0.0-beta.2', env)
      assert.equal(older.status, 'older')
      assert.equal(older.installed, '2.0.0-beta.1')
      writeFileSync(
        join(dir, 'install-state.json'),
        JSON.stringify({ pantheon_version: '2.0.0-beta.3' }),
        'utf8',
      )
      assert.equal(classifyInstallVersion('2.0.0-beta.2', env).status, 'newer')
      writeFileSync(
        join(dir, 'install-state.json'),
        JSON.stringify({ pantheon_version: '2.0.0-beta.2' }),
        'utf8',
      )
      assert.equal(classifyInstallVersion('2.0.0-beta.2', env).status, 'ok')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('a missing state file is unknown, not a failure', () => {
    const home = mkdtempSync(join(tmpdir(), 'pantheon-doctor-'))
    try {
      const health = classifyInstallVersion('2.0.0-beta.2', {
        XDG_CONFIG_HOME: join(home, 'config'),
      })
      assert.equal(health.status, 'unknown')
      assert.equal(health.installed, null)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('overrides health (K)', () => {
  it('flags unknown ids against the registry without treating them as fatal', () => {
    const health = classifyOverridesHealth({
      global: { 'not-in-registry': { action: 'disable' } },
      project: {},
      corruptGlobal: false,
    })
    assert.equal(health.status, 'unknown-ids')
    assert.deepEqual(health.unknownIds, ['not-in-registry'])
  })

  it('corrupt global outranks unknown ids', () => {
    const health = classifyOverridesHealth({
      global: {},
      project: {},
      corruptGlobal: true,
    })
    assert.equal(health.status, 'corrupt')
  })

  it('clean when every id is known', () => {
    const health = classifyOverridesHealth({
      global: { 'gate-context-pruner': { action: 'disable' } },
      project: {},
      corruptGlobal: false,
    })
    assert.equal(health.status, 'clean')
  })
})

describe('decision config health', () => {
  it('absent without a file, corrupt with junk', () => {
    const home = mkdtempSync(join(tmpdir(), 'pantheon-doctor-'))
    try {
      const env = { XDG_CONFIG_HOME: join(home, 'config') }
      assert.equal(classifyDecisionConfigHealth(env).status, 'absent')
      mkdirSync(join(home, 'config', 'pantheon'), { recursive: true })
      writeFileSync(join(home, 'config', 'pantheon', 'decision-router.json'), '{oops', 'utf8')
      assert.equal(classifyDecisionConfigHealth(env).status, 'corrupt')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('doctor section rows', () => {
  it('renders the four file checks, semantic memory section, and zero-init running version', () => {
    const section = buildDoctorTab({
      runningVersion: '2.0.0-beta.2',
      nodeVersion: '26.4.0',
      load: EMPTY_LOAD,
      env: { XDG_CONFIG_HOME: '/nonexistent-doctor-fixture' },
      languagePref: 'en',
    })
    const rows = section.groups.flatMap((group) => group.rows)
    assert.deepEqual(
      rows.map((row) => row.id).filter((id) => id.startsWith('doctor.')),
      [
        'doctor.version',
        'doctor.node',
        'doctor.overrides',
        'doctor.decision',
        'doctor.memory.enabled',
        'doctor.memory.consent',
        'doctor.memory.provider',
        'doctor.memory.dims',
        'doctor.cli',
      ],
    )
    assert.ok(
      rows.some((row) => row.id === 'doctor.cli' && row.value.includes('Legacy & Drift')),
      'the CLI pointer row points to Settings -> Updates -> Legacy & Drift',
    )
    const node = rows.find((row) => row.id === 'doctor.node')
    assert.equal(node.value, '26.4.0')
    assert.match(node.note, /meets the >= 26\.3\.0 floor/)
    const version = rows.find((row) => row.id === 'doctor.version')
    assert.equal(version.value, 'v2.0.0-beta.2 — current')
    assert.match(version.note, /zero-init/)
  })

  it('localizes 100% of Doctor labels in pt-BR and never mentions retired doctor --fix', () => {
    const sectionPt = buildDoctorTab({
      runningVersion: '2.10.0',
      nodeVersion: '26.4.0',
      load: {
        global: { 'legacy-unknown-id': { action: 'disable' } },
        project: {},
        corruptGlobal: false,
      },
      env: { XDG_CONFIG_HOME: '/nonexistent-doctor-fixture' },
      languagePref: 'pt-BR',
    })
    assert.equal(sectionPt.title, 'Diagnóstico')
    const rows = sectionPt.groups.flatMap((group) => group.rows)
    assert.equal(rows.find((row) => row.id === 'doctor.version').name, 'Versão instalada')
    assert.equal(rows.find((row) => row.id === 'doctor.version').value, 'v2.10.0 — atual')
    assert.equal(rows.find((row) => row.id === 'doctor.node').name, 'Runtime Node')
    assert.equal(rows.find((row) => row.id === 'doctor.memory.enabled').name, 'Memória semântica')
    assert.match(rows.find((row) => row.id === 'doctor.cli').value, /Legado e Deriva/)

    const serialized = JSON.stringify(sectionPt)
    assert.doesNotMatch(serialized, /doctor --fix/)

    const doctorSrc = readFileSync(
      new URL('../src/plugins/tui/src/doctor-state.ts', import.meta.url),
      'utf8',
    )
    const settingsSrc = readFileSync(
      new URL('../src/plugins/tui/src/pantheon-settings.tsx', import.meta.url),
      'utf8',
    )
    assert.doesNotMatch(doctorSrc, /repair with doctor --fix|\(doctor --fix\)/)
    assert.doesNotMatch(settingsSrc, /doctor --fix/)
  })

  it('exposes Semantic Memory opt-in status without leaking secrets', () => {
    const secretEnv = {
      XDG_CONFIG_HOME: '/nonexistent-doctor-fixture',
      PANTHEON_MEMORY_EMBEDDINGS: '1',
      PANTHEON_MEMORY_EMBEDDINGS_CONSENT: '1',
      PANTHEON_MEMORY_EMBEDDINGS_PROVIDER: 'opencode-go',
      PANTHEON_MEMORY_EMBEDDINGS_MODEL: 'qwen3-embedding-8b',
      PANTHEON_MEMORY_EMBEDDINGS_DIMS: '1024',
      OPENROUTER_API_KEY: 'sk-super-secret-value',
      OPENCODE_API_KEY: 'oc-super-secret-value',
    }
    const status = classifySemanticMemoryConfig(secretEnv)
    assert.deepEqual(status, {
      enabled: true,
      consent: true,
      provider: 'opencode-go',
      model: 'qwen3-embedding-8b',
      dimensions: 1024,
    })
    const tab = buildDoctorTab({
      runningVersion: '2.10.0',
      nodeVersion: '26.4.0',
      load: EMPTY_LOAD,
      env: secretEnv,
      languagePref: 'en',
    })
    const whole = JSON.stringify(tab)
    assert.doesNotMatch(whole, /sk-super-secret-value/)
    assert.doesNotMatch(whole, /oc-super-secret-value/)
  })
})
