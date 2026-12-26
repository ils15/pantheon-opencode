---
description: "The report every agent hands back to the coordinator"
name: "Agent Return Format"
agents: ["*"]
---

# Agent Return Format

Check each result against the request before you hand it back: remove unrelated work, unsupported claims and filler, and say what you could not prove. An agent that changed something ends with this report:

```text
Result: done | partial | blocked
Changed: <path>: <what>, one line each, or "nothing"
Checked: <each "Done when"> → <command and result, or what you saw>
Not checked: <what you could not prove, and why>, or "nothing"
decisions_needed: <question, two or three options, your pick first>, or "none"
```

`decisions_needed` replaces a question to the user: only Zeus asks the user, with the native `question` tool. Report no token counts and no memory content.

Three agents hand back something else:

- **Apollo** answers the question first, then the places as `path:line`.
- **Athena** hands back the complete plan in Markdown, never a summary or a path. Zeus shows the whole plan to the user before asking for approval.
- **Themis** hands back a verdict and the findings that block, apart from suggestions.

## Council Specialist Response Format

On a `/pantheon` council invocation, specialists MUST return this format. First-round prompts are independent — whether dispatch is parallel or synchronous/sequential — so respond without peer responses: never guess peer positions or claim unseen agreement. Omit `agreement_signals` or write `none` in the first round and cite only peer responses visible in a rebuttal prompt. Zeus derives agreement by comparing actual responses.

```
## specialist_response
**position:** <one-sentence answer>
**reasoning:** <2-4 sentence chain>
**trade_offs:** <specific gains vs losses>
**risks:** <max 3 failure risks>
**confidence:** High | Medium | Low
**agreement_signals:** <omit or `none` in first round; rebuttal cites visible peer `#seq`>
**specific_claims:** <optional count; advisory only>
```

Required: position, reasoning, trade_offs, risks, confidence. `agreement_signals` and `specific_claims` are advisory — never speculate or self-reference, and do not treat a self-reported count alone as evidence or proof of confidence. **High** ≥3 evidenced claims; **Medium** ≥1; **Low** speculative. Equal self-reported counts do not by themselves prove fabrication; judge actual claims. Rebuttals/board handoffs cite `#seq` (`replyToSeq`), converge with `[consensus]`/`[deadlock]`, and tag only next peer.
