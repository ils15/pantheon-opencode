# Pantheon Installation Guide — OpenCode 2.x

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/INSTALLATION.md)

Pantheon 2.x **requires OpenCode 2.x** (the OpenCode V1 contract was removed
entirely; 1.7.x was the last line with V1 support).

Pantheon ships as **one artifact**: the npm package `pantheon-opencode`, loaded
as an **OpenCode plugin**. Since v2.2.2 loading it through OpenCode's own plugin
manager is the **only** installation method — the copy-based installer CLI was
retired. The package declares **no `bin`** and no standalone CLI; its entry point
(`main` and `exports["."]` → `src/plugin/index.js`) is a prebuilt plugin bundle.
Loading it registers the agent roster, the skills, the server and TUI slash
commands, the native TypeScript toolset, and the TUI **in-process**. Nothing is
copied into your project, there is no `init` step, and the plugin works in **any
directory** — git repositories, worktrees, or empty folders.

## TL;DR (Quick Start)

```bash
# Install as a global package plugin
opencode plugin add pantheon-opencode

# List registered package plugins (a path-plugin entry may not appear here)
opencode plugin list

# Update check only — whether a newer version is available; not a load check
opencode plugin check pantheon-opencode

# Upgrade later (also available inside /pantheon-settings -> Updates)
opencode plugin update pantheon-opencode

# Remove
opencode plugin remove pantheon-opencode
```

Development and sandbox validation (repository checkout only):

```bash
npm ci --ignore-scripts
npm run doctor
bash scripts/test-opencode-sandbox.sh --prepare && bash scripts/test-opencode-sandbox.sh --run v2
```

- 5-minute walkthrough: [QUICKSTART.md](QUICKSTART.md).

## Requirements

| Requirement | Version | Why |
|---|---|---|
| **OpenCode** | `2.x` | The host that loads the plugin. OpenCode 1.x is not supported. |
| **Node.js** | `>=26.3.0` | The plugin bundle, its tooling, and the TUI run on Node. Declared in `package.json` (`engines.node`) and enforced by `scripts/node-engine-policy.mjs`. |
| **Python** | `3.11+` *(optional)* | The legacy Python stdio MCP servers. Nothing registers them for you — see [MCP](MCP.md). |
| **Git** | any recent *(optional)* | TUI git state and worktree workflows. |

- **Known broken:** OpenCode 2.0.22 does not expose `ctx.permission.assert`. The
  supported OpenCode family and the known-broken exception are in
  [Compatibility](COMPATIBILITY.md).
- Node 22, Node 24, and Node 26.0–26.2 are outside the supported range. With
  npm's default configuration a mismatched runtime emits `EBADENGINE` as a
  warning and `postinstall` skips its store migration and legacy cleanup, leaving
  the package installed without either. `engine-strict=true` makes npm stop the
  install itself. Switch with a user-managed version manager:

  ```bash
  nvm install 26.3.0 && nvm use 26.3.0
  # or: fnm install 26.3.0 && fnm use 26.3.0
  # or: volta install node@26.3.0
  ```

- The host's own runtime choice does not change Pantheon's package floor: the
  floor above is the requirement, not a recommendation.
- `node:sqlite` >=22.5 is only a capability threshold for the optional
  `pantheon_cost` backend, not the package's support requirement.

## Install

### Global install (default)

```bash
opencode plugin add pantheon-opencode
```

`opencode plugin add` installs the package as a **global package plugin** and
records it in the global OpenCode configuration (`~/.config/opencode`, or
`$XDG_CONFIG_HOME/opencode`). OpenCode loads it on its next start, in every
project you open.

### Project scope

`opencode plugin add`, `update`, and `remove` manage **global** package plugins
only. To scope Pantheon to a single project, add the same entry to the `plugins`
array of that project's `opencode.jsonc` by hand:

```json
{ "plugins": [{ "package": "pantheon-opencode", "options": {} }] }
```

### How the host discovers a plugin

- The host records a package plugin under the plural `plugins` key as an object
  entry — `{ "package": …, "options": { … } }` — which is the form it needs to
  deliver options.
- The host also auto-discovers every directory under `.opencode/plugins/` in the
  project and in the global config directory.
- A local path must be a **directory** containing an `index.ts`/`index.js`; a file
  path warns `must be a directory`, and a symlink is ignored.
- Pantheon's npm package is `pantheon-opencode`; the loaded entry point is the
  prebuilt bundle `src/plugin/index.js`. The `pantheon-opencode/plugin` subpath
  exports the TypeScript source of the same plugin.

### Pinning, ranges, and auto-updates

| What you add | Behavior |
|---|---|
| `opencode plugin add pantheon-opencode` (bare name) | Stays on the installed version until you update it. |
| `opencode plugin add pantheon-opencode@2.5.2` (exact version) | Pinned. This is the **only rollback path** — see [Upgrade](#upgrade). |
| `@latest`, a range, or a Git branch | Auto-updates on startup and every 24 hours. |

**OpenCode v2.5.0 stricter `plugin.use` policy:** installing the npm package
(`pantheon-opencode`, optionally pinned) is the safe path. Git/URL/alias plugin
installs require an exact allow rule: wildcards no longer match Git/URL specs,
and unparseable specs are blocked under a deny policy.

## Configure

Pantheon is configured **inside OpenCode**. There is no install-time wizard and
no CLI flags to remember: every surface below is a slash command.

| Surface | What it does |
|---|---|
| `/pantheon-settings` | The configuration panel: **Gates**, **Decision**, **Preset**, **TUI**, **Autonomy**, **J1 Safety**, **Updates**, **Changelog**, **Doctor**, **About**. The J1 tab is status-only (mode/threshold are env-configured and read at startup); Autonomy also lists persisted goals and read-only schedules. |
| `/pantheon-model` | Per-agent model overrides (deprecated front-end — prefer `/pantheon-settings` → **Models** or the `pantheon_model` tool; still works, see below). |
| `/pantheon-vision` | Vision mode, vision model, and tool fallback (see below). |
| `/pantheon-audit` | Three-layer audit: heuristic scan → Themis deep review → OWASP Top 10. |
| `/pantheon-optimize` | Archives or cleans completed deepwork sessions, prunes stale logs, and consolidates duplicate memory entries. |
| `/pantheon-deepwork` | Multi-phase task with persisted checkpoints and review gates. |
| `/pantheon-teamwork` | Coordinated team work: interview, one tracked plan, parallel isolated workers and reviewed merges. |
| `/pantheon-forge` | Detects the project stack and scaffolds stack-specific specialist agents. |
| `/pantheon-focus` | Pins the working goal for the current conversation (session-only). |
| `/pantheon` | Multi-perspective council synthesis. |

### Model overrides (`pantheon_model`)

There is no install-time model wizard. Per-agent overrides belong to the
`pantheon_model` tool and the `/pantheon-model` command; both write
`active-preset.json` and never write `.env` or a top-level `model`/`small_model`.
The `/pantheon-model` slash command is a **deprecated front-end** (visible hint
in the palette and in `commands/pantheon-model.md`; never silently removed):
the same status/set/reset management lives in `/pantheon-settings` → **Models**
(per-agent rows, project scope), while the tool stays canonical for arbitrary
model ids, `--effort`, and confirmed global changes.

```text
/pantheon-model status
/pantheon-model set --agent brontes --model opencode-go/gpt-5.6-terra --effort medium --scope project
/pantheon-model reset --agent brontes --scope project
```

The tool exposes explicit `status`, `show`, `set`, and `reset` actions and no
wizard: project-only, rejecting `scope=global` and authorization flags in the
same call. The `/pantheon-model` command with no arguments defaults to `status`;
the command's `set`/`reset` accept `--scope project|global`, and a global change
requires explicit `confirm` + `authorize_global`. Values must use
`provider/model-id`; an unknown model, invalid effort, or a non-canonical agent is
rejected (a valid effort above the model ceiling is clamped with a warning), and
a text-only model requested for vision produces a warning. Without an override the
host model stays intact; delegates inherit the parent chat model natively. See
[MCP Tools](mcp-tools.md#opencode-plugin-tools) and
[`/pantheon-model`](https://github.com/ils15/pantheon-opencode/blob/main/commands/pantheon-model.md).

### Vision

`/pantheon-vision [--global]` walks the interactive setup: credential and mode
check, resolved target and origin, then the model picker. It writes
`.opencode/opencode-vision.json` in the project, or
`~/.config/opencode/opencode-vision.json` with `--global`.

Resolution order for the effective model is env `PANTHEON_VISION_MODEL` → config
`visionModel` → active preset `vision.model` → automatic discovery in the host
catalog → built-in default; `PANTHEON_VISION_MODE` overrides the config `mode`.
Model precedence, the degradation chain (native model → vision MCP server → local
extraction), and credential rules are in [MCP](MCP.md#pantheon-vision).

### Decision routing (Jev)

The Zeus-only `pantheon_jev_decide` advisory tool registers automatically on
hosts that expose the native Decisions API, and does nothing until you configure
the user-level decision route. That configuration is a JSON file at
`$XDG_CONFIG_HOME/pantheon/decision-router.json` (default
`~/.config/pantheon/decision-router.json`), written with mode `0600`, plus the
SQLite admission ledger at `$XDG_STATE_HOME/pantheon/decision-budget.sqlite`.

The store contract, the gate chain, and the provider candidates are in
[Local decision router](reference/local-decision-router.md) and
[Native Decisions](reference/native-decisions.md). Performance tuning (hook
costs, prompt budget, model tiers) is in [Performance](reference/performance.md).

### Delegation

`subagent` is an OpenCode host tool, not a Pantheon API: availability, schema,
background support, and completion observability depend on the active runtime.
Pantheon registers no delegation tool of its own, and a background child session
is only available where the host's schema documents it. The brief, return
contracts, retry rule, and the caller/target matrix are in
[Architecture](ARCHITECTURE.md#delegation-mechanics).

### Worktree location (guidance for agents)

For parallel or risky work, the recommended persistent location is
`<project-parent>/.pantheon-worktrees/<exact-repository-directory-basename>/<task>`
(for example `/home/user/.pantheon-worktrees/My Project/feature-name`). Use the
project directory's exact basename, including spaces; do not normalize it into a
slug. This is guidance for agents only — installation and plugin load create no
worktrees or directories; `pantheon_worktree` and the ephemeral-worker tools
create them only when invoked.

## Upgrade

```bash
opencode plugin update pantheon-opencode
```

The same action is available interactively in `/pantheon-settings` → **Updates**.

On upgrade, the package's `postinstall` and the plugin's `setup()` run
`ensureLegacyStoresMigratedOnce(..., { cleanCopiedInstallArtifacts: true })`:
legacy `.pantheon/` stores are migrated once, and CLI-era leftovers (copied TUI
folders, copied agent/command/skill files, Python `.venv`/`.py` artifacts) are
removed from the OpenCode config directory. A failure there never fails the
install — the cleanup is best-effort and idempotent.

`src/pantheon/install-guard.mjs` refuses to run a broken tree: a package below
`MIN_SUPPORTED_PANTHEON_VERSION` (2.3.0), a host below `MIN_SUPPORTED_HOST_VERSION`
(2.0.0), or a half-loaded V1-shaped tree (no `./tui` export, no V2 agent roster)
fails `setup()` with an actionable message naming the loaded version and the fix
— pin `pantheon-opencode@2.3.0` explicitly, clear
`~/.cache/opencode/npm/pantheon-opencode@*`, and restart — instead of silently
producing a missing TUI and `Session.AgentNotFoundError`.

**Rollback** is pinning, and nothing else: `opencode plugin add
pantheon-opencode@<previous-version>`. There is no `restore` command and no
built-in downgrade. The upgrade paths, the 2.3.0 floor, and what changed between
lines are in [Upgrading](UPGRADING.md); the supported host matrix is in
[Compatibility](COMPATIBILITY.md).

## Verify

1. **The host loaded it** — `opencode plugin list` shows `pantheon-opencode`.
2. **Inside OpenCode** — open `/pantheon-settings` and read **Diagnostics** and
   **About**. About reports the version and the surfaces the running plugin
   registered; Diagnostics reports drift and legacy artifacts.
3. **Audit path** — `/pantheon-audit` runs the full three-layer audit.
4. **Health check** — from a Pantheon repository checkout, `npm run doctor`
   (equivalently `node scripts/doctor.mjs`) validates the tree it is pointed at;
   `--target <dir>` selects a config or project directory.
5. **Sandbox** — `bash scripts/test-opencode-sandbox.sh --prepare` then
   `bash scripts/test-opencode-sandbox.sh --run v2` installs into an isolated
   HOME and checks the plugin, its tools, and the TUI. This validates the
   prepared sandbox; it is not a support claim for every real host.
6. **Host-leg acceptance smoke** — from a Pantheon repository checkout,
   `npm run test:acceptance:host` (equivalently
   `node scripts/host-acceptance-smoke.mjs`) runs bounded, non-interactive
   checks against a real `opencode` binary: locatable via `OPENCODE_BIN` or
   `PATH`, runnable under a pseudo-TTY, and loading this repo's plugin via
   `opencode serve`. A missing binary is an explicit `DEPENDENCY_MISSING`
   failure (exit 1), never a PASS; `--full` additionally runs the complete
   2.7.0 acceptance suite in host mode.

## Remove

Unregister the plugin, and purge the stores first if you want them gone —
`/pantheon-settings` → **Updates** → **Purge Pantheon data**:

```bash
opencode plugin remove pantheon-opencode
```

- **Purge first if you want the stores gone.** `/pantheon-settings` → **Updates**
  → **Purge Pantheon data** removes the Pantheon-owned `.pantheon/` stores
  (memory, persistence, deepwork artifacts, logs) from disk. `opencode plugin
  remove` only unregisters the plugin; it does not delete data.
- **`opencode uninstall` is the host's own command**, not Pantheon's: it removes
  the global OpenCode cache and **keeps** session data, configuration, and state.
  Use it only if you are removing OpenCode itself.
- **There is no installer-based uninstall and no backup/restore command.** The
  only Pantheon-owned removal surfaces are the two above.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Agents not found / `Session.AgentNotFoundError` | The plugin is not loaded, or an older copied install is shadowing it | Run `opencode plugin list`, restart OpenCode, and remove stale entries from the project `plugins` array |
| Plugin not loading after install | The entry is a file path or a symlink, not a directory | Register the package (`opencode plugin add pantheon-opencode`) or a plugin directory under `.opencode/plugins/` |
| TUI sidebar missing | The TUI ships inside the package and loads at process start | Restart OpenCode; confirm `src/plugins/tui/dist/tui.js` exists in the installed package |
| Install warned `EBADENGINE` | Node below 26.3.0 | Switch Node and reinstall; see [Requirements](#requirements) |
| MCP servers not starting | MCP registration is manual — Pantheon does not write `mcp` config | See [MCP](MCP.md) and [MCP troubleshooting](MCP.md#troubleshooting) |
| Background delegation not available | The active host version/runtime does not expose it | Check the runtime's tool schema; OpenCode v2.6.0 local sessions can create and message other sessions directly without a flag, and Pantheon's step runner uses the native `ctx.session.*` APIs |

### Installing Pantheon on Windows/WSL

Each environment (Windows native vs. WSL/Linux) has its own OpenCode binary,
config directory, and Node install. Install Pantheon separately inside each
environment and never share a config directory between them.

## Installation flow

```mermaid
flowchart LR
    A["opencode plugin add pantheon-opencode"] --> B["Host resolves the package entry<br/>src/plugin/index.js"]
    B --> C["postinstall + plugin setup():<br/>Node floor, install-shape guard,<br/>one-time legacy store migration"]
    C --> D["Surfaces register in-process<br/>agents, skills, commands,<br/>native tools, TUI"]
    D --> E["Configure via /pantheon-settings,<br>/pantheon-model, /pantheon-vision"]
    E --> F["/pantheon ..."]
```

## TUI sidebar layout

```mermaid
block-beta
    columns 1
    block["Pantheon 2.x"]
        block("⎇ main")
        end
        block Sessions["▶ Sessions (N total)"]
        end
        block Commands["▶ Commands"]
        end
        block Agents["▶ Agents"]
        end
        block Config["▶ Config"]
        end
        block Memory["▶ Memory"]
        end
    end
```

## Appendix: package and dependency contract (maintainers)

The rest of this page is maintainer material for the repository, not steps an
end user needs.

### Workspace install

The TUI is a **root workspace**. `package.json` declares
`"workspaces": ["src/plugins/tui"]`, and the root `package-lock.json` carries a
`link: true` entry for `node_modules/pantheon-tui` resolving to
[`src/plugins/tui`](https://github.com/ils15/pantheon-opencode/tree/main/src/plugins/tui).
A single `npm ci --ignore-scripts` at the root installs the root project **and**
the TUI subpackage; there is no second install step, and
`npm ci --prefix src/plugins/tui` is not part of any workflow.

`npm ci` is the only accepted path: there is no fallback to `npm install`, and
`PANTHEON_ALLOW_NPM_INSTALL_FALLBACK` is not a supported escape hatch.

### Why `overrides: { "rolldown": "1.2.7" }` exists

`tsdown@0.23.0` requires `rolldown: "~1.2.7"`. The exact `1.2.7` override
satisfies that range and keeps the workspace and standalone TUI installs on the
same bundler, whose minifier output is part of the committed bundle. Pinning
tsdown alone does not pin its dependency; a direct `devDependency` would not hold
either because Node resolution can prefer a nearer nested copy. The root and
standalone TUI overrides both enforce the same version. tsdown 0.23.0's engine
range (`^22.18.0 || ^24.11.0 || >=26.0.0`) includes the project's declared Node
support floor (`>=26.3.0`).

Two consequences a maintainer must know before touching it:

- `overrides` **bypasses** range validation rather than erroring, so it can
  silently contradict a dependent's declared range.
  `tests/tui-workspace-lock.test.mjs` asserts the override against `tsdown`'s
  declared range and that the root lock resolves exactly one `rolldown`; CI
  additionally asserts the installed version is exactly `1.2.7`.
- Changing it can alter minifier output and break the `TUI dist freshness` gate.
  Update both overrides, regenerate both locks, rebuild `dist`, and review the
  generated diff together.

`tsdown` stayed at `0.23.0` in the 2.3.4 dependency refresh on purpose. Every
later release needs a newer Rolldown, verified with
`npm view tsdown@<v> dependencies.rolldown`: `0.23.1` → `~1.2.13`, `0.23.2`–`0.23.4`
→ `~1.2.15`, `0.23.5` → `~1.2.16`, `0.23.7` → `~1.3.0`. The pinned `1.2.7`
satisfies none of those, so bumping `tsdown` is a four-part change: both
manifests, both locks, the committed `dist`, and the `want='1.2.7'` literal in
the `Assert rolldown override resolved to the pinned version` step in
`.github/workflows/ci.yml`.

### TUI production security overrides

The root and standalone TUI manifests override `@babel/core` (security floor
`>=7.29.6`) and `seroval` (security floor `>=1.6.3`). The affected packages are
reachable from the shipped TUI runtime; these pins must stay at or above the
audited security floors while upstream `@opentui/solid@0.9.18` pins Babel
`7.29.7` and requires Solid `^1.9.12` as a peer.

`solid-js` stays pinned to the exact `1.9.12` peer required by OpenTUI rather
than allowing a workspace copy to drift. `tests/tui-workspace-lock.test.mjs`
checks both lock trees, asserts both floors, and exercises the Seroval serializer
API used by Solid's server renderer. Run that regression, both clean install
paths, and the production audit before changing these overrides.

### TUI dev build

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run build --prefix src/plugins/tui
```

TUI plugins load at process start, so restart OpenCode after each build. Never
add [`src/plugins/tui`](https://github.com/ils15/pantheon-opencode/tree/main/src/plugins/tui)
to `opencode.json`; that file is packaged and merged into user configs.

### Coverage reporting

`npm run coverage` runs the Node test suite under Node's built-in
`--experimental-test-coverage` and prints line/branch/function coverage for the
`.mjs`/`.js` modules under `scripts/` and `src/`. It adds **no** dependencies and
enforces **no** threshold — the repository has no established coverage floor, so
a percentage gate would fail immediately on pre-existing untested code and block
unrelated work. The number is a baseline to improve against, not a gate.

What it does **not** cover: `test:ts` is a hand-rolled `tsx` loop with no
`node --test` runner, so the TypeScript sources under `src/` are entirely
unmeasured by this command; `test:ci` is pytest and reports no JavaScript
coverage at all. Python coverage additionally requires `pytest-cov`, which is not
declared in any requirements file.
