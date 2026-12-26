# Upgrading Pantheon

[Português (Brasil)](UPGRADING.pt-BR.md)

Pantheon is one npm package loaded as an OpenCode plugin, so upgrading is a
single host command — there is no installer to re-run, no files to copy, and no
generation selector. Supported host versions and evidence are in
[Compatibility](COMPATIBILITY.md); this page describes the actions.

## Upgrade

```bash
opencode plugin update pantheon-opencode
```

The same action is available interactively in `/pantheon-settings` → **Updates**.

- `opencode plugin check` is an update check: it reports whether a newer
  version exists for the configured package targets (it does not validate
  that a plugin loads); `opencode plugin list` shows registered package
  plugins — a path-plugin entry may not appear there.
- `opencode plugin update` with no target updates every outdated package plugin.
- The new version is loaded on the next OpenCode start. Restart if the current
  process still reports the old version in `/pantheon-settings` → **About**.

How a target updates depends on how it was added:

| Registered as | Upgrade behavior |
|---|---|
| Bare name (`pantheon-opencode`) | Stays on the installed version until you run `opencode plugin update`. |
| Exact version (`pantheon-opencode@2.5.2`) | Pinned; it never moves on its own. |
| `@latest`, a range, or a Git branch | Auto-updates on startup and every 24 hours. |

## What runs automatically

Two entry points perform the same one-time work — the package's `postinstall` and
the plugin's `setup()` — through
`ensureLegacyStoresMigratedOnce(..., { cleanCopiedInstallArtifacts: true })`:

- **Legacy stores are migrated once.** An existing `.pantheon/` store from an
  older line is adopted in place; the migration is stamped so a later start does
  not repeat it.
- **CLI-era leftovers are removed** from the OpenCode config directory: copied
  TUI folders, copied agent/command/skill files, and Python `.venv`/`.py`
  artifacts from the retired copy-based install. Nothing is copied in their
  place — the plugin serves those surfaces in-process.
- **Failures never fail the install.** The cleanup is best-effort and idempotent;
  a cleanup error is swallowed so the package finishes installing.

A version upgrade also opens the TUI's **What's New** dialog once, and
`/pantheon-settings` → **Changelog** keeps the release highlights.

## `hermes` is now `brontes` (2.10)

Pantheon's backend specialist was renamed so it is not mistaken for
[Hermes Agent](guides/hermes-integration.md), an external product. Its role,
default models and permissions are the same.

The old name keeps working until 3.0:

- `--agent hermes` still runs. The agent list shows only `brontes`.
- A model saved for `hermes` applies to `brontes`. The key is rewritten the next
  time you change a model. If both names are saved, `brontes` wins.
- Step ledger entries, strategy history, board mentions and Pantheon's own
  delegation rules written for `hermes` are read as `brontes`.

Change these yourself, because OpenCode reads them without Pantheon:

- **OpenCode permission rules** that name `hermes`, for example a `deny`. They do
  not match `brontes`, so the rule stops protecting you until you rename it.
- **An `agents.hermes` block** in `opencode.json`. It configures only the old name.
- **A `hermes.md` file** in an OpenCode `agents/` folder. OpenCode loads it as a
  separate, visible agent. Delete an old Pantheon copy; rename an agent of your own.

New background jobs of this agent get aliases such as `bro-1` instead of `her-1`.

## Behavior that changed in 2.10

- **Merging a worker branch needs an approval.** `merge_ephemeral` refuses a branch
  whose current commit was not approved by `verify_ephemeral`. Pass
  `allowUnreviewed: true` to land it anyway; the ledger records that you did.
- **Automatic rollback is more careful.** It runs only when the step recorded every
  changed file. `autoRollback: true` restores the old behavior.
- **The Desktop view needs GUI contract 1.22**, which OpenCode Desktop 2.6.7 has.
  Update Desktop if the Pantheon view does not open.
- **Unused modules are gone**, with the cockpit and About rows that showed them:
  best-of-N, tiered council, A2A, SWE-eval and route validation. No command or tool
  ever ran them. `spawn_ephemeral` with the old `counselor` role now needs
  `readOnly: true` to stay read-only. Code that imported those files from inside the package breaks.

## Behavior that changed in 2.11

- **Permission rules now cover Pantheon's tools.** `edit` rules apply to `hashline_edit`
  and `ast_rewrite`, `shell` rules always apply, and `pantheon_agent_forge` asks before
  creating or removing an agent. With `edit: deny`, those tools now stop.
- **Code Mode paths have a namespace.** Call `tools.memory.store(...)`, not
  `tools.memory_store(...)`. Tool ids and permission rules stay the same.
- **Agents load only their own skills.** You can still invoke any skill. To give one back
  to an agent, add a `skill` allow rule for it in your config.
- **The decision router file becomes version 3** the next time it is saved. If you go back to
  2.10, it reads that file as disabled and you have to configure the router again.

## Behavior that changed in 2.13

- **`@zeus` does the work.** He used to hand everything out. Now he reads, edits and runs
  commands himself, and calls another agent for large independent parts, a plan or a
  review. To be asked before each edit, add to your `permissions` for `zeus`
  `{ "action": "edit", "resource": "*", "effect": "ask" }`; the same works with `shell`.
- **Risky changes go to `@themis`.** When a change touches stored data, an API, access or
  secrets, the plugin tells `@zeus` to call her. With the plugin option `review` set to
  `"self"`, he reads the change again instead.
- **Command output is shorter.** The lines of passing tests are left out. Set the plugin
  option `lean_results` to `false` to keep them.
- **`@athena`, `@themis` and `@iris` no longer edit source.** They
  were always described as read-only, but OpenCode was never told. Now it
  refuses. `@iris` can still write in `.pantheon/` and
  `docs/adr/`. If you relied on one of them editing files, ask `@zeus`, or allow `edit` for that agent in your own `permissions`, which
  still win.
- **`@iris` and `@themis` cannot write source through the terminal either.** `@iris`
  runs `git`, `gh` and commands that only read, such as `head` and `grep`. `@themis`
  runs any check, but not formatters that rewrite files or git commands that change
  the tree. To give `@iris` another program, allow it for that agent in your own
  `permissions`, for example `{ "action": "shell", "resource": "npm *", "effect": "allow" }`.
- **A Deepwork task is done only with proof.** Marking it `done` is refused while a
  dependency is open or a criterion has no evidence. In new plans, no task starts
  until each `done_when` goal has a task, set with `covers`. Plans you already have
  keep going without that. See [A project in phases](guides/big-project.md).
- **Deepwork writes in your language.** `PLAN.md` and its messages follow the language
  in the Pantheon settings, and are in English when nothing says otherwise.
- **Agents see only the tools of their role.** Image and video tools stay with
  `@aphrodite`; sessions, worktrees, scheduled jobs, costs, presets
  and agent creation stay with `@zeus`. Storing memory stays with `@zeus` and `@iris`.
- **26 skills became 17.** `fast-path-execution` and `auto-continue` are in
  `agent-coordination`; `test-slicing` in `tdd-with-agents`; `verification-planning` in
  `spec-driven-development`; `security-hardening` in `code-review-checklist`;
  `incremental-implementation` in `git-workflow-and-versioning`. Pantheon's own tools still
  accept the old names, but OpenCode's `skill` tool and permission rules need the new ones.
  `session-goal`, `loop-engineering` and `context-compression` are gone: OpenCode's `/goal`
  and compaction do that work. An override for `skill-auto-continue` no longer applies; use
  `skill-agent-coordination`.
- **What OpenCode already does is gone from Pantheon.**

  | Removed | Use instead |
  |---|---|
  | `/pantheon-focus` (`/focus`) and the `goal_*` tools | `/goal <objective>`, from OpenCode |
  | `/pantheon-model` and `pantheon_model` | `/pantheon-settings` → **Models**, or `agents.<id>.model` in `opencode.json`; `opencode models` lists the catalog |
  | `pantheon_worktree` | OpenCode's own worktrees; Pantheon's workers still get one each |

  The models you chose per agent keep working. Saved goals stay in `.pantheon/`, and the
  [MCP server](MEMORY.md#manual-session-goals) still reads them.
- **Options that did nothing are gone.** `background_delegation` and `platforms` in
  `routing.yml`, and `policy.json`, were never applied. Schedules with an event (`on`)
  never fired; they are still listed, and cron schedules still sync with OpenCode's
  automations.
- **One option in place of the decision layer.** The Risk Filter (J1), Smart Routing by
  type of decision, automatic command suggestions and the local selector are gone. What
  is left is one optional model that the agents ask, picked in `/pantheon-settings` →
  **Decisions**. A model you had already picked keeps working.

  | Removed | Use instead |
  |---|---|
  | `PANTHEON_J1_RISK_SCORE`, `PANTHEON_J1_ENFORCE_THRESHOLD` | OpenCode's `permissions`: `{ "action": "shell", "resource": "git push *", "effect": "ask" }` |
  | `PANTHEON_J3_ESCALATION`, `PANTHEON_P7_LOOP`, `PANTHEON_P8_GUARDRAIL`, `PANTHEON_LOCAL_DECISION_ROUTER`, `PANTHEON_COMMAND_AUTOSUGGEST`, `PANTHEON_JEV_AUTO_ROLLOVER` | Nothing: they no longer do anything, and a new month opens by itself |
  | One model per type of decision (`routes`) | The one in **Decisions**; the old entries are ignored |
  | `pantheon_local_decision`, the export `pantheon-opencode/local-decision-router` | Nothing replaces them |
  | The override `gate-j1-risk-gate` | Delete it; Diagnostics lists it as unknown |

- **The first use needs no command.** Picking a model turns it on, with a limit of US$ 5 a
  month and US$ 0.10 a question. The limit in **Autonomy** is now one for everything: saving
  it also replaces limits you had set per provider or model.
- **You can pause and stop.** In the cockpit, `p` pauses and `s` stops everything. A step
  whose OpenCode closed is now **interrupted**, not "in progress" forever, and one you
  stopped is **cancelled**. Going back to 2.12 shows both as unknown.
- **Messages carry the real sender.** `pantheon_board` ignores `from` when OpenCode says
  who is calling.
- **Only the agent you talk to asks you.** A subagent hands its open question back to
  the agent that called it, usually `@zeus`, and that agent asks. Opened directly, any
  agent can still ask.
- **Your yes to a blocked edit now counts.** It releases that exact edit for 15
  minutes. A no, or no answer, keeps it blocked.
- **`read`, `grep`, `glob` and `webfetch` are no longer cut by Pantheon.** A `read` of over
  200 lines used to arrive as 60. OpenCode's own limits still apply (2,000 lines or
  50 KB a page). A `context_sandbox` block in the plugin's options brings the cut back.
- **`read` shows line refs only in sessions that use `hashline_edit`.** The plugin
  option `read_tags` (`auto`, `always`, `off`) changes that.
- **Worker limits are enforced.** Up to 4 subagents run at the same time in a
  conversation, and a subagent cannot open another. Set `PANTHEON_MAX_WORKERS`
  (1 to 32, or `0` for no limit) to change it, and `PANTHEON_MAX_MISSION_COST_USD`
  to stop new ones above a cost.
- **Refused work changes hands.** After `@themis` refuses two repairs of the same work,
  it goes once to a worker that has not touched it, with the cause traced first. If that is
  refused too, you decide.
- **A merged worker branch is tested.** `merge_ephemeral` repeats the recorded checks on
  the merged files and undoes the merge when one fails. `PANTHEON_MERGE_CHECK=off` stops
  it, and any single command, such as `npm test`, replaces what it runs.
- **`ownedFiles` and `forbiddenFiles` are enforced.** A worker that edits outside
  its files is refused, and two workers cannot own the same file.
- **`pantheon_board(action="status")`** returns `workers` instead of `activeJobs`.
- **"Swarm" is now "Team".** The default channel of `pantheon_board` is `team`.
  Messages and threads saved under `swarm` appear in `team`, and calls that still
  ask for `swarm` reach the same conversation.
- **The stall event is `worker:stalled`.** Saved schedules that use
  `swarm:stall:detected` keep working.
- **`.pantheon/board/state.json` is no longer written.** You can delete it.
- **The dashboard changed.** The pages are Overview, Team and Steps, and events,
  traces and audit are behind `v`. See [Terminal](screens/terminal.md).

Details of the limits are in [environment variables](reference/env-vars.md#parallel-workers).

## The Python servers are gone (2.13)

The old Python MCP servers (`memory_mcp.py`, `mcp_persistence.py`, `code_mode.py`,
`mcp_resources.py`, `pantheon_vision.py`) are no longer in the package, so Pantheon needs no
Python at all. The plugin has had the same tools since 2.8.

- **In OpenCode there is nothing to do.** Pantheon removes its old Python entries from your
  config, as before. Memories, checkpoints and goals from the old databases are read into
  `.pantheon/memory/memory.db`.
- **In another MCP client**, or if an entry points at one of those files, change its command:

  ```json
  { "command": ["node", "<installed>/src/mcp/pantheon-mcp-server.mjs", "--server", "pantheon-memory"] }
  ```

  Argument names differ from the Python servers; see
  [Node bridge signatures](mcp-tools.md#node-bridge-signatures). The memory-bank and
  evaluation resources, and `vision_ocr` and `vision_analyze`, have no replacement there.
- **Your code-mode scripts stay.** Only an unchanged copy of a helper Pantheon shipped is
  cleaned up. Up to 2.12 the cleanup could delete every `.py` and `.sh` file in
  `.pantheon/code-mode/`.
- **An old database that cannot be read is kept**, renamed to `<name>.unmigrated`. Before, it
  was deleted, and a checkpoint of the Python server was enough to make that happen.
- `PANTHEON_USE_PYTHON_MCP` and `PANTHEON_MEMORY_MAX_ENTRY_BYTES` have no effect.

## The goal loop is gone (2.11)

Pantheon no longer has its own goal loop or idle todo
continuation. On OpenCode 2.x neither ever continued a session.

- **Use OpenCode's `/goal <objective>` instead.** `pause`, `resume` and `clear`
  control it. See [Working until a goal is met](opencode.md#working-until-a-goal-is-met).
- **Nothing to change in your config.** An old `options.goal_loop`, a
  `gate-idle-todo-enforcer` override and `PANTHEON_TODO_ENFORCER` are ignored. You
  can delete them. `doctor` warns about the override until you do.
- **The `goal_*` tools** stayed until 2.13. They recorded a goal; they did not continue
  the session.
- Old `.pantheon/goals/<sessionID>.json` files are left in place and not read.

## The 2.3.0 floor

`src/pantheon/install-guard.mjs` declares two floors:

| Constant | Value | Meaning |
|---|---|---|
| `MIN_SUPPORTED_PANTHEON_VERSION` | `2.3.0` | First package version that ships the V2-only shape: the `./tui` export (the TUI moved inside the package in 2.3.0), the V2 agent roster, and the `src/plugin` entry the OpenCode 2.x loader registers. |
| `MIN_SUPPORTED_HOST_VERSION` | `2.0.0` | First supported OpenCode host. |

The guard inspects the package that is **currently executing**, once per
`setup()`, and is silent on the happy path. When it fails, `setup()` throws a
message that names the loaded version, what is missing (`./tui` export, V2 agent
roster), the loaded host version, and the fix:

```text
Pantheon 2.3.x required but pantheon-opencode@<old> is loaded.
Fix: pin "pantheon-opencode@2.3.0" (explicit version, not @latest) in
~/.config/opencode/opencode.json, remove ~/.cache/opencode/npm/pantheon-opencode@*
and restart OpenCode.
```

**Coming from a package older than 2.3.0:** the old package's own code runs, so
this guard cannot fire retroactively. The recovery is the fix above — register an
exact version at or above `2.3.0`, clear the old cache copy, and restart. Do not
keep a bare `@latest` target while diagnosing; pinning makes the loaded version
unambiguous.

## Rollback by pinning

There is **no downgrade command and no restore command.** The only rollback path
is to re-register an exact version:

```bash
opencode plugin add pantheon-opencode@<previous-version>
```

That replaces the configured target with the pinned version. The reverse move is
the same command with the newer version, or a bare name plus
`opencode plugin update`. A rollback changes **the plugin version only** — it is
not a data rollback: `.pantheon/` stores stay where they are, and the one-time
migration is stamped so it does not run again for the same workspace. Copy
`.pantheon/` yourself before upgrading if you may need the pre-upgrade data.

## Verify after upgrading

1. `opencode plugin list` shows `pantheon-opencode` at the expected version.
2. `/pantheon-settings` → **About** reports the running version and the surfaces
   the plugin registered; → **Diagnostics** reports drift and legacy artifacts.
3. From a repository checkout, `npm run doctor` (or `node scripts/doctor.mjs`)
   validates the tree it is pointed at.
4. `/pantheon-audit` confirms the tool surface works end to end.

## Where to read what changed

- **[Changelog](https://github.com/ils15/pantheon-opencode/blob/main/CHANGELOG.md)**
  — version-by-version detail.
- `/pantheon-settings` → **Changelog** and **Updates** — the in-app views of the
  same information plus the current update state.
- [Installation](INSTALLATION.md) — install, configure, verify, and remove.
- [Compatibility](COMPATIBILITY.md) — the supported host family, the known-broken
  exception, and the host gate.
