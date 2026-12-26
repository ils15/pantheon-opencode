# Files it writes

Everything about a project stays in its `.pantheon/` folder, except the decisions, which go to `docs/adr/`.

Pantheon adds the folder to `.git/info/exclude`, git's private ignore list, so notes and logs do not end up in a commit. Your `.gitignore` is not changed, and a project that already commits part of the folder is left as it is. To share a file with your team, such as the settings:

```bash
git add -f .pantheon/overrides.json
```

## In the project

| Path | What it holds | Can I delete it? |
|---|---|---|
| `.pantheon/deepwork/<name>/` | Plans: `plan.json`, `PLAN.md` and the history | Yes, after the work is done |
| `.pantheon/reports/` | Reports | Yes |
| `.pantheon/ledger/` | Steps, proof, approvals and pauses | Yes, with no work in progress |
| `.pantheon/board/messages.ndjson` | Messages between agents | Yes |
| `.pantheon/memory/memory.db` | The [memory](../concepts/memory.md) | Only if you want it to forget |
| `.pantheon/cache/code-map.db` | The map of functions, types and imports | Yes, it is built again |
| `.pantheon/playbooks/` | Ways of working that went right | Yes |
| `.pantheon/telemetry/`, `.pantheon/logs/` | Events and logs, only on your computer | Yes |
| `.pantheon/active-preset.json` | The models you chose | It goes back to the default |
| `.pantheon/overrides.json` | Checks turned on or off in this project | It goes back to the default |
| `docs/adr/` | Decisions. **They go into Git.** | It is part of your project |
| `../.pantheon-worktrees/<project>/` | Temporary copies for parallel work | Yes, with nobody working |

## Outside the project

| Path | What it holds |
|---|---|
| `~/.config/opencode/pantheon-overrides.json` | Checks turned on or off for all projects |
| `~/.config/opencode/opencode-vision.json` | The model for pictures, for all projects |
| `~/.config/opencode/.pantheon/whats-new.json` | The last version whose news you closed. Delete it to see them again |

## Send it to another computer?

`docs/adr/`, `.opencode/agents/` and `.opencode/skills/` go with the repository. The rest stays. If you want to take a plan along, copy its folder.

## Clean up

`/pantheon-optimize` shows what is old. With `--archive` it keeps a copy, with `--clean` it deletes.
