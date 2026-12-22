---
name: council-agora
description: "Structured #seq council synthesis, targeted rebuttals, and swarm board handoffs. Use for /pantheon Agora councils, peer handoffs, and ephemeral slice workers."
---

# Council Agora & Swarm Board

Protocol for `#seq`-indexed council deliberations, targeted rebuttals, peer verifier handoffs, and ephemeral operation workers on `pantheon_board`.

The full inline-council contract — dispatch steps, confidence validation, evidence weighting, agreement-rate derivation (descriptive only), domain map, and the user-facing output template — is the single source of truth in [`references/council-synthesis-protocol.md`](references/council-synthesis-protocol.md). The Zeus prompt carries only the always-on rules and points here.

## 1. Council Channel & Round 1 (Independent Positions)

1. Open a council thread before dispatching specialists:
   `pantheon_board(action="channel", channel="council", threadId="<slug>", goal="<question>")`
2. Dispatch 2–3 domain specialists with **independent** briefs (do not share peer responses in Round 1; require `agreement_signals` omitted or `none`).
3. Record each returned `## specialist_response` onto the board to assign monotonic `#seq` IDs:
   `pantheon_board(action="post", channel="council", threadId="<slug>", from="<agent>", tag="note", body="<summary>")`

## 2. Evidence Weight & Targeted `#seq` Rebuttal

- The decision signal is the per-position count of falsifiable claims carrying `file:line` or a command with its output; an assertion without reproducible evidence weighs less.
- `agreement_rate = agreeing_pairs / total_comparable_pairs` (`n*(n-1)/2` per comparable issue; exclude issues with `< 2` positions; never trigger rebuttal from an indeterminate zero denominator) is a **descriptive statistic**, never the gate. Harmony is not correctness.
- Count one vote per **model**, not per agent: same-model specialists are one vote (`suggested_model`, `src/agents/roster.json`); prefer positions whose model differs from the judge's.
- Resolve divergences by **Domain Authority Precedence** (`@themis`, `@demeter`, `@aphrodite`, `spawn_ephemeral` role `infra-ci`, `@brontes`, `@athena`), then **evidence weight**, then **JEV Arbitration** (`pantheon_jev_decide`). Zeus judges and does not participate.
- A factual conflict between positions MUST escalate to **one targeted rebuttal round however many positions agree**, citing visible Round 1 `#seq` IDs:
  - Every rebuttal carries **new evidence**; a reply that only restates or agrees is invalid and contributes nothing.
  - Each rebuttal states in one line what evidence would change its position. Agreement without a new fact is not consensus.
  - Specialists cite peer `#seq` via `replyToSeq` / `@agent #seq` and declare `[consensus]` or `[deadlock]`.
- When the synthesis contradicts an evidenced position, record explicit **dissent** with the contradicting `#seq` and the reason — an override is never silent.

## 3. Convergence (`[consensus]` / `[deadlock]`)

| Outcome | Board Action | Next Step |
|---|---|---|
| `[consensus]` | `pantheon_board(action="post", channel="council", threadId="<slug>", tag="consensus", replyToSeq=<seq>, body="...")` | Emit synthesis + `@themis` audit gate |
| `[deadlock]` | `pantheon_board(action="post", channel="council", threadId="<slug>", tag="deadlock", replyToSeq=<seq>, body="...")` | Surfaces in Cockpit Attention Queue as `decision`; escalate 2–3 concrete options via native `question` tool |

## 4. Peer Handoffs & Ephemeral Operation Workers

- **Peer Handoffs:** Cite the preceding `#seq` via `replyToSeq` and `@mention` only the next peer (e.g. implementer -> `@themis` verifier); tag `@zeus` only on `[done]` or `[blocker]`.
- **Watchdog Awareness:** Check `pantheon_board(action="status")` or `pantheon_board(action="read", tag="alert")` when `swarm:stall:detected` fires (`[alert]` from `watchdog`).
- **Ephemeral Slice Workers:** Use `pantheon_step_ledger(action="spawn_ephemeral", stepKey=..., role=..., baseAgent=...)` for short-lived isolated worktree slices; it posts `[claim]` / `[done]` / `[blocker]` `#seq` slots and cleans up sub-sessions and `.pantheon-worktrees/` automatically without writing `.opencode/agents/`.

## Routing

| Action / trigger | Reference |
|---|---|
| Needing the full inline-council contract: dispatch steps, confidence validation, evidence weighting and model votes, arbitration order, agreement-rate derivation (descriptive only), domain-authority map, and the user-facing output template with dissent and council metric | [references/council-synthesis-protocol.md](references/council-synthesis-protocol.md) |

A missing reference interrupts the action — read nothing in its place, never improvise from memory.
