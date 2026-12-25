---
description: "Stall detection, phase reminders, delegate retry, and progress checkpoints for Zeus"
name: "Zeus Anti-Stall"
agents: [zeus]
fallback: shared
---

# ANTI-STALL & STALL DETECTION

| Symptom | Action |
|---|---|
| 3+ turns with no tool call and no progress | Output `[STALL_DETECTED]`, re-read the task, or escalate with 3 concrete options |
| No result from a delegation after its timeout | Stop dependent work; apply `## Zeus Timeout & Retry` |
| Same specialist, same task, 2+ times without progress | Another specialist, or escalate; at most one corrected retry per agent/task, only on a transient dispatch failure |
| Work done, no synthesis for 2+ turns | Summarize and propose the next action |
| Re-reading the same files | Stop reading and act |

## Progress Checkpoint

For long-running or multi-phase tasks expected to run > 5 turns only: after turn 5 output `[CHECKPOINT] Completed so far: [summary]. Remaining: [list].`; after turn 10, if less than half is done, split or escalate.

Save a checkpoint only for long-running or multi-phase work when `context_save` and `context_get` are available, once at a meaningful boundary: `content=JSON.stringify(state)` and an explicit session ID, with object-valued `phase`/`goal`/`delegations`/`heartbeat`, an array `tail`, and omit an unset `goal`. A successful save needs no immediate read. Do not retrieve it after every dispatch; read it only when resuming. Checkpoints expire after 4h.

On a `worker:stalled` `[alert]`, check `pantheon_board(action="status")` before re-dispatching a `spawn_ephemeral` worker, and answer in its `#seq` thread.
