// biome-ignore-all lint/suspicious/noExplicitAny: OpenCode exposes its TUI API at runtime.
// biome-ignore-all lint/a11y/noStaticElementInteractions: TUI elements, not DOM
/** @jsxImportSource @opentui/solid */

/** cockpit-pages.tsx — the Overview, Team and Steps pages of the cockpit. */

import { createMemo, For, type JSX, Show } from 'solid-js'
import { artifactKindBadge, formatTaskProgress } from './artifacts-state.ts'
import {
  type buildSubagentTree,
  type CockpitAttentionItem,
  type CockpitSnapshot,
  type CockpitTabId,
  clipText,
  formatCockpitDuration,
  isAttentionItemResolved,
} from './cockpit-state.ts'
import { type CockpitPalette, limitColor, Panel, Row, stepGlyph, workerGlyph } from './cockpit-ui'
import {
  activityText,
  attentionLabel,
  attentionText,
  messageTagLabel,
  reasonText,
  stepDetailText,
  stepProgressSegments,
  stepStateLabel,
  timelineSpan,
  workerStateLabel,
} from './cockpit-view-model.ts'
import type { LimitGroup } from './provider-limits.ts'
import { cellWidth } from './sidebar-width.ts'

/** Rows drawn per list. The rest is counted on screen, and the cursor stops at the last drawn row. */
export const WORKER_ROWS = 40
export const STEP_ROWS = 60
export const ATTENTION_ROWS = 6
/** Two columns only when each side still fits a sentence. */
const WIDE_COLS = 104
const TIMELINE_WINDOW_MS = 30 * 60 * 1000

export const rowId = (index: number) => `pantheon-cockpit-row-${index}`

/** 0 can mean a free model or a price the host does not know, so it is never shown as "$0". */
export function formatCost(cost: number, digits = 2): string {
  if (!(cost > 0)) return '—'
  return cost < 0.01 ? '<$0.01' : `$${cost.toFixed(digits)}`
}

const formatTokens = (tokens: number): string =>
  tokens >= 1_000_000
    ? `${(tokens / 1_000_000).toFixed(1)}M`
    : tokens >= 1_000
      ? `${Math.round(tokens / 1_000)}K`
      : String(tokens)

export interface CockpitPageProps {
  readonly ui: CockpitPalette
  readonly isPt: () => boolean
  readonly cols: () => number
  readonly innerWidth: () => number
  readonly snapshot: () => CockpitSnapshot
  readonly attention: () => readonly CockpitAttentionItem[]
  readonly selectedRow: () => number
  readonly showDetail: () => boolean
  readonly selectRow: (index: number, toggleDetail?: boolean) => void
  readonly setTab: (tab: CockpitTabId) => void
  readonly openAttention: (item: CockpitAttentionItem) => void
}

const clipper = (props: CockpitPageProps) => (text: string, max: number) =>
  clipText(text, Math.max(1, max), props.ui.noColor())

const pad = (text: string, width: number): string =>
  text + ' '.repeat(Math.max(0, width - cellWidth(text)))

/** Inner text width of a panel that takes `share` of the page. */
const panelWidth = (props: CockpitPageProps, share = 1) =>
  Math.max(16, Math.floor(props.innerWidth() * share) - 5)

function Columns(props: {
  readonly wide: boolean
  readonly left: JSX.Element
  readonly right: JSX.Element
}): JSX.Element {
  return (
    <box flexDirection={props.wide ? 'row' : 'column'} gap={props.wide ? 1 : 0} flexShrink={0}>
      <box
        flexDirection="column"
        flexGrow={props.wide ? 3 : 0}
        flexBasis={props.wide ? 0 : 'auto'}
        flexShrink={0}
      >
        {props.left}
      </box>
      <box
        flexDirection="column"
        flexGrow={props.wide ? 2 : 0}
        flexBasis={props.wide ? 0 : 'auto'}
        flexShrink={0}
      >
        {props.right}
      </box>
    </box>
  )
}

/** One alert per line: what kind, what happened, who. */
function AttentionPanel(
  props: CockpitPageProps & {
    readonly width: number
    readonly limit: number
    /** Index of the first alert in the page's selectable rows; absent when they are not selectable. */
    readonly firstRow?: number
    readonly note?: string
    readonly onNoteClick?: () => void
  },
): JSX.Element {
  const clip = clipper(props)
  const labelWidth = () => 12
  return (
    <Show when={props.attention().length > 0}>
      <Panel
        ui={props.ui}
        title={
          props.isPt()
            ? `Precisa de você (${props.attention().length})`
            : `Needs you (${props.attention().length})`
        }
        tone={props.ui.warning()}
        note={props.note}
        onNoteClick={props.onNoteClick}
      >
        <For each={props.attention().slice(0, props.limit)}>
          {(item, index) => {
            const row = () => (props.firstRow ?? 0) + index()
            const selected = () => props.firstRow !== undefined && row() === props.selectedRow()
            const resolved = () =>
              isAttentionItemResolved(item, {
                steps: props.snapshot().flightdeck.steps,
                children: props.snapshot().team.rows,
              })
            const agent = `@${item.agent}`
            const tone = () =>
              resolved()
                ? props.ui.muted()
                : item.category === 'failure'
                  ? props.ui.error()
                  : props.ui.warning()
            return (
              <Row
                ui={props.ui}
                id={props.firstRow !== undefined ? rowId(row()) : undefined}
                selected={selected()}
                onClick={() => props.openAttention(item)}
              >
                <box flexDirection="row" height={1}>
                  <text fg={tone()} wrapMode="none">
                    {pad(
                      resolved()
                        ? props.isPt()
                          ? 'Resolvido'
                          : 'Resolved'
                        : attentionLabel(item, props.isPt()),
                      labelWidth(),
                    )}
                  </text>
                  <text
                    fg={resolved() ? props.ui.muted() : props.ui.text()}
                    wrapMode="none"
                    flexGrow={1}
                  >
                    {clip(attentionText(item), props.width - labelWidth() - cellWidth(agent) - 2)}
                  </text>
                  <text fg={props.ui.muted()} wrapMode="none" flexShrink={0}>
                    {agent}
                  </text>
                </box>
              </Row>
            )
          }}
        </For>
        <Show when={props.attention().length > props.limit}>
          <text fg={props.ui.muted()}>
            {props.isPt()
              ? `mais ${props.attention().length - props.limit}`
              : `${props.attention().length - props.limit} more`}
          </text>
        </Show>
      </Panel>
    </Show>
  )
}

function StepProgress(props: CockpitPageProps & { readonly width: number }): JSX.Element {
  const summary = () => props.snapshot().flightdeck.stepSummary
  const color = (kind: string) =>
    kind === 'done'
      ? props.ui.success()
      : kind === 'active'
        ? props.ui.info()
        : kind === 'blocked'
          ? props.ui.error()
          : props.ui.faint()
  const glyph = (kind: string) =>
    kind === 'done'
      ? props.ui.sym('━', '#')
      : kind === 'active'
        ? props.ui.sym('━', '=')
        : kind === 'blocked'
          ? props.ui.sym('━', '!')
          : props.ui.sym('─', '.')
  return (
    <box flexDirection="row" height={1}>
      <For each={stepProgressSegments(summary(), Math.max(8, props.width))}>
        {(seg) => (
          <text fg={color(seg.kind)} wrapMode="none">
            {glyph(seg.kind).repeat(seg.cells)}
          </text>
        )}
      </For>
    </box>
  )
}

const stepLegend = (props: CockpitPageProps): string => {
  const s = props.snapshot().flightdeck.stepSummary
  const pt = props.isPt()
  return [
    [s.done, pt ? (s.done === 1 ? 'pronta' : 'prontas') : 'done'],
    [s.inProgress, pt ? 'em andamento' : 'in progress'],
    [s.blocked + s.rolledBack + s.interrupted, pt ? 'com problema' : 'with a problem'],
    [s.pending, pt ? 'na fila' : 'waiting'],
  ]
    .filter(([count]) => Number(count) > 0)
    .map(([count, label]) => `${count} ${label}`)
    .join(', ')
}

export function OverviewPage(
  props: CockpitPageProps & {
    readonly openArtifact: (id: string) => void
    readonly limits: () => readonly LimitGroup[]
  },
): JSX.Element {
  const clip = clipper(props)
  const wide = () => props.cols() >= WIDE_COLS
  const leftWidth = () => panelWidth(props, wide() ? 0.6 : 1)
  const rightWidth = () => panelWidth(props, wide() ? 0.4 : 1)
  const overview = () => props.snapshot().overview
  const running = () => props.snapshot().team.rows.filter((row) => row.status === 'running')
  const issues = () =>
    overview().surfaces.filter((s) => /^(missing|ausente|unreadable|ilegível)/.test(s.status))
  const steps = () => props.snapshot().flightdeck
  return (
    <Columns
      wide={wide()}
      left={
        <>
          <AttentionPanel
            {...props}
            width={leftWidth()}
            limit={4}
            note={props.isPt() ? '2 abrir' : '2 open'}
            onNoteClick={() => props.setTab('team')}
          />
          <Panel
            ui={props.ui}
            title={props.isPt() ? 'Trabalhando agora' : 'Working now'}
            note={props.isPt() ? '2 equipe' : '2 team'}
            onNoteClick={() => props.setTab('team')}
          >
            <Show
              when={running().length > 0}
              fallback={
                <text fg={props.ui.muted()}>
                  {props.isPt() ? 'Nenhum agente trabalhando.' : 'No agent is working.'}
                </text>
              }
            >
              <For each={running().slice(0, 6)}>
                {(row) => (
                  <WorkerLines {...props} row={row} width={leftWidth()} timeline={undefined} />
                )}
              </For>
            </Show>
          </Panel>
        </>
      }
      right={
        <>
          <Panel
            ui={props.ui}
            title={props.isPt() ? 'Etapas' : 'Steps'}
            note={
              steps().steps.length > 0
                ? `${steps().stepSummary.done}/${steps().stepSummary.total}`
                : undefined
            }
            onNoteClick={() => props.setTab('flightdeck')}
          >
            <Show
              when={steps().steps.length > 0}
              fallback={
                <text fg={steps().stepsCorrupt ? props.ui.error() : props.ui.muted()}>
                  {steps().stepsCorrupt
                    ? props.isPt()
                      ? 'O registro de etapas está ilegível.'
                      : 'The step record cannot be read.'
                    : props.isPt()
                      ? 'Nenhuma etapa ainda.'
                      : 'No steps yet.'}
                </text>
              }
            >
              <StepProgress {...props} width={rightWidth()} />
              <text fg={props.ui.muted()}>{stepLegend(props)}</text>
            </Show>
          </Panel>
          <Panel
            ui={props.ui}
            title={props.isPt() ? 'Contexto' : 'Context'}
            note={
              overview().contextTokens > 0 && overview().contextWindow > 0
                ? `${overview().contextPercent}%`
                : undefined
            }
          >
            <Show
              when={overview().contextTokens > 0 && overview().contextWindow > 0}
              fallback={
                <text fg={props.ui.muted()}>
                  {props.isPt() ? 'Sem leitura ainda.' : 'No reading yet.'}
                </text>
              }
            >
              <Meter ui={props.ui} percent={overview().contextPercent} width={rightWidth()} />
              <text fg={props.ui.muted()} wrapMode="none">
                {clip(
                  props.isPt()
                    ? `${formatTokens(overview().contextTokens)} de ${formatTokens(overview().contextWindow)} tokens, gasto ${formatCost(overview().sessionCost)}`
                    : `${formatTokens(overview().contextTokens)} of ${formatTokens(overview().contextWindow)} tokens, ${formatCost(overview().sessionCost)} spent`,
                  rightWidth(),
                )}
              </text>
            </Show>
          </Panel>
          <Show when={props.limits().length > 0}>
            <Panel
              ui={props.ui}
              title={props.isPt() ? 'Limites' : 'Limits'}
              note={props.isPt() ? 'usado' : 'used'}
            >
              <For each={props.limits()}>
                {(group) => (
                  <>
                    <box flexDirection="row" justifyContent="space-between" height={1}>
                      <text fg={props.ui.text()} wrapMode="none">
                        {group.name}
                      </text>
                      <text fg={props.ui.muted()} wrapMode="none" flexShrink={0}>
                        {group.note}
                      </text>
                    </box>
                    <For each={group.rows}>
                      {(row) => (
                        <box flexDirection="row" justifyContent="space-between" height={1}>
                          <text fg={props.ui.muted()} wrapMode="none" flexShrink={0}>
                            {`  ${pad(row.label, 8)}`}
                          </text>
                          <text fg={limitColor(props.ui, row.level)} wrapMode="none" flexGrow={1}>
                            {row.percent.padStart(4)}
                          </text>
                          <text fg={props.ui.muted()} wrapMode="none" flexShrink={0}>
                            {row.end}
                          </text>
                        </box>
                      )}
                    </For>
                  </>
                )}
              </For>
            </Panel>
          </Show>
          <Panel
            ui={props.ui}
            title={props.isPt() ? 'Documentos' : 'Documents'}
            note={
              overview().artifactCounts.all > 0
                ? `a ${props.isPt() ? 'todos' : 'all'} (${overview().artifactCounts.all})`
                : undefined
            }
            onNoteClick={() => props.openArtifact('')}
          >
            <Show
              when={overview().recentArtifacts.length > 0}
              fallback={
                <text fg={props.ui.muted()}>
                  {props.isPt()
                    ? 'Nenhum plano, relatório ou decisão ainda.'
                    : 'No plan, report or decision yet.'}
                </text>
              }
            >
              <For each={overview().recentArtifacts}>
                {(art, index) => {
                  const progress = formatTaskProgress(art)
                  const kind = artifactKindBadge(art.kind, props.isPt()).toLowerCase()
                  const tail = [progress, art.age].filter(Boolean).join('  ')
                  const kindWidth = props.isPt() ? 11 : 10
                  return (
                    <Row
                      ui={props.ui}
                      id={rowId(index())}
                      selected={index() === props.selectedRow()}
                      onClick={() => props.openArtifact(art.id)}
                    >
                      <box flexDirection="row" height={1}>
                        <text fg={props.ui.muted()} wrapMode="none">
                          {pad(kind, kindWidth)}
                        </text>
                        <text fg={props.ui.text()} wrapMode="none" flexGrow={1}>
                          {clip(art.title, rightWidth() - kindWidth - cellWidth(tail) - 1)}
                        </text>
                        <text fg={props.ui.muted()} wrapMode="none" flexShrink={0}>
                          {tail}
                        </text>
                      </box>
                    </Row>
                  )
                }}
              </For>
            </Show>
          </Panel>
          <Show when={issues().length > 0}>
            <Panel
              ui={props.ui}
              title={props.isPt() ? 'Com problema' : 'Problems'}
              tone={props.ui.error()}
            >
              <For each={issues()}>
                {(item) => (
                  <text fg={props.ui.text()} wrapMode="none">
                    {clip(`${item.label}: ${item.status}`, rightWidth())}
                  </text>
                )}
              </For>
            </Panel>
          </Show>
        </>
      }
    />
  )
}

function Meter(props: {
  readonly ui: CockpitPalette
  readonly percent: number
  readonly width: number
}): JSX.Element {
  const filled = () =>
    Math.max(props.percent > 0 ? 1 : 0, Math.round((props.percent / 100) * props.width))
  const color = () =>
    props.percent >= 85
      ? props.ui.error()
      : props.percent >= 60
        ? props.ui.warning()
        : props.ui.accent()
  return (
    <box flexDirection="row" height={1}>
      <text fg={color()} wrapMode="none">
        {props.ui.sym('━', '#').repeat(filled())}
      </text>
      <text fg={props.ui.faint()} wrapMode="none">
        {props.ui.sym('─', '.').repeat(Math.max(0, props.width - filled()))}
      </text>
    </box>
  )
}

type WorkerRow = CockpitSnapshot['team']['rows'][number]

/** A worker: who and what on the first line, what it is doing right now on the second. */
function WorkerLines(
  props: CockpitPageProps & {
    readonly row: WorkerRow
    readonly width: number
    readonly timeline: { readonly from: number; readonly to: number } | undefined
    readonly prefix?: string
    readonly orphan?: boolean
    readonly detail?: boolean
  },
): JSX.Element {
  const clip = clipper(props)
  const mark = () => workerGlyph(props.ui, props.row)
  const nameWidth = () => (props.cols() < 80 ? 9 : 11)
  const barWidth = () => (props.timeline && props.width >= 84 ? 22 : 0)
  const tail = () =>
    `${formatCockpitDuration(props.row.durationSec).padStart(6)}  ${formatCost(props.row.cost).padStart(6)}`
  const span = () => {
    const window = props.timeline
    return window && barWidth() > 0 ? timelineSpan(props.row, window, barWidth()) : undefined
  }
  const waiting = () =>
    props.row.attention === 'permission'
      ? props.isPt()
        ? 'espera sua permissão'
        : 'waits for your permission'
      : props.row.attention === 'question'
        ? props.isPt()
          ? 'espera sua resposta'
          : 'waits for your answer'
        : ''
  const second = () =>
    waiting() ||
    (props.row.status === 'running' ? activityText(props.row.activity, props.isPt()) : '')
  const titleWidth = () =>
    props.width -
    cellWidth(props.prefix ?? '') -
    2 -
    nameWidth() -
    (barWidth() > 0 ? barWidth() + 2 : 0) -
    cellWidth(tail()) -
    1
  return (
    <box flexDirection="column" flexShrink={0}>
      <box flexDirection="row" height={1}>
        {/* An empty text still takes one cell. */}
        <Show when={props.prefix}>
          <text fg={props.ui.faint()} wrapMode="none">
            {props.prefix}
          </text>
        </Show>
        <text fg={mark().color} wrapMode="none">
          {`${mark().glyph} `}
        </text>
        <text fg={props.ui.text()} attributes={1} wrapMode="none">
          {pad(clip(props.row.agent, nameWidth() - 1), nameWidth())}
        </text>
        <text
          fg={props.row.status === 'running' ? props.ui.text() : props.ui.muted()}
          wrapMode="none"
        >
          {pad(
            clip(
              `${props.row.description ?? workerStateLabel(props.row.status, props.isPt())}${props.orphan ? (props.isPt() ? ' (sem origem)' : ' (no parent)') : ''}`,
              titleWidth(),
            ),
            titleWidth(),
          )}
        </text>
        <Show when={span()}>
          {(bar) => (
            <box flexDirection="row">
              <text fg={props.ui.faint()} wrapMode="none">
                {` ${props.ui.sym('─', '.').repeat(bar().before)}`}
              </text>
              <text fg={mark().color} wrapMode="none">
                {props.ui.sym('━', '#').repeat(bar().length)}
              </text>
              <text fg={props.ui.faint()} wrapMode="none">
                {`${props.ui.sym('─', '.').repeat(bar().after)} `}
              </text>
            </box>
          )}
        </Show>
        <text fg={props.ui.muted()} wrapMode="none" flexShrink={0}>
          {` ${tail()}`}
        </text>
      </box>
      <Show when={second() !== ''}>
        <text fg={waiting() ? props.ui.warning() : props.ui.muted()} wrapMode="none">
          {clip(
            `${' '.repeat(cellWidth(props.prefix ?? '') + 2 + nameWidth())}${second()}`,
            props.width,
          )}
        </text>
      </Show>
      <Show when={props.detail}>
        <text fg={props.ui.muted()}>
          {[
            `${' '.repeat(2 + nameWidth())}${workerStateLabel(props.row.status, props.isPt())}`,
            `${formatTokens(props.row.tokens)} tokens`,
            props.row.model ??
              (props.isPt() ? 'modelo herdado da conversa' : 'model inherited from the session'),
            props.row.id,
          ].join('  ')}
        </text>
      </Show>
    </box>
  )
}

export function TeamPage(
  props: CockpitPageProps & {
    readonly tree: () => ReturnType<typeof buildSubagentTree>
    readonly treeView: () => boolean
    readonly toggleTree: () => void
    readonly notice: () => string | null
    readonly resolvedCount: () => number
    readonly clearResolved: () => void
  },
): JSX.Element {
  const clip = clipper(props)
  const wide = () => props.cols() >= WIDE_COLS
  const width = () => panelWidth(props)
  const team = () => props.snapshot().team
  const timeline = createMemo(() => {
    const rows = team().rows
    const to = Math.max(
      ...rows.map((r) =>
        r.status === 'running' ? r.startedAt + r.durationSec * 1000 : r.updatedAt,
      ),
    )
    const from = Math.max(to - TIMELINE_WINDOW_MS, Math.min(...rows.map((r) => r.startedAt)))
    return { from, to }
  })
  const counts = () => {
    const pt = props.isPt()
    const active = team().activeCount - team().waitingCount
    return [
      [active, pt ? 'trabalhando' : 'working'],
      [team().waitingCount, pt ? 'esperando você' : 'waiting for you'],
      [team().completedCount, pt ? (team().completedCount === 1 ? 'pronto' : 'prontos') : 'done'],
      [team().failedCount, pt ? 'com falha' : 'failed'],
    ]
      .filter(([count]) => Number(count) > 0)
      .map(([count, label]) => `${count} ${label}`)
      .concat(team().totalCost > 0 ? [formatCost(team().totalCost)] : [])
      .join(', ')
  }
  const workerCount = () =>
    Math.min(WORKER_ROWS, props.treeView() ? props.tree().flat.length : team().rows.length)
  const waves = () => props.snapshot().flightdeck.executionWaves
  const threads = () => props.snapshot().threads.groups
  const edges = () => props.snapshot().interactions.edges
  const half = () => panelWidth(props, wide() ? 0.5 : 1)
  return (
    <box flexDirection="column" flexShrink={0}>
      <AttentionPanel
        {...props}
        width={width()}
        limit={ATTENTION_ROWS}
        firstRow={workerCount()}
        note={
          props.notice() ??
          (props.resolvedCount() > 0
            ? props.isPt()
              ? `c limpar ${props.resolvedCount()} resolvidos`
              : `c clear ${props.resolvedCount()} resolved`
            : undefined)
        }
        onNoteClick={props.clearResolved}
      />
      <Panel
        ui={props.ui}
        title={props.isPt() ? 'Equipe' : 'Team'}
        note={
          team().rows.length > 0
            ? props.treeView()
              ? props.isPt()
                ? 't lista'
                : 't list'
              : props.isPt()
                ? 't árvore'
                : 't tree'
            : undefined
        }
        onNoteClick={props.toggleTree}
      >
        <Show
          when={team().rows.length > 0}
          fallback={
            <text fg={props.ui.muted()}>
              {props.isPt()
                ? 'Nenhum agente foi chamado nesta conversa.'
                : 'No agent was called in this session.'}
            </text>
          }
        >
          <text fg={props.ui.muted()} wrapMode="none" height={1}>
            {clip(counts(), width())}
          </text>
          <box height={1} />
          <Show
            when={props.treeView()}
            fallback={
              <For each={team().rows.slice(0, WORKER_ROWS)}>
                {(row, index) => (
                  <Row
                    ui={props.ui}
                    id={rowId(index())}
                    selected={index() === props.selectedRow()}
                    onClick={() => props.selectRow(index(), true)}
                  >
                    <WorkerLines
                      {...props}
                      row={row}
                      width={width()}
                      timeline={timeline()}
                      detail={index() === props.selectedRow() && props.showDetail()}
                    />
                  </Row>
                )}
              </For>
            }
          >
            <For each={props.tree().flat.slice(0, WORKER_ROWS)}>
              {(node, index) => (
                <Row
                  ui={props.ui}
                  id={rowId(index())}
                  selected={index() === props.selectedRow()}
                  onClick={() => props.selectRow(index(), true)}
                >
                  <WorkerLines
                    {...props}
                    row={node.entry as WorkerRow}
                    width={width()}
                    timeline={undefined}
                    prefix={node.prefix}
                    orphan={node.isOrphan}
                    detail={index() === props.selectedRow() && props.showDetail()}
                  />
                </Row>
              )}
            </For>
            <Show when={props.tree().cycleCount > 0}>
              <text fg={props.ui.warning()}>
                {props.isPt()
                  ? `${props.tree().cycleCount} ligação circular entre agentes, mostrada só uma vez`
                  : `${props.tree().cycleCount} circular link between agents, shown once`}
              </text>
            </Show>
          </Show>
          <Show when={team().rows.length > WORKER_ROWS}>
            <text fg={props.ui.muted()}>
              {props.isPt()
                ? `mais ${team().rows.length - WORKER_ROWS} não exibidos`
                : `${team().rows.length - WORKER_ROWS} more not shown`}
            </text>
          </Show>
        </Show>
      </Panel>
      <Show when={props.treeView() && (waves()?.waves.length ?? 0) > 0}>
        <Panel ui={props.ui} title={props.isPt() ? 'Ordem de execução' : 'Execution order'}>
          <For each={waves()?.waves ?? []}>
            {(wave) => (
              <box flexDirection="row" height={1}>
                <text fg={props.ui.muted()} wrapMode="none">
                  {pad(props.isPt() ? `Onda ${wave.wave}` : `Wave ${wave.wave}`, 9)}
                </text>
                <text
                  fg={wave.blocked > 0 ? props.ui.error() : props.ui.text()}
                  wrapMode="none"
                  flexGrow={1}
                >
                  {clip(wave.steps.map((s) => s.stepKey).join(', '), width() - 20)}
                </text>
                <text fg={props.ui.muted()} wrapMode="none" flexShrink={0}>
                  {`${wave.done}/${wave.steps.length}`}
                </text>
              </box>
            )}
          </For>
          <Show when={waves()?.hasCycles}>
            <text fg={props.ui.warning()}>
              {props.isPt()
                ? `Dependência circular entre: ${waves()?.cycleStepKeys.join(', ')}`
                : `Circular dependency between: ${waves()?.cycleStepKeys.join(', ')}`}
            </text>
          </Show>
        </Panel>
      </Show>
      <Show when={threads().length > 0 || edges().length > 0}>
        <Columns
          wide={wide()}
          left={
            <Panel ui={props.ui} title={props.isPt() ? 'Objetivos' : 'Goals'}>
              <For each={threads().slice(0, 4)}>
                {(group) => (
                  <box flexDirection="column">
                    <text fg={props.ui.text()} wrapMode="none">
                      {clip(group.goal, half())}
                    </text>
                    <For each={group.threads.flatMap((th) => th.workstreams).slice(0, 3)}>
                      {(ws) => {
                        const last = ws.messages[ws.messages.length - 1]
                        const line = last
                          ? `${ws.workstream}: @${last.from} ${last.body.replace(/^\s*\[[a-z]+\]\s*/i, '')}`
                          : ws.workstream
                        return (
                          <text fg={props.ui.muted()} wrapMode="none">
                            {`  ${clip(line, half() - 2)}`}
                          </text>
                        )
                      }}
                    </For>
                  </box>
                )}
              </For>
            </Panel>
          }
          right={
            <Panel
              ui={props.ui}
              title={props.isPt() ? 'Conversas entre agentes' : 'Agent messages'}
              note={edges().length > 6 ? `${edges().length}` : undefined}
            >
              <For each={edges().slice(-6)}>
                {(edge) => (
                  <box flexDirection="row" height={1}>
                    <text fg={props.ui.text()} wrapMode="none" flexGrow={1}>
                      {`${edge.from} ${props.ui.sym('→', '->')} ${edge.target}`}
                    </text>
                    <text
                      fg={
                        edge.tag === 'blocker' || edge.tag === 'deadlock'
                          ? props.ui.error()
                          : edge.tag === 'done'
                            ? props.ui.success()
                            : props.ui.muted()
                      }
                      wrapMode="none"
                      flexShrink={0}
                    >
                      {messageTagLabel(edge.tag, props.isPt())}
                    </text>
                  </box>
                )}
              </For>
            </Panel>
          }
        />
      </Show>
    </box>
  )
}

export function StepsPage(
  props: CockpitPageProps & {
    readonly expandedPlan: () => string | null
    readonly togglePlan: (slug: string) => void
    readonly diagnosticsOpen: () => boolean
    readonly toggleDiagnostics: () => void
    readonly diagnostics: () => JSX.Element
    readonly diagnosticsSummary: () => string
  },
): JSX.Element {
  const clip = clipper(props)
  const width = () => panelWidth(props)
  const deck = () => props.snapshot().flightdeck
  const plans = () => props.snapshot().deepwork
  return (
    <box flexDirection="column" flexShrink={0}>
      <Panel
        ui={props.ui}
        title={props.isPt() ? 'Etapas' : 'Steps'}
        note={
          deck().steps.length > 0
            ? `${deck().stepSummary.done}/${deck().stepSummary.total}`
            : undefined
        }
      >
        <Show when={deck().stepsCorrupt}>
          <text fg={props.ui.error()}>
            {props.isPt()
              ? 'O arquivo step-ledger.json está corrompido, então o estado das etapas é desconhecido.'
              : 'step-ledger.json is corrupt, so the state of the steps is unknown.'}
          </text>
        </Show>
        <Show
          when={deck().steps.length > 0}
          fallback={
            <Show when={!deck().stepsCorrupt}>
              <text fg={props.ui.muted()}>
                {props.isPt() ? 'Nenhuma etapa registrada ainda.' : 'No step recorded yet.'}
              </text>
            </Show>
          }
        >
          <StepProgress {...props} width={width()} />
          <text fg={props.ui.muted()} wrapMode="none" height={1}>
            {clip(stepLegend(props), width())}
          </text>
          <box height={1} />
          <For each={deck().steps.slice(0, STEP_ROWS)}>
            {(step, index) => {
              const selected = () => index() === props.selectedRow()
              const mark = () => stepGlyph(props.ui, step.state)
              const state = () => stepStateLabel(step.state, props.isPt())
              const stateWidth = 13
              const agentWidth = props.cols() < 80 ? 0 : 11
              return (
                <Row
                  ui={props.ui}
                  id={rowId(index())}
                  selected={selected()}
                  onClick={() => props.selectRow(index(), true)}
                >
                  <box flexDirection="row" height={1}>
                    <text fg={mark().color} wrapMode="none">
                      {`${mark().glyph} `}
                    </text>
                    <text
                      fg={
                        step.state === 'done' || step.state === 'pending'
                          ? props.ui.muted()
                          : props.ui.text()
                      }
                      wrapMode="none"
                      flexGrow={1}
                    >
                      {clip(step.objective || step.stepKey, width() - 3 - stateWidth - agentWidth)}
                    </text>
                    <Show when={agentWidth > 0}>
                      <text fg={props.ui.muted()} wrapMode="none" flexShrink={0}>
                        {pad(clip(step.agent, agentWidth - 1), agentWidth)}
                      </text>
                    </Show>
                    <text fg={mark().color} wrapMode="none" flexShrink={0}>
                      {pad(state(), stateWidth)}
                    </text>
                  </box>
                  <Show when={step.blockReason && step.state !== 'done'}>
                    <text fg={props.ui.muted()} wrapMode="none">
                      {`  ${clip(reasonText(step.blockReason ?? '', props.isPt()), width() - 2)}`}
                    </text>
                  </Show>
                  <Show when={selected() && props.showDetail()}>
                    <text fg={props.ui.muted()}>{stepDetailText(step, props.isPt())}</text>
                  </Show>
                </Row>
              )
            }}
          </For>
          <Show when={deck().steps.length > STEP_ROWS}>
            <text fg={props.ui.muted()}>
              {props.isPt()
                ? `mais ${deck().steps.length - STEP_ROWS} não exibidas`
                : `${deck().steps.length - STEP_ROWS} more not shown`}
            </text>
          </Show>
        </Show>
      </Panel>

      <Show when={(plans()?.totalPlans ?? 0) > 0 || (plans()?.corruptCount ?? 0) > 0}>
        <Panel
          ui={props.ui}
          title={props.isPt() ? 'Planos' : 'Plans'}
          note={props.isPt() ? 'd abrir' : 'd open'}
          onNoteClick={() => {
            const first = plans()?.plans[0]
            if (first) props.togglePlan(first.slug)
          }}
        >
          <Show when={(plans()?.totalPlans ?? 0) === 0}>
            <text fg={props.ui.error()}>
              {props.isPt() ? 'Não consegui ler os planos.' : 'The plans could not be read.'}
            </text>
          </Show>
          <For each={plans()?.plans ?? []}>
            {(plan) => {
              const open = () => props.expandedPlan() === plan.slug
              const tail = () =>
                plan.state === 'corrupt'
                  ? props.isPt()
                    ? 'plan.json corrompido'
                    : 'corrupt plan.json'
                  : [
                      `${plan.tasksDone}/${plan.tasksTotal}`,
                      plan.tasksBlocked > 0
                        ? props.isPt()
                          ? `${plan.tasksBlocked} com problema`
                          : `${plan.tasksBlocked} with a problem`
                        : '',
                      plan.pendingDecisionCount > 0
                        ? props.isPt()
                          ? `${plan.pendingDecisionCount} a decidir`
                          : `${plan.pendingDecisionCount} to decide`
                        : '',
                    ]
                      .filter(Boolean)
                      .join('  ')
              return (
                <Row ui={props.ui} selected={open()} onClick={() => props.togglePlan(plan.slug)}>
                  <box flexDirection="row" height={1}>
                    <text fg={props.ui.muted()} wrapMode="none">
                      {open() ? props.ui.sym('▾ ', 'v ') : props.ui.sym('▸ ', '> ')}
                    </text>
                    <text fg={props.ui.text()} wrapMode="none" flexGrow={1}>
                      {clip(plan.title || plan.slug, width() - cellWidth(tail()) - 4)}
                    </text>
                    <text
                      fg={
                        plan.state === 'corrupt'
                          ? props.ui.error()
                          : plan.pendingDecisionCount > 0
                            ? props.ui.warning()
                            : props.ui.muted()
                      }
                      wrapMode="none"
                      flexShrink={0}
                    >
                      {tail()}
                    </text>
                  </box>
                  <Show when={open()}>
                    <Show when={plan.error}>
                      <text
                        fg={props.ui.error()}
                      >{`  ${clip(plan.error ?? '', width() - 2)}`}</text>
                    </Show>
                    <For each={plan.tasks.slice(0, 8)}>
                      {(task) => {
                        const mark = stepGlyph(
                          props.ui,
                          task.state === 'failed' ? 'blocked' : task.state,
                        )
                        return (
                          <box flexDirection="row" height={1}>
                            <text fg={mark.color} wrapMode="none">{`  ${mark.glyph} `}</text>
                            <text fg={props.ui.muted()} wrapMode="none">
                              {clip(task.title || task.id, width() - 4)}
                            </text>
                          </box>
                        )
                      }}
                    </For>
                    <Show when={plan.tasksTotal > 8}>
                      <text fg={props.ui.muted()}>
                        {props.isPt()
                          ? `    mais ${plan.tasksTotal - 8} tarefas`
                          : `    ${plan.tasksTotal - 8} more tasks`}
                      </text>
                    </Show>
                    <For each={plan.pendingDecisions.slice(0, 5)}>
                      {(decision) => (
                        <text fg={props.ui.warning()} wrapMode="none">
                          {`  ${clip(`${props.isPt() ? 'A decidir' : 'To decide'}: ${decision.question}`, width() - 2)}`}
                        </text>
                      )}
                    </For>
                    <Show when={plan.pendingDecisionCount > 5}>
                      <text fg={props.ui.muted()}>
                        {props.isPt()
                          ? `    mais ${plan.pendingDecisionCount - 5} decisões`
                          : `    ${plan.pendingDecisionCount - 5} more decisions`}
                      </text>
                    </Show>
                    <For each={plan.journalTail.slice(-3)}>
                      {(ev) => (
                        <text fg={props.ui.faint()} wrapMode="none">
                          {`  ${clip(`${ev.type}${ev.taskId ? ` ${ev.taskId}` : ''} ${ev.timestamp}`, width() - 2)}`}
                        </text>
                      )}
                    </For>
                  </Show>
                </Row>
              )
            }}
          </For>
          <Show when={(plans()?.overflowCount ?? 0) > 0}>
            <text fg={props.ui.muted()}>
              {props.isPt()
                ? `mais ${plans()?.overflowCount} planos`
                : `${plans()?.overflowCount} more plans`}
            </text>
          </Show>
        </Panel>
      </Show>

      <Panel
        ui={props.ui}
        title={props.isPt() ? 'Diagnóstico' : 'Diagnostics'}
        note={
          props.diagnosticsOpen()
            ? props.isPt()
              ? 'v fechar'
              : 'v close'
            : props.isPt()
              ? 'v abrir'
              : 'v open'
        }
        onNoteClick={props.toggleDiagnostics}
      >
        <text fg={props.ui.muted()}>{props.diagnosticsSummary()}</text>
        <Show when={props.diagnosticsOpen()}>{props.diagnostics()}</Show>
      </Panel>
    </box>
  )
}
