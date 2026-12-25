# Memory, Checkpoints, Objectives & Transient State Matrix (#586)

This document maps producers, readers, isolation boundaries, retention rules, and duplication/overlap risks across Pantheon's persistence surfaces as of v2.8.3. It does **not** delete existing databases, publish transcripts, or migrate user data.

## State Ownership Matrix

| State Class | Backing Store / Path | Producers | Readers | Isolation | Retention / TTL | Dedup & Overlap Risks |
|---|---|---|---|---|---|---|
| **Durable technical decision / convention** | `.pantheon/memory/memory.db` (`memories` + FTS5) via `src/pantheon/memory-store.mjs` (unified TS + Node MCP bridge). | `memory_store` (`native-memory-tools.ts`), `pantheon-mcp-server.mjs` | `memory_search` / `memory_recall` / `memory_list`, opt-in read-only `memory-federation.ts` | Per-project `.pantheon/memory/memory.db` + `namespace`. | Optional `expires_at`; 64 KiB max value (`MAX_MEMORY_VALUE_BYTES`). | `UNIQUE(namespace, key)` overwrites silently by key, **not** by event ID/hash. Replaying an event under a new key duplicates a decision; updating a key does not keep version history. |
| **User preference** | Same `memories` table (`zeus.md` directs storing preferences via `memory_store`). | `memory_store` | `memory_search` / `memory_recall` | Project-local `.pantheon/memory/memory.db` (no separate user-scope store). | Optional TTL; normally indefinite. | Same key-overwrite / no-history limitation as durable decisions. |
| **Execution checkpoint** | Dual-write: `context_checkpoints` in `.pantheon/memory/memory.db` mirrored to `.pantheon/persistence/` JSON. | `context_save` (`native-memory-tools.ts`) | `context_get`, `migrateFileBackedStores` (`INSERT OR IGNORE`) | `PRIMARY KEY (namespace, session_id)` inside project DB. | Manual rule: max 3 saves/session; no auto-eviction in unified table. | Two copies (SQLite and mirrored JSON). Mirrors exist for rollback but risk drift if edited directly. |
| **Approval checkpoint & policy receipt** | `.pantheon/ledger/approval-checkpoints.json` (`approval-checkpoint-store.ts`). | Policy gate minting (J1) | Approval flow, TUI approvals inbox, Desktop GUI | Per-project `.pantheon/ledger/`, hash-pinned to `(sessionID + actionHash)`. | 15m default TTL (`900_000ms`); bounded caps (512 global / 64 per session, oldest-first). | Intentionally decoupled from `memory.db` and MCP. |
| **Objective / Goal (two distinct shapes)** | 1) Manual goals: `manual_goals` in `memory.db` mirrored to `.pantheon/goals/`. 2) Old goal-loop files: `.pantheon/goals/<sessionID>.json`, no longer written. | 1) `goal_create`/`goal_update` on the MCP bridge. 2) None: the goal loop was removed. | 1) `goal_get`. 2) Only `isGoalStoreRecord`, to skip them. | Shared `.pantheon/goals/` directory; disambiguated only by JSON shape (`isGoalStoreRecord`). | Manual goals: persistent. Old goal-loop files: never updated or deleted by Pantheon. | A leftover goal-loop file shares the directory with manual goals but has another schema. |
| **Transient runtime state** | `memories` namespace `context`; `.pantheon/ledger/step-ledger.json` (`step-ledger.ts`); in-memory `V2SubagentOriginRegistry` (`delegation-policy.ts`, 60s TTL / 256 max); in-memory `remediationCounts` (`review-verdict.ts`). | Hooks, `pantheon_step_ledger`, `pantheon_review_verdict` | Cockpit, TUI, Desktop GUI | Project `.pantheon/ledger/` or process memory. | `OriginRegistry`: 60s TTL. `remediationCounts`: process lifetime (unless an external `ReviewAttemptStore` is injected per #582). | Process-local `remediationCounts` resets on restart in autonomous mode; external coordinators should inject a durable `ReviewAttemptStore` (see `docs/review-verdict-integration.md`). |

## Recommendations (Keep / Consolidate / Deprecate)

1. **Keep** `.pantheon/ledger/approval-checkpoints.json` isolated from `memory.db` (hash-pinned security boundary).
2. **Keep** the `isGoalStoreRecord` guard while old goal-loop files can still exist in `.pantheon/goals/`.
3. **Add idempotency & history** for durable decisions in `memory-store.mjs` (optional `event_id` deduplication key + append-only revision table before deprecating JSON mirrors).
4. **External orchestrator integration:** when an external coordinator owns the task queue, Pantheon stores only a reference ID (`task_ref` / `external_review_id`) rather than duplicating task status queues.
5. **Migration safety rule:** before removing any JSON mirror, maintain read fallback, back up existing SQLite/JSON files, validate cross-project isolation in automated tests, and document rollback.

## Standalone Operation

Standalone (no external orchestrator) remains fully supported with local `.pantheon/memory/memory.db` and `.pantheon/ledger/`. Project isolation is enforced by per-project `.pantheon/` directories; cross-project reads are opt-in only via `memory-federation.ts`.
