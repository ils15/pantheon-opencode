# Using Pantheon from an External Agent

> Related: [Hermes Agent Integration](hermes-integration.md), [MCP Servers](../MCP.md), [MCP Tools](../mcp-tools.md#node-bridge-signatures), [Environment Variables](../reference/env-vars.md).

This page is for an autonomous agent, or the person configuring one, that runs outside OpenCode and wants Pantheon to do coding work. It applies to any agent that can start a process or speak MCP over stdio. [Hermes Agent](hermes-integration.md) has its own page with configuration and a VPS setup.

The external agent stays the coordinator. Pantheon receives one bounded task at a time.

> **Brontes was called `hermes` before 2.10.** `brontes` is Pantheon's backend specialist inside OpenCode. The old name `hermes` still works until 3.0. Neither is related to Hermes Agent, the external agent from Nous Research.

## Install the skill

[`integrations/pantheon-opencode/SKILL.md`](https://github.com/ils15/pantheon-opencode/blob/main/integrations/pantheon-opencode/SKILL.md) holds the instructions below in a form agents can load. It follows the [Agent Skills](https://agentskills.io) format. Copy the `pantheon-opencode` folder into the directory your agent reads skills from. The npm package includes it too.

## Choose the surface

| Need | Surface | Uses a model |
|---|---|---|
| Symbols and call graph | MCP `code_index`, `code_query`, `code_neighbors` | No |
| Project facts and decisions | MCP `memory_search`, `memory_recall`, `memory_store` | No |
| Agents, routing, plan status | MCP resources `pantheon://…` | No |
| Code changes, tests, reviews | `opencode run` | Yes |

Start the MCP server with `pantheon-mcp --server all` and set `PANTHEON_PROJECT` to the absolute path of the repository. Give the agent an explicit list of tools, because `all` also serves script approval and execution. The [Hermes configuration](hermes-integration.md) shows a safe list.

Argument names on this server differ from the Python servers. Use [Node bridge signatures](../mcp-tools.md#node-bridge-signatures).

## Run a task

```bash
PANTHEON_NON_INTERACTIVE=1 opencode run --standalone --format json --auto \
  --agent brontes "Fix the retry loop in src/queue.ts. Keep the public API. Done when 'node --test tests/queue.test.ts' passes."
```

- **`--agent` selects the agent.** In a headless run, `@brontes` at the start of the message is plain text and the default agent answers. Use `zeus` when the task needs several specialties.
- **`--standalone` makes the variable work.** Without it, the command connects to the shared background service, which keeps the environment it was started with. With `--server <url>`, set the variable where that server starts.
- **`--auto` approves every permission that is not explicitly denied.** Add `deny` rules first for anything that must never run unattended. It does not answer Pantheon's own approval gates; those fail with `[non-interactive] approval required`.
- **Do not pass `-w` or `--worktree`.** Pantheon manages its own worktrees.

## Read the result

With `--format json`, each line is one JSON object:

| `type` | Fields to read |
|---|---|
| `text` | `part.text` |
| `step_finish` | `part.reason`, `part.tokens`, `part.cost` |
| `error` | `error.type`, `error.message` |

Every event carries `sessionID`. To follow up with the same context, run the command again with `--session <sessionID>`.

| Exit code | Meaning |
|---|---|
| Not zero | The run failed, for example because the agent or model does not exist. Read the `error` event. |
| 0 | The turn ended. It does not prove that the task is done. |

Check the outcome yourself: `git status`, the diff, and the acceptance command. This behavior was checked on OpenCode 2.6.4.

## Decide when to delegate

- Do small edits directly if your agent can make and test them. A session costs a new context and a brief.
- Send coupled work as one task to one agent, even when it is large.
- Run sessions in parallel only for independent tasks that touch different files, each in its own clone or worktree created by your agent.
- Handle each result as it arrives, and keep time for integration and a final test.

The evidence behind these rules is in [When to delegate in parallel](../EXECUTION-MODES.md#when-to-delegate-in-parallel).

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| The wrong agent answers | The agent was named in the message. Use `--agent`. |
| The run hangs on an approval | `PANTHEON_NON_INTERACTIVE` is missing in the process that hosts the plugin. Use `--standalone`, or set it on the server. |
| `[non-interactive] approval required` | A gate needs a person. Show the reason to the user, then approve interactively or adjust the policy. |
| `execute_code_script` is rejected | The script is not approved, or it changed after approval. A person must review it and run `approve_code_script`. |
| JSON-RPC error `-32602` | A required argument is missing. Compare with [Node bridge signatures](../mcp-tools.md#node-bridge-signatures). |
| A proxy accepts HTTP only and the model call opens a WebSocket | OpenCode uses WebSocket by default for some providers. Set `providers.<id>.settings.transport` to `"http"` in `opencode.jsonc`. |
