---
description: "Default fast-path workflow for bounded tasks — favor skills over domain personas and model @themis review as a bounded cycle."
name: "Fast-Path Workflow & Review Cycle"
agents: [zeus, themis, brontes, demeter]
fallback: shared
---

# FAST-PATH WORKFLOW & REVIEW CYCLE

1. **Bounded, low-risk task** (typically ≤2 files and ≤50 diff lines, no schema/auth/breaking-API change): 1 turn, no `@athena`, no council.
2. **Skills over personas:** attach the relevant `SKILL.md` as `Skill: <name> (Path: <path>)` to the one implementer instead of adding agents.
3. **Review is a cycle:** low-risk edits verify with a targeted slice. When review is required, `implement -> @themis review -> remediate -> re-verify`, max 2 iterations, then `@zeus`.
