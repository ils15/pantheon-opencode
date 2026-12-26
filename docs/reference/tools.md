# Tools

What Pantheon adds to the tools OpenCode already has. You do not call them: you ask, and the agent uses them. The page helps when one shows up on the screen or in a permission.

## Code

| Tool | What it does |
|---|---|
| `ast_search` | Searches by the structure of the code, such as "every call to `fetch`" |
| `ast_rewrite` | Changes every match at once, and shows it before |
| `hashline_edit` | Edits lines by a mark, and refuses if the file changed since it was read |
| `code_index` | Builds the code map again; the two below already keep it up to date |
| `code_query` | Finds where a function, method, class or type is defined |
| `code_neighbors` | Says what a file imports and which files import a file or a name |

### What they answer

`code_query`, for `getMetricsSnapshot` in the example project [`saas-dashboard`](https://github.com/ils15/pantheon-opencode/tree/main/examples/saas-dashboard):

```json
{
  "name": "getMetricsSnapshot",
  "kind": "function",
  "file": "src/server/metrics.mjs",
  "line": 16,
  "signature": "export function getMetricsSnapshot() {"
}
```

`code_neighbors`, for the file `src/server/metrics.mjs`, says who breaks if it changes:

```json
{ "source": "src/server/index.mjs", "target": "./metrics.mjs", "kind": "imports", "line": 7 }
```

`ast_rewrite`, to replace `console.log($A)` with `logger.info($A)`, shows before it changes:

```json
{
  "dryRun": true,
  "replacements": 1,
  "previews": [
    {
      "file": "src/server/index.mjs",
      "line": 55,
      "before": "console.log(`[saas-dashboard] Server listening on http://localhost:${port}`)",
      "after": "logger.info(`[saas-dashboard] Server listening on http://localhost:${port}`)"
    }
  ]
}
```

`$A` stands for any piece of code. A text search would also change comments and strings; this one changes only real calls.

## Memory

| Tool | What it does |
|---|---|
| `memory_store` | Saves a fact |
| `memory_search` | Searches by words |
| `memory_recall` | Opens one by its name |
| `memory_list`, `memory_stats` | Lists, and says how much there is |
| `memory_forget` | Deletes |
| `memory_link`, `memory_traverse` | Links facts and follows the links |
| `context_save`, `context_get` | Saves and opens a resume point |

## Coordination

| Tool | What it does |
|---|---|
| `pantheon_deepwork` | Creates and updates plans |
| `pantheon_step_ledger` | Steps, workers, proof, merging, undoing, pausing and cancelling |
| `pantheon_board` | Messages between agents |
| `pantheon_review_verdict` | Records the verdict of a review |
| `pantheon_pr_feedback` | Reads the failures and comments of a pull request |
| `pantheon_strategy` | Records which ways of working went right |

## The rest

| Tool | What it does |
|---|---|
| `pantheon_cost` | Adds up tokens and cost |
| `pantheon_agent_forge` | Creates, lists and removes agents |
| `pantheon_skill_search` | Searches for skills |
| `pantheon_jev_decide` | Asks a [decision model](native-decisions.md) when `@zeus` hesitates over a small choice. It makes paid calls and needs to be turned on |
| `pantheon_host_automations` | Hands schedules to OpenCode, when it supports them |
| `vision_describe` | Describes a picture |

## Outside OpenCode

`pantheon-mcp --server all` offers part of this to other programs, through MCP. The names and arguments are in the [MCP list](../mcp-tools.md).
