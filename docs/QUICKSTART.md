# Quick Start

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/QUICKSTART.md)

This guide takes you from zero to your first working result with **Pantheon** in less than ten minutes.

---

## Before You Start (Prerequisites)

Ensure your environment satisfies the following requirements:

1. **OpenCode:** Version 2.x installed (native OpenCode 2.x host support).
2. **Node.js:** Version `>=26.3.0` (required for Pantheon's tooling and TUI).
3. **Python (Optional / Legacy):** Version `3.11+` only if you opt into legacy Python MCP servers (all core Pantheon tools run natively in TypeScript/Node).

---

## 1. Installation

### Native OpenCode Plugin Install (Only Supported Flow in v2.2.2+)

One command registers the 8 canonical agents, 26 skills, 8 server commands (plus 4 TUI commands), the native TypeScript toolset, and TUI/Desktop surfaces in-process with zero copied files on disk (and automatically cleans legacy Python MCPs and old TUI/CLI copies):

```bash
opencode plugin add pantheon-opencode
```

Why this is the cleanest approach:
- Works in **any directory** immediately (existing repos, git worktrees, or new folders) with no `init` step or `npx` cache clutter.
- Updates cleanly via `opencode plugin update pantheon-opencode` (or `/pantheon-settings` → **Updates**) without leaving stale copied `.opencode/agents/` or `plugins/pantheon-tui/` files behind.

---

## 2. Validate Health & Clean Stale Caches

Inside OpenCode, run `/pantheon-settings` to inspect **Doctor** health checks and **Updates → Legacy & Drift Cleanup** (which scans/removes stale caches, legacy Python MCPs, and obsolete `.pantheon/` stores on demand).

From a repo checkout during local development, you can also run `npm run doctor`.

---

## 3. Launch OpenCode

Start OpenCode in your terminal or launch the desktop application:

```bash
opencode
```

> **Background Subagents:** OpenCode v2.6.0 local sessions can create and message other sessions directly without enabling a flag. Pantheon's step runner (`src/pantheon/step-runner.ts`) uses the native `ctx.session.*` APIs.

### What you will see:
- **Rich Sidebar & Cockpit (TUI):** Displays the active Pantheon version, model preset, Git state, **Context** with native-tool counters (`mem`, `ctx`, `code`, `edit`, `shell`), **Tasks** (clickable or `/pantheon-todo`), **Subagents (Dispatch)** with live activity verbs and `?`/`!` badges, plus **Mission Control Cockpit** (`/pantheon-cockpit` · *Overview*, *Team*, *Safety & Steps*) and full-screen **Docs & Plans** (`/pantheon-artifacts`).
- **Desktop Cockpit (OpenCode Desktop v2.6+):** a reduced, read-only **Psychoscript** plugin (`src/plugins/tui/gui/plugin.toml`) adds a **Pantheon** `TitlebarItem`, `ComposerPill`, `Settings` page, and 6-tab **Pantheon Cockpit** (*Team & Flow*, *Team Board*, *Runs & Subagents*, *Safety & Steps*, *Docs & Plans*, *Settings & Costs*) fed by the loopback `PANTHEON_COCKPIT=1` envelope plus Markdown artifacts under `.pantheon/deepwork`, `.pantheon/reports`, and `docs/adr`. It declares only the `network` capability (Desktop asks to enable the plugin and lists it), sufficient for the read-only path. The `pantheon.bridge` server RPC is registered server-side (feature-detect; no-op on old hosts), but GUI writes remain disabled by default: they need explicit `cockpitRpc: true`, host `server-write` capability approval (intentionally undeclared pending real Desktop v2.6.0 validation; the only RPC gate, no Pantheon-level auth) and a successful probe. Window prefs use the host `Store`; server `saveSettings` persists a separate allowlisted copy in `pantheon.gui.settings`. Live runs/cost, Memory/Playbooks cards, J1/UI settings controls and the legacy Electron/SolidJS GUI are not carried over. Manual validation on Desktop v2.6.0 is still pending.
- **Interactive Update & What's New Dialogs:** Upgrading opens a dismissable **What's New** dialog automatically, and clickable `↑ vX.Y.Z` badges jump straight to `/pantheon-settings` → **Updates**.

![Pantheon Cockpit Overview in OpenCode TUI](assets/tui/cockpit-overview.png)

![Pre-v2.6 legacy Desktop Cockpit screenshot — pending Desktop v2.6.0 Psychoscript validation](assets/gui/cockpit-team.png)

### Plain-Language Glossary

| Term | Meaning |
|---|---|
| **Deepwork** | Saved multi-phase project mode that resumes across sessions. |
| **Team Board** | Shared agent coordination feed where you can read and reply. |
| **Task Steps** | Verified checklist of completed steps and test runs. |
| **Safety & Steps** | Action queue: pending approvals, blockers, and step progress. |
| **Docs & Plans** | `Plan`, `Report`, and `Decision (ADR)` Markdown viewer. |
| **Runs & Subagents** | Active and completed temporary single-task subagents. |
| **Worktree** | Isolated copy of the repo so parallel agents do not collide. |
| **Risk Filter (J1)** | Safety gate that logs, warns, or blocks risky actions before approval. |
- **Native Multimodal Vision (Pantheon Vision):** Paste a screenshot (`Ctrl+V` / `Cmd+V`) or call `vision_describe` when exposed by the host model catalog.

---

## 4. Dispatching Tasks in Chat

Pantheon gives you multiple distinct interaction patterns depending on the scope of your work:

### A. General Feature Development via `@zeus`
For new features, enhancements, and structured workflows:
```text
@zeus Implement an authentication middleware with JWT verification, rate limiting, and unit tests.
```
**How Coordinator (`Zeus`) routes work:**
- **Fast-Track Bypass:** Clear, bounded edits bypass planning and go straight to `Builder (Brontes)` or `UI/UX (Aphrodite)`.
- **Architectural Planning:** Complex multi-part tasks are routed to `Planner (Athena)` for phased blueprinting.
- **Interactive Question Gate:** Any open design decisions (`decisions_needed`) trigger OpenCode's native interactive `question` tool with marked `(Recommended)` defaults.
- **TDD Implementation:** After approval, `Coordinator (Zeus)` dispatches `Builder (Brontes)` in TDD mode (RED -> GREEN -> REFACTOR) and `Reviewer (Themis)` for read-only compliance audit.

### B. Heavy Multi-Phase Projects via `/pantheon-deepwork`
For 10+ turns, multi-session tasks, or complex refactorings requiring persistent checkpoints:
```text
/pantheon-deepwork Migrate the data access layer from Prisma to Kysely with zero-downtime migration scripts.
```
- Persists progress to `.pantheon/deepwork/<task-slug>/` (with `plan.json`, `PLAN.md`, append-only checkpoints).
- Spawns parallel specialists in dedicated Git worktrees (`<project-parent>/.pantheon-worktrees/<repo>/<task>`).
- Enforces `@themis` audit gates at each phase boundary before merging.

### C. Architectural Council Arbitration via `/pantheon`
For high-impact architectural trade-offs, technology evaluations, or security arbitrations:
```text
/pantheon Should we use Server-Sent Events (SSE) or WebSockets for the live notifications feed?
```
- Dispatches 2-3 specialists (e.g. `@athena`, `@brontes`, `@themis`) in parallel in a single turn.
- Resolves divergences using domain authority precedence (Themis for Security, Demeter for DB, Brontes for API, Athena for Modularity).
- Returns a single, assertive synthesis with clear recommendations.

### D. Direct Specialist Invocations with `@`
- **`Builder (Brontes)` (`@brontes` — Backend, Infra & Fast Execution):** Direct backend/infra fixes and implementation in TDD (or temporary single-task subagents for isolated micro-edits):
  ```text
  @brontes Fix the import path error in src/server.ts and update the port binding.
  ```
- **`Explorer (Apollo)` (`@apollo` — Read-Only Codebase Scout):** For deep codebase exploration, tracing references, and finding code locations without edit risk:
  ```text
  @apollo Find where incoming WebSocket connections are authenticated and summarize the flow with line numbers.
  ```
- **`UI/UX (Aphrodite)` (`@aphrodite` — Frontend Specialist):** UI components, Tailwind CSS styling, and WCAG accessibility.
- **`Reviewer (Themis)` (`@themis` — Independent Auditor):** Manual quality, security, and test verification gate.

---

## 5. Execution Architecture (The Pantheon Lifecycle)

The following diagram illustrates how `Coordinator (Zeus)`, `Planner (Athena)`, implementation specialists, and `Reviewer (Themis)` collaborate during a planned task:

```mermaid
flowchart TD
    User(["👤 Developer"]) -->|"Task Request"| Zeus["⚡ Coordinator (Zeus)"]

    Zeus -->|Clear & bounded task| FastLane["⚡ Fast-Track (Direct to Builder/UI)"]

    Zeus -->|Complex feature| Athena["🏛️ @athena (Architect)"]
    Athena -->|"Read-only discovery"| Apollo["🔍 @apollo (Scout)"]
    Athena -.->|"Plan with Open Decisions"| Zeus

    Zeus -->|"Native interactive question tool"| User
    User -.->|"Selected Choice with (Recommended)"| Zeus

    Zeus -->|"TDD Implementation"| Specialists["🛠️ Specialists (@brontes, @aphrodite, @demeter)"]
    Specialists -->|"Submit for independent audit"| Themis["⚖️ @themis (Auditor)"]
    Themis -->|"PASS / Complete validation"| Zeus
    Zeus -->|"Final delivery with token & cost telemetry"| User
```

1. **Intelligent Routing:** `@zeus` evaluates scope and complexity. Bounded changes go straight to a specialist; complex tasks receive architectural planning.
2. **Planning with `@athena`:** The plan is scaffolded in structured Deepwork format (`.pantheon/deepwork/<slug>/plan.json` and `PLAN.md`).
3. **Interactive Decision Gate:** Design trade-offs (`decisions_needed`) are **never** dumped as static text bullets in chat. `@zeus` invokes OpenCode's native `question` tool with structured choices and marked `(Recommended)` defaults.
4. **TDD Implementation:** Specialists write tests first (RED) and implement code until tests pass (GREEN).
5. **Rigorous Audit with `@themis`:** No code is completed without independent, read-only compliance verification (linters, regression tests, and security checks).
6. **Real-Time Telemetry:** The TUI sidebar and status commands track subagent activity, active model presets, and token usage in real time.

---

## Next Steps

Now that your first dispatch is complete, explore advanced guides:

- **[Agent Capability Matrix](AGENT-CAPABILITY-MATRIX.md):** Detailed guide to what each agent can and cannot do, permissions, and tool grants.
- **[First Project Guide (End-to-End)](guides/first-project.md):** Complete practical tutorial building a production full-stack application.
- **[Deepwork Blueprint](guides/deepwork.md):** Understand canonical JSON plans, append-only logs, and Mermaid DAG visualization.
- **[Pantheon Vision](guides/vision.md):** Inspect screenshots and debug visual interfaces without prompt clutter.
- **[Cookbook](guides/cookbook.md):** Practical everyday recipes ready to copy and paste for common coding workflows.
- **[Installation Guide](INSTALLATION.md):** Requirements, install and project scope, configuration surfaces, upgrade and rollback, verification, and removal.
