# Pantheon on OpenCode 2.6.0 — What Changed and What Remains

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/OPENCODE-2.6-ALIGNMENT.md)

This page is the user-facing record of the OpenCode **v2.6.0** alignment work
done in Pantheon **v2.8.1**: what changed, what was verified, and what is still
pending before v2.6.0 can be called *measured* end to end. Support policy and
host gate rules remain in [Compatibility](COMPATIBILITY.md).

## Overview

- **Host target:** OpenCode **v2.6.0** (changelog span v2.4.0 → v2.6.0, 10
  releases), against Pantheon **v2.8.1**.
- **Policy:** feature-detect + fallback. Every 2.6-only API is optional at
  runtime; older 2.x hosts keep working on the previous behavior. Where the 2.6
  contract could not be exercised offline, the change stays opt-in or
  observation-only until a manual host gate confirms it.
- **Measurement status:** the release `host` gate and the permission canary
  passed on `2.6.0` and `2.6.7` on 2026-12-22 (see
  [Compatibility](COMPATIBILITY.md#verified-versions-evidence)). Desktop v2.6.0 is
  still a manual gate; see [What still remains](#what-still-remains).
- **State:** this work shipped in Pantheon v2.8.2. The results below are from
  2026-12-17 and are kept as a record.

## What was done and improved

### Security and permissions (A1 + hardening)

`src/pantheon/auto-permissions.ts` was tightened to match the host's stricter
shell permission prompt (v2.4.0+) while keeping benign development commands
usable:

- **Strict shell parser**; `execute` now passes through to the host prompt
  instead of being auto-allowed. Kill-switch, read-only, and explicit deny rules
  are preserved.
- **Benign environment allowlist:** `CI`, `NODE_ENV`, `DEBUG`, `NO_COLOR`,
  `FORCE_COLOR`, `TZ`. `CI=1 node x.js` stays allowed; `FOO=1 node x.js` now
  asks.
- **Per-segment suite detection:** unconstrained test suites ask per command
  segment instead of being auto-allowed.
- **Auto-allow list trimmed:** `sh`, `bash`, `curl`, `sed`, and `awk` were
  removed; path-qualified binaries are never auto-allowed.
- **`node` / `python` fail closed:** they require a real relative script operand.
  Rejected: `-e`/`-c`/`-m`/`-r`/`--import`/`--loader`/`-i`, stdin (`-`), bare or
  options-only invocations, `/dev/stdin`, `/dev/fd/0`, `/proc/self/fd/0`, and
  absolute or `..` paths.
- **`tar` hooks blocked:** `checkpoint*`, `to-command`, `use-compress*`,
  `info-script*`, `new-volume-script`, `rsh-command`, `rmt-command`, including
  short attached forms, option clusters, and abbreviations.
- **`find` blocked actions:** `exec`, `delete`, `fprint`, `fls`.
- **Dangerous `rm` scanner:** detects wrappers (`bash -c/-cl/-cx/-lc`), `${HOME}`,
  `~`, `$HOME`, `/`, and `/*`, without false positives on quoted text.

Evidence: `tests/pantheon/auto-permissions.test.ts` (23/23) and
`tests/pantheon/policy-gates.test.ts` (54/54). User-facing rules are in
[Permissions, Gates & Delegation](PERMISSIONS-QUALITY-DELEGATION.md).

### Host compatibility and contracts (A2–A7)

| ID | Change |
|---|---|
| A2 | Removed the obsolete `OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS` flag from package scripts and EN/pt-BR docs; native sessions v2.6 and the step runner's `ctx.session.*` are documented instead. |
| A3 | Fixed documentation drift (`plugin.use` v2.5.0 install note, `//overrides` comment), added an honest 2.6.0 row to the compatibility evidence table and a 2.6.0 boundary to `scripts/release-gates.mjs` and the release workflow, and added the local host smoke (`scripts/host-acceptance-smoke.mjs`). |
| A4 | **Console workspace config precedence:** Pantheon only mutates roster IDs, preserves unknown agents and the host default, and keeps the system object/`SystemPart` and append-only policy string. `draft.default('zeus')` is set only when the roster includes `zeus` **and** (the getter reports no default **or** a fresh-install marker is present). Docs state honestly that stock hosts without introspection will not get the default set (set `default_agent` manually); `LEGACY_AGENT_IDS` cleanup is the one exception. Tests: `console-precedence` 12/12, `plugin-contract` 149/149. |
| A5 | **Compaction payload fail-safe:** new `src/pantheon/compaction-payload.ts` parses both ID carriers, validates the full shape, and is a complete no-op on malformed payloads, Fold, or idle compactions. Shape-only canary is env-gated (`PANTHEON_COMPACTION_CANARY=1`). The TUI no longer invents a 200k fallback and shows an honest "context limit unavailable". Context caps are documented in [Settings](SETTINGS.md) §4: Claude 432k auto-compact 367.2k, OpenAI 500k/272k, opt-outs, and `limit.context`. Tests: `compaction-failsafe` 5/5, `tui-cockpit` 24/24. |
| A6 | **OpenTUI 0.9.18** (`@opentui/core`/`@opentui/solid`, solid-js 1.9.12 kept) and **namespaced TUI preferences** (`tui-prefs:<workspaceID\|directory>`) with a one-shot migration from the legacy key and a per-namespace cache. `check:tui-dist` passes. |
| A7 | **Host capability shims:** new `src/pantheon/host-capabilities.ts` adds optional 2.4.1–2.6.0 interfaces and fail-open presence helpers (`hasForm`, `hasStepHook`, `hasAutomation`, `hasToolCall`, `hasModelCatalog`) that never throw. Package pins: `@opencode/plugin` 2.6.6 since 2.10 and `@opencode-ai/*` 1.19.6. |

### New capabilities adopted (B1–B9)

All are feature-detected with a working fallback on older hosts:

- **B1 — `session.form` structured approvals.** `approval-form.ts` uses the host
  form when `hasForm` reports it, polls `create` → `get`/`read` with a bounded
  60 s / 200 ms window and `AbortSignal`, and falls through byte-for-byte to
  `question` when unavailable. Normalization is strict: only an explicit
  affirmative string approves; malformed or unknown answers never do. Tests:
  `approval-form` 9/9, `plugin-contract` 149/149.
- **B2 — `experimental.step` adapter.** `step-hook-adapter.ts` registers one
  `step-observation` hook, dedupes against the legacy hook by session+step,
  normalizes tolerantly, and emits shape-only telemetry. It is observation-only
  until verified on a real 2.6.0 host. Tests: `step-hook` 6/6.
- **B3 — Host model catalog and provider discovery.** `host-model-catalog.ts`
  plus `model-pricing.ts` prefer the host catalog (no fetch/cache) with a
  `models.dev` fallback. Provider discovery formats (`openai`, `openrouter`,
  `litellm`) and `limit.context` are accepted; the `pantheon_cost`
  tool uses the catalog.
- **B4 — Configurable Code Mode timeout + 2.6 recipes.** `PANTHEON_CODE_MODE_TIMEOUT`
  (integer seconds, clamped 1–300, default 30; explicit frontmatter `timeout`
  wins and is itself capped at 300). Recipes live in the code-mode docs; see
  [Code Mode](reference/code-mode.md).
- **B5 — Context `tool.call` + `session.interrupt`.** `host-native-actions.ts`
  calls host tools through the execution context where available and interrupts
  sessions with an abort fallback; the step runner uses it.
  Tests: `host-native-actions`.
- **B6 — MCP skills from the host.** The contract (`io.modelcontextprotocol/skills`,
  `skills/list`, `skills/get`, sha256 digest) was verified offline against the
  local v2.6.0 binary and implemented **opt-in** via `PANTHEON_MCP_SKILLS=1` in
  `src/mcp/pantheon-mcp-server.mjs`. Without the flag the historical handshake
  and `pantheon://skills` resource remain unchanged. See [MCP](MCP.md) and
  [Environment Variables](reference/env-vars.md).
- **B7 — TUI observability.** Sidebar now shows cache-hit rate, subagent spend,
  and running jobs (`context.data.job.list`, feature-detected), with fail-open
  prompt hints (`resolvePromptHints`). Helpers live in `observability.ts`.
- **B8 — Subagent semantics.** Fixed a real gap: the native `subagent` tool was
  added to the read-only blocked set (`DEFAULT_BLOCKED_TOOLS`) and counted as a
  delegation target. Depth-2, `general`, and `subagent_join` canaries were added;
  the delegation policy stays intact. Tests: `delegation-policy` 384 checks,
  `delegation-enforce` 44/44, `delegation-matrix` 40/40.
- **B9 — Media recipes in skills, agents, and docs.** Feature-detected guidance
  for `generate_image` (up to 16 references, `aspect`, `resolution`, multiple
  outputs), `generate_video`, and `experimental.generate.transcription` in
  `src/agents/roster.json` and generated agents, the visual-review skill, and
  [Vision](guides/vision.md). No runtime imports.

### Structural work (C1a, C1b, C2)

- **C1a — GUI contract research.** The Psychoscript / `plugin.toml` contract was
  documented with offline evidence (manifest schema, CommonJS-only runtime,
  `GET /api/plugin/gui`, capability + SHA-256 trust model).
- **C1b — Desktop Cockpit port to Psychoscript.** The legacy Electron/SolidJS
  bundle was replaced by a plain-CommonJS plugin folder at
  `src/plugins/tui/gui/{plugin.toml,init.js,bridge.js,view.js,paths.js}`:
  - A **reduced, read-only 6-tab Cockpit** plus TitlebarItem, ComposerPill,
    SettingsPage, commands, dialogs, theme/locale/signals, and a host `Store`
    (`prefs`) for window preferences.
  - **Hardened rendering:** hostile snapshots are normalized/validated with caps,
    `__proto__` blocked, and render guards; the loopback snapshot endpoint uses a
    header token (`x-pantheon-cockpit-token`) and rejects control characters.
  - **Artifacts:** Markdown only under `.pantheon/deepwork`, `.pantheon/reports`,
    and `docs/adr`; 512 KiB cap, resolved-realpath confinement, `nlink > 1`
    denial, and a TOCTOU-safe single-open read.
  - **Capabilities:** `["network", "server-rpc"]` (never the broader
    `server-write`). `network` covers the shared `:4747` loopback read-only
    fallback (`GET /snapshot` and `GET /settings` with `?directory=`).
    `server-rpc` calls `pantheon.bridge` with multi-workspace `{ directory }`
    scoping and OpenCode v2.6.7 `{ output }` envelope unwrapping.
  - **2.6.7 Alignment, Settings & Cockpit Parity:** nested TUI
    `package-lock.json` is synced to `@opencode/plugin` `2.6.7`. Desktop
    exposes 10 Settings tabs (`Gates`, `Decision Router`, `Presets`,
    `Visual (TUI/UI)`, `Autonomy & Budgets`, `J1 Risk Gate`,
    `Updates & Legacy Cleanup` with two-step explicit `confirm: true`,
    `Changelog`, `Doctor` + Semantic Memory, `About`; 14 `[[settings_search]]`
    entries) and 6 Cockpit tabs (**List | Tree | Cards | Timeline** +
    **Execution Waves**, bounded `j-telemetry.jsonl` metrics,
    `read-memory-search`, honest Costs & Budget Summary). Decision Router
    supports schema v3 `routes`, structural OpenCode Go/Zen/OpenRouter model
    IDs, and `opencode-go-jev/gemini-decision-2`, while Autonomy budget caps
    persist in SQLite `~/.local/state/pantheon/decision-budget.sqlite` (never
    in `decision-router.json`). Linux TUI Cockpit adds Tree/Execution Waves,
    bounded `j-telemetry.jsonl` reader, `NO_COLOR`/ASCII rendering,
    Unicode-aware `cellWidth()`, and clear-resolved-alerts (`#605`).
  - **Server bridge:** `pantheon.bridge` is registered during plugin setup via
    `RpcDomain.register` (Phase 0.6, feature-detect, `dispose`). Methods:
    `snapshot`, `postBoardMessage`, `saveSettings`, `runAction`; allowlists on
    writes; `read-memory-search` is parameterized read-only SQLite; Ajv validates
    client payloads against strict schemas; settings persist separately under
    `pantheon.gui.settings`.
  - **Removed/renamed:** legacy `gui-experimental.cjs`, `tsdown.gui.config.ts`,
    `tsconfig.gui.json`, and `gui.tsx` are gone; `package.json` export
    `./gui-experimental` now points to `src/plugins/tui/gui/plugin.toml`; the
    screenshot harness is a paper-host validator. Docs (EN + pt-BR) were updated
    with the reduced read-only Cockpit, trust/storage model, historical
    pre-v2.6 screenshots, and the pending manual Desktop gate.
- **C2 — Host automations bridge.** `host-automations-bridge.ts` mirrors
  Pantheon schedules to the host automation API and back:
  - Cron with timezone (UTC default in both directions), `every` with resolved
    timezone, directory/projectID scoping, and orphan sweep.
  - Idempotent `pantheon:<id>` markers plus a hash stored in
    `.pantheon/schedules.json`; live `TriggerScheduler` reconciliation and
    reload (`reloadFromStore`) preserve in-flight fires and re-arm changed
    triggers.
  - Millisecond duration precision, shell timeout clamped to the host 10-minute
    foreground cap, import restricted to `pantheon:*` skipping `paused`/`done`
    with drift detection.
  - Tool `pantheon_host_automations` (`status`/`sync`/`import`) is exposed only
    when the host automation API exists and is blocked for read-only agents.
  - Docs in [Settings](SETTINGS.md) §5; the
    TUI **Autonomy** view mirrors host state (`scheduled by host`,
    `skipped_mirrored`).

## Quality and verification

All checks below were run locally on 2026-12-17; none published, tagged, or
committed anything.

| Gate | Result |
|---|---|
| Static checks: lint (630 files), `typecheck`, `check:plugin`, `check:tui-dist`, `check:generated`, `docs:lint`, `secret-scan`, `engine:check`, `package:validate` | PASS |
| `test:node` | 1430 pass / 2 skipped |
| `test:ts` | exit 0 |
| `test:ci` (pytest) | 577 pass / 1 skipped |
| `test:hooks` | 20 pass / 2 skipped |
| `test:tool-canary` | 23 pass / 26 skipped |
| `version:check`, `docs:check-changelog`, `release:dry-run` | PASS (no publish/tag/commit) |
| Local host smoke (`scripts/host-acceptance-smoke.mjs`, `opencode v2.6.0`) | PASS (version / tty / serve) |
| Isolated sandbox (`~/pantheon-sandbox`, dedicated HOME/prefix/venv) | PASS — pack, global install, postinstall, doctor (exit 0), MCP stdio initialize + `tools/list` (20 tools), TUI dist smoke, `opencode plugin add pantheon-opencode` |

Notes:

- Sandbox report: `/tmp/opencode/pantheon-sandbox-report.txt`; teardown done.
- `release:dry-run` runs `npm ci --omit=dev` in the repo, which prunes
  devDependencies — restore with `npm ci --ignore-scripts`.
- `opencode plugin add` prints an advisory legacy-bundle warning even though the
  `./gui-experimental` export points to `plugin.toml`; registration still works.

## What still remains

### 1. Manual gates (required before claiming v2.6.0 / Desktop validated)

1. **Desktop v2.6.0 Psychoscript:** load `gui/plugin.toml` on real OpenCode
   Desktop v2.6.0 — capability prompt (`network`), SHA-256 trust approval,
   `GET /api/plugin/gui`, `--plugin-hot` / `--plugin-dir`, real rendering of the
   6 tabs and `ui.*` fidelity, and `Server.RpcAsync` response wrapping. Refresh
   the pre-v2.6 screenshots under `docs/assets/gui`.
2. **Compaction on real host v2.6.0:** run with `PANTHEON_COMPACTION_CANARY=1`
   to confirm both ID carriers and Fold/idle behavior.
3. **Runtime contracts:** verify `session.form`, `experimental.step`,
   `context.tool.call`, and `session.interrupt` against the real 2.6.0 runtime
   (all are feature-detected with fallbacks today).
4. **Host automations:** confirm `update`, the `timeout` field,
   `Info.directory/projectID/status/tz`, and fractional/millisecond durations on
   a real 2.6.0 host.
5. **MCP skills:** verify a real session with `PANTHEON_MCP_SKILLS=1` exposing
   `<server>:<skill>` and the `ttlMs`/`cacheScope` fields.
6. **TUI:** validate OpenTUI 0.9.18 on WSLg, Konsole, and Zellij, and namespaced
   preferences per server in real host storage.

### 2. Non-blocking technical follow-ups

- **A1:** optionally reject Windows drive letters (`^[A-Za-z]:[\\/]`) in script
  operands; `-Wignore` cluster should ask (conservative); Node value-options
  (`--env-file`, `--openssl-config`, `--snapshot-blob`, `--icu-data-dir`) accept
  absolute/pseudo value paths; `xargs rm -rf /` falls to ask (never auto-allow);
  suite commands with extra args (`pytest -x`, `cargo test --workspace`,
  `go test ./...`) still need extra-arg validation; combined-test marker
  isolation.
- **A4:** test seam `setCanonicalRosterForTests` is exported; the
  `agent-transform-roster` marker is process-global in combined tests.
- **A5:** the P9 shadow adapter reads only the top-level `sessionID`; the real
  2.6 payload has not been measured yet.
- **A7 / B2 / B5:** `hasStepHook` uses an `app.version >= 2.6.0` heuristic that
  may false-positive until the hook fires; `hasExplicitStepMarker` is outside
  try/catch; add a runtime import note.
- **B3:** catalog snapshot is taken per setup (mid-session changes need reload);
  native decision route helper is dormant in production.
- **B6:** dynamic skill directories and `ttlMs`/`cacheScope` measurement remain.
- **B7:** `prompt.hints` is gated only on HomeStatus; cache-hit fallback may show
  the daily aggregate.
- **C2:** optional NITs (plugin-contract mock with automation for the
  blocked-set invariant; timer armed during fire; RED evidence note).
- **C1b:** keep duplicated artifact path constants in sync between client and
  server; `O_NOFOLLOW` fallback 0 and parent-directory race without `openat2`;
  `workspace_unavailable` 500 uses a generic client mapping; memory search is
  local-only; pre-v2.6 screenshots; pt-BR `COMPATIBILITY.md` is a reduced
  translation; `@opentui/core@0.9.18` declares Node `>=26.4.0` while the package
  floor is `>=26.3.0` (documented).

### 3. Operational and release

- After `release:dry-run`, restore devDependencies with `npm ci --ignore-scripts`.
- `prompts/validate-v2.8.1.prompt.md` budget adjustments remain noted.

## References

Related documentation:

- [Compatibility](COMPATIBILITY.md)
- [Settings & TUI](SETTINGS.md)
- [Installation](INSTALLATION.md)
- [Platforms](PLATFORMS.md)
- [MCP](MCP.md)
- [Artifacts](ARTIFACTS.md)
- [Code Mode](reference/code-mode.md)
- [Vision](guides/vision.md)
