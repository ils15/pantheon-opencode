---
description: "Coordinated team work: interview, one tracked plan, parallel isolated workers and reviewed merges"
agent: zeus
---
# /pantheon-teamwork — Team Work

**What:** runs one objective that has independent parts through a tracked plan, isolated workers and reviewed merges. (`/teamwork` is an alias.)
**Usage:** `/pantheon-teamwork <objective>`

A team costs more than one agent. If the objective has no parts that can run apart, say so and do it with one agent.

### 1. Clarify
- When scope, acceptance or an irreversible choice is unclear, ask with the native `question` tool before starting any worker. Skip this for clear requests.

### 2. Plan
- Create the plan with `pantheon_deepwork` (`action: init`): tasks with acceptance criteria and dependencies, `decisions` and `done_when`, and in each task the goals it `covers` (`G1` is the first). No task starts while a goal has none. Record each answer with `resolve_decision`.
- Do not start a task while a decision it depends on is open.
- Ask the user to approve the plan before the first worker.

### 3. Work
- Run at most four workers at a time, and only on tasks that touch different files. Put overlapping tasks in sequence.
- Create each step with `pantheon_step_ledger` (`init_step`, with `dependsOn` and `ownedFiles`), then run it with `spawn_ephemeral`. The worker edits its own worktree and branch.
- For work committed outside Pantheon on `pantheon/eph/<stepKey>` based on current HEAD, use `attach_ephemeral` with `stepKey` and `branch` from the integration checkout. This resets review. Run `verify_ephemeral` again.
- Give each worker the objective, scope, inputs, constraints and expected check. Do not copy the conversation.
- Use `pantheon_board` for questions between agents, not as the record of progress.

### 4. Review and merge
- Run `verify_ephemeral` on each branch. The agent that wrote the change does not approve it.
- Land a branch with `merge_ephemeral`: `preview`, then `apply` with its token. It refuses a branch without an approval for its current commit. Use `allowUnreviewed` only when the user asks for it.
- For 2–16 approved independent steps with the same base, prefer `merge_ephemeral` with `stepKeys`. Start at a clean repository root. Preview the group and inspect the listed checks. Apply with the same ordered keys and the single-use token. The batch runs checks in a disposable worktree and creates one commit. Confirm `metadataRecorded` and `completed` before opening follow-ups. Never repeat apply after a commit lands.
- For individual integration of reviewed sibling branches with the same baseline and disjoint files, start from a clean checkout. Preview and apply each one with `commit:false`, adding `allowDirty:true` once only earlier branches from the same wave are present. Use a fresh preview for each branch. Run the integration checks and make one commit for the wave, so `HEAD` stays at the shared baseline through all applies.
- After individual integration, record mutation and verification for each step as needed, then use `complete_step`. Close the completed steps before opening follow-ups that reuse their files.
- For a disputed or irreversible decision, ask for two or three independent opinions through `/pantheon`, then let the user decide.

### 5. Finish
- Record each criterion with `verify_acceptance` and the exact `command` you ran. A task without evidence, or with an open dependency, does not become done.
- Check `done_when` against real command output, update the plan and report what is done, what is not and what was not checked.

## Objective:
$ARGUMENTS
