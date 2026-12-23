# Pantheon Memory

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/MEMORY.md)

Pantheon has three context tiers. Since v2.8.0, the native toolset and the Node
MCP bridge share one unified SQLite WAL store for tiers 1–2 (see
[Unified memory store](#unified-memory-store-v280)); the Memory Bank (tier 3)
and the DEPRECATED legacy Python servers stay separate. Use the smallest one
that fits:

```mermaid
flowchart TD
    subgraph L1["📦 Tier 1: Session Checkpoints & Ephemeral State"]
        Pers["💾 pantheon-persistence MCP<br/>(persistence.db)"]
        Checkpoints["• Context checkpoints (context_save / get)<br/>• Session goals & transient key/values<br/>• Default TTL: 4 hours"]
        Pers --- Checkpoints
    end

    subgraph L2["🧠 Tier 2: Durable Factual Memory (Long-Term)"]
        Mem["SQLite FTS5 / BM25 (memory.db)"]
        Facts["• Reusable project decisions & facts<br/>• Capped at 64 KiB per entry<br/>• Lexical BM25 search without vector overhead"]
        Mem --- Facts
    end

    subgraph L3["📂 Tier 3: Human-Reviewed On-Disk Memory Bank"]
        Bank[".pantheon/memory-bank/"]
        Files["• ADRs (Architecture Decision Records)<br/>• Sprint & product context<br/>• Git-tracked files read on demand via pantheon-resources"]
        Bank --- Files
    end

    Agents["🤖 Specialist Agents"] -->|"Phase state"| L1
    Agents -->|"Fast fact retrieval"| L2
    Agents -->|"On-demand reading"| L3
```

| Store | Lifetime | Use |
|---|---|---|
| `pantheon-memory` MCP | SQLite `memory.db`; entries are capped at 64 KiB serialized by default and expire only when stored with `ttl_seconds` (expired entries are hidden from search and purged explicitly) | Reusable project facts and decisions |
| `pantheon-persistence` MCP (Node bridge + native tools) | Unified SQLite WAL store (`.pantheon/memory/memory.db`, `context_checkpoints`/`manual_goals` tables) since v2.8.0; legacy Python persistence keeps its own database (DEPRECATED, see below) | Explicit checkpoints and temporary key/value data |
| `.pantheon/memory-bank/` | Project files in the working tree; Git tracking depends on repository ignore/commit policy | Human-reviewed project context and ADRs |
| `pantheon_strategy` (plugin tool) | Strategy tables in the same `memory.db` file, beside `memories` but never federated or returned by `memory_search`; `strategy_runs` prunes at 30 days / 10k rows, aggregates never prune | Per-step strategy outcomes and success rates (FTS5 BM25 only, no embeddings) |

External MCP providers, such as `flashmemory`, use stores separate from
Pantheon's `pantheon-memory` SQLite database. Using the same namespace string
does not share or synchronize entries. External providers define their own
retention, TTL, and write semantics; consult the relevant provider and version
documentation for those behaviors.

Since v2.8.0, the native plugin toolset and the Node MCP bridge share one
unified SQLite WAL store (`.pantheon/memory/memory.db`) for durable memories,
`context_*` checkpoints, and manual `goal_*` records — see
[Unified memory store](#unified-memory-store-v280). The Memory Bank, external
MCP providers, and the DEPRECATED legacy Python servers below remain separate
stores and are not automatically synchronized. In particular, compaction's
TODO preservation is process-local and does not write to `pantheon-persistence`.
The `context_*` persistence tools are optional checkpoints, not automatic
compaction hooks; checkpoint namespaces include the session ID, with the
defaults shown above.
See [Persistence checkpoints](#persistence-checkpoints) and
[Manual session goals](#manual-session-goals).

Pantheon does not implement OpenCode-style `/memories/repo/` or
`/memories/session/` stores or automatic loading from those paths. Durable
entries are stored through the `pantheon-memory` MCP tools. Project documents
under `.pantheon/memory-bank/` remain files and are read explicitly, including
through `pantheon://memory-bank/{path}` from `pantheon-resources`; that resource
is on-demand, not auto-loaded.

## Memory MCP

The server stores entries in SQLite and indexes them with FTS5/BM25. Retrieval
is lexical: a query must share words with stored content. The MCP server
has no embedding model or vector search; the plugin's `memory_search` can add one, see
[Optional semantic search](#optional-semantic-search). The default namespace is `default`; use a named
namespace when entries have a distinct owner or purpose.
Namespace is an organizational/search filter, not an access-control boundary;
searches without a namespace filter can return matches from any namespace.

### Optional semantic search

Off by default. When on, the plugin's `memory_store` and `memory_search` also use embeddings, so a query
can match an entry that shares no word with it, and the two rankings are combined.

**This sends the text of each stored memory and of each search to the provider.** It needs two variables,
so one alone never sends anything:

| Variable | Value |
| --- | --- |
| `PANTHEON_MEMORY_EMBEDDINGS` | `1` to enable |
| `PANTHEON_MEMORY_EMBEDDINGS_CONSENT` | `1` to agree to send that text |
| `PANTHEON_MEMORY_EMBEDDINGS_PROVIDER` | `openrouter` (default) or `opencode-go` |
| `PANTHEON_MEMORY_EMBEDDINGS_MODEL` | Default `qwen/qwen3-embedding-8b` (OpenRouter) or `qwen3-embedding-8b` (OpenCode Go) |
| `PANTHEON_MEMORY_EMBEDDINGS_DIMS` | Vector size, default `512` |

The key comes from `OPENROUTER_API_KEY`, or from `OPENCODE_API_KEY` or `OPENCODE_GO_API_KEY`. OpenRouter
requests ask for zero data retention. Without a key, on an error or after 5 seconds, the search stays
lexical. `retrieval_mode` in the result is `hybrid-rrf`, `fts5` or `like`. Only entries stored while it is
on have vectors; changing or forgetting an entry deletes its vector. The gain in search quality has not been
measured yet.

Two limits keep the store from growing without bound:

- **Size.** A write is refused when the serialized entry — `value`, `metadata`,
  `namespace` and `key` as UTF-8 — exceeds the per-entry cap: 65,536 bytes
  (64 KiB) by default, the same bound the Persistence MCP applies to checkpoint
  content. Over-cap entries are rejected, never truncated, because a shortened
  memory is silent data loss; the error states the actual size, the cap, and the
  environment variable that raises it. Set
  `PANTHEON_MEMORY_MAX_ENTRY_BYTES=<bytes>` in the memory server's environment
  to change the cap (read per write; any positive integer, and an invalid value
  falls back to 64 KiB).
  `memory_stats` reports `total_bytes`, `max_entry_bytes`,
  `warning_threshold_bytes` (half the cap, minimum 1 byte),
  `oversized_entries` (entries over that threshold) and up to
  five `largest_entries` with namespace, key and bytes.
- **Expiry.** `memory_store(ttl_seconds=...)` gives an entry a lifetime
  (1 second to 365 days). Entries stored without it never expire, which is how
  every older entry behaves. `memory_search` hides expired entries by default
  (`include_expired=True` shows them); `memory_recall` still returns an expired
  entry by exact key, because `None` would be indistinguishable from an entry
  that never existed. `memory_list`, the maintenance view, also still shows
  expired rows. Nothing deletes an expired row implicitly:
  `memory_forget(expired_only=True)` is the explicit purge and reports how many
  rows it removed. `decay_days` only changes search ranking; it does not expire
  data.

Opening an existing database adds the `expires_at` column automatically when it
is missing; the `ALTER TABLE` is guarded by a column check, so a second open is a
no-op and existing rows keep working (NULL means "never expires").

| Tool | Use |
|---|---|
| `memory_search(query, namespace?, top_k?, decay_days?, include_expired?)` | Find relevant entries; use `top_k=2` for task context; expired entries are hidden unless `include_expired=True` |
| `memory_recall(key, namespace?)` | Fetch an entry when its exact key is already known (ignores expiry) |
| `memory_store(value, namespace?, key?, metadata?, ttl_seconds?)` | Store a concise, reusable fact or decision; `ttl_seconds` makes it expire |
| `memory_forget(id?, key?, namespace?, expired_only?)` | Remove an entry by ID or key, or purge every expired entry with `expired_only=True` |
| `memory_list(namespace?, prefix?, limit?)` | Inspect entries during explicit maintenance |
| `memory_stats()` | Inspect counts, disk usage, payload bytes and the largest entries during explicit maintenance |

`metadata` must be a JSON object encoded as a string, for example:
`metadata='{"type":"decision"}'`. A key is unique within its namespace;
duplicate keys fail rather than silently replacing the old entry.

The installed source also exposes the optional `code_index`, `code_query`, and
`code_neighbors` codemap tools. `src/mcp/memory_mcp.py` is the canonical runtime
source; the `scripts/memory_mcp.py` entrypoint in the source tree delegates to it
and carries no separate logic.

## Recall and compaction policy

Memory is available through MCP tools, but agents call it only when it can
change the task outcome. This keeps ordinary turns free of duplicate retrieval
and prevents compaction from turning into a second persistence workflow.

| Need | Mechanism | When to use |
|---|---|---|
| Find prior decisions or project facts | `memory_search` | One focused query when relevant history is missing from the current context; skip self-contained work and weak matches. |
| Resume a task in another session | `context_save` / `context_get` | Save one concise checkpoint when the user requests it or a task is expected to cross sessions and lose needed state; retrieve it when resuming. |
| Preserve a reusable decision across tasks | `memory_store` via Iris | Only when explicitly requested and the write grant allows it; store one concise fact, never routine progress or secrets. |
| Reduce the active conversation | Native OpenCode compaction | Let the host summarize the current session under context pressure. Do not call an MCP to summarize each phase or duplicate the compaction summary. |

Use `top_k=2` for a targeted recall unless the task needs a broader review. A
checkpoint should preserve the objective, current phase, completed work, next
step, decisions, blockers, and uncertain external outcomes. It should not copy
the transcript, routine tool logs, or speculative results. `context_save` and
`context_get` are not automatic compaction hooks and are not needed on every
turn, delegation, or phase boundary.

An old `memory_injection` setting may remain in a user's plugin options because
installation preserves custom options; the V2 plugin ignores it. Remove that
legacy key if it appears in `opencode.json`.

## Persistence checkpoints

The `pantheon-persistence` MCP server exposes exactly six tools:
`context_save`, `context_get`, `goal_create`, `goal_get`, `goal_update`, and
`goal_done`. The KV table is internal checkpoint storage; the former KV
management/search and context list/statistics/rehydration/summary operations are
not registered.

| Tool | Signature | Use |
|---|---|---|
| `context_save` | `context_save(slug, key, content, session_id, ttl?, scope?, revision?)` | Save a bounded session checkpoint and atomically update `latest` |
| `context_get` | `context_get(slug, key?, session_id?, legacy?, scope?)` | Read a session-qualified checkpoint; `key` defaults to `latest` |
| `goal_create` | `goal_create(title, description?)` | Create the single active manual goal for the session |
| `goal_get` | `goal_get(goal_id?)` | Read the active goal, or the latest completed one |
| `goal_update` | `goal_update(goal_id, expected_version, title?, description?, clear_description?)` | Edit user fields with optimistic version checking |
| `goal_done` | `goal_done(goal_id, expected_version)` | Mark the goal done; repeated completion is idempotent |

`scope` defaults to `"project"`; use `"global"` for checkpoint APIs. Checkpoints
use the namespace `checkpoint:{slug}:{session_id}`. `session_id` is required and
is never generated or inferred from `slug`; the legacy unqualified namespace is
available only through `legacy=true` on `context_get`.

`context_save` commits the checkpoint and its raw `latest` pointer in one SQLite
`BEGIN IMMEDIATE` transaction. Caller `revision` values are monotonic; an older
or equal revision returns `status: "stale"` without overwriting. Without a
caller revision, persistence assigns a monotonic revision under the write lock.

`content` is a JSON-encoded string, not a raw object: callers pass
`JSON.stringify(state)`. The decoded top level must be an object; inside it,
`goal`, `phase`, `delegations` (with `in_flight`), and `heartbeat` are objects
and `tail` is an array. `goal` is optional — omit it rather than sending a
placeholder. Invalid JSON or shape fails closed. Save-side bounds are:

- `content`: at most 65,536 UTF-8 bytes.
- `tail`: at most 100 strings, each at most 4,096 UTF-8 bytes, at most 65,536
  UTF-8 bytes in aggregate.
- `ttl`: an integer from 1 to 31,536,000 seconds. Omitted values default to 300
  seconds for `heartbeat` and 14,400 seconds for other context keys.

Over-limit data is rejected, not truncated; shorten it or omit the optional
`tail`.

## Unified memory store (v2.8.0)

The native plugin tools (`src/pantheon/native-memory-tools.ts`) and the Node
MCP bridge (`src/mcp/pantheon-mcp-server.mjs`) share one implementation,
`src/pantheon/memory-store.mjs`, backed by a single SQLite WAL database at
`.pantheon/memory/memory.db`. The file holds the pre-existing `memories`
table (FTS5/BM25, unchanged schema) beside three additive tables:
`context_checkpoints` (for `context_save`/`context_get`), `manual_goals`
(for the manual `goal_*` tools), and `memory_edges` (light typed graph edges
written by `memory_link` and read by `memory_traverse`, e.g. `decision
—affects→ file`, `bugfix —caused_by→ pattern`, `step —superseded_by→ step`;
traversal is depth-bounded, default 2 hops, clamped to 5). All canonical V2
tool signatures and return shapes are preserved on both surfaces.

Migration is automatic and idempotent: legacy JSON checkpoints under
`.pantheon/persistence/` and manual-goal files under `.pantheon/goals/` are
imported with `INSERT OR IGNORE` (existing rows always win), and the legacy
Python databases are first materialized as those same files by
`legacy-store-migration.mjs`. Source files are never deleted or rewritten by
migration, and writes still mirror to them, so rolling back to the previous
release loses nothing. Files left by the removed goal loop
(`.pantheon/goals/<sessionID>.json`, a different record shape) are never imported,
surfaced as manual goals, or overwritten.

> **DEPRECATED (legacy Python servers):** `src/mcp/memory_mcp.py` and
> `src/mcp/mcp_persistence.py` are deprecated and divergent — they share tool
> names with the canonical surfaces but neither signatures nor stores. They
> remain as an opt-in legacy path for existing manual registrations; removal
> is a follow-up, not part of v2.8.0. New registrations must use the Node
> bridge or the native tools.

## Manual session goals

The canonical surfaces (native plugin tools and the Node MCP bridge) share
the `goal_*` signatures and the unified store above. The DEPRECATED legacy
Python persistence surface diverges in both:

- **Native plugin / Node bridge tools**:
  `goal_create(id?, title, criteria?)`, `goal_get(id?)`,
  `goal_update(id, status?, notes?)`, and `goal_done(id, summary?)`. They
  read and write the unified `manual_goals` table, mirrored to one JSON file
  per goal under `.pantheon/goals/*.json` — `status` starts `active`,
  `goal_done` sets `completed`, and `goal_update` takes progress text in
  `notes`, not `progress`. Ids are interchangeable between these two
  surfaces.
- **Persistence MCP tools** (table above): `goal_create(title, description?)`,
  `goal_get(goal_id?)`, `goal_update(goal_id, expected_version, title?,
  description?, clear_description?)`, and `goal_done(goal_id,
  expected_version)`. Canonical agent frontmatter grants this MCP set only
  to Zeus; all other agents are denied it.

A manual goal is a record. It does not start another turn. To keep a session
working until an objective is met, use OpenCode's `/goal <objective>`; see
[Working until a goal is met](opencode.md#working-until-a-goal-is-met).

Do not pass ids to the DEPRECATED Python surface: a canonical `id` names a
`manual_goals` row (mirrored to a JSON file), while a Python `goal_id` names
a row in the legacy Persistence database. The stores are not synchronized.

MCP-surface goals are partitioned by OpenCode session id inside the
Persistence deployment database; in a global install, projects share that
database. FastMCP 4.1.2
handlers read the session id from
`Context.request_context.meta["ai.opencode/sessionID"]`. Missing, malformed, or
invalid metadata fails closed. The session id is a correlation/scope key, not
authentication. The supported trust boundary is OpenCode 2.x-mediated local
stdio (measured on 2.0.30); do not expose the server over HTTP or another
network transport.

On the MCP surface, there is one active goal per session. A completed goal stays in history and a
new one can be created after completion. Status, timestamps, and a monotonically
increasing version are server-owned. Pass the version from `goal_get` as
`expected_version`; a stale write returns a conflict. `goal_done` cannot reopen a
goal, and repeated completion is idempotent. Outputs contain only the goal id,
editable text, status, timestamps, and version — not the session id, database
path, or SQL.

MCP-surface goals are manual records only: they do not migrate or replace
the native JSON goals in `.pantheon/goals/*.json`, write to that directory,
or trigger continuation, reinjection, an evaluator, loop, board, TUI/RPC,
or `ctx.storage`. Native goals are likewise manual records — `goal_done`
only flips their JSON `status` to `completed`.

The migration below applies to the MCP surface only; native JSON goals in
`.pantheon/goals/*.json` need no migration. A pristine Persistence
**project** database is initialized with both the checkpoint and goal
schemas. If the project database already contains user schema, startup
performs no goal-schema DDL. Users who do not use the goal tools need do
nothing; only users who want the MCP goal tools on an existing project
database need
the explicit, human-run migration. When the schema is absent, the goal tools
fail closed and return the exact command
`<venv-python> <installed-script> --migrate-goals`. Skipping migration leaves
checkpoint tools working and goal tools unavailable, without data loss.

The migration target is the Persistence **project** database only — never
`global.db`, and never the native JSON goal store. Before changing schema it makes and
verifies an adjacent, timestamped full copy with mode `0600`; an already-current
schema needs no backup. To migrate safely:

1. Stop the Persistence server and keep it stopped.
2. Read the configured `pantheon-persistence` MCP entry. Use its `command[0]`
   interpreter and resolve the script against `cwd`; preserve `PANTHEON_PROJECT`
   if set. An explicit `--project-db` takes precedence over `PANTHEON_PROJECT`,
   which takes precedence over the runtime target.
3. Run the returned command with `--migrate-goals --dry-run` and confirm the
   resolved path is the intended project database.
4. Run the same command without `--dry-run`.

The migration is idempotent. If the schema is inconsistent (for example, a
migration row without its table, or a table missing an index), stop and recover
from a verified backup rather than rerunning blindly. Backups live beside the
selected database; a runtime-default directory may be replaced by
uninstall/reinstall, so move backups you need outside it. Retention is manual.

## Low-call policy

- Search only when project history could change the answer or implementation.
  Skip it for self-contained questions and small, obvious fixes.
- In delegated work, search at most once at the coordinator level and include
  useful results with the task. A specialist searches separately only if that
  context is missing and relevant.
- Do not search and then immediately recall the same result. Use `memory_recall`
  only when the exact key is known without a search.
- Store no routine child summaries, phase updates, test logs, or temporary
  state. At most one concise, top-level reusable outcome should be stored when
  it will matter in a later session.
- Never store secrets, credentials, or tokens. `memory_store` stores submitted
  values and metadata; automatic secret scrubbing/redaction is not guaranteed,
  so omit sensitive content or redact it before storage.
- Do not claim automatic persistence or recovery: a store is durable only after
  `memory_store` reports success.

Memory Bank files are not automatically synchronized or cross-clone persistent.
In particular, `.pantheon/memory-bank/_tasks/` records may be Git-ignored;
whether any Memory Bank file is shared depends on the repository's ignore and
commit policy.

For the full tool catalog, see [MCP tools](mcp-tools.md). MCP server setup and
allowlists are in [MCP](MCP.md).
