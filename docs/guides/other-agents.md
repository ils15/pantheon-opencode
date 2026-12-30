# Use it from another agent

An agent that lives outside OpenCode, or a script of yours, can hand a job to Pantheon. It needs only to be able to run a command.

```bash
PANTHEON_NON_INTERACTIVE=1 opencode run --standalone --format json --auto \
  --agent brontes "Fix the retry loop in src/queue.ts. Keep the public functions. Done when 'node --test tests/queue.test.ts' passes."
```

| Part | Why |
|---|---|
| `PANTHEON_NON_INTERACTIVE=1` | Nobody is there to answer. What needs approval fails at once, instead of waiting. |
| `--standalone` | Makes the variable above count. Without it, the command uses an OpenCode that is already open. |
| `--agent brontes` | Chooses the agent. Here, `@brontes` inside the text is only text. |
| `--auto` | Accepts every permission you have not denied. |

> [!WARNING]
> `--auto` really accepts everything. First write in `opencode.jsonc` a `deny` rule for what can never run alone.

## Read the answer

Each line of the output is a JSON object:

| `type` | What to read |
|---|---|
| `text` | `part.text`, the answer |
| `step_finish` | `part.tokens` and `part.cost` |
| `error` | `error.message` |

Exit code `0` says the conversation ended, not that the job is right. Check with `git diff` and run the tests. To continue with the same context, add `--session <sessionID>`, which comes on every line.

## Check a structured response

With Hermes Agent, Claude Code or Codex, have the coordinator capture OpenCode stdout separately from logs and model text. This example runs from the checkout root. For an npm installation, point `reader` to the same file inside the package.

```bash
reader=integrations/pantheon-opencode/read-run.mjs
events=$(mktemp) || exit 1
trap 'rm -- "$events"' EXIT
status=0
PANTHEON_NON_INTERACTIVE=1 opencode run --standalone --format json --agent zeus \
  'Return only {"planet":"Earth","moons":1}. Use no tools.' >"$events" || status=$?
node "$reader" "$status" <"$events"
```

The reader returns `sessionID` and `data`. It requires exit zero, one session, complete steps and a final JSON object. It accepts one surrounding JSON code fence. It rejects errors, approval requests, interrupted output and streams over 8 MiB. The command uses your configured model and can consume credits.

Use direct output from the process you started. Pasted text can imitate events. Check the fields in `data` against your task contract. For code changes, verify the diff and run the tests before integrating with [Team Work](teamwork.md).

## Only consult, without using a model

Pantheon also answers through MCP, the format agents use to talk to tools. That gives access to the code index and the project's memory:

```bash
PANTHEON_PROJECT=/home/me/my-project pantheon-mcp --server all
```

Give the outside agent a short list of tools. `all` also includes running scripts.

## Ready instructions

- **For any agent:** the folder [`integrations/pantheon-opencode`](https://github.com/ils15/pantheon-opencode/tree/main/integrations/pantheon-opencode) has a `SKILL.md`. Copy it to where your agent reads skills.
- **For Hermes Agent,** from Nous Research, on a server that is always on: see the [full guide](hermes-integration.md).

## If it goes wrong

| What you see | What to do |
|---|---|
| Another agent answered | Choose it with `--agent`, not inside the text. |
| It hangs waiting for approval | The variable did not reach OpenCode. Use `--standalone`. |
| `[non-interactive] approval required` | That step needs a person. Do it in an open OpenCode. |
| A script is refused | It was not approved, or it changed after that. Review and approve it again. |

## When it is worth it

Send work that needs reading the project, changing and testing. What your agent can do alone in one edit costs more to hand over than to do.
