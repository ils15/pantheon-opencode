---
name: spec-driven-development
description: "Define requirements and how to prove them before code: spec, edge cases, acceptance criteria, verification plan"
---

# Spec-Driven Development

Do not write code before understanding the problem.

## Workflow
1. Interview: Extract requirements with iterative questions to resolve ambiguity.
2. PRD: Document core requirements: objective, personas, user flows, business rules, and acceptance criteria.
3. Edge Cases: Map invalid inputs, concurrency, API failures, and empty states.
4. Technical Spec: Document architectural decisions: components, data models, API contracts, and deployment.
5. Approval: Present the complete plan to the user before writing code. When planning was executed in a subagent, return the full plan to the orchestrator so it displays in the main conversation before requesting approval.

## Verification plan
Decide the evidence before a change that is not trivial (3 or more files, a schema, an API contract, a dependency upgrade): what to verify, with which command, the expected outcome and the way back. A bounded low-risk fix needs only its targeted test.

## Anti-Patterns
- Jumping straight into implementation without requirements.
- Assuming requirements without confirmation.
- Overly verbose specifications (5+ pages) — keep specs concise and actionable.

## Output
`spec.md` at project root or `.pantheon/deepwork/<feature>/PLAN.md` — used as input for planning.

## Routing

| Action / trigger | Reference |
|---|---|
| Writing the verification plan: template, risk levels, who approves | [references/verification-planning.md](references/verification-planning.md) |

A missing reference interrupts the action — read nothing in its place, never improvise from memory.
