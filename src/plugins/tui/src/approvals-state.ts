/**
 * approvals-state.ts — Pure read-only readers for the durable approvals inbox
 * and Jev/policy decision receipts in the TUI (`cockpit-state` / `cockpit.tsx`).
 *
 * Self-contained by bundle rule: this module must NOT import from
 * `src/pantheon/**`. It replicates the read contract of the server-side
 * `approval-checkpoint-store.ts` and is drift-pinned by
 * `tests/tui-approvals.test.mjs` (fixtures minted through the REAL server
 * store, then read back here):
 *
 * - Store file: `.pantheon/ledger/approval-checkpoints.json`, schema v1
 *   (`{version, checkpoints[], decisions[]}`) — server
 *   `resolveFilePath` (~approval-checkpoint-store.ts:464) via the shared
 *   (main-worktree) root (`tool-context.ts:57` `resolveSharedPantheonRoot`),
 *   replicated here the same way `deepwork-state.ts` replicates it for plans.
 * - Checkpoints: server `validateCheckpoint` (:308) field rules,
 *   `listCheckpoints` (:602), and lazy expiry `withExpiry` (:297) /
 *   `isExpired` (:292) — a pending *or approved* record past `expiresAt`
 *   displays as `expired`. The TUI computes that status read-only and NEVER
 *   writes it back (the server persists the transition on list/consume).
 * - Decision receipts: server `validateDecisionReceipt` (:377),
 *   `listDecisions` (:673, oldest-first, optional session filter),
 *   `appendDecisionReceipt` (:634), and tamper-evidence
 *   `computeDecisionReceiptHash` (:367) = SHA-256 over `canonicalStringify`
 *   (:216, recursively key-sorted JSON) of the record without `id`/`hash`.
 *   A receipt is advisory evidence only — never an approval.
 *
 * Three-state contract (mirroring `deepwork-state.ts` / waterfall precedent):
 * a missing file/directory is `empty`, a present-but-unreadable file is
 * `corrupt` — never silently empty, never thrown. Corruption is split by
 * collection and by record: bad JSON / wrong root version corrupts the whole
 * load; a malformed `checkpoints`/`decisions` collection corrupts only that
 * collection; a malformed record is counted in `corruptEntries` and skipped
 * while valid siblings still list. The server fails the whole file closed
 * (`loadAll` :486); the TUI is display-only, so it flags instead of hiding.
 *
 * Tampered or unknown-version decision records are *listed* with
 * `hashValid: false` — never dropped and never presented as verified.
 *
 * Caps (documented, enforced here): at most {@link APPROVALS_MAX_CHECKPOINTS}
 * checkpoints and {@link APPROVALS_MAX_DECISIONS} decisions are returned;
 * overflow is reported in `overflowCount`, never dropped silently.
 * Checkpoint order: computed-pending first (soonest expiry first), then
 * terminal records most-recent-first. Decision order mirrors the server
 * (oldest first); when capped, the most recent entries are kept.
 *
 * `node:crypto` is permitted here exactly like `node:fs` in the other TUI
 * readers: the TUI bundle is `platform: 'node'` (tsdown.config.ts) and the
 * GUI bundle keeps node builtins external (`isBuiltin` in
 * tsdown.gui.config.ts), so the import stays an external builtin in both.
 *
 * Read-only: this module writes nothing — no writes, no expiry write-back,
 * no directory creation. It never calls the server store.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

export const APPROVALS_MAX_CHECKPOINTS = 50
export const APPROVALS_MAX_DECISIONS = 50
export const APPROVAL_CHECKPOINTS_FILENAME = 'approval-checkpoints.json'

/** Persisted schema version replicated from the server store (v1). */
export const APPROVALS_SCHEMA_VERSION = 1

export type ApprovalsLoadState = 'ok' | 'empty' | 'corrupt'

export type ApprovalRecordStatus = 'pending' | 'approved' | 'rejected' | 'expired'

export interface ApprovalCheckpointEntry {
  readonly id: string
  readonly actionHash: string
  readonly sessionID: string
  readonly stepKey?: string
  readonly tool?: string
  readonly callRef?: string
  /** Display status: stored status with lazy TTL expiry computed (read-only). */
  readonly status: ApprovalRecordStatus
  /** Status exactly as persisted, before computed expiry. */
  readonly storedStatus: ApprovalRecordStatus
  /** True when `status === 'expired'` was computed from `now > expiresAt`. */
  readonly isComputedExpired: boolean
  readonly approver?: string
  readonly reason?: string
  readonly createdAt: number
  readonly expiresAt: number
  /**
   * Milliseconds until expiry for pending/approved records at read time
   * (`0` once computed-expired); absent for rejected/stored-expired records.
   */
  readonly expiresInMs?: number
  readonly resume?: string
  /** Present only while the display status is still `pending`. */
  readonly blockedReason?: string
}

export interface ApprovalCheckpointsLoad {
  readonly state: ApprovalsLoadState
  readonly checkpoints: readonly ApprovalCheckpointEntry[]
  /** Valid records matching the filter, before the return cap. */
  readonly totalCheckpoints: number
  readonly overflowCount: number
  /** Malformed checkpoint records skipped (counted, never hidden). */
  readonly corruptEntries: number
  /** Computed-pending records matching the filter (before the cap). */
  readonly pendingCount: number
  /** Soonest `expiresAt` among computed-pending records, when any exist. */
  readonly nextExpiry?: number
  /** Short parse error for corrupt loads (never file contents). */
  readonly error?: string
}

export interface PolicyDecisionEntry {
  readonly id: string
  /** Record version as persisted (`0` when absent/not a number). */
  readonly version: number
  readonly kind: string
  readonly policyVersion: number
  readonly decision: string
  readonly provider?: string
  readonly model?: string
  readonly inputHash: string
  readonly verdict: string
  readonly effect: string
  readonly ts: number
  readonly sessionID: string
  readonly hash: string
  /**
   * True only when the record is a well-formed v1 receipt whose recomputed
   * canonical SHA-256 equals the stored `hash`. Tampered, malformed-hash and
   * unknown-version records are `false` — listed, distinctly, never dropped.
   */
  readonly hashValid: boolean
}

export interface PolicyDecisionsLoad {
  readonly state: ApprovalsLoadState
  /** Oldest-first (server `listDecisions` parity), capped to the most recent. */
  readonly decisions: readonly PolicyDecisionEntry[]
  /** Valid records matching the filter, before the return cap. */
  readonly totalDecisions: number
  readonly overflowCount: number
  /** Malformed decision records skipped (counted, never hidden). */
  readonly corruptEntries: number
  /** Listed records whose hash did not verify (all of them, before the cap). */
  readonly invalidHashCount: number
  /** Short parse error for corrupt loads (never file contents). */
  readonly error?: string
}

export interface ApprovalsReaderOptions {
  /** Clock for computed expiry (tests pin it; defaults to `Date.now()`). */
  readonly now?: number
  /** Exact session filter (server `listDecisions(sessionID)` parity). */
  readonly sessionID?: string
  /** Return cap; clamped to `[0, 50]`. Defaults to the documented cap. */
  readonly limit?: number
}

export function emptyApprovalCheckpointsLoad(): ApprovalCheckpointsLoad {
  return {
    state: 'empty',
    checkpoints: [],
    totalCheckpoints: 0,
    overflowCount: 0,
    corruptEntries: 0,
    pendingCount: 0,
  }
}

export function emptyPolicyDecisionsLoad(): PolicyDecisionsLoad {
  return {
    state: 'empty',
    decisions: [],
    totalDecisions: 0,
    overflowCount: 0,
    corruptEntries: 0,
    invalidHashCount: 0,
  }
}

// --- Shared-root resolution (replica of deepwork-state.ts pattern) ---

function resolveSharedRoot(workspaceDir: string): string {
  if (process.env.PANTHEON_ISOLATE_WORKTREE_MEMORY === '1') return workspaceDir
  try {
    let cur = resolve(workspaceDir)
    for (let i = 0; i < 24; i += 1) {
      const gitEntry = join(cur, '.git')
      if (existsSync(gitEntry)) {
        const stat = statSync(gitEntry)
        if (stat.isFile()) {
          const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(gitEntry, 'utf8'))
          if (match?.[1]) {
            const gitDir = resolve(cur, match[1].trim())
            const commonPath = join(gitDir, 'commondir')
            if (existsSync(commonPath)) {
              const commonDir = resolve(gitDir, readFileSync(commonPath, 'utf8').trim())
              if (basename(commonDir) === '.git') return dirname(commonDir)
            }
          }
        }
        return cur
      }
      const parent = dirname(cur)
      if (parent === cur) break
      cur = parent
    }
  } catch {
    /* fail-open: fall back to the workspace itself */
  }
  return workspaceDir
}

/**
 * Resolve the store file for `dir`. Accepts a workspace directory (canonical
 * `.pantheon/ledger/approval-checkpoints.json` inside it, or in its shared
 * main worktree), a `.pantheon` directory, a `.pantheon/ledger` directory,
 * or the store file itself.
 */
export function resolveApprovalCheckpointsPath(dir: string): string {
  const input = String(dir ?? '').trim()
  if (!input) return ''
  const resolvedInput = resolve(input)
  if (basename(resolvedInput) === APPROVAL_CHECKPOINTS_FILENAME) return resolvedInput
  if (basename(resolvedInput) === 'ledger' && basename(dirname(resolvedInput)) === '.pantheon') {
    return join(resolvedInput, APPROVAL_CHECKPOINTS_FILENAME)
  }
  if (basename(resolvedInput) === '.pantheon') {
    return join(resolvedInput, 'ledger', APPROVAL_CHECKPOINTS_FILENAME)
  }
  const local = join(resolvedInput, '.pantheon', 'ledger', APPROVAL_CHECKPOINTS_FILENAME)
  if (existsSync(local)) return local
  const sharedRoot = resolveSharedRoot(resolvedInput)
  if (resolve(sharedRoot) !== resolvedInput) {
    const shared = join(sharedRoot, '.pantheon', 'ledger', APPROVAL_CHECKPOINTS_FILENAME)
    if (existsSync(shared)) return shared
  }
  return local
}

// --- Canonical JSON + decision receipt hash (replica of server contract) ---

/**
 * Canonical JSON: object keys sorted recursively, array order preserved,
 * `undefined`/function/symbol values dropped (arrays become null), matching
 * JSON.stringify semantics otherwise — verbatim replica of the server
 * `canonicalStringify` (approval-checkpoint-store.ts:216).
 */
function canonicalStringify(value: unknown): string {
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

/** SHA-256 over canonical JSON — replica of server `computeActionHash` (:260). */
function sha256Canonical(value: unknown): string {
  return createHash('sha256').update(canonicalStringify(value), 'utf8').digest('hex')
}

// --- Store file loading (split corruption: root vs per-collection) ---

interface StoreFileLoad {
  /** Present-but-unreadable file (bad JSON / non-object root / wrong version, or a per-collection error). */
  readonly topError?: string
  readonly checkpointsRaw: readonly unknown[] | null
  readonly decisionsRaw: readonly unknown[] | null
  readonly checkpointsError?: string
  readonly decisionsError?: string
  readonly missing: boolean
}

function loadStoreFile(dir: string): StoreFileLoad {
  const filePath = resolveApprovalCheckpointsPath(dir)
  if (!filePath || !existsSync(filePath)) {
    return { checkpointsRaw: null, decisionsRaw: null, missing: true }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return {
      topError: 'approval-checkpoints.json: invalid JSON',
      checkpointsRaw: null,
      decisionsRaw: null,
      missing: false,
    }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      topError: 'approval-checkpoints.json: root is not an object',
      checkpointsRaw: null,
      decisionsRaw: null,
      missing: false,
    }
  }
  const root = parsed as Record<string, unknown>
  if (root.version !== APPROVALS_SCHEMA_VERSION) {
    const shown = String(root.version).slice(0, 32)
    return {
      topError: `approval-checkpoints.json: unsupported schema version ${shown}`,
      checkpointsRaw: null,
      decisionsRaw: null,
      missing: false,
    }
  }
  const checkpointsOk = Array.isArray(root.checkpoints)
  const decisionsOk = root.decisions === undefined || Array.isArray(root.decisions)
  return {
    checkpointsRaw: checkpointsOk ? (root.checkpoints as unknown[]) : null,
    ...(checkpointsOk
      ? {}
      : { checkpointsError: 'approval-checkpoints.json: checkpoints is not an array' }),
    decisionsRaw: decisionsOk ? ((root.decisions as unknown[] | undefined) ?? []) : null,
    ...(decisionsOk
      ? {}
      : { decisionsError: 'approval-checkpoints.json: decisions is not an array' }),
    missing: false,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clampLimit(limit: number | undefined, cap: number): number {
  if (limit === undefined || !Number.isFinite(limit)) return cap
  return Math.max(0, Math.min(cap, Math.trunc(limit)))
}

// --- Checkpoint records (lenient replica of server validateCheckpoint :308) ---

const CHECKPOINT_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'approved',
  'rejected',
  'expired',
])
const RESUME_ACTIONS: ReadonlySet<string> = new Set(['approve', 'edit', 'reject', 'respond'])
const ACTION_HASH_RE = /^(?:[0-9a-f]{12}|[0-9a-f]{64})$/
const HEX64_RE = /^[0-9a-f]{64}$/
const DECISION_KINDS: ReadonlySet<string> = new Set(['policy-decision', 'grant'])

type StoredCheckpoint = Omit<
  ApprovalCheckpointEntry,
  'status' | 'isComputedExpired' | 'expiresInMs' | 'blockedReason'
> & {
  readonly blockedReason?: string
}

function parseCheckpointRecord(raw: unknown): StoredCheckpoint | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || raw.id === '') return null
  if (typeof raw.actionHash !== 'string' || !ACTION_HASH_RE.test(raw.actionHash)) return null
  if (typeof raw.sessionID !== 'string' || raw.sessionID === '') return null
  if (typeof raw.status !== 'string' || !CHECKPOINT_STATUSES.has(raw.status)) return null
  if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt)) return null
  if (
    typeof raw.expiresAt !== 'number' ||
    !Number.isFinite(raw.expiresAt) ||
    raw.expiresAt < (raw.createdAt as number)
  ) {
    return null
  }
  if (raw.version !== APPROVALS_SCHEMA_VERSION) return null
  if (
    raw.resume !== undefined &&
    (typeof raw.resume !== 'string' || !RESUME_ACTIONS.has(raw.resume))
  ) {
    return null
  }
  if (raw.blockedReason !== undefined && raw.blockedReason !== 'awaiting_approval') return null
  for (const field of ['stepKey', 'tool', 'callRef', 'approver', 'reason'] as const) {
    if (raw[field] !== undefined && typeof raw[field] !== 'string') return null
  }
  return {
    id: raw.id,
    actionHash: raw.actionHash,
    sessionID: raw.sessionID,
    ...(typeof raw.stepKey === 'string' ? { stepKey: raw.stepKey } : {}),
    ...(typeof raw.tool === 'string' ? { tool: raw.tool } : {}),
    ...(typeof raw.callRef === 'string' ? { callRef: raw.callRef } : {}),
    storedStatus: raw.status as ApprovalRecordStatus,
    ...(typeof raw.approver === 'string' ? { approver: raw.approver } : {}),
    ...(typeof raw.reason === 'string' ? { reason: raw.reason } : {}),
    createdAt: raw.createdAt,
    expiresAt: raw.expiresAt,
    ...(typeof raw.resume === 'string' ? { resume: raw.resume } : {}),
    ...(raw.blockedReason === 'awaiting_approval' ? { blockedReason: 'awaiting_approval' } : {}),
  }
}

/**
 * Display entry with computed expiry — replica of server `withExpiry` (:297):
 * a `pending` OR `approved` record with `now > expiresAt` displays `expired`
 * (and loses the `awaiting_approval` overlay). Read-only: nothing is written.
 */
function withComputedExpiry(record: StoredCheckpoint, now: number): ApprovalCheckpointEntry {
  const { storedStatus, ...rest } = record
  const expiresInMs =
    storedStatus === 'pending' || storedStatus === 'approved'
      ? Math.max(0, record.expiresAt - now)
      : undefined
  const isComputedExpired =
    (storedStatus === 'pending' || storedStatus === 'approved') && now > record.expiresAt
  const status: ApprovalRecordStatus = isComputedExpired ? 'expired' : storedStatus
  const { blockedReason, ...withoutOverlay } = rest
  return {
    ...withoutOverlay,
    storedStatus,
    status,
    isComputedExpired,
    ...(expiresInMs !== undefined ? { expiresInMs } : {}),
    ...(status === 'pending' && blockedReason !== undefined ? { blockedReason } : {}),
  }
}

function compareCheckpoints(a: ApprovalCheckpointEntry, b: ApprovalCheckpointEntry): number {
  const aPending = a.status === 'pending' ? 0 : 1
  const bPending = b.status === 'pending' ? 0 : 1
  if (aPending !== bPending) return aPending - bPending
  if (aPending === 0) {
    return a.expiresAt - b.expiresAt || a.createdAt - b.createdAt || a.id.localeCompare(b.id)
  }
  return b.createdAt - a.createdAt || b.expiresAt - a.expiresAt || a.id.localeCompare(b.id)
}

/**
 * Read approval checkpoints from `dir` (workspace dir, shared root,
 * `.pantheon`/`ledger` dir, or the store file). Missing file → `empty`;
 * unreadable/wrong-version file → `corrupt`; malformed records are counted
 * in `corruptEntries` while valid siblings still list. Computed expiry is
 * display-only — this reader never writes (unlike server `listCheckpoints`,
 * which persists the lazy transition). Never throws.
 */
export function readApprovalCheckpoints(
  dir: string,
  options: ApprovalsReaderOptions = {},
): ApprovalCheckpointsLoad {
  const now = Number.isFinite(options.now) ? (options.now as number) : Date.now()
  const limit = clampLimit(options.limit, APPROVALS_MAX_CHECKPOINTS)
  const store = loadStoreFile(dir)
  if (store.missing) return emptyApprovalCheckpointsLoad()
  if (store.topError !== undefined || store.checkpointsRaw === null) {
    return {
      state: 'corrupt',
      checkpoints: [],
      totalCheckpoints: 0,
      overflowCount: 0,
      corruptEntries: 0,
      pendingCount: 0,
      error: store.topError ?? store.checkpointsError ?? 'approval-checkpoints.json: corrupt',
    }
  }
  let corruptEntries = 0
  const valid: StoredCheckpoint[] = []
  for (const raw of store.checkpointsRaw) {
    const parsed = parseCheckpointRecord(raw)
    if (parsed === null) corruptEntries += 1
    else valid.push(parsed)
  }
  const filtered =
    options.sessionID === undefined ? valid : valid.filter((c) => c.sessionID === options.sessionID)
  const entries = filtered.map((c) => withComputedExpiry(c, now)).sort(compareCheckpoints)
  const pending = entries.filter((c) => c.status === 'pending')
  const nextExpiry = pending.reduce<number | undefined>(
    (min, c) => (min === undefined ? c.expiresAt : Math.min(min, c.expiresAt)),
    undefined,
  )
  return {
    state: corruptEntries > 0 ? 'corrupt' : 'ok',
    checkpoints: entries.slice(0, limit),
    totalCheckpoints: entries.length,
    overflowCount: Math.max(0, entries.length - limit),
    corruptEntries,
    pendingCount: pending.length,
    ...(nextExpiry !== undefined ? { nextExpiry } : {}),
  }
}

// --- Decision receipts (lenient replica of server validateDecisionReceipt :377) ---

function parseDecisionRecord(raw: unknown): PolicyDecisionEntry | null {
  if (!isRecord(raw)) return null
  // Essential display/identity fields. A record missing these cannot be
  // listed honestly; it is counted as a corrupt entry by the caller.
  // Tampering with values (or an unknown version/kind) keeps these fields
  // present, so such records list below with `hashValid: false`.
  if (typeof raw.id !== 'string' || raw.id === '') return null
  if (typeof raw.decision !== 'string' || raw.decision === '') return null
  if (typeof raw.verdict !== 'string' || raw.verdict === '') return null
  if (typeof raw.effect !== 'string' || raw.effect === '') return null
  if (typeof raw.sessionID !== 'string' || raw.sessionID === '') return null
  if (typeof raw.ts !== 'number' || !Number.isFinite(raw.ts)) return null
  if (typeof raw.inputHash !== 'string') return null
  if (typeof raw.hash !== 'string') return null
  if (typeof raw.kind !== 'string') return null
  if (typeof raw.policyVersion !== 'number' || !Number.isFinite(raw.policyVersion)) return null

  const version = typeof raw.version === 'number' && Number.isFinite(raw.version) ? raw.version : 0
  const policyVersion = raw.policyVersion
  const optionalMalformed =
    (raw.provider !== undefined && typeof raw.provider !== 'string') ||
    (raw.model !== undefined && typeof raw.model !== 'string')
  const provider = typeof raw.provider === 'string' ? raw.provider : undefined
  const model = typeof raw.model === 'string' ? raw.model : undefined

  // Recompute over the known-field base only — replica of server
  // `verifyDecisionReceiptHash` (:372): the validated record without
  // `id`/`hash`, hashed by `computeDecisionReceiptHash` (:367).
  const base: Record<string, unknown> = {
    version,
    kind: raw.kind,
    policyVersion,
    decision: raw.decision,
    ...(provider !== undefined ? { provider } : {}),
    ...(model !== undefined ? { model } : {}),
    inputHash: raw.inputHash,
    verdict: raw.verdict,
    effect: raw.effect,
    ts: raw.ts,
    sessionID: raw.sessionID,
  }
  let recomputed: string | undefined
  try {
    recomputed = sha256Canonical(base)
  } catch {
    recomputed = undefined
  }
  const hashValid =
    !optionalMalformed &&
    version === APPROVALS_SCHEMA_VERSION &&
    DECISION_KINDS.has(raw.kind) &&
    Number.isSafeInteger(policyVersion) &&
    policyVersion >= 1 &&
    HEX64_RE.test(raw.inputHash) &&
    HEX64_RE.test(raw.hash) &&
    recomputed !== undefined &&
    recomputed === raw.hash

  return {
    id: raw.id,
    version,
    kind: raw.kind,
    policyVersion,
    decision: raw.decision,
    ...(provider !== undefined ? { provider } : {}),
    ...(model !== undefined ? { model } : {}),
    inputHash: raw.inputHash,
    verdict: raw.verdict,
    effect: raw.effect,
    ts: raw.ts,
    sessionID: raw.sessionID,
    hash: raw.hash,
    hashValid,
  }
}

/**
 * Read Jev/policy decision receipts from `dir` (same resolution as
 * {@link readApprovalCheckpoints}). Missing file → `empty`; unreadable /
 * wrong-root-version file → `corrupt`; malformed records are counted in
 * `corruptEntries`. Tampered and unknown-version records are listed with
 * `hashValid: false`. Order and the optional `sessionID` filter mirror the
 * server `listDecisions` (:673): oldest first (`ts` asc, then `id`). When
 * the cap bites, the most recent records are kept and the rest reported in
 * `overflowCount`. Read-only; never throws.
 */
export function readPolicyDecisions(
  dir: string,
  options: ApprovalsReaderOptions = {},
): PolicyDecisionsLoad {
  const limit = clampLimit(options.limit, APPROVALS_MAX_DECISIONS)
  const store = loadStoreFile(dir)
  if (store.missing) return emptyPolicyDecisionsLoad()
  if (store.topError !== undefined || store.decisionsRaw === null) {
    return {
      state: 'corrupt',
      decisions: [],
      totalDecisions: 0,
      overflowCount: 0,
      corruptEntries: 0,
      invalidHashCount: 0,
      error: store.topError ?? store.decisionsError ?? 'approval-checkpoints.json: corrupt',
    }
  }
  let corruptEntries = 0
  const valid: PolicyDecisionEntry[] = []
  for (const raw of store.decisionsRaw) {
    const parsed = parseDecisionRecord(raw)
    if (parsed === null) corruptEntries += 1
    else valid.push(parsed)
  }
  const filtered =
    options.sessionID === undefined ? valid : valid.filter((d) => d.sessionID === options.sessionID)
  const sorted = [...filtered].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id))
  const kept = limit === 0 ? [] : sorted.slice(-limit)
  return {
    state: corruptEntries > 0 ? 'corrupt' : 'ok',
    decisions: kept,
    totalDecisions: sorted.length,
    overflowCount: Math.max(0, sorted.length - kept.length),
    corruptEntries,
    invalidHashCount: sorted.filter((d) => !d.hashValid).length,
  }
}

/**
 * Human countdown text for a computed-pending checkpoint (pure). `expired`
 * once the TTL has passed; whole units only (never a fake sub-second claim
 * beyond `<1m`).
 */
export function formatApprovalCountdown(expiresInMs: number, isPt = false): string {
  if (!Number.isFinite(expiresInMs) || expiresInMs <= 0) {
    return isPt ? 'expirado' : 'expired'
  }
  const totalSeconds = Math.ceil(expiresInMs / 1000)
  if (totalSeconds < 60) return isPt ? `expira em <1m` : `expires in <1m`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const range =
    minutes >= 60
      ? `${Math.floor(minutes / 60)}h ${minutes % 60}m`
      : seconds > 0
        ? `${minutes}m ${seconds}s`
        : `${minutes}m`
  return isPt ? `expira em ${range}` : `expires in ${range}`
}
