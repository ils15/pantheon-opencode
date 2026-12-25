---
description: "Start a heavy multi-phase task with persisted checkpoints, phased specialist dispatch, and Themis review gates. Progress saved to .pantheon/deepwork/ for resumability."
agent: "zeus"
---
# /pantheon-deepwork — Heavy Task Workflow

Structured, checkpointed workflow for complex multi-step tasks spanning multiple agents and sessions. Progress persisted to `.pantheon/deepwork/<task-slug>/`. Each phase gated by Themis.

| Use When | Don't Use When |
|---|---|
| 10+ turns or multi-session | Simple fixes (→ @brontes or `spawn_ephemeral`) |
| Multi-agent dependencies | Single-file changes (→ /subtask) |
| Costly context loss | < 5 turns (→ normal delegation) |

## Workflow

```
Phase 0: PLAN AND APPROVAL
  └─ @athena returns the complete, detailed Markdown plan to Zeus
  └─ Zeus publishes the full plan as a normal message in the main conversation (not only in the child-agent transcript)
  └─ GATE 1: open the approval UI only after that plan message is visible; never bundle or reverse the two
  └─ If the runtime cannot guarantee that order, ask for approval in plain text after the plan and wait
  └─ Wait for explicit approval or requested changes
  └─ For requested changes, redisplay the entire revised plan and repeat Gate 1
  └─ Do not start discovery or implementation before approval
  └─ After approval, persist the approved plan as PLAN.md through the artifact workflow

Phase 1: DISCOVERY
  └─ @apollo maps relevant codebase areas → DISCOVERY.md

Phase 2-N: IMPLEMENTATION (parallel per phase)
  └─ @brontes, @aphrodite, @demeter (or ephemeral workers via spawn_ephemeral)
  └─ Concurrent Isolation: For 2+ specialists running in parallel, allocate isolated git worktrees via `worktrees` skill:
     `<project-parent>/.pantheon-worktrees/<repo>/deepwork-<slug>-<agent>`
     (prevents file collisions, race conditions, and test runner port conflicts)
  └─ Output: IMPL-phase-<N>-<agent>.md

GATE after each phase:
  └─ @themis reviews output:
     • PASS: Merge worktree/branch, update STATUS.md, advance to next phase.
     • FAIL: Halt advancement. Revert broken edits to phase boundary or dispatch targeted fix subtask to responsible specialist. Never advance on FAIL.

Phase FINAL: VERIFICATION
  └─ @themis full integration review → REVIEW.md
  └─ All tests pass, coverage >80%
```

## Checkpoints & Canonical Storage

```
Usage:  --resume <slug> | --status <slug> | --list

.pantheon/deepwork/<slug>/
├── plan.json         # Canonical ground truth (JSON DAG, tasks, acceptance criteria, decisions)
├── journal.ndjson    # Append-only crash recovery event log (task updates, verified proofs)
├── PLAN.md           # Markdown projection with Mermaid DAG (zero HTML, renders in TUI & Desktop)
├── DISCOVERY.md  IMPL-phase-*-*.md  phase-*-review.md  REVIEW.md  STATUS.md
```

### Native OpenCode Gates & Acceptance

- **Approval Gate (Gate 1):** Uses OpenCode native `question` tool to prompt user approval directly in chat.
- **Fail-First Acceptance:** Every task defines concrete acceptance criteria (`kind: test|command|file|manual`, `fails_now: true`). Record each one with `verify_acceptance` and the exact `command` you ran: Pantheon marks what it saw run as observed and the rest as declared.
- **Deepwork Tool:** Managed natively via `pantheon_deepwork` tool (`init`, `status`, `update_task`, `verify_acceptance`, `resolve_decision`, `add_tasks`, `list`).
- **Goals need tasks:** list in each task's `covers` the `done_when` goals it delivers (`G1` is the first). No task starts while a goal has none.
- **Done needs proof:** a task is done when its dependencies are done and every criterion has evidence. The last `verify_acceptance` marks it; `update_task` with `done` is refused before that and says what is missing.

## Full-Auto Mode (`--full-auto`)

> [!WARNING] Automates only eligible review gates. Gate 1 and commit/deploy gates still require approval.

`--full-auto` does not hide the plan or skip Gate 1: Zeus still displays the
complete plan in the main conversation and waits for explicit approval before
discovery or implementation. It only affects the later gates described below.

**Themis auto-approves non-blocking reviews** — only stops on **BLOCKING** verdict. No waiting between phases. Checkpoints saved at every boundary.

```
/pantheon-deepwork --full-auto "Refactor auth service to use JWT"
/pantheon-deepwork --full-auto --resume auth-jwt
```

## Anti-Stall

- **Stall Detection** — 3 turns no progress → escalate
- **Phase Reminder** — continue only independent work after dispatch
- **Progress Checkpoint** — every 5 turns, summarize completed vs remaining
- **Delegate Retry** — failures retried once with rephrased prompt

## Usage

```
/pantheon-deepwork "Add user authentication with OAuth2"           # Start new session
/pantheon-deepwork --resume auth-oauth2                            # Resume interrupted
/pantheon-deepwork --status auth-oauth2                            # Show progress
/pantheon-deepwork --list    /pantheon-deepwork --archive <slug>    # List / archive
/pantheon-deepwork --full-auto "Refactor auth"                     # Themis auto-approve
/pantheon-deepwork --full-auto --resume auth-refactor              # Resume full-auto
```

## Safety

- All progress persisted — work is never lost
- Each phase gated by Themis — quality enforced at every step
- Explicit resume required — no auto-continue without intent (unless `--full-auto`)
- `.pantheon/deepwork/` is gitignored — no accidental commits
