# Terminal

Pantheon adds a sidebar, a dashboard and a few windows to the OpenCode terminal. All of them follow its light or dark theme.

## The dashboard

Open it with `/pantheon-cockpit`. It has three pages.

### 1. Overview

What needs you comes first: a question, a failure, a review. Then who is working, how many steps are done and how much it cost.

![Overview page of the dashboard](../assets/screens/terminal-overview.png)

### 2. Team

Each agent with its task, state, time and cost. Press `t` to see the order between the tasks.

![Team page of the dashboard](../assets/screens/terminal-team.png)

### 3. Steps

Each step with its owner and what is missing. Press `d` for the plans.

![Steps page of the dashboard](../assets/screens/terminal-steps.png)

*Pantheon's own screens, drawn with sample data.*

## The keys that matter

| Key | What it does |
|---|---|
| `1` `2` `3` | Change page |
| `w` | Go to the agent that waits for you |
| `o` | Open the selected agent's conversation |
| `p` | Pause, and resume |
| `s` | Stop everything. It asks first. |
| `Enter` | Details |
| `Esc` | Close |

The full list is in [Commands and keys](../reference/commands.md).

## The sidebar

It stays beside the conversation: how full the context is, the cost, [how much of your provider's limit is used](../tui-quota-providers.md), the team and your tasks. Click a line to open it.

![Pantheon's block in the sidebar](../assets/screens/terminal-sidebar.png)

*Drawn with sample data.*

### Provider limits

![Example usage and time until reset for OpenCode Go and OpenAI](../assets/screens/provider-limits.svg)

*In this example, you’ve used 38% of the five-hour OpenCode Go limit. It resets in 2 hours and 10 minutes.*

The active model’s provider shows all periods. Each other provider shows its fullest limit. Open the dashboard for [more detail](../guides/models-and-cost.md#see-how-much-of-your-limit-is-left).

## When something looks wrong

Press `v` in the dashboard for **Diagnostics**: the latest events, the order of the work and the record of approvals. It is read-only. If a file is damaged, the page says "state unknown" instead of showing it empty.

To send the report to someone, press `x`. It goes to `.pantheon/reports/`.
