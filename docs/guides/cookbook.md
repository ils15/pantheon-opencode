<!-- pantheon:cookbook-version v2.12 -->
# Pantheon Cookbook: Everyday Practical Recipes

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](../pt-BR/guides/cookbook.md)

This practical cookbook gathers copy-paste recipes for everyday development in **Pantheon (`OpenCode 2.x` native)** — covering zero-init setup, the **canonical agent roster** (+ `spawn_ephemeral` slice workers), **the native in-process toolset**, the **server and TUI slash commands**, and the **OpenCode Desktop Cockpit**.

---

## Recipe 0: Zero-Init Setup & Safe Updates (`OpenCode 2.x`)

**Scenario:** Enable Pantheon across any project or git worktree without committing extra framework files to git.

**Command:**
```bash
opencode plugin add pantheon-opencode            # install the one shipped artifact
opencode plugin check pantheon-opencode          # update check only: newer version available? (not a load check)
opencode plugin update pantheon-opencode         # upgrade in place
opencode plugin add pantheon-opencode@2.6.0      # pin an exact version — the only rollback path
```

**Why this works:**
- The **canonical agents**, the **server commands**, global instructions, and **the native TypeScript toolset** load directly in memory.
- Pantheon ships no `bin`, no installer, and no `init`/copy step: the npm package is the whole artifact, loaded as an OpenCode plugin. `opencode plugin add|check|update|remove` is the entire lifecycle, and exact-version pinning is the only rollback.
- Inside the TUI, run `/pantheon-settings` (**Updates** tab) to check registry updates or clean stale npm plugin caches cleanly.

---

## Recipe 1: Full-Stack Feature with TDD & Quality Gates

**Scenario:** Implement a complete feature (e.g., CSV export endpoint with schema validation and tests).

**Prompt:**
```text
@zeus Add CSV export support to /reports with unit tests and schema validation.
```

**Workflow:**
1. `@zeus` analyzes scope, optionally runs `detect_stack`, and delegates planning to `@athena`.
2. `@athena` defines phases and acceptance criteria; ambiguities use OpenCode's native `question` dialog.
3. `@brontes` executes steps tracked in `pantheon_step_ledger` (including isolated `execute_step` sub-sessions when appropriate) — RED tests first, then GREEN implementation with post-edit LSP diagnostics (`tsc` / `pyright` / stdio / pooled TCP).
4. `@themis` runs linters, security scans, and emits a structured verdict via `pantheon_review_verdict`.

---

## Recipe 2: Express 1-Turn Fix (`@brontes` / `spawn_ephemeral` `hotfix`)

**Scenario:** Fix a CSS styling bug, a typo, or a missing import without planning ceremony.

**Prompt:**
```text
@brontes Update the login submit button background from blue to emerald green in login.css using hashline_edit
```

**Why use `@brontes` or `spawn_ephemeral`?**
Bounded edits go straight to `@brontes` (or `@zeus` via `pantheon_step_ledger(action="spawn_ephemeral", role="hotfix")` for isolated worktree execution) using `hashline_edit` and immediate verification.

---

## Recipe 3: Bugfix TDD with Mechanical `RED` Gate & Auto-Rollback

**Scenario:** Fix a verified production regression without letting agents skip failure reproduction or leave a broken tree behind.

**Prompt:**
```text
@zeus Fix the off-by-one tax rounding bug in src/billing/calc.ts. Enforce a failing reproduction test first before editing production code.
```

**Workflow (`pantheon_step_ledger`):**
1. `@zeus` initializes a `bugfix` step (`init_step`) capturing a non-invasive `GIT_INDEX_FILE` `baselineTree` snapshot without touching `.git/index`.
2. `tool.execute.before` blocks edits (`edit`, `write`, `hashline_edit`, `ast_rewrite`) on production files by `@brontes` while allowing edits to test files.
3. Once a failing test is recorded via `record_reproduction` (`exitCode !== 0`), production edits unlock automatically.
4. If verification fails repeatedly and `ThemisReflexController` escalates, `pantheon_step_ledger` rolls back cleanly to `baselineTree` (`rollback_step` is also available manually).

---

## Recipe 4: Structural AST Search & Refactoring (`ast_search` / `ast_rewrite`)

**Scenario:** Rename or migrate a function call pattern safely across dozens of TypeScript/JavaScript files without matching string literals or comments.

**Prompt:**
```text
@brontes Use ast_search to find all calls to legacyFetch($URL, $$$ARGS) across src/ and preview an ast_rewrite with dryRun=true before applying.
```

**Why use `ast_search` / `ast_rewrite`?**
- Ignores comments and strings automatically, supporting `$VAR` single-node and `$$$ARGS` variadic captures.
- Enforces strict workspace symlink confinement and post-write LSP + diff-scoped lint diagnostics (`[LSP-Diagnostics]`) in the exact same turn.
- Both edit tools change only UTF-8 files: `ast_rewrite` lists the others in `skippedNotUtf8` and `hashline_edit` refuses them, leaving the bytes as they were.

---

## Recipe 5: Database Migrations & Query Optimization

**Scenario:** Add a new table or column with proper indexing and foreign key constraints without N+1 query pitfalls.

**Prompt:**
```text
@demeter Create an Alembic migration adding the 'user_preferences' table with a foreign key to 'users' and an index on 'created_at'.
```

**Why use @demeter?**
`@demeter` enforces SQLAlchemy, Prisma, Alembic, and PostgreSQL best practices, referential integrity, and index coverage.

---

## Recipe 6: Visual Refactoring & Multimodal Diagnostics (`/pantheon-vision`)

**Scenario:** Rebuild or inspect UI components from a screenshot or verify multimodal vision status.

**Prompt:**
*(Paste screenshot with Ctrl+V / Cmd+V into chat, or run `/pantheon-vision` to check vision configuration)*
```text
@aphrodite Refactor this metrics card component to match the spacing, typography, and contrast in the pasted screenshot.
```

**Workflow:**
1. `/pantheon-vision` shows configured multimodal vision providers and gateway status.
2. Pantheon Vision extracts structured visual tokens once via `vision_describe` / `session.context`, avoiding repeated image bytes in prompts.
3. `@aphrodite` updates the UI components with WCAG AA contrast compliance.

---

## Recipe 7: Safe Read-Only Exploration (`@apollo`)

**Scenario:** Trace authentication, data flows, or symbol callers across files with zero risk of edits.

**Prompt:**
```text
@apollo Map where incoming WebSocket tokens are validated using code_query and code_neighbors.
```

**Why use @apollo?**
`@apollo` is strictly read-only (`edit: deny`, `bash: deny`, `ast_rewrite: deny`). Its exact `pantheon-memory` grants are `code_query` and `code_neighbors` — `code_index` is granted to no agent — so the pair reads the structural code graph instead of broad recursive globs and prunes rows for files that no longer exist.

---

## Recipe 8: Security Audit & Typed Verdict Remediation (`/pantheon-audit` + `@themis`)

**Scenario:** Audit branch changes before merging and auto-trigger fixes on blocker findings.

**Prompts:**
```text
/pantheon-audit
```
or directly:
```text
@themis Audit changes on this branch against OWASP Top 10, verify tests/lint, and record the final pantheon_review_verdict.
```

**Workflow:**
- `/pantheon-audit` (or `/audit`) runs zero-token static heuristics followed by `@themis`'s 3-layer review.
- `@themis` calls `pantheon_review_verdict` with structured verdicts: `APPROVE`, `APPROVE_WITH_NOTES`, or `BLOCK`.
- When `BLOCK` is emitted, Pantheon automatically dispatches up to 2 remediation turns into the parent orchestration session with actionable findings.

---

## Recipe 9: Ephemeral Archetypes (`ai-pipeline`, `infra-ci`, `observability`)

**Scenarios:** Build vector RAG retrieval pipelines or multi-stage container builds & GitHub Actions workflows via isolated `spawn_ephemeral` workers.

**Prompts:**
```text
@zeus Run spawn_ephemeral(role="ai-pipeline") to implement a vector search pipeline using embeddings and pgvector with batched ingestion.
```
```text
@zeus Run spawn_ephemeral(role="infra-ci") to create a multi-stage Dockerfile for this service and a GitHub Actions PR workflow.
```

---

## Recipe 10: Council Arbitration, Strategic Deepwork & Teamwork (`/pantheon`, `/pantheon-deepwork`, `/pantheon-teamwork`, `pantheon_worktree`)

**Scenarios:** Arbitrate high-stakes design trade-offs or execute multi-phase refactors safely in isolated git worktrees.

**Council prompt:**
```text
/pantheon Should we use Server-Sent Events (SSE) or WebSockets for live status updates in our dashboard?
```

**Deepwork + Worktree prompt:**
```text
/pantheon-deepwork Migrate session authentication to rotating refresh tokens using pantheon_worktree isolation and Deepwork checkpoints.
```

**Teamwork prompt:**
```text
/pantheon-teamwork Ship the billing migration: split it into independent parts, review each branch and ask me before touching production data.
```

**How it runs:**
- Parallel tasks isolate cleanly inside `<project-parent>/.pantheon-worktrees/<repo>/<task>` via `pantheon_worktree` and `ctx.worktree.transform`.
- Linked git worktrees automatically share the primary repository's `.pantheon/` knowledge store (`PANTHEON_ISOLATE_WORKTREE_MEMORY=1` opts out).
- Plan artifacts save to `.pantheon/deepwork/<slug>/PLAN.md` and remain clickable directly from the Home/Sidebar links.
- **`/pantheon-teamwork`** (or `/teamwork`) — one objective with independent parts: an interview when something is unclear, one `pantheon_deepwork` plan, up to four isolated workers on different files, a review per branch and a merge that refuses unreviewed commits.
- **Command autorouting (advisory only)** — the prompt hook may append a one-line suggestion when a prompt clearly fits one domain (e.g. `/pantheon-audit`, alias `/audit`); it never dispatches silently, ambiguous prompts abstain, and the short aliases (`/teamwork`, `/audit`, `/focus`, `/forge`) resolve to their canonical commands. Disable all suggestions at runtime with `PANTHEON_COMMAND_AUTOSUGGEST=0` (`0`/`false`/`off`/`no`). Slash invocations bump a bounded in-memory usage counter keyed by canonical name only (`/teamwork` counts as `/pantheon-teamwork`; arguments and prompt text are never recorded, and nothing is persisted).

---

## Recipe 11: Persistent Memory, Focus & Cross-Repo Federation (`/pantheon-focus`, `/pantheon-optimize --consolidate`)

**Scenario:** Keep goals sharp across compactions and search architectural decisions stored in peer repositories.

**Commands & Tools:**
- **`/pantheon-focus`** (or `/focus`) — inspect or update durable session goals (`goal_create`, `goal_get`, `goal_update`, `goal_done`).
- **`/pantheon-optimize --consolidate`** — delegate to `@iris` to compact, deduplicate, and merge local `node:sqlite` FTS5 memory entries.
- **`memory_search` with federation** — set `PANTHEON_FEDERATED_REPOS` or `~/.pantheon/federation.json` so `memory_search(federated=true)` queries peer `.pantheon/memory/memory.db` stores strictly read-only.
- **Semantic search (optional)** — finds entries that share no word with the query. It sends memory text to a provider, so it is off until you set two variables: see [Memory](../MEMORY.md#optional-semantic-search).

---

## Recipe 12: Custom Stack Specialists, Model Overrides & Pruning (`/pantheon-forge`, `/pantheon-model`, `/pantheon-optimize`)

**Scenario:** Tailor project agents to your exact stack (`Node`, `Python`, `Rust`, `Go`), tune per-agent models, or prune stale artifacts.

**Commands:**
- **`/pantheon-forge`** (or `/forge`) — runs `detect_stack` (`package.json`, `pyproject.toml`, `requirements.txt`, `Cargo.toml`, `go.mod`) and scaffolds specialized agents into `.opencode/agents/` via `pantheon_agent_forge`.
- **`/pantheon-model`** — prefer the **Preset** tab in `/pantheon-settings` for suggestions or the `pantheon_model` tool for the full catalog.
- **`/pantheon-optimize`** — analyze and prune stale Deepwork artifacts, leftover worktrees, context overhead, and duplicate memories (`--consolidate`).

**Choosing a V2 model.** Call `pantheon_model` separately for each input. The first reads the OpenCode catalog. In the second, substitute the exact model and variant IDs from your host.

```json
{ "action": "catalog" }
```

```json
{ "action": "set", "agent": "aphrodite", "model": "lab/team/community-v1:Q4_K_M", "effort": "customFast" }
```

Omit `effort` for models without variants. Reload project configuration and inspect `action: "status"`. To undo, use `action: "reset"` with the same agent and reload. Status reports the saved configuration. See [route validation](../ROUTE-VALIDATION.md) for availability checks before dispatch.

---

## Recipe 13: Real-Time Terminal & Desktop Mission Control (`/pantheon-cockpit`, `/pantheon-artifacts`, `/pantheon-todo`)

**Scenario:** Monitor active subagents, gates, Step-Ledger state, Mermaid plans, and Todo progress without leaving OpenCode CLI or Desktop.

![Pantheon Mission Control Cockpit Flightdeck tab](../assets/tui/cockpit-flightdeck.png)

- **`/pantheon-cockpit`** (or `/cockpit`) — opens the 3-tab TUI Mission Control dashboard (with `NO_COLOR`/ASCII fallback, Team **Tree & Execution Waves** toggle, bounded `j-telemetry.jsonl` reader, Deepwork shortcut `d`, and clear-resolved-alerts shortcut `c`, `#605`) or the 6-tab Desktop **Psychoscript** Cockpit via the `Pantheon` `TitlebarItem` / `ComposerPill`: *Team & Flow* (with **Execution Waves**), *Team Board*, *Runs & Subagents* (**List | Tree | Cards | Timeline**), *Safety & Steps* (`j-telemetry.jsonl` metrics and approvals), *Docs & Plans* (`read-memory-search`), *Settings & Costs* (honest Costs & Budget Summary). The Desktop panel declares `capabilities = ["network", "server-rpc"]` (never `server-write`): `pantheon.bridge` handles multi-workspace RPC (`{ directory }`, v2.6.7 `{ output }` envelope unwrapping) and the shared `:4747` loopback endpoint (`PANTHEON_COCKPIT=1`) provides read-only `GET /snapshot` and `GET /settings` fallback with `?directory=`. Window prefs use the host `Store`.
  Press one of the subagents in the Desktop **Runs & Subagents** tab to open it, or run `/pantheon-waiting` to go to the one that needs you.
  - `1 Overview`: token velocity, context meter, runtime health (**Tools & Health**), recent **Docs & Plans** (`[done/total]`).
  - `2 Team`: subagent concurrency Gantt timeline and Tree + **Execution Waves** toggle (`t`), `o` opens the selected subagent, `w` the one waiting for you, per-agent cost breakdown, **Goals & Workstreams** grouping from `Team Board` (`#seq` refs and ephemeral worker badges), and the ranked **Needs Your Attention** queue (`decision > failure > review > stuck > quota`; `Enter` to jump, `c` to clear resolved alerts).
  - `3 Safety & Steps`: `Step Summary` (counts of recorded steps only), bounded `j-telemetry.jsonl` J1/J3/J4 summary, `Task Steps` states (`spawn_ephemeral` + `Team Board` watchdog alerts), live cross-process event stream, and **`x` Export Replay Trace** to `.pantheon/reports/`. Below the fold it also carries read-only **Deepwork Plans** (`d` shortcut; `[done/total]`, pending-decision and blocked badges, corrupt plans bannered as state-unknown), a **Waterfall / Traces** strip (persisted spans with `✓`/`✗` status, short trace/span ids, durations), and an **Audit** section (approvals inbox read-only — approve/reject stays in the chat approval flow — plus policy/Jev receipts with hash `✓`/`✗`, and summary-only review verdicts). The attention queue ranks `decision > failure > review > stuck > quota`; `decision` comes only from board `question`/`deadlock` tags (and live permission/question waits), never inferred from arbitrary text.
- **`/pantheon-artifacts`** (or `/artifacts`) — full-screen (`ui.router` `<scrollbox>`) & modal **Docs & Plans** viewer (`Plan`, `Report`, `Decision (ADR)`) with `/` live search, `r` refresh, `[done/total]` plan progress, box-drawn tables, and Unicode Mermaid diagrams. Below the list, read-only **Memory** (stats + search-box-driven FTS hits with 1-hop neighbors) and **Playbooks** (proven/candidate excerpts; anti-pattern content excluded) subsections live in the TUI viewer. The Desktop **Docs & Plans** tab lists confined Markdown artifacts (`.pantheon/deepwork`, `.pantheon/reports`, `docs/adr`; `.md`/`.markdown`) rendered with `ui.markdown`, plus live read-only `read-memory-search` over the `pantheon.bridge` RPC.
- **`/pantheon-todo`** — open the interactive session **Tasks** panel (or click the sidebar **Tasks** block) with wrapped text, `f` status filter, and live `todowrite` updates.

---

## Recipe 14: Configuration, Legacy Cache Cleanup & Health Checks (`/pantheon-settings`, `doctor`)

**Scenario:** Inspect active gates/autonomy presets, purge outdated plugin caches, or diagnose host integration issues.

- **`/pantheon-settings`** — opens the interactive 10-tab configuration panel on both TUI and Desktop (`Gates`, `Decision Router`, `Presets`, `Visual (TUI/UI)`, `Autonomy & Budgets`, `J1 Risk Gate`, `Updates & Legacy Cleanup`, `Changelog`, `Doctor`, `About`) — use **Updates & Legacy Cleanup** (two-step explicit confirmation in Desktop) to check npm for newer Pantheon releases and remove stale `~/.cache/opencode/npm/pantheon-opencode*` caches, or **Changelog** to review release highlights. **Decision Router** supports schema v3 `routes`, structural OpenCode Go/Zen/OpenRouter model IDs, and `opencode-go-jev/gemini-decision-2`. **Autonomy & Budgets** persists budget caps in SQLite `~/.local/state/pantheon/decision-budget.sqlite` (never in `decision-router.json`) and lists read-only schedules (next-run shown as stored/derived/runner, never invented; corrupt never reads as empty). **J1 Risk Gate** is status-only: mode/threshold are env-only (`PANTHEON_J1_RISK_SCORE`, `PANTHEON_J1_ENFORCE_THRESHOLD`, default `0.8`), read at startup.
- **Doctor & health:** `/pantheon-settings` → **Doctor** reports drift and legacy artifacts, and → **About** reports the running version and the surfaces the plugin registered. From a Pantheon repository checkout, `npm run doctor` (equivalently `node scripts/doctor.mjs`, with `--target <dir>` to point it elsewhere) runs the same class of checks from a terminal.

---

## Recipe 15: Headless Read-Only HTTP Cockpit (`PANTHEON_COCKPIT=1`)

**Scenario:** Watch a headless VPS run from a browser or a `curl` loop without granting anything write access.

**Command:**
```bash
PANTHEON_COCKPIT=1 PANTHEON_COCKPIT_PORT=4747 opencode
curl -s http://127.0.0.1:4747/ | head -c 400
```

**Why this works:**
- Opt-in only: `PANTHEON_COCKPIT=1` is the single enable switch — unset or any other value leaves the surface off.
- Loopback-only, `GET`/`HEAD`-only, and no CORS headers ever. A non-loopback `PANTHEON_COCKPIT_HOST` (including `0.0.0.0`) is a fatal startup error instead of a silent bind.
- Payloads are redacted by default: agent-authored free text is omitted and only its length is exposed. Add `?full=1` for the verbatim text.
- Set `PANTHEON_COCKPIT_TOKEN` to require the `x-pantheon-cockpit-token` header on every request; reach the port through an SSH tunnel rather than rebinding it.
- For full headless VPS orchestration with Hermes Agent (`~/.hermes/config.yaml`, `SKILL.md`, `systemd` `opencode serve`, and `PANTHEON_NON_INTERACTIVE=1`), see [Hermes Agent Integration](hermes-integration.md).

---

## Recipe 16: Delegate from an External Agent (`opencode run --agent`)

**Scenario:** An autonomous agent outside OpenCode hands Pantheon one bounded fix and reads a machine-readable result.

**Command:**
```bash
PANTHEON_NON_INTERACTIVE=1 opencode run --standalone --format json --auto \
  --agent brontes "Fix the retry loop in src/queue.ts. Done when 'node --test tests/queue.test.ts' passes."
```

**Why this works:**
- `--agent` selects the agent. `@brontes` in the message does not, in a headless run.
- Approval gates fail fast instead of waiting for a person.
- Every JSON line carries `sessionID`, so a follow-up can use `--session`.
- Exit code 0 only means the turn ended: check the diff and run the test. See [External Agents](external-agents.md).

---

## Quick Reference: All Commands

| Surface | Commands |
|---|---|
| **Server Commands** | `/pantheon`, `/pantheon-deepwork`, `/pantheon-teamwork`, `/pantheon-audit`, `/pantheon-focus`, `/pantheon-forge`, `/pantheon-model`, `/pantheon-optimize`, `/pantheon-vision` |
| **TUI Commands** | `/pantheon-cockpit`, `/pantheon-artifacts`, `/pantheon-todo`, `/pantheon-settings` |
