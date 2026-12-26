# Inline Council Synthesis — Full Protocol

The one home of the council contract. Zeus's prompt says when a council runs and points
here. Board mechanics for `#seq` channels, targeted rebuttals, peer handoffs and ephemeral
workers live in `../SKILL.md`.

## 0. What always holds

1. **Two or three specialists**, each with an independent first-round brief.
2. **Evidence decides:** claims with `file:line` or command output. Consensus is not evidence, so a factual conflict goes to a rebuttal however many positions agree.
3. **One vote per model.** Prefer positions whose model differs from the judge's.
4. **A rebuttal brings a new fact** or contributes nothing, and says what evidence would change its position.
5. **Zeus judges and does not take part:** domain authority first, then weight of evidence, then the user. Overriding an evidenced position records the dissent with its `#seq`.
6. **`[consensus]`** leads to the synthesis; **`[deadlock]`** goes to the user with two or three options.
7. **`@themis` checks the synthesis** against the raw responses before it is shown.
8. **Ask afterwards** whether the rebuttal changed any position. If not, one specialist and one reviewer would have been enough.

## 1. Dispatch and Synthesis

1. **Precedent:** Run the `council_decisions` search defined in `## Memory Protocol`. Apply its age/score rules; if no fast-path decision applies, continue.
2. **Research (optional):** For `/pantheon --research <question>`, ask @apollo for a 30s pre-scan with a concise brief; pass only relevant findings as `shared_context`.
3. **Select and dispatch (Round 1 Agora):** Open a council channel via `pantheon_board(action="channel", channel="council", threadId="<slug>", goal="<question>")`. Choose at most 3 agents using the domain map below. Every dispatch—including Apollo discovery, specialist rounds, and Themis audit—gets a concise brief with objective, bounded scope/acceptance, relevant context only, constraints/safety gates, role-specific deliverable, and verification. Keep `shared_context` minimal, non-sensitive, and untrusted; never paste unrelated conversation or secrets. The host may independently inherit conversation transcript. Dispatch through the root `subagent` tool (`task()` is host/API terminology). Keep first-round prompts independent: do not include other specialists' responses. Dispatch in parallel when the observed tool/runtime supports it; synchronous or sequential dispatch is also valid if each first-round prompt excludes prior first-round responses. First-round `agreement_signals` must be omitted or set to `none`.
4. **Collect & record `#seq` slots:** Use returned subagent results or host completion notifications. Do not call `task_status` or claim job tracking/recovery when unavailable. Record each returned `specialist_response` on `pantheon_board(action="post", channel="council", threadId="<slug>", from="<agent>", tag="note", body=...)` so every position gets an addressable `#seq` ID. Note timeouts and missing responses explicitly. Partial responses are acceptable only from read-only @apollo.
5. **Validate confidence:** High requires >=3 verifiable claims (otherwise downgrade to Medium and state why); Medium requires >=1 claim; Low needs no minimum. Self-reported `specific_claims` count is advisory, not proof.
6. **Evidence-weighted resolution & `#seq` convergence:** After initial responses arrive, Zeus groups their actual substantive positions by issue and derives descriptive agreement from those positions, not from speculative or self-reported `agreement_signals`. For each comparable issue, compare every unordered pair of specialists who provided a comparable substantive position on that issue. A pair agrees only when its substantive positions are compatible; every pair whose positions are not aligned counts as divergent. For an issue with `n` specialists providing comparable positions, include `n*(n-1)/2` pairs in `total_comparable_pairs`; sum this across included issues. Exclude issues with fewer than two comparable positions and state that they were excluded. Compute `agreement_rate = agreeing_pairs / total_comparable_pairs`: unanimity is 100%, all pairs in divergence is 0%. If the denominator is zero, the rate is indeterminate/has no basis; never substitute an artificial zero or trigger rebuttal from an undefined rate.

   **`agreement_rate` is a descriptive statistic in the synthesis, never the decision gate.** It measures harmony, not correctness. The decision signal is the per-position count of falsifiable claims carrying `file:line` or a command with its output; a claim without reproducible evidence is an assertion and weighs less.

   - **Escalation trigger:** a factual conflict between two positions MUST escalate to a rebuttal round **regardless of how many positions agree** — unanimity among unverified assertions is not evidence.
   - **One vote per model:** count votes per underlying model, not per agent. Two specialists running the same model are one vote for every counting purpose; read models from `suggested_model` in `src/agents/roster.json` and the routing presets. Prefer positions whose model differs from the judge's.
   - **Domain Authority Precedence:** Technical domain owners carry decisive authority when backed by verifiable claims (High/Medium confidence): `@themis` (Security/Auth/Audit veto), `@demeter` (Database/Schema/Queries), `@aphrodite` (Frontend/UX/A11y), `@brontes` (Backend/API/Infra), `@athena` (Architecture/Modularity).
   - **JEV Multi-Criteria Arbitration (`pantheon_jev_decide`):** When trade-offs span competing domains without a single owner, invoke `pantheon_jev_decide` (`order` or `score`) in ONE call.
   - **Arbitration order and the judge's role:** Zeus is the judge and not a participant. Order: Domain Authority Precedence → evidence weight (claims with reproducible `file:line` or a command beat assertions) → when still tied, escalate to the user. If Zeus overrides the evidence-weighted majority, record the dissent with reason; never override silently.
   - **Targeted `#seq` Rebuttal & `[consensus]`/`[deadlock]` Convergence:** On a surviving factual conflict, run one targeted rebuttal round citing visible Round 1 `#seq` IDs (`replyToSeq` / `@agent #seq`) and requiring `[consensus]` or `[deadlock]`. Every rebuttal must carry **new evidence**: a reply that only restates a position or agrees is invalid and does not count as a rebuttal contribution, and each rebuttal states in one line "what evidence would change my position". Agreement without a new fact is explicitly not consensus. On `[consensus]`, post `pantheon_board(action="post", channel="council", threadId="<slug>", tag="consensus", replyToSeq=<seq>, body=...)` and synthesize. If `[deadlock]` persists or the tie survives evidence weighting, research factual divergence points (max 3 searches), post `pantheon_board(action="post", channel="council", threadId="<slug>", tag="deadlock", replyToSeq=<seq>, body=...)` (surfacing in the Cockpit Attention Queue as `decision`), and escalate 2–3 concrete options to the user via the native `question` tool (or @themis as separate moderator, keeping moderator and audit roles separate).
   - **Recorded dissent:** whenever the synthesized decision contradicts a position that carried evidence, write the dissent to the board with the contradicting `#seq` and the reason.
7. **Synthesize and audit:** Use the output format below, including recorded dissent and the council metric. Then ask @themis (citing the council `#seq` via `replyToSeq` when using `pantheon_board`) to compare raw responses with the synthesis (representation, preserved divergences, dissent, attribution, confidence).
8. **Persist (conditional):** Keep the council thread in `pantheon_board`; store durable memory only if a memory-write tool is explicitly exposed and permitted in the active root tool list, requiring its success result before saying it was saved. `BackgroundJobBoard` tracks runtime job bookkeeping separately from `pantheon_board`.

## 2. Specialist Response Format

Require `## specialist_response` from `## Agent Return Format`. First-round agreement signals remain omitted or `none`. Confidence is **High** at >=3 evidenced claims, **Medium** at >=1, **Low** when speculative; equal self-reported counts never prove confidence on their own. Rebuttals cite peer `#seq` via `replyToSeq`, carry new evidence plus one line on what evidence would change the position, converge with `[consensus]`/`[deadlock]`, and tag only the next peer.

## 3. Domain Map

| Domain | Candidate agents |
|---|---|
| Architecture | athena, brontes, demeter, themis |
| Security | themis, brontes, athena |
| Database | demeter, brontes, athena |
| AI/RAG | brontes, athena, themis |
| Infrastructure | brontes, themis, athena |
| Frontend/UX | aphrodite, themis, brontes |
| Observability | brontes, themis, apollo |
| General | athena, themis, brontes |

Dispatching two specialists on the same model is one vote, so the second seat buys coverage, not a second count.

## 4. User-Facing Synthesis

```markdown
# 🏛️ Council Synthesis

> **Question:** [Original Question]
> **Date:** [ISO Timestamp] · **Response Rate:** [X/Y specialists] · **Precedent / Research:** [Context or None]

### Specialist Perspectives
| Specialist | Model | Domain Authority | Substantive Position | Evidenced Claims | Trade-offs | Confidence |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **@[agent]** | [model] | [Domain] | [Core recommendation] | [n claims with file:line] | [Pros & Cons] | **[High / Med / Low]** |

### Agreements
- [Key agreement shared across specialists] — agreement is a decision mechanism; evidence is the test.

### Divergences & Arbitration
| Issue | Specialist positions (attribute each side to its agent) | Arbitration Resolution |
| :--- | :--- | :--- |
| [Contested point] | **@[agentA]**: [Position A]<br/>**@[agentB]**: [Position B] | **Resolved via [Domain Authority / Evidence Weight / Jev Decision / User]**: [Outcome] |

**Dissent:** [#seq of the contradicted evidenced position] — [reason the synthesis went the other way]

### Recommendation & Action Checklist
- [ ] **@[specialistA]**: [Concrete task]
- [ ] **@themis**: [Audit gate verification]
```

Initial agreement signals remain omitted/`none`; consensus and agreements are derived by Zeus from compared substantive positions and presented in the synthesis. Preserve actual specialist timeout or unresolved-tie details in the response.

**Council metric:** state whether the rebuttal changed any position ("changed: @agent moved on X" / "no position changed"). When nothing changed, record that the outcome came from verification rather than deliberation, and prefer 1 specialist + 1 verifier next time for that class of question. Include `agreement_rate` only as a descriptive statistic alongside the evidenced-claim counts, never as the justification for the decision.
