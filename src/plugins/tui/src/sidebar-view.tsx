// biome-ignore-all lint/suspicious/noExplicitAny: OpenCode exposes its TUI API at runtime.
// biome-ignore-all lint/a11y/noStaticElementInteractions: TUI elements, not DOM
/** @jsxImportSource @opentui/solid */

/**
 * sidebar-view.tsx — what the session sidebar draws. It receives plain values and callbacks,
 * so it knows nothing about the host API; `index.tsx` owns the data.
 *
 * One line per fact, a number on the right, and a bar only where it says something. Every
 * line fits `SIDEBAR_CONTENT_WIDTH`, so nothing wraps.
 */

import { For, type JSX, Show } from 'solid-js'
import { clipText, formatCockpitDuration } from './cockpit-state.ts'
import { type CockpitPalette, limitColor, workerGlyph } from './cockpit-ui'
import { handleMouseClick, stopMouseEvent } from './mouse-click'
import type { SidebarLimits } from './provider-limits.ts'
import { cellWidth, SIDEBAR_CONTENT_WIDTH } from './sidebar-width.ts'

export interface SidebarWorker {
  readonly id: string
  readonly agent: string
  readonly status: string
  readonly attention?: string | undefined
  readonly durationSec: number
  readonly cost: number | null
}

export interface SidebarTask {
  readonly text: string
  readonly status: 'pending' | 'in_progress' | 'completed' | 'cancelled'
}

export interface SidebarFact {
  readonly label: string
  readonly value: string
}

export interface SidebarViewProps {
  readonly ui: CockpitPalette
  readonly isPt: () => boolean
  readonly version: () => string | null
  readonly preset: () => string | null
  readonly update: () => string | null
  /** Shown instead of the blocks while there is no session. */
  readonly placeholder: () => string | null
  readonly pinned: () => boolean
  readonly context: () => {
    readonly percent: number | null
    readonly tokens: string | null
    readonly window: string | null
    readonly showBar: boolean
    readonly facts: readonly SidebarFact[]
  } | null
  readonly canCompact: () => boolean
  /** How much of each provider's limit is used, or null when there is nothing to show. */
  readonly limits: () => SidebarLimits | null
  readonly workers: () => readonly SidebarWorker[]
  readonly jobs: () => number
  readonly tasks: () => readonly SidebarTask[]
  readonly branch: () => { readonly name: string | null; readonly changes: string | null } | null
  readonly documents: () => number
  readonly plan: () => string | null
  readonly actions: {
    readonly cockpit: () => void
    readonly team: () => void
    /** Every delegation of the session, with its details. */
    readonly history: () => void
    readonly updates: () => void
    readonly compact: () => void
    readonly session: (id: string) => void
    readonly tasks: () => void
    readonly documents: () => void
    readonly plan: () => void
  }
}

const WIDTH = SIDEBAR_CONTENT_WIDTH
const MAX_WORKERS = 4
const MAX_TASKS = 5
const PERCENT_WIDTH = 5
const END_WIDTH = 6

function Link(props: {
  readonly onClick: () => void
  readonly children: JSX.Element
}): JSX.Element {
  return (
    <box
      flexDirection="column"
      flexShrink={0}
      onMouseDown={stopMouseEvent}
      onMouseUp={(event: any) => handleMouseClick(event, props.onClick)}
    >
      {props.children}
    </box>
  )
}

/** `left …… right` on one line. The left side gives way. */
function Line(props: {
  readonly ui: CockpitPalette
  readonly left: string
  readonly right?: string | undefined
  readonly leftColor?: any
  readonly rightColor?: any
  readonly bold?: boolean
}): JSX.Element {
  const right = () => props.right ?? ''
  const room = () => WIDTH - (right() ? cellWidth(right()) + 1 : 0)
  return (
    <box flexDirection="row" justifyContent="space-between" height={1} width={WIDTH}>
      <text
        fg={props.leftColor ?? props.ui.muted()}
        attributes={props.bold ? 1 : 0}
        wrapMode="none"
      >
        {clipText(props.left, room(), props.ui.noColor())}
      </text>
      <Show when={right()}>
        <text fg={props.rightColor ?? props.ui.muted()} wrapMode="none" flexShrink={0}>
          {right()}
        </text>
      </Show>
    </box>
  )
}

/** Three columns: the name, the share used and the time left. */
function LimitLine(props: {
  readonly ui: CockpitPalette
  readonly label: string
  readonly percent: string
  readonly end: string
  readonly bold?: boolean
  readonly color?: any
}): JSX.Element {
  const end = () => props.end.padStart(END_WIDTH)
  const percent = () => (props.percent ? props.percent.padStart(PERCENT_WIDTH) : '')
  const room = () => WIDTH - cellWidth(end()) - cellWidth(percent()) - 1
  return (
    <box flexDirection="row" height={1} width={WIDTH}>
      <text
        fg={props.bold ? props.ui.text() : props.ui.muted()}
        attributes={props.bold ? 1 : 0}
        wrapMode="none"
        width={room()}
      >
        {clipText(props.label, room(), props.ui.noColor())}
      </text>
      <Show when={percent()}>
        <text fg={props.color ?? props.ui.muted()} wrapMode="none" flexShrink={0}>
          {percent()}
        </text>
      </Show>
      <text
        fg={props.percent ? props.ui.muted() : (props.color ?? props.ui.muted())}
        wrapMode="none"
        flexShrink={0}
      >
        {` ${end()}`}
      </text>
    </box>
  )
}

export function SidebarView(props: SidebarViewProps): JSX.Element {
  const { ui } = props
  const open = () => ui.sym('›', '>')
  const running = () => props.workers().filter((w) => w.status === 'running')
  /** Whoever waits for an answer comes first: that is the row the user can act on. */
  const live = () =>
    [...running()].sort((a, b) => Number(Boolean(b.attention)) - Number(Boolean(a.attention)))
  const finished = () => {
    const pt = props.isPt()
    const done = props.workers().filter((w) => w.status === 'completed').length
    const failed = props
      .workers()
      .filter((w) => w.status === 'failed' || w.status === 'interrupted').length
    return { done, failed, doneLabel: pt ? (done === 1 ? 'pronto' : 'prontos') : 'done' }
  }
  const tasks = () => {
    const rank = { in_progress: 0, pending: 1, completed: 2, cancelled: 3 } as const
    return props
      .tasks()
      .filter((task) => task.status !== 'completed' && task.status !== 'cancelled')
      .sort((a, b) => rank[a.status] - rank[b.status])
  }
  const doneTasks = () => props.tasks().filter((task) => task.status === 'completed').length
  const bar = (percent: number, color: any) => {
    const filled = Math.max(
      percent > 0 ? 1 : 0,
      Math.min(WIDTH, Math.round((percent / 100) * WIDTH)),
    )
    return (
      <box flexDirection="row" height={1}>
        <text fg={color} wrapMode="none">
          {ui.sym('━', '#').repeat(filled)}
        </text>
        <Show when={filled < WIDTH}>
          <text fg={ui.faint()} wrapMode="none">
            {ui.sym('─', '.').repeat(WIDTH - filled)}
          </text>
        </Show>
      </box>
    )
  }
  const contextColor = (percent: number) =>
    percent >= 85 ? ui.error() : percent >= 60 ? ui.warning() : ui.accent()

  return (
    <box flexDirection="column" width="100%" paddingLeft={1} paddingRight={1}>
      <Show when={props.version()}>
        {(version) => (
          <Link onClick={props.actions.cockpit}>
            <Line
              ui={ui}
              left="Pantheon"
              leftColor={ui.accent()}
              bold
              right={`${props.pinned() ? (props.isPt() ? 'fixada  ' : 'pinned  ') : ''}${version()} ${open()}`}
            />
          </Link>
        )}
      </Show>
      <Show when={props.preset()}>{(preset) => <Line ui={ui} left={preset()} />}</Show>
      <Show when={props.update()}>
        {(update) => (
          <Link onClick={props.actions.updates}>
            <Line ui={ui} left={update()} leftColor={ui.accent()} />
          </Link>
        )}
      </Show>
      <Show when={props.placeholder()}>{(text) => <Line ui={ui} left={text()} />}</Show>

      <Show when={props.context()}>
        {(context) => (
          <box flexDirection="column" marginTop={1}>
            <Line
              ui={ui}
              left={props.isPt() ? 'Contexto' : 'Context'}
              leftColor={ui.text()}
              bold
              right={
                context().percent === null ? undefined : `${Math.round(context().percent ?? 0)}%`
              }
              rightColor={
                context().percent === null ? undefined : contextColor(context().percent ?? 0)
              }
            />
            <Show when={context().showBar && context().percent !== null}>
              {bar(context().percent ?? 0, contextColor(context().percent ?? 0))}
            </Show>
            <Show when={context().tokens}>
              <Link onClick={props.actions.compact}>
                <Line
                  ui={ui}
                  left={
                    context().window
                      ? props.isPt()
                        ? `${context().tokens} de ${context().window}`
                        : `${context().tokens} of ${context().window}`
                      : `${context().tokens} tokens`
                  }
                  right={props.canCompact() ? (props.isPt() ? 'compactar' : 'compact') : undefined}
                  rightColor={ui.accent()}
                />
              </Link>
            </Show>
            <For each={context().facts}>
              {(fact) => (
                <Line ui={ui} left={fact.label} right={fact.value} rightColor={ui.text()} />
              )}
            </For>
          </box>
        )}
      </Show>

      <Show when={props.limits()}>
        {(limits) => (
          <Link onClick={props.actions.cockpit}>
            <box flexDirection="column" marginTop={1}>
              <LimitLine
                ui={ui}
                label={`${limits().title} ${open()}`}
                bold
                percent={props.isPt() ? 'usado' : 'used'}
                end={props.isPt() ? 'zera' : 'resets'}
              />
              <For each={limits().rows}>
                {(row) => (
                  <LimitLine
                    ui={ui}
                    label={row.label}
                    percent={row.percent}
                    end={row.end}
                    color={limitColor(ui, row.level)}
                  />
                )}
              </For>
              <Show when={limits().more || limits().note}>
                <Line ui={ui} left={limits().more} right={limits().note} />
              </Show>
            </box>
          </Link>
        )}
      </Show>

      <Show when={props.workers().length > 0 || props.jobs() > 0}>
        <box flexDirection="column" marginTop={1}>
          <Link onClick={props.actions.team}>
            <Line
              ui={ui}
              left={props.isPt() ? 'Equipe' : 'Team'}
              leftColor={ui.text()}
              bold
              right={
                running().length > 0
                  ? props.isPt()
                    ? `${running().length} ${running().length === 1 ? 'ativo' : 'ativos'} ${open()}`
                    : `${running().length} active ${open()}`
                  : open()
              }
            />
          </Link>
          <For each={live().slice(0, MAX_WORKERS)}>
            {(worker) => {
              const mark = () =>
                workerGlyph(ui, { status: worker.status, attention: worker.attention ?? '' })
              const waiting = () =>
                worker.attention === 'permission' || worker.attention === 'question'
              return (
                <Link onClick={() => props.actions.session(worker.id)}>
                  <box flexDirection="row" height={1} width={WIDTH}>
                    <text fg={mark().color} wrapMode="none">
                      {`${mark().glyph} `}
                    </text>
                    <text fg={ui.text()} wrapMode="none" flexGrow={1}>
                      {clipText(worker.agent, 11, ui.noColor())}
                    </text>
                    <text fg={waiting() ? ui.warning() : ui.muted()} wrapMode="none" flexShrink={0}>
                      {waiting()
                        ? props.isPt()
                          ? 'espera você'
                          : 'needs you'
                        : `${formatCockpitDuration(worker.durationSec)}${worker.cost ? `  $${worker.cost.toFixed(2)}` : ''}`}
                    </text>
                  </box>
                </Link>
              )
            }}
          </For>
          <Show when={running().length > MAX_WORKERS}>
            <Line
              ui={ui}
              left={
                props.isPt()
                  ? `mais ${running().length - MAX_WORKERS} ativos`
                  : `${running().length - MAX_WORKERS} more active`
              }
            />
          </Show>
          <Show when={finished().done + finished().failed > 0}>
            <Link onClick={props.actions.history}>
              <box flexDirection="row" height={1} gap={2}>
                <Show when={finished().done > 0}>
                  <text fg={ui.muted()} wrapMode="none">
                    {`${ui.sym('✓', '+')} ${finished().done} ${finished().doneLabel}`}
                  </text>
                </Show>
                <Show when={finished().failed > 0}>
                  <text fg={ui.error()} wrapMode="none">
                    {`${ui.sym('✗', 'x')} ${finished().failed} ${props.isPt() ? 'com falha' : 'failed'}`}
                  </text>
                </Show>
              </box>
            </Link>
          </Show>
          <Show when={props.jobs() > 0}>
            <Line
              ui={ui}
              left={props.isPt() ? 'Em segundo plano' : 'In the background'}
              right={String(props.jobs())}
            />
          </Show>
        </box>
      </Show>

      <Show when={props.tasks().length > 0}>
        <box flexDirection="column" marginTop={1}>
          <Link onClick={props.actions.tasks}>
            <Line
              ui={ui}
              left={props.isPt() ? 'Tarefas' : 'Tasks'}
              leftColor={ui.text()}
              bold
              right={`${doneTasks()}/${props.tasks().length} ${open()}`}
              rightColor={doneTasks() === props.tasks().length ? ui.success() : ui.muted()}
            />
            {bar((doneTasks() / props.tasks().length) * 100, ui.success())}
            <For each={tasks().slice(0, MAX_TASKS)}>
              {(task) => {
                const active = task.status === 'in_progress'
                return (
                  <box flexDirection="row" height={1}>
                    <text fg={active ? ui.info() : ui.muted()} wrapMode="none">
                      {active ? ui.sym('● ', '* ') : ui.sym('○ ', 'o ')}
                    </text>
                    <text fg={active ? ui.text() : ui.muted()} wrapMode="none">
                      {clipText(task.text, WIDTH - 2, ui.noColor())}
                    </text>
                  </box>
                )
              }}
            </For>
            <Show when={tasks().length > MAX_TASKS}>
              <Line
                ui={ui}
                left={
                  props.isPt()
                    ? `mais ${tasks().length - MAX_TASKS}`
                    : `${tasks().length - MAX_TASKS} more`
                }
              />
            </Show>
          </Link>
        </box>
      </Show>

      <Show when={props.branch()}>
        {(branch) => (
          <box flexDirection="column" marginTop={1}>
            <Line
              ui={ui}
              left={branch().name ?? (props.isPt() ? 'sem branch' : 'no branch')}
              leftColor={ui.text()}
              right={branch().changes ?? undefined}
              rightColor={ui.warning()}
            />
          </box>
        )}
      </Show>

      <Show when={props.documents() > 0}>
        <box flexDirection="column" marginTop={props.branch() ? 0 : 1}>
          <Show when={props.plan()}>
            {(plan) => (
              <Link onClick={props.actions.plan}>
                <Line
                  ui={ui}
                  left={`${props.isPt() ? 'Plano' : 'Plan'}: ${plan()}`}
                  right={open()}
                />
              </Link>
            )}
          </Show>
          <Link onClick={props.actions.documents}>
            <Line
              ui={ui}
              left={props.isPt() ? 'Documentos' : 'Documents'}
              right={`${props.documents()} ${open()}`}
            />
          </Link>
        </box>
      </Show>
    </box>
  )
}
