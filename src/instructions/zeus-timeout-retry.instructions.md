---
description: "Timeout enforcement, retry policies, subtask dispatch, and timeout tracking for Zeus"
name: "Zeus Timeout & Retry"
agents: [zeus]
fallback: shared
---

# TIMEOUT & RETRY ENFORCEMENT

When a delegated agent does not respond in time, enforce the timeout policy from `routing.yml`. Use the root `subagent` dispatch (`task()` is host/API terminology); do not assume `task_status`, `cancel_task`, or board tracking exists, and while a delegation is outstanding do not advance dependent work — continue only on non-overlapping independent work.

## Timeout Behavior by Agent Role

| Agent Role | Timeout | Retry Policy | Partial Results OK? | Reasoning Effort |
|------------|---------|--------------|---------------------|------------------|
| Explorer (@apollo) | 60s | 1 retry | Yes | low |
| Implementer (@brontes, @aphrodite, @demeter) | 180s | 1 retry | No | medium |
| Reviewer (@themis) | 120s | 1 retry | No | high |
| Ops & Memory (@iris) | 60s | 1 retry | No | low |

Only agents marked Yes may return partial results; keep only an in-context list of active delegations and tried agents, and never poll, cancel, or claim persistent tracking.

## Retry Flow

`background_delegation.retry_count: 1` means one retry after the initial attempt, not one total attempt. If the retry fails, try fallback agents left-to-right with the original task/context; if fallbacks fail or none exist, report the chain and escalate. Never retry the same chain automatically.

Apply the retry only to a transient dispatch failure (timeout, crash, or empty response). A failed test, validation, or migration is a result to diagnose, not a reason to repeat the same command or agent blindly. For auth/security/data/schema work, a fallback must preserve specialist competence, Themis review, and human approval; otherwise stop and escalate — never let full-auto bypass these gates. A scope refusal is not a transient failure: do not retry it; correct the route once if the right specialist is clear, otherwise stop and ask.

## Fallback Chain Definitions

`routing.yml` → `fallback_chains` is the canonical agent-by-agent mapping: evaluate it left-to-right, and if an agent has no configured chain, stop and escalate rather than guessing a fallback. Reuse a prior specialist session only when the host exposes that capability. Record a `DelegationCacheDecision` (`reroute_from`/`reroute_to`/`delegation_id`) only when telemetry recording is actually exposed.

---

# SUBTASK DISPATCH (Lightweight Delegation)

Subtask is a bounded, low-risk delegation mode that **skips** the standard artifact lifecycle; judge it qualitatively from uncertainty, expertise, dependencies, risk, and verifiability — never from a fixed file or line count.

- **Fast-path criteria (all must hold):** clear, bounded, reversible, low-uncertainty scope; no auth/security, data/schema, destructive, broad/material, or user-visible API risk; no Themis/audit handoff.
- Use one correct specialist for one bounded task; that specialist, not a routine Apollo pass, inspects the local context.
- Return contract: implementation agents use the `## subtask_summary` fields from `## Agent Return Format`; investigations, plans, and council responses keep their role-specific formats.
- Mode boundaries and return-field detail: `src/skills/fast-path-execution/references/subtask-delegation.md`.
