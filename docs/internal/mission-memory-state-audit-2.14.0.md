# Mission state and memory ownership audit (2.14.0)

This audit records the current owners and measured local behavior for issues
#604 and #586. It does not migrate or delete user data. The operational model
keeps the step ledger as the authority for step execution and Deepwork as the
plan/goal graph; their readers must resolve the same project root.

## State and memory ownership

| Class | Canonical writer and storage | Readers | Scope and retention |
|---|---|---|---|
| Durable technical decisions and facts | Explicit `memory_store` calls; `.pantheon/memory/memory.db`, `memories` plus append-only `memory_history` | `memory_recall`, namespace-scoped `memory_search`, read-only Artifacts UI | Project store, namespace/key; optional expiry. `event_id` deduplicates a repeated write. |
| Preferences | OpenCode/user or project settings remain owned by the host/configuration layer. A reusable rationale that is explicitly saved is a memory entry. | Host configuration readers; Pantheon memory tools only for saved rationale | Configuration follows host scope. Do not copy settings into memory as a competing source of truth. |
| Session checkpoint | `context_save` writes `context_checkpoints` and mirrors the compatible JSON file under `.pantheon/persistence/` | `context_get`, legacy file readers | Namespace plus session ID; one current checkpoint row per pair. Re-saving replaces the current checkpoint; it is not a history log. |
| Multi-step objective and plan | `pantheon_deepwork` writes `.pantheon/deepwork/<slug>/plan.json`, append-only `journal.ndjson`, and a Markdown projection | Deepwork tools, cockpit/TUI, GUI projection | Project scoped. Plan/tasks and journal remain readable in their existing format. |
| Manual goal | `goal_*` tools write `manual_goals` and compatible files under `.pantheon/goals/` | `goal_get`, `goal_list`, compatibility readers | Explicit manual goal records. Legacy session GoalStore files are deliberately not imported as manual goals. |
| Transient execution status | Step ledger writer owns `.pantheon/ledger/step-ledger.json`; mission control and board have their own operational/event records | Ledger tool, cockpit/TUI and GUI projections | Shared main-worktree project root by default; `PANTHEON_ISOLATE_WORKTREE_MEMORY=1` opts into worktree-local state. The ledger is authoritative for execution status, not a second memory database. |

The OpenCode conversation compaction owns the active transcript. Pantheon
checkpoints are for cross-session resume, and durable memory is an explicit
separate write. Memory search is a tool call, not an automatic prompt-injection
pass. Existing audit: `docs/internal/opencode-memory-skills-audit-2026-10-27.md`.

## Worktree read alignment for #604

Deepwork's writer now resolves its storage root through
`resolveSharedPantheonRoot`, the same helper used by the ledger. The cockpit's
Deepwork reader now prefers that shared root before considering a local copy
and follows `PANTHEON_ISOLATE_WORKTREE_MEMORY=1`. This prevents a stale
`.pantheon/deepwork` under a linked worktree from shadowing the ledger's
canonical project state. The TUI reader remains self-contained for packaging;
it mirrors the Git common-dir resolution locally.

No on-disk schema was changed. Existing plan JSON, journal NDJSON, ledger JSON,
memory SQLite rows, and legacy checkpoint/goal JSON remain readable. There is
no automatic copy, merge, or deletion of worktree-local state; when both a
local and shared copy exist, the configured root decides which is read.

## Local measurements for #586

All fixtures below are synthetic and local; no provider was called and no
user database was opened.

| Check | Fixture and action | Observed result |
|---|---|---|
| Repeated decision writes | `mission-memory-isolation.test.ts`: one event is written twice in alpha and once in beta, using the same namespace/key/event ID in two temporary project roots. | Alpha replay returned `replayed`; beta accepted the same event ID independently. After tool writes, newly opened SQLite handles counted one memory row in each physical DB. |
| Repeated checkpoint writes | In that same two-project fixture, save alpha session `resume-1` twice, then beta session with the same ID once. | The original tool closures read alpha's newest content and beta's own content. Fresh SQLite handles counted one row per physical DB for that session. |
| Project isolation and restart | Distinct project directories, identical namespace/key/event/session identifiers, distinct values. A new test seeds both roots in one Node process, exits, then opens native tools in a second Node process. | The existing fixture uses two physical SQLite databases. Fresh handles independently read counts from each DB; checkpoint values were read through the original tool closures. The subprocess fixture verifies decision recall, replay deduplication, and checkpoint content in the matching root after process restart. |
| Replay history | `memory-idempotency-history.test.ts`, duplicate/injection test: one SQLite DB, namespace `alpha-ledger`, 25 distinct decision events, and 3 replays per event. Counts are queried before the fixture closes its SQLite handle. | 25 first writes + 75 replays yielded 25 decision rows and 25 history rows: 0 duplicate rows from replay. This count check itself is not a post-close/reopen check. The separate isolation/restart fixture reopens one DB with both `alpha-ledger` and `beta-forge` namespaces and verifies the values and replay behavior. |
| Prompt/context duplication | Capture the actual text assembled by the step runner in a simulated session, with no brief, with a recalled decision, and with both the recall and a checkpoint containing the same sentence. | In both projects the local sentence appeared zero, one and two times respectively. The other project's sentence never appeared. Each database retained one decision, one history row and one checkpoint. |

Run `node --import tsx bench/measure-mission-context.mjs` from the repository on
Node 26. The alpha prompt measured 574, 677 and 755 UTF-8 bytes. Beta measured
572, 678 and 759 bytes. Prompt sizes include the standard step instructions and
trace metadata. The caller deliberately supplied the same sentence in the
brief and checkpoint in the third case. The fixture measures the runner's
assembled text and local persistence. Host serialization, model behavior and
billed tokens remain outside this measurement. Federation tests separately
cover explicitly requested, read-only cross-repository search.

## Recommendation

- **Keep:** SQLite memory for durable, explicitly saved facts/decisions; `event_id` replay protection and history; one current checkpoint per session; append-only Deepwork journal; ledger as execution-status authority.
- **Consolidate:** use the shared-root resolver for writes and cockpit reads of project execution state. Avoid another queue or a second status writer in the memory DB.
- **Keep compatible for now:** legacy JSON mirrors and existing file formats. They support rollback/readers and must not be removed as part of this change.
- **Do not migrate:** existing project databases or worktree-local plans. A later migration needs an explicit backup, conflict policy, read validation, and rollback plan.
- **Still open:** context assembled by the installed host, model-driven recall quality, token and cost impact, and full host recovery. The local fixtures do not prove those behaviors.
