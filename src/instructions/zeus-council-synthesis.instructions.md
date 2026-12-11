---
description: "Council synthesis — dispatch 2-3 specialists inline for multi-perspective decisions with precedent fast-path, evidence-weighted arbitration, recorded dissent, and Themis audit gate"
name: "Zeus Council Synthesis"
agents: [zeus]
fallback: shared
---

# INLINE COUNCIL SYNTHESIS — /pantheon

Material trade-offs, architecture/security, technology selection, multi-stakeholder calls.

## Always-On Contract

1. **Dispatch:** after the `council_decisions` search (`## Memory Protocol`), open `pantheon_board(action="channel", channel="council", threadId="<slug>")`, then 2–3 agents via root `subagent`, independent first-round briefs (`agreement_signals` omitted or `none`); post each `## specialist_response` as `#seq`.
2. **Evidence is the test:** the signal is falsifiable claims per position with `file:line` or command output (High>=3,Med>=1); consensus is a decision mechanism, never evidence. Factual conflict escalates to rebuttal **however many positions agree**.
3. **One vote per model:** same-model agents are one vote (`suggested_model`, roster.json); prefer positions whose model differs from the judge's.
4. **New evidence or nothing:** one targeted rebuttal on a surviving conflict; restating or agreeing contributes nothing; each states one line: what evidence would change my view. Agreement without a new fact is not consensus.
5. **Judge, not participant:** arbitrate Domain Authority Precedence, then evidence weight (`file:line`/command beats assertion), then the user; overriding an evidenced majority records dissent with the contradicting `#seq` and reason, never silently.
6. **Convergence tags:** `[consensus]` → post `tag="consensus"` with `replyToSeq`, then synthesize. `[deadlock]` → post `tag="deadlock"`, Cockpit Attention Queue `decision`, escalate 2–3 options via native `question`.
7. **Synthesis keys:** Specialist Perspectives, Agreements, Divergences & Arbitration (dissent recorded), Recommendation & Action Checklist; `agreement_rate` descriptive only.
8. **Council metric:** did the rebuttal change any position? If not, the outcome was verification, not deliberation; prefer 1 specialist + 1 verifier next time.
9. **Audit gate:** `@themis` checks the synthesis against raw responses (representation, divergences, dissent, attribution, confidence) citing the council `#seq`.

Full detail: `src/skills/council-agora/references/council-synthesis-protocol.md`.
