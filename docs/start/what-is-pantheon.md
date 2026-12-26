# What Pantheon is

Pantheon is an [OpenCode](https://opencode.ai/) plugin that gives you one agent who does the work, `@zeus`, and seven specialists it calls when they help, each with one role and one limit.

## The problem

When a single agent plans, writes, tests and says it is done, nobody checks. The conversation that wrote the mistake decides whether it is a mistake. And everything it read along the way keeps taking up space until the end.

## What Pantheon does

- **It separates who builds from who checks.** `@zeus` writes, `@themis` reviews what is risky. OpenCode refuses any edit `@themis` makes to your code, even if it tries.
- **It calls more agents only when that pays.** Each one starts a new conversation, so the team comes in for independent parts, a plan or a review.
- **It brings the decision to you.** An agent called by another one cannot interrupt you. It hands the question back, and `@zeus` asks you once.
- **It keeps the progress in files.** Plans, steps and decisions stay in the project folder. You can close the computer and continue another day.

## What it does not do

- **It is not a model.** Pantheon uses the models you already have in OpenCode, and the bill is between you and the provider.
- **It does not guarantee a review of every change.** `@zeus` calls `@themis` for risky changes, such as access, stored data and APIs. The others go on without a review. To be sure, [ask for one](../guides/review.md).
- **It does not run without OpenCode.** Other agents can use it, always through OpenCode. See [Use it from another agent](../guides/other-agents.md).

## When it is worth it

| Your work | What to expect |
|---|---|
| Fixing one line, or a new function | `@zeus` does it alone. In [our test](../gains/measured.md) jobs done this way cost close to one agent without Pantheon. |
| A migration, an API or a sign-in | `@zeus` does it and `@themis` reviews. |
| A large feature | An approved plan, steps with proof, parallel work. We have not measured whether this gets more right. |
| A question about the code | `@zeus` answers. `@apollo` answers with no way to change anything. |

To decide with facts, see [real jobs and what came out](../gains/examples.md) and the [frequent questions](../help/questions.md).

## Next

[Install it](install.md) and do [your first task](first-task.md).
