# Deepwork: Disciplined Planning & Canonical Execution

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](../pt-BR/guides/deepwork.md)

Pantheon's **Deepwork** module is the architectural planning and disciplined execution engine for OpenCode. It solves the biggest issue with AI coding agents: *the plan as an ephemeral Markdown document that the model reads, forgets, or prematurely concludes without verifiable proof.*

---

## 1. Non-Negotiable Principles

1. **JSON is Ground Truth, Markdown is a Projection:** The canonical state lives in machine-verifiable, structured JSON (`plan.json`).
2. **Strictly Zero HTML:** No scattered HTML pages or heavy dashboards. All approvals, prompts, and rejections use native OpenCode UI tools (`question`).
3. **Human Decisions First:** Design trade-offs and open questions (`decisions_needed`) are resolved with the developer via interactive choice dialogs before execution.
4. **Dependency DAG, Not a Flat List:** Tasks are connected in a Directed Acyclic Graph (Mermaid DAG), making parallel execution (`parallel_safe`) and blockers explicit.
5. **Fail-First Acceptance Criteria:** Every task defines binary verification checks that currently fail (`fails_now: true`) and must pass upon completion.

---

## 2. Canonical On-Disk Structure

When a Deepwork workflow is initiated via `/pantheon-deepwork` or `@zeus`, Pantheon scaffolds a dedicated plan directory:

```text
.pantheon/deepwork/<slug>/
├── plan.json        # Machine ground truth (strict JSON schema)
├── journal.ndjson   # Append-only audit log of phase and task transitions
└── PLAN.md          # Human-readable Markdown projection with Mermaid DAG
```

### The `plan.json` Format

A task is written like this:

```json
{
  "plan_id": "csv-export",
  "title": "CSV export",
  "intent": "Add asynchronous CSV metrics report export to the dashboard",
  "done_when": [
    "The export test passes",
    "The dashboard has an export button"
  ],
  "tasks": [
    {
      "id": "T01",
      "title": "Backend streaming CSV route",
      "agent": "brontes",
      "covers": ["G1"],
      "depends_on": [],
      "parallel_safe": true,
      "acceptance": [
        { "kind": "test", "check": "node --test tests/metrics-api.test.mjs", "fails_now": true }
      ]
    },
    {
      "id": "T02",
      "title": "Export button with loading state",
      "agent": "aphrodite",
      "covers": ["G2"],
      "depends_on": ["T01"],
      "acceptance": [{ "kind": "test", "check": "npm test", "fails_now": true }]
    }
  ]
}
```

### Every goal needs a task

`covers` lists the `done_when` goals a task delivers: `G1` is the first one. A
goal no task covers is shown in the plan, and **no task starts until each goal
has one**. Set it on `init`, or later with `update_task` and `covers`, or add a
task with `add_tasks`. A plan with a single task needs no `covers`.

### Done needs proof

A task becomes done when the tasks it depends on are done and each acceptance
criterion has evidence. `verify_acceptance` records it, and `PLAN.md` shows the
command, its exit code, when it ran, which agent ran it, and where it comes from:

- **seen by Pantheon:** the plugin watched that exact command end with exit code 0.
- **declared by the agent:** the agent says so, and nobody else saw it.

If Pantheon saw the command fail, the criterion cannot pass, whatever the agent
says. A task without criteria needs a `summary` of what was delivered. Plans from
before 2.13 still open, keep going without `covers`, and show finished tasks
without a record as **no evidence**.

The plan and the messages follow the language chosen in the Pantheon settings.

---

## 3. Interactive Approval Gate with the `question` Tool

Open Questions are never dumped as plain text bullets in chat. Instead, `@zeus` extracts each decision into the native `question` tool:

```text
[Interactive Question]
Which buffering approach should be used for CSV generation?
  • (Recommended) Native Node.js stream pipeline to prevent memory spikes
  • In-memory buffer serialization
```

Only after all required decisions are answered and the plan is approved does `@zeus` dispatch execution to specialist agents.

---

## 4. Visualizing Dependencies (Mermaid DAG)

Every `PLAN.md` automatically renders a Mermaid dependency graph:

```mermaid
graph TD
    T1["T1: Backend Streaming API (@brontes)"] --> T2["T2: Export UI Component (@aphrodite)"]
    T2 --> T3["T3: Quality & Security Audit (@themis)"]

    classDef done fill:#2ea44f,stroke:#2ea44f,color:#ffffff;
    classDef inprogress fill:#0366d6,stroke:#0366d6,color:#ffffff;
    classDef pending fill:#6e7681,stroke:#6e7681,color:#ffffff;
```

---

## 5. Inspecting & Reading Plans (`/pantheon-artifacts`)

Review generated `PLAN.md` files directly inside OpenCode CLI with `/pantheon-artifacts` (`/artifacts`) — featuring full-screen `<scrollbox>` scrolling, `/` live search, `[done/total]` task progress badges, and box-drawn tables/Mermaid diagrams — or in the **Artifacts** tab of the Desktop Cockpit. See [Artifacts & `/pantheon-artifacts`](../ARTIFACTS.md):

![Artifact reader in OpenCode TUI](../assets/tui/artifacts-reader.png)

---

## 6. Reference Implementation

Inspect a live Deepwork plan directory in the repository:
- [`examples/saas-dashboard/.pantheon/deepwork/PLAN_001_metrics-dashboard/`](https://github.com/ils15/pantheon-opencode/tree/main/examples/saas-dashboard/.pantheon/deepwork/PLAN_001_metrics-dashboard)
