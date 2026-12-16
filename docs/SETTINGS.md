# Settings, Command Palette & TUI Surfaces (`/pantheon-settings`)

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/SETTINGS.md)
> Design background: [Pantheon 2.0 — Modern Install, Settings UI, and Update Flow](design/2.0-settings-and-install.md).

Pantheon exposes an interactive, non-destructive TUI inside OpenCode 2.x across
the **Home screen**, **Composer autocomplete**, **Session Sidebar**, **Mission
Control Cockpit (`/pantheon-cockpit`)**, **`/pantheon-settings`**,
**`/pantheon-artifacts`**, **`/pantheon-todo`**, and the **OpenCode Desktop
Cockpit** (`TitlebarItem`, `ComposerPill`, and `SettingsPage`).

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
| `/pantheon-cockpit` | `/cockpit` · `Pantheon: Mission Control Cockpit` | 3-page Mission Control Cockpit (`Overview`, `Team`, `Safety & Steps` — the last also carries read-only Deepwork, Waterfall, and Audit sections below the fold) — also opens the 6-tab Desktop Cockpit with mirrored sections |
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
curated model list (the vision-model options sans `auto`). Cycling from
Settings clears any effort variant — for arbitrary
`provider/model-id` values, `--effort`, and **global** scope (which requires
explicit `confirm` + `authorize_global`), use the `pantheon_model` tool. The
`/pantheon-model` slash command is a deprecated front-end for the same tool and
still works.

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
  cockpit (`Overview`, `Team` Gantt & activity stream, `Safety & Steps` Gate Matrix;
  tab IDs `swarm` and `flightdeck` unchanged),
  navigable via `1–3` or `Tab` and from the Home `◈ Cockpit` badge. Below the
  fold of `Safety & Steps`, three read-only sections mirror onto the Desktop
  Cockpit's **Safety & Steps** tab:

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
    **Design evidence** is honestly empty: no recorded runs are persisted yet.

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

![Desktop Cockpit Deepwork Plans section, scrolled into view](assets/gui/cockpit-deepwork.png)

![Desktop Cockpit Waterfall spans section, scrolled into view](assets/gui/cockpit-waterfall.png)

![Desktop Cockpit Audit section, scrolled into view](assets/gui/cockpit-audit.png)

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
