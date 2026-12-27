# What's new

## 2.13.2

- **The team works from `build`.** You can call specialists and start parallel work. See where the previous version stalled on [the 3D Solar System](../gains/solar-system.md) and how review caught problems with the camera and the guided tour.
- **Limits for 16 providers.** The [sidebar](../screens/terminal.md#the-sidebar) and dashboard show usage and time until reset for accounts you already connected to OpenCode.
- **Appearance settings are saved again.** You can turn off provider queries in `/pantheon-settings`.

## 2.13.1

- **Pictures reach the model.** A model that sees images now looks at them itself. Before, Pantheon hid them, and drawings and pages took far longer or never came.
- **The decision model works for you.** Turned on, it looks at [every finished change](../guides/review.md#a-second-look-at-every-change) and asks for a review when it sees a risk. Before, nothing called it.
- **Any decision model.** Jev, Gemini Decision and GPT-6 Luna work the same way, and [we compared five](../reference/native-decisions.md#what-we-measured). The screens say "decision assistant".
- **It understands plain questions.** And when it cannot answer, it says why and does not use up your limit.
- **A promise is not an answer.** An agent that stops at "I will build it now" is [told to do it](../reference/messages.md#the-work-was-announced-not-done).
- **Fewer false alarms.** `@themis` is not blocked by harmless commands, and a commit does not ask for a second review.

## 2.13

- **A calmer dashboard.** It opens on what needs you. The rest comes after.
- **Limits that hold.** At most four agents at once, one owner per file and an alert when someone goes quiet.
- **Zeus does the work.** It calls other agents only when they add something, and `@themis` reviews what is risky. In our test, each correct job cost 36% less than before.
- **Less text per message.** Each agent carries from 39% to 61% less, and a file is read in one go. See [the numbers](../gains/measured.md).
- **Roles that hold.** Who plans, reviews or searches does not edit your code, and only the agent you talk to asks you.
- **Done means proven.** A step needs proof, and every goal needs a step.
- **Pause and stop.** Hold the team or stop everything from the dashboard. What was changed stays.
- **Reserve models.** If the provider goes down, the work can [go on with another](../guides/models-and-cost.md). Off by default.
- **Large projects.** The code map covers the whole project, not the first 500 files. In one with 21,000 files, a search by structure takes one second; before, it froze OpenCode for 14.
- **Notes out of Git.** The `.pantheon/` folder stays [out of your commits](../reference/files.md) by itself.
- **Pull requests.** Pantheon reads the failures and the comments and `@zeus` works through them.

Some commands left, because OpenCode already does the same. See [Upgrade](upgrade.md).

## 2.12 and older

The detailed list of every version is in the [CHANGELOG](https://github.com/ils15/pantheon-opencode/blob/main/CHANGELOG.md), and the packages are on the [releases page](https://github.com/ils15/pantheon-opencode/releases).
