# Code Mode

Code Mode runs scripts through the `pantheon-code-mode` MCP server
(`execute_code_script`). A script runs only when it is explicitly approved.
Approval is recorded in `.pantheon/code-mode/manifest.json` with the SHA-256 of
each script:

```json
{
  "version": 1,
  "scripts": {
    "lint-and-test.sh": "<sha256>"
  }
}
```

## Approval rules

- **No manifest:** nothing runs. Scripts are never run implicitly.
- **Not listed:** refused until you approve it.
- **Changed after approval:** refused, because the SHA-256 no longer matches.

Approve or re-approve a script with the `approve_code_script` MCP tool:

```text
approve_code_script(script="lint-and-test.sh")
```

Run it again after you change a script.

## Limits

- The script is a file directly inside the project's `.pantheon/code-mode/`; no other path
  is accepted. `PANTHEON_PROJECT` picks another project.
- `.sh` runs with bash, `.py` with python3, and anything else with Node.
- It stops after 30 seconds. `PANTHEON_CODE_MODE_TIMEOUT` changes that: whole seconds, 1 to 300.

Pantheon ships no script of its own. Up to 2.12 it copied a few helpers into this folder; an
unchanged copy is cleaned up, and your scripts stay.

Server setup and the tool reference are in [MCP](../MCP.md) and
[MCP Tools](../mcp-tools.md).
