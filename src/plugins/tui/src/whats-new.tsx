// biome-ignore-all lint/suspicious/noExplicitAny: OpenCode exposes its TUI API at runtime.
// biome-ignore-all lint/a11y/noStaticElementInteractions: TUI elements, not DOM
/** @jsxImportSource @opentui/solid */

/**
 * whats-new.tsx — the one-time "What's new" window (per Pantheon version).
 *
 * When the running Pantheon version changed since the last TUI start, the V2
 * entrypoint fires {@link maybeShowWhatsNew} (fire-and-forget, never
 * awaited — startup must never block). The decision lives in
 * whats-new-open.ts; this file is only the host glue + view:
 * `context.ui.dialog.show` plus a keymap layer gated on the open signal so
 * `escape`/`q` dismiss and `n`/`p` flip pages while (and only while) the
 * window is up — the same gated-layer pattern as the dispatch panel.
 *
 * The window shows the curated 🆕 What's New summary (whats-new-highlights
 * prefers it), hard-wrapped to the window width and sliced into fixed-size
 * pages — a big changelog can never overflow the terminal; the footer points
 * at the complete CHANGELOG.md.
 *
 * Dismissal always funnels into `markSeenWhatsNew` (idempotent), so the window
 * is shown exactly once per version. Every failure path is silent: missing
 * CHANGELOG.md, unreadable state, a host API that throws — the window simply
 * does not show (fail-open, like the rest of the plugin).
 */
import type { Context } from '@opencode/plugin/tui/context'
import { useTerminalDimensions } from '@opentui/solid'
import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js'
import { handleMouseClick, stopMouseEvent } from './mouse-click'
import { resolveLanguage } from './settings-i18n'
import { resolveThemeIsLight } from './sidebar-width'
import { tuiPrefs } from './tui-prefs'
import {
  readChangelogForBundle,
  resolveRunningVersion,
  whatsNewTitle,
} from './whats-new-highlights.ts'
import { openWhatsNew, type WhatsNewViewData, wrapWhatsNewLine } from './whats-new-open.ts'
import { defaultWhatsNewStatePath } from './whats-new-state.ts'

/** What fits inside the host's large dialog, 88 columns with this window's frame. */
const WHATS_NEW_WIDTH = 80

export function whatsNewWidthForColumns(columns: number | undefined): number {
  if (typeof columns !== 'number' || !Number.isFinite(columns)) return WHATS_NEW_WIDTH
  return Math.max(44, Math.min(WHATS_NEW_WIDTH, Math.floor(columns) - 16))
}

function WhatsNewHost(props: {
  readonly onWidth: (width: number) => void
  readonly children: any
}) {
  let dims: (() => { height: number; width: number }) | undefined
  try {
    dims = useTerminalDimensions()
  } catch {
    dims = undefined
  }
  createEffect(() => props.onWidth(whatsNewWidthForColumns(dims?.().width)))
  return props.children
}

/** Window body: title, rule, the current page (wrapped), footer action bar with OK button. */
export function WhatsNewContent(props: {
  data: WhatsNewViewData
  page: () => number
  pageCount: () => number
  isPt?: boolean
  light?: boolean
  panelWidth?: number
  fg?: any
  muted?: any
  warn?: any
  onClose?: () => void
  onNext?: () => void
  onPrev?: () => void
}) {
  const isPt = () =>
    props.data.language !== undefined
      ? props.data.language === 'pt-BR'
      : (props.isPt ?? resolveLanguage(tuiPrefs().layout?.language) === 'pt-BR')
  const panelWidth = () => props.panelWidth ?? WHATS_NEW_WIDTH
  const light = () => props.light === true
  const badgeBg = () => props.warn ?? (light() ? '#b45309' : '#fba970')
  const badgeFg = () => (light() ? '#ffffff' : '#000000')
  const buttonBg = () => (light() ? '#e4e4e7' : '#262626')
  const buttonFg = () => (light() ? '#18181b' : '#ffffff')
  const rows = () => {
    const current = props.data.pages[Math.min(props.page(), props.pageCount() - 1)] ?? []
    const wrapped: string[] = []
    for (const line of current) wrapped.push(...wrapWhatsNewLine(line, panelWidth()))
    return wrapped
  }
  return (
    <box
      flexDirection="column"
      borderStyle="rounded"
      borderColor={badgeBg()}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
    >
      {/* Header with Title and close hint */}
      <box flexDirection="row" alignItems="center" justifyContent="space-between">
        <box flexDirection="row" alignItems="center">
          <box
            backgroundColor={badgeBg()}
            paddingLeft={1}
            paddingRight={1}
            marginRight={1}
            flexShrink={0}
          >
            <text fg={badgeFg()} attributes={1} wrapMode="none">
              {isPt() ? 'NOVIDADES' : "WHAT'S NEW"}
            </text>
          </box>
          <text attributes={1} fg={props.fg} wrapMode="none">
            {whatsNewTitle(props.data.version, isPt())}
          </text>
        </box>
        <box
          flexShrink={0}
          onMouseDown={stopMouseEvent}
          onMouseUp={(event: any) => handleMouseClick(event, props.onClose)}
        >
          <text fg={props.muted} wrapMode="none">
            {'[ Esc / Q ]'}
          </text>
        </box>
      </box>

      {/* Divider */}
      <box flexDirection="row" height={1} marginTop={1} marginBottom={1}>
        <text fg={props.muted}>{'─'.repeat(panelWidth())}</text>
      </box>

      {/* Content items */}
      <box flexDirection="column" minHeight={8}>
        <For each={rows()}>
          {(line: string) => {
            const isBullet = /^(?:•| ) /.test(line)
            return (
              <text
                fg={isBullet ? props.fg : props.muted}
                {...(isBullet ? { attributes: 1 } : {})}
                wrapMode="word"
              >
                {line}
              </text>
            )
          }}
        </For>
      </box>

      {/* Divider before footer */}
      <box flexDirection="row" height={1} marginTop={1}>
        <text fg={props.muted}>{'─'.repeat(panelWidth())}</text>
      </box>

      {/* Bottom Action Bar: Pagination + Modern OK Button */}
      <box flexDirection="row" alignItems="center" justifyContent="space-between" marginTop={1}>
        <box flexDirection="row" alignItems="center">
          <Show when={props.pageCount() > 1}>
            <box
              backgroundColor={buttonBg()}
              paddingLeft={1}
              paddingRight={1}
              marginRight={1}
              onMouseDown={stopMouseEvent}
              onMouseUp={(event: any) => handleMouseClick(event, props.onPrev)}
            >
              <text fg={buttonFg()}>{isPt() ? '‹ Anterior' : '‹ Prev'}</text>
            </box>
            <text fg={props.muted} marginRight={1}>
              {`${props.page() + 1} / ${props.pageCount()}`}
            </text>
            <box
              backgroundColor={buttonBg()}
              paddingLeft={1}
              paddingRight={1}
              marginRight={1}
              onMouseDown={stopMouseEvent}
              onMouseUp={(event: any) => handleMouseClick(event, props.onNext)}
            >
              <text fg={buttonFg()}>{isPt() ? 'Próxima ›' : 'Next ›'}</text>
            </box>
          </Show>
          <text fg={props.muted}>
            {isPt() ? 'Enter / Esc / Q fechar' : 'Enter / Esc / Q close'}
          </text>
        </box>

        {/* Prominent OK Button */}
        <box
          backgroundColor={badgeBg()}
          paddingLeft={2}
          paddingRight={2}
          onMouseDown={stopMouseEvent}
          onMouseUp={(event: any) => handleMouseClick(event, props.onClose)}
        >
          <text fg={badgeFg()} attributes={1}>
            {isPt() ? 'OK, Entendido' : 'OK, Got it'}
          </text>
        </box>
      </box>
    </box>
  )
}

/**
 * Entry glue: resolve version + shipped CHANGELOG.md, then show the window
 * through the host dialog stack once (or on demand when `options.force` is set).
 * Never throws.
 */
export async function maybeShowWhatsNew(
  context: Context,
  options: { force?: boolean } = {},
): Promise<void> {
  try {
    const version = await resolveRunningVersion(import.meta.url)
    if (!version) return
    const statePath = await defaultWhatsNewStatePath()
    const changelogText = await readChangelogForBundle(import.meta.url)

    const [open, setOpen] = createSignal(false)
    const [page, setPage] = createSignal(0)
    const [panelWidth, setPanelWidth] = createSignal(WHATS_NEW_WIDTH)
    let viewData: WhatsNewViewData | undefined
    const pageCount = () => Math.max(1, Math.ceil(viewData?.pages.length ?? 1))
    let dismiss: () => void = () => {}
    let disposeLayer: (() => void) | undefined
    const cleanupLayer = () => {
      try {
        disposeLayer?.()
      } catch {
        /* already disposed */
      }
      disposeLayer = undefined
    }
    try {
      // Gated layer: inert (all keys fall through) while the window is closed.
      const registered = (context.keymap as any).layer(() => ({
        mode: 'global',
        enabled: () => open(),
        commands: [
          {
            id: 'pantheon.whats-new.confirm',
            title: 'Confirm and close what is new',
            bind: 'enter,space',
            run: () => {
              if (!open()) return false
              dismiss()
              return undefined
            },
          },
          {
            id: 'pantheon.whats-new.close',
            title: 'Close what is new',
            bind: 'escape,q',
            run: () => {
              if (!open()) return false
              dismiss()
              return undefined
            },
          },
          {
            id: 'pantheon.whats-new.next',
            title: 'Próxima página',
            bind: 'n,right',
            run: () => {
              if (!open()) return false
              setPage((current) => Math.min(current + 1, pageCount() - 1))
              return undefined
            },
          },
          {
            id: 'pantheon.whats-new.prev',
            title: 'Página anterior',
            bind: 'p,left',
            run: () => {
              if (!open()) return false
              setPage((current) => Math.max(current - 1, 0))
              return undefined
            },
          },
        ],
      }))
      if (typeof registered === 'function') disposeLayer = registered
      else if (typeof registered?.dispose === 'function') disposeLayer = () => registered.dispose()
    } catch {
      /* keymap API unavailable — the host dialog chrome still dismisses (ESC) */
    }

    await openWhatsNew({
      language: resolveLanguage(tuiPrefs().layout?.language),
      version,
      statePath,
      changelogText,
      force: options.force === true,
      show: (render, onClose) => {
        const close = () => {
          setOpen(false)
          cleanupLayer()
          onClose()
        }
        dismiss = () => {
          try {
            context.ui.dialog.clear()
          } catch {
            /* already closed */
          }
          close()
        }
        viewData = render()
        setPage(0)
        setOpen(true)
        try {
          const theme = context.theme?.text ?? {}
          const light = resolveThemeIsLight(
            tuiPrefs().theme?.mode,
            (context as any).themeMode === 'light',
          )
          const warn = (theme?.feedback as any)?.warning?.base ?? (light ? '#b45309' : '#fba970')
          context.ui.dialog.show(() => {
            onCleanup(() => cleanupLayer())
            return (
              <WhatsNewHost onWidth={setPanelWidth}>
                <WhatsNewContent
                  data={viewData as WhatsNewViewData}
                  page={page}
                  pageCount={pageCount}
                  light={light}
                  panelWidth={panelWidth()}
                  fg={theme.base}
                  muted={theme.muted}
                  warn={warn}
                  onClose={dismiss}
                  onNext={() => setPage((current) => Math.min(current + 1, pageCount() - 1))}
                  onPrev={() => setPage((current) => Math.max(current - 1, 0))}
                />
              </WhatsNewHost>
            )
          }, close)
          context.ui.dialog.set({ size: 'large', centered: true })
        } catch {
          cleanupLayer()
          /* dialog stack unavailable — fail-open, retried on the next start */
        }
      },
    })
  } catch {
    /* fail-open — the window must never block or break TUI startup */
  }
}
