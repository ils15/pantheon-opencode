# Common problems

Start with `/pantheon-settings` → **Diagnostics**. If the command does not even show up, the plugin did not load: go to the first item.

![Diagnostics tab of the settings](../assets/live/settings-diagnostics.svg)

*Captured from OpenCode 2.6.7.*

## The agents do not show up

1. Run `opencode plugin list`. `pantheon-opencode` should be there.
2. Close OpenCode completely and open it again. Plugins load only at the start.
3. Check `node --version`. It has to be 26.3 or newer.
4. In the project, look for an old line about Pantheon in `opencode.json`. A copy from an older version can hide the new one.

## The version did not change after upgrading

Your line may be pinned to a version, such as `pantheon-opencode@2.12.0`. Change it and restart.

## An agent refuses to edit

It is one of these:

- **It is not its role.** `@athena`, `@apollo`, `@themis` and `@iris` do not edit your code. Ask `@zeus`, `@brontes`, `@aphrodite` or `@demeter`.
- **The file belongs to another worker.** The message says whose it is. Wait for it to finish.
- **A rule of yours denies it.** Look at `permissions` in `opencode.json`.

The exact message, and what to do about it, are in [Notices and refusals](../reference/messages.md).

## A step does not close

It lacks proof, or another step has to finish first. In the dashboard, page `3`, the reason is below the step.

## Nothing new starts

- The mission is paused. The dashboard says so; press `p`.
- There are already four agents working. The dashboard says who.
- The conversation went over the ceiling in `PANTHEON_MAX_MISSION_COST_USD`.

## It got slow or expensive

Start a new conversation for a new subject, and do not ask for a team when one agent is enough. See [Models and cost](../guides/models-and-cost.md).

## A script waits forever

Set `PANTHEON_NON_INTERACTIVE=1` and use `--standalone`. See [Use it from another agent](../guides/other-agents.md).

## The picture was not understood

Run `/pantheon-vision` and see whether the chosen model has a credential. Without one, Pantheon only gets the size and data of the file.

## None of this

[Open an issue](https://github.com/ils15/pantheon-opencode/issues/new) with the version of Pantheon and of OpenCode, what you asked and what happened. The file `.pantheon/logs/hooks.log` helps. Read it first and remove what is private.
