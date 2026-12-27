# What leaves your computer

Pantheon has no server and no account, and sends us nothing. Your plans, memory and logs are files in your project.

What you write and the code the agents read go to the provider of the model you chose, as in any OpenCode conversation. Pantheon does not change that: more agents means more conversations with that same provider.

## What Pantheon does by itself

Two requests say nothing about you or your project, and one asks your own providers:

- **The number of the newest version, from npm.** When OpenCode opens, at most every 6 hours. There is no option to turn it off.
- **The public price list, from models.dev.** It is used to show the cost. `PANTHEON_COST_OFFLINE=1` turns it off.
- **[How much of your limit is used](../tui-quota-providers.md), from each provider you are signed in to.** Your login goes only to the provider it belongs to, as when you use it. `/pantheon-settings` → **Appearance (TUI)** → **Provider limits** turns it off.

## What only happens if you ask or turn it on

- **[Images](../guides/images.md).** When your model does not see pictures, the picture goes to the model you chose for that.
- **[Decision model](../screens/settings.md#turn-on-the-decision-model).** The question, with a summary of the case, goes to the provider you picked. Before each answer, so do the names of the changed files and the changed lines, without what looks like a secret. Off by default, and [that check has its own switch](../guides/review.md#a-second-look-at-every-change).
- **[Search by meaning](../concepts/memory.md#how-the-search-works).** The text of the memories goes to a provider. Off by default, and it needs two variables.
- **Looking for a new skill.** The words of the search go to the public skill catalogs and to GitHub.
- **[Fixing a pull request](../guides/review.md#fix-a-pull-request).** Pantheon reads it on GitHub with your own `gh`, already signed in.
- **Traces for your own monitoring.** The times and names of the steps go only to the address you write in `PANTHEON_OTEL_ENDPOINT`.

## What stays in the project

Everything is in `.pantheon/`, which Pantheon [keeps out of Git](../reference/files.md):

- **Plans, steps and messages between agents:** what was asked, who did it and the proof.
- **Memory:** what you asked it to remember. It is not encrypted, so do not save passwords.
- **Logs:** the time and the name of each tool used, not the text of the conversation. OpenCode keeps the conversation, in its own folder.

To delete everything, close OpenCode and remove the folder, or use `/pantheon-settings` → **Updates** → **Purge Pantheon data**.

## Before you use it at work

- Check whether your company allows the provider you chose to receive its code.
- For what can never run alone, such as a `git push`, write a [rule in `permissions`](../concepts/limits.md#dangerous-commands).
- Found a security problem? Tell us [in private](https://github.com/ils15/pantheon-opencode/security/advisories/new), not in an issue.
