# Review Verdict Control & External Orchestrator Contract

This document defines the integration contract for `pantheon_review_verdict` (`src/pantheon/review-verdict.ts`) when Pantheon runs either standalone (`autonomous`) or under an external orchestrator (`external`).

## Why

In standalone mode, Pantheon resumes the parent session with a bounded synthetic remediation turn after a `BLOCK` verdict (at most `MAX_AUTO_REMEDIATIONS = 2` repairs by the same agent, then one change of hands). When an external orchestrator also owns task resumption, both systems could dispatch a fix for the same review.

Assigning resumption ownership **before** review execution prevents duplicate remediation without coupling Pantheon core to any specific external product or scheduler.

## Control Modes

| Mode | How to declare | On `BLOCK` |
|---|---|---|
| `autonomous` (default) | Omit `controlMode` (or pass `controlMode: 'autonomous'`) | Records verdict, persists `fix_requested`, calls `switchAgent`/`synthetic` for 2 repairs, then once more with `handover: true`. Refusals are counted in the parent session, per `stepKey` when given and per agent otherwise |
| `external` | Pass `{ controlMode: 'external' }` to `createReviewVerdictTool(sessionDomain, options)` or `context.controlMode = 'external'` | Records and returns structured verdict + `findings` WITHOUT calling `switchAgent` or `synthetic` |

## Remediation Lifecycle States

`ok: true` alone **does not** prove that a fix started. Consumers must inspect `remediationState` (and the boolean flags):

| `remediationState` | Meaning |
|---|---|
| `verdict_recorded` | Verdict recorded; no remediation dispatch initiated (external mode, non-`BLOCK`, or no synthetic domain) |
| `fix_requested` | Remediation request was issued/persisted; execution start is **not** confirmed yet |
| `start_confirmed` | Execution start was explicitly confirmed (via `{ started: true }` / `{ confirmed: true }` or `confirmRemediationStart`) |
| `dispatch_failed` | Dispatch failed (`dispatchError` set); reconcile before retrying |
| `cap_exhausted` | Two repairs and the change of hands were refused; no further auto-dispatch. `nextStep` asks the caller to bring the decision to the user |

## Idempotency, Recovery & Reconciliation

Optional tool inputs enable safe replay and crash recovery:

- `reviewId`: identifies a single review pass for a content revision. Replaying the same `reviewId` returns the existing record with `replayed: true` and no side effects.
- `eventId`: idempotency key for event replay. Replaying the same `eventId` returns the existing record with `replayed: true` and no bus re-emit or dispatch.
- `contentDigest`: digest of the reviewed content revision. In `external` mode, a **new** `reviewId` with the same `contentDigest` after a prior `BLOCK` is rejected with `code: 'unchanged_content'`. A fix requires a new review of changed content.

### External Orchestrator Helpers

Exported from `src/pantheon/review-verdict.ts`:

- `createInMemoryReviewAttemptStore(initialRecords?)` — injectable store with `.snapshot()` for persisting state across restarts.
- `requestExternalFix(store, { attemptId })` — transitions `verdict_recorded` → `fix_requested` **before** dispatching (idempotent on replay; refuses `dispatch_failed` until reconciled).
- `confirmRemediationStart(store, { attemptId, executorId })` — transitions to `start_confirmed` and enforces at most one `executorId` per attempt.
- `recordDispatchFailure(store, { attemptId, error })` — transitions to `dispatch_failed` without rolling back an already confirmed attempt.
- `reconcileReviewAttempt(store, { attemptId, observedState, executorId })` — resolves ambiguous state after a restart or confirmation failure:
  - `observedState: 'running' | 'completed'` → confirms start (never retries).
  - `observedState: 'not_started'` on `fix_requested` / `dispatch_failed` → resets to `verdict_recorded` (`action: 'safe_to_retry'`) so a single explicit retry is allowed.
