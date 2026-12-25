# Overview: how Pantheon routes work

> Originally published in the root README. Setup lives in [Installation](INSTALLATION.md);
> internals in [Architecture](ARCHITECTURE.md).

Pantheon is a companion for [OpenCode](https://opencode.ai/) that helps you move
from an idea to a reviewed, verified change. Eight canonical agents (plus
`spawn_ephemeral` slice archetypes) share one streamlined workflow: plan,
implement, check, review, and record what mattered.
You stay in charge of every decision and every merge.

```mermaid
flowchart LR
    U["You"] --> Z["Zeus<br/>orchestrator"]
    Z -->|"delegates"| S["7 specialists + ephemeral<br/>brontes · aphrodite · demeter · themis …"]
    Z -->|"ambiguous route"| J["Jev decision router<br/>typed · budgeted · reversible"]
    J -->|"orders · ranks · verifies"| S
    S -->|"last resort"| M["Native MCP<br/>memory · persistence · vision<br/>code-mode · resources"]
    Z --> G["J1 risk gate<br/>off / shadow / warn / enforce"]
    G -->|"high risk"| H["Human approval"]
```

**The escalation ladder every agent follows**: session context first → free local
selector → one typed Jev decision when genuinely ambiguous → native MCP call only as
the last resort for state the session cannot reconstruct.

```mermaid
flowchart LR
    R["rough request"] --> T0{"clear &<br/>bounded?"}
    T0 -->|yes| X["execute directly"]
    T0 -->|"vague /<br/>multi-concern"| T1["Tier 1 — internal<br/>minimal adjust ≤15 lines<br/>(silent, no approval)"]
    T1 --> T2q{">> given?"}
    T2q -->|yes| T2["Tier 2 — full contract<br/>6 sections, confirm-or-adjust"]
    T2q -->|no| X
```

**Skill discovery runs a trust cascade** — canonical first, popularity never
compensates for provenance:

```mermaid
flowchart LR
    L["installed pool<br/>(always first)"] -->|"gap"| C1["anthropics/skills<br/>canonical"]
    C1 -->|"no fit"| C2["skills.sh<br/>install-count signal"]
    C2 -->|"no fit"| C3["GitHub raw<br/>widest, weakest"]
    C3 --> J["Jev orders<br/>the candidates"]
    J --> P["YOU review<br/>and run the install"]
```

---

## Why use it

- **Small edits stay small:** a clear, low-risk change skips the planning ceremony. The route depends on complexity and risk, not on a file or line count.
- **Targeted tests:** during development only the tests related to the change run. The full suite is for CI and releases.
- **Proof of each step:** the ledger keeps the SHA-256 of the changed files and the exit code of the checks, so "done" can be verified.
- **Worker limits that hold:** at most 4 subagents at a time per conversation, no subagent opens another, and two of them never own the same file. See [environment variables](reference/env-vars.md).
- **A watchdog for stuck work:** a worker that goes silent, or that the provider refuses, raises an alert in the dashboard.
- **Prompt cache in mind:** the fixed part of each prompt comes first, so the provider can reuse it.
- **Self-repair first:** a specialist fixes its own lint and test failures before involving Zeus.
- **Council (`/pantheon`):** two or three specialists answer the same question in parallel. Zeus decides by domain authority and evidence, and records who disagreed.
- **You stay in charge:** Pantheon supports your judgment; it never silently alters permissions or runs unapproved destructive actions.
- **Non-destructive upgrades:** Updating Pantheon (`opencode plugin update pantheon-opencode`) swaps the loaded package version; nothing is copied into your config, so user models, presets, permissions, and custom configs are untouched.

---

## Next

- [Execution modes](guides/execution-modes.md) — small edits, council and Deepwork in detail
- [Settings & TUI](SETTINGS.md) — screens, keys, gates, presets, updates
- [Agent Capability Matrix](AGENT-CAPABILITY-MATRIX.md) — what each of the 8 canonical agents can and cannot do
