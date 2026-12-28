# Pantheon Roadmap

What is being worked on and what comes next. What already shipped is in the [CHANGELOG](CHANGELOG.md), supported hosts are in [Compatibility](docs/COMPATIBILITY.md), and packages are on the [releases page](https://github.com/ils15/pantheon-opencode/releases). No dates are promised here.

## Released: 2.13

- **`@zeus` does the work** and calls other agents only when they add something; `@themis` reviews what is risky.
- **New screens** in the terminal and in OpenCode Desktop, with pause and stop, and what needs you at the top.
- **Limits that hold:** how many agents run at once, which files each one owns and what each role may do are checked in code.
- **Large projects:** the code map covers the whole project, and searching it does not freeze OpenCode.
- **A new wiki** in English and Portuguese.

## Next, by gain

1. **A lighter review that catches as much.** In [everyday jobs](docs/gains/bakery.md) the review took almost 4 of the 9 minutes of an API and half of its cost, and it also caught a customer who could become staff, a hole that three of four APIs made by one agent alone have. We tried three changes that made it lighter, and with them [a customer became staff again](bench/everyday/PLAN.md#what-came-out), so they stayed out. Next: have a check, and not only a reader, look for that hole. Then let each agent think as much as its role asks. The effort written for each one does not reach the model on OpenCode 2.6. [#648](https://github.com/ils15/pantheon-opencode/issues/648)
2. **Long work in large projects.** The paid tests stop at 32 files, and a small database migration still fails most of the time, with Pantheon or without it. Telling the agents what to look for [was not enough](docs/gains/measured.md#a-fix-that-did-not-go-in). Test hours of work, larger projects and work split in three or more parts, and get that migration right. [#648](https://github.com/ils15/pantheon-opencode/issues/648)
3. **The real Desktop app.** The window was only tested against a simulated host. Test permissions, tabs, the table and opening an agent's conversation in OpenCode Desktop itself. [#605](https://github.com/ils15/pantheon-opencode/issues/605)
4. **One record for the plan and its steps.** Today they are two, and they can disagree. [#604](https://github.com/ils15/pantheon-opencode/issues/604)
5. **Tell the agents where the browser is.** In 16 runs with a screen, Pantheon spent 81 commands looking for one, and one agent alone 93. Find it once and say it. [#648](https://github.com/ils15/pantheon-opencode/issues/648)
6. **Screens.** A home screen that fits 50 columns, and opening a plan with the keyboard. [#605](https://github.com/ils15/pantheon-opencode/issues/605)
7. **Smaller source files.** Split the largest modules by subject, starting with the terminal cockpit. It makes the code easier to maintain and changes nothing for users. [#643](https://github.com/ils15/pantheon-opencode/issues/643)

## Also open

| Theme | Issue |
|---|---|
| Show the model actually used, its cost and why something is blocked | [#588](https://github.com/ils15/pantheon-opencode/issues/588) |
| Check model, provider and variant before delegating | [#583](https://github.com/ils15/pantheon-opencode/issues/583) |
| Memory, checkpoints and task state without duplicate writes | [#586](https://github.com/ils15/pantheon-opencode/issues/586) |
| When to work directly, coordinate or plan in depth | [#587](https://github.com/ils15/pantheon-opencode/issues/587) |

The reasoning behind the order is in [#608](https://github.com/ils15/pantheon-opencode/issues/608).

## Decisions kept until there is evidence

Each of these stays as it is until measurements say otherwise.

- **Athena cannot edit files or run a shell.** Reopen with at least 30 recorded Athena steps that show extra dispatches caused only by this limit.
- **Themis escalates to Zeus only after two failed repair attempts or a mismatch with the request.** Reopen if recorded reviews show escalations that came too early or never came.
- **OpenCode 2.0.0 is the lowest accepted host.** Reopen when install data shows almost nobody below a proposed new floor.
- **Pantheon has no scheduler of its own for background work.** OpenCode runs the sessions; Pantheon limits and watches them.

## Team Work follow-up

The [four-branch regression test](tests/pantheon/ephemeral-merge.test.ts) for [#698](https://github.com/ils15/pantheon-opencode/issues/698) registers existing local branches with `attach_ephemeral`. It uses real Git operations and simulated reviewer replies. Each branch still requires its own preview and apply. Each verified step still requires `complete_step`.

- **Batch integration.** Preview all approved branches on one baseline, reject overlapping files or changed approvals, and apply the group in one commit. Test that a failed check leaves the original checkout intact.
- **Automatic completion.** Close only steps with satisfied dependencies and passing evidence for the integrated changes. Keep failed or unverified steps open and test that a dependent task can safely reuse files.
- **Live validation.** Repeat the [Solar System](docs/gains/solar-system.md) scenario with four live workers and independent review. Record the resulting commit, step states and browser checks. Separately verify branch handoff from Hermes Agent, Claude Code and Codex through OpenCode.

## Known gaps

- The acceptance test against a real host (`PANTHEON_ACCEPTANCE_HOST=1`) is run by hand. CI runs the in-process mode.
- The Desktop window was tested against a simulated host, not yet in a real OpenCode Desktop.
- The npm `beta` and `next` tags are moved by hand when the registry refuses the automatic move.

## How a proposal gets in

A change earns its place when it alters behavior through something that runs and can fail: a test, a static check, a verified receipt or a boundary that refuses. Text that only asks a model to behave is the weakest option and comes last.

Older plans and the 2.1 to 2.8 delivery notes are in [docs/archive](docs/archive/roadmap-2.1-to-2.8.md).
