// biome-ignore-all lint/suspicious/noExplicitAny: OpenCode exposes its TUI API at runtime.
// biome-ignore-all lint/a11y/noStaticElementInteractions: TUI elements, not DOM
/** @jsxImportSource @opentui/solid */

/** cockpit-ui.tsx — palette and building blocks shared by the cockpit pages. */

import { type JSX, Show } from 'solid-js'
import { isNoColorEnv } from './cockpit-state.ts'
import { handleMouseClick, stopMouseEvent } from './mouse-click'
import type { LimitLevel } from './provider-limits.ts'
import { resolveAccentColor, tuiPrefs } from './tui-prefs'

export interface CockpitPalette {
  readonly noColor: () => boolean
  readonly text: () => any
  readonly muted: () => any
  readonly faint: () => any
  readonly accent: () => any
  readonly success: () => any
  readonly info: () => any
  readonly warning: () => any
  readonly error: () => any
  readonly panel: () => any
  readonly selected: () => any
  readonly tab: () => any
  /** Short terminals drop the blank lines inside panels. */
  readonly compact: () => boolean
  /** Unicode glyph, or its ASCII fallback under NO_COLOR. */
  readonly sym: (unicode: string, ascii: string) => string
}

/** Every color follows the host theme; the literals only cover hosts that expose no such token. */
export function createCockpitPalette(context: any, compact = () => false): CockpitPalette {
  const theme = () => context?.theme
  const noColor = () => isNoColorEnv()
  const isLight = () => {
    const mode = tuiPrefs().theme?.mode
    if (mode === 'light' || mode === 'dark') return mode === 'light'
    return context?.themeMode === 'light'
  }
  const color = (value: () => any) => () => (noColor() ? undefined : value())
  const feedback = (kind: string) => theme()?.text?.feedback?.[kind]?.base
  return {
    noColor,
    compact,
    text: color(() => theme()?.text?.base),
    muted: color(() => theme()?.text?.muted ?? theme()?.text?.base),
    faint: color(() => theme()?.text?.faint ?? theme()?.text?.muted),
    accent: color(() => {
      const pref = tuiPrefs().theme?.accent
      if (pref === 'host') return feedback('warning') ?? theme()?.text?.base
      if (pref && pref !== 'pantheon') return resolveAccentColor(pref, theme())
      return isLight() ? '#5b46e5' : '#a896ff'
    }),
    success: color(() => feedback('success') ?? (isLight() ? '#047857' : '#49d9ab')),
    info: color(() => feedback('info') ?? (isLight() ? '#0369a1' : '#38bdf8')),
    warning: color(() => feedback('warning') ?? (isLight() ? '#b45309' : '#fbbf24')),
    error: color(() => feedback('error') ?? (isLight() ? '#b91c1c' : '#f87171')),
    panel: color(() => theme()?.background?.raised?.base ?? (isLight() ? '#f5f5f5' : '#141414')),
    selected: color(() => theme()?.background?.raised?.high ?? (isLight() ? '#e8e8ec' : '#24242a')),
    tab: color(() => theme()?.background?.raised?.max ?? (isLight() ? '#dedee6' : '#2e2e36')),
    sym: (unicode, ascii) => (noColor() ? ascii : unicode),
  }
}

/** A titled block on a raised background. Without color, the title line alone separates blocks. */
export function Panel(props: {
  readonly ui: CockpitPalette
  readonly title: string
  readonly note?: string | undefined
  readonly tone?: any
  readonly onNoteClick?: (() => void) | undefined
  readonly grow?: number
  readonly children: JSX.Element
}): JSX.Element {
  return (
    <box
      flexDirection="column"
      flexGrow={props.grow ?? 0}
      flexShrink={0}
      flexBasis={props.grow ? 0 : 'auto'}
      backgroundColor={props.ui.panel()}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={props.ui.compact() ? 0 : 1}
      paddingBottom={props.ui.compact() ? 0 : 1}
      marginBottom={1}
    >
      <box flexDirection="row" justifyContent="space-between" height={1} flexShrink={0}>
        <text fg={props.tone ?? props.ui.text()} attributes={1} wrapMode="none">
          {props.title}
        </text>
        <Show when={props.note}>
          <box
            onMouseDown={stopMouseEvent}
            onMouseUp={(event: any) => handleMouseClick(event, props.onNoteClick)}
          >
            <text
              fg={props.onNoteClick ? props.ui.accent() : props.ui.muted()}
              wrapMode="none"
              flexShrink={0}
            >
              {props.note}
            </text>
          </box>
        </Show>
      </box>
      {props.children}
    </box>
  )
}

/** One selectable line. The background marks the selection; `>` does it when there is no color. */
export function Row(props: {
  readonly ui: CockpitPalette
  readonly id?: string | undefined
  readonly selected?: boolean
  readonly onClick?: (() => void) | undefined
  readonly children: JSX.Element
}): JSX.Element {
  // The host's box takes no `id: undefined`, so the key is absent when there is none.
  const identity = props.id === undefined ? {} : { id: props.id }
  return (
    <box
      {...identity}
      flexDirection="column"
      flexShrink={0}
      backgroundColor={props.selected ? props.ui.selected() : props.ui.panel()}
      onMouseDown={stopMouseEvent}
      onMouseUp={(event: any) => handleMouseClick(event, props.onClick)}
    >
      <Show when={props.selected && props.ui.noColor()}>
        <text position="absolute" left={-2} top={0}>
          {'>'}
        </text>
      </Show>
      {props.children}
    </box>
  )
}

export const limitColor = (ui: CockpitPalette, level: LimitLevel): any =>
  level === 'out' ? ui.error() : level === 'near' ? ui.warning() : ui.text()

export function workerGlyph(
  ui: CockpitPalette,
  row: { readonly status: string; readonly attention?: string },
): { readonly glyph: string; readonly color: any } {
  if (row.attention === 'permission' || row.attention === 'question') {
    return { glyph: ui.sym('◐', '~'), color: ui.warning() }
  }
  if (row.status === 'running') return { glyph: ui.sym('●', '*'), color: ui.info() }
  if (row.status === 'failed') return { glyph: ui.sym('✗', 'x'), color: ui.error() }
  if (row.status === 'interrupted') return { glyph: ui.sym('◌', '.'), color: ui.warning() }
  if (row.status === 'unknown') return { glyph: ui.sym('·', '?'), color: ui.muted() }
  return { glyph: ui.sym('✓', '+'), color: ui.success() }
}

export function stepGlyph(
  ui: CockpitPalette,
  state: string,
): { readonly glyph: string; readonly color: any } {
  if (state === 'done') return { glyph: ui.sym('✓', '+'), color: ui.success() }
  if (state === 'in_progress') return { glyph: ui.sym('●', '*'), color: ui.info() }
  if (state === 'blocked') return { glyph: ui.sym('✗', 'x'), color: ui.error() }
  if (state === 'rolled_back') return { glyph: ui.sym('↺', '<'), color: ui.error() }
  if (state === 'interrupted') return { glyph: ui.sym('◌', '.'), color: ui.warning() }
  if (state === 'cancelled') return { glyph: ui.sym('–', '-'), color: ui.muted() }
  return { glyph: ui.sym('○', 'o'), color: ui.muted() }
}
