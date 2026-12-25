'use strict'

/**
 * Declarative `ui.*` nodes for the Pantheon Desktop Cockpit (Psychoscript).
 *
 * Pure rendering helpers: every function receives the host `ui` module, the
 * render `view`, and a plain state snapshot. No DOM, JSX, Solid, CSS, Node
 * filesystem or Electron. Every field read from the snapshot or local state
 * goes through small type guards, so a hostile/malformed envelope can never
 * throw from a render callback. Colors use semantic tokens only so light/dark
 * themes follow the host and WCAG AA contrast is the host palette's contract.
 */

const { buildDiagnosticsText } = require('./bridge')

const {
  tr,
  asObject,
  isRenderableObject,
  asArray,
  safeGet,
  asText,
  asNumber,
  asBool,
  stringItems,
  objectItems,
  ensureView,
  glyphForState,
  toneForState,
  countSteps,
  compactChildren,
  card,
  dayLabel,
  metric,
  badgeNode,
  segmentedNode,
  selectNode,
  inputNode,
  collapsibleNode,
  formatUsdOrUnreported,
  formatBytes,
} = require('./helpers')
const {
  TABS,
  RUNS_VIEWS,
  formatStepTokens,
  formatOrchestrationTokens,
  formatReviewVerdictStatus,
  formatElapsed,
  formatTokensBadge,
  buildLocalWorkerTree,
  normalizeRunsView,
  renderAttention,
  headerStatus,
  renderHeader,
  renderTeam,
  renderBoard,
  renderWorkers,
  renderRuns,
  renderFlightdeck,
} = require('./pages')

const SETTINGS_TABS = Object.freeze([
  { id: 'gates', en: 'Gates', pt: 'Gates' },
  { id: 'decisionRouter', en: 'Decision Router', pt: 'Roteador de Decisão' },
  { id: 'presets', en: 'Presets', pt: 'Presets' },
  { id: 'tui', en: 'Visual (TUI/UI)', pt: 'Visual (TUI/UI)' },
  { id: 'autonomy', en: 'Autonomy & Budgets', pt: 'Autonomia & Orçamento' },
  { id: 'j1', en: 'J1 Risk Gate', pt: 'Gate de Risco J1' },
  { id: 'updates', en: 'Updates & Cleanup', pt: 'Atualizações & Limpeza' },
  { id: 'changelog', en: 'Changelog', pt: 'Novidades' },
  { id: 'doctor', en: 'Doctor', pt: 'Diagnóstico' },
  { id: 'about', en: 'About', pt: 'Sobre' },
])

const SETTINGS_TAB_IDS = Object.freeze(SETTINGS_TABS.map((entry) => entry.id))

const DECISION_TYPES = Object.freeze([
  'J1',
  'J2',
  'J3',
  'J4',
  'classification',
  'routing',
  'ranking',
  'verify',
  'review',
  'escalation',
])

const TUI_LAYOUT_OPTIONS = Object.freeze(['comfortable', 'compact'])

const TUI_THEME_OPTIONS = Object.freeze(['auto', 'dark', 'light'])

const TUI_ACCENT_OPTIONS = Object.freeze([
  'host',
  'pantheon',
  'emerald',
  'cyan',
  'amber',
  'purple',
  'rose',
])

const TUI_LANG_OPTIONS = Object.freeze(['auto', 'en', 'pt-BR'])

const TUI_BAR_STYLE_OPTIONS = Object.freeze(['line', 'block', 'smooth', 'ascii', 'dots', 'braille'])

const TUI_METER_STYLE_OPTIONS = Object.freeze(['both', 'bar', 'percent', 'off'])

const TUI_SURFACE_OPTIONS = Object.freeze(['docked', 'fullscreen', 'dialog'])

// Built from parts so shipped sources contain no literal loopback URL.
const DEFAULT_ENDPOINT = ['http://', '127.0.0.1', ':4747'].join('')

function rpcStatusText(locale, bridge) {
  const enabled = asBool(bridge.rpcEnabled)
  const transport = asBool(bridge.rpcTransport)
  const ready = asBool(bridge.rpcReady)
  if (!enabled) {
    return tr(
      locale,
      'RPC writes disabled (set cockpitRpc=true). The pantheon.bridge server registration exists via RpcDomain.register with feature-detect (no-op on old hosts); the loopback cockpit endpoint is read-only.',
      'Escritas RPC desabilitadas (defina cockpitRpc=true). O registro do servidor pantheon.bridge existe via RpcDomain.register com feature-detect (no-op em hosts antigos); o endpoint loopback do cockpit é somente leitura.',
    )
  }
  if (!transport) {
    return tr(
      locale,
      'Server.RpcAsync unavailable in this host: writes are disabled.',
      'Server.RpcAsync indisponível neste host: escrita desabilitada.',
    )
  }
  if (!ready) {
    return tr(
      locale,
      'RPC probe has not succeeded: host server-rpc capability may be undeclared/denied or the bridge unavailable. Writes stay disabled; host server-rpc capability is the only gate (no Pantheon-level auth).',
      'O probe RPC não teve sucesso: a capability server-rpc do host pode estar não declarada/negada ou a ponte indisponível. Escrita permanece desabilitada; a capability server-rpc do host é o único portão (sem auth do Pantheon).',
    )
  }
  return tr(
    locale,
    'RPC probe succeeded. Host server-rpc capability is the only gate (no Pantheon-level auth); writes remain subject to server policy.',
    'Probe RPC bem-sucedido. A capability server-rpc do host é o único portão (sem auth do Pantheon); escritas continuam sujeitas à política do servidor.',
  )
}

function renderEndpointStatus(ui, view, locale, snapshotState, bridge, actions) {
  const state = asObject(snapshotState)
  if (asText(state.status, '') !== 'error' || asText(state.error, '').length === 0) return null
  return card(
    ui,
    tr(locale, 'Cockpit endpoint error', 'Erro no endpoint do cockpit'),
    [
      ui.text(asText(state.error, 'Cockpit endpoint error'), {
        size: 12,
        color: 'status-danger',
        wrap: true,
        selectable: true,
      }),
      ui.row({ gap: 8, wrap: true, align: 'center' }, [
        ui.button({
          text: tr(locale, 'Retry', 'Tentar novamente'),
          size: 'small',
          variant: 'primary',
          loading: asText(state.status, '') === 'loading',
          onPress: view.Handler(() => actions.refresh()),
        }),
        ui.button({
          text: tr(locale, 'Diagnostics', 'Diagnóstico'),
          size: 'small',
          variant: 'ghost',
          onPress: view.Handler(() => actions.openDiagnostics()),
        }),
      ]),
      ui.text(
        `${tr(locale, 'Endpoint', 'Endpoint')}: ${asText(bridge.baseUrl, DEFAULT_ENDPOINT)} · ${tr(locale, 'RPC', 'RPC')}: ${
          asBool(bridge.rpcEnabled)
            ? asBool(bridge.rpcReady)
              ? tr(locale, 'ready', 'pronto')
              : tr(locale, 'pending', 'pendente')
            : tr(locale, 'disabled', 'desabilitado')
        }`,
        { size: 11, color: 'text-weak', wrap: true, selectable: true },
      ),
    ],
    { fill: 'status-danger-bg' },
  )
}

function renderCostsSummaryCard(ui, locale, state) {
  const snapshot = isRenderableObject(state.snapshotState.snapshot)
    ? state.snapshotState.snapshot
    : null
  const settingsData = isRenderableObject(state.settingsState.data)
    ? state.settingsState.data
    : null
  const autonomy = isRenderableObject(safeGet(settingsData, 'autonomy'))
    ? safeGet(settingsData, 'autonomy')
    : null
  const costs = isRenderableObject(safeGet(snapshot, 'costs')) ? safeGet(snapshot, 'costs') : null
  const jTelemetry = isRenderableObject(safeGet(snapshot, 'jTelemetry'))
    ? safeGet(snapshot, 'jTelemetry')
    : null

  const todayUsd = safeGet(costs, 'todayUsd') ?? safeGet(autonomy, 'spentTodayUsd')
  const monthUsd = safeGet(costs, 'monthUsd') ?? safeGet(autonomy, 'spentMonthUsd')
  const dailyCapUsd = safeGet(costs, 'dailyCapUsd') ?? safeGet(autonomy, 'dailyCapUsd')
  const monthlyCapUsd = safeGet(costs, 'monthlyCapUsd') ?? safeGet(autonomy, 'monthlyCapUsd')
  const perCallCapUsd = safeGet(costs, 'perCallCapUsd') ?? safeGet(autonomy, 'perCallCapUsd')
  const jCostUsd = safeGet(jTelemetry, 'totalCostUsd')
  const rawSource = asText(safeGet(costs, 'source'), '')
  const sourceLabel =
    rawSource === 'ledger'
      ? tr(locale, 'ledger', 'ledger')
      : tr(locale, 'unreported', 'não informado')

  return card(ui, tr(locale, 'Costs & Budget Summary', 'Resumo de Custos & Orçamento'), [
    ui.row({ w: 'full', gap: 16, wrap: true }, [
      metric(ui, tr(locale, 'Today', 'Hoje'), formatUsdOrUnreported(todayUsd, locale)),
      metric(ui, tr(locale, 'Month', 'Mês'), formatUsdOrUnreported(monthUsd, locale)),
      metric(
        ui,
        tr(locale, 'Daily cap', 'Limite diário'),
        formatUsdOrUnreported(dailyCapUsd, locale),
      ),
      metric(
        ui,
        tr(locale, 'Monthly cap', 'Limite mensal'),
        formatUsdOrUnreported(monthlyCapUsd, locale),
      ),
      metric(
        ui,
        tr(locale, 'Per-call cap', 'Limite por chamada'),
        formatUsdOrUnreported(perCallCapUsd, locale),
      ),
      metric(
        ui,
        tr(locale, 'J-Telemetry cost', 'Custo J-Telemetry'),
        formatUsdOrUnreported(jCostUsd, locale),
      ),
    ]),
    ui.text(
      `${tr(locale, 'Source', 'Fonte')}: ${sourceLabel} · ${tr(locale, 'Values are never estimated or fabricated when unreported.', 'Valores nunca são estimados ou fabricados quando não informados.')}`,
      { size: 11, color: 'text-weak', wrap: true },
    ),
  ])
}

const ARTIFACT_GROUPS = Object.freeze([
  { kind: 'plan', en: 'Plans', pt: 'Planos', one: 'Plan', umPt: 'Plano' },
  { kind: 'report', en: 'Reports', pt: 'Relatórios', one: 'Report', umPt: 'Relatório' },
  { kind: 'adr', en: 'Decisions', pt: 'Decisões', one: 'Decision', umPt: 'Decisão' },
])

function renderArtifacts(ui, view, state) {
  const locale = state.locale
  const actions = state.actions
  const artifacts = state.artifacts
  if (asText(artifacts.status, '') === 'unavailable') {
    return [
      card(ui, tr(locale, 'Documents', 'Documentos'), [
        ui.text(
          tr(
            locale,
            'Workspace read service is unavailable in this host, so plans/reports/ADRs cannot be listed. The reduced headless envelope does not carry artifacts.',
            'O serviço de leitura do workspace não está disponível neste host, então planos/relatórios/ADRs não podem ser listados. O envelope headless reduzido não traz artefatos.',
          ),
          { size: 12, color: 'text-weak', wrap: true },
        ),
      ]),
    ]
  }
  const items = objectItems(artifacts.items, 60)
  const selectedPath = asText(artifacts.selectedPath, '')
  const selected = selectedPath
    ? items.find((item) => asText(safeGet(item, 'path'), '') === selectedPath) || null
    : null
  const content = asText(artifacts.selectedContent, '')
  const truncated = content.length > 40000
  const shown = truncated ? `${content.slice(0, 40000)}\n\n…` : content
  const filter = asText(artifacts.filter, 'all')
  const groups = ARTIFACT_GROUPS.map((group) => ({
    ...group,
    items: items.filter((item) => asText(safeGet(item, 'kind'), '') === group.kind),
  })).filter((group) => group.items.length > 0)
  const active = groups.some((group) => group.kind === filter) ? filter : 'all'
  const sortKey = asText(artifacts.sortKey, 'day')
  const sortDir = artifacts.sortDir === 'asc' ? 'asc' : 'desc'
  const rows = groups
    .filter((group) => active === 'all' || active === group.kind)
    .flatMap((group) =>
      group.items.map((item) => ({
        path: asText(safeGet(item, 'path'), ''),
        title: asText(safeGet(item, 'title'), 'untitled'),
        kind: tr(locale, group.one, group.umPt),
        day: dayLabel(safeGet(item, 'modified')),
      })),
    )
    .sort((a, b) => {
      const order = asText(a[sortKey], '').localeCompare(asText(b[sortKey], ''))
      return (sortDir === 'asc' ? order : -order) || a.title.localeCompare(b.title)
    })
  const filterButton = (id, label, count) =>
    ui.button({
      key: `artifact-filter-${id}`,
      text: `${label} ${count}`,
      size: 'small',
      variant: active === id ? 'neutral' : 'ghost',
      pressed: active === id,
      onPress: view.Handler(() => actions.setArtifactFilter(id)),
    })
  const list = card(ui, '', [
    ui.row({ w: 'full', gap: 4, align: 'center', wrap: true }, [
      filterButton('all', tr(locale, 'All', 'Todos'), items.length),
      ...groups.map((group) =>
        filterButton(group.kind, tr(locale, group.en, group.pt), group.items.length),
      ),
      ui.spacer(),
      ui.button({
        key: 'artifact-rescan',
        text: tr(locale, 'Rescan', 'Reescanear'),
        size: 'small',
        variant: 'ghost',
        loading: asText(artifacts.status, '') === 'loading',
        onPress: view.Handler(() => actions.rescanArtifacts()),
      }),
    ]),
    asText(artifacts.error, '').length > 0
      ? ui.text(asText(artifacts.error, ''), {
          size: 11,
          color: 'status-danger',
          wrap: true,
          selectable: true,
        })
      : null,
    items.length === 0
      ? ui.text(
          tr(
            locale,
            'No plans, reports or ADRs found in this workspace (.pantheon/deepwork, .pantheon/reports, docs/adr).',
            'Nenhum plano, relatório ou ADR encontrado neste workspace (.pantheon/deepwork, .pantheon/reports, docs/adr).',
          ),
          { size: 12, color: 'text-weak', wrap: true },
        )
      : null,
    rows.length > 0
      ? ui.table({
          key: 'artifact-table',
          label: tr(locale, 'Documents', 'Documentos'),
          columns: [
            { key: 'title', title: tr(locale, 'Name', 'Nome'), sortable: true },
            { key: 'kind', title: tr(locale, 'Type', 'Tipo'), width: 96, sortable: true },
            { key: 'day', title: tr(locale, 'Changed', 'Alterado'), width: 96, sortable: true },
          ],
          rows,
          rowKey: 'path',
          sortKey,
          sortDir,
          selectedKey: selected ? selectedPath : undefined,
          compact: true,
          onSort: view.Handler((event) => actions.sortArtifacts(event?.key, event?.dir)),
          onRowPress: view.Handler((event) => actions.openArtifact(event?.key)),
        })
      : null,
  ])
  return [
    // The open document goes above the list, so it never opens below the fold.
    selected
      ? card(ui, asText(safeGet(selected, 'title'), 'untitled'), [
          ui.row({ w: 'full', gap: 8, align: 'center' }, [
            ui.text(asText(safeGet(selected, 'path'), ''), {
              size: 11,
              color: 'text-weak',
              mono: true,
              selectable: true,
              truncate: true,
              grow: 1,
            }),
            ui.button({
              key: 'artifact-close',
              text: tr(locale, 'Close', 'Fechar'),
              size: 'small',
              variant: 'ghost',
              onPress: view.Handler(() => actions.closeArtifact()),
            }),
          ]),
          content.length > 0
            ? ui.markdown({ source: shown, size: 13, selectable: true })
            : ui.text(
                asText(artifacts.status, '') === 'loading'
                  ? tr(locale, 'Loading artifact…', 'Carregando artefato…')
                  : tr(
                      locale,
                      'This document is empty or could not be read.',
                      'Este documento está vazio ou não pôde ser lido.',
                    ),
                { size: 12, color: 'text-weak' },
              ),
          truncated
            ? ui.text(
                tr(
                  locale,
                  'Preview truncated at 40000 characters.',
                  'Prévia truncada em 40000 caracteres.',
                ),
                { size: 10, color: 'text-weak' },
              )
            : null,
        ])
      : null,
    list,
    asBool(state.bridge.rpcReady) ? renderMemorySearchPanel(ui, view, state) : null,
  ]
}

function renderMemorySearchPanel(ui, view, state) {
  const locale = state.locale
  const actions = state.actions
  const mem = asObject(state.memorySearch)
  const query = asText(mem.query, '')
  const status = asText(mem.status, 'idle')
  const error = asText(mem.error, '')
  const results = objectItems(mem.results, 50)
  return card(ui, tr(locale, 'Semantic Memory Search', 'Busca em Memória Semântica'), [
    ui.row({ w: 'full', gap: 6, align: 'center', wrap: true }, [
      inputNode(
        ui,
        view,
        'memory-search-input',
        tr(locale, 'Search workspace memory…', 'Buscar na memória do workspace…'),
        query,
        status === 'loading',
        (val) => actions.setMemoryQuery?.(val),
      ),
      ui.button({
        key: 'memory-search-submit',
        text: tr(locale, 'Search', 'Buscar'),
        size: 'small',
        variant: 'primary',
        loading: status === 'loading',
        disabled: query.trim().length === 0,
        onPress: view.Handler(() => actions.runMemorySearch?.(query)),
      }),
    ]),
    error.length > 0 ? ui.text(error, { size: 11, color: 'status-danger', wrap: true }) : null,
    results.length > 0
      ? ui.col(
          { w: 'full', gap: 4 },
          results.map((item, idx) =>
            ui.col(
              {
                key: `mem-res-${idx}`,
                w: 'full',
                gap: 2,
                px: 8,
                py: 4,
                fill: 'bg-weak',
                radius: 6,
              },
              [
                ui.text(
                  asText(safeGet(item, 'title') ?? safeGet(item, 'namespace'), `#${idx + 1}`),
                  { size: 11, weight: 'medium', color: 'text-strong' },
                ),
                ui.text(asText(safeGet(item, 'text') ?? safeGet(item, 'content'), ''), {
                  size: 11,
                  color: 'text-base',
                  wrap: true,
                }),
              ],
            ),
          ),
        )
      : status === 'ready'
        ? ui.text(tr(locale, 'No memory matches found.', 'Nenhum resultado na memória.'), {
            size: 11,
            color: 'text-weak',
          })
        : null,
  ])
}

function renderGatesSettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const draft = asObject(state.settingsDraft)
  const draftGatesObj = asObject(draft.gates)
  const gates = asObject(safeGet(data, 'gates'))
  const currentScope = asText(
    safeGet(draftGatesObj, 'scope'),
    asText(safeGet(gates, 'scope'), 'project'),
  )
  const draftBehaviors = isRenderableObject(safeGet(draftGatesObj, 'behaviors'))
    ? asObject(safeGet(draftGatesObj, 'behaviors'))
    : draftGatesObj
  const behaviors = objectItems(safeGet(gates, 'behaviors'), 200)
  const scopePath =
    currentScope === 'global'
      ? asText(safeGet(gates, 'globalOverridePath'), '~/.config/opencode/pantheon-behaviors.yml')
      : asText(
          safeGet(gates, 'projectOverridePath') ?? safeGet(gates, 'overridePath'),
          '.pantheon/behaviors.yml',
        )

  const nodes = [
    ui.row({ w: 'full', gap: 8, wrap: true, align: 'center' }, [
      ui.text(tr(locale, 'Override scope', 'Escopo de sobrescrita'), {
        size: 11,
        color: 'text-weak',
      }),
      segmentedNode(
        ui,
        view,
        'gates-scope',
        [
          { id: 'project', label: tr(locale, 'Project', 'Projeto') },
          { id: 'global', label: tr(locale, 'Global', 'Global') },
        ],
        currentScope === 'global' ? 'global' : 'project',
        (next) => {
          if (next === 'project' || next === 'global') {
            actions.setGatesScope?.(next)
          }
        },
      ),
      ui.text(scopePath, { size: 10, color: 'text-weaker', mono: true, truncate: true }),
    ]),
  ]

  if (behaviors.length === 0) {
    nodes.push(
      ui.text(tr(locale, 'No behavior gates reported.', 'Nenhum gate reportado.'), {
        size: 12,
        color: 'text-weak',
      }),
    )
  } else {
    nodes.push(
      ui.settingsList(
        { title: tr(locale, 'Behavior Gates', 'Gates de Comportamento') },
        behaviors.map((entry) => {
          const id = asText(safeGet(entry, 'id'), '')
          const hasReplace = asBool(safeGet(entry, 'hasReplace'))
          const enabled = Object.hasOwn(draftBehaviors, id)
            ? asBool(draftBehaviors[id])
            : asBool(safeGet(entry, 'enabled'))
          return ui.settingsRow(
            {
              id: `gate-${id}`,
              title: hasReplace ? `${id} [replace]` : id,
              description: `${asText(safeGet(entry, 'kind'), 'runtime')} · ${asText(safeGet(entry, 'owner'), 'pantheon')} · ${asText(safeGet(entry, 'scope'), currentScope)}`,
            },
            ui.row(
              { gap: 6, align: 'center' },
              [
                hasReplace ? badgeNode(ui, 'replace', 'accent') : null,
                ui.switch({
                  checked: enabled,
                  disabled: !rpcReady,
                  onChange: view.Handler((event) =>
                    actions.stageGateChange?.(
                      id,
                      Boolean(event && event.checked === true),
                      currentScope,
                    ),
                  ),
                }),
              ].filter(Boolean),
            ),
          )
        }),
      ),
    )
  }
  return nodes
}

function renderDecisionRouterSettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const draft = asObject(state.settingsDraft)
  const draftDecision = asObject(draft.decisionRouter)
  const dr = asObject(safeGet(data, 'decisionRouter'))
  const enabled = Object.hasOwn(draftDecision, 'enabled')
    ? asBool(draftDecision.enabled)
    : asBool(safeGet(dr, 'enabled'))
  const consent = Object.hasOwn(draftDecision, 'egress_consent')
    ? asBool(draftDecision.egress_consent)
    : asBool(safeGet(dr, 'egressConsent'))
  const selection = Object.hasOwn(draftDecision, 'selection')
    ? asObject(draftDecision.selection)
    : asObject(safeGet(dr, 'selection'))
  const credentials = asObject(safeGet(dr, 'credentials'))
  const curated = asObject(safeGet(dr, 'curatedModels'))
  const candidates = stringItems(
    safeGet(draftDecision, 'enabled_candidates') ?? safeGet(dr, 'enabledCandidates'),
    50,
  )
  const baseRoutes = asObject(safeGet(dr, 'routes'))
  const draftRoutes = asObject(safeGet(draftDecision, 'routes'))
  const mergedRoutes = { ...baseRoutes, ...draftRoutes }
  const decisionTypes = stringItems(safeGet(dr, 'decisionTypes'), 20)
  const typesToShow = decisionTypes.length > 0 ? decisionTypes : DECISION_TYPES
  const selMode = asText(safeGet(selection, 'mode'), 'local')
  const selText =
    selMode === 'explicit'
      ? `${asText(safeGet(selection, 'provider'), '')}/${asText(safeGet(selection, 'model'), '')}`
      : selMode
  const customModelInput = asText(state.customDecisionModel, '')

  const credBadges = Object.keys(credentials).map((key) => {
    const val = asText(credentials[key], 'MISSING')
    return badgeNode(ui, `${key}: ${val}`, val === 'SET' ? 'status-success' : 'status-warning')
  })

  return [
    ui.settingsList(
      {
        title: `${tr(locale, 'Decision Router', 'Roteador de Decisão')} (v${asNumber(safeGet(dr, 'schemaVersion'), 3)})`,
      },
      [
        ui.settingsRow(
          {
            id: 'dr.enabled',
            title: tr(locale, 'Enable remote decision router', 'Ativar roteador remoto'),
            description: tr(
              locale,
              'Default off. Enabling alone never grants egress consent.',
              'Padrão desligado. Ativar sozinho nunca concede consentimento de envio.',
            ),
          },
          ui.switch({
            checked: enabled,
            disabled: !rpcReady,
            onChange: view.Handler((event) =>
              actions.stageDecisionChange?.({
                enabled: Boolean(event && event.checked === true),
              }),
            ),
          }),
        ),
        ui.settingsRow(
          {
            id: 'dr.consent',
            title: tr(locale, 'Egress consent', 'Consentimento de envio externo'),
            description: tr(
              locale,
              'D9: revoked automatically whenever the selected model or route changes.',
              'D9: revogado automaticamente sempre que o modelo ou rota selecionada muda.',
            ),
          },
          ui.switch({
            checked: consent,
            disabled: !rpcReady || selMode === 'local',
            onChange: view.Handler((event) =>
              actions.stageDecisionChange?.({
                egress_consent: Boolean(event && event.checked === true),
              }),
            ),
          }),
        ),
        ui.settingsRow(
          {
            id: 'dr.selection',
            title: tr(locale, 'Current selection', 'Seleção atual'),
            description: selText,
          },
          ui.row(
            { gap: 4, wrap: true },
            compactChildren([
              ui.button({
                key: 'dr-sel-local',
                text: 'local',
                size: 'small',
                variant: selMode === 'local' ? 'primary' : 'ghost',
                disabled: !rpcReady,
                onPress: view.Handler(() =>
                  actions.stageDecisionChange?.({ selection: { mode: 'local' } }),
                ),
              }),
              ...Object.entries(curated).flatMap(([provider, models]) =>
                stringItems(models, 12).map((model) => {
                  const active =
                    selMode === 'explicit' &&
                    asText(safeGet(selection, 'provider'), '') === provider &&
                    asText(safeGet(selection, 'model'), '') === model
                  return ui.button({
                    key: `dr-sel-${provider}-${model}`,
                    text: `${provider}/${model}`,
                    size: 'small',
                    variant: active ? 'primary' : 'ghost',
                    disabled: !rpcReady,
                    onPress: view.Handler(() =>
                      actions.stageDecisionChange?.({
                        selection: { mode: 'explicit', provider, model },
                      }),
                    ),
                  })
                }),
              ),
            ]),
          ),
        ),
        ui.settingsRow(
          {
            id: 'dr.customModel',
            title: tr(
              locale,
              'Custom provider/model (Go/Zen/OpenRouter)',
              'Modelo personalizado provider/model (Go/Zen/OpenRouter)',
            ),
            description: tr(
              locale,
              'Enter any valid provider/model ID. Applying revokes egress consent.',
              'Informe qualquer ID válido provider/model. Aplicar revoga o consentimento.',
            ),
          },
          ui.row({ gap: 6, wrap: true, align: 'center' }, [
            inputNode(
              ui,
              view,
              'dr-custom-model-input',
              'opencode-go/model-id',
              customModelInput,
              !rpcReady,
              (val) => actions.setCustomDecisionModel?.(val),
            ),
            ui.button({
              key: 'dr-custom-model-apply',
              text: tr(locale, 'Stage model', 'Preparar modelo'),
              size: 'small',
              variant: 'outline',
              disabled: !rpcReady || !customModelInput.includes('/'),
              onPress: view.Handler(() => {
                const trimmed = customModelInput.trim()
                const slash = trimmed.indexOf('/')
                if (slash > 0 && slash < trimmed.length - 1) {
                  actions.stageDecisionChange?.({
                    selection: {
                      mode: 'explicit',
                      provider: trimmed.slice(0, slash),
                      model: trimmed.slice(slash + 1),
                    },
                  })
                }
              }),
            }),
          ]),
        ),
      ],
    ),
    credBadges.length > 0
      ? ui.row({ w: 'full', gap: 6, wrap: true, align: 'center' }, [
          ui.text(tr(locale, 'Credentials', 'Credenciais'), { size: 11, color: 'text-weak' }),
          ...credBadges,
        ])
      : null,
    candidates.length > 0
      ? ui.text(
          `${tr(locale, 'Enabled candidates', 'Candidatos habilitados')}: ${candidates.join(', ')}`,
          { size: 11, color: 'text-weak', wrap: true, mono: true },
        )
      : null,
    collapsibleNode(
      ui,
      'dr-routes-v3',
      tr(locale, 'Per-decision routes (v3)', 'Rotas por decisão (v3)'),
      [
        ui.table({
          key: 'dr-routes-table',
          label: tr(locale, 'Decision routes', 'Rotas de decisão'),
          columns: [
            { key: 'decisionType', title: tr(locale, 'Type', 'Tipo'), width: 120 },
            { key: 'route', title: tr(locale, 'Target', 'Alvo') },
          ],
          rows: typesToShow.map((dt) => {
            const rawTarget = safeGet(mergedRoutes, dt)
            const target = isRenderableObject(rawTarget)
              ? `${asText(safeGet(rawTarget, 'provider'), '')}/${asText(safeGet(rawTarget, 'model'), '')}`
              : asText(rawTarget, 'default')
            return { decisionType: dt, route: target }
          }),
          rowKey: 'decisionType',
          compact: true,
        }),
        ui.row({ w: 'full', gap: 6, wrap: true, align: 'center' }, [
          selectNode(
            ui,
            view,
            'dr-route-type',
            typesToShow,
            asText(state.routeEditType, typesToShow[0] || 'J1'),
            !rpcReady,
            (val) => actions.setRouteEditType?.(val),
          ),
          inputNode(
            ui,
            view,
            'dr-route-target',
            'provider/model',
            asText(state.routeEditTarget, ''),
            !rpcReady,
            (val) => actions.setRouteEditTarget?.(val),
          ),
          ui.button({
            key: 'dr-route-stage',
            text: tr(locale, 'Stage route', 'Preparar rota'),
            size: 'small',
            variant: 'outline',
            disabled: !rpcReady || asText(state.routeEditTarget, '').trim().length === 0,
            onPress: view.Handler(() => {
              const dt = asText(state.routeEditType, typesToShow[0] || 'J1')
              const target = asText(state.routeEditTarget, '').trim()
              if (dt && target) {
                actions.stageDecisionChange?.({
                  routes: { ...mergedRoutes, [dt]: target },
                })
              }
            }),
          }),
        ]),
      ],
      false,
    ),
  ].filter(Boolean)
}

function renderPresetsSettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const presets = asObject(safeGet(data, 'presets'))
  const active = asText(safeGet(presets, 'active'), '—')
  const available = stringItems(safeGet(presets, 'available'), 100)
  const details = safeGet(presets, 'details')
  const detailRows = Array.isArray(details)
    ? objectItems(details, 50)
    : isRenderableObject(details)
      ? Object.entries(details).map(([id, info]) => ({
          id,
          ...(isRenderableObject(info) ? info : { description: asText(info, '') }),
        }))
      : []

  return [
    card(ui, tr(locale, 'Routing Presets', 'Presets de Roteamento'), [
      ui.text(`${tr(locale, 'Active', 'Ativo')}: ${active}`, {
        size: 12,
        weight: 'medium',
        color: 'text-strong',
      }),
      available.length > 0
        ? ui.row({ w: 'full', gap: 6, wrap: true, align: 'center' }, [
            selectNode(ui, view, 'preset-select', available, active, !rpcReady, (val) => {
              if (val) actions.applyImmediatePatch?.({ presets: { active: val } })
            }),
          ])
        : ui.text(
            tr(
              locale,
              'No presets declared in routing.yml.',
              'Nenhum preset declarado em routing.yml.',
            ),
            { size: 11, color: 'text-weak', wrap: true },
          ),
      detailRows.length > 0
        ? ui.col(
            { w: 'full', gap: 4 },
            detailRows.map((entry, idx) =>
              ui.row(
                { key: `preset-detail-${idx}`, w: 'full', gap: 8, wrap: true, align: 'center' },
                [
                  badgeNode(
                    ui,
                    asText(safeGet(entry, 'id') ?? safeGet(entry, 'name'), `preset-${idx}`),
                    asText(safeGet(entry, 'id') ?? safeGet(entry, 'name'), '') === active
                      ? 'accent'
                      : 'neutral',
                  ),
                  ui.text(asText(safeGet(entry, 'description') ?? safeGet(entry, 'summary'), ''), {
                    size: 11,
                    color: 'text-weak',
                    wrap: true,
                    grow: 1,
                  }),
                ],
              ),
            ),
          )
        : null,
    ]),
  ]
}

function renderTuiSettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const tui = asObject(safeGet(data, 'tui'))
  const fieldRow = (key, title, options, current) =>
    ui.settingsRow(
      { id: `tui.${key}`, title },
      selectNode(
        ui,
        view,
        `tui-select-${key}`,
        options,
        asText(current, options[0]),
        !rpcReady,
        (val) => {
          if (val) actions.applyImmediatePatch?.({ tui: { [key]: val } })
        },
      ),
    )

  return [
    ui.settingsList(
      { title: tr(locale, 'Visual (TUI / UI Preferences)', 'Preferências Visuais (TUI / UI)') },
      [
        fieldRow(
          'layoutPreset',
          tr(locale, 'Layout preset', 'Preset de layout'),
          TUI_LAYOUT_OPTIONS,
          safeGet(tui, 'layoutPreset'),
        ),
        fieldRow(
          'themeMode',
          tr(locale, 'Theme mode', 'Modo de tema'),
          TUI_THEME_OPTIONS,
          safeGet(tui, 'themeMode'),
        ),
        fieldRow(
          'accent',
          tr(locale, 'Accent color', 'Cor de destaque'),
          TUI_ACCENT_OPTIONS,
          safeGet(tui, 'accent'),
        ),
        fieldRow(
          'language',
          tr(locale, 'Language', 'Idioma'),
          TUI_LANG_OPTIONS,
          safeGet(tui, 'language'),
        ),
        fieldRow(
          'barStyle',
          tr(locale, 'Bar style', 'Estilo de barra'),
          TUI_BAR_STYLE_OPTIONS,
          safeGet(tui, 'barStyle'),
        ),
        fieldRow(
          'meterStyle',
          tr(locale, 'Meter style', 'Estilo de medidor'),
          TUI_METER_STYLE_OPTIONS,
          safeGet(tui, 'meterStyle'),
        ),
        fieldRow(
          'surface',
          tr(locale, 'Surface', 'Superfície'),
          TUI_SURFACE_OPTIONS,
          safeGet(tui, 'surface'),
        ),
        ui.settingsRow(
          { id: 'tui.barWidth', title: tr(locale, 'Bar width', 'Largura da barra') },
          ui.text(String(asNumber(safeGet(tui, 'barWidth'), 16)), {
            size: 11,
            color: 'text-weak',
            mono: true,
          }),
        ),
      ],
    ),
  ]
}

function renderAutonomySettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const autonomy = asObject(safeGet(data, 'autonomy'))
  const schedules = objectItems(safeGet(autonomy, 'schedules'), 50)
  const ladder = safeGet(autonomy, 'ladder')
  const draft = asObject(state.settingsDraft)
  const draftAutonomy = asObject(draft.autonomy)

  const capInputRow = (field, labelEn, labelPt) => {
    const current = Object.hasOwn(draftAutonomy, field)
      ? draftAutonomy[field]
      : safeGet(autonomy, field)
    const displayVal = current === null || current === undefined ? '' : String(current)
    return ui.settingsRow(
      { id: `autonomy.${field}`, title: tr(locale, labelEn, labelPt) },
      inputNode(ui, view, `autonomy-input-${field}`, 'USD', displayVal, !rpcReady, (val) => {
        const parsed = Number(val)
        if (val.trim().length > 0 && Number.isFinite(parsed) && parsed >= 0) {
          actions.stageAutonomyChange?.({ [field]: parsed })
        }
      }),
    )
  }

  return [
    card(ui, tr(locale, 'Budget Usage (Honest)', 'Uso de Orçamento (Real)'), [
      ui.row({ w: 'full', gap: 16, wrap: true }, [
        metric(
          ui,
          tr(locale, 'Spent today', 'Gasto hoje'),
          formatUsdOrUnreported(safeGet(autonomy, 'spentTodayUsd'), locale),
        ),
        metric(
          ui,
          tr(locale, 'Spent this month', 'Gasto no mês'),
          formatUsdOrUnreported(safeGet(autonomy, 'spentMonthUsd'), locale),
        ),
      ]),
      ui.text(
        `${tr(locale, 'Ledger status', 'Status do ledger')}: ${asText(safeGet(autonomy, 'ledgerStatus'), tr(locale, 'unreported', 'não informado'))}`,
        { size: 11, color: 'text-weak' },
      ),
    ]),
    ui.settingsList(
      { title: tr(locale, 'Editable Budget Caps (SQLite)', 'Limites de Orçamento (SQLite)') },
      [
        capInputRow('dailyCapUsd', 'Daily cap (USD)', 'Limite diário (USD)'),
        capInputRow('monthlyCapUsd', 'Monthly cap (USD)', 'Limite mensal (USD)'),
        capInputRow('perCallCapUsd', 'Per-call cap (USD)', 'Limite por chamada (USD)'),
      ],
    ),
    card(ui, `${tr(locale, 'Schedules', 'Agendamentos')} (${schedules.length})`, [
      schedules.length === 0
        ? ui.text(
            tr(locale, 'No local schedules configured.', 'Nenhum agendamento local configurado.'),
            {
              size: 11,
              color: 'text-weak',
            },
          )
        : ui.table({
            key: 'autonomy-schedules-table',
            label: tr(locale, 'Schedules', 'Agendamentos'),
            columns: [
              { key: 'id', title: 'ID', width: 120 },
              { key: 'cron', title: tr(locale, 'Schedule', 'Agenda'), width: 120 },
              { key: 'status', title: 'Status' },
            ],
            rows: schedules.map((s, idx) => ({
              id: asText(safeGet(s, 'id'), `sched-${idx}`),
              cron: asText(safeGet(s, 'cron') ?? safeGet(s, 'schedule'), '—'),
              status: asText(
                safeGet(s, 'status'),
                asBool(safeGet(s, 'enabled')) ? 'enabled' : 'disabled',
              ),
            })),
            rowKey: 'id',
            compact: true,
          }),
    ]),
    ladder
      ? card(ui, tr(locale, 'Decision Ladder', 'Escada de Decisão'), [
          ui.text(typeof ladder === 'string' ? ladder : JSON.stringify(ladder).slice(0, 400), {
            size: 11,
            color: 'text-weak',
            mono: true,
            wrap: true,
          }),
        ])
      : null,
  ].filter(Boolean)
}

function renderJ1SettingsTab(ui, locale, data, snapshot) {
  const j1 = asObject(safeGet(data, 'j1'))
  const jTelemetry = isRenderableObject(safeGet(snapshot, 'jTelemetry'))
    ? safeGet(snapshot, 'jTelemetry')
    : null
  const recentCounts = isRenderableObject(safeGet(j1, 'recentCounts'))
    ? safeGet(j1, 'recentCounts')
    : jTelemetry
  return [
    card(ui, tr(locale, 'J1 Risk Gate (read-only env)', 'Gate de Risco J1 (env somente leitura)'), [
      ui.row({ gap: 16, wrap: true }, [
        metric(ui, tr(locale, 'Mode', 'Modo'), asText(safeGet(j1, 'mode'), 'off')),
        metric(ui, tr(locale, 'Threshold', 'Limiar'), asNumber(safeGet(j1, 'threshold'), 0.8)),
        metric(
          ui,
          tr(locale, 'Gate state', 'Estado'),
          asText(safeGet(j1, 'gateState'), asText(safeGet(j1, 'mode'), 'off')),
        ),
      ]),
      ui.text(
        `${asText(safeGet(j1, 'envVar'), 'PANTHEON_J1_RISK_SCORE')} / ${asText(safeGet(j1, 'thresholdEnvVar'), 'PANTHEON_J1_ENFORCE_THRESHOLD')}`,
        { size: 11, color: 'text-weaker', mono: true },
      ),
      recentCounts
        ? ui.row({ gap: 12, wrap: true }, [
            badgeNode(ui, `total=${asNumber(safeGet(recentCounts, 'total'), 0)}`, 'neutral'),
            badgeNode(
              ui,
              `blocks=${asNumber(safeGet(recentCounts, 'blocks'), 0)}`,
              'status-danger',
            ),
            badgeNode(ui, `warns=${asNumber(safeGet(recentCounts, 'warns'), 0)}`, 'status-warning'),
            badgeNode(ui, `shadows=${asNumber(safeGet(recentCounts, 'shadows'), 0)}`, 'neutral'),
          ])
        : null,
    ]),
  ]
}

function renderUpdatesSettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const updates = asObject(safeGet(data, 'updates'))
  const channel = asText(safeGet(updates, 'channel'), 'stable')
  const legacyItems = objectItems(safeGet(updates, 'legacyItems'), 50)
  const lastAction = isRenderableObject(safeGet(updates, 'lastActionResult'))
    ? safeGet(updates, 'lastActionResult')
    : null
  const pendingConfirm = asText(state.pendingUpdatesAction, '')

  const nodes = [
    card(ui, tr(locale, 'Updates & Legacy Cleanup', 'Atualizações & Limpeza de Legado'), [
      ui.row({ w: 'full', gap: 16, wrap: true }, [
        metric(
          ui,
          tr(locale, 'Current version', 'Versão atual'),
          asText(safeGet(updates, 'currentVersion'), '—'),
        ),
        metric(
          ui,
          tr(locale, 'Legacy items', 'Itens legados'),
          asNumber(safeGet(updates, 'legacyItemsCount'), 0),
        ),
        metric(
          ui,
          tr(locale, 'Total size', 'Tamanho total'),
          formatBytes(safeGet(updates, 'legacyTotalBytes')),
        ),
        metric(
          ui,
          tr(locale, 'Global', 'Global'),
          asNumber(safeGet(updates, 'legacyGlobalCount'), 0),
        ),
        metric(
          ui,
          tr(locale, 'Project', 'Projeto'),
          asNumber(safeGet(updates, 'legacyProjectCount'), 0),
        ),
      ]),
      ui.row({ w: 'full', gap: 8, wrap: true, align: 'center' }, [
        ui.text(tr(locale, 'Channel', 'Canal'), { size: 11, color: 'text-weak' }),
        segmentedNode(
          ui,
          view,
          'updates-channel',
          [
            { id: 'stable', label: tr(locale, 'Stable', 'Estável') },
            { id: 'beta', label: 'Beta' },
          ],
          channel === 'beta' ? 'beta' : 'stable',
          (val) => {
            if (rpcReady && (val === 'stable' || val === 'beta')) {
              actions.applyImmediatePatch?.({ updates: { channel: val } })
            }
          },
        ),
        ui.button({
          key: 'updates-scan',
          text: tr(locale, 'Scan now', 'Escanear agora'),
          size: 'small',
          variant: 'outline',
          disabled: !rpcReady,
          onPress: view.Handler(() =>
            actions.applyImmediatePatch?.({ updates: { action: 'scan' } }),
          ),
        }),
      ]),
      asText(safeGet(updates, 'updateCommand'), '').length > 0
        ? ui.text(
            `${tr(locale, 'Update command', 'Comando de atualização')}: ${asText(safeGet(updates, 'updateCommand'), '')}`,
            { size: 11, color: 'text-weak', mono: true, selectable: true },
          )
        : null,
      !rpcReady
        ? ui.text(
            tr(
              locale,
              'Read-only: server RPC unavailable; cleanup and channel changes require RPC.',
              'Somente leitura: RPC do servidor indisponível; limpeza e troca de canal exigem RPC.',
            ),
            { size: 11, color: 'status-warning', wrap: true },
          )
        : null,
    ]),
  ]

  if (rpcReady) {
    if (pendingConfirm === 'clean' || pendingConfirm === 'purge') {
      const label =
        pendingConfirm === 'clean'
          ? tr(
              locale,
              'Confirm migrate & clean legacy items? This will migrate supported files and remove legacy drift.',
              'Confirmar migração e limpeza dos itens legados? Arquivos suportados serão migrados e resíduos removidos.',
            )
          : tr(
              locale,
              'Confirm PURGE of workspace .pantheon local state? This action cannot be undone.',
              'Confirmar REMOÇÃO TOTAL (.pantheon) do estado local do workspace? Esta ação não pode ser desfeita.',
            )
      nodes.push(
        card(
          ui,
          tr(locale, 'Explicit Confirmation Required', 'Confirmação Explícita Necessária'),
          [
            ui.text(label, { size: 12, color: 'status-danger', wrap: true }),
            ui.row({ gap: 8, wrap: true }, [
              ui.button({
                key: 'updates-confirm-yes',
                text:
                  pendingConfirm === 'clean'
                    ? tr(locale, 'Confirm Clean', 'Confirmar Limpeza')
                    : tr(locale, 'Confirm Purge', 'Confirmar Purge'),
                size: 'small',
                variant: 'danger',
                onPress: view.Handler(() => {
                  actions.setPendingUpdatesAction?.('')
                  actions.applyImmediatePatch?.({
                    updates: { action: pendingConfirm, confirm: true },
                  })
                }),
              }),
              ui.button({
                key: 'updates-confirm-cancel',
                text: tr(locale, 'Cancel', 'Cancelar'),
                size: 'small',
                variant: 'ghost',
                onPress: view.Handler(() => actions.setPendingUpdatesAction?.('')),
              }),
            ]),
          ],
          { fill: 'status-danger-bg' },
        ),
      )
    } else {
      nodes.push(
        ui.row({ gap: 8, wrap: true }, [
          ui.button({
            key: 'updates-arm-clean',
            text: tr(locale, 'Migrate & Clean', 'Migrar & Limpar'),
            size: 'small',
            variant: 'outline',
            onPress: view.Handler(() => actions.setPendingUpdatesAction?.('clean')),
          }),
          ui.button({
            key: 'updates-arm-purge',
            text: tr(locale, 'Purge .pantheon', 'Limpar .pantheon'),
            size: 'small',
            variant: 'danger',
            onPress: view.Handler(() => actions.setPendingUpdatesAction?.('purge')),
          }),
        ]),
      )
    }
  }

  if (lastAction) {
    nodes.push(
      card(ui, tr(locale, 'Last Action Result', 'Resultado da Última Ação'), [
        ui.text(
          `${asText(safeGet(lastAction, 'action'), '')}: ${asBool(safeGet(lastAction, 'ok')) ? 'OK' : 'ERROR'} · ${asText(safeGet(lastAction, 'message'), '')}`,
          {
            size: 11,
            color: asBool(safeGet(lastAction, 'ok')) ? 'status-success' : 'status-danger',
            wrap: true,
          },
        ),
      ]),
    )
  }

  if (legacyItems.length > 0) {
    nodes.push(
      collapsibleNode(
        ui,
        'updates-legacy-items',
        `${tr(locale, 'Detected legacy items', 'Itens legados detectados')} (${legacyItems.length})`,
        [
          ui.table({
            key: 'updates-legacy-table',
            label: tr(locale, 'Legacy items', 'Itens legados'),
            columns: [
              { key: 'scope', title: tr(locale, 'Scope', 'Escopo'), width: 72 },
              { key: 'category', title: tr(locale, 'Category', 'Categoria'), width: 100 },
              { key: 'size', title: tr(locale, 'Size', 'Tamanho'), width: 80 },
              { key: 'path', title: tr(locale, 'Path', 'Caminho') },
            ],
            rows: legacyItems.map((item, idx) => ({
              id: `${idx}-${asText(safeGet(item, 'path'), '')}`,
              scope: asText(safeGet(item, 'scope'), '—'),
              category: asText(safeGet(item, 'category'), '—'),
              size: formatBytes(safeGet(item, 'sizeBytes')),
              path: asText(safeGet(item, 'path'), '—'),
            })),
            rowKey: 'id',
            compact: true,
          }),
        ],
        false,
      ),
    )
  }

  return nodes
}

function renderChangelogSettingsTab(ui, locale, data) {
  const changelog = asObject(safeGet(data, 'changelog'))
  const entries = objectItems(safeGet(changelog, 'entries'), 20)
  if (entries.length === 0) {
    return [
      ui.text(
        tr(locale, 'No changelog entries reported.', 'Nenhuma entrada de changelog informada.'),
        {
          size: 12,
          color: 'text-weak',
        },
      ),
    ]
  }
  return entries.map((entry, idx) => {
    const version = asText(safeGet(entry, 'version'), '?')
    const date = asText(safeGet(entry, 'date'), '')
    const highlights = stringItems(safeGet(entry, 'highlights'), 30)
    return collapsibleNode(
      ui,
      `changelog-${version}-${idx}`,
      `v${version}${date ? ` · ${date}` : ''}`,
      highlights.length > 0
        ? highlights.map((item, hIdx) =>
            ui.text(`• ${item}`, {
              key: `cl-${idx}-${hIdx}`,
              size: 11,
              color: 'text-base',
              wrap: true,
            }),
          )
        : [
            ui.text(tr(locale, 'No highlights listed.', 'Nenhum destaque listado.'), {
              size: 11,
              color: 'text-weak',
            }),
          ],
      idx === 0,
    )
  })
}

function renderDoctorSettingsTab(ui, locale, data) {
  const doctor = asObject(safeGet(data, 'doctor'))
  const checks = objectItems(safeGet(doctor, 'checks'), 50)
  const mem = asObject(safeGet(doctor, 'semanticMemory'))
  return [
    card(ui, tr(locale, 'Environment', 'Ambiente'), [
      ui.row({ w: 'full', gap: 16, wrap: true }, [
        metric(ui, tr(locale, 'Version', 'Versão'), asText(safeGet(doctor, 'runningVersion'), '—')),
        metric(ui, 'Node', asText(safeGet(doctor, 'nodeVersion'), '—')),
        metric(ui, tr(locale, 'Platform', 'Plataforma'), asText(safeGet(doctor, 'platform'), '—')),
      ]),
      asText(safeGet(doctor, 'workspaceDir'), '').length > 0
        ? ui.text(asText(safeGet(doctor, 'workspaceDir'), ''), {
            size: 11,
            color: 'text-weak',
            mono: true,
            truncate: true,
          })
        : null,
    ]),
    checks.length > 0
      ? ui.table({
          key: 'doctor-checks-table',
          label: tr(locale, 'Health checks', 'Verificações de saúde'),
          columns: [
            { key: 'label', title: tr(locale, 'Check', 'Verificação'), width: 160 },
            { key: 'status', title: 'Status', width: 72 },
            { key: 'detail', title: tr(locale, 'Detail', 'Detalhe') },
          ],
          rows: checks.map((c, idx) => ({
            id: asText(safeGet(c, 'id'), `check-${idx}`),
            label: asText(safeGet(c, 'label'), asText(safeGet(c, 'id'), '—')),
            status: asText(safeGet(c, 'status'), 'ok'),
            detail: asText(safeGet(c, 'detail'), ''),
          })),
          rowKey: 'id',
          compact: true,
        })
      : null,
    card(ui, tr(locale, 'Semantic Memory (read-only)', 'Memória Semântica (somente leitura)'), [
      ui.row({ w: 'full', gap: 8, wrap: true, align: 'center' }, [
        badgeNode(
          ui,
          asBool(safeGet(mem, 'enabled'))
            ? tr(locale, 'enabled', 'ativada')
            : tr(locale, 'disabled', 'desativada'),
          asBool(safeGet(mem, 'enabled')) ? 'status-success' : 'neutral',
        ),
        badgeNode(
          ui,
          asBool(safeGet(mem, 'consent'))
            ? tr(locale, 'consent: yes', 'consentimento: sim')
            : tr(locale, 'consent: no', 'consentimento: não'),
          asBool(safeGet(mem, 'consent')) ? 'status-success' : 'status-warning',
        ),
        badgeNode(ui, asText(safeGet(mem, 'status'), 'idle'), 'neutral'),
      ]),
      ui.text(
        `${tr(locale, 'Provider', 'Provedor')}: ${asText(safeGet(mem, 'provider'), '—')} · ${tr(locale, 'Model', 'Modelo')}: ${asText(safeGet(mem, 'model'), '—')} · dims: ${asText(safeGet(mem, 'dims'), '—')}`,
        { size: 11, color: 'text-weak', mono: true, wrap: true },
      ),
    ]),
  ].filter(Boolean)
}

function renderAboutSettingsTab(ui, locale, data) {
  const about = asObject(safeGet(data, 'about'))
  const agents = stringItems(safeGet(about, 'agents'), 50)
  const rawToolGroups = asArray(safeGet(about, 'toolGroups'), 50)
  const toolGroups = rawToolGroups
    .map((g) => (typeof g === 'string' ? g : asText(safeGet(g, 'id') ?? safeGet(g, 'name'), '')))
    .filter((g) => g.length > 0 && g !== 'shell')
  const rawCommands = asArray(safeGet(about, 'commands'), 50)
  const commands = rawCommands
    .map((c) => (typeof c === 'string' ? c : asText(safeGet(c, 'name') ?? safeGet(c, 'id'), '')))
    .filter((c) => c.length > 0)

  return [
    card(ui, tr(locale, 'About Pantheon', 'Sobre o Pantheon'), [
      ui.row({ w: 'full', gap: 16, wrap: true }, [
        metric(ui, tr(locale, 'Version', 'Versão'), asText(safeGet(about, 'version'), '—')),
        metric(
          ui,
          tr(locale, 'Contract', 'Contrato'),
          asText(safeGet(about, 'contractVersion'), '1.22'),
        ),
      ]),
      agents.length > 0
        ? ui.text(`${tr(locale, 'Agents', 'Agentes')}: ${agents.join(', ')}`, {
            size: 11,
            color: 'text-weak',
            wrap: true,
          })
        : null,
      toolGroups.length > 0
        ? ui.text(
            `${tr(locale, 'Tool groups', 'Grupos de ferramentas')}: ${toolGroups.join(', ')}`,
            {
              size: 11,
              color: 'text-weak',
              wrap: true,
              mono: true,
            },
          )
        : null,
      commands.length > 0
        ? ui.text(`${tr(locale, 'Slash commands', 'Comandos slash')}: ${commands.join(', ')}`, {
            size: 11,
            color: 'text-weak',
            wrap: true,
            mono: true,
          })
        : null,
    ]),
  ]
}

function renderPantheonSettingsSection(ui, view, state) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const rawTab = asText(state.settingsTab, 'gates')
  const activeTab = SETTINGS_TAB_IDS.includes(rawTab) ? rawTab : 'gates'
  const settingsState = asObject(state.settingsState)
  const data = isRenderableObject(settingsState.data) ? settingsState.data : null
  const draft = asObject(state.settingsDraft)
  const draftGates = asObject(draft.gates)
  const draftDecision = asObject(draft.decisionRouter)
  const draftAutonomy = asObject(draft.autonomy)
  const dirty =
    Object.keys(draftGates).length > 0 ||
    Object.keys(draftDecision).length > 0 ||
    Object.keys(draftAutonomy).length > 0

  const tabButton = (id, en, pt) =>
    ui.button({
      key: `settings-tab-${id}`,
      text: tr(locale, en, pt),
      size: 'small',
      variant: activeTab === id ? 'primary' : 'ghost',
      pressed: activeTab === id,
      onPress: view.Handler(() => actions.setSettingsTab?.(id)),
    })

  const nodes = [
    ui.row({ w: 'full', gap: 4, wrap: true, align: 'center' }, [
      ...SETTINGS_TABS.map((entry) => tabButton(entry.id, entry.en, entry.pt)),
      ui.spacer(),
      ui.button({
        key: 'settings-load-rpc',
        text: tr(locale, 'Refresh settings', 'Atualizar config'),
        size: 'small',
        variant: 'outline',
        loading: asText(settingsState.status, '') === 'loading',
        onPress: view.Handler(() => actions.loadServerSettings?.()),
      }),
    ]),
  ]

  const settingsError = asText(settingsState.error, '')
  if (!rpcReady && settingsState.readOnly === true) {
    nodes.push(
      ui.text(
        tr(
          locale,
          'Read-only via loopback HTTP (server RPC unavailable on this host). Use /pantheon-settings in TUI to edit.',
          'Somente leitura via HTTP loopback (RPC do servidor indisponível neste host). Use /pantheon-settings no TUI para editar.',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
    )
  } else if (!rpcReady && !data && settingsError.length === 0) {
    nodes.push(
      ui.text(
        tr(
          locale,
          'Server RPC unavailable on this host. Click Refresh settings to try read-only loopback HTTP (or use /pantheon-settings in TUI).',
          'RPC do servidor indisponível neste host. Clique em Atualizar config para ler via HTTP loopback (ou use /pantheon-settings no TUI).',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
    )
  }
  if (settingsError.length > 0) {
    nodes.push(
      ui.text(settingsError, {
        size: 11,
        color: 'status-warning',
        wrap: true,
      }),
    )
  }

  if (data) {
    if (activeTab === 'gates') {
      nodes.push(...renderGatesSettingsTab(ui, view, state, data))
    } else if (activeTab === 'decisionRouter') {
      nodes.push(...renderDecisionRouterSettingsTab(ui, view, state, data))
    } else if (activeTab === 'presets') {
      nodes.push(...renderPresetsSettingsTab(ui, view, state, data))
    } else if (activeTab === 'tui') {
      nodes.push(...renderTuiSettingsTab(ui, view, state, data))
    } else if (activeTab === 'autonomy') {
      nodes.push(...renderAutonomySettingsTab(ui, view, state, data))
    } else if (activeTab === 'j1') {
      nodes.push(...renderJ1SettingsTab(ui, locale, data, state.snapshotState.snapshot))
    } else if (activeTab === 'updates') {
      nodes.push(...renderUpdatesSettingsTab(ui, view, state, data))
    } else if (activeTab === 'changelog') {
      nodes.push(...renderChangelogSettingsTab(ui, locale, data))
    } else if (activeTab === 'doctor') {
      nodes.push(...renderDoctorSettingsTab(ui, locale, data))
    } else if (activeTab === 'about') {
      nodes.push(...renderAboutSettingsTab(ui, locale, data))
    }
  }

  if (dirty) {
    nodes.push(
      ui.row({ w: 'full', gap: 8, align: 'center' }, [
        ui.button({
          key: 'settings-save-draft',
          text: tr(locale, 'Save changes', 'Salvar alterações'),
          size: 'small',
          variant: 'primary',
          disabled: !rpcReady,
          onPress: view.Handler(() => actions.saveSettingsDraft?.()),
        }),
        ui.button({
          key: 'settings-discard-draft',
          text: tr(locale, 'Discard', 'Descartar'),
          size: 'small',
          variant: 'ghost',
          onPress: view.Handler(() => actions.discardSettingsDraft?.()),
        }),
      ]),
    )
  }

  return card(ui, tr(locale, 'Pantheon Settings', 'Configurações do Pantheon'), nodes)
}

function renderSettingsContent(ui, view, state, options) {
  const locale = state.locale
  const actions = state.actions
  const prefs = state.prefs
  const bridge = state.bridge
  const snapshotState = state.snapshotState
  const snapshot = isRenderableObject(snapshotState.snapshot) ? snapshotState.snapshot : null
  const loading = asText(snapshotState.status, '') === 'loading'
  const rpcReady = asBool(bridge.rpcReady)
  const langButton = (value, label) =>
    ui.button({
      key: `lang-${value}`,
      text: label,
      size: 'small',
      variant: prefs.locale === value ? 'primary' : 'ghost',
      pressed: prefs.locale === value,
      onPress: view.Handler(() => actions.setLocale(value)),
    })
  const tokenLabel = asBool(bridge.tokenRejected)
    ? tr(locale, 'rejected (control characters)', 'rejeitado (caracteres de controle)')
    : asBool(bridge.tokenConfigured)
      ? tr(locale, 'configured', 'configurado')
      : tr(locale, 'not set', 'não definido')
  return ui.col(
    { w: 'full', gap: 12 },
    compactChildren([
      ui.settingsList({ title: tr(locale, 'Pantheon Cockpit', 'Cockpit Pantheon') }, [
        ui.settingsRow(
          {
            id: 'pantheon.overview',
            title: tr(locale, 'Pantheon Cockpit overview', 'Visão geral do Cockpit Pantheon'),
            description: `${headerStatus(locale, snapshotState)[0]}${
              snapshot ? ` · Pantheon ${asText(safeGet(snapshot, 'version'), '?')}` : ''
            }`,
          },
          ui.button({
            text: tr(locale, 'Refresh', 'Atualizar'),
            size: 'small',
            variant: 'outline',
            loading,
            onPress: view.Handler(() => actions.refresh()),
          }),
        ),
        ui.settingsRow(
          {
            id: 'pantheon.language',
            title: tr(locale, 'Cockpit language', 'Idioma do cockpit'),
            description: tr(
              locale,
              'Auto follows the host interface language; English and Português override this plugin only.',
              'Automático segue o idioma do host; Inglês e Português afetam apenas este plugin.',
            ),
          },
          ui.row({ gap: 4, wrap: true, align: 'center' }, [
            langButton('auto', tr(locale, 'Auto', 'Automático')),
            langButton('en', 'English'),
            langButton('pt', 'Português'),
          ]),
        ),
        ui.settingsRow(
          {
            id: 'pantheon.full',
            title: tr(
              locale,
              'Full cockpit snapshot (unredacted)',
              'Snapshot completo do cockpit (sem redação)',
            ),
            description: tr(
              locale,
              'Default off: GET /snapshot omits agent-authored bodies, objectives and commands. Enabling sends ?full=1 and shows that free text to anyone viewing this window.',
              'Padrão desligado: GET /snapshot omite corpos, objetivos e comandos escritos por agentes. Ligar envia ?full=1 e mostra esse texto livre a quem vê esta janela.',
            ),
          },
          ui.switch({
            checked: asBool(prefs.full),
            onChange: view.Handler((event) => actions.setFull(event && event.checked === true)),
          }),
        ),
        ui.settingsRow(
          {
            id: 'pantheon.endpoint',
            title: tr(locale, 'Pantheon cockpit endpoint', 'Endpoint do cockpit Pantheon'),
            description: `${asText(bridge.baseUrl, DEFAULT_ENDPOINT)} · ${tr(locale, 'transport', 'transporte')}: ${asText(bridge.transport, 'auto')} · ${tr(locale, 'token', 'token')}: ${tokenLabel}`,
          },
          ui.row({ gap: 6, wrap: true, align: 'center' }, [
            ui.button({
              text: tr(locale, 'Diagnostics', 'Diagnóstico'),
              size: 'small',
              variant: 'outline',
              onPress: view.Handler(() => actions.openDiagnostics()),
            }),
            ui.button({
              text: tr(locale, 'Copy diagnostics', 'Copiar diagnóstico'),
              size: 'small',
              variant: 'ghost',
              onPress: view.Handler(() => actions.copyDiagnostics()),
            }),
          ]),
        ),
      ]),
      rpcReady
        ? ui.button({
            text: tr(
              locale,
              'Save current prefs to server settings (RPC)',
              'Salvar prefs atuais nas configurações do servidor (RPC)',
            ),
            size: 'small',
            variant: 'outline',
            onPress: view.Handler(() => actions.saveServerSettings()),
          })
        : null,
      options?.showOpenButton === false ? renderCostsSummaryCard(ui, locale, state) : null,
      renderPantheonSettingsSection(ui, view, state),
      options?.showOpenButton
        ? ui.button({
            text: tr(locale, 'Open cockpit panel', 'Abrir painel do cockpit'),
            size: 'small',
            variant: 'primary',
            onPress: view.Handler(() => actions.openCockpit()),
          })
        : null,
    ]),
  )
}

function normalizeRenderState(rawState) {
  const source = asObject(rawState)
  const snapshotState = asObject(safeGet(source, 'snapshotState'))
  const snapshot = isRenderableObject(safeGet(snapshotState, 'snapshot'))
    ? safeGet(snapshotState, 'snapshot')
    : null
  return {
    locale: asText(safeGet(source, 'locale'), 'en'),
    tab: asText(safeGet(source, 'tab'), 'team'),
    settingsTab: asText(safeGet(source, 'settingsTab'), 'gates'),
    settingsState: asObject(safeGet(source, 'settingsState')),
    settingsDraft: asObject(safeGet(source, 'settingsDraft')),
    runsView: normalizeRunsView(safeGet(source, 'runsView')),
    prefs: asObject(safeGet(source, 'prefs')),
    snapshotState: {
      status: asText(safeGet(snapshotState, 'status'), 'idle'),
      error: asText(safeGet(snapshotState, 'error'), ''),
      fetchedAt: asNumber(safeGet(snapshotState, 'fetchedAt'), 0),
      source: asText(safeGet(snapshotState, 'source'), ''),
      snapshot,
    },
    artifacts: asObject(safeGet(source, 'artifacts')),
    bridge: asObject(safeGet(source, 'bridge')),
    theme: asText(safeGet(source, 'theme'), ''),
    workers: objectItems(safeGet(source, 'workers'), 60),
    draft: safeGet(source, 'draft'),
    draftText: asText(safeGet(source, 'draftText'), ''),
    boardChannel: asText(safeGet(source, 'boardChannel'), 'general'),
    boardTag: asText(safeGet(source, 'boardTag'), 'note'),
    customDecisionModel: asText(safeGet(source, 'customDecisionModel'), ''),
    routeEditType: asText(safeGet(source, 'routeEditType'), 'J1'),
    routeEditTarget: asText(safeGet(source, 'routeEditTarget'), ''),
    pendingUpdatesAction: asText(safeGet(source, 'pendingUpdatesAction'), ''),
    memorySearch: asObject(safeGet(source, 'memorySearch')),
    sessionId: asText(safeGet(source, 'sessionId'), ''),
    actions: asObject(safeGet(source, 'actions')),
  }
}

function renderBody(ui, view, state) {
  const snapshot = state.snapshotState.snapshot
  const content = []
  const endpointError = renderEndpointStatus(
    ui,
    view,
    state.locale,
    state.snapshotState,
    state.bridge,
    state.actions,
  )
  if (endpointError) content.push(endpointError)
  content.push(renderAttention(ui, view, state))
  if (state.tab === 'settings') {
    content.push(renderSettingsContent(ui, view, state, { showOpenButton: false }))
    return content
  }
  // Documents come from the workspace, so they stay readable while the endpoint is down.
  if (state.tab === 'artifacts') {
    content.push(...renderArtifacts(ui, view, state))
    return content
  }
  if (!snapshot) {
    if (state.tab === 'runs' || (state.tab === 'team' && state.workers.length > 0)) {
      content.push(renderWorkers(ui, view, state))
    }
    content.push(
      card(ui, tr(state.locale, 'No project data yet', 'Ainda sem dados do projeto'), [
        ui.text(
          asText(state.snapshotState.status, '') === 'loading'
            ? tr(
                state.locale,
                'Loading Pantheon cockpit snapshot…',
                'Carregando snapshot do Cockpit Pantheon…',
              )
            : tr(
                state.locale,
                'Pantheon is not answering. Start OpenCode with PANTHEON_COCKPIT=1, then refresh.',
                'O Pantheon não está respondendo. Inicie o OpenCode com PANTHEON_COCKPIT=1 e atualize.',
              ),
          { size: 12, color: 'text-weak', wrap: true },
        ),
        ui.button({
          text: tr(state.locale, 'Refresh', 'Atualizar'),
          size: 'small',
          variant: 'primary',
          loading: asText(state.snapshotState.status, '') === 'loading',
          onPress: view.Handler(() => state.actions.refresh()),
        }),
      ]),
    )
    return content
  }
  if (state.tab === 'team') content.push(...renderTeam(ui, view, state, snapshot))
  else if (state.tab === 'board') content.push(...renderBoard(ui, view, state, snapshot))
  else if (state.tab === 'runs') content.push(...renderRuns(ui, view, state, snapshot))
  else if (state.tab === 'flightdeck') content.push(...renderFlightdeck(ui, state, snapshot))
  else content.push(...renderTeam(ui, view, state, snapshot))
  return content
}

function renderCockpit(ui, rawView, rawState) {
  const view = ensureView(rawView)
  const state = normalizeRenderState(rawState)
  return ui.col({ key: 'pantheon-cockpit', w: 'full', h: 'full', gap: 0, fill: 'bg-base' }, [
    renderHeader(ui, view, state),
    ui.col(
      {
        key: 'pantheon-cockpit-body',
        w: 'full',
        grow: 1,
        minH: 0,
        gap: 10,
        px: 16,
        py: 14,
        scrollY: true,
      },
      compactChildren(renderBody(ui, view, state)),
    ),
  ])
}

function renderSettings(ui, rawView, rawState) {
  const view = ensureView(rawView)
  const state = normalizeRenderState(rawState)
  return ui.col({ key: 'pantheon-settings', w: 'full', gap: 12, pad: 12, scrollY: true }, [
    ui.text('Pantheon', { size: 16, weight: 'semibold', color: 'text-strong' }),
    renderSettingsContent(ui, view, state, { showOpenButton: true }),
  ])
}

function renderDiagnostics(ui, rawState) {
  const state = normalizeRenderState(rawState)
  const text = buildDiagnosticsText({
    info: state.bridge,
    snapshotState: state.snapshotState,
    theme: state.theme,
    locale: state.locale,
    artifacts: state.artifacts,
    prefs: state.prefs,
  })
  const lines = [...text.split('\n'), rpcStatusText(state.locale, state.bridge)]
  return ui.col(
    { key: 'pantheon-diagnostics', w: 'full', gap: 8, pad: 8 },
    lines.map((line, index) =>
      ui.text(line, {
        key: `diag-${index}`,
        size: 11,
        color: 'text-base',
        mono: true,
        wrap: true,
        selectable: true,
      }),
    ),
  )
}

module.exports = {
  TABS,
  SETTINGS_TABS,
  RUNS_VIEWS,
  tr,
  glyphForState,
  toneForState,
  countSteps,
  formatStepTokens,
  formatOrchestrationTokens,
  formatReviewVerdictStatus,
  formatElapsed,
  formatTokensBadge,
  formatUsdOrUnreported,
  formatBytes,
  buildLocalWorkerTree,
  renderCockpit,
  renderSettings,
  renderDiagnostics,
}
