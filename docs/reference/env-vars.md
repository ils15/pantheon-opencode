# Environment Variables

Only variables that change Pantheon behavior are listed. Test-only and internal
diagnostic variables are not user knobs. Values are read at process start unless
noted.

## Host gate

The host gate needs no variable: the plugin reads the version the host reports
at load and refuses below `2.0.0`. It is described once in
[Compatibility](../COMPATIBILITY.md#the-host-gate).

## Sandbox runs

| Variable | Default | Purpose |
|---|---|---|
| `PANTHEON_SANDBOX_ROOT` | `~/pantheon-sandbox` | Isolated sandbox root. Refused if unsafe for `--reset`. |
| `PANTHEON_SANDBOX_MODEL` | `opencode-go/mimo-v2.5` | Model used by the sandbox prompt battery and the hook canary. |
| `PANTHEON_PROMPT_TIMEOUT` | `300` | Per-prompt timeout in seconds. |

Sandbox mechanics are in [Release Process](../RELEASING.md).

## Paths and storage

| Variable | Default | Purpose |
|---|---|---|
| `PANTHEON_HOME` | unset | Overrides the config root used for memory and the price cache. Resolution is `PANTHEON_HOME`, else `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`. |
| `XDG_CONFIG_HOME` | `~/.config` | Used when `PANTHEON_HOME` is unset. |
| `XDG_STATE_HOME` | `~/.local/state` | User state root for the decision-budget SQLite ledger. |
| `PANTHEON_PROJECT` | unset | Absolute project root for project-first resolution (code mode, persistence). A relative value is rejected where an absolute path is required. |
| `PANTHEON_HOOKS_LOG` | `<project>/.pantheon/logs/hooks.log` | Overrides the plugin hook log path. |

## MCP

| Variable | Default | Purpose |
|---|---|---|
| `PANTHEON_MCP_SKILLS` | unset (off) | `1`/`true`/`on`/`yes` opts the Node MCP bridge (`pantheon-resources` / `all`) into advertising the `io.modelcontextprotocol/skills` extension so OpenCode v2.6 can expose Pantheon skills as `<server>:<skill>`. Unset keeps the historical handshake and the `pantheon://skills` fallback. See [MCP Servers](../MCP.md#mcp-skills-exposure). |

## Memory

| Variable | Default | Purpose |
|---|---|---|
| `PANTHEON_MEMORY_MAX_ENTRY_BYTES` | `65536` | Per-entry serialized size cap for `memory_store`. Any positive integer; an invalid value falls back to 64 KiB. Read per write. |
| `PANTHEON_STRATEGY_PROMOTION_MIN` | `0.8` | Success-rate threshold for the `proven` strategy rung. Any number in `0..1`; anything else falls back to `0.8` and the query payload reports `promotionMinInvalid: true`. |
| `PANTHEON_STRATEGY_MAX_AGE_DAYS` | `30` | Age window for `strategy_runs` retention. Positive integer; invalid values fall back to 30. `strategy_stats` and `strategy_docs` are never pruned. |
| `PANTHEON_STRATEGY_MAX_ROWS` | `10000` | Row cap for `strategy_runs`. Positive integer; invalid values fall back to 10000. |
| `PANTHEON_STRATEGY_ATTACH_WINDOW_MINUTES` | `60` | Recency window for an agent-scoped Themis BLOCK. A run older than this is never selected, and more than one eligible run makes the target ambiguous (`attached: false`, nothing demoted). Capped at `1440` (24 h) — a larger value is clamped and reported as `attachWindowCapped: true`. Positive integer; invalid values fall back to 60 and the payload reports `attachWindowInvalid: true`. |

Memory policy is in [Memory](../MEMORY.md).

## Cost

| Variable | Default | Purpose |
|---|---|---|
| `PANTHEON_NODE` | `node` from `PATH` | Node >= 22.5 binary used only for the `node:sqlite` capability in the CLI fallback. Must exist and be executable. |
| `PANTHEON_COST_OFFLINE` | unset | Set to `1` to forbid every network request, including `refreshPricing: true`. No socket is opened. |
| `PANTHEON_COST_DB` | unset | Absolute path to the cost database, checked before `OPENCODE_DB`. |
| `OPENCODE_DB` | unset | Absolute path to the cost database, checked before the XDG default. |
| `PANTHEON_OPENCODE_VERSION` | unset | `v1` or `v2` narrows an already-detected schema to one table family. It does not select a file. |

Backend resolution and report dimensions are in
[MCP Tools](../mcp-tools.md#cost-backend-and-attribution).

## Vision

| Variable | Default | Purpose |
|---|---|---|
| `PANTHEON_VISION_MODEL` | unset | Highest-precedence vision model pin. An explicit pin that does not qualify (non-Zen, text-only, or absent from the catalog) is discarded and automatic selection takes over. |
| `PANTHEON_OPENCODE_API_KEY` | unset | OpenCode Zen credential for vision. |
| `OPENCODE_API_KEY` | unset | Shared fallback credential for Zen endpoints. |

Model precedence and credentials are in [Image model and host media](../opencode.md#image-model-and-host-media).

## Models

| Variable | Default | Purpose |
|---|---|---|
| `PANTHEON_MODEL_PRESET` | unset | Legacy preset selector. The runtime ignores static presets and applies only explicit per-agent project overrides. |

## Parallel workers

| Variable | Default | Purpose |
|---|---|---|
| `PANTHEON_MAX_WORKERS` | `4` | Workers one conversation can have running at the same time, native subagents included. From `1` to `32`; `0` removes the limit. Anything else falls back to the default. |
| `PANTHEON_MAX_MISSION_COST_USD` | unset (no ceiling) | Once the conversation and its workers have cost this much, no new worker starts. Uses the cost OpenCode reports; when it reports none, the cost is unknown and nothing is blocked. Running workers are not stopped. |
| `PANTHEON_MERGE_CHECK` | `auto` | What runs after `merge_ephemeral` lands a worker branch. `auto` repeats the checks the steps recorded; `off` runs nothing; any other value is the one command to run, without pipes or `&&`. |

A worker never starts another worker. That limit is fixed.

## Decision-provider credentials

There is no Pantheon-owned decision transport. The only egress surface is the
host's native Decisions API, invoked by the explicit `pantheon_jev_decide`
tool behind the user-level config, budget, and permission gates — see
[V2 Native Decisions](native-decisions.md). The variables below are listed
because decision-router code mentions them; none is read on a production path.

| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | unset | Not read anywhere. Direct OpenAI has no native Decisions route and is never substituted. |
| `TYPESAFE_API_KEY` | unset | Not read by the plugin. A direct TypeSafe key is not one of the decision choices; use OpenCode Go, OpenCode or OpenRouter. |
| `OPENCODE_API_KEY` | unset | Not read by the decision router for OpenCode Console/Free; the native route uses the host's own Console auth. It remains in use by other documented OpenCode integrations. |

There is no configurable base URL, retry, failover, or fan-out switch, and caps
have no defaults. The request bound (one bounded text state, 1–4 typed
questions) lives in the native request preparer; a denied host permission means
zero requests.

## Code Mode

| Variable | Default | Purpose |
|---|---|---|
| `PANTHEON_CODE_MODE_TIMEOUT` | `30` | Default timeout in integer seconds for `execute_code_script` when a script has no frontmatter `timeout`. Clamped to `1`–`300`; unset, empty or invalid keeps `30`. An explicit frontmatter `timeout` overrides the env default and is itself capped at `300`. Read per execution. Script approval and sandboxing are in [Code Mode](code-mode.md). |

## Runtime-specific

Pantheon needs no runtime-specific environment variable. OpenCode v2.6.0 local
sessions can create and message other sessions directly without a flag, and
Pantheon's step runner (`src/pantheon/step-runner.ts`) uses the native
`ctx.session.*` APIs.

## Headless and non-interactive runs

| Variable | Default | Purpose |
|---|---|---|
| `PANTHEON_NON_INTERACTIVE` | unset (interactive) | When truthy (`1`, `true`, `deny`, `fail-closed`, case-insensitive), skips `ctx.session.form` polling and `question` handoff on approval gates and fails fast with a deterministic `[non-interactive] approval required ...` error. Use for headless `opencode run`, `opencode serve`, CI, and orchestrators like Hermes Agent. See [Hermes Agent Integration](../guides/hermes-integration.md). |

## What is not here

Local Promptfoo/evaluation experiments are development-only: place them under
`evals/promptfoo/`, which is gitignored and excluded from packaging, package
evidence, CI tests, coverage, and release gates. Publish reviewed findings as
documentation, not the harness, datasets, outputs, or credentials.
