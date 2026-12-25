/**
 * Tests for the GUI Settings Adapter (`readGuiSettingsSnapshot` /
 * `applyGuiSettingsPatch`), Windows (`win32`) safety in
 * `decision-router-config.mjs`, and shared multi-workspace loopback routing
 * in `cockpit-http.ts`.
 *
 * Run with: npx tsx tests/pantheon/gui-settings-adapter.test.ts
 */
import { strict as assert } from 'node:assert'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { registerSharedCockpitWorkspace } from '../../src/pantheon/cockpit-http.ts'
import {
  applyGuiSettingsPatch,
  defaultRoutingPath,
  GUI_SETTINGS_SECTIONS,
  readGuiSettingsSnapshot,
} from '../../src/pantheon/gui-settings-adapter.ts'

function makeTempFixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-gui-settings-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  const workspace = join(root, 'workspace')
  mkdirSync(home, { recursive: true, mode: 0o700 })
  mkdirSync(workspace, { recursive: true })
  return { root, home, workspace }
}

function writeTestRoutingYml(workspace: string): string {
  const srcDir = join(workspace, 'src')
  mkdirSync(srcDir, { recursive: true })
  const routingPath = join(srcDir, 'routing.yml')
  writeFileSync(
    routingPath,
    [
      'active_preset: balanced',
      'presets:',
      '  balanced: {}',
      '  turbo: {}',
      'behaviors:',
      '  - id: gate-context-pruner',
      '    kind: runtime',
      '    owner: pantheon',
      '  - id: gate-install-check',
      '    kind: install',
      '    owner: installer',
      '',
    ].join('\n'),
  )
  return routingPath
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

async function assertPortBindable(port: number): Promise<void> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  await new Promise<void>((resolve) => server.close(() => resolve()))
}

function httpGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: 'GET', path, agent: false }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      })
    })
    req.on('error', reject)
    req.end()
  })
}

test('readGuiSettingsSnapshot reports secret-free SET/MISSING credentials, gates, presets, and j1', (t) => {
  const { home, workspace } = makeTempFixture(t)
  writeTestRoutingYml(workspace)
  const fakeKey = ['sk', 'or', 'v1', 'supersecretvalue12345'].join('-')

  const envMissing = { HOME: home, XDG_CONFIG_HOME: join(home, '.config') }
  const snapMissing = readGuiSettingsSnapshot({ workspaceDir: workspace, env: envMissing })
  assert.deepEqual(snapMissing.sections, [...GUI_SETTINGS_SECTIONS])
  assert.equal(snapMissing.decisionRouter.credentials.OPENROUTER_API_KEY, 'MISSING')
  assert.equal(snapMissing.decisionRouter.enabled, false)
  assert.equal(snapMissing.decisionRouter.egressConsent, false)
  assert.deepEqual(snapMissing.decisionRouter.selection, { mode: 'local' })
  assert.equal(snapMissing.presets.active, 'balanced')
  assert.deepEqual(snapMissing.presets.available, ['balanced', 'turbo'])
  assert.equal(snapMissing.j1.mode, 'off')
  assert.equal(snapMissing.j1.threshold, 0.8)
  assert.equal(snapMissing.j1.readOnly, true)
  assert.deepEqual(
    snapMissing.gates.behaviors.map((b) => ({ id: b.id, enabled: b.enabled })),
    [
      { id: 'gate-context-pruner', enabled: true },
      { id: 'gate-install-check', enabled: true },
    ],
  )

  const envSet = {
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    OPENROUTER_API_KEY: fakeKey,
    PANTHEON_J1_RISK_SCORE: 'enforce',
    PANTHEON_J1_ENFORCE_THRESHOLD: '0.65',
  }
  const snapSet = readGuiSettingsSnapshot({ workspaceDir: workspace, env: envSet })
  assert.equal(snapSet.decisionRouter.credentials.OPENROUTER_API_KEY, 'SET')
  assert.equal(snapSet.j1.mode, 'enforce')
  assert.equal(snapSet.j1.threshold, 0.65)
  assert.equal(JSON.stringify(snapSet).includes(fakeKey), false, 'snapshot must never leak secrets')
})

test('applyGuiSettingsPatch toggles allowlisted gates and enforces D9 decisionRouter consent revocation', (t) => {
  const { home, workspace } = makeTempFixture(t)
  writeTestRoutingYml(workspace)
  const env = { HOME: home, XDG_CONFIG_HOME: join(home, '.config') }

  // Invalid patches fail closed.
  for (const bad of [
    null,
    'gates',
    {},
    { unknownSection: {} },
    { gates: 'nope' },
    { gates: { 'unknown-gate': false } },
    { gates: { 'gate-context-pruner': 'off' } },
    { decisionRouter: 'nope' },
    { decisionRouter: { rogueField: true } },
  ]) {
    const res = applyGuiSettingsPatch(bad, { workspaceDir: workspace, env })
    assert.equal(res.ok, false, `expected failure for ${JSON.stringify(bad)}`)
  }

  // Disable then re-enable an allowlisted behavior gate.
  const disabled = applyGuiSettingsPatch(
    { gates: { 'gate-context-pruner': false } },
    { workspaceDir: workspace, env },
  )
  assert.equal(disabled.ok, true)
  if (disabled.ok) {
    const gate = disabled.snapshot.gates.behaviors.find((b) => b.id === 'gate-context-pruner')
    assert.equal(gate?.enabled, false)
  }
  const overridesRaw = readFileSync(join(workspace, '.pantheon', 'overrides.json'), 'utf8')
  assert.match(overridesRaw, /"gate-context-pruner"/)

  const reenabled = applyGuiSettingsPatch(
    { gates: { 'gate-context-pruner': true } },
    { workspaceDir: workspace, env },
  )
  assert.equal(reenabled.ok, true)
  if (reenabled.ok) {
    const gate = reenabled.snapshot.gates.behaviors.find((b) => b.id === 'gate-context-pruner')
    assert.equal(gate?.enabled, true)
  }

  // Decision router: explicit target + explicit consent grants consent.
  const granted = applyGuiSettingsPatch(
    {
      decisionRouter: {
        enabled: true,
        selection: { mode: 'explicit', provider: 'openrouter-jev', model: 'typesafe/jev-1.16' },
        enabled_candidates: [{ provider: 'openrouter-jev', model: 'typesafe/jev-1.16' }],
        egress_consent: true,
      },
    },
    { workspaceDir: workspace, env },
  )
  assert.equal(granted.ok, true)
  if (granted.ok) {
    assert.equal(granted.snapshot.decisionRouter.enabled, true)
    assert.equal(granted.snapshot.decisionRouter.egressConsent, true)
    assert.deepEqual(granted.snapshot.decisionRouter.selection, {
      mode: 'explicit',
      provider: 'openrouter-jev',
      model: 'typesafe/jev-1.16',
    })
  }

  // D9: changing selection without explicit egress_consent revokes consent.
  const moved = applyGuiSettingsPatch(
    {
      decisionRouter: {
        selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'jev-1.16' },
      },
    },
    { workspaceDir: workspace, env },
  )
  assert.equal(moved.ok, true)
  if (moved.ok) {
    assert.equal(moved.snapshot.decisionRouter.egressConsent, false)
    assert.deepEqual(moved.snapshot.decisionRouter.selection, {
      mode: 'explicit',
      provider: 'opencode-go-jev',
      model: 'jev-1.16',
    })
  }

  // Local selection with empty routes cannot grant egress consent.
  const illegalLocalConsent = applyGuiSettingsPatch(
    {
      decisionRouter: {
        selection: { mode: 'local' },
        routes: {},
        egress_consent: true,
      },
    },
    { workspaceDir: workspace, env },
  )
  assert.equal(illegalLocalConsent.ok, false)
})

test('defaultRoutingPath uses fileURLToPath fallback when workspace lacks src/routing.yml', (t) => {
  const { home, workspace } = makeTempFixture(t)
  // Workspace has NO src/routing.yml -> falls back to repo src/routing.yml via fileURLToPath.
  const resolved = defaultRoutingPath(workspace)
  assert.equal(existsSync(resolved), true, `fallback routing.yml should exist at ${resolved}`)
  assert.equal(resolved.endsWith('routing.yml'), true)
  assert.equal(resolved.startsWith('/C:'), false)

  const env = { HOME: home, XDG_CONFIG_HOME: join(home, '.config') }
  const snapshot = readGuiSettingsSnapshot({ workspaceDir: workspace, env })
  assert.ok(snapshot.gates.behaviors.length > 0, 'fallback catalog should load behaviors')
})

test('win32 decision-router safety skips POSIX getuid/mode checks while preserving symlink rejection and home confinement', (t) => {
  const { root, home, workspace } = makeTempFixture(t)
  writeTestRoutingYml(workspace)
  const configDir = join(home, '.config', 'pantheon')
  mkdirSync(configDir, { recursive: true, mode: 0o755 })

  // Use USERPROFILE without HOME to mirror native Windows env.
  const winEnv = { USERPROFILE: home }
  const readDefault = readGuiSettingsSnapshot({
    workspaceDir: workspace,
    env: winEnv,
    platform: 'win32',
  })
  assert.equal(readDefault.decisionRouter.enabled, false)

  // Apply patch under simulated win32 and loosen permissions to 0o644 (as Node reports on Windows).
  const written = applyGuiSettingsPatch(
    {
      decisionRouter: {
        enabled: true,
        selection: { mode: 'explicit', provider: 'opencode-go-jev', model: 'jev-1.16' },
        egress_consent: true,
      },
    },
    { workspaceDir: workspace, env: winEnv, platform: 'win32' },
  )
  assert.equal(written.ok, true)
  const configPath = join(home, '.config', 'pantheon', 'decision-router.json')
  chmodSync(configPath, 0o644)

  // Reading back on win32 succeeds even with Windows-like 0o644 mode bits.
  const loaded = readGuiSettingsSnapshot({
    workspaceDir: workspace,
    env: winEnv,
    platform: 'win32',
  })
  assert.equal(loaded.decisionRouter.enabled, true)
  assert.equal(loaded.decisionRouter.egressConsent, true)

  // Confinement: XDG_CONFIG_HOME outside the user's home must be rejected on win32.
  const outsideDir = join(root, 'outside-config')
  mkdirSync(outsideDir, { recursive: true })
  assert.throws(
    () =>
      readGuiSettingsSnapshot({
        workspaceDir: workspace,
        env: { USERPROFILE: home, XDG_CONFIG_HOME: outsideDir },
        platform: 'win32',
      }),
    /must stay within the user home directory/,
  )

  // Symlink/reparse-point rejection is preserved on win32.
  const symlinkHome = join(root, 'win-symlink-home')
  mkdirSync(symlinkHome, { recursive: true })
  const targetOutside = join(root, 'symlink-target')
  mkdirSync(targetOutside, { recursive: true })
  symlinkSync(targetOutside, join(symlinkHome, '.config'))
  const symlinkWrite = applyGuiSettingsPatch(
    { decisionRouter: { enabled: true } },
    {
      workspaceDir: workspace,
      env: { USERPROFILE: symlinkHome },
      platform: 'win32',
    },
  )
  assert.equal(symlinkWrite.ok, false)
  if (!symlinkWrite.ok) {
    assert.match(symlinkWrite.error, /symlink|non-directory/i)
  }
})

test('shared loopback cockpit routes ?directory=<workspace> across workspaces, rejects arbitrary paths, and closes on last unregister', async (t) => {
  const { root, home } = makeTempFixture(t)
  const ws1 = join(root, 'ws-one')
  const ws2 = join(root, 'ws-two')
  const unregistered = join(root, 'ws-unregistered')
  mkdirSync(join(ws1, '.pantheon', 'ledger'), { recursive: true })
  mkdirSync(join(ws2, '.pantheon', 'ledger'), { recursive: true })
  mkdirSync(unregistered, { recursive: true })
  writeTestRoutingYml(ws1)
  writeTestRoutingYml(ws2)

  // Give ws1 and ws2 distinct step ledgers and gate overrides.
  writeFileSync(
    join(ws1, '.pantheon', 'ledger', 'step-ledger.json'),
    JSON.stringify({
      version: 1,
      steps: {
        'ws1-step': {
          stepKey: 'ws1-step',
          objective: 'workspace one',
          agent: 'brontes',
          state: 'pending',
          updatedAt: new Date(1000).toISOString(),
        },
      },
    }),
  )
  writeFileSync(
    join(ws2, '.pantheon', 'ledger', 'step-ledger.json'),
    JSON.stringify({
      version: 1,
      steps: {
        'ws2-step': {
          stepKey: 'ws2-step',
          objective: 'workspace two',
          agent: 'brontes',
          state: 'done',
          updatedAt: new Date(2000).toISOString(),
        },
      },
    }),
  )
  writeFileSync(
    join(ws2, '.pantheon', 'overrides.json'),
    JSON.stringify({ 'gate-context-pruner': { action: 'disable', reason: 'ws2-test' } }),
  )

  const port = await freePort()
  const baseEnv = {
    PANTHEON_COCKPIT: '1',
    PANTHEON_COCKPIT_PORT: String(port),
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
  }
  const h1 = registerSharedCockpitWorkspace({ workspaceDir: ws1, env: baseEnv })
  const h2 = registerSharedCockpitWorkspace({ workspaceDir: ws2, env: baseEnv })
  assert.ok(h1 && h2)
  t.after(async () => {
    await h1.close()
    await h2.close()
  })
  const [info1, info2] = await Promise.all([h1.ready, h2.ready])
  assert.equal(info1.port, port)
  assert.equal(info2.port, port)

  // Default (no ?directory) serves primary workspace ws1.
  const defaultSnap = await httpGet(port, '/snapshot')
  assert.equal(defaultSnap.status, 200)
  assert.deepEqual(
    JSON.parse(defaultSnap.body).steps.map((s: { stepKey: string }) => s.stepKey),
    ['ws1-step'],
  )

  // ?directory=<ws2> serves workspace ws2 for /snapshot, /settings, and /healthz.
  const encodedWs2 = encodeURIComponent(ws2)
  const ws2Snap = await httpGet(port, `/snapshot?directory=${encodedWs2}`)
  assert.equal(ws2Snap.status, 200)
  assert.deepEqual(
    JSON.parse(ws2Snap.body).steps.map((s: { stepKey: string }) => s.stepKey),
    ['ws2-step'],
  )

  const ws1Settings = await httpGet(port, `/settings?directory=${encodeURIComponent(ws1)}`)
  assert.equal(ws1Settings.status, 200)
  assert.equal(
    JSON.parse(ws1Settings.body).gates.behaviors.find(
      (b: { id: string }) => b.id === 'gate-context-pruner',
    )?.enabled,
    true,
  )

  const ws2Settings = await httpGet(port, `/settings?directory=${encodedWs2}`)
  assert.equal(ws2Settings.status, 200)
  assert.equal(
    JSON.parse(ws2Settings.body).gates.behaviors.find(
      (b: { id: string }) => b.id === 'gate-context-pruner',
    )?.enabled,
    false,
  )

  const ws2Health = await httpGet(port, `/healthz?directory=${encodedWs2}`)
  assert.equal(ws2Health.status, 200)
  assert.equal(JSON.parse(ws2Health.body).workspaceName, 'ws-two')

  // Unregistered, empty, or relative directory paths are rejected with 403.
  for (const endpoint of ['/snapshot', '/settings', '/healthz']) {
    for (const badDir of [unregistered, '/etc', '', 'relative/path']) {
      const res = await httpGet(port, `${endpoint}?directory=${encodeURIComponent(badDir)}`)
      assert.equal(res.status, 403, `expected 403 for ${endpoint}?directory=${badDir}`)
      assert.deepEqual(JSON.parse(res.body), { error: 'workspace_not_registered' })
    }
  }

  // Closing ws1 leaves the shared server serving ws2 (which becomes the fallback primary).
  await h1.close()
  const afterClose1 = await httpGet(port, '/snapshot')
  assert.equal(afterClose1.status, 200)
  assert.deepEqual(
    JSON.parse(afterClose1.body).steps.map((s: { stepKey: string }) => s.stepKey),
    ['ws2-step'],
  )
  const ws1Rejected = await httpGet(port, `/snapshot?directory=${encodeURIComponent(ws1)}`)
  assert.equal(ws1Rejected.status, 403)

  // Closing the last workspace shuts down the shared listener cleanly.
  await h2.close()
  await assertPortBindable(port)
})

test('all 10 sections are exposed with presets, scoped gates preserving replace.content, tui prefs, autonomy SQLite caps, updates confirmation, changelog, doctor and about', (t) => {
  const { home, workspace } = makeTempFixture(t)
  writeTestRoutingYml(workspace)
  const env = {
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    PANTHEON_MEMORY_EMBEDDINGS: '1',
    PANTHEON_MEMORY_EMBEDDINGS_CONSENT: '0',
  }

  // 1. Snapshot exposes all 10 canonical sections.
  const initial = readGuiSettingsSnapshot({ workspaceDir: workspace, env })
  assert.deepEqual(initial.sections, [
    'gates',
    'decisionRouter',
    'presets',
    'tui',
    'autonomy',
    'j1',
    'updates',
    'changelog',
    'doctor',
    'about',
  ])
  assert.equal(initial.about.contractVersion, '1.22')
  assert.ok(initial.about.toolGroups.some((g) => g.name === 'pantheon_host_automations'))
  assert.equal(
    initial.about.toolGroups.some((g) => g.name === 'shell'),
    false,
    'retired shell tool must not appear in about.toolGroups',
  )
  assert.equal(initial.doctor.semanticMemory.enabled, true)
  assert.equal(initial.doctor.semanticMemory.consent, false)
  assert.equal(initial.doctor.semanticMemory.status, 'missing_consent')
  assert.equal(
    initial.doctor.checks.some((c) => c.detail.includes('--fix')),
    false,
    'doctor must not suggest retired doctor --fix',
  )

  // 2. Presets: write valid active preset atomically, reject unknown preset.
  const badPreset = applyGuiSettingsPatch(
    { presets: { active: 'nonexistent' } },
    { workspaceDir: workspace, env },
  )
  assert.equal(badPreset.ok, false)
  const goodPreset = applyGuiSettingsPatch(
    { presets: { active: 'turbo' } },
    { workspaceDir: workspace, env },
  )
  assert.equal(goodPreset.ok, true)
  if (goodPreset.ok) {
    assert.equal(goodPreset.snapshot.presets.active, 'turbo')
  }
  const activePresetDisk = JSON.parse(
    readFileSync(join(home, '.config', 'pantheon', 'active-preset.json'), 'utf8'),
  )
  assert.equal(activePresetDisk.preset, 'turbo')

  // 3. Gates: preserve replace.content entries across project & global toggles.
  mkdirSync(join(workspace, '.pantheon'), { recursive: true })
  writeFileSync(
    join(workspace, '.pantheon', 'overrides.json'),
    JSON.stringify({
      'gate-context-pruner': { action: 'replace', content: 'CUSTOM REPLACE BODY' },
    }),
  )
  // Toggling a different gate preserves custom replace content.
  const toggleOther = applyGuiSettingsPatch(
    { gates: { scope: 'project', behaviors: { 'gate-install-check': false } } },
    { workspaceDir: workspace, env },
  )
  assert.equal(toggleOther.ok, true)
  const projectAfter = JSON.parse(
    readFileSync(join(workspace, '.pantheon', 'overrides.json'), 'utf8'),
  )
  assert.equal(projectAfter['gate-context-pruner'].action, 'replace')
  assert.equal(projectAfter['gate-context-pruner'].content, 'CUSTOM REPLACE BODY')
  assert.equal(projectAfter['gate-install-check'].action, 'disable')

  // Attempting to disable a gate with a custom replace block fails closed without clobbering.
  const clobberAttempt = applyGuiSettingsPatch(
    { gates: { scope: 'project', behaviors: { 'gate-context-pruner': false } } },
    { workspaceDir: workspace, env },
  )
  assert.equal(clobberAttempt.ok, false)
  const stillIntact = JSON.parse(
    readFileSync(join(workspace, '.pantheon', 'overrides.json'), 'utf8'),
  )
  assert.equal(stillIntact['gate-context-pruner'].content, 'CUSTOM REPLACE BODY')

  // Global scope write goes to pantheon-overrides.json.
  const globalWrite = applyGuiSettingsPatch(
    { gates: { scope: 'global', behaviors: { 'gate-install-check': false } } },
    { workspaceDir: workspace, env },
  )
  assert.equal(globalWrite.ok, true)
  assert.equal(existsSync(join(home, '.config', 'opencode', 'pantheon-overrides.json')), true)

  // 4. TUI prefs: allowlist validation & persistence.
  const badTui = applyGuiSettingsPatch(
    { tui: { accent: 'neon-pink' } },
    { workspaceDir: workspace, env },
  )
  assert.equal(badTui.ok, false)
  const goodTui = applyGuiSettingsPatch(
    { tui: { layoutPreset: 'compact', language: 'pt-BR', showFooter: false } },
    { workspaceDir: workspace, env },
  )
  assert.equal(goodTui.ok, true)
  if (goodTui.ok) {
    assert.equal(goodTui.snapshot.tui.layoutPreset, 'compact')
    assert.equal(goodTui.snapshot.tui.language, 'pt-BR')
    assert.equal(goodTui.snapshot.tui.showFooter, false)
  }

  // 5. Autonomy: budget caps persist to SQLite user_caps and NEVER touch decision-router.json.
  const badAutonomy = applyGuiSettingsPatch(
    { autonomy: { monthlyCapUsd: -5 } },
    { workspaceDir: workspace, env },
  )
  assert.equal(badAutonomy.ok, false)
  const goodAutonomy = applyGuiSettingsPatch(
    { autonomy: { monthlyCapUsd: 12.5, perCallCapUsd: 0.25 } },
    { workspaceDir: workspace, env },
  )
  assert.equal(goodAutonomy.ok, true)
  if (goodAutonomy.ok) {
    assert.equal(goodAutonomy.snapshot.autonomy.monthlyCapUsd, 12.5)
    assert.equal(goodAutonomy.snapshot.autonomy.perCallCapUsd, 0.25)
    assert.equal(goodAutonomy.snapshot.autonomy.ledgerStatus, 'ok')
  }
  const drPath = join(home, '.config', 'pantheon', 'decision-router.json')
  if (existsSync(drPath)) {
    const drJson = JSON.parse(readFileSync(drPath, 'utf8'))
    assert.equal('budget' in drJson, false, 'decision-router.json must never contain budget')
  }

  // 6. Updates: scan works, clean/purge require confirm === true.
  const legacyFile = join(workspace, '.pantheon', 'tiers.json')
  writeFileSync(legacyFile, '{"legacy":true}')
  const scanRes = applyGuiSettingsPatch(
    { updates: { action: 'scan' } },
    { workspaceDir: workspace, env },
  )
  assert.equal(scanRes.ok, true)
  if (scanRes.ok) {
    assert.equal(scanRes.snapshot.updates.legacyProjectCount >= 1, true)
    assert.equal(scanRes.snapshot.updates.lastActionResult?.action, 'scan')
  }

  const unconfirmedClean = applyGuiSettingsPatch(
    { updates: { action: 'clean' } },
    { workspaceDir: workspace, env },
  )
  assert.equal(unconfirmedClean.ok, false)
  if (!unconfirmedClean.ok) assert.equal(unconfirmedClean.error, 'confirmation_required')
  assert.equal(existsSync(legacyFile), true)

  const confirmedClean = applyGuiSettingsPatch(
    { updates: { action: 'clean', confirm: true } },
    { workspaceDir: workspace, env },
  )
  assert.equal(confirmedClean.ok, true)
  if (confirmedClean.ok) {
    assert.equal(confirmedClean.snapshot.updates.lastActionResult?.action, 'clean')
    assert.equal((confirmedClean.snapshot.updates.lastActionResult?.removedCount ?? 0) >= 1, true)
  }
  assert.equal(existsSync(legacyFile), false)

  const unconfirmedPurge = applyGuiSettingsPatch(
    { updates: { action: 'purge' } },
    { workspaceDir: workspace, env },
  )
  assert.equal(unconfirmedPurge.ok, false)
  if (!unconfirmedPurge.ok) assert.equal(unconfirmedPurge.error, 'confirmation_required')
  assert.equal(existsSync(join(workspace, '.pantheon')), true)

  const confirmedPurge = applyGuiSettingsPatch(
    { updates: { action: 'purge', confirm: true } },
    { workspaceDir: workspace, env },
  )
  assert.equal(confirmedPurge.ok, true)
  assert.equal(existsSync(join(workspace, '.pantheon')), false)

  // 7. Updates channel persistence.
  const betaChannel = applyGuiSettingsPatch(
    { updates: { channel: 'beta' } },
    { workspaceDir: workspace, env },
  )
  assert.equal(betaChannel.ok, true)
  if (betaChannel.ok) assert.equal(betaChannel.snapshot.updates.channel, 'beta')
})
