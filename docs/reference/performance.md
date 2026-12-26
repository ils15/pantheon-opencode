# Performance and tuning

Measured costs of the orchestration layer and the knobs that change them.
Nothing here changes security semantics; every gate keeps its default.

## Where the time goes

| Cost | Status | Notes |
|---|---|---|
| Secret scan per tool call | **in-process since beta.8** | Was one `bash` spawn per tool call (`scan-secrets.sh`); now pattern matching inside the plugin (`v2-hook-engine.ts`), same exit-code contract and fail-closed classifier. |
| Delegation audit per dispatch | **in-process since beta.8** | The start/stop bash scripts (which also spawned `python3` each) now write the same `delegations.log` JSON lines directly. |
| Post-write formatting | spawns only when applicable | `format-multi-language.sh` runs only for `edit`/`write`/`hashline_edit` on formattable extensions (and `bash`); every other tool call skips it. |
| Prompt admission hook | cheap | Local deterministic selection (routing.yml parsed once per process), P1/P2 shadow records in memory. |
| Compaction hook | shadow | Observes the carrier; injects nothing. |
| Type check after an edit | up to 6 s, once | `tsc` runs on the edited file's project with a cache in `~/.cache/pantheon/tsc`. On this repository with TypeScript 5.9: 5.9 s cold, 3.5 s after. When a project does not finish in 6 s, its checks pause while one run fills the cache in the background. |

## What each request carries

Measured on OpenCode 2.6.7 with `node bench/bin/context-cost.mjs --bin <opencode>`, on
2026-12-26. Tokens are characters / 4, for the system prompt plus the tool definitions of
the first request. OpenCode alone is 6,372.

| Agent | 2.12.0 | Now | Change |
|---|---:|---:|---:|
| `@zeus` | 13,232 | 7,877 | -40% |
| `@athena` | 10,283 | 4,375 | -57% |
| `@apollo` | 7,874 | 3,368 | -57% |
| `@brontes` | 10,368 | 5,391 | -48% |
| `@aphrodite` | 9,611 | 5,881 | -39% |
| `@demeter` | 8,991 | 4,790 | -47% |
| `@themis` | 10,636 | 4,118 | -61% |
| `@iris` | 8,310 | 4,699 | -43% |

An agent called by another one also loses the `question` tool, and `@athena` and
`@brontes` the `subagent` tool: a child neither delegates nor asks you. Without `question`
each child request is about 245 tokens smaller (o200k tokenizer). Each request stays an exact prefix of the next one, so
the provider's prompt cache keeps working; the script fails when it does not.

## Does the team earn its cost?

`bench/bin/compare.mjs` runs a set of tasks on several setups with the same model, judges each result by
running it, and reports how many passed, the cost per task that passed, and the time.

```sh
node bench/bin/compare.mjs --model <provider/model> --max-usd 10 --arm team=. --arm single=none
```

**It calls paid models** with the account your `opencode` is signed in to, so it needs
`--max-usd` and does not start another run that could pass it; the request in flight when the
cap is reached is still charged. `--plan` lists the runs without calling anything.

### `@zeus` does the work (2.13)

December 26, 2026, DeepSeek V4.1 Flash on OpenCode Go, at the model's list price. Twelve
scenarios written by someone who had not seen the prompts, kept aside until the prompts were
frozen; three runs each, one of them four.

| Setup | Passed | Cost per task that passed | Mean time |
|---|---:|---:|---:|
| `@zeus` only coordinates (before) | 35 of 37 | US$ 0.0191 | 132 s |
| `@zeus` does it, `@themis` reviews risky changes (default) | 35 of 37 | US$ 0.0123 | 99 s |
| `@zeus` does it and reads risky changes again (`review: "self"`) | 35 of 37 | US$ 0.0115 | 91 s |
| One agent, OpenCode's `build` without Pantheon | 33 of 36 | US$ 0.0111 | 80 s |

Against the old way, the default costs 36% less per task that passed (95% interval per run: 20%
to 50% less). The mean time is 25% lower, with an interval from 47% less to 7% more, so it is
not settled. The default and `self` are 7% apart, within chance.

`@themis` was called in all 7 runs whose change needed a review, against 2 of 7 before. Two
judges read 42 changes to data, APIs and access without knowing the setup, counting only defects
they reproduced: no serious one in the two scenarios of this test, in any setup; in four larger
tasks used for tuning, four in seven changes reviewed by `@themis` and two in seven read again by
`@zeus`. The writer and the reviewer ran on the same model.

Almost every setup passed almost everything, so this measures cost and not who gets more right.
The largest project had 32 files, no task took hours, and only one model was tested. The study,
in Portuguese, is in
[`docs/research/2026-12-26-prompts`](https://github.com/ils15/pantheon-opencode/blob/main/docs/research/2026-12-26-prompts/README.md).

### The team on small tasks (before)

The same day and model, ten small tasks (edits, backend, screen, data, three layers at once,
investigation, review), five runs each, when `@zeus` handed out all the work:

| Setup | Passed | Cost per task that passed | Mean time |
|---|---:|---:|---:|
| One agent, OpenCode's `build` without Pantheon | 45 of 50 | US$ 0.0024 | 16 s |
| Pantheon's team, starting at `@zeus` | 45 of 50 | US$ 0.0071 | 42 s |
| The same team with prompts 32% to 46% shorter | 45 of 50 | US$ 0.0105 | 64 s |

**On small tasks the team did not get more right, and cost about three times as much.** All three
setups failed every run of the same task, a migration that has to be undone exactly. This is the
result that led to `@zeus` doing the work.

Those shorter prompts were not adopted. The rule, set before the runs, was at most 10% more per
task that passed; they cost 48% more (95% interval: 28% to 71%). Fixed text is cheap here because
the provider caches it, and almost all the difference is `@themis`: the shorter `@zeus` called
her 21 times in 50 runs, the one of that day never did, although its prompt asked for a review when stored
data or an API changes. In a separate run of five tasks, four of that kind, that prompt
with that call working passed 20 of 20, as it does without it, and cost twice as much.

What this does not show: how other models behave, long or multi-session work, large repositories,
or whether a review finds what a hidden test misses. Fifty runs per setup cannot show a small
difference in how many pass. The shorter prompts were adjusted between two earlier rounds, and
the table is the last one.

## What a read returns

An agent gets the page OpenCode returns: up to 2,000 lines or 50 KB, with the offset to
continue from. Until 2.12.0 Pantheon cut any `read` of more than 200 lines to 60, so a longer
file took several calls, and each call sends the whole conversation again. `@brontes` reading four
files in full (902 lines), on the mock model: 9 requests and 127,915 input tokens before, 5
and 68,655 now, 46% less.

To cut more than OpenCode does, add a `context_sandbox` block to the plugin's options, for
example `{ "context_sandbox": { "limits": { "webfetch": { "maxChars": 20000, "keepHead": 20000 } } } }`.
Writing the block also turns on the stricter defaults for the tools it does not name.

Skill stacking is the intended lever: `pantheon_jev_decide` `mode: "skills"`
picks what to load per task instead of carrying everything always.

## Decision latency

- Obvious route → dispatch directly (no decision call).
- Ambiguous route/skill stack → one typed `pantheon_jev_decide` call
  (consent- and budget-gated) instead of open-ended orchestrator reasoning.
- Model tiers: phase reviews on the flash tier; the pro tier reserved for the
  final gate (`routing.yml`).

## MCP servers (measured)

| Cost | Number | Note |
| --- | --- | --- |
| Each registered server | about 52 MB of memory | One Node process per entry (measured on Node 26.4, Linux). |
| Memory search | FTS5 (BM25) | SQLite-side keyword search with freshness decay; the vector pipeline (sqlite-vec + fastembed) is documented as not active — no embedding fallback exists, so storage shape matters (see MEMORY.md). |

Improvement queue (deliberately not done): an embeddings pipeline for memory
(needs model + storage decisions), and host-side server warm-start. Neither is
a per-call latency problem today.

## Skill discovery (shipped)

`pantheon_skill_search` is registered and shipped
(`src/pantheon/skill-search-tool.ts`): it searches local installed skills plus
the Anthropic catalog, skills.sh, and GitHub sources, returning provenance for
each candidate; the install decision stays with the user. Design background —
tiers, Jev's role, and the consent surface — is in
[Skill search design](skill-search-design.md).

## Context growth (long sessions)

The deterministic context pruner exists but is **off by default** (per-request
pruning invalidates the provider prompt cache; enabling it trades cache hits
for smaller payloads). Enable explicitly when sessions routinely outgrow the
window; compaction remains the host's own mechanism.
