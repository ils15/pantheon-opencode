// biome-ignore-all lint/suspicious/noExplicitAny: OpenCode exposes its TUI API at runtime.
// biome-ignore-all lint/a11y/noStaticElementInteractions: TUI elements, not DOM
/** @jsxImportSource @opentui/solid */

/**
 * cockpit.tsx — cockpit shell: state, keyboard, header, tabs and footer. The pages live in
 * `cockpit-pages.tsx`; colors and blocks in `cockpit-ui.tsx`; wording in `cockpit-view-model.ts`.
 */

import type { Context, WindowRoute } from '@opencode/plugin/tui/context'
import { useTerminalDimensions } from '@opentui/solid'
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { CockpitDiagnostics } from './cockpit-diagnostics'
import {
  ATTENTION_ROWS,
  type CockpitPageProps,
  formatCost,
  OverviewPage,
  rowId,
  STEP_ROWS,
  StepsPage,
  TeamPage,
  WORKER_ROWS,
} from './cockpit-pages'
import {
  attentionItemKey,
  buildCockpitSnapshot,
  buildSubagentTree,
  type CockpitChildEntry,
  type CockpitLogEntry,
  type CockpitTabId,
  clearResolvedAlerts,
  clipText,
  isAttentionItemResolved,
  missionRoot,
  type RowSelection,
  resolveAttentionTarget,
  selectedIndex,
  writeCockpitReplayArtifact,
} from './cockpit-state.ts'
import { createCockpitPalette } from './cockpit-ui'
import { hasLiveMission, missionNotice, stopQuestion } from './cockpit-view-model.ts'
import { pauseMission, requestMissionCancel, requestMissionResume } from './mission-state.ts'
import { handleMouseClick, stopMouseEvent } from './mouse-click'
import { ellipsizeEnd, ellipsizeSettingsValue } from './pantheon-settings-state.ts'
import { cockpitLimits, useProviderLimits } from './provider-limits.ts'
import { resolveLanguage } from './settings-i18n'
import { cellWidth } from './sidebar-width.ts'
import { tuiPrefs } from './tui-prefs'

const ROUTE_NAME = 'pantheon.cockpit'
const ROUTE_MODE = 'pantheon-cockpit'
const TABS: ReadonlyArray<{ readonly id: CockpitTabId; readonly en: string; readonly pt: string }> =
  [
    { id: 'overview', en: 'Overview', pt: 'Visão geral' },
    { id: 'team', en: 'Team', pt: 'Equipe' },
    { id: 'flightdeck', en: 'Steps', pt: 'Etapas' },
  ]

let routerReady = false
let cockpitController:
  | {
      setTab: (id: CockpitTabId) => void
      nextTab: () => void
      prevTab: () => void
      moveRow: (delta: number) => void
      scroll: (pages: number) => void
      scrollTo: (edge: 'top' | 'bottom') => void
      openWorker: () => void
      openWaiting: () => void
      toggleDetail: () => void
      toggleTreeView: () => void
      toggleDeepwork: () => void
      toggleDiagnostics: () => void
      clearResolved: () => void
      togglePause: () => void
      stopAll: () => void
      openArtifacts: () => void
      exportReplay: () => void
      refresh: () => void
      close: () => void
    }
  | undefined
const [cockpitOpen, setCockpitOpen] = createSignal(false)
/** Tab the next mount starts on (set by `openPantheonCockpit`, consumed once). */
let pendingInitialTab: CockpitTabId = 'overview'

/** Live data the host-aware layer (index.tsx) feeds the cockpit. Injected so
 *  the cockpit reuses the exact collectors the sidebar and Dispatch panel use
 *  (V2 `session.family` / `session.message.list`) instead of its own copy. */
export interface CockpitTelemetry {
  readonly title?: string
  readonly modelName?: string
  readonly contextTokens: number
  readonly contextWindow: number
  readonly sessionCost?: number
}

export interface CockpitProviders {
  readonly children?: (context: any, sessionID: string | undefined) => CockpitChildEntry[]
  readonly telemetry?: (context: any, sessionID: string | undefined) => CockpitTelemetry
  readonly openArtifacts?: (initialArtifactId?: string) => void
  readonly openSession?: (sessionID: string) => void
}

let cockpitProviders: CockpitProviders = {}

function collectHostLogs(): CockpitLogEntry[] {
  const g = globalThis as { __pantheonCockpitLogs?: CockpitLogEntry[] }
  if (!Array.isArray(g.__pantheonCockpitLogs)) return []
  return g.__pantheonCockpitLogs
}

function safeChildren(context: any, sessionID: string | undefined): CockpitChildEntry[] {
  try {
    return cockpitProviders.children?.(context, sessionID) ?? []
  } catch {
    return []
  }
}

function safeTelemetry(context: any, sessionID: string | undefined): CockpitTelemetry {
  try {
    const t = cockpitProviders.telemetry?.(context, sessionID)
    if (t) return t
  } catch {
    /* fall through */
  }
  return { contextTokens: 0, contextWindow: 0 }
}

/** Session title and model for the header, within `width` cells. The model gives way first. Pure. */
export function formatCockpitHeader(
  sessionTitle: string,
  modelName: string,
  width: number,
): { readonly title: string; readonly model: string } {
  const budget = Math.max(8, Math.floor(width))
  const title = ellipsizeEnd(sessionTitle, Math.max(8, Math.floor(budget * 0.65)))
  const left = budget - cellWidth(title) - 2
  const short = modelName.includes('/')
    ? modelName.slice(modelName.lastIndexOf('/') + 1)
    : modelName
  return { title, model: !short || left < 8 ? '' : ellipsizeSettingsValue(short, left) }
}

export function CockpitView(props: {
  readonly context: any
  readonly workspaceDir: string
  readonly sessionID?: string
  readonly onClose: () => void
}) {
  const lang = () => resolveLanguage(tuiPrefs().layout?.language)
  const isPt = () => lang() === 'pt-BR'
  const reading = useProviderLimits(
    props.context,
    () => props.workspaceDir,
    () => tuiPrefs().sidebar.blocks.limits,
  )
  const limits = () => cockpitLimits(reading.providers(), reading.now(), isPt())
  const [tab, setTab] = createSignal<CockpitTabId>(pendingInitialTab)
  pendingInitialTab = 'overview'
  const [selection, setSelection] = createSignal<RowSelection>({ index: 0 })
  const [showDetail, setShowDetail] = createSignal(false)
  /** Subagent view mode on Team tab: flat Gantt list vs nested tree + execution waves. */
  const [teamView, setTeamView] = createSignal<'flat' | 'tree'>('flat')
  /** Slug of the expanded Deepwork plan (click or press `d` to cycle/expand/collapse). */
  const [expandedDeepwork, setExpandedDeepwork] = createSignal<string | null>(null)
  /** Attention item keys cleared after resolving (#605). Active unresolved alerts are never cleared. */
  const [clearedAlertKeys, setClearedAlertKeys] = createSignal<ReadonlySet<string>>(new Set())
  const [alertNotice, setAlertNotice] = createSignal<string | null>(null)
  /** Events, telemetry, traces and audit stay closed until asked for. */
  const [diagnosticsOpen, setDiagnosticsOpen] = createSignal(false)
  /** The user pressed stop once; the next press does it. */
  const [confirmStop, setConfirmStop] = createSignal(false)
  const [exportNote, setExportNote] = createSignal<string | null>(null)
  const [tick, setTick] = createSignal(0)
  const ui = createCockpitPalette(props.context, () => (termRows() ?? 40) < 24)
  const { sym, noColor } = ui
  let scrollRef: any
  let dims: (() => { width: number; height: number }) | undefined
  try {
    dims = useTerminalDimensions()
  } catch {
    dims = undefined
  }
  /** Terminal columns; 100 when the host does not report them. */
  const cols = () => dims?.().width ?? 100
  /** Terminal rows; undefined when unknown, and then the body keeps its natural height. */
  const termRows = () => dims?.().height
  /** Usable inner width inside the 2-cell horizontal padding. */
  const innerWidth = () => Math.max(20, Math.min(120, cols() - 4))
  const footerHint = () => {
    const pt = isPt()
    const team = tab() === 'team'
    const steps = tab() === 'flightdeck'
    if (confirmStop()) {
      return pt ? 's parar tudo   esc voltar' : 's stop everything   esc go back'
    }
    const live = hasLiveMission(missionCounts())
    const hints = [
      pt ? 'esc sair' : 'esc close',
      ...(snapshot().mission?.paused
        ? [pt ? 'p retomar' : 'p resume']
        : live
          ? [pt ? 'p pausar' : 'p pause']
          : []),
      ...(live ? [pt ? 's parar tudo' : 's stop all'] : []),
      pt ? '1-3 telas' : '1-3 pages',
      pt ? `${sym('↑↓', 'jk')} mover` : `${sym('↑↓', 'jk')} move`,
      tab() === 'overview'
        ? pt
          ? 'enter abrir documento'
          : 'enter open document'
        : pt
          ? 'enter detalhes'
          : 'enter details',
      ...(team && snapshot().team.waitingCount > 0
        ? [pt ? 'w responder quem espera' : 'w answer who waits']
        : []),
      ...(team ? [pt ? 'o abrir conversa' : 'o open session'] : []),
      ...(team ? [pt ? 't árvore' : 't tree'] : []),
      ...(steps ? [pt ? 'd plano' : 'd plan', pt ? 'v diagnóstico' : 'v diagnostics'] : []),
      ...(steps ? [pt ? 'x exportar' : 'x export'] : []),
      pt ? 'a documentos' : 'a documents',
    ]
    // Most useful first; whatever does not fit is left out whole instead of cut mid-word.
    let line = ''
    const sep = '   '
    for (const hint of hints) {
      const candidate = line ? `${line}${sep}${hint}` : hint
      if (cellWidth(candidate) > innerWidth()) break
      line = candidate
    }
    return line
  }

  const activeSid = () =>
    props.sessionID ??
    (props.context?.ui?.router?.current?.()?.type === 'session'
      ? props.context.ui.router.current().sessionID
      : undefined)

  // One read of the stores per tick: the view asks for the snapshot dozens of times per frame.
  const snapshot = createMemo(() => {
    tick()
    const sid = activeSid()
    const telemetry = safeTelemetry(props.context, sid)
    return buildCockpitSnapshot({
      workspaceDir: props.workspaceDir,
      sessionTitle: telemetry.title,
      modelName: telemetry.modelName,
      contextTokens: telemetry.contextTokens,
      contextWindow: telemetry.contextWindow,
      sessionCost: telemetry.sessionCost,
      children: safeChildren(props.context, sid),
      events: collectHostLogs(),
      isPt: isPt(),
      ascii: noColor(),
      now: Date.now(),
    })
  })

  const visibleAttention = createMemo(() => {
    const cleared = clearedAlertKeys()
    return snapshot().attention.filter((item) => !cleared.has(attentionItemKey(item)))
  })
  const resolvedAttentionCount = createMemo(
    () =>
      visibleAttention().filter((item) =>
        isAttentionItemResolved(item, {
          steps: snapshot().flightdeck.steps,
          children: snapshot().team.rows,
        }),
      ).length,
  )
  /** Whoever works now, and the steps still to do. */
  const missionCounts = () => {
    const { stepSummary: s } = snapshot().flightdeck
    return {
      running: snapshot().team.activeCount,
      open: s.inProgress + s.pending + s.blocked + s.interrupted,
    }
  }
  const changeMission = (change: () => unknown) => {
    setConfirmStop(false)
    try {
      change()
    } catch {
      setExportNote('mission_failed')
    }
    setTick((t) => t + 1)
  }
  const missionLine = (): { readonly text: string; readonly color: any } | undefined => {
    if (confirmStop()) return { text: stopQuestion(missionCounts(), isPt()), color: ui.error() }
    const resumeRequest = snapshot().mission?.resumeRequest
    if (resumeRequest && resumeRequest.status !== 'resumed') {
      if (resumeRequest.status === 'superseded' || resumeRequest.status === 'invalid') {
        return {
          text: isPt()
            ? 'Retomada ignorada; a missão continua pausada.'
            : 'Resume request was ignored; the mission remains paused.',
          color: ui.error(),
        }
      }
      if (resumeRequest.status === 'manual_recovery') {
        return {
          text:
            resumeRequest.detail ??
            (isPt()
              ? 'Recuperação manual necessária; a missão continua pausada.'
              : 'Manual recovery required; the mission remains paused.'),
          color: ui.error(),
        }
      }
      if (resumeRequest.status === 'failed') {
        return {
          text: isPt()
            ? 'Falha na recuperação; a missão continua pausada.'
            : 'Recovery failed; the mission remains paused.',
          color: ui.error(),
        }
      }
      return {
        text: isPt() ? 'Reconciliando lote pendente…' : 'Reconciling pending batch…',
        color: ui.warning(),
      }
    }
    const text = missionNotice(snapshot().mission, missionCounts(), Date.now(), isPt())
    return text ? { text, color: ui.warning() } : undefined
  }
  const teamTree = createMemo(() => buildSubagentTree(snapshot().team.rows, { ascii: noColor() }))

  /** Ids of the rows the arrows can reach on this tab, in drawn order. */
  const rowKeys = (): string[] => {
    const snap = snapshot()
    if (tab() === 'team') {
      const workerCount =
        teamView() === 'tree'
          ? Math.min(WORKER_ROWS, teamTree().flat.length)
          : Math.min(WORKER_ROWS, snap.team.rows.length)
      const workerKeys =
        teamView() === 'tree'
          ? teamTree()
              .flat.slice(0, workerCount)
              .map((node) => node.entry.id)
          : snap.team.rows.slice(0, workerCount).map((r) => r.id)
      const attnKeys = visibleAttention()
        .slice(0, ATTENTION_ROWS)
        .map((item) => `attn:${attentionItemKey(item)}`)
      return [...workerKeys, ...attnKeys]
    }
    if (tab() === 'flightdeck') {
      return snap.flightdeck.steps.slice(0, STEP_ROWS).map((s) => s.stepKey)
    }
    return snap.overview.recentArtifacts.map((a) => a.id)
  }
  const selectedRow = createMemo(() => selectedIndex(rowKeys(), selection()))
  const setSelectedRow = (index: number) => setSelection({ index, key: rowKeys()[index] })
  // Pin what is highlighted, so a re-sorted list moves the highlight instead of what `o` opens.
  createEffect(() => {
    const index = selectedRow()
    if (rowKeys()[index] !== selection().key) setSelectedRow(index)
  })

  const jumpToAttentionItem = (
    item: typeof snapshot extends () => { attention: readonly (infer A)[] } ? A : never,
  ) => {
    const target = resolveAttentionTarget(item, snapshot().team.rows)
    if (target.kind === 'step') {
      cockpitController?.setTab('flightdeck')
      const idx = snapshot().flightdeck.steps.findIndex((s) => s.stepKey === target.stepKey)
      if (idx >= 0) {
        setSelection({ index: idx, key: target.stepKey })
        setShowDetail(true)
        scrollRef?.scrollChildIntoView?.(rowId(idx))
      }
      return
    }
    if (target.kind === 'session') {
      cockpitProviders.openSession?.(target.sessionID)
      return
    }
    cockpitController?.setTab(target.tab)
  }

  onMount(() => {
    setCockpitOpen(true)
    let popMode: (() => void) | undefined
    try {
      popMode = props.context?.keymap?.mode?.push?.(ROUTE_MODE)
    } catch {
      /* ignore */
    }
    const timer = setInterval(() => setTick((t) => t + 1), 1500)
    cockpitController = {
      setTab: (id) => {
        setTab(id)
        setSelection({ index: 0 })
        scrollRef?.scrollTo?.(0)
      },
      scroll: (pages) => scrollRef?.scrollBy?.(pages, 'viewport'),
      scrollTo: (edge) => scrollRef?.scrollTo?.(edge === 'top' ? 0 : Number.MAX_SAFE_INTEGER),
      openWorker: () => {
        const row = tab() === 'team' ? snapshot().team.rows[selectedRow()] : undefined
        if (row) cockpitProviders.openSession?.(row.id)
      },
      openWaiting: () => {
        const row = snapshot().team.rows.find(
          (r) => r.attention === 'permission' || r.attention === 'question',
        )
        if (row) cockpitProviders.openSession?.(row.id)
      },
      nextTab: () => {
        const idx = TABS.findIndex((t) => t.id === tab())
        const next = TABS[(idx + 1) % TABS.length]
        if (next) cockpitController?.setTab(next.id)
      },
      prevTab: () => {
        const idx = TABS.findIndex((t) => t.id === tab())
        const prev = TABS[(idx - 1 + TABS.length) % TABS.length]
        if (prev) cockpitController?.setTab(prev.id)
      },
      moveRow: (delta) => {
        const next = selectedRow() + delta
        // Past either end of the list the arrows scroll the page, so nothing below is out of reach.
        if (next < 0 || next >= rowKeys().length) {
          scrollRef?.scrollBy?.(delta * 2)
          return
        }
        setSelectedRow(next)
        scrollRef?.scrollChildIntoView?.(rowId(next))
      },
      toggleDetail: () => {
        if (tab() === 'overview') {
          cockpitController?.openArtifacts()
          return
        }
        if (tab() === 'team') {
          const selKey = rowKeys()[selectedRow()]
          if (selKey?.startsWith('attn:')) {
            const targetKey = selKey.slice('attn:'.length)
            const item = visibleAttention().find((a) => attentionItemKey(a) === targetKey)
            if (item) {
              jumpToAttentionItem(item)
              return
            }
          }
        }
        setShowDetail((v) => !v)
      },
      toggleTreeView: () => {
        setTeamView((v) => (v === 'flat' ? 'tree' : 'flat'))
        setSelection({ index: 0 })
      },
      toggleDeepwork: () => {
        const plans = snapshot().deepwork?.plans ?? []
        if (tab() !== 'flightdeck') {
          cockpitController?.setTab('flightdeck')
          setExpandedDeepwork(plans[0]?.slug ?? null)
          return
        }
        if (plans.length === 0) {
          setExpandedDeepwork(null)
          return
        }
        const cur = expandedDeepwork()
        if (!cur) {
          setExpandedDeepwork(plans[0]?.slug ?? null)
          return
        }
        const idx = plans.findIndex((p) => p.slug === cur)
        setExpandedDeepwork(
          idx >= 0 && idx + 1 < plans.length ? (plans[idx + 1]?.slug ?? null) : null,
        )
      },
      toggleDiagnostics: () => {
        if (tab() !== 'flightdeck') cockpitController?.setTab('flightdeck')
        setDiagnosticsOpen((open) => !open)
      },
      clearResolved: () => {
        const result = clearResolvedAlerts(visibleAttention(), {
          steps: snapshot().flightdeck.steps,
          children: snapshot().team.rows,
        })
        if (result.clearedKeys.length === 0) {
          setAlertNotice(isPt() ? '0 alertas resolvidos' : '0 resolved alerts')
          return
        }
        setClearedAlertKeys((prev) => {
          const next = new Set(prev)
          for (const k of result.clearedKeys) next.add(k)
          return next
        })
        setAlertNotice(
          isPt()
            ? `${result.clearedKeys.length} alerta(s) resolvido(s) limpo(s)`
            : `Cleared ${result.clearedKeys.length} resolved alert(s)`,
        )
      },
      openArtifacts: () => {
        if (!cockpitProviders.openArtifacts) return
        const snap = snapshot()
        const first =
          tab() === 'overview' ? snap.overview.recentArtifacts[selectedRow()] : undefined
        cockpitProviders.openArtifacts(first?.id)
      },
      exportReplay: () => {
        try {
          const relPath = writeCockpitReplayArtifact(props.workspaceDir, snapshot())
          setExportNote(relPath)
          setTick((t) => t + 1)
        } catch {
          setExportNote('export_failed')
        }
      },
      refresh: () => setTick((t) => t + 1),
      togglePause: () => {
        const root = missionRoot(props.workspaceDir)
        if (snapshot().mission?.paused) {
          const request = requestMissionResume(root, props.workspaceDir)
          if (!request) setExportNote('mission_failed')
          setAlertNotice(null)
          setTick((t) => t + 1)
          return
        }
        changeMission(() => hasLiveMission(missionCounts()) && pauseMission(root, 'user'))
      },
      stopAll: () => {
        if (!hasLiveMission(missionCounts())) return
        if (!confirmStop()) {
          setConfirmStop(true)
          return
        }
        changeMission(() =>
          requestMissionCancel(missionRoot(props.workspaceDir), 'user', activeSid()),
        )
      },
      // Esc answers "no" to an open question before it means "leave".
      close: () => (confirmStop() ? setConfirmStop(false) : props.onClose()),
    }
    onCleanup(() => {
      clearInterval(timer)
      cockpitController = undefined
      setCockpitOpen(false)
      try {
        popMode?.()
      } catch {
        /* ignore */
      }
    })
  })

  const header = () => {
    const { contextTokens, contextWindow, contextPercent, sessionCost } = snapshot().overview
    const right = [
      contextTokens > 0 && contextWindow > 0
        ? isPt()
          ? `contexto ${contextPercent}%`
          : `context ${contextPercent}%`
        : '',
      sessionCost > 0 ? formatCost(sessionCost) : '',
    ]
      .filter(Boolean)
      .join('  ')
    const room = innerWidth() - cellWidth('Pantheon  ') - cellWidth(right) - 4
    return { ...formatCockpitHeader(snapshot().sessionTitle, snapshot().modelName, room), right }
  }

  const tabBadge = (id: CockpitTabId): string => {
    if (id === 'team') {
      const { activeCount } = snapshot().team
      return activeCount > 0 ? ` ${activeCount}` : ''
    }
    if (id === 'flightdeck') {
      const { steps, stepSummary } = snapshot().flightdeck
      return steps.length > 0 ? ` ${stepSummary.done}/${stepSummary.total}` : ''
    }
    return ''
  }

  const diagnosticsSummary = () => {
    const { logs, waterfall } = snapshot().flightdeck
    const audit = snapshot().audit
    const spans = waterfall?.spans.length ?? 0
    const pending = audit?.approvalsSummary.pendingCount ?? 0
    const damaged = [waterfall?.state === 'corrupt', audit?.approvalsSummary.corrupt].filter(
      Boolean,
    ).length
    const pt = isPt()
    return [
      pt ? `${logs.length} eventos` : `${logs.length} events`,
      pt ? `${spans} rastros` : `${spans} traces`,
      pt ? `${pending} aprovações pendentes` : `${pending} pending approvals`,
      ...(damaged > 0 ? [pt ? `ilegíveis: ${damaged}` : `unreadable: ${damaged}`] : []),
    ].join(', ')
  }

  const page: CockpitPageProps = {
    ui,
    isPt,
    cols,
    innerWidth,
    snapshot,
    attention: visibleAttention,
    selectedRow,
    showDetail,
    selectRow: (index, toggle) => {
      setSelectedRow(index)
      if (toggle) setShowDetail((v) => !v)
    },
    setTab: (id) => cockpitController?.setTab(id),
    openAttention: (item) => jumpToAttentionItem(item),
  }

  return (
    <box
      flexDirection="column"
      paddingLeft={2}
      paddingRight={2}
      paddingTop={(termRows() ?? 0) >= 30 ? 1 : 0}
      height={termRows() || undefined}
    >
      <box flexDirection="row" justifyContent="space-between" flexShrink={0} height={1}>
        <box flexDirection="row">
          <text fg={ui.accent()} attributes={1} wrapMode="none">
            {'Pantheon  '}
          </text>
          <text fg={ui.text()} wrapMode="none">
            {header().title}
          </text>
          <text fg={ui.muted()} wrapMode="none">
            {header().model ? `  ${header().model}` : ''}
          </text>
        </box>
        <text fg={ui.muted()} wrapMode="none" flexShrink={0}>
          {header().right}
        </text>
      </box>

      <box
        flexDirection="row"
        marginTop={(termRows() ?? 0) >= 24 ? 1 : 0}
        gap={1}
        flexShrink={0}
        height={1}
      >
        <For each={TABS}>
          {(entry, index) => {
            const active = () => tab() === entry.id
            return (
              <box
                backgroundColor={active() ? ui.tab() : 'transparent'}
                onMouseDown={stopMouseEvent}
                onMouseUp={(event: any) =>
                  handleMouseClick(event, () => cockpitController?.setTab(entry.id))
                }
              >
                {/* Without color the brackets mark the open page. */}
                <text
                  fg={active() ? ui.text() : ui.muted()}
                  attributes={active() ? 1 : 0}
                  wrapMode="none"
                >
                  {active() && noColor()
                    ? `[${index() + 1} ${isPt() ? entry.pt : entry.en}${tabBadge(entry.id)}]`
                    : ` ${index() + 1} ${isPt() ? entry.pt : entry.en}${tabBadge(entry.id)} `}
                </text>
              </box>
            )
          }}
        </For>
      </box>

      <Show when={missionLine()}>
        {(line) => (
          <text
            fg={line().color}
            attributes={1}
            flexShrink={0}
            marginTop={(termRows() ?? 0) >= 24 ? 1 : 0}
            wrapMode="word"
          >
            {line().text}
          </text>
        )}
      </Show>

      <scrollbox
        flexGrow={1}
        flexBasis={0}
        minHeight={0}
        marginTop={(termRows() ?? 0) >= 24 ? 1 : 0}
        ref={(el: any) => {
          scrollRef = el
        }}
      >
        <Show when={tab() === 'overview'}>
          <OverviewPage
            {...page}
            limits={limits}
            openArtifact={(id) => cockpitProviders.openArtifacts?.(id || undefined)}
          />
        </Show>
        <Show when={tab() === 'team'}>
          <TeamPage
            {...page}
            tree={teamTree}
            treeView={() => teamView() === 'tree'}
            toggleTree={() => cockpitController?.toggleTreeView()}
            notice={alertNotice}
            resolvedCount={resolvedAttentionCount}
            clearResolved={() => cockpitController?.clearResolved()}
          />
        </Show>
        <Show when={tab() === 'flightdeck'}>
          <StepsPage
            {...page}
            expandedPlan={expandedDeepwork}
            togglePlan={(slug) => setExpandedDeepwork((cur) => (cur === slug ? null : slug))}
            diagnosticsOpen={diagnosticsOpen}
            toggleDiagnostics={() => cockpitController?.toggleDiagnostics()}
            diagnosticsSummary={diagnosticsSummary}
            diagnostics={() => (
              <CockpitDiagnostics
                ui={ui}
                lang={lang}
                snapshot={snapshot}
                innerWidth={() => innerWidth() - 4}
                selectedRow={selectedRow}
                showDetail={showDetail}
              />
            )}
          />
        </Show>
      </scrollbox>

      <text fg={exportNote() ? ui.success() : ui.muted()} flexShrink={0} height={1} wrapMode="none">
        {exportNote()
          ? clipText(
              exportNote() === 'mission_failed'
                ? isPt()
                  ? 'Não consegui gravar o pedido em .pantheon/ledger.'
                  : 'The request could not be saved in .pantheon/ledger.'
                : exportNote() === 'export_failed'
                  ? isPt()
                    ? 'Não consegui exportar.'
                    : 'The export failed.'
                  : isPt()
                    ? `Exportado em ${exportNote()}`
                    : `Exported to ${exportNote()}`,
              innerWidth(),
              noColor(),
            )
          : footerHint()}
      </text>
    </box>
  )
}

function plainReturnRoute(cur: any): WindowRoute | undefined {
  if (!cur || typeof cur.type !== 'string') return undefined
  if (cur.type === 'session' && typeof cur.sessionID === 'string') {
    return { type: 'session', sessionID: cur.sessionID }
  }
  if (cur.type === 'home') return { type: 'home' }
  return undefined
}

export function setupPantheonCockpit(
  context: Context,
  resolveCwd: () => string,
  providers: CockpitProviders = {},
): void {
  cockpitProviders = providers
  const ui = (context as any)?.ui
  if (typeof ui?.router?.register === 'function') {
    try {
      ui.router.register({
        name: ROUTE_NAME,
        render: ({ data }: { data?: { returnRoute?: WindowRoute } }) => {
          const ret = data?.returnRoute
          const onClose = () => {
            if (ret) ui.router.navigate(ret)
            else ui.router.navigate({ type: 'home' })
          }
          return (
            <CockpitView
              context={context}
              workspaceDir={resolveCwd()}
              sessionID={ret && ret.type === 'session' ? ret.sessionID : undefined}
              onClose={onClose}
            />
          )
        },
      })
      routerReady = true
    } catch {
      routerReady = false
    }
  }

  const routeGated = () => {
    try {
      const r = ui?.router?.current?.()
      return r?.type === 'plugin' && r.name === ROUTE_NAME
    } catch {
      return false
    }
  }

  const commands = [
    {
      id: 'pantheon.cockpit.tab1',
      title: 'Overview tab',
      bind: '1',
      run: () => {
        cockpitController?.setTab('overview')
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.tab2',
      title: 'Team tab',
      bind: '2',
      run: () => {
        cockpitController?.setTab('team')
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.tab3',
      title: 'Steps tab',
      bind: '3',
      run: () => {
        cockpitController?.setTab('flightdeck')
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.next',
      title: 'Next Cockpit tab',
      bind: 'tab',
      run: () => {
        cockpitController?.nextTab()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.prev',
      title: 'Previous Cockpit tab',
      bind: 'shift+tab',
      run: () => {
        cockpitController?.prevTab()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.up',
      title: 'Previous row',
      bind: 'up,k',
      run: () => {
        cockpitController?.moveRow(-1)
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.down',
      title: 'Next row',
      bind: 'down,j',
      run: () => {
        cockpitController?.moveRow(1)
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.page-down',
      title: 'Scroll Cockpit down',
      bind: 'pagedown',
      run: () => {
        cockpitController?.scroll(0.9)
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.page-up',
      title: 'Scroll Cockpit up',
      bind: 'pageup',
      run: () => {
        cockpitController?.scroll(-0.9)
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.top',
      title: 'Cockpit top',
      bind: 'home',
      run: () => {
        cockpitController?.scrollTo('top')
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.bottom',
      title: 'Cockpit bottom',
      bind: 'end',
      run: () => {
        cockpitController?.scrollTo('bottom')
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.open-worker',
      title: 'Open the selected subagent',
      bind: 'o',
      run: () => {
        cockpitController?.openWorker()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.open-waiting',
      title: 'Open the subagent waiting for you',
      bind: 'w',
      run: () => {
        cockpitController?.openWaiting()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.detail',
      title: 'Toggle row detail',
      bind: 'enter',
      run: () => {
        cockpitController?.toggleDetail()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.tree-toggle',
      title: 'Toggle subagent tree and waves view',
      bind: 't',
      run: () => {
        cockpitController?.toggleTreeView()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.deepwork',
      title: 'Toggle Deepwork plan inspection',
      bind: 'd',
      run: () => {
        cockpitController?.toggleDeepwork()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.diagnostics',
      title: 'Toggle diagnostics',
      bind: 'v',
      run: () => {
        cockpitController?.toggleDiagnostics()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.clear-resolved',
      title: 'Clear resolved attention alerts',
      bind: 'c',
      run: () => {
        cockpitController?.clearResolved()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.pause',
      title: 'Pause or resume the mission',
      bind: 'p',
      run: () => {
        cockpitController?.togglePause()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.stop',
      title: 'Stop every agent (asks first)',
      bind: 's',
      run: () => {
        cockpitController?.stopAll()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.artifacts',
      title: 'Open artifacts from Cockpit',
      bind: 'a',
      run: () => {
        cockpitController?.openArtifacts()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.export',
      title: 'Export the run report',
      bind: 'x',
      run: () => {
        cockpitController?.exportReplay()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.refresh',
      title: 'Refresh Cockpit',
      bind: 'r',
      run: () => {
        cockpitController?.refresh()
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.close',
      title: 'Close Cockpit',
      bind: 'escape,q',
      run: () => {
        cockpitController?.close()
        return undefined
      },
    },
  ]

  try {
    ;(context as any).keymap?.layer?.(() => ({
      mode: ROUTE_MODE,
      priority: 1,
      enabled: () => routeGated() || cockpitOpen(),
      commands,
    }))
    ;(context as any).keymap?.layer?.(() => ({
      mode: 'global' as const,
      priority: 1,
      enabled: () => cockpitOpen(),
      commands,
    }))
  } catch {
    /* keymap unavailable */
  }
}

export function openPantheonCockpit(
  context: Context,
  workspaceDir: string,
  initialTab: CockpitTabId = 'overview',
): void {
  pendingInitialTab = initialTab
  const ui = (context as any)?.ui
  if (routerReady && typeof ui?.router?.navigate === 'function') {
    let returnRoute: WindowRoute | undefined
    try {
      const cur = ui.router.current()
      if (!(cur?.type === 'plugin' && cur.name === ROUTE_NAME)) {
        returnRoute = plainReturnRoute(cur)
      }
    } catch {
      returnRoute = undefined
    }
    ui.router.navigate({
      type: 'plugin',
      name: ROUTE_NAME,
      ...(returnRoute ? { data: { returnRoute } } : {}),
    })
    return
  }

  try {
    const curSid =
      ui?.router?.current?.()?.type === 'session' ? ui.router.current().sessionID : undefined
    ui?.dialog?.show?.(
      () => (
        <CockpitView
          context={context}
          workspaceDir={workspaceDir}
          sessionID={curSid}
          onClose={() => ui?.dialog?.clear?.()}
        />
      ),
      () => {},
    )
    ui?.dialog?.set?.({ size: 'large', centered: true })
  } catch {
    /* ignore */
  }
}
