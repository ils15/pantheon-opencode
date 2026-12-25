# Subtask Delegation (Lightweight Mode)

On-demand detail for the always-on `# SUBTASK DISPATCH (Lightweight Delegation)` contract in
`src/instructions/zeus-timeout-retry.instructions.md`, and for the
fast path's review cycle ([fast-path.md](fast-path.md)).

## When subtask mode applies

Subtask is a bounded, low-risk delegation mode that **skips** the standard artifact lifecycle.
Assess complexity qualitatively from uncertainty, specialist expertise, dependencies, risk, and
how the result can be verified — not from a fixed file or line count.

- Keep self-contained work inline when no specialist is needed.
- Use one correct specialist for one bounded expertise-specific task.
- Zeus may make separate root dispatches for independent fronts; keep dependent work ordered.
- Preserve planning, review, artifact, and approval gates whenever the risk requires them.

## Fast-path criteria (all must hold)

- Scope is clear, bounded, reversible, and low-uncertainty.
- No auth/security, data/schema, destructive, broad/material, or user-visible API risk.
- No Themis/audit handoff required.

## Return contract

- Implementation agents use the `## subtask_summary` fields from `## Agent Return Format`
  (`files_changed`, `summary`, `tests`, `coverage`, `tokens`, `status`, `blockers`).
- Investigations, plans, and council responses keep their role-specific formats.
- `memory_context` appears only inside `subtask_summary`, only when a useful memory hit
  affected the result.
- `tokens` is never marked optional; a missing estimate is reported as unknown, not omitted.

## Boundary with other modes

- Full-feature work with phased plans follows the planned path and gates in
  [`SKILL.md`](../SKILL.md).
- Review escalation is a bounded cycle: `implement -> @themis review -> remediate -> re-verify`,
  max 2 reflex iterations, then escalate to `@zeus`.
