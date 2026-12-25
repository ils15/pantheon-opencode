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

The dashboard's **Overview** page lists the three most recent documents; `a` opens them all.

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

The TUI follows the host's light and dark themes (selection fills and the
semantic colors are chosen per theme mode):

![Artifact reader in the light theme](assets/tui/artifacts-reader-light.png)

### Interactive Todo (`/pantheon-todo`)

The sidebar Todo block shows the real `done/total` and a progress bar; clicking
the block (or `/pantheon-todo`) opens the full list with wrapped text, an
all / open / done filter (`f`), keyboard + mouse selection, and live updates while
the agent works.

![Interactive Todo panel in OpenCode TUI](assets/tui/todo-panel.png)

---

## 3. Documents in OpenCode Desktop

The **Documents** tab, or `/pantheon-artifacts`, lists the Markdown files (`.md`, `.markdown`) in `.pantheon/deepwork`, `.pantheon/reports` and `docs/adr`, and no other folder. Files over 512 KiB are not opened. You can sort by name, type or date and filter by type.

**Semantic Memory Search** on the same tab reads the project memory through the `read-memory-search` server call, read-only. The list search, the `[done/total]` progress and the playbook cards exist only in the terminal viewer.

The Desktop window is a Psychoscript plugin with `server-rpc` access. Its technical contract, for OpenCode Desktop v2.6 and later, is described once, in [Platforms](PLATFORMS.md#desktop-plugin-contract).

OpenCode Desktop renders GitHub-Flavored Markdown inline:

- **Clickable file links:** links written as
  `[auth.ts](file:///abs/path/to/src/auth.ts#L1-L40)` jump directly to the
  referenced file and line range.
- **GFM Alerts & Mermaid diagrams:** `> [!NOTE]`, `> [!IMPORTANT]`, comparison
  tables, and quoted Mermaid blocks render natively in the Desktop UI.
- **Clean chat handoffs:** agents persist the full specification in the artifact
  file and post only a concise executive summary plus the approval prompt in chat
  instead of repeating the entire document.
