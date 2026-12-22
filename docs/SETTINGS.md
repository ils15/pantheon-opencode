# Settings, Command Palette & TUI Surfaces (`/pantheon-settings`)

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/SETTINGS.md)
> Design background: [Pantheon 2.0 — Modern Install, Settings UI, and Update Flow](design/2.0-settings-and-install.md).

Pantheon exposes an interactive, non-destructive TUI inside OpenCode 2.x across
the **Home screen**, **Composer autocomplete**, **Session Sidebar**, **Mission
Control Cockpit (`/pantheon-cockpit`)**, **`/pantheon-settings`**,
**`/pantheon-artifacts`**, **`/pantheon-todo`**, and the reduced read-only
**OpenCode Desktop Cockpit** (Psychoscript `src/plugins/tui/gui/plugin.toml`:
`TitlebarItem`, `ComposerPill`, `SettingsPage`, Panel/commands/dialogs fed by
the loopback `PANTHEON_COCKPIT=1` envelope and confined workspace artifacts).
The plugin requests only the `network` capability (Desktop asks to enable the
plugin and lists it), sufficient for the read-only loopback path; `server-write`
is intentionally omitted pending real Desktop v2.6.0 validation. The
`pantheon.bridge` server RPC is registered server-side (Phase 0.6,
`RpcDomain.register`, feature-detect), while GUI writes stay disabled by default
and need explicit `cockpitRpc: true` plus host `server-write` approval (the only
RPC gate; no Pantheon-level auth) and a successful probe. Window prefs use the
host `Store` (`prefs`); server `saveSettings` writes a separate allowlisted
copy under plugin storage `pantheon.gui.settings`. Artifacts are Markdown-only
under `.pantheon/deepwork`, `.pantheon/reports`, `docs/adr`. Manual validation
on OpenCode Desktop v2.6.0 is still pending.

---

## 1. Entry Points & Command Palette

- **Home screen & Sidebar:** displays the active Pantheon status badge
  (opening `/pantheon-settings` directly in a centered large floating dialog)
  plus clickable `▸ Plan`, `◈ Artefatos (N)`, `◈ Cockpit`, `◈ Dispatch`, tools/gate,
  and `Todo` blocks.

![OpenCode Home screen with Pantheon active](assets/tui/home-status.png)

- **Slash commands (`/pantheon*`) & `Ctrl+P`:** typing `/pantheon` shows the
  native command popup; clicking the `↑ vX.Y.Z` update badge in the Home footer
  or Sidebar header also opens **Updates** inside `/pantheon-settings`, and the
  **What's New** card opens automatically once after an upgrade (and remains
  accessible in **Settings → About / Changelog**).

![Pantheon slash commands autocomplete in OpenCode TUI](assets/tui/commands-autocomplete.png)

| Command | Alias / Palette | What it opens |
|---|---|---|
| `/pantheon-settings` | `Pantheon: Settings` | 10-tab interactive settings window (`docked` / `dialog` / `fullscreen`, including **Updates** & **Changelog**) |
| `/pantheon-cockpit` | `/cockpit` · `Pantheon: Mission Control Cockpit` | 3-page Mission Control Cockpit (`Overview`, `Team`, `Safety & Steps` — the last also carries read-only Deepwork, Waterfall, and Audit sections below the fold) — also opens the reduced read-only 6-tab Psychoscript Desktop Cockpit (pending Desktop v2.6.0 validation) |
| `/pantheon-artifacts` | `/artifacts` · `Pantheon: Docs & Plans` | Full-screen (`ui.router` `<scrollbox>`) & modal viewer for `Plan`, `Report`, and `Decision (ADR)` files with search & `[done/total]` progress |
| `/pantheon-todo` | `Pantheon: Tasks` | Interactive session Tasks panel with wrapped text, status filter (`f`), and live updates |

> **Consolidated TUI commands:** `/pantheon-updates`, `/pantheon-whats-new` (`/whats-new`), and `/dispatch` (`/pantheon-dispatch`) were retired from the slash-command list in favor of `/pantheon-settings` (Updates/Changelog tabs), automatic upgrade **What's New**, `/pantheon-cockpit`, and clicking the sidebar **Dispatch** block directly.

All interactive dialogs support both **keyboard navigation** (`Tab`, `↑`/`↓`,
`←`/`→`, `Enter`, `Ctrl+S`, `Ctrl+R`, `Esc`) and **mouse clicks** (tabs, rows,
value cyclers, action buttons, and sidebar badges).

**Long names never hide behind the ellipsis (2.8):** at the render site, row
names end-ellipsize (24-cell budget) and model values middle-ellipsize
(32-cell budget) so the provider prefix and the trailing `:variant` always
survive; selecting the row repeats the full name/value in its detail note.
In Desktop the same full text sits in the element `title`. Builders never
pre-slice, so changelog titles are clamped exactly once, at render.

**Command autorouting suggestions (advisory only):** the prompt hook runs
the deterministic classifier in `src/pantheon/command-autorouting.ts` on
every prompt and appends a one-line advisory suggestion (e.g.
`/pantheon-audit`, `/pantheon-deepwork`, `/pantheon`) when the prompt clearly
fits a single domain; Zeus may then offer it in one line. Suggestions are
never dispatched silently, ambiguous prompts abstain (nothing is appended),
council intent still means `/pantheon`, and a `/pantheon-focus` pin is
conversation-only and non-durable. Disable all suggestions at runtime with
`PANTHEON_COMMAND_AUTOSUGGEST=0` (`0`/`false`/`off`/`no`); the kill-switch is
consulted in the prompt hook, so no suggestion line is appended while it is
set. Slash-command invocations increment a bounded in-memory counter keyed
by canonical command name only (aliases such as `/teamwork` count under
`/pantheon-teamwork`); arguments and prompt text are never recorded, and
nothing is persisted.

---

## 2. Tabs Inside `/pantheon-settings`

Ten tabs, in order: `Gates`, `Decision`, `Preset`, `TUI`, `Autonomy`,
`J1 Safety`, `Updates`, `Changelog`, `Doctor`, `About` (the `Decisão`,
`Autonomia`, `Segurança J1`, `Atualizações`, and `Sobre` titles in pt-BR).
The order is deliberate muscle memory — the 2.8 IA pass kept it and changed
copy instead.

### `Gates` — Scoped Behavior & Guardrails
Toggle edit scope (`global` vs `project`), installed governance skills
(`Auto-continue`, `TDD with agents`, `Code review checklist`, `Prompt refinery`),
and execution gates (`Idle todo enforcer`, `Context pruner`, `J1 risk gate`),
persisting atomically to `pantheon-overrides.json`.

![Pantheon Settings Gates tab](assets/tui/settings-gates.png)

### `Decisão` / `Decision` — Jev Arbitrage & Routing Credentials
Enable or switch the advisory decision mode (`local`, `auto`, `explicit`), cycle
across configured decision models, inspect cloud access gating, and audit
read-only credential status without ever persisting secrets.

![Pantheon Settings Decision tab](assets/tui/settings-decision.png)

### `Preset` — Global Tier, Vision & Per-Agent Models
Switch the active global model tier (cycle: `none`, `go-free`, `go-fast`,
`go-premium`, `go-hybrid`, `anthropic`, `openai` — `none` deletes the global
marker, the CLI contract; a project marker, when present, wins and shows
read-only) and configure the default `vision_describe` model
(`opencode-vision.json`).

The tab's **Per-agent models** group is the Settings-side management surface for
per-agent overrides (`overrides.agents[agent]`): one row per canonical agent
shows its effective override model (or `none` = inherit the preset/chat model).
Cycling a row sets that agent's **project** override; cycling back to `none`
resets it. The cycle offers `none`, the current override (if any), and the
curated model list (the vision-model options sans `auto`). Cycling clears the previous effort variant.

For the full OpenCode catalog, use `pantheon_model` with `action: "catalog"`.
The list reflects the latest plugin setup. To go beyond the suggestions, use
`action: "set"`, `agent`, `model` and optionally `effort` with the exact variant
ID. V2 writes only to the project. Reload the configuration to apply the choice.
See [route validation](ROUTE-VALIDATION.md).

![Pantheon Settings Preset tab](assets/tui/settings-preset.png)

### `TUI` — Bilingual UI, Theme, Gauges & Layout
Switch language (`auto` / `pt-BR` / `en`), layout density (`comfortable` vs
`compact`), surface mode (`docked` / `fullscreen` / `dialog`), status separators,
gauge style (`line`, `block`, `smooth`, `ascii`, `dots`, `braille`), and sidebar rows.

![Pantheon Settings TUI customization tab](assets/tui/settings-tui.png)

### `Autonomia` / `Autonomy` — Auto-Continue Loop, Persisted Goals, Schedules & Decision Budgets
The writable rows are **config**: the auto-continue loop (`enabled` /
`disabled`, `maxContinuations`, cooldown in ms — the turn-to-turn runner has
run since 2.8 when enabled, and staged values apply after an OpenCode
restart, which the tab flags) and the Jev monthly / per-decision USD budget
caps, alongside the read-only decision gradient reference.

Two read-only live groups sit below them, labeled as what they are:

- **Persisted goals** — GoalStore goals read from `.pantheon/goals/` (persisted
  `status`, `objective`, `continuationCount`; manual memory goals are skipped
  and counted, never conflated). The runner's live timers/counters are
  in-memory and are **not** read or derived here. A corrupt goal file banners
  "state unknown, not empty" while valid goals still list.
- **Schedules** — a read-only listing of `.pantheon/schedules.json` (no
  pause/remove/edit yet). Next-run is honest by source: a stored `nextRunAt`
  verbatim (`stored`), else `lastRunAt + intervalMs` (`derived-interval`),
  else "next computed by runner" (`runner`). A corrupt store fails closed
  with a banner — never shown as an empty schedule list.

![Pantheon Settings Autonomy tab](assets/tui/settings-autonomy.png)

### `Segurança J1` / `J1 Safety`, `Atualizações` & `Changelog`
- **J1 Safety (status only — nothing here is writable):** the tab only reports
  the risk gate — mode (`off` / `shadow` / `warn` / `enforce`; `warn` is
  reserved and behaves as `shadow` in this release), enforce threshold
  (default `0.8`, deny at or above, range `0..1`), and gate state. Mode and
  threshold are env-only — `PANTHEON_J1_RISK_SCORE` (`1`/`on`/`true`/`shadow`
  → `shadow`, `enforce`, `warn`; unset or unknown → `off`) and
  `PANTHEON_J1_ENFORCE_THRESHOLD` (invalid or out-of-range falls back to
  `0.8`) — read once at plugin startup, so a restart applies changes; nothing
  in the window changes them (the Gates tab can only disable the gate via
  overrides). Long names/values ellipsize in their columns; the full text
  appears in the note column on the selected row.
- **Atualizações (`Updates`):** check the active npm dist-tag (`latest` / `beta`),
  trigger updates, and run **Legacy & Drift Cleanup** — embedded in this tab
  by design, in its own group — to prune obsolete V1 artifacts and stale
  coexisting OpenCode npm caches (`~/.cache/opencode/npm/pantheon-opencode*`).

![Pantheon Settings Updates and Legacy Cleanup tab](assets/tui/settings-updates.png)

- **Changelog:** browse recent release notes right inside the settings window.

### `Doctor` (Diagnostics) & `Sobre` / `About`
- **Doctor:** inline file-derived health check (install state version,
  Node.js runtime floor, overrides validity, and decision config presence).

![Pantheon Settings Doctor tab](assets/tui/settings-doctor.png)

- **Sobre / About:** live summary of runtime, active preset/Jev/J1 state, and
  the grouped inventory of the **native TypeScript tools**. Its **Commands &
  automation** group reports the shipped command count and aliases (13
  commands, 6 aliases — no new commands in 2.8), workflow manifests as
  structural-only (`structural-ok` is never presented as server-valid; the
  `check:workflows` validator stays the authority), the autosuggest
  kill-switch state (`PANTHEON_COMMAND_AUTOSUGGEST`), and the usage counter
  as in-memory-only. The same group carries two status-only lines:
  **Experimental A2A** is a library adapter with no serving endpoint, and
  the **SWE-eval harness** is test-time only — results surface via execution
  receipts and baseline reports, not a serving surface.

![Pantheon Settings About tab showing native tools inventory](assets/tui/settings-about.png)

---

## 3. Related Interactive Dialogs & Panels

- **TUI Mission Control Cockpit (`/pantheon-cockpit`):** unified 3-page operational
  cockpit (`Overview`, `Team` Gantt & activity stream, `Safety & Steps` step summary;
  tab IDs `swarm` and `flightdeck` unchanged),
  navigable via `1–3`, `Tab`, arrows and `PgUp`/`PgDn` (`o` opens the selected
  subagent, `w` the one waiting for you) and from the Home `◈ Cockpit` badge. Below the
  fold of `Safety & Steps`, three read-only TUI sections (the reduced Desktop
  Psychoscript **Safety & Steps** tab shows only persisted ledger/readiness
  summaries; these sections are not mirrored there):

  - **Deepwork Plans** — each `plan.json` plan as `[done/total]`, a
    pending-decisions badge, blocked/failed count, and `updated=` stamp;
    expanding a plan shows its tasks, pending decisions, and `done_when`
    criteria count. A corrupt `plan.json` banners "state unknown, not empty".
  - **Waterfall / Traces** — persisted spans from
    `.pantheon/telemetry/waterfall.jsonl` (`✓`/`✗` status, short trace/span
    ids, duration); corrupt lines are counted and skipped, never hidden.
  - **Audit** — the durable approvals inbox (computed-pending first with a
    countdown, then history; **read-only** — approve/reject stays in the chat
    approval flow), policy/Jev decision receipts with hash `✓`/`✗` (invalid
    receipts are listed, not trusted), counsel receipts plus a teamwork
    board-message count, and review verdicts — summary-only unless a lens
    breakdown was recorded ("summary only — no lens breakdown recorded").

  Two smaller honesty rules ride along: the **Needs Your Attention** queue is
  ranked `decision > failure > review > stuck > quota`, and `decision` is
  only ever sourced from board `question`/`deadlock` tags (and live child
  permission/question waits) — never inferred from arbitrary text. And a step
  whose ledger record carries a Best-of-N outcome gains a `best-of-n:` detail
  line (`winner=… candidates=… receipt=…` shortened to 8 chars, plus
  `reason`/`status` when recorded; a missing winner reads `winner=none`,
  never an invented candidate).

![Pantheon Mission Control Cockpit Overview tab](assets/tui/cockpit-overview.png)

![Pantheon Mission Control Cockpit Team tab](assets/tui/cockpit-swarm.png)

![Pantheon Mission Control Cockpit Safety & Steps tab](assets/tui/cockpit-flightdeck.png)

> **Legacy Desktop screenshots:** the three images below are pre-v2.6
> Electron/SolidJS captures kept as history; they are not current Psychoscript
> rendering and remain pending regeneration during manual Desktop v2.6.0
> validation.

![Pre-v2.6 legacy Desktop Cockpit Deepwork Plans screenshot](assets/gui/cockpit-deepwork.png)

![Pre-v2.6 legacy Desktop Cockpit Waterfall screenshot](assets/gui/cockpit-waterfall.png)

![Pre-v2.6 legacy Desktop Cockpit Audit screenshot](assets/gui/cockpit-audit.png)

- **What's New:** rounded card layout shown once automatically on version
  upgrade, with pagination (`‹ Anterior` / `Próxima ›`) and dedicated close
  button (`OK, Entendido` / `OK, Got it`). See
  [The What's-new TUI window](reference/whats-new.md).

![What's New dialog in OpenCode TUI](assets/tui/whats-new.png)

- **Built-in Artifacts Viewer (`/pantheon-artifacts`):** inspect Deepwork `PLAN.md`,
  reports, and ADRs in full-screen `<scrollbox>` or modal mode without leaving
  your session, with read-only **Memory** and **Playbooks** subsections below
  the list — see [Artifacts & `/pantheon-artifacts`](ARTIFACTS.md).
- **Interactive Todo (`/pantheon-todo`):** inspect wrapped session `todowrite`
  items with status filter (`f`) and live updates.
- **Live Sidebar & Dispatch Panel:** track token/cache telemetry and subagent
  costs in real time by clicking the sidebar **Dispatch** block — see
  [OpenCode 2.x](opencode.md#dispatch-sidebar-block).

---

## 4. OpenCode 2.6.0 Context Caps, Auto-Compaction & `limit.context`

- **Host context caps / auto-compaction defaults (v2.6.0):** the host applies
  provider context caps with automatic compaction around the reported
  defaults — Claude **432k** context / auto-compact near **367.2k**, and OpenAI
  **GPT-6.1+** **500k** / **272k**. These are host defaults, not Pantheon
  settings; Pantheon never replaces the host compaction summary.
- **Opt-out flags:** disable the host caps per provider with
  `-opencode.provider.claude-context-caps` (Claude) or
  `-opencode.provider.openai-context-caps` (OpenAI).
- **`limit.context`:** Pantheon's Sidebar Context gauge and Cockpit read the
  window from host/model metadata (`model.limit.context`, via the host model
  catalog) rather than a hardcoded window constant. When the limit is unknown,
  the gauge omits the percentage/limit instead of inventing one.
- **Idle/Fold compaction payloads:** `session.hook("compaction")` accepts both
  id carriers (`sessionID` and `session.id`), validates `messages`/`system`
  before mutating, preserves the existing context injection for known shapes,
  and is a **total no-op** on unknown Fold/idle shapes (no prune, no inject, no
  throw). Malformed `messages` or object `system` values are never mutated.
- **Manual host 2.6.0 gate:** the real hook payload must be re-measured on
  OpenCode v2.6.0 before claiming measured support. Enable the shape-only
  canary with `PANTHEON_COMPACTION_CANARY=1`; it appends one
  `[compaction-canary]` line (payload keys, id-carrier types, channel kinds and
  lengths — never values or secrets) to `.pantheon/logs/hooks.log`. It is
  inert by default (`0`/`false`/`off`/`no` also disable it).

---

## 5. Host Automations Bridge (`ctx.experimental.automation` / `/automation`)

- **Feature-detected (OpenCode 2.4.1+ / 2.6.0):** Pantheon's
  `src/pantheon/host-automations-bridge.ts` bridges `.pantheon/schedules.json`
  entries to the host automation API (`ctx.experimental.automation`) only when
  `create`, `list` and `delete` are callable; `update` is optional and checked
  before use. On hosts without the API the bridge is a no-op: no store writes,
  no markers, no tool registered, no discovery log, and Pantheon's own
  `src/pantheon/trigger-scheduler.ts` keeps its legacy behavior unchanged.
- **Explicit invocation (no silent automation):** plugin setup constructs the
  bridge I/O-free and registers the `pantheon_host_automations` tool (action
  `status` default, `sync`, or `import`) only when the host automation API is
  present. Setup never auto-syncs or auto-creates host automations. `status`
  reports capabilities/guidance without host calls, `sync` mirrors local
  schedules, `import` adopts host-managed automations. Reload/dispose clears
  the bridge and the tool; the discovery hint (`[host-automations]` in
  `.pantheon/logs/hooks.log`, methods only) is logged once per setup lifecycle
  and logs nothing on legacy hosts.
- **Workspace/directory scoping:** every host `list` and `create` carries
  `directory: <resolved workspace directory>`; listed `Info.directory` and
  `Info.projectID` are verified before update, delete, adoption or import, and
  matching/orphan sweep/import are filtered to the verified scope. When the
  host returns `Info.directory` (and `Info.projectID` on both sides), two
  worktrees or checkouts sharing a `projectID` never collide on
  `pantheon:<scheduleId>` or delete/adopt each other's jobs; when a listed
  `Info` omits those fields, the scoped `list({ directory })` query is the
  isolation boundary, so cross-worktree isolation then depends on the host
  honoring that query.
- **Mapping:** cron schedules map to host `cron` triggers with an explicit
  timezone — Pantheon resolves an unset schedule timezone to `UTC`, so the
  forwarded `tz` is `timezone ?? "UTC"`. `intervalMs` maps to host `every`
  duration triggers using the host `DurationString` grammar with millisecond
  precision (`1.5 seconds`, `500 millis`; no upward rounding to whole
  seconds), also carrying an explicit `tz` (`timezone ?? "UTC"`) to match the
  host's resolved `Info.tz` and keep hashes stable. Actions map only from
  explicit host-shaped payloads:
  `kind: "shell"` with `payload.command`, `kind: "code"` with
  `payload.code`/`args`, and `kind: "prompt"` with `payload.prompt` (optional
  `to`/`session`/`subagent`). Internal PantheonBus event triggers (`on`) and
  other action kinds are not bridged and stay on Pantheon's scheduler. The
  schedule id must match `^[A-Za-z0-9][A-Za-z0-9._-]*$` before a host name is
  built.
- **Idempotency:** host automations are named deterministically
  `pantheon:<scheduleId>`, and mirrored entries persist `hostAutomationId`,
  `hostAutomationHash` and `hostAutomationSyncedAt` in `schedules.json`.
  Re-syncing creates only missing automations, updates changed ones in place
  when host `update` exists (otherwise delete-then-create), adopts a lost
  marker by deterministic name, and removes duplicate host entries — repeated
  syncs never duplicate jobs. When `update` is absent and the listed host
  descriptor already matches local intent, the lost marker is adopted in place
  with no delete/create/update. The hash is computed from the actual listed
  host descriptor (normalized), so host drift is detected and restored on the
  next sync. Partial host failures return `status: "partial"` with an accurate
  `failed` count instead of a clean `synced`.
- **Deletion and orphans:** disabled mirrored entries (or entries whose action
  no longer maps) have their host automation deleted; re-enabling creates and
  remirrors it. After local entries are processed, in-scope host `pantheon:*`
  automations whose schedule id no longer exists locally are swept as
  `orphan`, so deleting an entry from `.pantheon/schedules.json` sticks and
  import does not resurrect it. Import adopts only active, in-scope `pantheon:*`
  entries (run `sync` after deleting local entries to sweep first). **Run
  `import` before the first `sync`:** sync treats the local store as
  authoritative, so syncing a fresh or empty `.pantheon/schedules.json` sweeps
  (deletes) pre-existing in-scope host `pantheon:*` automations that are not
  represented locally; `import` is what adopts them first.
- **Mirrored payloads & privacy:** mirrored `shell` command, `code` and
  `prompt` action payloads (plus optional timeout/target) are stored by the
  host automation service and are visible through the host `/automation`
  command/tools. Pantheon logs only the discovery hint method list — never
  payloads or secrets. Do not place secrets in mirrored payloads unless the
  host automation store is an acceptable place for them.
- **Single scheduling source of truth:** a mirrored entry (with
  `hostAutomationId`) is skipped by Pantheon's own scheduler — no local
  timer, no bus subscription, and `fire()` returns `skipped_mirrored`.
  Non-mirrored entries keep the legacy timer behavior. A running
  `TriggerScheduler` is notified after bridge writes and reloads the store
  (`reloadFromStore()`, also run on `start()`), clearing timers/subscriptions
  for newly mirrored entries; its persist re-reads disk and takes host mirror
  markers (and disk-only entries) as authoritative, so a live scheduler never
  double-fires a mirrored entry or clobbers markers. Safe ordering: sync/import
  before starting the scheduler, or at any time while it runs (notification
  reloads it); after editing `schedules.json` by hand, run a sync/notify or
  restart the scheduler.
- **Timeout mapping:** an explicit `wallClockMs` on a Pantheon schedule is
  translated to the host action `timeout` duration string (for example
  `"90 seconds"`, or `"1.5 seconds"` for non-whole seconds), minimum 1 second.
  Shell actions are clamped to the host 2.6.0 foreground shell cap of 10
  minutes (600 seconds); OpenCode 2.6 no longer caps code automations at the
  old 30s default, so longer explicit code timeouts are preserved. Omitting
  `wallClockMs` leaves the host default in place — Pantheon never invents a
  timeout. The offline 2.4.1 schema predates the 2.6 `timeout` field, so this
  mapping is structural and verified against the 2.6.0 host in the manual gate
  below.
- **Import status/timezone:** host `status` `paused`/`done` automations are
  skipped (never imported as enabled); only `active` is adopted. A host-side
  paused automation stays paused on sync — the local entry is disabled/absent
  so the job does not fire anywhere, and the host owns re-enabling it. Timezone
  uses the trigger `tz` with fallback to `Info.tz`; a `cron` automation with no
  recoverable timezone is rejected (`missing-timezone`). The import summary's
  `failed` counter is reserved (malformed/foreign entries are reported in
  `skipped` entries with a reason).
- **`/automation` discovery:** the host owns the `/automation` command and its
  automation tools; Pantheon registers no conflicting slash command and only
  logs a discovery hint when the automation API is present.
- **Manual host 2.6.0 validation gate:** before claiming measured support,
  verify on a real OpenCode v2.6.0 host that `create`/`list`/`delete` (and
  `update` when wired) round-trip, that `directory` scoping and `Info.directory`/
  `projectID`/`status`/`tz` fields behave as documented, that the `update` and
  `timeout` fields (unconfirmed offline — the local 2.4.1 schema predates them)
  are accepted on the intended action payload, that fractional-second durations
  are accepted, and that `/automation` lists the mirrored jobs without duplicate
  scheduling.
