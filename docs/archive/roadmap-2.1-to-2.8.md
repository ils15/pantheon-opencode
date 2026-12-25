# Roadmap history, 2.1 to 2.8

This is the old roadmap page, kept for history. The current one is [ROADMAP.md](https://github.com/ils15/pantheon-opencode/blob/main/ROADMAP.md).

This roadmap records customer-visible themes, maintenance boundaries, and readiness conditions for stable releases. Internal tracking identifiers, per-item evidence bundles, and per-commit history are intentionally not part of this page.

## Current State: 2.11 Stable

The [CHANGELOG](https://github.com/ils15/pantheon-opencode/blob/main/CHANGELOG.md) lists what 2.9, 2.10 and 2.11 shipped. The 2.8.x line shipped unified SQLite memory, durable approval checkpoints, step-ledger instrumentation, TUI catch-up surfaces, the Psychoscript Desktop GUI, Hermes Agent integration, and headless deepwork guards (see the `[v2.8.3]` through `[v2.8.0]` sections in [CHANGELOG](https://github.com/ils15/pantheon-opencode/blob/main/CHANGELOG.md)).

The sections below the 2.8 candidates are the historical record for the 2.2.0 and 2.1.x deliveries. They are kept as delivered; the candidates section is the only forward-looking content on this page.

See [Compatibility](../COMPATIBILITY.md) for supported hosts and the [releases page](https://github.com/ils15/pantheon-opencode/releases) for published packages.

---

## 2.8 Candidates (Evaluation Only)

No dates or commitments attach to this section. Each candidate is gated on evidence from the hops/tokens instrumentation shipped in 2.7.x: a candidate that measured data does not support stays deferred, and the defects below stay listed until their fixes land and are verified.

### Architecture decisions deferred to 2.8 evaluation

- **Athena shell/edit scope** — `src/agents/athena.md:9-15` keeps `allowed_shell_patterns: []`, `edit: deny` (:11), and `shell: deny` (:15), generated from `src/agents/roster.json:102-126` (Athena block `roster.json:95-143`: `edit: deny` :120, `shell: deny` :125, `task.apollo: allow` :137). **Decision (2.8 Wave 1): keep, pending measured evidence** — no measured hops/tokens dataset was found in-repo (instrumentation and synthetic checks exist, but no tracked step-ledger export with per-step `hops`/`tokensIn`/`tokensOut` values; the local runtime cockpit-events carry no hop/token fields), so no permission changes on a guess: `edit`/`shell`/`bash` stay denied and `task` stays `*: deny` except `apollo`. Reopen only when a tracked step-ledger export of ≥30 Athena plan steps records `hops` for every step and non-null `tokensIn`/`tokensOut` for ≥80% of steps, **and** either median Athena `hops` ≥2 or ≥25% of Athena steps take an extra dispatch solely because Athena could not write or shell-validate the plan artifact; below that sample/reporting floor the decision stays keep.
- **Themis escalation hop** — `src/agents/themis.md:3` describes Themis as escalating blockers to Zeus, while the body narrows escalation to reflex-budget exhaustion or IntentGate mismatch (`src/agents/themis.md:209`, `:217`). **Decision (2.8 Wave 1): keep, pending measured evidence** — no measured hops/tokens dataset was found in-repo (see the Athena entry), so neither the frontmatter wording nor the narrowed body escalation rule changes on a guess. Reopen only when a tracked export of ≥30 Themis reviews with verdicts and per-step `hops` plus non-null `tokensIn`/`tokensOut` for ≥80% of reviews shows either premature Zeus escalations (before the 2-retry reflex budget is exhausted and without an IntentGate mismatch) in ≥10% of reviews, or missed escalations (budget exhausted / IntentGate failed but no Zeus escalation on a step that then stalls) in ≥10% of reviews; below that sample/reporting floor, or with tokens unreported, the decision stays keep.
- **Three-memory consolidation** — first registration of this candidate. The surfaces involved are the native plugin memory tools (`memory_*` in `src/pantheon/native-memory-tools.ts:145-434`, backed by `.pantheon/memory/memory.db`), the Persistence MCP (`pantheon-persistence`: `context_*`/`goal_*`, `docs/MEMORY.md:143-146`), and the legacy Python MCP memory (`pantheon-memory` via `scripts/memory_mcp.py` delegating to `src/mcp/memory_mcp.py`, `docs/MCP.md:84-85`). Evaluate consolidation on measured evidence.
- **Host floor raise** — `MIN_SUPPORTED_HOST_VERSION = '2.0.0'` at `src/pantheon/install-guard.mjs:51`. **Decision (2.8 Wave 1): keep `2.0.0`, pending measured evidence** — no measured host-version distribution was found in-repo (see the Athena entry), so the install guard does not change on a guess. Reopen only when a tracked install-guard export covers ≥100 distinct host installs, reports `hostVersion` for ≥95% of them (unknown ≤5%), and shows hosts below a specifically proposed new floor at <1% of reported installs; the new floor value must be named in that proposal and verified against the V2-only surfaces the guard protects. Until that metric is met, the floor stays `2.0.0`.
- **BackgroundJobBoard scheduler** — closed by design: the board is a tracked record of running work, not a scheduler (`src/pantheon/unsupported.mjs:106-115`). Listed here so it is not reopened without new evidence.
- **`pantheon-legacy`** — separate repository and version line, out of scope for this package.

### Deferred defects (confirmed present)

- **TUI ledger merge dead code** — *(resolved in v2.8.2: `src/plugins/tui/src/gui.tsx` was removed when replacing the legacy experimental GUI with the Psychoscript Desktop GUI).*
- **optimize.mjs shell interpolation** — `scripts/optimize.mjs:57` runs `execSync` with an interpolated path (`git ls-files "${slugDir}"`). Harden to `execFileSync` with an argv array.
- **routing-skills EOF newline** — a `routing.yml` without a trailing newline gains one: `toLines` preserves an empty eol (`scripts/routing-skills.mjs:37-43`), `skillsBlockRange` forces `'\n'` (:133), and `renderSkillsLines` emits it (:252-256). No EOF test covers this (`tests/routing-skills-sync.test.mjs:137` pins the trailing-newline shape only).
- **release.yml error-annotation noise** — the dist-tag helper emits `::error::` (`.github/workflows/release.yml:846-853`) even when the caller then tolerates the beta/next move as best-effort, so tolerated attempts still raise error annotations.
- **dist-tag write-loop unexecuted in tests** — `tests/release-dist-tag-retry.test.mjs` executes the helper and the end-state assertion, but the per-tag write loop (`.github/workflows/release.yml:880-895`) is regex-pinned only; its best-effort warning branch has no execution test.
- **workflow-security following-step bound** — `tests/release-workflow-security.test.mjs:156` bounds the reconcile-step exemption by searching for a following step that starts with `- name:` or `- uses:`, which misses steps whose first key is `- id:`; the exemption also covers the whole reconcile step text (`:154-161`) instead of allowlisting only its three warning sites (`.github/workflows/release.yml:890`, `:916`, `:919`).

### Validation and operations debts

- **Acceptance host leg** — the full host leg (`PANTHEON_ACCEPTANCE_HOST=1`, `dev/tests/2.7.0/run-acceptance.mjs:282`) has not been run end-to-end in a host environment; CI runs the in-process mode only.
- **Interactive TUI launch** — interactive TUI launch has not been exercised in the sandbox; it is a TTY-only leg.
- **beta/next dist-tag move** — operational, not code: a maintainer must enable dist-tag moves for trusted publishing on the npm package (the package's "Allow npm dist-tag" setting), then re-run or move the tags. The workflow is already best-effort for beta/next on the stable channel, and npm `beta`/`next` remain at 2.4.0 until that move happens.

### Deferred to 2.9 — TUI/Desktop GUI catch-up follow-ups

Deferred to the 2.9.x line; out of scope for the 2.8.1 patch (no dates or commitments attach):

- **Interactive actions in Desktop GUI** — *(shipped via `capabilities = ["network", "server-rpc"]`, never `server-write`, with 10 Settings tabs including two-step explicit confirmation for `Updates & Legacy Cleanup`, multi-workspace RPC + `:4747` `?directory=` loopback fallback, and 6-tab Cockpit with List | Tree | Cards | Timeline & Execution Waves).*
- **Full schedule/workflow creation/edit forms** — deferred; 2.8.1 ships read/status surfaces.
- **Interactive/visual memory graph** — deferred; 2.8.1 ships read-only browser/traversal data.
- **Workflow execution controls** — deferred; 2.8.1 ships status only.
- **Interactive OTel waterfall exploration** — deferred; 2.8.1 ships trace text/waterfall records.
- **Any new HTTP endpoints beyond existing cockpit-http GET/HEAD loopback** — deferred; 2.8.1 stays within the existing loopback surface.
- **Broader UI telemetry beyond the existing local bounded counter** — deferred beyond that counter; any broader telemetry is opt-in only.
- **Approval approve/reject actions outside TUI session seam** — deferred if not shipped via the existing seam in 2.8.1; no new seam in patch scope.

Planning source (local roadmap note, not a tracked promise): `.pantheon/deepwork/tui-gui-catchup-2.8.1/` records the 2.8.1 TUI/Desktop GUI catch-up scoping behind this deferral list.

---

## 2.2.0 Deliveries (Native Quality, Pillars 1–5 & Cockpit)

1. **Clean `./server` vs `./tui` Bundle Separation & Zero-Init Provisioning**
   - Decoupled `./server` (`src/plugin/index.js`) from `./tui` (`src/plugins/tui/dist/tui.js`) so the server plugin loads in pure Node without pulling `@opentui/solid` into the host runtime.
   - Auto-provisioned all core/specialist agents (`ctx.agent.transform`) and canonical `/pantheon-*` slash commands (`ctx.command.transform`) with `AGENTS.global.md` reference registration (`ctx.reference.transform`) and KV-cache-preserving session instructions (`ctx.session.instructions.entry.put`).
2. **In-Process Native TypeScript Tools & SQLite FTS5 Persistence**
   - Registered the native plugin tools in-process (`memory_*`, `context_*`, `goal_*`, `code_*`, `ast_search`, `ast_rewrite`, `hashline_edit`, `shell`, `todowrite`/`todoread`, `pantheon_cost`, `pantheon_model`, `pantheon_skill_search`, `pantheon_deepwork`, `pantheon_step_ledger`, `pantheon_agent_forge`, `pantheon_local_decision`, `pantheon_review_verdict`, and `pantheon_worktree`) backed by `node:sqlite` WAL + FTS5 BM25 ranking and worktree-shared `.pantheon/` state.
3. **Pillar 1 — Post-Edit LSP Diagnostics Bridge & Structural AST Tools (`ast_search`, `ast_rewrite`)**
   - Hooked `execute.after` diagnostics into TypeScript (`tsc --noEmit`), Pyright (`--outputjson`), and optional stdio LSP framing (`PANTHEON_LSP_SERVER`) emitting `'lsp:diagnostics'`.
   - Exposed comment-aware, dependency-free `ast_search` and `ast_rewrite` tools with workspace path confinement and pre-write edit guardrail checks.
4. **Pillar 2 — Atomic Git Checkpointing & Sub-Session Step Runner (`ctx.session.create`)**
   - Wired isolated temp `GIT_INDEX_FILE` snapshots (`captureGitCheckpoint` / `restoreGitCheckpoint`), SHA-256 execution receipts (`pantheon_step_ledger`), and automatic rollback on `themis:reflex:escalated`.
   - Added `runAtomicStepSubSession` using `ctx.session.create` / `prompt` / `wait` / `remove` for single-step isolated execution.
5. **Pillar 3 — Native Worktree Orchestration (`ctx.worktree.transform`) & Typed Review Verdict (`pantheon_review_verdict`)**
   - Registered `ctx.worktree.transform` (`create`, `remove`, `list`) enforcing sibling `.pantheon-worktrees/<repo>/<task>` isolation.
   - Exposed `pantheon_review_verdict` emitting `'review:verdict'` and triggering bounded `ctx.session.synthetic` remediation turns (max 2) when `@themis` emits `BLOCK`.
6. **Pillar 4 — Mandatory Fault-Localization & Reproduction Gate**
   - Enforces a failing `record_reproduction` (`exitCode !== 0`) on `taskType: 'bugfix'` steps before unlocking production file edits (`edit`/`hashline_edit`/`ast_rewrite`) for `@brontes` or `@talos`, while allowing `RED` test creation first.
7. **Pillar 5 — Interactive `/pantheon-forge` Wizard & Stack Auto-Detection**
   - Added `/pantheon-forge` command, `detect_stack` action in `pantheon_agent_forge`, and `--project` stack hints in `bin/pantheon-init.mjs` (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`).
8. **TUI Mission Control Cockpit, `/pantheon-artifacts`, & Telemetry**
   - Built the native `@opentui/solid` `/pantheon-cockpit` dialog with `Overview`, `Swarm` (concurrency Gantt + semantic stream), and `Flightdeck` (Gate Matrix + event log) tabs accessible via `1–3` / `Tab`, plus `/pantheon-artifacts` with Unicode Mermaid rendering and Sidebar/Home links.

---

## Architecture Implementation Summary (v2.2.0)

| Architectural Pillar | Core Mechanism | Status in Pantheon `2.2.0` |
|---|---|---|
| **Structural Editing & Diagnostics** | `hashline_edit`, `execute.after` diagnostics + LSP bridge, `ast_search` / `ast_rewrite` | **Delivered (`v2.2.0`)** — `lsp-diagnostics.ts`, `ast-tools.ts`, `execute-after.ts`. |
| **Step-Ledger & Sub-Session Isolation** | SHA-256 receipts, isolated `ctx.session.create` runner, temp-index git checkpoints & auto-rollback | **Delivered (`v2.2.0`)** — `step-ledger.ts`, `step-runner.ts`, `git-checkpoint.ts`, `themis-reflex.ts`. |
| **Spec-First Review & Worktree Isolation** | `>>` Prompt Refinery, sibling `.pantheon-worktrees/` orchestration, `pantheon_review_verdict` + `ctx.session.synthetic` | **Delivered (`v2.2.0`)** — `worktree-orchestrator.ts`, `review-verdict.ts`, `plugin.ts`. |
| **Graph Localization & Reproduction Gates** | `code_index`/`code_query`/`code_neighbors` auto-pruning, failing `RED` test gate for bugfixes | **Delivered (`v2.2.0`)** — `codemap-tools.ts`, `reproduction-gate.ts`. |
| **Polyglot Core & Domain Extensibility** | Polyglot `@brontes`/`@demeter`/`@aphrodite`, `pantheon_agent_forge`, `/pantheon-forge`, deterministic stack detector | **Delivered (`v2.2.0`)** — `stack-detector.ts`, `agent-forge-tool.ts`, `commands/pantheon-forge.md`. |

---

## 2.1.x Maintenance & Active Deliveries

Active development on the `2.1.x` line focuses on operational smoothness and developer ergonomics:

### 2.1.6 Deliveries & Resilience
1. **Deepwork Resilient Normalization & Self-Healing**
   - Tolerant normalization for legacy Deepwork structures (array phases, single-object plans, missing timestamps, and malformed task records).
   - Decision slug normalization matching decisions irrespective of namespace prefixing.
   - Automatic fallback plan generation on unrecoverable syntax corruption, preventing unhandled agent loop failures.
2. **Tool Execution Workspace Root Binding**
   - Structural directory binding in `pantheon_execute` and `pantheon_command_runner` ensuring shell commands and scripts run from the active project workspace root (`toolContext.directory`), eliminating silent script failures when invoked from subdirectories.
3. **Strict JSON Schema Flattening**
   - Replaced complex nested `$ref` definitions with flat scalar schemas across all decision and plan tools, guaranteeing compatibility with strict OpenAI/Anthropic/Gemini function calling engines.
4. **Sequential Skill Installation Chaining**
   - Updated Zeus handoff protocol to chain multi-skill installation atomically with `&&` (`npx skills add <s1> -a opencode -y && npx skills add <s2> -a opencode -y`), preventing silent argument dropping by package managers.
5. **Fail-Fast Anti-Mocking Doctrine**
   - Strict architectural ban on dummy mock servers occupying real service ports; agents must fail fast with actionable root causes rather than mock upstream dependencies.
6. **Decoupled Background Server Processes**
   - Standardized persistent server lifecycles using `setsid nohup <cmd> > <log> 2>&1 &` (or `disown`), preventing process termination upon shell turn exits.
7. **Automated Project Git Initialization**
   - Automated `git init -q` in the project-scaffolding path when initializing projects without an existing `.git` directory.
8. **Native Vision Fallback Guidance**
   - Updated `pantheon-vision` MCP gateway error handling to include HTTP status codes and provide immediate guidance to OpenCode's native `vision_describe` tool.

### 2.1.5 Deliveries & Tool Hardening (Issue #444)
1. **Risk-Based Validation Protocol (Issue #444)**
   - Multi-tier validation protocol distinguishing narrow test slices (<10s), package-level integration suites, and mandatory repository CI gates.
   - Suite escalation strictly gated on explicit risk triggers (cross-module boundaries, breaking contract changes, auth/security boundary changes, or database migrations).
   - Observable task receipts in `subtask_summary` explicitly reporting `validation_scope` and deferred `pending_validation` (CI pipeline gates).
   - Anti-fatigue mandate: ban on removing tests solely to accelerate execution; failure/fix loops rerun only failed tests without repeating passing checks.
2. **Tool Execution Resilience & CLI Alignment**
   - Added `execute` fallback tool alias in V2 to execute workspace commands and scripts directly via `/bin/bash`, preventing `SyntaxError: Assigning to rvalue. Code must be plain JavaScript written as a program body` when models call `execute` with CLI commands or scripts.
   - Enforced CLI execution mandate in agent instructions: CLI utilities (`opencode-quota`, `git`, `npm`, `node`, `pytest`, `cargo`, `bash`) must run via `shell`/`bash`, not JavaScript eval.
   - Added anti-panic rule forbidding speculative recursive `glob`/`grep` in `~/.config` on execution errors.
   - Whitelisted `opencode-quota` in auto-permissions `SAFE_DEV_BINARIES` and installer bash permissions.
3. **Unified Skill Discovery & Local/External Coexistence**
   - Upgraded `pantheon_skill_search` with dynamic filesystem scanning (`scanInstalledSkills`), discovering project skills in `.opencode/skills/` and `.agents/skills/`, global skills, and internal Pantheon built-in skills.
   - Skill search results report `path`, `scope` (`internal | project | global`), and mark already-downloaded skills as `installed: true` with zero-network instant discovery.
   - Zeus coordination briefs include explicit skill paths (`Skill: <name> (Path: .opencode/skills/<name>/SKILL.md)`) and mandate specialist reading of `SKILL.md` prior to code generation.

### 2.1.4 Deliveries & Hardening
1. **Global Install Hygiene & PATH Shadowing Detection (Issue #424)**
   - Doctor check (H2b) detects PATH shadowing, version drift, and dangling binary symlinks across multiple global npm prefixes (`~/.npm-global`, `~/.nvm`, etc.).
   - Version skew validation in `resolveStablePantheonRoot` prevents `_npx` from silently registering a stale global package.
   - `sanitizeNpmEnv` cleanses `npm_config_allow_scripts` and `npm_config_approve_scripts` from nested lifecycle calls, preventing `EALLOWSCRIPTS` failures during TUI sync.
2. **Strict Test Slice Filter Ordering (Issue #442)**
   - Reordered `--test-name-pattern` flag ahead of the test file path in `scripts/test-slice.mjs` invocations so Node's native test runner enforces regex filters during failure/fix loops.
3. **Repository Internal & Traversal Exclusion in Permissions and Guards (Issue #441)**
   - Enforced deterministic path checks in `auto-permissions.ts` and `zeusReadGuard` denying `.git/**`, `node_modules/**`, and path traversal, backing prompt rules with structural security boundaries.
4. **Universal Session Todo Tool Availability (Issue #439)**
   - Granted `todowrite` and `todoread` across all 14 specialist agent manifests in `src/agents/roster.json` and registered tool capabilities, enabling seamless session task tracking.
5. **Session Auto-Discovery for Zen Vision (Issue #440)**
   - Automated OpenCode session ID discovery from environment (`OPENCODE_SESSION_ID`) and SQLite `opencode.db` (`session_v2`) for `vision_describe`, resolving orchestration vision calls cleanly.

### 2.1.3 Deliveries
1. **Observable & Enforceable Test Slicing (Anti-Fatigue Guard — Issue #437)**
   - Hard negative constraint in `AGENTS.md` and agent prompts forbidding unconstrained repository test suites (`npm test`, full `pytest`) during incremental implementation loops.
   - Intelligent auto-permissions gate intercepting unconstrained full-suite commands (`npm test`, bare `pytest`) in dev loops to prevent silent token burn and multi-minute stalls.
   - Repository-first selector discovery and diff-aware slice engine via `scripts/test-slice.mjs` (`npm run test:slice`).
   - Failure/fix loop mandate: specialists rerun only failed tests without repeating unchanged passing checks.
   - Observable task receipt contract in agent summaries reporting command, target count, duration (<10s), and selection rationale.
   - Bounded static/lint fallback for mapping gaps instead of escalating to global suites.
2. **Workspace Auto-Permissions (Scope Governance)**
   - Eliminate permission prompt fatigue during autonomous specialist runs.
   - Intelligent auto-approval of safe development commands (`node`, `python3`, `pytest`, `npm`, local test runners) within the workspace boundary while maintaining fail-closed blocks on destructive commands, privilege escalation (`sudo`), and read-only role violations.
3. **Live TUI Todo Activation & Complete Todo Suite (`todowrite` + `todoread`)**
   - Direct integration between `@zeus`/`@athena` coordination and the OpenCode V2 session todo tools.
   - Restored `todoread` to inspect active session tasks programmatically alongside `todowrite` (matching `opencode-todolist`).
   - Active plans and multi-step checklists automatically mirror to the Pantheon TUI sidebar Todo panel in real-time.
4. **Declarative Agent Roster Generator & Forge**
   - Centralized typed schema and manifest (`src/agents/roster.json`) driving all 14 specialist prompts (`src/agents/*.md`).
   - Mechanical compiler (`scripts/build-roster.mjs`) with `--check` CI gate, eliminating copy-paste drift and ensuring frontmatter conformance.
5. **Runtime Resilience & Guard Refinements**
   - Added `shell` tool execution alias in V2 to eliminate `No tool named "shell" is currently available`.
   - Refined `zeusReadGuard` to allow project-level metadata and configuration globbing (`*`, `**/package.json`) while strictly defending source code trees.

---

## Transitioned to Delivered (`2.2.0`)

100% of the workstreams chartered under `Road to 2.2.0` and the `2.3.0` evolution backlog are now shipped in **`v2.2.0`**:

1. **Delivered — High-Density TUI Mission Control Cockpit (`/pantheon-cockpit` · `Overview`, `Swarm`, `Flightdeck`) + Flightdeck Visual Replay Export**
   - Implemented natively using OpenCode's `@opentui/solid` UI engine (`1–3` / `Tab`, clickable Home `◈ Cockpit` link) with one-click / `x` **Flightdeck Replay Trace Export** writing Mermaid `sequenceDiagram` + Gantt reports into `.pantheon/reports/` for viewing in `/pantheon-artifacts`.
   - Specification reference: [TUI Mission Control Cockpit Design](../design/tui-mission-control-cockpit.md).
2. **Delivered — Step-Ledger Execution Mode (`pantheon_step_ledger` + `runAtomicStepSubSession` + Git Checkpoints)**
   - Enforces SHA-256 verification receipts, isolated `ctx.session.create` sub-sessions per atomic step, and temp-index git snapshots with automatic rollback on `themis:reflex:escalated`.
3. **Delivered — Multi-Provider Model Overrides, Jev Decision Router & Multi-IDE TCP LSP Proxy Pooling**
   - `pantheon_local_decision` + `pantheon_model` + `PantheonBus` structured telemetry (`'lsp:diagnostics'`, `'review:verdict'`, `'step:rollback'`, `'reproduction:gate'`, `'themis:reflex:escalated'`).
   - Post-edit diagnostics support `tsc --noEmit`, `pyright`, stdio LSP (`PANTHEON_LSP_SERVER`), and pooled TCP multi-IDE LSP sockets (`PANTHEON_LSP_TCP_ENDPOINTS`).
4. **Delivered — Persistent Multi-Repo Knowledge Federation & Polyglot Custom Specialist Forge**
   - Read-only cross-repository FTS5 memory lookup (`PANTHEON_FEDERATED_REPOS` / `~/.pantheon/federation.json`) with provenance in `memory_search` and `memory_stats`.
   - Stack auto-detection (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`) and least-privilege specialist scaffolding via `/pantheon-forge` and `pantheon_agent_forge`.
5. **Delivered — Deep Scope Governance & Reproduction Gates**
   - Symlink-confined workspace path guards, role-based execution restrictions, pre-edit failing test gates (`record_reproduction`) for bugfixes, and `ctx.worktree.transform` sibling isolation.

---

## Anti-Slop Audit Doctrine

Every candidate theme for 2.x is evaluated against a strict standard: **a proposal contributes when and only when it changes behavior through a deterministic gate that fires**.

Prose that merely asks an LLM nicely to adhere to conventions is the weakest tier of enforcement and is rejected as "slop". Enforceable engineering requires:
- Structural assertions in CI.
- Automated static checks, linters, or cryptographic receipts.
- Fail-closed execution boundaries.

---

## What 2.1.x Delivered (Consolidated Record)

- **Canonical Deepwork Plan Architecture**: Structured JSON ground truth (`plan.json`) and append-only event log (`journal.ndjson`) with Mermaid DAG rendering.
- **Interactive Question Gate**: Native OpenCode `question` tool strictly enforced for open architectural trade-offs, requiring marked `(Recomendado)` defaults instead of unstructured chat questions.
- **Search & Worktree Freedom**: Removed all search and read barriers on `.pantheon/` and active worktrees across `@apollo`, `@themis`, `@athena`, and `@zeus`.
- **Declarative Agent Roster Generator**: Single typed manifest (`src/agents/roster.json`) mechanically compiling all 14 specialist prompts with `--check` CI gates.
- **Complete Session Todo Suite (`todowrite` + `todoread`)**: Full programmatic session task management, mirroring active deepwork plans directly into the TUI sidebar Todo block.
- **Strict Test Slicing Mandate**: Eliminated dev-loop agent stalls and context blowups by strictly prohibiting unconstrained test suites (`npm test`) during implementation and enforcing sub-10s targeted slices.
- **Workspace Auto-Permissions**: Seamless auto-approval for routine dev commands within the workspace, ending prompt fatigue.
- **Bilingual Documentation Portal**: Comprehensive English and Portuguese documentation with interactive SVG Mermaid diagrams and production recipes.

---

## What 2.0.x Delivered (Historical Foundation)

- **One installation, one contract**: The OpenCode V1 contract was removed; the plural `plugins` format on OpenCode 2.x is canonical.
- **High-speed reactive orchestration**: In-memory typed event bus (`PantheonBus`) with zero-latency background job tracking.
- **Themis local reflex loop**: Bounded autonomous self-healing for fast-path implementers without coordinator round-trips.
- **Cryptographic execution receipts**: SHA-256 fingerprinting of modified files and verification slices for delegated subagent tasks.
- **Deterministic KV-cache prompt layering**: Prompt prefix stabilization maximizing provider KV-cache retention.
- **Five isolated Python MCP servers**: Pinned runtime environments with per-agent tool allowlists.
- **Typed Decision Router (Jev)**: Structural risk ladder with `ask`/`rank`/`verify` semantics.
