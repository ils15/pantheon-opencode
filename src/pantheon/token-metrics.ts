/**
 * Token Metrics — Per-agent, per-phase, and per-session token measurement tracking.
 *
 * Pure TypeScript, zero external dependencies. Tracks token usage across
 * sessions, agents, and workflow phases (including fast-path vs deep-track)
 * for observability, budget enforcement, and ablation evaluation.
 *
 * @module token-metrics
 */

export interface TokenUsageInput {
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  totalTokens?: number
}

export interface NormalizedTokenUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly totalTokens: number
}

export interface TokenMetricRecordInput {
  sessionId: string
  agent: string
  phase: string
  model?: string
  workflow?: 'fast-path' | 'deep-track'
  timestamp?: number
  usage: TokenUsageInput
}

export interface TokenMetricEntry {
  readonly id: string
  readonly sessionId: string
  readonly agent: string
  readonly phase: string
  readonly model?: string
  readonly workflow?: 'fast-path' | 'deep-track'
  readonly timestamp: number
  readonly usage: NormalizedTokenUsage
}

export interface TokenBucket {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  totalTokens: number
  turns: number
}

export interface SessionTokenSummary {
  readonly sessionId: string
  readonly totals: TokenBucket
  readonly byAgent: Readonly<Record<string, TokenBucket>>
  readonly byPhase: Readonly<Record<string, TokenBucket>>
  readonly byAgentPhase: Readonly<Record<string, TokenBucket>>
  readonly entries: readonly TokenMetricEntry[]
}

export interface AggregateTokenSummary {
  readonly totals: TokenBucket
  readonly bySession: Readonly<Record<string, TokenBucket>>
  readonly byAgent: Readonly<Record<string, TokenBucket>>
  readonly byPhase: Readonly<Record<string, TokenBucket>>
}

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0
  return Math.floor(value)
}

function normalizeLabel(value: string, fallback: string): string {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : fallback
}

function emptyBucket(): TokenBucket {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
    turns: 0,
  }
}

function addToBucket(bucket: TokenBucket, usage: NormalizedTokenUsage): void {
  bucket.inputTokens += usage.inputTokens
  bucket.outputTokens += usage.outputTokens
  bucket.cacheReadTokens += usage.cacheReadTokens
  bucket.cacheWriteTokens += usage.cacheWriteTokens
  bucket.totalTokens += usage.totalTokens
  bucket.turns += 1
}

function accumulateRecord(
  map: Record<string, TokenBucket>,
  key: string,
  usage: NormalizedTokenUsage,
): void {
  if (!map[key]) {
    map[key] = emptyBucket()
  }
  addToBucket(map[key], usage)
}

/**
 * Normalize raw token usage numbers, clamping invalid/negative values to zero
 * and computing `totalTokens` when omitted.
 */
export function normalizeTokenUsage(usage: TokenUsageInput): NormalizedTokenUsage {
  const inputTokens = sanitizeCount(usage.inputTokens)
  const outputTokens = sanitizeCount(usage.outputTokens)
  const cacheReadTokens = sanitizeCount(usage.cacheReadTokens)
  const cacheWriteTokens = sanitizeCount(usage.cacheWriteTokens)
  const computedTotal = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens
  const explicitTotal =
    usage.totalTokens !== undefined ? sanitizeCount(usage.totalTokens) : computedTotal

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens: Math.max(computedTotal, explicitTotal),
  }
}

/**
 * Tracks token usage per agent, per phase, and per session.
 */
export class TokenMetricsTracker {
  private readonly entries: TokenMetricEntry[] = []
  private sequence = 0

  record(input: TokenMetricRecordInput): TokenMetricEntry {
    this.sequence += 1
    const entry: TokenMetricEntry = {
      id: `tm-${this.sequence}`,
      sessionId: normalizeLabel(input.sessionId, 'default'),
      agent: normalizeLabel(input.agent, 'unknown'),
      phase: normalizeLabel(input.phase, 'unspecified'),
      ...(input.model !== undefined ? { model: input.model.trim() } : {}),
      ...(input.workflow !== undefined ? { workflow: input.workflow } : {}),
      timestamp:
        typeof input.timestamp === 'number' && Number.isFinite(input.timestamp)
          ? input.timestamp
          : Date.now(),
      usage: normalizeTokenUsage(input.usage),
    }
    this.entries.push(entry)
    return entry
  }

  getSessionSummary(sessionId: string): SessionTokenSummary {
    const normalizedSession = normalizeLabel(sessionId, 'default')
    const sessionEntries = this.entries.filter((entry) => entry.sessionId === normalizedSession)
    const totals = emptyBucket()
    const byAgent: Record<string, TokenBucket> = {}
    const byPhase: Record<string, TokenBucket> = {}
    const byAgentPhase: Record<string, TokenBucket> = {}

    for (const entry of sessionEntries) {
      addToBucket(totals, entry.usage)
      accumulateRecord(byAgent, entry.agent, entry.usage)
      accumulateRecord(byPhase, entry.phase, entry.usage)
      accumulateRecord(byAgentPhase, `${entry.agent}:${entry.phase}`, entry.usage)
    }

    return {
      sessionId: normalizedSession,
      totals,
      byAgent,
      byPhase,
      byAgentPhase,
      entries: sessionEntries,
    }
  }

  getAgentTotals(agent: string, sessionId?: string): TokenBucket {
    const normalizedAgent = normalizeLabel(agent, 'unknown')
    const normalizedSession =
      sessionId !== undefined ? normalizeLabel(sessionId, 'default') : undefined
    const bucket = emptyBucket()
    for (const entry of this.entries) {
      if (entry.agent !== normalizedAgent) continue
      if (normalizedSession !== undefined && entry.sessionId !== normalizedSession) continue
      addToBucket(bucket, entry.usage)
    }
    return bucket
  }

  getPhaseTotals(phase: string, sessionId?: string): TokenBucket {
    const normalizedPhase = normalizeLabel(phase, 'unspecified')
    const normalizedSession =
      sessionId !== undefined ? normalizeLabel(sessionId, 'default') : undefined
    const bucket = emptyBucket()
    for (const entry of this.entries) {
      if (entry.phase !== normalizedPhase) continue
      if (normalizedSession !== undefined && entry.sessionId !== normalizedSession) continue
      addToBucket(bucket, entry.usage)
    }
    return bucket
  }

  getAllSessions(): SessionTokenSummary[] {
    const sessionIds = Array.from(new Set(this.entries.map((entry) => entry.sessionId))).sort()
    return sessionIds.map((sessionId) => this.getSessionSummary(sessionId))
  }

  getAggregateSummary(): AggregateTokenSummary {
    const totals = emptyBucket()
    const bySession: Record<string, TokenBucket> = {}
    const byAgent: Record<string, TokenBucket> = {}
    const byPhase: Record<string, TokenBucket> = {}

    for (const entry of this.entries) {
      addToBucket(totals, entry.usage)
      accumulateRecord(bySession, entry.sessionId, entry.usage)
      accumulateRecord(byAgent, entry.agent, entry.usage)
      accumulateRecord(byPhase, entry.phase, entry.usage)
    }

    return {
      totals,
      bySession,
      byAgent,
      byPhase,
    }
  }

  formatMarkdownReport(sessionId?: string): string {
    const scopeLabel = sessionId
      ? `Session ${normalizeLabel(sessionId, 'default')}`
      : 'All Sessions'
    const summary = sessionId ? this.getSessionSummary(sessionId) : this.getAggregateSummary()

    const renderRows = (map: Readonly<Record<string, TokenBucket>>) =>
      Object.entries(map)
        .sort(([, a], [, b]) => b.totalTokens - a.totalTokens)
        .map(
          ([key, bucket]) =>
            `| ${key} | ${bucket.turns} | ${bucket.inputTokens} | ${bucket.outputTokens} | ${bucket.cacheReadTokens} | ${bucket.totalTokens} |`,
        )

    const lines = [
      `## Token Metrics (${scopeLabel})`,
      '',
      `Total: ${summary.totals.totalTokens} tokens (${summary.totals.turns} turns; in=${summary.totals.inputTokens}, out=${summary.totals.outputTokens}, cacheRead=${summary.totals.cacheReadTokens})`,
      '',
      '### By Agent',
      '| Agent | Turns | Input | Output | Cache Read | Total |',
      '| :--- | ---: | ---: | ---: | ---: | ---: |',
      ...renderRows(summary.byAgent),
      '',
      '### By Phase',
      '| Phase | Turns | Input | Output | Cache Read | Total |',
      '| :--- | ---: | ---: | ---: | ---: | ---: |',
      ...renderRows(summary.byPhase),
    ]
    return lines.join('\n')
  }

  clear(sessionId?: string): void {
    if (sessionId === undefined) {
      this.entries.length = 0
      return
    }
    const normalizedSession = normalizeLabel(sessionId, 'default')
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      if (this.entries[i]?.sessionId === normalizedSession) {
        this.entries.splice(i, 1)
      }
    }
  }

  toJSON(): { entries: readonly TokenMetricEntry[] } {
    return { entries: [...this.entries] }
  }

  static fromJSON(data: { entries?: readonly TokenMetricEntry[] }): TokenMetricsTracker {
    const tracker = new TokenMetricsTracker()
    if (!Array.isArray(data.entries)) return tracker
    for (const entry of data.entries) {
      tracker.record({
        sessionId: entry.sessionId,
        agent: entry.agent,
        phase: entry.phase,
        model: entry.model,
        workflow: entry.workflow,
        timestamp: entry.timestamp,
        usage: entry.usage,
      })
    }
    return tracker
  }
}

export function createTokenMetricsTracker(): TokenMetricsTracker {
  return new TokenMetricsTracker()
}
