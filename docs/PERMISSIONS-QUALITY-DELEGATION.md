# Permissions, Quality Gates and Delegation — A Cross-Cutting Map

Three subsystems in this repository are each specified in more than one place, and
in each case the places are not wired to one another. A reader who takes any single
one of them as the specification will be wrong about the other two.

This document is the map. It does not restate what any single file already says —
where another document is authoritative, this one links to it. What it adds is the
cross-cutting view: which layer is load-bearing, which is decorative, where two
layers disagree, and what a reader can and cannot rely on.

Three terms are used throughout, with fixed meanings:

| Term | Meaning |
|---|---|
| **Load-bearing** | Some code path in this repository reads the value and changes behaviour because of it. |
| **Decorative** | Nothing in this repository reads the value. It documents an intent; changing it changes no behaviour. A decorative layer is not a bug by itself, but a change to it is not a change to the system. |
| **UNVERIFIED** | A claim this repository cannot settle on its own. Named explicitly, with the evidence that would settle it. See [§5](#5-open-questions-and-known-issues). |

**Scope.** Behaviour of the OpenCode host itself is out of scope for verification:
this repository does not vendor the host's source, and its own ambient type
declaration records that the agent-config surface is not typed here
([`src/opencode.d.ts:4`](https://github.com/ils15/pantheon-opencode/blob/main/src/opencode.d.ts#L4)). Where the answer lives in the host, this document says so
rather than guessing.

---

## Table of contents

1. [Quality gates](#1-quality-gates)
   - [When a review is required](#when-a-review-is-required)
2. [Agent permissions: three layers at once](#2-agent-permissions-three-layers-at-once)
   - [Which permission layer is load-bearing](#which-permission-layer-is-load-bearing)
3. [Delegation](#3-delegation)
   - [Delegation by host generation](#delegation-by-host-generation)
4. [Disagreements between layers](#4-disagreements-between-layers)
5. [Unverified, and the evidence that would settle it](#5-open-questions-and-known-issues)

---

## 1. Quality gates

### 1.1 What the reviewer role is

The reviewer is the agent whose canonical definition is [`src/agents/themis.md`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/themis.md). Its
own file is the authoritative statement of the contract — read it there:
[IntentGate, the post-delegation check, the three review layers, the quality-gate
checklist and the four verdicts](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/themis.md) are all defined in that file
and are not repeated here.

The shared role summary is carried in [AGENTS.global.md](https://github.com/ils15/pantheon-opencode/blob/main/AGENTS.global.md)
(generated — see [§2.7](#27-the-agent-table-in-agentsglobalmd)). The project
`AGENTS.md` contains repository setup only.

### 1.2 What the reviewer enforces, and what it does not

The quality gate spans three distinct layers that must not be conflated:

1. **Textual / prompt-level guidance** ([`src/agents/themis.md`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/themis.md), [`src/agents/zeus.md`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/zeus.md), compiled from `src/agents/roster.json`). Defines review layers, risk-first routing (sensitive 1-file change vs local reversible fix vs cross-module contract change), test-slicing vs final-gate ownership, required evidence, and the canonical verdict vocabulary.
2. **Automatic validation & runtime code** (load-bearing code paths that actually read or enforce verdict values):
   - [`src/pantheon/review-verdict.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/review-verdict.ts) (`pantheon_review_verdict`): validates `verdict` against `APPROVE | APPROVE_WITH_NOTES | BLOCK` and requires a non-empty `summary`; emits `'review:verdict'` on `getSharedBus()`; attaches `BLOCK` verdicts to `strategy-store.ts`; and in autonomous mode can dispatch up to `MAX_AUTO_REMEDIATIONS = 2` synthetic remediation turns on `BLOCK`.
   - [`src/pantheon/verdict-contract.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/verdict-contract.ts): pure canonical verdict normalizer and fail-closed reconciler (`normalizeReviewVerdict`, `reconcileReviewVerdict`). Maps legacy aliases (`PASS`, `PASS_WITH_NOTES`, `BLOCK_INTENT`), preserves `BLOCK_INTENT` as blocking with `blockReason: 'intent_mismatch'`, and rejects missing, conflicting, stale-revision, or evidence-free approvals.
   - [`src/pantheon/ephemeral-worker.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/ephemeral-worker.ts): parses verifier outputs for `BLOCK` / `BLOCK_INTENT` / `[blocker]` vs `APPROVE` / `PASS` / `PASS_WITH_NOTES` / `[done]` during `verify_ephemeral`.
   - [`src/pantheon/strategy-store.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/strategy-store.ts): enforces `APPROVE | APPROVE_WITH_NOTES | BLOCK` on `themisVerdict` and forces `success = false` when a strategy run receives `BLOCK`.
   - [`src/pantheon/review-lenses.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/review-lenses.ts): aggregates deterministic static lens findings into `APPROVE | APPROVE_WITH_NOTES | BLOCK`.
   - `scripts/docs-check-cookbook.mjs`: rejects obsolete `PASS_WITH_NOTES` markers in cookbooks during documentation checks.
3. **Remaining limitations** (what is *not* guaranteed for every delivery):
   - **No universal reviewer-invocation gate:** no global pre-merge or pre-delivery hook in this repository forces `@themis` to be invoked on every sensitive change. If a workflow skips calling `@themis`, nothing blocks the delivery automatically.
   - **Tool-level vs delivery-level verification:** `pantheon_review_verdict` validates its own enum and summary; it does **not** automatically verify git diff hashes or test receipts unless a caller/coordinator invokes `reconcileReviewVerdict` (or equivalent revision/evidence checks).
   - **Advisory scanners/hooks:** `scripts/themis_heuristic_scan.py` (invoked only via `pantheon-audit` by hand) and `scripts/hooks/validate-post-conditions.sh` (counts `REVIEW-*` filenames and always `exit 0`) cannot block a change.

> **Historical note:** Earlier revisions of this guide stated that no code in this repository read a review verdict. That is no longer true: `pantheon_review_verdict`, `strategy-store.ts`, `ephemeral-worker.ts`, `review-lenses.ts`, and `verdict-contract.ts` all process verdicts. What remains prompt-level is *invoking* the reviewer consistently on every risk-qualifying change.

**Enforced in code (a different mechanism, not the reviewer).** These are real,
failing-closed gates, but they are not the reviewer:

| Gate | Mechanism | Where |
|---|---|---|
| Read-only sessions may not mutate | `tool.execute.before` throws | [`src/pantheon/delegation-enforce.ts:181`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-enforce.ts#L181) (blocked-tool set, including `task`/`subagent`), [`src/plugin.ts:101`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts#L101) |
| A child session may not delegate again | same guard, child-session branch; V2 permission hook checks `parentID` | [`src/pantheon/delegation-enforce.ts:353`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-enforce.ts#L353) |
| Caller/target delegation matrix | same guard, `isDelegationAllowed` (V1; V2 uses the permission hook — see [§3.5](#35-per-host-generation-what-you-can-rely-on)) | [`src/pantheon/delegation-enforce.ts:138`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-enforce.ts#L138) |
| The orchestrator's source-read policy denies checked source targets | `zeusReadGuard` throws for denied targets | [`src/pantheon/delegation-enforce.ts:313`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-enforce.ts#L313), wired on V1 from the `chat.params` agent map ([`src/plugin.ts:502`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts#L502)) and on V2 from the `execute.before` event agent ([`src/plugin.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts)) |
| Code-mode scripts must be approved | SHA-256 manifest, opt-in | [`src/mcp/code_mode.py`](https://github.com/ils15/pantheon-opencode/blob/main/src/mcp/code_mode.py) via `approve_code_script` |
| Routing/frontmatter consistency | repo validator script | `scripts/validate-routing.mjs:313` |
| Secrets | pre-commit gitleaks + CI scan | `.pre-commit-config.yaml:7` |

Zeus' `grep` guard requires an explicit, non-empty `path` resolving to an
existing regular file within the project root. Immediately before the host
tool executes, it resolves and checks the target: stable symlink aliases into
`src/`, `tests/`, or `scripts/` are denied, as are unresolved paths,
directories (including the project root), `..`, and paths outside the
project. This blocks source reads through stable symlink aliases and prevents
recursive expansion. It rejects every `include` filter because the host's
relative glob base and basename matching semantics are not established. An
exact allowed docs file with a normal text query (for example,
`path: "docs/PLAN.md"`, `pattern: "secret"`) remains searchable. Other agents'
grep behavior is unchanged.

This check does not pin an inode or make checking and opening the path atomic:
the host opens the target after the pre-execution check. A process able to
mutate the workspace concurrently may replace the path or symlink and race the
check. Treat this as a policy boundary against ordinary or accidental access,
not isolation from a hostile local process with workspace write access; it does
not make symlink source reads impossible under adversarial concurrent mutation.

**One of those is stronger than "repo validator script" suggests — with one hole in it
(dated fact).** The routing validator runs as a named step inside the `validate` job
(`.github/workflows/ci.yml:92-93`), and the workflow triggers on `pull_request` against
`main` and `develop`. **Routing and frontmatter validity is therefore CI-enforced on
every pull request**, and a failing check fails the job. The residue is the trigger
list: the workflow has no `push:` trigger, so a commit pushed straight to `main` is
ungated. Verified 2026-10-04 at `80bac52`.

**Not enforced as a general review contract.** The repository has focused 80% gates
for Python MCP code and the V2 TypeScript plugin, but they do not guarantee that the
reviewer runs on every risk-qualifying change. While `pantheon_review_verdict` and
`verdict-contract.ts` handle structured verdict validation, `BLOCK` remediation, and
fail-closed reconciliation, invoking IntentGate, post-delegation review, and deprecation
audits remains a prompt-level contract. The broad Node coverage command is report-only;
the focused gates are separate CI jobs.

**Orchestrator control boundary.** When `pantheon_review_verdict` records `BLOCK` in
autonomous mode, it emits `'review:verdict'` and can trigger up to 2 synthetic
remediation turns; when externally coordinated, the caller/orchestrator decides how to
dispatch remediation (see Issue #582).

### 1.3 Canonical verdicts, legacy mapping, and fail-closed rules

The canonical structured verdict vocabulary is **`APPROVE`**, **`APPROVE_WITH_NOTES`**,
and **`BLOCK`**, defined in [`src/pantheon/review-verdict.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/review-verdict.ts)
and mapped explicitly in [`src/pantheon/verdict-contract.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/verdict-contract.ts):

| Canonical Verdict | Legacy / Textual Alias | Blocking? | Meaning in this project |
|---|---|---|---|
| `APPROVE` | `PASS` | No | No critical issues; required evidence verified for the current revision. |
| `APPROVE_WITH_NOTES` | `PASS_WITH_NOTES` | **No** | Approved with non-blocking suggested improvements; required evidence verified. |
| `BLOCK` | `BLOCK` | **Yes** | Work stops (`blockReason: "review_finding"`). Names a layer (1/2/3) and reason. |
| `BLOCK` | `BLOCK_INTENT` | **Yes** | IntentGate failed (`blockReason: "intent_mismatch"`): code does not solve the requirement. Preserved as blocking. |

Fail-closed rules implemented in `reconcileReviewVerdict`:

- **Missing or unrecognized verdict:** cannot approve (`canApprove: false`, `blockReason: "missing_verdict"`).
- **Conflicting tool vs text verdicts:** cannot approve (`canApprove: false`, `blockReason: "conflicting_verdict"`, or `"intent_mismatch"` if either side reports `BLOCK_INTENT`).
- **Stale approval:** an approval from a previous revision (`expectedRevision !== reviewedRevision`) cannot validate changed content (`blockReason: "stale_approval"`).
- **Missing evidence:** an approving verdict with `hasEvidence: false` cannot approve (`blockReason: "missing_evidence"`).

Two non-obvious consequences of this vocabulary:

- **`APPROVE_WITH_NOTES` (legacy: `PASS_WITH_NOTES`) is not a soft `BLOCK`.** It is a
  non-blocking pass once revision and evidence checks succeed.
- **The reviewer role itself has a separate, harder block, which is enforced.** The
  reviewer is denied `edit` at the permission layer
  ([`src/agents/themis.md`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/themis.md)), so a reviewer physically cannot fix what it finds.
  The `ABSOLUTE CONSTRAINT` at the top of that file ("REVIEWER ONLY") is therefore
  backed by a real permission, not only by instruction — this is the one place in
  the quality-gate system where the prompt contract and an enforcement mechanism
  agree.

A third, different vocabulary exists for the orchestrator's session-level
continuation and is unrelated to review verdicts: the injected "pending todos
remain" prompt ([`src/pantheon/todo-enforcer.ts:65`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/todo-enforcer.ts#L65)). Do not read it as a review
outcome.

## When a review is required

The reviewer role defines *what* a review checks; this section defines *when* a
review applies and how an escape hatch is recorded.

### 1.4 Full task versus subtask: a qualitative risk decision

The current decision is in the orchestrator's instructions
([`src/instructions/zeus-timeout-retry.instructions.md:76`](https://github.com/ils15/pantheon-opencode/blob/main/src/instructions/zeus-timeout-retry.instructions.md#L76)). It has no file-count or
line-count threshold. Choose the lightest route that safely meets the request by
considering uncertainty, specialist domain, dependencies, risk, and verification:

| Situation | Route |
|---|---|
| Self-contained work that needs no specialist | Do it inline; do not delegate merely to move it elsewhere |
| One bounded task needing a specific domain | One correct specialist, with relevant context and focused verification |
| Independent fronts that can proceed separately | Zeus may make separate root dispatches; dependent work stays ordered |
| Unclear, broad/material, sensitive, destructive, or high-uncertainty work | Add only the planning, review, artifact, and approval gates the risk requires |

Auth/security, data/schema, destructive or material changes, and uncertainty that
prevents safe execution retain their applicable gates. A bounded multi-file change
is not automatically a full task, and a one-line change is not automatically safe.

**What lightweight subtask mode skips** (from the same instructions): routine
planning/artifact work, separate discovery, council, and review when no such gate is
required. It does not remove required Themis or other risk-based gates. The result
format depends on the role: implementation work uses `## subtask_summary`, while
investigations, Athena plans, and council responses keep their own contracts in
[`src/instructions/agent-return-format.instructions.md`](https://github.com/ils15/pantheon-opencode/blob/main/src/instructions/agent-return-format.instructions.md).

### 1.5 Escape hatches, and what happens when they are used

Every hatch below is verified present. "Consequence" states what actually happens on
use, which is not always what the hatch's name suggests.

| Hatch | Where | Consequence on use |
|---|---|---|
| Classify as a subtask | [`src/instructions/zeus-timeout-retry.instructions.md:92`](https://github.com/ils15/pantheon-opencode/blob/main/src/instructions/zeus-timeout-retry.instructions.md#L92) | Reviewer is never invoked. Nothing downstream fails. The transcript contains no review verdict, and no code checks for one. **This is the widest hatch and the only one with no trace.** |
| `PANTHEON_TODO_ENFORCER=off` | [`src/pantheon/todo-enforcer.ts:79-84`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/todo-enforcer.ts#L79-L84) | Session-level continuation stops. The env var is the only switch; the name and the semantics live in the module, not in YAML. Read once at plugin construction, so it takes effect on the next process start, not mid-session. |
| `PANTHEON_HOOKS_LOG=1` | [`src/pantheon/logger.ts:97`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/logger.ts#L97), [`src/plugins/pantheon-hooks.ts:192`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugins/pantheon-hooks.ts#L192) | Console echo of the file-only log. Does not change enforcement. |
| `PANTHEON_TOASTS=off` | [`src/plugins/pantheon-hooks.ts:76`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugins/pantheon-hooks.ts#L76) | TUI notifications suppressed by category. Every suppressed toast is still written to the structured log and the hook log, so the trail stays auditable at any setting. |
| `OPENCODE_VERSION`, `OPENCODE_BIN` | nothing — retired | **Not a hatch, and not a gate switch.** Both were read by `scripts/install/opencode-version.mjs`, which is deleted; nothing reads either today. The live host gate reads the version the host reports at plugin load and refuses below `2.0.0` ([Compatibility](COMPATIBILITY.md#the-host-gate)). |
| `git commit --no-verify` | `.pre-commit-config.yaml:7` | Skips the secret gate. The config comment names this a security violation; nothing in the repo prevents it. |
| Editing a decorative layer | see [§2.7](#27-the-agent-table-in-agentsglobalmd) | Silently no-ops. This is the failure mode most likely to waste someone's time, because it produces no error. |

OpenCode v2.6.0 local sessions can create and message other sessions directly
without any experimental flag; Pantheon's step runner (`src/pantheon/step-runner.ts`)
uses the native `ctx.session.*` APIs. See [§3.1](#31-two-mechanisms-and-what-each-is-for).

---

## 2. Agent permissions: three layers at once

Agent permissions are expressed in three separate places. They are not derived from
one another, no layer validates against another at runtime, and they can disagree.
A fourth layer existed until the installer was retired — a generated config block
that copied frontmatter into the user's `opencode.json` — and it is gone: nothing
in the package writes permission config any more. [§2.5](#25-retired-the-installers-config-generation) records what
that layer provided and where the capability now has no replacement.

### 2.1 The three layers at a glance

| # | Layer | Location | What it actually controls | Load-bearing? |
|---|---|---|---|---|
| 1 | Per-agent frontmatter | [`src/agents/*.md`](https://github.com/ils15/pantheon-opencode/tree/main/src/agents) | `mode`, `temperature`, `reasoning_effort` and the body reach the host through the roster the plugin registers. The `permission:` block does **not** reach it. | **Partly** — see [§2.6](#26-which-layer-is-load-bearing) |
| 2 | Routing matrix + permission keys | [`src/routing.yml`](https://github.com/ils15/pantheon-opencode/blob/main/src/routing.yml) | `presets:` and `presets.<n>.agents.<a>.model` are read at runtime. The advisory local decision router also reads `agents.<a>.skills` and `permission.task`. **Every other permission and delegation key in it is decorative** — decorative here means *no code in this repository reads it*; it does **not** mean the host ignores it ([§2.6](#26-which-layer-is-load-bearing)). | **No** — see [§2.3](#23-layer-2-routingyml-what-is-read-and-what-is-not) |
| 3 | The plugin's runtime guards | `tool.execute.before`, `permission.evaluate` | Blocked-tool set for read-only sessions, the caller/target delegation matrix, and the orchestrator read guard. This is the only layer in the package that can stop a call. | **Yes** — see [§2.4](#24-layer-3-the-plugins-runtime-guards) |

### 2.2 Layer 1 — per-agent frontmatter

Eight agent files under [`src/agents/`](https://github.com/ils15/pantheon-opencode/tree/main/src/agents) — one per entry in `src/agents/roster.json`. Each declares a `permission:` block.
Selected examples, to show the shapes in use:

| Agent | Shape | Citation |
|---|---|---|
| `zeus` | flat allows plus `task: {"*": allow}` | [`src/agents/zeus.md:11`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/zeus.md#L11) |
| `brontes` | flat allows plus `task: {"*": deny, apollo: allow}` | [`src/agents/brontes.md:15`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/brontes.md#L15) |
| `themis` | flat allows **and** flat denies on mutating tools | [`src/agents/themis.md:12`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/themis.md#L12) |
| `iris` | nested command globs under `bash` | [`src/agents/iris.md:13`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/iris.md#L13) |
| `apollo` | flat denies, no shell | [`src/agents/apollo.md:11`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/apollo.md#L11) |

The per-agent `delegation` intent also appears in `mode:` (`subagent` / `all` / `primary`).
Only `mode` — plus `temperature`, `reasoning_effort` and the body — reaches the host, through the
roster the plugin registers ([`src/plugin.ts:707`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts#L707)). No agent file declares `visible:` or a `tools:` map.

### 2.3 Layer 2 — `routing.yml`: what is read, and what is not

[`src/routing.yml`](https://github.com/ils15/pantheon-opencode/blob/main/src/routing.yml) is a large file that reads like a specification. It is not one.
Measured, per top-level block, by searching [`src/`](https://github.com/ils15/pantheon-opencode/tree/main/src) and `scripts/` for a consumer:

| Block | Runtime consumer |
|---|---|
| `presets:` | **Read.** [`src/pantheon/presets.mjs:187`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/presets.mjs#L187) |
| `presets.<n>.agents.<a>.model` | **Read.** `applyPreset`, [`src/pantheon/presets.mjs:495`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/presets.mjs#L495) (assignment at `:496`) |
| `agents:` (roles, capabilities, skills, model mapping) | Partly — the validator reads it, and the advisory local decision router reads `skills` ([`src/pantheon/local-orchestration.ts:305`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/local-orchestration.ts#L305)); the plugin does not |
| `permission.task:` | **Read at runtime**, by the advisory local decision router ([`src/pantheon/local-orchestration.ts:115`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/local-orchestration.ts#L115), applied at `:280`). The plugin's enforcement matrix is code, not this file |
| `fallback_chains:` | **No code reader.** Prompt text ([`src/instructions/zeus-timeout-retry.instructions.md:31`](https://github.com/ils15/pantheon-opencode/blob/main/src/instructions/zeus-timeout-retry.instructions.md#L31)) plus one shape assertion ([`tests/agent-instruction-routing.test.mjs:146`](https://github.com/ils15/pantheon-opencode/blob/main/tests/agent-instruction-routing.test.mjs#L146)) |
| `auto_continue:` | **Removed** — no consumer; loop defaults live in `GOAL_LOOP_DEFAULTS` (`src/pantheon/goal-store.ts`) |
| `background_job_board:` | **Removed** — no consumer; board values are hard-coded in `src/pantheon/shared-board.ts` |
| `background_delegation:` | Comment references only, plus parity tests on `read_only_agents` and `retry_count` |
| `handoffs:` | Read by the validator, for referential integrity only |
| `delegation:`, `intent_gate:`, `todo_enforcer:`, `hashline:`, `full_auto:` | **Deleted** — no consumer in `src/`, `scripts/` or `tests/`. The validator's only read (`delegation.zeus`, check G5b) duplicated its own G5c check and was removed with the block |

Three of these deserve their own note.

**`permission.task:` is read, and its value contradicts the frontmatter without changing behaviour.**
[`src/routing.yml`](https://github.com/ils15/pantheon-opencode/blob/main/src/routing.yml) declares a single global rule, `"*": allow`. Every agent's
frontmatter instead declares `"*": deny` except the orchestrator's
(`scripts/validate-routing.mjs:341`). The reader is the advisory local decision router:
`parsePolicy` requires a non-empty `permission.task` and fails closed to "policy
unavailable" without it ([`src/pantheon/local-orchestration.ts:115`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/local-orchestration.ts#L115)),
and a canonical-routing test pins `"*": allow` ([`tests/pantheon/local-decision-router.test.ts:333`](https://github.com/ils15/pantheon-opencode/blob/main/tests/pantheon/local-decision-router.test.ts#L333)).
Because `isAgentAllowed` treats `"*": allow` as "no restriction", the YAML narrows
nothing: the enforced matrix is `src/pantheon/delegation-policy.ts` and
`src/pantheon/delegation-enforce.ts`. A second loader,
`loadRoutingPermissionTask`, was uncalled and has been removed; the advisory
router is the only reader of this block.

**`background_job_board:` was decorative; its values live in code.**
The YAML block declared `max_concurrent_per_agent: 3`, a signal directory and
a persistence path, identical to the hard-coded values in the shared-board
factory ([`src/pantheon/shared-board.ts:24`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/shared-board.ts#L24)–`34`).
The block was removed; changing the code is the only way to change the board.

**Only one function reads `presets.<n>.agents.<a>.model`.**
The live reader is `applyPreset` ([`src/pantheon/presets.mjs:411`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/presets.mjs#L411)), which walks
`resolved.agents` at [`src/pantheon/presets.mjs:432`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/presets.mjs#L432) and writes `config.agent[a].model`.
Its duplicate `loadRoutingAgentModels` performed the same read with **no
production caller anywhere** and has been removed. Do not add a second loader
for the same block.

### 2.4 Layer 3 — the plugin's runtime guards

This is the only layer in the package that can stop a call, and it runs inside the
host process, not at install time. Three guards, all in the `tool.execute.before`
path (`src/plugin.ts` wires it; the logic is
[`src/pantheon/delegation-enforce.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-enforce.ts)):

| Guard | What it refuses | Where |
|---|---|---|
| `DEFAULT_BLOCKED_TOOLS` | A mutating tool call in a read-only session. The set is the blocked-tool default for those sessions, including the native `task` (V1) and `subagent` (V2) delegation tools, so a read-only agent cannot spawn children even without the permission hook. | [`delegation-enforce.ts:191`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-enforce.ts#L191), applied at `:521` |
| The caller/target matrix (`isDelegationAllowed`) | A delegation the matrix does not admit: orchestrator → anyone, `athena`/`brontes` → `apollo` only, everything else denied. | [`delegation-enforce.ts:138`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-enforce.ts#L138) |
| `zeusReadGuard` | The orchestrator's `read`/`glob`/`grep` of checked source, tests and scripts. | [`delegation-enforce.ts:313`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-enforce.ts#L313) |

The read guard's rules are stated in [§1.2](#12-what-the-reviewer-enforces-and-what-it-does-not):
a non-empty `path` resolving to an existing regular file inside the project root,
with stable symlink aliases into `src/`, `tests/` or `scripts/` denied, along with
unresolved paths, directories, `..`, out-of-project paths and every `include`
filter. Its limit is unchanged: the host opens the target after the pre-execution
check, so it is a policy boundary against ordinary or accidental access, not
isolation from a process that can mutate the workspace concurrently.

On a host that exposes the permission domain, the same delegation matrix is also
enforced through `permission.evaluate` ([§3.5](#35-per-host-generation-what-you-can-rely-on)).
On a host that does not, the matrix is still enforced by the tool hook above; what
is lost is the earlier hook point, not the rule.

**What this layer is not.** It does not read `src/agents/*.md` or `src/routing.yml`,
and it cannot be widened or narrowed by editing either. An agent file's
`permission:` block is declarative text: it reaches no config file, because nothing
in the package writes one, so a rule that exists only in frontmatter prevents
nothing. When an agent can do something it should not, the place to look is this
table and the code behind it — or a `permission` block you wrote into your own
`opencode.json`, which the host enforces directly.

### 2.5 Retired: the installer's config generation

Nothing in the package generates permission config. The modules that did —
`scripts/install/config-migration.mjs` and `scripts/install/mcp-permissions.mjs` —
still ship, and only tests import them (`tests/install-config-migration.test.mjs`,
`tests/opencode-sandbox.test.mjs`). No command, hook, or plugin path invokes
either, so their output never reaches a config on a machine that installed with
`opencode plugin add`.

**What the retired layer provided, and what has no replacement:**

- a per-agent config seed: seven frontmatter keys copied into `agent.<name>` —
  colour, description, mode, hidden, temperature, the model-invocation flag and
  `permission` — with the managed fields overwriting an existing agent and
  `description` written only for a new one;
- MCP permission rules derived from each agent's `mcp_tools` allowlist
  (`deriveNativeMcpPermissions`): a `<server>_*: deny` baseline per bundled server,
  `<server>_*: allow` for an `all` entry, `<server>_<tool>: allow` for each named
  tool, and no rule for `ask`;
- top-level defaults, seeded only when absent: `default_agent`, a `permission`
  object, `permission.skill`, the `permission.bash` dev allowlist, and per-server
  `permission.mcp.*`;
- a V1→V2 permission translation with a six-entry action map and a passthrough for
  keys no host measurement had covered.

None of it is automated today. The `permission:` block and the `mcp_tools` list in
an agent file are statements of intent; the config the host reads is the one you
write. There is no generated config to inspect for the current answer: read your
own `opencode.json`, and read the guards in
[§2.4](#24-layer-3-the-plugins-runtime-guards).

The conversion table survives as a **vocabulary of host action names** — measured
facts about the host, not about the retired converter:

| V1 key | 2.x action | Kind |
|---|---|---|
| `bash` | `shell` | rename |
| `task` | `subagent` | rename |
| `write` | `edit` | alias — collapses onto `edit` |
| `edit` | `edit` | identity |
| `skill` | `skill` | identity |
| `websearch` | `websearch` | identity |

`bash` and `task` are renames; `write` is an alias of `edit`. Every measured host
evaluates a `write` tool call under the action name `edit`, so a rule written as
`write` would never be the rule that decides the call — both V1 keys collapse onto
`edit`. The remaining three entries are identity mappings.

Keys outside the table keep their own spelling. `read` coincides with the host
action; for `webfetch`, `grep`, `glob` and `question` the host action was
**observed and PASS**ed, under the same spelling a rule would use
(`evidence/action-names/EVIDENCE.md:16-20`). Two keys are not action names: `mcp`
is a *server map*, not an action — write `<server>_*` rules instead, because the
host never evaluates an action called `mcp` (see [MCP rules](#mcp-rules-the-form-the-host-evaluates)) — and
`hashline_edit` is a plugin tool name: it and `ast_rewrite` are evaluated under `edit`
(see [Pantheon's own tools](#pantheons-own-tools)). `websearch` is the only key **not measured**; it is neither
confirmed nor refuted.

**A `deny` cannot be downgraded, and a scoped `allow` can survive a broader
`deny`.** Two different questions:

- **Same action and same resource:** `deny > ask > allow`. An unrecognized effect
  never replaces a known one and never downgrades a `deny`; a collision merges into
  the existing entry instead of appending a contradiction. This is why the
  `write`/`edit` aliasing cannot turn a scoped `deny` into an `allow`.
- **Different resources: specificity decides.** The rule a host applies is
  `last-match-wins` (measured, `evidence/action-names/EVIDENCE.md`), so write the least
  specific rule first — `*`, then glob, then literal — and the most specific rule
  for a resource is the one that decides it. A scoped `allow` **survives** a
  broader `deny` inside its own scope; outside that scope the broad `deny` still
  applies. Restrictiveness (`allow` → `ask` → unrecognized → `deny`) only breaks
  ties between rules of the *same* specificity.
- **A V1 `permission` object and a V2 `permissions` array in the same config:** the
  host reads `permissions`; a `permission` object alone is inert. Nothing in the
  package merges or rewrites either — that was the converter's job, and it has no
  caller.

**Ordering is the safety property, and it is yours to get right.** The host honours
the *last* matching rule, so a block that puts a literal `deny` before `*: allow`
lets the `allow` win, and nothing in the package re-sorts your config. No canonical
agent file demonstrates a resource-scoped allow today — the shipped blocks are flat
tool keys plus a `task:` map — so this rule only bites once you write a scoped rule
yourself.

**The retired known debt is closed with the writer.** The installer wrote the V1
spelling `permission` while 2.x reads `permissions`, and its per-agent overwrite
could replace a hand-written `permissions` array. Neither can happen now: there is
no writer. Nothing in the package touches your permission keys.

#### MCP rules: the form the host evaluates

An MCP call is not evaluated under the action `mcp`. On every 2.x host measured for
this round, the host synthesises the action **`<server>_<tool>`** and always passes
`resource: ["*"]`. The consequences are not intuitive, so they are tabulated:

| Form written in the config | What the 2.x host does |
|---|---|
| `{action: "<server>_*", resource: "*", effect: "deny"}` | **Blocks.** The tool disappears from the catalog; the model never sees it. |
| `{action: "<server>_*", resource: "*", effect: "allow"}` | **Allows** — the same gate, opposite effect. |
| `{action: "<server>_<tool>", resource: "*", effect: "deny" \| "allow"}` | Matches that one tool — the per-tool form a hand-written config uses alongside `_*`. |
| `{action: "<server>_*", resource: "*", effect: "ask"}` | **Not a prompt.** The host hides the tool instead. `ask` is not expressible for MCP in 2.x. |
| `permission.mcp.<server>: allow \| deny` (the V1 object shape) | **Inert to the host.** Nothing rewrites it any more, so it gates nothing; write the `{action, resource, effect}` rule instead. |
| `permission.mcp.<server>: ask` (the V1 object shape) | **Inert**, and it hides nothing either: no rule and no warning is produced. |
| `{action: "mcp", resource: …, effect: …}` | **Inert.** The action name is never produced for an MCP call. |
| Any `resource` other than `"*"` on an MCP rule | **Inert.** The host supplies `["*"]` itself. |

The enforceable form is `<server>_*` with `deny` or `allow`, or disabling the server
in the host's MCP config. There is no default to inherit: the binder that would have
translated `permission.mcp.*` defaults — including the two servers whose default was
`ask`, `pantheon-code-mode` and `pantheon-vision` — was the retired installer's, and
it is gone.

#### Pantheon's own tools

The host evaluates no rule around a plugin tool, so a tool that writes files has to
ask for permission itself.

- **`hashline_edit` and `ast_rewrite`** request the action `edit` before writing, with
  the workspace-relative path, exactly like the native `edit`. Your `edit` rules apply
  to them; a file outside the workspace also needs `external_directory`. `ast_rewrite`
  sends one request for all the files it will change, and `dryRun` sends none. A rule
  that names the tool itself only works as a blanket `deny` (`resource: "*"`): the host
  then hides the tool. `ask` or a path under the tool's name has no effect (measured on
  host 2.6.7).
- **`pantheon_agent_forge`** requests the action `pantheon_agent_forge` before creating or
  removing an agent, with the agent file's path. Listing, inspecting and `detect_stack`
  ask nothing. Pantheon's agents ask you by default, and auto-permissions never answers
  for you. Your own rules decide instead when they cover the action, and a rule that
  allows everything (`action: "*"`) does. To be asked in that case, add after it
  `{ "action": "pantheon_agent_forge", "resource": "*", "effect": "ask" }`. Agents that
  are not Pantheon's, such as `build`, follow only your rules.
- **`shell`** is the host's native tool. Pantheon no longer registers its own, which
  used to replace it and skip `shell` rules. On top of your rules, Pantheon refuses
  destructive commands and any command from `@zeus`, `@athena` or `@apollo`.
- **`vision_describe`** has no host evaluation; its protection is the plugin's own guard.

**An `ask` can still be answered for you.** With auto-permissions on (the default),
Pantheon turns an `ask` into `allow` for edits by implementation agents and for routine
development commands. Set `PANTHEON_AUTO_PERMISSIONS=off` to see every prompt. A `deny`
is never changed.

`websearch` has not been measured; this document makes no claim about it in either
direction.

## Which permission layer is load-bearing

The three layers above can disagree. This section identifies which one decides
behavior and how the generated agent table relates to the canonical files.

### 2.6 Which layer is load-bearing

Stated plainly, with the evidence.

**Layer 3, the plugin's runtime guards, is load-bearing.** It is the only layer in
this package that can stop a call, and it decides the read-only question through
`DEFAULT_BLOCKED_TOOLS`, the delegation question through the caller/target matrix,
and the orchestrator's source-read question through `zeusReadGuard`
([§2.4](#24-layer-3-the-plugins-runtime-guards)).

**Layer 1 (frontmatter) is load-bearing only through the roster.** `mode`,
`temperature`, `reasoning_effort` and the body reach the host because the plugin
registers them ([§2.2](#22-layer-1-per-agent-frontmatter)). The rest of a frontmatter
block is intent that nothing carries: no `permission:`, no `mcp_tools`, no `tools:`
map, no `skills`, no `visible`.

**A qualification on "decorative", because it is easy to overread.** Decorative here
means *no code in this repository reads it*. It does not mean the host ignores it.
The agent files are installed and referenced by path, so a key nothing copies is
still available to whatever the host chooses to parse from an agent definition.
Whether it is honoured is [UNVERIFIED](#5-open-questions-and-known-issues).
The distinction matters: the claim is about this repository's read graph, not about
the host's.

**Layer 2 (`routing.yml`) grants and delegates nothing.** Only the
`presets:` block, `agents.<a>.skills` and `permission.task` are read at runtime
([§2.3](#23-layer-2-routingyml-what-is-read-and-what-is-not)) — and the last two only by
the advisory local decision router, which narrows recommendations and dispatches nothing.
The `*: allow` rule in `permission.task` is the permissive default that reader needs in
order to load at all; it does not grant anything. The enforced matrix is code
(`src/pantheon/delegation-policy.ts`, `src/pantheon/delegation-enforce.ts`).

**The `tools:` map and a `permission:` block are not equivalent.** This is the
distinction that has already bitten this project, and the difference has two halves:

1. **Different reach.** **No agent file carries a `tools:` map today** (§2.2 records
   the same), so there is no live instance of the conflict — the rule stands for the
   day one is reintroduced: a `tools:` map and the `permission:` block covering the
   same tool are enforced by different code, nothing stops a future edit from
   changing one and not the other, and no validator compares them — the routing
   validator checks `permission.task` only
   (`scripts/validate-routing.mjs:313`), and `tools:` is not in its schema.
2. **Different failure modes, and the repository's own files disagree about which
   one a deny produces.** A `permission:` deny means the call is refused. A `tools:`
   entry is a declaration about tool availability; whether it hides the tool or
   merely fails the call is a host-side question. Recorded here as **UNVERIFIED** —
   the answer is not in this repository.

Today both halves are moot in one respect worth stating: with no config writer, a
`permission:` block that lives only in an agent file refuses nothing either. The
practical rule when an agent can do something it should not: check the guards in
[§2.4](#24-layer-3-the-plugins-runtime-guards) first, then your own `opencode.json`.
A name absent from both is not prevented by anything in this repository.

### 2.7 The agent table in `AGENTS.global.md`

The shared role table lives in the generated [global artifact](https://github.com/ils15/pantheon-opencode/blob/main/AGENTS.global.md),
whose source is the static `GLOBAL_HEADER` string in
`scripts/build-agents-md.mjs`. It is **not rendered from** [`src/agents/*.md`](https://github.com/ils15/pantheon-opencode/tree/main/src/agents); changing
an agent's frontmatter or body will not change the table. The build check verifies the
artifact against the generator, so it detects a stale generated file but does not
compare the table with canonical agent definitions. The project `AGENTS.md` is a
separate generated artifact for repository setup and conventions.

**Corrected — the legacy generator described here is retired.** An earlier revision of this
section described a legacy generator, `scripts/install/agents-md.mjs`, as a packaged
standalone script whose dynamic frontmatter parser would omit Zeus because
[`src/agents/zeus.md`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/zeus.md) has no `name:` field. Both claims are false:

- the script **does not exist** (deleted; no packaged standalone generator remains,
  and repository search finds no importer), and
- [`src/agents/zeus.md`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/zeus.md) **does** declare `name: zeus`.

The active build uses `scripts/build-agents-md.mjs`, which emits both
project and global artifacts and keeps all 8 agents in the shared table.

---

## 3. Delegation

### 3.1 Two mechanisms, and what each is for

There are two, they are not alternatives to each other, and only one of them
enforces anything.

**The host child-session engine.** Dispatch, child-session lifecycle and result
retrieval belong to the host. API/implementation documentation often calls this
`task()`, but in the user-reported Beta 10 Zeus-root tool inventory the callable
dispatch was `subagent`; its exact signature and background support depend on
the active runtime. Pantheon ships no separate root delegation tool. See
[Delegation](ARCHITECTURE.md#delegation-mechanics) and
[INSTALLATION](INSTALLATION.md) for the terminology distinction. Do not infer a callable root `task()` API from code or
documentation about the host engine. **The host mechanism carries delegation.**
Everything in [§3.2](#32-who-may-delegate-to-whom) concerns its enforcement.

**Observed root inventory (Beta 10 report, not a cross-host contract):** `subagent`
was callable; `task_status` and a todo-write tool were not exposed. Status/todo
capabilities are host- and runtime-dependent. Use only tools visible in the active
root schema. Since OpenCode 2.3 every `subagent` call runs in the background and the
host notifies the parent when the child goes idle, so there is no synchronous
dispatch to prefer. Keep an explicit conversation checklist when no
todo-write tool is exposed, and do not claim native todos were updated.

**The background job board.** A pure-TypeScript state machine
([`src/pantheon/background-job-board.ts:26`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/background-job-board.ts#L26)) with states
`running → completed | error | cancelled → reconciled` and a restricted transition
table ([`src/pantheon/background-job-board.ts:47`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/background-job-board.ts#L47)). **This mechanism does not
delegate anything.** It is a bookkeeping mirror, plus a concurrency counter. Its one
runtime entry point is a best-effort post-hoc mirror of a native dispatch
([`src/plugins/pantheon-hooks.ts:798`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugins/pantheon-hooks.ts#L798)), and what the mirror is for is stated in the
source: so the finalize path writes a terminal report and the TUI tracks the child
end-to-end.

Three consequences a planner needs:

1. **The board cannot start work.** There is no dispatch path through it. Planning a
   workflow "on the board" means planning on a mechanism that only observes.
2. **The board's only admission control is concurrency** — a running-count cap per
   agent ([`src/pantheon/background-job-board.ts:507`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/background-job-board.ts#L507)), not a permissions check.
3. **Its mirror failure is silent by design.** The mirror is fire-and-forget and its
   rejection handler is an empty catch ([`src/plugins/pantheon-hooks.ts:804`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugins/pantheon-hooks.ts#L804)). When
   the cap is reached the mirror throws and the catch discards it: the delegation
   still runs, and the job simply never appears on the board. Verified: the cap
   check is at [`src/pantheon/background-job-board.ts:259`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/background-job-board.ts#L259), reached only from the
   mirror.

The board methods are internal APIs, not root tools. `waitForTerminal`,
`markReconciled` and `formatForPrompt` have callers in tests and historical
instructions, but that does not make them callable by Zeus. The reported Beta 10
root inventory exposed no board tool; instructions must not ask Zeus to call
`registerLaunch`, `markReconciled`, `recoverRunningJobs` or `formatForPrompt`.
No board-based tracking or crash-recovery guarantee is available to the root
orchestrator. The host child-session lifecycle and internal board mirror are
separate mechanisms.

### 3.2 Who may delegate to whom

Three layers again, and this time they do not all agree.

| Layer | Says | Enforced by |
|---|---|---|
| Frontmatter `permission.task` | Orchestrator: `"*": allow`. `brontes`/`athena`: `"*": deny, apollo: allow`. All others: `"*": deny`. | Nothing today, unless you write the rules into your own config. The block reaches no config file ([§2.4](#24-layer-3-the-plugins-runtime-guards)). Where a config carries such rules, the host applies these glob semantics — **measured, PASS**: D1 lets `apollo` complete with 1 child session, D2 denies `demeter` with 0 child sessions ([`bench/results/p05-permission-matrix-2026-10-22.md:75-76`](https://github.com/ils15/pantheon-opencode/blob/main/bench/results/p05-permission-matrix-2026-10-22.md#L75-L76); [§5](#5-open-questions-and-known-issues) row 5) |
| Routing matrix (`agents.<a>.subagent_can_delegate_to`) | Same intent, per agent. Enforced as a consistency invariant by the repo validator (`scripts/validate-routing.mjs:236`) and `can_delegate` by `scripts/validate-routing.mjs:214`. | The validator, not the runtime |
| Runtime matrix (`isDelegationAllowed`) | Orchestrator → any Pantheon agent or vouched project agent; `athena`/`brontes` → `apollo` only; host built-ins `general`/`explore` denied for every Pantheon caller; **everything else denied** ([`src/pantheon/delegation-enforce.ts:138`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-enforce.ts#L138)) | **The plugin's tool hook** |

The runtime matrix is a hard-coded two-line function, not a table read from
`routing.yml`. Its glob gate is dead in the plugin: the guard is constructed without
the option that supplies the globs ([`src/plugin.ts:101`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts#L101)), so the glob check
short-circuits on its fail-open branch ([`src/pantheon/permission-globs.ts:60`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/permission-globs.ts#L60)).

**Where the two execution paths stand.** The native path and the board path do not
share a permission source. The native path consults the runtime matrix; the board path
consults a concurrency count. They produce the same answer today — but only because
the orchestrator is the only caller either admits, and because the matrix allows the
orchestrator anything. **A caller that could reach the board without going through the
native path would face a concurrency cap and no permission check at all.** This is the
disagreement worth knowing about: the routing matrix is enforced by exactly one of the
two paths, and that path is the one that depends on the host supporting native
delegation.

### 3.3 The fallback chain

Defined once, in the orchestrator's instructions
([`src/instructions/zeus-timeout-retry.instructions.md:42-47`](https://github.com/ils15/pantheon-opencode/blob/main/src/instructions/zeus-timeout-retry.instructions.md#L42-L47)): a per-agent ordered list
of substitutes, plus a per-role table of timeouts and retry counts, plus an
escalation protocol.

**Nothing in the repository executes it.** The routing-matrix validator does not read
`fallback_chains`, and a repo-wide search for a code consumer returns nothing — only a
test that asserts the block's shape
([`tests/agent-instruction-routing.test.mjs:146`](https://github.com/ils15/pantheon-opencode/blob/main/tests/agent-instruction-routing.test.mjs#L146)). The chain is
model-executed text. Two consequences:

- **The timeouts in the routing file are decorative.** `background_delegation.timeout_ms`
  ([`src/routing.yml:395`](https://github.com/ils15/pantheon-opencode/blob/main/src/routing.yml#L395)) has no consumer; the table that is actually presented to the
  orchestrator is in the instructions file. Where the two disagree, the instructions
  win because they are what the model reads.
- **No chain step invokes anything.** Every entry is a decision the orchestrator
  makes, including the terminal ones. For the reviewer and the GitHub/memory-bank
  owner the chain terminates at the orchestrator itself
  ([`src/routing.yml:366-369`](https://github.com/ils15/pantheon-opencode/blob/main/src/routing.yml#L366-L369)), so those
  two have no route out of the chain except a message to the user.

One part of the chain has a code analogue, and it is worth not confusing the two:
the empty-result guard ([`src/pantheon/task-result-guard.ts:14`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/task-result-guard.ts#L14)) converts an empty
delegation result into an explicit error so the caller sees a failure rather than
silence. That is a *failure detector*, not a fallback — it triggers no substitute
agent.

### 3.4 Session reuse

The reuse protocol is in the instructions
([`src/instructions/zeus-timeout-retry.instructions.md:68`](https://github.com/ils15/pantheon-opencode/blob/main/src/instructions/zeus-timeout-retry.instructions.md#L68)): before dispatching,
check for a prior session with that agent and continue it, passing the files already
examined. The retention count is `background_delegation.session_max`
([`src/routing.yml:399`](https://github.com/ils15/pantheon-opencode/blob/main/src/routing.yml#L399)) — **decorative**; no consumer. So the numeric bound is
whatever the instructions say, and the YAML value is not the limit.

Two reuse mechanisms exist and are unrelated to each other: host-level session
continuation for subagent conversations, and the persistence MCP's checkpoint store
for orchestrator state. A planner should not assume reusing one reuses the other.

**OpenCode v2.6.0 session move (manual validation item).** The host moves a session's
subagents with the parent session when that session is moved. Pantheon's step runner
(`src/pantheon/step-runner.ts`) uses the native `ctx.session.*` APIs; no Pantheon code
change is implied, and this is recorded as an informational manual validation item to
confirm on a real v2.6.0 host rather than a guarantee verified here.

## Delegation by host generation

The delegation mechanics above are the package's; what a planner can rely on
depends on which plugin contract the running host actually exercises.

### 3.5 Per host generation: what you can rely on

**This section is conditional by construction.** "V1" and "V2" here name the two
plugin contracts Pantheon has shipped. They are not statements about any
particular host build. Nothing selects between them at install time any more: the
retired installer wrote a different plugin set per contract and stripped the
other's entries, and no replacement does that. The V1 column is retained because
the measurements behind it were taken against that contract; it is not a
configuration this package can put you in.

The V2 adapter maintains an explicit list of what it does not implement, seeded in a
plain-`.mjs` module the plugin and `doctor` read
([`src/pantheon/unsupported.mjs:55`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/unsupported.mjs#L55)). Two of those entries decide what a
planner may rely on.

#### Delegation: available on both contracts, but with a different enforcement floor

Native delegation is available on both contracts — it is the host's engine.

| Relied-on property | V1 contract | V2 contract |
|---|---|---|
| Native delegation available | Yes | Yes |
| Read-only agents blocked from mutating tools and delegation (`task`/`subagent`) | Yes | Yes |
| Child-session delegation denied (host nesting depth 2 included) | Yes — `tool.execute.before` child branch | **Conditional — Yes when the host exposes `ctx.permission.hook`; otherwise host policy only** |
| **Caller/target matrix enforced** | **Yes** | **Conditional — Yes when the host exposes `ctx.permission.hook`; otherwise unavailable** |

**OpenCode v2.6.0 subagent semantics.** The host raised the default subagent nesting
depth from 1 to 2 and allows `general` to spawn child subagents; local sessions can
create and message other sessions directly without any experimental flag, and
`subagent_join` is an opt-in flag. Pantheon's policy stays stricter for roster
callers and is unaffected by the wider host defaults:

- `general` and `explore` remain denied for every Pantheon caller, at any depth,
  including depth-2 children. A project file shadowing those names cannot admit them.
- A child session (`parentID` present) cannot delegate, so the host's depth-2
  default does not create Pantheon grandchildren on V1 or on a V2 host with the
  permission hook.
- Custom project agents are admitted per the matrix: `zeus` only, and only when the
  project-agent predicate vouches for the target; other Pantheon callers gain no
  edge.
- `subagent_join` is tolerated as an extra input/event field: it does not break
  origin correlation or change admission.
- Native/non-roster callers keep host-owned passthrough for native targets — so a
  native `general` spawning a child (v2.6.0) is left to host permissions, not denied
  by Pantheon. A `general` caller targeting a Pantheon agent is still denied.

**Residual limitation (missing caller identity).** The denied built-ins branch keys
on `event.agent` (the host's active-agent identity). When a host emits a delegation
permission event without `event.agent`, a native target (`general`/`explore`) stays
host-owned and passes through; Pantheon/custom targets still require a captured host
tool origin and fail closed when it is missing. This is the boundary where a native
caller is not interceptable by policy; the live host contract attaches `agent` to
the event, so the passthrough is a defensive fallback rather than the measured path.

The V1 cell is enforced by the V1 tool hook (`createEnforcementGuard`), not by
the `permission.ask` hook. **`permission.ask` does not fire on OpenCode 1.19.x**:
on `1.19.4` (measured 2026-10-22) the V1 probe recorded zero `permission.ask`
invocations. The generations differ in the **mechanism**, not in the string: the
exact `permission.ask` string is absent from both binaries, while V2 evaluates
the request in `permission.evaluate` (proved by the V2 matrix). On that host the
read-only guarantee is **config-level** — with `bash`/`write`/`edit: deny` and
`read: allow`, the host makes `bash` and `write` unavailable and produces no side
effect, while `read` keeps working. The permission request goes to the client
instead (`permission.asked`, `GET /permission`,
`POST /permission/{id}/reply`), where a client `reject` does block. The probe is
[`tests/canary/run-v1-permission-proof.sh`](https://github.com/ils15/pantheon-opencode/blob/main/tests/canary/run-v1-permission-proof.sh) driving
[`tests/canary/v1-permission-canary.test.mjs`](https://github.com/ils15/pantheon-opencode/blob/main/tests/canary/v1-permission-canary.test.mjs); results are in the
[permission-matrix evidence](https://github.com/ils15/pantheon-opencode/blob/main/bench/results/p05-permission-matrix-2026-10-22.md).

The V2 matrix is implemented by `registerV2PermissionHook`
([`src/plugin.ts:3046-3274`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts#L3046-L3274), registered best-effort at [`src/plugin.ts:3580`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts#L3580)),
which calls `evaluateV2Delegation`
([`src/pantheon/delegation-policy.ts`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-policy.ts)). That decision is: Zeus may
target any Pantheon agent or vouched custom project agent; Athena and Brontes may
target Apollo only; every other Pantheon caller is denied; `general`/`explore` are
denied for every Pantheon caller (including depth-2 children); a child session
(`parentID` present) is denied; native/non-roster callers pass through for native
targets. It is **not** implemented by `createEnforcementGuard`.

The guard is built without `getSessionAgent`, `isRootSession` or
`isChildSession` ([`src/plugin.ts:2480-2482`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts#L2480-L2482)), for two reasons that are easy to
conflate:

1. **Missing `getSessionAgent` — wiring.** V2 learns the active agent from the
   `execute.before` event itself and keeps no session→agent map, so there is no
   lookup to hand the guard: it would call
   `isDelegationAllowed(undefined, target)`, which returns `false` for an
   undefined caller ([`src/pantheon/delegation-enforce.ts:145`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-enforce.ts#L145)) and throw *caller
   agent is unavailable*. This branch is skipped entirely when `isRootSession`
   is undefined.
2. **Unwired hierarchy — design.** `SessionHierarchyRegistry` gates exactly two
   things: the depth-2 child deny and the root-session gate. Left unseeded,
   `isChild` is `false` for every session, so depth-2 would never fire on a
   genuine child. An unseeded session reports as a *root*, and `true` **passes**
   the root gate ([`src/pantheon/delegation-enforce.ts:109-116`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/delegation-enforce.ts#L109-L116)) — it does not deny.

The Zeus read guard is a **separate call in the same `execute.before` handler**,
fed from the event's own `agent` field, so identifiable `read`/`glob`/`grep`
targets in `src/`, `tests/` or `scripts/` by Zeus throw on V2 exactly as on V1 —
and V2 denies the case-varied `Zeus` identity too, because it normalizes the
event agent before the exact-match predicate (issue #264).

The guard normalizes paths and checks every path-bearing argument, not just the
first one: `./src/x`, `src\x` and `/repo/src/x` are the same source tree as
`src/x`, and `grep` with `path: "src"` plus a harmless `pattern` no longer
slips through on the query. Every target is resolved before policy decisions —
`docs/link → ../src` is `src/` — including a path that does not exist yet: its
deepest existing ancestor is resolved and the rest re-appended. Resolved
`src/`, `tests/` and `scripts/` targets are always denied; `.md`, `.pantheon/`
or `memories/` names cannot exempt a code-root target. Project-root
`.pantheon/**` and `memories/**` remain readable. An existing dangling symlink
and any other resolution failure (a symlink loop, for example) are DENIALS.
Component walks are capped at 64; exceeding the cap also denies. Resolution
lives at the CALL SITES (`createGuardPathResolver` in
`src/pantheon/guard-path.ts`), not in the predicate: `zeusReadGuard` stays pure
and synchronous, and both the V1 (`tool.execute.before`) and V2
(`execute.before`) paths hand it the same resolver. This is a pre-execution
path check, not an inode pin or atomic check-and-open: a process with workspace
write access can race the check by mutating the filesystem before the host opens
the target. The guard is a policy boundary against ordinary or accidental
access, not isolation against a hostile local process; adversarial concurrent
mutation can still enable a symlink source read.

**Conservative glob boundary:** Zeus may glob exact, non-wildcard paths such as
`docs/PLAN.md`. Any `glob` path or pattern containing `*`, `?`, brackets, braces,
or parentheses is denied before host expansion, including `**/*.ts`,
`*/*/*.ts`, `docs/*/**/*.ts`, and otherwise docs-anchored wildcard patterns.
The guard does not assume or claim host glob expansion or symlink-follow
behavior; since it cannot safely preflight expansion, it fails closed on all
wildcard patterns. Direct `path` arguments to `grep` and `glob` are still
resolved and checked independently. The V2-only `pantheon_bounded_read` tool
applies the same restriction
to its own targets (`src/`, `tests/`, `scripts/` are refused with
`PATH_DENIED`) while keeping docs, config, the memory bank and `.pantheon/`
readable — otherwise a root-Zeus-only tool would be a wider door than the
`read` it replaces. `bounded_read` additionally refuses any path or component
that is a symlink; the guard only refuses a target that RESOLVES into a denied
root, so a link inside `docs/` stays readable and the native `read` resolution
is still the host's.

**Unwired, not impossible.** V2's `session.created` event carries
`properties.info.parentID`, so live sessions could be seeded in
`onSessionCreated`; what V2 lacks is V1's `client.session.list()` startup seed,
because `PluginContext` exposes no `client`. Whether a live host populates
`info.parentID` on that event is not measured by the repository.

The consequence is narrower than a missing matrix: the guard still denies
mutating tools in a read-only session (`task` included), but it does not carry
the caller→target policy. The matrix lives in the permission hook, and that hook
exists only when the host exposes `ctx.permission.hook`. If the host lacks it or
registration fails, `markUnsupported('permission-hook')`
([`src/plugin.ts:3055`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts#L3055)) and the matrix is **unavailable**; host
permissions remain in control.

**Runtime evidence.** The runtime canary on OpenCode `v2.0.29` proves both sides:
an allowed Zeus→Apollo root dispatch is admitted, while a matrix-valid
Athena→Apollo call from a child is denied and creates no grandchild; an invalid
Athena→Demeter root dispatch is denied without a child or extra model request
([the runtime admission evidence](https://github.com/ils15/pantheon-opencode/blob/main/bench/results/f4a-v229-admission-identity-2026-10-14.md)).
Reproduce with `bash tests/canary/run-v2-permission-proof.sh`.

**What this means for planning:** on the V2 contract, the caller/target matrix
(Zeus may target any Pantheon agent; Athena and Brontes may target Apollo only;
every other caller is denied) is a **control when the host registers the
permission hook**, and a **convention when it does not**. Read the install's
unsupported markers and `doctor` output before relying on it. The separate rule
that a read-only agent cannot delegate does not depend on that matrix: Apollo is
the only read-only agent today, and `task` is in its blocked-tool list, so the
read-only guard enforces it even when the matrix is unavailable.

#### The board: available on V1, absent on V2

This is the part with no existing documentation, and the part whose absence is now
**announced** rather than silent — in `doctor`.

**On the V2 contract there is no board.** Not "a reduced board" — the state machine,
the store and the client it needs are all reachable only from the V1 plugin, which
the V2 contract does not register. The adapter lists `goal-loop` and
`board-transitions` as absent for exactly this reason: a turn-to-turn loop and the
board's writers need a store, a loop client and a board, none of which the V2
plugin context exposes ([`src/pantheon/unsupported.mjs`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/unsupported.mjs)). The four
`goal_create`/`goal_get`/`goal_update`/`goal_done` tools are a separate,
file-backed surface (`<workdir>/.pantheon/goals`) and remain registered on V2.

**The idle enforcer is wired, and the board is still inert.** The V2 entry builds
its own enforcer (`installV2TodoEnforcer`,
[`src/plugin.ts:679`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts#L679)) over the shared board, so `session.idle` reaches the
todo enforcer when the host's session domain exposes the four methods it needs.
Construction is guarded by that check: when a method is absent the enforcer is
left unset and the runtime marker `idle-todo-enforcer` is appended, rather than
rejecting `setup()` and taking the read guard, the secret scan and every tool with
it. What the shared board does **not** gain is a writer: the transitions below are
driven from V1's event hook and from `pantheon-hooks.ts`, neither of which a
V2-only install loads, and the reduction is declared as `board-transitions`.

| Board capability | V1 contract | V2 contract |
|---|---|---|
| Dispatch mirrored onto the board | Yes | No |
| Terminal audit log | Yes | No |
| Periodic pruning of old jobs | Yes | No |
| Restart handling for persisted `running` records (marks errored; does not resume work) | Yes | No |
| `markReconciled` / `formatForPrompt` / `waitForTerminal` | Internal API; no root-callable tool observed | Not applicable to the V2 plugin state described above |

**Planning against the board on the V2 contract still produces no error and no failed
dispatch** — the work runs, because the work runs on the native engine, and the
board-shaped bookkeeping simply does not happen. A workflow whose step is "register the
job, then poll the board for completion" still hangs on the poll with a job that was
never registered.

What changed is the **notice**, not the capability. `doctor` states the reduction
instead of leaving a planner to infer it from silence: a standing health finding,
section H4, at `warn` level when the V2 generation is registered
(`scripts/doctor.mjs`). It never changes the exit code: a V2 install is a supported
configuration, not a broken one.

`doctor` reads the same frozen seed the plugin builds its live list from
([`src/pantheon/unsupported.mjs:55`](https://github.com/ils15/pantheon-opencode/blob/main/src/pantheon/unsupported.mjs#L55)), so the report cannot state a reduction
the plugin does not, or miss one it does. The notice does not help a workflow
*mid-flight*: it arrives before you depend on the board, not when a dispatch goes
unrecorded.

Two V1-specific behaviours worth stating conditionally as well, since both are
recorded as observations of specific host builds rather than as guarantees:

- **Restart handling (not job recovery).** On restart, jobs left in `running` are marked errored
  ([`src/plugin.ts:55`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugin.ts#L55)). Old jobs are not resumed and child work is not restarted.
  The persisted reports remain historical records. See
  [INSTALLATION](INSTALLATION.md).
- **Background completion observability.** The finalize path is driven by an idle
  event plus a periodic scan. Whether a background child's completion is observable
  at all is recorded in the source as host-build-dependent
  ([`src/plugins/pantheon-hooks.ts:1359`](https://github.com/ils15/pantheon-opencode/blob/main/src/plugins/pantheon-hooks.ts#L1359)). Plan completion detection on the idle path
  and treat an absent completion as possible.

**The reader's rule:** before planning on the job board, on goal tools, or on any
caller/target restriction, establish which contract the target install resolved. All
three are safe on V1; none of the three is available on V2.

### 3.6 Proportionality and overhead evaluation

For a clear, bounded, reversible, low-uncertainty, non-sensitive task, route to one
correct domain specialist when delegation is needed. That specialist inspects the
necessary local context, implements and verifies the change. Do not add a routine
plan, separate discovery pass, council, or Themis review. Keep applicable planning,
review, and human-approval gates for broad/material or high-uncertainty work, auth or
security, data/schema, destructive operations, and user-visible API changes. The
operational rules are in [`src/agents/zeus.md`](https://github.com/ils15/pantheon-opencode/blob/main/src/agents/zeus.md) and
[`src/instructions/zeus-timeout-retry.instructions.md`](https://github.com/ils15/pantheon-opencode/blob/main/src/instructions/zeus-timeout-retry.instructions.md).
Specialist roles remain available on demand; a single task is not evidence to remove
an agent.

When evaluating orchestration overhead, compare multiple similar tasks with similar
scope, risk, and acceptance criteria. Record observed elapsed time, tokens per
phase/agent when available, number of handoffs, and rework/quality signals (such as
verification failures or corrections needed). Mark unavailable measures as unknown;
do not add telemetry or tool APIs for this comparison. Do not set thresholds or infer
that a single task proves or disproves YAGNI; use the observations as evidence for a
later policy decision, alongside whether the work met its acceptance criteria.

---

## 4. Disagreements between layers

These are surfaced, not resolved. The load-bearing consequence is noted; the
layers themselves are described in section 2.

| Disagreement | Consequence |
|---|---|
| `routing.yml` global `permission.task` vs per-agent frontmatter | The YAML reads as a global default but is decorative; neither reaches a config file unless you write it there. |
| `routing.yml` board settings vs the shared-board factory | Same values, two sources; editing the YAML no-ops. |
| `routing.yml` timeouts vs the instructions timeout table | Two independent sources; the instructions table is what the model sees. |
| `permission:` vs `tools:` | Two mechanisms, no validator comparing them, different failure modes. |
| Frontmatter `permission:` vs the plugin's guards | The frontmatter block is intent; only the guards in [§2.4](#24-layer-3-the-plugins-runtime-guards) and your own config refuse a call. |
| A V1 `permission` object vs the 2.x `permissions` array | The host reads `permissions`; the V1 object is inert, and nothing rewrites it any more. |
| INSTALLATION's V2 permission example vs the host's form | Write `{action, resource, effect}` yourself; no converter normalises anything. |
| Routing matrix vs board path | The matrix is enforced on the native path only. |
| Board concurrency cap vs root dispatch | The per-agent cap is internal and does not bound root `subagent` concurrency. |
| Orchestrator depth counter vs session hierarchy | The plugin's parent-child hierarchy is the enforced mechanism. |
| `AGENTS.global.md` role table vs canonical agents | The table is a generator string, not rendered. |
| Broad coverage report vs focused gates | The broad report is report-only; Python MCP and V2 plugin have separate 80% gates. |
| `permission.mcp.*` vs what the host evaluates | The host evaluates `<server>_<tool>`/`<server>_*`; the V1 key is inert and nothing translates it. |

## 5. Open questions and known issues

The permission model's remaining questions are host-side, population-side, or
product limitations. They are not silently `UNVERIFIED`:

- **Measured and recorded:** action-name coverage, the MCP action form,
  last-match-wins specificity, and the `permission.task` glob on every matrix
  host. `2.0.22` is outside the action-name matrix because it lacks the V2
  surface, not because it failed.
- **Verifiable in this release:** whether `tools` and `permission` interact by
  hiding or failing; whether `mcp_tools`, `visible`, `skills`, and
  `reasoning_effort` are honoured; whether a blocking status tool exists on a
  given runtime; whether background completion is observable.
- **Known Issues:** `ask` is not expressible for MCP on 2.x, so an `ask` rule hides
  the tool instead of prompting; `vision_describe` has no host
  permission gate; and no config-generation step exists, so every rule a deployment
  needs is hand-written and unverified against the next host minor.
- **Explicitly not measured:** whether `websearch` is gated. No delivered
  config emits it; a `permission.evaluate` probe would settle it.
- **OpenCode v2.6.0 host probes (manual validation):** the real-host
  `permission.evaluate` payload for nesting depth 2, `subagent_join`, and native
  `general` callers — hermetic policy tests pin the decisions; the live canary
  remains the gate. Also confirm on a real v2.6.0 host that moving a session
  moves its subagents for the step runner ([§3.4](#34-session-reuse)).

The full evidence bundle, per-host matrices, and measurement records live in the
[benchmark evidence](https://github.com/ils15/pantheon-opencode/tree/main/bench/results)
and the release evidence, not in this guide. The three closed holes and their
fixes are in section 2.

## See also

Where another document is authoritative, this one defers to it:

- Shared role summary — [AGENTS.global.md](https://github.com/ils15/pantheon-opencode/blob/main/AGENTS.global.md); canonical capabilities — [`src/agents/`](https://github.com/ils15/pantheon-opencode/tree/main/src/agents)
- Reviewer contract, layers, verdicts — the reviewer agent's own file
- Delegation engine contract and its removal — [Architecture](ARCHITECTURE.md#delegation-mechanics)
- Install, generation pinning, background delegation setup — [INSTALLATION](INSTALLATION.md)
- Per-generation behaviour differences and the V2 conditional enforcement — [UPGRADING](UPGRADING.md)
- Design rationale for delegation, sync and memory tiers — [ARCHITECTURE](ARCHITECTURE.md)
- Orchestrator protocol: timeouts, fallback chains, the subtask decision tree,
  session reuse — the orchestrator's instructions, consolidated into `AGENTS.global.md`
- Per-agent model routing — retired V1 analysis, kept for history in `docs/archive/model-routing.md` (not published)
