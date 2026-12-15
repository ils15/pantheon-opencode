/**
 * approval-checkpoint-store.ts — durable, hash-pinned, TTL'd human-approval
 * checkpoints (v2.8.0, PR13).
 *
 * Replaces the old volatile in-memory approval registry: a checkpoint minted
 * when a high-risk call is denied survives a process restart and is consumed
 * later (approve / edit / reject / respond) by the approval flow. The store
 * lives on disk at `.pantheon/ledger/approval-checkpoints.json` (versioned
 * schema v1) and is deliberately decoupled from any MCP/native-memory
 * persistence — its only dependency is the filesystem.
 *
 * Safety properties:
 *   - HASH-PINNED: a checkpoint binds (sessionID + actionHash). Consuming it
 *     from another session, or against a different action hash, DENIES.
 *   - TTL-BOUNDED: every checkpoint expires `ttlMs` after creation
 *     (default 15m); expired checkpoints deny consumption.
 *   - FAIL-CLOSED: a corrupt/unknown-version store file denies everything —
 *     reads return no approvals, mints are refused, loads throw
 *     `ApprovalCheckpointStoreCorruptError`. The corrupt file is never
 *     silently overwritten.
 *   - ATOMIC WRITES: temp file in the same directory + rename, so a crash
 *     mid-write never tears the store.
 *   - BOUNDED: global and per-session caps with oldest-first eviction.
 *
 * The approval overlay on a step is METADATA ONLY: a pending checkpoint
 * carries `blockedReason: 'awaiting_approval'`. The StepState union in
 * step-ledger.ts stays exactly five states — no sixth `awaiting_approval`
 * state is introduced here.
 *
 * @module pantheon/approval-checkpoint-store
 */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { resolveSharedPantheonRoot } from './tool-context.ts'

/** Persisted schema version of approval-checkpoints.json. */
export const APPROVAL_CHECKPOINT_SCHEMA_VERSION = 1

/** Default checkpoint lifetime: 15 minutes (same window the J1 gate always used). */
export const APPROVAL_CHECKPOINT_DEFAULT_TTL_MS = 15 * 60 * 1000

/** Global cap on retained checkpoints; oldest evicted beyond it. */
export const APPROVAL_CHECKPOINT_DEFAULT_MAX_ENTRIES = 512

/** Per-session cap on retained checkpoints; oldest evicted beyond it. */
export const APPROVAL_CHECKPOINT_DEFAULT_MAX_PER_SESSION = 64

/** Overlay reason stamped on pending checkpoints (metadata only — not a StepState). */
export const APPROVAL_BLOCKED_REASON = 'awaiting_approval' as const

export type ApprovalCheckpointStatus = 'pending' | 'approved' | 'rejected' | 'expired'

/** How a later consumer resumes (or answers) a consumed checkpoint. */
export type ApprovalResumeAction = 'approve' | 'edit' | 'reject' | 'respond'

export interface ApprovalCheckpoint {
  readonly id: string
  /** SHA-256 (full 64-hex) or a legacy marker hash12 (12-hex) bound to this call. */
  readonly actionHash: string
  readonly sessionID: string
  readonly stepKey?: string
  readonly tool?: string
  readonly callRef?: string
  readonly status: ApprovalCheckpointStatus
  readonly approver?: string
  readonly reason?: string
  readonly createdAt: number
  readonly expiresAt: number
  readonly resume?: ApprovalResumeAction
  /** Set only while pending: the step-ledger overlay is metadata, never a state. */
  readonly blockedReason?: typeof APPROVAL_BLOCKED_REASON
  readonly version: 1
}

export interface ApprovalCheckpointStoreOptions {
  /** Explicit store file. Wins over env and workspace derivation. */
  readonly filePath?: string
  /** Workspace whose `.pantheon/ledger/` holds the store (shared-root aware). */
  readonly workspaceDir?: string
  /** Checkpoint lifetime in ms. Default: env or 15m. */
  readonly ttlMs?: number
  /** Global retained-entry cap. Default: env or 512. */
  readonly maxEntries?: number
  /** Per-session retained-entry cap. Default: env or 64. */
  readonly maxPerSession?: number
}

export interface CreatePendingCheckpointInput {
  readonly sessionID: string
  readonly actionHash: string
  readonly stepKey?: string
  readonly tool?: string
  readonly callRef?: string
  readonly ttlMs?: number
  readonly now?: number
}

export interface ConsumeApprovalCheckpointInput {
  /** Checkpoint id (from createPending). Mutually exclusive-ish with actionHash lookup. */
  readonly id?: string
  readonly sessionID: string
  /** Full or hash12 action hash the consumer claims to be approving. */
  readonly actionHash?: string
  readonly action: ApprovalResumeAction
  readonly approver?: string
  readonly reason?: string
  readonly now?: number
}

export type ApprovalConsumeDenyReason =
  | 'not_found'
  | 'session_mismatch'
  | 'hash_mismatch'
  | 'expired'
  | 'already_consumed'
  | 'corrupt'

export interface ApprovalConsumeResult {
  readonly ok: boolean
  /** Whether the ORIGINAL actionHash is approved to execute. */
  readonly allowed: boolean
  readonly reason?: ApprovalConsumeDenyReason
  readonly checkpoint?: ApprovalCheckpoint
  /** True for `edit`: the edited payload must be re-hashed before execution. */
  readonly requiresRehash?: boolean
}

export class ApprovalCheckpointStoreCorruptError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ApprovalCheckpointStoreCorruptError'
  }
}

const CHECKPOINT_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'approved',
  'rejected',
  'expired',
])
const RESUME_ACTIONS: ReadonlySet<string> = new Set(['approve', 'edit', 'reject', 'respond'])
const HASH_RE = /^(?:[0-9a-f]{12}|[0-9a-f]{64})$/

function envPositiveInt(name: string): number | undefined {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return undefined
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

/**
 * Canonical JSON: object keys sorted recursively, array order preserved,
 * `undefined`/function/symbol values dropped (arrays become null), matching
 * JSON.stringify semantics otherwise. Two inputs that differ only in key
 * order serialize identically — that is what makes an action hash stable.
 */
export function canonicalStringify(value: unknown): string {
  const write = (v: unknown, seen: Set<object>): string | undefined => {
    if (v === null) return 'null'
    switch (typeof v) {
      case 'string':
      case 'boolean':
        return JSON.stringify(v)
      case 'number':
        return Number.isFinite(v) ? JSON.stringify(v) : 'null'
      case 'bigint':
        return JSON.stringify(String(v))
      case 'undefined':
      case 'function':
      case 'symbol':
        return undefined
      case 'object':
        break
      default:
        return undefined
    }
    if (seen.has(v)) throw new TypeError('Converting circular structure to JSON')
    seen.add(v)
    try {
      const withToJSON = v as { toJSON?: unknown }
      if (typeof withToJSON.toJSON === 'function') {
        return write((withToJSON.toJSON as () => unknown).call(v), seen)
      }
      if (Array.isArray(v)) {
        return `[${v.map((item) => write(item, seen) ?? 'null').join(',')}]`
      }
      const parts: string[] = []
      for (const key of Object.keys(v).sort()) {
        const encoded = write((v as Record<string, unknown>)[key], seen)
        if (encoded !== undefined) parts.push(`${JSON.stringify(key)}:${encoded}`)
      }
      return `{${parts.join(',')}}`
    } finally {
      seen.delete(v)
    }
  }
  return write(value, new Set()) ?? 'undefined'
}

/** SHA-256 over the canonical serialization of a tool input / call payload. */
export function computeActionHash(input: unknown): string {
  return createHash('sha256').update(canonicalStringify(input), 'utf8').digest('hex')
}

/**
 * Deterministic checkpoint id bound to (sessionID, actionHash[, stepKey]).
 * Deterministic so a consumer holding only the `j1-approval-<hash12>` marker
 * and its session can re-derive the token after a restart; the stored
 * sessionID + actionHash are still re-verified on every consumption.
 */
export function approvalCheckpointId(
  sessionID: string,
  actionHash: string,
  stepKey?: string,
): string {
  const digest = createHash('sha256')
    .update(`${sessionID}\n${actionHash}\n${stepKey ?? ''}`, 'utf8')
    .digest('hex')
    .slice(0, 16)
  return `apc-${actionHash.slice(0, 12)}-${digest}`
}

function hashesMatch(stored: string, claimed: string): boolean {
  if (stored === claimed) return true
  // A hash12 claim matches the full hash it was truncated from (and vice versa).
  return stored.length === 64 && claimed.length === 12
    ? stored.startsWith(claimed)
    : stored.length === 12 && claimed.length === 64
      ? claimed.startsWith(stored)
      : false
}

function isExpired(checkpoint: ApprovalCheckpoint, now: number): boolean {
  return now > checkpoint.expiresAt
}

/** Lazily transition a live checkpoint past its TTL to `expired`. */
function withExpiry(checkpoint: ApprovalCheckpoint, now: number): ApprovalCheckpoint {
  if (
    (checkpoint.status === 'pending' || checkpoint.status === 'approved') &&
    isExpired(checkpoint, now)
  ) {
    const { blockedReason: _drop, ...rest } = checkpoint
    return { ...rest, status: 'expired' }
  }
  return checkpoint
}

function validateCheckpoint(raw: unknown): ApprovalCheckpoint {
  const corrupt = (detail: string): never => {
    throw new ApprovalCheckpointStoreCorruptError(`approval-checkpoints.json: ${detail}`)
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
    corrupt('checkpoint is not an object')
  const c = raw as Record<string, unknown>
  if (typeof c.id !== 'string' || c.id === '') corrupt('checkpoint id missing')
  if (typeof c.actionHash !== 'string' || !HASH_RE.test(c.actionHash))
    corrupt('checkpoint actionHash malformed')
  if (typeof c.sessionID !== 'string' || c.sessionID === '') corrupt('checkpoint sessionID missing')
  if (typeof c.status !== 'string' || !CHECKPOINT_STATUSES.has(c.status))
    corrupt('checkpoint status unknown')
  if (typeof c.createdAt !== 'number' || !Number.isFinite(c.createdAt))
    corrupt('checkpoint createdAt malformed')
  if (
    typeof c.expiresAt !== 'number' ||
    !Number.isFinite(c.expiresAt) ||
    c.expiresAt < (c.createdAt as number)
  ) {
    corrupt('checkpoint expiresAt malformed')
  }
  if (c.version !== APPROVAL_CHECKPOINT_SCHEMA_VERSION) corrupt('checkpoint version unsupported')
  if (c.resume !== undefined && (typeof c.resume !== 'string' || !RESUME_ACTIONS.has(c.resume))) {
    corrupt('checkpoint resume unknown')
  }
  if (c.blockedReason !== undefined && c.blockedReason !== APPROVAL_BLOCKED_REASON) {
    corrupt('checkpoint blockedReason unknown')
  }
  for (const field of ['stepKey', 'tool', 'callRef', 'approver', 'reason'] as const) {
    if (c[field] !== undefined && typeof c[field] !== 'string')
      corrupt(`checkpoint ${field} malformed`)
  }
  return {
    id: c.id as string,
    actionHash: c.actionHash as string,
    sessionID: c.sessionID as string,
    ...(typeof c.stepKey === 'string' ? { stepKey: c.stepKey } : {}),
    ...(typeof c.tool === 'string' ? { tool: c.tool } : {}),
    ...(typeof c.callRef === 'string' ? { callRef: c.callRef } : {}),
    status: c.status as ApprovalCheckpointStatus,
    ...(typeof c.approver === 'string' ? { approver: c.approver } : {}),
    ...(typeof c.reason === 'string' ? { reason: c.reason } : {}),
    createdAt: c.createdAt as number,
    expiresAt: c.expiresAt as number,
    ...(typeof c.resume === 'string' ? { resume: c.resume as ApprovalResumeAction } : {}),
    ...(c.blockedReason === APPROVAL_BLOCKED_REASON
      ? { blockedReason: APPROVAL_BLOCKED_REASON }
      : {}),
    version: APPROVAL_CHECKPOINT_SCHEMA_VERSION,
  }
}

export class ApprovalCheckpointStore {
  readonly filePath: string
  /** Workspace the store was configured against, when explicitly known. */
  readonly workspaceDir?: string
  readonly ttlMs: number
  readonly maxEntries: number
  readonly maxPerSession: number
  /** Fired after a pending mint / approval mint / consumption mutates state. */
  onEvent?: (checkpoint: ApprovalCheckpoint, phase: 'pending' | 'approved' | 'consumed') => void

  constructor(options: ApprovalCheckpointStoreOptions = {}) {
    if (options.workspaceDir !== undefined) this.workspaceDir = options.workspaceDir
    this.filePath = this.resolveFilePath(options)
    this.ttlMs =
      options.ttlMs ??
      envPositiveInt('PANTHEON_APPROVAL_CHECKPOINT_TTL_MS') ??
      APPROVAL_CHECKPOINT_DEFAULT_TTL_MS
    this.maxEntries =
      options.maxEntries ??
      envPositiveInt('PANTHEON_APPROVAL_MAX_ENTRIES') ??
      APPROVAL_CHECKPOINT_DEFAULT_MAX_ENTRIES
    this.maxPerSession =
      options.maxPerSession ??
      envPositiveInt('PANTHEON_APPROVAL_MAX_PER_SESSION') ??
      APPROVAL_CHECKPOINT_DEFAULT_MAX_PER_SESSION
  }

  private resolveFilePath(options: ApprovalCheckpointStoreOptions): string {
    if (options.filePath !== undefined && options.filePath !== '') return resolve(options.filePath)
    const envFile = process.env.PANTHEON_APPROVAL_CHECKPOINT_FILE
    if (envFile !== undefined && envFile !== '') return resolve(envFile)
    const envDir = process.env.PANTHEON_APPROVAL_CHECKPOINT_DIR
    if (envDir !== undefined && envDir !== '')
      return resolve(join(envDir, 'approval-checkpoints.json'))
    const root = resolveSharedPantheonRoot(options.workspaceDir ?? process.cwd())
    return join(root, '.pantheon', 'ledger', 'approval-checkpoints.json')
  }

  /**
   * Load and validate every checkpoint. Missing file = empty store.
   * Corrupt/unknown-version file = ApprovalCheckpointStoreCorruptError
   * (callers that must fail closed catch it and deny).
   */
  loadCheckpoints(): ApprovalCheckpoint[] {
    if (!existsSync(this.filePath)) return []
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(this.filePath, 'utf8'))
    } catch {
      throw new ApprovalCheckpointStoreCorruptError('approval-checkpoints.json: invalid JSON')
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ApprovalCheckpointStoreCorruptError(
        'approval-checkpoints.json: root is not an object',
      )
    }
    const root = parsed as Record<string, unknown>
    if (root.version !== APPROVAL_CHECKPOINT_SCHEMA_VERSION) {
      throw new ApprovalCheckpointStoreCorruptError(
        `approval-checkpoints.json: unsupported schema version ${String(root.version)}`,
      )
    }
    if (!Array.isArray(root.checkpoints)) {
      throw new ApprovalCheckpointStoreCorruptError(
        'approval-checkpoints.json: checkpoints is not an array',
      )
    }
    return root.checkpoints.map(validateCheckpoint)
  }

  /** Atomic persist: temp file in the same directory + rename over the target. */
  saveCheckpoints(checkpoints: readonly ApprovalCheckpoint[]): void {
    const dir = dirname(this.filePath)
    mkdirSync(dir, { recursive: true })
    const tmpPath = join(dir, `.approval-checkpoints.json.tmp-${process.pid}-${randomUUID()}`)
    try {
      writeFileSync(
        tmpPath,
        `${JSON.stringify({ version: APPROVAL_CHECKPOINT_SCHEMA_VERSION, checkpoints }, null, 2)}\n`,
        'utf8',
      )
      renameSync(tmpPath, this.filePath)
    } catch (err) {
      try {
        rmSync(tmpPath, { force: true })
      } catch {
        /* best-effort temp cleanup */
      }
      throw err
    }
  }

  /** Drop all checkpoints (tests / administrative reset). */
  clear(): void {
    this.saveCheckpoints([])
  }

  private prune(checkpoints: ApprovalCheckpoint[], now: number): ApprovalCheckpoint[] {
    const live = checkpoints.map((c) => withExpiry(c, now))
    const byCreated = [...live].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    )
    const evict = new Set<string>()
    const overflow = byCreated.length - this.maxEntries
    for (let i = 0; i < overflow; i += 1) evict.add(byCreated[i]?.id ?? '')
    const perSession = new Map<string, ApprovalCheckpoint[]>()
    for (const checkpoint of byCreated) {
      const list = perSession.get(checkpoint.sessionID) ?? []
      list.push(checkpoint)
      perSession.set(checkpoint.sessionID, list)
    }
    for (const list of perSession.values()) {
      for (let i = 0; i < list.length - this.maxPerSession; i += 1) evict.add(list[i]?.id ?? '')
    }
    return live.filter((c) => !evict.has(c.id))
  }

  private mutate(
    now: number,
    apply: (checkpoints: ApprovalCheckpoint[]) => ApprovalCheckpoint[],
  ): ApprovalCheckpoint[] {
    const next = this.prune(apply(this.loadCheckpoints()), now)
    this.saveCheckpoints(next)
    return next
  }

  listCheckpoints(now = Date.now()): ApprovalCheckpoint[] {
    const loaded = this.loadCheckpoints()
    const pruned = this.prune(loaded, now)
    if (pruned.length !== loaded.length || pruned.some((c, i) => c.status !== loaded[i]?.status)) {
      this.saveCheckpoints(pruned)
    }
    return pruned
  }

  getById(id: string, now = Date.now()): ApprovalCheckpoint | undefined {
    return this.listCheckpoints(now).find((c) => c.id === id)
  }

  findBySessionAndHash(
    sessionID: string,
    actionHash: string,
    now = Date.now(),
  ): ApprovalCheckpoint | undefined {
    if (sessionID === '' || actionHash === '' || !HASH_RE.test(actionHash.slice(0, 64)))
      return undefined
    return this.listCheckpoints(now).find(
      (c) => c.sessionID === sessionID && hashesMatch(c.actionHash, actionHash),
    )
  }

  /**
   * Mint (or idempotently return) a pending checkpoint for one exact call.
   * Throws ApprovalCheckpointStoreCorruptError on a corrupt store.
   */
  createPendingCheckpoint(input: CreatePendingCheckpointInput): ApprovalCheckpoint {
    if (input.sessionID === '' || input.actionHash === '' || !HASH_RE.test(input.actionHash)) {
      throw new TypeError(
        'createPendingCheckpoint requires a sessionID and a hex actionHash (12 or 64 chars)',
      )
    }
    const now = input.now ?? Date.now()
    const ttlMs = input.ttlMs ?? this.ttlMs
    const id = approvalCheckpointId(input.sessionID, input.actionHash, input.stepKey)
    let result: ApprovalCheckpoint | undefined
    this.mutate(now, (checkpoints) => {
      const existing = checkpoints.find((c) => c.id === id)
      if (
        existing !== undefined &&
        (existing.status === 'pending' || existing.status === 'approved') &&
        !isExpired(existing, now)
      ) {
        result = existing
        return checkpoints
      }
      const fresh: ApprovalCheckpoint = {
        id,
        actionHash: input.actionHash,
        sessionID: input.sessionID,
        ...(input.stepKey !== undefined ? { stepKey: input.stepKey } : {}),
        ...(input.tool !== undefined ? { tool: input.tool } : {}),
        ...(input.callRef !== undefined ? { callRef: input.callRef } : {}),
        status: 'pending',
        createdAt: now,
        expiresAt: now + ttlMs,
        blockedReason: APPROVAL_BLOCKED_REASON,
        version: APPROVAL_CHECKPOINT_SCHEMA_VERSION,
      }
      result = fresh
      return [...checkpoints.filter((c) => c.id !== id), fresh]
    })
    const checkpoint = result as ApprovalCheckpoint
    this.onEvent?.(checkpoint, 'pending')
    return checkpoint
  }

  /**
   * Upsert an APPROVED checkpoint (the legacy `mintApproval` semantics:
   * an observed affirmative answer approves the exact call for the TTL).
   * Refreshes an existing live approval; replaces a terminal/expired record.
   */
  mintApprovedCheckpoint(input: {
    readonly sessionID: string
    readonly actionHash: string
    readonly stepKey?: string
    readonly tool?: string
    readonly callRef?: string
    readonly approver?: string
    readonly now?: number
  }): ApprovalCheckpoint {
    if (input.sessionID === '' || input.actionHash === '' || !HASH_RE.test(input.actionHash)) {
      throw new TypeError(
        'mintApprovedCheckpoint requires a sessionID and a hex actionHash (12 or 64 chars)',
      )
    }
    const now = input.now ?? Date.now()
    const id = approvalCheckpointId(input.sessionID, input.actionHash, input.stepKey)
    let result: ApprovalCheckpoint | undefined
    this.mutate(now, (checkpoints) => {
      const existing = checkpoints.find((c) => c.id === id)
      const effectiveStepKey = input.stepKey ?? existing?.stepKey
      const fresh: ApprovalCheckpoint = {
        id,
        actionHash:
          existing !== undefined && existing.actionHash.length > input.actionHash.length
            ? existing.actionHash
            : input.actionHash,
        sessionID: input.sessionID,
        ...(effectiveStepKey !== undefined ? { stepKey: effectiveStepKey } : {}),
        ...(input.tool !== undefined
          ? { tool: input.tool }
          : existing?.tool !== undefined
            ? { tool: existing.tool }
            : {}),
        ...(input.callRef !== undefined
          ? { callRef: input.callRef }
          : existing?.callRef !== undefined
            ? { callRef: existing.callRef }
            : {}),
        status: 'approved',
        ...(input.approver !== undefined
          ? { approver: input.approver }
          : existing?.approver !== undefined
            ? { approver: existing.approver }
            : {}),
        createdAt: now,
        expiresAt: now + this.ttlMs,
        resume: 'approve',
        version: APPROVAL_CHECKPOINT_SCHEMA_VERSION,
      }
      result = fresh
      return [...checkpoints.filter((c) => c.id !== id), fresh]
    })
    const checkpoint = result as ApprovalCheckpoint
    this.onEvent?.(checkpoint, 'approved')
    return checkpoint
  }

  /**
   * Consume a checkpoint with a resume action. Session + hash are re-verified
   * before any mutation; every mismatch/unknown/expired/corrupt case DENIES
   * (ok:false) instead of throwing, so gates can fail closed uniformly.
   */
  consumeCheckpoint(input: ConsumeApprovalCheckpointInput): ApprovalConsumeResult {
    const now = input.now ?? Date.now()
    let checkpoints: ApprovalCheckpoint[]
    try {
      checkpoints = this.loadCheckpoints()
    } catch {
      return { ok: false, allowed: false, reason: 'corrupt' }
    }
    const pruned = this.prune(checkpoints, now)
    const target =
      input.id !== undefined
        ? pruned.find((c) => c.id === input.id)
        : input.actionHash !== undefined
          ? pruned.find(
              (c) =>
                c.sessionID === input.sessionID &&
                hashesMatch(c.actionHash, input.actionHash as string),
            )
          : undefined
    if (target === undefined) return { ok: false, allowed: false, reason: 'not_found' }
    if (target.sessionID !== input.sessionID)
      return { ok: false, allowed: false, reason: 'session_mismatch' }
    if (input.actionHash !== undefined && !hashesMatch(target.actionHash, input.actionHash)) {
      return { ok: false, allowed: false, reason: 'hash_mismatch' }
    }
    const live = withExpiry(target, now)
    if (live.status === 'expired') {
      this.saveCheckpoints(pruned.map((c) => (c.id === live.id ? live : c)))
      return { ok: false, allowed: false, reason: 'expired', checkpoint: live }
    }
    if (target.status === 'approved' || target.status === 'rejected') {
      return { ok: false, allowed: false, reason: 'already_consumed', checkpoint: target }
    }
    const base: ApprovalCheckpoint = {
      ...target,
      status:
        input.action === 'approve' || input.action === 'edit'
          ? 'approved'
          : input.action === 'reject'
            ? 'rejected'
            : 'pending',
      resume: input.action,
      ...(input.approver !== undefined ? { approver: input.approver } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
    }
    // The awaiting-approval overlay survives only while still pending
    // (`respond` is non-terminal); terminal decisions clear it.
    const consumed: ApprovalCheckpoint =
      input.action === 'respond'
        ? { ...base, blockedReason: APPROVAL_BLOCKED_REASON }
        : (() => {
            const { blockedReason: _overlay, ...terminal } = base
            void _overlay
            return terminal
          })()
    this.saveCheckpoints(pruned.map((c) => (c.id === consumed.id ? consumed : c)))
    this.onEvent?.(consumed, 'consumed')
    return {
      ok: true,
      allowed: input.action === 'approve',
      checkpoint: consumed,
      ...(input.action === 'edit' ? { requiresRehash: true } : {}),
    }
  }
}

/** Store cap fields shared with the adapter's configuration surface. */
export type { ApprovalCheckpointStoreOptions as ApprovalCheckpointStoreConfig }
