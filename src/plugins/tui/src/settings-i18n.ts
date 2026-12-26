/**
 * settings-i18n.ts — Bilingual (PT-BR / EN) internationalization for TUI settings.
 *
 * Provides localized titles, labels, and explanations for:
 * - Decision Router & decision model selection
 * - Autonomy & Budgets
 *
 * Automatically detects environment locale (LANG / LC_ALL) while allowing
 * manual override in TUI preferences.
 */

export type SettingsLanguage = 'auto' | 'pt-BR' | 'en'

export const SETTINGS_LANGUAGES_CYCLE: readonly string[] = Object.freeze(['auto', 'pt-BR', 'en'])
export const SUPPORTED_LANGUAGES = SETTINGS_LANGUAGES_CYCLE

/**
 * Resolve effective language: 'pt-BR' or 'en'.
 * Defaults to 'pt-BR' if system locale contains 'pt', if Intl locale is pt,
 * or if system timezone is Brazilian/Portuguese; otherwise 'en'.
 */
export function resolveLanguage(
  preference: string = 'auto',
  env: Record<string, string | undefined> | undefined = typeof process !== 'undefined'
    ? process.env
    : undefined,
): 'pt-BR' | 'en' {
  if (preference === 'pt-BR') return 'pt-BR'
  if (preference === 'en') return 'en'

  // 1. Auto-detection based on environment locale variables
  if (env) {
    const lang = (env.LC_ALL ?? env.LC_MESSAGES ?? env.LANG ?? env.LANGUAGE ?? '').toLowerCase()
    if (lang.startsWith('pt')) return 'pt-BR'
  }

  // 2. Auto-detection based on browser/Electron navigator.language
  try {
    const navLang = (
      typeof navigator !== 'undefined' && typeof navigator.language === 'string'
        ? navigator.language
        : ''
    ).toLowerCase()
    if (navLang.startsWith('pt')) return 'pt-BR'
  } catch {}

  // 3. Auto-detection based on Intl locale
  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase()
    if (intlLocale.startsWith('pt')) return 'pt-BR'
  } catch {}

  // 4. Auto-detection based on timezone (Brazil & Portugal)
  try {
    const tz = (env?.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? '').toLowerCase()
    if (
      tz.includes('sao_paulo') ||
      tz.includes('brazil') ||
      tz.includes('fortaleza') ||
      tz.includes('recife') ||
      tz.includes('manaus') ||
      tz.includes('belem') ||
      tz.includes('cuiaba') ||
      tz.includes('campo_grande') ||
      tz.includes('porto_velho') ||
      tz.includes('rio_branco') ||
      tz.includes('boa_vista') ||
      tz.includes('maceio') ||
      tz.includes('bahia') ||
      tz.includes('noronha') ||
      tz.includes('araguaina') ||
      tz.includes('santarem') ||
      tz.includes('lisbon') ||
      tz.includes('madeira') ||
      tz.includes('azores')
    ) {
      return 'pt-BR'
    }
  } catch {}

  return 'en'
}

export interface I18nStringPair {
  en: string
  pt: string
}

export const I18N = {
  autonomy: {
    groupSchedules: {
      en: 'Schedules (read-only · .pantheon/schedules.json)',
      pt: 'Agendamentos (somente leitura · .pantheon/schedules.json)',
    },
    schedulesName: {
      en: 'Schedules',
      pt: 'Agendamentos',
    },
    scheduledByHost: {
      en: 'runs in OpenCode',
      pt: 'roda no OpenCode',
    },
    notScheduled: {
      en: 'not running',
      pt: 'não está rodando',
    },
    notScheduledNote: {
      en: 'ask Zeus to sync the schedules with OpenCode',
      pt: 'peça ao Zeus para sincronizar os agendamentos com o OpenCode',
    },
    corruptValue: {
      en: 'corrupt',
      pt: 'corrompido',
    },
  },
  memoryPlaybooks: {
    memoryTitle: {
      en: 'Memory (read-only)',
      pt: 'Memória (somente leitura)',
    },
    memoryMissing: {
      en: 'No memory database yet (.pantheon/memory/memory.db missing).',
      pt: 'Nenhum banco de memória ainda (.pantheon/memory/memory.db ausente).',
    },
    memoryCorrupt: {
      en: 'Memory database corrupt — counts unknown, not empty',
      pt: 'Banco de memória corrompido — contagens desconhecidas, não vazio',
    },
    memorySearchHint: {
      en: 'Search: type in the / search above to query memory (FTS5, ≤20 hits).',
      pt: 'Buscar: digite na busca / acima para consultar a memória (FTS5, ≤20 resultados).',
    },
    memoryNoHits: {
      en: 'No memory hits for this search.',
      pt: 'Nenhuma memória encontrada para esta busca.',
    },
    playbooksTitle: {
      en: 'Playbooks (read-only)',
      pt: 'Playbooks (somente leitura)',
    },
    playbooksMissing: {
      en: 'No playbooks yet (.pantheon/playbooks/ missing).',
      pt: 'Nenhum playbook ainda (.pantheon/playbooks/ ausente).',
    },
    playbooksCorrupt: {
      en: 'Playbook file(s) corrupt — listed below, content unknown',
      pt: 'Playbook(s) corrompido(s) — listados abaixo, conteúdo desconhecido',
    },
    antiPatternSection: {
      en: 'Anti-pattern playbooks (content excluded from excerpts):',
      pt: 'Playbooks anti-pattern (conteúdo excluído dos excertos):',
    },
  },
  aboutCommands: {
    groupTitle: {
      en: 'Commands & automation',
      pt: 'Comandos & automação',
    },
    commandsName: {
      en: 'Slash commands',
      pt: 'Comandos slash',
    },
    commandsValue: {
      en: '{n} commands · {a} aliases',
      pt: '{n} comandos · {a} aliases',
    },
    workflowsName: {
      en: 'Workflows',
      pt: 'Workflows',
    },
    workflowsNoneValue: {
      en: 'no manifests discovered',
      pt: 'nenhum manifesto descoberto',
    },
    workflowsSummaryValue: {
      en: '{n} manifest(s) · {ok} structural-ok',
      pt: '{n} manifesto(s) · {ok} estrutural-ok',
    },
    workflowsStructuralNote: {
      en: 'structural check only — full server validation runs in CI (check:workflows)',
      pt: 'verificação estrutural apenas — validação completa do servidor roda no CI (check:workflows)',
    },
    workflowEntryValue: {
      en: '{stages} stages · {source}',
      pt: '{stages} estágios · {source}',
    },
    workflowSourceBuiltin: {
      en: 'builtin',
      pt: 'embutido',
    },
    workflowSourceProject: {
      en: 'project',
      pt: 'projeto',
    },
    workflowStructuralOkNote: {
      en: 'structural-ok',
      pt: 'estrutural-ok',
    },
    workflowInvalidNote: {
      en: 'invalid structure',
      pt: 'estrutura inválida',
    },
    workflowsOverflowValue: {
      en: '+{n} more not listed (cap 50)',
      pt: '+{n} mais não listados (limite 50)',
    },
    counterName: {
      en: 'Usage counter',
      pt: 'Contador de uso',
    },
    counterValue: {
      en: 'in-memory only',
      pt: 'apenas em memória',
    },
    counterNote: {
      en: 'host-session scoped — not readable from the TUI; never persisted',
      pt: 'escopo da sessão do host — não legível pela TUI; nunca persistido',
    },
  },
  cockpit: {
    auditTitle: {
      en: 'AUDIT',
      pt: 'AUDITORIA',
    },
    approvalsTitle: {
      en: 'Approvals',
      pt: 'Aprovações',
    },
    noPendingApprovals: {
      en: '  ○ no pending approvals',
      pt: '  ○ nenhuma aprovação pendente',
    },
    policyReceiptsTitle: {
      en: 'Policy & decision receipts',
      pt: 'Recibos de política e de decisão',
    },
    noPolicyDecisions: {
      en: '  ○ no policy or decision receipts recorded yet',
      pt: '  ○ nenhum recibo de política ou de decisão registrado ainda',
    },
    reviewVerdictsTitle: {
      en: 'Review verdicts',
      pt: 'Vereditos de revisão',
    },
    noReviewVerdicts: {
      en: '  ○ no review verdicts recorded yet',
      pt: '  ○ nenhum veredito de revisão registrado ainda',
    },
    summaryOnlyNoLens: {
      en: 'summary only — no lens breakdown recorded',
      pt: 'somente resumo — nenhuma análise por lente registrada',
    },
    auditReadOnlyNote: {
      en: '  (read-only — approve/reject via the chat approval flow)',
      pt: '  (somente leitura — aprove/rejeite pelo fluxo de aprovação no chat)',
    },
  },
} as const

/** Helper to get localized text */
export function t(entry: I18nStringPair, lang: 'pt-BR' | 'en'): string {
  return lang === 'pt-BR' ? entry.pt : entry.en
}
