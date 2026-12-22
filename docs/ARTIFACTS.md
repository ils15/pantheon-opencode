# Artifacts & `/pantheon-artifacts` Viewer

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/ARTIFACTS.md)

Pantheon stores structured engineering plans, investigation/audit reports, and
Architecture Decision Records (ADRs) as high-density Markdown files inside your
repository, keeping the project root clean and making every decision reviewable
in both **OpenCode CLI (TUI)** and **OpenCode Desktop**.

---

## 1. Where Artifacts Live & Who Creates Them

| Type | Location | Produced By | Lifecycle |
|---|---|---|---|
| **Plans (`PLAN`)** | `.pantheon/deepwork/<slug>/PLAN.md` | `@athena` / `/pantheon-deepwork` | Durable per task/sprint (gitignored) |
| **Reports (`REPORT`)** | `.pantheon/reports/<YYYY-MM-DD>-<topic>.md` | `@apollo` / `@themis` | Audit & discovery trail |
| **ADRs (`ADR`)** | `docs/adr/<NNN>-<slug>.md` (and `.pantheon/memory-bank/adr/*.md`) | `@iris` (or `spawn_ephemeral` `memory-adr`) | Permanent architecture decisions |

> [!TIP]
> Linked git worktrees resolve back to the main repository automatically, so
> `/pantheon-artifacts` inside a task worktree still sees the repository's plans,
> reports, and ADRs.

---

## 2. Viewing Artifacts in OpenCode CLI (`/pantheon-artifacts`)

Inside any OpenCode terminal session, run `/pantheon-artifacts` (alias
`/artifacts`, or **Pantheon: Artifacts** in the `Ctrl+P` command palette) — or
simply click the **`▸ Plan: ...`** / **`◈ Artefatos (N)`** links directly in
the **Sidebar** or **Home footer** whenever artifacts exist in the workspace:

![Artifacts list dialog in OpenCode TUI](assets/tui/artifacts-list.png)

### Selecting, Searching, and Reading

- Press `↑` / `↓` (`k` / `j`) or click a row to select an artifact, then press
  `Enter` (or click **Open**) to open it in the reader.
- Press `/` (or click `[ / search ]`) to filter artifacts live by title or path
  (`Enter` keeps the filter; `Esc` clears it), `f` / `Tab` to cycle by kind, and
  `r` (or `↻ Refresh`) to rescan the workspace.
- Plans display a `[done/total]` task-completion badge on list rows and in
  **Cockpit → Overview**; the reader subheader shows `tasks · lines · size · age`.
- If the workspace currently has a single artifact, `/pantheon-artifacts` opens
  it directly in reader mode.

![Paginated artifact reader in OpenCode TUI](assets/tui/artifacts-reader.png)

### Keyboard & Mouse Controls

| Context | Key / Action | Effect |
|---|---|---|
| List view | `↑` / `k`, `↓` / `j`, mouse click | Select artifact |
| List view | `/` / click `[ / search ]` | Live search by title or path |
| List view | `f` / `Tab` / click a chip | Filter by kind (All · Plan · Report · ADR) |
| List view | `Enter` / `Space` / second click | Open selected artifact |
| Reader view | `↑` / `↓` / `j` / `k` / mouse wheel | Smooth scroll (full-screen `<scrollbox>`) |
| Reader view | `n` / `→` / `PageDown` / click `Next ›` | Next page (or page jump) |
| Reader view | `p` / `←` / `PageUp` / click `‹ Prev` | Previous page (or page jump) |
| Reader view | `g` / `Home`, `G` / `End` | Jump to start or end |
| Reader view | `b` / `Backspace` / click `‹ List` | Return to artifact list |
| Any view | `r` / `↻ Refresh` | Rescan workspace artifacts |
| Any view | `m` / header toggle | Toggle full-screen route vs `xlarge` modal |
| Any view | `Esc` / `q` / click `[ Esc / Q ]` | Clear search (if active) or close viewer |

The reader automatically formats GFM alerts (`[NOTE]`, `[TIP]`, `[IMPORTANT]`,
`[WARNING]`, `[CAUTION]`), renders Mermaid diagrams (`flowchart`, `graph`,
`sequenceDiagram`, `stateDiagram`) as Unicode box-and-arrow graphs, simplifies
`file://` line anchors, and wraps headings/bullets so large plans never overflow
the terminal.

By default `/pantheon-artifacts` opens as a **full-screen `ui.router` page**
with a `<scrollbox>` for smooth scrolling (and toggles via `m` to an `xlarge`
modal fallback when needed, capping modal width cleanly so lines never clip).
Beyond alerts and diagrams the reader styles headings, task lists (`☐` / `☑`),
code blocks, and renders GFM tables as aligned box-drawn tables (word-wrapping
prose while keeping tables, code blocks, and diagrams intact). Inline Markdown a
terminal cannot style (`` `code` ``, `*emphasis*`, `~~strike~~`, images, HTML
tags, footnote refs, backslash escapes) is cleaned instead of leaking raw
markers. The list scrolls, shows each artifact's age and `[done/total]` progress,
and keeps a per-kind count.

Related surfaces: **Cockpit → Overview** lists the three most recent artifacts
with `[done/total]` badges (`a` / `Enter` opens the reader). The **Desktop
cockpit** (Psychoscript, see section 3) has a reduced read-only *Docs & Plans*
tab that lists confined workspace plans/reports/ADRs and renders the selected
Markdown with `ui.markdown`; it does not carry live search, kind filters, or
the Memory/Playbooks subsections.

### Memory & Playbooks — Read-Only Subsections (2.8)

Below the artifact list, the viewer carries two read-only subsections. Neither
writes anything: the memory database is opened read-only, and a missing or
corrupt store banners honestly instead of posing as empty.

- **Memory (`.pantheon/memory/memory.db`)** — a stats line (memories,
  context checkpoints, manual goals, edges, and whether the FTS5 index
  exists). The artifacts search box drives the same FTS search the memory
  tools use (quoted prefix terms joined with OR, BM25-ordered, capped at 20
  hits with overflow reported); the first hit expands its 1-hop neighbors
  (depth 1 only, capped at 50).
- **Playbooks (`.pantheon/playbooks/<stack>.md`)** — proven playbooks first,
  then candidates, each with a bounded excerpt (at most 20 lines / 2000
  chars, the same injector bounds as the server excerpt). Anti-pattern-only
  playbooks are separated at the end showing status and rule counts only —
  anti-pattern rule text never appears. Corrupt files are counted and
  bannered while valid playbooks still list.

The Desktop **Docs & Plans** tab does **not** mirror these cards: the reduced
Psychoscript Cockpit is artifacts-only, and Memory/Playbooks map to the opt-in
Pantheon server RPC bridge (registered server-side; Desktop validation pending,
`a confirmar`). Anti-pattern content still never
reaches any rendered line.

The TUI follows the host's light and dark themes (selection fills and the
semantic colors are chosen per theme mode):

![Artifact reader in the light theme](assets/tui/artifacts-reader-light.png)

![Cockpit Swarm in the light theme](assets/tui/cockpit-swarm-light.png)

### Interactive Todo (`/pantheon-todo`)

The sidebar Todo block shows the real `done/total` and a progress bar; clicking
the block (or `/pantheon-todo`) opens the full list with wrapped text, an
all / open / done filter (`f`), keyboard + mouse selection, and live updates while
the agent works.

![Interactive Todo panel in OpenCode TUI](assets/tui/todo-panel.png)

---

## 3. Viewing Artifacts & Cockpit in OpenCode Desktop

OpenCode Desktop v2.6.7+ loads the Pantheon cockpit as a **Psychoscript GUI
plugin** folder (`src/plugins/tui/gui/plugin.toml` exported by
`./gui-experimental`; plain CommonJS `init.js` + `bridge.js` + `view.js` +
`sessions.js` + `paths.js`; contract `1.22`). The legacy Electron/SolidJS bundle and build config were removed;
Desktop no longer loads that legacy `./gui-experimental` target. The plugin
maps these surfaces onto the documented `ctx.Add*`/`ui.*` contract:

- **Pantheon `TitlebarItem`**, read-only **`ComposerPill`** (shortcuts to
  Cockpit, Board, Docs & Plans, Settings) and **`SettingsPage`** (`Pantheon`
  preferences: snapshot status/refresh, Cockpit language, opt-in full/unredacted
  snapshot, endpoint/token status and diagnostics; preferences live in the host
  `Store`). UI & Cockpit / J1 controls from the legacy Settings page are no
  longer present.
- **Pantheon Cockpit `Panel` (six read-only tabs):** **Team & Flow**, **Team
  Board**, **Runs & Subagents**, **Safety & Steps**, **Docs & Plans**, and
  **Settings & Costs** — also opened by `/pantheon-cockpit`, `/pantheon-artifacts`,
  `/pantheon-settings`, and the **Pantheon Cockpit** / **Diagnostics** dialogs.
  The panel reads Pantheon's loopback headless envelope (`pantheon.cockpit.v1`,
  `GET /snapshot` on `PANTHEON_COCKPIT=1`, default-redacted, `?full=1` explicit
  opt-in) for persisted ledger/board/readiness summaries. It shows counts,
  step keys/states/dependencies, redacted body lengths and board metadata; it
  does not carry token telemetry, in-process jobs,
  custom SVG topology/animations, or expandable run cards (`ctx.tabs.open` is
  gone).
- **Subagents & approvals:** **Runs & Subagents** lists the subagents OpenCode
  reported to the window, with state, agent, model and cost. Those waiting for an
  approval or an answer come first, also show on every other tab and in the
  composer pill, and open with one press or `/pantheon-waiting`. A state the host
  did not send reads "State not reported".
- **Freshness:** the header shows when the data was read, and says it is outdated
  after a failed read. It refreshes when a subagent changes state and every 20 s
  while work is in progress.
- **Docs & Plans tab & `/pantheon-artifacts` command:** lists **Markdown only**
  artifacts (`.md`/`.markdown`) under exactly `.pantheon/deepwork`,
  `.pantheon/reports`, and `docs/adr` through `Workspace.ListDirAsync` /
  `ReadFileAsync` (client `paths.js` rejects traversal/absolute/outside-root/
  control paths, and Workspace confinement is defense-in-depth; no broader
  workspace file read) and renders the selected artifact with `ui.markdown`.
  The server `read-artifact` RPC enforces the same roots/extensions and only
  regular files ≤512 KiB; the client also skips listed entries above 512 KiB
  and refuses oversized reads. The table sorts by name, type or date and filters by
  type. Live search, `[done/total]` badges and the Memory/Playbooks cards are not part of the reduced Desktop tab (the TUI
  `/pantheon-artifacts` viewer above keeps them).
- **Writes, capabilities & trust:** the plugin declares only the `network`
  capability for the loopback GET, which is sufficient for the read-only path.
  Desktop asks *Enable plugin "Pantheon Cockpit"?* on first run for
  installed/package plugins and lists the requested capability. The
  `pantheon.bridge` server RPC is registered server-side in `src/plugin.ts`
  Phase 0.6 via `RpcDomain.register` with feature-detect (no-op on old hosts;
  `snapshot`/`postBoardMessage`/`saveSettings`/`runAction`). GUI writes remain
  **disabled by default**: they require explicit `cockpitRpc: true`, the host
  `server-write` capability (intentionally not declared yet pending real
  Desktop v2.6.0 validation; RPC IDs are host-global) and a successful bridge
  probe. Host `server-write` approval is the only gate — there is no
  Pantheon-level auth — and the loopback endpoint itself is GET/HEAD-only, so
  writes fail closed. Window preferences live in the host `Store` (`prefs`);
  server `saveSettings` persists a separate allowlisted copy (`tab`, `locale`,
  `full`) under plugin storage `pantheon.gui.settings` via `context.storage`,
  not in the window Store.
- **Validation gate:** no OpenCode Desktop v2.6.0 binary is installed in this
  development environment (only CLI `opencode v2.6.0`), so the real Desktop
  capability prompt, rendering, `--plugin-dir`/`--plugin-hot` and
  authorization flows remain a **pending manual Desktop v2.6.0 validation gate**.
- **Desktop sandbox helper:** run `bash scripts/test-desktop-sandbox.sh --prepare`
  to stage the `gui/plugin.toml` folder + TUI dist and seed a local validation
  workspace with sample plans, reports, ADRs, board messages, and ledger entries.
  `scripts/capture-gui-screenshots.mjs` is a dry paper-host validator only and
  writes no PNGs.

> **Legacy screenshots:** the images below (`assets/gui/*.png`) were captured
> from the pre-v2.6 Electron/SolidJS Cockpit and are kept as historical
> artifacts. They do not represent the reduced Psychoscript rendering and must
> be regenerated during the manual OpenCode Desktop v2.6.0 validation gate.

![Pre-v2.6 legacy Team & Flow screenshot](assets/gui/cockpit-team.png)

![Pre-v2.6 legacy Runs & Subagents screenshot](assets/gui/cockpit-runs.png)

![Pre-v2.6 legacy Docs & Plans screenshot](assets/gui/cockpit-artifacts.png)

![Pre-v2.6 legacy artifact reader screenshot](assets/gui/artifact-reader.png)

![Pre-v2.6 legacy light-theme artifact reader screenshot](assets/gui/artifact-reader-light.png)

![Pre-v2.6 legacy Flightdeck screenshot](assets/gui/cockpit-flightdeck.png)

OpenCode Desktop renders GitHub-Flavored Markdown inline:

- **Clickable file links:** links written as
  `[auth.ts](file:///abs/path/to/src/auth.ts#L1-L40)` jump directly to the
  referenced file and line range.
- **GFM Alerts & Mermaid diagrams:** `> [!NOTE]`, `> [!IMPORTANT]`, comparison
  tables, and quoted Mermaid blocks render natively in the Desktop UI.
- **Clean chat handoffs:** agents persist the full specification in the artifact
  file and post only a concise executive summary plus the approval prompt in chat
  instead of repeating the entire document.
