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
| `/pantheon-cockpit` | `/cockpit` · `Pantheon: Mission Control Cockpit` | 3-page Mission Control Cockpit (`Overview`, `Team`, `Safety & Steps`) — also opens the 6-tab Desktop Cockpit |
| `/pantheon-artifacts` | `/artifacts` · `Pantheon: Docs & Plans` | Full-screen (`ui.router` `<scrollbox>`) & modal viewer for `Plan`, `Report`, and `Decision (ADR)` files with search & `[done/total]` progress |
| `/pantheon-todo` | `Pantheon: Tasks` | Interactive session Tasks panel with wrapped text, status filter (`f`), and live updates |

> **Consolidated TUI commands:** `/pantheon-updates`, `/pantheon-whats-new` (`/whats-new`), and `/dispatch` (`/pantheon-dispatch`) were retired from the slash-command list in favor of `/pantheon-settings` (Updates/Changelog tabs), automatic upgrade **What's New**, `/pantheon-cockpit`, and clicking the sidebar **Dispatch** block directly.

All interactive dialogs support both **keyboard navigation** (`Tab`, `↑`/`↓`,
`←`/`→`, `Enter`, `Ctrl+S`, `Ctrl+R`, `Esc`) and **mouse clicks** (tabs, rows,
value cyclers, action buttons, and sidebar badges).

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
Switch the active global model tier (`none`, `free`, `eco`, `standard`, `teampro`,
`max`, etc.) and configure the default `vision_describe` model (`opencode-vision.json`).

The tab's **Per-agent models** group is the Settings-side management surface for
per-agent overrides (`overrides.agents[agent]`): one row per canonical agent
shows its effective override model (or `none` = inherit the preset/chat model).
Cycling a row sets that agent's **project** override; cycling back to `none`
resets it. Cycling from Settings clears any effort variant — for arbitrary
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

### `Autonomia` / `Autonomy` — Continuation Loop & Decision Budgets
Review the continuation-loop settings the tab persists (`maxContinuations`,
cooldown — the turn-to-turn runner runs since 2.8 when enabled; staged values
apply after an OpenCode restart) and configure Jev monthly / per-decision USD
caps alongside the read-only decision gradient reference.

![Pantheon Settings Autonomy tab](assets/tui/settings-autonomy.png)

### `Segurança J1`, `Atualizações` & `Changelog`
- **Segurança J1 (status only):** the tab only reports the risk gate (`shadow`,
  `enforce`, threshold) — mode/threshold are env-configured and read at startup;
  nothing in the window changes them. Long names/values ellipsize in their
  columns; the full text appears in the note column on the selected row.
- **Atualizações (`Updates`):** check the active npm dist-tag (`latest` / `beta`),
  trigger updates, and run **Legacy & Drift Cleanup** to prune obsolete V1 artifacts
  and stale coexisting OpenCode npm caches (`~/.cache/opencode/npm/pantheon-opencode*`).

![Pantheon Settings Updates and Legacy Cleanup tab](assets/tui/settings-updates.png)

- **Changelog:** browse recent release notes right inside the settings window.

### `Diagnostics` & `Sobre` / `About`
- **Diagnostics:** inline file-derived health check (install state version,
  Node.js runtime floor, overrides validity, and decision config presence).

![Pantheon Settings Doctor tab](assets/tui/settings-doctor.png)

- **Sobre / About:** live summary of runtime, active preset/Jev/J1 state, and
  the grouped inventory of the **native TypeScript tools**.

![Pantheon Settings About tab showing native tools inventory](assets/tui/settings-about.png)

---

## 3. Related Interactive Dialogs & Panels

- **TUI Mission Control Cockpit (`/pantheon-cockpit`):** unified 3-page operational
  cockpit (`Overview`, `Team` Gantt & activity stream, `Safety & Steps` Gate Matrix;
  tab IDs `swarm` and `flightdeck` unchanged),
  navigable via `1–3` or `Tab` and from the Home `◈ Cockpit` badge.

![Pantheon Mission Control Cockpit Overview tab](assets/tui/cockpit-overview.png)

![Pantheon Mission Control Cockpit Team tab](assets/tui/cockpit-swarm.png)

![Pantheon Mission Control Cockpit Safety & Steps tab](assets/tui/cockpit-flightdeck.png)

- **What's New:** rounded card layout shown once automatically on version
  upgrade, with pagination (`‹ Anterior` / `Próxima ›`) and dedicated close
  button (`OK, Entendido` / `OK, Got it`). See
  [The What's-new TUI window](reference/whats-new.md).

![What's New dialog in OpenCode TUI](assets/tui/whats-new.png)

- **Built-in Artifacts Viewer (`/pantheon-artifacts`):** inspect Deepwork `PLAN.md`,
  reports, and ADRs in full-screen `<scrollbox>` or modal mode without leaving
  your session — see [Artifacts & `/pantheon-artifacts`](ARTIFACTS.md).
- **Interactive Todo (`/pantheon-todo`):** inspect wrapped session `todowrite`
  items with status filter (`f`) and live updates.
- **Live Sidebar & Dispatch Panel:** track token/cache telemetry and subagent
  costs in real time by clicking the sidebar **Dispatch** block — see
  [OpenCode 2.x](opencode.md#dispatch-sidebar-block).
