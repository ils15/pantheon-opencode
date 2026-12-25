# Environment variables

You need none of them to use Pantheon. They are read when OpenCode opens, so set the variable first:

```bash
export PANTHEON_MAX_WORKERS=2
opencode
```

## The most useful

| Variable | Default | What it does |
|---|---|---|
| `PANTHEON_MAX_WORKERS` | `4` | How many agents work at the same time. From 1 to 32. `0` removes the limit. |
| `PANTHEON_MAX_MISSION_COST_USD` | no ceiling | Above this cost, no new agent starts. |
| `PANTHEON_MERGE_CHECK` | `auto` | What runs after merging a worker's branch: `auto` repeats the checks of the steps, `off` runs nothing, or write one command, such as `npm test`. |
| `PANTHEON_NON_INTERACTIVE` | off | `1` makes what needs approval fail at once. For scripts and servers. |
| `PANTHEON_COMMAND_AUTOSUGGEST` | on | `0` turns off suggestions such as "this fits `/pantheon-audit`". |

## Safety

| Variable | Default | What it does |
|---|---|---|
| `PANTHEON_J1_RISK_SCORE` | off | Risk filter: `shadow` only records, `enforce` blocks. Each score is a paid call. |
| `PANTHEON_J1_ENFORCE_THRESHOLD` | `0.8` | From which score, between 0 and 1, `enforce` blocks. |

## Pictures

| Variable | What it does |
|---|---|
| `PANTHEON_VISION_MODEL` | The model that describes pictures |
| `PANTHEON_VISION_MODE` | `auto`, `native` or `tool` |
| `OPENCODE_API_KEY` | Key for OpenCode's own models |

## Memory and cost

| Variable | Default | What it does |
|---|---|---|
| `PANTHEON_MEMORY_EMBEDDINGS` | off | Search by meaning. Needs the next one too. |
| `PANTHEON_MEMORY_EMBEDDINGS_CONSENT` | off | `1` allows sending the text of the memories to a provider. |
| `PANTHEON_COST_OFFLINE` | off | `1` forbids looking up prices on the internet. |

## Dashboard over HTTP

| Variable | Default | What it does |
|---|---|---|
| `PANTHEON_COCKPIT` | off | `1` offers the state of the project, read-only, to programs on the same computer. |
| `PANTHEON_COCKPIT_PORT` | `4747` | The port. Addresses outside your computer are refused. |

The rarer ones, for whoever develops Pantheon, are in the [full list](env-vars.md).
