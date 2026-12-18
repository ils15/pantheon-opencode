import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  buildMemorySectionLines,
  buildPlaybooksSectionLines,
} from '../src/plugins/tui/src/artifacts-state.ts'
import { buildAutonomyTab } from '../src/plugins/tui/src/autonomy-state.ts'
import { buildCockpitSnapshot } from '../src/plugins/tui/src/cockpit-state.ts'
import { listPersistedGoals } from '../src/plugins/tui/src/goal-state.ts'
import { buildAboutTab } from '../src/plugins/tui/src/pantheon-settings-state.ts'
import { listSchedules } from '../src/plugins/tui/src/schedules-state.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const guiDir = join(root, 'src', 'plugins', 'tui', 'gui')
const view = () => readFileSync(join(guiDir, 'view.js'), 'utf8')
const init = () => readFileSync(join(guiDir, 'init.js'), 'utf8')
const manifest = () => readFileSync(join(guiDir, 'plugin.toml'), 'utf8')

/**
 * C1b: the legacy Electron/SolidJS Desktop GUI (`gui.tsx`) was replaced by the
 * Psychoscript plugin folder `src/plugins/tui/gui/` exported through
 * `./gui-experimental` → `./src/plugins/tui/gui/plugin.toml`.
 *
 * The TUI snapshot builders below remain the source for the TUI Cockpit; the
 * Psychoscript window half reads the reduced `pantheon.cockpit.v1` headless
 * envelope (ledger + board + readiness) and workspace files, keeping host-only
 * surfaces behind the pending server RPC bridge (a confirmar).
 */

test('cockpit snapshot still carries the additive deepwork/waterfall/audit fields', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-gui-mirror-'))
  try {
    mkdirSync(join(tmp, '.pantheon', 'deepwork', 'broken'), { recursive: true })
    writeFileSync(join(tmp, '.pantheon', 'deepwork', 'broken', 'plan.json'), '{not json')
    const snap = buildCockpitSnapshot({ workspaceDir: tmp, children: [], isPt: false })
    assert.equal(snap.deepwork.state, 'corrupt')
    assert.ok(snap.deepwork.corruptCount > 0)
    assert.equal(snap.audit.designEvidence.state, 'empty')
    assert.equal(snap.audit.designEvidence.recordedRuns, 0)
    assert.ok(Array.isArray(snap.audit.decisionsRecent))
    assert.ok(snap.flightdeck.waterfall !== undefined)
    assert.ok(['ok', 'empty', 'corrupt'].includes(snap.flightdeck.waterfall.state))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('shared builders still carry the autonomy goals/schedules groups and about command rows', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-gui-mirror-'))
  try {
    const autonomy = buildAutonomyTab({
      goalLoop: { enabled: true, maxContinuations: 20, cooldownMs: 2000 },
      budgets: { monthlyUsd: 10, perDecisionUsd: 1 },
      goals: listPersistedGoals(tmp),
      schedules: listSchedules(tmp),
    })
    const autonomyRows = autonomy.groups.flatMap((g) => g.rows.map((r) => r.id))
    assert.ok(autonomyRows.includes('autonomy.goals.summary'))
    assert.ok(autonomyRows.includes('autonomy.schedules.summary'))

    const about = buildAboutTab('2.8.1', { workspaceDir: tmp, nodeVersion: '26.0.0' })
    const aboutRows = about.groups.flatMap((g) => g.rows.map((r) => r.id))
    for (const id of [
      'about.commands',
      'about.workflows',
      'about.autosuggest',
      'about.commands.counter',
      'about.a2a',
      'about.swe-eval',
    ]) {
      assert.ok(aboutRows.includes(id), `missing ${id}`)
    }
    assert.ok(buildMemorySectionLines(tmp, { isPt: false }).length > 0)
    assert.ok(buildPlaybooksSectionLines(tmp, { isPt: false }).length > 0)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('Psychoscript Cockpit renders the reduced pantheon.cockpit.v1 envelope read-only', () => {
  const src = view()
  assert.match(src, /safeGet\(snapshot, 'steps'\)/)
  assert.match(src, /safeGet\(snapshot, 'graph'\)/)
  assert.match(src, /safeGet\(snapshot, 'orchestration'\)/)
  assert.match(src, /safeGet\(snapshot, 'board'\)/)
  assert.match(src, /'stepsCorrupt'/)
  assert.match(src, /'bodiesRedacted'/)
  assert.match(src, /'objectiveLength'/)
  assert.match(src, /'replyToSeq'/)
  assert.match(src, /ui\.markdown/)
  // Anti-pattern rule objects and write actions never reach the Cockpit.
  assert.doesNotMatch(src, /playbooks:.*\.rules/)
  assert.doesNotMatch(src, /action:\s*'(approve|reject|run-workflow|edit-schedule)'/)
  assert.doesNotMatch(src, /node:sqlite|require\(['"]node:/)
  assert.doesNotMatch(src, /guiIsLight|guiAccents|createSignal|<svg/)
})

test('Psychoscript cockpit gates RPC writes behind explicit opt-in/probe and capability minimization', () => {
  const viewSrc = view()
  const initSrc = init()
  const manifestSrc = manifest()
  assert.match(viewSrc, /function rpcStatusText\(/)
  assert.match(viewSrc, /asBool\(bridge\.rpcReady\)/)
  assert.match(viewSrc, /RPC writes disabled by default/)
  assert.match(viewSrc, /pantheon\.bridge server registration exists via RpcDomain\.register/)
  assert.match(viewSrc, /Storage split: window preferences live in the host Store \(prefs\)/)
  assert.match(initSrc, /bridge\.postBoardMessage/)
  assert.match(initSrc, /Store\.Value\('prefs', DEFAULT_PREFS\)/)
  assert.match(initSrc, /checkRpcRegistration/)
  assert.match(initSrc, /bridge\.probeRpc\(\)/)
  assert.match(initSrc, /Workspace\.ListDirAsync/)
  assert.match(initSrc, /Workspace\.ReadFileAsync/)
  assert.match(initSrc, /require\(['"]\.\/paths['"]\)/)
  assert.match(manifestSrc, /^id = "pantheon"$/m)
  assert.match(manifestSrc, /^contract = "1\.0"$/m)
  assert.match(manifestSrc, /^capabilities = \["network"\]$/m)
  assert.doesNotMatch(manifestSrc, /^capabilities = .*server-write/m)
  assert.match(
    manifestSrc,
    /pantheon\.bridge server RPC is registered server-side via RpcDomain\.register/,
  )
  assert.match(manifestSrc, /Desktop v2\.6\.0/)
  assert.doesNotMatch(initSrc, /require\(['"]node:(fs|child_process|sqlite)['"]\)/)
  assert.doesNotMatch(initSrc, /require\(['"]electron['"]\)/)
  assert.doesNotMatch(initSrc, /@opencode\/plugin\/gui(?:['"]|\/)/)
})

test('legacy Electron gui.tsx is retired and the Psychoscript manifest is the shipped GUI entry', () => {
  assert.equal(existsSync(join(root, 'src/plugins/tui/src/gui.tsx')), false)
  const manifestSrc = manifest()
  const pkgVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
  assert.match(manifestSrc, /^entry = "init\.js"$/m)
  assert.match(manifestSrc, new RegExp(`^version = "${pkgVersion.replaceAll('.', '\\.')}"$`, 'm'))
  for (const file of ['init.js', 'bridge.js', 'view.js', 'paths.js', 'plugin.toml']) {
    assert.equal(existsSync(join(guiDir, file)), true, file)
  }
})
