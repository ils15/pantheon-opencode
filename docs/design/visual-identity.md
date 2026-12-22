# Pantheon Visual Identity System

Pantheon's visual identity unifies the **Terminal TUI**, **OpenCode Desktop Cockpit**, **documentation portal**, and **brand assets** under one coherent, accessible design language.

## 1. Brand Concept

- **Symbol — Sharp-Hexagonal 3-Pillar Temple:** A crisp sharp-cornered hexagon framing a minimalist 3-pillar classical temple with a solid triangular pediment and 2-step plinth. It represents a *unified orchestration system* of cooperating specialists rather than a single deity.
- **16×16 Legibility:** Geometry uses clean strokes on a `64×64` viewBox with balanced padding so the mark remains sharp at `16×16`px in titlebars, favicons, and status pills.
- **Brand Kit (`docs/assets/brand/`):**
  - `pantheon-mark-dark.svg` — `#0B1020` Midnight canvas, `#C4B5FD`→`#A896FF`→`#7C66FF` sharp hexagon, `#F5F3FF` 3-pillar temple
  - `pantheon-mark-light.svg` — `#F5F3FF` Marble canvas, `#6D28D9`→`#4338CA` sharp hexagon, `#0B1020` 3-pillar temple
  - `pantheon-mark-mono.svg` — `currentColor` transparent mark for adaptive hosts and monochrome surfaces
  - `pantheon-logo-horizontal.svg` & `pantheon-logo-horizontal-light.svg` — horizontal lockup (`PANTHEON` · `for OpenCode` · `"Multi-agent coding made simple."`)
  - `pantheon-banner.png`, `pantheon-logo.png`, & `pantheon-brand-sheet.png` — high-resolution repository, portal headers, and brand presentation sheet

## 2. Color Palette & AA Contrast Tokens

| Token | Dark Mode | Light Mode (WCAG AA) | Usage |
|---|---|---|---|
| **Midnight** | `#0B1020` | — | Dark canvas, primary button text on Olympus Violet |
| **Marble** | `#F5F3FF` | `#F5F3FF` | Light canvas, high-contrast dark-mode text |
| **Olympus** | `#A896FF` | `#5B46E5` | AI coordination, active tabs, primary CTAs, `@zeus` root node |
| **Success** | `#49D9AB` | `#047857` | Completed steps, passing checks, healthy surfaces |
| **Slate** | `#667085` | `#475569` | Secondary labels, inactive borders, muted metadata |
| **Warning** | `#FBBF24` | `#B45309` | Pending approvals, quota/attention alerts |
| **Error** | `#F87171` | `#B91C1C` | Failed runs, blocked gates, validation errors |

## 3. Typography

- **Display / Lockup:** `Plus Jakarta Sans`, `Inter`, `-apple-system`, `sans-serif`
- **UI Body (Desktop):** `Inter`, system UI sans-serif
- **Code, CLI & TUI:** `JetBrains Mono`, monospace

## 4. Status Indicators & Accessibility

- **Never color-only:** Every semantic state pairs color with an explicit glyph (`●` active, `◐` in progress, `✓` done, `✗` failed, `?` awaiting approval, `!` alert).
- **Theme-aware selection:** Selected rows and chips adapt background and foreground tokens per `themeMode` (`dark` vs `light`), preventing dark-on-dark or pastel-on-light contrast failures.

## 5. Agent Visual Roles

| Role | Agent | Visual Emphasis |
|---|---|---|
| Coordinator | `@zeus` | Olympus Violet (`#A896FF` / `#5B46E5`) root node |
| Planner | `@athena` | Structured phase & DAG badges |
| Explorer | `@apollo` | Read-only discovery indicator |
| Builders & Specialists | `@brontes`, `@aphrodite`, `@demeter`, `@iris` | Domain-scoped activity verbs |
| Reviewer | `@themis` | Independent audit & Safety Checks gate |

## 6. TUI & GUI Dark/Light Contrast Rules

- **TUI (`cockpit.tsx`, `artifacts.tsx`, `todo.tsx`, `pantheon-settings.tsx`, `index.tsx`):** Reads host `theme.text` tokens when available and falls back to the Dark/Light AA palette above.
- **Desktop GUI (`src/plugins/tui/gui/`):** Psychoscript `plugin.toml` with plain CommonJS `init.js` building declarative `ui.*` nodes from semantic tokens (`bg-base`, `bg-weak`, `surface-1`, `text-strong`, `text-base`, `text-weak`, `border-weak`, `status-*`), so light/dark contrast follows the host palette and `Theme` service. No Electron/SolidJS/DOM/CSS; theme and locale invalidation flow through `Theme.Changed` / `App.LocaleChanged`, and preferences use the host `Store` (`prefs`). Manual Desktop v2.6.0 light/dark AA validation is still pending.

## 7. Screenshot Capture Standards

- **Desktop GUI validation (Psychoscript):** `npm run docs:screenshots:gui` (`scripts/capture-gui-screenshots.mjs`) is a dry **paper-host** validator: it reads the manifest/export, loads `src/plugins/tui/gui/init.js` with mocked `@opencode/plugin` (`defineWindow`/`defineApp`) and `@opencode/ui` nodes, renders every contribution and tab against a seeded `pantheon.cockpit.v1` fixture, and writes no files. It cannot produce Rune screenshots; the existing PNGs in `docs/assets/gui/` (`cockpit-team.png`, `cockpit-runs.png`, `cockpit-flightdeck.png`, `cockpit-artifacts.png`, `artifact-reader.png`, `artifact-reader-light.png`) are pre-v2.6 artifacts and must be regenerated only during the pending manual **OpenCode Desktop v2.6.0** visual validation.
- **TUI Captures (`docs/assets/tui/`):** Captured at clean terminal geometries (`80` / `120` / `150` cols) in both dark and light modes, never overwriting crisp PNGs with blank/stalled captures.

## 8. Host Media Recipes (v2.6+, Feature-Detect)

When the active OpenCode host exposes media tools, Pantheon uses them without adding a runtime dependency; on older hosts, fall back to the existing `vision_describe` / MCP / skill-driven flow and report the skip. Never assume a media API exists or import host APIs in plugin/tool code.

- **`generate_image`** — mockups, brand illustrations, and UI references. Supply up to **16 reference images** (for example the current screen plus brand assets), set `aspect` and `resolution` (`1K` / `2K` / `4K`), and **keep every returned image**. Treat variants as deliverables and review the kept images once each.
- **`generate_video`** — short demo loops and motion studies. Runs as a **long-running background job** on provider video models; choose a model with the host setting `experimental.video_generate.model` when needed, start the job, and continue other work until it completes.
- **`experimental.generate.transcription`** — **speech-to-text** for voice/audio briefs. Work from the transcript and retain the source reference; if unavailable, ask for a written summary instead.
- **Approval & policy:** Host human approval gates for image, video, and transcription actions still apply. An approval authorizes only that action and never permits replacing unrelated existing work, skipping WCAG AA review, or bypassing Themis review.
