import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
const gui = () => readFileSync(join(root, 'src/plugins/tui/src/gui.tsx'), 'utf8')

/**
 * F7 (T07): Desktop GUI read-only mirror of the P0 surfaces delivered in
 * F2–F6. Source-pin style following tui-cockpit-visual: the GUI is a
 * snapshot-fed Solid bundle, so the pins assert (a) the snapshot builder
 * consumes the shared builders/readers, (b) the render sites consume the
 * additive snapshot fields, and (c) no write path appears. Behavioral
 * asserts prove the builder outputs the GUI mirrors actually carry the
 * fields on this base.
 */

test('cockpit snapshot carries the additive deepwork/waterfall/audit fields the GUI mirrors', () => {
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

test('shared builders carry the autonomy goals/schedules groups and about command rows the GUI mirrors', () => {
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
    // Memory/playbook section builders are the GUI artifacts mirror source.
    assert.ok(buildMemorySectionLines(tmp, { isPt: false }).length > 0)
    assert.ok(buildPlaybooksSectionLines(tmp, { isPt: false }).length > 0)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('GUI snapshot builder consumes the shared cockpit/autonomy/about/memory builders (no new data paths)', () => {
  const src = gui()
  // Cockpit additive fields + Best-of-N outcome.
  assert.match(src, /cockpit\.deepwork/)
  assert.match(src, /cockpit\.audit/)
  assert.match(src, /cockpit\.flightdeck\.waterfall/)
  assert.match(src, /st\.bestOfN/)
  assert.match(src, /formatBestOfNOutcome/)
  // Autonomy goals/schedules via the shared tab builder + disk readers.
  assert.match(src, /buildAutonomyTab/)
  assert.match(src, /listPersistedGoals\(root\)/)
  assert.match(src, /listSchedules\(root\)/)
  // About commands group via buildAboutTab scoped to the snapshot workspace.
  assert.match(src, /buildAboutTab\(runningVersion/)
  assert.match(src, /workspaceDir: root/)
  assert.match(src, /aboutCommandGroups/)
  // Memory/playbooks section lines via the artifacts-state builders; the
  // search box reuses the existing runAction bridge (read-only action).
  assert.match(src, /buildMemorySectionLines\(root/)
  assert.match(src, /buildPlaybooksSectionLines\(root/)
  assert.match(src, /read-memory-search/)
  assert.match(src, /buildMemorySectionLines\(root, \{ query/)
})

test('GUI flightdeck renders deepwork, waterfall, audit and best-of-n read-only sections', () => {
  const src = gui()
  assert.match(src, /sharedSnapshot\(\)\.deepwork/)
  assert.match(src, /sharedSnapshot\(\)\.waterfall/)
  assert.match(src, /sharedSnapshot\(\)\.audit/)
  // Best-of-N outcome line in step detail when the snapshot carries it.
  assert.match(src, /best-of-n:/)
  assert.match(src, /formatBestOfNOutcome\(bon\(\)\)/)
  // Audit honesty: Jev hash check marks, summary-only verdicts, design
  // evidence empty row, counsel subsection, read-only note.
  assert.match(src, /hashValid \? '✓' : '✗'/)
  assert.match(src, /I18N\.cockpit\.auditTitle/)
  assert.match(src, /I18N\.cockpit\.summaryOnlyNoLens/)
  assert.match(src, /I18N\.cockpit\.designEvidenceEmpty/)
  assert.match(src, /I18N\.cockpit\.counselTitle/)
  assert.match(src, /I18N\.cockpit\.auditReadOnlyNote/)
  // Deepwork expansion is an accessible toggle (mirror topology pattern).
  assert.match(src, /aria-expanded/)
  assert.match(src, /expandedDeepwork/)
  // No approve/run/edit write actions are introduced by the mirror.
  assert.doesNotMatch(src, /action: '(approve|reject|run-workflow|edit-schedule)/)
})

test('GUI artifacts renders memory and playbooks read-only sections; anti-pattern content is never carried', () => {
  const src = gui()
  assert.match(src, /sharedSnapshot\(\)\.memorySectionLines/)
  assert.match(src, /sharedSnapshot\(\)\.playbookSectionLines/)
  assert.match(src, /memorySearchLines/)
  // Playbooks reach the GUI only as builder lines (excerpt excludes
  // anti-pattern rules); raw rule objects are never put on the snapshot.
  assert.doesNotMatch(src, /playbooks:.*\.rules/)
})

test('GUI settings autonomy and doctor/about render the mirrored groups; name cells carry full title', () => {
  const src = gui()
  assert.match(src, /sharedSnapshot\(\)\.autonomyReadOnlyGroups/)
  assert.match(src, /sharedSnapshot\(\)\.aboutCommandGroups/)
  // F2 name-cell rule extended to the remaining settings render sites:
  // preset value, model-spend rows and decision candidates carry title=.
  assert.match(src, /title=\{[^}]*presetProjectOverride/)
  assert.match(src, /title=\{`[^`]*providerID/)
  assert.match(src, /title=\{sharedSnapshot\(\)\s*\.decisionCandidates/)
})

test('GUI bundle rule preserved: no static node:sqlite require is introduced', () => {
  const src = gui()
  assert.doesNotMatch(src, /require\(['"]node:sqlite['"]\)/)
})
