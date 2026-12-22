---
description: "Default fast-path workflow for bounded tasks — favor skills over domain personas and model @themis review as a bounded cycle."
name: "Fast-Path Workflow & Review Cycle"
agents: [zeus, themis, brontes, demeter]
fallback: shared
---

# FAST-PATH WORKFLOW & REVIEW CYCLE

1. **Default for Bounded Tasks (`fast-path-execution`):** any bounded, low-risk task (typically ≤2 files and ≤50 diff lines, clear scope, no schema/auth/breaking-API change) runs `fast-path-execution` in 1 turn — skip `@athena` planning and council synthesis.
2. **Favor Skills Over Domain Personas:** when a bounded task needs specialized guidance (testing, security, UI review, DB), attach the relevant `SKILL.md` as `Skill: <name> (Path: <path>)` to the single active implementer instead of spawning extra domain persona subagents.
3. **Model Review as a Cycle (`@themis`):** low-risk bounded edits verify inline via targeted test slices (`test-slicing`). When review is required or triggered by regression/risk, run it as a bounded cycle (`implement -> @themis review -> remediate -> re-verify`, max 2 reflex iterations) before escalating to `@zeus`.
