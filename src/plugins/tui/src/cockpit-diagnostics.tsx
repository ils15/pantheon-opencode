// biome-ignore-all lint/suspicious/noExplicitAny: OpenCode exposes its TUI API at runtime.
/** @jsxImportSource @opentui/solid */

/**
 * cockpit-diagnostics.tsx — events, decision telemetry, traces and the audit trail.
 * Closed by default on the Steps page: it answers "why", not "what now".
 */

import { For, type JSX, Show } from 'solid-js'
import { formatApprovalCountdown } from './approvals-state.ts'
import {
  type CockpitSnapshot,
  clipText,
  formatReviewVerdictMeta,
  formatReviewVerdictStatus,
} from './cockpit-state.ts'
import type { CockpitPalette } from './cockpit-ui'
import { I18N, type SettingsLanguage, t } from './settings-i18n'

export function CockpitDiagnostics(props: {
  readonly ui: CockpitPalette
  readonly lang: () => SettingsLanguage
  readonly snapshot: () => CockpitSnapshot
  readonly innerWidth: () => number
  readonly selectedRow: () => number
  readonly showDetail: () => boolean
}): JSX.Element {
  const { ui, lang, snapshot, innerWidth, selectedRow, showDetail } = props
  const isPt = () => lang() === 'pt-BR'
  const { muted, text: fg, error: errFg, warning: warnFg, sym } = ui
  const auditPending = () =>
    (snapshot().audit?.approvals.checkpoints ?? []).filter((c) => c.status === 'pending')
  const auditHistory = () =>
    (snapshot().audit?.approvals.checkpoints ?? []).filter((c) => c.status !== 'pending')
  const auditDecisions = () => snapshot().audit?.decisionsRecent ?? []
  const auditVerdicts = () => snapshot().audit?.verdictsRecent ?? []
  return (
    <box flexDirection="column">
      <box marginTop={1} flexDirection="column">
        <text fg={fg()} attributes={1}>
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
              const detailMax = Math.max(12, innerWidth() - ev.kind.length - ev.agent.length - 8)
              const showLogDetail = () =>
                snapshot().flightdeck.steps.length === 0 && idx() === selectedRow() && showDetail()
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
        <text fg={fg()} attributes={1}>
          {isPt() ? 'TELEMETRIA J-SERIES (J1/J3/J4)' : 'J-SERIES TELEMETRY (J1/J3/J4)'}
        </text>
        <For each={['J1', 'J3', 'J4'] as const}>
          {(ptKey) => {
            const ptData = () => snapshot().flightdeck.jTelemetry?.points[ptKey]
            const hits = () => {
              const d = ptData()
              return d && snapshot().flightdeck.jTelemetry?.state === 'ok' ? String(d.hits) : '—'
            }
            const blocks = () => {
              const d = ptData()
              return d && snapshot().flightdeck.jTelemetry?.state === 'ok' ? String(d.blocks) : '—'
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
        <text fg={fg()} attributes={1}>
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
        <text fg={fg()} attributes={1}>
          {`${t(I18N.cockpit.auditTitle, lang())} (${snapshot().audit?.approvalsSummary.pendingCount ?? 0} ${isPt() ? 'pendentes' : 'pending'})`}
        </text>
        <text fg={muted()}>{t(I18N.cockpit.auditReadOnlyNote, lang())}</text>

        <text fg={fg()} attributes={1}>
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

        <text fg={fg()} attributes={1}>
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
          <Show when={(snapshot().audit?.decisions.totalDecisions ?? 0) > auditDecisions().length}>
            <text fg={muted()}>
              {isPt()
                ? `  +${(snapshot().audit?.decisions.totalDecisions ?? 0) - auditDecisions().length} recibo(s) não listados`
                : `  +${(snapshot().audit?.decisions.totalDecisions ?? 0) - auditDecisions().length} more receipt(s) not listed`}
            </text>
          </Show>
        </Show>

        <text fg={fg()} attributes={1}>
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
    </box>
  )
}
