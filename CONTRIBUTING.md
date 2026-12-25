# Contributing to Pantheon

## Git flow

```text
feature/* ──PR──→ develop (staging)
                      │
                      ▼  release PR
                     main
                      │
                      ▼  explicit workflow dispatch
              GitHub Release + npm publish
```

Rules:

1. **Features** → branch `feature/*` → PR **to `develop`**.
2. **Integration** → PRs from `develop` to `main` only with a version bump.
3. **Releases** are published only by the `Release` workflow, dispatched
   manually after the merge to `main`.
4. **Branches** — only `main` and `develop` are maintained. Feature branches are
   deleted after merge.

The beta flow uses the same `workflow_dispatch` with `release_channel=beta` and
publishes with the `beta` dist-tag; PR labels and ordinary pushes never trigger
it. The beta version is **committed** (`X.Y.Z-beta.N`): advance it with
`node scripts/versioning.mjs apply --beta` (or
`node scripts/versioning.mjs beta`), which also promotes `[Unreleased]` in
`CHANGELOG.md` to `## [vX.Y.Z-beta.N]`, and only then dispatch. The workflow
does not compute the version at runtime. See [docs/RELEASING.md](docs/RELEASING.md)
for recovery and validation.

### Branch protection

- `main`: requires a PR and passing CI.
- `develop`: requires a PR and passing CI.

### Versioning

- `package.json`, `package-lock.json`, `plugin.json`, `pyproject.toml`, and
  `src/plugins/tui/package.json` are always synchronized; validate with
  `npm run version:check`.
- `CHANGELOG.md` follows `## [vX.Y.Z]`.
- Beta uses the committed sequential line `X.Y.Z-beta.N`:
  `node scripts/versioning.mjs apply --beta` updates the manifests and promotes
  `[Unreleased]` to `## [vX.Y.Z-beta.N]`; the section is mandatory before a
  `release_channel=beta` dispatch.
- The release gate validates consistency before merge.

### Releases

- Every feature merged to `develop` appears in the next release.
- When `develop` is ready, bump the version and open a PR to `main`.
- After the merge, run the `Release` workflow manually in GitHub Actions; an
  ordinary push to `main` publishes nothing.

## Documentation rule

**One home per fact.** Every durable fact is stated once, in the page that owns
it, and every other page links to it. Duplicating a fact creates two sources of
truth and guarantees they will disagree.

The following facts have a single designated home and **must not be restated**
elsewhere:

| Fact | Home |
|---|---|
| Support matrix, OpenCode 1.x/2.x, Node floor, EOL, known issues | `docs/COMPATIBILITY.md` |
| Installation, the plugin-registration path, MCP setup and pins | `docs/INSTALLATION.md` |
| Release mechanics, gates, tags, rollback | `docs/RELEASING.md` |
| Sandbox, latency, and F1–F3 benchmark evidence | `docs/internal/validation.md` |

Other rules:

- **The wiki has two languages.** Its pages are listed in
  `website/scripts/page-map.mjs`. Each one is `docs/<slug>.md` in English and
  `docs/pt-BR/<slug>.md` in Portuguese, and a page without both files is not
  published. Change both in the same pull request. Technical references outside
  that list are English-only.
- **Links from `docs/` to repository files** use absolute
  `https://github.com/ils15/pantheon-opencode/blob/main/<path>` URLs, because
  the published site only contains `docs/`. Links between published pages use
  relative paths with a valid anchor.
- Run `npm run docs:lint` before opening a PR. It checks relative Markdown
  targets, anchors, and links that escape `docs/`.
- Preview the wiki with `npm ci && npm run dev` in `website/`. The build fails
  on a broken link, and `node website/scripts/check-reference.mjs` fails when a
  reference page and the code disagree.
- The public site changes only when a maintainer runs the **Docs** workflow by
  hand. A merge or a release tag does not publish it.
- A pull request that only edits text under `docs/` skips the heavy CI jobs.
- PRs that add or change a feature, environment variable, or command update the
  README and, when the fact has a designated home, that page too — without
  copying the fact into a second home.

## Local checks

For a code change, start with the smallest test that covers the changed
behavior. Add one focused regression test for a bug fix when existing coverage
does not already catch it. Expand to broader checks when the change crosses
layers, affects a strong safety gate or required coverage, or a CI/release gate
requires it. `npm test` runs the full repository suite; it is not the default
after every edit. Documentation-only and formatting-only changes do not need
invented tests.

Examples of focused checks:

```bash
node --test tests/<focused-test>.test.mjs
tsx tests/pantheon/<focused-test>.test.ts
```

```bash
npm run lint          # biome
npm run typecheck     # tsc --noEmit
npm test              # full test:ci + test:node + test:ts suite; CI/release or broad/high-risk changes
npm run docs:lint
npm run check:decision-router  # committed ledger bundle drift gate (regenerate: npm run build:decision-router)
npm run skills:lock   # refresh canonical skill content digests
```

Tests that require a real install are opt-in via `npm run test:install`.
Coverage is report-only except for the V2 plugin floor described in
`docs/internal/validation.md`.

## Pictures in the docs

- `docs/assets/screens/` holds pictures of the dashboard, the sidebar and the
  Desktop window, drawn from the interface code with sample data, in English and
  Portuguese (`.pt-BR`). Redraw them when a screen changes, and never present
  them as captures of a live session.
- `docs/assets/live/` holds screens of a real OpenCode terminal, saved as SVG by
  `node website/scripts/capture-terminal.mjs`. It needs `tmux`, an `opencode`
  binary and `npm ci`, and it calls no model.
- `docs/assets/tui/` holds captures of a live terminal, never retouched. Flows
  that move are recorded from the VHS tapes in the same folder.

Prerequisites: `vhs`, `ttyd`, and `ffmpeg` on `PATH`, plus an isolated sandbox
install with a provider credential. Check and record:

```bash
npm run docs:media -- --check   # names every missing prerequisite
scripts/test-opencode-sandbox.sh --prepare
npm run docs:media              # records every docs/assets/tui/*.tape
npm run docs:media sidebar   # or one tape
```

Rules:

- One tape per flow, committed next to its output.
- Every tape pins `Set Shell`, `Set FontSize`, `Set Width`/`Set Height`, the
  theme, and explicit `Sleep` values. Do not race keystrokes.
- Captures come from a real run: the team block only renders real child
  sessions, so there is no offline fixture path.
- `.gitattributes` keeps `*.tape` LF and marks `*.gif`/`*.png` binary.
- Do not commit build output, frames, or scratch recordings; only the `.tape`
  files and their declared `.gif`/`.png` outputs belong in the repository.

The current status is recorded in `docs/internal/validation.md#tui-media-gap`.
