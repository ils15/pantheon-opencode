/**
 * Autonomous Sub-Session Step Runner (`step-runner.ts`).
 *
 * Executes an atomic Step-Ledger task inside an isolated OpenCode 2.x sub-session
 * via `ctx.session.create` (or reuses a caller-owned session), supports bounded
 * multi-turn execution, schema-validated finish payloads, and deterministic
 * context forking (`session.fork` with bounded `create+prompt` fallback).
 */

import { existsSync, readFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { locateBrowser } from './browser-discovery.ts'
import { getSharedBus } from './bus.ts'
import { appendWaterfallSpan } from './cockpit-events.ts'
import { acquireFileLease, releaseFileLease } from './file-leases.ts'
import { anchorCheckpointTree, captureGitCheckpoint } from './git-checkpoint.ts'
import { type NormalizedHostModel, validateRequiredModelRoute } from './host-model-catalog.ts'
import { interruptOrAbortSession } from './host-native-actions.ts'
import {
  createChildTraceContext,
  createSpanRecord,
  exportSpansFailOpen,
  OtelHttpExporter,
  type OtelSpanExporterLike,
  type OtelSpanRecord,
  parseTraceparent,
  type TraceContext,
} from './otel-exporter.ts'
import {
  reserveRequiredRouteSession,
  waitForPendingModelSwitches,
} from './required-route-reservation.ts'
import { assistantTexts, finalReport, readSessionTranscript } from './session-transcript.ts'
import {
  readStepLedger,
  type StepState,
  type StepTaskType,
  updateStepLedger,
} from './step-ledger.ts'
import { resolveSharedPantheonRoot } from './tool-context.ts'

export interface SessionModelRef {
  readonly providerID: string
  readonly id: string
  readonly variant?: string
}

/** Structural subset of OpenCode 2.x `ctx.session` (`SessionDomain`) aligned with `@opencode/client`. */
export interface SubSessionDomainLike {
  create?: (input?: {
    title?: string
    agent?: string
    parentID?: string
    model?: SessionModelRef
  }) => Promise<{
    id?: string
  }>
  get?: (input: { readonly sessionID: string }) => Promise<unknown>
  fork?: (input: { sessionID: string; title?: string; agent?: string }) => Promise<{
    id?: string
  }>
  /** Rebinds a session to another directory. `create` ignores `location` for child sessions. */
  move?: (input: { readonly sessionID: string; readonly directory: string }) => Promise<unknown>
  prompt?: (input: {
    sessionID: string
    text: string
    agents?: ReadonlyArray<{ readonly name: string }>
    resume?: boolean
  }) => Promise<unknown>
  wait?: (input: { readonly sessionID: string }) => Promise<unknown>
  /** OpenCode 2.6+ native stop path; preferred over `abort` when present. */
  interrupt?: (input: { readonly sessionID: string }) => Promise<unknown> | unknown
  /** Legacy stop path; kept as fallback when `interrupt` is absent or fails. */
  abort?: (input: { readonly sessionID: string }) => Promise<unknown>
  /** SDK client transcript; absent on the plugin context, which has `context`. */
  messages?: (input: { readonly sessionID: string }) => Promise<unknown>
  context?: (input: { readonly sessionID: string }) => Promise<unknown>
  remove?: (input: { readonly sessionID: string }) => Promise<unknown>
}

export interface StepFinishPayload {
  readonly status: 'complete' | 'partial' | 'failed'
  readonly summary: string
  readonly filesChanged?: readonly string[]
  readonly receiptId?: string
}

const CANCELLED_ERROR = 'The user cancelled this step. Do not start it again unless they ask.'

export const DEFAULT_WALL_CLOCK_MS = 300_000
/** An implementer's result is its diff; a researcher's result is the report itself. */
const MAX_REPORT_CHARS = 1_500
const MAX_REPORT_ONLY_CHARS = 8_000

export type StepHaltReason = 'wall_clock_exceeded' | 'max_cost_exceeded' | 'cancelled'

export interface AtomicStepRunInput {
  readonly sessionDomain: SubSessionDomainLike
  readonly cwd: string
  readonly ledgerRoot?: string
  readonly stepKey: string
  readonly objective: string
  readonly agent: string
  readonly model?: SessionModelRef
  /** A route that must be applied and observed before the first prompt. */
  readonly requiredModelRoute?: boolean
  readonly hostModelCatalog?: readonly NormalizedHostModel[]
  readonly taskType?: StepTaskType
  readonly parentSessionID?: string
  /** Directory a new sub-session must work in; the run aborts if the host refuses it. */
  readonly sessionDirectory?: string
  readonly extraContext?: string
  /** The worker changes nothing: its final message is the result, so no test run can prove it. */
  readonly reportOnly?: boolean
  readonly cleanupSession?: boolean
  readonly reuseSessionID?: string
  readonly maxTurns?: number
  readonly requireFinishPayload?: boolean
  readonly wallClockMs?: number
  readonly maxCostUsd?: number
  readonly ownedFiles?: readonly string[]
  readonly forbiddenFiles?: readonly string[]
  /** Called with the sub-session before its first prompt. */
  readonly onSession?: (sessionID: string) => void
  readonly getSessionCostUsd?: (
    sessionID: string,
  ) => Promise<number | undefined> | number | undefined
  /** Parent W3C trace context (object or `traceparent` string) propagated to this step's span. */
  readonly parentTraceContext?: TraceContext | string
  /** Opt-in OTLP exporter seam; defaults to env-configured exporter (off when no endpoint). */
  readonly otelExporter?: OtelSpanExporterLike
}

export interface AtomicStepRunResult {
  readonly ok: boolean
  readonly stepKey: string
  readonly sessionID?: string
  readonly stepState?: StepState
  readonly receiptId?: string
  readonly reusedSession?: boolean
  readonly turnsUsed?: number
  readonly finishPayload?: StepFinishPayload
  /** What the worker answered at the end, when no parent session receives it from the host. */
  readonly report?: string
  readonly haltedReason?: StepHaltReason
  readonly elapsedMs?: number
  readonly costUsd?: number
  /** Provider-reported `tokens.input` for the dispatch; absent when the host reported none. */
  readonly tokensIn?: number
  /** Provider-reported `tokens.output` for the dispatch; absent when the host reported none. */
  readonly tokensOut?: number
  readonly requestedRoute?: SessionModelRef
  readonly resolvedRoute?: SessionModelRef
  readonly observedRoute?: SessionModelRef
  readonly error?: string
  /** This step's span trace context (parent for nested child steps). */
  readonly traceContext?: TraceContext
}

export interface ForkStepContextInput {
  readonly sourceSessionID: string
  readonly title?: string
  readonly agent?: string
  readonly fallbackSummary?: string
  readonly parentTraceContext?: TraceContext | string
}

export interface ForkStepContextResult {
  readonly ok: boolean
  readonly sessionID?: string
  readonly forked: boolean
  readonly mode: 'native_fork' | 'fallback_seed'
  readonly error?: string
  readonly traceContext?: TraceContext
}

const VALID_FINISH_STATUS = new Set(['complete', 'partial', 'failed'])

/** Validate a structured step finish contract payload. */
export function validateStepFinishPayload(
  raw: unknown,
): { ok: true; value: StepFinishPayload } | { ok: false; errors: string[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['finish payload must be a plain object'] }
  }
  const rec = raw as Record<string, unknown>
  const errors: string[] = []

  if (typeof rec.status !== 'string' || !VALID_FINISH_STATUS.has(rec.status)) {
    errors.push('status must be one of "complete" | "partial" | "failed"')
  }
  if (typeof rec.summary !== 'string' || rec.summary.trim() === '') {
    errors.push('summary must be a non-empty string')
  }
  let filesChanged: string[] | undefined
  if (rec.filesChanged !== undefined) {
    if (
      !Array.isArray(rec.filesChanged) ||
      rec.filesChanged.some((entry) => typeof entry !== 'string')
    ) {
      errors.push('filesChanged must be an array of strings')
    } else {
      filesChanged = rec.filesChanged as string[]
    }
  }
  let receiptId: string | undefined
  if (rec.receiptId !== undefined) {
    if (typeof rec.receiptId !== 'string' || rec.receiptId.trim() === '') {
      errors.push('receiptId must be a non-empty string when provided')
    } else {
      receiptId = rec.receiptId.trim()
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    value: {
      status: rec.status as StepFinishPayload['status'],
      summary: (rec.summary as string).trim(),
      ...(filesChanged !== undefined ? { filesChanged } : {}),
      ...(receiptId !== undefined ? { receiptId } : {}),
    },
  }
}

function extractFinishPayloadFromMessages(rawMessages: unknown): StepFinishPayload | undefined {
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) return undefined
  for (let i = rawMessages.length - 1; i >= 0; i -= 1) {
    const item = rawMessages[i]
    if (!item || typeof item !== 'object') continue
    const candidate = item as Record<string, unknown>
    const direct = validateStepFinishPayload(candidate)
    if (direct.ok) return direct.value

    for (const text of assistantTexts(candidate).reverse()) {
      const jsonMatch = /\{[\s\S]*"status"\s*:[\s\S]*\}/.exec(text)
      if (!jsonMatch) continue
      try {
        const parsed = JSON.parse(jsonMatch[0]) as unknown
        const validated = validateStepFinishPayload(parsed)
        if (validated.ok) return validated.value
      } catch {
        /* ignore non-JSON braces */
      }
    }
  }
  return undefined
}

/**
 * Fork a sub-session context using `sessionDomain.fork` when exposed by the host,
 * falling back deterministically to `sessionDomain.create` + bounded context seed.
 */
export async function forkStepContext(
  sessionDomain: SubSessionDomainLike,
  input: ForkStepContextInput,
): Promise<ForkStepContextResult> {
  const traceContext = createChildTraceContext(input.parentTraceContext)
  if (typeof sessionDomain?.fork === 'function') {
    try {
      const forked = await sessionDomain.fork({
        sessionID: input.sourceSessionID,
        ...(input.title ? { title: input.title } : {}),
        ...(input.agent ? { agent: input.agent } : {}),
      })
      const id = typeof forked?.id === 'string' && forked.id.trim() ? forked.id.trim() : undefined
      if (id) {
        return { ok: true, sessionID: id, forked: true, mode: 'native_fork', traceContext }
      }
    } catch {
      /* fall through to deterministic fallback */
    }
  }

  if (typeof sessionDomain?.create !== 'function') {
    return {
      ok: false,
      forked: false,
      mode: 'fallback_seed',
      error: 'host session.fork/create domain unavailable',
      traceContext,
    }
  }

  try {
    const created = await sessionDomain.create({
      ...(input.title ? { title: input.title } : {}),
      ...(input.agent ? { agent: input.agent } : {}),
      parentID: input.sourceSessionID,
    })
    const createdId =
      typeof created?.id === 'string' && created.id.trim() ? created.id.trim() : undefined
    if (!createdId) {
      return {
        ok: false,
        forked: false,
        mode: 'fallback_seed',
        error: 'ctx.session.create returned no session id',
        traceContext,
      }
    }
    if (input.fallbackSummary?.trim() && typeof sessionDomain.prompt === 'function') {
      await sessionDomain.prompt({
        sessionID: createdId,
        text: `[CONTEXT SEED from ${input.sourceSessionID}]\ntraceparent: ${traceContext.traceparent}\n${input.fallbackSummary.trim()}`,
        ...(input.agent ? { agents: [{ name: input.agent }] } : {}),
      })
    }
    return { ok: true, sessionID: createdId, forked: false, mode: 'fallback_seed', traceContext }
  } catch (err: unknown) {
    return {
      ok: false,
      forked: false,
      mode: 'fallback_seed',
      error: err instanceof Error ? err.message : String(err),
      traceContext,
    }
  }
}

function extractMessageCostUsd(msg: unknown): number | undefined {
  if (!msg || typeof msg !== 'object') return undefined
  const rec = msg as Record<string, unknown>
  const direct =
    typeof rec.costUsd === 'number'
      ? rec.costUsd
      : typeof rec.cost === 'number'
        ? rec.cost
        : undefined
  if (direct !== undefined && Number.isFinite(direct) && direct >= 0) return direct

  const info = rec.info as Record<string, unknown> | undefined
  if (info && typeof info === 'object') {
    const infoCost =
      typeof info.costUsd === 'number'
        ? info.costUsd
        : typeof info.cost === 'number'
          ? info.cost
          : undefined
    if (infoCost !== undefined && Number.isFinite(infoCost) && infoCost >= 0) return infoCost
  }

  const usage = rec.usage as Record<string, unknown> | undefined
  if (usage && typeof usage === 'object') {
    const usageCost =
      typeof usage.costUsd === 'number'
        ? usage.costUsd
        : typeof usage.cost === 'number'
          ? usage.cost
          : undefined
    if (usageCost !== undefined && Number.isFinite(usageCost) && usageCost >= 0) return usageCost
  }
  return undefined
}

async function resolveCumulativeCostUsd(
  input: AtomicStepRunInput,
  sessionID: string,
): Promise<number | undefined> {
  if (typeof input.getSessionCostUsd === 'function') {
    const custom = await input.getSessionCostUsd(sessionID)
    if (typeof custom === 'number' && Number.isFinite(custom) && custom >= 0) {
      return custom
    }
  }
  try {
    const list = (await readSessionTranscript(input.sessionDomain, sessionID)) ?? []
    let total = 0
    let found = false
    for (const item of list) {
      const c = extractMessageCostUsd(item)
      if (c !== undefined) {
        total += c
        found = true
      }
    }
    return found ? total : undefined
  } catch {
    return undefined
  }
}

interface MessageTokenUsage {
  readonly input?: number
  readonly output?: number
}

function reportedTokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function messageTokenUsage(msg: unknown): MessageTokenUsage | undefined {
  if (!msg || typeof msg !== 'object') return undefined
  const rec = msg as Record<string, unknown>
  for (const holder of [rec, rec.info, rec.usage]) {
    if (!holder || typeof holder !== 'object') continue
    const tokens = (holder as Record<string, unknown>).tokens
    if (!tokens || typeof tokens !== 'object') continue
    const bag = tokens as Record<string, unknown>
    const input = reportedTokenCount(bag.input)
    const output = reportedTokenCount(bag.output)
    if (input === undefined && output === undefined) continue
    return {
      ...(input !== undefined ? { input } : {}),
      ...(output !== undefined ? { output } : {}),
    }
  }
  return undefined
}

/**
 * Sum provider-reported `tokens.input`/`tokens.output` over the messages of one
 * sub-session. Returns `undefined` when the host reported no usage at all —
 * never `0`, which would read as "free" instead of "unknown".
 */
function extractSessionTokenUsage(raw: unknown): MessageTokenUsage | undefined {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { data?: unknown }).data)
      ? ((raw as { data: unknown[] }).data ?? [])
      : []
  let input = 0
  let output = 0
  let sawInput = false
  let sawOutput = false
  for (const item of list) {
    const usage = messageTokenUsage(item)
    if (!usage) continue
    if (usage.input !== undefined) {
      input += usage.input
      sawInput = true
    }
    if (usage.output !== undefined) {
      output += usage.output
      sawOutput = true
    }
  }
  if (!sawInput && !sawOutput) return undefined
  return {
    ...(sawInput ? { input } : {}),
    ...(sawOutput ? { output } : {}),
  }
}

/**
 * Persist the dispatch's reported usage on the step.
 *
 * A dispatch REPLACES the previous dispatch's figures: the usage covers the
 * most recent dispatch — cumulative for a reused session, because the host then
 * reports the whole session transcript (see `docs/opencode.md`) — and is never
 * merged with an older dispatch's numbers. When that dispatch reported nothing
 * — or reported only one direction — the unreported field is written as
 * explicit `null` ("the host did not report usage"), not left as a stale figure
 * from an earlier dispatch and not coerced to `0` (which would read as "free").
 * A dispatch that started and then threw lands here with `undefined` usage for
 * the same reason: its figures are unknown, not the previous dispatch's.
 * Entries that were never dispatched keep no keys at all: this function only
 * runs after a dispatch, so a legacy record is never backfilled with nulls.
 */
function persistStepTokenUsage(
  ledgerRoot: string,
  stepKey: string,
  usage: MessageTokenUsage | undefined,
): void {
  updateStepLedger(ledgerRoot, (store) => {
    const entry = store.steps[stepKey]
    if (!entry) return
    entry.tokensIn = usage?.input ?? null
    entry.tokensOut = usage?.output ?? null
  })
}

/**
 * Count one delegation hop for the step: every WORKER dispatch this module
 * performs (`execute_step`, `spawn_ephemeral`, which both call this runner) is
 * one hop, the initial dispatch included.
 *
 * Verifier dispatches are deliberately NOT hops: `verifyEphemeralBranches`
 * spawns its own session outside this runner, and one verifier batch reviews
 * 2–4 worker branches, so a verifier dispatch is not attributable to a single
 * step and must not inflate that step's count.
 *
 * `updatedAt` is deliberately untouched — hops are instrumentation, not step
 * progress. The read-modify-write in `updateStepLedger` preserves the count
 * across reloads and rollbacks: a rollback restores the tree, not the history
 * of dispatches.
 */
function countStepDelegationHop(ledgerRoot: string, stepKey: string): void {
  updateStepLedger(ledgerRoot, (store) => {
    const entry = store.steps[stepKey]
    if (!entry) return
    entry.hops = (entry.hops ?? 0) + 1
  })
}

/** Build the strict single-step contract prompt (objective + ledger key only). */
export function buildAtomicStepPrompt(input: {
  readonly stepKey: string
  readonly objective: string
  readonly agent: string
  readonly extraContext?: string
  /** The worker changes nothing: its final message is the result, so no test run can prove it. */
  readonly reportOnly?: boolean
  readonly ownedFiles?: readonly string[]
  readonly forbiddenFiles?: readonly string[]
  readonly traceparent?: string
}): string {
  const owned = input.ownedFiles?.map((f) => f.trim()).filter(Boolean) ?? []
  const forbidden = input.forbiddenFiles?.map((f) => f.trim()).filter(Boolean) ?? []
  const lines = [
    `[ATOMIC STEP CONTRACT]`,
    `stepKey: ${input.stepKey}`,
    `agent: ${input.agent}`,
    ...(input.traceparent && parseTraceparent(input.traceparent)
      ? [`traceparent: ${input.traceparent}`]
      : []),
    `objective: ${input.objective}`,
    ...(owned.length > 0 ? [`ownedFiles: ${owned.join(', ')}`] : []),
    ...(forbidden.length > 0 ? [`forbiddenFiles: ${forbidden.join(', ')}`] : []),
    '',
    ...(input.reportOnly
      ? [
          'Rules:',
          '1. Change no file, and run only commands that read or test.',
          '2. Your final message is the result, and only that message is delivered: put everything in it.',
          '3. Do not call `pantheon_step_ledger`; the step closes when you finish.',
        ]
      : [
          'Rules:',
          `1. Operate strictly on the objective above; report mutations with pantheon_step_ledger(action="record_mutation", stepKey="${input.stepKey}", files=[...]).`,
          `2. Run targeted verification and record via pantheon_step_ledger(action="record_verification", stepKey="${input.stepKey}", command="...", exitCode=0).`,
          `3. Finish by calling pantheon_step_ledger(action="complete_step", stepKey="${input.stepKey}").`,
        ]),
  ]
  if (owned.length > 0) {
    lines.push(
      `4. File ownership boundary: ONLY mutate files within ownedFiles (${owned.join(', ')}).`,
    )
  }
  if (forbidden.length > 0) {
    lines.push(
      `${owned.length > 0 ? '5' : '4'}. Forbidden files: NEVER modify or touch forbiddenFiles (${forbidden.join(', ')}).`,
    )
  }
  if (input.extraContext?.trim()) {
    lines.push('', 'Bounded context:', input.extraContext.trim())
  }
  return lines.join('\n')
}

/**
 * Initialize a ledger step (with Git checkpoint baseline), spawn an isolated
 * sub-session via `ctx.session.create` (or reuse `reuseSessionID`), dispatch the
 * bounded step contract for up to `maxTurns` turns, and clean up ephemeral
 * sessions when completed.
 */
function agentHasConfiguredModel(ledgerRoot: string, cwd: string, agent: string): boolean {
  const slug = agent.trim().replace(/^@/, '').toLowerCase()
  if (!slug || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) return false
  for (const root of new Set([ledgerRoot, cwd])) {
    const filePath = join(root, '.opencode', 'agents', `${slug}.md`)
    if (!existsSync(filePath)) continue
    try {
      const raw = readFileSync(filePath, 'utf8')
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)
      if (!fm?.[1]) return false
      for (const line of fm[1].split(/\r?\n/)) {
        const m = /^model:\s*(.+)$/.exec(line)
        if (m?.[1] && m[1].trim().length > 0 && !m[1].trim().startsWith('#')) {
          return true
        }
      }
      return false
    } catch {
      return false
    }
  }
  return false
}

async function resolveInheritedParentModel(
  input: AtomicStepRunInput,
  ledgerRoot: string,
): Promise<SessionModelRef | undefined> {
  if (input.model !== undefined) return input.model
  if (!input.parentSessionID || typeof input.sessionDomain.get !== 'function') return undefined
  if (agentHasConfiguredModel(ledgerRoot, input.cwd, input.agent)) return undefined
  try {
    const parent = (await input.sessionDomain.get({ sessionID: input.parentSessionID })) as
      | { model?: { providerID?: unknown; id?: unknown; variant?: unknown } }
      | undefined
    const pm = parent?.model
    if (
      pm &&
      typeof pm.providerID === 'string' &&
      pm.providerID.trim().length > 0 &&
      typeof pm.id === 'string' &&
      pm.id.trim().length > 0
    ) {
      return {
        providerID: pm.providerID.trim(),
        id: pm.id.trim(),
        ...(typeof pm.variant === 'string' && pm.variant.trim().length > 0
          ? { variant: pm.variant.trim() }
          : {}),
      }
    }
  } catch {
    // Fall back to host default when parent session lookup fails.
  }
  return undefined
}

export async function runAtomicStepSubSession(
  input: AtomicStepRunInput,
): Promise<AtomicStepRunResult> {
  const { sessionDomain, cwd, stepKey, objective, agent } = input
  const ledgerRoot = input.ledgerRoot?.trim() ? input.ledgerRoot : resolveSharedPantheonRoot(cwd)
  const reuseId =
    typeof input.reuseSessionID === 'string' && input.reuseSessionID.trim() !== ''
      ? input.reuseSessionID.trim()
      : undefined
  const reusedSession = reuseId !== undefined

  // W3C trace context for this step: child of any parent traceparent, else a
  // fresh root. Carried into the child prompt (below) and mirrored onto the
  // step's bus event / waterfall / OTLP spans. Telemetry is fail-open: the
  // finisher swallows every failure so it can never fail the step itself.
  const telemetryStartedAtMs = Date.now()
  const traceContext = createChildTraceContext(input.parentTraceContext)
  let telemetryFinished = false
  let telemetryDispatched = false
  let telemetryHandoffAtMs: number | undefined
  let telemetrySessionID: string | undefined = reuseId
  let telemetryTurns = 0
  const finishTelemetry = async (status: 'ok' | 'error'): Promise<void> => {
    if (telemetryFinished) return
    telemetryFinished = true
    try {
      const endMs = Date.now()
      const durationMs = Math.max(0, endMs - telemetryStartedAtMs)
      const baseAttributes: Record<string, unknown> = {
        stepKey,
        agent,
        status,
        durationMs,
        ...(telemetryTurns > 0 ? { turnsUsed: telemetryTurns } : {}),
        ...(telemetrySessionID ? { sessionID: telemetrySessionID } : {}),
      }
      const spans: OtelSpanRecord[] = [
        createSpanRecord({
          name: 'step.execute',
          traceContext,
          startMs: telemetryStartedAtMs,
          endMs,
          status,
          attributes: baseAttributes,
        }),
      ]
      if (telemetryDispatched) {
        const handoffAtMs = telemetryHandoffAtMs ?? telemetryStartedAtMs
        spans.push(
          createSpanRecord({
            name: 'agent.handoff',
            traceContext: createChildTraceContext(traceContext),
            startMs: handoffAtMs,
            endMs: handoffAtMs,
            status,
            attributes: baseAttributes,
          }),
        )
      }
      for (const span of spans) appendWaterfallSpan(cwd, span)
      getSharedBus().emit('step:executed', {
        stepKey,
        agent,
        ...(telemetrySessionID ? { sessionID: telemetrySessionID } : {}),
        status,
        durationMs,
        timestamp: endMs,
        traceId: traceContext.traceId,
        spanId: traceContext.spanId,
        ...(traceContext.parentSpanId ? { parentSpanId: traceContext.parentSpanId } : {}),
        traceparent: traceContext.traceparent,
      })
      const exporter = input.otelExporter ?? OtelHttpExporter.fromEnv()
      await exportSpansFailOpen(exporter, spans)
    } catch {
      /* fail-open telemetry: never break step execution */
    }
  }

  if (
    typeof sessionDomain?.prompt !== 'function' ||
    (!reusedSession && typeof sessionDomain?.create !== 'function')
  ) {
    return {
      ok: false,
      stepKey,
      error: 'host session.create/prompt domain unavailable',
      traceContext,
    }
  }

  if (input.requiredModelRoute) {
    const route = input.model
    if (!route)
      return {
        ok: false,
        stepKey,
        error: 'required model route is missing; set an explicit provider/model/variant',
        traceContext,
      }
    const catalogError = validateRequiredModelRoute(route, input.hostModelCatalog)
    if (catalogError)
      return {
        ok: false,
        stepKey,
        error: `required model route rejected: ${catalogError}`,
        traceContext,
        requestedRoute: route,
      }
    if (typeof sessionDomain.get !== 'function') {
      return {
        ok: false,
        stepKey,
        error: 'required model route cannot be guaranteed: session.get is unavailable',
        traceContext,
        requestedRoute: route,
      }
    }
  }

  // Ensure ledger entry + Git checkpoint baseline exist cleanly before sub-session starts
  if (!readStepLedger(ledgerRoot).steps[stepKey]) {
    const ckpt = await captureGitCheckpoint(cwd, stepKey)
    const anchor =
      ckpt.ok && ckpt.treeHash ? await anchorCheckpointTree(cwd, ckpt.treeHash, stepKey) : undefined
    updateStepLedger(ledgerRoot, (store) => {
      // Re-check under the lock: a concurrent writer may have created it already.
      if (store.steps[stepKey]) return
      store.steps[stepKey] = {
        stepKey,
        objective,
        agent,
        state: 'in_progress',
        ...(input.taskType ? { taskType: input.taskType } : {}),
        ...(ckpt.ok && ckpt.treeHash ? { baselineTree: ckpt.treeHash } : {}),
        ...(anchor?.ok && anchor.ref ? { baselineRef: anchor.ref } : {}),
        mutatedFiles: [],
        lastMutationAt: null,
        lastVerifiedAt: null,
        updatedAt: new Date().toISOString(),
      }
    })
  }

  const maxTurns =
    typeof input.maxTurns === 'number' && Number.isInteger(input.maxTurns)
      ? Math.max(1, Math.min(20, input.maxTurns))
      : 1
  const wallClockMs =
    typeof input.wallClockMs === 'number' && Number.isFinite(input.wallClockMs)
      ? Math.max(0, input.wallClockMs)
      : DEFAULT_WALL_CLOCK_MS
  const maxCostUsd =
    typeof input.maxCostUsd === 'number' &&
    Number.isFinite(input.maxCostUsd) &&
    input.maxCostUsd >= 0
      ? input.maxCostUsd
      : undefined

  const startedAt = Date.now()
  let createdId: string | undefined = reuseId
  let sessionIdentityVerified = !input.requiredModelRoute
  let leaseAcquired = false
  let releaseRequiredRouteSession: (() => void) | undefined
  let turnsUsed = 0
  // Set as the hop is counted, i.e. exactly when this run stops being a
  // validation attempt and becomes a real dispatch. `createdId` alone is not
  // that signal: it is pre-seeded for a reused session (no `create` call) and
  // still unset when `create` itself throws.
  let dispatchAttempted = false
  // Set once the success path has written this dispatch's own figures, so the
  // error path never overwrites a usage that the host really reported.
  let tokensPersisted = false
  let haltedReason: StepHaltReason | undefined
  let haltError: string | undefined
  let lastCostUsd: number | undefined
  const requestedRoute = input.requiredModelRoute ? input.model : undefined
  let resolvedRoute: SessionModelRef | undefined
  let observedRoute: SessionModelRef | undefined
  const persistRouteState = (sessionID?: string): void => {
    updateStepLedger(ledgerRoot, (store) => {
      const entry = store.steps[stepKey]
      if (!entry) return
      if (sessionID) entry.sessionID = sessionID
      else delete entry.sessionID
      delete entry.requestedRoute
      delete entry.resolvedRoute
      delete entry.observedRoute
      if (requestedRoute) entry.requestedRoute = { ...requestedRoute }
      if (resolvedRoute) entry.resolvedRoute = { ...resolvedRoute }
      if (observedRoute) entry.observedRoute = { ...observedRoute }
    })
  }
  try {
    if (input.requiredModelRoute) resolvedRoute = input.model
    if (!reusedSession) {
      const inheritedModel = await resolveInheritedParentModel(input, ledgerRoot)
      if (!input.requiredModelRoute) resolvedRoute = inheritedModel
      // biome-ignore lint/style/noNonNullAssertion: guarded above when !reusedSession
      const created = await sessionDomain.create!({
        title: `Step ${stepKey}: ${objective.slice(0, 60)}`,
        agent,
        ...(input.parentSessionID ? { parentID: input.parentSessionID } : {}),
        ...(resolvedRoute ? { model: resolvedRoute } : {}),
      })
      createdId = typeof created?.id === 'string' ? created.id : undefined
      if (!createdId) {
        await finishTelemetry('error')
        return {
          ok: false,
          stepKey,
          error: 'ctx.session.create returned no session id',
          traceContext,
        }
      }
      // `create` ignores `location` when `parentID` is set, so a child starts
      // in its parent's directory. Validate the effective identity after move.
      if (input.sessionDirectory && typeof sessionDomain.move === 'function') {
        await sessionDomain.move({ sessionID: createdId, directory: input.sessionDirectory })
      }
    }

    const activeSessionId = createdId as string
    if (input.requiredModelRoute) {
      // Keep ordinary failover and restore hooks out while the host's model
      // observation is in flight, so a verified route cannot race a switch.
      releaseRequiredRouteSession = reserveRequiredRouteSession(activeSessionId)
      await waitForPendingModelSwitches(activeSessionId)
      const observed = (await sessionDomain.get?.({ sessionID: activeSessionId })) as
        | {
            id?: unknown
            agent?: unknown
            parentID?: unknown
            location?: { directory?: unknown }
            model?: { providerID?: unknown; id?: unknown; variant?: unknown }
          }
        | undefined
      const raw = observed?.model
      if (raw && typeof raw.providerID === 'string' && typeof raw.id === 'string') {
        observedRoute = {
          providerID: raw.providerID,
          id: raw.id,
          ...(typeof raw.variant === 'string' ? { variant: raw.variant } : {}),
        }
      }
      if (
        !observedRoute ||
        observedRoute.providerID !== requestedRoute?.providerID ||
        observedRoute.id !== requestedRoute?.id ||
        (requestedRoute?.variant === undefined && observedRoute.variant === 'default'
          ? undefined
          : observedRoute.variant) !== requestedRoute?.variant
      ) {
        persistRouteState()
        throw new Error(
          `required model route mismatch before prompt (requested ${requestedRoute?.providerID}/${requestedRoute?.id}${requestedRoute?.variant ? `:${requestedRoute.variant}` : ''}; observed ${observedRoute ? `${observedRoute.providerID}/${observedRoute.id}${observedRoute.variant ? `:${observedRoute.variant}` : ''}` : 'unknown'})`,
        )
      }
      if (typeof observed?.id !== 'string' || observed.id !== activeSessionId) {
        persistRouteState()
        throw new Error(
          `required model route session identity mismatch before prompt (requested session ${activeSessionId}; observed ${typeof observed?.id === 'string' ? observed.id : 'unknown'})`,
        )
      }
      if (typeof observed?.agent !== 'string' || observed.agent !== agent) {
        persistRouteState()
        throw new Error(
          `required model route session identity mismatch before prompt (requested agent ${agent}; observed ${typeof observed?.agent === 'string' ? observed.agent : 'unknown'})`,
        )
      }
      const expectedParent = input.parentSessionID
      if (
        (expectedParent === undefined && observed?.parentID !== undefined) ||
        (expectedParent !== undefined && observed?.parentID !== expectedParent)
      ) {
        persistRouteState()
        throw new Error(
          `required model route session identity mismatch before prompt (requested parent ${expectedParent ?? 'none'}; observed ${typeof observed?.parentID === 'string' ? observed.parentID : 'none/unknown'})`,
        )
      }
      const expectedDirectory = input.sessionDirectory ?? cwd
      let canonicalExpectedDirectory: string | undefined
      let canonicalObservedDirectory: string | undefined
      if (
        typeof observed?.location?.directory === 'string' &&
        isAbsolute(observed.location.directory)
      ) {
        try {
          canonicalObservedDirectory = await realpath(observed.location.directory)
        } catch {
          /* Unknown or unavailable locations fail closed below. */
        }
      }
      try {
        canonicalExpectedDirectory = await realpath(expectedDirectory)
      } catch {
        /* An unresolvable requested directory cannot be verified. */
      }
      if (
        canonicalExpectedDirectory === undefined ||
        canonicalObservedDirectory === undefined ||
        canonicalObservedDirectory !== canonicalExpectedDirectory
      ) {
        persistRouteState()
        throw new Error(
          `required model route session identity mismatch before prompt (directory mismatch; requested ${canonicalExpectedDirectory ?? 'unknown'}; observed ${canonicalObservedDirectory ?? 'unknown'})`,
        )
      }
      sessionIdentityVerified = true
    }
    persistRouteState(activeSessionId)
    input.onSession?.(activeSessionId)
    // The declared files become a boundary before the worker reads its first
    // word; the edit and shell guards enforce it from here on.
    if ((input.ownedFiles?.length ?? 0) > 0 || (input.forbiddenFiles?.length ?? 0) > 0) {
      acquireFileLease(activeSessionId, {
        role: agent,
        ownedFiles: input.ownedFiles ?? [],
        forbiddenFiles: input.forbiddenFiles ?? [],
        rootDir: input.sessionDirectory ?? cwd,
      })
      leaseAcquired = true
    }
    // One hop per dispatch, the initial one included; extra turns in this same
    // sub-session are not new delegations.
    dispatchAttempted = true
    telemetryDispatched = true
    telemetryHandoffAtMs = Date.now()
    telemetrySessionID = activeSessionId
    const cancelled = () => readStepLedger(ledgerRoot).steps[stepKey]?.state === 'cancelled'
    const browser = await locateBrowser(objective)
    const workerContext = [
      input.extraContext,
      browser ? `Available browser executable (path only): ${JSON.stringify(browser)}` : undefined,
    ]
      .filter(Boolean)
      .join('\n')
    countStepDelegationHop(ledgerRoot, stepKey)
    for (let turn = 1; turn <= maxTurns; turn += 1) {
      if (cancelled()) {
        haltedReason = 'cancelled'
        haltError = CANCELLED_ERROR
        break
      }
      const preTurnElapsed = Date.now() - startedAt
      if (preTurnElapsed > wallClockMs || (wallClockMs === 0 && turn >= 1)) {
        haltedReason = 'wall_clock_exceeded'
        haltError = `wall-clock timeout exceeded (${preTurnElapsed}ms > ${wallClockMs}ms)`
        break
      }

      turnsUsed = turn
      telemetryTurns = turn
      const text =
        turn === 1
          ? buildAtomicStepPrompt({
              stepKey,
              objective,
              agent,
              ...(workerContext ? { extraContext: workerContext } : {}),
              ...(input.reportOnly ? { reportOnly: true } : {}),
              ...(input.ownedFiles !== undefined ? { ownedFiles: input.ownedFiles } : {}),
              ...(input.forbiddenFiles !== undefined
                ? { forbiddenFiles: input.forbiddenFiles }
                : {}),
              traceparent: traceContext.traceparent,
            })
          : [
              `[ATOMIC STEP CONTINUATION turn ${turn}/${maxTurns}]`,
              `stepKey: ${stepKey}`,
              `traceparent: ${traceContext.traceparent}`,
              `objective: ${objective}`,
              input.reportOnly
                ? 'Write the complete result now, as your final message.'
                : `Finish verification via pantheon_step_ledger(action="record_verification") and complete via pantheon_step_ledger(action="complete_step", stepKey="${stepKey}").`,
            ].join('\n')

      const remainingMs = Math.max(1, wallClockMs - (Date.now() - startedAt))
      const runTurn = async (): Promise<'ok'> => {
        await sessionDomain.prompt?.({
          sessionID: activeSessionId,
          text,
          agents: [{ name: agent }],
          resume: true,
        })
        if (typeof sessionDomain.wait === 'function') {
          await sessionDomain.wait({ sessionID: activeSessionId })
        }
        return 'ok'
      }
      let timerId: ReturnType<typeof setTimeout> | undefined
      const turnOutcome = await Promise.race([
        runTurn(),
        new Promise<'timeout'>((resolve) => {
          timerId = setTimeout(() => resolve('timeout'), remainingMs)
          if (typeof timerId === 'object' && 'unref' in timerId) timerId.unref()
        }),
      ]).finally(() => {
        if (timerId !== undefined) clearTimeout(timerId)
      })
      if (turnOutcome === 'timeout') {
        // Prefer 2.6 `session.interrupt`; fall back to `abort` on legacy hosts
        // or when interrupt rejects. Never throws (best-effort stop).
        await interruptOrAbortSession(sessionDomain, activeSessionId)
        haltedReason = 'wall_clock_exceeded'
        haltError = `wall-clock timeout exceeded (${Date.now() - startedAt}ms >= ${wallClockMs}ms)`
        break
      }

      if (input.requiredModelRoute) {
        // The pre-prompt observation is not enough: the host or another
        // consumer can switch the model while a turn is generating. Re-read
        // the authoritative session after every turn and fail closed before
        // the step can report completion under the wrong route.
        const after = (await sessionDomain.get?.({ sessionID: activeSessionId })) as
          | {
              model?: { providerID?: unknown; id?: unknown; variant?: unknown }
            }
          | undefined
        const rawAfter = after?.model
        const afterRoute: SessionModelRef | undefined =
          rawAfter && typeof rawAfter.providerID === 'string' && typeof rawAfter.id === 'string'
            ? {
                providerID: rawAfter.providerID,
                id: rawAfter.id,
                ...(typeof rawAfter.variant === 'string' ? { variant: rawAfter.variant } : {}),
              }
            : undefined
        observedRoute = afterRoute
        persistRouteState(activeSessionId)
        if (
          !afterRoute ||
          afterRoute.providerID !== requestedRoute?.providerID ||
          afterRoute.id !== requestedRoute?.id ||
          (requestedRoute?.variant === undefined && afterRoute.variant === 'default'
            ? undefined
            : afterRoute.variant) !== requestedRoute?.variant
        ) {
          throw new Error(
            `required model route mismatch after prompt (requested ${requestedRoute?.providerID}/${requestedRoute?.id}${requestedRoute?.variant ? `:${requestedRoute.variant}` : ''}; observed ${afterRoute ? `${afterRoute.providerID}/${afterRoute.id}${afterRoute.variant ? `:${afterRoute.variant}` : ''}` : 'unknown'})`,
          )
        }
      }

      if (cancelled()) {
        haltedReason = 'cancelled'
        haltError = CANCELLED_ERROR
        break
      }
      const snapshot = readStepLedger(ledgerRoot).steps[stepKey]
      const isTerminal =
        snapshot?.state === 'done' ||
        snapshot?.state === 'blocked' ||
        snapshot?.state === 'rolled_back'

      if (maxCostUsd !== undefined) {
        lastCostUsd = await resolveCumulativeCostUsd(input, activeSessionId)
        if (lastCostUsd !== undefined && lastCostUsd > maxCostUsd) {
          haltedReason = 'max_cost_exceeded'
          haltError = `max cost exceeded ($${lastCostUsd.toFixed(4)} > $${maxCostUsd.toFixed(4)})`
          break
        }
      }

      if (isTerminal) {
        break
      }
      if (input.reportOnly) {
        const written = await readSessionTranscript(sessionDomain, activeSessionId).catch(
          () => undefined,
        )
        if (finalReport(written, 1) !== undefined) break
      }

      const postTurnElapsed = Date.now() - startedAt
      if (postTurnElapsed > wallClockMs) {
        haltedReason = 'wall_clock_exceeded'
        haltError = `wall-clock timeout exceeded (${postTurnElapsed}ms > ${wallClockMs}ms)`
        break
      }
    }

    const elapsedMs = Date.now() - startedAt
    // One transcript read serves both the finish contract and token accounting;
    // both are best-effort because the host may expose neither.
    let rawMessages: unknown
    try {
      rawMessages = await readSessionTranscript(sessionDomain, activeSessionId)
    } catch {
      /* best-effort transcript inspection */
    }
    const tokenUsage = extractSessionTokenUsage(rawMessages)
    const report = finalReport(
      rawMessages,
      input.reportOnly ? MAX_REPORT_ONLY_CHARS : MAX_REPORT_CHARS,
    )
    // A child's last message reaches its parent from the host itself; repeating it
    // here would only make the parent pay for it twice.
    const reportField = report === undefined || input.parentSessionID ? {} : { report }
    persistStepTokenUsage(ledgerRoot, stepKey, tokenUsage)
    tokensPersisted = true

    if (haltedReason !== undefined) {
      const latest = readStepLedger(ledgerRoot).steps[stepKey]
      await finishTelemetry('error')
      return {
        ok: false,
        stepKey,
        traceContext,
        ...(requestedRoute
          ? {
              requestedRoute,
              ...(resolvedRoute ? { resolvedRoute } : {}),
              ...(observedRoute ? { observedRoute } : {}),
            }
          : {}),
        sessionID: activeSessionId,
        reusedSession,
        turnsUsed,
        haltedReason,
        elapsedMs,
        ...(lastCostUsd !== undefined ? { costUsd: lastCostUsd } : {}),
        ...(tokenUsage?.input !== undefined ? { tokensIn: tokenUsage.input } : {}),
        ...(tokenUsage?.output !== undefined ? { tokensOut: tokenUsage.output } : {}),
        ...(latest?.state !== undefined ? { stepState: latest.state } : {}),
        ...reportField,
        ...(haltError !== undefined ? { error: haltError } : {}),
      }
    }

    const finishPayload =
      rawMessages === undefined ? undefined : extractFinishPayloadFromMessages(rawMessages)

    if (input.reportOnly && report !== undefined) {
      updateStepLedger(ledgerRoot, (ledger) => {
        const entry = ledger.steps[stepKey]
        if (entry && entry.state !== 'done' && entry.state !== 'cancelled') {
          entry.state = 'done'
          entry.updatedAt = new Date().toISOString()
        }
      })
    }
    const latest = readStepLedger(ledgerRoot).steps[stepKey]
    const payloadMissingError =
      input.requireFinishPayload === true && finishPayload === undefined
        ? 'missing valid step finish payload'
        : undefined
    const ok = latest?.state === 'done' && payloadMissingError === undefined
    await finishTelemetry(ok ? 'ok' : 'error')
    return {
      ok,
      stepKey,
      traceContext,
      ...(requestedRoute
        ? {
            requestedRoute,
            ...(resolvedRoute ? { resolvedRoute } : {}),
            ...(observedRoute ? { observedRoute } : {}),
          }
        : {}),
      sessionID: activeSessionId,
      reusedSession,
      turnsUsed,
      elapsedMs,
      ...(lastCostUsd !== undefined ? { costUsd: lastCostUsd } : {}),
      ...(tokenUsage?.input !== undefined ? { tokensIn: tokenUsage.input } : {}),
      ...(tokenUsage?.output !== undefined ? { tokensOut: tokenUsage.output } : {}),
      ...(latest?.state !== undefined ? { stepState: latest.state } : {}),
      ...(latest?.receiptId !== undefined ? { receiptId: latest.receiptId } : {}),
      ...(finishPayload !== undefined ? { finishPayload } : {}),
      ...reportField,
      ...(payloadMissingError !== undefined ? { error: payloadMissingError } : {}),
    }
  } catch (err: unknown) {
    // A dispatch that started and then threw reported nothing usable, so the
    // step must not keep the previous dispatch's figures looking current: it
    // draws one hop either way. Clear both directions to explicit `null`
    // through the same contract as a silent dispatch (never omit the keys, never
    // a fabricated `0`). Two guards keep this honest:
    //  - `dispatchAttempted`: a throw BEFORE a session exists (host `create`
    //    failing, unavailable domain) never dispatched anything, so writing
    //    nulls there would fabricate usage keys on a never-dispatched entry.
    //  - `!tokensPersisted`: a throw AFTER the success-path write (a later
    //    transcript or payload read) must not erase figures the host reported.
    // Clearing here rather than in `finally` is deliberate: the success path
    // already owns its own write, so a `finally` would need these same two
    // guards merely to avoid duplicating it. The catch makes "clear only the
    // failed dispatch" local and keeps exactly one ledger write per dispatch.
    if (dispatchAttempted && !tokensPersisted) {
      persistStepTokenUsage(ledgerRoot, stepKey, undefined)
    }
    await finishTelemetry('error')
    // Stopping the session makes the host's `wait` reject; say why it stopped.
    const cancelled = readStepLedger(ledgerRoot).steps[stepKey]?.state === 'cancelled'
    return {
      ok: false,
      stepKey,
      traceContext,
      ...(createdId !== undefined && sessionIdentityVerified ? { sessionID: createdId } : {}),
      reusedSession,
      ...(requestedRoute
        ? {
            requestedRoute,
            ...(resolvedRoute ? { resolvedRoute } : {}),
            ...(observedRoute ? { observedRoute } : {}),
          }
        : {}),
      ...(turnsUsed > 0 ? { turnsUsed } : {}),
      ...(cancelled ? { haltedReason: 'cancelled' as const } : {}),
      error: cancelled ? CANCELLED_ERROR : err instanceof Error ? err.message : String(err),
    }
  } finally {
    releaseRequiredRouteSession?.()
    if (createdId && leaseAcquired) releaseFileLease(createdId)
    if (
      !reusedSession &&
      createdId &&
      input.cleanupSession !== false &&
      typeof sessionDomain.remove === 'function'
    ) {
      try {
        await sessionDomain.remove({ sessionID: createdId })
      } catch {
        /* best-effort cleanup */
      }
    }
  }
}
