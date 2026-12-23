# Platforms

Pantheon runs **only** on [OpenCode](https://opencode.ai). Multi-platform
adapters were removed in v1.0; Claude Code, Cursor, Windsurf, Cline,
Continue.dev, and VS Code Copilot are not supported. This page is an overview
and links out. It does not restate the support matrix — that is
[Compatibility](COMPATIBILITY.md).

## Form factors

OpenCode ships as a terminal TUI (`opencode`), a desktop app, and an IDE
extension. All three share the same `opencode.json` (`plugins: ["pantheon-opencode"]`):

- **CLI (TUI) & Desktop App (Shared backend `./server`):** the canonical agent
  roster, the skills, the server slash commands, the native TypeScript toolset,
  security/edit guardrails, worktree shared `.pantheon/` stores, and GFM/Mermaid
  artifacts work in both.
- **CLI TUI (`./tui`):** the `@opentui/solid` sidebar (`Context`, `Todo`,
  `Dispatch` — clicking **Dispatch** opens the full-width panel), plus the
  interactive TUI commands (`/pantheon-cockpit`, `/pantheon-artifacts`,
  `/pantheon-todo`, `/pantheon-settings`) and automatic one-time **What's New**
  dialog on version upgrades.
- **Desktop GUI (`./gui-experimental`):** Psychoscript GUI plugin folder
  (`src/plugins/tui/gui/plugin.toml` + plain CommonJS `init.js`, `bridge.js`,
  `view.js`, `sessions.js`, `paths.js`; contract `1.22`, so OpenCode Desktop
  2.6.7 or newer; no Electron/SolidJS build step). It
  declares only `network` (GET `/snapshot` on the loopback advisory cockpit
  endpoint, so run the server with `PANTHEON_COCKPIT=1`); the HTTP read-only
  path works with that capability alone. Desktop asks to enable the plugin on
  first run and lists the requested capability. The `pantheon.bridge` server
  RPC is **implemented and registered server-side** in `src/plugin.ts` Phase
  0.6 via `RpcDomain.register` with feature-detect (no-op on old hosts; dispose
  on teardown; methods `snapshot`, `postBoardMessage`, `saveSettings`,
  `runAction`). GUI RPC writes remain disabled by default: they require
  explicit `cockpitRpc: true`, the host `server-rpc` capability (intentionally
  not declared in `plugin.toml` pending real Desktop v2.6.0 validation) and a
  successful bridge probe. `server-rpc` covers only plugin RPC calls; the
  broader `server-write` is never requested. Host `server-rpc` approval is the only RPC gate
  (no Pantheon-level auth; RPC IDs are host-global). Window preferences live in
  the host `Store` (`prefs`); server `saveSettings` persists a separate
  allowlisted copy (`tab`, `locale`, `full`) under plugin storage
  `pantheon.gui.settings` via `context.storage`. Artifacts are Markdown only
  (`.md`/`.markdown`) under `.pantheon/deepwork`, `.pantheon/reports`, and
  `docs/adr` (client `paths.js` + workspace confinement defense-in-depth; the
  server enforces the same roots/extensions and regular files ≤512 KiB).
  Mapped surfaces: `Panel` (**Pantheon
  Cockpit**, read-only tabs **Team & Flow**, **Team Board**, **Runs &
  Subagents**, **Safety & Steps**, **Docs & Plans**, **Settings & Costs**),
  `TitlebarItem` (**Pantheon**), `ComposerPill` (`pantheon.status`),
  `SettingsPage` (**Pantheon**, with `[[settings_search]]` entries backed by
  the host `Store` preference `prefs`), `/pantheon-cockpit`,
  `/pantheon-artifacts`, `/pantheon-settings`, `/pantheon-waiting` commands, and **Pantheon
  Cockpit** / **Diagnostics** dialogs. Writes (board post, workspace settings,
  approval actions) stay disabled until RPC is explicitly opted in, the host
  capability is approved, and the bridge probe succeeds; global config/SQLite/
  process actions are not carried over. A manual validation on **OpenCode
  Desktop v2.6.0** remains pending (only the CLI `opencode v2.6.0` is installed
  here). The legacy
  pre-v2.6 CommonJS/Electron bundle and its tsdown config were removed;
  v2.6.0 ignores that legacy export target and only loads `plugin.toml`.
  Sandbox staging helper: `bash scripts/test-desktop-sandbox.sh --prepare`.
- **Windows:** WSL2 (Linux) is the fully supported environment today; native
  `win32` outside WSL2 currently rejects POSIX `getuid`/`0o077` config guards in
  `pantheon_model` / `pantheon_local_decision` and assumes `/bin/bash` in `shell`.

## Install

Use OpenCode's native plugin manager — one package, zero copied files on disk,
works in any directory:

```bash
opencode plugin add pantheon-opencode
```

Requirements, project scope, version pinning, upgrade, verification, and removal
are in [Installation](INSTALLATION.md).

## Headless cockpit on a VPS (SSH tunnel)

A headless Linux VPS has no terminal sidebar. For that case Pantheon ships an
**opt-in, read-only HTTP cockpit** that serves a reduced view of the same
on-disk artifacts the TUI reads. It is not the TUI and it does not pretend to
be: the payload is the versioned `pantheon.cockpit.v1` envelope, not the TUI
`CockpitSnapshot` type.

### Enable it

```bash
PANTHEON_COCKPIT=1 PANTHEON_COCKPIT_PORT=4747 opencode
```

`PANTHEON_COCKPIT=1` is the only enable switch. Unset or `0` logs
`cockpit disabled` and creates no listener at all. While enabled:

| Variable | Contract |
|---|---|
| `PANTHEON_COCKPIT_PORT` | Integer `1..65535`, default `4747`. `0`, negative, `>65535`, non-numeric, or whitespace-padded (`' 0 '`, `'4747\n'`) is a **fatal startup error** — never an ephemeral port, never a silent disable. The error names the received value and the expected `"4747"` form. |
| `PANTHEON_COCKPIT_HOST` | Must be `127.0.0.1`, `::1`, or `localhost`. Anything else (including `0.0.0.0`) is a **fatal startup error**. `localhost` is bound as `127.0.0.1`. |
| `PANTHEON_COCKPIT_TOKEN` | Optional shared secret. When set, every request must carry it in the `x-pantheon-cockpit-token` header. A whitespace-only value (`' '`, `'\n'`) is a **fatal startup error**: it is a live one-character secret, and trimming it would hide the mistake. |

Only `PANTHEON_COCKPIT=1` enables the cockpit. Any other value — `0`, `01`,
`TRUE`, `true` — disables it and logs a single `cockpit disabled: …` line
naming the rejected value; a configured port is reported as ignored. A port
configured while disabled never opens a socket.

A fatal configuration error aborts plugin setup (D01 keeps it fatal) **and is
printed on the operator's terminal** as
`pantheon: fatal cockpit configuration error [<code>]: <detail>`, in addition
to `.pantheon/logs/hooks.log`. The bound URL is written to that log at startup
(`cockpit listening on http://127.0.0.1:4747 ...`).

### Tunnel from your laptop

The server only accepts loopback connections, so reach it through SSH:

```bash
ssh -N -L 4747:127.0.0.1:4747 you@vps.example.com
```

Then, locally:

```bash
curl -s http://127.0.0.1:4747/healthz
curl -s http://127.0.0.1:4747/            # reduced snapshot
curl -s 'http://127.0.0.1:4747/?full=1'   # opt in to bodies/paths/commands
curl -s -H "x-pantheon-cockpit-token: $TOKEN" http://127.0.0.1:4747/
```

`GET /` and `GET /snapshot` are aliases. `GET /healthz` returns
`{ ok, schema, version, workspaceId, workspaceName }`. `workspaceId` is the
served workspace directory's basename plus a short hash of its absolute path
(for example `my-project-1a2b3c4d`); the absolute path is never exposed. The
same directory always yields the same id, so an operator can confirm that a
tunnel points at the workspace they think.

### More than one Pantheon process on the same VPS

The cockpit binds one loopback port. Two `opencode` processes cannot share it:
the second fails with `EADDRINUSE` and serves nothing, while an SSH tunnel to
the fixed port still reaches the **first** process's workspace. Give each
process its own port and tunnel each port separately:

```bash
# project A
PANTHEON_COCKPIT=1 PANTHEON_COCKPIT_PORT=4747 opencode
# project B
PANTHEON_COCKPIT=1 PANTHEON_COCKPIT_PORT=4748 opencode

ssh -N -L 4747:127.0.0.1:4747 you@vps.example.com   # terminal for A
ssh -N -L 4748:127.0.0.1:4748 you@vps.example.com   # terminal for B
```

A bind failure names the port, says another Pantheon process most likely owns
it, and tells you to set `PANTHEON_COCKPIT_PORT` to a free port. It is written
to the plugin log and to stderr. It never reuses or proxies the other process's
listener. Confirm which workspace a tunnel reaches with `GET /healthz` and its
`workspaceId`.

### What it serves — and what it does not

The envelope is reduced **from on-disk artifacts only**:
`ledger/step-ledger.json` (with S1 readiness: waves, ready, unmet, dangling,
unplaced), the persisted board (`messages.ndjson` / `threads.json`), and the
package version. It carries `kind: "headless"`, `source: "on-disk"`, and
`parity: "not-tui-snapshot"` so the difference is machine-checkable.

It does **not** include live child sessions, bus events, per-session cost or
token counters, session titles, or in-process background jobs. Those require a
running host and are only available in the TUI. Expect the cockpit to lag the
live session and to show only what has been persisted.

A corrupt ledger is reported as `stepsCorrupt: true` with an empty `steps`
array — the same distinction the TUI makes. The cockpit never quarantines or
rewrites the ledger on a read, so the corrupt bytes remain for inspection.

### Redaction

Default mode (`GET /` or `GET /snapshot`) does not "filter" free text — it
**omits it entirely** and leaves only a length:

| Removed by default | Replaced by |
|---|---|
| `steps[].objective` | `steps[].objectiveLength` |
| `steps[].cascadeReason` | `steps[].cascadeReasonLength` |
| board `goal` (threads, channel headers, messages) | `goalLength` |
| board `workstream` (threads, channel headers, messages) | `workstreamLength` |
| board message `body` | `bodyLength` |
| `mutatedFiles`, `verificationCommand`, `reproductionCommand`, `receiptId`, `baselineTree`, `baselineRef`, `ephemeral`, `sessionID`, cost/token counters | omitted |
| board message `ephemeral` | omitted |

Free text is **omitted, not scrubbed**. Agent-written objectives, cascade
reasons, goals, workstreams and message bodies are unbounded channels: they
routinely contain absolute paths, complete command lines and pasted
credentials (`sk-live-…`, `--token=…`), and no pattern-based scrubber can be
proven complete over arbitrary prose. Default mode therefore carries none of
that text; a length cannot be turned back into a path or a secret. Structured
identifiers (step keys, agent names, state, dependency keys, counts, tags and
timestamps) remain because they are the operator signal and are not
agent-authored prose.

`?full=1` returns every one of those fields verbatim. Treat it as sensitive:
objectives, cascade reasons, board bodies and verification commands can all
contain secrets.

### Threat model

- **Loopback is the boundary.** The cockpit authenticates no user and has no
  multi-tenant model. Anyone who can reach the loopback port — including any
  other local user or process on the VPS — can read the snapshot.
- **SSH is the transport.** The tunnel encrypts the traffic and reuses your SSH
  identity; do not expose the port through a reverse proxy or a firewall rule.
- **DNS rebinding is rejected.** The `Host` header must name `127.0.0.1`,
  `localhost`, or `[::1]` for the bound port; anything else gets `421
  Misdirected Request` with an empty body.
- **No write surface.** Only `GET` and `HEAD` are routed; every other *routed*
  method is `405`. A `CONNECT` never reaches the handler — Node's HTTP parser
  closes the socket before routing — so it is a closed connection, not a `405`.
  There are no CORS headers, so a browser cannot read responses cross-origin.
- **No caching.** Every response is `Cache-Control: no-store` with
  `X-Content-Type-Options: nosniff`.
- **The token is defence-in-depth, not the boundary.** Loopback plus the SSH
  tunnel is the boundary. The token protects against a local process that can
  reach the port but does not know the secret; it is compared in constant time
  against the header value.
- **Read-only.** The cockpit performs no git operations, no board writes, and
  no ledger writes, so `push --mirror`-style repository operations are not
  reachable from it.

An operator on a VPS can inspect persisted step readiness and board summaries
through the tunnel. They cannot post to the board, mutate the ledger, spawn or
stop workers, read live cost/token telemetry, or reach the repository.


## Configuration

OpenCode reads `opencode.json` (or `opencode.jsonc`) from the global config
directory (`~/.config/opencode/`) or project root.

`default_agent: zeus` and `permission.skill` are not set for you: the retired
installer filled them in when absent, and no shipped code replaces that step
(see [Compatibility](COMPATIBILITY.md)). Write both by hand if your config
needs them. Contributors who keep a project-level `opencode.json` for their
own sessions should leave it untracked.

Agent definitions live in `src/agents/*.md` (loaded natively by the plugin); do
not maintain duplicate manual copies under `.opencode/agents/` unless you
intentionally override an agent locally.

## File locations

Runtime state created on demand in any project or linked worktree (main repo
`.pantheon/` is shared automatically across git worktrees):

```text
your-project/
└── .pantheon/
    ├── memory/memory.db      # FTS5 memory, checkpoints & goals
    ├── codemap/codemap.db    # structural symbol & relation index
    ├── ledger/step-ledger.json
    ├── deepwork/<slug>/PLAN.md
    └── reports/
```

`ledger/step-ledger.json` (`version: 1`) records one entry per step:
`state` is `pending | in_progress | done | blocked | rolled_back`, plus optional
`dependsOn`, `blockedBy`/`cascadeReason`, `verificationAttempts`,
`verificationFailures`, `ownedFiles`, `forbiddenFiles`, orchestration cost
(`hops`, `tokensIn`/`tokensOut` — `null` tokens mean the host reported no usage,
not zero cost), and `ephemeral` metadata.
`pending` means prerequisites are still open. A step is *ready* when it is
`pending`, declares at least one dependency, and every dependency is `done`;
`pantheon_step_ledger(action="status")` returns that as `graph.ready` with the
parallel launch `waves` and the `unplaced` steps that can never launch. Every
baseline is anchored under `refs/pantheon/step-baselines/<stepKey>` so Git GC
cannot prune a live checkpoint, and a pruned baseline is reported as
`baseline_missing` instead of rolling back nothing. The lock file
(`.pantheon/ledger/.step-ledger.lock`) carries an owner token so concurrent
writers are safe, and a corrupt ledger is moved aside as
`step-ledger.json.corrupt.<ts>` — see
[Step dependencies](opencode.md#step-dependencies-and-readiness).

Worker branches live in git, not in `.pantheon/`: `spawn_ephemeral` preserves a
worker's edits on `pantheon/eph/<stepKey>` and records `ephemeral.branch` /
`ephemeral.baseHead` on the ledger entry, and
`pantheon_step_ledger(action="merge_ephemeral")` lands it behind a single-use
token (`mergedSha`/`mergedAt`/`mergeTree` afterwards) — see
[Ephemeral branch merge](opencode.md#ephemeral-branch-merge).

With the recommended `opencode plugin add pantheon-opencode` install, agents,
skills, commands, and the TUI bundle are loaded directly from OpenCode's npm
plugin cache—no redundant copies in `~/.config/opencode/agents/` or
`plugins/pantheon-tui/` are needed. See [OpenCode 2.x](opencode.md).

## Quick reference

| Action | Command |
|---|---|
| Start OpenCode (TUI) | `opencode` |
| Run non-interactively | `opencode run "prompt"` |
| Initialize project rules | `/init` in-session |
| Invoke an agent | `@zeus: implement email verification` |
| List agents | `opencode agent list` |
| List models | `opencode models` |
| Add an MCP server | `opencode mcp add` |
| Add a provider key | `opencode auth login` |
| List sessions | `opencode session list` |
| Token stats | `opencode stats` |

`/init` is OpenCode's built-in project-context generator. It is complementary
to Pantheon: `/init` captures project-level conventions, while Pantheon agents
supply role behavior. If `AGENTS.md` already exists, `/init` improves it in
place.

## ACP (Agent Client Protocol)

OpenCode can run as an ACP-compatible agent for editors such as Zed,
JetBrains, or Neovim. Start the server with `opencode acp`; it communicates over
JSON-RPC on stdio. ACP does not change the selected plugin contract: V1
hook/delegate behavior still depends on V1 host events, and the V2 plugin
remains its own surface. Verify the registration in `opencode.json` before
relying on a feature.

For Zed, add this to `~/.config/zed/settings.json`:

```json
{
  "agent_servers": {
    "OpenCode": {
      "type": "custom",
      "command": "opencode",
      "args": ["acp"]
    }
  }
}
```

`type: "custom"` is the field Zed's settings schema uses for a hand-configured
agent server rather than a built-in one.

## Troubleshooting

| Symptom | Check |
|---|---|
| Agents not showing up | `opencode agent list`; valid YAML frontmatter; correct agents directory |
| Default agent not working | `default_agent` must match an agent with `mode: primary` |
| Model not available | `provider/model` format; `opencode models`; provider key |
| Instructions not loading | Paths are relative to the config file; global and project layers merge |
| MCP server not connecting | `opencode mcp list`; OAuth via `opencode mcp auth <server>` |
| Skills not discovered | `permission.skill` allows the skill; skills are installed |
| Slow responses | Cheaper model for discovery; fewer instruction files |

For MCP-specific failures, see [MCP](MCP.md#troubleshooting). For install and
plugin-loading problems, see [Installation](INSTALLATION.md).

## Dynamic prompts

OpenCode prompt files support `{file:path}` interpolation. Pantheon's
`/pantheon` council prompt uses that to build a dynamic, per-run prompt. The
generation script and its limits are described in the prompt file itself
(`prompts/`); static prompt templates remain the default for the other
commands.
