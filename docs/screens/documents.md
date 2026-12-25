# Documents

Plans, reports and decisions are Markdown files in your project. `/pantheon-artifacts` opens them without leaving the terminal.

![List of documents in the terminal](../assets/live/documents.svg)

| Kind | Where it is | Who writes it |
|---|---|---|
| Plan | `.pantheon/deepwork/<name>/PLAN.md` | `@athena` and `@zeus` |
| Report | `.pantheon/reports/` | `@apollo`, `@themis` or you, with `x` in the dashboard |
| Decision (ADR) | `docs/adr/` | `@iris` |

Plans and reports are working notes: leave `.pantheon/` [out of Git](../reference/files.md). Decisions go into your repository, because they matter to the whole team.

## Read

Press `Enter` on a document. The reader draws tables, task lists and diagrams in the terminal.

![A plan open in the reader](../assets/live/document-open.svg)

*Captured from OpenCode 2.6.7, with an example project.*

| Key | What it does |
|---|---|
| `/` | Search by title or path |
| `f` | Only one kind |
| `n` `p` | Next and previous page |
| `b` | Back to the list |
| `m` | Full screen or window |

## Memory and playbooks

Below the documents, the same window shows, read-only, what Pantheon [remembers](../concepts/memory.md) about the project and the playbooks: ways of working that have gone right here before.

## Tasks of the conversation

`/pantheon-todo` opens the task list of the current conversation. It updates while the agent works, and `f` filters what is open or done.
