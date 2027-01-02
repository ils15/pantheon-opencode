import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildAutonomyTab } from '../src/plugins/tui/src/autonomy-state.ts'
import { buildDecisionTab } from '../src/plugins/tui/src/decision-router-state.ts'
import {
  buildAboutTab,
  buildChangelogTab,
  buildGatesTab,
} from '../src/plugins/tui/src/pantheon-settings-state.ts'
import { buildPresetTab } from '../src/plugins/tui/src/preset-state.ts'
import { resolveLanguage, SUPPORTED_LANGUAGES, t } from '../src/plugins/tui/src/settings-i18n.ts'
import { buildTuiTab, DEFAULT_TUI_PREFS } from '../src/plugins/tui/src/tui-prefs.ts'

describe('TUI settings i18n resolution', () => {
  it('exposes auto, pt-BR and en supported languages', () => {
    assert.deepEqual(SUPPORTED_LANGUAGES, ['auto', 'pt-BR', 'en'])
  })

  it('respects explicit language preferences over environment', () => {
    assert.equal(resolveLanguage('pt-BR', { LANG: 'en_US.UTF-8' }), 'pt-BR')
    assert.equal(resolveLanguage('en', { LANG: 'pt_BR.UTF-8' }), 'en')
  })

  it('detects pt-BR from LANG or LC_ALL in auto mode', () => {
    assert.equal(resolveLanguage('auto', { LANG: 'pt_BR.UTF-8' }), 'pt-BR')
    assert.equal(resolveLanguage(undefined, { LC_ALL: 'pt_PT.UTF-8' }), 'pt-BR')
    assert.equal(resolveLanguage(undefined, { LANG: 'pt-BR' }), 'pt-BR')
  })

  it('falls back to en when no Portuguese locale is detected', () => {
    assert.equal(resolveLanguage('auto', { LANG: 'C.UTF-8', TZ: 'UTC' }), 'en')
    assert.equal(resolveLanguage(undefined, { TZ: 'UTC' }), 'en')
    assert.equal(resolveLanguage('unknown', { LANG: 'fr_FR.UTF-8', TZ: 'UTC' }), 'en')
  })

  it('detects pt-BR from Brazilian timezone even when LANG is C.UTF-8', () => {
    assert.equal(resolveLanguage('auto', { LANG: 'C.UTF-8', TZ: 'America/Sao_Paulo' }), 'pt-BR')
    assert.equal(resolveLanguage(undefined, { TZ: 'America/Fortaleza' }), 'pt-BR')
  })

  it('detects pt-BR from navigator.language when env has no LANG', () => {
    const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { language: 'pt-BR' },
      })
      assert.equal(resolveLanguage('auto', { LANG: 'C.UTF-8', TZ: 'UTC' }), 'pt-BR')
    } finally {
      if (prevDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevDescriptor)
      } else {
        delete globalThis.navigator
      }
    }
  })

  it('translates known entries using t helper', async () => {
    const { I18N } = await import('../src/plugins/tui/src/settings-i18n.ts')
    assert.equal(t(I18N.autonomy.notScheduled, 'pt-BR'), 'não está rodando')
    assert.equal(t(I18N.autonomy.notScheduled, 'en'), 'not running')
  })
})

describe('Bilingual settings tabs rendering', () => {
  it('renders Decision tab localized in pt-BR', () => {
    const tabPt = buildDecisionTab(
      {
        config: {
          schema_version: 1,
          enabled: false,
          selection: { mode: 'local' },
          egress_consent: false,
          enabled_candidates: [],
        },
        corrupt: false,
      },
      {},
      new Set(),
      new Set(),
      'pt-BR',
    )
    assert.equal(tabPt.title, 'Decisão')
    const rows = tabPt.groups.flatMap((g) => g.rows)
    const choice = rows.find((r) => r.id === 'decision.model')
    assert.equal(choice.name, 'Assistente')
    assert.match(choice.note, /escolha um modelo para ligar/)
  })

  it('renders Autonomy tab localized in pt-BR', () => {
    const tabPt = buildAutonomyTab({
      budgets: { monthlyUsd: 10, perDecisionUsd: 0.25 },
      languagePref: 'pt-BR',
    })
    assert.equal(tabPt.title, 'Autonomia')
    const rows = tabPt.groups.flatMap((g) => g.rows)
    const monthly = rows.find((r) => r.id === 'autonomy.budget.monthly')
    assert.equal(monthly.name, 'Por mês')
    assert.match(monthly.note, /até o mês seguinte/)
    const perDecision = rows.find((r) => r.id === 'autonomy.budget.perDecision')
    assert.equal(perDecision.name, 'Por consulta')
  })

  it('renders Gates tab localized in pt-BR', () => {
    const tabPt = buildGatesTab({ global: {}, project: {}, corruptGlobal: false }, 'pt-BR')
    assert.equal(tabPt.title, 'Gates')
    assert.equal(tabPt.groups[0].title, 'Skills instaladas')
    assert.equal(tabPt.groups[1].title, 'Portões de execução')
  })

  it('renders Preset tab localized in pt-BR', () => {
    const tabPt = buildPresetTab({ globalName: 'go-fast', projectName: null }, 'pt-BR')
    assert.equal(tabPt.title, 'Preset')
    assert.equal(tabPt.groups[0].title, 'Leitura de imagens')
    const presetRow = tabPt.groups[0].rows.find((r) => r.id === 'preset')
    assert.equal(presetRow.name, 'Perfil')
    assert.match(presetRow.note, /só o modelo que lê imagens/)
  })

  it('renders About tab localized in pt-BR with rich system metadata', () => {
    const tabPt = buildAboutTab('2.0.4', {
      nodeVersion: '26.4.0',
      platform: 'linux',
      preset: 'go-fast',
      decisionEnabled: true,
      languagePref: 'pt-BR',
    })
    assert.equal(tabPt.title, 'Sobre')
    assert.equal(tabPt.groups[0].title, 'Sistema & Plataforma')
    assert.equal(tabPt.groups[1].title, 'Governança & Roteamento')
    assert.equal(tabPt.groups[2].title, 'Projeto & Referências')

    const rows = tabPt.groups.flatMap((g) => g.rows)
    assert.equal(rows.find((r) => r.id === 'about.version').name, 'Versão')
    assert.equal(rows.find((r) => r.id === 'about.behaviors').name, 'Comportamentos')
    assert.equal(rows.find((r) => r.id === 'about.preset').value, 'go-fast')
    assert.equal(rows.find((r) => r.id === 'about.decision').value, 'ativado')
  })

  it('renders Changelog tab cleanly without duplicated titles', () => {
    const tabPt = buildChangelogTab('2.14.0', [], 'pt-BR')
    assert.equal(tabPt.title, 'Novidades')
    assert.equal(tabPt.groups[0].title, 'Novidades na versão v2.14.0')
    const itemRow = tabPt.groups[0].rows[0]
    assert.equal(itemRow.value, '', 'value column is empty to avoid title overlap')
    assert.match(itemRow.note, /único commit/)
  })

  it('keeps one language on the Changelog tab when no Portuguese summary exists', () => {
    const tab = buildChangelogTab(
      '2.0.4',
      [
        {
          title: 'Container & JupyterHub Support',
          detail: 'Auto-detect environments and relax directory trust checks.',
        },
      ],
      'pt-BR',
    )
    assert.equal(tab.title, 'Changelog')
    assert.equal(tab.groups[0].title, "What's New in v2.0.4")
    assert.equal(
      tab.groups[0].rows[0].note,
      'Auto-detect environments and relax directory trust checks.',
    )
  })

  it('renders TUI tab localized in pt-BR', () => {
    const tabPt = buildTuiTab(DEFAULT_TUI_PREFS, 'pt-BR')
    assert.equal(tabPt.title, 'TUI')
    assert.equal(tabPt.groups[0].title, 'Predefinição & Layout')
    const rows = tabPt.groups.flatMap((g) => g.rows)
    const langRow = rows.find((r) => r.id === 'tui.layout.language')
    assert.equal(langRow.name, 'Idioma / Language')
    assert.match(langRow.note, /fuso/)
  })
})
