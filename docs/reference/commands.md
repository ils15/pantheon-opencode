# Commands and keys

Type `/pantheon` in OpenCode to see them all. Some have a short name.

![Pantheon commands in OpenCode](../assets/live/commands.svg)

*Captured from OpenCode 2.6.7.*

## Work

| Command | What it does |
|---|---|
| `/pantheon <question>` | [Council](../guides/council.md): two or three specialists and one recommendation. `--research` looks at the project first. |
| `/pantheon-deepwork <goal>` | [Project in phases](../guides/big-project.md). `--resume`, `--status`, `--list`, `--archive`, `--full-auto`. |
| `/pantheon-teamwork <goal>` | [Team](../guides/teamwork.md) on independent parts. Short: `/teamwork`. |
| `/pantheon-audit` | [Audit](../guides/review.md) of the project. `--light`, `--full`, `--plan`. Short: `/audit`. |
| `/pantheon-forge` | [Creates an agent](../guides/own-agents.md) for your project. Short: `/forge`. |
| `/pantheon-vision` | Chooses the [model that sees pictures](../guides/images.md). `--global` for all projects. |
| `/pantheon-optimize` | Cleans old plans and repeated memories. Without an option, it only shows. `--archive`, `--clean`, `--consolidate`. |

All of them but `/pantheon-vision` are led by `@zeus`: typed in another agent's conversation, they pass it to `@zeus`, who stays with it until you pick another agent.

## Screens

| Command | What it opens |
|---|---|
| `/pantheon-cockpit` | The [dashboard](../screens/terminal.md). Short: `/cockpit`. |
| `/pantheon-artifacts` | The [documents](../screens/documents.md). Short: `/artifacts`. |
| `/pantheon-todo` | The tasks of the conversation. |
| `/pantheon-settings` | The [settings](../screens/settings.md). |

## Keys of the dashboard

| Key | What it does |
|---|---|
| `1` `2` `3`, `Tab` | Change page |
| `↑` `↓`, `PgUp` `PgDn`, `Home` `End` | Move |
| `Enter` | Details of the line |
| `o` | Open the selected agent's conversation |
| `w` | Open the agent that waits for you |
| `p` | Pause or request resume. The server checks any pending batch before lifting the pause. |
| `s` | Stop every agent. It asks first. |
| `t` | List of agents, or order between the tasks |
| `d` | Plans |
| `a` | Documents |
| `v` | Diagnostics |
| `c` | Clear alerts already solved |
| `x` | Save a report in `.pantheon/reports/` |
| `r` | Refresh |
| `Esc`, `q` | Close |

## In the message

| You write | What happens |
|---|---|
| `@name` | Talks to that agent |
| `>>` at the start | Shows how the request was understood, without doing it |

<!-- pantheon:docs-version v2.14 -->
