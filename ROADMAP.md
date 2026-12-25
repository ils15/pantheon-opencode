# Pantheon Roadmap

What is being worked on and what comes next. What already shipped is in the [CHANGELOG](CHANGELOG.md), supported hosts are in [Compatibility](docs/COMPATIBILITY.md), and packages are on the [releases page](https://github.com/ils15/pantheon-opencode/releases). No dates are promised here.

## Now: 2.13

- **New screens** in the terminal and in OpenCode Desktop, with what needs you at the top.
- **Limits that hold:** how many subagents run at once, how deep they nest and which files each one owns are now checked in code.
- **Less context, stricter roles:** each agent gets only the tools its role allows, and OpenCode refuses the rest.
- **Documentation review:** pages match what the code does, with new pictures.

## Next

| Theme | Issue |
|---|---|
| One record for the whole mission, with resume, pause and cancel | [#604](https://github.com/ils15/pantheon-opencode/issues/604) |
| Evidence and dependencies required before a task counts as done | [#603](https://github.com/ils15/pantheon-opencode/issues/603) |
| Show the model actually used, its cost and why something is blocked | [#588](https://github.com/ils15/pantheon-opencode/issues/588) |
| Check model, provider and variant before delegating | [#583](https://github.com/ils15/pantheon-opencode/issues/583) |
| Memory, checkpoints and task state without duplicate writes | [#586](https://github.com/ils15/pantheon-opencode/issues/586) |
| Measure a team of agents against a single agent | [#606](https://github.com/ils15/pantheon-opencode/issues/606) |
| Finish modernizing the terminal and Desktop screens | [#605](https://github.com/ils15/pantheon-opencode/issues/605) |

The reasoning behind the order is in [#608](https://github.com/ils15/pantheon-opencode/issues/608).

## Decisions kept until there is evidence

Each of these stays as it is until measurements say otherwise.

- **Athena cannot edit files or run a shell.** Reopen with at least 30 recorded Athena steps that show extra dispatches caused only by this limit.
- **Themis escalates to Zeus only after two failed repair attempts or a mismatch with the request.** Reopen if recorded reviews show escalations that came too early or never came.
- **OpenCode 2.0.0 is the lowest accepted host.** Reopen when install data shows almost nobody below a proposed new floor.
- **Pantheon has no scheduler of its own for background work.** OpenCode runs the sessions; Pantheon limits and watches them.

## Known gaps

- The acceptance test against a real host (`PANTHEON_ACCEPTANCE_HOST=1`) is run by hand. CI runs the in-process mode.
- The new Desktop window of 2.13 was tested against a simulated host, not yet in a real OpenCode Desktop.
- The npm `beta` and `next` tags are moved by hand when the registry refuses the automatic move.

## How a proposal gets in

A change earns its place when it alters behavior through something that runs and can fail: a test, a static check, a verified receipt or a boundary that refuses. Text that only asks a model to behave is the weakest option and comes last.

Older plans and the 2.1 to 2.8 delivery notes are in [docs/archive](docs/archive/roadmap-2.1-to-2.8.md).
