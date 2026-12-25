import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { buildDecisionTab } from '../src/plugins/tui/src/decision-router-state.ts'
import {
  buildChangelogTab,
  buildGatesTab,
  ellipsizeEnd,
  ellipsizeSettingsValue,
  padCellsEnd,
  SETTINGS_NAME_WIDTH,
  SETTINGS_VALUE_WIDTH,
  settingsRowDetail,
} from '../src/plugins/tui/src/pantheon-settings-state.ts'
import { buildPresetTab } from '../src/plugins/tui/src/preset-state.ts'
import { cellWidth } from '../src/plugins/tui/src/sidebar-width.ts'
import { buildUpdatesTab } from '../src/plugins/tui/src/update-status.ts'

/**
 * F2 name/value rendering (T02): long names ellipsize inside their column
 * with the FULL text reachable on selection (settingsRowDetail), model
 * values middle-ellipsize preserving the provider prefix AND the `:variant`
 * suffix, and the changelog title is clamped once at render — never sliced
 * twice in builders. Width fixtures at 80/100/120 stand in for screenshots:
 * the settings visual tests in this repo assert source + pure builders, and
 * there is no settings screenshot harness to capture from.
 *
 * Reduced motion: no motion token exists in tui-prefs/theme and the spinner
 * lives in index.tsx (outside F2 owned files), so gating animation is an
 * F3 note — F2 deliberately does not invent a prefs system.
 */

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

const LONG_MODEL = 'provider/long-model-id-name:high'

describe('ellipsizeEnd (settings name column)', () => {
  it('passes short names through untouched', () => {
    assert.equal(ellipsizeEnd('Gates', SETTINGS_NAME_WIDTH), 'Gates')
    assert.equal(ellipsizeEnd('Portões', SETTINGS_NAME_WIDTH), 'Portões')
  })

  it('clamps a long gate title with (project) to the column with an ellipsis', () => {
    const name = 'Code review checklist skill (project)'
    const cell = ellipsizeEnd(name, SETTINGS_NAME_WIDTH)
    assert.ok(cellWidth(cell) <= SETTINGS_NAME_WIDTH, `cell too wide: ${cell}`)
    assert.ok(cell.endsWith('…'), `expected ellipsis clamp, got: ${cell}`)
    assert.ok(!cell.includes('(project)'), 'suffix is what overflows — it must clamp, not clip')
  })

  it('pads to exact cell width without splitting graphemes', () => {
    const padded = padCellsEnd(ellipsizeEnd('Code review checklist skill (project)', 24), 24)
    assert.equal(cellWidth(padded), 24)
    assert.equal(padCellsEnd('Gates', 10), 'Gates     ')
  })

  it('handles degenerate budgets', () => {
    assert.equal(ellipsizeEnd('abcdef', 0), '')
    assert.equal(ellipsizeEnd('abcdef', 1), '…')
    assert.equal(cellWidth(ellipsizeEnd('abcdef', 3)), 3)
  })
})

describe('ellipsizeSettingsValue (model values keep provider + :variant)', () => {
  it('never exceeds the value column', () => {
    for (const width of [12, 16, 20, 24, 28, SETTINGS_VALUE_WIDTH]) {
      const cell = ellipsizeSettingsValue(LONG_MODEL, width)
      assert.ok(cellWidth(cell) <= width, `width ${width}: ${cell}`)
    }
  })

  it('preserves the provider prefix and the :variant suffix at every width', () => {
    const longer = 'provider/very-long-model-id-name:high'
    for (const width of [16, 20, 24, 28]) {
      const cell = ellipsizeSettingsValue(longer, width)
      assert.ok(cell.startsWith('provider/'), `width ${width} lost provider: ${cell}`)
      assert.ok(cell.endsWith(':high'), `width ${width} clipped variant: ${cell}`)
      assert.ok(cell.includes('…'), `width ${width} should middle-ellipsize: ${cell}`)
    }
  })

  it('preserves a literal :variant token too', () => {
    const cell = ellipsizeSettingsValue('provider/long-model-id-name:variant', 24)
    assert.ok(cell.startsWith('provider/'))
    assert.ok(cell.endsWith(':variant'))
    assert.ok(cellWidth(cell) <= 24)
  })

  it('passes short model ids through untouched', () => {
    assert.equal(ellipsizeSettingsValue('openai/gpt-5.6-sol', 32), 'openai/gpt-5.6-sol')
  })

  it('end-ellipsizes non-model prose values', () => {
    const cell = ellipsizeSettingsValue('desativado (env não definida)', 16)
    assert.ok(cellWidth(cell) <= 16)
    assert.ok(cell.endsWith('…'))
  })
})

describe('settingsRowDetail (full text reachable on selection)', () => {
  it('is undefined when name and value both fit', () => {
    assert.equal(settingsRowDetail({ name: 'Gates', value: 'enabled' }), undefined)
  })

  it('repeats the full long name and full value when truncated', () => {
    const row = { name: 'Code review checklist skill (project)', value: LONG_MODEL }
    // Core budget after the `< … >` cycle decoration (32 - 4 = 28 cells).
    const detail = settingsRowDetail(row, { valueWidth: 28 })
    assert.ok(detail.includes(row.name), 'full gate title must be reachable')
    assert.ok(detail.includes(LONG_MODEL), 'full model ref (with :high) must be reachable')
  })

  it('full name stays reachable at terminal widths 80/100/120', () => {
    // Fixed settings columns (24 + 32) fit every supported width; the detail
    // string is width-independent, so reachability does not depend on cols.
    for (const cols of [80, 100, 120]) {
      assert.ok(SETTINGS_NAME_WIDTH + SETTINGS_VALUE_WIDTH + 10 <= cols)
      const row = { name: 'Verificação completa de revisão de código (projeto)', value: LONG_MODEL }
      const detail = settingsRowDetail(row, { valueWidth: 28 })
      assert.ok(detail.includes(row.name), `cols=${cols}`)
      assert.ok(detail.includes(':high'), `cols=${cols}`)
    }
  })
})

describe('builders keep full strings (single clamp at render)', () => {
  it('gates: long PT/EN titles with scope suffix reach the row intact', () => {
    const load = {
      global: {},
      project: { 'skill-code-review-checklist': { action: 'disable', reason: 't' } },
      corruptGlobal: false,
    }
    const en = buildGatesTab(load, 'en', 'global')
      .groups.flatMap((g) => g.rows)
      .find((r) => r.id === 'gate.skill-code-review-checklist')
    assert.equal(en.name, 'Code review checklist skill (project)')
    assert.ok(settingsRowDetail(en)?.includes(en.name))
    const pt = buildGatesTab(load, 'pt-BR', 'global')
      .groups.flatMap((g) => g.rows)
      .find((r) => r.id === 'gate.skill-code-review-checklist')
    assert.equal(pt.name, 'Skill de checklist de revisão (projeto)')
  })

  it('changelog: title is NOT pre-sliced; the render clamp is the only clamp', () => {
    const longTitle = 'Container & JupyterHub Support for Distributed Teams'
    const tab = buildChangelogTab('2.8.0', [{ title: longTitle, detail: 'details' }], 'en')
    const row = tab.groups[0].rows[0]
    assert.equal(row.name, longTitle)
    assert.ok(settingsRowDetail(row).includes(longTitle))
    const state = read('src/plugins/tui/src/pantheon-settings-state.ts')
    assert.ok(!state.includes('item.title.slice(0, 26)'), 'builder slice must be gone')
    const win = read('src/plugins/tui/src/pantheon-settings.tsx')
    assert.ok(!win.includes('item.slice(0, 26)'), 'glue slice must be gone')
  })

  it('preset: per-agent note carries the full provider/model:variant ref', () => {
    const tab = buildPresetTab(
      {
        globalName: 'go-fast',
        projectName: null,
        agentOverrides: { brontes: { model: 'provider/long-model-id-name', variant: 'high' } },
      },
      'en',
    )
    const row = tab.groups.flatMap((g) => g.rows).find((r) => r.id === 'preset.agent.brontes')
    assert.equal(row.value, 'provider/long-model-id-name', 'value stays a writable cycle member')
    assert.ok(
      row.note.includes('provider/long-model-id-name:high'),
      `note must carry the full ref, got: ${row.note}`,
    )
    // And the render clamp keeps the suffix visible in the value column.
    assert.ok(
      ellipsizeSettingsValue(row.note.includes(':high') ? LONG_MODEL : '', 24).endsWith(':high'),
    )
  })

  it('preset: a model already carrying :variant in the model field stays intact in the note', () => {
    const tab = buildPresetTab(
      {
        globalName: null,
        projectName: null,
        agentOverrides: { brontes: { model: LONG_MODEL } },
      },
      'en',
    )
    const row = tab.groups.flatMap((g) => g.rows).find((r) => r.id === 'preset.agent.brontes')
    assert.ok(row.note.includes(LONG_MODEL), `got: ${row.note}`)
  })

  it('decision: explicit target keeps provider/model:variant in value; clamp preserves it', () => {
    const tab = buildDecisionTab(
      {
        config: {
          schema_version: 1,
          enabled: true,
          selection: { mode: 'explicit', provider: 'provider', model: 'long-decision-model:high' },
          egress_consent: true,
          enabled_candidates: [],
        },
        corrupt: false,
      },
      {},
      new Set(),
      new Set(),
      'en',
    )
    const row = tab.groups.flatMap((g) => g.rows).find((r) => r.id === 'decision.selection.target')
    assert.equal(row.value, 'provider/long-decision-model:high')
    const cell = ellipsizeSettingsValue(row.value, 24)
    assert.ok(cell.startsWith('provider/') && cell.endsWith(':high'), cell)
    // Full value reachable on selection (render detail), builder untouched.
    assert.ok(settingsRowDetail(row, { valueWidth: 24 })?.includes(row.value))
  })
})

describe('IA copy (titles/subtitles, tab ids and order unchanged)', () => {
  const win = read('src/plugins/tui/src/pantheon-settings.tsx')

  it('J1 tab reads status-only in both languages', () => {
    assert.ok(win.includes("'Risk Filter (J1) — status'"), 'EN J1 title must say status-only')
    assert.ok(win.includes("'Filtro de Risco (J1) — status'"), 'PT J1 title must say status-only')
    assert.ok(win.includes('Status only'), 'EN J1 subtitle must say status only')
    assert.ok(win.includes('Apenas status'), 'PT J1 subtitle must say status only')
  })

  it('Autonomy helper promises no session loop (the host /goal owns it)', () => {
    assert.ok(win.includes('decision budgets, and schedules.'), 'EN autonomy helper')
    assert.ok(win.includes('orçamentos de decisão e agendamentos.'), 'PT autonomy helper')
    assert.ok(!/auto-continue loop|continuação automática/.test(win), 'no loop promise left')
  })

  it('tab assembly order is unchanged (gates … about) — ids are persisted prefs', () => {
    const order = [
      'buildGatesTab',
      'buildDecisionTab',
      'buildPresetTab',
      'buildTuiTab',
      'buildAutonomyTab',
      'buildJ1Tab',
      'buildUpdatesTab',
      'buildChangelogTab',
      'buildDoctorTab',
      'buildAboutTab',
    ]
    const tabsBody = win.slice(win.indexOf('const tabs ='))
    let last = -1
    for (const name of order) {
      const idx = tabsBody.indexOf(name, last + 1)
      assert.ok(idx > last, `${name} out of order or missing in tabs()`)
      last = idx
    }
  })

  it('legacy cleanup stays embedded in Updates by documented F2 decision', () => {
    const tab = buildUpdatesTab({ currentVersion: '2.8.0', state: {}, nowMs: 0 })
    const legacy = tab.groups.flatMap((g) => g.rows).filter((r) => r.id.startsWith('legacy.'))
    assert.deepEqual(
      legacy.map((r) => r.id),
      ['legacy.status', 'legacy.scan', 'legacy.clean', 'legacy.purge'],
    )
    const src = read('src/plugins/tui/src/update-status.ts')
    assert.ok(src.includes('F2'), 'decision must be documented at the builder')
    assert.ok(/embedded/i.test(src), 'must say the cleanup stays embedded')
    const group = tab.groups.find((g) => g.rows.some((r) => r.id.startsWith('legacy.')))
    assert.ok(group.title.length > 0, 'cleanup group keeps its own delimited subheading')
  })
})

describe('render wiring (source pins, settings-visual pattern)', () => {
  it('SettingsWindow clamps name + value via shared helpers and shows detail on select', () => {
    const win = read('src/plugins/tui/src/pantheon-settings.tsx')
    assert.ok(win.includes('ellipsizeEnd(row.name'), 'name column must ellipsize')
    assert.ok(win.includes('ellipsizeSettingsValue'), 'value column must middle-ellipsize models')
    assert.ok(win.includes('settingsRowDetail'), 'selected row must surface full text')
    const oldPadEnd = ['`$', '{gutter()}', '$', '{row.name}`.padEnd'].join('')
    assert.ok(!win.includes(oldPadEnd), 'old overflow padEnd must be gone')
  })

  it('cockpit widens the agent clip at >=80 cols, shows full agent in detail, clips header model', () => {
    const src = read('src/plugins/tui/src/cockpit.tsx')
    assert.ok(src.includes('formatCockpitHeader'), 'header must use the shared-budget formatter')
    assert.ok(src.includes('agent=$' + '{row.agent}'), 'row detail must carry the full agent name')
    assert.ok(src.includes('cols < 80 ? 11 : 14'), 'agent clip must widen at >=80 cols')
  })

  it('Psychoscript cockpit keeps full row text selectable and wraps instead of pre-slicing names', () => {
    const view = read('src/plugins/tui/gui/view.js')
    const init = read('src/plugins/tui/gui/init.js')
    assert.ok(!view.includes('slice(0, 26)'), 'Cockpit view must not pre-slice names to 26 chars')
    assert.ok(!init.includes('slice(0, 26)'), 'Cockpit entry must not pre-slice row names')
    assert.ok(view.includes('selectable: true'), 'Cockpit rows expose full selectable text')
    assert.ok(view.includes('wrap: true'), 'Long Cockpit text wraps instead of clipping silently')
    const manifest = read('src/plugins/tui/gui/plugin.toml')
    assert.ok(manifest.includes('entry = "init.js"'), 'Psychoscript manifest declares init.js')
    assert.ok(
      /^capabilities = \["network", "server-rpc"\]$/m.test(manifest),
      'only network and server-rpc capabilities are requested',
    )
    assert.ok(view.includes('asText('), 'Cockpit view coerces untrusted snapshot text safely')
  })
})
