/**
 * Observability helpers for the OpenCode V2 TUI.
 *
 * Everything here is pure and fail-open: the host publishes several token
 * shapes across `session.stats`, messages and the local cost ledger, and
 * `data.job` / `prompt.hints` are experimental or config-owned surfaces that
 * older hosts do not expose. Missing data returns `null` (or the conservative
 * default) instead of inventing zeros, so callers can omit the row safely.
 */

export const RUNNING_JOBS_CEILING = 3

export type NormalizedTokenCounters = {
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
}

export type SessionStatsTelemetry = {
  cost: number | null
  cacheHit: number | null
  subagentCount: number | null
  subagentSpend: number | null
  tokens: NormalizedTokenCounters | null
}

export type SubagentSpendInput = {
  rootID?: string | null
  rootCost?: unknown
  children?: readonly unknown[] | null
  familyTotal?: unknown
  statsSubagentSpend?: unknown
}

export type RunningJobView = {
  id: string
  kind: string
  label: string
}

export type RunningJobsView = {
  count: number
  items: RunningJobView[]
  hidden: number
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function finiteNonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function firstNumber(
  record: Record<string, unknown> | undefined,
  keys: readonly string[],
): number | null {
  if (!record) return null
  for (const key of keys) {
    const value = finiteNonNegative(record[key])
    if (value !== null) return value
  }
  return null
}

function firstString(
  record: Record<string, unknown> | undefined,
  keys: readonly string[],
): string | null {
  if (!record) return null
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return null
}

/** Accept either a raw token object or a stats payload carrying `tokens`. */
function tokenRecord(value: unknown): Record<string, unknown> | undefined {
  const record = asRecord(value)
  if (!record) return undefined
  if (record.tokens !== undefined) {
    const nested = asRecord(record.tokens)
    if (nested) return nested
  }
  return record
}

type TokenParts = {
  input: number | null
  output: number | null
  reasoning: number | null
  cacheRead: number | null
  cacheWrite: number | null
}

function extractTokenParts(value: unknown): TokenParts {
  const record = tokenRecord(value)
  const cache = asRecord(record?.cache)
  return {
    input: firstNumber(record, ['input', 'inputTokens', 'tokensInput']),
    output: firstNumber(record, ['output', 'outputTokens', 'tokensOutput']),
    reasoning: firstNumber(record, ['reasoning', 'reasoningTokens', 'tokensReasoning']),
    cacheRead:
      firstNumber(cache, ['read']) ??
      firstNumber(record, ['cacheRead', 'cacheReadTokens', 'cache_read', 'tokensCacheRead']),
    cacheWrite:
      firstNumber(cache, ['write']) ??
      firstNumber(record, ['cacheWrite', 'cacheWriteTokens', 'cache_write', 'tokensCacheWrite']),
  }
}

/** Normalize the token shapes the host publishes (message tokens, stats tokens,
 *  token-metrics counters and cost-data totals). Null when no counter exists. */
export function normalizeTokenCounters(value: unknown): NormalizedTokenCounters | null {
  const parts = extractTokenParts(value)
  if (
    parts.input === null &&
    parts.output === null &&
    parts.reasoning === null &&
    parts.cacheRead === null &&
    parts.cacheWrite === null
  ) {
    return null
  }
  return {
    input: parts.input ?? 0,
    output: parts.output ?? 0,
    reasoning: parts.reasoning ?? 0,
    cacheRead: parts.cacheRead ?? 0,
    cacheWrite: parts.cacheWrite ?? 0,
  }
}

/** Cache hit rate as a percentage: `cache.read / (input + cache.read)`. The
 *  denominator must be positive and both counters must be present, otherwise
 *  the ratio is meaningless and null is returned. Pure. */
export function cacheHitRate(tokens: unknown): number | null {
  const parts = extractTokenParts(tokens)
  if (parts.input === null || parts.cacheRead === null) return null
  const denominator = parts.input + parts.cacheRead
  if (!(denominator > 0)) return null
  return (parts.cacheRead / denominator) * 100
}

function explicitCacheHit(record: Record<string, unknown> | undefined): number | null {
  const value = firstNumber(record, [
    'cacheHitPercent',
    'cache_hit_percent',
    'cacheHit',
    'cache_hit',
  ])
  if (value === null) return null
  return value <= 100 ? value : null
}

function hasStatsFields(record: Record<string, unknown>): boolean {
  return [
    'cost',
    'costUSD',
    'tokens',
    'subagents',
    'subagentCount',
    'subagentSpend',
    'subagentCost',
    'subagentsCost',
    'models',
  ].some((key) => record[key] !== undefined)
}

/** Normalize one `session.stats` payload (or a wrapped `{ data }` response)
 *  defensively. Every field is optional; absent/malformed values stay null. */
export function normalizeSessionStats(result: unknown): SessionStatsTelemetry {
  const record = asRecord(result)
  const payload =
    record !== undefined
      ? hasStatsFields(record)
        ? record
        : (asRecord(record.data) ?? record)
      : undefined
  const tokens = normalizeTokenCounters(payload?.tokens ?? payload)
  const cacheHit =
    explicitCacheHit(payload) ?? cacheHitRate(payload?.tokens) ?? cacheHitRate(payload) ?? null
  const subagentRecord = asRecord(payload?.subagents)
  const subagentCount =
    firstNumber(payload, ['subagents', 'subagentCount']) ?? firstNumber(subagentRecord, ['count'])
  const subagentSpend =
    firstNumber(payload, ['subagentSpend', 'subagentCost', 'subagentsCost', 'subagent_spend']) ??
    firstNumber(subagentRecord, ['cost', 'spend']) ??
    null
  return {
    cost: firstNumber(payload, ['cost', 'costUSD']),
    cacheHit,
    subagentCount,
    subagentSpend,
    tokens,
  }
}

/** Spend attributed to delegated children. Prefers the sum of child session
 *  costs; when those are missing, falls back to the host footer's
 *  `familyTotal - rootCost`, then to an explicit stats field. Never returns a
 *  negative amount. Pure. */
export function computeSubagentSpend(input: SubagentSpendInput): number | null {
  const rootID = typeof input.rootID === 'string' ? input.rootID : ''
  const children = Array.isArray(input.children) ? input.children : []
  let childTotal = 0
  let foundChildCost = false
  for (const raw of children) {
    const child = asRecord(raw)
    if (!child) continue
    const id = typeof child.id === 'string' ? child.id : ''
    if (rootID !== '' && id === rootID) continue
    const cost = finiteNonNegative(child.cost)
    if (cost === null) continue
    childTotal += cost
    foundChildCost = true
  }
  if (foundChildCost) return childTotal

  const familyTotal = finiteNonNegative(input.familyTotal)
  const rootCost = finiteNonNegative(input.rootCost)
  if (familyTotal !== null && rootCost !== null) return Math.max(0, familyTotal - rootCost)

  const statsSpend = finiteNonNegative(input.statsSubagentSpend)
  if (statsSpend !== null) return statsSpend
  return null
}

function formatUSD(cost: number | null | undefined): string | null {
  const value = finiteNonNegative(cost)
  if (value === null) return null
  if (value === 0) return '$0.00'
  if (value >= 0.01) return `$${value.toFixed(2)}`
  const cents = value.toFixed(2)
  if (cents !== '0.00') return `$${cents}`
  const cents4 = value.toFixed(4)
  return cents4 === '0.0000' ? '<$0.0001' : `$${cents4}`
}

/** Context-block row for delegated spend. Zero/absent spend is omitted. Pure. */
export function formatSubagentSpendLine(
  spend: number | null | undefined,
  isPt = false,
): string | null {
  const value = finiteNonNegative(spend)
  if (value === null || value <= 0) return null
  const amount = formatUSD(value)
  if (amount === null) return null
  return `${isPt ? 'Subagentes' : 'Subagents'}: ${amount}`
}

/** Read running background jobs from the experimental `data.job.list(sessionID)`
 *  surface. Returns null when the API is absent, throws or returns a non-array
 *  so older hosts keep their current sidebar behavior without a crash. */
export function readRunningJobs(
  context: unknown,
  sessionID: unknown,
  ceiling = RUNNING_JOBS_CEILING,
): RunningJobsView | null {
  const id = typeof sessionID === 'string' ? sessionID.trim() : ''
  if (id === '') return null
  const data = asRecord(asRecord(context)?.data)
  const job = asRecord(data?.job)
  const list = job?.list
  if (typeof list !== 'function') return null
  let raw: unknown
  try {
    raw = (list as (sessionID: string) => unknown).call(job, id)
  } catch {
    return null
  }
  if (!Array.isArray(raw)) return null

  const all: RunningJobView[] = []
  for (const entry of raw) {
    const record = asRecord(entry)
    if (!record) continue
    const status = record.status
    if (typeof status === 'string' && status !== '' && status !== 'running') continue
    const kind = firstString(record, ['kind']) ?? 'job'
    const label =
      firstString(record, ['title', 'description', 'command', 'agent', 'path', 'model']) ??
      firstString(record, ['id']) ??
      kind
    const jobID = firstString(record, ['id']) ?? label
    all.push({ id: jobID, kind, label })
  }

  const limit = Math.max(0, Math.floor(finiteNonNegative(ceiling) ?? RUNNING_JOBS_CEILING))
  const items = all.slice(0, limit)
  return { count: all.length, items, hidden: all.length - items.length }
}

/** One job row: `<kind>: <label>`. Callers truncate to the sidebar width. Pure. */
export function formatRunningJobLine(job: RunningJobView): string {
  const kind = typeof job.kind === 'string' && job.kind.trim() !== '' ? job.kind.trim() : 'job'
  const label = typeof job.label === 'string' && job.label.trim() !== '' ? job.label.trim() : job.id
  return `${kind}: ${label}`
}

/** Running-jobs header/count line; null when there is nothing to show. Pure. */
export function formatRunningJobsSummary(
  view: RunningJobsView | null | undefined,
  isPt = false,
): string | null {
  const count = finiteNonNegative(view?.count)
  if (count === null || count <= 0) return null
  return isPt ? `Jobs: ${Math.round(count)} em execução` : `Jobs: ${Math.round(count)} running`
}

function readPath(root: Record<string, unknown> | undefined, path: readonly string[]): unknown {
  let current: unknown = root
  for (const key of path) {
    const record = asRecord(current)
    if (!record) return undefined
    try {
      current = record[key]
    } catch {
      return undefined
    }
  }
  return current
}

/** Honor the host's `prompt.hints` setting when it is exposed. The host config
 *  owns that flag (it is not duplicated in Pantheon's TUI prefs); when no
 *  exposed surface answers, the previous behavior (hints shown) is kept. */
export function resolvePromptHints(context: unknown, slotProps?: unknown): boolean {
  const candidates: unknown[] = [
    readPath(asRecord(slotProps), ['hints']),
    readPath(asRecord(context), ['prompt', 'hints']),
    readPath(asRecord(context), ['config', 'prompt', 'hints']),
    readPath(asRecord(context), ['ui', 'prompt', 'hints']),
    readPath(asRecord(context), ['options', 'prompt', 'hints']),
    readPath(asRecord(context), ['app', 'prompt', 'hints']),
    readPath(asRecord(context), ['app', 'config', 'prompt', 'hints']),
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'boolean') return candidate
  }
  return true
}
