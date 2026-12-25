---
description: "Audit: heuristic scan (zero LLM) + Themis review. Usage: /pantheon-audit [--light|--full|--plan]"
agent: "zeus"
---
# /pantheon-audit — Quality & Security Audit

**What:** Layer 1 heuristic scan (zero tokens, <2s). If BLOCKING, returns score. If APPROVED, Themis deep review.

**Usage:**
- `/pantheon-audit` — Full audit (Layer 1 → 2 → 3)
- `/pantheon-audit --light` — Layer 1 only (quick scan)
- `/pantheon-audit --full` — Force full review
- `/pantheon-audit --plan` — Verification planning only

## Layers

### Layer 1 — Heuristic Scan
Delegate Layer 1 to `@themis`. It runs:

`node "{{PANTHEON_SCRIPTS}}/heuristic-scan.mjs" --path="$PWD"`

Zero tokens. It reads the files changed since the last commit (`--all` for the whole project), runs the project's own biome or ruff when it has one, and flags merge conflicts and patterns worth a second look. It prints a score from 0 to 100 and APPROVED or BLOCKING. If the script cannot run, say so and stop Layer 1 rather than claiming it passed.

### Layer 2 — Themis Deep Review
~500 tokens. Confidence scoring, regression prediction, OWASP Top 10.

### Layer 3 — Verification Planning
For N>5 file changes. Proposes a verification plan before implementing.
