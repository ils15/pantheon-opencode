# Pantheon Roadmap

What is being worked on and what comes next. What already shipped is in the [CHANGELOG](CHANGELOG.md), supported hosts are in [Compatibility](docs/COMPATIBILITY.md), and packages are on the [releases page](https://github.com/ils15/pantheon-opencode/releases). No dates are promised here.

## 2.14.0 — Autonomy and integration

Track the [single 2.14.0 milestone](https://github.com/ils15/pantheon-opencode/milestone/2) on GitHub. Keep 2.13.4 stable during development. Each workstream can merge independently after review and CI. Publish once after integrated validation. No date is set.

| Workstream | Issues | Evidence for release |
|---|---|---|
| Delegation and model selection | [#583](https://github.com/ils15/pantheon-opencode/issues/583), [#587](https://github.com/ils15/pantheon-opencode/issues/587) | Effective model and provider checked before dispatch, with direct, coordinated and planned execution covered |
| Mission state and memory | [#604](https://github.com/ils15/pantheon-opencode/issues/604), [#586](https://github.com/ils15/pantheon-opencode/issues/586) | Pause, cancel and resume across worktrees without duplicate writes or lost steps |
| Team Work | [#705](https://github.com/ils15/pantheon-opencode/issues/705), [#706](https://github.com/ils15/pantheon-opencode/issues/706) | One reviewed commit, safe recovery on conflict, verified steps closed exactly once |
| External agents | [#708](https://github.com/ils15/pantheon-opencode/issues/708) | Separate live handoffs for Hermes Agent, Claude Code and Codex through OpenCode |
| Cost and scale | [#537](https://github.com/ils15/pantheon-opencode/issues/537), [#648](https://github.com/ils15/pantheon-opencode/issues/648), [#709](https://github.com/ils15/pantheon-opencode/issues/709) | Matched single-agent and team runs, review quality, browser discovery, long tasks and projects over 32 files |
| Terminal and Desktop | [#605](https://github.com/ils15/pantheon-opencode/issues/605), [#588](https://github.com/ils15/pantheon-opencode/issues/588) | Real Desktop and terminal checks for navigation, cost, model and blocking reasons |
| Architecture | [#608](https://github.com/ils15/pantheon-opencode/issues/608), [#643](https://github.com/ils15/pantheon-opencode/issues/643) | Review existing guarantees, remove duplication and test refactored modules |
| Live scenario | [#707](https://github.com/ils15/pantheon-opencode/issues/707) | Four real workers, independent review, integrated Solar System and browser results |
| Documentation and release | [#710](https://github.com/ils15/pantheon-opencode/issues/710) | Clean install, upgrade, bilingual guides and screenshots, full CI and package verification |

### How to deliver the milestone

1. Select an open issue. Check what already works against the stable release, especially for the older research and architecture checklists. Link the implementation branch and PR to the issue.
2. Run independent workstreams in parallel. Build batch integration ([#705](https://github.com/ils15/pantheon-opencode/issues/705)) before automatic completion ([#706](https://github.com/ils15/pantheon-opencode/issues/706)), then exercise both with four workers ([#707](https://github.com/ils15/pantheon-opencode/issues/707)). Use the shared mission state ([#604](https://github.com/ils15/pantheon-opencode/issues/604)) to verify recovery.
3. Record the test command, result and independent review in each PR. Keep simulated and live results separate. Use the milestone to track open work and the changelog to describe delivered behavior.
4. Use [#710](https://github.com/ils15/pantheon-opencode/issues/710) for the final decision. Resolve failed checks before cutting the release. Close the milestone after verifying the published package, documentation and archive.

## Released: 2.13

- **`@zeus` does the work** and calls other agents only when they add something; `@themis` reviews what is risky.
- **New screens** in the terminal and in OpenCode Desktop, with pause and stop, and what needs you at the top.
- **Limits that hold:** how many agents run at once, which files each one owns and what each role may do are checked in code.
- **Large projects:** the code map covers the whole project, and searching it does not freeze OpenCode.
- **A new wiki** in English and Portuguese.

## Next, by gain

1. **A lighter review that catches as much.** In [everyday jobs](docs/gains/bakery.md) the review took almost 4 of the 9 minutes of an API and half of its cost, and it also caught a customer who could become staff, a hole that three of four APIs made by one agent alone have. We tried three changes that made it lighter, and with them [a customer became staff again](bench/everyday/PLAN.md#what-came-out), so they stayed out. Next: have a check, and not only a reader, look for that hole. Then let each agent think as much as its role asks. The effort written for each one does not reach the model on OpenCode 2.6. [#648](https://github.com/ils15/pantheon-opencode/issues/648)
2. **Long work in large projects.** The paid tests stop at 32 files, and a small database migration still fails most of the time, with Pantheon or without it. Telling the agents what to look for [was not enough](docs/gains/measured.md#a-fix-that-did-not-go-in). Test hours of work, larger projects and work split in three or more parts, and get that migration right. [#648](https://github.com/ils15/pantheon-opencode/issues/648)
3. **The real Desktop app.** The [native Desktop 2.6.7 rehearsal](docs/internal/2.14.0-integration.md#native-desktop-follow-up) covered permissions, tabs and opening a child session. Repeat it on the release candidate and finish localizing notices. [#605](https://github.com/ils15/pantheon-opencode/issues/605)
4. **One record for the plan and its steps.** Deepwork and the ledger now find the same project root in linked worktrees. Finish projecting live step state to both interfaces and reconcile pending batches when resuming there. [#604](https://github.com/ils15/pantheon-opencode/issues/604)
5. **Tell the agents where the browser is.** In 16 runs with a screen, Pantheon spent 81 commands looking for one, and one agent alone 93. Browser discovery now caches a validated local path. Measure the result on a longer workflow. [#648](https://github.com/ils15/pantheon-opencode/issues/648)
6. **Screens.** The home screen was checked at 50 columns. The `d` shortcut opens and closes the plan. Repeat the narrow layout check on the candidate. [#605](https://github.com/ils15/pantheon-opencode/issues/605)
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

The [integration record](docs/internal/2.14.0-integration.md) covers the four reviewed branches, the resulting Git commit and the passing browser checks. The local rehearsal used real Git and replayed review decisions tied to the approved commits.

- **Batch integration.** #705 shipped the shared preview and single-commit apply to the development branch. Overlap, changed approvals and failed checks are exercised by the Git fixtures.
- **Automatic completion and recovery.** #706 now has ledger recovery after a post-merge crash and a guard against relaunching pending members. Screen controls and installed-host recovery are still being validated.
- **External handoff.** The structured response reader was tested with all three clients. Finish and record the independent branch handoff, review and integration for each in #708.

## Known gaps

- The acceptance test against a real host (`PANTHEON_ACCEPTANCE_HOST=1`) is run by hand. CI runs the in-process mode.
- Repeat the native Desktop validation on the final release package.
- The npm `beta` and `next` tags are moved by hand when the registry refuses the automatic move.

## How a proposal gets in

A change earns its place when it alters behavior through something that runs and can fail: a test, a static check, a verified receipt or a boundary that refuses. Text that only asks a model to behave is the weakest option and comes last.

Older plans and the 2.1 to 2.8 delivery notes are in [docs/archive](docs/archive/roadmap-2.1-to-2.8.md).
