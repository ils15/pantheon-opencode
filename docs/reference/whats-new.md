# The What's-new TUI window

When the Pantheon version changes since the last TUI start, the OpenCode 2.x TUI
shows an automatic, one-time, dismissable **"O que há de novo — Pantheon `<version>`"**
dialog listing the curated `### 🆕 What's New` highlights for that version from
`CHANGELOG.md` (with H3 fallback if absent; wrapped and paginated to fit the
dialog). Dismiss it with `esc` or `q` (or `OK, Got it`); the version is then
recorded and the window never appears again until the next version — including
downgrades, which also count as a change.

To browse release notes or check for newer versions anytime, open
`/pantheon-settings` and switch to the **Updates** or **Changelog** tab (there
is no separate `/pantheon-whats-new` slash command).

## Where the seen-version lives

`<configDir>/.pantheon/whats-new.json`, next to the other OpenCode-level
Pantheon state (`install-state.json`, the active-preset file). `<configDir>`
resolves like the rest of Pantheon's OpenCode-level state: `$XDG_CONFIG_HOME/opencode`,
then the legacy `~/.opencode` when that is what exists. The file is one small
JSON document written atomically (unique temp file + rename):

```json
{ "seenVersion": "1.6.3-beta.4", "updatedAt": "2026-11-04T12:00:00.000Z" }
```

## Re-showing a window

The window is keyed by version, not by a flag, so there is nothing to toggle in
the configuration:

- **Re-show the current version's window:** delete the state file (or remove
  the `seenVersion` field) and restart OpenCode:

  ```bash
  rm ~/.config/opencode/.pantheon/whats-new.json
  ```

- **Never show it again for this version:** dismiss it once (`esc`/`q`), or
  pre-seed `seenVersion` with the running version.

## Failure behavior

The window is a nicety and fails open everywhere: a missing or corrupt state
file reads as "never seen" (the window may show), a failed write is silent, and
a missing or unreadable `CHANGELOG.md`, an unknown version, or a section with
no bullets all mean the window simply does not show. Nothing here can block or
break TUI startup. The window lives in the compiled TUI bundle (`dist/tui.js`),
and `/pantheon-settings` exposes the full **Updates** & **Changelog** views on
demand. `CHANGELOG.md` is read from the installed plugin package so the window
can display release notes offline.
