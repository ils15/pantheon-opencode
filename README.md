![Pantheon — Multi-Agent Orchestration for OpenCode](docs/assets/brand/pantheon-banner.png)

# Pantheon

> **Multi-agent coding made simple.**

**A multi-agent orchestration plugin for OpenCode** that carries a request from plan to reviewed, tested code with 8 specialized agents, enforced TDD, and explicit human approval gates — without giving up control of your repository.

[Português (Brasil)](README.pt-BR.md) · [Docs Portal](https://ils15.github.io/pantheon-opencode/) · [Glossary](docs/reference/glossary.md) · [Repository](https://github.com/ils15/pantheon-opencode) · [MIT License](LICENSE)

[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A526.3.0-339933)](package.json)
[![OpenCode](https://img.shields.io/badge/opencode-2.x-black)](https://opencode.ai/)
[![Docs](https://img.shields.io/badge/docs-portal-indigo)](https://ils15.github.io/pantheon-opencode/)

---

## 1. What is Pantheon?

Pantheon is a native plugin for **OpenCode 2.x** (Terminal TUI and OpenCode Desktop). Instead of asking one overloaded prompt to plan, code, test, and review everything at once, Pantheon coordinates a team of specialized roles with isolated responsibilities, built-in safety checks, and live visual dashboards.

## 2. What problem does it solve?

When a single AI agent plans, edits, runs tests, and declares victory in the same context window, you get skipped tests, silent regressions, and hard-to-audit changes. Pantheon separates **planning**, **implementation**, and **independent review** so nothing is marked done without passing real checks and your approval.

## 3. Why use it? (Single Agent vs. Orchestrated Team)

| Dimension | Single Agent | Pantheon Orchestrated Team |
|---|---|---|
| **Context & Focus** | One prompt holds architecture, code, and test logs until it overflows. | Each specialist works with a bounded brief; explorers read without editing. |
| **Quality & Testing** | Often skips tests or edits assertions to make them pass. | Builder writes failing tests first (TDD); Reviewer audits read-only before completion. |
| **Control & Safety** | Unstructured edits and hidden assumptions. | Interactive approval gates (`question` tool), Risk Filter (J1), and saved Git snapshots. |
| **Visibility** | Linear chat scrollback only. | Live Terminal TUI (`Cockpit`, `Tasks`, `Docs & Plans`) and 6-tab OpenCode Desktop Cockpit. |
| **Small Edits** | Fast for 1-file tweaks. | Small, clear edits bypass planning ceremony automatically and verify in seconds. |

## 4. How does it work?

```mermaid
flowchart LR
    You(["👤 You"]) -->|"Request"| Coord["⚡ Coordinator (Zeus)"]
    Coord -->|"Clear & bounded"| Build["🛠️ Builder (Brontes)"]
    Coord -->|"Complex task"| Plan["🏛️ Planner (Athena)"]
    Plan -->|"Read-only research"| Explore["🔍 Explorer (Apollo)"]
    Plan -.->|"Approval gate"| You
    Coord -->|"Parallel slices"| Build
    Build -->|"Independent audit"| Review["⚖️ Reviewer (Themis)"]
    Review -->|"Verified result"| You
```

### The 8 Canonical Roles

| Role (Agent) | Responsibility |
|---|---|
| **Coordinator (`@zeus`)** | Routes work by risk and scope, presents approval gates, and reports verified outcomes. |
| **Planner (`@athena`)** | Designs phased plans, dependency graphs, and fail-first acceptance criteria. |
| **Explorer (`@apollo`)** | Read-only codebase scout that maps files and flows without touching your tree. |
| **Builder (`@brontes`)** | Implements backend, APIs, and infrastructure changes using TDD (`RED → GREEN → REFACTOR`). |
| **UI/UX (`@aphrodite`)** | Builds accessible frontend components, layouts, and visual styles. |
| **Data (`@demeter`)** | Handles database schemas, migrations, queries, and data pipelines. |
| **Custodian (`@iris`)** | Manages GitHub workflows, releases, and persistent project memory. |
| **Reviewer (`@themis`)** | Independent read-only auditor that verifies tests, lint, and security before sign-off. |

> Need temporary parallel help? Pantheon also spawns single-task subagents (`Runs & Subagents`) in isolated Git worktrees (sharing `.pantheon/memory` by default; set `PANTHEON_ISOLATE_WORKTREE_MEMORY=1` to isolate). Every dispatch uses a concise, role-specific handoff brief routed by qualitative complexity and risk rather than fixed file or line thresholds.

[Per-agent models](docs/ROUTE-VALIDATION.md) — use the `catalog` action of `pantheon_model` to inspect OpenCode's local, gateway and hosted models. Projects can select new IDs without a Pantheon update.

### Visual Surfaces (Terminal TUI & OpenCode Desktop)

- **Terminal TUI:** live sidebar (`Context`, `Tasks`, `Subagents (Dispatch)`), **Mission Control Cockpit** (`/pantheon-cockpit` · *Overview*, *Team* with Tree & Execution Waves, *Safety & Steps* with bounded `j-telemetry.jsonl` metrics, `NO_COLOR`/ASCII & `#605` alert clearing), full-screen **Docs & Plans** (`/pantheon-artifacts`), interactive **Tasks** (`/pantheon-todo`), and 10-tab `/pantheon-settings` (the **native toolset**, listed under **About**).
- **OpenCode Desktop (aligned to `@opencode/plugin` `2.6.7`, contract `1.22`):** **Pantheon** titlebar button, live status pill, 10-tab **Settings** page (14 `[[settings_search]]` entries, two-step confirmation for **Updates & Legacy Cleanup**), and 6-tab **Pantheon Cockpit** (*Team & Flow* with **Execution Waves**, *Team Board*, *Runs & Subagents* with **List | Tree | Cards | Timeline**, *Safety & Steps* with `j-telemetry.jsonl`, *Docs & Plans* with `read-memory-search`, *Settings & Costs* with honest Costs & Budget Summary). Uses `capabilities = ["network", "server-rpc"]` (never `server-write`).

![Pantheon Desktop Cockpit — Team & Flow](docs/assets/gui/cockpit-team.png)

![Pantheon Desktop Cockpit — Runs & Subagents](docs/assets/gui/cockpit-runs.png)

| Terminal TUI | Desktop Docs & Plans Reader |
|---|---|
| ![Pantheon TUI Cockpit Overview](docs/assets/tui/cockpit-overview.png) | ![Desktop Artifact Reader](docs/assets/gui/artifact-reader.png) |

![Pantheon TUI Docs & Plans Reader](docs/assets/tui/artifacts-reader.png)

## 5. How to start (3 steps)

Requirements: [OpenCode](https://opencode.ai/docs/) **2.x** and Node.js **≥ 26.3.0** ([compatibility](docs/COMPATIBILITY.md)).

1. **Install as a native OpenCode plugin** (zero copied files, works in any directory):
   ```bash
   opencode plugin add pantheon-opencode
   ```
2. **Start OpenCode and check health** (updates run via `opencode plugin update pantheon-opencode` or `/pantheon-settings` → **Updates**):
   ```bash
   opencode
   ```
3. **Dispatch your first task** in chat:
   ```text
   @zeus Add CSV export to the reports endpoint with unit tests
   /pantheon-deepwork "Implement OAuth2 PKCE authentication flow"
   ```

> **New to Pantheon terms?** Read the [Plain-Language Glossary](docs/reference/glossary.md) — it maps every UI term (`Deepwork`, `Team Board`, `Task Steps`, `Safety & Steps`, `Docs & Plans`, `Risk Filter (J1)`) to plain English.

---

## Structure

```text
src/agents/       8 canonical agent definitions (roster.json + build-roster)
src/pantheon/     native TypeScript tools, Custom Specialists, Task Steps, FTS5 memory, codemap
src/skills/       26 skills loaded on demand
src/mcp/          native Node.js MCP bridge (pantheon-mcp-server.mjs)
src/plugins/      OpenCode plugin + high-density TUI sidebar & Desktop Cockpit
scripts/          build, doctor, test-slice, release tooling
docs/             bilingual documentation portal (EN & pt-BR)
examples/         runnable reference projects
tests/            Node and TypeScript test suites
```

## Documentation

| Start here | Go deeper |
|---|---|
| [Docs portal](https://ils15.github.io/pantheon-opencode/) | [Architecture](docs/ARCHITECTURE.md) |
| [Plain-Language Glossary](docs/reference/glossary.md) | [Overview and routing ladders](docs/OVERVIEW.md) |
| [Quick Start](docs/QUICKSTART.md) | [Execution modes](docs/guides/execution-modes.md) |
| [Installation](docs/INSTALLATION.md) | [Agent Capability Matrix](docs/AGENT-CAPABILITY-MATRIX.md) |
| [First project end-to-end](docs/guides/first-project.md) | [Permissions, gates & delegation](docs/PERMISSIONS-QUALITY-DELEGATION.md) |
| [Settings & TUI window](docs/SETTINGS.md) | [Docs & Plans (`/pantheon-artifacts`)](docs/ARTIFACTS.md) |
| [Practical Cookbook](docs/guides/cookbook.md) | [Release highlights](docs/releases/highlights.md) |
| [Use from an external agent](docs/guides/external-agents.md) | [Hermes Agent integration](docs/guides/hermes-integration.md) |
| [CHANGELOG](CHANGELOG.md) | [Contributing](CONTRIBUTING.md) |

Runnable examples: [SaaS performance dashboard](examples/saas-dashboard/) and [repo health CLI](examples/cli-tool/).

## License

MIT — see [LICENSE](LICENSE). Cite via Zenodo concept DOI [10.5281/zenodo.22650136](https://doi.org/10.5281/zenodo.22650136) ([CITATION.cff](CITATION.cff)).
