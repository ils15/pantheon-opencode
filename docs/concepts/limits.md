# Limits and approvals

Pantheon always blocks some things, asks about others and does the rest alone. This page says which is which.

## Always blocked

| What | Detail |
|---|---|
| Edits by those who do not build | `@athena`, `@apollo`, `@themis` and `@iris` do not edit your code, nor write to it with a terminal command. |
| Two agents in the same file | A worker that edits outside its own files is refused. |
| More than four at once | The fifth waits, and the dashboard says for whom. |
| A subagent calling a subagent | Only the one who talks to you hands out work. |
| Saying it is done without proof | A task in a plan closes only with evidence. See [Steps and proof](steps.md). |

This is what `@themis` receives when it tries to change a file from the terminal:

```text
shell denied: 'themis' may not write src/server/metrics.mjs. Leave the change to the agent that owns the file.
```

The other answers, and what to do about each one, are in [Notices and refusals](../reference/messages.md).

## Asks first

- **Decisions in the plan.** What changes the direction becomes a question with options and a recommendation.
- **The whole plan**, before the first line of code.
- **An edit the rules stopped.** You can allow it. The yes is for that exact edit only, for 15 minutes. With no answer, it stays stopped.
- **Merging a worker's branch** that nobody reviewed.

An agent called by another one never asks you. It hands the question back, and its caller asks. That way you do not get three windows at once.

## Spending limits

Both live in the environment of the terminal where you open OpenCode:

```bash
export PANTHEON_MAX_WORKERS=2
export PANTHEON_MAX_MISSION_COST_USD=5
opencode
```

- **Workers at the same time:** from 1 to 32. The default is 4, and `0` removes the limit.
- **Cost of the conversation:** above this value no new worker starts. The ones already running finish. Without the variable there is no ceiling. If your provider does not report the cost, the limit cannot act.

## Dangerous commands

To be asked before a command runs, or to forbid it, use OpenCode's own `permissions`:

```json
{ "permissions": [{ "action": "shell", "resource": "git push *", "effect": "ask" }] }
```

## Pause or stop

In the dashboard, `p` pauses: no new agent starts, and the ones working finish their step. `s` stops everything, after asking. Files already changed stay. You can also ask `@zeus` to pause, resume or cancel.

## What is not a guarantee

- **The review by `@themis` is a notice, not a lock.** Pantheon tells `@zeus` when a change needs one, and `@zeus` can still finish without it. If it matters, ask for it.
- **The limits protect against mistakes, not attacks.** Another program on your computer can change the same files.
- **A script can write files.** `@themis` runs your tests, and Pantheon does not know what is inside a script. If one changes the project, it notices afterwards and says which files.
- **Your `permissions` win.** If you allow `edit` for `@themis`, it edits.
