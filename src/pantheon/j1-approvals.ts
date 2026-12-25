/**
 * j1-approvals.ts — the human-approval registry for the J1 enforce gate.
 *
 * Field-driven design (the owner's call, beta.20→21): a high-risk call must
 * not be a dead deny — it demands EXPLICIT human approval, then executes.
 * The channel is the `question` tool of the conversation the user is in; a
 * subagent hands the request to its caller. The deny message names a marker
 * `j1-approval-<hash12>`; when the host's after-hook reports the user answered
 * affirmatively to THAT marker, the exact call (session + tool + input hash)
 * is minted approved for a bounded TTL, and the retry passes.
 *
 * Durable checkpoints (v2.8.0, PR13): this module is now an adapter over
 * `approval-checkpoint-store.ts`. Approvals persist in
 * `.pantheon/ledger/approval-checkpoints.json` (schema v1, atomic writes),
 * so a restart no longer forgets them; the pending request is minted before
 * the deny is thrown and consumed when the user's answer is observed.
 * Public signatures (`mintApproval`, `hasApproval`, `resetApprovals`,
 * `approvalInputHash`, markers, affirmative detection) are unchanged.
 *
 * Safety properties:
 *   - approval is HASH-PINNED to the exact refused call — approving one call
 *     never approves a different one, however similar;
 *   - TTL-bounded (default 15 minutes) and session-scoped;
 *   - fail-closed preserved: no approval / expired / mismatched / corrupt
 *     store → the retry denies exactly as before; the agent cannot mint
 *     approvals (only the observed user answer can, and only for a pending
 *     marker of its own session);
 *   - bounded memory/disk: per-session and global caps, oldest evicted.
 */

import { createHash } from 'node:crypto'
import {
  APPROVAL_CHECKPOINT_DEFAULT_TTL_MS,
  type ApprovalCheckpoint,
  ApprovalCheckpointStore,
  type ApprovalCheckpointStoreOptions,
  type ApprovalConsumeResult,
  type ApprovalResumeAction,
  type CreatePendingCheckpointInput,
  canonicalStringify,
} from './approval-checkpoint-store.ts'
import { emitApprovalCheckpointDecisionEvent } from './cockpit-events.ts'

export type {
  ApprovalCheckpoint,
  ApprovalCheckpointStatus,
  ApprovalConsumeResult,
  ApprovalResumeAction,
  CreatePendingCheckpointInput,
} from './approval-checkpoint-store.ts'
export {
  APPROVAL_BLOCKED_REASON,
  APPROVAL_CHECKPOINT_DEFAULT_MAX_ENTRIES,
  APPROVAL_CHECKPOINT_DEFAULT_MAX_PER_SESSION,
  APPROVAL_CHECKPOINT_DEFAULT_TTL_MS,
  APPROVAL_CHECKPOINT_SCHEMA_VERSION,
  ApprovalCheckpointStore,
  ApprovalCheckpointStoreCorruptError,
  approvalCheckpointId,
  canonicalStringify,
  computeActionHash,
} from './approval-checkpoint-store.ts'

/** Marker prefix the deny message instructs the agent to name its question with. */
export const J1_APPROVAL_MARKER_PREFIX = 'j1-approval-'

/** Approvals expire after this many milliseconds (bounded trust window). */
export const J1_APPROVAL_TTL_MS = APPROVAL_CHECKPOINT_DEFAULT_TTL_MS

/** Affirmative answer tokens the user may give (case-insensitive, exact-word). */
const AFFIRMATIVE = new Set(['approve', 'approved', 'yes', 'y', 'sim', 'aprovar', 'aprovado'])

/** The marker name for one approval request: `j1-approval-<first 12 hash chars>`. */
export function j1ApprovalMarker(inputHash: string): string {
  return `${J1_APPROVAL_MARKER_PREFIX}${inputHash.slice(0, 12)}`
}

/** Extract the hash12 from a marker name; null when the name is not one. */
export function hashFromMarker(name: string): string | null {
  if (!name.startsWith(J1_APPROVAL_MARKER_PREFIX)) return null
  const tail = name.slice(J1_APPROVAL_MARKER_PREFIX.length)
  return /^[0-9a-f]{12}$/.test(tail) ? tail : null
}

/** A refusal anywhere in the answer wins over an affirmative token. */
const NEGATIVE = new Set([
  ...['deny', 'denied', 'no', 'not', 'n', 'never', 'reject', 'rejected', 'cancel', "don't"],
  ...['não', 'nao', 'negar', 'recusar', 'rejeitar', 'cancelar'],
])

function isAffirmativeAnswer(answer: string): boolean {
  const words = answer.toLowerCase().match(/[\p{L}']+/gu) ?? []
  return words.some((word) => AFFIRMATIVE.has(word)) && !words.some((word) => NEGATIVE.has(word))
}

/**
 * The approval markers the user said yes to in one `question` call. The host
 * reports the answers by position (`result.output.answers[i]` answers
 * `input.questions[i]`), so only the user's own answer is read: the wording of
 * the question ("Approve ...?") must never count as the answer.
 */
export function approvedQuestionMarkers(
  input: unknown,
  result: unknown,
): { kind: 'j1' | 'guardrail'; hash: string }[] {
  const questions = (input as { questions?: unknown } | null | undefined)?.questions
  const answers = (result as { output?: { answers?: unknown } | null } | null | undefined)?.output
    ?.answers
  if (!Array.isArray(questions) || !Array.isArray(answers)) return []
  const approved: { kind: 'j1' | 'guardrail'; hash: string }[] = []
  for (const [index, question] of questions.entries()) {
    const { question: text, header } = (question ?? {}) as { question?: unknown; header?: unknown }
    const markers = [...`${text} ${header}`.matchAll(/\b(j1|guardrail)-approval-([0-9a-f]{12})/g)]
    // One answer approves one call: two markers in a question are ambiguous.
    if (new Set(markers.map((marker) => marker[0])).size !== 1) continue
    const answer = answers[index]
    if (!Array.isArray(answer) || !isAffirmativeAnswer(answer.join(' '))) continue
    const [, kind, hash] = markers[0] as unknown as [string, 'j1' | 'guardrail', string]
    approved.push({ kind, hash })
  }
  return approved
}

/** What a denied subagent does: it cannot ask, so its caller asks for it. */
export function childApprovalHandoff(marker: string): string {
  return (
    'you run as a subagent and cannot ask the user, so do not retry or work around this. ' +
    `Finish the rest and report "${marker}" to the agent that called you, with the exact call ` +
    'and why it is needed. That agent asks the user with the question tool, putting ' +
    `"${marker}" in the question and the options Approve and Deny; after a yes, ` +
    'dispatch the SAME call again and it passes.'
  )
}

// ---------------------------------------------------------------------------
// Durable store singleton (adapter state)
// ---------------------------------------------------------------------------

let defaultStore: ApprovalCheckpointStore | undefined

function wireCockpitDecisions(store: ApprovalCheckpointStore): void {
  store.onEvent = (checkpoint: ApprovalCheckpoint, phase: 'pending' | 'approved' | 'consumed') => {
    if (store.workspaceDir === undefined) return
    emitApprovalCheckpointDecisionEvent(store.workspaceDir, {
      phase,
      checkpointId: checkpoint.id,
      status: checkpoint.status,
      sessionID: checkpoint.sessionID,
      ...(checkpoint.stepKey !== undefined ? { stepKey: checkpoint.stepKey } : {}),
      ...(checkpoint.resume !== undefined ? { resume: checkpoint.resume } : {}),
      timestamp: Date.now(),
    })
  }
}

/**
 * Point the adapter at a durable checkpoint store. The plugin calls this at
 * startup with the host workspace; tests call it with a temp file. Calling
 * with no argument re-resolves from env / cwd defaults.
 */
export function configureApprovalCheckpointStore(
  options: ApprovalCheckpointStoreOptions = {},
): ApprovalCheckpointStore {
  defaultStore = new ApprovalCheckpointStore(options)
  wireCockpitDecisions(defaultStore)
  return defaultStore
}

/**
 * The adapter's store. Passing options (re)configures the singleton first —
 * convenient for embedders/tests that bind a workspace or temp file.
 */
export function getApprovalCheckpointStore(
  options?: ApprovalCheckpointStoreOptions,
): ApprovalCheckpointStore {
  if (options !== undefined) return configureApprovalCheckpointStore(options)
  if (defaultStore === undefined) defaultStore = configureApprovalCheckpointStore()
  return defaultStore
}

/**
 * Mint a PENDING checkpoint for one exact call (the deny paths call this
 * before throwing, so the user's later answer consumes a durable record).
 * Throws `ApprovalCheckpointStoreCorruptError` on a corrupt store — callers
 * on a deny path must still deny; catch and continue to the deny.
 */
export function createApprovalCheckpoint(input: CreatePendingCheckpointInput): ApprovalCheckpoint {
  return getApprovalCheckpointStore().createPendingCheckpoint(input)
}

/**
 * Consume the checkpoint for (sessionID, actionHash) with a resume action.
 * Every mismatch/expired/missing/corrupt case denies (ok:false, allowed:false).
 */
export function consumeApprovalCheckpoint(
  sessionID: string,
  actionHash: string,
  action: ApprovalResumeAction,
  options: { readonly approver?: string; readonly reason?: string; readonly now?: number } = {},
): ApprovalConsumeResult {
  return getApprovalCheckpointStore().consumeCheckpoint({
    sessionID,
    actionHash,
    action,
    ...(options.approver !== undefined ? { approver: options.approver } : {}),
    ...(options.reason !== undefined ? { reason: options.reason } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  })
}

/** Mint one approval (the after-hook, on an observed affirmative user answer). */
export function mintApproval(
  sessionID: string,
  inputHash: string,
  now = Date.now(),
  options: {
    readonly approver?: string
    readonly stepKey?: string
    readonly tool?: string
    readonly callRef?: string
  } = {},
): void {
  if (sessionID === '' || inputHash === '') return
  try {
    const store = getApprovalCheckpointStore()
    // Prefer consuming the durable pending checkpoint minted at deny time;
    // fall back to a fresh approved record when none exists (legacy flow:
    // the question was asked before a pending could be recorded).
    const consumed = store.consumeCheckpoint({
      sessionID,
      actionHash: inputHash.slice(0, 64),
      action: 'approve',
      ...(options.approver !== undefined ? { approver: options.approver } : {}),
      now,
    })
    if (consumed.ok) return
    if (consumed.reason === 'corrupt') return
    store.mintApprovedCheckpoint({
      sessionID,
      actionHash: inputHash.slice(0, 64),
      ...(options.stepKey !== undefined ? { stepKey: options.stepKey } : {}),
      ...(options.tool !== undefined ? { tool: options.tool } : {}),
      ...(options.callRef !== undefined ? { callRef: options.callRef } : {}),
      ...(options.approver !== undefined ? { approver: options.approver } : {}),
      now,
    })
  } catch {
    /* fail-closed: an unmintable approval is simply no approval */
  }
}

/**
 * Resolve an observed affirmative answer: consume the pending checkpoint when
 * one exists, otherwise mint the legacy approval. Returns the consume result
 * (ok:false/'corrupt' when the durable store cannot be trusted).
 */
export function resolveApprovalAnswer(
  sessionID: string,
  inputHash: string,
  now = Date.now(),
): ApprovalConsumeResult {
  const consumed = consumeApprovalCheckpoint(sessionID, inputHash.slice(0, 64), 'approve', { now })
  if (consumed.ok || consumed.reason === 'corrupt') return consumed
  try {
    const checkpoint = getApprovalCheckpointStore().mintApprovedCheckpoint({
      sessionID,
      actionHash: inputHash.slice(0, 64),
      now,
    })
    return { ok: true, allowed: true, checkpoint }
  } catch {
    return { ok: false, allowed: false, reason: 'corrupt' }
  }
}

/** Whether the exact call (session + input hash) carries a live approval. */
export function hasApproval(sessionID: string, inputHash: string, now = Date.now()): boolean {
  if (sessionID === '' || inputHash === '') return false
  let checkpoints: ApprovalCheckpoint[]
  try {
    checkpoints = getApprovalCheckpointStore().listCheckpoints(now)
  } catch {
    return false
  }
  const claimed = inputHash.slice(0, 64)
  return checkpoints.some((checkpoint) => {
    if (checkpoint.sessionID !== sessionID || checkpoint.status !== 'approved') return false
    // An `edit` consumption approves the EDITED payload, never this hash.
    if (checkpoint.resume === 'edit') return false
    if (now > checkpoint.expiresAt) return false
    return (
      checkpoint.actionHash === claimed ||
      (checkpoint.actionHash.length === 64 && claimed.length === 12
        ? checkpoint.actionHash.startsWith(claimed)
        : checkpoint.actionHash.length === 12 && claimed.length === 64
          ? claimed.startsWith(checkpoint.actionHash)
          : false)
    )
  })
}

/** Drop everything (tests). Clears the durable store for the configured path. */
export function resetApprovals(): void {
  try {
    getApprovalCheckpointStore().clear()
  } catch {
    /* reset is best-effort; a corrupt file is still denied by every read */
  }
}

/**
 * Stable content hash for a tool input. Objects serialize CANONICALLY
 * (recursively sorted keys), so key order never changes the pinned hash;
 * bare strings keep their historical raw-string digest.
 */
export function approvalInputHash(input: unknown): string {
  let serialized: string
  if (typeof input === 'string') {
    serialized = input
  } else {
    try {
      serialized = canonicalStringify(input)
    } catch {
      serialized = 'unserializable-tool-input'
    }
  }
  return createHash('sha256').update(serialized, 'utf8').digest('hex')
}
