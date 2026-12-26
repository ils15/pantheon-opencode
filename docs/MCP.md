# MCP Servers

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/MCP.md)

Pantheon ships one Node MCP bridge (`src/mcp/pantheon-mcp-server.mjs`, exported
as `./mcp`) serving the five local stdio servers — project memory, persistence,
resources, confined script execution, and vision. Register each server you want
by hand (below); nothing starts on its own. The older Python servers were removed
in 2.13: see [Upgrading](UPGRADING.md#the-python-servers-are-gone-213). This page
owns MCP setup, entrypoints and allowlists. Tool signatures live in
[MCP Tools](mcp-tools.md); memory policy lives in [Memory](MEMORY.md).

```mermaid
flowchart LR
    Host["💻 OpenCode 2.x Host Engine"]

    subgraph MCP_Node["⬢ Node bridge (`pantheon-mcp-server.mjs --server <name>`)"]
        Res["📦 pantheon-resources<br/>(Templates, schemas & prompts)"]
        Code["⚡ pantheon-code-mode<br/>(Confined scripts & approvals)"]
        Mem["🧠 pantheon-memory<br/>(SQLite FTS5 durable facts)"]
        Pers["💾 pantheon-persistence<br/>(Session checkpoints & goals)"]
        Vis["👁️ pantheon-vision<br/>(Local image inspection)"]
    end

    Host <-->|"stdio (JSON-RPC)"| Res
    Host <-->|"stdio (JSON-RPC)"| Code
    Host <-->|"stdio (JSON-RPC)"| Mem
    Host <-->|"stdio (JSON-RPC)"| Pers
    Host <-->|"stdio (JSON-RPC)"| Vis

    Mem <--> DB1[("memory.db")]
    Pers <--> DB1
```

## Runtime pins

The bridge needs only Node `>=26.3.0`. `package.json` exports it as `./mcp`
(`src/mcp/pantheon-mcp-server.mjs`); per-server entries pass `--server <name>`
(see the bridge header for the five names and `all`).

## Entrypoints

The default entrypoint for every server below is the one Node bridge:
`node <installed>/src/mcp/pantheon-mcp-server.mjs --server <name>` (names:
`pantheon-resources`, `pantheon-memory`, `pantheon-persistence`,
`pantheon-code-mode`, `pantheon-vision`, or `all`).

`pantheon-memory` and `pantheon-persistence` use the same SQLite file
(`.pantheon/memory/memory.db`) and the same signatures as the plugin's own tools, through
`src/pantheon/memory-store.mjs`.

**Registration is manual.** No plugin code writes `mcp` configuration and the
old `install-mcp.mjs` helper is gone; add the bridge entry by hand under
[OpenCode configuration](#opencode-configuration). A server you add by
hand is yours to keep working: see
[Adding a custom MCP server](#adding-a-custom-mcp-server) for the config shape
and [Per-agent allowlists](#per-agent-allowlists) for the agent-side grant.

`pantheon-memory` also serves `memory_link` and `memory_traverse` for the typed memory graph.

## OpenCode configuration

Pantheon does not write this shape for you. Add a server and its agent-side
grant by hand when you want MCP tools in a session.

With the plugin installed, these two are the only servers worth adding. The
plugin already registers the memory, code-map, checkpoint, goal and vision tools
natively, on the same store, so `pantheon-memory`, `pantheon-persistence` and
`pantheon-vision` would list them twice (only the three `persistence_*` key-value
tools are MCP-only). Each registered server is also
its own Node process, about 52 MB of memory (measured on Node 26.4, Linux).

```json
{
  "mcp": {
    "pantheon-resources": {
      "type": "local",
      "command": ["node", "<installed>/src/mcp/pantheon-mcp-server.mjs", "--server", "pantheon-resources"],
      "enabled": true
    },
    "pantheon-code-mode": {
      "type": "local",
      "command": ["node", "<installed>/src/mcp/pantheon-mcp-server.mjs", "--server", "pantheon-code-mode"],
      "cwd": ".",
      "enabled": true
    }
  }
}
```

Restart the client after changing MCP configuration. Servers are separate OS
processes launched by the host.

For any external agent, start with [Use it from another agent](guides/other-agents.md). For Hermes Agent (`~/.hermes/config.yaml` with `pantheon-mcp --server all` and headless `opencode serve` / `opencode run`), also see [Hermes Agent Integration](guides/hermes-integration.md). Restrict the tools you hand to an external agent with the allowlist shown there.

## Per-agent allowlists

Each canonical `src/agents/*.md` file declares, in `mcp_tools`, which MCP tools
that agent may use. For each Pantheon server the declaration denies the wildcard
first, then allows the named tools. An undeclared Pantheon server is denied for
that agent; unrelated user MCP servers are untouched.

| Agent | Resources | Code-mode | Memory | Persistence | Vision |
|---|---|---|---|---|---|
| **zeus** | all | — | search | context_save, context_get | describe |
| **athena** | all | — | search, code_query, code_neighbors | — | — |
| **apollo** | all | — | search, code_query, code_neighbors | — | — |
| **brontes** | all | execute script | search | — | — |
| **aphrodite** | all | execute script | search | — | describe/OCR/analyze |
| **demeter** | all | execute script | search | — | — |
| **themis** | all | — | search | — | — |
| **iris** | all | execute script | explicit memory tools | — | — |

Rules:

- `all` allows every tool from that named Pantheon server.
- A list allows only those tool names; an empty list denies every tool there.
- A server omitted from an agent's metadata is denied for that agent.
- Third-party MCP permissions remain the user's configuration.

The declaration is the intent. What the host actually enforces is a
`permissions` rule whose action is `<server>_*` (or `<server>_<tool>`) with
effect `deny`/`allow`; `permission.mcp.<server>` is not an action the host
evaluates, and `ask` is not expressible for MCP on that host — it hides the tool
instead of prompting. Per-agent rules can hide a tool from that agent without
disconnecting the server.

The Apollo/Athena `code_query` and `code_neighbors` grants are the approved
read-only code-map choice; `code_index` and per-project binding were not
selected. Checkpoints are limited to `context_save` and `context_get` on Zeus;
they are session-qualified temporary persistence, not durable memory writes.
Iris's canonical allowlist includes durable-memory write tools; always
check the active tool list. These are declared grants, not a guarantee that the
root runtime exposes the same tools.

## MCP skills exposure

OpenCode v2.6 discovers skills from connected MCP servers and exposes them as
`<server>:<skill>`, where `<server>` is the key in your `mcp` config (for
example `pantheon-resources:tdd-with-agents`). The Node bridge advertises the
opt-in `io.modelcontextprotocol/skills` extension (`skills/list`, `skills/get`,
and skill resource reads) for `pantheon-resources` (and `--server all`) when
`PANTHEON_MCP_SKILLS=1` is set in the server environment. Without the flag the
initialize handshake is unchanged and no skill methods are advertised.

`pantheon://skills` stays the manual fallback and is always registered; host
discovery is additive. MCP skills are governed by the host's skill permissions
and approval/version rules, not by `mcp_tools` (which allowlists MCP tools).
`pantheon://skills` access remains under the `pantheon-resources` grants above.
Contract evidence is recorded in
`.pantheon/reports/mcp-skills-contract-2026-12-17.md`.

## pantheon-resources

Read-only resource server exposing Pantheon framework metadata. No tools, only
resources and templates.

| URI | Description |
|---|---|
| `pantheon://routing` | Canonical delegation rules and handoff contracts |
| `pantheon://agents` | All 8 canonical agents with roles from frontmatter |
| `pantheon://skills` | All skills with descriptions |
| `pantheon://agents/{agent_name}` | One agent file by name (case-insensitive) |
| `pantheon://deepwork/{slug}` | `PLAN.md` for a deepwork task |
| `pantheon://deepwork/{slug}/status` | `STATUS.md` for a deepwork task |
| `pantheon://skills/{name}` | One skill's `SKILL.md` |

Files under `.pantheon/memory-bank/` are not resources: read them as project files.

## pantheon-code-mode

Confined script execution from `.pantheon/code-mode/`, with a 30-second
timeout. It exposes two tools: `execute_code_script(script, args?)` runs an
approved script, and `approve_code_script(script)` records or refreshes its
SHA-256 in the manifest.

Scripts run only when explicitly approved and recorded in the manifest with
their SHA-256; a missing manifest, an unlisted script or a changed file is
rejected. See [Code Mode](reference/code-mode.md) for the approval
contract and status codes.

## pantheon-memory

Persistent SQLite memory with FTS5/BM25 lexical search. It registers six
`memory_*` tools plus `memory_link`, `memory_traverse` and three `code_*`
codemap tools, on the project's `.pantheon/memory/memory.db`, shared with the
plugin's own tools. `PANTHEON_PROJECT` picks another project.

Tool signatures are in [MCP Tools](mcp-tools.md); the size cap, TTL, search
policy, and error contract are in [Memory](MEMORY.md).

## pantheon-persistence

Session checkpoints (`context_save`, `context_get`), manual goals (`goal_create`,
`goal_get`, `goal_update`, `goal_done`) and three key-value tools (`persistence_save`,
`persistence_load`, `persistence_list`), on the same store.

No Pantheon agent uses the goal tools; OpenCode's `/goal` does that work. They stay for
other MCP clients. See [Memory](MEMORY.md#manual-session-goals).

## pantheon-vision

It serves only `vision_describe`, which answers that the plugin's own `vision_describe`
must be used. `--server all` leaves it out. For images in OpenCode, see
[Image model and host media](opencode.md#image-model-and-host-media).

## Adding a custom MCP server

Adding a server to config is only half the work: agents do not auto-discover MCP
tools. Declare them in the agent's canonical file.

**1. Add the server** to `opencode.json` (OpenCode shape):

```json
{
  "mcp": {
    "my-tools": {
      "type": "local",
      "command": ["node", "my-mcp-server.js"],
      "enabled": true
    }
  }
}
```

**2. Declare tools** in the agent's YAML frontmatter:

```yaml
---
name: brontes
mcp_tools:
  my-tools:
    - analyze_dependency
---
```

**3. Document them** in the agent body so the agent knows when to use them:

```markdown
## Custom MCP Tools

| Server | Tool | When to use |
|---|---|---|
| **my-tools** | `analyze_dependency(package, depth?)` | Check a dependency for known vulnerabilities |
```

**4. Set access control.** Use the native `<server>_*` rule described above.
Start with `deny` for a new server and change it to `allow` only after checking
that its tools are read-only. `ask` hides the tool instead of prompting.

### Worked example: GitHub MCP over stdio

A local server uses `type`, `command` as an array, optional `environment`, and
`enabled`. A third-party server takes the same keys, with the provider's
documented command:

```json
{
  "mcp": {
    "github": {
      "type": "local",
      "command": [
        "docker",
        "run",
        "-i",
        "--rm",
        "-e",
        "GITHUB_PERSONAL_ACCESS_TOKEN",
        "ghcr.io/github/github-mcp-server"
      ],
      "environment": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "{env:GITHUB_PERSONAL_ACCESS_TOKEN}"
      },
      "enabled": true
    }
  }
}
```

The GitHub server's documented stdio invocation is:

```bash
docker run -i --rm -e GITHUB_PERSONAL_ACCESS_TOKEN ghcr.io/github/github-mcp-server
```

`-i` keeps stdin open for JSON-RPC, and the token reaches the container through
the `environment` entry rather than being written into `opencode.json`. If the
image or command differs in your setup, use whatever the provider documents —
only the `type`/`command`/`environment`/`enabled` shape is Pantheon's. GitHub also publishes a
remote server (`https://api.githubcopilot.com/mcp/`) with OAuth; this stdio entry
is for cases where a local process is preferred. Do not declare both under one
name.

Best practices: short lowercase server names (they become the tool prefix);
declare only the tools the agent needs; keep the `mcp_tools` key identical to
the server name; interpolate secrets as `{env:VAR}` instead of inlining them;
and prefer three core plus up to four custom servers, because accuracy degrades
beyond seven.

## Killing MCP servers safely

MCP servers are separate OS processes. **Never terminate them with a bare
filename substring.** A broad idiom such as `pkill -f server.py` matches every
process whose command line contains that token. This was observed once as
collateral damage: an external `SIGTERM` on a `server.py` pattern took down 20
processes across four workspaces within 91 ms.

Kill by PID or by port. Find the PID with a full path
(`pgrep -f '/absolute/path/to/pantheon-mcp-server.mjs'`) and `kill <pid>`, or stop the
client that owns it.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Server not found | Not in MCP config | Add it under `mcp` in `opencode.json`, then restart |
| Server will not start | Wrong path, or an entry for a Python server that no longer ships | Check the `node … --server <name>` command in your `mcp` entry |
| `memory_recall` empty | No entries stored | Call `memory_store` first |
| Code-mode script not found | Wrong path | Script must be in `.pantheon/code-mode/` |
| Agent says it lacks a tool | MCP not declared in frontmatter | Add an `mcp_tools:` entry and restart OpenCode |
