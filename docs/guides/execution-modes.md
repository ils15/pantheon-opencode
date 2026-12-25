# Execution modes

> Originally published in the root README. Related: [Deepwork Blueprint](deepwork.md),
> [Permissions, Gates & Delegation](../PERMISSIONS-QUALITY-DELEGATION.md).

Pantheon balances speed and rigor through three distinct execution modes:

```mermaid
flowchart TD
    Req["User Request"] --> Size{"Scope / Risk"}
    Size -->|"Clear and low risk<br/>routine fix / typo / CSS"| Fast["Fast-Track<br/>(No planning · Targeted tests)"]
    Size -->|"Architecture / Tech choice<br/>Security / Multi-stakeholder"| Council["Council Synthesis (/pantheon)<br/>(2-3 Specialists in Parallel · Domain Authority)"]
    Size -->|"Multi-phase feature<br/>Heavy refactor · Breaking changes"| Deep["Deepwork (/pantheon-deepwork)<br/>(Athena Plan · Phase Gates · Checkpoints)"]
```

## 1. Fast-Track & targeted tests

For routine bug fixes, style adjustments, or localized refactors:

- **No planning ceremony:** a clear, low-risk change goes straight to the builder. The route depends on complexity and risk, not on a file or line count.
- **Targeted test slicing:** runs ONLY the test slice relevant to the modified file
  (e.g. `node --test tests/foo.test.mjs` or `pytest -k <func>`). Full repository test
  suites are reserved for CI and release gates.
- **Single-turn delivery:** the change and its check come back in the same answer.

## 2. Assertive council synthesis (`/pantheon`)

When confronting architectural crossroads, technology evaluations, or security tradeoffs:

```text
/pantheon Should we use WebSockets or Server-Sent Events for live push notifications?
```

- **Parallel dispatch:** dispatches 2–3 specialist agents simultaneously with independent prompts.
- **Evidence, not harmony:** the decision signal is falsifiable claims carrying `file:line` or a
  command with its output, counted one vote per **model** (same-model seats are one vote). A
  factual conflict forces a targeted rebuttal round regardless of how many positions agree, and
  agreement without new evidence is not consensus.
- **Assertive arbitration:** rather than looping in repetitive debate rounds, divergences
  are resolved in order — **domain authority precedence**, then evidence weight, then the user:
  - **Security / Auth:** `@themis` has veto power over vulnerable designs.
  - **Database / Schema:** `@demeter` carries authoritative weight on query performance and transaction safety.
  - **Frontend / UX / A11y:** `@aphrodite` governs user interface responsiveness and accessibility.
  - **API / Backend / Infra:** `@brontes` governs contract consistency, transport schemas, and deployment isolation.
  - **Architecture / Modularity:** `@athena` governs separation of concerns.
- **Recorded dissent:** Zeus judges and does not participate; when the synthesis contradicts an
  evidenced position, the dissent is written to the board with its `#seq` and reason, never silently.
- **JEV multi-criteria decision:** if trade-offs balance competing requirements equally,
  Zeus invokes `pantheon_jev_decide` (or the local decision matrix) to rank candidates
  deterministically in one tool call.
- **Council metric:** each synthesis states whether the rebuttal changed any position; a council
  where nothing moved came from verification, not deliberation, and that class of question is
  better served next time by 1 specialist + 1 verifier.

## 3. Checkpointed deepwork (`/pantheon-deepwork`)

For multi-phase tasks spanning 10+ turns or multiple sessions:

```text
/pantheon-deepwork "Implement OAuth2 PKCE authentication flow"
```

- **The plan is the artifact:** the canonical ground truth is stored in
  `.pantheon/deepwork/<slug>/plan.json` with an append-only event log
  (`journal.ndjson`) for resilient crash recovery.
- **Native OpenCode gates (strictly no HTML):** approvals (Gate 1) and decision
  resolutions use OpenCode's native interactive `question` tool directly in the chat UI.
- **Dependency DAG:** automatically projects task dependencies into live Mermaid diagrams
  (`flowchart LR`) inside `PLAN.md` and chat status.
- **Fail-first acceptance:** every task defines concrete acceptance criteria
  (`kind: test|command|file|manual`, `fails_now: true`) recorded with the command that proves them. A task is done only with that evidence and its dependencies done, and no task starts while a `done_when` goal has none.
- **Tool automation (`pantheon_deepwork`):** structured tool for `init`, `status`,
  `update_task`, `verify_acceptance`, `resolve_decision`, and `add_tasks`. Resiliently normalizes complex
  multi-decision plans, single-option constraints, string criteria, and agent aliases with atomic file locking.
- **Resumability:** checkpoints persisted to `.pantheon/deepwork/<slug>/`. Resume anytime
  with `/pantheon-deepwork --resume <slug>`.

Full walkthrough: [Deepwork Blueprint](deepwork.md).
