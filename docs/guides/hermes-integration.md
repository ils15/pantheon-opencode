# Hermes Agent Integration (Headless VPS & MCP)

> Related: [External Agents](external-agents.md), [MCP Servers](../MCP.md), [Environment Variables](../reference/env-vars.md), [Cookbook](cookbook.md), [OpenCode 2.x Runtime](../opencode.md).

[Hermes Agent](https://github.com/NousResearch/hermes-agent) runs 24/7 on a VPS as a user-facing orchestrator (Telegram/Discord/WhatsApp gateways, `cron`, and `heartbeat` watchdogs) and delegates software engineering tasks to Pantheon on OpenCode 2.x.

> Pantheon also has an internal agent named `hermes`, its backend specialist. On this page, "Hermes" means Hermes Agent, and `--agent hermes` means Pantheon's specialist.

- **Auto-discovered context:** Hermes loads `AGENTS.md` automatically (priority: `.hermes.md` / `HERMES.md` > `AGENTS.md` > `CLAUDE.md` > `.cursorrules`).
- **Two integration surfaces:**
  1. **`pantheon-mcp` (stdio MCP)** — direct, zero-LLM-overhead access to Pantheon memory, codemap, goals, and resources.
  2. **`opencode run` / `opencode serve`** — headless coding delegation to an agent chosen with `--agent` (`zeus`, `hermes`, `themis` and others).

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

## 2. Install the Pantheon skill

The skill tells Hermes which surface to use, how to write the brief and how to read the result. Install it from this repository:

```bash
hermes skills install https://raw.githubusercontent.com/ils15/pantheon-opencode/main/integrations/pantheon-opencode/SKILL.md
```

You can also copy [`integrations/pantheon-opencode/SKILL.md`](https://github.com/ils15/pantheon-opencode/blob/main/integrations/pantheon-opencode/SKILL.md) to `~/.hermes/skills/pantheon-opencode/SKILL.md`. The npm package includes it at the same path.

The commands, output format and rules it relies on are explained in [External Agents](external-agents.md).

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
