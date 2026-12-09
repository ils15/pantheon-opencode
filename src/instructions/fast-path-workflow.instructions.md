---
description: "Default fast-path workflow for bounded tasks — favor skills over domain personas and model @themis review as a bounded cycle."
name: "Fast-Path Workflow & Review Cycle"
agents: [zeus, themis, hermes, demeter]
fallback: shared
---

# FAST-PATH WORKFLOW & REVIEW CYCLE

1. **Default for Bounded Tasks (`fast-path-execution`):** Any bounded, low-risk task ($\le 2$ files, $\le 50$ diff lines, clear scope, no schema/auth/breaking-API changes) defaults to `fast-path-execution` in 1 turn — skip planning (`@athena`) and council synthesis.
2. **Favor Skills Over Domain Personas:** When a bounded task needs specialized guidance (testing, security, UI review, DB), attach the relevant `SKILL.md` (`Skill: <name> (Path: <path>)`) to the single active implementer rather than spawning extra domain persona subagents.
3. **Model Review as a Cycle (`@themis`):** Low-risk bounded edits verify inline via targeted test slices (`test-slicing`). When review is required or triggered by regression/risk, run it as a bounded cycle (`implement -> @themis review -> remediate -> re-verify`, max 2 reflex iterations) before escalating to `@zeus`.
