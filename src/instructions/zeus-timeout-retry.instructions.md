---
description: "Timeout enforcement, retry policies, subtask dispatch, and timeout tracking for Zeus"
name: "Zeus Timeout & Retry"
agents: [zeus]
fallback: shared
---

# TIMEOUT & RETRY ENFORCEMENT

| Agent | Timeout | Partial results |
|---|---|---|
| @apollo | 60s | Yes |
| @brontes, @aphrodite, @demeter | 180s | No |
| @themis | 120s | No |
| @iris | 60s | No |

While a delegation is outstanding, continue only on independent work. Never poll, cancel, or claim persistent tracking.

- `background_delegation.retry_count: 1` means one retry after the initial attempt. Apply it only to a transient dispatch failure (timeout, crash, or empty response), with the same task and context.
- A failed test, validation or migration is a result to diagnose, not a reason to repeat it. A scope refusal is an answer, do not retry it: correct the route once if the right specialist is clear, otherwise stop and ask.
- For auth/security/data/schema work, a fallback must preserve specialist competence, Themis review, and human approval; otherwise stop and escalate. Full-auto never bypasses these gates.

## Fallback Chain Definitions

`routing.yml` → `fallback_chains` is the canonical mapping: evaluate it left-to-right, and if an agent has no configured chain, stop and escalate rather than guessing. If the retry fails, try the fallback agents; if fallbacks fail, report the chain and escalate. Never retry the same chain automatically. Record a `DelegationCacheDecision` (`reroute_from`/`reroute_to`/`delegation_id`) only when telemetry recording is exposed.

# SUBTASK DISPATCH (Lightweight Delegation)

A bounded, reversible, low-uncertainty task goes to one specialist without the artifact lifecycle, as long as it has no auth/security, data/schema, destructive, broad or user-visible API risk and needs no Themis handoff. Implementation agents use `## subtask_summary`; investigations, plans, and council responses keep their role-specific formats. Detail: `src/skills/agent-coordination/references/subtask-delegation.md`.
