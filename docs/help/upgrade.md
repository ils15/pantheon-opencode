# Upgrade

```bash
opencode plugin update pantheon-opencode
```

Close and open OpenCode. The new version shows in the sidebar, and a window shows once what changed.

Your plans, memory and settings stay as they are.

## Check it

1. The sidebar shows the version you expected.
2. `/pantheon-settings` → **Diagnostics** shows no warning.

## If you come from 2.12

| Before | Now |
|---|---|
| `/pantheon-focus`, `/focus` | OpenCode's `/goal <goal>` |
| `/pantheon-model` | `/pantheon-settings` → **Models** |
| "Swarm" | **Team**. Old messages still open. |
| `@zeus` only handing out work | It now does the work, so it edits files and runs commands. To hold it back, [write a rule](../concepts/limits.md). |
| `@iris` or `@themis` editing your code | Refused. Ask `@zeus`, or [allow it](../concepts/limits.md). |
| Marking a step as done without proof | Refused. See [Steps and proof](../concepts/steps.md). |
| Several agents asking at once | Only the one you talk to asks. |
| Risk Filter (J1) and its variables | OpenCode's `permissions`. See [Limits](../concepts/limits.md). |
| Smart Routing, with one model for each kind of decision | One model, in **Decisions**. |

Everything, with the rarer cases, is in the [upgrade guide](../UPGRADING.md).

## If you come from 2.9 or older

The agent `hermes` is now called `brontes`. The old name works until version 3.0. Change it in your files when you can.

## Go back

```bash
opencode plugin add pantheon-opencode@2.12.0
```

Close and open OpenCode. Then [tell us what went wrong](https://github.com/ils15/pantheon-opencode/issues).
