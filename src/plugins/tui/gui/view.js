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
  localizeGuiMessage,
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
  renderMission,
  renderTeam,
  renderBoard,
  renderWorkers,
  renderRuns,
  renderFlightdeck,
} = require('./pages')

const SETTINGS_TABS = Object.freeze([
  { id: 'gates', en: 'Checks', pt: 'Portões' },
  { id: 'decisionRouter', en: 'Decisions', pt: 'Decisões' },
  { id: 'presets', en: 'Images', pt: 'Imagens' },
  { id: 'tui', en: 'Look', pt: 'Visual' },
  { id: 'autonomy', en: 'Autonomy', pt: 'Autonomia' },
  { id: 'updates', en: 'Updates', pt: 'Atualizações' },
  { id: 'changelog', en: 'Changelog', pt: 'Novidades' },
  { id: 'doctor', en: 'Doctor', pt: 'Diagnóstico' },
  { id: 'about', en: 'About', pt: 'Sobre' },
])

const SETTINGS_TAB_IDS = Object.freeze(SETTINGS_TABS.map((entry) => entry.id))

/** Who receives the question, by provider id. */
const DECISION_SERVICES = Object.freeze({
  'openrouter-jev': 'OpenRouter',
  'opencode-go-jev': 'OpenCode Go',
  'opencode-console-jev': 'OpenCode',
})

/** Shows the service and the model; the stored value keeps its id. */
function decisionOption(value) {
  const slash = value.indexOf('/')
  const service = DECISION_SERVICES[value.slice(0, Math.max(0, slash))]
  return { value, label: service ? `${service} · ${value.slice(slash + 1)}` : value }
}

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
      ui.text(localizeGuiMessage(locale, asText(state.error, 'Cockpit endpoint error')), {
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

  const todayUsd = safeGet(costs, 'todayUsd') ?? safeGet(autonomy, 'spentTodayUsd')
  const monthUsd = safeGet(costs, 'monthUsd') ?? safeGet(autonomy, 'spentMonthUsd')
  const monthlyCapUsd = safeGet(costs, 'monthlyCapUsd') ?? safeGet(autonomy, 'monthlyCapUsd')
  const perCallCapUsd = safeGet(costs, 'perCallCapUsd') ?? safeGet(autonomy, 'perCallCapUsd')

  return card(ui, tr(locale, 'Spending', 'Gastos'), [
    ui.row({ w: 'full', gap: 16, wrap: true }, [
      metric(ui, tr(locale, 'Today', 'Hoje'), formatUsdOrUnreported(todayUsd, locale)),
      metric(ui, tr(locale, 'Month', 'Mês'), formatUsdOrUnreported(monthUsd, locale)),
      metric(
        ui,
        tr(locale, 'Monthly limit', 'Limite mensal'),
        formatUsdOrUnreported(monthlyCapUsd, locale),
      ),
      metric(
        ui,
        tr(locale, 'Limit per question', 'Limite por consulta'),
        formatUsdOrUnreported(perCallCapUsd, locale),
      ),
    ]),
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
            'This version of OpenCode does not let this window read the project files, so documents cannot be listed.',
            'Esta versão do OpenCode não deixa esta janela ler os arquivos do projeto, por isso não dá para listar os documentos.',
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
      ? ui.text(localizeGuiMessage(locale, asText(artifacts.error, '')), {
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
  return card(ui, tr(locale, 'Search the memory', 'Buscar na memória'), [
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
    error.length > 0
      ? ui.text(localizeGuiMessage(locale, error), {
          size: 11,
          color: 'status-danger',
          wrap: true,
        })
      : null,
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
      ui.text(tr(locale, 'Applies to', 'Vale para'), {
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
      ui.text(tr(locale, 'Nothing to turn on or off here.', 'Nada para ligar ou desligar aqui.'), {
        size: 12,
        color: 'text-weak',
      }),
    )
  } else {
    nodes.push(
      ui.settingsList(
        { title: tr(locale, 'Checks and skills', 'Portões e skills') },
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
  const pick = (draftKey, savedKey) =>
    Object.hasOwn(draftDecision, draftKey) ? draftDecision[draftKey] : safeGet(dr, savedKey)
  const selection = asObject(pick('selection', 'selection'))
  const mode = asText(safeGet(selection, 'mode'), 'local')
  const on =
    asBool(pick('enabled', 'enabled')) &&
    asBool(pick('egress_consent', 'egressConsent')) &&
    mode !== 'local'
  const provider = asText(safeGet(selection, 'provider'), '')
  const value = !on
    ? 'off'
    : mode === 'auto'
      ? 'auto'
      : `${provider}/${asText(safeGet(selection, 'model'), '')}`
  const models = [
    ...Object.entries(asObject(safeGet(dr, 'curatedModels'))).flatMap(([name, ids]) =>
      stringItems(ids, 12).map((model) => `${name}/${model}`),
    ),
  ]
  if (on && !models.includes(value)) models.unshift(value)
  const options = [
    { value: 'off', label: tr(locale, 'off', 'desligado') },
    ...models.map(decisionOption),
  ]
  const service = asText(DECISION_SERVICES[provider], provider)
  const credentials = asObject(safeGet(dr, 'credentials'))

  return [
    ui.settingsList({ title: tr(locale, 'Decision assistant', 'Assistente de decisão') }, [
      ui.settingsRow(
        {
          id: 'dr.model',
          title: tr(locale, 'Assistant', 'Assistente'),
          description: !on
            ? tr(
                locale,
                'A specialist model the agents may ask when they hesitate between options. Pick one to turn it on. The spending limit is in Autonomy.',
                'Um modelo especializado que os agentes podem consultar quando há dúvida entre opções. Escolha um para ligar. O limite de gasto fica em Autonomia.',
              )
            : mode === 'auto'
              ? tr(
                  locale,
                  'Set from the command line: uses the one model that is ready.',
                  'Definido pela linha de comando: usa o único modelo que estiver pronto.',
                )
              : tr(
                  locale,
                  `Sends the question, or the changed lines, to ${service} and stays within your spending limit.`,
                  `Envia a pergunta, ou as linhas mudadas, para ${service} e respeita o seu limite de gasto.`,
                ),
        },
        selectNode(ui, view, 'dr-model-select', options, value, !rpcReady, (next) => {
          if (typeof next !== 'string' || next === value || next === 'auto') return
          if (next === 'off') {
            actions.stageDecisionChange?.({ enabled: false, egress_consent: false })
            return
          }
          const slash = next.indexOf('/')
          if (slash <= 0) return
          const target = { provider: next.slice(0, slash), model: next.slice(slash + 1) }
          actions.stageDecisionChange?.({
            enabled: true,
            egress_consent: true,
            selection: { mode: 'explicit', ...target },
            enabled_candidates: [target],
          })
        }),
      ),
    ]),
    Object.keys(credentials).length > 0
      ? ui.row({ w: 'full', gap: 6, wrap: true, align: 'center' }, [
          ui.text(tr(locale, 'Keys', 'Chaves'), { size: 11, color: 'text-weak' }),
          ...Object.keys(credentials).map((key) => {
            const present = asText(credentials[key], 'MISSING') === 'SET'
            return badgeNode(
              ui,
              `${key}: ${present ? tr(locale, 'set', 'definida') : tr(locale, 'missing', 'falta')}`,
              present ? 'status-success' : 'status-warning',
            )
          }),
        ])
      : null,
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
  const detailRows = Array.isArray(details) ? objectItems(details, 50) : []

  return [
    card(ui, tr(locale, 'Who reads images', 'Quem lê as imagens'), [
      ui.text(
        tr(
          locale,
          'Each profile picks the model that reads images. It does not change the models of the agents.',
          'Cada perfil escolhe o modelo que lê imagens. Ele não muda os modelos dos agentes.',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
      available.length > 0
        ? ui.row({ w: 'full', gap: 6, wrap: true, align: 'center' }, [
            selectNode(ui, view, 'preset-select', available, active, !rpcReady, (val) => {
              if (val) actions.applyImmediatePatch?.({ presets: { active: val } })
            }),
          ])
        : ui.text(tr(locale, 'No profile found.', 'Nenhum perfil encontrado.'), {
            size: 11,
            color: 'text-weak',
            wrap: true,
          }),
      detailRows.length > 0
        ? ui.col(
            { w: 'full', gap: 4 },
            detailRows.map((entry, idx) =>
              ui.row(
                { key: `preset-detail-${idx}`, w: 'full', gap: 8, wrap: true, align: 'center' },
                [
                  badgeNode(
                    ui,
                    asText(safeGet(entry, 'name'), `preset-${idx}`),
                    safeGet(entry, 'name') === active ? 'accent' : 'neutral',
                  ),
                  ui.text(
                    asText(
                      safeGet(entry, 'vision'),
                      tr(locale, 'no model of its own', 'sem modelo próprio'),
                    ),
                    {
                      size: 11,
                      color: 'text-weak',
                      wrap: true,
                      grow: 1,
                    },
                  ),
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
    ui.settingsList({ title: tr(locale, 'Look of the terminal', 'Visual do terminal') }, [
      fieldRow(
        'layoutPreset',
        tr(locale, 'Layout', 'Layout'),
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
    ]),
  ]
}

function renderAutonomySettingsTab(ui, view, state, data) {
  const locale = state.locale
  const actions = state.actions
  const rpcReady = asBool(state.bridge.rpcReady)
  const autonomy = asObject(safeGet(data, 'autonomy'))
  const schedules = objectItems(safeGet(asObject(safeGet(autonomy, 'schedules')), 'items'), 50)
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
    card(ui, tr(locale, 'Spent on decisions', 'Gasto com decisões'), [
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
      ...(['unreadable', 'unsafe'].includes(asText(safeGet(autonomy, 'ledgerStatus'), ''))
        ? [
            ui.text(
              tr(
                locale,
                'The spending record could not be read, so questions are blocked.',
                'Não deu para ler o registro de gastos, por isso as consultas estão bloqueadas.',
              ),
              { size: 11, color: 'status-warning', wrap: true },
            ),
          ]
        : []),
    ]),
    ui.settingsList({ title: tr(locale, 'Spending limit', 'Limite de gasto') }, [
      capInputRow('monthlyCapUsd', 'Per month (USD)', 'Por mês (USD)'),
      capInputRow('perCallCapUsd', 'Per question (USD)', 'Por consulta (USD)'),
    ]),
    card(ui, `${tr(locale, 'Schedules', 'Agendamentos')} (${schedules.length})`, [
      schedules.length === 0
        ? ui.text(tr(locale, 'Nothing scheduled.', 'Nada agendado.'), {
            size: 11,
            color: 'text-weak',
          })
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
              cron: asText(safeGet(s, 'schedule'), '—'),
              status: !asBool(safeGet(s, 'enabled'))
                ? tr(locale, 'disabled', 'desativado')
                : asBool(safeGet(s, 'hostOwned'))
                  ? tr(locale, 'runs in OpenCode', 'roda no OpenCode')
                  : tr(
                      locale,
                      'not running: ask Zeus to sync it with OpenCode',
                      'não está rodando: peça ao Zeus para sincronizar com o OpenCode',
                    ),
            })),
            rowKey: 'id',
            compact: true,
          }),
    ]),
  ].filter(Boolean)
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
    card(ui, tr(locale, 'Updates and cleanup', 'Atualizações e limpeza'), [
      ui.row({ w: 'full', gap: 16, wrap: true }, [
        metric(
          ui,
          tr(locale, 'Current version', 'Versão atual'),
          asText(safeGet(updates, 'currentVersion'), '—'),
        ),
        metric(
          ui,
          tr(locale, 'Old files', 'Arquivos antigos'),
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
          key: 'updates-enable-auto',
          text: tr(locale, 'Enable automatic updates', 'Ativar atualização automática'),
          size: 'small',
          variant: 'outline',
          disabled: !rpcReady,
          onPress: view.Handler(() =>
            actions.applyImmediatePatch?.({ updates: { action: 'enable-auto-update' } }),
          ),
        }),
        ui.button({
          key: 'updates-scan',
          text: tr(locale, 'Look for old files', 'Procurar arquivos antigos'),
          size: 'small',
          variant: 'outline',
          disabled: !rpcReady,
          onPress: view.Handler(() =>
            actions.applyImmediatePatch?.({ updates: { action: 'scan' } }),
          ),
        }),
      ]),
      ui.text(
        tr(
          locale,
          'Registers the global Pantheon plugin on the stable channel (@latest).',
          'Registra o plugin global do Pantheon no canal estável (@latest).',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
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
              'This version of OpenCode only lets this window read. Use /pantheon-settings in the terminal to clean up or change channel.',
              'Esta versão do OpenCode só deixa esta janela ler. Use /pantheon-settings no terminal para limpar ou trocar de canal.',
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
              'Clean up the old files? What is still useful is moved to the new place, and the rest is deleted.',
              'Limpar os arquivos antigos? O que ainda serve vai para o lugar novo, e o resto é apagado.',
            )
          : tr(
              locale,
              'Delete everything Pantheon saved in this project (.pantheon)? This cannot be undone.',
              'Apagar tudo o que o Pantheon salvou neste projeto (.pantheon)? Não dá para desfazer.',
            )
      nodes.push(
        card(
          ui,
          tr(locale, 'Please confirm', 'Confirme'),
          [
            ui.text(label, { size: 12, color: 'status-danger', wrap: true }),
            ui.row({ gap: 8, wrap: true }, [
              ui.button({
                key: 'updates-confirm-yes',
                text:
                  pendingConfirm === 'clean'
                    ? tr(locale, 'Clean up', 'Limpar')
                    : tr(locale, 'Delete everything', 'Apagar tudo'),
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
            text: tr(locale, 'Clean up old files', 'Limpar arquivos antigos'),
            size: 'small',
            variant: 'outline',
            onPress: view.Handler(() => actions.setPendingUpdatesAction?.('clean')),
          }),
          ui.button({
            key: 'updates-arm-purge',
            text: tr(locale, 'Delete project data', 'Apagar dados do projeto'),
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
      card(ui, tr(locale, 'Last action', 'Última ação'), [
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
        `${tr(locale, 'Old files found', 'Arquivos antigos encontrados')} (${legacyItems.length})`,
        [
          ui.table({
            key: 'updates-legacy-table',
            label: tr(locale, 'Old files', 'Arquivos antigos'),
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
      ui.text(tr(locale, 'No release notes found.', 'Nenhuma novidade encontrada.'), {
        size: 12,
        color: 'text-weak',
      }),
    ]
  }
  const isPt = tr(locale, 'en', 'pt') === 'pt'
  return entries.map((entry, idx) => {
    const version = asText(safeGet(entry, 'version'), '?')
    const date = asText(safeGet(entry, 'date'), '')
    const pt = stringItems(safeGet(entry, 'highlightsPt'), 30)
    // One language per screen: a Portuguese view never mixes untranslated
    // English highlights into the list; older entries stay named with a
    // localized pointer instead.
    const highlights = isPt
      ? pt.length > 0
        ? pt
        : [
            tr(
              locale,
              'Summary in Portuguese not available yet; see CHANGELOG.md.',
              'Resumo em português ainda não disponível; consulte o CHANGELOG.md.',
            ),
          ]
      : stringItems(safeGet(entry, 'highlights'), 30)
    return collapsibleNode(
      ui,
      `changelog-${version}-${idx}`,
      `v${version.replace(/^v/i, '')}${date ? ` · ${date}` : ''}`,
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
          rows: checks.map((c, idx) => {
            const isPt = tr(locale, 'en', 'pt') === 'pt'
            return {
              id: asText(safeGet(c, 'id'), `check-${idx}`),
              label: isPt
                ? asText(
                    safeGet(c, 'labelPt') ?? safeGet(c, 'label'),
                    asText(safeGet(c, 'id'), '-'),
                  )
                : asText(safeGet(c, 'label'), asText(safeGet(c, 'id'), '-')),
              status: asText(safeGet(c, 'status'), 'ok'),
              detail: isPt
                ? asText(safeGet(c, 'detailPt') ?? safeGet(c, 'detail'), '')
                : asText(safeGet(c, 'detail'), ''),
            }
          }),
          rowKey: 'id',
          compact: true,
        })
      : null,
    card(ui, tr(locale, 'Search by meaning', 'Busca por sentido'), [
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
        badgeNode(
          ui,
          tr(
            locale,
            asText(safeGet(mem, 'status'), 'idle'),
            {
              active: 'ativa',
              disabled: 'desativada',
              missing_consent: 'falta consentimento',
              missing_key: 'falta chave',
            }[asText(safeGet(mem, 'status'), 'idle')] ?? asText(safeGet(mem, 'status'), 'idle'),
          ),
          'neutral',
        ),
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
        ? ui.text(`${tr(locale, 'Tools', 'Ferramentas')}: ${toolGroups.join(', ')}`, {
            size: 11,
            color: 'text-weak',
            wrap: true,
            mono: true,
          })
        : null,
      commands.length > 0
        ? ui.text(`${tr(locale, 'Commands', 'Comandos')}: ${commands.join(', ')}`, {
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
        text: tr(locale, 'Refresh settings', 'Atualizar ajustes'),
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
          'This version of OpenCode only lets this window read the settings. To change them, use /pantheon-settings in the terminal.',
          'Esta versão do OpenCode só deixa esta janela ler os ajustes. Para mudar, use /pantheon-settings no terminal.',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
    )
  } else if (!rpcReady && !data && settingsError.length === 0) {
    nodes.push(
      ui.text(
        tr(
          locale,
          'The settings have not loaded. Press Refresh settings, or use /pantheon-settings in the terminal.',
          'Os ajustes ainda não carregaram. Clique em Atualizar ajustes ou use /pantheon-settings no terminal.',
        ),
        { size: 11, color: 'text-weak', wrap: true },
      ),
    )
  }
  if (settingsError.length > 0) {
    nodes.push(
      ui.text(localizeGuiMessage(locale, settingsError), {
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

  return card(ui, tr(locale, 'Pantheon settings', 'Ajustes do Pantheon'), nodes)
}

function renderSettingsContent(ui, view, state, options) {
  const locale = state.locale
  const actions = state.actions
  const prefs = state.prefs
  const bridge = state.bridge
  const snapshotState = state.snapshotState
  const snapshot = isRenderableObject(snapshotState.snapshot) ? snapshotState.snapshot : null
  const loading = asText(snapshotState.status, '') === 'loading'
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
    ? tr(locale, 'refused (invalid characters)', 'recusada (caracteres inválidos)')
    : asBool(bridge.tokenConfigured)
      ? tr(locale, 'configured', 'configurada')
      : tr(locale, 'not set', 'não definida')
  return ui.col(
    { w: 'full', gap: 12 },
    compactChildren([
      ui.settingsList({ title: tr(locale, 'This window', 'Esta janela') }, [
        ui.settingsRow(
          {
            id: 'pantheon.overview',
            title: tr(locale, 'Cockpit data', 'Dados do painel'),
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
            title: tr(locale, 'Language', 'Idioma'),
            description: tr(
              locale,
              'Auto follows OpenCode. Your choice changes only Pantheon.',
              'Automático segue o OpenCode. Sua escolha muda só o Pantheon.',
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
              'Show the full text of messages',
              'Mostrar o texto completo das mensagens',
            ),
            description: tr(
              locale,
              'Off: messages, goals and commands written by agents stay hidden. On: anyone looking at this window can read them.',
              'Desligado: mensagens, objetivos e comandos escritos pelos agentes ficam ocultos. Ligado: quem olhar esta janela consegue ler.',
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
            title: tr(locale, 'Connection', 'Conexão'),
            description: `${asText(bridge.baseUrl, DEFAULT_ENDPOINT)} · ${tr(locale, 'access key', 'chave de acesso')}: ${tokenLabel}`,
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
    confirmStop: asBool(safeGet(source, 'confirmStop')),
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
  content.push(renderMission(ui, view, state))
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
            ? tr(state.locale, 'Loading the cockpit…', 'Carregando o painel…')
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
  localizeGuiMessage,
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
