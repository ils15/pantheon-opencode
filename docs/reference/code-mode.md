# Code Mode

Code Mode runs scripts through the `pantheon-code-mode` MCP server
(`execute_code_script`). A script runs only when it is explicitly approved.
Approval is recorded in `.pantheon/code-mode/manifest.json` with the SHA-256 of
each script:

```json
{
  "version": 1,
  "scripts": {
    "example-sync.sh": "<sha256>"
  }
}
```

## Approval rules

- **No manifest → nothing executes.** A missing manifest returns
  `INVALID_STATE`; scripts are never run implicitly.
- **Not listed → `CONFLICT`.** The script must be approved first.
- **Hash mismatch → `CORRUPT_DATA`.** The SHA-256 of the file on disk must match
  the manifest entry, so edits after approval are detected.

Approve or re-approve a script with the `approve_code_script` MCP tool:

```text
approve_code_script("checkpoint-session.sh")
```

The `.pantheon/code-mode/manifest.json` shipped in this repository carries the
SHA-256 of every bundled script, so a bundled script that matches its entry is
already approved. An edit is not: re-run `approve_code_script` after
intentionally changing a script.

Only `.sh` and `.py` files are allowed. Execution has a 30-second default
timeout, configurable with `PANTHEON_CODE_MODE_TIMEOUT` (integer seconds,
clamped to 1–300s; unset or invalid keeps 30s). A script's frontmatter
`timeout:` overrides the default and is capped at 300s. Path traversal outside
the code-mode directory is blocked.

On OpenCode 2.6+ the host no longer caps code automations at a 30s default
(foreground shell is capped at 10 min), but these Pantheon MCP limits still
apply. Host Code Mode recipes (`tools.<name>`, `classify`, TS-stripping
`execute`, `sessionID`, `// @input:`) are documented with feature-detect and
legacy-host fallbacks in `.pantheon/code-mode/README.md` (Host Code Mode 2.6
recipes).

## Resolution

Code Mode resolves project-first: `.opencode/.pantheon/code-mode` is preferred,
then `.pantheon/code-mode`. `PANTHEON_PROJECT` overrides the working directory,
and the installed MCP uses `cwd: "."` so OpenCode supplies the workspace. A
global directory is used only when no usable project directory is available.
Once a project directory is selected, a missing or corrupt manifest fails closed
instead of falling back. `doctor` validates the manifest and every script's
SHA-256 without regenerating it.

## Status codes

Results use the shared nine-code contract: `OK`, `UNSUPPORTED`, `UNAVAILABLE`,
`INVALID_INPUT`, `INVALID_STATE`, `CONFLICT`, `CORRUPT_DATA`, `TIMEOUT`,
`ESCALATE`. With `json_output=true`, results carry a `status` field.

## Persistence is separate

Session persistence is provided by the Persistence MCP server. The bundled
code-mode payload contains execution helpers only and does not export or back up
a database. See [Memory](../MEMORY.md#persistence-checkpoints).

## Development assets

The local `.pantheon/code-mode/eval-*.py` helpers and any Promptfoo/evaluation
assets are development-only inputs. They are excluded from the npm tarball and
from the runtime manifest. `src/mcp/eval_store.py` is different: it is a shipped
runtime dependency of the MCP resources server, not an evaluation asset, so it
remains packaged.

Server setup and the tool reference are in [MCP](../MCP.md) and
[MCP Tools](../mcp-tools.md).
