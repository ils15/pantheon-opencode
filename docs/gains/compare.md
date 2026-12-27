# With and without Pantheon

OpenCode alone is already a complete tool. This page says what Pantheon adds, what it costs and when you do not need it.

## What changes

| | OpenCode alone | With Pantheon |
|---|---|---|
| Who does the work | One agent, or the subagents you create | `@zeus`, and seven specialists ready for when they help |
| Who reviews | The same conversation, or you | `@themis`, on risky changes. It did not write the code and cannot edit it |
| Limits by role | The ones you write in `permissions` | Ready for each agent, and yours still win |
| Long plan | In the conversation | In files, with goals and proof per step |
| Work in parallel | Subagents in the same folder, or worktrees you organize | One copy per worker, one owner per file, tests after the merge |
| Memory between conversations | `AGENTS.md`, which you write | The same, plus a searchable memory and recorded decisions |
| Working until a goal is met | `/goal` | The same `/goal` |

## What it costs

- **More text per conversation.** `@zeus` starts with about a quarter more than OpenCode sends. In our test, each correct job cost US$ 0.0123, against US$ 0.0111 with one agent alone. See [the numbers](measured.md).
- **More calls.** A plan, a review and a council are new calls to the model. They exist to find mistakes early, and they are paid.
- **One more thing to learn.** Eight names, a few commands and a folder in your project.

## You may not need it if

- you make small changes and review each one yourself;
- your project already has agents and rules that work well;
- you are on a very small quota;
- you use a cheap model to make something from zero: [in our test](measured.md), one agent alone delivered more often.

## It tends to help if

- the work goes through several conversations;
- a mistake in sign-in, money or data would be expensive;
- you want to do several independent parts at once;
- more than one person needs to understand why something was decided.

## And other tools?

We do not publish comparisons with other plugins yet, because we have not run the same work on all of them. When there is one, it will be on [Measured results](measured.md), with the way to repeat it.
