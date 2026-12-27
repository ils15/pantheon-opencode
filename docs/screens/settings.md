# Settings

`/pantheon-settings` holds what you can change without opening a file. Move with the arrows, change with `←` `→` and save with `Ctrl+S`.

![Models tab of the settings](../assets/live/settings-models.svg)

*Captured from OpenCode 2.6.7.*

| Tab | What for |
|---|---|
| **Gates** | Turn checks and skills on or off, for all projects or only this one. |
| **Decisions** | One optional model the agents ask when they hesitate between options. It makes paid calls, within your limit. |
| **Models** | The model of each agent and the one that looks at pictures. |
| **Appearance (TUI)** | Language, spacing, what shows in the sidebar. |
| **Autonomy** | How much that model may spend, per month and per question, and the scheduled jobs, read-only. |
| **Updates** | Checks for new versions, enables automatic updates and cleans up old files. |
| **What's New** | What changed in each version. |
| **Diagnostics** | Says whether something is missing or wrong in the installation. |
| **About** | Version, tools and commands. |

## Turn on the decision model

It comes turned off. Pick a model in **Decisions** and save. Any model on the list works the same way; on OpenCode Go we suggest `gemini-decision-2`, the one that [did best in our test](../reference/native-decisions.md#what-we-measured). The limit starts at US$ 5 per month and US$ 0.10 per question; change it in **Autonomy**. When the month's limit runs out, the agents stop asking it until the next one and the work goes on. A question the provider refuses costs nothing and does not count.

Once on, it works in three places:

- **Every change:** before the answer, Pantheon asks it if the change [needs a second look](../guides/review.md#a-second-look-at-every-change). This one is automatic.
- **Small choices:** `@zeus` may ask it which skill, agent or option fits best.
- **A council that disagrees:** `@zeus` may use it to weigh the last options.

It only advises. If it does not answer, check that OpenCode is 2.2.1 or newer; the notice in the conversation says what is missing.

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

Under **Updates**, choose **Enable automatic updates** in the terminal or Desktop. OpenCode registers Pantheon globally on the stable channel (`@latest`). Restart OpenCode to load the installed version.
