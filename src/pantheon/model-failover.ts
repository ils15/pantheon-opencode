/**
 * Reserve models (`model-failover.ts`).
 *
 * When a provider is out of quota, down or refusing the account, the session
 * goes on with the next model of the list the user wrote, instead of waiting or
 * dying. Nothing here runs without that list, because another model means
 * another bill.
 *
 * The seam is OpenCode's `retry` session hook: it reports each failed attempt
 * with a typed error and lets a plugin decide the next one, and
 * `session.switchModel` called inside it applies to that next attempt. The idea
 * comes from Oh My OpenCode Slim's foreground fallback (MIT); the code is ours.
 *
 * @module pantheon/model-failover
 */

import { canonicalAgentName } from './agent-names.mjs'
import { validateModelRef } from './model-overrides.ts'
import {
  isRequiredRouteSessionReserved,
  switchUnreservedModel,
} from './required-route-reservation.ts'

export interface ReserveModel {
  readonly providerID: string
  readonly id: string
  readonly variant?: string
}

/** Reserves per agent; `*` serves the agents without a list of their own. */
export type ReserveModels = Readonly<Record<string, readonly ReserveModel[]>>

export interface FailedAttempt {
  readonly sessionID: string
  readonly agent?: string
  readonly model: ReserveModel
  readonly error: {
    readonly type?: string
    readonly message?: string
    readonly status?: number
    readonly retryAfterMs?: number
  }
  readonly attempt: number
  decision: { retry: false } | { retry: true; delay: number }
}

export interface ModelSwitch {
  readonly sessionID: string
  readonly agent: string
  readonly from: ReserveModel
  readonly to: ReserveModel
  readonly reason: FailureKind
  /** The original model is back after a rest. */
  readonly restored?: true
}

/**
 * - `spent`: this account cannot use the provider for now (quota, billing, auth).
 * - `busy`: the provider asks to wait (rate limit, overload).
 * - `down`: the call did not get through (5xx, network, timeout).
 * - `gone`: the provider does not serve this model.
 */
export type FailureKind = 'spent' | 'busy' | 'down' | 'gone'

const SPENT_RE =
  /quota|billing|credit|payment|balance|spending.?limit|usage.?limit|(?:weekly|monthly|daily|5-hour) limit|budget|allowance|unauthori[sz]ed|invalid.{0,12}api.?key|no auth/i
const BUSY_RE = /rate.?limit|too many requests|overloaded|concurrency|queue is full/i
const GONE_RE =
  /model.{0,60}(?:not found|not available|unavailable|not supported|does not exist|no longer|deprecated)|unknown model|unsupported model|end of life/i
const DOWN_RE =
  /timed? ?out|fetch failed|socket hang up|econn|enotfound|eai_again|bad gateway|service unavailable|internal server error|cannot connect/i

/** Why the attempt failed, or `undefined` when another model would not help. */
export function failureKind(error: FailedAttempt['error']): FailureKind | undefined {
  const type = error.type ?? ''
  const message = error.message ?? ''
  const status = error.status
  if (/content.?filter|context|abort|interrupt/i.test(type)) return undefined
  if (GONE_RE.test(message) && status !== 429) return 'gone'
  if (/quota|auth|budget|(?:go|free|chatgpt[\w-]*)-limit/i.test(type)) return 'spent'
  if (status === 401 || status === 402 || status === 403) return 'spent'
  if (status === 429 || /rate-limit/i.test(type)) return SPENT_RE.test(message) ? 'spent' : 'busy'
  if (status !== undefined && status >= 400 && status < 500 && status !== 408) {
    return SPENT_RE.test(message) && /quota|credit|billing|balance/i.test(message)
      ? 'spent'
      : undefined
  }
  if (BUSY_RE.test(message)) return 'busy'
  if ((status !== undefined && status >= 500) || status === 408) return 'down'
  if (/transport|timeout|internal/i.test(type) || DOWN_RE.test(message)) return 'down'
  return undefined
}

/** The host numbers the attempt to come, so a first failure reports 2. That one gets another try. */
const PATIENCE = 2
/** A provider that asks for a longer wait than this is treated as out. */
const LONGEST_WAIT_MS = 30_000
/** How long a model rests before a session goes back to it. */
export const REST_MS = 30 * 60_000
const SWITCH_DELAY_MS = 250
const MAX_SESSIONS = 256

const keyOf = (model: ReserveModel) => `${model.providerID}/${model.id}`
const same = (a: ReserveModel, b: ReserveModel) => keyOf(a) === keyOf(b)

function parseReserve(raw: unknown): ReserveModel | undefined {
  const entry = typeof raw === 'string' ? { model: raw } : (raw as Record<string, unknown> | null)
  const ref = entry?.model
  if (!validateModelRef(ref)) return undefined
  const slash = ref.indexOf('/')
  const variant = entry?.variant
  return {
    providerID: ref.slice(0, slash),
    id: ref.slice(slash + 1),
    ...(typeof variant === 'string' && variant ? { variant } : {}),
  }
}

/**
 * Read the plugin option `fallback_models`: a list for every agent, or lists per
 * agent id (`*` for the rest). An entry is `"provider/model"` or
 * `{ model, variant }`. Entries that are not a model reference are reported.
 */
export function resolveReserveModels(options: unknown): {
  readonly reserves: ReserveModels | undefined
  readonly invalid: readonly string[]
} {
  const raw = (options as { fallback_models?: unknown } | null | undefined)?.fallback_models
  if (raw === undefined || raw === null) return { reserves: undefined, invalid: [] }
  const lists = Array.isArray(raw) ? { '*': raw } : typeof raw === 'object' ? raw : { '*': [raw] }
  const invalid: string[] = []
  const reserves: Record<string, ReserveModel[]> = {}
  for (const [agent, list] of Object.entries(lists as Record<string, unknown>)) {
    const id = agent === '*' ? agent : canonicalAgentName(agent)
    const models: ReserveModel[] = []
    for (const item of Array.isArray(list) ? list : [list]) {
      const model = parseReserve(item)
      if (model) models.push(model)
      else invalid.push(`${agent}: ${JSON.stringify(item)}`)
    }
    // An empty list is a choice: this agent has no reserve.
    reserves[id] = models
  }
  return {
    reserves: Object.values(reserves).some((list) => list.length > 0) ? reserves : undefined,
    invalid,
  }
}

interface Descent {
  readonly original: ReserveModel
  current: ReserveModel
  readonly tried: Set<string>
  switchedAt: number
}

export interface ModelFailoverOptions {
  readonly reserves: ReserveModels
  readonly switchModel: (input: {
    readonly sessionID: string
    readonly model: ReserveModel
  }) => Promise<unknown>
  /** Models the host can call now. A reserve outside it would end the turn; `undefined` = unknown. */
  readonly availableModels?: () => Promise<readonly ReserveModel[] | undefined>
  /** Model the session uses now, to avoid undoing a choice the user made since. */
  readonly currentModel?: (sessionID: string) => Promise<ReserveModel | undefined>
  readonly onSwitch?: (change: ModelSwitch) => void
  readonly now?: () => number
}

export function createModelFailover(options: ModelFailoverOptions) {
  const now = options.now ?? Date.now
  const descents = new Map<string, Descent>()
  /** Providers and models known to be out, so new workers skip them in their own list. */
  const resting = new Map<string, number>()
  const isResting = (key: string) => (resting.get(key) ?? 0) > now()

  const reservesOf = (agent: string | undefined): readonly ReserveModel[] => {
    const id = canonicalAgentName((agent ?? '').toLowerCase())
    return options.reserves[id] ?? options.reserves['*'] ?? []
  }

  return {
    /** `retry` hook. Leaves the host's decision alone unless it switched the model. */
    async onRetry(event: FailedAttempt): Promise<void> {
      if (isRequiredRouteSessionReserved(event.sessionID)) return
      const reserves = reservesOf(event.agent)
      if (reserves.length === 0) return
      const kind = failureKind(event.error)
      if (!kind) return

      const wait = event.error.retryAfterMs ?? (event.decision.retry ? event.decision.delay : 0)
      const mayPass = (kind === 'busy' || kind === 'down') && event.decision.retry
      if (mayPass && event.attempt <= PATIENCE && wait <= LONGEST_WAIT_MS) return

      resting.set(kind === 'spent' ? event.model.providerID : keyOf(event.model), now() + REST_MS)
      const known = descents.get(event.sessionID)
      // A model picked by the user since the last switch starts a new descent.
      const descent =
        known && same(known.current, event.model)
          ? known
          : { original: event.model, current: event.model, tried: new Set<string>(), switchedAt: 0 }
      descent.tried.add(keyOf(event.model))
      const available = await options.availableModels?.().catch(() => undefined)
      const untried = reserves.filter(
        (model) =>
          !descent.tried.has(keyOf(model)) &&
          (!available || available.some((candidate) => same(candidate, model))),
      )
      // A resting one is still better than none: the list is the user's own.
      const next =
        untried.find((model) => !isResting(keyOf(model)) && !isResting(model.providerID)) ??
        untried[0]
      if (!next) return
      if (isRequiredRouteSessionReserved(event.sessionID)) return

      try {
        if (
          !(await switchUnreservedModel(event.sessionID, () =>
            options.switchModel({ sessionID: event.sessionID, model: next }),
          ))
        )
          return
      } catch {
        descent.tried.add(keyOf(next))
        return
      }
      const from = event.model
      descent.current = next
      descent.switchedAt = now()
      descents.delete(event.sessionID)
      descents.set(event.sessionID, descent)
      if (descents.size > MAX_SESSIONS) {
        const oldest = descents.keys().next().value
        if (oldest !== undefined) descents.delete(oldest)
      }
      event.decision = { retry: true, delay: SWITCH_DELAY_MS }
      options.onSwitch?.({
        sessionID: event.sessionID,
        agent: canonicalAgentName(event.agent ?? ''),
        from,
        to: next,
        reason: kind,
      })
    },

    /** After a turn that worked: go back to the first model once it has rested. */
    async onSuccess(sessionID: string): Promise<void> {
      if (isRequiredRouteSessionReserved(sessionID)) return
      const descent = descents.get(sessionID)
      if (!descent) return
      descent.tried.clear()
      if (now() - descent.switchedAt < REST_MS) return
      if (isResting(keyOf(descent.original)) || isResting(descent.original.providerID)) return
      try {
        const current = await options.currentModel?.(sessionID)
        if (isRequiredRouteSessionReserved(sessionID) || descents.get(sessionID) !== descent) return
        descents.delete(sessionID)
        if (!current || !same(current, descent.current)) return
        if (
          !(await switchUnreservedModel(sessionID, () =>
            options.switchModel({ sessionID, model: descent.original }),
          ))
        )
          return
      } catch {
        return
      }
      options.onSwitch?.({
        sessionID,
        agent: '',
        from: descent.current,
        to: descent.original,
        reason: 'busy',
        restored: true,
      })
    },

    forget(sessionID: string): void {
      descents.delete(sessionID)
    },
  }
}

export function describeSwitch(change: ModelSwitch): string {
  const to = keyOf(change.to)
  if (change.restored) return `Back on ${to}.`
  const why = {
    spent: 'is out of quota or refused the account',
    busy: 'keeps asking to wait',
    down: 'is not answering',
    gone: 'does not serve this model',
  }[change.reason]
  return `${change.agent ? `@${change.agent}` : 'The session'} went on with ${to}, because ${keyOf(change.from)} ${why}.`
}
