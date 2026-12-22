# Execution Modes: Direct, Standard & Deep (#587)

This guide defines the product contract for choosing between **Direct**, **Standard**, and **Deep** execution using Pantheon's existing primitives — without introducing a second orchestrator or duplicate agent profiles. **No new mode is enabled by default** in this evaluation.

## Mode Definitions

| Mode | When to Use | Entry Role & Behavior | Planning / Review Gates |
|---|---|---|---|
| **Direct** | Closed scope, low risk, simple rollback, objective test | Eligible specialist as direct entry (when project config allows primary mode). Skips Zeus coordination and Athena planning. | Focused test slice + self-check; escalate if risk grows. |
| **Standard** | Cross-component dependencies or bounded technical decision | Zeus coordinates the needed specialists directly without invoking Athena planning. | Risk-based `@themis` review (see `docs/PERMISSIONS-QUALITY-DELEGATION.md`). |
| **Deep** | Sensitive, hard-to-reverse, or architectural change | Explicit planning request to `@athena` (e.g., `/pantheon-deepwork` / `/pantheon` / explicit user ask), alternatives, rollback, and acceptance criteria before approval-gated actions. | Athena plan + Gate 1 approval + `@themis` review. |

Deterministic queries that do not require inference (status reads, lint/check scripts, static lookups) should run directly as deterministic commands/tools without delegating to an LLM agent.

## Mapping to Current Code

| Proposed Mode | Current Code Equivalent | Status |
|---|---|---|
| **Direct** | `fast-path` in `src/pantheon/delegation-policy.ts` + advisory `src/pantheon/local-decision-router.ts` (`decision: 'route'`) | `local-decision-router.ts` is default-off (`PANTHEON_LOCAL_DECISION_ROUTER=1`), explicitly excludes `zeus` (`ROUTABLE_AGENTS` returns `UNROUTABLE_ROLE`), and does not validate whether a target agent's effective project `mode` allows `primary` vs `subagent`. |
| **Standard** | Zeus fast-path orchestration + risk-based `@themis` review (`src/agents/zeus.md`) | `delegation-policy.ts` exposes 2 enum values (`fast-path` \| `deep-track`). `files > 2`, `diff > 50` or `risk === 'medium'` select `deep-track` and require review, but since v2.9.1 they keep `skipAthenaPlanning: true`: only an explicit request sets it to `false`, as in `zeus.md`. |
| **Deep** | `deep-track` with explicit planning request (`src/agents/zeus.md`) | Aligned with Athena handoff + Gate 1 approval. Errors, timeouts, quota exhaustion, or cancelled questions must **never** escalate the mode or grant authorization. |

## When to Delegate in Parallel

One agent is the default. `assessParallelization` recommends more workers only when the task names two or more independent workstreams, and never more than four.

| Situation | Choice | Why |
|---|---|---|
| Coupled change, any size | One specialist | On tightly coupled coding benchmarks, generic multi-agent setups scored below a single agent ([When to Use Subagents](https://arxiv.org/abs/2609.19759)). |
| Broad discovery, noisy logs, unbiased review | One isolated child | The gain is a clean context, not more workers. |
| Independent slices with disjoint files | 2 to 4 workers, depth 1 | In the same paper, four agents at depth 1 did best in the authors' ablation, and more agents or depth did not. |
| Slices that share an interface | Fix the interface first, then split | Exchanging checked contracts and findings instead of free-form messages improved team scores ([AECP](https://arxiv.org/abs/2610.06481)). |

Parallel work has a real cost. A study of three coding agents measured 1.41 to 3.31 times the tokens of sequential runs, with a significant drop in solved tasks for two of the three ([When Sub-Agents Work in Parallel](https://arxiv.org/abs/2610.10263)). It recommends enabling concurrency selectively. The most common failures were uneven load, joining at the wrong time and overwritten deliverables, so Zeus integrates results as they land and checks the diff or receipt instead of trusting a child's summary.

These results come from the models and benchmarks in each paper. They support the defaults here but do not measure Pantheon.

## Safety & Invariant Contracts

- **Mode validation:** before starting a task, validate the entry agent's effective `mode` (`primary` vs `subagent`) in project config using `src/pantheon/route-validation.ts` (#583). Never launch a subagent-only agent as primary and never fall back silently.
- **No silent escalation on failure:** errors, insufficient quota, timeouts, or cancelled questions stay failed/blocked; they never promote `Direct → Standard → Deep` or waive approvals.
- **New risk triggers re-evaluation:** if a seemingly local edit touches auth, security, migrations, data integrity, or cross-module contracts, risk prevails over file count (#584) and the task must be re-evaluated before proceeding.
- **Serial execution & non-recursion:** child sessions (`session.parentID`) cannot recursively delegate beyond scoped depth rules in `delegation-policy.ts`.
- **External orchestrators:** when an external coordinator manages resumption/planning, pass `controlMode: 'external'` (see `docs/review-verdict-integration.md`, #582) to avoid duplicate planning or duplicate fix turns.

## Restoring Previous Behavior

Because no default mode is changed here:
- Leave `PANTHEON_LOCAL_DECISION_ROUTER` unset (or `0`) to keep the advisory local router disabled.
- Use Zeus's existing fast-path default and explicit `/pantheon-deepwork` / `/pantheon` invocation for Athena planning.
- Revisit changing defaults only after measuring cost, quality, and time-to-accept with the 12-case benchmark (`bench/lib/eval-suite.mjs`, #585).
