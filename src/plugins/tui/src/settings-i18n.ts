/**
 * settings-i18n.ts — Bilingual (PT-BR / EN) internationalization for TUI settings.
 *
 * Provides localized titles, labels, and explanations for:
 * - Decision Router & Jev model selection
 * - Autonomy & Budgets
 * - Safety & J1 Risk Gate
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
  tabs: {
    decision: { en: 'Decision (Jev)', pt: 'Decisão (Jev)' },
    autonomy: { en: 'Autonomy', pt: 'Autonomia' },
    safety: { en: 'Risk Filter (J1) — status', pt: 'Filtro de Risco (J1) — status' },
    tui: { en: 'TUI', pt: 'TUI' },
  },
  decision: {
    groupRouter: {
      en: 'Decision Router (Jev Assistant)',
      pt: 'Assistente de Decisão (Jev)',
    },
    groupCredentials: {
      en: 'Credentials (status only — values never enter the window)',
      pt: 'Credenciais (apenas status — valores protegidos)',
    },
    routerName: {
      en: 'Router (Decision Assistant)',
      pt: 'Assistente Jev',
    },
    routerNote: {
      en: 'applies live — enables intelligent route arbitration and candidate ranking',
      pt: 'aplica em tempo real — motor de arbitragem inteligente e ranking de rotas',
    },
    modelName: {
      en: 'Decision model',
      pt: 'Modelo de Decisão',
    },
    modelNote: {
      en: 'local routes on-device (free); auto/explicit pick a remote decision model',
      pt: 'local decide no seu PC (grátis); auto/explícito usa modelo nuvem (OpenRouter)',
    },
    selectionModeName: {
      en: 'Selection mode',
      pt: 'Modo de operação',
    },
    selectionModeNote: {
      en: 'local routes on-device; auto/explicit pick a remote decision model',
      pt: 'local decide no dispositivo; auto/explícito usa modelo remoto',
    },
    egressName: {
      en: 'Cloud API access (Egress)',
      pt: 'Acesso à Nuvem (Egress)',
    },
    egressNoteGranted: {
      en: 'granted = remote decision routes may call their gateway (budget-capped)',
      pt: 'permitido = rotas remotas podem consultar a API (com limite de orçamento)',
    },
    egressNoteNotGranted: {
      en: 'not granted = remote routes blocked; local heuristic decisions only',
      pt: 'não permitido = chamadas remotas bloqueadas; apenas heurística local',
    },
    candidatesName: {
      en: 'Active candidates',
      pt: 'Candidatos ativos',
    },
  },
  autonomy: {
    groupGoalLoop: {
      en: 'Goal loop (multi-turn session auto-continuation)',
      pt: 'Execução Contínua (Goal Loop)',
    },
    goalLoopName: {
      en: 'Goal loop',
      pt: 'Loop contínuo',
    },
    goalLoopNote: {
      en: 'auto-continues multi-turn tasks when session goes idle · applies after OpenCode restart',
      pt: 'continua tarefas de múltiplos passos automaticamente · requer reinício',
    },
    maxContinuationsName: {
      en: 'Max continuations',
      pt: 'Limite de turnos',
    },
    maxContinuationsNote: {
      en: '1..200 — safety ceiling to prevent runaway tasks',
      pt: '1..200 — teto de segurança contra tarefas infinitas',
    },
    cooldownName: {
      en: 'Cooldown (ms)',
      pt: 'Intervalo (ms)',
    },
    cooldownNote: {
      en: 'delay between autonomous turns (min 1000ms)',
      pt: 'tempo de espera entre turnos autônomos (mín 1000ms)',
    },
    groupBudgets: {
      en: 'Decision budgets (applies live per gated call)',
      pt: 'Orçamento Jev (teto financeiro de proteção)',
    },
    monthlyCapName: {
      en: 'Monthly cap',
      pt: 'Teto mensal (USD)',
    },
    monthlyCapNote: {
      en: 'monthly USD ceiling for gated arbitrator decisions',
      pt: 'teto mensal em dólares para decisões do assistente Jev',
    },
    perDecisionCapName: {
      en: 'Per-decision cap',
      pt: 'Teto por consulta (USD)',
    },
    perDecisionCapNote: {
      en: 'price cap — gated decisions above this are refused',
      pt: 'teto por decisão — consultas remotas que excederem são recusadas',
    },
    groupGradient: {
      en: 'Decision gradient (reference policy · J1 owns the risk axis)',
      pt: 'Níveis de Decisão & Segurança (Referência)',
    },
    soloName: {
      en: 'Decide solo',
      pt: 'Decisão direta',
    },
    soloNote: {
      en: 'reversible & low-risk edits, routine fixes (no gate)',
      pt: 'edições reversíveis e baixo risco, sem portão de bloqueio',
    },
    jevName: {
      en: 'Jev decides',
      pt: 'Decisão Jev',
    },
    jevNote: {
      en: 'typed ambiguity & candidate ranking (budget-capped)',
      pt: 'ambiguidade e ranking de skills com teto de orçamento',
    },
    humanName: {
      en: 'Human decides',
      pt: 'Aprovação humana',
    },
    humanNote: {
      en: 'high-risk & destructive operations (J1 gate)',
      pt: 'ações de alto risco e destrutivas (portão de segurança J1)',
    },
    groupGoalsPersisted: {
      en: 'Persisted Goals (read-only · on disk)',
      pt: 'Metas Persistentes (somente leitura · em disco)',
    },
    persistedGoalsName: {
      en: 'Persisted goals',
      pt: 'Metas persistentes',
    },
    runnerLiveName: {
      en: 'Runner live state',
      pt: 'Estado ao vivo do runner',
    },
    runnerLiveValue: {
      en: 'in-memory (not read)',
      pt: 'em memória (não lido)',
    },
    goalConfigNote: {
      en: 'config value (rows above) · applies after OpenCode restart',
      pt: 'valor de configuração (linhas acima) · vale após reiniciar o OpenCode',
    },
    groupSchedules: {
      en: 'Schedules (read-only · .pantheon/schedules.json)',
      pt: 'Agendamentos (somente leitura · .pantheon/schedules.json)',
    },
    schedulesName: {
      en: 'Schedules',
      pt: 'Agendamentos',
    },
    mirroredValue: {
      en: 'mirrored to host automation',
      pt: 'espelhado em automação do host',
    },
    scheduledByHost: {
      en: 'scheduled by host',
      pt: 'agendado pelo host',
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
    nextComputedByRunner: {
      en: 'next computed by runner',
      pt: 'próxima calculada pelo runner',
    },
  },
  safety: {
    groupSafety: {
      en: 'Safety & Risk Level (J1 Gate)',
      pt: 'Nível de Proteção & Portão de Risco (J1)',
    },
    modeName: {
      en: 'Protection mode',
      pt: 'Modo de proteção',
    },
    thresholdName: {
      en: 'Enforce threshold',
      pt: 'Teto para bloqueio',
    },
    thresholdNote: {
      en: 'deny at or above · 0..1 · default 0.8',
      pt: 'bloqueia em ou acima de · 0..1 · padrão 0.8',
    },
    gateName: {
      en: 'Safety gate',
      pt: 'Portão de segurança',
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
    autosuggestName: {
      en: 'Command autosuggest',
      pt: 'Sugestão de comandos',
    },
    autosuggestEnabledValue: {
      en: 'enabled',
      pt: 'ativado',
    },
    autosuggestDisabledValue: {
      en: 'disabled',
      pt: 'desativado',
    },
    autosuggestUnknownValue: {
      en: 'unknown in this process',
      pt: 'desconhecido neste processo',
    },
    autosuggestNote: {
      en: 'kill-switch env PANTHEON_COMMAND_AUTOSUGGEST (0/false/off/no disables)',
      pt: 'env de desligamento PANTHEON_COMMAND_AUTOSUGGEST (0/false/off/no desativa)',
    },
    autosuggestUnknownNote: {
      en: 'environment not readable in this process',
      pt: 'ambiente não legível neste processo',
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
    a2aName: {
      en: 'Experimental A2A',
      pt: 'A2A experimental',
    },
    a2aValue: {
      en: 'library only',
      pt: 'apenas biblioteca',
    },
    a2aNote: {
      en: 'library adapter, no serving endpoint',
      pt: 'adaptador de biblioteca, sem endpoint de serviço',
    },
    sweEvalName: {
      en: 'SWE-eval harness',
      pt: 'Harness SWE-eval',
    },
    sweEvalValue: {
      en: 'test-time only',
      pt: 'apenas em tempo de teste',
    },
    sweEvalNote: {
      en: 'results via execution receipts/baseline reports',
      pt: 'resultados via recibos de execução/relatórios de baseline',
    },
  },
  cockpit: {
    attentionQueue: {
      en: 'Attention Queue',
      pt: 'Fila de Atenção',
    },
    noAttentionItems: {
      en: '  (no pending attention items)',
      pt: '  (nenhum item pendente de atenção)',
    },
    outcomeThreads: {
      en: 'Outcome Threads (Goal -> Threads -> Workstreams)',
      pt: 'Threads por Objetivo (Goal -> Threads -> Workstreams)',
    },
    noThreads: {
      en: '  (no board threads recorded yet)',
      pt: '  (nenhuma thread registrada no board ainda)',
    },
    workersGantt: {
      en: 'Workers & Concurrency Gantt',
      pt: 'Workers & Linha do Tempo Gantt',
    },
    noSubagents: {
      en: 'No subagent delegations recorded in this session yet.',
      pt: 'Nenhum subagente registrado nesta sessão ainda.',
    },
    tokenMeter: {
      en: 'Token Meter & Context',
      pt: 'Medidor de Tokens & Contexto',
    },
    runtimeSurfaces: {
      en: 'Runtime Surfaces & Health',
      pt: 'Superfícies de Execução & Saúde',
    },
    workMap: {
      en: 'Work Map (Topology)',
      pt: 'Mapa de Trabalho (Topologia)',
    },
    stepLedgerTitle: {
      en: 'Step-Ledger & Active Tasks',
      pt: 'Step-Ledger & Tarefas Ativas',
    },
    eventStreamTitle: {
      en: 'Semantic Event Stream',
      pt: 'Fluxo de Eventos Semânticos',
    },
    generalGoal: {
      en: 'General',
      pt: 'Geral',
    },
    catDecision: {
      en: 'DECISION',
      pt: 'DECISÃO',
    },
    catFailure: {
      en: 'FAILURE',
      pt: 'FALHA',
    },
    catReview: {
      en: 'REVIEW',
      pt: 'REVISÃO',
    },
    catStuck: {
      en: 'STUCK',
      pt: 'TRAVADO',
    },
    catQuota: {
      en: 'QUOTA',
      pt: 'COTA',
    },
    interactionGraph: {
      en: '@mention Interaction Graph',
      pt: 'Grafo de Interações (@mention)',
    },
    noInteractions: {
      en: '  (no @mention edges recorded yet)',
      pt: '  (nenhuma interação @mention registrada ainda)',
    },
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
      en: 'Policy & Jev receipts',
      pt: 'Recibos de política & Jev',
    },
    noPolicyDecisions: {
      en: '  ○ no policy/Jev decision receipts recorded yet',
      pt: '  ○ nenhum recibo de decisão de política/Jev registrado ainda',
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
    designEvidenceTitle: {
      en: 'Design evidence',
      pt: 'Evidência de design',
    },
    designEvidenceEmpty: {
      en: '  ○ no recorded runs — design evidence is not persisted yet',
      pt: '  ○ nenhuma execução registrada — evidência de design ainda não é persistida',
    },
    auditReadOnlyNote: {
      en: '  (read-only — approve/reject via the chat approval flow)',
      pt: '  (somente leitura — aprove/rejeite pelo fluxo de aprovação no chat)',
    },
    counselTitle: {
      en: 'Counsel receipts',
      pt: 'Recibos de conselho',
    },
    noCounselReceipts: {
      en: '  ○ no counsel receipts recorded',
      pt: '  ○ nenhum recibo de conselho registrado',
    },
    teamworkSummary: {
      en: 'Teamwork · counsel lifecycle board messages: {n}',
      pt: 'Teamwork · mensagens do board do ciclo de vida do conselho: {n}',
    },
  },
} as const

/** Helper to get localized text */
export function t(entry: I18nStringPair, lang: 'pt-BR' | 'en'): string {
  return lang === 'pt-BR' ? entry.pt : entry.en
}
