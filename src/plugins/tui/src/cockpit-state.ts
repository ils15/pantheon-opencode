/**
 * cockpit-state.ts — Pure selectors, Gantt renderers, Work Map topology, and
 * Gate Matrix aggregation for the TUI Mission Control Cockpit (`Overview`,
 * `Swarm`, `Flightdeck`).
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { canonicalAgentName } from './agent-names.ts'
import {
  type ApprovalCheckpointsLoad,
  type ApprovalsLoadState,
  type PolicyDecisionEntry,
  type PolicyDecisionsLoad,
  readApprovalCheckpoints,
  readPolicyDecisions,
} from './approvals-state.ts'
import { formatArtifactAge, scanPantheonArtifacts } from './artifacts-state.ts'
import {
  type DeepworkPlansLoad,
  emptyDeepworkPlansLoad,
  listDeepworkPlans,
} from './deepwork-state.ts'

export type {
  ApprovalCheckpointEntry,
  ApprovalCheckpointsLoad,
  ApprovalsLoadState,
  PolicyDecisionEntry,
  PolicyDecisionsLoad,
} from './approvals-state.ts'

export type {
  DeepworkDecisionEntry,
  DeepworkJournalEventEntry,
  DeepworkPlanEntry,
  DeepworkPlanLoadState,
  DeepworkPlansLoad,
  DeepworkTaskEntry,
} from './deepwork-state.ts'

export type CockpitTabId = 'overview' | 'swarm' | 'flightdeck'

export type BoardMessageTag =
  | 'claim'
  | 'handoff'
  | 'question'
  | 'rebuttal'
  | 'consensus'
  | 'deadlock'
  | 'done'
  | 'blocker'
  | 'alert'
  | 'note'

export type AttentionCategory = 'decision' | 'failure' | 'review' | 'stuck' | 'quota'

export interface CockpitEphemeralMeta {
  readonly role: string
  readonly baseAgent: string
  readonly sessionID?: string
  readonly worktreeDir?: string
  readonly status: 'running' | 'completed' | 'failed' | 'cleaned'
}

export interface CockpitBoardMessage {
  readonly seq: number
  readonly timestamp: number
  readonly channel: string
  readonly threadId: string
  readonly goal?: string
  readonly workstream?: string
  readonly stepKey?: string
  readonly from: string
  readonly mentions: readonly string[]
  readonly replyToSeq?: number
  readonly tag?: BoardMessageTag
  readonly body: string
  readonly ephemeral?: CockpitEphemeralMeta
}

export interface CockpitAttentionItem {
  readonly rank: 1 | 2 | 3 | 4 | 5
  readonly category: AttentionCategory
  readonly title: string
  readonly detail: string
  readonly agent: string
  readonly timestamp: number
  readonly seq?: number
  readonly stepKey?: string
  readonly threadId?: string
}

export interface CockpitWorkstreamEntry {
  readonly workstream: string
  readonly stepKey?: string
  readonly latestSeq: number
  readonly statusTag: BoardMessageTag | 'active'
  readonly ephemeral?: CockpitEphemeralMeta
  readonly messages: readonly CockpitBoardMessage[]
}

export interface CockpitThreadEntry {
  readonly threadId: string
  readonly channel: string
  readonly goal: string
  readonly latestSeq: number
  readonly statusTag: BoardMessageTag | 'active'
  readonly workstreams: readonly CockpitWorkstreamEntry[]
  readonly messages: readonly CockpitBoardMessage[]
}

export interface CockpitThreadGroup {
  readonly goal: string
  readonly latestSeq: number
  readonly statusTag: BoardMessageTag | 'active'
  readonly threads: readonly CockpitThreadEntry[]
}

export interface BoardInteractionEdge {
  readonly from: string
  readonly target: string
  readonly seq: number
  readonly tag?: BoardMessageTag
  readonly replyToSeq?: number
  readonly timestamp: number
  readonly channel?: string
  readonly threadId?: string
  readonly bodyPreview?: string
}

export interface BoardInteractionGraph {
  readonly edges: readonly BoardInteractionEdge[]
  readonly nodes: readonly string[]
  readonly maxSeq: number
  readonly edgeCountByPair: Readonly<Record<string, number>>
}

export interface CockpitChildEntry {
  readonly id: string
  readonly agent: string
  readonly kind: string
  readonly status: 'running' | 'completed' | 'failed' | 'interrupted' | 'unknown'
  readonly cost: number
  readonly startedAt: number
  readonly updatedAt: number
  readonly tokens: number
  readonly model?: string
  /** What the parent asked this child to do (the `subagent` call description). */
  readonly description?: string
  /** Live activity read from the child's own transcript. */
  readonly activity?: CockpitChildActivity
  /** The child is blocked on the user (permission/question) or hit an error. */
  readonly attention?: 'permission' | 'question' | 'error'
  readonly background?: boolean
}

export interface CockpitChildActivity {
  readonly verb?: string
  readonly tool?: string
  readonly files?: readonly string[]
}

export interface CockpitRecentArtifact {
  readonly id: string
  readonly kind: 'plan' | 'report' | 'adr'
  readonly title: string
  readonly relPath: string
  readonly age: string
  readonly tasksDone?: number
  readonly tasksTotal?: number
}

/**
 * One persisted review finding, replicated from the server `ReviewFinding`
 * (`review-verdict.ts:17`: `severity`/`file`/`line`/`message`/`suggestion`/
 * `ruleId`/`lens`). Persisted cockpit events today carry verdict + summary
 * only (findings are flattened away by `cockpit-events.ts:312`), so this is
 * present only when a record actually carries findings — never invented.
 */
export interface CockpitReviewFindingEntry {
  readonly severity: string
  readonly message: string
  readonly file?: string
  readonly line?: number
  readonly suggestion?: string
  readonly ruleId?: string
  readonly lens?: string
}

export interface CockpitLogEntry {
  readonly kind: string
  readonly timestamp: number
  readonly agent: string
  readonly detail: string
  readonly severity: 'info' | 'ok' | 'warn' | 'error'
  readonly seq?: number
  readonly threadId?: string
  readonly stepKey?: string
  readonly attentionCategory?: AttentionCategory
  /** Structured review findings when the record carries them (else absent). */
  readonly findings?: readonly CockpitReviewFindingEntry[]
  /** Optional remediation/reconciliation metadata on `review:verdict` events. */
  readonly remediationState?: string
  readonly remediationAttempt?: number
  readonly maxRemediations?: number
  readonly syntheticTriggered?: boolean
  readonly canApprove?: boolean
  readonly intentMismatch?: boolean
  readonly blockReason?: string
  readonly controlMode?: string
}

/**
 * Best-of-N outcome as persisted on a step record, extracted from the
 * server `BestOfNOutcome` shape (`src/pantheon/best-of-n.ts`:
 * `status`/`reason`, `winner{stepKey,branch,diffHash}`,
 * `candidates[]{receiptHash,elected}`). Absent fields stay absent — the
 * TUI never invents a winner or a receipt the ledger did not record.
 */
export interface CockpitBestOfNOutcome {
  readonly status?: string
  readonly reason?: string
  readonly winnerStepKey?: string
  readonly winnerBranch?: string
  readonly winnerDiffHash?: string
  readonly candidateCount: number
  /** Elected/winner candidate `receiptHash` (full; rendering shortens it). */
  readonly receiptHash?: string
}

export interface CockpitStepEntry {
  readonly stepKey: string
  readonly objective: string
  readonly agent: string
  readonly state: string
  readonly taskType?: string
  readonly bestOfN?: CockpitBestOfNOutcome
  readonly mutatedCount: number
  /** Delegation dispatches the ledger performed for this step. */
  readonly hops?: number
  /** `null`/absent means the host reported no usage — not zero cost. */
  readonly tokensIn?: number | null
  readonly tokensOut?: number | null
  /** Number of `record_verification` calls (success and failure) for this step. */
  readonly verificationAttempts?: number
  /** Failed verification calls (`retries = verificationFailures`). */
  readonly verificationFailures?: number
  /** Timestamp (ms) of latest file mutation, or `null` when none recorded. */
  readonly lastMutationAt?: number | null
  /** Timestamp (ms) of latest verification run, or `null` when none recorded. */
  readonly lastVerifiedAt?: number | null
  readonly receiptId?: string
  readonly hasBaselineTree: boolean
  readonly dependsOn?: readonly string[]
  readonly blockedBy?: readonly string[]
  readonly blockReason?: string
  readonly updatedAt: string
}

/**
 * Token segment of a step's detail row.
 *
 * The step ledger distinguishes two silences on purpose (2.7.1 audit, defect 2):
 * a dispatched step whose host reported nothing writes explicit `null`, while an
 * entry that was never dispatched carries no token keys at all. Collapsing the
 * two hid the difference: `tokens=unreported` existed only as a render branch.
 *
 * - dispatched (`hops > 0`) with both directions null-or-absent → `tokens=unreported`
 *   ("the step ran, the host reported no usage").
 * - never dispatched (no hop, no keys) → `undefined`, so the segment is omitted:
 *   absence is not a measurement, and claiming "unreported" would imply one happened.
 * - mixed reporting (one direction null, the other a number) → the reported
 *   direction is kept and the missing one is labelled `unreported`
 *   (`tokens=120/unreported`), never a literal `null`/`undefined`.
 */
function formatStepTokens(step: CockpitStepEntry): string | undefined {
  const hasIn = step.tokensIn !== undefined
  const hasOut = step.tokensOut !== undefined
  if (!hasIn && !hasOut) {
    return step.hops !== undefined && step.hops > 0 ? 'tokens=unreported' : undefined
  }
  if (step.tokensIn === null && step.tokensOut === null) return 'tokens=unreported'
  const direction = (value: number | null | undefined): string =>
    typeof value === 'number' ? String(value) : 'unreported'
  return `tokens=${direction(step.tokensIn)}/${direction(step.tokensOut)}`
}

/**
 * One-line Best-of-N summary (pure). Only fields the ledger recorded are
 * shown: a missing winner renders `winner=none` (failed election), never
 * an invented candidate; the receipt is shortened to its first 8 chars.
 */
export function formatBestOfNOutcome(outcome: CockpitBestOfNOutcome): string {
  return [
    `winner=${outcome.winnerStepKey ?? 'none'}`,
    `candidates=${outcome.candidateCount}`,
    outcome.receiptHash ? `receipt=${outcome.receiptHash.slice(0, 8)}` : undefined,
    outcome.reason ? `reason=${outcome.reason}` : undefined,
    outcome.status ? `status=${outcome.status}` : undefined,
  ]
    .filter(Boolean)
    .join(' ')
}

function formatStepTimestamp(value: number | null | undefined): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  try {
    return new Date(value).toISOString()
  } catch {
    return String(value)
  }
}

/**
 * Derive explicit wait/blocked reason and next-action owner for a step (pure).
 * Returns empty fields when the step is not waiting/blocked — never invents reasons.
 */
export function formatStepWaitContext(step: CockpitStepEntry): {
  readonly reason?: string
  readonly owner?: string
} {
  if (step.blockReason) {
    return {
      reason: `blockReason=${step.blockReason}`,
      ...(step.agent ? { owner: step.agent } : {}),
    }
  }
  if (step.blockedBy && step.blockedBy.length > 0) {
    return {
      reason: `blockedBy=${step.blockedBy.join(',')}`,
      ...(step.agent ? { owner: step.agent } : {}),
    }
  }
  if (step.state === 'pending' && step.dependsOn && step.dependsOn.length > 0) {
    return {
      reason: `waitingOn=${step.dependsOn.join(',')}`,
      ...(step.agent ? { owner: step.agent } : {}),
    }
  }
  if (step.state === 'blocked' || step.state === 'rolled_back') {
    return {
      reason: 'awaiting_remediation',
      ...(step.agent ? { owner: step.agent } : {}),
    }
  }
  return {}
}

/**
 * One-line detail row for a Flightdeck task step (pure: no I/O, no JSX).
 * Best-of-N is intentionally not a segment here: `cockpit.tsx` renders it
 * once on its own dedicated detail line via `formatBestOfNOutcome`.
 */
export function formatStepDetail(step: CockpitStepEntry): string {
  const verify =
    step.verificationAttempts !== undefined
      ? `verify=${step.verificationAttempts}${
          step.verificationFailures !== undefined ? `/${step.verificationFailures}fail` : ''
        }`
      : undefined
  const wait = formatStepWaitContext(step)
  const lastMutationAt = formatStepTimestamp(step.lastMutationAt)
  const lastVerifiedAt = formatStepTimestamp(step.lastVerifiedAt)
  return [
    `mutated=${step.mutatedCount}`,
    step.hops !== undefined ? `hops=${step.hops}` : undefined,
    formatStepTokens(step),
    verify,
    step.receiptId ? `receipt=${step.receiptId}` : undefined,
    wait.reason,
    wait.owner ? `owner=@${wait.owner}` : undefined,
    lastMutationAt ? `lastMutationAt=${lastMutationAt}` : undefined,
    lastVerifiedAt ? `lastVerifiedAt=${lastVerifiedAt}` : undefined,
    step.updatedAt ? `updatedAt=${step.updatedAt}` : undefined,
  ]
    .filter(Boolean)
    .join('  ')
}

export interface CockpitInput {
  readonly workspaceDir: string
  readonly sessionTitle?: string
  readonly modelName?: string
  readonly contextTokens?: number
  readonly contextWindow?: number
  readonly sessionCost?: number
  readonly cacheRate?: number
  readonly children: readonly CockpitChildEntry[]
  readonly events?: readonly CockpitLogEntry[]
  readonly boardMessages?: readonly CockpitBoardMessage[]
  readonly isPt?: boolean
  /** Clock used for running-row durations and artifact ages (tests pin it). */
  readonly now?: number
}

export type CockpitWaterfallSpanAttributeValue = string | number | boolean

/**
 * One persisted waterfall span (`.pantheon/telemetry/waterfall.jsonl`),
 * replicated from the server `WaterfallSpanRecord` in `cockpit-events.ts`.
 * Attributes pass the same redaction as `otel-exporter.ts`
 * `sanitizeSpanAttributes` (denylisted keys dropped, secret-like values
 * replaced, scalars only) — the TUI never surfaces raw span attributes.
 */
export interface CockpitWaterfallSpan {
  readonly name: string
  /** `gen_ai.operation.name` attribute when present, else the span name. */
  readonly operationName: string
  readonly traceId: string
  readonly spanId: string
  readonly parentSpanId?: string
  readonly timestamp: number
  readonly durationMs: number
  readonly status: 'ok' | 'error'
  readonly attributes: Readonly<Record<string, CockpitWaterfallSpanAttributeValue>>
}

export interface CockpitWaterfallProjection {
  /**
   * `empty` when the file is missing or has no lines; `corrupt` when lines
   * exist but none validated; `ok` when at least one span validated
   * (corrupt lines are then reported in `corruptLines`, never hidden).
   */
  readonly state: 'ok' | 'empty' | 'corrupt'
  readonly spans: readonly CockpitWaterfallSpan[]
  readonly corruptLines: number
  /** Non-empty lines scanned (the last `limit` lines of the file). */
  readonly scannedLines: number
}

/** One review-lens rollup: findings grouped by their `lens` field. */
export interface CockpitReviewLensBreakdownEntry {
  readonly lens: string
  readonly count: number
  readonly ruleIds: readonly string[]
}

/**
 * One recent `review:verdict` cockpit event projected for the Audit section.
 * `verdict`/`summary` are split from the persisted flattened detail
 * (`${verdict}: ${summary}`); `findings`/`lensBreakdown` are present ONLY
 * when the underlying record carries them — otherwise the UI must say so
 * honestly instead of inventing a lens breakdown.
 */
export interface CockpitReviewVerdictEntry {
  readonly verdict: string
  readonly summary: string
  readonly agent: string
  readonly timestamp: number
  readonly severity: string
  readonly findings?: readonly CockpitReviewFindingEntry[]
  readonly lensBreakdown?: readonly CockpitReviewLensBreakdownEntry[]
  /** Optional remediation/reconciliation metadata when recorded. */
  readonly remediationState?: string
  readonly remediationAttempt?: number
  readonly maxRemediations?: number
  readonly syntheticTriggered?: boolean
  readonly canApprove?: boolean
  readonly intentMismatch?: boolean
  readonly blockReason?: string
  readonly controlMode?: string
}

export interface CockpitApprovalsSummary {
  readonly pendingCount: number
  readonly nextExpiry?: number
  /** True when the approvals load is corrupt (state or corrupt entries). */
  readonly corrupt: boolean
  readonly state: ApprovalsLoadState
  readonly totalCheckpoints: number
  readonly overflowCount: number
  readonly corruptEntries: number
}

/**
 * Audit projection (additive; absent in hand-built snapshots): the durable
 * approvals inbox, Jev/policy decision receipts, recent review verdicts from
 * the existing cockpit events, and design evidence — which has NO persisted
 * source today (pure functions only), so it is an honest `empty` with zero
 * recorded runs until receipts exist. Read-only; building it changes no
 * attention inference and no existing snapshot field.
 */
export interface CockpitAuditProjection {
  readonly approvals: ApprovalCheckpointsLoad
  readonly approvalsSummary: CockpitApprovalsSummary
  readonly decisions: PolicyDecisionsLoad
  /** Most recent decision receipts, newest first (at most 8). */
  readonly decisionsRecent: readonly PolicyDecisionEntry[]
  /** Most recent `review:verdict` events, newest first (at most 8). */
  readonly verdictsRecent: readonly CockpitReviewVerdictEntry[]
  /** No design-evidence persistence exists yet — always this honest empty. */
  readonly designEvidence: {
    readonly state: 'empty'
    readonly recordedRuns: 0
  }
  /**
   * Counsel receipts filtered from the loaded policy decisions (additive).
   * Counsel receipts persist as `kind: 'policy-decision'` Jev receipts —
   * the only reliable counsel marker is the decision convention
   * `counsel-tier:<tier>` written by `issueCounselReceipt` callers
   * (see `isCounselDecisionReceipt`). Newest first, at most 5.
   */
  readonly counselRecent?: readonly CockpitCounselReceiptEntry[]
  /** Counsel receipts within the loaded decisions window (before the 5-row cap). */
  readonly counselTotal?: number
  /**
   * Teamwork counsel-lifecycle board summary (additive). Present only when
   * the projection was built with board messages — otherwise the UI omits
   * the row instead of claiming a count it cannot derive.
   */
  readonly teamwork?: CockpitTeamworkSummary
}

/** One counsel receipt projected for the Audit section. */
export interface CockpitCounselReceiptEntry {
  /** Full persisted decision label, e.g. `counsel-tier:1`. */
  readonly decision: string
  /** Display tier label derived from the decision suffix (`tier 1`, `ask-first`). */
  readonly tierLabel: string
  readonly policyVersion: number
  readonly sessionID: string
  readonly verdict: string
  readonly hashValid: boolean
  readonly ts: number
}

/** Counsel-lifecycle subset of the swarm board (exact server patterns only). */
export interface CockpitTeamworkSummary {
  readonly boardMessageCount: number
  readonly byTag: Readonly<Partial<Record<'note' | 'consensus' | 'alert', number>>>
}

export interface CockpitSnapshot {
  readonly sessionTitle: string
  readonly modelName: string
  /** Deepwork plans projection (additive; absent in hand-built snapshots). */
  readonly deepwork?: DeepworkPlansLoad
  /** Approvals / policy receipts / verdicts audit projection (additive). */
  readonly audit?: CockpitAuditProjection
  readonly overview: {
    readonly contextTokens: number
    readonly contextWindow: number
    readonly contextPercent: number
    readonly contextGauge: string
    readonly sessionCost: number
    readonly cacheRate: number
    readonly subagentCount: number
    readonly runningCount: number
    /** Tokens per subagent as bars; empty when there is no subagent (never invented). */
    readonly velocityBars: string
    readonly workMap: readonly string[]
    readonly surfaces: ReadonlyArray<{ readonly label: string; readonly status: string }>
    readonly artifactCounts: Readonly<Record<'all' | 'plan' | 'report' | 'adr', number>>
    readonly recentArtifacts: readonly CockpitRecentArtifact[]
  }
  readonly swarm: {
    readonly activeCount: number
    readonly completedCount: number
    readonly failedCount: number
    /** Running children blocked on a permission prompt or a question. */
    readonly waitingCount: number
    readonly totalCost: number
    /** `0s ──── 3m25s` axis aligned under the Gantt bars. */
    readonly timelineAxis: string
    readonly rows: ReadonlyArray<
      CockpitChildEntry & {
        readonly durationSec: number
        readonly ganttBar: string
        /** `editing · auth.ts, api.ts` — empty when the child reports no activity. */
        readonly activityLine: string
      }
    >
  }
  readonly threads: {
    readonly totalMessages: number
    readonly headSeq: number
    readonly groups: readonly CockpitThreadGroup[]
  }
  readonly interactions: BoardInteractionGraph
  readonly attention: readonly CockpitAttentionItem[]
  readonly flightdeck: {
    readonly allowed: number
    readonly approved: number
    readonly waiting: number
    readonly blocked: number
    readonly gateGlyphs: string
    readonly gateSummary: string
    readonly steps: readonly CockpitStepEntry[]
    /** `step-ledger.json` exists but cannot be read/parsed (state unknown, not empty). */
    readonly stepsCorrupt: boolean
    readonly logs: readonly CockpitLogEntry[]
    /** Waterfall spans projection (additive; absent in hand-built snapshots). */
    readonly waterfall?: CockpitWaterfallProjection
  }
}

export function formatGanttBar(
  startMs: number,
  endMs: number,
  minMs: number,
  maxMs: number,
  width = 24,
): string {
  const span = Math.max(1, maxMs - minMs)
  const s = Math.max(0, Math.min(width - 1, Math.floor(((startMs - minMs) / span) * width)))
  const e = Math.max(s + 1, Math.min(width, Math.ceil(((endMs - minMs) / span) * width)))
  const cells: string[] = []
  for (let i = 0; i < width; i += 1) {
    cells.push(i >= s && i < e ? '█' : '░')
  }
  return cells.join('')
}

/** Compact duration: `8s`, `3m25s`, `1h04m`. */
export function formatCockpitDuration(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0))
  if (total < 60) return `${total}s`
  if (total < 3600) return `${Math.floor(total / 60)}m${String(total % 60).padStart(2, '0')}s`
  return `${Math.floor(total / 3600)}h${String(Math.floor((total % 3600) / 60)).padStart(2, '0')}m`
}

/** Time axis printed under the Gantt bars: `0s ───────── 3m25s`, `width` cells. */
export function formatTimelineAxis(
  spanSec: number,
  width = 24,
  startLabel = '0s',
  endLabel?: string,
): string {
  const end = endLabel ?? formatCockpitDuration(spanSec)
  const fill = Math.max(1, width - [...startLabel].length - 2 - [...end].length)
  return `${startLabel} ${'─'.repeat(fill)} ${end}`
}

/** Longest stretch of history the swarm Gantt shows. Older children are
 *  clamped to the left edge so a days-old finished run cannot squeeze the live
 *  ones into a single cell. */
export const SWARM_TIMELINE_WINDOW_MS = 30 * 60 * 1000

/** One-line live activity of a child: `editing · a.ts, b.ts +1`. */
export function formatSwarmActivity(activity: CockpitChildActivity | undefined): string {
  if (!activity) return ''
  const head = activity.verb?.trim() || activity.tool?.trim() || ''
  const files = (activity.files ?? []).filter((f) => typeof f === 'string' && f.trim() !== '')
  const shown = files.slice(0, 2).join(', ')
  const more = files.length > 2 ? ` +${files.length - 2}` : ''
  const tail = shown ? `${shown}${more}` : ''
  if (head && tail) return `${head} · ${tail}`
  return head || tail
}

export function formatGateMatrixGlyphs(
  allowed: number,
  approved: number,
  waiting: number,
  blocked: number,
): string {
  const cap = (n: number, ch: string) => ch.repeat(Math.min(12, Math.max(0, n)))
  const parts = [
    cap(allowed, '■'),
    cap(approved, '▣'),
    cap(waiting, '□'),
    cap(blocked, '✗'),
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' ') : '■'
}

export function renderWorkMapLines(counts: {
  readonly subagents: number
  readonly artifacts: number
  readonly stepsDone: number
  readonly stepsTotal: number
  readonly isPt?: boolean
}): string[] {
  const subs = String(counts.subagents).padStart(2, ' ')
  const arts = String(counts.artifacts).padStart(2, ' ')
  const stps = `${counts.stepsDone}/${counts.stepsTotal}`
  if (counts.isPt) {
    return [
      `  [Você] ───── [Zeus] ───── [Equipe (${subs})]`,
      `                 │                 │`,
      `  [Docs/Planos ${arts}] ─┼─ [Etapas ${stps}] ─ [Revisão & Segurança]`,
      `                 │`,
      `  [Memória] ─────┴─ [Verificação de Código (LSP/AST)]`,
    ]
  }
  return [
    `  [You] ────── [Zeus] ────── [Team (${subs})]`,
    `                 │                 │`,
    `  [Docs/Plans ${arts}] ─┼─ [Task Steps ${stps}] ─ [Review & Safety]`,
    `                 │`,
    `  [Memory] ─────┴─ [Code Checks (LSP/AST)]`,
  ]
}

function loadStepDependencyField(
  step: Record<string, unknown>,
  field: 'dependsOn' | 'blockedBy',
): { dependsOn?: string[] } | { blockedBy?: string[] } {
  const raw = step[field]
  if (!Array.isArray(raw)) return {}
  const keys = raw.filter((value): value is string => typeof value === 'string' && value.length > 0)
  if (keys.length === 0) return {}
  return field === 'dependsOn' ? { dependsOn: keys } : { blockedBy: keys }
}

interface StepLedgerLoad {
  readonly entries: CockpitStepEntry[]
  /** True when the ledger file exists but its content cannot be read/parsed. */
  readonly corrupt: boolean
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Extract a Best-of-N outcome from a step record when one was persisted.
 * The server `runBestOfN` outcome (best-of-n.ts) is not written onto step
 * records today, so this accepts the canonical outcome shape under
 * `bestOfN` / `bestOfNOutcome` / `best_of_n` / `bestOfNResult` when a
 * future writer stores it, and returns `undefined` otherwise — no winner
 * or receipt is ever derived from unrelated step fields.
 */
function extractBestOfNOutcome(
  step: Record<string, unknown>,
): { bestOfN: CockpitBestOfNOutcome } | Record<string, never> {
  let source: Record<string, unknown> | undefined
  for (const key of ['bestOfN', 'bestOfNOutcome', 'best_of_n', 'bestOfNResult']) {
    if (isRecordValue(step[key])) {
      source = step[key]
      break
    }
  }
  if (!source) return {}

  const candidates = Array.isArray(source.candidates) ? source.candidates.filter(isRecordValue) : []
  const winner = isRecordValue(source.winner) ? source.winner : undefined
  const winnerStepKey =
    (typeof winner?.stepKey === 'string' && winner.stepKey) ||
    (typeof source.winner === 'string' && source.winner) ||
    candidates.find((c) => c.elected === true && typeof c.stepKey === 'string')?.stepKey ||
    undefined
  const winnerCandidate =
    candidates.find((c) => c.elected === true) ??
    (winnerStepKey ? candidates.find((c) => c.stepKey === winnerStepKey) : undefined)
  const receiptHash =
    (winnerCandidate && typeof winnerCandidate.receiptHash === 'string'
      ? winnerCandidate.receiptHash
      : undefined) ??
    (winnerCandidate && typeof winnerCandidate.receiptId === 'string'
      ? winnerCandidate.receiptId
      : undefined)
  const declaredCount =
    typeof source.candidateCount === 'number' && Number.isFinite(source.candidateCount)
      ? Math.max(0, Math.trunc(source.candidateCount))
      : undefined

  return {
    bestOfN: {
      ...(typeof source.status === 'string' && source.status ? { status: source.status } : {}),
      ...(typeof source.reason === 'string' && source.reason ? { reason: source.reason } : {}),
      ...(typeof winnerStepKey === 'string' && winnerStepKey ? { winnerStepKey } : {}),
      ...(typeof winner?.branch === 'string' && winner.branch
        ? { winnerBranch: winner.branch }
        : {}),
      ...(typeof winner?.diffHash === 'string' && winner.diffHash
        ? { winnerDiffHash: winner.diffHash }
        : {}),
      candidateCount: candidates.length > 0 ? candidates.length : (declaredCount ?? 0),
      ...(receiptHash ? { receiptHash } : {}),
    },
  }
}

function loadStepEntries(workspaceDir: string): StepLedgerLoad {
  const ledgerPath = join(workspaceDir, '.pantheon', 'ledger', 'step-ledger.json')
  if (!existsSync(ledgerPath)) return { entries: [], corrupt: false }
  try {
    const parsed = JSON.parse(readFileSync(ledgerPath, 'utf8')) as {
      steps?: Record<string, Record<string, unknown>>
    }
    const list = Object.values(parsed.steps ?? {})
    const entries = list
      .map((s) => ({
        stepKey: String(s.stepKey ?? ''),
        objective: String(s.objective ?? ''),
        agent: String(s.agent ?? 'specialist'),
        state: String(s.state ?? 'pending'),
        ...(typeof s.taskType === 'string' ? { taskType: s.taskType } : {}),
        ...extractBestOfNOutcome(s),
        mutatedCount: Array.isArray(s.mutatedFiles) ? s.mutatedFiles.length : 0,
        ...(typeof s.hops === 'number' && Number.isFinite(s.hops) && s.hops >= 0
          ? { hops: s.hops }
          : {}),
        ...(typeof s.tokensIn === 'number' || s.tokensIn === null ? { tokensIn: s.tokensIn } : {}),
        ...(typeof s.tokensOut === 'number' || s.tokensOut === null
          ? { tokensOut: s.tokensOut }
          : {}),
        ...(typeof s.verificationAttempts === 'number' &&
        Number.isFinite(s.verificationAttempts) &&
        s.verificationAttempts >= 0
          ? { verificationAttempts: s.verificationAttempts }
          : {}),
        ...(typeof s.verificationFailures === 'number' &&
        Number.isFinite(s.verificationFailures) &&
        s.verificationFailures >= 0
          ? { verificationFailures: s.verificationFailures }
          : {}),
        ...(typeof s.lastMutationAt === 'number' && Number.isFinite(s.lastMutationAt)
          ? { lastMutationAt: s.lastMutationAt }
          : s.lastMutationAt === null
            ? { lastMutationAt: null }
            : {}),
        ...(typeof s.lastVerifiedAt === 'number' && Number.isFinite(s.lastVerifiedAt)
          ? { lastVerifiedAt: s.lastVerifiedAt }
          : s.lastVerifiedAt === null
            ? { lastVerifiedAt: null }
            : {}),
        ...(typeof s.receiptId === 'string' ? { receiptId: s.receiptId } : {}),
        hasBaselineTree: typeof s.baselineTree === 'string' && s.baselineTree.length === 40,
        ...loadStepDependencyField(s, 'dependsOn'),
        ...loadStepDependencyField(s, 'blockedBy'),
        ...(typeof s.blockReason === 'string' && s.blockReason.trim()
          ? { blockReason: s.blockReason.trim() }
          : typeof s.cascadeReason === 'string' && s.cascadeReason.trim()
            ? { blockReason: s.cascadeReason.trim() }
            : {}),
        updatedAt: String(s.updatedAt ?? ''),
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return { entries, corrupt: false }
  } catch {
    // An unreadable ledger is NOT an empty ledger: surface it instead of
    // rendering "no steps", which hides a corrupt/partial write.
    return { entries: [], corrupt: true }
  }
}

function resolveSharedTelemetryRoot(workspaceDir: string): string {
  try {
    let cur = resolve(workspaceDir)
    for (let i = 0; i < 10; i += 1) {
      const gitEntry = join(cur, '.git')
      if (existsSync(gitEntry)) {
        const statText = readFileSync(gitEntry, 'utf8')
        const gitDirMatch = /^gitdir:\s*(.+)$/m.exec(statText)
        if (gitDirMatch?.[1]) {
          const gitDir = resolve(cur, gitDirMatch[1].trim())
          const commonPath = join(gitDir, 'commondir')
          if (existsSync(commonPath)) {
            const commonDir = resolve(gitDir, readFileSync(commonPath, 'utf8').trim())
            if (commonDir.endsWith(`${sep}.git`)) return dirname(commonDir)
          }
        }
        return cur
      }
      const parent = dirname(cur)
      if (parent === cur) break
      cur = parent
    }
  } catch {
    /* ignore */
  }
  return workspaceDir
}

const VALID_BOARD_TAGS: ReadonlySet<BoardMessageTag> = new Set([
  'claim',
  'handoff',
  'question',
  'rebuttal',
  'consensus',
  'deadlock',
  'done',
  'blocker',
  'alert',
  'note',
])

const VALID_ATTENTION_CATEGORIES: ReadonlySet<AttentionCategory> = new Set([
  'decision',
  'failure',
  'review',
  'stuck',
  'quota',
])

const ATTENTION_RANK: Record<AttentionCategory, 1 | 2 | 3 | 4 | 5> = {
  decision: 1,
  failure: 2,
  review: 3,
  stuck: 4,
  quota: 5,
}

function isQuotaText(text: string): boolean {
  const lower = text.toLowerCase()
  return (
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('429')
  )
}

function parseEphemeralMeta(raw: unknown): CockpitEphemeralMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  if (typeof obj.role !== 'string' || typeof obj.baseAgent !== 'string') return undefined
  const status =
    obj.status === 'running' ||
    obj.status === 'completed' ||
    obj.status === 'failed' ||
    obj.status === 'cleaned'
      ? obj.status
      : 'running'
  return {
    role: obj.role,
    baseAgent: obj.baseAgent,
    status,
    ...(typeof obj.sessionID === 'string' && obj.sessionID ? { sessionID: obj.sessionID } : {}),
    ...(typeof obj.worktreeDir === 'string' && obj.worktreeDir
      ? { worktreeDir: obj.worktreeDir }
      : {}),
  }
}

function loadPersistedBoardMessages(workspaceDir: string): CockpitBoardMessage[] {
  try {
    const root = resolveSharedTelemetryRoot(workspaceDir)
    const filePath = join(root, '.pantheon', 'board', 'messages.ndjson')
    if (!existsSync(filePath)) return []
    const lines = readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean)
    const out: CockpitBoardMessage[] = []
    for (const line of lines.slice(-200)) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>
        if (
          typeof parsed.seq !== 'number' ||
          !Number.isFinite(parsed.seq) ||
          typeof parsed.from !== 'string' ||
          typeof parsed.body !== 'string'
        ) {
          continue
        }
        const tag =
          typeof parsed.tag === 'string' && VALID_BOARD_TAGS.has(parsed.tag as BoardMessageTag)
            ? (parsed.tag as BoardMessageTag)
            : undefined
        const ephemeral = parseEphemeralMeta(parsed.ephemeral)
        out.push({
          seq: parsed.seq,
          timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : 0,
          channel:
            typeof parsed.channel === 'string' && parsed.channel.trim()
              ? parsed.channel.trim()
              : 'swarm',
          threadId:
            typeof parsed.threadId === 'string' && parsed.threadId.trim()
              ? parsed.threadId.trim()
              : 'general',
          from: parsed.from,
          mentions: Array.isArray(parsed.mentions)
            ? parsed.mentions.filter((m): m is string => typeof m === 'string')
            : [],
          body: parsed.body,
          ...(typeof parsed.goal === 'string' && parsed.goal.trim()
            ? { goal: parsed.goal.trim() }
            : {}),
          ...(typeof parsed.workstream === 'string' && parsed.workstream.trim()
            ? { workstream: parsed.workstream.trim() }
            : {}),
          ...(typeof parsed.stepKey === 'string' && parsed.stepKey.trim()
            ? { stepKey: parsed.stepKey.trim() }
            : {}),
          ...(typeof parsed.replyToSeq === 'number' && Number.isFinite(parsed.replyToSeq)
            ? { replyToSeq: parsed.replyToSeq }
            : {}),
          ...(tag !== undefined ? { tag } : {}),
          ...(ephemeral !== undefined ? { ephemeral } : {}),
        })
      } catch {
        /* ignore malformed board message line */
      }
    }
    return out
  } catch {
    return []
  }
}

/**
 * Validate persisted review findings — replica of the server
 * `normalizeFindings` (`review-verdict.ts`): severity falls back to `major`,
 * a finding needs a non-empty `message`, and `file`/`line`/`suggestion`/
 * `ruleId`/`lens` survive only when well-formed. Anything else is dropped
 * here (the verdict summary itself is unaffected).
 */
export function parseReviewFindings(raw: unknown): CockpitReviewFindingEntry[] {
  if (!Array.isArray(raw)) return []
  const out: CockpitReviewFindingEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const message = typeof rec.message === 'string' ? rec.message.trim() : ''
    if (!message) continue
    const severity =
      rec.severity === 'critical' || rec.severity === 'major' || rec.severity === 'minor'
        ? rec.severity
        : 'major'
    const line =
      typeof rec.line === 'number' && Number.isInteger(rec.line) && rec.line >= 1
        ? rec.line
        : undefined
    const text = (v: unknown): string | undefined =>
      typeof v === 'string' && v.trim() ? v.trim() : undefined
    out.push({
      severity,
      message,
      ...(text(rec.file) ? { file: text(rec.file) } : {}),
      ...(line !== undefined ? { line } : {}),
      ...(text(rec.suggestion) ? { suggestion: text(rec.suggestion) } : {}),
      ...(text(rec.ruleId) ? { ruleId: text(rec.ruleId) } : {}),
      ...(text(rec.lens) ? { lens: text(rec.lens) } : {}),
    })
  }
  return out
}

const COCKPIT_AUDIT_RECENT_LIMIT = 8
const REVIEW_VERDICT_DETAIL_RE = /^(APPROVE_WITH_NOTES|APPROVE|BLOCK):\s*([\s\S]*)$/

/**
 * Project recent `review:verdict` events (newest first, at most `limit`).
 * Verdict + summary split the persisted flattened detail; lens breakdowns
 * appear only when the record carries findings with `lens` fields.
 */
/**
 * Classify a review verdict entry into an explicit display status distinguishing
 * review-in-progress, blocked, fix-requested, fix-started, stalled, and complete.
 * Pure; never invents a remediation state when absent.
 */
export function formatReviewVerdictStatus(entry: {
  readonly verdict: string
  readonly remediationState?: string
  readonly canApprove?: unknown
}): string {
  const rs = entry.remediationState
  if (rs === 'dispatch_failed') return 'stalled:dispatch-failed'
  if (rs === 'cap_exhausted') return 'blocked:cap-exhausted'
  if (rs === 'start_confirmed') return 'fix-started'
  if (rs === 'fix_requested') return 'fix-requested'
  if (entry.verdict === 'BLOCK') return 'blocked'
  if (entry.verdict === 'APPROVE' || entry.verdict === 'APPROVE_WITH_NOTES') {
    if (entry.canApprove === true) return 'approved'
    if (entry.canApprove === false) return 'cannot-approve'
    return 'approval-unconfirmed'
  }
  return 'review-in-progress'
}

/**
 * Compact metadata line for a `review:verdict` audit entry. Includes only
 * optional fields actually recorded on the event — legacy summary-only records
 * return `''` so nothing is fabricated.
 */
export function formatReviewVerdictMeta(entry: CockpitReviewVerdictEntry): string {
  const parts: string[] = []
  if (entry.remediationState) parts.push(`state=${entry.remediationState}`)
  if (entry.remediationAttempt !== undefined) {
    parts.push(
      `attempt=${entry.remediationAttempt}${
        entry.maxRemediations !== undefined ? `/${entry.maxRemediations}` : ''
      }`,
    )
  }
  if (typeof entry.syntheticTriggered === 'boolean') {
    parts.push(`synthetic=${entry.syntheticTriggered ? 'yes' : 'no'}`)
  }
  if (typeof entry.canApprove === 'boolean') {
    parts.push(`canApprove=${entry.canApprove ? 'yes' : 'no'}`)
  }
  if (entry.intentMismatch === true) parts.push('intentMismatch=yes')
  if (entry.blockReason) parts.push(`blockReason=${entry.blockReason}`)
  if (entry.controlMode) parts.push(`controlMode=${entry.controlMode}`)
  return parts.join(' · ')
}

function extractReviewVerdictMeta(source: Record<string, unknown>): {
  readonly remediationState?: string
  readonly remediationAttempt?: number
  readonly maxRemediations?: number
  readonly syntheticTriggered?: boolean
  readonly canApprove?: boolean
  readonly intentMismatch?: boolean
  readonly blockReason?: string
  readonly controlMode?: string
} {
  const text = (v: unknown): string | undefined =>
    typeof v === 'string' && v.trim() ? v.trim() : undefined
  const nonNeg = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : undefined
  return {
    ...(text(source.remediationState) ? { remediationState: text(source.remediationState) } : {}),
    ...(nonNeg(source.remediationAttempt) !== undefined
      ? { remediationAttempt: nonNeg(source.remediationAttempt) }
      : {}),
    ...(nonNeg(source.maxRemediations) !== undefined
      ? { maxRemediations: nonNeg(source.maxRemediations) }
      : {}),
    ...(typeof source.syntheticTriggered === 'boolean'
      ? { syntheticTriggered: source.syntheticTriggered }
      : {}),
    ...(typeof source.canApprove === 'boolean' ? { canApprove: source.canApprove } : {}),
    ...(source.intentMismatch === true ? { intentMismatch: true } : {}),
    ...(text(source.blockReason) ? { blockReason: text(source.blockReason) } : {}),
    ...(text(source.controlMode) ? { controlMode: text(source.controlMode) } : {}),
  }
}

export function buildReviewVerdictEntries(
  events: readonly CockpitLogEntry[],
  limit: number = COCKPIT_AUDIT_RECENT_LIMIT,
): CockpitReviewVerdictEntry[] {
  const cap = Math.max(
    0,
    Math.min(50, Math.trunc(Number.isFinite(limit) ? limit : COCKPIT_AUDIT_RECENT_LIMIT)),
  )
  const verdicts = events
    .filter((ev) => ev.kind === 'review:verdict')
    .sort((a, b) => b.timestamp - a.timestamp || a.agent.localeCompare(b.agent))
    .slice(0, cap)
  return verdicts.map((ev) => {
    const match = REVIEW_VERDICT_DETAIL_RE.exec(ev.detail)
    const verdict = match?.[1] ?? 'unknown'
    const summary = match ? match[2] : ev.detail
    const findings = parseReviewFindings(ev.findings)
    const byLens = new Map<string, { count: number; ruleIds: string[] }>()
    for (const finding of findings) {
      if (!finding.lens) continue
      const group = byLens.get(finding.lens) ?? { count: 0, ruleIds: [] }
      group.count += 1
      if (finding.ruleId && !group.ruleIds.includes(finding.ruleId)) {
        group.ruleIds.push(finding.ruleId)
      }
      byLens.set(finding.lens, group)
    }
    const lensBreakdown = [...byLens.entries()].map(([lens, group]) => ({
      lens,
      count: group.count,
      ruleIds: group.ruleIds,
    }))
    const meta = extractReviewVerdictMeta(ev as unknown as Record<string, unknown>)
    return {
      verdict,
      summary,
      agent: ev.agent,
      timestamp: ev.timestamp,
      severity: ev.severity,
      ...(findings.length > 0 ? { findings } : {}),
      ...(lensBreakdown.length > 0 ? { lensBreakdown } : {}),
      ...meta,
    }
  })
}

/** Counsel receipt cap in the Audit section (documented, enforced here). */
export const COCKPIT_COUNSEL_RECENT_LIMIT = 5

/**
 * Decision convention written by counsel receipt callers
 * (`issueCounselReceipt` input `decision: 'counsel-tier:<tier>'`,
 * counsel-tiers.ts:305; persisted via `PolicyGate.recordJevReceipt`, which
 * hardcodes `kind: 'policy-decision'` — so the prefix is the ONLY reliable
 * counsel marker on the persisted record).
 */
const COUNSEL_DECISION_PREFIX = 'counsel-tier:'

export function isCounselDecisionReceipt(entry: { readonly decision: string }): boolean {
  return entry.decision.startsWith(COUNSEL_DECISION_PREFIX)
}

/** `counsel-tier:1` → `tier 1`; missing/`null` tier (ask-first) → `ask-first`. */
export function counselTierLabel(decision: string): string {
  const suffix = decision.slice(COUNSEL_DECISION_PREFIX.length).trim()
  return suffix === '' || suffix === 'null' ? 'ask-first' : `tier ${suffix}`
}

/**
 * Filter loaded policy decisions to counsel receipts. Input is the reader's
 * loaded window (oldest-first, capped by the approvals reader); output is
 * newest-first, capped at `limit`, with the pre-cap filtered total.
 */
export function projectCounselReceipts(
  decisions: readonly PolicyDecisionEntry[],
  limit: number = COCKPIT_COUNSEL_RECENT_LIMIT,
): {
  readonly entries: readonly CockpitCounselReceiptEntry[]
  readonly total: number
} {
  const cap = Math.max(
    0,
    Math.min(50, Math.trunc(Number.isFinite(limit) ? limit : COCKPIT_COUNSEL_RECENT_LIMIT)),
  )
  const filtered = decisions.filter(isCounselDecisionReceipt)
  const entries = [...filtered]
    .slice(-cap)
    .reverse()
    .map((d) => ({
      decision: d.decision,
      tierLabel: counselTierLabel(d.decision),
      policyVersion: d.policyVersion,
      sessionID: d.sessionID,
      verdict: d.verdict,
      hashValid: d.hashValid,
      ts: d.ts,
    }))
  return { entries, total: filtered.length }
}

/**
 * Exact counsel-lifecycle board patterns from the server
 * `counselBoardRecords` (teamwork-orchestration.ts): swarm channel only,
 * tag-checked (`note`/`consensus`/`alert`), summary prefix-matched.
 * Anything else is not claimed as teamwork — no fabricated taxonomy.
 */
export function isTeamworkCounselBoardMessage(message: CockpitBoardMessage): boolean {
  if (message.channel !== 'swarm') return false
  const body = message.body.trim()
  if (message.tag === 'note') {
    return (
      body.startsWith('[note] CounselorInvited') ||
      body.startsWith('[note] VoteCast') ||
      body.startsWith('[note] counsel event')
    )
  }
  if (message.tag === 'consensus') {
    return body.startsWith('[consensus] QuorumReached')
  }
  if (message.tag === 'alert') {
    return body.startsWith('[alert] Escalated')
  }
  return false
}

export function summarizeTeamworkBoardMessages(
  messages: readonly CockpitBoardMessage[],
): CockpitTeamworkSummary {
  const byTag: Partial<Record<'note' | 'consensus' | 'alert', number>> = {}
  let count = 0
  for (const message of messages) {
    if (!isTeamworkCounselBoardMessage(message)) continue
    const tag = message.tag as 'note' | 'consensus' | 'alert'
    byTag[tag] = (byTag[tag] ?? 0) + 1
    count += 1
  }
  return { boardMessageCount: count, byTag }
}

/** Build the snapshot audit projection (read-only; see CockpitAuditProjection). */
export function buildCockpitAuditProjection(input: {
  readonly workspaceDir: string
  readonly now?: number
  readonly events: readonly CockpitLogEntry[]
  /** Board messages for the teamwork summary; absent = row omitted (unknown). */
  readonly boardMessages?: readonly CockpitBoardMessage[]
}): CockpitAuditProjection {
  const now = Number.isFinite(input.now) ? (input.now as number) : Date.now()
  const approvals = readApprovalCheckpoints(input.workspaceDir, { now })
  const decisions = readPolicyDecisions(input.workspaceDir)
  const counsel = projectCounselReceipts(decisions.decisions)
  return {
    approvals,
    approvalsSummary: {
      pendingCount: approvals.pendingCount,
      ...(approvals.nextExpiry !== undefined ? { nextExpiry: approvals.nextExpiry } : {}),
      corrupt: approvals.state === 'corrupt' || approvals.corruptEntries > 0,
      state: approvals.state,
      totalCheckpoints: approvals.totalCheckpoints,
      overflowCount: approvals.overflowCount,
      corruptEntries: approvals.corruptEntries,
    },
    decisions,
    decisionsRecent: [...decisions.decisions].slice(-COCKPIT_AUDIT_RECENT_LIMIT).reverse(),
    verdictsRecent: buildReviewVerdictEntries(input.events, COCKPIT_AUDIT_RECENT_LIMIT),
    designEvidence: { state: 'empty', recordedRuns: 0 },
    counselRecent: counsel.entries,
    counselTotal: counsel.total,
    ...(input.boardMessages !== undefined
      ? { teamwork: summarizeTeamworkBoardMessages(input.boardMessages) }
      : {}),
  }
}

function loadPersistedCockpitEvents(workspaceDir: string): CockpitLogEntry[] {
  try {
    const root = resolveSharedTelemetryRoot(workspaceDir)
    const filePath = join(root, '.pantheon', 'telemetry', 'cockpit-events.ndjson')
    if (!existsSync(filePath)) return []
    const lines = readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean)
    const out: CockpitLogEntry[] = []
    for (const line of lines.slice(-80)) {
      try {
        const parsed = JSON.parse(line) as Partial<CockpitLogEntry>
        if (typeof parsed.kind === 'string' && typeof parsed.detail === 'string') {
          const attentionCategory =
            typeof parsed.attentionCategory === 'string' &&
            VALID_ATTENTION_CATEGORIES.has(parsed.attentionCategory)
              ? parsed.attentionCategory
              : undefined
          out.push({
            kind: parsed.kind,
            timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : Date.now(),
            agent: typeof parsed.agent === 'string' ? parsed.agent : 'pantheon',
            detail: parsed.detail,
            severity:
              parsed.severity === 'ok' || parsed.severity === 'warn' || parsed.severity === 'error'
                ? parsed.severity
                : 'info',
            ...(typeof parsed.seq === 'number' && Number.isFinite(parsed.seq)
              ? { seq: parsed.seq }
              : {}),
            ...(typeof parsed.threadId === 'string' && parsed.threadId
              ? { threadId: parsed.threadId }
              : {}),
            ...(typeof parsed.stepKey === 'string' && parsed.stepKey
              ? { stepKey: parsed.stepKey }
              : {}),
            ...(attentionCategory !== undefined ? { attentionCategory } : {}),
            // Findings survive only when the persisted record carries them
            // (today's writer flattens verdict+summary, so usually absent).
            ...(() => {
              const findings = parseReviewFindings((parsed as Record<string, unknown>).findings)
              return findings.length > 0 ? { findings } : {}
            })(),
            ...extractReviewVerdictMeta(parsed as Record<string, unknown>),
          })
        }
      } catch {
        /* ignore malformed event line */
      }
    }
    return out
  } catch {
    return []
  }
}

// --- Waterfall spans (replica of server cockpit-events.ts readWaterfallSpans) ---
// Drift-pinned by tests/tui-waterfall.test.mjs against the server contract:
// spans live in `.pantheon/telemetry/waterfall.jsonl` (writer caps the file
// at 500 lines), validation requires kind 'span', a 32-hex non-zero
// traceId, a 16-hex non-zero spanId, a string name and a string
// traceparent; the last `limit` non-empty lines are scanned, malformed or
// invalid lines are skipped and counted (the server silently drops them —
// the TUI counts them so corruption stays visible).

const WATERFALL_TRACE_ID_RE = /^[0-9a-f]{32}$/
const WATERFALL_SPAN_ID_RE = /^[0-9a-f]{16}$/
const WATERFALL_ZERO_TRACE_ID = '0'.repeat(32)
const WATERFALL_ZERO_SPAN_ID = '0'.repeat(16)
// Verbatim redaction posture of otel-exporter.ts sanitizeSpanAttributes.
const SPAN_DENIED_KEY_RE =
  /^(prompt|objective|content|text|message|messages|summary|detail|notes?|body|input|output|code|secret|password|passwd|credential|token|api[_-]?key|apikey|authorization|auth|cookie|file[_-]?content|source|seed|context|extra[_-]?context)$/i
const SPAN_SECRET_VALUE_RE =
  /(sk-[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9]{8,}|github_pat_[a-z0-9_]{8,}|AKIA[0-9A-Z]{12,}|xox[baprs]-[a-z0-9-]{8,}|bearer\s+[a-z0-9._-]{8,}|(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i
const SPAN_MAX_ATTRIBUTE_VALUE_CHARS = 128
const SPAN_REDACTED = '[REDACTED]'

function isWaterfallTraceId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    WATERFALL_TRACE_ID_RE.test(value) &&
    value !== WATERFALL_ZERO_TRACE_ID
  )
}

function isWaterfallSpanId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    WATERFALL_SPAN_ID_RE.test(value) &&
    value !== WATERFALL_ZERO_SPAN_ID
  )
}

/** Verbatim replica of the server `sanitizeSpanAttributes` redaction. */
function sanitizeWaterfallAttributes(
  input: Readonly<Record<string, unknown>>,
): Record<string, CockpitWaterfallSpanAttributeValue> {
  const out: Record<string, CockpitWaterfallSpanAttributeValue> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!key || SPAN_DENIED_KEY_RE.test(key)) continue
    if (typeof value === 'string') {
      out[key] = SPAN_SECRET_VALUE_RE.test(value)
        ? SPAN_REDACTED
        : value.length > SPAN_MAX_ATTRIBUTE_VALUE_CHARS
          ? value.slice(0, SPAN_MAX_ATTRIBUTE_VALUE_CHARS)
          : value
    } else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
    else if (typeof value === 'boolean') out[key] = value
  }
  return out
}

export const WATERFALL_MAX_SPANS = 100

/**
 * Read the waterfall projection for a workspace: the last `limit`
 * (default {@link WATERFALL_MAX_SPANS}) non-empty lines of
 * `.pantheon/telemetry/waterfall.jsonl`, validated and redacted like the
 * server reader, corrupt lines skipped and counted. Never throws.
 */
export function loadWaterfallProjection(
  workspaceDir: string,
  limit: number = WATERFALL_MAX_SPANS,
): CockpitWaterfallProjection {
  const empty: CockpitWaterfallProjection = {
    state: 'empty',
    spans: [],
    corruptLines: 0,
    scannedLines: 0,
  }
  if (!workspaceDir) return empty
  try {
    const root = resolveSharedTelemetryRoot(workspaceDir)
    const filePath = join(root, '.pantheon', 'telemetry', 'waterfall.jsonl')
    if (!existsSync(filePath)) return empty
    const lines = readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
    if (lines.length === 0) return empty
    const windowLines = lines.slice(
      -Math.max(1, Math.min(WATERFALL_MAX_SPANS, Math.trunc(limit) || WATERFALL_MAX_SPANS)),
    )
    const spans: CockpitWaterfallSpan[] = []
    let corruptLines = 0
    for (const line of windowLines) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>
        if (
          parsed.kind !== 'span' ||
          !isWaterfallTraceId(parsed.traceId) ||
          !isWaterfallSpanId(parsed.spanId) ||
          typeof parsed.name !== 'string' ||
          typeof parsed.traceparent !== 'string'
        ) {
          corruptLines += 1
          continue
        }
        const attributes = isRecordValue(parsed.attributes)
          ? sanitizeWaterfallAttributes(parsed.attributes)
          : {}
        const genAiName = attributes['gen_ai.operation.name']
        spans.push({
          name: parsed.name,
          operationName: typeof genAiName === 'string' && genAiName ? genAiName : parsed.name,
          traceId: parsed.traceId,
          spanId: parsed.spanId,
          ...(isWaterfallSpanId(parsed.parentSpanId) ? { parentSpanId: parsed.parentSpanId } : {}),
          timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : 0,
          durationMs:
            typeof parsed.durationMs === 'number' && Number.isFinite(parsed.durationMs)
              ? parsed.durationMs
              : 0,
          status: parsed.status === 'error' ? 'error' : 'ok',
          attributes,
        })
      } catch {
        corruptLines += 1
      }
    }
    return {
      state: spans.length > 0 ? 'ok' : 'corrupt',
      spans,
      corruptLines,
      scannedLines: windowLines.length,
    }
  } catch {
    return { state: 'corrupt', spans: [], corruptLines: 1, scannedLines: 0 }
  }
}

/** Spans only, mirroring the server `readWaterfallSpans` convenience shape. */
export function readWaterfallSpans(
  workspaceDir: string,
  limit: number = WATERFALL_MAX_SPANS,
): CockpitWaterfallSpan[] {
  return [...loadWaterfallProjection(workspaceDir, limit).spans]
}

function buildOutcomeThreads(
  messages: readonly CockpitBoardMessage[],
  isPt: boolean,
): {
  readonly totalMessages: number
  readonly headSeq: number
  readonly groups: readonly CockpitThreadGroup[]
} {
  if (messages.length === 0) {
    return { totalMessages: 0, headSeq: 0, groups: [] }
  }

  const ordered = [...messages].sort((a, b) => a.seq - b.seq)
  const headSeq = ordered[ordered.length - 1]?.seq ?? 0

  const threadGoalMap = new Map<string, string>()
  const seqWorkstreamMap = new Map<number, string>()
  const defaultGoal = isPt ? 'Geral' : 'General'

  for (const m of ordered) {
    if (m.goal?.trim()) {
      threadGoalMap.set(m.threadId, m.goal.trim())
    }
    const inheritedWs = m.replyToSeq !== undefined ? seqWorkstreamMap.get(m.replyToSeq) : undefined
    const ws = m.workstream?.trim() || inheritedWs || m.stepKey?.trim() || 'default'
    seqWorkstreamMap.set(m.seq, ws)
  }

  const goalBuckets = new Map<
    string,
    Map<
      string,
      {
        channel: string
        goal: string
        messages: CockpitBoardMessage[]
        workstreams: Map<string, CockpitBoardMessage[]>
      }
    >
  >()

  for (const m of ordered) {
    const fallbackGoal = m.channel === 'council' ? (isPt ? 'Conselho' : 'Council') : defaultGoal
    const goal = threadGoalMap.get(m.threadId) ?? fallbackGoal
    const wsName = seqWorkstreamMap.get(m.seq) ?? 'default'

    let threadsMap = goalBuckets.get(goal)
    if (!threadsMap) {
      threadsMap = new Map()
      goalBuckets.set(goal, threadsMap)
    }

    let threadBucket = threadsMap.get(m.threadId)
    if (!threadBucket) {
      threadBucket = {
        channel: m.channel,
        goal,
        messages: [],
        workstreams: new Map(),
      }
      threadsMap.set(m.threadId, threadBucket)
    }
    threadBucket.messages.push(m)

    let wsList = threadBucket.workstreams.get(wsName)
    if (!wsList) {
      wsList = []
      threadBucket.workstreams.set(wsName, wsList)
    }
    wsList.push(m)
  }

  const groups: CockpitThreadGroup[] = []
  for (const [goal, threadsMap] of goalBuckets.entries()) {
    const threads: CockpitThreadEntry[] = []
    for (const [threadId, tBucket] of threadsMap.entries()) {
      const workstreams: CockpitWorkstreamEntry[] = []
      for (const [wsName, wsMsgs] of tBucket.workstreams.entries()) {
        const latestWsMsg = wsMsgs[wsMsgs.length - 1]
        let latestStepKey: string | undefined
        let latestEphemeral: CockpitEphemeralMeta | undefined
        for (const wm of wsMsgs) {
          if (wm.stepKey) latestStepKey = wm.stepKey
          if (wm.ephemeral) latestEphemeral = wm.ephemeral
        }
        workstreams.push({
          workstream: wsName,
          latestSeq: latestWsMsg?.seq ?? 0,
          statusTag: latestWsMsg?.tag ?? 'active',
          messages: wsMsgs,
          ...(latestStepKey !== undefined ? { stepKey: latestStepKey } : {}),
          ...(latestEphemeral !== undefined ? { ephemeral: latestEphemeral } : {}),
        })
      }
      workstreams.sort((a, b) => b.latestSeq - a.latestSeq)
      const latestThreadMsg = tBucket.messages[tBucket.messages.length - 1]
      threads.push({
        threadId,
        channel: tBucket.channel,
        goal: tBucket.goal,
        latestSeq: latestThreadMsg?.seq ?? 0,
        statusTag: latestThreadMsg?.tag ?? 'active',
        workstreams,
        messages: tBucket.messages,
      })
    }
    threads.sort((a, b) => b.latestSeq - a.latestSeq)
    const topThread = threads[0]
    groups.push({
      goal,
      latestSeq: topThread?.latestSeq ?? 0,
      statusTag: topThread?.statusTag ?? 'active',
      threads,
    })
  }

  groups.sort((a, b) => b.latestSeq - a.latestSeq)
  return {
    totalMessages: ordered.length,
    headSeq,
    groups,
  }
}

function isBoardMessageResolved(
  msg: CockpitBoardMessage,
  ordered: readonly CockpitBoardMessage[],
): boolean {
  const isResolutionTag = (tag?: BoardMessageTag) => tag === 'consensus' || tag === 'done'
  return ordered.some((other) => {
    if (other.seq <= msg.seq) return false
    if (other.replyToSeq === msg.seq && isResolutionTag(other.tag)) return true
    if (
      (msg.tag === 'deadlock' || msg.tag === 'question') &&
      other.threadId === msg.threadId &&
      other.tag === 'consensus'
    ) {
      return true
    }
    if (
      msg.tag === 'blocker' &&
      other.threadId === msg.threadId &&
      (other.tag === 'done' || other.tag === 'consensus') &&
      (!msg.stepKey || other.stepKey === msg.stepKey)
    ) {
      return true
    }
    return false
  })
}

function inferEventAttentionCategory(ev: CockpitLogEntry): AttentionCategory | undefined {
  if (ev.attentionCategory && VALID_ATTENTION_CATEGORIES.has(ev.attentionCategory)) {
    return ev.attentionCategory
  }
  if (ev.kind === 'review:verdict') {
    return ev.severity === 'ok' ? undefined : 'review'
  }
  if (ev.kind === 'swarm:stall:detected') {
    return isQuotaText(ev.detail) ? 'quota' : 'stuck'
  }
  if (ev.kind === 'themis:reflex:escalated') {
    return 'failure'
  }
  if (ev.kind === 'step:rollback') {
    return ev.severity === 'warn' || ev.severity === 'error' ? 'failure' : undefined
  }
  if (ev.kind === 'reproduction:gate') {
    return ev.severity === 'warn' || ev.severity === 'error' ? 'review' : undefined
  }
  if (ev.kind === 'ephemeral:worker') {
    return ev.severity === 'error' ? 'failure' : undefined
  }
  if (isQuotaText(`${ev.kind} ${ev.detail}`) && ev.severity !== 'ok') {
    return 'quota'
  }
  if (ev.kind === 'board:message') {
    const trimmed = ev.detail.trim().toLowerCase()
    if (trimmed.startsWith('[deadlock]') || trimmed.startsWith('[question]')) return 'decision'
    if (trimmed.startsWith('[blocker]')) return 'failure'
    if (trimmed.startsWith('[alert]')) return 'stuck'
    return ev.severity === 'error' ? 'failure' : undefined
  }
  if (ev.severity === 'error') {
    return 'failure'
  }
  return undefined
}

function buildRankedAttentionQueue(params: {
  readonly messages: readonly CockpitBoardMessage[]
  readonly events: readonly CockpitLogEntry[]
  readonly steps: readonly CockpitStepEntry[]
  readonly children: readonly CockpitChildEntry[]
  readonly isPt: boolean
}): readonly CockpitAttentionItem[] {
  const { messages, events, steps, children, isPt } = params
  const items: CockpitAttentionItem[] = []
  const seenKeys = new Set<string>()

  const pushItem = (
    category: AttentionCategory,
    title: string,
    detail: string,
    agent: string,
    timestamp: number,
    refs: { seq?: number; stepKey?: string; threadId?: string },
  ) => {
    const dedupKey =
      refs.seq !== undefined
        ? `seq:${refs.seq}:${category}`
        : refs.stepKey !== undefined
          ? `step:${refs.stepKey}:${category}:${detail}`
          : `ev:${category}:${agent}:${timestamp}:${detail}`
    if (seenKeys.has(dedupKey)) return
    seenKeys.add(dedupKey)
    items.push({
      rank: ATTENTION_RANK[category],
      category,
      title,
      detail,
      agent,
      timestamp,
      ...(refs.seq !== undefined ? { seq: refs.seq } : {}),
      ...(refs.stepKey !== undefined ? { stepKey: refs.stepKey } : {}),
      ...(refs.threadId !== undefined ? { threadId: refs.threadId } : {}),
    })
  }

  const resolvedSeqs = new Set<number>()
  const orderedMsgs = [...messages].sort((a, b) => a.seq - b.seq)
  for (const m of orderedMsgs) {
    if (isBoardMessageResolved(m, orderedMsgs)) {
      resolvedSeqs.add(m.seq)
      continue
    }
    if (m.tag === 'deadlock') {
      pushItem(
        'decision',
        isPt ? 'Impasse no conselho' : 'Council deadlock',
        m.body,
        m.from,
        m.timestamp,
        {
          seq: m.seq,
          threadId: m.threadId,
          ...(m.stepKey !== undefined ? { stepKey: m.stepKey } : {}),
        },
      )
    } else if (m.tag === 'question') {
      pushItem(
        'decision',
        isPt ? 'Decisão pendente' : 'Decision needed',
        m.body,
        m.from,
        m.timestamp,
        {
          seq: m.seq,
          threadId: m.threadId,
          ...(m.stepKey !== undefined ? { stepKey: m.stepKey } : {}),
        },
      )
    } else if (m.tag === 'blocker') {
      pushItem(
        'failure',
        isPt ? 'Bloqueio reportado' : 'Blocker reported',
        m.body,
        m.from,
        m.timestamp,
        {
          seq: m.seq,
          threadId: m.threadId,
          ...(m.stepKey !== undefined ? { stepKey: m.stepKey } : {}),
        },
      )
    } else if (m.tag === 'alert') {
      const cat: AttentionCategory = isQuotaText(m.body) ? 'quota' : 'stuck'
      pushItem(
        cat,
        cat === 'quota'
          ? isPt
            ? 'Alerta de cota'
            : 'Quota warning'
          : isPt
            ? 'Alerta do watchdog'
            : 'Watchdog alert',
        m.body,
        m.from,
        m.timestamp,
        {
          seq: m.seq,
          threadId: m.threadId,
          ...(m.stepKey !== undefined ? { stepKey: m.stepKey } : {}),
        },
      )
    } else if (m.ephemeral?.status === 'failed') {
      pushItem(
        'failure',
        isPt ? 'Worker efêmero falhou' : 'Ephemeral worker failed',
        `${m.ephemeral.role}: ${m.body}`,
        m.from,
        m.timestamp,
        {
          seq: m.seq,
          threadId: m.threadId,
          ...(m.stepKey !== undefined ? { stepKey: m.stepKey } : {}),
        },
      )
    }
  }

  for (const ev of events) {
    if (ev.seq !== undefined && resolvedSeqs.has(ev.seq)) continue
    const category = inferEventAttentionCategory(ev)
    if (!category) continue
    pushItem(category, ev.kind, ev.detail, ev.agent, ev.timestamp, {
      ...(ev.seq !== undefined ? { seq: ev.seq } : {}),
      ...(ev.stepKey !== undefined ? { stepKey: ev.stepKey } : {}),
      ...(ev.threadId !== undefined ? { threadId: ev.threadId } : {}),
    })
  }

  for (const st of steps) {
    if (st.state === 'blocked' || st.state === 'rolled_back') {
      const hasStepFailure = items.some((i) => i.category === 'failure' && i.stepKey === st.stepKey)
      if (!hasStepFailure) {
        const parsedTs = Date.parse(st.updatedAt)
        pushItem(
          'failure',
          isPt ? `Passo ${st.state}` : `Step ${st.state}`,
          st.objective || st.stepKey,
          st.agent,
          Number.isFinite(parsedTs) ? parsedTs : 0,
          { stepKey: st.stepKey },
        )
      }
    }
  }

  for (const ch of children) {
    if (ch.attention === 'permission' || ch.attention === 'question') {
      const what = ch.description ?? ch.kind
      pushItem(
        'decision',
        ch.attention === 'permission'
          ? isPt
            ? 'Subagente aguarda permissão'
            : 'Subagent awaits permission'
          : isPt
            ? 'Subagente fez uma pergunta'
            : 'Subagent asked a question',
        `${what} (${ch.id})`,
        ch.agent,
        ch.updatedAt,
        {},
      )
      continue
    }
    if (ch.attention === 'error' && ch.status === 'running') {
      pushItem(
        'failure',
        isPt ? 'Subagente com erro' : 'Subagent hit an error',
        `${ch.description ?? ch.kind} (${ch.id})`,
        ch.agent,
        ch.updatedAt,
        {},
      )
      continue
    }
    if (ch.status === 'failed' || ch.status === 'interrupted') {
      pushItem(
        'failure',
        isPt ? `Subagente ${ch.status}` : `Subagent ${ch.status}`,
        `${ch.kind} (${ch.id})`,
        ch.agent,
        ch.updatedAt,
        {},
      )
    }
  }

  return items
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank
      if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp
      return (b.seq ?? 0) - (a.seq ?? 0)
    })
    .slice(0, 20)
}

function normalizeAgentHandle(raw: string): string {
  return raw.trim().replace(/^@+/, '')
}

function extractBodyMentions(body: string): string[] {
  const found: string[] = []
  const seen = new Set<string>()
  const re = /(?:^|[\s(])@([A-Za-z0-9][A-Za-z0-9_-]*)/g
  for (const match of body.matchAll(re)) {
    const handle = match[1]
    if (handle && !seen.has(handle)) {
      seen.add(handle)
      found.push(handle)
    }
  }
  return found
}

/**
 * Extract directed `@mention` interaction edges (`from -> target`, `seq`, `tag`,
 * `replyToSeq`, `timestamp`) from Agora Board messages, optionally capped at
 * `maxSeqCap` for `#seq` causal replay.
 */
export function buildBoardInteractionGraph(
  messages: readonly CockpitBoardMessage[],
  maxSeqCap?: number,
): BoardInteractionGraph {
  const sorted = [...messages]
    .filter((m) => maxSeqCap === undefined || m.seq <= maxSeqCap)
    .sort((a, b) => a.seq - b.seq)

  const edges: BoardInteractionEdge[] = []
  const nodes: string[] = []
  const seenNodes = new Set<string>()
  const edgeCountByPair: Record<string, number> = {}

  const addNode = (name: string) => {
    if (!name || seenNodes.has(name)) return
    seenNodes.add(name)
    nodes.push(name)
  }

  for (const msg of sorted) {
    const from = normalizeAgentHandle(msg.from) || 'unknown'
    addNode(from)

    const rawTargets =
      msg.mentions.length > 0
        ? msg.mentions.map(normalizeAgentHandle)
        : extractBodyMentions(msg.body)
    const dedupTargets: string[] = []
    const seenTargets = new Set<string>()
    for (const target of rawTargets) {
      if (!target || seenTargets.has(target)) continue
      seenTargets.add(target)
      dedupTargets.push(target)
    }

    const preview = msg.body.trim().replace(/\s+/g, ' ').slice(0, 72)
    for (const target of dedupTargets) {
      addNode(target)
      const pairKey = `${from}->${target}`
      edgeCountByPair[pairKey] = (edgeCountByPair[pairKey] ?? 0) + 1
      edges.push({
        from,
        target,
        seq: msg.seq,
        tag: msg.tag,
        replyToSeq: msg.replyToSeq,
        timestamp: msg.timestamp,
        channel: msg.channel,
        threadId: msg.threadId,
        bodyPreview: preview || undefined,
      })
    }
  }

  const maxSeq = sorted.length > 0 ? (sorted[sorted.length - 1]?.seq ?? 0) : 0
  return {
    edges,
    nodes,
    maxSeq,
    edgeCountByPair,
  }
}

function sanitizeMermaidParticipant(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '') || 'specialist'
}

export function probeWorkspaceSurfaces(opts: {
  readonly workspaceDir: string
  readonly hasLiveActivity: boolean
  readonly events: readonly CockpitLogEntry[]
  readonly stepsDone: number
  readonly stepsTotal: number
  readonly stepsCorrupt: boolean
  readonly artifactCounts: Readonly<Record<'all' | 'plan' | 'report' | 'adr', number>>
  readonly isPt?: boolean
}): ReadonlyArray<{ readonly label: string; readonly status: string }> {
  const isPt = Boolean(opts.isPt)
  const dir = opts.workspaceDir.trim()
  const dirExists = dir !== '' && existsSync(dir)

  const localizeState = (state: 'active' | 'ready' | 'idle' | 'missing'): string => {
    if (!isPt) return state
    if (state === 'active') return 'ativo'
    if (state === 'ready') return 'pronto'
    if (state === 'idle') return 'ocioso'
    return 'ausente'
  }

  let toolsStatus: string
  let memoryWorktreeStatus: string
  let guardrailsStatus: string

  if (!dirExists) {
    toolsStatus = localizeState('missing')
    memoryWorktreeStatus = localizeState('missing')
    guardrailsStatus = localizeState('missing')
  } else {
    const hasToolsConfig = [
      'pantheon.json',
      '.opencode/pantheon.json',
      'opencode.json',
      '.opencode/opencode.json',
    ].some((rel) => existsSync(join(dir, rel)))
    const hasPantheonDir = existsSync(join(dir, '.pantheon'))
    toolsStatus = localizeState(
      hasToolsConfig || hasPantheonDir ? (opts.hasLiveActivity ? 'active' : 'ready') : 'idle',
    )

    const sharedRoot = resolveSharedTelemetryRoot(dir)
    const hasMemoryDb =
      existsSync(join(dir, '.pantheon', 'memory', 'memory.db')) ||
      (sharedRoot !== '' && existsSync(join(sharedRoot, '.pantheon', 'memory', 'memory.db')))
    const hasMemoryDir = existsSync(join(dir, '.pantheon', 'memory'))
    const hasGit = existsSync(join(dir, '.git'))
    memoryWorktreeStatus = localizeState(
      hasMemoryDb && hasGit ? 'active' : hasMemoryDb || hasMemoryDir || hasGit ? 'ready' : 'idle',
    )

    const hasLspMarker = [
      'tsconfig.json',
      'package.json',
      'pyproject.toml',
      'Cargo.toml',
      'go.mod',
    ].some((rel) => existsSync(join(dir, rel)))
    const hasGuardrailConfig =
      [
        'biome.json',
        'biome.jsonc',
        'ruff.toml',
        '.eslintrc.json',
        '.eslintrc.js',
        '.eslintrc.cjs',
        'pantheon.json',
      ].some((rel) => existsSync(join(dir, rel))) ||
      existsSync(join(dir, '.pantheon', 'ledger', 'step-ledger.json'))
    const hasLspOrGuardrailEvent = opts.events.some(
      (ev) => ev.kind.includes('lsp') || ev.kind.includes('guardrail') || ev.kind.includes('edit'),
    )
    guardrailsStatus = localizeState(
      hasLspOrGuardrailEvent || (hasLspMarker && hasGuardrailConfig)
        ? 'active'
        : hasLspMarker || hasGuardrailConfig
          ? 'ready'
          : 'idle',
    )
  }

  return [
    { label: isPt ? 'Ferramentas Pantheon' : 'Pantheon Tools', status: toolsStatus },
    {
      label: isPt ? 'Memória & Branches Isoladas' : 'Memory & Isolated Branches',
      status: memoryWorktreeStatus,
    },
    {
      label: isPt ? 'Etapas & Checkpoints' : 'Task Steps & Checkpoints',
      status: opts.stepsCorrupt
        ? isPt
          ? 'ilegível — registro corrompido'
          : 'unreadable — ledger corrupt'
        : isPt
          ? `${opts.stepsDone}/${opts.stepsTotal} concluídas`
          : `${opts.stepsDone}/${opts.stepsTotal} done`,
    },
    {
      label: isPt ? 'Erros de Código & Proteções' : 'Code Checks & Guardrails',
      status: guardrailsStatus,
    },
    {
      label: isPt ? 'Docs & Planos (Mermaid)' : 'Docs & Plans (Mermaid)',
      status: isPt
        ? `${opts.artifactCounts.plan} plano · ${opts.artifactCounts.report} rel. · ${opts.artifactCounts.adr} ADR`
        : `${opts.artifactCounts.plan} plan · ${opts.artifactCounts.report} report · ${opts.artifactCounts.adr} ADR`,
    },
  ]
}

export function buildCockpitSnapshot(input: CockpitInput): CockpitSnapshot {
  const isPt = Boolean(input.isPt)
  const ctxTokens = Math.max(0, input.contextTokens ?? 0)
  // The window comes from host/model metadata (`limit.context`); when unknown
  // the gauge stays unknown instead of inventing a fixed window constant.
  const rawWindow = input.contextWindow
  const ctxWindow =
    typeof rawWindow === 'number' && Number.isFinite(rawWindow) && rawWindow > 0 ? rawWindow : 0
  const ctxPct = ctxWindow > 0 ? Math.min(100, Math.round((ctxTokens / ctxWindow) * 100)) : 0
  const filled = ctxWindow > 0 ? Math.min(20, Math.round((ctxPct / 100) * 20)) : 0
  const gauge = ctxWindow > 0 ? `[${'█'.repeat(filled)}${'░'.repeat(20 - filled)}] ${ctxPct}%` : ''

  const artifacts = input.workspaceDir ? scanPantheonArtifacts(input.workspaceDir) : []
  // Additive P0 observability projections (read-only; corrupt stays corrupt).
  const deepwork = input.workspaceDir
    ? listDeepworkPlans(input.workspaceDir)
    : emptyDeepworkPlansLoad()
  const waterfall = input.workspaceDir
    ? loadWaterfallProjection(input.workspaceDir)
    : { state: 'empty' as const, spans: [], corruptLines: 0, scannedLines: 0 }
  const stepLedger = input.workspaceDir
    ? loadStepEntries(input.workspaceDir)
    : { entries: [], corrupt: false }
  const steps = stepLedger.entries
  const stepsDone = steps.filter((s) => s.state === 'done').length

  const runningCount = input.children.filter((c) => c.status === 'running').length
  const completedCount = input.children.filter((c) => c.status === 'completed').length
  const failedCount = input.children.filter(
    (c) => c.status === 'failed' || c.status === 'interrupted',
  ).length
  const childCost = input.children.reduce((acc, c) => acc + c.cost, 0)

  const now = Number.isFinite(input.now) ? (input.now as number) : Date.now()
  // A running child is still going: its bar and duration run up to `now`.
  const endOf = (c: CockpitChildEntry) =>
    c.status === 'running' ? Math.max(c.updatedAt, now) : c.updatedAt
  const minMs = input.children.reduce((m, c) => Math.min(m, c.startedAt), Infinity)
  const maxMs = input.children.reduce((m, c) => Math.max(m, endOf(c)), 0)
  const safeMin = Number.isFinite(minMs) ? minMs : 0
  const safeMax = maxMs > safeMin ? maxMs : safeMin + 1000
  const windowed = safeMax - safeMin > SWARM_TIMELINE_WINDOW_MS
  const winMin = windowed ? safeMax - SWARM_TIMELINE_WINDOW_MS : safeMin

  const swarmRows = input.children.map((c) => ({
    ...c,
    durationSec: Math.max(0, Math.round((endOf(c) - c.startedAt) / 100) / 10),
    ganttBar: formatGanttBar(
      Math.max(c.startedAt, winMin),
      Math.max(Math.max(c.startedAt, winMin) + 1, endOf(c)),
      winMin,
      safeMax,
    ),
    activityLine: c.status === 'running' ? formatSwarmActivity(c.activity) : '',
  }))
  const waitingCount = input.children.filter(
    (c) => c.status === 'running' && (c.attention === 'permission' || c.attention === 'question'),
  ).length
  const artifactCounts = { all: artifacts.length, plan: 0, report: 0, adr: 0 }
  for (const a of artifacts) artifactCounts[a.kind] += 1
  const recentArtifacts: CockpitRecentArtifact[] = artifacts.slice(0, 3).map((a) => ({
    id: a.id,
    kind: a.kind,
    title: a.title,
    relPath: a.relPath,
    age: formatArtifactAge(a.modifiedMs, now, isPt),
    ...(a.tasksTotal && a.tasksTotal > 0
      ? { tasksDone: a.tasksDone ?? 0, tasksTotal: a.tasksTotal }
      : {}),
  }))

  const persistedEvents = input.workspaceDir ? loadPersistedCockpitEvents(input.workspaceDir) : []
  const mergedEvents = [...(input.events ?? []), ...persistedEvents]
  const dedup = new Map<string, CockpitLogEntry>()
  for (const ev of mergedEvents) {
    dedup.set(`${ev.kind}:${ev.timestamp}:${ev.agent}:${ev.seq ?? ''}:${ev.detail}`, ev)
  }
  const events = Array.from(dedup.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 40)

  const persistedBoard = input.workspaceDir ? loadPersistedBoardMessages(input.workspaceDir) : []
  const boardDedup = new Map<number, CockpitBoardMessage>()
  for (const m of [...persistedBoard, ...(input.boardMessages ?? [])]) {
    boardDedup.set(m.seq, m)
  }
  const boardMessages = Array.from(boardDedup.values()).sort((a, b) => a.seq - b.seq)
  const threads = buildOutcomeThreads(boardMessages, isPt)
  const interactions = buildBoardInteractionGraph(boardMessages)
  const attention = buildRankedAttentionQueue({
    messages: boardMessages,
    events,
    steps,
    children: input.children,
    isPt,
  })

  const allowed = stepsDone + events.filter((e) => e.severity === 'ok').length + completedCount
  const approved = steps.filter((s) => Boolean(s.receiptId)).length
  const waiting =
    steps.filter((s) => s.state === 'in_progress' || s.state === 'pending').length + runningCount
  const blocked =
    steps.filter((s) => s.state === 'blocked' || s.state === 'rolled_back').length +
    events.filter((e) => e.severity === 'error').length +
    failedCount

  const velocityBlocks =
    input.children.length > 0
      ? input.children
          .slice(0, 14)
          .map((c) =>
            c.tokens > 20_000 ? '█' : c.tokens > 10_000 ? '▆' : c.tokens > 3_000 ? '▄' : '▂',
          )
          .join('')
      : ''

  return {
    sessionTitle: input.sessionTitle?.trim() || (isPt ? 'Sessão ativa' : 'Active Session'),
    modelName: input.modelName?.trim() || 'auto',
    overview: {
      contextTokens: ctxTokens,
      contextWindow: ctxWindow,
      contextPercent: ctxPct,
      contextGauge: gauge,
      sessionCost: input.sessionCost ?? childCost,
      cacheRate: input.cacheRate ?? 0,
      subagentCount: input.children.length,
      runningCount,
      velocityBars: velocityBlocks,
      workMap: renderWorkMapLines({
        subagents: input.children.length,
        artifacts: artifacts.length,
        stepsDone,
        stepsTotal: steps.length,
        isPt,
      }),
      surfaces: probeWorkspaceSurfaces({
        workspaceDir: input.workspaceDir,
        hasLiveActivity: events.length > 0 || input.children.length > 0 || boardMessages.length > 0,
        events,
        stepsDone,
        stepsTotal: steps.length,
        stepsCorrupt: stepLedger.corrupt,
        artifactCounts,
        isPt,
      }),
      artifactCounts,
      recentArtifacts,
    },
    swarm: {
      activeCount: runningCount,
      completedCount,
      failedCount,
      waitingCount,
      totalCost: childCost,
      timelineAxis: formatTimelineAxis(
        (safeMax - winMin) / 1000,
        24,
        windowed ? '-30m' : '0s',
        windowed ? 'now' : undefined,
      ),
      rows: swarmRows,
    },
    threads,
    interactions,
    attention,
    deepwork,
    audit: buildCockpitAuditProjection({
      workspaceDir: input.workspaceDir,
      now,
      events,
      boardMessages,
    }),
    flightdeck: {
      allowed,
      approved,
      waiting,
      blocked,
      gateGlyphs: formatGateMatrixGlyphs(allowed, approved, waiting, blocked),
      gateSummary: isPt
        ? `${allowed} permitidos · ${approved} recibos · ${waiting} ativos · ${blocked} bloqueados`
        : `${allowed} allowed · ${approved} receipts · ${waiting} active · ${blocked} blocked`,
      steps,
      stepsCorrupt: stepLedger.corrupt,
      logs: events,
      waterfall,
    },
  }
}

export interface CockpitReplayExport {
  readonly filename: string
  readonly relPath: string
  readonly markdown: string
}

/**
 * Render a deterministic Markdown + Mermaid Flightdeck replay trace ready for
 * archival under `.pantheon/reports/` and inspection via `/pantheon-artifacts`.
 */
export function formatCockpitReplayArtifact(
  snapshot: CockpitSnapshot,
  now: Date = new Date(),
): CockpitReplayExport {
  const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const filename = `cockpit-replay-${stamp}.md`
  const relPath = `.pantheon/reports/${filename}`
  const seqLines: string[] = [
    '```mermaid',
    'sequenceDiagram',
    '  participant You',
    '  participant Zeus',
  ]
  const seenAgents = new Set<string>(['You', 'Zeus'])
  const ensureParticipant = (raw: string): string => {
    const clean = sanitizeMermaidParticipant(raw)
    if (!seenAgents.has(clean)) {
      seenAgents.add(clean)
      seqLines.push(`  participant ${clean}`)
    }
    return clean
  }

  const interactionEdges = snapshot.interactions?.edges ?? []
  for (const edge of interactionEdges.slice(0, 24)) {
    const cleanFrom = ensureParticipant(edge.from)
    const cleanTarget = ensureParticipant(edge.target)
    const tagPart = edge.tag ? ` [${edge.tag}]` : ''
    const replyPart = edge.replyToSeq !== undefined ? ` (re:#${edge.replyToSeq})` : ''
    seqLines.push(`  ${cleanFrom}->>${cleanTarget}: #${edge.seq}${tagPart}${replyPart}`)
  }

  for (const row of snapshot.swarm.rows.slice(0, 12)) {
    const cleanAgent = ensureParticipant(row.agent)
    seqLines.push(
      `  Zeus->>${cleanAgent}: ${row.kind} ($${row.cost.toFixed(3)}, ${row.durationSec}s)`,
    )
    seqLines.push(`  ${cleanAgent}-->>Zeus: ${row.status}`)
  }
  if (interactionEdges.length === 0 && snapshot.swarm.rows.length === 0) {
    seqLines.push('  You->>Zeus: active session telemetry snapshot')
    seqLines.push('  Zeus-->>You: Flightdeck gate check')
  }
  seqLines.push('```')

  const ganttRows =
    snapshot.swarm.rows.length > 0
      ? snapshot.swarm.rows
          .map(
            (r) =>
              `| \`@${r.agent}\` | ${r.status} | \`${r.ganttBar}\` | ${r.durationSec}s | $${r.cost.toFixed(4)} |`,
          )
          .join('\n')
      : '| _none_ | — | `░░░░░░░░░░░░` | 0s | $0.0000 |'

  const stepLines = snapshot.flightdeck.stepsCorrupt
    ? '- **⚠ `step-ledger.json` is unreadable (corrupt)** — step state is unknown, not empty. Inspect `.pantheon/ledger/` (`*.corrupt.<ts>` quarantine or a manual repair).'
    : snapshot.flightdeck.steps.length > 0
      ? snapshot.flightdeck.steps
          .map((s) => `- **${s.stepKey}** (\`${s.state}\`, \`@${s.agent}\`) — ${s.objective}`)
          .join('\n')
      : '- No step-ledger entries recorded.'

  const eventLines =
    snapshot.flightdeck.logs.length > 0
      ? snapshot.flightdeck.logs
          .map((e) => `- \`[${e.kind}]\` **@${e.agent}**: ${e.detail}`)
          .join('\n')
      : '- No semantic bus events recorded.'

  const attentionLines =
    snapshot.attention.length > 0
      ? snapshot.attention
          .map((a) => {
            const refs = [
              a.seq !== undefined ? `#${a.seq}` : undefined,
              a.stepKey ? `\`${a.stepKey}\`` : undefined,
            ]
              .filter(Boolean)
              .join(' · ')
            return `- **[${a.category.toUpperCase()}]**${refs ? ` (${refs})` : ''} **@${a.agent}**: ${a.detail}`
          })
          .join('\n')
      : '- No pending attention items.'

  const threadLines =
    snapshot.threads.groups.length > 0
      ? snapshot.threads.groups
          .flatMap((g) => [
            `- **${g.goal}** (#${g.latestSeq}, \`${g.statusTag}\`)`,
            ...g.threads.map(
              (t) =>
                `  - \`${t.channel}/${t.threadId}\` (#${t.latestSeq}, \`${t.statusTag}\`, ${t.workstreams.length} workstreams)`,
            ),
          ])
          .join('\n')
      : '- No board threads recorded.'

  const interactionLines =
    interactionEdges.length > 0
      ? interactionEdges
          .map((edge) => {
            const tagPart = edge.tag ? ` \`[${edge.tag}]\`` : ''
            const replyPart = edge.replyToSeq !== undefined ? ` (re: #${edge.replyToSeq})` : ''
            const preview = edge.bodyPreview ? ` — ${edge.bodyPreview}` : ''
            return `- #${edge.seq} **@${edge.from} → @${edge.target}**${tagPart}${replyPart}${preview}`
          })
          .join('\n')
      : '- No @mention interaction edges recorded.'

  const markdown = [
    `# Pantheon Cockpit Flightdeck Replay`,
    '',
    `- **Session:** ${snapshot.sessionTitle}`,
    `- **Model:** ${snapshot.modelName}`,
    `- **Captured At:** ${now.toISOString()}`,
    `- **Spend / Context:** $${snapshot.overview.sessionCost.toFixed(4)} · ${snapshot.overview.contextTokens} tokens (${
      snapshot.overview.contextWindow > 0 ? `${snapshot.overview.contextPercent}%` : 'limit unknown'
    })`,
    `- **Gate Matrix:** ${snapshot.flightdeck.gateSummary}`,
    '',
    '## Execution Replay Diagram',
    '',
    ...seqLines,
    '',
    '## @mention Interaction Graph (#seq Causal Replay)',
    '',
    interactionLines,
    '',
    '## Ranked Attention Queue',
    '',
    attentionLines,
    '',
    '## Outcome Threads',
    '',
    threadLines,
    '',
    '## Swarm Concurrency Timeline',
    '',
    '| Agent | Status | Gantt Window | Duration | Cost |',
    '|---|---|---|---|---|',
    ganttRows,
    '',
    '## Step-Ledger Checkpoints',
    '',
    stepLines,
    '',
    '## Semantic Event Stream',
    '',
    eventLines,
    '',
  ].join('\n')

  return { filename, relPath, markdown }
}

/** Confined export helper writing a Cockpit replay trace under `<workspaceDir>/.pantheon/reports/`. */
export function writeCockpitReplayArtifact(
  workspaceDir: string,
  snapshot: CockpitSnapshot,
  now: Date = new Date(),
): string {
  const reportsDir = join(workspaceDir, '.pantheon', 'reports')
  mkdirSync(reportsDir, { recursive: true })
  const canonicalReports = realpathSync(reportsDir)
  const artifact = formatCockpitReplayArtifact(snapshot, now)
  const target = resolve(canonicalReports, artifact.filename)
  const prefix = canonicalReports.endsWith(sep) ? canonicalReports : `${canonicalReports}${sep}`
  if (!target.startsWith(prefix)) {
    throw new Error('Cockpit replay target escaped .pantheon/reports')
  }
  writeFileSync(target, artifact.markdown, 'utf8')
  return artifact.relPath
}

export type TidyDagNodeStatus = 'root' | 'running' | 'done' | 'blocked' | 'idle'
export type TidyDagNodeKind = 'agent' | 'worker' | 'step'

export interface TidyDagInputEvent {
  kind?: string
  type?: string
  agent?: string
  parentAgent?: string
  baseAgent?: string
  role?: string
  stepKey?: string
  status?: string
  detail?: string
  timestamp?: number
}

export interface TidyDagInputMessage {
  seq: number
  from: string
  mentions?: string[]
  replyToSeq?: number
  tag?: string
}

export interface TidyDagInputJob {
  agent: string
  status?: string
  title?: string
  updatedAt?: number
}

export interface TidyDagNode {
  id: string
  label: string
  parentId: string | null
  depth: number
  status: TidyDagNodeStatus
  nodeKind?: TidyDagNodeKind
  taskPreview?: string
  x: number
  y: number
  width: number
  height: number
  children?: TidyDagNode[]
}

export interface TidyDagEdge {
  fromId: string
  toId: string
  x1: number
  y1: number
  x2: number
  y2: number
  status: TidyDagNodeStatus
}

export interface TidyDagLayout {
  nodes: TidyDagNode[]
  edges: TidyDagEdge[]
  width: number
  height: number
}

const TIDY_DAG_IGNORED_AGENTS = new Set(['user', 'pantheon', 'ledger', 'all', 'unknown'])
const STALE_DAG_RUNNING_MS = 5 * 60 * 1000
const PROBE_SLUG_RE = /^(?:win-val-|probe-|diag-|smoke-)/i
const CANONICAL_AGENTS = new Set([
  'zeus',
  'athena',
  'brontes',
  'apollo',
  'themis',
  'hephaestus',
  'iris',
  'prometheus',
])
const CANONICAL_ROLE_SUMMARIES: Readonly<Record<string, string>> = {
  zeus: 'Orchestration & synthesis',
  athena: 'Architecture & planning',
  brontes: 'Implementation & refactoring',
  apollo: 'Investigation & diagnostics',
  themis: 'Verification & quality gate',
  hephaestus: 'Build, tooling & infra',
  iris: 'Memory bank & ADRs',
  prometheus: 'Prompt & skill design',
}

function isProbeSlug(raw: string | undefined): boolean {
  return Boolean(raw && PROBE_SLUG_RE.test(raw.trim()))
}

function normalizeDagAgentId(raw: string | undefined): string | null {
  if (!raw) return null
  const cleaned = raw.trim().replace(/^@+/, '')
  if (!cleaned || TIDY_DAG_IGNORED_AGENTS.has(cleaned.toLowerCase())) return null
  return canonicalAgentName(cleaned)
}

function clipPreview(raw: string | undefined, max = 80): string | undefined {
  const clean = raw?.replace(/\s+/g, ' ').trim()
  if (!clean) return undefined
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function statusFromString(raw: string | undefined): TidyDagNodeStatus | undefined {
  if (!raw) return undefined
  const s = raw.trim().toLowerCase()
  if (s === 'running' || s === 'active' || s === 'working' || s === 'in_progress') return 'running'
  if (s === 'done' || s === 'completed' || s === 'approve' || s === 'approved') return 'done'
  if (s === 'blocked' || s === 'failed' || s === 'error' || s === 'block' || s === 'stuck')
    return 'blocked'
  return undefined
}

function mergeDagStatus(
  prev: TidyDagNodeStatus | undefined,
  next: TidyDagNodeStatus | undefined,
): TidyDagNodeStatus {
  if (!next) return prev ?? 'idle'
  if (prev === 'root') return 'root'
  if (next === 'blocked' || prev === 'blocked') return 'blocked'
  if (next === 'running' || prev === 'running') return 'running'
  if (next === 'done' || prev === 'done') return 'done'
  return next
}

/**
 * Computes a non-overlapping multi-level tidy tree layout rooted at `zeus`.
 * Uses bottom-up subtree width measurement (Reingold-Tilford style) with cycle protection.
 */
export function computeTidyDagLayout(input: {
  events?: readonly TidyDagInputEvent[]
  messages?: readonly TidyDagInputMessage[]
  activeJobs?: readonly TidyDagInputJob[]
  steps?: ReadonlyArray<{
    readonly agent?: string
    readonly stepKey?: string
    readonly objective?: string
    readonly state?: string
  }>
  now?: number
  nodeWidth?: number
  nodeHeight?: number
  siblingSpacing?: number
  levelSpacing?: number
}): TidyDagLayout {
  const nodeWidth = input.nodeWidth ?? 132
  const nodeHeight = input.nodeHeight ?? 44
  const siblingSpacing = input.siblingSpacing ?? 16
  const levelSpacing = input.levelSpacing ?? 48
  const padX = 16
  const padY = 12
  const now = Number.isFinite(input.now) ? (input.now as number) : Date.now()

  const parentOf = new Map<string, string>()
  const statusOf = new Map<string, TidyDagNodeStatus>([['zeus', 'root']])
  const kindOf = new Map<string, TidyDagNodeKind>([['zeus', 'agent']])
  const previewOf = new Map<string, string>()
  const hasActiveJobRunning = new Set<string>()
  const hasDoneRecord = new Set<string>()
  const latestRunningEvTs = new Map<string, number>()

  const setKind = (id: string, kind: TidyDagNodeKind) => {
    const existing = kindOf.get(id)
    if (!existing || existing === 'step' || (existing === 'worker' && kind === 'agent')) {
      kindOf.set(id, kind)
    }
  }

  const setPreview = (id: string, raw: string | undefined, overwrite = false) => {
    const clipped = clipPreview(raw)
    if (!clipped) return
    if (overwrite || !previewOf.has(id)) previewOf.set(id, clipped)
  }

  const wouldCreateCycle = (childId: string, candidateParentId: string): boolean => {
    let cur: string | undefined = candidateParentId
    const visited = new Set<string>([childId])
    while (cur) {
      if (visited.has(cur)) return true
      visited.add(cur)
      cur = parentOf.get(cur)
    }
    return false
  }

  const linkNode = (
    parentRaw: string | undefined,
    childRaw: string | undefined,
    status?: TidyDagNodeStatus,
    nodeKind?: TidyDagNodeKind,
  ) => {
    const child = normalizeDagAgentId(childRaw)
    if (!child || isProbeSlug(child)) return
    if (status) statusOf.set(child, mergeDagStatus(statusOf.get(child), status))
    setKind(child, nodeKind ?? 'agent')
    if (child === 'zeus') return

    const parentCandidate = normalizeDagAgentId(parentRaw)
    const parent = parentCandidate && !isProbeSlug(parentCandidate) ? parentCandidate : 'zeus'
    if (parent === child) return

    const existing = parentOf.get(child)
    if (!existing || (existing === 'zeus' && parent !== 'zeus')) {
      if (!wouldCreateCycle(child, parent)) {
        parentOf.set(child, parent)
      } else if (!existing) {
        parentOf.set(child, 'zeus')
      }
    }
    if (!statusOf.has(child)) statusOf.set(child, 'idle')
  }

  for (const ev of input.events ?? []) {
    const kind = (ev.kind ?? ev.type ?? '').trim()
    const st =
      statusFromString(ev.status) ??
      (kind === 'subagent:start' ? 'running' : kind === 'subagent:stop' ? 'done' : undefined)
    const evTs =
      typeof ev.timestamp === 'number' && Number.isFinite(ev.timestamp) ? ev.timestamp : undefined

    let targetNode: string | undefined
    if (kind === 'ephemeral:worker') {
      const roleId = normalizeDagAgentId(ev.role)
      const agentId = normalizeDagAgentId(ev.agent)
      const stepId = normalizeDagAgentId(ev.stepKey)
      const parent = ev.baseAgent || ev.parentAgent || 'zeus'
      if (roleId && !isProbeSlug(roleId)) {
        targetNode = roleId
        const inferredKind: TidyDagNodeKind = CANONICAL_AGENTS.has(roleId.toLowerCase())
          ? 'agent'
          : 'worker'
        linkNode(parent, roleId, st, inferredKind)
      } else if (agentId && !isProbeSlug(agentId)) {
        targetNode = agentId
        linkNode(parent, agentId, st, 'agent')
      } else if (stepId && !isProbeSlug(stepId)) {
        targetNode = stepId
        linkNode(parent, stepId, st, 'step')
      }
    } else if (ev.parentAgent && ev.agent) {
      if (!isProbeSlug(ev.agent)) {
        targetNode = normalizeDagAgentId(ev.agent) ?? undefined
        linkNode(ev.parentAgent, ev.agent, st, 'agent')
      }
    } else if (ev.agent) {
      if (!isProbeSlug(ev.agent)) {
        targetNode = normalizeDagAgentId(ev.agent) ?? undefined
        linkNode('zeus', ev.agent, st, 'agent')
      }
    }

    if (targetNode) {
      if (st === 'done') hasDoneRecord.add(targetNode)
      if (st === 'running' && evTs !== undefined) {
        const prevTs = latestRunningEvTs.get(targetNode) ?? 0
        if (evTs > prevTs) latestRunningEvTs.set(targetNode, evTs)
      }
      setPreview(targetNode, ev.detail || ev.stepKey)
    }
  }

  const seqSender = new Map<number, string>()
  for (const m of input.messages ?? []) {
    const sender = normalizeDagAgentId(m.from)
    if (sender && !isProbeSlug(sender)) seqSender.set(m.seq, sender)
  }

  for (const m of input.messages ?? []) {
    const from = normalizeDagAgentId(m.from)
    const tagStatus = statusFromString(m.tag)
    if (from && !isProbeSlug(from)) {
      if (m.replyToSeq !== undefined) {
        const origSender = seqSender.get(m.replyToSeq)
        if (origSender && origSender !== from) {
          linkNode(origSender, from, tagStatus)
        } else {
          linkNode('zeus', from, tagStatus)
        }
      } else {
        linkNode('zeus', from, tagStatus)
      }
    }
    for (const target of m.mentions ?? []) {
      const targetId = normalizeDagAgentId(target)
      if (!targetId || isProbeSlug(targetId)) continue
      linkNode(from && !isProbeSlug(from) ? from : 'zeus', targetId, tagStatus)
    }
  }

  for (const st of input.steps ?? []) {
    const agentId = normalizeDagAgentId(st.agent)
    if (agentId && !isProbeSlug(agentId)) {
      setPreview(agentId, st.objective || st.stepKey)
    }
  }

  for (const job of input.activeJobs ?? []) {
    const jobAgent = normalizeDagAgentId(job.agent)
    if (!jobAgent || isProbeSlug(jobAgent)) continue
    const jobStatus = statusFromString(job.status)
    const jobFresh =
      job.updatedAt === undefined ||
      !Number.isFinite(job.updatedAt) ||
      now - job.updatedAt <= STALE_DAG_RUNNING_MS
    if (jobStatus === 'running' && jobFresh) {
      hasActiveJobRunning.add(jobAgent)
    } else if (jobStatus === 'done') {
      hasDoneRecord.add(jobAgent)
    }
    linkNode('zeus', jobAgent, jobStatus === 'running' && !jobFresh ? 'idle' : jobStatus)
    setPreview(jobAgent, job.title, jobStatus === 'running')
  }

  // Resolve stale historical `'running'` statuses so Topology `ACTIVE` matches real work.
  for (const [id, st] of statusOf.entries()) {
    if (st !== 'running') continue
    if (hasActiveJobRunning.has(id)) continue
    if (input.activeJobs !== undefined) {
      statusOf.set(id, hasDoneRecord.has(id) ? 'done' : 'idle')
    } else if (hasDoneRecord.has(id)) {
      statusOf.set(id, 'done')
    } else {
      const lastTs = latestRunningEvTs.get(id)
      if (lastTs !== undefined && now - lastTs > STALE_DAG_RUNNING_MS) {
        statusOf.set(id, 'idle')
      }
    }
  }

  // Ensure every referenced parent is attached to the root tree.
  for (const p of [...parentOf.values()]) {
    if (p !== 'zeus' && !parentOf.has(p)) {
      if (!wouldCreateCycle(p, 'zeus')) {
        parentOf.set(p, 'zeus')
      }
      if (!statusOf.has(p)) statusOf.set(p, 'idle')
    }
  }

  const childrenMap = new Map<string, string[]>()
  for (const [child, parent] of parentOf.entries()) {
    const list = childrenMap.get(parent)
    if (list) list.push(child)
    else childrenMap.set(parent, [child])
  }

  interface Measured {
    id: string
    children: Measured[]
    subtreeWidth: number
    childrenWidth: number
  }

  const measureVisited = new Set<string>()
  const measure = (id: string): Measured => {
    measureVisited.add(id)
    const rawChildren = childrenMap.get(id) ?? []
    const measuredChildren: Measured[] = []
    for (const childId of rawChildren) {
      if (!measureVisited.has(childId)) {
        measuredChildren.push(measure(childId))
      }
    }
    const childrenWidth =
      measuredChildren.reduce((sum, c) => sum + c.subtreeWidth, 0) +
      Math.max(0, measuredChildren.length - 1) * siblingSpacing
    return {
      id,
      children: measuredChildren,
      subtreeWidth: Math.max(nodeWidth, childrenWidth),
      childrenWidth,
    }
  }

  const rootMeasured = measure('zeus')
  const nodes: TidyDagNode[] = []
  const nodeById = new Map<string, TidyDagNode>()
  let maxDepth = 0

  const assign = (m: Measured, leftX: number, depth: number, parentId: string | null) => {
    if (depth > maxDepth) maxDepth = depth
    const y = padY + depth * (nodeHeight + levelSpacing)
    let x = leftX + (m.subtreeWidth - nodeWidth) / 2

    if (m.children.length > 0) {
      let cursorX = leftX + (m.subtreeWidth - m.childrenWidth) / 2
      for (const child of m.children) {
        assign(child, cursorX, depth + 1, m.id)
        cursorX += child.subtreeWidth + siblingSpacing
      }
      const firstChildId = m.children[0]?.id
      const lastChildId = m.children[m.children.length - 1]?.id
      const firstChild = firstChildId ? nodeById.get(firstChildId) : undefined
      const lastChild = lastChildId ? nodeById.get(lastChildId) : undefined
      if (firstChild && lastChild) {
        const midCenter = (firstChild.x + nodeWidth / 2 + (lastChild.x + nodeWidth / 2)) / 2
        x = midCenter - nodeWidth / 2
      }
    }

    const taskPreview = previewOf.get(m.id) ?? CANONICAL_ROLE_SUMMARIES[m.id.toLowerCase()]
    const node: TidyDagNode = {
      id: m.id,
      label: m.id === 'zeus' ? 'zeus (root)' : m.id,
      parentId,
      depth,
      status: statusOf.get(m.id) ?? 'idle',
      nodeKind: kindOf.get(m.id) ?? 'agent',
      ...(taskPreview ? { taskPreview } : {}),
      x,
      y,
      width: nodeWidth,
      height: nodeHeight,
    }
    nodes.push(node)
    nodeById.set(m.id, node)
  }

  assign(rootMeasured, padX, 0, null)

  const edges: TidyDagEdge[] = []
  for (const node of nodes) {
    if (!node.parentId) continue
    const parent = nodeById.get(node.parentId)
    if (!parent) continue
    edges.push({
      fromId: parent.id,
      toId: node.id,
      x1: parent.x + nodeWidth / 2,
      y1: parent.y + nodeHeight,
      x2: node.x + nodeWidth / 2,
      y2: node.y,
      status: node.status,
    })
  }

  const width = Math.max(320, Math.ceil(rootMeasured.subtreeWidth + padX * 2))
  const height = Math.max(
    160,
    Math.ceil((maxDepth + 1) * nodeHeight + maxDepth * levelSpacing + padY * 2),
  )

  return { nodes, edges, width, height }
}

export interface RadialHubLayoutOptions {
  width?: number
  height?: number
  innerRadius?: number
  ringStep?: number
  nodeWidth?: number
  nodeHeight?: number
}

interface RadialTreeNode {
  id: string
  label: string
  parentId: string | null
  depth: number
  status: TidyDagNodeStatus
  nodeKind?: TidyDagNodeKind
  taskPreview?: string
  children: RadialTreeNode[]
  leafCount: number
}

function toRadialTree(input: TidyDagNode | TidyDagLayout): RadialTreeNode {
  if ('nodes' in input) {
    const map = new Map<string, RadialTreeNode>()
    for (const n of input.nodes) {
      map.set(n.id, {
        id: n.id,
        label: n.label,
        parentId: n.parentId,
        depth: n.depth,
        status: n.status,
        ...(n.nodeKind ? { nodeKind: n.nodeKind } : {}),
        ...(n.taskPreview ? { taskPreview: n.taskPreview } : {}),
        children: [],
        leafCount: 1,
      })
    }
    let root: RadialTreeNode | undefined
    for (const n of input.nodes) {
      const node = map.get(n.id)
      if (!node) continue
      if (n.parentId && map.has(n.parentId)) {
        map.get(n.parentId)?.children.push(node)
      } else if (n.id === 'zeus' || !root) {
        root = node
      }
    }
    const resolvedRoot: RadialTreeNode = root ?? {
      id: 'zeus',
      label: 'zeus (root)',
      parentId: null,
      depth: 0,
      status: 'root',
      children: [],
      leafCount: 1,
    }
    const computeLeaves = (node: RadialTreeNode, depth: number): number => {
      node.depth = depth
      if (node.children.length === 0) {
        node.leafCount = 1
        return 1
      }
      let sum = 0
      for (const c of node.children) sum += computeLeaves(c, depth + 1)
      node.leafCount = Math.max(1, sum)
      return node.leafCount
    }
    computeLeaves(resolvedRoot, 0)
    return resolvedRoot
  }

  const cloneNode = (n: TidyDagNode, depth: number): RadialTreeNode => {
    const children = (n.children ?? []).map((c) => cloneNode(c, depth + 1))
    const leafCount = children.length === 0 ? 1 : children.reduce((sum, c) => sum + c.leafCount, 0)
    return {
      id: n.id,
      label: n.label,
      parentId: n.parentId,
      depth,
      status: n.status,
      ...(n.nodeKind ? { nodeKind: n.nodeKind } : {}),
      ...(n.taskPreview ? { taskPreview: n.taskPreview } : {}),
      children,
      leafCount: Math.max(1, leafCount),
    }
  }
  return cloneNode(input, 0)
}

/**
 * Computes a coordinator-centered radial hub layout where `zeus` sits at the center
 * and Level-1+ subtrees fan out in proportional angular sectors without overlapping.
 */
export function computeRadialHubLayout(
  rootOrLayout: TidyDagNode | TidyDagLayout,
  options?: RadialHubLayoutOptions,
): TidyDagLayout {
  const nodeWidth = options?.nodeWidth ?? 132
  const nodeHeight = options?.nodeHeight ?? 44
  const innerRadius = options?.innerRadius ?? 170
  const ringStep = options?.ringStep ?? 145
  const padX = 24
  const padY = 24

  const tree = toRadialTree(rootOrLayout)
  const totalLeaves = Math.max(1, tree.leafCount)
  const minCircumference = totalLeaves * (nodeWidth + 24)
  const minRadiusForRing = minCircumference / (2 * Math.PI)

  const placed: Array<{ node: TidyDagNode; angle: number; radius: number }> = []
  const nodeById = new Map<string, TidyDagNode>()

  const placeNode = (
    item: RadialTreeNode,
    startAngle: number,
    endAngle: number,
    cx: number,
    cy: number,
  ) => {
    const midAngle = (startAngle + endAngle) / 2
    const radius =
      item.depth === 0
        ? 0
        : Math.max(
            innerRadius + (item.depth - 1) * ringStep,
            minRadiusForRing * (item.depth * 0.65),
          )
    const x = cx + Math.cos(midAngle) * radius - nodeWidth / 2
    const y = cy + Math.sin(midAngle) * radius - nodeHeight / 2

    const dagNode: TidyDagNode = {
      id: item.id,
      label: item.label,
      parentId: item.parentId,
      depth: item.depth,
      status: item.status,
      ...(item.nodeKind ? { nodeKind: item.nodeKind } : {}),
      ...(item.taskPreview ? { taskPreview: item.taskPreview } : {}),
      x,
      y,
      width: nodeWidth,
      height: nodeHeight,
    }
    placed.push({ node: dagNode, angle: midAngle, radius })
    nodeById.set(dagNode.id, dagNode)

    if (item.children.length === 0) return
    const span = endAngle - startAngle
    let cursor = startAngle
    for (const child of item.children) {
      const childSpan = span * (child.leafCount / item.leafCount)
      placeNode(child, cursor, cursor + childSpan, cx, cy)
      cursor += childSpan
    }
  }

  placeNode(tree, -Math.PI / 2, (3 * Math.PI) / 2, 0, 0)

  // Deterministic overlap resolution: push outer/later nodes radially outward if bounding boxes touch.
  const margin = 12
  for (let pass = 0; pass < 4; pass++) {
    let moved = false
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i]
        const b = placed[j]
        if (!a || !b) continue
        const overlapX =
          a.node.x < b.node.x + b.node.width + margin && a.node.x + a.node.width + margin > b.node.x
        const overlapY =
          a.node.y < b.node.y + b.node.height + margin &&
          a.node.y + a.node.height + margin > b.node.y
        if (overlapX && overlapY) {
          const target = b.node.depth >= a.node.depth ? b : a
          target.radius += nodeHeight + margin
          target.node.x = Math.cos(target.angle) * target.radius - nodeWidth / 2
          target.node.y = Math.sin(target.angle) * target.radius - nodeHeight / 2
          moved = true
        }
      }
    }
    if (!moved) break
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const { node } of placed) {
    if (node.x < minX) minX = node.x
    if (node.y < minY) minY = node.y
    if (node.x + node.width > maxX) maxX = node.x + node.width
    if (node.y + node.height > maxY) maxY = node.y + node.height
  }

  const contentW = Math.max(nodeWidth, maxX - minX)
  const contentH = Math.max(nodeHeight, maxY - minY)
  const width = Math.max(options?.width ?? 760, Math.ceil(contentW + padX * 2))
  const height = Math.max(options?.height ?? 520, Math.ceil(contentH + padY * 2))
  const shiftX = (width - contentW) / 2 - minX
  const shiftY = (height - contentH) / 2 - minY

  const nodes: TidyDagNode[] = placed.map(({ node }) => {
    node.x = Math.round(node.x + shiftX)
    node.y = Math.round(node.y + shiftY)
    return node
  })

  const edges: TidyDagEdge[] = []
  for (const node of nodes) {
    if (!node.parentId) continue
    const parent = nodeById.get(node.parentId)
    if (!parent) continue
    edges.push({
      fromId: parent.id,
      toId: node.id,
      x1: parent.x + nodeWidth / 2,
      y1: parent.y + nodeHeight / 2,
      x2: node.x + nodeWidth / 2,
      y2: node.y + nodeHeight / 2,
      status: node.status,
    })
  }

  return { nodes, edges, width, height }
}
