# Pantheon Code Mode Scripts

Orchestration scripts executed via the `pantheon-code-mode` MCP server
(`execute_code_script`). All scripts live in this directory.

## Script Index

| Script | Language | Purpose |
|--------|----------|---------|
| `checkpoint_session.py` | Python | Full checkpoint management: init, save, status, resume, list, health, archive, cleanup |
| `checkpoint-session.sh` | Bash | Shell wrapper for `checkpoint_session.py` |
| `compress-inline.py` | Python | Inline context compression — score, compress, stats, batch modes |
| `example-sync.sh` | Bash | Minimal demo script for testing `execute_code_script` |

Session persistence is handled by the persistence MCP server. The code-mode
payload contains orchestration, checkpoint, compression, and evaluation
helpers only; it does not export or back up a database.

## checkpoint_session.py Commands

| Command | Description |
|---------|-------------|
| `init <slug>` | Create session.json and heartbeat.json |
| `save <slug>` | Save checkpoint + update heartbeat |
| `status <slug>` | Show human-readable session status |
| `resume <slug>` | Print latest checkpoint as JSON |
| `list <slug>` | List all checkpoints for a slug |
| `health <slug>` | Validate session consistency (required fields, checkpoint integrity, stale detection) |
| `archive <slug>` | Move session to `.pantheon/deepwork/archive/<slug>/` |
| `cleanup [--dry-run]` | Remove orphan directories, temp files, flag stale sessions |

## Invocation

From an agent prompt, call via the MCP tool:

```
execute_code_script("checkpoint-session.sh", args=["init", "my-task"])
```

Or directly for cleanup (which doesn't need `checkpoint-session.sh`):

```
execute_code_script("checkpoint_session.py", args=["cleanup", "--dry-run"])
```

All scripts are idempotent unless noted otherwise.

## Script Metadata (YAML Frontmatter)

Scripts may declare optional metadata in a comment-style YAML frontmatter
block at the top of the file (after the shebang). Comment lines keep the
script a valid executable in both bash and python:

```python
#!/usr/bin/env python3
# ---
# description: Runs the checkpoint save
# timeout: 5
# allowed_args:
#   - compress
#   - --text
# ---
import sys
...
```

Supported keys:

| Key | Type | Purpose |
|-----|------|---------|
| `description` | string | Human-readable purpose, surfaced in tool output metadata |
| `timeout` | int (seconds) | Per-script execution timeout override (default 30s, env-configurable via `PANTHEON_CODE_MODE_TIMEOUT`, capped at 300s). The subprocess is killed when it elapses. |
| `allowed_args` | list of strings | Allowlist of CLI args accepted by `execute_code_script`. Passing an unlisted arg is rejected before execution. Omit for unrestricted args. |

## Default timeout (`PANTHEON_CODE_MODE_TIMEOUT`)

Set `PANTHEON_CODE_MODE_TIMEOUT` (integer seconds) to change the default for
scripts that have no frontmatter `timeout:`. The value is clamped to
**1–300s** (`MIN_SCRIPT_TIMEOUT`..`MAX_SCRIPT_TIMEOUT`, matching the frontmatter
ceiling). Unset, empty, or non-integer values log a warning and keep the
built-in **30s** default. An explicit frontmatter `timeout:` always wins over
the env default and is itself capped at 300s.

Mapping vs host OpenCode 2.6.0: the host no longer caps code automations at a
30s default and caps foreground shell commands at 10 minutes. Those are host
policy limits, not a lift of Pantheon's MCP limits — `execute_code_script`
still enforces its own timeout (30s default, env up to 300s, frontmatter up to
300s) because the script runs in Pantheon's confined subprocess.

Metadata is exposed in two places:

- `execute_code_script(..., json_output=true)` returns a structured dict with
  `stdout`, `stderr`, `exit_code`, `duration_ms`, `timed_out`, `timeout_s`
  and `metadata` (the parsed frontmatter).
- `pantheon://code-mode/scripts/{name}` resource prepends a `# metadata`
  section when frontmatter is present.

Malformed or missing frontmatter fails open: the script executes with the
effective default timeout (30s unless `PANTHEON_CODE_MODE_TIMEOUT` is set) and
no arg restriction.

## Host Code Mode 2.6 recipes (feature-detected)

Docs only — these describe the **host** Code Mode surface for agents running
inside OpenCode 2.6+. Pantheon's MCP (`src/mcp/code_mode.py`) imports no host
APIs and none of these features are required for legacy hosts.

| Surface | 2.6 behavior | Recipe / fallback |
|---------|--------------|-------------------|
| `tools.<name>` | Host Code Mode exposes MCP tools as `tools.<name>` inside the execution sandbox. | Guard with `typeof tools?.<name> === 'function'`; otherwise fall back to calling the Pantheon MCP tool directly. |
| `classify` | Host `classify` helper returns labels / yes-no / ratings with probabilities instead of prose. | Use for fast routing; on hosts without it fall back to deterministic keyword/regex checks. |
| TS-stripping `execute` | Host `execute` accepts TypeScript and strips types before running. | Keep snippets valid plain JS where possible; do not assume type stripping exists on legacy hosts. |
| `sessionID` | Current session identifier is exposed to host Code Mode scripts. | Read defensively (`typeof sessionID === 'string'`); never assume it on legacy hosts or pass it as a security boundary. |
| `// @input:` | Host parses `// @input:` comments as declared inputs for host-side code scripts. | Optional metadata for 2.6+ only; Pantheon scripts stay `.sh`/`.py` with frontmatter, and `@input` must never be trusted for validation. |

Feature-detect before using any row above; a host without the surface must keep
working through the fallback column. Host 2.6 also removes the 30s default cap
on code automations (foreground shell is capped at 10 min), but Pantheon's own
timeout rules above are unchanged.

## Conventions

- **Wrapper pattern**: `.sh` files are thin wrappers that pass `$@` to a
  `.py` implementation. This keeps CLI ergonomics (shell-native `--flags`)
  while keeping logic in Python where it's more reliable.
- **Exit codes**: 0 = success / no issues, 1 = action taken (recovery
  dispatched, etc.), 2+ = error.
- **Paths**: Scripts resolve their own directory at runtime; never hardcode.
- **Output**: Artifacts go under `.pantheon/memory-bank/.tmp/` (gitignored).
  See `skill: artifact-management`.
