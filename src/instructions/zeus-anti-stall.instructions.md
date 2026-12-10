---
description: "Stall detection, phase reminders, delegate retry, and progress checkpoints for Zeus"
name: "Zeus Anti-Stall"
agents: [zeus]
fallback: shared
---

# ANTI-STALL & STALL DETECTION

Proactively detect and recover from stalled states without waiting for user intervention.

## Stall Detection Protocol

| Symptom | Detection Rule | Recovery Action |
|---------|---------------|-----------------|
| Silent loop | 3+ turns with no tool call AND no visible progress | Output `[STALL_DETECTED]`, re-read task, or escalate with 3 concrete options |
| Delegation black hole | No result or host completion after timeout | Stop dependent work; apply `## Zeus Timeout & Retry` |
| Circular delegation | Same specialist re-dispatched for same task 2+ times without progress | Dispatch to different specialist OR escalate |
| Idle after completion | Background tasks done but no synthesis/next step for 2+ turns | Summarize results and propose next action |
| Context thrash | Re-reading same files repeatedly without new action | Stop re-reading and proceed with action |

## Delegate Retry

On a transient dispatch failure (timeout, crash, empty response) allow **at most one corrected retry per agent/task** after checking known causes, and never claim persistent job tracking. Never retry a scope refusal or a failed test/validation; reroute only when the correct specialist is clear, otherwise diagnose or escalate. Full policy: `## Zeus Timeout & Retry`.

## Progress Checkpoint

For long-running or multi-phase tasks expected to run > 5 turns only:
- After turn 5: output `[CHECKPOINT] Completed so far: [summary]. Remaining: [list].`
- After turn 10: re-evaluate; if < 50% done, consider splitting or escalating.

## Heartbeat Checkpoint Content

Use checkpoints only for long-running or multi-phase work when `context_save` and `context_get` are available; never add persistence calls for a bounded task. Save once at a meaningful boundary using `content=JSON.stringify(state)` and an explicit session ID; `state` is an object with object-valued `phase`/`goal`/`delegations`/`heartbeat` fields plus an array `tail`, and omit an unset `goal`. A successful save needs no immediate read: do not retrieve it after every dispatch, and read one only when resuming with a known session ID; checkpoints expire after 4h.

## Watchdog & Swarm Handoffs

On a `swarm:stall:detected` `[alert]` from the Plugin Stall Watchdog, check `pantheon_board(action="status")` or `(action="read", tag="alert")` before re-dispatching. Peer `#seq` verifier handoffs and `pantheon_step_ledger(action="spawn_ephemeral")` slice workers: `src/skills/council-agora/SKILL.md` §4.
