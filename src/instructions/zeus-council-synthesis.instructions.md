---
description: "Council synthesis — dispatch 2-3 specialists inline for multi-perspective decisions with precedent fast-path, evidence-weighted arbitration, recorded dissent, and Themis audit gate"
name: "Zeus Council Synthesis"
agents: [zeus]
fallback: shared
---

# INLINE COUNCIL SYNTHESIS — /pantheon

For material trade-offs, architecture, security and technology choices. Before dispatching, open the `council-agora` skill and `src/skills/council-agora/references/council-synthesis-protocol.md`: they hold the channel, rebuttal and arbitration steps. These rules always apply:

1. 2–3 agents with independent first-round briefs, each answer posted as `#seq` on `pantheon_board(action="channel", channel="council", threadId="<slug>")`.
2. Evidence decides (`file:line` or command output), never the count of votes: consensus is a decision mechanism, never evidence. Same-model agents are one vote.
3. A conflict of fact gets one targeted rebuttal, however many positions agree. Agreement without a new fact is not consensus.
4. You judge, you do not vote: Domain Authority Precedence, then evidence weight, then the user. Overriding an evidenced majority records the dissent and its `#seq`.
5. Converge with `tag="consensus"` (`[consensus]`) and `replyToSeq`. A `[deadlock]` goes to the Cockpit Attention Queue and to the user as 2–3 options through the native `question` tool.
6. Synthesis: Specialist Perspectives, Agreements, Divergences & Arbitration, Recommendation & Action Checklist (`agreement_rate` descriptive only). `@themis` audits it against the raw responses.
7. Did the rebuttal change any position? If not, next time prefer 1 specialist + 1 verifier.
