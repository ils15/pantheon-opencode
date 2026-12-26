# Pantheon Memory

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/concepts/memory.md)

Pantheon has three context tiers. Since v2.8.0, the native toolset and the Node
MCP bridge share one unified SQLite WAL store for tiers 1–2 (see
[Unified memory store](#unified-memory-store-v280)); the Memory Bank (tier 3)
stays separate. Use the smallest one that fits:

```mermaid
flowchart TD
    subgraph L1["📦 Tier 1: Session Checkpoints & Ephemeral State"]
        Pers["💾 Checkpoints<br/>(memory.db)"]
        Checkpoints["• Context checkpoints (context_save / get)<br/>• Session goals & transient key/values"]
        Pers --- Checkpoints
    end

    subgraph L2["🧠 Tier 2: Durable Factual Memory (Long-Term)"]
        Mem["SQLite FTS5 / BM25 (memory.db)"]
        Facts["• Reusable project decisions & facts<br/>• Capped at 64 KiB per entry<br/>• Lexical BM25 search without vector overhead"]
        Mem --- Facts
    end

    subgraph L3["📂 Tier 3: Human-Reviewed On-Disk Memory Bank"]
        Bank[".pantheon/memory-bank/"]
        Files["• ADRs (Architecture Decision Records)<br/>• Sprint & product context<br/>• Git-tracked files read on demand"]
        Bank --- Files
    end

    Agents["🤖 Specialist Agents"] -->|"Phase state"| L1
    Agents -->|"Fast fact retrieval"| L2
    Agents -->|"On-demand reading"| L3
```

| Store | Lifetime | Use |
|---|---|---|
| `pantheon-memory` MCP | SQLite `memory.db`; a value is capped at 64 KiB, and an entry expires only when stored with `expires_at` | Reusable project facts and decisions |
| `pantheon-persistence` MCP (Node bridge + native tools) | Unified SQLite WAL store (`.pantheon/memory/memory.db`, `context_checkpoints`/`manual_goals` tables) since v2.8.0 | Explicit checkpoints and temporary key/value data |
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
[Unified memory store](#unified-memory-store-v280). The Memory Bank and external
MCP providers remain separate
stores and are not automatically synchronized. In particular, compaction's
TODO preservation is process-local and does not write to `pantheon-persistence`.
The `context_*` persistence tools are optional checkpoints, not automatic
compaction hooks.
See [Persistence checkpoints](#persistence-checkpoints) and
[Manual session goals](#manual-session-goals).

Pantheon does not implement OpenCode-style `/memories/repo/` or
`/memories/session/` stores or automatic loading from those paths. Durable
entries are stored through the `pantheon-memory` MCP tools. Project documents
under `.pantheon/memory-bank/` remain files and are read explicitly.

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

- **Size.** A value over 65,536 bytes (64 KiB, UTF-8) is refused, never cut: a shortened
  memory is silent data loss.
- **Expiry.** `expires_at` (an ISO-8601 time) gives an entry an end. After it, search, recall,
  list and stats leave the entry out. Without it an entry never expires.

| Tool | Use |
|---|---|
| `memory_search(query, namespace?, top_k?)` | Find relevant entries; use `top_k=2` for task context |
| `memory_recall(namespace, key)` | Fetch an entry when its exact key is already known |
| `memory_store(namespace, key, value, metadata?, expires_at?)` | Store a concise, reusable fact or decision |
| `memory_forget(namespace, key)` | Remove an entry |
| `memory_list(namespace?, limit?)` | Inspect the active entries during explicit maintenance |
| `memory_stats()` | Count the active entries, in total and by namespace |

`metadata` must be a JSON object encoded as a string, for example:
`metadata='{"type":"decision"}'`. A key is unique within its namespace; storing the same key
again replaces the entry.

The same server and the plugin also expose the `code_index`, `code_query` and
`code_neighbors` codemap tools.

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

`context_save` keeps one checkpoint per session, and `context_get` reads it back. They exist
as plugin tools and in the `pantheon-persistence` MCP server.

| Tool | Signature | Use |
|---|---|---|
| `context_save` | `context_save(session_id, content, namespace?)` | Save the checkpoint of a session, replacing the previous one |
| `context_get` | `context_get(session_id, namespace?)` | Read it back; `not_found` when there is none |

`content` is a string: pass `JSON.stringify(state)` for structured state. Keep it short: the
objective, the current phase, what is done, the next step, decisions and blockers.

## Unified memory store (v2.8.0)

The native plugin tools (`src/pantheon/native-memory-tools.ts`) and the Node
MCP bridge (`src/mcp/pantheon-mcp-server.mjs`) share one implementation,
`src/pantheon/memory-store.mjs`, backed by a single SQLite WAL database at
`.pantheon/memory/memory.db`. The file holds the pre-existing `memories`
table (FTS5/BM25, unchanged schema) beside three additive tables:
`context_checkpoints` (for `context_save`/`context_get`), `manual_goals`
(for the manual goals of the MCP bridge), and `memory_edges` (light typed graph edges
written by `memory_link` and read by `memory_traverse`, e.g. `decision
—affects→ file`, `bugfix —caused_by→ pattern`, `step —superseded_by→ step`;
traversal is depth-bounded, default 2 hops, clamped to 5). All canonical V2
tool signatures and return shapes are preserved on both surfaces.

Migration is automatic and idempotent: legacy JSON checkpoints under
`.pantheon/persistence/` and manual-goal files under `.pantheon/goals/` are
imported with `INSERT OR IGNORE` (existing rows always win), and the legacy
databases of the old Python servers are first turned into those same files by
`legacy-store-migration.mjs`. Source files are never deleted or rewritten by
migration, and writes still mirror to them, so rolling back to the previous
release loses nothing. Files left by the removed goal loop
(`.pantheon/goals/<sessionID>.json`, a different record shape) are never imported,
surfaced as manual goals, or overwritten.

## Manual session goals

OpenCode's `/goal <objective>` keeps a session working until an objective is met; see
[Working until a goal is met](opencode.md#working-until-a-goal-is-met). Pantheon's plugin
no longer has goal tools (2.13). The Node MCP bridge keeps them for other MCP clients and
for reading goals saved before, on the unified store above.

- `goal_create(id?, title, criteria?)`, `goal_get(id?)`,
  `goal_update(id, status?, notes?)`, and `goal_done(id, summary?)`. They
  read and write the unified `manual_goals` table, mirrored to one JSON file
  per goal under `.pantheon/goals/*.json` — `status` starts `active`,
  `goal_done` sets `completed`, and `goal_update` takes progress text in
  `notes`, not `progress`.
A manual goal is a record. It does not start another turn.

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
