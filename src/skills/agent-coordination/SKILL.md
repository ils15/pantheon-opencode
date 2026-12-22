---
name: agent-coordination
description: "Multi-agent orchestration with model routing, category delegation, and sprint management. Use for coordinating Pantheon agents."
---

# Agent Coordination

Master guide to orchestrating the multi-agent system. Includes category routing, model selection, and sprint management for rapid, TDD-driven feature development.

---

## Agent Hierarchy

See `AGENTS.md` for the full agent table.

---

## Category Routing

Route tasks to optimized agents based on category instead of specifying agents manually:

| Category | Agent | Use For |
|----------|-------|---------|
| **Deep** | Athena | Complex planning, architecture |
| **Quick** | Apollo, Brontes (`spawn_ephemeral` `hotfix`) | Fast fixes, codebase search |
| **Ultrabrain** | Zeus | Multi-agent orchestration, model routing |

---

## Sprint Workflow

```
1. User describes feature
2. @athena returns the complete PLAN to Zeus (no approval prompt from the child session)
3. Zeus displays the full PLAN in the main conversation, then asks the user to approve it (GATE 1)
4. Zeus dispatches agents to phases (parallel when possible)
5. Each agent: TDD cycle → writes IMPL artifact
6. @themis reviews all phases (GATE 2)
7. User reviews Themis findings
8. If approved → user commits (GATE 3)
9. @iris updates memory bank (when requested)
```

---

## Parallel Execution Declaration

```
PARALLEL EXECUTION — Phase 2
Running simultaneously:
- @brontes  → backend tests   → .tmp/IMPL-phase2-brontes.md
- @aphrodite → frontend       → .tmp/IMPL-phase2-aphrodite.md
- @demeter  → migrations      → .tmp/IMPL-phase2-demeter.md
Themis reviews all three after completion.
```

---

## Artifact Protocol

All phase outputs go to `.pantheon/memory-bank/.tmp/`. See `skill: artifact-management` for the complete protocol (who generates what, templates, lifecycle).

---

## Safety Gates

For every requested plan, Gate 1 is not satisfied by a child-agent approval
question or a link to a hidden artifact: the complete plan must be visible in
the main conversation before Zeus asks for approval. If the user requests
changes, Zeus presents the complete revised plan and repeats Gate 1.

| Gate | When | Why |
|------|------|-----|
| **GATE 1** | After PLAN | User confirms scope |
| **GATE 2** | After Themis review | User sees changes |
| **GATE 3** | Before git commit | User controls history |

---

## Model Selection

Model routing is handled by the `src/routing.yml` presets, which the Pantheon plugin applies to each agent's model when a preset is activated. Zeus selects a preset, not an individual model; per-agent model selection lives in that file.

- **Deep tasks** → High-quality models (Claude, GPT-4)
- **Quick tasks** → Fast/cheap models (Haiku, 4o-mini)
- **Visual tasks** → Multimodal models (GPT-4V, Claude Vision)
- **Cost optimization** → Route to cheapest model that meets quality bar

---

## Anti-Patterns

- Zeus doing implementation work (orchestrates, doesn't code)
- Skipping TDD cycle (RED → GREEN → REFACTOR)
- Auto-committing without user approval
- Parallel phases with dependencies (order matters)
- Ignoring Themis CRITICAL findings

---

## v2.3 Swarm Board, Peer Handoffs & Ephemeral Workers

- **`pantheon_board` (`post`, `read`, `status`, `channel`)**: Persistent `#seq`-indexed NDJSON board (`.pantheon/board/messages.ndjson`) grouped by `goal` -> `threadId` -> `workstream`.
- **Peer Verifier Handoffs**: Cite the prior slot via `replyToSeq` (`#seq`) and `@mention` only the next peer (e.g. `@themis`); reserve `@zeus` for `[done]` or `[blocker]`.
- **Watchdog Integration**: Check `pantheon_board(action="status")` / `read(tag="alert")` when `swarm:stall:detected` (`[alert]` from `watchdog`) fires.
- **Ephemeral Operation Workers**: Dispatch short-lived isolated slice workers via `pantheon_step_ledger(action="spawn_ephemeral")` (claims `#seq`, uses disposable `.pantheon-worktrees/`, auto-cleans without touching `.opencode/agents/`).
