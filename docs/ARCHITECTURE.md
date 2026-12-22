# Architecture

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/ARCHITECTURE.md)

**Audience:** developers extending Pantheon and anyone who wants to know how the
pieces fit. Setup is in [Installation](INSTALLATION.md); user-facing 2.x behavior
is in [OpenCode 2.x](opencode.md).

## Agent flow

Pantheon replaces the single-agent coding loop with a conductor and
specialists.

```mermaid
flowchart TD
    User(["👤 User Request"]) --> Zeus["⚡ Zeus (Conductor)"]

    Zeus -->|"Planning"| Athena["🏛️ Athena (Plan)"]
    Zeus -->|"Discovery"| Apollo["🔍 Apollo (Discovery)"]
    Zeus -->|"Git/GitHub PRs"| Iris["🌈 Iris (GitHub)"]

    Athena -.->|"Approved Plan"| Zeus
    Zeus -->|"Implementation"| Specialists

    subgraph Specialists["🛠️ Implementation Specialists"]
        Brontes["✉️ Brontes (Backend)"]
        Aphrodite["🎨 Aphrodite (Frontend)"]
        Demeter["🌾 Demeter (Database)"]
        Ephemeral["🧩 Ephemeral Workers (hotfix, infra-ci, ai-pipeline, observability, memory-adr)"]
    end

    Specialists -->|"Material & Sensitive Changes"| Themis["⚖️ Themis (Review & Audit)"]
    Themis -->|"PASS Verdict"| Zeus
    Zeus -->|"Delivery & Summary"| User
```

Zeus orchestrates but never implements. He routes bounded work to one
specialist and adds planning, discovery, parallel work, and review when scope
and risk call for them. `/pantheon-deepwork` is the checkpointed workflow for
heavy multi-phase work. The canonical agent files live in `src/agents/*.md`;
[Agents & Skills](agents/README.md) indexes them.

The quality gates are qualitative, not file/line thresholds: self-contained work
stays inline; one bounded specialist task goes to one agent; independent fronts
may use separate root dispatches. Themis reviews material and sensitive changes
— auth, security, data/schema, and anything that changes behavior broadly. See
[Permissions, Gates & Delegation](PERMISSIONS-QUALITY-DELEGATION.md).

## Delegation mechanics

Pantheon delegates through the host's native child-session engine. The callable
tool is `subagent` in the reported root runtime; host/API documentation calls
the same mechanism `task()`. Tool availability, background options, and
completion observability are properties of the active runtime, not of Pantheon.
The former `pantheon_delegate` tool and its delegation engine were removed.

Every root dispatch carries a concise handoff brief: objective/result, bounded
scope and acceptance criteria, only the relevant inputs, constraints and safety
gates, expected deliverable and return format, and verification. Do not copy the
full conversation or unrelated history.

Return contracts are role-specific:

| Caller | Return format |
|---|---|
| Implementation agent | `## subtask_summary` with files, summary, tests, blockers |
| Investigation (`apollo`) | Structured findings: bullets, paths with line numbers, snippets ≤3 lines |
| Planner (`athena`) | The complete Markdown plan, never a summary or a pointer |
| Council specialist | `## specialist_response` |

Delegated work gets at most one retry after an initial transient failure. When
no completion/status tool is exposed, prefer synchronous dispatch or wait for a
host notification; do not assume polling, cancellation, job tracking, or
board-based recovery.

On OpenCode 2.x, the plugin additionally enforces a caller/target matrix for
Pantheon-managed `subagent` requests when the host exposes
`ctx.permission.hook`. It matches the permission source's session, message, and
tool-call ids to a short-lived record from `tool.execute.before`, then requires
the host session to have no `parentID`. Missing, stale, replayed, or mismatched
origins fail closed. If the hook is unavailable, host permissions remain in
control. The matrix itself is documented in
[Permissions, Gates & Delegation](PERMISSIONS-QUALITY-DELEGATION.md).

## What the plugin registers

There is a single generation: 2.0 removed the V1 plugin line, and the surface
below is the only one.

The plugin is registered under the plural `plugins` key (via
`opencode plugin add pantheon-opencode` or `<installed>/src/plugin`).
`src/plugin/index.js` is the bundled entrypoint built from `src/plugin.ts`; the
tool-hook registration in `src/plugin.ts` is fed by the native tool definitions
in `src/pantheon/tools.ts` and sibling TypeScript modules:

- **Core editing, cost, model & routing:** `hashline_edit`, `pantheon_cost`,
  `pantheon_model`, `pantheon_local_decision` (Zeus-only advisory selector),
  and `shell`.
- **FTS5 memory, checkpoints & goals (`native-memory-tools.ts`, shared across
  linked git worktrees):** `memory_store`, `memory_recall`, `memory_search`,
  `memory_forget`, `memory_stats`, `context_save`, `context_get`,
  `goal_create`, `goal_get`, `goal_update`, and `goal_done`.
- **Structural codemap, Step-Ledger & orchestration:** `code_index`,
  `code_query`, `code_neighbors` (with automatic orphan pruning),
  `pantheon_step_ledger`, `pantheon_deepwork`, `pantheon_agent_forge`, and
  `pantheon_skill_search`.
- **Host-dependent tools:**
  - `vision_describe` — added when `ctx.model.list` is exposed (`src/pantheon/native-vision.ts`).
  - `pantheon_bounded_read` — added when `tool.execute.before` and host
    permission/session APIs are exposed (`src/pantheon/bounded-read.ts`; root
    Zeus sessions only).
  - Native `todowrite`/`todoread` are preserved from the host whenever already
    registered so OpenCode's native Todo panel stays authoritative.

The plugin also wires five event subscriptions (`session.created`,
`session.idle`, `session.deleted`, `session.error`, `session.compacted`),
session hooks (`prompt`, `context`, `compaction`), a read-only-enforcing
`execute.before` hook (the same handler denies the orchestrator
`read`/`glob`/`grep` of source, tests and scripts), an `execute.after` chain
(`task-result-guard` → `context-sandbox` → `read-enhancer` → formatter +
delegation audit), and a `permission.evaluate` hook when the host exposes it.
The entry constructs the idle todo enforcer itself when the host's `session`
domain exposes what it needs; where it does not, the gap is reported as
`idle-todo-enforcer`.

```mermaid
sequenceDiagram
    autonumber
    participant Host as OpenCode 2.x Host
    participant Plugin as Pantheon Plugin
    participant Guard as Execute Guards
    participant Agent as Specialist Agent

    Host->>Plugin: tool.execute.before
    Plugin->>Guard: Read-only guard (blocks Zeus from direct source/test reads)
    Guard-->>Host: Allow / Deny
    Host->>Agent: Execute tool or subagent
    Agent-->>Host: Return raw tool output
    Host->>Plugin: tool.execute.after
    Plugin->>Guard: task-result-guard → context-sandbox → read-enhancer
    Guard-->>Host: Sanitized, bounded and enriched result
```

## Config model

Pantheon ships no installer and performs no runtime generation step: the package
is loaded as an OpenCode plugin, and the host reads its own configuration. What
the plugin contributes to configuration is **cleanup, not authoring**.

- The host owns `opencode.json` / `opencode.jsonc` and its own merge order; see
  [Compatibility](COMPATIBILITY.md#config-registration-and-the-hosts-config-merge).
- The one-time legacy migration inspects the config directories and removes
  Pantheon-owned leftovers it can identify: a singular `plugin` entry, stale
  Python MCP entries, copied TUI directories, and copied agent/command/skill
  files from the retired copy-based install. It never authors agents, skills, or
  MCP entries.
- Third-party plugin and MCP entries are preserved and never converted.

The package exposes the plugin as the importable export
`pantheon-opencode/plugin`; the `pantheon-opencode/local-decision-router`
subpath is the decision-router TypeScript source. There is no bridge export and
no second contract: the plugin works standalone with graceful degradation.

## Memory and context stores

Pantheon has three separate stores, documented once in [Memory](MEMORY.md):

- `pantheon-memory` — durable SQLite entries with FTS5/BM25 keyword search.
- `pantheon-persistence` — session checkpoints and manual session goals.
- `.pantheon/memory-bank/` — human-reviewed project files, read on demand.

They are not synchronized. MCP tool availability depends on the active agent's
grants; namespaces are organizational filters, not access-control boundaries.

## MCP entrypoints

Five local Python stdio servers ship with the package. Each entrypoint is a real
script, not a shared `server.py`:

| Server | Entrypoint |
|---|---|
| `pantheon-resources` | `scripts/mcp_resources.py` |
| `pantheon-code-mode` | `scripts/code_mode.py` |
| `pantheon-memory` | `scripts/memory_mcp.py` |
| `pantheon-persistence` | `scripts/mcp_persistence.py` |
| `pantheon-vision` | `src/mcp/pantheon_vision.py` |

The entrypoints were renamed away from the shared `*_server.py` token; the
stale → current basename map is `MCP_ENTRYPOINT_RENAMES` in
`scripts/install/config-migration.mjs:521`. Pantheon does **not** register these
servers: no plugin code writes `mcp` configuration and the old `install-mcp.mjs`
helper is gone, so registration is manual. Setup, allowlists, and the manual
path are in [MCP](MCP.md).

## Design principles

- **One home per fact.** The support matrix, config mechanics, release
  process, and benchmark evidence each live in exactly one page.
- **Configuration plus a thin runtime.** Agent behavior lives in Markdown
  (`src/agents/*.md`, `src/instructions/*.instructions.md`,
  `src/skills/*/SKILL.md`); the installed plugin supplies orchestration, tools,
  and guards.
- **Fail closed on identity and permissions; fail open on presentation.** A
  malformed permission origin denies the delegation. A malformed compaction
  payload leaves the message array untouched.
