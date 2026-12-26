# Install

One command installs Pantheon for all your projects. Nothing is copied into them.

## What you need

| Program | Version | Note |
|---|---|---|
| OpenCode | 2.x | Except 2.0.22, which does not work with Pantheon. |
| Node.js | 26.3 or newer | If it is older, npm warns `EBADENGINE`. |
| Git | any recent one | 2.38 or newer to preview a merge without touching your files. |

## Install it

```bash
opencode plugin add pantheon-opencode
```

Close and open OpenCode. Plugins load only at the start.

## Check it

1. The sidebar shows **Pantheon** and the version.
2. When you type `@`, the eight agents show in the list.
3. `/pantheon-settings` → **Diagnostics** shows no warning.

![OpenCode home screen with Pantheon active](../assets/live/home.svg)

*Captured from OpenCode 2.6.7.*

## Its notes stay out of Git

Pantheon saves plans, memory and logs in the project's `.pantheon/` folder, and adds that folder to `.git/info/exclude`, so it never enters a commit by accident. Your `.gitignore` is not changed. [How to commit part of it](../reference/files.md).

## Make `@zeus` the default

OpenCode opens with its own agent. For your messages to go to `@zeus` without writing the name, add this line to `opencode.jsonc`:

```json
{ "default_agent": "zeus" }
```

## In one project only

The command above applies everywhere. To use Pantheon in a single project, skip the command and write this in that folder's `opencode.jsonc`:

```json
{ "plugins": [{ "package": "pantheon-opencode", "options": {} }] }
```

## Choose how it updates

| What you install | What happens next |
|---|---|
| `pantheon-opencode` | Stays on the installed version until you run `opencode plugin update pantheon-opencode`. |
| `pantheon-opencode@2.12.0` | Stays pinned to that version. |
| `pantheon-opencode@latest` | OpenCode updates it on start and every 24 hours. |

## Windows and WSL

Windows and the Linux inside WSL each have their own OpenCode, Node and settings. Install Pantheon in each one, and do not share the configuration folder between them.

## Remove

```bash
opencode plugin remove pantheon-opencode
```

This removes the plugin and keeps your data. To delete plans, memory and logs as well, first use `/pantheon-settings` → **Updates** → **Purge Pantheon data**.
