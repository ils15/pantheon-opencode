# What Pantheon is

Pantheon is an [OpenCode](https://opencode.ai/) plugin that replaces one agent doing everything with a team of eight, each with one role and one limit.

## The problem

When a single agent plans, writes, tests and says it is done, nobody checks. The conversation that wrote the mistake decides whether it is a mistake. And everything it read along the way keeps taking up space until the end.

## What Pantheon does

- **It separates who builds from who checks.** `@brontes` writes, `@themis` reviews. OpenCode refuses any edit `@themis` makes to your code, even if it tries.
- **It gives each one only what it needs.** Every agent starts from a short brief and sees only the tools of its role.
- **It brings the decision to you.** An agent called by another one cannot interrupt you. It hands the question back, and `@zeus` asks you once.
- **It keeps the progress in files.** Plans, steps and decisions stay in the project folder. You can close the computer and continue another day.

## What it does not do

- **It is not a model.** Pantheon uses the models you already have in OpenCode, and the bill is between you and the provider.
- **It does not guarantee a review of every change.** `@zeus` calls `@themis` for risky changes, such as sign-in, data and contracts between parts of the system. A small change goes on without a review. To be sure, [ask for one](../guides/review.md).
- **It does not run without OpenCode.** Other agents can use it, always through OpenCode. See [Use it from another agent](../guides/other-agents.md).

## When it is worth it

| Your work | What to expect |
|---|---|
| Fixing one line | `@zeus` hands it to one agent and that is it. Calling `@brontes` directly saves the hand-over. |
| A new function with tests | One agent builds it, another can review it. |
| A migration or a large feature | This is where the team pays off: an approved plan, steps with proof, parallel work. |
| A question about the code | `@apollo` reads and answers with no risk of changing anything. |

## Next

[Install it](install.md) and do [your first task](first-task.md).
