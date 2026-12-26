/**
 * Pantheon Event Bus (pantheon-bus) — In-memory reactive event system.
 *
 * Eliminates disk I/O and polling loops for inter-agent communication,
 * background job tracking, and reactive verification.
 *
 * Process-global singleton anchored in globalThis.__pantheonSharedBus,
 * matching the dual-plugin deduplication architecture in active-workers.ts.
 *
 * Pure TypeScript — zero external dependencies.
 *
 * @module bus
 */

import type { TraceContext } from './otel-exporter.ts'

/**
 * Additive W3C trace-context fields mirrored onto applicable event payloads
 * (see `otel-exporter.ts`). Optional-only: existing event shapes are unchanged.
 */
export interface TraceContextEventFields {
  readonly traceId?: string | undefined
  readonly spanId?: string | undefined
  readonly parentSpanId?: string | undefined
  readonly traceparent?: string | undefined
}

export type { TraceContext }

export interface JobEventPayload extends TraceContextEventFields {
  readonly taskID: string
  readonly alias: string
  readonly agent: string
  readonly timestamp: number
  readonly parentSessionID?: string | undefined
  readonly state?: string | undefined
  readonly resultSummary?: string | null | undefined
}

export interface ThemisReflexEventPayload {
  readonly taskID: string
  readonly agent: string
  readonly file: string
  readonly error: string
  readonly attempt: number
  readonly maxAttempts: number
  readonly timestamp: number
  readonly resolved?: boolean | undefined
}

export interface ExecutionReceiptPayload extends TraceContextEventFields {
  readonly receiptId: string
  readonly taskID: string
  readonly agent: string
  readonly status: 'VERIFIED' | 'UNVERIFIED' | 'FAILED'
  readonly files: ReadonlyArray<{
    readonly path: string
    readonly hash: string
    readonly sizeBytes: number
  }>
  readonly testSlice?:
    | { readonly command: string; readonly exitCode: number; readonly durationMs: number }
    | undefined
  readonly timestamp: number
  readonly signature: string
}

export interface LspDiagnosticEventPayload {
  readonly file: string
  readonly source: 'typescript' | 'pyright' | 'lsp-stdio' | 'lsp-tcp' | 'biome'
  readonly count: number
  readonly errors: number
  readonly timestamp: number
}

export interface ReviewVerdictEventPayload {
  readonly verdict: 'APPROVE' | 'APPROVE_WITH_NOTES' | 'BLOCK'
  readonly targetAgent: string
  readonly sessionID?: string
  readonly summary: string
  readonly findingsCount: number
  readonly timestamp: number
  readonly controlMode?: 'autonomous' | 'external'
  readonly remediationState?:
    | 'verdict_recorded'
    | 'fix_requested'
    | 'start_confirmed'
    | 'dispatch_failed'
    | 'cap_exhausted'
  readonly reviewId?: string
  readonly eventId?: string
  readonly attemptId?: string
  readonly contentDigest?: string
  readonly expectedRevision?: string
  readonly reviewedRevision?: string
  readonly canApprove?: boolean
  readonly intentMismatch?: boolean
  readonly blockReason?: string
}

export interface StepRollbackEventPayload extends TraceContextEventFields {
  readonly stepKey: string
  readonly reason: string
  readonly restoredTree: string
  readonly success: boolean
  readonly timestamp: number
}

/** A `pending` step whose last unmet dependency just completed (S1). */
export interface StepUnlockedEventPayload extends TraceContextEventFields {
  readonly stepKey: string
  readonly unlockedBy: string
  readonly dependsOn: readonly string[]
  readonly timestamp: number
}

/** A step forced into `blocked` by an unmet/rolled-back dependency (S1). */
export interface StepBlockedEventPayload extends TraceContextEventFields {
  readonly stepKey: string
  readonly blockedBy: readonly string[]
  readonly reason: string
  readonly cascadeReason?: string | undefined
  readonly timestamp: number
}

/** An ephemeral branch was merged (D05/D06) or discarded (S3). */
export interface StepMergeEventPayload extends TraceContextEventFields {
  readonly stepKey: string
  readonly branch: string
  readonly baseHead: string
  readonly head: string
  readonly mode: 'apply' | 'discard'
  readonly mergeTree?: string | undefined
  readonly mergedAt?: string | undefined
  readonly committed?: boolean | undefined
  readonly commit?: string | undefined
  readonly discarded?: boolean | undefined
  readonly timestamp: number
}

export interface ReproductionGateEventPayload extends TraceContextEventFields {
  readonly stepKey: string
  readonly agent: string
  readonly tool: string
  readonly allowed: boolean
  readonly timestamp: number
}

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

export interface BoardMessageEventPayload {
  readonly seq: number
  readonly channel: string
  readonly threadId: string
  readonly from: string
  readonly mentions: readonly string[]
  readonly replyToSeq?: number
  readonly tag?: BoardMessageTag
  readonly stepKey?: string
  readonly summary: string
  readonly timestamp: number
}

export interface WorkerStalledEventPayload {
  readonly taskID: string
  readonly alias: string
  readonly agent: string
  readonly parentSessionID: string
  readonly reason: 'no_progress' | 'quota_exhausted'
  readonly idleMs: number
  readonly attempt: number
  readonly stepKey?: string
  readonly timestamp: number
}

/** A worker was not started: a limit was reached or its files have an owner. */
export interface WorkerRefusedEventPayload {
  readonly agent: string
  readonly missionID: string
  readonly code:
    | 'mission_paused'
    | 'worker_limit'
    | 'worker_depth'
    | 'worker_cost_limit'
    | 'owned_files_taken'
  readonly message: string
  readonly stepKey?: string
  readonly timestamp: number
}

export interface EphemeralWorkerEventPayload extends TraceContextEventFields {
  readonly workerId: string
  readonly role: string
  readonly baseAgent: string
  readonly stepKey: string
  readonly action: 'spawned' | 'completed' | 'failed' | 'cleaned'
  readonly sessionID?: string
  readonly worktreeDir?: string
  readonly seq?: number
  readonly timestamp: number
}

export interface SubagentLifecycleEventPayload extends TraceContextEventFields {
  readonly tool: string
  readonly agent: string
  readonly sessionID?: string
  readonly callID?: string
  readonly description?: string
  readonly status?: string
  readonly timestamp: number
}

/** A step dispatch finished (step-runner telemetry mirror; additive trace fields). */
export interface StepExecutedEventPayload extends TraceContextEventFields {
  readonly stepKey: string
  readonly agent: string
  readonly sessionID?: string | undefined
  readonly status: 'ok' | 'error'
  readonly durationMs: number
  readonly timestamp: number
}

export interface PantheonEventMap {
  'job:terminal': JobEventPayload
  'themis:reflex:discrepancy': ThemisReflexEventPayload
  'themis:reflex:resolved': ThemisReflexEventPayload
  'themis:reflex:escalated': ThemisReflexEventPayload
  'agent:execution:receipt': ExecutionReceiptPayload
  'lsp:diagnostics': LspDiagnosticEventPayload
  'review:verdict': ReviewVerdictEventPayload
  'step:rollback': StepRollbackEventPayload
  'step:unlocked': StepUnlockedEventPayload
  'step:blocked': StepBlockedEventPayload
  'step:merge': StepMergeEventPayload
  'step:executed': StepExecutedEventPayload
  'reproduction:gate': ReproductionGateEventPayload
  'board:message': BoardMessageEventPayload
  'worker:stalled': WorkerStalledEventPayload
  'worker:refused': WorkerRefusedEventPayload
  'ephemeral:worker': EphemeralWorkerEventPayload
  'subagent:start': SubagentLifecycleEventPayload
  'subagent:stop': SubagentLifecycleEventPayload
}

export type PantheonEventName = keyof PantheonEventMap

// biome-ignore lint/suspicious/noExplicitAny: internal heterogeneous event listener storage
type AnyListener = (payload: any) => void | Promise<void>

export class PantheonBus {
  private readonly listeners: Map<string, Set<AnyListener>> = new Map()

  /**
   * Register a persistent listener for an event.
   * Returns an unsubscribe callback for easy cleanup.
   */
  on<E extends PantheonEventName>(
    event: E,
    listener: (payload: PantheonEventMap[E]) => void | Promise<void>,
  ): () => void {
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(listener)
    return () => {
      set?.delete(listener)
      if (set?.size === 0) {
        this.listeners.delete(event)
      }
    }
  }

  /**
   * Register a one-shot listener that unregisters itself after firing once.
   */
  once<E extends PantheonEventName>(
    event: E,
    listener: (payload: PantheonEventMap[E]) => void | Promise<void>,
  ): () => void {
    const unsubscribe = this.on(event, (payload) => {
      unsubscribe()
      return listener(payload)
    })
    return unsubscribe
  }

  /**
   * Synchronously emit an event to all registered listeners.
   * Listener rejections are logged safely without throwing.
   */
  emit<E extends PantheonEventName>(event: E, payload: PantheonEventMap[E]): void {
    const set = this.listeners.get(event)
    if (!set || set.size === 0) return
    for (const listener of Array.from(set)) {
      try {
        const result = listener(payload)
        if (result instanceof Promise) {
          result.catch(() => {})
        }
      } catch {
        // Safe swallow: an in-memory listener crash must not fail the emitter
      }
    }
  }

  /**
   * Wait asynchronously for a specific event matching a predicate, with an optional timeout.
   */
  waitFor<E extends PantheonEventName>(
    event: E,
    predicate: (payload: PantheonEventMap[E]) => boolean,
    timeoutMs = 30_000,
  ): Promise<PantheonEventMap[E]> {
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | null = null
      let unsubscribe: (() => void) | null = null

      if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
        timer = setTimeout(() => {
          unsubscribe?.()
          reject(new Error(`Timed out waiting for bus event "${event}" after ${timeoutMs}ms`))
        }, timeoutMs)
      }

      unsubscribe = this.on(event, (payload) => {
        try {
          if (predicate(payload)) {
            if (timer) clearTimeout(timer)
            unsubscribe?.()
            resolve(payload)
          }
        } catch (err) {
          if (timer) clearTimeout(timer)
          unsubscribe?.()
          reject(err)
        }
      })
    })
  }

  /** Number of active listeners for a specific event or in total. */
  listenerCount(event?: PantheonEventName): number {
    if (event) {
      return this.listeners.get(event)?.size ?? 0
    }
    let total = 0
    for (const set of this.listeners.values()) {
      total += set.size
    }
    return total
  }

  /** Clear all listeners (primarily for unit tests). */
  clear(): void {
    this.listeners.clear()
  }
}

const BUS_KEY = '__pantheonSharedBus'

/**
 * Access the process-global PantheonBus singleton.
 */
export function getSharedBus(): PantheonBus {
  const host = globalThis as { [BUS_KEY]?: PantheonBus }
  if (host[BUS_KEY] instanceof PantheonBus) return host[BUS_KEY]
  const bus = new PantheonBus()
  host[BUS_KEY] = bus
  return bus
}
