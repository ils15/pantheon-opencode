---
name: visual-review-pipeline
description: "Automated visual review pipeline — Playwright screenshots, self-analysis, fix loop, escalation. Used by Aphrodite for UI verification."
---

# Visual Review Pipeline

Automated visual review: Aphrodite captures screenshots via Playwright MCP → Self-analyzes for visual issues → Addresses findings in a loop.

This pipeline enforces structured JSON output, iteration limits, and escalation criteria to prevent infinite fix loops.

---

## Loop Contract

```
Aphrodite implements UI
    ↓
Playwright screenshot (browser/screenshotPage)
    ↓
Aphrodite self-analyzes (layout, contrast, responsive, accessibility)
    ↓
├─ verdict: pass → proceed to Themis review
├─ verdict: fail + iteration < 3 → fix → re-capture
└─ verdict: fail + iteration = 3 → Zeus escalation
```

## Design Evidence Gate (deterministic, `src/pantheon/design-evidence.ts`)

The screenshot loop above stays advisory. The blocking verdict comes from the machine-JSON design-evidence contract (`runDesignEvidenceChecks` → `evaluateDesignEvidenceGate` → receipt v1):

- Statuses: `PASS | N/A | WAIVED | FAIL | UNVERIFIED`; verdicts: `PASS | PASS_WITH_WAIVERS | FAIL | INCOMPLETE`; tiers `Floor | Reflex | Finish`; surfaces `web | tui | cli` (Floor translated per surface; non-applicable checks are `N/A`-with-reason, never spurious FAILs).
- Floor is non-waivable. `WAIVED` needs owner + reason + expiry + recheck; an expired waiver is `FAIL`, never PASS. Missing required evidence is `INCOMPLETE`.
- Deterministic checks (contrast, `:focus-visible`, reduced motion, target size, heading order, console slot) block; Playwright screenshots remain advisory/nightly evidence and never override the machine verdict. Safe autofixes are allowlisted and re-gated only.
- Receipts bind commit/url/viewport-or-terminal/toolVersion/artifactHashes/session with SHA-256 over canonical JSON (schema `design-evidence.receipt/v1`).

## Findings Contract (format safety — keep in core)

Aphrodite must return findings in this exact structure:

```json
{
  "verdict": "pass | fail | warn",
  "iteration": 1,
  "max_iterations": 3,
  "issues": [
    {
      "id": "VIS-001",
      "category": "layout",
      "severity": "high",
      "description": "Sidebar overflows on viewport width < 768px",
      "screenshot_region": "left-panel at x:0,y:0 width:300px",
      "recommendation": "Add responsive breakpoint to collapse sidebar below 768px"
    }
  ],
  "summary": "One-line summary of overall visual state",
  "pass_if_fixed": ["VIS-001", "VIS-002"]
}
```

## Iteration Rules

1. **Minimum progress:** Each iteration fixes at least one `pass_if_fixed` issue
2. **No regression:** Fixes must not introduce new issues
3. **Track state:** Include iteration count in findings JSON
4. **Early exit:** If `verdict` is `pass`, stop iterating
5. **Immediate escalation:** If zero issues fixed in an iteration, escalate to Zeus

## Escalation Criteria

Zeus must be invoked when:
1. **3 iterations exhausted** — issues cannot be resolved within the pipeline
2. **Backend/data dependency** — issue requires API changes, data model updates, or backend fixes
3. **Architectural issue** — problem stems from component architecture, not CSS/styling
4. **Zero progress** — no `pass_if_fixed` issues resolved in an iteration
5. **Conflicting fixes** — resolving one issue introduces another

## MCP Requirements

### Playwright MCP (Required)
- Use `browser/screenshotPage` for full-page captures
- Use `browser/snapshot` for accessibility tree context
- Fallback: If Playwright MCP is unavailable, skip with warning:
  ```
  [WARN] Playwright MCP unavailable — visual review skipped.
  Install Playwright MCP server to enable visual review pipeline.
  ```
For UI implementation review, Aphrodite self-reviews.

## Optional Host Media Tools (v2.6+, feature-detect)

- **Detect before use:** reference `generate_image`, `generate_video`, or
  `experimental.generate.transcription` only when the current host session exposes
  them. Never assume availability or import host APIs in code.
- **`generate_image`:** mockups/assets; up to 16 reference images, `aspect`, and
  `resolution` (`1K`/`2K`/`4K`); keep every returned image.
- **`generate_video`:** long-running background job with provider video models
  (`experimental.video_generate.model`); start it and continue other work.
- **Transcription:** speech-to-text for voice/audio input; work from the transcript.
- **Fallback & approvals:** if a tool is unavailable, use the current
  `vision_describe`/MCP or skill-driven flow and say what was skipped. Host human
  approval gates still apply and never authorize unrelated edits or reverts.

---

## Routing

| Action / trigger | Reference |
|---|---|
| Running the capture → analyze → fix loop, writing the escalation message, or wiring integrations | [references/workflow-steps.md](references/workflow-steps.md) |
| Host media recipes (image/video/transcription) and feature-detect fallback | [references/workflow-steps.md](references/workflow-steps.md#host-media-recipes-v26-feature-detect) |
| Classifying findings fields, issue categories, or severity levels | [references/findings-schema.md](references/findings-schema.md) |

A missing reference interrupts the action — read nothing in its place, never improvise from memory.
