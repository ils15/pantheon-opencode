// biome-ignore-all lint/suspicious/noExplicitAny: OpenCode exposes its TUI API at runtime.
// biome-ignore-all lint/a11y/noStaticElementInteractions: TUI elements, not DOM
/** @jsxImportSource @opentui/solid */

/**
 * cockpit.tsx — High-Density TUI Mission Control Cockpit (Overview, Swarm,
 * Flightdeck) rendered natively on `@opentui/solid` via `ui.router.register`.
 */

import type { Context, WindowRoute } from '@opencode/plugin/tui/context'
import { useTerminalDimensions } from '@opentui/solid'
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { formatApprovalCountdown } from './approvals-state.ts'
import { artifactKindBadge, formatTaskProgress } from './artifacts-state.ts'
import {
  attentionItemKey,
  buildCockpitSnapshot,
  buildSubagentTree,
  type CockpitChildEntry,
  type CockpitLogEntry,
  type CockpitTabId,
  clearResolvedAlerts,
  clipText,
  formatCockpitDuration,
  formatReviewVerdictMeta,
  formatReviewVerdictStatus,
  formatStepDetail,
  isAttentionItemResolved,
  isNoColorEnv,
  type RowSelection,
  resolveAttentionTarget,
  selectedIndex,
  writeCockpitReplayArtifact,
} from './cockpit-state.ts'
import { handleMouseClick, stopMouseEvent } from './mouse-click'
import { ellipsizeEnd, ellipsizeSettingsValue } from './pantheon-settings-state.ts'
import { I18N, resolveLanguage, t } from './settings-i18n'
import { cellWidth } from './sidebar-width.ts'
import { resolveAccentColor, tuiPrefs } from './tui-prefs'

const ROUTE_NAME = 'pantheon.cockpit'
const ROUTE_MODE = 'pantheon-cockpit'
const TABS: ReadonlyArray<{
  readonly id: CockpitTabId
  readonly en: string
  readonly pt: string
  /** Used under 64 columns, where the full names do not fit on one line. */
  readonly shortEn: string
  readonly shortPt: string
}> = [
  { id: 'overview', en: '1 Overview', pt: '1 Visão Geral', shortEn: '1 Home', shortPt: '1 Início' },
  { id: 'swarm', en: '2 Team', pt: '2 Equipe', shortEn: '2 Team', shortPt: '2 Equipe' },
  {
    id: 'flightdeck',
    en: '3 Safety & Steps',
    pt: '3 Segurança & Passos',
    shortEn: '3 Steps',
    shortPt: '3 Passos',
  },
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
      clearResolved: () => void
      openArtifacts: () => void
      exportReplay: () => void
      refresh: () => void
      close: () => void
    }
  | undefined
/** Rows drawn per list. The rest is counted on screen, and the cursor stops at the last drawn row. */
const WORKER_ROWS = 40
const STEP_ROWS = 60
const rowId = (index: number) => `pantheon-cockpit-row-${index}`

/** 0 can mean a free model or a price the host does not know, so it is never shown as "$0". */
function formatCost(cost: number, digits = 3): string {
  return cost > 0 ? `$${cost.toFixed(digits)}` : '—'
}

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

function swarmStatusColor(status: string, light = false): string {
  return status === 'running'
    ? light
      ? '#047857'
      : '#49d9ab'
    : status === 'failed'
      ? light
        ? '#b91c1c'
        : '#f87171'
      : status === 'interrupted'
        ? light
          ? '#b45309'
          : '#fbbf24'
        : light
          ? '#0369a1'
          : '#38bdf8'
}

function kindTone(kind: 'plan' | 'report' | 'adr', light = false): string {
  return kind === 'plan'
    ? light
      ? '#5b46e5'
      : '#a896ff'
    : kind === 'report'
      ? light
        ? '#1d4ed8'
        : '#60a5fa'
      : light
        ? '#047857'
        : '#49d9ab'
}

/** Swarm agent column (cells): widens at >=80 cols so canonical agent names
 *  fit; narrow panes keep the historic 8/11 clips. Full name lives in the
 *  row detail (`agent=…`) on selection. */
export function cockpitAgentWidth(cols: number): number {
  return cols < 76 ? 8 : cols < 80 ? 11 : 14
}

/** Header remainder ` · <title> (<model>)` within a shared cell budget:
 *  title takes up to 60%, the model middle-ellipsizes (provider + :variant
 *  survive) in what is left. Pure. */
export function formatCockpitHeader(
  sessionTitle: string,
  modelName: string,
  width: number,
): string {
  const budget = Math.max(8, Math.floor(width))
  const sep = ' · '
  const avail = Math.max(4, budget - cellWidth(sep) - 2)
  const titleBudget = Math.max(4, Math.min(cellWidth(sessionTitle), Math.floor(avail * 0.6)))
  const modelBudget = Math.max(3, avail - titleBudget)
  const title = ellipsizeEnd(sessionTitle, titleBudget)
  if (!modelName) return `${sep}${title}`
  const model = ellipsizeSettingsValue(modelName, modelBudget)
  return `${sep}${title} (${model})`
}

export function CockpitView(props: {
  readonly context: any
  readonly workspaceDir: string
  readonly sessionID?: string
  readonly onClose: () => void
}) {
  const lang = () => resolveLanguage(tuiPrefs().layout?.language)
  const isPt = () => lang() === 'pt-BR'
  const [tab, setTab] = createSignal<CockpitTabId>(pendingInitialTab)
  pendingInitialTab = 'overview'
  const [selection, setSelection] = createSignal<RowSelection>({ index: 0 })
  const [showDetail, setShowDetail] = createSignal(false)
  /** Subagent view mode on Team tab: flat Gantt list vs nested tree + execution waves. */
  const [swarmView, setSwarmView] = createSignal<'flat' | 'tree'>('flat')
  /** Slug of the expanded Deepwork plan (click or press `d` to cycle/expand/collapse). */
  const [expandedDeepwork, setExpandedDeepwork] = createSignal<string | null>(null)
  /** Attention item keys cleared after resolving (#605). Active unresolved alerts are never cleared. */
  const [clearedAlertKeys, setClearedAlertKeys] = createSignal<ReadonlySet<string>>(new Set())
  const [alertNotice, setAlertNotice] = createSignal<string | null>(null)
  const [exportNote, setExportNote] = createSignal<string | null>(null)
  const [tick, setTick] = createSignal(0)
  const noColor = () => isNoColorEnv()
  const sym = (unicode: string, asciiFallback: string) => (noColor() ? asciiFallback : unicode)
  const clip = (text: string, maxCells: number) => clipText(text, maxCells, noColor())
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
  /** Room left for the task description on a Swarm row. The offset grows by
   *  the agent-column widening past 11 cells so the row total never overflows. */
  const descMax = () =>
    Math.max(
      8,
      Math.min(60, innerWidth() - (cols() < 76 ? 50 : 56 + (cockpitAgentWidth(cols()) - 11))),
    )
  /** Header budget for ` · title (model)` beside the static prefix + Esc hint. */
  const headerBudget = () =>
    innerWidth() - cellWidth('◈ PANTHEON COCKPIT ') - cellWidth(' [ Esc / Q ]')

  const footerHint = () => {
    const pt = isPt()
    const team = tab() === 'swarm'
    const hints = [
      pt ? 'Esc sair' : 'Esc close',
      pt ? '1-3 abas' : '1-3 tabs',
      pt ? `${sym('↑↓', 'jk')} mover` : `${sym('↑↓', 'jk')} move`,
      ...(team ? [pt ? 'o abrir' : 'o open'] : []),
      ...(team ? [pt ? 't árvore' : 't tree'] : []),
      ...(team && snapshot().swarm.waitingCount > 0 ? [pt ? 'w espera' : 'w waiting'] : []),
      pt ? 'd deepwork' : 'd deepwork',
      pt ? 'c limpar' : 'c clear',
      pt ? 'PgUp/PgDn rolar' : 'PgUp/PgDn scroll',
      pt ? 'Enter detalhe' : 'Enter detail',
      'a docs',
      pt ? 'x exportar' : 'x export',
    ]
    // Most useful first; whatever does not fit is left out whole instead of cut mid-word.
    let line = ''
    const sep = sym(' · ', ' | ')
    for (const hint of hints) {
      const candidate = line ? `${line}${sep}${hint}` : hint
      if (cellWidth(candidate) > innerWidth()) break
      line = candidate
    }
    return line
  }

  const formatAttentionBadge = (
    category: 'decision' | 'failure' | 'review' | 'stuck' | 'quota',
  ) => {
    const l = lang()
    if (category === 'decision') return t(I18N.cockpit.catDecision, l)
    if (category === 'failure') return t(I18N.cockpit.catFailure, l)
    if (category === 'review') return t(I18N.cockpit.catReview, l)
    if (category === 'stuck') return t(I18N.cockpit.catStuck, l)
    return t(I18N.cockpit.catQuota, l)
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
          children: snapshot().swarm.rows,
        }),
      ).length,
  )
  const swarmTree = createMemo(() => buildSubagentTree(snapshot().swarm.rows, { ascii: noColor() }))

  /** Ids of the rows the arrows can reach on this tab, in drawn order. */
  const rowKeys = (): string[] => {
    const snap = snapshot()
    if (tab() === 'swarm') {
      const workerCount =
        swarmView() === 'tree'
          ? Math.min(WORKER_ROWS, swarmTree().flat.length)
          : Math.min(WORKER_ROWS, snap.swarm.rows.length)
      const workerKeys =
        swarmView() === 'tree'
          ? swarmTree()
              .flat.slice(0, workerCount)
              .map((node) => node.entry.id)
          : snap.swarm.rows.slice(0, workerCount).map((r) => r.id)
      const attnKeys = visibleAttention()
        .slice(0, 6)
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

  /** Audit-section slices (read-only projections off the snapshot). */
  const auditPending = () =>
    (snapshot().audit?.approvals.checkpoints ?? []).filter((c) => c.status === 'pending')
  const auditHistory = () =>
    (snapshot().audit?.approvals.checkpoints ?? []).filter((c) => c.status !== 'pending')
  const auditDecisions = () => snapshot().audit?.decisionsRecent ?? []
  const auditVerdicts = () => snapshot().audit?.verdictsRecent ?? []

  const colorOr = (color: string | undefined) => (noColor() ? undefined : color)
  const fg = () => colorOr(props.context?.theme?.text?.base)
  const muted = () => colorOr(props.context?.theme?.text?.muted ?? props.context?.theme?.text?.base)
  const isLight = () => {
    const mode = tuiPrefs().theme?.mode
    if (mode === 'light') return true
    if (mode === 'dark') return false
    return props.context?.themeMode === 'light'
  }
  const accent = () => {
    if (noColor()) return undefined
    const pref = tuiPrefs().theme?.accent
    if (pref && pref !== 'host' && pref !== 'pantheon') {
      return resolveAccentColor(pref, props.context?.theme)
    }
    const hostWarn = props.context?.theme?.text?.feedback?.warning?.base
    if (pref === 'host' && hostWarn) return hostWarn
    return isLight() ? '#5b46e5' : '#a896ff'
  }
  const success = () =>
    noColor()
      ? undefined
      : isLight()
        ? '#047857'
        : (props.context?.theme?.text?.feedback?.success?.base ?? '#49d9ab')
  const errFg = () =>
    noColor() ? undefined : (props.context?.theme?.text?.feedback?.error?.base ?? accent())
  const warnFg = () => (noColor() ? undefined : isLight() ? '#b45309' : '#fbbf24')

  const jumpToAttentionItem = (
    item: typeof snapshot extends () => { attention: readonly (infer A)[] } ? A : never,
  ) => {
    const target = resolveAttentionTarget(item, snapshot().swarm.rows)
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
        const row = tab() === 'swarm' ? snapshot().swarm.rows[selectedRow()] : undefined
        if (row) cockpitProviders.openSession?.(row.id)
      },
      openWaiting: () => {
        const row = snapshot().swarm.rows.find(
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
        if (tab() === 'swarm') {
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
        setSwarmView((v) => (v === 'flat' ? 'tree' : 'flat'))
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
      clearResolved: () => {
        const result = clearResolvedAlerts(visibleAttention(), {
          steps: snapshot().flightdeck.steps,
          children: snapshot().swarm.rows,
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
      close: props.onClose,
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

  return (
    <box
      flexDirection="column"
      paddingLeft={2}
      paddingRight={2}
      paddingTop={(termRows() ?? 0) >= 30 ? 1 : 0}
      height={termRows() || undefined}
    >
      {/* Header Bar */}
      <box flexDirection="row" justifyContent="space-between" flexShrink={0} height={1}>
        <box flexDirection="row">
          <text fg={accent()} attributes={1}>
            {`${sym('◈', '*')} PANTHEON COCKPIT `}
          </text>
          <text fg={fg()}>
            {formatCockpitHeader(snapshot().sessionTitle, snapshot().modelName, headerBudget())}
          </text>
        </box>
        <box
          onMouseDown={stopMouseEvent}
          onMouseUp={(event: any) => handleMouseClick(event, props.onClose)}
        >
          <text fg={muted()}>{'[ Esc / Q ]'}</text>
        </box>
      </box>

      {/* Tab Row */}
      <box
        flexDirection="row"
        marginTop={(termRows() ?? 0) >= 30 ? 1 : 0}
        gap={cols() < 64 ? 1 : 2}
        flexShrink={0}
        height={1}
      >
        <For each={TABS}>
          {(t) => {
            const active = () => tab() === t.id
            return (
              <box
                onMouseDown={stopMouseEvent}
                onMouseUp={(event: any) =>
                  handleMouseClick(event, () => cockpitController?.setTab(t.id))
                }
              >
                <text
                  fg={active() ? accent() : muted()}
                  attributes={active() ? 1 : 0}
                  wrapMode="none"
                >{`[${cols() < 64 ? (isPt() ? t.shortPt : t.shortEn) : isPt() ? t.pt : t.en}]`}</text>
              </box>
            )
          }}
        </For>
      </box>

      <text fg={muted()} flexShrink={0} height={1} wrapMode="none">
        {sym('─', '-').repeat(innerWidth())}
      </text>

      <scrollbox
        flexGrow={1}
        flexBasis={0}
        minHeight={0}
        ref={(el: any) => {
          scrollRef = el
        }}
      >
        {/* Page 1: Overview */}
        <Show when={tab() === 'overview'}>
          <box flexDirection="column" marginTop={1}>
            <text fg={accent()} attributes={1}>
              {t(I18N.cockpit.tokenMeter, lang())}
            </text>
            <box flexDirection="row">
              <text fg={muted()}>{isPt() ? 'Contexto ' : 'Context '}</text>
              <text
                fg={
                  snapshot().overview.contextPercent >= 85
                    ? errFg()
                    : snapshot().overview.contextPercent >= 60
                      ? accent()
                      : success()
                }
              >
                {snapshot().overview.contextTokens > 0 && snapshot().overview.contextWindow > 0
                  ? snapshot().overview.contextGauge
                  : snapshot().overview.contextTokens > 0
                    ? isPt()
                      ? '(limite de contexto indisponível)'
                      : '(context limit unavailable)'
                    : isPt()
                      ? '(sem leitura de contexto ainda)'
                      : '(no context reading yet)'}
              </text>
              <text fg={muted()}>{isPt() ? '   Gasto ' : '   Spend '}</text>
              <text fg={success()}>{formatCost(snapshot().overview.sessionCost, 4)}</text>
            </box>
            <Show when={snapshot().overview.velocityBars !== ''}>
              <box flexDirection="row">
                <text fg={muted()}>{isPt() ? 'Tokens/subagente ' : 'Tokens/subagent '}</text>
                <text fg={accent()}>{snapshot().overview.velocityBars}</text>
              </box>
            </Show>

            <box marginTop={1} flexDirection="column">
              <text fg={accent()} attributes={1}>
                {isPt() ? 'FERRAMENTAS & SAÚDE' : 'TOOLS & HEALTH'}
              </text>
              <For each={snapshot().overview.surfaces}>
                {(item) => {
                  const labelWidth = Math.min(28, Math.max(16, Math.floor(innerWidth() * 0.42)))
                  const statusMax = Math.max(10, innerWidth() - labelWidth - 6)
                  const isIssue =
                    item.status === 'missing' ||
                    item.status === 'ausente' ||
                    item.status.startsWith('unreadable') ||
                    item.status.startsWith('ilegível')
                  const isIdle = item.status === 'idle' || item.status === 'ocioso'
                  const dotColor = isIssue ? errFg() : isIdle ? muted() : success()
                  const dotGlyph = isIssue
                    ? `  ${sym('✗', 'x')} `
                    : isIdle
                      ? `  ${sym('○', 'o')} `
                      : `  ${sym('●', '*')} `
                  return (
                    <box flexDirection="row">
                      <text fg={dotColor}>{dotGlyph}</text>
                      <text fg={fg()}>{clip(item.label, labelWidth).padEnd(labelWidth)}</text>
                      <text fg={isIssue ? errFg() : muted()}>
                        {` ${clip(item.status, statusMax)}`}
                      </text>
                    </box>
                  )
                }}
              </For>
            </box>

            {/* Recent docs & plans — Enter/a opens the reader on the selected one */}
            <box marginTop={1} flexDirection="column">
              <text fg={accent()} attributes={1}>
                {`${isPt() ? 'Docs & Planos recentes' : 'Recent Docs & Plans'} (${snapshot().overview.artifactCounts.all})`}
              </text>
              <Show
                when={snapshot().overview.recentArtifacts.length > 0}
                fallback={
                  <text fg={muted()}>
                    {isPt()
                      ? '  nenhum plano, relatório ou decisão ainda'
                      : '  no plans, reports or decisions yet'}
                  </text>
                }
              >
                <For each={snapshot().overview.recentArtifacts}>
                  {(art, idx) => {
                    const sel = () => idx() === selectedRow()
                    const progress = formatTaskProgress(art)
                    const progressBadge = progress ? `[${progress}] ` : ''
                    const kindTag = `[${artifactKindBadge(art.kind, isPt()).toUpperCase()}]`
                    const titleMax = Math.max(
                      12,
                      Math.min(44, innerWidth() - 22 - progressBadge.length),
                    )
                    const allTasksDone =
                      progress !== '' &&
                      art.tasksDone !== undefined &&
                      art.tasksDone === art.tasksTotal
                    return (
                      <box
                        id={rowId(idx())}
                        flexDirection="row"
                        onMouseDown={stopMouseEvent}
                        onMouseUp={(event: any) =>
                          handleMouseClick(event, () => cockpitProviders.openArtifacts?.(art.id))
                        }
                      >
                        <text fg={sel() ? accent() : muted()}>
                          {sel() ? `  ${sym('▸', '>')} ` : '    '}
                        </text>
                        <text fg={colorOr(kindTone(art.kind, isLight()))}>
                          {kindTag.padEnd(11)}
                        </text>
                        <Show when={progressBadge !== ''}>
                          <text fg={allTasksDone ? success() : accent()}>{progressBadge}</text>
                        </Show>
                        <text fg={sel() ? fg() : muted()} attributes={sel() ? 1 : 0}>
                          {clip(art.title, titleMax).padEnd(titleMax + 1)}
                        </text>
                        <text fg={muted()}>{art.age}</text>
                      </box>
                    )
                  }}
                </For>
              </Show>
            </box>
          </box>
        </Show>

        {/* Page 2: Team */}
        <Show when={tab() === 'swarm'}>
          <box flexDirection="column" marginTop={1}>
            <text fg={fg()} attributes={1}>
              {isPt()
                ? `${sym('●', '*')} ${snapshot().swarm.activeCount} ativos  ${sym('◐', '~')} ${snapshot().swarm.waitingCount} aguardando  ${sym('✓', '+')} ${snapshot().swarm.completedCount} concluídos  ${sym('✗', 'x')} ${snapshot().swarm.failedCount} falhas  ${sym('·', '|')} ${formatCost(snapshot().swarm.totalCost, 4)}${cols() >= 100 ? `  ${sym('·', '|')} ${snapshot().threads.totalMessages} msgs (#${snapshot().threads.headSeq})` : ''}  ${sym('·', '|')} ${visibleAttention().length} atenção`
                : `${sym('●', '*')} ${snapshot().swarm.activeCount} active  ${sym('◐', '~')} ${snapshot().swarm.waitingCount} waiting  ${sym('✓', '+')} ${snapshot().swarm.completedCount} done  ${sym('✗', 'x')} ${snapshot().swarm.failedCount} failed  ${sym('·', '|')} ${formatCost(snapshot().swarm.totalCost, 4)}${cols() >= 100 ? `  ${sym('·', '|')} ${snapshot().threads.totalMessages} msgs (#${snapshot().threads.headSeq})` : ''}  ${sym('·', '|')} ${visibleAttention().length} attn`}
            </text>

            {/* Team & Timeline */}
            <box marginTop={1} flexDirection="column">
              <box flexDirection="row" justifyContent="space-between">
                <text fg={accent()} attributes={1}>
                  {swarmView() === 'tree'
                    ? isPt()
                      ? 'EQUIPE — ÁRVORE & ONDAS'
                      : 'TEAM — TREE & WAVES'
                    : isPt()
                      ? 'EQUIPE & CRONOLOGIA'
                      : 'TEAM & TIMELINE'}
                </text>
                <box
                  onMouseDown={stopMouseEvent}
                  onMouseUp={(event: any) =>
                    handleMouseClick(event, () => cockpitController?.toggleTreeView())
                  }
                >
                  <text fg={accent()}>
                    {swarmView() === 'tree'
                      ? isPt()
                        ? '[ t: Lista ]'
                        : '[ t: Flat ]'
                      : isPt()
                        ? '[ t: Árvore ]'
                        : '[ t: Tree ]'}
                  </text>
                </box>
              </box>
              <Show
                when={snapshot().swarm.rows.length > 0}
                fallback={<text fg={muted()}>{t(I18N.cockpit.noSubagents, lang())}</text>}
              >
                <Show
                  when={swarmView() === 'flat'}
                  fallback={
                    <box flexDirection="column">
                      <For each={swarmTree().flat.slice(0, WORKER_ROWS)}>
                        {(node, idx) => {
                          const row = node.entry
                          const sel = () => idx() === selectedRow()
                          const waiting =
                            row.attention === 'permission' || row.attention === 'question'
                          const marker = waiting
                            ? sym('◐', '~')
                            : row.status === 'running'
                              ? sym('●', '*')
                              : row.status === 'failed'
                                ? sym('✗', 'x')
                                : row.status === 'interrupted'
                                  ? sym('◌', '.')
                                  : sym('✓', '+')
                          const color = waiting
                            ? warnFg()
                            : colorOr(swarmStatusColor(row.status, isLight()))
                          const orphanTag = node.isOrphan ? (isPt() ? ' [órfão]' : ' [orphan]') : ''
                          const desc = row.description ?? row.kind
                          return (
                            <box
                              id={rowId(idx())}
                              flexDirection="column"
                              onMouseDown={stopMouseEvent}
                              onMouseUp={(event: any) =>
                                handleMouseClick(event, () => {
                                  setSelectedRow(idx())
                                  setShowDetail((v) => !v)
                                })
                              }
                            >
                              <box flexDirection="row">
                                <text
                                  fg={sel() ? accent() : muted()}
                                >{`${sel() ? sym('▸', '>') : ' '} `}</text>
                                <text fg={muted()}>{node.prefix}</text>
                                <text fg={color}>{`${marker} `}</text>
                                <text
                                  fg={sel() ? accent() : fg()}
                                  attributes={row.status === 'running' ? 1 : 0}
                                >
                                  {`@${row.agent}${orphanTag} `}
                                </text>
                                <text
                                  fg={muted()}
                                >{`${formatCockpitDuration(row.durationSec)} `}</text>
                                <text fg={success()}>{`${formatCost(row.cost)} `}</text>
                                <text fg={sel() ? fg() : muted()}>
                                  {clip(
                                    desc,
                                    Math.max(
                                      8,
                                      innerWidth() - cellWidth(node.prefix) - row.agent.length - 26,
                                    ),
                                  )}
                                </text>
                              </box>
                              <Show when={sel() && showDetail()}>
                                <text fg={muted()}>
                                  {`      id=${row.id}${row.parentID ? ` parent=${row.parentID}` : ''} agent=${row.agent} kind=${row.kind} tokens=${row.tokens}`}
                                </text>
                              </Show>
                            </box>
                          )
                        }}
                      </For>
                      <Show when={swarmTree().cycleCount > 0}>
                        <text fg={warnFg()}>
                          {isPt()
                            ? `  ${sym('⚠', '!')} ${swarmTree().cycleCount} ciclo(s) de subagente protegido(s)`
                            : `  ${sym('⚠', '!')} ${swarmTree().cycleCount} subagent cycle(s) broken safely`}
                        </text>
                      </Show>
                      <box marginTop={1} flexDirection="column">
                        <text fg={accent()} attributes={1}>
                          {isPt() ? 'ONDAS DE EXECUÇÃO' : 'EXECUTION WAVES'}
                        </text>
                        <Show
                          when={(snapshot().flightdeck.executionWaves?.waves.length ?? 0) > 0}
                          fallback={
                            <text fg={muted()}>
                              {isPt()
                                ? `  ${sym('○', 'o')} nenhuma onda de execução registrada`
                                : `  ${sym('○', 'o')} no execution waves recorded`}
                            </text>
                          }
                        >
                          <For each={snapshot().flightdeck.executionWaves?.waves ?? []}>
                            {(wave) => (
                              <text fg={wave.blocked > 0 ? errFg() : muted()}>
                                {clip(
                                  `  Wave ${wave.wave}: ${wave.steps.length} step(s) (${wave.done} done, ${wave.active} active, ${wave.blocked} blocked, ${wave.pending} pending) — ${wave.steps.map((s) => s.stepKey).join(', ')}`,
                                  Math.max(12, innerWidth() - 2),
                                )}
                              </text>
                            )}
                          </For>
                          <Show when={snapshot().flightdeck.executionWaves?.hasCycles}>
                            <text fg={warnFg()}>
                              {isPt()
                                ? `  ${sym('⚠', '!')} Ciclo detectado em: ${snapshot().flightdeck.executionWaves?.cycleStepKeys.join(', ')}`
                                : `  ${sym('⚠', '!')} Dependency cycle detected: ${snapshot().flightdeck.executionWaves?.cycleStepKeys.join(', ')}`}
                            </text>
                          </Show>
                        </Show>
                      </box>
                    </box>
                  }
                >
                  <For each={snapshot().swarm.rows.slice(0, WORKER_ROWS)}>
                    {(row, idx) => {
                      const sel = () => idx() === selectedRow()
                      const waiting = row.attention === 'permission' || row.attention === 'question'
                      const marker = waiting
                        ? sym('◐', '~')
                        : row.status === 'running'
                          ? sym('●', '*')
                          : row.status === 'failed'
                            ? sym('✗', 'x')
                            : row.status === 'interrupted'
                              ? sym('◌', '.')
                              : sym('✓', '+')
                      const color = waiting
                        ? warnFg()
                        : colorOr(swarmStatusColor(row.status, isLight()))
                      const desc = row.description ?? row.kind
                      return (
                        <box
                          id={rowId(idx())}
                          flexDirection="column"
                          onMouseDown={stopMouseEvent}
                          onMouseUp={(event: any) =>
                            handleMouseClick(event, () => {
                              setSelectedRow(idx())
                              setShowDetail((v) => !v)
                            })
                          }
                        >
                          <box flexDirection="row">
                            <text
                              fg={sel() ? accent() : muted()}
                            >{`${sel() ? sym('▸', '>') : ' '} `}</text>
                            <text fg={color}>{`${marker} `}</text>
                            <text
                              fg={sel() ? accent() : fg()}
                              attributes={row.status === 'running' ? 1 : 0}
                            >
                              {`@${clip(row.agent, cockpitAgentWidth(cols())).padEnd(cockpitAgentWidth(cols()))} `}
                            </text>
                            <text fg={color}>{`${row.ganttBar} `}</text>
                            <text
                              fg={muted()}
                            >{`${formatCockpitDuration(row.durationSec).padStart(6)} `}</text>
                            <text fg={success()}>{`${formatCost(row.cost).padStart(6)} `}</text>
                            <text fg={sel() ? fg() : muted()}>{clip(desc, descMax())}</text>
                          </box>
                          <Show when={waiting}>
                            <text fg={warnFg()}>
                              {`      ${sym('⚠', '!')} ${row.attention === 'permission' ? (isPt() ? 'aguardando sua permissão' : 'waiting for your permission') : isPt() ? 'aguardando sua resposta' : 'waiting for your answer'}`}
                            </text>
                          </Show>
                          <Show when={!waiting && row.activityLine !== ''}>
                            <text fg={muted()}>{`      ${sym('↳', '>')} ${row.activityLine}`}</text>
                          </Show>
                          <Show when={sel() && showDetail()}>
                            <text fg={muted()}>
                              {`      id=${row.id} agent=${row.agent} kind=${row.kind} tokens=${row.tokens} model=${row.model ?? 'inherited'}${row.background ? ' background' : ''}`}
                            </text>
                          </Show>
                        </box>
                      )
                    }}
                  </For>
                  <text
                    fg={muted()}
                  >{`${' '.repeat(cockpitAgentWidth(cols()) + 6)}${snapshot().swarm.timelineAxis}`}</text>
                  <Show when={snapshot().swarm.rows.length > WORKER_ROWS}>
                    <text fg={muted()}>
                      {isPt()
                        ? `  mais ${snapshot().swarm.rows.length - WORKER_ROWS} não exibidos`
                        : `  ${snapshot().swarm.rows.length - WORKER_ROWS} more not shown`}
                    </text>
                  </Show>
                </Show>
              </Show>
            </box>

            {/* Needs Your Attention */}
            <box marginTop={1} flexDirection="column">
              <box flexDirection="row" justifyContent="space-between">
                <text fg={accent()} attributes={1}>
                  {isPt() ? 'PRECISA DA SUA ATENÇÃO' : 'NEEDS YOUR ATTENTION'}
                </text>
                <box flexDirection="row" gap={1}>
                  <Show when={alertNotice()}>{(note) => <text fg={success()}>{note()}</text>}</Show>
                  <Show when={resolvedAttentionCount() > 0}>
                    <box
                      onMouseDown={stopMouseEvent}
                      onMouseUp={(event: any) =>
                        handleMouseClick(event, () => cockpitController?.clearResolved())
                      }
                    >
                      <text fg={accent()}>
                        {isPt()
                          ? `[ c: Limpar resolvidos (${resolvedAttentionCount()}) ]`
                          : `[ c: Clear resolved (${resolvedAttentionCount()}) ]`}
                      </text>
                    </box>
                  </Show>
                </box>
              </box>
              <Show
                when={visibleAttention().length > 0}
                fallback={<text fg={muted()}>{t(I18N.cockpit.noAttentionItems, lang())}</text>}
              >
                <For each={visibleAttention().slice(0, 6)}>
                  {(item, aIdx) => {
                    const workerLen = Math.min(
                      WORKER_ROWS,
                      swarmView() === 'tree'
                        ? swarmTree().flat.length
                        : snapshot().swarm.rows.length,
                    )
                    const rowIdx = () => workerLen + aIdx()
                    const sel = () => rowIdx() === selectedRow()
                    const refs = [
                      item.seq !== undefined ? `#${item.seq}` : undefined,
                      item.stepKey ? `step=${item.stepKey}` : undefined,
                    ]
                      .filter(Boolean)
                      .join(' ')
                    const badge = formatAttentionBadge(item.category)
                    const resolved = isAttentionItemResolved(item, {
                      steps: snapshot().flightdeck.steps,
                      children: snapshot().swarm.rows,
                    })
                    const tone = resolved
                      ? muted()
                      : item.category === 'decision' || item.category === 'failure'
                        ? errFg()
                        : accent()
                    const detailMax = Math.max(
                      12,
                      innerWidth() -
                        badge.length -
                        (refs ? refs.length + 1 : 0) -
                        item.agent.length -
                        item.title.length -
                        12,
                    )
                    return (
                      <box
                        id={rowId(rowIdx())}
                        onMouseDown={stopMouseEvent}
                        onMouseUp={(event: any) =>
                          handleMouseClick(event, () => {
                            setSelectedRow(rowIdx())
                            jumpToAttentionItem(item)
                          })
                        }
                      >
                        <text fg={sel() ? accent() : tone} attributes={sel() ? 1 : 0}>
                          {`${sel() ? sym('▸', '>') : ' '} [${badge}${resolved ? ' ok' : ''}] ${refs ? `${refs} ` : ''}@${item.agent}: ${item.title} ${sym('—', '-')} ${clip(item.detail, detailMax)}`}
                        </text>
                      </box>
                    )
                  }}
                </For>
              </Show>
            </box>

            {/* Goals & Workstreams */}
            <box marginTop={1} flexDirection="column">
              <text fg={accent()} attributes={1}>
                {isPt() ? 'OBJETIVOS & FRENTES' : 'GOALS & WORKSTREAMS'}
              </text>
              <Show
                when={snapshot().threads.groups.length > 0}
                fallback={<text fg={muted()}>{t(I18N.cockpit.noThreads, lang())}</text>}
              >
                <For each={snapshot().threads.groups.slice(0, 4)}>
                  {(group) => (
                    <box flexDirection="column">
                      <text fg={fg()} attributes={1}>
                        {`  ▸ ${group.goal} [#${group.latestSeq} · ${group.statusTag}]`}
                      </text>
                      <For each={group.threads.slice(0, 3)}>
                        {(thread) => (
                          <box flexDirection="column">
                            <text fg={muted()}>
                              {`    ├─ ${thread.channel}/${thread.threadId} (#${thread.latestSeq} · ${thread.statusTag})`}
                            </text>
                            <For each={thread.workstreams.slice(0, 3)}>
                              {(ws) => {
                                const latestMsg = ws.messages[ws.messages.length - 1]
                                const ephBadge = ws.ephemeral
                                  ? ` [eph:${ws.ephemeral.role}->${ws.ephemeral.baseAgent}:${ws.ephemeral.status}]`
                                  : ''
                                const stepRef = ws.stepKey ? ` step=${ws.stepKey}` : ''
                                const bodyPreview = latestMsg
                                  ? ` #${latestMsg.seq} @${latestMsg.from}: ${latestMsg.body.slice(0, 32)}`
                                  : ''
                                return (
                                  <text fg={fg()}>
                                    {`    │  • ${ws.workstream}${stepRef}${ephBadge} [${ws.statusTag}]${bodyPreview}`}
                                  </text>
                                )
                              }}
                            </For>
                          </box>
                        )}
                      </For>
                    </box>
                  )}
                </For>
              </Show>
            </box>

            {/* Agent Handoffs */}
            <box marginTop={1} flexDirection="column">
              <text fg={accent()} attributes={1}>
                {`${isPt() ? 'TROCAS ENTRE AGENTES (@menções)' : 'AGENT HANDOFFS (@mentions)'} (${snapshot().interactions.edges.length})`}
              </text>
              <Show
                when={snapshot().interactions.edges.length > 0}
                fallback={<text fg={muted()}>{t(I18N.cockpit.noInteractions, lang())}</text>}
              >
                <For each={snapshot().interactions.edges.slice(-8)}>
                  {(edge) => {
                    const tagColor =
                      edge.tag === 'done'
                        ? isLight()
                          ? '#047857'
                          : '#49d9ab'
                        : edge.tag === 'blocker' || edge.tag === 'deadlock'
                          ? errFg()
                          : edge.tag === 'claim' || edge.tag === 'handoff'
                            ? accent()
                            : isLight()
                              ? '#0369a1'
                              : '#38bdf8'
                    const replyRef = edge.replyToSeq !== undefined ? ` re:#${edge.replyToSeq}` : ''
                    const tagPill = edge.tag ? ` [${edge.tag}]` : ''
                    return (
                      <box flexDirection="row">
                        <text fg={muted()}>{`  #${edge.seq} `}</text>
                        <text fg={fg()}>{`@${edge.from} → @${edge.target}`}</text>
                        <text fg={tagColor}>{tagPill}</text>
                        <Show when={replyRef.length > 0}>
                          <text fg={muted()}>{replyRef}</text>
                        </Show>
                      </box>
                    )
                  }}
                </For>
              </Show>
            </box>
          </box>
        </Show>

        {/* Page 3: Safety & Steps */}
        <Show when={tab() === 'flightdeck'}>
          <box flexDirection="column" marginTop={1}>
            <text fg={accent()} attributes={1}>
              {isPt() ? 'RESUMO DAS ETAPAS' : 'STEP SUMMARY'}
            </text>
            <text fg={muted()}>{`  ${snapshot().flightdeck.gateSummary}`}</text>
            <Show
              when={snapshot().attention.length > 0}
              fallback={
                <text fg={muted()}>
                  {isPt() ? '  ✓ 0 itens de atenção pendentes' : '  ✓ 0 attention items pending'}
                </text>
              }
            >
              <box
                onMouseDown={stopMouseEvent}
                onMouseUp={(event: any) =>
                  handleMouseClick(event, () => cockpitController?.setTab('swarm'))
                }
              >
                <text fg={isLight() ? '#b45309' : '#fbbf24'} attributes={1}>
                  {isPt()
                    ? `  ⚠ ${snapshot().attention.length} item(ns) aguardando revisão — pressione 2 (Equipe)`
                    : `  ⚠ ${snapshot().attention.length} item(s) awaiting review — press 2 (Team)`}
                </text>
              </box>
            </Show>

            <box marginTop={1} flexDirection="column">
              <text fg={accent()} attributes={1}>
                {isPt() ? 'ETAPAS DAS TAREFAS' : 'TASK STEPS'}
              </text>
              <Show when={snapshot().flightdeck.stepsCorrupt}>
                <text fg={errFg()}>
                  {isPt()
                    ? '  ⚠ step-ledger.json está ilegível (corrompido) — estado desconhecido'
                    : '  ⚠ step-ledger.json is unreadable (corrupt) — state unknown, not empty'}
                </text>
              </Show>
              <Show
                when={snapshot().flightdeck.steps.length > 0}
                fallback={
                  <text fg={muted()}>
                    {isPt() ? '  (nenhuma etapa registrada ainda)' : '  (no active task steps yet)'}
                  </text>
                }
              >
                <For each={snapshot().flightdeck.steps.slice(0, STEP_ROWS)}>
                  {(st, idx) => {
                    const sel = () => idx() === selectedRow()
                    const keyWidth = Math.max(10, Math.min(20, Math.floor(innerWidth() * 0.24)))
                    const stateWidth = 11
                    // No room means no preview: Enter shows it all, and a wrapped row would hide steps.
                    const objMax = Math.max(
                      0,
                      innerWidth() - keyWidth - stateWidth - st.agent.length - 12,
                    )
                    const baseColor =
                      st.state === 'blocked' || st.state === 'rolled_back'
                        ? errFg()
                        : st.state === 'done'
                          ? success()
                          : fg()
                    return (
                      <box
                        id={rowId(idx())}
                        flexDirection="column"
                        onMouseDown={stopMouseEvent}
                        onMouseUp={(event: any) =>
                          handleMouseClick(event, () => {
                            setSelectedRow(idx())
                            setShowDetail((v) => !v)
                          })
                        }
                      >
                        <text fg={sel() ? accent() : baseColor} attributes={sel() ? 1 : 0}>
                          {`  ${sel() ? sym('▸', '>') : ' '} ${clip(st.stepKey, keyWidth).padEnd(keyWidth)} [${st.state.padEnd(stateWidth)}] @${st.agent}  ${clip(st.objective, objMax)}`}
                        </text>
                        <Show when={sel() && showDetail()}>
                          <text fg={fg()}>{`      ${st.objective}`}</text>
                          <text fg={muted()}>{`      ${formatStepDetail(st)}`}</text>
                        </Show>
                      </box>
                    )
                  }}
                </For>
              </Show>
            </box>

            {/* Deepwork plans (P0 observability): progress, blocked and
              pending-decision badges; click a plan to expand its tasks,
              pending decisions and journal tail. Corrupt plans banner. */}
            <box marginTop={1} flexDirection="column">
              <text fg={accent()} attributes={1}>
                {`${isPt() ? 'PLANOS DEEPWORK' : 'DEEPWORK PLANS'} (${snapshot().deepwork?.totalPlans ?? 0})`}
              </text>
              <Show when={(snapshot().deepwork?.corruptCount ?? 0) > 0}>
                <text fg={errFg()}>
                  {isPt()
                    ? `  ⚠ ${snapshot().deepwork?.corruptCount ?? 0} plano(s) deepwork corrompido(s) — plan.json ilegível, estado desconhecido (não vazio)`
                    : `  ⚠ ${snapshot().deepwork?.corruptCount ?? 0} corrupt deepwork plan(s) — plan.json unreadable, state unknown (not empty)`}
                </text>
              </Show>
              <Show
                when={(snapshot().deepwork?.plans?.length ?? 0) > 0}
                fallback={
                  <text fg={muted()}>
                    {isPt()
                      ? '  ○ nenhum plano deepwork (plan.json) ainda'
                      : '  ○ no deepwork plans (plan.json) yet'}
                  </text>
                }
              >
                <For each={snapshot().deepwork?.plans ?? []}>
                  {(plan) => {
                    const expanded = () => expandedDeepwork() === plan.slug
                    const stateBadge =
                      plan.state === 'corrupt'
                        ? isPt()
                          ? '[corrompido]'
                          : '[corrupt]'
                        : plan.state === 'empty'
                          ? isPt()
                            ? '[vazio]'
                            : '[empty]'
                          : ''
                    const decisionBadge =
                      plan.pendingDecisionCount > 0
                        ? isPt()
                          ? `[⚠ ${plan.pendingDecisionCount} decisão(ões) pendente(s)]`
                          : `[⚠ ${plan.pendingDecisionCount} decision(s) pending]`
                        : isPt()
                          ? '[✓ decisões em dia]'
                          : '[✓ decisions clear]'
                    const blockedBadge =
                      plan.tasksBlocked > 0
                        ? isPt()
                          ? `[bloqueadas/falhas ${plan.tasksBlocked}]`
                          : `[blocked/failed ${plan.tasksBlocked}]`
                        : ''
                    return (
                      <box
                        flexDirection="column"
                        onMouseDown={stopMouseEvent}
                        onMouseUp={(event: any) =>
                          handleMouseClick(event, () =>
                            setExpandedDeepwork((cur) => (cur === plan.slug ? null : plan.slug)),
                          )
                        }
                      >
                        <text
                          fg={plan.state === 'corrupt' ? errFg() : fg()}
                          attributes={expanded() ? 1 : 0}
                        >
                          {clip(
                            `  ${expanded() ? sym('▾', 'v') : sym('▸', '>')} ${plan.slug} ${sym('—', '-')} ${plan.title} [${plan.tasksDone}/${plan.tasksTotal} ${isPt() ? 'concluídas' : 'done'}] ${decisionBadge}${blockedBadge ? ` ${blockedBadge}` : ''}${stateBadge ? ` ${stateBadge}` : ''}${plan.updatedAt ? ` updated=${plan.updatedAt}` : ''}`,
                            Math.max(10, innerWidth() - 2),
                          )}
                        </text>
                        <Show when={plan.state === 'corrupt'}>
                          <text fg={errFg()}>
                            {clip(
                              `      ${sym('⚠', '!')} ${isPt() ? 'plan.json corrompido — estado desconhecido' : 'corrupt plan.json — state unknown'}${plan.error ? `: ${plan.error}` : ''}`,
                              Math.max(10, innerWidth() - 8),
                            )}
                          </text>
                        </Show>
                        <Show when={expanded()}>
                          <For each={plan.tasks.slice(0, 8)}>
                            {(task) => (
                              <text fg={muted()}>
                                {clipText(
                                  `      [${task.state}] ${task.id} ${task.title}`,
                                  Math.max(10, innerWidth() - 8),
                                )}
                              </text>
                            )}
                          </For>
                          <Show when={plan.tasksTotal > 8}>
                            <text fg={muted()}>
                              {isPt()
                                ? `      +${plan.tasksTotal - 8} tarefa(s) a mais (mostrando 8 de ${plan.tasksTotal})`
                                : `      +${plan.tasksTotal - 8} more task(s) (showing 8 of ${plan.tasksTotal})`}
                            </text>
                          </Show>
                          <Show when={plan.tasksTruncated}>
                            <text fg={muted()}>
                              {isPt()
                                ? `      tarefas limitadas a 50 no estado (total ${plan.tasksTotal})`
                                : `      tasks capped at 50 in state (total ${plan.tasksTotal})`}
                            </text>
                          </Show>
                          <Show
                            when={plan.pendingDecisions.length > 0}
                            fallback={
                              <text fg={muted()}>
                                {isPt()
                                  ? '      ✓ nenhuma decisão pendente'
                                  : '      ✓ no pending decisions'}
                              </text>
                            }
                          >
                            <For each={plan.pendingDecisions.slice(0, 5)}>
                              {(dec) => (
                                <text fg={errFg()}>
                                  {clipText(
                                    `      [pending ${dec.id}] ${dec.question}`,
                                    Math.max(10, innerWidth() - 8),
                                  )}
                                </text>
                              )}
                            </For>
                            {/* Follow-up: keyboard expansion for overflow pending
                              decisions is not built yet; the overflow is noted. */}
                            <Show when={plan.pendingDecisionCount > 5}>
                              <text fg={muted()}>
                                {isPt()
                                  ? `      +${plan.pendingDecisionCount - 5} mais decisão(ões) pendente(s) (mostrando 5 de ${plan.pendingDecisionCount})`
                                  : `      +${plan.pendingDecisionCount - 5} more pending decision(s) (showing 5 of ${plan.pendingDecisionCount})`}
                              </text>
                            </Show>
                          </Show>
                          <text fg={muted()}>
                            {isPt()
                              ? `      done_when: ${plan.doneWhenCount} critério(s) de conclusão`
                              : `      done_when: ${plan.doneWhenCount} completion criteria`}
                          </text>
                          <Show when={plan.journalTail.length > 0}>
                            <For each={plan.journalTail.slice(-3)}>
                              {(ev) => (
                                <text fg={muted()}>
                                  {clipText(
                                    `      journal: ${ev.type} @${ev.timestamp || '?'}${ev.taskId ? ` task=${ev.taskId}` : ''}`,
                                    Math.max(10, innerWidth() - 8),
                                  )}
                                </text>
                              )}
                            </For>
                          </Show>
                        </Show>
                      </box>
                    )
                  }}
                </For>
                <Show when={(snapshot().deepwork?.overflowCount ?? 0) > 0}>
                  <text fg={muted()}>
                    {isPt()
                      ? `  +${snapshot().deepwork?.overflowCount ?? 0} plano(s) deepwork não listados (limite 20)`
                      : `  +${snapshot().deepwork?.overflowCount ?? 0} more deepwork plan(s) not listed (cap 20)`}
                  </text>
                </Show>
              </Show>
            </box>

            <box marginTop={1} flexDirection="column">
              <text fg={accent()} attributes={1}>
                {isPt() ? 'EVENTOS RECENTES' : 'RECENT EVENTS'}
              </text>
              <Show
                when={snapshot().flightdeck.logs.length > 0}
                fallback={
                  <text fg={muted()}>
                    {isPt()
                      ? '  (nenhum evento de telemetria capturado ainda)'
                      : '  (no bus telemetry events captured yet)'}
                  </text>
                }
              >
                <For each={snapshot().flightdeck.logs.slice(0, 8)}>
                  {(ev, idx) => {
                    const detailMax = Math.max(
                      12,
                      innerWidth() - ev.kind.length - ev.agent.length - 8,
                    )
                    const showLogDetail = () =>
                      snapshot().flightdeck.steps.length === 0 &&
                      idx() === selectedRow() &&
                      showDetail()
                    return (
                      <box flexDirection="column">
                        <text fg={ev.severity === 'error' ? errFg() : muted()}>
                          {`  [${ev.kind}] @${ev.agent}: ${clipText(ev.detail, detailMax)}`}
                        </text>
                        <Show when={showLogDetail()}>
                          <text fg={fg()}>{`      ${ev.detail}`}</text>
                        </Show>
                      </box>
                    )
                  }}
                </For>
              </Show>
            </box>

            {/* J-Series Telemetry (bounded .pantheon/logs/j-telemetry.jsonl) */}
            <box marginTop={1} flexDirection="column">
              <text fg={accent()} attributes={1}>
                {isPt() ? 'TELEMETRIA J-SERIES (J1/J3/J4)' : 'J-SERIES TELEMETRY (J1/J3/J4)'}
              </text>
              <For each={['J1', 'J3', 'J4'] as const}>
                {(ptKey) => {
                  const ptData = () => snapshot().flightdeck.jTelemetry?.points[ptKey]
                  const hits = () => {
                    const d = ptData()
                    return d && snapshot().flightdeck.jTelemetry?.state === 'ok'
                      ? String(d.hits)
                      : '—'
                  }
                  const blocks = () => {
                    const d = ptData()
                    return d && snapshot().flightdeck.jTelemetry?.state === 'ok'
                      ? String(d.blocks)
                      : '—'
                  }
                  const latency = () => {
                    const ms = ptData()?.avgLatencyMs
                    return typeof ms === 'number' ? `${ms.toFixed(1)}ms` : '—'
                  }
                  const cost = () => {
                    const usd = ptData()?.totalCostUsd
                    return typeof usd === 'number' ? `$${usd.toFixed(4)}` : '—'
                  }
                  return (
                    <text fg={muted()}>
                      {`  ${ptKey}  hits=${hits()}  blocks=${blocks()}  latency=${latency()}  cost=${cost()}`}
                    </text>
                  )
                }}
              </For>
              <Show when={(snapshot().flightdeck.jTelemetry?.corruptLines ?? 0) > 0}>
                <text fg={warnFg()}>
                  {isPt()
                    ? `  ${sym('⚠', '!')} linhas corrompidas ignoradas: ${snapshot().flightdeck.jTelemetry?.corruptLines ?? 0}`
                    : `  ${sym('⚠', '!')} corrupt lines skipped: ${snapshot().flightdeck.jTelemetry?.corruptLines ?? 0}`}
                </text>
              </Show>
            </box>

            {/* Waterfall strip (P0 observability): textual spans, status as
              text (never color-only), parent linkage by short span id. */}
            <box marginTop={1} flexDirection="column">
              <text fg={accent()} attributes={1}>
                {`${isPt() ? 'CASCATA / RASTROS' : 'WATERFALL / TRACES'} (${snapshot().flightdeck.waterfall?.spans?.length ?? 0})`}
              </text>
              <Show when={snapshot().flightdeck.waterfall?.state === 'corrupt'}>
                <text fg={errFg()}>
                  {isPt()
                    ? `  ⚠ waterfall.jsonl corrompido — nenhum span válido (linhas corrompidas ignoradas: ${snapshot().flightdeck.waterfall?.corruptLines ?? 0})`
                    : `  ⚠ waterfall.jsonl corrupt — no valid spans (corrupt lines skipped: ${snapshot().flightdeck.waterfall?.corruptLines ?? 0})`}
                </text>
              </Show>
              <Show
                when={(snapshot().flightdeck.waterfall?.spans?.length ?? 0) > 0}
                fallback={
                  <text fg={muted()}>
                    {isPt() ? '  ○ nenhum span de cascata ainda' : '  ○ no waterfall spans yet'}
                  </text>
                }
              >
                <For each={(snapshot().flightdeck.waterfall?.spans ?? []).slice(-8)}>
                  {(span) => (
                    <text fg={span.status === 'error' ? errFg() : muted()}>
                      {clipText(
                        `  [${span.status}] ${span.operationName} trace=${span.traceId.slice(0, 8)} span=${span.spanId.slice(0, 8)} parent=${span.parentSpanId ? span.parentSpanId.slice(0, 8) : 'root'} ${Math.round(span.durationMs)}ms`,
                        Math.max(10, innerWidth() - 2),
                      )}
                    </text>
                  )}
                </For>
                <Show when={(snapshot().flightdeck.waterfall?.corruptLines ?? 0) > 0}>
                  <text fg={muted()}>
                    {isPt()
                      ? `  linhas corrompidas ignoradas: ${snapshot().flightdeck.waterfall?.corruptLines ?? 0}`
                      : `  corrupt lines skipped: ${snapshot().flightdeck.waterfall?.corruptLines ?? 0}`}
                  </text>
                </Show>
              </Show>
            </box>

            {/* Audit: durable approvals inbox + Jev/policy receipts + review
              verdicts + design evidence. Read-only — approve/reject happen
              via the chat approval flow, never here. */}
            <box marginTop={1} flexDirection="column">
              <text fg={accent()} attributes={1}>
                {`${t(I18N.cockpit.auditTitle, lang())} (${snapshot().audit?.approvalsSummary.pendingCount ?? 0} ${isPt() ? 'pendentes' : 'pending'})`}
              </text>
              <text fg={muted()}>{t(I18N.cockpit.auditReadOnlyNote, lang())}</text>

              <text fg={accent()} attributes={1}>
                {`  ${t(I18N.cockpit.approvalsTitle, lang())}`}
              </text>
              <Show when={snapshot().audit?.approvalsSummary.corrupt}>
                <text fg={errFg()}>
                  {clipText(
                    `  ⚠ ${isPt() ? 'approval-checkpoints.json corrompido — estado desconhecido (não vazio)' : 'approval-checkpoints.json corrupt — state unknown (not empty)'} (${snapshot().audit?.approvalsSummary.corruptEntries ?? 0} ${isPt() ? 'registro(s) corrompido(s)' : 'corrupt entr(ies)'})${snapshot().audit?.approvals.error ? `: ${snapshot().audit?.approvals.error}` : ''}`,
                    Math.max(10, innerWidth() - 2),
                  )}
                </text>
              </Show>
              <Show
                when={auditPending().length > 0}
                fallback={<text fg={muted()}>{t(I18N.cockpit.noPendingApprovals, lang())}</text>}
              >
                <For each={auditPending().slice(0, 5)}>
                  {(cp) => (
                    <text fg={muted()}>
                      {clipText(
                        `  [${cp.status}] ${cp.id.slice(0, 16)} ${cp.tool ?? cp.stepKey ?? 'approval'}${cp.stepKey && cp.tool ? ` · ${cp.stepKey}` : ''} · ${formatApprovalCountdown(cp.expiresInMs ?? 0, isPt())}`,
                        Math.max(10, innerWidth() - 2),
                      )}
                    </text>
                  )}
                </For>
                <Show when={(snapshot().audit?.approvalsSummary.pendingCount ?? 0) > 5}>
                  <text fg={muted()}>
                    {isPt()
                      ? `  +${(snapshot().audit?.approvalsSummary.pendingCount ?? 0) - 5} aprovação(ões) pendente(s) não listada(s)`
                      : `  +${(snapshot().audit?.approvalsSummary.pendingCount ?? 0) - 5} more pending approval(s) not listed`}
                  </text>
                </Show>
              </Show>
              <Show when={auditHistory().length > 0}>
                <text fg={muted()}>{`  ${isPt() ? 'Histórico' : 'History'}`}</text>
                <For each={auditHistory().slice(0, 5)}>
                  {(cp) => (
                    <text fg={muted()}>
                      {clipText(
                        `  [${cp.status}] ${cp.id.slice(0, 16)} ${cp.tool ?? cp.stepKey ?? 'approval'}${cp.stepKey && cp.tool ? ` · ${cp.stepKey}` : ''}${cp.approver ? ` · ${cp.approver}` : ''}${cp.reason ? ` · ${cp.reason}` : ''}`,
                        Math.max(10, innerWidth() - 2),
                      )}
                    </text>
                  )}
                </For>
                <Show
                  when={
                    (snapshot().audit?.approvalsSummary.totalCheckpoints ?? 0) -
                      (snapshot().audit?.approvalsSummary.pendingCount ?? 0) >
                    Math.min(5, auditHistory().length)
                  }
                >
                  <text fg={muted()}>
                    {isPt()
                      ? `  +${(snapshot().audit?.approvalsSummary.totalCheckpoints ?? 0) - (snapshot().audit?.approvalsSummary.pendingCount ?? 0) - Math.min(5, auditHistory().length)} no histórico não listado(s) (limite 50)`
                      : `  +${(snapshot().audit?.approvalsSummary.totalCheckpoints ?? 0) - (snapshot().audit?.approvalsSummary.pendingCount ?? 0) - Math.min(5, auditHistory().length)} more in history not listed (cap 50)`}
                  </text>
                </Show>
              </Show>

              <text fg={accent()} attributes={1}>
                {`  ${t(I18N.cockpit.policyReceiptsTitle, lang())} (${snapshot().audit?.decisions.totalDecisions ?? 0})`}
              </text>
              <Show when={(snapshot().audit?.decisions.invalidHashCount ?? 0) > 0}>
                <text fg={errFg()}>
                  {isPt()
                    ? `  ⚠ ${snapshot().audit?.decisions.invalidHashCount ?? 0} recibo(s) com hash inválido — listados, não confiáveis`
                    : `  ⚠ ${snapshot().audit?.decisions.invalidHashCount ?? 0} receipt(s) with invalid hash — listed, not trusted`}
                </text>
              </Show>
              <Show
                when={auditDecisions().length > 0}
                fallback={<text fg={muted()}>{t(I18N.cockpit.noPolicyDecisions, lang())}</text>}
              >
                <For each={auditDecisions()}>
                  {(d) => (
                    <text fg={d.hashValid ? muted() : errFg()}>
                      {clipText(
                        `  ${d.decision} → ${d.effect} · policy v${d.policyVersion} · ses ${d.sessionID.slice(0, 12)} · hash ${d.hashValid ? '✓' : '✗'}`,
                        Math.max(10, innerWidth() - 2),
                      )}
                    </text>
                  )}
                </For>
                <Show
                  when={(snapshot().audit?.decisions.totalDecisions ?? 0) > auditDecisions().length}
                >
                  <text fg={muted()}>
                    {isPt()
                      ? `  +${(snapshot().audit?.decisions.totalDecisions ?? 0) - auditDecisions().length} recibo(s) não listados`
                      : `  +${(snapshot().audit?.decisions.totalDecisions ?? 0) - auditDecisions().length} more receipt(s) not listed`}
                  </text>
                </Show>
              </Show>

              <text fg={accent()} attributes={1}>
                {`  ${t(I18N.cockpit.reviewVerdictsTitle, lang())} (${auditVerdicts().length})`}
              </text>
              <Show
                when={auditVerdicts().length > 0}
                fallback={<text fg={muted()}>{t(I18N.cockpit.noReviewVerdicts, lang())}</text>}
              >
                <For each={auditVerdicts()}>
                  {(v) => {
                    const statusLabel = formatReviewVerdictStatus(v)
                    const metaLine = formatReviewVerdictMeta(v)
                    const isError =
                      v.severity === 'error' ||
                      statusLabel === 'blocked' ||
                      statusLabel.startsWith('blocked:') ||
                      statusLabel.startsWith('stalled:')
                    return (
                      <box flexDirection="column">
                        <text fg={isError ? errFg() : muted()}>
                          {clipText(
                            `  [${v.verdict}] [${statusLabel}] @${v.agent}: ${v.summary}`,
                            Math.max(10, innerWidth() - 2),
                          )}
                        </text>
                        <Show when={metaLine !== ''}>
                          <text fg={muted()}>
                            {clipText(`      ${metaLine}`, Math.max(10, innerWidth() - 6))}
                          </text>
                        </Show>
                        <Show
                          when={(v.lensBreakdown?.length ?? 0) > 0}
                          fallback={
                            <text fg={muted()}>
                              {`      ${t(I18N.cockpit.summaryOnlyNoLens, lang())}`}
                            </text>
                          }
                        >
                          <For each={v.lensBreakdown ?? []}>
                            {(lens) => (
                              <text fg={muted()}>
                                {clipText(
                                  `      lens ${lens.lens}: ${lens.count} finding(s)${lens.ruleIds.length > 0 ? ` (${lens.ruleIds.join(', ')})` : ''}`,
                                  Math.max(10, innerWidth() - 6),
                                )}
                              </text>
                            )}
                          </For>
                        </Show>
                      </box>
                    )
                  }}
                </For>
              </Show>
            </box>

            <box marginTop={1} flexDirection="row" gap={2}>
              <box
                onMouseDown={stopMouseEvent}
                onMouseUp={(event: any) =>
                  handleMouseClick(event, () => cockpitController?.exportReplay())
                }
              >
                <text fg={accent()} attributes={1}>
                  {isPt() ? '[ x Exportar Relatório de Execução ]' : '[ x Export Replay Trace ]'}
                </text>
              </box>
              <Show when={exportNote()}>
                {(note) => <text fg={success()}>{`✓ ${note()}`}</text>}
              </Show>
            </box>
          </box>
        </Show>
      </scrollbox>

      <text fg={muted()} flexShrink={0} height={1} wrapMode="none">
        {sym('─', '-').repeat(innerWidth())}
      </text>
      <text fg={muted()} flexShrink={0} height={1} wrapMode="none">
        {footerHint()}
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
      title: 'Swarm tab',
      bind: '2',
      run: () => {
        cockpitController?.setTab('swarm')
        return undefined
      },
    },
    {
      id: 'pantheon.cockpit.tab3',
      title: 'Flightdeck tab',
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
      id: 'pantheon.cockpit.clear-resolved',
      title: 'Clear resolved attention alerts',
      bind: 'c',
      run: () => {
        cockpitController?.clearResolved()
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
      title: 'Export Flightdeck replay trace',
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
