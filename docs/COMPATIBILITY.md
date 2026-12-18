# Compatibility and Support Policy

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/COMPATIBILITY.md)

This page is the only home of the support policy, the host gate rules, the Node
floor, and the known-issue list. Other pages state the support summary once and
link here.

## Supported hosts

Support is declared for an OpenCode **family**, not for individual minors. A
minor does not need its own measurement to be *supported* — but "supported" and
"measured" are different words here, and this page uses them precisely: the
evidence table below lists every host this repository has actually exercised;
every other 2.x minor is **expected** to work on the same contract and is
**not measured**.

- **OpenCode 2.x** — supported. Expected to work on every 2.x minor, including
  minors released after this document was written; *measured* only on the hosts
  in the evidence table (the newest is 2.6.0, a host-smoke measurement; see
  its row). 2.0 removed the OpenCode V1
  contract entirely: the package registers only the host-native plugin surface
  described in [Architecture](ARCHITECTURE.md).
- **Known broken: OpenCode 2.0.22.** It does not expose
  `ctx.permission.assert` (`src/plugin.ts`;
  `bench/results/p05-permission-matrix-2026-10-22.md:169`), so Pantheon's
  permission-ordering and bounded-read paths fail there. Do not install
  Pantheon on 2.0.22.
- **Node.js >=26.3.0** is the package floor; Python **>=3.11** is required for
  the optional MCP servers. The `node:sqlite` >=22.5 threshold for
  `pantheon_cost` is a capability threshold, not the package floor.

| Pantheon line | OpenCode 1.19.x | OpenCode 2.x | OpenCode 2.0.22 |
|---|---|---|---|
| **1.7.x** — **last line with V1 support** | Supported — V1 plugin | Supported — the plugin | Known broken — not supported |
| **2.0 and later** | Not supported | Supported — the plugin | Known broken — not supported |

A missing measurement is not a support gap, and it is not evidence of one
either. The plugin targets the OpenCode 2 contract and degrades feature by
feature when a host lacks an optional domain; it does not require a per-minor
blessing. The evidence table below lists only the hosts that have a record in
this repository; the rest of the family is expected to work, unmeasured.

## Node runtime floor

Pantheon declares `engines.node` as `>=26.3.0`. CI pins the official OpenCode
Node build at 26.4.0 for its own jobs, but that pin is a test-environment
choice, not the package floor; `.nvmrc` keeps 26.4.0 as the recommended
development version. Node 22, Node 24, and Node 26.0–26.2 are outside the
supported range.

This package floor does not imply that every OpenCode host runs on Node.
Official OpenCode 2.x ships a Bun runtime path and a separate Node build
pinned to Node 26.4.0, so the host runtime you choose does not move Pantheon's
package floor. No Bun minimum is asserted.

Below the floor the package still installs, but `postinstall` only warns and
skips its legacy-cleanup step; nothing else runs at install time. The
optional `pantheon_cost` SQLite backend has a separate, lower capability
threshold — `node:sqlite` on Node >= 22.5 — which does not lower the package
floor.

The pinned TUI dependency `@opentui/core@0.9.18` declares its own
`engines.node` floor of `>=26.4.0`, above Pantheon's package floor `>=26.3.0`.
The current development and CI runtime is Node 26.4.0; Node 26.3.x satisfies
Pantheon's manifest but is outside OpenTUI's declared engine range.

## The host gate

The gate runs in the plugin at load, not in an installer. Pantheon reads the
host version the plugin context reports (`detectHostVersion`, `src/plugin.ts`)
and **refuses** the load below `2.0.0` (`MIN_SUPPORTED_HOST_VERSION`,
`src/pantheon/install-guard.mjs`) with an explicit
`OpenCode >= 2.0.0 required` message naming the version it saw. The same check
also refuses a package below the minimum Pantheon line, one without the `./tui`
export, and one without the V2 agent roster (`inspectPantheonInstall`).

The host half of that gate is **advisory**, and deliberately so:

| What the host reports | Outcome |
|---|---|
| a version below `2.0.0` | **refused** — the load fails with upgrade guidance |
| `2.0.0` or newer | **allowed** — the floor is verified |
| no version at all | **allowed, labeled unverifiable** — the plugin loads and `host-version-unknown` is recorded as a runtime reduction |

The third row is the honest one: `ctx.app.version` is plumbing the host is not
obliged to expose, and refusing to load over an absent field would brick a
working install for a host detail that says nothing about compatibility. So the
plugin loads, and `getUnsupportedFeatures()` reports that the floor could not
be *checked* rather than implying that it was met. `inspectPantheonInstall`
returns the outcome explicitly: `hostVersion` is the version it read or `null`,
and `reasons` carries `host-version` when a reported version is below the floor
(alongside the package-shape reasons). The plugin records the unread-version
case itself as the runtime reduction `host-version-unknown`.

There is no binary `--version` probe and no install-time decision to make: the
host either loads the plugin or reports the refusal.

> **Retired — no reader in the codebase.** `OPENCODE_VERSION` and
> `OPENCODE_BIN` were read by `scripts/install/opencode-version.mjs`, which has
> been **deleted**, together with the installer that called it. Nothing in the
> repository reads either variable today — test harnesses may still set
> `OPENCODE_VERSION=v2`, and it is ignored. The resolution order those variables
> fed (explicit pin, an `opencode2` binary basename, then a sandboxed
> `--version` probe) is a record of what the deleted script did; it is not a
> current escape hatch, and no current failure is fixed by setting either
> variable.

## Config registration and the host's config merge

There is no config-writing step in this package. Registration is the host's own
`opencode plugin add pantheon-opencode`, which writes the plugin entry into
`opencode.json`; Pantheon never writes that file to register itself.

An OpenCode 2.x host also loads `opencode.jsonc` from the same config directory
when one exists and merges the two files: scalars from the `.jsonc` win, and
arrays are unioned. A `plugin`/`plugins` entry in `.jsonc` therefore joins the
effective plugin set instead of replacing the entry the host command wrote, and
the merge is silent. Keep the entries you want in `opencode.json` and delete the
duplicate from the `.jsonc`.

One cleanup does run automatically. From the plugin at setup, and from
`postinstall`, a one-time legacy migration backs up the config and then removes
legacy Pantheon entries from `opencode.json`/`.jsonc` — a singular `plugin` key
reference, a `pantheon-hooks` path, npx and copied-TUI forms, a stale version
spec — plus legacy MCP blocks (`inspectAndCleanLegacyConfigs`,
`src/pantheon/legacy-store-migration.mjs`). It removes or replaces those
entries; it translates no permission or agent keys.

The retired installer did more than that, and **none of it has a replacement**:

- it copied seven frontmatter keys (colour, description, mode, hidden,
  temperature, the model-invocation flag, `permission`) into per-agent config
  blocks;
- it derived native MCP permission rules from each agent's `mcp_tools`
  allowlist;
- it filled in top-level defaults only when absent — `default_agent`, a
  `permission` object, `permission.skill`, the `permission.bash` dev allowlist
  and per-server `permission.mcp.*`;
- it translated V1 permission keys to 2.x action names.

If your config needs any of that, write it by hand. The modules survive under
`scripts/install/` (`config-migration.mjs`, `mcp-permissions.mjs`), but no
shipped code path calls them; only tests do.

### Console workspace config precedence (OpenCode 2.6.0)

OpenCode 2.6.0 applies Console workspace config (`model`, `default_agent`,
`compaction`, `tool_output`, `media`, `warming`, `agents`) automatically through
the host's config merge; user and project config still override it. Pantheon's
agent transform treats that merged state as host-owned:

- it mutates only its own roster agent IDs (`agents/roster.json`), provisioning
  missing roster entries and leaving unknown Console/host agents untouched and
  never removed. The one exception is the V1 cleanup, which still removes
  agents whose IDs are in `LEGACY_AGENT_IDS` (`artemis`, `gaia`, `hephaestus`,
  `mnemosyne`, `nyx`, `prometheus`, `talos`);
- it preserves an explicit host/Console `default_agent`: `draft.default('zeus')`
  is only called when the roster includes `zeus` **and** either an optional host
  introspection getter/field reports no configured default **or** a
  fresh-install marker is present. **In practice `draft.default('zeus')` is
  effectively not set on real hosts, including fresh installs:** the pinned
  `AgentDraft` type exposes only
  setters (`default(id)`), and stock hosts provide neither default
  introspection nor fresh-install signals, so Pantheon conservatively preserves
  the host default instead of overwriting it. If you want Zeus as the default
  agent, configure `default_agent` manually in your user or project config
  (which overrides Console workspace config);
- active-preset model overrides apply only to Pantheon roster agent IDs, never
  to unknown/Console agents;
- string `system` prompts are appended to (never replaced), and non-string
  object/`SystemPart` shapes are left verbatim rather than overwritten.

**Manual note — verify on real host v2.6.0:** the exact merge order between
Console workspace config documents, the host's own agent transform, and plugin
agent transforms is unconfirmed offline. The defensive behavior above is proven
with the mocked Console draft in
`tests/pantheon/console-precedence.test.ts`; confirm on a live v2.6.0 host that
a Console `default_agent` and Console-defined agents survive a Pantheon load
before treating that precedence as measured.

## Historical note: OpenCode 1.19.x (removed in 2.0)

2.0 requires OpenCode 2.x. The V1 plugin line was removed. Of its old
registrations, only stale references are still recognized, for cleanup: a
singular `plugin` key entry and a `src/plugins/pantheon-hooks.ts` path are
stripped or migrated, never registered — the hooks file no longer exists in
this package, and `src/plugin.ts` today is the entry of the one remaining
plugin, not a V1 identity.

The V1 surface is kept here for history: it registered six tools
(`hashline_edit`, the three `pantheon_goal_*` tools, `pantheon_cost`,
`pantheon_model`), the BackgroundJobBoard lifecycle, the V1 event/tool hooks,
and the V1 compaction path.

On OpenCode `1.19.4`, with `bash`, `write`, and `edit` set to `deny` and `read`
set to `allow`, the host makes `bash` and `write` unavailable, produces no side
effect, and `read` still works. The proof is config-level, not hook-based: the
probe recorded zero `permission.ask` invocations. The permission request goes
to the client instead (`permission.asked`, `GET /permission`, then
`POST /permission/{id}/reply`), and a client `reject` does block the call.

## The OpenCode 2 path

The 2.x path is the only path: it registers the **native TypeScript toolset**
(including `memory_*`, `context_*`, `goal_*`, `code_*`, `pantheon_step_ledger`,
`pantheon_agent_forge`, `hashline_edit`, `pantheon_cost`, `pantheon_model`, and
`pantheon_local_decision`), event subscriptions, session hooks, a
read-only-enforcing `execute.before` hook (which also denies the orchestrator
`read`/`glob`/`grep` of source, tests and scripts), and — when the host exposes
it — `permission.evaluate` delegation-matrix enforcement. See
[Architecture](ARCHITECTURE.md) for the contract and
[OpenCode 2.x](opencode.md) for user-facing behavior.

## TUI plugin: OpenTUI 0.8 requirement

The `./tui` surface is built against `@opentui/core` and `@opentui/solid`
**0.9.18** (`src/plugins/tui/package.json`), above the `>=0.8.0` floor the host
raised for TUI plugins in OpenCode 2.2.3 — no 0.8 migration is outstanding. It
imports only `useKeyboard` and `useTerminalDimensions` from `@opentui/solid`
and touches neither the `ScrollBox` facade nor the `RenderContext`
clock/`onAnimationTick` APIs that 0.8 changed. `@opentui/core@0.9.18` declares
`engines.node >=26.4.0`; see [Node runtime floor](#node-runtime-floor).

## Verified versions (evidence)

This table is **evidence, not the boundary of support**. It lists only hosts
with a measurement recorded in this repository. A 2.x minor absent here is still
supported; it is simply unmeasured. Rows marked **Not measured** are named
explicitly so the gap is visible instead of being implied as coverage.

| Host | Contract | Evidence |
|---|---|---|
| `1.19.4` | V1 (historical) | `bench/results/p05-permission-matrix-2026-10-22.md` |
| `2.0.29` | 2.x | `bench/results/p05-permission-matrix-2026-10-22.md`; `bench/results/f4a-v229-admission-identity-2026-10-14.md` |
| `2.0.30` | 2.x | `bench/results/p05-permission-matrix-2026-10-22.md` |
| `2.1.0` | 2.x | `bench/results/p05-permission-matrix-2026-10-22.md` |
| `2.1.2` | 2.x | `bench/results/p05-permission-matrix-2026-10-22.md`; `docs/internal/validation.md` |
| `2.1.3` | 2.x | `bench/results/p05-permission-matrix-2026-10-22.md` |
| `2.3.2` | 2.x | E2E sandbox verification for `v2.2.0` (`memory_*`, `goal_*`, `code_*`, `hashline_edit`, `step_ledger`, `worktrees`, TUI `Dispatch` & `Todo`) |
| `2.4.x` | 2.x | **Not measured.** No gate row, no bench record, no sandbox run in this repository names a 2.4 host. Expected to work on the same contract; treated as unverified, not as covered. |
| `2.5.x` | 2.x | **Not measured.** At the 2.5.2 release the `host` gate pinned its matrix to `2.0.29` and `2.1.3` (`DEFAULT_MATRIX`, `scripts/release-gates.mjs`), so that release validated its package against those hosts, not against a 2.5 host: its `host.json` records only the two pinned rows. The host on the development PATH reported `opencode v2.5.0` — a version reading, not a compatibility measurement. |
| `2.6.0` | 2.x | **Host smoke measured; release gate run pending.** On 2026-12-17 `scripts/host-acceptance-smoke.mjs` passed against `opencode v2.6.0` (`version`, `tty`, and `serve`: the repo plugin loaded via `opencode serve` and created a session). A `2.6.0` boundary row is now in `DEFAULT_MATRIX` (`scripts/release-gates.mjs`) and the release workflow; the sandbox/tarball `host` gate measurement has not been recorded yet. |

The table above is a measurement record, not a release checklist. A new 2.x
minor is supported on release day; measuring it is optional evidence work, and
an unmeasured minor is reported here as unmeasured rather than implied to be
covered. If a 2.4/2.5 row matters for a release, add it to
`DEFAULT_MATRIX` in `scripts/release-gates.mjs` and record the gate output —
that is what produces a row. The `2.6.0` boundary row was added on 2026-12-17
after the host smoke passed; its first release-gate output is still pending.

## Pin policy and 2.4.1–2.6.0 capability shims

Registry check on 2026-12-17: `@opencode-ai/plugin` and `@opencode-ai/sdk` are
still latest at `1.19.6` (the current pins); `@opencode/plugin` is pinned at
`2.4.1` while `2.6.0`/`2.6.1` are published. The `@opencode/plugin` pin is
**kept at 2.4.1**, not bumped: 2.6.x drops the legacy `./gui` export surface
that the current TUI GUI bundle still imports and moves the shared
`@opencode/*` runtime stack to 2.6.x, while the TUI workspace carries its own
pin and lock. No OpenCode 2.6 runtime API is required by this package.

OpenCode 2.4.1–2.6.0 surfaces are instead exposed to TypeScript through the
optional structural interfaces and presence helpers in
`src/pantheon/host-capabilities.ts`: `session.form`, the `experimental.step`
session hook, `context.tool.call`, `ctx.experimental.automation`, plugin tool
`options.codemode`, `model.list`, and `Host.Entrypoints` GUI formats
(`psychoscript` manifest / `legacy-cjs` file). The helpers
(`hasForm`, `hasStepHook`, `hasAutomation`, `hasToolCall`,
`hasModelCatalog`) return `false` on old, partial, malformed or throwing host
contexts and never call host methods. Callers must feature-detect and fall
back; 2.6-only types are never imported at runtime. Revisit the pin when the
GUI workspace migrates off the legacy `./gui` entrypoints.

## End of life and known issues

**1.7.x is the last Pantheon line that supports an OpenCode 1.X host.** From
2.0 onward the line drops the V1 contract and requires OpenCode 2.x. This is a
Pantheon support boundary, not a claim that 1.7 lacked OpenCode 2 support.

- **OpenCode 2.0.22 is known broken.** It does not expose
  `ctx.permission.assert`, so the permission-ordering and bounded-read paths
  cannot run there. It is the only known-broken host in the supported family.
- A supported host is not required to have a measurement row. The table above
  is evidence; the supported family is the boundary.
