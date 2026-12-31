![Pantheon for OpenCode](docs/assets/brand/pantheon-banner.png)

# Pantheon

Pantheon is an [OpenCode](https://opencode.ai/) plugin with 8 agents. You make a request to `@zeus`, who does the work, calls a specialist only when it helps, has risky changes reviewed, and brings to you only what needs your decision.

[Wiki](https://ils15.github.io/pantheon-opencode/) · [Português](README.pt-BR.md) · [What's new](CHANGELOG.md) · [MIT License](LICENSE)

![Terminal dashboard: what needs you, who is working and how many steps are done](docs/assets/screens/terminal-overview.png)

[2.13.2](docs/help/whats-new.md) shows limits for 16 providers and lets you call the team from `build`. See how Pantheon organized the work in [the 3D Solar System](docs/gains/solar-system.md).

## Start

You need OpenCode 2.x and Node.js 26.3 or newer.

```bash
opencode plugin add pantheon-opencode
opencode
```

Then, in the chat:

```text
@zeus Add CSV export to the reports route, with a test.
```

The walkthrough, with a sample project, is in [Your first task](docs/start/first-task.md).

## What changes in your day

- **A small change stays small.** `@zeus` does it alone, with no plan and no meeting.
- **A big job becomes a plan you approve.** `/pantheon-deepwork` splits it into steps, saves the progress and continues in another session.
- **The reviewer cannot edit.** `@themis` reads the change and runs the tests, but OpenCode refuses any edit it tries.
- **Parallel work without collisions.** Up to four agents at once, and never two owners for the same file.
- **You see what is going on.** The dashboard shows each agent, its task, time and cost, in the terminal and in [Desktop](docs/screens/desktop.md).

In development, [Team Work](docs/guides/teamwork.md) can check approved branches together and integrate them in one commit. The ledger can finish recording the batch if the process stops after the commit lands.

Already have a branch from another agent? [Register it for review](docs/guides/teamwork.md) with `attach_ephemeral`.

## Who does what

| Agent | Takes care of | Edits code |
|---|---|:---:|
| `@zeus` | Your requests, from reading the code to the tests | yes |
| `@athena` | Plans and architecture | no |
| `@apollo` | Finding things in the code | no |
| `@brontes` | Server, terminal and infrastructure | yes |
| `@aphrodite` | Screens and accessibility | yes |
| `@demeter` | Database and migrations | yes |
| `@themis` | Review, tests and security | no |
| `@iris` | Git, releases and project notes | no |

## What it costs

In 2.13 `@zeus` does the work instead of handing it all out. On twelve jobs with a real model, that got the same number right as before (35 of 37) for 36% less per correct job. One agent without Pantheon costs about 10% less than that, and the test has no large job. On [six everyday jobs from zero](docs/gains/bakery.md), one agent alone did better: 23 of 24 ready to use, against 21. [What it shows and what it does not](docs/gains/measured.md).

In 2.13, reading four files in full takes 46% fewer input tokens than in 2.12: from 127,915 to 68,655. Measured on OpenCode 2.6.7 with a simulated model, which shows what is sent and not the quality of the answers. The test and the numbers per agent are in [Measured results](docs/gains/measured.md).

## Read more

| You want to | Read |
|---|---|
| Install, upgrade or remove | [Install](docs/start/install.md) and [Upgrade](docs/help/upgrade.md) |
| Understand how it works | [The path of a request](docs/concepts/request-path.md) |
| Run a job in phases | [A project in phases](docs/guides/big-project.md) |
| Learn the screens, commands and keys | [Terminal](docs/screens/terminal.md) and [Commands and keys](docs/reference/commands.md) |
| Choose models, require an exact delegation route, and limit what you spend | [Models and cost](docs/guides/models-and-cost.md) · [Local review test](docs/gains/measured.md#a-local-check-of-the-bakery-account-policy) |
| Use Hermes Agent, Claude Code or Codex | [Delegate and check the response](docs/guides/other-agents.md) |
| Solve a problem | [Common problems](docs/help/problems.md) |
| Copy ready-made requests | [A small change](docs/guides/small-change.md) and the other [guides](docs/README.md) |
| Track development | [Roadmap](ROADMAP.md) and [2.14.0 milestone](https://github.com/ils15/pantheon-opencode/milestone/2) |
| Contribute | [CONTRIBUTING](CONTRIBUTING.md) |

To cite the project, use the DOI [10.5281/zenodo.22650136](https://doi.org/10.5281/zenodo.22650136).
