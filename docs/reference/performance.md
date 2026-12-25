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
2026-12-25. Tokens are characters / 4, for the system prompt plus the tool definitions of
the first request. OpenCode alone is 6,372.

| Agent | 2.12.0 | Now | Change |
|---|---:|---:|---:|
| `@zeus` | 13,232 | 12,332 | -7% |
| `@athena` | 10,283 | 6,832 | -34% |
| `@apollo` | 7,874 | 3,884 | -51% |
| `@brontes` | 10,368 | 7,864 | -24% |
| `@aphrodite` | 9,611 | 7,664 | -20% |
| `@demeter` | 8,991 | 6,153 | -32% |
| `@themis` | 10,636 | 7,022 | -34% |
| `@iris` | 8,310 | 5,324 | -36% |

An agent called by another one also loses the `question` tool, and `@athena` and
`@brontes` the `subagent` tool: a child neither delegates nor asks you. Without `question`
each child request is about 245 tokens smaller (o200k tokenizer). Each request stays an exact prefix of the next one, so
the provider's prompt cache keeps working; the script fails when it does not.

## Does the team earn its cost?

`bench/bin/compare.mjs` runs ten small tasks (edits, backend, screen, data, three layers at
once, investigation, review) on several setups with the same model, judges each result by
running it, and reports how many passed, the cost per task that passed, and the time.

```sh
node bench/bin/compare.mjs --model <provider/model> --max-usd 10 --arm team=. --arm single=none
```

**It calls paid models** with the account your `opencode` is signed in to, so it needs
`--max-usd` and does not start another run that could pass it; the request in flight when the
cap is reached is still charged. `--plan` lists the runs without calling anything. No result is
published here yet.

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
| `fastmcp` import per server (legacy Python) | 0.5–0.8 s | Paid once per host session at server spawn (5 servers ⇒ ~2.5–4 s of Python imports at startup); per-CALL costs are sqlite-local and fast. Startup parallelization is host-side. |
| Memory search | FTS5 (BM25) | SQLite-side keyword search with freshness decay; the vector pipeline (sqlite-vec + fastembed) is documented as not active — no embedding fallback exists, so storage shape matters (see MEMORY.md). |
| Vision deps | heavy (legacy Python only) | The legacy Python vision server needs its deps in a manual venv (`src/mcp/requirements-mcp.txt`); the Node bridge vision server needs no Python deps. |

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
