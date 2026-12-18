/**
 * goal-loop-runner.ts — the turn-to-turn Goal Loop runner (v2.8.0, PR6).
 *
 * Before PR6 the loop was dormant: `goal-loop-config.ts` exposed
 * `maxContinuations`/`cooldownMs` but only `enabled` was consulted (to fold
 * goals into compaction), and the `goal-loop` capability seed declared the
 * missing runner. This module is that runner, and the seed entry is gone.
 *
 * SIGNAL SEAM: a continuation tick is driven exclusively by the host-verified
 * `session.execution.succeeded` signal (see the PROBE-C note in plugin.ts —
 * `session.idle` measured 0/11 and must never be depended on). The plugin's
 * V2 event subscription translates that one event type into
 * {@link GoalLoopRunner.handleExecutionSucceeded}; this module never
 * subscribes to, nor keys on, `session.idle`.
 *
 * CONSUMPTION: `maxContinuations` bounds the loop (persisted on the goal's
 * `continuationCount`) and `cooldownMs` spaces continuations (one coalesced
 * pending timer per session, via the injected timer API — never a polling
 * loop). Config is normalized through `resolveGoalLoopConfig`, so the same
 * bounds/defaults as the settings surface apply.
 *
 * GOAL IDENTITY / NON-COLLISION: persistence goes through the session-scoped
 * {@link GoalStore} adapter (`load`/`save` keyed by sessionID — its shape is
 * unchanged). A runner-minted goal id is `goal-loop:<sessionID>`, a namespace
 * the PR3 `goal_*` tools cannot mint (their ids are safe-segment validated
 * file stems like `goal-123`), so runner goals never collide with `goal_*`
 * goals. Residual, pre-existing hazard documented rather than hidden: a
 * `goal_*` goal whose id equals a sessionID would share the session file
 * stem — that predates PR6 and is not introduced here.
 *
 * BUDGET: when a PR17 `PolicyGate` is injected, every continuation reserves
 * through `reserveToolCall` BEFORE the handler runs and settles after. The
 * runner keeps NO parallel counters — the gate is the single session-counter
 * owner. Hard-cap denial pauses the session (`paused_budget`); soft
 * thresholds notify once (the gate dedups thresholds, so `onNotify` fires
 * only on a fresh crossing).
 *
 * UNATTENDED SAFETY: a continuation handler may PROPOSE its next action. If
 * that proposal is destructive/high-risk and the run is unattended, the
 * runner mints a PR13 pending checkpoint (`blockedReason:
 * 'awaiting_approval'`) and halts the session until a human consumes it.
 * A PolicyGate grant is NOT an approval (distinct principal, PR17) and is
 * never consulted on this path.
 *
 * CIRCUIT BREAKERS: stagnation disarms a session after 2 consecutive cycles
 * with a measured empty diff, or after the same error repeats twice.
 * `wallClockMs` bounds each handler invocation (injected timer race); a
 * timeout releases the budget reservation and counts as an error cycle.
 *
 * @module pantheon/goal-loop-runner
 */

import { computeActionHash } from './approval-checkpoint-store.ts'
import { type GoalLoopConfig, resolveGoalLoopConfig } from './goal-loop-config.ts'
import type { Goal } from './goal-store.ts'
import { interruptOrAbortSession, type SessionControlDomainLike } from './host-native-actions.ts'
import type { GateReserveResult } from './policy-gates.ts'

/** The only host signal that may drive a continuation tick (host-verified). */
export interface ExecutionSucceededSignal {
  readonly type: 'session.execution.succeeded'
  readonly sessionID: string
  readonly timestamp?: number
}

/** Session-scoped goal persistence (the {@link GoalStore} shape, unchanged). */
export interface GoalStoreAdapterLike {
  load(sessionID: string): Promise<Goal | undefined>
  save(goal: Goal): Promise<void>
}

/** Structural subset of PR17's PolicyGate the runner consumes. */
export interface GoalLoopPolicyGateLike {
  reserveToolCall(input: {
    readonly sessionID: string
    readonly tool: string
    readonly estimatedCostMicros?: number
  }): GateReserveResult
  settleToolCall(reservationId: string, actualCostMicros: number): boolean
  releaseToolCall(reservationId: string): boolean
}

/** Structural subset of PR13's ApprovalCheckpointStore the runner consumes. */
export interface GoalLoopApprovalStoreLike {
  createPendingCheckpoint(input: {
    readonly sessionID: string
    readonly actionHash: string
    readonly tool?: string
    readonly stepKey?: string
    readonly now?: number
  }): { readonly id: string; readonly status: string }
  getById(id: string, now?: number): { readonly id: string; readonly status: string } | undefined
  findBySessionAndHash(
    sessionID: string,
    actionHash: string,
    now?: number,
  ): { readonly id: string; readonly status: string } | undefined
}

/** Injected timer API (tests drive a fake; production uses the real timers). */
export interface GoalLoopTimerApi {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface ProposedAction {
  readonly tool: string
  readonly risk: 'destructive' | 'high-risk'
  readonly payload?: unknown
}

export interface ContinuationOutcome {
  /** Measured diff: explicitly empty = a stagnant cycle. Absent = unmeasured. */
  readonly changedFiles?: readonly string[]
  readonly fileDiffHash?: string
  readonly error?: string
  readonly done?: boolean
  /** The handler's proposed NEXT action; gated when destructive/high-risk. */
  readonly proposedAction?: ProposedAction
  readonly actualCostMicros?: number
}

export interface ContinuationContext {
  readonly sessionID: string
  readonly goal: Goal
  /** 1-based number of this continuation attempt. */
  readonly continuationNumber: number
}

export type GoalLoopTickStatus =
  | 'continued'
  | 'done'
  | 'timeout'
  | 'skipped'
  | 'skipped_cooldown'
  | 'skipped_in_flight'
  | 'no_active_goal'
  | 'disabled'
  | 'stopped'
  | 'paused_budget'
  | 'halted_awaiting_approval'

export interface GoalLoopTickResult {
  readonly status: GoalLoopTickStatus
  readonly sessionID: string
  readonly reason?: string
  readonly continuationCount: number
  readonly checkpointId?: string
}

export interface GoalLoopNotifyEvent {
  readonly sessionID: string
  readonly thresholds: readonly number[]
  readonly reason: string
}

export interface GoalLoopRunnerDeps {
  readonly config: GoalLoopConfig
  readonly store: GoalStoreAdapterLike
  readonly onContinuation: (
    ctx: ContinuationContext,
  ) => Promise<ContinuationOutcome | undefined> | ContinuationOutcome | undefined
  readonly now?: () => number
  readonly timers?: GoalLoopTimerApi
  readonly policyGate?: GoalLoopPolicyGateLike
  readonly approvalStore?: GoalLoopApprovalStoreLike
  /** Continuations run without a user turn present; defaults to true. */
  readonly unattended?: boolean
  /** Per-continuation wall-clock bound (injected-timer race). Default 30s. */
  readonly wallClockMs?: number
  /** Estimated cost reserved per continuation through the gate. Default 0. */
  readonly estimatedCostMicros?: number
  /** Tool name presented to the policy gate. Default `goal_loop_continuation`. */
  readonly budgetTool?: string
  readonly onNotify?: (event: GoalLoopNotifyEvent) => void
  /**
   * Optional host session domain used to stop a runaway session/sub-session on
   * a wall-clock timeout or stagnation stop. Prefers 2.6 `session.interrupt`
   * and falls back to `session.abort`; when absent, stopping stays loop-local.
   */
  readonly sessionDomain?: SessionControlDomainLike
}

export interface GoalLoopSessionState {
  readonly stoppedReason?: string
  readonly awaitingCheckpointId?: string
  readonly inFlight: boolean
  readonly noDiffStreak: number
  readonly sameErrorStreak: number
}

interface MutableSessionState {
  stoppedReason: string | undefined
  awaitingCheckpointId: string | undefined
  awaitingNoStore: boolean
  inFlight: boolean
  pendingTimer: unknown
  lastRunAt: number | undefined
  noDiffStreak: number
  sameErrorStreak: number
  lastError: string | undefined
}

const DEFAULT_WALL_CLOCK_MS = 30_000
const STAGNATION_LIMIT = 2

const realTimers: GoalLoopTimerApi = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

function unrefHandle(handle: unknown): void {
  if (handle !== null && typeof handle === 'object') {
    const maybe = (handle as { unref?: unknown }).unref
    if (typeof maybe === 'function') maybe.call(handle)
  }
}

/**
 * Namespaced id for a runner-minted goal. The `goal-loop:` prefix cannot be
 * minted by the PR3 `goal_*` tools (safe-segment ids only), so a runner goal
 * id never equals a `goal_*` goal id.
 */
export function goalLoopGoalId(sessionID: string): string {
  return `goal-loop:${sessionID}`
}

export class GoalLoopRunner {
  private readonly config: GoalLoopConfig
  private readonly store: GoalStoreAdapterLike
  private readonly onContinuation: GoalLoopRunnerDeps['onContinuation']
  private readonly now: () => number
  private readonly timers: GoalLoopTimerApi
  private readonly policyGate: GoalLoopPolicyGateLike | undefined
  private readonly approvalStore: GoalLoopApprovalStoreLike | undefined
  private readonly unattended: boolean
  private readonly wallClockMs: number
  private readonly estimatedCostMicros: number
  private readonly budgetTool: string
  private readonly onNotify: GoalLoopRunnerDeps['onNotify']
  private readonly sessionDomain: SessionControlDomainLike | undefined
  private readonly sessions = new Map<string, MutableSessionState>()
  private disposed = false

  constructor(deps: GoalLoopRunnerDeps) {
    // Normalized through the same resolver the settings surface uses, so the
    // consumed bounds (cooldown minimum, continuation cap) are identical.
    this.config = resolveGoalLoopConfig({ goal_loop: deps.config })
    this.store = deps.store
    this.onContinuation = deps.onContinuation
    this.now = deps.now ?? Date.now
    this.timers = deps.timers ?? realTimers
    this.policyGate = deps.policyGate
    this.approvalStore = deps.approvalStore
    this.unattended = deps.unattended ?? true
    this.wallClockMs =
      deps.wallClockMs !== undefined && Number.isFinite(deps.wallClockMs) && deps.wallClockMs > 0
        ? Math.floor(deps.wallClockMs)
        : DEFAULT_WALL_CLOCK_MS
    this.estimatedCostMicros =
      deps.estimatedCostMicros !== undefined &&
      Number.isFinite(deps.estimatedCostMicros) &&
      deps.estimatedCostMicros >= 0
        ? Math.floor(deps.estimatedCostMicros)
        : 0
    this.budgetTool = deps.budgetTool ?? 'goal_loop_continuation'
    this.onNotify = deps.onNotify
    this.sessionDomain = deps.sessionDomain
  }

  /**
   * Best-effort stop for a runaway session: `session.interrupt` when present,
   * `session.abort` fallback. Never throws.
   */
  private async stopRunawaySession(sessionID: string): Promise<void> {
    if (this.sessionDomain === undefined) return
    await interruptOrAbortSession(this.sessionDomain, sessionID)
  }

  /** The normalized config actually consumed by this runner. */
  getConfig(): GoalLoopConfig {
    return { ...this.config }
  }

  sessionState(sessionID: string): GoalLoopSessionState {
    const state = this.sessions.get(sessionID)
    if (state === undefined) {
      return { inFlight: false, noDiffStreak: 0, sameErrorStreak: 0 }
    }
    return {
      ...(state.stoppedReason !== undefined ? { stoppedReason: state.stoppedReason } : {}),
      ...(state.awaitingCheckpointId !== undefined
        ? { awaitingCheckpointId: state.awaitingCheckpointId }
        : {}),
      inFlight: state.inFlight,
      noDiffStreak: state.noDiffStreak,
      sameErrorStreak: state.sameErrorStreak,
    }
  }

  /**
   * Create (or reuse) the session's active goal. Returns undefined when the
   * loop is disabled — the fail-safe default writes nothing.
   */
  async start(sessionID: string, objective: string): Promise<Goal | undefined> {
    if (!this.config.enabled || this.disposed) return undefined
    const existing = await this.store.load(sessionID)
    if (existing !== undefined && existing.status !== 'done') return existing
    const now = this.now()
    const goal: Goal = {
      id: goalLoopGoalId(sessionID),
      sessionID,
      objective,
      status: 'in_progress',
      createdAt: now,
      updatedAt: now,
      continuationCount: 0,
    }
    await this.store.save(goal)
    return goal
  }

  /** Manual stop for one session (clears any coalesced cooldown tick). */
  stop(sessionID: string, reason = 'manual'): void {
    const state = this.stateFor(sessionID)
    state.stoppedReason = reason
    this.clearPending(state)
  }

  /** Clear stop/pause/awaiting/stagnation state so signals tick again. */
  resetSession(sessionID: string): void {
    const state = this.stateFor(sessionID)
    this.clearPending(state)
    state.stoppedReason = undefined
    state.awaitingCheckpointId = undefined
    state.awaitingNoStore = false
    state.noDiffStreak = 0
    state.sameErrorStreak = 0
    state.lastError = undefined
    state.lastRunAt = undefined
  }

  /** Cancel every pending timer; later signals report `stopped/disposed`. */
  dispose(): void {
    this.disposed = true
    for (const state of this.sessions.values()) this.clearPending(state)
  }

  /**
   * The signal seam. Plugin wiring calls this ONLY for
   * `session.execution.succeeded`. Any other type (notably `session.idle`)
   * is rejected untouched — the runner never depends on idle delivery.
   */
  async handleExecutionSucceeded(signal: ExecutionSucceededSignal): Promise<GoalLoopTickResult> {
    if (signal.type !== 'session.execution.succeeded') {
      return {
        status: 'skipped',
        sessionID: signal.sessionID,
        reason: 'not_execution_succeeded',
        continuationCount: await this.countFor(signal.sessionID),
      }
    }
    return this.tick(signal.sessionID)
  }

  /** Alias matching the host handler naming used by the todo enforcer. */
  onExecutionSucceeded(signal: ExecutionSucceededSignal): Promise<GoalLoopTickResult> {
    return this.handleExecutionSucceeded(signal)
  }

  private stateFor(sessionID: string): MutableSessionState {
    let state = this.sessions.get(sessionID)
    if (state === undefined) {
      state = {
        stoppedReason: undefined,
        awaitingCheckpointId: undefined,
        awaitingNoStore: false,
        inFlight: false,
        pendingTimer: undefined,
        lastRunAt: undefined,
        noDiffStreak: 0,
        sameErrorStreak: 0,
        lastError: undefined,
      }
      this.sessions.set(sessionID, state)
    }
    return state
  }

  private clearPending(state: MutableSessionState): void {
    if (state.pendingTimer !== undefined) {
      this.timers.clearTimeout(state.pendingTimer)
      state.pendingTimer = undefined
    }
  }

  private async countFor(sessionID: string): Promise<number> {
    try {
      const goal = await this.store.load(sessionID)
      return goal?.continuationCount ?? 0
    } catch {
      return 0
    }
  }

  /** True when a human has approved the pending checkpoint for this halt. */
  private approvalPending(state: MutableSessionState): boolean {
    if (state.awaitingNoStore) return true
    if (state.awaitingCheckpointId === undefined) return false
    if (this.approvalStore === undefined) return true
    const checkpoint = this.approvalStore.getById(state.awaitingCheckpointId, this.now())
    if (checkpoint !== undefined && checkpoint.status === 'approved') {
      state.awaitingCheckpointId = undefined
      return false
    }
    return true
  }

  private async tick(
    sessionID: string,
    opts: { fromTimer?: boolean } = {},
  ): Promise<GoalLoopTickResult> {
    const base = { sessionID }
    if (this.disposed) {
      return {
        ...base,
        status: 'stopped',
        reason: 'disposed',
        continuationCount: await this.countFor(sessionID),
      }
    }
    if (!this.config.enabled) {
      return { ...base, status: 'disabled', continuationCount: await this.countFor(sessionID) }
    }
    const state = this.stateFor(sessionID)
    if (state.stoppedReason !== undefined) {
      return {
        ...base,
        status: 'stopped',
        reason: state.stoppedReason,
        continuationCount: await this.countFor(sessionID),
      }
    }
    if (state.awaitingCheckpointId !== undefined || state.awaitingNoStore) {
      if (this.approvalPending(state)) {
        return {
          ...base,
          status: 'halted_awaiting_approval',
          reason: 'awaiting_approval',
          ...(state.awaitingCheckpointId !== undefined
            ? { checkpointId: state.awaitingCheckpointId }
            : {}),
          continuationCount: await this.countFor(sessionID),
        }
      }
    }
    if (state.inFlight) {
      return {
        ...base,
        status: 'skipped_in_flight',
        continuationCount: await this.countFor(sessionID),
      }
    }

    const now = this.now()
    if (
      opts.fromTimer !== true &&
      state.lastRunAt !== undefined &&
      now - state.lastRunAt < this.config.cooldownMs
    ) {
      this.scheduleCooldownTick(sessionID, state, this.config.cooldownMs - (now - state.lastRunAt))
      return {
        ...base,
        status: 'skipped_cooldown',
        continuationCount: await this.countFor(sessionID),
      }
    }

    const goal = await this.store.load(sessionID)
    if (goal === undefined || goal.status === 'done') {
      return {
        ...base,
        status: 'no_active_goal',
        reason: goal?.status === 'done' ? 'goal_done' : 'no_goal',
        continuationCount: goal?.continuationCount ?? 0,
      }
    }
    if (goal.continuationCount >= this.config.maxContinuations) {
      state.stoppedReason = 'max_continuations'
      this.clearPending(state)
      return {
        ...base,
        status: 'stopped',
        reason: 'max_continuations',
        continuationCount: goal.continuationCount,
      }
    }

    // Budget first: reserve through the single gate owner before any work.
    let reservationId: string | undefined
    if (this.policyGate !== undefined) {
      const reserved = this.policyGate.reserveToolCall({
        sessionID,
        tool: this.budgetTool,
        estimatedCostMicros: this.estimatedCostMicros,
      })
      if (!reserved.ok) {
        state.stoppedReason = `budget_denied:${reserved.reason}`
        return {
          ...base,
          status: 'paused_budget',
          reason: state.stoppedReason,
          continuationCount: goal.continuationCount,
        }
      }
      reservationId = reserved.reservationId
      if (reserved.notifyThresholds.length > 0) {
        this.onNotify?.({
          sessionID,
          thresholds: reserved.notifyThresholds,
          reason: 'budget_soft_threshold',
        })
      }
    }

    state.inFlight = true
    state.lastRunAt = now
    let finalized = false
    const releaseReservation = (): void => {
      if (!finalized && reservationId !== undefined && this.policyGate !== undefined) {
        finalized = true
        this.policyGate.releaseToolCall(reservationId)
      }
    }
    const settleReservation = (actualMicros: number): void => {
      if (!finalized && reservationId !== undefined && this.policyGate !== undefined) {
        finalized = true
        this.policyGate.settleToolCall(reservationId, actualMicros)
      }
    }

    try {
      const outcome = await this.runHandlerWithWallClock(sessionID, goal)
      if (outcome === TIMED_OUT) {
        releaseReservation()
        await this.stopRunawaySession(sessionID)
        const counted = await this.recordCycle(
          sessionID,
          goal,
          { error: 'wall_clock_timeout' },
          state,
        )
        return {
          ...base,
          status: 'timeout',
          reason: counted.stoppedReason ?? 'wall_clock_timeout',
          continuationCount: counted.goal.continuationCount,
        }
      }

      const resolved: ContinuationOutcome = outcome ?? {}

      // Unattended destructive proposals gate on a PR13 checkpoint BEFORE
      // the loop continues. A PolicyGate grant is not consulted here.
      const proposal = resolved.proposedAction
      if (proposal !== undefined && this.unattended) {
        const halt = this.gateProposal(sessionID, proposal, state)
        settleReservation(resolved.actualCostMicros ?? this.estimatedCostMicros)
        const counted = await this.recordCycle(sessionID, goal, resolved, state, {
          skipStagnation: true,
        })
        if (halt !== null) {
          return {
            ...base,
            status: 'halted_awaiting_approval',
            reason: 'awaiting_approval',
            ...(halt.checkpointId !== undefined ? { checkpointId: halt.checkpointId } : {}),
            continuationCount: counted.goal.continuationCount,
          }
        }
        // Approved already (or attended): fall through to normal recording.
        return this.finishCounted(sessionID, counted, state)
      }

      settleReservation(resolved.actualCostMicros ?? this.estimatedCostMicros)
      const counted = await this.recordCycle(sessionID, goal, resolved, state)
      return this.finishCounted(sessionID, counted, state)
    } finally {
      state.inFlight = false
    }
  }

  private finishCounted(
    sessionID: string,
    counted: { goal: Goal },
    state: MutableSessionState,
  ): GoalLoopTickResult {
    if (counted.goal.status === 'done') {
      return { sessionID, status: 'done', continuationCount: counted.goal.continuationCount }
    }
    if (state.stoppedReason !== undefined) {
      return {
        sessionID,
        status: 'stopped',
        reason: state.stoppedReason,
        continuationCount: counted.goal.continuationCount,
      }
    }
    return { sessionID, status: 'continued', continuationCount: counted.goal.continuationCount }
  }

  /**
   * Mint (or reuse) the pending checkpoint for a destructive proposal.
   * Returns null when the proposal may proceed (already approved).
   */
  private gateProposal(
    sessionID: string,
    proposal: ProposedAction,
    state: MutableSessionState,
  ): { checkpointId?: string } | null {
    const actionHash = computeActionHash({
      kind: 'goal-loop-proposed-action',
      sessionID,
      tool: proposal.tool,
      risk: proposal.risk,
      payload: proposal.payload ?? null,
    })
    if (this.approvalStore === undefined) {
      // Fail closed: no store means no human can ever approve — halt.
      state.awaitingNoStore = true
      return {}
    }
    const existing = this.approvalStore.findBySessionAndHash(sessionID, actionHash, this.now())
    if (existing !== undefined && existing.status === 'approved') return null
    const checkpoint = this.approvalStore.createPendingCheckpoint({
      sessionID,
      actionHash,
      tool: proposal.tool,
      stepKey: `goal-loop:${sessionID}`,
      now: this.now(),
    })
    state.awaitingCheckpointId = checkpoint.id
    return { checkpointId: checkpoint.id }
  }

  /**
   * Persist one counted cycle and update stagnation streaks. The streak
   * rules: a measured empty diff (`changedFiles: []` / empty hash) is a
   * no-diff cycle; an unmeasured diff (handler reported neither field) is
   * neutral and never counts toward stagnation. Same-error streaks key on
   * the exact error string.
   */
  private async recordCycle(
    sessionID: string,
    goal: Goal,
    outcome: ContinuationOutcome,
    state: MutableSessionState,
    opts: { skipStagnation?: boolean } = {},
  ): Promise<{ goal: Goal; stoppedReason?: string }> {
    const next: Goal = {
      ...goal,
      status: outcome.done === true ? 'done' : goal.status,
      updatedAt: this.now(),
      continuationCount: goal.continuationCount + 1,
    }
    await this.store.save(next)
    if (opts.skipStagnation === true || outcome.done === true) return { goal: next }

    let stoppedReason: string | undefined
    if (outcome.error !== undefined && outcome.error !== '') {
      if (outcome.error === state.lastError) {
        state.sameErrorStreak += 1
      } else {
        state.lastError = outcome.error
        state.sameErrorStreak = 1
      }
      if (state.sameErrorStreak >= STAGNATION_LIMIT) stoppedReason = 'stagnation_same_error'
    } else {
      state.lastError = undefined
      state.sameErrorStreak = 0
    }

    const diffMeasured = outcome.changedFiles !== undefined || outcome.fileDiffHash !== undefined
    if (diffMeasured) {
      const signature =
        outcome.fileDiffHash ??
        (outcome.changedFiles !== undefined && outcome.changedFiles.length > 0
          ? outcome.changedFiles.join('\n')
          : '')
      if (signature === '') {
        state.noDiffStreak += 1
        if (state.noDiffStreak >= STAGNATION_LIMIT && stoppedReason === undefined) {
          stoppedReason = 'stagnation_no_diff'
        }
      } else {
        state.noDiffStreak = 0
      }
    }

    if (stoppedReason !== undefined) {
      state.stoppedReason = stoppedReason
      this.clearPending(state)
      if (stoppedReason.startsWith('stagnation_')) {
        await this.stopRunawaySession(sessionID)
      }
      return { goal: next, stoppedReason }
    }
    return { goal: next }
  }

  private scheduleCooldownTick(
    sessionID: string,
    state: MutableSessionState,
    remainingMs: number,
  ): void {
    if (state.pendingTimer !== undefined || this.disposed) return
    const handle = this.timers.setTimeout(
      () => {
        state.pendingTimer = undefined
        void this.tick(sessionID, { fromTimer: true }).catch(() => {})
      },
      Math.max(0, remainingMs),
    )
    state.pendingTimer = handle
    unrefHandle(handle)
  }

  private async runHandlerWithWallClock(
    sessionID: string,
    goal: Goal,
  ): Promise<ContinuationOutcome | undefined | typeof TIMED_OUT> {
    let timerHandle: unknown
    let timedOut = false
    const timeoutPromise = new Promise<typeof TIMED_OUT>((resolve) => {
      timerHandle = this.timers.setTimeout(() => {
        timedOut = true
        resolve(TIMED_OUT)
      }, this.wallClockMs)
      unrefHandle(timerHandle)
    })
    const handlerPromise = (async (): Promise<ContinuationOutcome | undefined> => {
      try {
        return await this.onContinuation({
          sessionID,
          goal,
          continuationNumber: goal.continuationCount + 1,
        })
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) }
      }
    })()
    const raced = await Promise.race([handlerPromise, timeoutPromise])
    if (timerHandle !== undefined) this.timers.clearTimeout(timerHandle)
    void timedOut
    return raced
  }
}

const TIMED_OUT = Symbol('goal-loop-wall-clock-timeout')
