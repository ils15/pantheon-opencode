# Settings

`/pantheon-settings` holds what you can change without opening a file. Move with the arrows, change with `←` `→` and save with `Ctrl+S`.

![Models tab of the settings](../assets/live/settings-models.svg)

*Captured from OpenCode 2.6.7.*

| Tab | What for |
|---|---|
| **Gates** | Turn checks and skills on or off, for all projects or only this one. |
| **Smart Routing** | An optional helper that decides when a request is ambiguous. It uses paid calls and has a budget. |
| **Models** | The model of each agent and the one that looks at pictures. |
| **Appearance (TUI)** | Language, spacing, what shows in the sidebar. |
| **Autonomy** | Spending limits of Smart Routing and the scheduled jobs, read-only. |
| **Risk Filter (J1)** | Shows whether the filter is on. You turn it on with a [variable](../reference/environment.md). |
| **Updates** | Checks for a new version and cleans up old files. |
| **What's New** | What changed in each version. |
| **Diagnostics** | Says whether something is missing or wrong in the installation. |
| **About** | Version, tools and commands. |

## Change the language

**Appearance (TUI)** → language: `auto`, `pt-BR` or `en`. On `auto`, Pantheon follows the language of your system. Plans and messages follow it too.

![Appearance tab of the settings](../assets/live/settings-appearance.svg)

## Where it is saved

| What | File |
|---|---|
| Checks and skills, for all projects | `~/.config/opencode/pantheon-overrides.json` |
| Checks and skills, for this project | `.pantheon/overrides.json` |
| Model of each agent | `.pantheon/active-preset.json` |
| Model for pictures | `opencode-vision.json` |

What you write in OpenCode's own `permissions` wins over all of this.
