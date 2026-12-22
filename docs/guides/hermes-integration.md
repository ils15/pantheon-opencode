# Hermes Agent Integration (Headless VPS & MCP)

> Related: [MCP Servers](../MCP.md), [Environment Variables](../reference/env-vars.md), [Cookbook](cookbook.md), [OpenCode 2.x Runtime](../opencode.md).

[Hermes Agent](https://github.com/NousResearch/hermes-agent) runs 24/7 on a VPS as a user-facing orchestrator (Telegram/Discord/WhatsApp gateways, `cron`, and `heartbeat` watchdogs) and delegates software engineering tasks to Pantheon on OpenCode 2.x.

- **Auto-discovered context:** Hermes loads `AGENTS.md` automatically (priority: `.hermes.md` / `HERMES.md` > `AGENTS.md` > `CLAUDE.md` > `.cursorrules`).
- **Two integration surfaces:**
  1. **`pantheon-mcp` (stdio MCP)** — direct, zero-LLM-overhead access to Pantheon memory, codemap, goals, and resources.
  2. **`opencode run` / `opencode serve`** — headless coding delegation to `@zeus`, `@hermes`, `@themis`, and `/pantheon-*` workflows.

---

## 1. `~/.hermes/config.yaml` (`mcp_servers`)

Pantheon exports the `pantheon-mcp` binary (`./src/mcp/pantheon-mcp-server.mjs`), which speaks JSON-RPC 2.0 over stdio and serves all five Pantheon MCP servers with `--server all`.

Add this to `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  pantheon:
    command: pantheon-mcp
    args:
      - --server
      - all
    env:
      PANTHEON_PROJECT: /home/hermes/projects/my-repo
    tools:
      include:
        - memory_search
        - memory_recall
        - memory_list
        - memory_store
        - code_index
        - code_query
        - code_neighbors
        - goal_get
        - goal_create
        - goal_update
        - goal_done
```

Notes:
- `PANTHEON_PROJECT` must be an **absolute path** to the target repository (used for project-first resolution of code mode, codemap, and persistence).
- **Keep the `tools.include` allowlist.** Hermes treats a configured MCP server as `trust: full` unless told otherwise, and `--server all` also serves `approve_code_script` and `execute_code_script`. An agent holding both can approve and run its own script, so leave them out when Hermes takes messages from chat gateways. Approve scripts yourself, from an interactive session.
- Read-only tools carry the MCP `readOnlyHint` annotation, which clients may use to tell lookups from writes. It is a hint, not access control.
- Run `code_index` once per repository, and again after large changes, before relying on `code_query` or `code_neighbors`.
- The agent catalog, routing rules and Deepwork files are MCP resources (`pantheon://agents`, `pantheon://routing`, `pantheon://deepwork/{slug}`). Hermes exposes them through its own resource utilities.
- Image analysis is not available over this bridge: `vision_describe` only answers that the native plugin tool must be used. Send images to a coding session with `opencode run --file <image>`.
- If `pantheon-opencode` is not installed globally on `PATH`, replace `command: pantheon-mcp` with `command: node` and prepend `/path/to/pantheon-opencode/src/mcp/pantheon-mcp-server.mjs` to `args`.

---

## 2. Hermes `SKILL.md` (`agentskills.io` format)

Save this skill to `~/.hermes/skills/pantheon-opencode/SKILL.md` (or symlink it into your Hermes skills directory):

````markdown
---
name: pantheon-opencode
description: Delegate coding, TDD, code-graph queries, and security audits to Pantheon on OpenCode 2.x via pantheon-mcp or headless opencode run.
---

# Pantheon on OpenCode 2.x

## Choose the right surface

1. **Use `pantheon-mcp` tools directly** for fast, zero-orchestration lookups:
   - `memory_search` / `memory_store` — recall or persist architectural facts and decisions.
   - `code_index`, then `code_query` / `code_neighbors` — structural symbol & call-graph lookup without spawning a coding session.
   - `goal_get` / `goal_create` / `goal_update` — inspect or track session goals.
   - `pantheon://agents`, `pantheon://skills`, `pantheon://routing`, `pantheon://deepwork/{slug}`, `pantheon://deepwork/{slug}/status` — read the agent/skill catalogs, routing rules, and Deepwork plan status.

2. **Use `opencode run` for multi-step coding, TDD, and reviews**:
   - **Against a persistent `opencode serve` (preferred on VPS — avoids cold starts).** The server process must already have `PANTHEON_NON_INTERACTIVE=1` in its environment (see the `systemd` unit below); setting it on this command has no effect:
     ```bash
     opencode run \
       --server http://127.0.0.1:4096 \
       --format json \
       --auto \
       "@zeus Implement and test <task>"
     ```
   - **One-shot headless run.** `--standalone` starts a private server that inherits the variable. Without it, `opencode run` connects to the shared background service, which keeps the environment it was started with:
     ```bash
     PANTHEON_NON_INTERACTIVE=1 opencode run \
       --standalone \
       --format json \
       --auto \
       "@hermes Fix <bounded-issue>"
     ```

## Hard rules

- **NEVER pass `-w` or `--worktree` to `opencode run`.**
  Pantheon manages its own isolated git worktrees via `pantheon_worktree` and `ctx.worktree.transform` (`<project-parent>/.pantheon-worktrees/<repo>/<task>`). Passing `opencode run -w/--worktree` opens a second checkout that moves the paths, step ledger, and memory root Pantheon's checks assert on.
- **Always set `PANTHEON_NON_INTERACTIVE=1` on the process that hosts the plugin** (the `opencode serve` unit, or the command itself with `--standalone`) in unattended runs (`cron`, Telegram/Discord triggers). Interactive `ctx.session.form` and `question` prompts cannot be answered without a TUI; `PANTHEON_NON_INTERACTIVE=1` makes approval gates fail fast instead of hanging.
- **If a run fails with `[non-interactive] approval required`**, stop and relay the exact marker/reason to the user for interactive approval or explicit `OPENCODE_PERMISSION` / `opencode.jsonc` policy adjustment.
````

---

## 3. Dedicated VPS Setup (`hermes` on `olimpo`)

Run Hermes and `opencode serve` under a dedicated unprivileged user (`hermes`) on the VPS (e.g., `olimpo`) with loopback-only bindings.

### Create the `hermes` user

```bash
sudo useradd -m -s /bin/bash hermes
sudo loginctl enable-linger hermes
```

### `systemd` unit for `opencode serve` (loopback only)

Create `/etc/systemd/system/opencode-serve.service` (or a user unit at `~/.config/systemd/user/opencode-serve.service`):

```ini
[Unit]
Description=OpenCode 2.x Headless Server with Pantheon (loopback only)
After=network.target

[Service]
Type=simple
User=hermes
Group=hermes
WorkingDirectory=/home/hermes/projects/my-repo
EnvironmentFile=-/home/hermes/.config/opencode/pantheon.env
Environment=PANTHEON_NON_INTERACTIVE=1
Environment=PANTHEON_COCKPIT=1
Environment=PANTHEON_COCKPIT_PORT=4747
ExecStart=/usr/bin/env opencode serve --hostname 127.0.0.1 --port 4096
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Enable and start the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now opencode-serve
sudo systemctl status opencode-serve
```

> **Security:** Keep `--hostname 127.0.0.1` so `opencode serve` never binds to `0.0.0.0`. Pantheon's HTTP cockpit (`PANTHEON_COCKPIT=1`) also enforces loopback-only binding (`127.0.0.1`) and fails startup if given a non-loopback `PANTHEON_COCKPIT_HOST`.

### Fail-fast approval guidance (`PANTHEON_NON_INTERACTIVE=1`)

In interactive TUI sessions, approval gates (such as J1 enforce and edit guardrails) wait on `ctx.session.form` (60s poll) or hand off to `question`. In unattended VPS runs (`opencode serve`, `opencode run`, `cron`), no user is attached to the TUI to answer.

- Setting `PANTHEON_NON_INTERACTIVE=1` (also accepts `true`, `deny`, `fail-closed`, case-insensitive) skips the 60s form wait and `question` handoff and **fails fast** with a deterministic error (`[non-interactive] approval required for <marker> ...`).
- `--auto` approves every host permission that is not explicitly denied. It does not answer Pantheon's own gates, so add explicit `deny` rules for anything an unattended run must never do.
- Pre-approve safe, expected operations in `opencode.jsonc` or `OPENCODE_PERMISSION` so routine work proceeds unattended while risky gates fail fast and surface cleanly to Hermes.

### Read-only Cockpit monitoring (`PANTHEON_COCKPIT_PORT=4747`)

With `PANTHEON_COCKPIT=1` and `PANTHEON_COCKPIT_PORT=4747` set in the service unit, Pantheon exposes a read-only `GET`/`HEAD` JSON status endpoint (`pantheon.cockpit.v1`) on `http://127.0.0.1:4747/`.

- **Local check on `olimpo`:**
  ```bash
  curl -s http://127.0.0.1:4747/ | head -c 400
  ```
- **Remote inspection via SSH tunnel (recommended):**
  ```bash
  ssh -N -L 4747:127.0.0.1:4747 hermes@olimpo
  ```
  Set `PANTHEON_COCKPIT_TOKEN` in `/home/hermes/.config/opencode/pantheon.env` to require the `x-pantheon-cockpit-token` header on every request.
