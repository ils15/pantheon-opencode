---
description: "Tiered teamwork orchestration: pre-exec interview, dynamic routing over DAG waves, blind-ballot council tiers, Human Relay gates"
agent: zeus
---
# /pantheon-teamwork — Teamwork Orchestration

**What:** The v2.8 teamwork path. Zeus auto-generates a typed `CounselQuestion` (objective, domains, risk, constraints, decisions_needed, evidence policy, ballot) from the prompt + deepwork plan schema + touched files, derives the council tier from signals via `pantheon_jev_decide` modes (`ask`/`rank`/`verify`) — never by manual tier picking — composes the route dynamically, and runs the work in DAG waves. (`/teamwork` is only the concept name; server slash aliases are unsupported — invoke `/pantheon-teamwork`.)
**Usage:** `/pantheon-teamwork <objective>` (add `broad council` only as an optional input signal that widens Tier-1; it is never required).

### Pre-exec structured interview (before any dispatch)
- When the local decision flags `refineRecommended` AND the request is multi-domain or high-risk, run the native `question` tool as a structured interview BEFORE dispatching any worker. Clear single-domain low-risk requests skip it.
- Persist the outcome with `recordInterviewOutcome` into the deepwork `plan.json`: `decisions_needed` (chosen → resolved), `done_when`, `out_of_scope`; an `interview_recorded` event lands in `journal.ndjson`.
- Launch guard (fail-closed): a spec-dependent step cannot go `pending`/`ready` → `in_progress` while any `decisions_needed` is pending, or while `done_when` and the task acceptance are both empty. Resolve the interview first — never route around it.

### Dynamic routing (no fixed roster walk)
- Compose candidates dynamically: canonical roster (8) + validated project agents (`.opencode/agents`) + `routing.yml` agents + ephemeral archetypes, weighted by strategy-store calibration (proven preferred; `anti_pattern` excluded).
- Enforce the caller→target matrix at every hop (zeus → any; athena/hermes → apollo only). Project/ephemeral spawns are zeus-only. `general`/`explore` are always denied for Pantheon callers.
- Plan work as waves over the DAG: tasks in one wave must have disjoint `ownedFiles` (file-lease disjointness); overlaps are sequentialized into the next wave. Cycles fail closed.
- All coordination is public on the board `swarm` channel with `#seq` slots — no DMs.

### Tiered council (auto-selected by signals, not by the user)
- **Tier 0** — inline `/pantheon` synthesis: single-domain, low-risk asks (also the budget-exhausted downgrade: premium tiers are advisory-only when the PolicyGate reserve is denied).
- **Tier 1** — counselor subagents (read-only `counselor` ephemeral archetype, base athena): single-domain high-risk (narrow) or multi-domain (broad). Counselors vote BLIND in round 1 — typed ballot `{verdict, confidence, evidenceRefs, falsifiableClaim}`, no cross-reads before the vote. A counselor may CONSULT bounded peers (@apollo/@themis) at depth 1 only; hops are counted in receipts; `general`/`explore` stay denied.
- **Tier 2** — milestone adversarial panels (critic/challenger/auditor lens roles) for irreversible/deepwork milestones, tracked in a Magentic Task Ledger + Progress Ledger; the Success Auditor judges the milestone separately and never votes. Two stagnant rounds (no new evidence) → replan-or-escalate.
- Quorum is risk-weighted (low >50%, medium ≥⅔, high ≥¾ of cast votes; any high-confidence BLOCK vetoes). BLOCK / quorum-fail / tie / low-confidence / stagnation escalate as a Jev `ask` PROPOSAL only — a human answers via `question`; nothing auto-dispatches.
- Router-abstain or ambiguous signals block dispatch entirely until the human answers (`ask-first`) — never silent dispatch. Every tier decision is persisted as a SHA-256 counsel receipt `{signals, decision, policyVersion, session}` in the PR13 decision store.

### Human Relay (durable approval gates)
- Before the Gate-1 plan approval, any destructive operation, or `merge_ephemeral`, create a pending Human Relay checkpoint (`createHumanRelay`, PR13 store) and surface it to the human (cockpit decision event).
- Resume ONLY by consuming the valid token for that exact session + action hash (`resumeHumanRelay`). No token, wrong session, expired, or replayed token = denied, fail-closed. One token authorizes one gated action exactly once.

## Objective:
$ARGUMENTS
