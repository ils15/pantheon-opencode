---
description: "Dispatch a question to 2-3 specialist agents via inline Zeus council"
agent: zeus
---
# /pantheon — Council Synthesis

**What:** Dispatches an architectural or high-impact question to 2-3 specialist agents **in parallel**, then synthesizes their perspectives into an assertive, actionable decision with resolved divergences.
**Usage:** `/pantheon <question>` (add `--research` for a 30s Apollo pre-scan)
**When:** Architecture trade-offs, technology selection, security reviews, multi-stakeholder decisions. (Never for routine fixes or single-file edits — use Fast-Track instead).
**Returns:** Structured synthesis with decisive recommendation, confidence level, and clear arbitration.

### Execution & Arbitration:
- **Parallel Round 1 (`pantheon_board` Agora):** Open `pantheon_board(action="channel", channel="council", threadId=..., goal=...)`, dispatch 2-3 specialists in a single turn with independent briefs, and record each `## specialist_response` as a `#seq`-indexed board slot (`agreement_signals` omitted or `none` in Round 1).
- **Assertive Arbitration:** Divergences are resolved via **Domain Authority Precedence** (Themis for Security/Auth vetoes, Demeter for DB/Persistence, Aphrodite for UI/A11y, Brontes for Backend/API/Infra, Athena for Modularity) or **JEV Multi-Criteria Decision** (`pantheon_jev_decide`).
- **Targeted `#seq` Rebuttal & Convergence:** A factual conflict between positions triggers 1 targeted `@agent #seq` rebuttal (`replyToSeq`) requiring `[consensus]` or `[deadlock]` **however many positions agree** — agreeing without new evidence is not consensus. Every rebuttal carries new evidence plus one line on what would change its position; restating or agreeing is invalid. Post `[consensus]` to close or `[deadlock]` to escalate 2-3 options via native `question`.
- **Evidence-weighted arbitration:** the decision signal is falsifiable claims carrying `file:line` or command output, one vote per model. Domain Authority → evidence weight → the user; Zeus judges and does not participate, and dissent against an evidenced position is recorded with its `#seq` and reason.

Dispatch, specialist selection, and synthesis follow the canonical `## Zeus Council Synthesis` protocol (`skill: council-agora`). Send ALL Round 1 specialist calls in a single message; each specialist returns the `## specialist_response` structure from `## Agent Return Format`.

## Question:
$ARGUMENTS
