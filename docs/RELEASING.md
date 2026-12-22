# Pantheon Release Process

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/RELEASING.md)

> How versioning, releases, branching strategy, and packaging work.

---

## Branching & Release Buffering Strategy (Trunk-Based Delivery)

Pantheon adopts a **Trunk-Based Delivery with Release Buffering** workflow. All development occurs on short-lived feature branches, lands on `main` via reviewed Pull Requests, buffers new capabilities in the `[Unreleased]` changelog section, and releases to npm/GitHub exclusively when a maintainer explicitly decides to cut a release:

```mermaid
flowchart TD
    subgraph FeatureBranches["🛠️ Short-Lived Feature Branches"]
        B1["feat/cookbook-expansion"]
        B2["feat/new-mcp-enhancement"]
        B3["fix/session-cleanup"]
    end

    subgraph PullRequests["📋 Pull Requests & CI Verification"]
        PR1["PR #432"]
        PR2["PR #433"]
        PR3["PR #434"]
    end

    B1 --> PR1
    B2 --> PR2
    B3 --> PR3

    PR1 & PR2 & PR3 -->|"10/10 CI Checks PASS"| Main["🌿 main (Stable Trunk)"]

    subgraph Buffer["📦 Release Buffer"]
        Main -->|"Automated Accumulation"| Unreleased["CHANGELOG.md [Unreleased]"]
    end

    subgraph ReleaseGate["🔒 Explicit Release Cut Gate"]
        Unreleased -->|"Human Maintainer Decision: CUT"| Script["node scripts/versioning.mjs apply minor"]
        Script --> Tag["Git Tag: vX.Y.Z"]
        Tag --> Publish["🚀 Release Workflow (npm + GitHub Release)"]
    end
```

### Core Principles:
1. **`main` is Always Tested & Deployable:** Code in `main` is never broken. Every merge must pass all 10 CI checks (`validate`, `test-suite`, `plugin-ts-coverage`, `security-scan`, `commitlint`, `Analyze (actions)`, `Analyze (javascript-typescript)`, etc.).
2. **Merges Do NOT Trigger Package Releases:** Merging a PR into `main` automatically triggers documentation updates on GitHub Pages (`latest`), but **never publishes to npm** or creates release tags.
3. **Buffering in `[Unreleased]`:** Completed features accumulate in the `## [Unreleased]` section of `CHANGELOG.md` until the maintainer decides the milestone is complete.
4. **Explicit Release Cutting:** A release is only triggered when the maintainer runs the release script (`node scripts/versioning.mjs apply [patch|minor|major]`), which promotes `[Unreleased]` to the new version header, synchronizes manifests, and creates the release tag.

### CI evidence on `main`
GitHub does not emit `push` workflows for commits pushed with the default `GITHUB_TOKEN`, so an auto-merge performed that way leaves `main` with **no CI run for the merge SHA** — only the PR-head run exists.
This repo therefore uses the optional `PR_MERGE_TOKEN` secret (a fine-grained PAT with `contents: write` and `pull-requests: write`) for auto-merge, so the merge is attributed to a user and the resulting push triggers `ci.yml` on `main`.
When the secret is absent the workflow degrades to `GITHUB_TOKEN` with a warning; release evidence for that SHA is then limited to the PR-head run plus tree equality — treat that as **audit debt, not green evidence**.

Reading an auto-merge run in the UI: a `workflow_run`-triggered run's run-level SHA is `main`'s HEAD when the run started, **not** the commit the triggering CI run tested — the tested (and merged) commit is `github.event.workflow_run.head_sha`.

---

## Versioning Policy

Pantheon follows **Semantic Versioning** based on [Conventional Commits](https://www.conventionalcommits.org/):

| Commit pattern | Version bump |
|---|---|
| `BREAKING CHANGE` or `type!:` in scope | **MAJOR** (x.0.0) |
| `feat:` | **MINOR** (x.y.0) |
| `fix:`, `chore:`, `docs:`, `refactor:`, etc. | **PATCH** (x.y.z) |

Candidate version: the manifests in this checkout express the version being
prepared; they do not confirm a publication. A beta is published only after
the Release workflow completes successfully. To check which version is
actually published, consult the npm `beta` dist-tag.

---

## Version Commands

```bash
# Show current version, latest stable git tag, and pending release status
node scripts/versioning.mjs status

# Sync all manifests + promote [Unreleased] → [vX.Y.Z] (recommended bump)
node scripts/versioning.mjs apply          # type auto (from commits)
node scripts/versioning.mjs apply minor    # explicit type: patch | minor | major
node scripts/versioning.mjs apply --notes  # pre-fill the promoted entry with
                                           # release notes generated from commits

# Advance the committed beta line and promote the manual [Unreleased] body
node scripts/versioning.mjs apply --beta
node scripts/versioning.mjs beta           # alias for apply --beta
# Replace [Unreleased] with generated notes since the latest beta tag
node scripts/versioning.mjs apply --beta --notes

# Merge pending notes into an already-promoted candidate without a version bump
node scripts/versioning.mjs changelog 1.6.0-beta.10

# Generate release notes from conventional commits (lastTag..HEAD)
node scripts/release-notes.mjs             # stable vX.Y.Z tags only
node scripts/release-notes.mjs --draft     # last 30 commits, no tag lookup

# CI-side consistency check (run in the `validate` job of ci.yml)
node scripts/version-check.mjs

# Dry-run of the release payload (status + release notes + pack)
npm run release:dry-run
```

After a beta version bump, typecheck and rebuild the TUI workspace from the
repository root. The dist bundles embed the package version, and CI checks their
freshness; do not install dependencies with a nested prefix.

```bash
npm run typecheck --workspace=src/plugins/tui
npm run build --workspace=src/plugins/tui
```

`apply` syncs the version manifests (`package.json`, `plugin.json`,
`pyproject.toml`, [`src/plugins/tui/package.json`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugins/tui/package.json)) and promotes the
`[Unreleased]` changelog section to a versioned entry. `apply --beta` (alias
`beta`) syncs the manifests to the next committed `X.Y.Z-beta.N` **and**
promotes `[Unreleased]` to `## [vX.Y.Z-beta.N]`; without `--notes`, it keeps
the manual `[Unreleased]` body. With `--beta --notes`, the promoted body is
generated from commits since the latest beta tag (not the latest stable tag),
using the same release-notes parser and renderer as the stable path. It fails
before writing files if no beta baseline exists or the generated notes are
empty. Do not edit `CHANGELOG.md` by hand. When the target version section
already exists, `versioning.mjs changelog <version>` merges `[Unreleased]`
into that section and resets the template without advancing the package
version or duplicating the release heading. Release validation also
keeps the root pair (`package.json` + `package-lock.json`) and the TUI pair
([`src/plugins/tui/package.json`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugins/tui/package.json) + [`src/plugins/tui/package-lock.json`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugins/tui/package-lock.json)) in the
same versioned inventory. The TUI is a root **workspace**, so CI installs both
with a single `npm ci --ignore-scripts` at the root; the nested TUI lock is
still versioned and still shipped because the user-facing postinstall syncs
against it. **It no longer creates git tags** — tags are
workflow-owned (see below).

---

## Version Bump (the only manual step)

1. Create a branch off `main`.
2. Bump the version:
   ```bash
   node scripts/versioning.mjs apply minor   # or patch/major
   ```
   or edit `package.json` directly — the version is the release signal.
   The TUI manifest ([`src/plugins/tui/package.json`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugins/tui/package.json)) carries the same version;
   `npm run version:check` fails when the two drift. `node_modules/` state is
   irrelevant here: the TUI is a root workspace, so one root `npm ci
   --ignore-scripts` installs it.
3. Fill in the promoted changelog section with the release notes for the
   upcoming version. The release body is **extracted from this section**, so
   it must exist and be accurate.
4. Commit + push + open a PR to `main`. Review the **complete** working-tree
   diff, then stage every intentional release change: all outputs produced by
   `versioning.mjs` and any release docs deliberately edited. The paths below
   are illustrative and incomplete; check the full diff rather than treating
   this list as exhaustive. In particular, **do not omit
   [`src/plugins/tui/dist/tui.js`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugins/tui/dist/tui.js)**: the bundle embeds the package version and
   CI checks TUI dist freshness. Leave unrelated changes and untracked RED
   tests out of the release commit.

   ```bash
   git status --short
   git diff
   git add CHANGELOG.md docs/RELEASING.md package.json package-lock.json \
     plugin.json pyproject.toml src/plugins/tui/package.json \
     src/plugins/tui/package-lock.json src/plugins/tui/dist/tui.js
   # Add any other intentional paths found while reviewing the complete diff.
   git diff --cached --check
   git diff --cached --name-only
   git diff --cached
   git commit -m "chore(release): vX.Y.Z"
   git push -u origin <branch>
   ```

5. Wait for CI. The PR must pass `validate` (version manifests, engine,
   packaging, sandbox), `test-suite`, `plugin-ts-coverage`, `commitlint`,
   `security-scan`, `Analyze (actions)`, and `Analyze (javascript-typescript)`
   before merging. `ci.yml` also runs on pushes
   to `main`, so the merged SHA carries its own CI evidence.

> No tag is created locally. Merging an ordinary PR does **not** release. To
> publish a stable version, use the explicit `Release` workflow dispatch after
> the intended commit is on `main`; it validates manifests and preserves the
> exact target-SHA/idempotency checks.

---

## Release Notes

Release notes live in the version's `CHANGELOG.md` section and serve as the
canonical GitHub Release body. **Every** release body flows through
`scripts/release-body.mjs` (stable, beta and recovery alike). When a curated
release document exists at `docs/releases/v<version>.md` the composer emits that
visual release page (rewriting relative image/doc links to immutable tag URLs)
followed by the verbatim `CHANGELOG.md` section inside a collapsible ledger;
without one it emits the canonical section alone. The curated page is therefore
optional — and because the composer is the only path, nothing it appends (such
as the citation footer) can be skipped by a missing page. Both formats require
a valid canonical `CHANGELOG.md` section:
curated `### 🆕 What's New` highlights on top, Keep a Changelog subsections
below, in fixed order, in **English**:

```markdown
### 🆕 What's New        ← curated highlights (≤6 bullets, ≤140 chars each)
### Added                ┐
### Changed              │ Keep a Changelog — omit empty sections, keep this order
### Deprecated           │
### Removed              │
### Fixed                │
### Security             ┘
### ⚠️ Known Issues      ← optional, last
### ✅ Closed Issues     ← optional, last
```

Rules enforced by the tooling (see "Enforcement" below):

- Only the headings above, in this relative order, no duplicates, no `## ` or
  `####` inside the section.
- Bullets open with a bold lead: `- **<scope>** — <text>` (breaking: a `💥`
  prefix before the bold lead). Unscoped bullets may use `- **<subject>**`.
- `### 🆕 What's New` is authored by hand (it is never generated): at most 6
  bullets, one terminal line each (≤140 chars — the TUI window contract).
- No `TODO`/`TBD`/`FIXME`/`XXX` placeholders, no empty subsections, no bullet
  over 200 chars (continuation lines included).

### Type → section mapping

`node scripts/release-notes.mjs` (and `versioning.mjs apply --notes`) generate
the KaC sections from conventional commits — never written from scratch.
Commitlint (12 types / 40 scopes) validates every commit before it merges, so
the generator can always group the history:

| Commit type | Generated section |
|---|---|
| `feat` | `### Added` |
| `perf`, `docs` | `### Changed` |
| `fix` | `### Fixed` |
| `security` | `### Security` |
| `--known-issues "text"` (CLI flag, repeatable) | `### ⚠️ Known Issues` (omitted when the flag is absent — never emitted empty) |
| `Closes #N` / `Fixes #N` / `Resolves #N` in the commit **body** | `### ✅ Closed Issues` — bullet `- #N - <subject>` (deduped; omitted when no refs exist) |
| `release` scope (maintainer-only, any commit type) | **omitted** from all public notes, including Closed Issues references |
| `chore`, `refactor`, `test`, `ci`, `build`, `style`, `revert` (and unknown types) | **omitted** — internal, never user-facing |
| `BREAKING CHANGE` footer or `type!:` / `type(scope)!:` | `💥` prefix on the bullet **inside** its section (e.g. `- 💥 **scope** — subject`) — no dedicated Breaking section |

`### 🆕 What's New` is NOT generated — curate it by hand on top of the
generated sections. `Deprecated` and `Removed` have no commit type; author
them by hand when the release needs them.

The `release` scope is reserved for maintainers' internal release tooling.
Commits using it are excluded before both section grouping and issue-reference
collection, so they cannot appear in any section.

Merge commits ("Merge …") and empty-subject chores are skipped.

### Generate the notes

```bash
# Commits since the latest stable tag (strict vX.Y.Z, pre-releases excluded)
node scripts/release-notes.mjs

# Same output without reading git tags (last 30 commits) — quick preview or
# pre-first-tag use
node scripts/release-notes.mjs --draft

# Add a manual Known Issues entry (repeatable; omitted from output when absent)
node scripts/release-notes.mjs --known-issues "widget API is unstable"

# Pre-merge review: version status + generated notes + pack dry-run
npm run release:dry-run
```

The script exits 0 whenever it can generate. stdout is markdown ready to
paste into the `[Unreleased]` CHANGELOG section (diagnostics go to stderr).

## Release body by channel

`release.yml` extracts the release body from the committed `CHANGELOG.md` for
both dispatch channels; only the stable channel attaches it to a GitHub Release:

| Channel | Notes source |
|---------|--------------|
| stable | `node scripts/changelog-extract.mjs X.Y.Z` reads the curated `## [X.Y.Z]` section from `CHANGELOG.md`; the dispatch fails if the section is missing. Used as the GitHub Release body. |
| beta | `node scripts/changelog-extract.mjs X.Y.Z-beta.N` reads the curated `## [X.Y.Z-beta.N]` section from `CHANGELOG.md`; the dispatch fails if the section is missing. Carried in the release artifact only — beta creates no GitHub Release. The workflow does not regenerate notes at dispatch time. |
| recovery | `node scripts/changelog-extract.mjs v<recovery_version>` reads the section from the CHANGELOG at the recovery target SHA, so a republished release keeps the canonical body. The static note (`Recovery publish for existing tag ...`) is the last resort for tags predating the CHANGELOG section. |

### Enforcement (the release body can never drift again)

1. **Author time** — CI runs `npm run docs:check-changelog`, which validates
   the `[Unreleased]` and newest-stable sections against the canonical format
   (`scripts/changelog-format.mjs`) on every PR.
2. **Release time** — release gate (e) validates the exact committed section
   before anything is tagged; a format violation fails the dispatch.
3. **After publication** — the title is always `Pantheon <tag>` (workflow-set),
   and a re-run of the release workflow for a version whose GitHub Release
   already exists compares the published body with the canonical section and
   **fails on divergence** with the remedy
   (`gh release edit <tag> --notes-file release-artifact/release-notes.md`).
   Hand-editing a published body is not part of the process; a correction
   goes into the CHANGELOG and a recovery dispatch republishes it.

The version is committed, so a `CHANGELOG.md` section is authorable before the
dispatch and is required for **both** channels. Stable `apply --notes` uses
the latest stable tag; beta note generation is opt-in through
`apply --beta --notes` and uses the latest beta tag. Without `--notes`, beta
notes remain manually curated. In either channel, the dispatch extracts the
committed changelog section and does not generate notes itself.

### Flow

1. **Commit** — Conventional Commits enforced by commitlint (local hook + CI).
2. **Generate** — For stable, `node scripts/release-notes.mjs` uses the latest
   stable tag; paste its output into `[Unreleased]` or use `apply --notes`.
   For beta, use `apply --beta --notes` to generate since the latest beta tag,
   or leave `--notes` off to keep manually curated content.
3. **CHANGELOG** — `node scripts/versioning.mjs apply minor [--notes]` bumps
   the stable manifests and promotes `[Unreleased]` → `[vX.Y.Z]`; beta uses
   `apply --beta [--notes]` and promotes to `[vX.Y.Z-beta.N]`. With `--notes`
   the promoted entry is pre-filled from grouped commits (the canonical
   `### Added / Changed / Fixed / Security / ⚠️ Known Issues / ✅ Closed Issues`
   sections); it **replaces** any manual `[Unreleased]` content — add the
   curated `### 🆕 What's New` block (and Deprecated/Removed when needed)
   after generating. Beta `--notes` fails before writes when there is no beta
   baseline or the generated notes are empty. Review the diff before committing.
4. **Release body by channel** — `node scripts/changelog-extract.mjs <version>`
   pulls the curated versioned section into the GitHub Release body for both
   stable (`X.Y.Z`) and beta (`X.Y.Z-beta.N`), and fails if the section is
   missing; recovery extracts the section at the recovery target (the static
   note is the last resort for tags predating the section). Every path then
   passes that body through `scripts/release-body.mjs`, which owns the
   per-channel shape (curated page, canonical-only, empty curated page, beta,
   recovery), so the composer never depends on a curated page existing.
5. **Publish** — the workflow tags the exact dispatch target SHA and publishes
   to npm (stable or beta per the `release_channel` input).

---

## Stable Release (manual dispatch)

Dispatching [`.github/workflows/release.yml`](https://github.com/ils15/pantheon-opencode/blob/main/.github/workflows/release.yml)
without recovery inputs runs the stable release path:

1. **Type**: channel=`stable`, npm dist-tag=`latest`.
2. **Version gate** — package.json must be a clean `X.Y.Z` and not strictly
   behind the latest stable git tag (exact `vX.Y.Z` tags only; `-beta.*`
   pre-release tags are excluded from the comparison). Fails loudly if the
   version was never bumped.
3. **Pack and verify** — the validation job packs exactly one immutable npm
   tarball with lifecycle scripts disabled. It records that tarball's
   SHA-256 together with the full `TARGET_SHA`; the release job recomputes the
   digest and rejects any mismatch.
4. **Idempotent guard** — if tag `vX.Y.Z` exists AND its GitHub Release
   exists, exit 0 (already released). If the tag exists but the release is
   missing, continue and complete the release (tag creation is skipped).
5. **Release body** — `node scripts/changelog-extract.mjs X.Y.Z` extracts the
   `## [X.Y.Z] - date` section from `CHANGELOG.md` into
   the runner temp path `$RUNNER_TEMP/release-notes.md` (published as
   `release-artifact/release-notes.md`); fails if the section is missing.
6. **Tag creation (workflow-owned)** — a tag ref is created through the
   repository-scoped GitHub API **on the exact dispatch target SHA**.
7. **GitHub Release** —
   `gh release create vX.Y.Z --target <dispatch-sha> --verify-tag --title "Pantheon vX.Y.Z" --notes-file release-artifact/release-notes.md`.
8. **npm publish (final step)** — gated by the idempotency
   lookup, then that same tarball (without repacking) is published with
   `--tag latest --access public --provenance`. The SHA-256 validated in the
   validation job is therefore the SHA-256 of the file published to npm.

A global concurrency group (`release`, no cancel-in-progress) serializes
runs so beta and stable paths can never double-publish.

### npm registry propagation

`npm publish` returns before the registry serves the new version document.
The workflow therefore waits for `pantheon-opencode@X.Y.Z` to resolve
(5 s interval, ~10 min ceiling) before reconciling `dist-tags`, and retries
`dist-tag add`/`rm` on transient `E401`/`E404`/`E409`. A slow registry no
longer looks like a broken npm token.

---

## Package and evidence contract

The release evidence is fail-closed and has one artifact identity:

- root dependencies and the TUI workspace use one `npm ci --ignore-scripts`
  with `package.json` and `package-lock.json`;
- the TUI manifest and lockfile remain independently validated as package and
  publish evidence;
- a release creates one npm `.tgz` tarball, computes one SHA-256, and carries
  that exact file and digest from validation to publication; a second `npm
  pack` is not a valid replacement;
- the tarball and GitHub tag/release are bound to the same full `TARGET_SHA`.

Any `npm ci` failure blocks the run. There is no `npm install` fallback, and
`PANTHEON_ALLOW_NPM_INSTALL_FALLBACK` is not part of the current contract.

### Five release gates (+ CI test suites)

The full unit and real-install suites (`pytest` + `src/mcp` branch coverage ≥ 80%, `test:node`, `test:ts`, `test:install`, `coverage:plugin`) run in `.github/workflows/ci.yml` on every PR and `main` commit so that evidence travels with the merged `TARGET_SHA`. The `validate` job of `release.yml` runs five release gates on the frozen `TARGET_SHA` (with `PANTHEON_RELEASE_CONTEXT=1`).
Each prints `GATE <name>: PASS` and writes a named evidence file to
`$RUNNER_TEMP/gate-evidence/<name>.json`; the directory is uploaded as
`release-gate-evidence-<run_id>` (90-day retention). There is no fallback: a
command that cannot run, a missing artifact, an unsupported host, or a `SKIP`
is a failed gate, and a failed gate aborts before the artifact upload and
before any release credential is exposed.

| Gate | Executed by | Fails when | Evidence |
|---|---|---|---|
| (b) host compatibility | `scripts/release-gates.mjs host`: each **measured** host installed and exercised in an isolated sandbox, then `test:host-permissions` checks there that `deny` and `ask` rules hold for `shell`, `hashline_edit`, `ast_rewrite` and `pantheon_agent_forge`; the gate reports a supported family with no row as "supported, unmeasured" instead of failing it | a measured row fails, a permission rule is not enforced, or a known-broken host is listed | `host.json` |
| (c) install | `scripts/release-gates.mjs install`: the immutable `.tgz` installed globally, headless init, `validate-sandbox-install.mjs`, and a host-backed tool canary (`PANTHEON_TOOL_CANARY_PACKAGE_ROOT` pointing at the installed package) | install, init, source comparison, MCP/doctor checks, or canary fails or skips | `install.json`, `install-canary.log` |
| (d) package | `scripts/release-gates.mjs package`: SHA-256 recomputed over the same `.tgz`, payload inspected, `package:validate` | the digest, name, version, target SHA, or payload disagree; no second `npm pack` is accepted | `package.json` |
| (e) changelog | `scripts/release-gates.mjs changelog`: `changelog-extract.mjs` | the `[version]` section is missing or empty; recovery checks the tag instead | `changelog.json`, `changelog.md` |
| (f) metadata | `scripts/release-gates.mjs metadata`: `version-check.mjs` + `validate-node-engine-policy.mjs` + `docs:check-cookbook` | manifests drift, the channel/version shape is wrong, or the SHA is not 40 hex | `metadata.json` |

The install canary configures the installed package's `src/plugin.ts` entry
using the object-form `plugins` entry, so imports resolve against the
installed package's runtime dependencies rather than a checkout shim. A
preflight turn fails the canary before catalog assertions if the installed plugin
does not register `hashline_edit` with its output descriptor. The canary then
checks the Code Mode catalog, a rejected hashline reference (no write), and one
valid edit limited to a temporary project file. It mocks only the model endpoint
with a local scripted SSE server. This proves behavior for the installed artifact
on the gate's OpenCode 2.0.30 host; it does not prove npm publication, the GitHub
Release workflow, or compatibility with host versions not run by that gate.

The host evidence matrix is declared in `release.yml` (`PANTHEON_RELEASE_MATRIX`)
and is validated by the gate, not trusted. Support is family-level: the gate
requires no row per family, reports a family with no row as "supported,
unmeasured", and fails only when a measured row fails or a known-broken host is
listed. See [Compatibility](COMPATIBILITY.md) for the support policy and the
known-broken set. A measured row that cannot run is a failure — the release path
has no `SKIP`. The automatic release matrix exercises four OpenCode 2.x hosts;
it no longer proves compatibility with OpenCode 1.19.x. **1.7.0 is the last
version supporting the OpenCode V1 contract** (owner decision, 2026-11-07): the
1.19.x support declaration holds through the 1.7 line and is retired in the
next minor. This is a limit of automatic release validation, not a change to
the support policy.

#### Python test environment (CI `test-suite`)

The Python suite imports `fastmcp`/`mcp` at collection time, so its verdict only
means something against the pins in [`src/mcp/requirements-mcp.txt`](https://github.com/ils15/pantheon-opencode/blob/main/src/mcp/requirements-mcp.txt). The CI `test-suite` job
therefore does **not** use the runner's ambient interpreter:

- the `test-suite` job creates `$RUNNER_TEMP/ci-venv` with `python3 -m venv`
  from the interpreter pinned by `actions/setup-python`
  (`python-version: '3.12'`, i.e. CPython 3.12.x on `ubuntu-latest`; the
  package metadata declares `requires-python >= 3.11`), installs
  `coverage pytest pyyaml`, `pytest-asyncio==1.3.0`, and
  `-r src/mcp/requirements-mcp.txt -r src/mcp/requirements-vision.txt`;
- `PANTHEON_PYTHON` is exported to that venv and `npm run test:ci` / `doctor.mjs`
  resolve Python through it. A set-but-missing or non-executable
  `PANTHEON_PYTHON` is a hard failure, never a fallback to the ambient
  `python3`;
- `pip check` and an explicit assertion that every `==` pin in both
  requirements files is installed at exactly that version run **before** pytest.
  A failed venv creation, download, install, or pin assertion aborts the job
  (fail-closed via `set -euo pipefail`); no failure is downgraded to a skip;
- `actions/setup-python`'s `cache: pip` still applies: the venv's pip shares
  `~/.cache/pip`, so the download cache is reused while the install itself
  stays isolated.

Local equivalent of the CI Python step:

```bash
python3 -m venv /tmp/pantheon-gate-venv
/tmp/pantheon-gate-venv/bin/python -m pip install -r src/mcp/requirements-mcp.txt -r src/mcp/requirements-vision.txt
PANTHEON_PYTHON=/tmp/pantheon-gate-venv/bin/python npm run test:ci
```

Running `pytest` on an interpreter without these pins is not evidence: with
`fastmcp 3.4.2` / `mcp 1.28.0` on `PATH`, `tests/test_persistence_goals.py`
fails at **collection** by design, which is an environment defect, not a
product defect.

## Test tiers

- **Default (developer loop):** `npm run test:node` runs `tests/*.mjs` and
  `tests/pantheon/*.mjs` **excluding** `tests/install-opencode.test.mjs` and
  `tests/install-e2e.test.mjs`. A bare `node --test` over those files skips
  their cases with an explicit reason unless the tier is opted into.
- **Heavy tier (optional locally, mandatory in CI):**
  `npm run test:install` sets `PANTHEON_RUN_INSTALL_TESTS=1` and runs both
  real-install files. `npm test` / `test:all` does not include it, so the local
  loop stays fast; `.github/workflows/ci.yml` (`test-suite`) always runs it.

### Coverage contract

- **Required:** Python [`src/mcp`](https://github.com/ils15/pantheon-opencode/tree/main/src/mcp) branch coverage **≥ 80%**
  (`coverage report --fail-under=80`) and the [`src/plugin.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts) line
  measurement (`npm run coverage:plugin`). Both run in `ci.yml`.
- **Not PASS:** Node coverage (`npm run coverage`) is report-only and enforces
  no threshold; TypeScript under [`src/`](https://github.com/ils15/pantheon-opencode/tree/main/src) outside the plugin measurement is
  unmeasured. Neither may be cited as evidence that a threshold passed.
- No new threshold is introduced by this contract.

## Memory MCP packaging

[`src/mcp/memory_mcp.py`](https://github.com/ils15/pantheon-opencode/blob/main/src/mcp/memory_mcp.py) is the canonical Memory MCP server. The
`scripts/memory_mcp.py` source-tree entrypoint delegates to it; both files ship in
the package, and nothing copies one over the other at install time.
`tests/test_mcp_scripts_sync.py` checks that the compatibility entrypoint exposes
the same tool list as the canonical server.

---

## Where a release may be cut (branch hygiene, 2026-11-05)

Releases are cut **only** from the release line (`release/<X.Y.Z>`):

1. Work happens on a feature branch — or in a task worktree at
   `<project-parent>/.pantheon-worktrees/<repo>/<task>` (AGENTS.md
   convention). A feature branch/worktree NEVER bumps versions, NEVER edits
   the CHANGELOG's promoted sections, and NEVER runs `npm publish` — the
   tarball must be the artifact of the release line's tip.
2. Landing: PR into `release/<X.Y.Z>`; merge. The version bump
   (`apply --beta`) and the curated `## [X.Y.Z-beta.N]` CHANGELOG section are
   committed on the release line (as the `chore(release): ...` commit), then
   the `release.yml` dispatch runs the sanctioned publish.
3. Manual `npm publish` is a recovery exception only: when it has to happen
   outside the workflow (e.g. the workflow's publish path was bypassed), the
   very next step is the `release.yml` recovery dispatch (or, minimally, the
   immutable `vX.Y.Z-beta.N` tag on the release SHA) so the published
   artifact is always tag-backed.
4. Worktrees are task-scoped and removed when the task lands; stale task
   worktrees from finished work are deleted (branches: delete when fully
   merged; keep unmerged refs for review).

## The 🆕 What's New summary (window contract)

Every promoted release section opens with a `### 🆕 What's New` block as its
FIRST subsection: at most **6 bullets, one terminal line each** (≤140 chars,
bold lead) — the one-time TUI window shows ONLY this block, paginated, and
points at CHANGELOG.md for the rest. Long prose belongs under
`### Added / Changed / Fixed` (read by humans on GitHub/npm), never in the
window block. The `## ` heading level is rejected by the format validator
(`scripts/changelog-format.mjs`) in maintained sections: `### ` keeps the
block inside the extractor's boundaries.

## Beta Releases (explicit dispatch with `release_channel=beta`)

Publication is authorized **only** by an explicit `workflow_dispatch` of
`release.yml`. PR labels, pushes, merges, and tags never trigger or authorize a
release. Dispatching with `release_channel=beta` runs the beta path; a beta
recovery is triggered by a dispatch carrying `recovery_version` plus
`recovery_target_sha` (and `recovery_pr_number` only for the legacy format); a
dispatch without recovery inputs and `release_channel=stable` (the default) is
the stable path.

1. Type: channel=`beta`, npm dist-tag=`beta`.
2. **Committed version** — `apply --beta` advanced `package.json` (and the
   other manifests) to `X.Y.Z-beta.N` before the dispatch. The workflow reads
   the committed version; it never computes a beta version and never queries
   npm for a baseline. A version that is not `X.Y.Z-beta.N` fails the gate.
3. **CHANGELOG** — the bump PR must contain a `## [X.Y.Z-beta.N] - date` section;
   it may be manually curated with `apply --beta` or generated with
   `apply --beta --notes`. The release body is extracted from this committed
   section; the dispatch fails if it is missing and does not regenerate notes.
4. **Tag** — the immutable tag `vX.Y.Z-beta.N` is created on the **dispatch
   target SHA**. Beta creates **no** GitHub Release: the official Zenodo ↔
   GitHub integration archives every Release (pre-releases included), so a beta
   Release would add an unwanted version to the Zenodo family. The git tag alone
   backs by-tag recovery.
5. `npm publish --tag beta` publishes the immutable artifact. The workflow does
   not create a PR comment.

---

## Recovery / Failure Handling

### Beta npm-publish recovery (explicit dispatch)

If a beta's git tag already exists but npm publishing failed, rerun `Release`
with `recovery_version` (the committed `X.Y.Z-beta.N`, without `v`) and
`recovery_target_sha` (the full 40-hex commit SHA). The legacy
`X.Y.Z-beta.<pr>.<sha7>` format is still accepted but additionally requires
`recovery_pr_number` matching the version and the seven-character SHA suffix.
For the current `X.Y.Z-beta.N` format only the version and SHA are needed. The
workflow checks these values before checkout, requires the remote `v<version>`
tag to exist on the recovery target SHA, and never creates or moves a tag or
release in this mode (beta creates no GitHub Release, so recovery is bound to
the tag alone). It packs the immutable checkout and publishes only when that
exact npm version is absent; an existing npm version is a successful no-op.
Partial or invalid inputs, a missing tag, API errors, and tag mismatches fail
closed.

The recovery path is beta-only and does not calculate a new version or change
the normal stable dispatch and beta-channel dispatch paths.

The pipeline is designed so **reruns are safe**:

- **Already fully released** → the idempotent guard exits 0; nothing is
  re-tagged, re-released, or re-published.
- **Crash between tag push and release create (stable)** → tag exists but
  release is missing; a rerun skips tag creation and completes the release.
  Beta creates no Release, so its reruns proceed to the npm step.
- **Crash after npm publish** → a rerun hits the idempotent guard (exit 0),
  and the npm existence check prevents publishing the same version again.
- **changelog-extract fails on a stable or beta dispatch** → the `[X.Y.Z]` /
  `[X.Y.Z-beta.N]` section is missing from `CHANGELOG.md`; add it in the bump PR
  and rerun. Both non-recovery channels extract the release body from the
  committed `CHANGELOG.md`; recovery extracts the section at the recovery
  target (the static note is the last resort for tags predating the section).
- **Gate (e) rejects the section format** → the committed section violates the
  canonical format (`scripts/changelog-format.mjs`); fix the section in a
  follow-up PR and rerun. CI catches the same violations on every PR via
  `npm run docs:check-changelog`.
- **Re-run reports "body diverges from the canonical CHANGELOG section"** →
  the published release body was hand-edited after creation. Restore it with
  `gh release edit <tag> --notes-file release-artifact/release-notes.md` from
  the failed run's artifact, or fix the CHANGELOG and dispatch a recovery.

Before a manual rerun, verify the expected pre-run state (`git tag`, GitHub
releases, and the npm version) directly against the live registries.

---

## Release hotfix lane

Applies when the release workflow goes red **after** the tag and GitHub Release
already exist.

1. Treat the publish as possibly asynchronous before diagnosing auth: poll
   `npm view pantheon-opencode@<ver> version` (plus `dist-tags`) for up to
   ~10 min. A version that appears late is propagation wait, not a broken
   token — see [npm registry propagation](#npm-registry-propagation).
2. Only if the version is still absent after that window, investigate
   credentials; confirm pre-run state first (see the recovery section above).
3. Repair by dispatch, not by hand: the beta recovery path, or a forward patch
   release. Never move or recreate a tag; never `npm unpublish` (see
   [npm Policy](#npm-policy)).
4. Anchor the hotfix PR to evidence: failing run ID, tag, and released SHA.

---

## npm Policy

**Deprecate, never unpublish.** A published package version is permanent —
removing it breaks downstream installs and the `npm_check` idempotency gate.
To retire a broken version:

```bash
npm deprecate pantheon-opencode@<ver> "reason: <why it should not be used>"
```

---

## Rollback

> **Manual step with human approval.** The release workflow never rolls back —
> it publishes forward only. Re-pointing the npm `latest` tag is decided and
> executed by a maintainer, outside the automated path.

A rollback re-points the `latest` dist-tag. It does not delete the released
artifact and it does not rewrite history.

### Trigger

Roll back when a blocking defect is discovered **after** the stable publication
and `latest` carries a regression that prevents use — for example a package that
does not start on the supported OpenCode line. A defect that can wait for the
next patch does not qualify: publish forward instead.

### Restore the stable channel

```bash
npm dist-tag add pantheon-opencode@1.5.2 latest
```

Syntax: `npm dist-tag add <package-spec (with version)> [<tag>]`
(`npm dist-tag --help`).

`1.6.0` **remains published** on npm — only the `latest` pointer moves back to
`1.5.2`. Consumers without a lockfile resolve `1.5.2` again, while the
regressed version stays reachable by exact version. Nothing is re-tagged on
git, and no workflow runs.

### Do not

- **Do not `npm unpublish`.** Unpublishing is destructive and irreversible: it
  breaks every consumer whose lockfile pins the affected version, and it defeats
  the `npm_check` idempotency gate. Versions are deprecated, never removed (see
  [npm Policy](#npm-policy)).
- **Do not rewrite the GitHub Release without a note.** The Release is the
  published record of what shipped; editing or deleting it silently hides the
  incident from everyone who reads the changelog later.

### What a rollback does not undo

- **Zenodo archival** — once the GitHub Release exists, the Zenodo integration
  has deposited the record and version DOI. That deposit is irreversible.
- **The git tag** — `v1.6.0` stays on its commit. The tag is immutable and is
  not moved or deleted during a rollback.

### Required record

Log the rollback on the release (or the tracking issue) before or immediately
after the command runs:

- the defect that triggered it, with evidence;
- the command executed, verbatim;
- the resulting `npm view pantheon-opencode dist-tags` output.

Without that record, a later reader cannot tell a rollback apart from a failed
publication.

---

## Retiring the `next` dist-tag

> **Manual step with human approval.** Not part of the automated release
> workflow.

`next` was the pre-stable preview channel. Once stable `v1.6.0` is published and
verified it has no remaining purpose, and leaving it in place invites new
releases to be tagged into a channel nobody resolves. It is removed exactly
once.

**Prerequisite:** the post-publication verification of the stable release
passed — `npm view pantheon-opencode dist-tags` reports `latest` = `1.6.0`, and
installing `pantheon-opencode@1.6.0` from the public registry works. Removing
`next` before that check leaves consumers who follow `next` without a
resolution target while the stable channel is still unproven.

```bash
# Only after the post-publication verification passed.
npm dist-tag rm pantheon-opencode next

# Prove the result: latest = 1.6.0, beta preserved, next absent.
npm view pantheon-opencode dist-tags
```

Syntax: `npm dist-tag rm <package-spec> <tag>` (`npm dist-tag --help`).

The removal only drops a tag — no published version is deleted. `beta`
continues to point at the beta line and is **not** touched by this step.

---

## Branch protection (main)

The `main` protection policy — required checks, admin bypass, and the manual
enable/verify procedure — lives in [Branch Protection](BRANCH-PROTECTION.md).
The release job still re-runs the six gates on the frozen `TARGET_SHA`;
protection does not replace them.

## Pre-Release Checklist

Before cutting a release, verify:

- [ ] `node scripts/versioning.mjs status` shows a pending release
      (`tag < pkg`)
- [ ] `CHANGELOG.md` has a `## [X.Y.Z] - date` entry for the new version
- [ ] Version manifests match: `package.json` == `plugin.json` ==
      `pyproject.toml` == [`src/plugins/tui/package.json`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugins/tui/package.json)
- [ ] All required checks green on the bump PR **and on the push run for the
      merged `main` SHA** (`validate`, `test-suite`, `plugin-ts-coverage`,
      `commitlint`, `security-scan`, `Analyze (actions)`, `Analyze (javascript-typescript)`)
- [ ] The six release gates are expected to PASS for the frozen `TARGET_SHA`;
      the dispatch's `validate` job is the authority (it re-runs all six)
- [ ] `npm run release:dry-run` passes (status + pack)

---

## Post-Release Checklist

Run these **after** the `Release` workflow reports success. They verify the
published result, which no pre-release gate can see.

- [ ] `npm view pantheon-opencode dist-tags` reports `latest` = the released
      version (stable) or `beta` = the released version (beta).
- [ ] The GitHub Release body ends with the concept-DOI citation footer
      (`node scripts/release-body.mjs` appends it; it is never a version DOI).
- [ ] **Zenodo archived the release under the right version** — once the
      deposit has appeared (a few seconds to a few minutes):

      ```bash
      node scripts/verify-zenodo.mjs            # expected = package.json
      node scripts/verify-zenodo.mjs --json     # machine-readable report
      ```

      It resolves the concept DOI `10.5281/zenodo.22650136`, prints the record
      id, version DOI, publication date and archive size, and exits `0` only
      when the concept's **latest** archived version equals the expected one.
      Exit `1` means the concept lags (or leads) — a stale `.zenodo.json` at the
      tag, or a deposit that never happened. Exit `3` is an API/network
      failure, `4` a malformed payload; neither is a pass.

The same check runs weekly from `.github/workflows/zenodo-verify.yml`, which
compares the concept's latest archived version against npm's `latest` dist-tag
and fails the run when an archive has stopped landing.

---

## Consumption Options

| Method | Best for | How |
|---|---|---|
| **npm package** | Dev workflow / CI | `npm install pantheon-opencode` (stable) or `npm install pantheon-opencode@beta` |
| **OpenCode plugin** | Any project, global or per-project | `opencode plugin add pantheon-opencode` |
| **GitHub Release** | Downloads / CI | Source archives from [Releases page](https://github.com/ils15/pantheon-opencode/releases) |
| **GitHub Template** | New projects | "Use this template" on GitHub |
| **Git clone + copy** | Selective setup | `git clone` and copy only what you need |

---

## Release Assets

Each release includes:

| Asset | Description |
|---|---|
| `Source code (zip)` | GitHub auto-generated |
| `Source code (tar.gz)` | GitHub auto-generated |
| `pantheon-opencode@<ver>` on npm | Published with `latest` (stable) or `beta` dist-tag, provenance-signed |

## Preserved Releases: Zenodo

[Zenodo](https://zenodo.org/) preserves releases for citation and long-term
access through the **official Zenodo ↔ GitHub integration** on
[`ils15/pantheon-opencode`](https://github.com/ils15/pantheon-opencode). Each
published GitHub Release is archived automatically as a new version, giving that
release a **version DOI**; all versions share the stable **concept DOI**
[10.5281/zenodo.22650136](https://doi.org/10.5281/zenodo.22650136)
(`conceptrecid 22650136`), which always resolves to the latest archived release.

The integration has **no pre-release filter**: it archives *every* GitHub
Release. The current workflow policy creates a GitHub Release only for the
stable channel
([`release.yml`](https://github.com/ils15/pantheon-opencode/blob/main/.github/workflows/release.yml)),
so only stable versions are *added* to the concept today.

Prerelease versions archived before v2.0.0 remain in the concept: an earlier
generation of the workflow did publish beta Releases, and a deposit cannot be
withdrawn.

[`.zenodo.json`](https://github.com/ils15/pantheon-opencode/blob/main/.zenodo.json) is the source of the deposited metadata
(title, creators/ORCID, description, license, keywords, and related
identifiers). `scripts/versioning.mjs` bumps its `version`, `publication_date`,
and `url` alongside the other manifests on every release, so the file must stay
in sync for the next archive.

### Archive metadata is read at the tagged commit

`version`, `publication_date`, `title` and `description` are read from `.zenodo.json` at the **tagged commit**;
the tag only determines the file name and the version DOI. Zenodo snapshots that
file once, so the release gates that compare version strings between manifests
cannot repair a stale metadata file afterwards:

> **Never tag a release whose `.zenodo.json` still carries the previous version.**
> The deposit is irreversible, and no later edit in the repository changes what
> the archive says.

This invariant exists because it was violated. Published Zenodo records are
immutable — they are documented here, not repaired:

- Five records labelled `1.4.3` (`22650137`, `22688985`, `22709558`, `22728638`,
  `22729516`) actually contain `v1.5.0-beta.1`, `v1.5.0-beta.3`,
  `v1.5.0-beta.4`, `v1.5.0-beta.5` and `v1.5.0-beta.6`. Each tag was cut while
  `.zenodo.json` still said `1.4.3`.
- Duplicate version labels exist for `1.7.0` (×2), `1.5.0-beta.20` (×2) and
  `1.5.0-beta.12` (×2), so a label alone never identifies one record — cite the
  record id.
- The five mislabels mean v1.0.0–v1.4.3 were never archived at all: the concept
  starts at those `1.4.3`-labelled beta deposits.

Cite the **concept** DOI unless you mean one exact deposited snapshot.

The integration is configured in Zenodo and runs on Zenodo's side — no
workflow, token, or protected environment is stored in this repository. If a
Release is not archived automatically, trigger a sync from the repository's
Zenodo GitHub settings, then verify the concept DOI, the per-release version
DOI, and the record metadata on Zenodo. `node scripts/verify-zenodo.mjs` does
that comparison for you (see [Post-Release Checklist](#post-release-checklist)).
