/**
 * Worker watchdog — says so when a worker goes quiet.
 *
 * Reads the active workers every few seconds. A worker whose session has shown
 * no sign of life for a while (no text, no tool call), or that the provider is
 * refusing, gets an alert on the board and in the cockpit. Alerts back off and
 * stop after a few. A worker the host never tied to a session cannot be
 * observed, so it is never reported as stalled.
 *
 * @module pantheon/worker-watchdog
 */

import { type ActiveWorker, listActiveWorkers } from './active-workers.ts'
import { appendBoardMessage } from './board-messages.ts'
import { getSharedBus, type WorkerStalledEventPayload } from './bus.ts'

export interface WorkerWatchdogOptions {
  readonly workspaceDir?: string
  readonly checkIntervalMs?: number
  readonly stallThresholdMs?: number
  readonly toolThresholdMs?: number
  readonly baseBackoffMs?: number
  readonly maxAlertsPerWorker?: number
  readonly now?: () => number
}

interface AlertTracking {
  attempts: number
  lastAlertAt: number
  /** Activity seen when the alert went out; newer activity resets the count. */
  activityAt: number
}

const DEFAULT_CHECK_INTERVAL_MS = 15_000
const DEFAULT_STALL_THRESHOLD_MS = 5 * 60_000
/** A build or a test run may be silent for longer than a model turn. */
const DEFAULT_TOOL_THRESHOLD_MS = 15 * 60_000
const DEFAULT_BASE_BACKOFF_MS = 5 * 60_000
const DEFAULT_MAX_ALERTS = 3

export class WorkerWatchdog {
  private readonly workspaceDir: string | undefined
  private readonly checkIntervalMs: number
  private readonly stallThresholdMs: number
  private readonly toolThresholdMs: number
  private readonly baseBackoffMs: number
  private readonly maxAlerts: number
  private readonly now: () => number
  private readonly alerts = new Map<string, AlertTracking>()
  private timer: NodeJS.Timeout | undefined

  constructor(options: WorkerWatchdogOptions = {}) {
    this.workspaceDir = options.workspaceDir
    this.checkIntervalMs = options.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS
    this.stallThresholdMs = options.stallThresholdMs ?? DEFAULT_STALL_THRESHOLD_MS
    this.toolThresholdMs = options.toolThresholdMs ?? DEFAULT_TOOL_THRESHOLD_MS
    this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS
    this.maxAlerts = options.maxAlertsPerWorker ?? DEFAULT_MAX_ALERTS
    this.now = options.now ?? Date.now
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.checkOnce(), this.checkIntervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
    this.alerts.clear()
  }

  private stallReason(
    worker: ActiveWorker,
    idleMs: number,
  ): WorkerStalledEventPayload['reason'] | undefined {
    if (worker.providerError) return 'quota_exhausted'
    if (!worker.sessionID) return undefined
    const threshold = worker.toolSince ? this.toolThresholdMs : this.stallThresholdMs
    return idleMs >= threshold ? 'no_progress' : undefined
  }

  /** Look once and return the alerts sent. The board write never throws. */
  async checkOnce(): Promise<WorkerStalledEventPayload[]> {
    const now = this.now()
    const workers = listActiveWorkers(now)
    const alive = new Set(workers.map((worker) => worker.id))
    for (const id of this.alerts.keys()) if (!alive.has(id)) this.alerts.delete(id)

    const sent: WorkerStalledEventPayload[] = []
    for (const worker of workers) {
      const idleMs = Math.max(0, now - worker.lastActivityAt)
      const reason = this.stallReason(worker, idleMs)
      if (!reason) continue

      const seen = this.alerts.get(worker.id)
      const previous = seen && seen.activityAt === worker.lastActivityAt ? seen : undefined
      const attempts = previous?.attempts ?? 0
      if (attempts >= this.maxAlerts) continue
      if (previous && now - previous.lastAlertAt < this.baseBackoffMs * 2 ** (attempts - 1)) {
        continue
      }
      this.alerts.set(worker.id, {
        attempts: attempts + 1,
        lastAlertAt: now,
        activityAt: worker.lastActivityAt,
      })
      sent.push({
        taskID: worker.stepKey ?? worker.sessionID ?? worker.id,
        alias: worker.stepKey ?? worker.agent,
        agent: worker.agent,
        parentSessionID: worker.missionID,
        reason,
        idleMs,
        attempt: attempts + 1,
        ...(worker.stepKey ? { stepKey: worker.stepKey } : {}),
        timestamp: now,
      })
    }

    for (const alert of sent) {
      getSharedBus().emit('worker:stalled', alert)
      await this.postAlert(alert)
    }
    return sent
  }

  private async postAlert(alert: WorkerStalledEventPayload): Promise<void> {
    if (!this.workspaceDir) return
    const what =
      alert.reason === 'quota_exhausted'
        ? 'is being refused by the model provider'
        : `has shown no activity for ${Math.round(alert.idleMs / 60_000)} min`
    try {
      await appendBoardMessage(this.workspaceDir, {
        threadId: 'watchdog',
        from: 'watchdog',
        to: ['zeus'],
        tag: 'alert',
        body: `[alert] @zeus ${alert.agent} on ${alert.alias} ${what} (alert ${alert.attempt} of ${this.maxAlerts})`,
        ...(alert.stepKey ? { stepKey: alert.stepKey } : {}),
        timestamp: alert.timestamp,
      })
    } catch {
      /* the alert already reached the cockpit through the bus */
    }
  }
}

/** Start a watchdog for `workspaceDir`; the returned function stops it. */
export function wireWorkerWatchdog(
  workspaceDir: string,
  options: Omit<WorkerWatchdogOptions, 'workspaceDir'> = {},
): () => void {
  const watchdog = new WorkerWatchdog({ ...options, workspaceDir })
  watchdog.start()
  return () => watchdog.stop()
}
