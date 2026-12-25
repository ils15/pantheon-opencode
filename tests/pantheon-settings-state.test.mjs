import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  buildAboutTab,
  buildGatesTab,
  canWriteOverrides,
  GATES_ENABLED_CYCLE,
  isBehaviorDisabled,
  mergedOverrides,
  NATIVE_TOOL_COUNT,
  NATIVE_TOOL_GROUPS,
  SETTINGS_BEHAVIORS,
  SETTINGS_TOGGLABLE_IDS,
  serializeOverrides,
  tabRows,
  toggledOverrides,
} from '../src/plugins/tui/src/pantheon-settings-state.ts'
import { resolveThemeIsLight } from '../src/plugins/tui/src/tui-prefs.ts'

describe('settings behaviors registry', () => {
  it('carries the six behaviors with unique ids', () => {
    const ids = SETTINGS_BEHAVIORS.map((b) => b.id)
    assert.equal(ids.length, 6)
    assert.equal(new Set(ids).size, 6, 'behavior ids must be unique')
    for (const id of ids) assert.match(id, /^(skill|gate)-/)
  })

  it('every behavior is togglable from the settings window', () => {
    for (const behavior of SETTINGS_BEHAVIORS) {
      assert.ok(SETTINGS_TOGGLABLE_IDS.has(behavior.id))
    }
  })
})

describe('toggle + serialize round-trip', () => {
  it('toggling a disabled behavior back removes the entry', () => {
    const disabled = toggledOverrides({}, 'gate-j1-risk-gate')
    assert.equal(isBehaviorDisabled(disabled, 'gate-j1-risk-gate'), true)
    const enabled = toggledOverrides(disabled, 'gate-j1-risk-gate')
    assert.equal(isBehaviorDisabled(enabled, 'gate-j1-risk-gate'), false)
  })

  it('serializes sorted and stable for review-friendly diffs', () => {
    const a = toggledOverrides({}, 'gate-j1-risk-gate')
    const b = toggledOverrides(a, 'skill-tdd-with-agents')
    const text = serializeOverrides(b)
    assert.match(text, /"gate-j1-risk-gate"/)
    assert.match(text, /"skill-tdd-with-agents"/)
    assert.equal(serializeOverrides(b), text, 'serialization is stable')
  })

  it('unknown ids still round-trip (registry drift does not strand user state)', () => {
    const disabled = toggledOverrides({}, 'not-in-registry')
    assert.equal(isBehaviorDisabled(disabled, 'not-in-registry'), true)
  })

  it('a replace entry survives disable and is restored on re-enable', () => {
    const authored = {
      'skill-tdd-with-agents': { action: 'replace', content: 'my custom skill' },
    }
    const disabled = toggledOverrides(authored, 'skill-tdd-with-agents')
    assert.equal(isBehaviorDisabled(disabled, 'skill-tdd-with-agents'), true)
    assert.equal(disabled['skill-tdd-with-agents'].content, 'my custom skill')
    const restored = toggledOverrides(disabled, 'skill-tdd-with-agents')
    assert.deepEqual(restored['skill-tdd-with-agents'], {
      action: 'replace',
      content: 'my custom skill',
    })
  })

  it('a settings-written disable is removed outright (no toggle noise)', () => {
    const disabled = toggledOverrides({}, 'gate-context-pruner')
    const enabled = toggledOverrides(disabled, 'gate-context-pruner')
    assert.equal('gate-context-pruner' in enabled, false)
  })
})

describe('overrides load model', () => {
  const load = (global, project, corruptGlobal = false) => ({
    global,
    project,
    corruptGlobal,
  })

  it('the project file wins per id for display (runtime precedence)', () => {
    const merged = mergedOverrides(
      load(
        { 'gate-context-pruner': { action: 'disable' } },
        { 'gate-context-pruner': { action: 'replace', content: 'x' } },
      ),
    )
    assert.equal(isBehaviorDisabled(merged, 'gate-context-pruner'), false)
  })

  it('writes are refused while the global file is corrupt', () => {
    assert.equal(canWriteOverrides(load({}, {}, true)), false)
    assert.equal(canWriteOverrides(load({}, {})), true)
  })
})

describe('gates tab', () => {
  it('marks project-owned rows as read-only (no cycle) with a winning note', () => {
    const tab = buildGatesTab(load_fixture({}, { 'gate-j1-risk-gate': { action: 'disable' } }))
    const row = tabRows(tab).find((row) => row.id === 'gate.gate-j1-risk-gate')
    assert.equal(row.name, 'J1 risk gate (project)')
    assert.equal(row.cycle, undefined)
    assert.match(row.note, /project file wins at runtime/)
    assert.equal(row.value, 'disabled')
  })

  it('global rows stay cyclable and reflect the merged state', () => {
    const tab = buildGatesTab(
      load_fixture({ 'skill-agent-coordination': { action: 'disable' } }, {}),
    )
    const row = tabRows(tab).find((row) => row.id === 'gate.skill-agent-coordination')
    assert.equal(row.value, 'disabled')
    assert.deepEqual(row.cycle, GATES_ENABLED_CYCLE)
    assert.equal(row.note, 'Fast path, when to continue without asking, and safety gates.')
  })

  it('a corrupt global file takes the cycle away (writes refused)', () => {
    const tab = buildGatesTab(load_fixture({}, {}, true))
    for (const row of tabRows(tab)) {
      assert.equal(row.cycle, undefined, `${row.id} must not stage on a corrupt file`)
    }
  })

  it('groups install skills then runtime gates, all namespaced under gate.', () => {
    const tab = buildGatesTab(load_fixture({}, {}))
    assert.equal(tab.groups.length, 2)
    assert.deepEqual(
      tab.groups.map((group) => group.title),
      ['Install skills', 'Runtime gates'],
    )
    assert.deepEqual(
      tabRows(tab).map((row) => row.id),
      SETTINGS_BEHAVIORS.map((behavior) => `gate.${behavior.id}`),
    )
  })
})

describe('about tab', () => {
  it('names the version and the 2.x-only posture', () => {
    const tab = buildAboutTab('2.0.0-beta.2')
    const rows = tabRows(tab)
    assert.equal(rows[0].value, 'v2.0.0-beta.2')
    assert.ok(rows.some((row) => row.note.includes('V1 contract is removed')))
  })

  it('exposes the native 2.2 tool inventory in EN and pt-BR', () => {
    const enTab = buildAboutTab('2.2.0', { languagePref: 'en' })
    const enRows = tabRows(enTab)
    const memEn = enRows.find((r) => r.id === 'about.tools.memory')
    const codeEn = enRows.find((r) => r.id === 'about.tools.codemap')
    const govEn = enRows.find((r) => r.id === 'about.tools.governance')
    const names = NATIVE_TOOL_GROUPS.flatMap((group) => group.tools)
    assert.equal(
      NATIVE_TOOL_COUNT,
      names.length,
      'the exported count is summed from the inventory, never a literal',
    )
    assert.equal(new Set(names).size, names.length, 'no native tool is listed twice')
    assert.ok(
      names.includes('pantheon_strategy') && names.includes('pantheon_board'),
      'the inventory lists pantheon_strategy and pantheon_board',
    )
    const enHeader = enTab.groups.find((group) => group.title.startsWith('Native Tools ('))
    assert.equal(
      enHeader?.title,
      `Native Tools (${NATIVE_TOOL_COUNT})`,
      'EN inventory header is computed from the registered inventory',
    )
    assert.ok(memEn?.value.includes('6 tools'), 'EN memory tools row present')
    assert.ok(codeEn?.value.includes('5 tools'), 'EN codemap & AST tools row present')
    assert.ok(codeEn?.note.includes('ast_search'), 'EN codemap & AST row lists ast_search')
    assert.ok(
      govEn?.note.includes('pantheon_review_verdict') && govEn?.note.includes('pantheon_worktree'),
      'EN governance row lists review verdict and worktree tool',
    )
    assert.ok(enRows.some((r) => r.id === 'about.tools.edit' && r.note.includes('hashline_edit')))

    const ptTab = buildAboutTab('2.2.0', { languagePref: 'pt-BR' })
    const ptRows = tabRows(ptTab)
    const memPt = ptRows.find((r) => r.id === 'about.tools.memory')
    assert.ok(memPt?.note.includes('memory_search'), 'pt-BR memory row lists native tools')
    assert.ok(
      ptTab.groups.some((g) => g.title === `Ferramentas Nativas (${NATIVE_TOOL_COUNT})`),
      'pt-BR inventory header carries the same computed count',
    )
    assert.equal(
      names.includes('shell'),
      false,
      'retired shell tool removed from NATIVE_TOOL_GROUPS',
    )
    assert.ok(
      names.includes('pantheon_host_automations'),
      'pantheon_host_automations listed in NATIVE_TOOL_GROUPS',
    )
  })
})

describe('SettingsWindow rendering regressions & theme helper', () => {
  it('resolveThemeIsLight honors auto/dark/light modes', () => {
    assert.equal(resolveThemeIsLight('light', false), true)
    assert.equal(resolveThemeIsLight('dark', true), false)
    assert.equal(resolveThemeIsLight('auto', true), true)
    assert.equal(resolveThemeIsLight('auto', false), false)
    assert.equal(resolveThemeIsLight(undefined, true), true)
  })

  it('pantheon-settings.tsx clears inactive tab/row backgroundColor explicitly', () => {
    const src = readFileSync(
      new URL('../src/plugins/tui/src/pantheon-settings.tsx', import.meta.url),
      'utf8',
    )
    assert.doesNotMatch(
      src,
      /\{\.\.\.\(isActive\(\)\s*\?\s*\{\s*backgroundColor:/,
      'tab pill must not use conditional spread for backgroundColor',
    )
    assert.doesNotMatch(
      src,
      /\{\.\.\.\(isSelected\(\)\s*\?\s*\{\s*backgroundColor:/,
      'row highlight must not use conditional spread for backgroundColor',
    )
    assert.match(src, /backgroundColor=\{isActive\(\)\s*\?\s*selectedBg\(\)\s*:\s*'transparent'\}/)
    assert.match(
      src,
      /backgroundColor=\{isSelected\(\)\s*\?\s*selectedBg\(\)\s*:\s*'transparent'\}/,
    )
    assert.match(src, /useTerminalDimensions/)
    assert.match(src, /scrollChildIntoView/)
    assert.match(src, /bind:\s*'0'/)
  })
})

function load_fixture(global, project, corruptGlobal = false) {
  return { global, project, corruptGlobal }
}
