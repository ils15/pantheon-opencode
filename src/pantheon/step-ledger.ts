import { type BoundedTaskInput, selectDelegationWorkflow } from './delegation-policy.ts'
/**
 * Step-Ledger Execution Mode & Mechanical Completion Gate (`step-ledger.ts`).
 *
 * Implements the Pantheon 2.2.0 Step-Ledger mechanical verification architecture:
 * 1. Workflows decompose into atomic steps identified by a `stepKey`.
 * 2. Every file mutation (`edit`, `write`, `hashline_edit`) bumps `lastMutationAt`
 *    and invalidates prior verification for active steps.
 * 3. A step may transition to `done` ONLY when a verification command exited `0`
 *    AFTER the latest file mutation (`lastVerifiedAt >= lastMutationAt`),
 *    minting a cryptographic Execution Proof Receipt (`execution-receipt.ts`).
 * 4. Failed verifications feed directly into `ThemisReflexController`
 *    (`themis-reflex.ts`) for bounded self-healing.
 *
 * @module pantheon/step-ledger
 */

import { randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import {
  missionEvent,
  pauseMission,
  readMission,
  recordMissionEvent,
  resumeMission,
} from '../plugins/tui/src/mission-state.ts'
import {
  bindWorkerSession,
  claimWorker,
  listActiveWorkers,
  releaseWorker,
  type WorkerClaim,
  type WorkerKind,
} from './active-workers.ts'
import { canonicalAgentName } from './agent-names.mjs'
import { registerBoardIdentity, unregisterBoardIdentity } from './board-messages.ts'
import { getSharedBus } from './bus.ts'
import { isCallerAllowedToTarget } from './delegation-policy.ts'
import {
  inspectExternalBranch,
  mergeEphemeralBatch,
  mergeEphemeralStep,
  recoverPendingEphemeralBatch,
} from './ephemeral-merge.ts'
import {
  deriveEphemeralRoleSlug,
  spawnEphemeralWorker,
  verifyEphemeralBranches,
} from './ephemeral-worker.ts'
import { createExecutionReceipt } from './execution-receipt.ts'
import {
  anchorCheckpointTree,
  captureGitCheckpoint,
  changedCheckpointPaths,
  checkpointTreeExists,
  restoreGitCheckpoint,
  stripPantheonFromTree,
} from './git-checkpoint.ts'
import { type NormalizedHostModel, validateRequiredModelRoute } from './host-model-catalog.ts'
import { cancelMission, cancelStep, recoverInterruptedSteps } from './mission-control.ts'
import { type EvidenceSource, findObservedCommand } from './observed-commands.ts'
import {
  isOutsideCaller,
  type OutsideCallerHost,
  outsideCallerRefusal,
  outsideCallerRuleRefusal,
  resolveOutsideCaller,
} from './outside-caller.ts'
import { findOwnedFilesOverlap } from './owned-patterns.ts'
import {
  buildDependencyGraph,
  cascadeBlock,
  computeWaves,
  type DependencyNode,
  type DependencyValidationResult,
  isReservedStepKey,
  normalizeDependencies,
  readyStepKeys,
  unmetDependencies,
  validateDependencies,
} from './step-dependencies.ts'
import { runAtomicStepSubSession, type SubSessionDomainLike } from './step-runner.ts'
import {
  deriveStrategyKey,
  recordStrategyRunSafe,
  type StrategyRecordResult,
} from './strategy-store.ts'
import { ThemisReflexController } from './themis-reflex.ts'
import { resolveMemoryStoreCwd, resolveSharedPantheonRoot, resolveToolCwd } from './tool-context.ts'
import type { PantheonToolDef, PantheonToolResult } from './tools.ts'

export type StepState =
  | 'pending'
  | 'in_progress'
  | 'done'
  | 'blocked'
  | 'rolled_back'
  /** The process running its worker died; it can start again. */
  | 'interrupted'
  /** The user called it off; only a new `init_step` brings it back. */
  | 'cancelled'
export type StepTaskType = 'feature' | 'bugfix' | 'refactor' | 'chore'

/**
 * Ephemeral worker metadata (D06: it lives on the ledger entry, never a sidecar).
 * S3 populates the merge fields; S1 only defines and round-trips the shape.
 */
export interface EphemeralStepMetadata {
  branch?: string
  baseHead?: string
  /** Branch review result. It covers `reviewedSha` only: a new commit needs a new review. */
  verdict?: 'APPROVE' | 'BLOCK'
  reviewedSha?: string
  /** The caller landed the branch with `allowUnreviewed`. */
  mergedUnreviewed?: boolean
  /** Result of the checks that ran on the merged files; `failed` only with `allowFailedCheck`. */
  mergeCheck?: 'passed' | 'failed' | 'timed_out' | 'not_run'
  integrationCommit?: string
  mergedSha?: string
  mergeTree?: string
  mergedAt?: string
  /** Set by `merge_ephemeral(mode:"discard")`; the only action that deletes the branch. */
  discardedAt?: string
  role?: string
  worktreeDir?: string
}

export interface StepLedgerEntry {
  stepKey: string
  objective: string
  agent: string
  state: StepState
  taskType?: StepTaskType
  baselineTree?: string
  /** Ref anchoring `baselineTree` (`refs/pantheon/step-baselines/<stepKey>`); keeps it GC-safe. */
  baselineRef?: string
  rolledBackAt?: string
  reproductionCommand?: string
  reproductionExitCode?: number
  reproductionRecordedAt?: number
  mutatedFiles: string[]
  lastMutationAt: number | null
  lastVerifiedAt: number | null
  verificationCommand?: string
  verificationExitCode?: number
  /** `observed` when the plugin saw that command end; `declared` is the agent's word. */
  verificationEvidence?: EvidenceSource
  /** Agent that ran (observed) or reported (declared) the verification. */
  verifiedBy?: string
  /** Number of `record_verification` calls (success and failure) for this step. */
  verificationAttempts?: number
  /**
   * Failed verification calls. `retries = verificationFailures`; a first-try
   * success has `attempts === 1 && failures === 0`.
   */
  verificationFailures?: number
  receiptId?: string
  /** Prerequisite step keys; independent steps of the same wave launch in parallel. */
  dependsOn?: string[]
  /** Immediate prerequisites that justify a mechanical `blocked` state. */
  blockedBy?: string[]
  /** Explicit, never-silent reason a cascade invalidation blocked this step. */
  cascadeReason?: string
  /**
   * Why the last launch was refused: a code, optionally followed by `: detail`.
   * Cleared when the step starts.
   */
  blockReason?: string
  /** Owned file paths/globs (lease boundary + worker prompt contract). */
  ownedFiles?: string[]
  /** File paths/globs the worker must never modify. */
  forbiddenFiles?: string[]
  /**
   * Delegation dispatches the ledger performed for this step.
   *
   * Incremented once per child-session dispatch on the step's behalf:
   * `execute_step` and `spawn_ephemeral` both funnel through
   * `runAtomicStepSubSession`, so the **initial dispatch counts as 1** and every
   * re-dispatch (a fresh sub-session, or a `reuseSessionID` re-run) adds 1. Extra
   * turns inside the same sub-session are not hops (no new delegation), a caller
   * session that records mutations/verification by hand is not a hop (`0` until a
   * dispatch happens), and delegations a worker performs inside its own session
   * are invisible to the ledger and therefore uncounted. Instrumentation only:
   * writing it never changes `state`, `updatedAt` or a verification gate.
   */
  hops?: number
  /**
   * Provider-reported token usage of this step's sub-session, summed from
   * `tokens.input` / `tokens.output` on the messages the host returns for it.
   *
   * `null` — never `0` — means **the host did not report usage**, not "zero
   * cost": a dispatch that reports nothing leaves these `null` rather than
   * fabricating a figure from message length. Cache and reasoning tokens are
   * excluded. The figures cover the most recent dispatch (cumulative when a
   * session is reused), so a re-dispatch replaces them even though {@link hops}
   * keeps counting every dispatch.
   */
  tokensIn?: number | null
  tokensOut?: number | null
  /** Model route selected for the latest delegated dispatch; absent data stays unknown. */
  sessionID?: string
  requestedRoute?: { providerID: string; id: string; variant?: string }
  resolvedRoute?: { providerID: string; id: string; variant?: string }
  observedRoute?: { providerID: string; id: string; variant?: string }
  ephemeral?: EphemeralStepMetadata
  /** The worker running this step now. Its process tells a crash from slow work. */
  worker?: { pid: number; startedAt: string; sessionID?: string }
  updatedAt: string
}

/** Compact orchestration-cost rollup of a set of steps. */
export interface StepOrchestrationSummary {
  /** Sum of `hops`; `0` means the ledger never dispatched a worker for these steps. */
  hops: number
  /** Sum of reported `tokensIn`; `null` when no step reported usage. */
  tokensIn: number | null
  /** Sum of reported `tokensOut`; `null` when no step reported usage. */
  tokensOut: number | null
  /** Steps with at least one reported token figure — the rest are unknown, not zero. */
  stepsReportingTokens: number
}

function nonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * Roll up `hops` and reported tokens. Unknown usage stays unknown: a summary over
 * steps that reported nothing returns `null`, never `0`, so a dashboard cannot
 * render "free" from silence.
 */
export function summarizeStepOrchestration(
  steps: ReadonlyArray<Pick<StepLedgerEntry, 'hops' | 'tokensIn' | 'tokensOut'>>,
): StepOrchestrationSummary {
  let hops = 0
  let tokensIn: number | null = null
  let tokensOut: number | null = null
  let stepsReportingTokens = 0
  for (const step of steps) {
    hops += nonNegative(step.hops) ?? 0
    const stepIn = nonNegative(step.tokensIn)
    const stepOut = nonNegative(step.tokensOut)
    if (stepIn !== null || stepOut !== null) stepsReportingTokens += 1
    if (stepIn !== null) tokensIn = (tokensIn ?? 0) + stepIn
    if (stepOut !== null) tokensOut = (tokensOut ?? 0) + stepOut
  }
  return { hops, tokensIn, tokensOut, stepsReportingTokens }
}

export interface StepLedgerStore {
  version: 1
  steps: Record<string, StepLedgerEntry>
  pendingBatch?: PendingBatchCheckpoint
}

/** Durable evidence needed to finish a batch after its fast-forward lands. */
export interface PendingBatchCheckpoint {
  workspaceRoot: string
  destinationBranch: string
  base: string
  commit: string
  tree: string
  members: Array<{
    stepKey: string
    branch: string
    sha: string
    files: string[]
    command: string
    revision: string
    durationMs: number
  }>
  observedCheck: {
    status: 'passed'
    commands: Array<{ command: string; exitCode: 0; durationMs: number }>
  }
}

const OPEN_STEPS_SHOWN = 40
const FINISHED_STEPS_SHOWN = 10

/**
 * What `status` shows without a `stepKey`: open work and the last finished
 * steps. The ledger keeps every step ever run, and a long project's answer grew
 * past what the host lets through, which cut the newest steps.
 */
export function currentSteps(steps: readonly StepLedgerEntry[]): {
  readonly shown: StepLedgerEntry[]
  /** How many steps of each state are left out. */
  readonly older: Partial<Record<StepState, number>>
} {
  const newest = [...steps].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const isOver = (step: StepLedgerEntry): boolean =>
    step.state === 'done' || step.state === 'cancelled' || step.state === 'rolled_back'
  const kept = new Set([
    ...newest.filter((step) => !isOver(step)).slice(0, OPEN_STEPS_SHOWN),
    ...newest.filter(isOver).slice(0, FINISHED_STEPS_SHOWN),
  ])
  const older: Partial<Record<StepState, number>> = {}
  for (const step of steps) {
    if (!kept.has(step)) older[step.state] = (older[step.state] ?? 0) + 1
  }
  return { shown: steps.filter((step) => kept.has(step)), older }
}

const SAFE_STEP_KEY_RE = /^[a-zA-Z0-9._:-]{1,128}$/
const stepReflex = new ThemisReflexController({ maxRetries: 2 })

function assertSafeStepKey(stepKey: unknown): string {
  if (typeof stepKey !== 'string' || !SAFE_STEP_KEY_RE.test(stepKey) || stepKey.includes('..')) {
    throw new Error('stepKey must be a safe alphanumeric identifier (1..128 chars)')
  }
  // Security: a plain-object store would treat `__proto__` as a prototype
  // setter and silently drop the entry (prototype pollution).
  if (isReservedStepKey(stepKey)) {
    throw new Error(`stepKey "${stepKey}" is reserved and cannot be used as a step id`)
  }
  return stepKey
}

function resolveLedgerPath(workspaceDir: string, createDir = true): string {
  const sharedRoot = resolveSharedPantheonRoot(workspaceDir)
  const dir = join(sharedRoot, '.pantheon', 'ledger')
  if (createDir) mkdirSync(dir, { recursive: true })
  let canonicalDir: string
  try {
    canonicalDir = realpathSync(dir)
  } catch (err) {
    // A read-only caller must not create the directory (and a missing ledger is
    // a legitimate empty state). Writers keep the loud failure.
    if (createDir) throw err
    return resolve(dir, 'step-ledger.json')
  }
  const filePath = resolve(canonicalDir, 'step-ledger.json')
  const prefix = canonicalDir.endsWith(sep) ? canonicalDir : `${canonicalDir}${sep}`
  if (!filePath.startsWith(prefix)) {
    throw new Error('Path traversal denied for step-ledger.json')
  }
  return filePath
}

/** How a corrupt ledger is handled while parsing the on-disk store. */
export interface ReadStepLedgerOptions {
  /**
   * Move a corrupt file aside (default `true`, the writer behaviour). A
   * read-only consumer (the headless cockpit) sets `false` so serving state
   * never mutates the workspace and can report `corrupt` on every read.
   */
  quarantine?: boolean
}

/** The store plus the corruption signal a read-only consumer needs. */
export interface StepLedgerReadResult {
  store: StepLedgerStore
  corrupt: boolean
  /** Present only when `corrupt`; never used as the HTTP body. */
  error?: string
}

/**
 * Parse the on-disk store. A corrupt file is **quarantined** by default, never
 * silently replaced by an empty store: the next atomic write would otherwise
 * cement the loss of every step. Callers see a loud, actionable error.
 */
function readLedgerFileAtPath(
  filePath: string,
  options: ReadStepLedgerOptions = {},
): StepLedgerStore {
  const quarantineCorrupt = options.quarantine ?? true
  const corruptError = (reason: string): Error => {
    if (!quarantineCorrupt) {
      return new Error(`step-ledger at ${filePath} is corrupt: ${reason}`)
    }
    const quarantine = `${filePath}.corrupt.${Date.now()}`
    try {
      renameSync(filePath, quarantine)
    } catch {
      /* keep the original in place if the rename fails */
    }
    return new Error(
      `step-ledger is corrupt and was moved aside to ${quarantine} (${reason}). Inspect it and restore a valid ledger before retrying — refusing to overwrite it with an empty store.`,
    )
  }
  if (!existsSync(filePath)) return { version: 1, steps: {} }
  let raw: string
  try {
    raw = readFileSync(filePath, 'utf8')
  } catch (err) {
    throw new Error(
      `step-ledger cannot be read at ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    throw corruptError(err instanceof Error ? err.message : String(err))
  }
  const candidate = parsed as Partial<StepLedgerStore> | null
  if (!candidate || typeof candidate.steps !== 'object' || candidate.steps === null) {
    throw corruptError('no "steps" object')
  }
  const steps = candidate.steps as Record<string, StepLedgerEntry>
  for (const step of Object.values(steps)) {
    if (typeof step?.agent === 'string') step.agent = canonicalAgentName(step.agent)
  }
  return {
    version: 1,
    steps,
    ...(candidate.pendingBatch ? { pendingBatch: candidate.pendingBatch } : {}),
  }
}

export function readStepLedger(
  workspaceDir: string,
  options: ReadStepLedgerOptions = {},
): StepLedgerStore {
  return readLedgerFileAtPath(resolveLedgerPath(workspaceDir), options)
}

/**
 * Non-mutating read for read-only consumers (the headless cockpit).
 *
 * A missing ledger is an empty store with `corrupt: false`; an unparseable or
 * shape-invalid ledger is an empty store with `corrupt: true`. That is the same
 * distinction the TUI makes after S1: "no steps" and "the ledger cannot be
 * read" must never render identically.
 */
export function readStepLedgerSnapshot(workspaceDir: string): StepLedgerReadResult {
  try {
    const store = readLedgerFileAtPath(resolveLedgerPath(workspaceDir, false), {
      quarantine: false,
    })
    return { store, corrupt: false }
  } catch (err) {
    return {
      store: { version: 1, steps: {} },
      corrupt: true,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

/** How long a lock may live before it is treated as abandoned by a dead writer. */
const LOCK_STALE_MS = 2_000
/** Total time a writer waits for a live holder before failing with guidance. */
const LOCK_WAIT_BUDGET_MS = 4_000
const LOCK_RETRY_MS = 25
/** Orphan `*.tmp.<pid>` files older than this are garbage-collected. */
const TMP_SWEEP_AGE_MS = 60_000

const sleepBuffer = new Int32Array(new SharedArrayBuffer(4))

function sleepMs(ms: number): void {
  Atomics.wait(sleepBuffer, 0, 0, ms)
}

function resolveLockPath(ledgerPath: string): string {
  return join(dirname(ledgerPath), '.step-ledger.lock')
}

function createLockToken(): string {
  return `${process.pid}:${randomUUID()}`
}

function lockOwnerPid(token: string): number | undefined {
  const [pid] = token.trim().split(':')
  const parsed = Number(pid)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

function readLockToken(lockPath: string): string | undefined {
  try {
    return readFileSync(lockPath, 'utf8').trim()
  } catch {
    return undefined
  }
}

/**
 * Remove orphan temp files left by a writer killed between tmp-write and
 * rename. Only files older than `TMP_SWEEP_AGE_MS` are touched so a live
 * writer's in-flight temp file is never deleted.
 */
function sweepOrphanTempFiles(filePath: string): void {
  const dir = dirname(filePath)
  const prefix = `${basename(filePath)}.tmp.`
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  const now = Date.now()
  for (const entry of entries) {
    if (!entry.startsWith(prefix)) continue
    const candidate = join(dir, entry)
    try {
      if (now - statSync(candidate).mtimeMs > TMP_SWEEP_AGE_MS) unlinkSync(candidate)
    } catch {
      /* raced with its owner or already gone */
    }
  }
}

/**
 * Break a lock judged stale without ever deleting a lock someone else acquired
 * in the meantime.
 *
 * The stale file is atomically renamed to a unique quarantine path. If the
 * quarantined token is the one we judged stale, we broke the right lock and the
 * quarantine is discarded. If it is not, another writer replaced the lock
 * between our stat and the rename: the quarantined inode is linked back to the
 * lock path (which fails harmlessly with EEXIST if a third writer already holds
 * it), so no writer can ever delete another writer's lock.
 */
function breakStaleLock(lockPath: string, observedToken: string): void {
  const quarantine = `${lockPath}.stale.${process.pid}.${Date.now()}`
  try {
    renameSync(lockPath, quarantine)
  } catch {
    return
  }
  const token = readLockToken(quarantine)
  if (token !== observedToken) {
    // We raced a live writer: put its lock back if the slot is still free.
    try {
      linkSync(quarantine, lockPath)
    } catch {
      /* a newer lock already occupies the path — leave it alone */
    }
    try {
      unlinkSync(quarantine)
    } catch {
      /* best effort */
    }
    return
  }
  try {
    unlinkSync(quarantine)
  } catch {
    /* best effort */
  }
}

/**
 * Acquire the ledger write lock.
 *
 * - `open(..., 'wx')` is the atomic claim; the holder writes a unique
 *   `<pid>:<uuid>` token that release and stale-breaking verify.
 * - A lock older than `LOCK_STALE_MS` is broken via rename-to-quarantine (see
 *   `breakStaleLock`), never by a blind unlink.
 * - A lock owned by *this* process means re-entrant mutation (a listener that
 *   writes the ledger from inside a mutator) — fail fast instead of burning the
 *   whole wait budget.
 */
function acquireLedgerLock(lockPath: string): string {
  const token = createLockToken()
  const deadline = Date.now() + LOCK_WAIT_BUDGET_MS

  for (;;) {
    try {
      const fd = openSync(lockPath, 'wx')
      try {
        writeSync(fd, `${token}\n`)
      } finally {
        closeSync(fd)
      }
      return token
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code
      if (code !== 'EEXIST') throw err
    }

    const observedToken = readLockToken(lockPath)
    if (observedToken !== undefined && lockOwnerPid(observedToken) === process.pid) {
      throw new StepLedgerLockError(
        'lock_reentrant',
        `step-ledger lock ${lockPath} is held by this process: re-entrant updateStepLedger is not supported. Move the nested write outside the mutator.`,
      )
    }

    let age = Number.POSITIVE_INFINITY
    try {
      age = Date.now() - statSync(lockPath).mtimeMs
    } catch {
      continue // lock vanished — retry immediately
    }
    if (age > LOCK_STALE_MS && observedToken !== undefined) {
      breakStaleLock(lockPath, observedToken)
      continue
    }

    if (Date.now() >= deadline) {
      throw new StepLedgerLockError(
        'lock_timeout',
        `step-ledger lock timeout after ${LOCK_WAIT_BUDGET_MS}ms waiting on ${lockPath} (held by pid ${observedToken ?? 'unknown'}). If that writer crashed, remove the file: rm -f ${lockPath}`,
      )
    }
    sleepMs(LOCK_RETRY_MS)
  }
}

/** Release only a lock this caller still owns (token match), never a successor's. */
function releaseLedgerLock(lockPath: string, token: string): void {
  if (readLockToken(lockPath) !== token) return
  try {
    unlinkSync(lockPath)
  } catch {
    /* already released */
  }
}

/**
 * Typed lock failure so the tool surface can answer with a structured result
 * (and a recovery hint) instead of a raw exception.
 */
export class StepLedgerLockError extends Error {
  readonly code: 'lock_lost' | 'lock_timeout' | 'lock_reentrant'

  constructor(code: 'lock_lost' | 'lock_timeout' | 'lock_reentrant', message: string) {
    super(message)
    this.name = 'StepLedgerLockError'
    this.code = code
  }
}

/**
 * Re-verify ownership immediately before the write-and-rename commit.
 *
 * A stale-break can evict a live lock (rename + link-back): the path then
 * belongs to a third writer while the original writer still holds its token in
 * memory. Committing anyway would produce two concurrent writers, so a writer
 * that lost its lock aborts instead of overwriting the successor's state.
 */
function assertLockStillOwned(lockPath: string, token: string): void {
  if (readLockToken(lockPath) === token) return
  throw new StepLedgerLockError(
    'lock_lost',
    `step-ledger lock ${lockPath} is no longer owned by this writer (token mismatch): another writer took over mid-mutation. Aborting before commit; re-run the action.`,
  )
}

/**
 * Write the store via a per-process temp file + `renameSync` (atomic on POSIX).
 */
function writeLedgerFileAtomic(filePath: string, store: StepLedgerStore): void {
  const tmpPath = `${filePath}.tmp.${process.pid}`
  try {
    writeFileSync(tmpPath, `${JSON.stringify(store, null, 2)}\n`, 'utf8')
    renameSync(tmpPath, filePath)
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath)
    } catch {
      /* best-effort cleanup */
    }
    throw err
  }
}

/**
 * Read → mutate → write the ledger under an exclusive lock.
 *
 * Every mutating action (and `step-runner.ts`'s auto-create path) must go
 * through this helper: parallel waves otherwise race with last-writer-wins and
 * silently drop step entries. Keep the mutator synchronous — it runs while the
 * lock is held, and a nested call fails fast (re-entrancy is a bug, not a wait).
 */
export function updateStepLedger<T>(
  workspaceDir: string,
  mutator: (store: StepLedgerStore) => T,
): T {
  const filePath = resolveLedgerPath(workspaceDir)
  const lockPath = resolveLockPath(filePath)
  const token = acquireLedgerLock(lockPath)
  try {
    sweepOrphanTempFiles(filePath)
    const store = readLedgerFileAtPath(filePath)
    const result = mutator(store)
    store.version = 1
    // The mutation is computed; only now is it safe to commit — and only if we
    // still own the lock.
    assertLockStillOwned(lockPath, token)
    writeLedgerFileAtomic(filePath, store)
    return result
  } finally {
    releaseLedgerLock(lockPath, token)
  }
}

const CANCELLED_HINT = 'This step was cancelled. Re-run init_step to start it over.'

/**
 * Hard mechanical invariant: a step can transition to `done` if and only if
 * a verification command exited 0 at or after the last file mutation.
 */
export function canTransitionStepToDone(step: StepLedgerEntry): {
  allowed: boolean
  reason?: string
} {
  if (step.state === 'cancelled') return { allowed: false, reason: CANCELLED_HINT }
  if (step.verificationExitCode !== 0 || step.lastVerifiedAt === null) {
    return {
      allowed: false,
      reason: `Step "${step.stepKey}" cannot transition to done: no passing verification command (exitCode === 0) has been recorded.`,
    }
  }
  if (step.lastMutationAt !== null && step.lastVerifiedAt < step.lastMutationAt) {
    return {
      allowed: false,
      reason: `Step "${step.stepKey}" cannot transition to done: files were mutated after the last verification run. Re-run the verification slice first.`,
    }
  }
  return { allowed: true }
}

/**
 * How `command` ended. What the plugin saw wins over the exit code the agent
 * passes; without either, the command counts as failed.
 */
function commandOutcome(
  command: string,
  input: Readonly<Record<string, unknown>>,
  context: unknown,
): { exitCode: number; evidence: EvidenceSource; agent?: string } {
  const caller = (context ?? {}) as { sessionID?: unknown; agent?: unknown }
  const run = findObservedCommand(
    command,
    typeof caller.sessionID === 'string' ? caller.sessionID : undefined,
  )
  const agent = run?.agent ?? (typeof caller.agent === 'string' ? caller.agent : undefined)
  return {
    exitCode: run?.exitCode ?? (typeof input.exitCode === 'number' ? input.exitCode : 1),
    evidence: run === undefined ? 'declared' : 'observed',
    ...(agent === undefined ? {} : { agent }),
  }
}

function jsonResult(payload: unknown): PantheonToolResult {
  return { output: JSON.stringify(payload) }
}

type LaunchGate =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly error: 'step_blocked'
      readonly blockedBy: string[]
      readonly cascadeReason?: string
    }
  | { readonly ok: false; readonly error: 'dependencies_unmet'; readonly unmet: string[] }
  | {
      readonly ok: false
      readonly error: 'step_already_done' | 'step_cancelled' | 'pending_batch_recovery_required'
      readonly hint: string
    }

/**
 * Mechanical launch gate for `execute_step` / `spawn_ephemeral`.
 *
 * Only a **cascade-invalidated** step (`cascadeReason` set) is hard-blocked:
 * `blocked` is also the reflex-escalation state, and those steps must remain
 * retryable (pre-`dependsOn` behaviour). Every other refusal is dependency
 * based, so a stuck step always reports its unmet prerequisites.
 */
function evaluateLaunchGate(
  entry: StepLedgerEntry | undefined,
  store: StepLedgerStore,
): LaunchGate {
  if (!entry) return { ok: true }
  const pendingMembers = store.pendingBatch?.members
  if (
    Array.isArray(pendingMembers) &&
    pendingMembers.some(
      (member) => member && typeof member.stepKey === 'string' && member.stepKey === entry.stepKey,
    )
  ) {
    return {
      ok: false,
      error: 'pending_batch_recovery_required',
      hint: 'Run resume_mission to recover the pending batch before launching this step.',
    }
  }
  // The runner reads `done` as success after one turn, so relaunching would
  // report the previous receipt as if the new objective had been carried out.
  if (entry.state === 'done') {
    return {
      ok: false,
      error: 'step_already_done',
      hint: 'Use a new stepKey, or re-run init_step to start this one over.',
    }
  }
  if (entry.state === 'cancelled') {
    return { ok: false, error: 'step_cancelled', hint: CANCELLED_HINT }
  }
  if (entry.state === 'blocked' && entry.cascadeReason) {
    return {
      ok: false,
      error: 'step_blocked',
      blockedBy: [...(entry.blockedBy ?? [])],
      cascadeReason: entry.cascadeReason,
    }
  }
  const unmet = (entry.dependsOn ?? []).filter((dep) => store.steps[dep]?.state !== 'done')
  if (unmet.length > 0) return { ok: false, error: 'dependencies_unmet', unmet }
  return { ok: true }
}

/**
 * Authoritative launch transition: re-evaluates the gate and flips the state
 * **inside one lock acquisition**, so a cascade that lands between the caller's
 * gate check and the state flip cannot slip through (A1). Returns the gate when
 * the launch must abort.
 */
function claimStepForLaunch(
  cwd: string,
  stepKey: string,
  nowIso: string,
): { ok: true; resumed: boolean } | { ok: false; gate: LaunchGate } {
  return updateStepLedger(cwd, (ledger) => {
    const entry = ledger.steps[stepKey]
    // No entry yet: the runner auto-creates it, and a step without a ledger
    // row cannot declare dependencies.
    if (!entry) return { ok: true as const, resumed: false }
    const gate = evaluateLaunchGate(entry, ledger)
    if (!gate.ok) return { ok: false as const, gate }
    const resumed = entry.state === 'blocked' || entry.state === 'interrupted'
    delete entry.blockReason
    entry.worker = { pid: process.pid, startedAt: nowIso }
    if (entry.state === 'pending' || resumed) {
      entry.state = 'in_progress'
      entry.updatedAt = nowIso
      delete entry.blockedBy
      delete entry.cascadeReason
    }
    return { ok: true as const, resumed }
  })
}

function dependencyFailurePayload(
  stepKey: string,
  result: DependencyValidationResult,
): Record<string, unknown> {
  const issue = result.issues[0]
  const error = issue?.code ?? 'dependency_not_found'
  return {
    ok: false,
    stepKey,
    error,
    message: issue?.message ?? `Invalid dependencies for "${stepKey}"`,
    ...(error === 'dependency_not_found' ? { dependencies: result.unknown } : {}),
    ...(error === 'self_dependency' ? { dependencies: [stepKey] } : {}),
    ...(error === 'cycle_detected' ? { cycles: result.cycles, path: result.cycles[0] } : {}),
    issues: result.issues,
  }
}

function validateSameWaveOwnedFilesOverlap(
  stepKey: string,
  dependsOn: readonly string[] | undefined,
  ownedFiles: readonly string[],
  steps: Record<string, StepLedgerEntry>,
): { readonly ok: true } | { readonly ok: false; readonly failure: Record<string, unknown> } {
  if (ownedFiles.length === 0) return { ok: true }
  const candidateNodes: DependencyNode[] = [
    ...Object.values(steps)
      .filter((entry) => entry.stepKey !== stepKey)
      .map((entry) => ({
        stepKey: entry.stepKey,
        state: entry.state,
        ...(entry.dependsOn ? { dependsOn: entry.dependsOn } : {}),
      })),
    {
      stepKey,
      ...(dependsOn && dependsOn.length > 0 ? { dependsOn } : {}),
    },
  ]
  const plan = computeWaves(candidateNodes)
  const wave = plan.waves.find((level) => level.includes(stepKey))
  if (!wave) return { ok: true }

  const conflictingSteps: string[] = []
  const overlappingFiles = new Set<string>()
  for (const otherKey of wave) {
    if (otherKey === stepKey) continue
    const other = steps[otherKey]
    if (!other || ['done', 'rolled_back', 'cancelled'].includes(other.state)) continue
    const otherOwned = other.ownedFiles ?? []
    if (otherOwned.length === 0) continue
    const overlap = findOwnedFilesOverlap(ownedFiles, otherOwned)
    if (overlap.length > 0) {
      conflictingSteps.push(otherKey)
      for (const file of overlap) overlappingFiles.add(file)
    }
  }

  if (conflictingSteps.length === 0) return { ok: true }
  const filesList = [...overlappingFiles]
  return {
    ok: false,
    failure: {
      ok: false,
      stepKey,
      error: 'owned_files_overlap',
      conflictingSteps,
      overlappingFiles: filesList,
      message: `Step "${stepKey}" has overlapping ownedFiles with concurrent same-wave step(s) ${conflictingSteps.map((s) => `"${s}"`).join(', ')}: ${filesList.join(', ')}`,
    },
  }
}

type LaunchAction = 'execute_step' | 'spawn_ephemeral' | 'verify_ephemeral'

async function hostAgentMode(host: OutsideCallerHost, target: string): Promise<string | undefined> {
  try {
    const lookup = await host.getAgent?.({ agentID: target })
    const role =
      lookup && typeof lookup === 'object' && 'data' in lookup
        ? (lookup as { data?: unknown }).data
        : lookup
    const mode = role && typeof role === 'object' ? (role as { mode?: unknown }).mode : undefined
    return typeof mode === 'string' ? mode : undefined
  } catch {
    return undefined
  }
}

/**
 * Why this caller may not start `targetAgent`, or `undefined` when it may. The
 * matrix decides for roster agents; the host is asked about any other one.
 * The target's effective project mode is also checked: a `primary` agent cannot
 * be launched as a step or ephemeral worker.
 */
async function launchDenial(
  context: unknown,
  host: OutsideCallerHost,
  targetAgent: string,
  action: LaunchAction,
  stepKey: string | undefined,
): Promise<Record<string, unknown> | undefined> {
  const rawCaller = (context as { agent?: unknown } | undefined)?.agent
  if (typeof rawCaller !== 'string' || rawCaller.trim().length === 0) {
    return undefined
  }
  const caller = rawCaller.trim().replace(/^@/, '').toLowerCase()
  const target = targetAgent.trim().replace(/^@/, '').toLowerCase()
  let message: string | undefined
  if (isOutsideCaller(caller)) {
    const outside = await resolveOutsideCaller(host, rawCaller, callerSessionID(context))
    message = outsideCallerRefusal(outside, target) ?? outsideCallerRuleRefusal(outside, target)
  } else if (!isCallerAllowedToTarget(caller, target)) {
    message = `Caller "${caller}" is not allowed to delegate ${action} to "${target}" (zeus -> any; athena/brontes -> apollo only). Every launch of it from here gets this same answer: do your part and return the rest to the agent that called you, or tell the user to switch the conversation to @zeus.`
  }
  if (message === undefined && (await hostAgentMode(host, target)) === 'primary') {
    message = `Agent "${target}" has mode "primary" in this project, so it cannot be started as a subagent worker. Change its project agent mode to "all" or "subagent", or do that work in the main conversation instead.`
  }
  if (message === undefined) return undefined
  return {
    ok: false,
    ...(stepKey === undefined ? {} : { stepKey }),
    action,
    error: 'delegation_denied',
    caller,
    target,
    message,
  }
}

/**
 * `@themis` only reads, so any caller may ask for a review. Another agent named
 * as the reviewer is a launch like any other.
 */
async function reviewerDenial(
  context: unknown,
  host: OutsideCallerHost,
  verifierAgent: unknown,
  stepKey?: string,
): Promise<Record<string, unknown> | undefined> {
  if (typeof verifierAgent !== 'string') return undefined
  const reviewer = verifierAgent.trim().replace(/^@/, '').toLowerCase()
  return reviewer === '' || reviewer === 'themis'
    ? undefined
    : launchDenial(context, host, reviewer, 'verify_ephemeral', stepKey)
}

function callerSessionID(context: unknown): string | undefined {
  const raw = (context as { sessionID?: unknown } | undefined)?.sessionID
  return typeof raw === 'string' && raw ? raw : undefined
}

/** True only when the host confirms the caller is a child session. */
async function isChildSession(
  sessionDomain: SubSessionDomainLike,
  sessionID: string | undefined,
): Promise<boolean> {
  if (!sessionID || typeof sessionDomain.get !== 'function') return false
  try {
    const session = (await sessionDomain.get({ sessionID })) as { parentID?: unknown } | null
    return typeof session?.parentID === 'string' && session.parentID !== ''
  } catch {
    return false
  }
}

function declaredFiles(raw: unknown, fromLedger: readonly string[] | undefined): string[] {
  if (!Array.isArray(raw)) return [...(fromLedger ?? [])]
  return raw.filter(
    (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0,
  )
}

/** Take a worker slot for a ledger dispatch, before the step changes state. */
async function claimStepWorker(input: {
  readonly context: unknown
  readonly sessionDomain: SubSessionDomainLike
  readonly cwd: string
  readonly kind: WorkerKind
  readonly agent: string
  readonly stepKey: string
  readonly ownedFiles: readonly string[]
}): Promise<WorkerClaim> {
  const caller = callerSessionID(input.context)
  const callerIsWorker = await isChildSession(input.sessionDomain, caller)
  const rootDir = resolveSharedPantheonRoot(input.cwd)
  const slot = claimWorker({
    missionID: caller ?? rootDir,
    kind: input.kind,
    agent: input.agent,
    rootDir,
    stepKey: input.stepKey,
    ownedFiles: input.ownedFiles,
    callerIsWorker,
  })
  if (!slot.ok) {
    // The screens read the ledger, so the reason lives next to the step.
    updateStepLedger(input.cwd, (ledger) => {
      const entry = ledger.steps[input.stepKey]
      if (!entry) return
      entry.blockReason = slot.files
        ? `${slot.error}: ${slot.files.join(', ')} → ${slot.owner ?? ''}`
        : slot.error
    })
  }
  return slot
}

/** The worker has a session: note it on the step, so a crash can be told from slow work. */
function startedWorker(cwd: string, stepKey: string, workerId: string, sessionID: string): void {
  bindWorkerSession(workerId, sessionID)
  updateStepLedger(cwd, (ledger) => {
    const entry = ledger.steps[stepKey]
    if (!entry) return
    const startedAt = entry.worker?.startedAt ?? new Date().toISOString()
    entry.worker = { pid: process.pid, startedAt, sessionID }
  })
}

function finishedWorker(cwd: string, stepKey: string, workerId: string, ok: boolean): void {
  releaseWorker(workerId, ok ? 'completed' : 'error')
  updateStepLedger(cwd, (ledger) => {
    delete ledger.steps[stepKey]?.worker
  })
}

export interface CheckpointScrubOutcome {
  readonly ok: boolean
  readonly dryRun: boolean
  /** Ledger entries that carry a `baselineTree`. */
  readonly scanned: number
  /** Checkpoints rewritten without `.pantheon/` (old -> new tree SHA). */
  readonly rewritten: Array<{ stepKey: string; from: string; to: string }>
  /** Checkpoints that were already clean. */
  readonly clean: number
  /** Entries whose baseline was anchored under a ref (migrates legacy entries). */
  readonly anchored: Array<{ stepKey: string; ref: string; tree: string }>
  /** Trees no longer referenced by any ref or the ledger; normal Git GC reclaims them. */
  readonly orphanedTrees: string[]
  /** Checkpoints that STILL contain `.pantheon/` (must be empty after a scrub). */
  readonly remaining: Array<{ stepKey: string; treeHash: string; reason: string }>
}

/**
 * Retroactive scrub (L3): remove `.pantheon/` from every checkpoint the ledger
 * still references.
 *
 * Checkpoints are anchored under `refs/pantheon/step-baselines/<stepKey>`, so
 * the tree is reachable and Git GC cannot prune it. Legacy entries (created
 * before anchoring) are anchored here as a side effect, which is also their
 * migration path. The old tree becomes unreachable and normal `git gc` reclaims
 * it — no aggressive prune is needed or advised, because that would also delete
 * any baseline that has not been anchored yet.
 *
 * Checkpoints whose ledger entry was already deleted are unreachable from the
 * ledger (nothing can restore them) and are likewise left to Git GC.
 */
export async function scrubCheckpointHistory(
  cwd: string,
  options: { dryRun?: boolean } = {},
): Promise<CheckpointScrubOutcome> {
  const dryRun = options.dryRun === true
  const store = readStepLedger(cwd)
  const targets = Object.values(store.steps).filter(
    (entry): entry is StepLedgerEntry & { baselineTree: string } =>
      typeof entry.baselineTree === 'string' && entry.baselineTree.length > 0,
  )

  const rewritten: Array<{ stepKey: string; from: string; to: string }> = []
  const anchored: Array<{ stepKey: string; ref: string; tree: string }> = []
  const remaining: Array<{ stepKey: string; treeHash: string; reason: string }> = []
  const updates = new Map<string, { baselineTree: string; baselineRef?: string }>()
  let clean = 0

  for (const entry of targets) {
    const stripped = await stripPantheonFromTree(cwd, entry.baselineTree)
    if (!stripped.ok || !stripped.treeHash) {
      remaining.push({
        stepKey: entry.stepKey,
        treeHash: entry.baselineTree,
        reason: stripped.reason ?? 'strip_failed',
      })
      continue
    }
    const tree = stripped.treeHash
    const anchor = await anchorCheckpointTree(cwd, tree, entry.stepKey)
    if (!anchor.ok || !anchor.ref) {
      remaining.push({
        stepKey: entry.stepKey,
        treeHash: tree,
        reason: anchor.reason ?? 'anchor_failed',
      })
      continue
    }
    const needsUpdate = anchor.ref !== entry.baselineRef || tree !== entry.baselineTree
    if (needsUpdate) {
      updates.set(entry.stepKey, { baselineTree: tree, baselineRef: anchor.ref })
      if (!entry.baselineRef) anchored.push({ stepKey: entry.stepKey, ref: anchor.ref, tree })
    }
    if (stripped.changed) {
      rewritten.push({ stepKey: entry.stepKey, from: entry.baselineTree, to: tree })
    } else {
      clean += 1
    }
  }

  if (!dryRun && updates.size > 0) {
    const nowIso = new Date().toISOString()
    updateStepLedger(cwd, (ledger) => {
      for (const [stepKey, next] of updates) {
        const entry = ledger.steps[stepKey]
        if (!entry) continue
        entry.baselineTree = next.baselineTree
        if (next.baselineRef) entry.baselineRef = next.baselineRef
        entry.updatedAt = nowIso
      }
    })
  }

  return {
    ok: remaining.length === 0,
    dryRun,
    scanned: targets.length,
    rewritten,
    clean,
    anchored,
    orphanedTrees: rewritten.map((item) => item.from),
    remaining,
  }
}

/** Apply a rollback cascade, stamping every invalidated dependent with its reason. */ function applyCascade(
  store: StepLedgerStore,
  rootStepKey: string,
  reason: string,
  nowIso: string,
): Array<{ stepKey: string; receiptId?: string; previousState?: StepState }> {
  const targets = cascadeBlock(Object.values(store.steps), rootStepKey, reason)
  const invalidated: Array<{ stepKey: string; receiptId?: string; previousState?: StepState }> = []
  for (const target of targets) {
    const entry = store.steps[target.stepKey]
    if (!entry) continue
    invalidated.push({
      stepKey: target.stepKey,
      ...(entry.receiptId ? { receiptId: entry.receiptId } : {}),
      ...(entry.state ? { previousState: entry.state } : {}),
    })
    entry.state = 'blocked'
    entry.blockedBy = [...target.blockedBy]
    entry.cascadeReason = target.cascadeReason
    entry.updatedAt = nowIso
  }
  return invalidated
}

interface RollbackCompensation {
  readonly restored: boolean
  readonly restoredTree?: string
  readonly restoreFailed?: { checkpoint?: string; reason: string }
}

/**
 * Compensating restore for a rollback that must be undone (a late refusal, or
 * a step entry that vanished mid-flight). The result is **verified**, never
 * assumed: a failed compensation is reported with the checkpoint hash so the
 * caller can recover the tree manually.
 */
async function compensateRollbackTree(
  cwd: string,
  preRollback: { ok: boolean; treeHash?: string; reason?: string },
): Promise<RollbackCompensation> {
  if (!preRollback.ok || !preRollback.treeHash) {
    return {
      restored: false,
      restoreFailed: { reason: preRollback.reason ?? 'pre-rollback checkpoint unavailable' },
    }
  }
  const restore = await restoreGitCheckpoint(cwd, preRollback.treeHash)
  if (restore.ok) return { restored: true, restoredTree: preRollback.treeHash }
  return {
    restored: false,
    restoreFailed: {
      checkpoint: preRollback.treeHash,
      reason: restore.reason ?? 'restore failed',
    },
  }
}

function compensationPayload(compensation: RollbackCompensation): Record<string, unknown> {
  return {
    treeRestored: compensation.restored,
    ...(compensation.restoredTree ? { restoredTree: compensation.restoredTree } : {}),
    ...(compensation.restoreFailed ? { restoreFailed: compensation.restoreFailed } : {}),
  }
}

/**
 * Merge a ledger snapshot back under the lock, through the atomic write path.
 *
 * Used only by restore-protection: entries the restore deleted are re-added
 * from the snapshot while the on-disk store wins for keys it still has, so a
 * writer that committed during the restore's git operations is not clobbered.
 * The write is token-checked and lands via `writeLedgerFileAtomic`.
 */
function restoreLedgerSnapshotUnderLock(workspaceDir: string, snapshot: StepLedgerStore): void {
  const filePath = resolveLedgerPath(workspaceDir)
  const lockPath = resolveLockPath(filePath)
  const token = acquireLedgerLock(lockPath)
  try {
    let current: StepLedgerStore = { version: 1, steps: {} }
    try {
      current = readLedgerFileAtPath(filePath)
    } catch {
      /* an unreadable (restored) file: the snapshot wins */
    }
    assertLockStillOwned(lockPath, token)
    writeLedgerFileAtomic(filePath, {
      version: 1,
      steps: { ...snapshot.steps, ...current.steps },
    })
  } finally {
    releaseLedgerLock(lockPath, token)
  }
}

/**
 * Translate a lock failure into a structured tool result (D3): a raw exception
 * would leak internals and give the caller no recovery path.
 */
export function describeLedgerError(
  err: unknown,
): { ok: false; error: string; hint: string; detail: string } | undefined {
  if (!(err instanceof StepLedgerLockError)) return undefined
  const hints: Record<StepLedgerLockError['code'], string> = {
    lock_lost:
      'Re-run the action; another writer took over the ledger lock mid-mutation and nothing was committed.',
    lock_timeout:
      'Another writer is holding the ledger lock. Retry once it finishes, or free a crashed lock with `rm -f .pantheon/ledger/.step-ledger.lock`.',
    lock_reentrant:
      'Move the nested ledger write outside the current mutator — updateStepLedger must not be called from inside another one.',
  }
  const error =
    err.code === 'lock_lost'
      ? 'lock lost mid-mutation'
      : err.code === 'lock_timeout'
        ? 'ledger_lock_timeout'
        : 'reentrant_ledger_write'
  return { ok: false, error, hint: hints[err.code], detail: err.message }
}

/**
 * Run an async tree restoration and guarantee it cannot roll the ledger back.
 *
 * `captureGitCheckpoint` no longer captures `.pantheon/` (source fix), so in the
 * normal case the ledger is untouched and this is a no-op. It stays as the
 * second layer for checkpoints captured by older versions, where restoring a
 * tree would otherwise overwrite the live ledger with a stale snapshot — which
 * silently deletes every step created after that checkpoint.
 *
 * Exported for the restore-protection test; call it only from the rollback path.
 */
export async function preserveLedgerBytes<T>(cwd: string, fn: () => Promise<T>): Promise<T> {
  const filePath = resolveLedgerPath(cwd)
  const beforeText = existsSync(filePath) ? readFileSync(filePath, 'utf8') : undefined
  let snapshot: StepLedgerStore | undefined
  if (beforeText !== undefined) {
    try {
      const parsed = JSON.parse(beforeText) as Partial<StepLedgerStore>
      if (parsed && typeof parsed.steps === 'object' && parsed.steps !== null) {
        snapshot = { version: 1, steps: parsed.steps as Record<string, StepLedgerEntry> }
      }
    } catch {
      snapshot = undefined
    }
  }
  const result = await fn()
  if (!snapshot) return result
  const afterText = existsSync(filePath) ? readFileSync(filePath, 'utf8') : undefined
  if (afterText === beforeText) return result
  restoreLedgerSnapshotUnderLock(cwd, snapshot)
  return result
}

/**
 * Record a terminal step outcome for the strategy store (S4).
 *
 * Best-effort by construction: `recordStrategyRunSafe` never throws, so a
 * broken or locked strategy store can never fail a step. The returned payload
 * is surfaced in the tool result so a skipped write is never silent.
 */
function recordStepStrategyOutcome(
  workspaceDir: string,
  ledger: StepLedgerStore,
  entry: StepLedgerEntry,
  params: { success: boolean; errorClass?: string; now: number },
): StrategyRecordResult {
  let waveIndex: number | null = null
  let parallel: boolean | null = null
  try {
    const graph = buildDependencyGraph(Object.values(ledger.steps) as DependencyNode[])
    const index = graph.waves.findIndex((wave) => wave.includes(entry.stepKey))
    if (index >= 0) {
      waveIndex = index
      parallel = (graph.waves[index]?.length ?? 0) > 1
    }
  } catch {
    /* wave metadata is advisory; the outcome still gets recorded */
  }
  return recordStrategyRunSafe(workspaceDir, {
    strategyId: deriveStrategyKey(entry.agent, entry.taskType),
    agent: entry.agent,
    success: params.success,
    taskType: entry.taskType ?? null,
    stepKey: entry.stepKey,
    wave: waveIndex,
    // Slice count is not tracked by the ledger; reporting mutated files as
    // "slices" would be a fabricated metric, so it stays unknown.
    sliceCount: null,
    parallel,
    durationMs:
      entry.lastMutationAt !== null ? Math.max(0, params.now - entry.lastMutationAt) : null,
    filesTouched: entry.mutatedFiles.length,
    retries: entry.verificationFailures ?? 0,
    errorClass: params.errorClass ?? null,
    createdAt: new Date(params.now).toISOString(),
  })
}

/** Compact, non-silent view of a strategy write for step tool payloads. */
function strategyPayload(result: StrategyRecordResult): Record<string, unknown> {
  return {
    recorded: result.recorded,
    ...(result.runId ? { runId: result.runId } : {}),
    ...(result.strategyId ? { strategyId: result.strategyId } : {}),
    ...(typeof result.success === 'boolean' ? { success: result.success } : {}),
    ...(result.status ? { status: result.status } : {}),
    ...(typeof result.attempts === 'number' ? { attempts: result.attempts } : {}),
    ...(result.reason ? { reason: result.reason } : {}),
    ...(result.error ? { error: result.error } : {}),
  }
}

function emitBlocked(stepKey: string, entry: StepLedgerEntry | undefined): void {
  if (!entry) return
  getSharedBus().emit('step:blocked', {
    stepKey,
    blockedBy: [...(entry.blockedBy ?? [])],
    reason: entry.cascadeReason ?? 'blocked',
    ...(entry.cascadeReason ? { cascadeReason: entry.cascadeReason } : {}),
    timestamp: Date.now(),
  })
}

interface AutoRollbackResult {
  readonly ok: boolean
  readonly rolledBackToTree?: string
  /** Anchored snapshot of the tree as it was before the restore. */
  readonly preRollbackTree?: string
  readonly skipped?: 'baseline_missing' | 'unattributed_changes' | 'no_recovery_snapshot'
  readonly files?: readonly string[]
}

/**
 * Restore a step's baseline without being asked to. The baseline covers the
 * whole tree, so this only runs when the step accounts for every change since
 * then (or the caller passed `autoRollback: true`): anything else belongs to the
 * user or to another step.
 */
async function autoRollbackStep(
  cwd: string,
  step: StepLedgerEntry,
  baselineTree: string,
  force: boolean,
): Promise<AutoRollbackResult> {
  if (!(await checkpointTreeExists(cwd, baselineTree))) {
    return { ok: false, skipped: 'baseline_missing' }
  }
  const recoveryKey = `${step.stepKey}-pre-rollback`
  const current = await captureGitCheckpoint(cwd, recoveryKey)
  if (!current.ok || !current.treeHash) return { ok: false, skipped: 'no_recovery_snapshot' }
  if (!force) {
    const own = new Set(step.mutatedFiles.map((file) => relative(cwd, resolve(cwd, file))))
    const changed = await changedCheckpointPaths(cwd, baselineTree, current.treeHash)
    const files = changed.filter((file) => !own.has(file))
    if (files.length > 0) return { ok: false, skipped: 'unattributed_changes', files }
  }
  const anchor = await anchorCheckpointTree(cwd, current.treeHash, recoveryKey)
  if (!anchor.ok) return { ok: false, skipped: 'no_recovery_snapshot' }
  const restored = await preserveLedgerBytes(cwd, () => restoreGitCheckpoint(cwd, baselineTree))
  return {
    ok: restored.ok,
    rolledBackToTree: baselineTree,
    preRollbackTree: current.treeHash,
  }
}

const MISSION_ACTIONS: ReadonlySet<string> = new Set([
  'pause_mission',
  'resume_mission',
  'cancel_mission',
  'cancel_step',
  'reassign_step',
])

/** Steps that can be handed out now: interrupted ones, and waiting ones with nothing unmet. */
function launchableSteps(cwd: string): string[] {
  const store = readStepLedger(cwd)
  return Object.values(store.steps)
    .filter((step) => step.state === 'interrupted' || step.state === 'pending')
    .filter((step) => evaluateLaunchGate(step, store).ok)
    .map((step) => step.stepKey)
}

async function runMissionAction(
  action: string,
  input: Readonly<Record<string, unknown>>,
  context: unknown,
  cwd: string,
  sessionDomain: SubSessionDomainLike | undefined,
): Promise<Record<string, unknown>> {
  if (sessionDomain && (await isChildSession(sessionDomain, callerSessionID(context)))) {
    return { ok: false, error: 'Only the main conversation can pause, resume or cancel work.' }
  }
  const root = resolveSharedPantheonRoot(cwd)
  if (action === 'pause_mission') {
    const { paused } = pauseMission(root, 'zeus')
    return { ok: true, paused, running: listActiveWorkers().length }
  }
  if (action === 'resume_mission') {
    const batchRecovery = await recoverPendingEphemeralBatch(cwd)
    if (batchRecovery.state === 'manual_recovery') {
      return {
        ok: false,
        error: 'pending_batch_manual_recovery',
        batchRecovery,
      }
    }
    const interrupted = recoverInterruptedSteps(root)
    resumeMission(root, 'zeus')
    return { ok: true, batchRecovery, interrupted, ready: launchableSteps(cwd) }
  }
  if (action === 'cancel_mission') {
    return { ok: true, ...(await cancelMission(root, sessionDomain, 'zeus')) }
  }

  const stepKey = assertSafeStepKey(input.stepKey)
  if (!readStepLedger(cwd).steps[stepKey]) {
    return { ok: false, error: 'step_not_found', stepKey }
  }
  if (action === 'cancel_step') {
    const outcome = await cancelStep(root, sessionDomain, stepKey, 'zeus')
    return outcome.cancelledSteps.length > 0
      ? { ok: true, stepKey, stoppedWorkers: outcome.stoppedWorkers }
      : { ok: false, stepKey, error: 'This step is already closed.' }
  }

  const agent =
    typeof input.agent === 'string' ? canonicalAgentName(input.agent.trim().replace(/^@/, '')) : ''
  if (!agent) return { ok: false, stepKey, error: 'agent is required' }
  if (listActiveWorkers().some((worker) => worker.stepKey === stepKey)) {
    return {
      ok: false,
      stepKey,
      error: 'A worker is on this step now. Use cancel_step, or wait for it to finish.',
    }
  }
  const from = updateStepLedger(cwd, (ledger) => {
    const entry = ledger.steps[stepKey]
    if (!entry || entry.state === 'done' || entry.state === 'cancelled') return undefined
    const previous = entry.agent
    entry.agent = agent
    entry.updatedAt = new Date().toISOString()
    return previous
  })
  if (from === undefined) return { ok: false, stepKey, error: 'This step is already closed.' }
  recordMissionEvent(
    root,
    missionEvent('step_reassigned', 'zeus', { stepKey, detail: `${from} -> ${agent}` }),
  )
  return { ok: true, stepKey, agent, previousAgent: from }
}

const workflowFields = {
  touchedFilesCount: { type: 'integer', minimum: 0 },
  estimatedDiffLines: { type: 'integer', minimum: 0 },
  risk: { type: 'string', enum: ['low', 'medium', 'high'] },
  hasSchemaMigration: { type: 'boolean' },
  hasAuthOrSecurityChange: { type: 'boolean' },
  hasBreakingApiChange: { type: 'boolean' },
  explicitPlanRequested: { type: 'boolean' },
  ambiguous: { type: 'boolean' },
  requiresReview: { type: 'boolean' },
  independentWorkstreams: { type: 'integer', minimum: 0 },
}
function validScope(value: unknown): value is BoundedTaskInput {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Object.hasOwn(value, 'touchedFilesCount')
  )
    return false
  return Object.entries(value).every(([key, v]) => {
    if (!Object.hasOwn(workflowFields, key)) return false
    const spec = workflowFields[key as keyof typeof workflowFields]
    if ('enum' in spec) return typeof v === 'string' && spec.enum.includes(v)
    return spec.type === 'integer' ? Number.isSafeInteger(v) && v >= 0 : typeof v === 'boolean'
  })
}

export function createStepLedgerTool(
  fallbackDir?: string,
  sessionDomain?: SubSessionDomainLike,
  getAgent?: OutsideCallerHost['getAgent'],
  hostModelCatalog?: readonly NormalizedHostModel[],
  getHostModelCatalog?: () => Promise<readonly NormalizedHostModel[] | undefined>,
): PantheonToolDef {
  const callerHost: OutsideCallerHost = {
    getSession:
      typeof sessionDomain?.get === 'function'
        ? async (input) => sessionDomain.get?.(input)
        : undefined,
    getAgent,
  }
  return {
    name: 'pantheon_step_ledger',
    description:
      'Manage atomic Step-Ledger execution contracts with hard verification gates, Git checkpoints, bugfix reproduction tracking, and isolated sub-session step runner. ' +
      'Lifecycle: init_step | execute_step -> [record_reproduction] -> record_mutation -> record_verification -> complete_step | rollback_step | unblock_step | status. ' +
      'Ephemeral handoff: spawn_ephemeral or attach_ephemeral -> verify_ephemeral -> merge_ephemeral (preview mints a single-use MERGE- token; apply squashes it unstaged and repeats the recorded checks, undoing the merge when one fails, or discard deletes the branch). ' +
      'Mission control, only when the user asks: pause_mission (no new worker starts; running ones finish) | resume_mission | cancel_mission (stops every worker and closes the open steps; files stay) | cancel_step | reassign_step (agent).',
    input: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [
            'assess_workflow',
            'init_step',
            'execute_step',
            'spawn_ephemeral',
            'attach_ephemeral',
            'verify_ephemeral',
            'record_reproduction',
            'record_mutation',
            'record_verification',
            'complete_step',
            'rollback_step',
            'unblock_step',
            'merge_ephemeral',
            'scrub_checkpoints',
            'reassign_step',
            'cancel_step',
            'pause_mission',
            'resume_mission',
            'cancel_mission',
            'status',
          ],
          description:
            'Ledger operation (assess_workflow | init_step | execute_step | spawn_ephemeral | attach_ephemeral | verify_ephemeral | record_reproduction | record_mutation | record_verification | complete_step | rollback_step | unblock_step | merge_ephemeral | scrub_checkpoints | reassign_step | cancel_step | pause_mission | resume_mission | cancel_mission | status)',
        },
        stepKey: {
          type: 'string',
          description:
            'Unique atomic step id matching ^[a-zA-Z0-9._:-]{1,128}$ (no spaces or "..")',
        },
        scope: {
          type: 'object',
          description:
            'assess_workflow only. Evaluate a fresh scope without launching a worker or granting permission.',
          additionalProperties: false,
          required: ['touchedFilesCount'],
          properties: workflowFields,
        },
        stepKeys: {
          type: 'array',
          items: { type: 'string' },
          description:
            'merge_ephemeral batch: preview 2–16 disjoint reviewed steps on a clean base. Apply with its token to run combined checks, commit once and complete verified steps.',
        },
        objective: { type: 'string', description: 'Bounded step objective' },
        agent: { type: 'string', description: 'Assigned specialist agent' },
        branch: {
          type: 'string',
          description:
            'attach_ephemeral: existing local pantheon/eph/<stepKey> branch based on current HEAD. Clears prior review.',
        },
        baseHead: {
          type: 'string',
          description: 'attach_ephemeral: optional full expected HEAD commit ID.',
        },
        role: {
          type: 'string',
          description:
            'Worker role slug for spawn_ephemeral or attach_ephemeral. Built in: `challenger` tries to prove a risky plan or change wrong, `tracer` finds the cause of a failure that survived repairs; both change nothing and answer with a report.',
        },
        baseAgent: {
          type: 'string',
          description:
            'Canonical agent or project .opencode/agents/<name>.md specialist for spawn_ephemeral (default brontes, or apollo when readOnly)',
        },
        readOnly: {
          type: 'boolean',
          description:
            'When true on spawn_ephemeral, defaults baseAgent to apollo and mechanically rejects mutating base agents / discards worker mutations',
        },
        skills: {
          type: 'array',
          items: { type: 'string' },
          description:
            'spawn_ephemeral: installed skill IDs (from pantheon_skill_search); absolute SKILL.md paths are injected into the worker context. Unknown IDs are rejected.',
        },
        isolateWorktree: {
          type: 'boolean',
          description:
            'Create disposable sibling git worktree for spawn_ephemeral (default true; challenger and tracer work in the project itself)',
        },
        keepWorktree: {
          type: 'boolean',
          description: 'Retain disposable worktree after spawn_ephemeral finishes (default false)',
        },
        reuseSessionID: {
          type: 'string',
          description: 'Existing caller-owned session ID to reuse on execute_step',
        },
        model: {
          type: 'object',
          additionalProperties: false,
          properties: {
            providerID: { type: 'string' },
            id: { type: 'string' },
            variant: { type: 'string' },
          },
          required: ['providerID', 'id'],
          description:
            'Required provider/model/variant route for execute_step or spawn_ephemeral. The dispatch is refused if the resulting session does not expose this exact route.',
        },
        maxTurns: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          description:
            'Max continuation turns for execute_step/spawn_ephemeral (default 1 for execute_step, 8 for spawn_ephemeral)',
        },
        wallClockMs: {
          type: 'number',
          minimum: 0,
          description:
            'Per-worker wall-clock timeout in ms for execute_step/spawn_ephemeral (default 300000)',
        },
        maxCostUsd: {
          type: 'number',
          minimum: 0,
          description: 'Optional cumulative USD cost ceiling per worker sub-session',
        },
        ownedFiles: {
          type: 'array',
          items: { type: 'string' },
          description: 'Owned file paths/globs for worker lease boundary and prompt contract',
        },
        forbiddenFiles: {
          type: 'array',
          items: { type: 'string' },
          description: 'Forbidden file paths/globs that the worker must never modify',
        },
        autoVerify: {
          type: 'boolean',
          description:
            'When true on spawn_ephemeral, automatically run verifier diff review on preserved pantheon/eph/<stepKey> branch',
        },
        verifierAgent: {
          type: 'string',
          description: 'Verifier agent for autoVerify / verify_ephemeral (default "themis")',
        },
        branches: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ephemeral worker branches (pantheon/eph/<stepKey>) for verify_ephemeral',
        },
        to: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional recipient handles for spawn_ephemeral final [done]/[blocker] handoff (default ["zeus"], e.g. ["themis"])',
        },
        threadId: {
          type: 'string',
          description:
            'Optional coordination board threadId for spawn_ephemeral claim/[done] messages (defaults to goal, then stepKey)',
        },
        replyToSeq: {
          type: 'number',
          description: 'Optional board message #seq that the spawn_ephemeral auto-claim replies to',
        },
        goal: {
          type: 'string',
          description: 'Optional coordination goal slug/label for spawn_ephemeral board messages',
        },
        workstream: {
          type: 'string',
          description:
            'Optional structured workstream label shown in the spawn_ephemeral auto-claim message (avoids leaking raw objective text)',
        },
        extraContext: {
          type: 'string',
          description: 'Optional bounded context for isolated execute_step sub-session',
        },
        cleanupSession: {
          type: 'boolean',
          description: 'Remove ephemeral sub-session after execute_step (default: true)',
        },
        taskType: {
          type: 'string',
          enum: ['feature', 'bugfix', 'refactor', 'chore'],
          description: 'Task classification (bugfix enforces reproduction RED before edits)',
        },
        autoRollback: {
          type: 'boolean',
          description:
            'Restore baselineTree when verification exhausts reflex retries. Default: only when every changed file was recorded by record_mutation; true: always; false: never',
        },
        files: {
          type: 'array',
          items: { type: 'string' },
          description: 'Mutated file paths for record_mutation',
        },
        command: { type: 'string', description: 'Executed verification or reproduction command' },
        exitCode: { type: 'number', description: 'Exit code of the command' },
        durationMs: { type: 'number', description: 'Duration of verification command in ms' },
        dependsOn: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Prerequisite step keys for init_step. Unknown, self, or cyclic dependencies are rejected.',
        },
        cascade: {
          type: 'boolean',
          description:
            'rollback_step: also invalidate transitive dependents (blocked with blockedBy + cascadeReason)',
        },
        dryRun: {
          type: 'boolean',
          description: 'scrub_checkpoints: report what would be rewritten without persisting',
        },
        mode: {
          type: 'string',
          enum: ['preview', 'apply', 'discard'],
          description:
            'merge_ephemeral mode: preview (mint token, change nothing) | apply (squash merge) | discard (delete the branch)',
        },
        confirmToken: {
          type: 'string',
          description:
            'merge_ephemeral: the single-use MERGE-… token returned by mode:"preview" (required for apply/discard)',
        },
        allowDirty: {
          type: 'boolean',
          description:
            'merge_ephemeral: permit an unstaged/untracked working tree (staged changes are always refused)',
        },
        allowUnreviewed: {
          type: 'boolean',
          description:
            'merge_ephemeral apply: land a branch without an approved review. Only when the user asked for it; recorded on the step.',
        },
        allowFailedCheck: {
          type: 'boolean',
          description:
            'merge_ephemeral apply: keep the merge although its checks failed. Only when the user asked for it; recorded on the step.',
        },
        commit: {
          type: 'boolean',
          description:
            'merge_ephemeral apply: commit the squash instead of leaving it unstaged (default false, review-first). For disjoint siblings use fresh previews, commit:false and allowDirty:true after the first apply, then one integration commit and complete_step after verification.',
        },
      },
    },
    output: {},
    execute: async (input, context) => {
      try {
        const action = typeof input.action === 'string' ? input.action : 'status'
        const cwd = resolveToolCwd(context, fallbackDir)
        const now = Date.now()
        const nowIso = new Date(now).toISOString()

        if (action === 'assess_workflow') {
          if (!validScope(input.scope)) return jsonResult({ ok: false, error: 'invalid_scope' })
          const choice = selectDelegationWorkflow(input.scope)
          const mode = !choice.skipAthenaPlanning
            ? 'deep'
            : choice.reviewCycle.mode === 'cycle'
              ? 'standard'
              : 'direct'
          const entry =
            mode === 'direct' && typeof input.agent === 'string'
              ? canonicalAgentName(input.agent.replace(/^@/, ''))
              : 'zeus'
          const lookup = (await getAgent?.({ agentID: entry })) as
            | { data?: { mode?: string }; mode?: string }
            | undefined
          const role = lookup && 'data' in lookup ? lookup.data : lookup
          if (role?.mode !== 'primary' && role?.mode !== 'all')
            return jsonResult({ ok: false, error: 'entry_mode_denied', entry })
          return jsonResult({
            ok: true,
            mode,
            entry,
            reason: choice.reason,
            review: choice.reviewCycle.mode,
            planApproval: !choice.skipAthenaPlanning,
            advisory: true,
          })
        }
        if (action === 'status') {
          const mission = readMission(resolveSharedPantheonRoot(cwd))
          const store = readStepLedger(cwd)
          const entries = Object.values(store.steps) as StepLedgerEntry[]
          const nodes = entries as DependencyNode[]
          if (typeof input.stepKey === 'string' && input.stepKey.trim()) {
            const key = assertSafeStepKey(input.stepKey.trim())
            const step = store.steps[key]
            if (!step) return jsonResult({ ok: false, error: 'step_not_found', stepKey: key })
            return jsonResult({
              ok: true,
              step,
              gate: canTransitionStepToDone(step),
              ready: readyStepKeys(nodes).includes(key),
              unmet: unmetDependencies(nodes)[key] ?? [],
            })
          }
          const { shown, older } = currentSteps(entries)
          const shownKeys = new Set(shown.map((step) => step.stepKey))
          const graph = buildDependencyGraph(nodes)
          return jsonResult({
            ok: true,
            ...(mission.paused ? { mission: { paused: mission.paused } } : {}),
            steps: shown,
            ...(shown.length < entries.length
              ? { older, hint: 'status with a stepKey shows one of the older steps' }
              : {}),
            graph: {
              ...graph,
              waves: graph.waves
                .map((wave) => wave.filter((key) => shownKeys.has(key)))
                .filter((wave) => wave.length > 0),
            },
            orchestration: summarizeStepOrchestration(entries),
          })
        }

        if (MISSION_ACTIONS.has(action)) {
          return jsonResult(await runMissionAction(action, input, context, cwd, sessionDomain))
        }

        if (action === 'verify_ephemeral') {
          const branches = Array.isArray(input.branches)
            ? input.branches.filter(
                (b): b is string => typeof b === 'string' && b.trim().length > 0,
              )
            : []
          if (branches.length === 0) {
            return jsonResult({
              ok: false,
              error: 'branches array is required for verify_ephemeral',
            })
          }
          const reviewerRefused = await reviewerDenial(context, callerHost, input.verifierAgent)
          if (reviewerRefused) return jsonResult(reviewerRefused)
          const parentSid = callerSessionID(context)
          const verifyOut = await verifyEphemeralBranches({
            branches,
            sharedRoot: resolveSharedPantheonRoot(cwd),
            ...(typeof input.verifierAgent === 'string' && input.verifierAgent.trim()
              ? { verifierAgent: input.verifierAgent.trim() }
              : {}),
            ...(sessionDomain ? { sessionDomain } : {}),
            ...(parentSid ? { parentSessionID: parentSid } : {}),
          })
          return jsonResult(verifyOut)
        }

        if (action === 'scrub_checkpoints') {
          const outcome = await scrubCheckpointHistory(cwd, { dryRun: input.dryRun === true })
          return jsonResult(outcome)
        }

        if (action === 'merge_ephemeral' && input.stepKeys !== undefined) {
          if (
            !Array.isArray(input.stepKeys) ||
            input.stepKeys.length < 2 ||
            input.stepKeys.length > 16 ||
            new Set(input.stepKeys).size !== input.stepKeys.length ||
            input.stepKey !== undefined ||
            input.allowDirty ||
            input.allowFailedCheck ||
            input.allowUnreviewed ||
            input.commit === false ||
            input.cascade ||
            (input.mode !== undefined && input.mode !== 'preview' && input.mode !== 'apply')
          )
            return jsonResult({ ok: false, error: 'invalid_batch_options' })
          return jsonResult(
            await mergeEphemeralBatch(
              cwd,
              input.stepKeys.map(assertSafeStepKey),
              input.mode === 'apply' ? 'apply' : 'preview',
              typeof input.confirmToken === 'string' ? input.confirmToken : undefined,
              (context as { sessionID?: string } | undefined)?.sessionID,
            ),
          )
        }

        const key = assertSafeStepKey(input.stepKey)

        let requiredRoute: { providerID: string; id: string; variant?: string } | undefined
        let effectiveHostModelCatalog = hostModelCatalog
        if (
          (action === 'execute_step' || action === 'spawn_ephemeral') &&
          input.model !== undefined
        ) {
          const route = input.model as Record<string, unknown>
          if (
            !route ||
            typeof route !== 'object' ||
            Array.isArray(route) ||
            Object.keys(route).some((key) => !['providerID', 'id', 'variant'].includes(key)) ||
            [
              route.providerID,
              route.id,
              ...(route.variant === undefined ? [] : [route.variant]),
            ].some((v) => typeof v !== 'string' || !v.trim())
          )
            return jsonResult({ ok: false, error: 'invalid_model_route' })
          requiredRoute = input.model as { providerID: string; id: string; variant?: string }
          if (getHostModelCatalog) {
            // Fail closed on read error rather than falling back to a stale setup snapshot.
            effectiveHostModelCatalog = await getHostModelCatalog().catch(() => undefined)
          }
          const error = validateRequiredModelRoute(requiredRoute, effectiveHostModelCatalog)
          if (error) return jsonResult({ ok: false, error, requestedRoute: requiredRoute })
        }

        if (action === 'attach_ephemeral') {
          const inspected = await inspectExternalBranch(cwd, key, input.branch, input.baseHead)
          if ('error' in inspected) return jsonResult({ ok: false, error: inspected.error })
          const role = input.role
          if (
            role !== undefined &&
            (typeof role !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(role))
          )
            return jsonResult({ ok: false, error: 'invalid_role' })
          return jsonResult(
            updateStepLedger(resolveSharedPantheonRoot(cwd), (ledger) => {
              const step = ledger.steps[key]
              if (!step) return { ok: false, error: 'step_not_found' }
              if (
                step.state !== 'in_progress' ||
                step.worker ||
                step.ephemeral?.mergedAt ||
                step.ephemeral?.discardedAt ||
                (step.ephemeral?.branch && step.ephemeral.branch !== inspected.branch)
              )
                return { ok: false, error: 'step_unavailable' }
              const overlap = validateSameWaveOwnedFilesOverlap(
                key,
                step.dependsOn,
                step.ownedFiles ?? [],
                ledger.steps,
              )
              if (!overlap.ok) return overlap.failure
              step.ephemeral = {
                branch: inspected.branch,
                baseHead: inspected.baseHead,
                role: role ?? step.ephemeral?.role ?? step.agent,
                ...(step.ephemeral?.worktreeDir ? { worktreeDir: step.ephemeral.worktreeDir } : {}),
              }
              step.updatedAt = nowIso
              return { ok: true, step }
            }),
          )
        }

        if (action === 'merge_ephemeral') {
          const callerSidMerge =
            typeof (context as { sessionID?: unknown } | undefined)?.sessionID === 'string'
              ? (context as { sessionID?: string }).sessionID
              : undefined
          const mergeOut = await mergeEphemeralStep({
            cwd,
            stepKey: key,
            // The tool input is untyped JSON: pass the raw string through so the
            // module can refuse an unknown mode instead of silently previewing.
            ...(typeof input.mode === 'string'
              ? { mode: input.mode as 'preview' | 'apply' | 'discard' }
              : {}),
            ...(typeof input.confirmToken === 'string' && input.confirmToken.trim()
              ? { confirmToken: input.confirmToken.trim() }
              : {}),
            ...(typeof input.allowDirty === 'boolean' ? { allowDirty: input.allowDirty } : {}),
            ...(typeof input.commit === 'boolean' ? { commit: input.commit } : {}),
            ...(input.allowUnreviewed === true ? { allowUnreviewed: true } : {}),
            ...(input.allowFailedCheck === true ? { allowFailedCheck: true } : {}),
            ...(typeof input.cascade === 'boolean' ? { cascade: input.cascade } : {}),
            ...(callerSidMerge ? { sessionID: callerSidMerge } : {}),
          })
          return jsonResult(mergeOut)
        }

        if (action === 'init_step') {
          const objective = typeof input.objective === 'string' ? input.objective.trim() : ''
          if (!objective) return jsonResult({ ok: false, error: 'objective is required' })
          const agent =
            typeof input.agent === 'string' && input.agent.trim()
              ? canonicalAgentName(input.agent.trim().replace(/^@/, ''))
              : 'specialist'
          const rawTaskType = input.taskType
          const taskType: StepTaskType | undefined =
            rawTaskType === 'feature' ||
            rawTaskType === 'bugfix' ||
            rawTaskType === 'refactor' ||
            rawTaskType === 'chore'
              ? rawTaskType
              : undefined
          const requestedDeps = normalizeDependencies(input.dependsOn)
          const ownedFiles = Array.isArray(input.ownedFiles)
            ? input.ownedFiles.filter(
                (f): f is string => typeof f === 'string' && f.trim().length > 0,
              )
            : []
          const forbiddenFiles = Array.isArray(input.forbiddenFiles)
            ? input.forbiddenFiles.filter(
                (f): f is string => typeof f === 'string' && f.trim().length > 0,
              )
            : []

          // Fast reject before touching git; re-validated under the ledger lock.
          const precheckStore = readStepLedger(cwd)
          const precheck = validateDependencies(
            key,
            requestedDeps,
            Object.values(precheckStore.steps) as DependencyNode[],
          )
          if (!precheck.ok) return jsonResult(dependencyFailurePayload(key, precheck))
          const precheckOverlap = validateSameWaveOwnedFilesOverlap(
            key,
            precheck.dependencies,
            ownedFiles,
            precheckStore.steps,
          )
          if (!precheckOverlap.ok) return jsonResult(precheckOverlap.failure)

          const ckpt = await captureGitCheckpoint(cwd, key)
          // Anchor the baseline under a ref so Git GC cannot prune it; the
          // checkpoint stays restorable for as long as the step exists.
          const anchor =
            ckpt.ok && ckpt.treeHash
              ? await anchorCheckpointTree(cwd, ckpt.treeHash, key)
              : undefined
          const outcome = updateStepLedger(cwd, (ledger) => {
            const validation = validateDependencies(
              key,
              requestedDeps,
              Object.values(ledger.steps) as DependencyNode[],
            )
            if (!validation.ok) {
              return { ok: false as const, failure: dependencyFailurePayload(key, validation) }
            }
            const overlapCheck = validateSameWaveOwnedFilesOverlap(
              key,
              validation.dependencies,
              ownedFiles,
              ledger.steps,
            )
            if (!overlapCheck.ok) {
              return { ok: false as const, failure: overlapCheck.failure }
            }
            const deps = validation.dependencies
            const unmetDeps = deps.filter((dep) => ledger.steps[dep]?.state !== 'done')
            const state: StepState =
              deps.length > 0 && unmetDeps.length > 0 ? 'pending' : 'in_progress'
            const entry: StepLedgerEntry = {
              stepKey: key,
              objective,
              agent,
              state,
              ...(taskType ? { taskType } : {}),
              ...(ckpt.ok && ckpt.treeHash ? { baselineTree: ckpt.treeHash } : {}),
              ...(anchor?.ok && anchor.ref ? { baselineRef: anchor.ref } : {}),
              ...(deps.length > 0 ? { dependsOn: deps } : {}),
              ...(ownedFiles.length > 0 ? { ownedFiles } : {}),
              ...(forbiddenFiles.length > 0 ? { forbiddenFiles } : {}),
              mutatedFiles: [],
              lastMutationAt: null,
              lastVerifiedAt: null,
              updatedAt: nowIso,
            }
            ledger.steps[key] = entry
            return { ok: true as const, entry, unmetDeps }
          })
          if (!outcome.ok) return jsonResult(outcome.failure)

          // Said while planning, so nobody launches four workers to learn it.
          const caller = (context as { agent?: unknown } | undefined)?.agent
          const refused =
            isOutsideCaller(caller) && agent !== 'specialist'
              ? await launchDenial(context, callerHost, agent, 'spawn_ephemeral', key)
              : undefined
          return jsonResult({
            ok: true,
            step: outcome.entry,
            ...(refused ? { cannotLaunch: refused.message } : {}),
            ...(outcome.entry.state === 'pending' ? { unmet: outcome.unmetDeps } : {}),
          })
        }

        if (action === 'execute_step') {
          if (!sessionDomain) {
            return jsonResult({ ok: false, error: 'host session domain unavailable' })
          }
          const launchStore = readStepLedger(cwd)
          const launchGate = evaluateLaunchGate(launchStore.steps[key], launchStore)
          if (!launchGate.ok) return jsonResult({ ...launchGate, stepKey: key })
          const objective =
            typeof input.objective === 'string' && input.objective.trim()
              ? input.objective.trim()
              : (launchStore.steps[key]?.objective ?? '')
          if (!objective) return jsonResult({ ok: false, error: 'objective is required' })
          const agent =
            typeof input.agent === 'string' && input.agent.trim()
              ? canonicalAgentName(input.agent.trim().replace(/^@/, ''))
              : (launchStore.steps[key]?.agent ?? 'brontes')
          const delegationDenial = await launchDenial(
            context,
            callerHost,
            agent,
            'execute_step',
            key,
          )
          if (delegationDenial) return jsonResult(delegationDenial)
          const effectiveOwnedFiles = declaredFiles(
            input.ownedFiles,
            launchStore.steps[key]?.ownedFiles,
          )
          const effectiveForbiddenFiles = declaredFiles(
            input.forbiddenFiles,
            launchStore.steps[key]?.forbiddenFiles,
          )
          const overlapCheck = validateSameWaveOwnedFilesOverlap(
            key,
            launchStore.steps[key]?.dependsOn,
            effectiveOwnedFiles,
            launchStore.steps,
          )
          if (!overlapCheck.ok) return jsonResult(overlapCheck.failure)
          const slot = await claimStepWorker({
            context,
            sessionDomain,
            cwd,
            kind: 'step',
            agent,
            stepKey: key,
            ownedFiles: effectiveOwnedFiles,
          })
          if (!slot.ok) return jsonResult({ ...slot, stepKey: key })
          const claim = claimStepForLaunch(cwd, key, nowIso)
          if (!claim.ok) {
            releaseWorker(slot.worker.id, 'error')
            return jsonResult({ ...claim.gate, stepKey: key })
          }
          const rawTaskType = input.taskType
          const taskType: StepTaskType | undefined =
            rawTaskType === 'feature' ||
            rawTaskType === 'bugfix' ||
            rawTaskType === 'refactor' ||
            rawTaskType === 'chore'
              ? rawTaskType
              : launchStore.steps[key]?.taskType
          const parentSid = callerSessionID(context)
          let ok = false
          try {
            const runOut = await runAtomicStepSubSession({
              ...(requiredRoute && effectiveHostModelCatalog
                ? {
                    model: requiredRoute,
                    requiredModelRoute: true,
                    hostModelCatalog: effectiveHostModelCatalog,
                  }
                : {}),
              sessionDomain,
              cwd,
              stepKey: key,
              objective,
              agent,
              ...(taskType ? { taskType } : {}),
              ...(parentSid ? { parentSessionID: parentSid } : {}),
              ...(typeof input.extraContext === 'string'
                ? { extraContext: input.extraContext }
                : {}),
              ...(typeof input.cleanupSession === 'boolean'
                ? { cleanupSession: input.cleanupSession }
                : {}),
              ...(typeof input.reuseSessionID === 'string' && input.reuseSessionID.trim()
                ? { reuseSessionID: input.reuseSessionID.trim() }
                : {}),
              ...(typeof input.maxTurns === 'number' && Number.isInteger(input.maxTurns)
                ? { maxTurns: input.maxTurns }
                : {}),
              ...(typeof input.wallClockMs === 'number' && Number.isFinite(input.wallClockMs)
                ? { wallClockMs: input.wallClockMs }
                : {}),
              ...(typeof input.maxCostUsd === 'number' && Number.isFinite(input.maxCostUsd)
                ? { maxCostUsd: input.maxCostUsd }
                : {}),
              ...(effectiveOwnedFiles.length > 0 ? { ownedFiles: effectiveOwnedFiles } : {}),
              ...(effectiveForbiddenFiles.length > 0
                ? { forbiddenFiles: effectiveForbiddenFiles }
                : {}),
              onSession: (sessionID) => startedWorker(cwd, key, slot.worker.id, sessionID),
              ...(Array.isArray(input.to)
                ? { to: input.to.filter((entry): entry is string => typeof entry === 'string') }
                : {}),
            })
            ok = runOut.ok
            return jsonResult(runOut)
          } finally {
            finishedWorker(cwd, key, slot.worker.id, ok)
          }
        }

        if (action === 'spawn_ephemeral') {
          if (!sessionDomain) {
            return jsonResult({ ok: false, error: 'host session domain unavailable' })
          }
          const launchStore = readStepLedger(cwd)
          const launchGate = evaluateLaunchGate(launchStore.steps[key], launchStore)
          if (!launchGate.ok) return jsonResult({ ...launchGate, stepKey: key })
          const objective =
            typeof input.objective === 'string' && input.objective.trim()
              ? input.objective.trim()
              : (launchStore.steps[key]?.objective ?? '')
          if (!objective) return jsonResult({ ok: false, error: 'objective is required' })
          const targetBaseAgent =
            typeof input.baseAgent === 'string' && input.baseAgent.trim()
              ? input.baseAgent.trim().replace(/^@/, '')
              : input.readOnly === true
                ? 'apollo'
                : 'brontes'
          const delegationDenial = await launchDenial(
            context,
            callerHost,
            targetBaseAgent,
            'spawn_ephemeral',
            key,
          )
          if (delegationDenial) return jsonResult(delegationDenial)
          const reviewerRefused = await reviewerDenial(
            context,
            callerHost,
            input.verifierAgent,
            key,
          )
          if (reviewerRefused) return jsonResult(reviewerRefused)
          const effectiveOwnedFiles = declaredFiles(
            input.ownedFiles,
            launchStore.steps[key]?.ownedFiles,
          )
          const effectiveForbiddenFiles = declaredFiles(
            input.forbiddenFiles,
            launchStore.steps[key]?.forbiddenFiles,
          )
          const overlapCheck = validateSameWaveOwnedFilesOverlap(
            key,
            launchStore.steps[key]?.dependsOn,
            effectiveOwnedFiles,
            launchStore.steps,
          )
          if (!overlapCheck.ok) return jsonResult(overlapCheck.failure)
          const slot = await claimStepWorker({
            context,
            sessionDomain,
            cwd,
            kind: 'ephemeral',
            agent: targetBaseAgent,
            stepKey: key,
            ownedFiles: effectiveOwnedFiles,
          })
          if (!slot.ok) return jsonResult({ ...slot, stepKey: key })
          const claim = claimStepForLaunch(cwd, key, nowIso)
          if (!claim.ok) {
            releaseWorker(slot.worker.id, 'error')
            return jsonResult({ ...claim.gate, stepKey: key })
          }
          const role =
            typeof input.role === 'string' && input.role.trim()
              ? input.role.trim()
              : deriveEphemeralRoleSlug(`worker-${key}`)
          const parentSid = callerSessionID(context)
          let workerSessionID: string | undefined
          let ok = false
          try {
            const ephOut = await spawnEphemeralWorker({
              sessionDomain,
              cwd,
              stepKey: key,
              role,
              objective,
              ...(typeof input.baseAgent === 'string' && input.baseAgent.trim()
                ? { baseAgent: input.baseAgent.trim() }
                : {}),
              ...(requiredRoute && effectiveHostModelCatalog
                ? { model: requiredRoute, hostModelCatalog: effectiveHostModelCatalog }
                : {}),
              ...(typeof input.readOnly === 'boolean' ? { readOnly: input.readOnly } : {}),
              ...(Array.isArray(input.skills)
                ? {
                    skills: input.skills.filter(
                      (entry): entry is string => typeof entry === 'string',
                    ),
                  }
                : {}),
              ...(typeof input.isolateWorktree === 'boolean'
                ? { isolateWorktree: input.isolateWorktree }
                : {}),
              ...(typeof input.keepWorktree === 'boolean'
                ? { keepWorktree: input.keepWorktree }
                : {}),
              ...(parentSid ? { parentSessionID: parentSid } : {}),
              ...(typeof input.extraContext === 'string'
                ? { extraContext: input.extraContext }
                : {}),
              ...(typeof input.maxTurns === 'number' && Number.isInteger(input.maxTurns)
                ? { maxTurns: input.maxTurns }
                : {}),
              ...(typeof input.wallClockMs === 'number' && Number.isFinite(input.wallClockMs)
                ? { wallClockMs: input.wallClockMs }
                : {}),
              ...(typeof input.maxCostUsd === 'number' && Number.isFinite(input.maxCostUsd)
                ? { maxCostUsd: input.maxCostUsd }
                : {}),
              ...(effectiveOwnedFiles.length > 0 ? { ownedFiles: effectiveOwnedFiles } : {}),
              ...(effectiveForbiddenFiles.length > 0
                ? { forbiddenFiles: effectiveForbiddenFiles }
                : {}),
              onSession: (sessionID) => {
                startedWorker(cwd, key, slot.worker.id, sessionID)
                registerBoardIdentity(sessionID, role)
                workerSessionID = sessionID
              },
              ...(typeof input.autoVerify === 'boolean' ? { autoVerify: input.autoVerify } : {}),
              ...(typeof input.verifierAgent === 'string' && input.verifierAgent.trim()
                ? { verifierAgent: input.verifierAgent.trim() }
                : {}),
              ...(Array.isArray(input.to)
                ? { to: input.to.filter((entry): entry is string => typeof entry === 'string') }
                : {}),
              ...(typeof input.threadId === 'string' && input.threadId.trim()
                ? { threadId: input.threadId.trim() }
                : {}),
              ...(typeof input.replyToSeq === 'number' &&
              Number.isInteger(input.replyToSeq) &&
              input.replyToSeq > 0
                ? { replyToSeq: input.replyToSeq }
                : {}),
              ...(typeof input.goal === 'string' && input.goal.trim()
                ? { goal: input.goal.trim() }
                : {}),
              ...(typeof input.workstream === 'string' && input.workstream.trim()
                ? { workstream: input.workstream.trim() }
                : {}),
            })
            ok = ephOut.ok
            return jsonResult(ephOut)
          } finally {
            if (workerSessionID) unregisterBoardIdentity(workerSessionID)
            finishedWorker(cwd, key, slot.worker.id, ok)
          }
        }

        if (action === 'record_reproduction') {
          const command = typeof input.command === 'string' ? input.command.trim() : ''
          const { exitCode } = commandOutcome(command, input, context)
          if (!command) return jsonResult({ ok: false, error: 'command is required' })
          if (exitCode === 0) {
            return jsonResult({
              ok: false,
              error: 'Bugfix reproduction must demonstrate a failing test/probe (exitCode !== 0)',
            })
          }
          const outcome = updateStepLedger(cwd, (ledger) => {
            const entry = ledger.steps[key]
            if (!entry) return { kind: 'missing' as const }
            entry.reproductionCommand = command
            entry.reproductionExitCode = exitCode
            entry.reproductionRecordedAt = now
            entry.updatedAt = nowIso
            return { kind: 'ok' as const, step: entry }
          })
          if (outcome.kind === 'missing') {
            return jsonResult({ ok: false, error: `Step "${key}" is not initialized` })
          }
          return jsonResult({ ok: true, reproduced: true, step: outcome.step })
        }

        if (action === 'rollback_step') {
          const preStore = readStepLedger(cwd)
          const step = preStore.steps[key]
          if (!step) {
            return jsonResult({ ok: false, error: `Step "${key}" is not initialized` })
          }
          if (!step.baselineTree) {
            return jsonResult({ ok: false, error: `Step "${key}" has no Git baselineTree`, step })
          }
          const cascade = input.cascade === true
          const doneDependentKeys = (store: StepLedgerStore): string[] =>
            cascadeBlock(
              Object.values(store.steps) as DependencyNode[],
              key,
              'manual_rollback_step',
            )
              .filter((target) => store.steps[target.stepKey]?.state === 'done')
              .map((target) => target.stepKey)

          // Fast refusal before the lock (cheap, no tree touched).
          const preflightDone = doneDependentKeys(preStore)
          if (preflightDone.length > 0 && !cascade) {
            return jsonResult({
              ok: false,
              error: 'dependents_done',
              dependents: preflightDone,
              treeUntouched: true,
              hint: 'Re-run rollback_step with cascade:true to invalidate dependents explicitly.',
              step,
            })
          }

          // Authoritative decision **under the lock and before any restore**: a
          // refusal must be a no-op, never a tree rollback followed by an error.
          const decision = updateStepLedger(cwd, (ledger) => {
            const current = ledger.steps[key]
            if (!current) return { kind: 'missing' as const }
            const lateDone = doneDependentKeys(ledger)
            if (lateDone.length > 0 && !cascade) {
              return { kind: 'refused' as const, dependents: lateDone }
            }
            return { kind: 'proceed' as const }
          })
          if (decision.kind === 'missing') {
            return jsonResult({ ok: false, error: `Step "${key}" is not initialized` })
          }
          if (decision.kind === 'refused') {
            return jsonResult({
              ok: false,
              error: 'dependents_done',
              dependents: decision.dependents,
              treeUntouched: true,
              step,
            })
          }

          // A pruned baseline (GC, manual object cleanup) must fail loudly and
          // leave everything untouched — never "succeed" by restoring nothing.
          // Checked after the refusal decision: a refusal must win without
          // touching the object database, and this stays before any mutation.
          if (!(await checkpointTreeExists(cwd, step.baselineTree))) {
            return jsonResult({
              ok: false,
              error: 'baseline_missing',
              baselineTree: step.baselineTree,
              ...(step.baselineRef ? { baselineRef: step.baselineRef } : {}),
              treeUntouched: true,
              hint: 'The checkpoint tree no longer exists (pruned by Git or by a manual object cleanup). Re-initialize the step to capture a fresh baseline, or restore the recorded tree from a backup.',
              step,
            })
          }

          // Snapshot the pre-rollback tree so a late refusal can be undone and
          // the caller always has a recovery handle.
          const preRollback = await captureGitCheckpoint(cwd, `${key}-pre-rollback`)
          // The primary restore is protected too: a checkpoint captured before
          // `.pantheon/` was excluded would otherwise roll the live ledger back.
          const baselineTree = step.baselineTree
          const rb = await preserveLedgerBytes(cwd, () => restoreGitCheckpoint(cwd, baselineTree))
          const cascadeReason = `Step "${key}" was rolled back; dependent invalidated by cascade`
          const outcome = updateStepLedger(cwd, (ledger) => {
            const entry = ledger.steps[key]
            if (!entry) return { kind: 'missing' as const }
            // A dependent can only complete after our restore, inside this window.
            const lateDone = doneDependentKeys(ledger)
            if (lateDone.length > 0 && !cascade) {
              return { kind: 'late_refusal' as const, dependents: lateDone }
            }
            if (rb.ok) {
              entry.state = 'rolled_back'
              entry.rolledBackAt = nowIso
            } else {
              entry.state = 'blocked'
            }
            delete entry.blockedBy
            delete entry.cascadeReason
            entry.updatedAt = nowIso
            const invalidated = cascade ? applyCascade(ledger, key, cascadeReason, nowIso) : []
            return {
              kind: 'rolled' as const,
              step: entry,
              invalidated,
              blocked: invalidated.map((item) => item.stepKey),
            }
          })
          if (outcome.kind === 'missing') {
            // The entry vanished between the decision and the commit: the tree
            // is already restored, so compensate and report the real state —
            // never leave the caller with a destroyed tree and a bare error.
            const compensation = await preserveLedgerBytes(cwd, () =>
              compensateRollbackTree(cwd, preRollback),
            )
            return jsonResult({
              ok: false,
              error: `Step "${key}" is not initialized`,
              ...compensationPayload(compensation),
              hint: compensation.restored
                ? 'The step entry disappeared during the rollback; the pre-rollback tree was restored.'
                : 'The step entry disappeared during the rollback and the tree could not be restored — recover it from restoreFailed.checkpoint.',
            })
          }
          if (outcome.kind === 'late_refusal') {
            // Undo our restore so the refusal stays a no-op. `restoredTree` is
            // only reported when the compensation actually succeeded.
            const compensation = await preserveLedgerBytes(cwd, () =>
              compensateRollbackTree(cwd, preRollback),
            )
            return jsonResult({
              ok: false,
              error: 'dependents_done',
              dependents: outcome.dependents,
              ...compensationPayload(compensation),
              hint: compensation.restored
                ? 'A dependent completed during the rollback; the pre-rollback tree was restored and nothing changed.'
                : 'A dependent completed during the rollback and the tree could not be restored — recover it from restoreFailed.checkpoint.',
              step,
            })
          }

          getSharedBus().emit('step:rollback', {
            stepKey: key,
            reason: 'manual_rollback_step',
            restoredTree: step.baselineTree,
            success: rb.ok,
            timestamp: Date.now(),
          })
          const latest = readStepLedger(cwd)
          for (const blockedKey of outcome.blocked)
            emitBlocked(blockedKey, latest.steps[blockedKey])
          return jsonResult({
            ok: rb.ok,
            // Distinct from `restoredTree` (which only ever reports a verified
            // compensating restore): this is the tree the rollback moved to.
            rolledBackToTree: step.baselineTree,
            ...(preRollback.treeHash ? { preRollbackTree: preRollback.treeHash } : {}),
            error: rb.reason,
            step: outcome.step,
            ...(cascade ? { invalidated: outcome.invalidated } : {}),
          })
        }

        if (
          (action === 'record_mutation' || action === 'record_verification') &&
          readStepLedger(cwd).steps[key]?.state === 'cancelled'
        ) {
          return jsonResult({ ok: false, error: 'step_cancelled', hint: CANCELLED_HINT })
        }

        if (action === 'record_mutation') {
          const files = Array.isArray(input.files) ? input.files.map(String) : []
          const outcome = updateStepLedger(cwd, (ledger) => {
            const entry = ledger.steps[key]
            if (!entry) return { kind: 'missing' as const }
            entry.mutatedFiles = Array.from(new Set([...entry.mutatedFiles, ...files]))
            entry.lastMutationAt = now
            if (entry.state === 'done') entry.state = 'in_progress'
            entry.updatedAt = nowIso
            return { kind: 'ok' as const, step: entry }
          })
          if (outcome.kind === 'missing') {
            return jsonResult({ ok: false, error: `Step "${key}" is not initialized` })
          }
          return jsonResult({ ok: true, step: outcome.step })
        }

        if (action === 'record_verification') {
          const command = typeof input.command === 'string' ? input.command.trim() : ''
          const { exitCode, evidence, agent: verifiedBy } = commandOutcome(command, input, context)
          const durationMs = typeof input.durationMs === 'number' ? input.durationMs : 0
          if (!command) return jsonResult({ ok: false, error: 'command is required' })

          const outcome = updateStepLedger(cwd, (ledger) => {
            const entry = ledger.steps[key]
            if (!entry) return { kind: 'missing' as const }
            entry.verificationCommand = command
            entry.verificationExitCode = exitCode
            entry.verificationEvidence = evidence
            if (verifiedBy === undefined) delete entry.verifiedBy
            else entry.verifiedBy = verifiedBy
            entry.lastVerifiedAt = now
            entry.verificationAttempts = (entry.verificationAttempts ?? 0) + 1
            if (exitCode !== 0) {
              entry.verificationFailures = (entry.verificationFailures ?? 0) + 1
            }
            entry.updatedAt = nowIso

            if (exitCode === 0) {
              stepReflex.evaluate(key, entry.agent, [])
              const receipt = createExecutionReceipt({
                taskID: key,
                agent: entry.agent,
                files: entry.mutatedFiles.map((f) => ({ path: f, content: `${key}:${f}:${now}` })),
                testSlice: { command, exitCode: 0, durationMs },
              })
              entry.receiptId = receipt.receiptId
              // A cascade block is only lifted by `unblock_step` (or by being
              // re-initialized). A passing verification never unblocks: that
              // would let a dependent complete while its prerequisite is
              // rolled_back.
              return { kind: 'verified' as const, receiptId: receipt.receiptId, step: entry }
            }

            const reflex = stepReflex.evaluate(key, entry.agent, [
              {
                file: entry.mutatedFiles[0] ?? key,
                error: `Verification command "${command}" failed with exit code ${exitCode}`,
              },
            ])
            if (reflex.action === 'escalate') {
              entry.state = 'blocked'
              return {
                kind: 'escalate' as const,
                reflex,
                step: entry,
                baselineTree: entry.baselineTree,
              }
            }
            return { kind: 'failed' as const, reflex, step: entry }
          })
          if (outcome.kind === 'missing') {
            return jsonResult({ ok: false, error: `Step "${key}" is not initialized` })
          }
          if (outcome.kind === 'verified') {
            return jsonResult({
              ok: true,
              verified: true,
              receiptId: outcome.receiptId,
              step: outcome.step,
            })
          }
          if (outcome.kind === 'failed') {
            return jsonResult({
              ok: false,
              verified: false,
              reflex: outcome.reflex,
              step: outcome.step,
            })
          }

          // Reflex escalation: bounded retries are exhausted. Cascade the
          // invalidation like an explicit rollback so dependents never keep a
          // stale "ready" state.
          const cascadeReason = `Step "${key}" exhausted reflexive retries; dependent invalidated by cascade`
          let blocked: string[] = []
          if (input.autoRollback !== false && outcome.baselineTree) {
            const rollbackResult = await autoRollbackStep(
              cwd,
              outcome.step,
              outcome.baselineTree,
              input.autoRollback === true,
            )
            const rb = { ok: rollbackResult.ok }
            const patched = updateStepLedger(cwd, (ledger) => {
              const entry = ledger.steps[key]
              if (!entry) return { step: undefined, blocked: [] as string[] }
              if (rb.ok) {
                entry.state = 'rolled_back'
                entry.rolledBackAt = nowIso
              } else {
                entry.state = 'blocked'
              }
              entry.updatedAt = nowIso
              const invalidated = applyCascade(ledger, key, cascadeReason, nowIso)
              return { step: entry, blocked: invalidated.map((item) => item.stepKey) }
            })
            blocked = patched.blocked
            getSharedBus().emit('step:rollback', {
              stepKey: key,
              reason: outcome.reflex.reason,
              restoredTree: outcome.baselineTree,
              success: rb.ok,
              timestamp: Date.now(),
            })
            const latest = readStepLedger(cwd)
            for (const blockedKey of blocked) emitBlocked(blockedKey, latest.steps[blockedKey])
            const strategy = recordStepStrategyOutcome(
              resolveMemoryStoreCwd(context, fallbackDir),
              latest,
              patched.step ?? outcome.step,
              { success: false, errorClass: 'verification_failed', now },
            )
            return jsonResult({
              ok: false,
              verified: false,
              reflex: outcome.reflex,
              rollback: rollbackResult,
              step: patched.step ?? outcome.step,
              strategy: strategyPayload(strategy),
              ...(blocked.length > 0 ? { blocked } : {}),
            })
          }

          const patched = updateStepLedger(cwd, (ledger) => {
            const entry = ledger.steps[key]
            if (!entry) return { step: undefined, blocked: [] as string[] }
            entry.state = 'blocked'
            entry.updatedAt = nowIso
            const invalidated = applyCascade(ledger, key, cascadeReason, nowIso)
            return { step: entry, blocked: invalidated.map((item) => item.stepKey) }
          })
          const latest = readStepLedger(cwd)
          for (const blockedKey of patched.blocked) {
            emitBlocked(blockedKey, latest.steps[blockedKey])
          }
          const strategy = recordStepStrategyOutcome(
            resolveMemoryStoreCwd(context, fallbackDir),
            latest,
            patched.step ?? outcome.step,
            { success: false, errorClass: 'verification_failed', now },
          )
          return jsonResult({
            ok: false,
            verified: false,
            reflex: outcome.reflex,
            step: patched.step ?? outcome.step,
            strategy: strategyPayload(strategy),
            ...(patched.blocked.length > 0 ? { blocked: patched.blocked } : {}),
          })
        }

        if (action === 'unblock_step') {
          const outcome = updateStepLedger(cwd, (ledger) => {
            const entry = ledger.steps[key]
            if (!entry) return { kind: 'missing' as const }
            if (entry.state !== 'blocked') {
              return { kind: 'not_blocked' as const, state: entry.state, step: entry }
            }
            const unmet = (entry.dependsOn ?? []).filter(
              (dep) => ledger.steps[dep]?.state !== 'done',
            )
            if (unmet.length > 0) return { kind: 'unmet' as const, unmet, step: entry }
            entry.state = 'in_progress'
            entry.updatedAt = nowIso
            delete entry.blockedBy
            delete entry.cascadeReason
            return { kind: 'unblocked' as const, step: entry }
          })
          if (outcome.kind === 'missing') {
            return jsonResult({ ok: false, error: `Step "${key}" is not initialized` })
          }
          if (outcome.kind === 'unmet') {
            return jsonResult({
              ok: false,
              error: 'dependencies_unmet',
              unmet: outcome.unmet,
              step: outcome.step,
            })
          }
          if (outcome.kind === 'not_blocked') {
            return jsonResult({
              ok: false,
              error: 'not_blocked',
              state: outcome.state,
              step: outcome.step,
            })
          }
          return jsonResult({ ok: true, status: 'in_progress', step: outcome.step })
        }

        if (action === 'complete_step') {
          const outcome = updateStepLedger(cwd, (ledger) => completeLedgerStep(ledger, key, nowIso))
          if (outcome.kind === 'missing') {
            return jsonResult({ ok: false, error: `Step "${key}" is not initialized` })
          }
          if (outcome.kind === 'unmet') {
            return jsonResult({
              ok: false,
              error: 'dependencies_unmet',
              unmet: outcome.unmet,
              step: outcome.step,
            })
          }
          if (outcome.kind === 'refused') {
            return jsonResult({ ok: false, error: outcome.reason, step: outcome.step })
          }

          const latest = readStepLedger(cwd)
          const strategy = notifyStepCompleted(
            resolveMemoryStoreCwd(context, fallbackDir),
            latest,
            outcome,
            now,
          )
          return jsonResult({
            ok: true,
            status: 'done',
            receiptId: outcome.step.receiptId,
            step: outcome.step,
            strategy: strategyPayload(strategy),
            ...(outcome.unlocked.length > 0 ? { unlocked: outcome.unlocked } : {}),
          })
        }

        return jsonResult({ ok: false, error: `Unsupported action: ${action}` })
      } catch (err) {
        const structured = describeLedgerError(err)
        if (structured) return jsonResult(structured)
        return jsonResult({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    },
  }
}

// Shared by manual completion and the verified batch transaction. Notifications
// are published only after the entire ledger update succeeds.
export function completeLedgerStep(ledger: StepLedgerStore, key: string, nowIso: string) {
  const entry = ledger.steps[key]
  if (!entry) return { kind: 'missing' as const }
  // A cascade-blocked dependent must never become `done` while its
  // prerequisite is rolled_back: dependencies gate completion too.
  const unmet = (entry.dependsOn ?? []).filter((dep) => ledger.steps[dep]?.state !== 'done')
  if (unmet.length > 0) {
    return { kind: 'unmet' as const, unmet, step: entry }
  }
  const gate = canTransitionStepToDone(entry)
  if (!gate.allowed) return { kind: 'refused' as const, reason: gate.reason, step: entry }
  const readyBefore = new Set(readyStepKeys(Object.values(ledger.steps) as DependencyNode[]))
  // A repeat `complete_step` is not a new outcome: recording it again
  // would inflate the strategy sample with a duplicate success.
  const wasDone = entry.state === 'done'
  entry.state = 'done'
  entry.updatedAt = nowIso
  delete entry.blockedBy
  delete entry.cascadeReason
  const readyAfter = readyStepKeys(Object.values(ledger.steps) as DependencyNode[])
  const unlocked = readyAfter.filter((dep) => dep !== key && !readyBefore.has(dep))
  return { kind: 'done' as const, step: entry, unlocked, wasDone }
}
export function notifyStepCompleted(
  cwd: string,
  latest: StepLedgerStore,
  outcome: Extract<ReturnType<typeof completeLedgerStep>, { kind: 'done' }>,
  now: number,
) {
  const key = outcome.step.stepKey
  for (const dependent of outcome.unlocked) {
    const dependentEntry = latest.steps[dependent]
    if (!dependentEntry) continue
    getSharedBus().emit('step:unlocked', {
      stepKey: dependent,
      unlockedBy: key,
      dependsOn: [...(dependentEntry.dependsOn ?? [])],
      timestamp: Date.now(),
    })
  }
  const strategy: StrategyRecordResult = outcome.wasDone
    ? { ok: true, recorded: false, reason: 'already_done' }
    : recordStepStrategyOutcome(cwd, latest, outcome.step, { success: true, now })

  return strategy
}
