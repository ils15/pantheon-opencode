# MCP Tool Registry

Canonical reference for Pantheon agents. Lists every tool across the 5 native MCP servers, with signatures, descriptions, and which agents use them.

> **Agent tip:** OpenCode exposes an MCP tool as `{server}_{tool}`. See
> [Naming in OpenCode](#naming-in-opencode) below.

---

## Servers

Pantheon provides 5 native MCP servers. See below for full tool registries.

### Node bridge signatures

The default server, `pantheon-mcp` (`src/mcp/pantheon-mcp-server.mjs`), accepts exactly the arguments below. `?` marks an optional argument.

| Tool | Arguments | Read-only |
|---|---|---|
| `code_index` | `path?, force?` | No |
| `code_query` | `query, kind?, limit?` | Yes |
| `code_neighbors` | `target, direction?` | Yes |
| `memory_store` | `namespace, key, value, metadata?, expires_at?` | No |
| `memory_search` | `query, namespace?, top_k?, limit?` | Yes |
| `memory_recall` | `namespace, key` | Yes |
| `memory_forget` | `namespace, key` | No |
| `memory_list` | `namespace?, limit?` | Yes |
| `memory_stats` | none | Yes |
| `memory_link` | `from_type, from_id, edge, to_type, to_id` | No |
| `memory_traverse` | `from_type, from_id, max_depth?` | Yes |
| `context_save` | `session_id, content, namespace?` | No |
| `context_get` | `session_id, namespace?` | Yes |
| `goal_create` | `id?, title, criteria?` | No |
| `goal_get` | `id?` | Yes |
| `goal_update` | `id, status?, notes?` | No |
| `goal_done` | `id, summary?` | No |
| `persistence_save` | `namespace, key, payload` | No |
| `persistence_load` | `namespace, key` | Yes |
| `persistence_list` | `namespace` | Yes |
| `execute_code_script` | `script, args?` | No |
| `approve_code_script` | `script` | No |

This is what `--server all` serves. Image analysis is not in it: `--server pantheon-vision` alone still serves `vision_describe` (`image_path, prompt?`), which only answers that the native plugin tool must be used.

### pantheon-resources (read-only)

Read-only resource server. No tools — read resources directly via `pantheon://` URIs using `read_mcp_resource`.

| Resource URI | Description |
|---|---|
| `pantheon://agents` | List all 8 canonical agent definitions (YAML frontmatter) |
| `pantheon://agents/{name}` | Single agent config by name (case-insensitive) |
| `pantheon://routing` | Full `routing.yml` — delegation rules, handoff contracts |
| `pantheon://skills` | List all skills with descriptions |
| `pantheon://skills/{name}` | Specific skill `SKILL.md` content |
| `pantheon://deepwork/{slug}` | Deepwork `PLAN.md` |
| `pantheon://deepwork/{slug}/status` | Deepwork `STATUS.md` (defaults to IN_PROGRESS) |

**Used by:** ALL agents. Common reads: `routing` (zeus, athena), `agents/{name}` (any), and `skills/{name}` (implementers).

Native host discovery (OpenCode v2.6 `<server>:<skill>`) is opt-in via
`PANTHEON_MCP_SKILLS=1` on this server; without it the `pantheon://skills`
resource remains the manual fallback. Host skill permissions and
approval/version rules apply to MCP skills; `mcp_tools` allowlists only gate
MCP tools. See [MCP Servers](MCP.md#mcp-skills-exposure).

**Call pattern:**
```
read_mcp_resource(server="pantheon-resources", uri="pantheon://routing")
```

---

### pantheon-memory (persistent storage)

Lexical memory with SQLite FTS5 (BM25), in the project's `.pantheon/memory/memory.db`.
The server and the plugin's own tools read and write the same file.

This Pantheon-owned SQLite store is separate from external MCP stores such as
`flashmemory`; matching namespace strings do not share or synchronize entries.
External providers define their own retention, TTL, and write semantics, so
refer to provider- and version-specific documentation for those details.

| Tool | Signature | Description | Who uses it |
|------|-----------|-------------|-------------|
| `memory_store` | `(namespace, key, value, metadata?, expires_at?)` | Store or replace one entry. `metadata` is a JSON string and `expires_at` an ISO-8601 time. A value over 64 KiB is refused, never cut | Iris, or Zeus when asked |
| `memory_search` | `(query, namespace?, top_k?, limit?)` | FTS5 BM25 keyword search, with a plain text match when nothing ranks. Expired entries are left out. An empty `results` means nothing matched | Coordinator or specialist only when prior project context is relevant |
| `memory_recall` | `(namespace, key)` | One entry by exact key, or `{"error":"not_found"}`. An expired entry counts as not found | Exact-key lookup when needed |
| `memory_forget` | `(namespace, key)` | Delete one entry | Iris only |
| `memory_list` | `(namespace?, limit?: 50)` | Keys of the active entries, newest first | Iris, for maintenance |
| `memory_stats` | `()` | Number of active entries, in total and by namespace | Iris, for maintenance |
| `memory_link` | `(from_type, from_id, edge, to_type, to_id)` | Add a typed link between two items; adding it again changes nothing | — |
| `memory_traverse` | `(from_type, from_id, max_depth?: 2)` | Follow those links, up to 5 steps | — |
| `code_index` | `(path?, force?)` | Index codebase files into a knowledge graph (hash-based skip) | No agent — blocked by design |
| `code_query` | `(query, kind?, limit?)` | Search code entities via FTS5 | apollo, athena |
| `code_neighbors` | `(target, direction?)` | Callers, imports and other neighbors of a code entity | apollo, athena |

Apollo and Athena receive only the read-only code map operations
(`code_query`, `code_neighbors`). No agent is granted `code_index`; its
server-side path-confinement guard remains defense in depth.

These are exact per-agent `mcp_tools.pantheon-memory` frontmatter grants:

| Agent(s) | Exact `pantheon-memory` grant |
|----------|-------------------------------|
| Apollo, Athena | `[memory_search, code_query, code_neighbors]` |
| Iris | `[memory_recall, memory_store, memory_search, memory_forget, memory_list, memory_stats]` |
| Aphrodite, Demeter, Brontes, Themis, Zeus | `[memory_search]` |

Only Apollo and Athena receive `code_query` and `code_neighbors`; no agent
receives any other `code_*` tool, including `code_index`. Zeus and all other
agents receive no `code_*` tools. These are tools on `pantheon-memory`, not Code
Mode, and do not include `execute_code_script`.

**Lean call pattern:**
```
# Only when prior history can change the work; pass useful hits to child agents.
memory_search(query="existing auth patterns", top_k=2)

# Store once at the top level only if the result is reusable in a later session.
memory_store(namespace="auth", key="decision-42", value="Refresh tokens rotate on every use")
```

Namespaces organize entries; they are not access control.

The table describes server capabilities, not per-agent grants. Agent allowlists
and runtime tool exposure can differ; inspect the active tool grants/catalog
before relying on a tool. Temporary `context_save`/`context_get` checkpoints are
not durable-memory writes. Use only tools exposed and permitted in the active
context, and never claim a memory decision was persisted unless `memory_store`
succeeds.

`memory_store` writes submitted values and metadata; automatic secret
scrubbing/redaction is not guaranteed. Do not store secrets, credentials, or
tokens.

Do not search at every agent start, repeat a task-level search in each child, or
store routine phase/test summaries. Use `memory_recall` only when an exact key
is already known; do not search and then immediately recall the same entry.

---

### pantheon-persistence (session checkpoints + manual goals)

Use `pantheon-memory` for durable knowledge. Persistence stores explicit
session-scoped checkpoints and manual goals; it is **not the default cache for agent handoffs**.

| Tool | Signature | Description | Who uses it |
|------|-----------|-------------|-------------|
| `context_save` | `(session_id, content, namespace?: "checkpoints")` | Save the checkpoint of a session, replacing the previous one | Zeus |
| `context_get` | `(session_id, namespace?)` | Read that checkpoint | Zeus |
| `goal_create` | `(id?, title, criteria?)` | Record a manual goal | No bundled agent |
| `goal_get` | `(id?)` | Read one goal, or the latest | No bundled agent |
| `goal_update` | `(id, status?, notes?)` | Change its status or add notes | No bundled agent |
| `goal_done` | `(id, summary?)` | Mark it completed | No bundled agent |
| `persistence_save`, `persistence_load`, `persistence_list` | see [Node bridge signatures](#node-bridge-signatures) | Key-value records for other MCP clients | No bundled agent |

Pantheon's agents do not use the goal tools: in OpenCode, `/goal` does that work. They
stay for other MCP clients and for reading goals saved by earlier versions. See
[Memory](MEMORY.md#manual-session-goals).

---

### pantheon-code-mode (script execution)

Your own automation scripts, from the project's `.pantheon/code-mode/`. A script stops after
30 seconds; `PANTHEON_CODE_MODE_TIMEOUT` changes that (whole seconds, 1 to 300). `.sh` runs
with bash, `.py` with python3 and anything else with Node.

| Tool | Signature | Description | Who uses it |
|------|-----------|-------------|-------------|
| `execute_code_script` | `(script, args?)` | Run an approved script. Returns `exitCode` with `stdout` or `stderr` | Agents that grant `pantheon-code-mode: [execute_code_script]` |
| `approve_code_script` | `(script)` | Record the script's SHA-256 in the approval manifest. Only approved scripts whose hash matches run | No bundled agent — see [Unreachable by any agent](#unreachable-by-any-agent) |

**Agents granted:** `aphrodite`, `demeter`, `brontes`, `iris`

**Agents without a grant:** `apollo`, `athena`, `themis`, `zeus`

These are exact `mcp_tools.pantheon-code-mode` frontmatter grants, not a bash
permission: `iris` allows only the scoped commands `git *` and `gh *` while holding
`edit: deny` and `execute_code_script`. Zeus has no code-mode grant; its prompt
records that `execute_code_script` was removed and that execution is delegated.

**Use cases by agent** (illustrative, not exhaustive):
| Agent | Typical scripts |
|-------|----------------|
| brontes | `pytest`, `ruff check`, `ruff format`, Docker/CI/hotfix scripts |
| aphrodite | Focused tests for the changed surface; full `npm test` only when the scope or risk warrants it; `biome check` |
| demeter | `alembic upgrade head && pytest` |
| iris | Memory-bank / ADR maintenance scripts |

**Call pattern:**
```
execute_code_script(script="lint-and-test.sh", args=["backend/"])
```

---

### pantheon-vision (image analysis)

This server answers only that the plugin's own `vision_describe` must be used. The plugin
reads images itself: see [Vision](guides/vision.md).

---

## OpenCode plugin tools

These tools are provided by the OpenCode plugin, not by one of the five native
MCP servers listed above.

| Tool | Arguments | What it reports |
|------|-----------|-----------------|
| `pantheon_cost` | `days?: 1..365` (default `7`), `session?: <root session id>`, `refreshPricing?: boolean` | Read-only token totals and USD cost by agent and phase, by model, and by session, in a rolling `days × 24-hour` window from query time. It is not a calendar-day or session window. |
| `pantheon_local_decision` | `schemaVersion: 1`, structured candidate agent/skill/resource IDs, `domain?`, `gateStatus`, bounded `complexity` dimensions | Zeus-only (identity from the host tool context) local advisory selector over the caller-supplied candidates. Deterministic, offline, fail-closed; never dispatches, searches, or changes grants. Obvious work should skip it and go straight to native `subagent`. |
| `pantheon_jev_decide` | `schemaVersion: 1`, `state: string (≤12k)`, `questions: 1–4` typed (`choice` 2–16 options, `score` 2–10 levels, `predicate`) | Zeus-only advisory typed decisions answered by the Jev decision model through the host's native Decisions API (no Pantheon transport). Registers only on hosts exposing that API; refuses without enabled config, egress consent, a cap-valid ledger candidate, or a host permission allow; settles the budget reservation from host-reported cost. Returns validated answers with confidence plus `effect: 'none'` — advice only. |
| `pantheon_strategy` | `action: record\|query\|stats\|prune`, plus `strategyId`, `agent`, `success`, `summary`, and optional run metadata (`stepKey`, `taskType`, `wave`, `sliceCount`, `parallel`, `durationMs`, `filesTouched`, `themisVerdict`, `retries`, `errorClass`) or query filters (`query`, `status`, `limit`) | Per-step strategy outcomes and their success rates. Lexical **FTS5 BM25 only** — no embeddings, no vector store, no network. Granted to `@zeus`, `@athena` and `@themis` only. |

### Strategy outcome store

`pantheon_strategy` records one run per terminal step outcome and folds it into
`(strategy_id, agent)` aggregates, so orchestration can stop repeating a
decomposition that keeps failing.

- **Identity.** `strategy_id` is free-form (the step ledger derives
  `<agent>:<taskType>`, e.g. `brontes:feature`). Run ids default to
  `<stepKey>:<attempt>`; a duplicate run id is ignored and reported
  (`recorded: false`, `reason: "duplicate_run_id"`).
- **Ladder (D02, evaluated at query time).** `proven` needs ≥3 attempts and a
  success rate ≥ `PANTHEON_STRATEGY_PROMOTION_MIN` (0.8); `anti_pattern` needs
  ≥3 attempts and a failure rate > 0.6; everything else is `candidate`. Results
  rank by `success_rate * decay DESC, attempts DESC`, where
  `decay = max(0, 1 - age_days/90)`. `strategy_effective` is the SQL read model
  and evaluates the **default** thresholds only; the tool is the authority when
  an override is set and reports the thresholds it actually applied
  (`promotionMinInvalid` is `true` when an unusable env value fell back), so no
  payload carries two promotion answers.
- **Themis.** `themis_verdict: "BLOCK"` forces `success = 0` and counts one
  objection per run (`strategy_runs.blocked_at`); `objections <= attempts`
  always holds, so BLOCK → `APPROVE_WITH_NOTES` → BLOCK never double-counts and
  re-approving a blocked run never restores its success.
  `pantheon_review_verdict` attaches a `BLOCK` to the newest run for the supplied
  `stepKey`, else for the reviewed agent's newest run **inside**
  `PANTHEON_STRATEGY_ATTACH_WINDOW_MINUTES` (60, capped at 1440 = 24 h; a larger
  value is clamped and reported as `attachWindowCapped: true`). Several eligible
  runs → `attached: false, reason: "ambiguous_target"` with the candidates listed
  and nothing demoted; an unattributable **BLOCK** is persisted in
  `strategy_objections` and surfaced by `stats` as `unattributed_objections`, and
  the payload says it was not attributed. An unattributable APPROVE writes
  nothing.
- **Bounded text.** `summary` is capped at 4 KiB of UTF-8 (cut on a code-point
  boundary); the record payload then carries `summaryTruncated: true`.
- **Retention.** `strategy_runs` is pruned every 50th insert and on
  `action: "prune"`, bounded by `PANTHEON_STRATEGY_MAX_AGE_DAYS` (30) and
  `PANTHEON_STRATEGY_MAX_ROWS` (10000). `strategy_stats`, `strategy_docs` and
  the `strategy_objections` trail are **never** pruned — the aggregates are the
  durable knowledge and an unattributed objection must not disappear.
- **Isolation.** The tables live beside `memories` in the same `memory.db`, and
  `memory_store`/`memory_search` keep their exact SQL and inputs: they never
  read or return strategy rows, federation never queries them, and the tool is a
  separate surface. Recording is best-effort — a broken store returns
  `recorded: false` with an error and never fails a step or a review verdict.


Prices come from the public `models.dev` catalog (USD per 1M tokens: input,
output, cache read and cache write), cached at
`<configDir>/cache/models-dev.json`, where `<configDir>` follows the usual
resolution — `PANTHEON_HOME`, else `$XDG_CONFIG_HOME/opencode`, else
`~/.config/opencode`. A tool call reads that cache and never waits on the
network: a missing or older-than-24 h cache is refreshed in the background with a
3 s timeout and the report says the prices it used are stale. Only
`refreshPricing: true` waits for that bounded refresh, and it is how new prices
are forced. `PANTHEON_COST_OFFLINE=1` forbids every network request on every
path: the lazy background refresh is not scheduled, and `refreshPricing: true`
is refused outright — the report then says `Pricing: REFUSED`, names this
variable, and makes no request at all. An unknown or
ambiguous model, or cache tokens with no published cache rate, read `—` and are
excluded from the total, which then says `(partial)` — a model the catalog prices
at zero stays `$0.00`, because an unknown model is never reported as free.
Passing `session` scopes the whole report to that root session plus its
descendant sessions, resolved through the `parent_id` links already in the
database. Costs are catalog list prices, not a provider invoice; on V2 the phase
can be `unknown`; and the `node:sqlite` CLI-fallback path still reports tokens
only, with the report saying so.

### Cost backend and attribution

`pantheon_cost` prefers a read-only `node:sqlite` connection to the selected
`opencode.db` ([`src/pantheon/cost-command.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/cost-command.ts)). When `node:sqlite` is
unavailable in the host runtime — for example under Bun — the tool falls back to
spawning `node scripts/cost.mjs` as a read-only subprocess. The fallback
resolves a real Node binary, `PANTHEON_NODE` first and then `node` on `PATH`,
verifies that it supports `node:sqlite` (Node >= 22.5), and runs the script with
an argument array, never through a shell. If neither source resolves, the tool
returns `status: UNSUPPORTED`. Database failures return a contract status such
as `UNAVAILABLE` or `CORRUPT_DATA` and include diagnostic detail, including
captured stderr when available.

| Variable | Default | Purpose |
|---|---|---|
| `PANTHEON_NODE` | `node` from `PATH` | Node >= 22.5 binary used only for the `node:sqlite` capability in the CLI fallback. An explicit path must exist and be executable, otherwise the tool fails fast |
| `PANTHEON_COST_OFFLINE` | unset | Set to `1` to forbid every network request, including `refreshPricing: true`. The report uses the cached catalog only, an explicit refresh is refused with a `Pricing: REFUSED` notice naming this variable, and no socket is opened |
| `PANTHEON_COST_DB` | unset | Absolute path to the database, checked before `OPENCODE_DB` |
| `OPENCODE_DB` | unset | Absolute path to the database, checked before the XDG default |

The database is resolved by path in this order: an explicit `dbPath` from the
tool caller, `PANTHEON_COST_DB`, `OPENCODE_DB`, then the XDG default
`opencode.db`. There is no per-version filename in that chain: `opencode-v2.db`
is not a host 2.x database — it is a name a sandbox gives its own state
database through `OPENCODE_DB`.

The v1/v2 distinction is the **detected schema**, not the file name. The report
looks for the `message` and `session_message` tables and reads whichever the
open database actually holds, because a migrated database carries both families
at once. `PANTHEON_OPENCODE_VERSION=v1|v2` selects no file: it only narrows an
already-detected set to one table family, and fails fast when the value is
invalid or the requested family is not there. A database carrying neither table
returns `CORRUPT_DATA`; a ledger that exists but yields no readable tokens
returns `UNSUPPORTED`, never a successful empty report.

The report always includes `## Cost by agent` and adds `## Cost by model` and
`## Cost by session` tables. A session row covers that session alone; passing
`session:<id>` sums the root session and its descendants. An unpriced row reads
`—` and is excluded from the total, which then says `(partial)`.

---

## Naming in OpenCode

Pantheon runs only on OpenCode, which exposes an MCP tool as
`{server}_{tool}` — for example `pantheon-memory_memory_recall`. The older
multi-platform naming examples were removed with multi-platform support in
v1.0.

The plugin's own tools are grouped by namespace in Code Mode: the tool
`memory_store` is called as `tools.memory.store(...)` and `pantheon_board` as
`tools.pantheon.board(...)`. The namespaces are `pantheon`, `memory`, `goal`,
`context`, `code` and `ast`. The tool id does not change, so permission rules keep
using `memory_store`.

> **In the Code Mode `execute` sandbox the visible catalog is a subset, not the
> registry above.** Resolve a hidden tool by calling `search()` for its exact path
> and then invoking that path **literally** — passing the whole path string as a
> single key fails even though `search()` returned it.

---

## Measured usage baseline (2026-11-05 audit)

`bench/mcp-usage-audit.mjs` measures real native-MCP usage across four local,
read-only sources (transcript `session_message`, the memory MCP database, the
persistence kv databases, hooks.log bench lines) and writes a dated report to
`bench/results/`. First measured run — 183k assistant messages, 8.7k user
turns, 1.5k sessions with MCP activity:

| Server | Execute blocks | Verdict from the data |
|--------|----------------|-----------------------|
| pantheon-memory | 5,760 | Over-firing on **store** (1,918 calls; most stored content was session narration — subtask summaries, delegation status, debugging play-by-play — not durable facts). Reads (search/recall ≈ 2,787) are the point and stay. |
| pantheon-persistence | 2,546 | Checkpoints over-fire per turn (1,003 `context_save` → only 465 distinct checkpoints; the same `key:"latest"` re-saved turn after turn). kv rows are platform machinery (delegation telemetry), not model judgment. |
| pantheon-vision | 84 | Legitimate (real screenshots only). Single waste pattern: three passes (describe + analyze + OCR) on one image. |
| pantheon-code-mode | 54 | Barely used; keep as-is. |
| pantheon-resources | 47 | Barely used; keep as-is. |

**Cost model** (what "weigh the cost" means per server): `pantheon-vision` is
real gateway spend per image call; `pantheon-memory` reads ride in the model's
context for the rest of the session (per-token cost), and a bad store is a cost
paid by every future session that recalls it; persistence checkpoints are
near-free locally but add turn noise. The usage policies in `zeus.md`
(durable-facts-only stores, milestone-only checkpoints, one vision pass per
image) are the correction this baseline justifies.

**Field finding — grants vs the `execute` bridge**: `mcp_tools` grants gate
which MCP tools a model may call directly. On the Code Mode `execute` path the
model addresses servers programmatically regardless of grants — measured proof:
zeus (granted `memory_search` only) made 1,918 `memory_store` calls. Grants are
the matrix of intent and of the direct-call surface, not an enforcement wall;
usage policy lives in the agent instructions.

Run the audit: `node bench/mcp-usage-audit.mjs` (adds `--db`, `--stdout`).

---

## Permission Tiers

OpenCode MCP tool grants authorize an agent to call the server tools exposed to
it. They are not an OS-level sandbox and do not constrain the MCP process's
permissions under the host user's OS account. The API/data boundary is therefore
not limited to the repository: granted `pantheon-memory` tools operate on the
user's global Memory database (`~/.config/opencode/memory/memory.db` by default;
`PANTHEON_HOME` / `XDG_CONFIG_HOME` can override the root). `code_query` and
`code_neighbors` read that global database's code index. Its `code_files` table
has no project column, so results can include entities from any project
previously indexed on this machine; these grants do not provide per-project
isolation. No agent is granted `code_index`; its server-side path-confinement
guard is defense in depth, not a project-isolation boundary for query results.
Granted `pantheon-persistence` checkpoint tools can operate on the
user's global database (`~/.config/opencode/persistence/global.db` by default)
or the active project database (`.pantheon/persistence/project.db`), according
to the scopes exposed by those tools. Manual goal tools use the Persistence
deployment database and partition by session ID; a global install shares it
across projects. Grants gate calls to registered MCP operations; they do not
restrict the process's underlying OS permissions.

| Server | Recommended Tier | Rationale |
|--------|-----------------|-----------|
| pantheon-resources | `allow` | Read-only, same trust boundary as repo |
| pantheon-code-mode | `ask` | Executes scripts — needs user confirmation |
| pantheon-memory | Per-agent exact `mcp_tools` lists above | Host grants authorize only each listed tool; they are not an OS sandbox |
| pantheon-persistence | per-agent exact tools | Same project database as Memory |

---

## Security Notes

- **pantheon-resources** — names and slugs are checked, so a URI cannot leave its folder
- **pantheon-code-mode** — only approved files directly inside `.pantheon/code-mode/`, 30s timeout by default, no `../` escape
- **pantheon-memory** and **pantheon-persistence** — SQLite data in the project's `.pantheon/memory/memory.db`; agent tool grants determine which tools are available

See the `code-review-checklist` skill (security reference) for the complete rules.

## Unreachable by any agent

These tools are registered by the runtime sources but no bundled agent grants them. This is intentional pending a future evidence-based grant; the list is verified against the server's tool list and the agent frontmatter by `tests/agent-mcp-grants.test.mjs`.

| Server | Exposed tools with no agent grant |
|--------|-----------------------------------|
| pantheon-code-mode | `approve_code_script` |
| pantheon-memory | `code_index`, `memory_link`, `memory_traverse` |
| pantheon-persistence | `goal_create`, `goal_done`, `goal_get`, `goal_update`, `persistence_list`, `persistence_load`, `persistence_save` |
