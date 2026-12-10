---
description: "Council synthesis — dispatch 2-3 specialists inline for multi-perspective decisions with precedent fast-path, confidence cross-validation, rebuttal rounds, and Themis audit gate"
name: "Zeus Council Synthesis"
agents: [zeus]
fallback: shared
---

# INLINE COUNCIL SYNTHESIS — /pantheon

Use an inline specialist council for material trade-offs, architecture/security choices, technology selection, or multi-stakeholder questions. Do not use it for ordinary implementation tasks.

## Always-On Contract

1. **Precedent:** run the `council_decisions` search from `## Memory Protocol` before dispatching.
2. **Dispatch:** open `pantheon_board(action="channel", channel="council", threadId="<slug>", goal="<question>")`, then dispatch 2–3 agents through the root `subagent` tool with **independent** first-round briefs (`agreement_signals` omitted or `none`); record every returned `## specialist_response` as a `#seq` post.
3. **Evidence, not self-report:** `confidence` is High only at >=3 verifiable claims (else downgrade to Medium and say why), Medium at >=1, Low when speculative; derive `agreement_rate = agreeing_pairs / total_comparable_pairs` from the specialists' actual substantive positions, never from `agreement_signals`. A zero denominator is indeterminate and never triggers rebuttal.
4. **Divergence:** resolve by Domain Authority Precedence or `pantheon_jev_decide` first; only below 50%, with no timeout and no arbitration outcome, run ONE targeted rebuttal round requiring `[consensus]` or `[deadlock]`.
5. **Convergence tags:** `[consensus]` → post `tag="consensus"` with `replyToSeq`, then synthesize. `[deadlock]` → post `tag="deadlock"`, surface in the Cockpit Attention Queue as `decision`, and escalate 2–3 concrete options through the native `question` tool.
6. **Synthesis keys:** Specialist Perspectives (`Specialist | Domain Authority | Substantive Position | Trade-offs | Confidence`), Agreements, Divergences & Arbitration (attribute each side to its agent), Recommendation & Action Checklist.
7. **Audit gate:** `@themis` compares raw responses against the synthesis (representation, preserved divergences, attribution, confidence), citing the council `#seq` via `replyToSeq`.

Full dispatch steps, agreement-rate and confidence rules, domain map, and output template: `src/skills/council-agora/references/council-synthesis-protocol.md` (`skill: council-agora`).
