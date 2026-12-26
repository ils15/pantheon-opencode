# Native Decisions (decision models)

A decision model does not write text. It gets a short question with fixed
answers and gives back a probability, a pick or a score, in a fraction of a
second. Jev is one of them; Gemini Decision and GPT-6 Luna Decision are others.
Pantheon treats them all the same way: same questions, same limits, same reading
of the answer. In settings files and tool names the word `jev` stays
(`opencode-go-jev`, `pantheon_jev_decide`, `gate-jev-review-check`), so that what
you already saved keeps working. It does not tie anything to that model.

## Where they work

- **In Pantheon:** with OpenCode 2.2 or newer and a model picked in
  `/pantheon-settings`, tab **Decisions**. Nothing is asked until you pick one.
- **The review check** also needs the host's hook for the end of a turn, in the
  plugin API since 2.2.1. We tested it on 2.6.0 and 2.6.7. On a host without it
  only the tool works; on a host without decisions, neither does.
- **From three services:** OpenCode Go, OpenRouter and OpenCode, with the login or
  key you already have there. [Which ones we tried](#what-we-measured) is below.

## How they are used

| When | Who asks | What it changes |
| --- | --- | --- |
| Before `@zeus` answers, when files changed and no fixed rule asked for a review | Pantheon, by itself | A clear yes brings the `REVIEW DUE` notice |
| `@zeus` hesitates over a small choice: which skill, which agent, which of a few options, whether a claim holds | `@zeus`, with `pantheon_jev_decide`, when it thinks it helps | Nothing by itself: the answer is advice |
| A [council](../guides/council.md) still disagrees after weighing the evidence | `@zeus`, with the same tool, because the council's instructions say so | Nothing by itself: the answer is advice |

Only the first one happens without an agent choosing it. No answer runs a tool,
calls an agent, changes a permission or skips a review.

The hook that runs on every prompt is local: it calls no model and sends nothing.

## The review check (2.13.1)

Fixed rules already ask for a review when a change touches stored data, an API,
access or secrets. A change outside those rules can still be risky: a price, a
retry, a file that gets deleted. With decisions on, Pantheon asks the decision
model one yes or no question about it, once per message of yours, just before
`@zeus` answers.

- **What is sent:** the names of the changed files and the changed lines, up to
  8,000 characters. A line that looks like a secret is left out, and a file made
  for secrets (`.env`, keys) goes by name only. Tests, docs, styles and images
  are not sent.
- **What a yes does:** above 65%, `@zeus` gets the same `REVIEW DUE` notice as for
  the fixed rules, with the reason "the decision assistant sees a risk".
- **What it can never do:** skip a review, block or change anything. Off,
  refused, over the limit, slower than 8 seconds or unsure all mean the same: the
  change goes on as it would without it. (You are waiting for the answer then; a
  question that `@zeus` asks with the tool may take up to 15 seconds.)
- **Turning only this off:** `/pantheon-settings`, **Assistant review check**, or
  `{ "gate-jev-review-check": { "action": "disable" } }` in
  `.pantheon/overrides.json`.

Each answer is listed in the cockpit, page of diagnostics, under the decision
receipts.

## Setup and decision models

Decision models are **not chat models**: they do not appear in `opencode models`.
Pantheon reads your choice from its own config and never maps or switches a
provider on your behalf.

| Service | Config id | Models in the list | Login | What the host is asked for |
| --- | --- | --- | --- | --- |
| OpenCode Go | `opencode-go-jev` | `gemini-decision-2` (first in the list), `gemini-decision-1`, `jev-1.16`, `jev-1.14`, `gpt-6-luna-decision` | OpenCode Go | `{ providerID: "opencode-go", id: "<model>" }` |
| OpenRouter | `openrouter-jev` | `typesafe/jev-1.16` (first in the list), `typesafe/jev-1.14`, `typesafe/jev-1.13`, `~typesafe/jev-latest`, `google/gemini-decision-2`, `liquid/d1.3-ultra`, `liquid/d1.3`, `perplexity/pplx-decider-v1.3:free`, `openai/gpt-6-luna-decisions` | OpenRouter credits (`OPENROUTER_API_KEY`, or `/connect`) | `{ providerID: "openrouter", id: "<model>" }` |
| OpenCode | `opencode-console-jev` | `jev-1.13-free` (first in the list, free), `jev-1.16`, `jev-1.14`, `jev-1.13`, `gemini-decision-2`, `gemini-decision-1`, `gpt-6-luna-decision` | OpenCode | `{ providerID: "opencode", id: "<model>" }` |

The list is a suggestion. A decision model that is not in it works too, if the
service has it: write its id in the config file, or use `setup-model`.

### What we measured

On December 26, 2026 we asked the five models of OpenCode Go the same 21 questions,
three times each, about the code of our [bakery test](../gains/bakery.md): 16 times
"does this change need a review?", plus choices and scores. The right answers were
written down before.

| Model | Risky changes it caught, of 21 | False alarms, of 24 | Usual time | Longest | List price of a question |
| --- | --- | --- | --- | --- | --- |
| `gemini-decision-2` | 21 | 0 | 0.18 s | 0.61 s | US$ 0.00007 |
| `gemini-decision-1` | 21 | 0 | 0.30 s | 0.50 s | US$ 0.00007 |
| `jev-1.16` | 18 | 0 | 0.15 s | 0.53 s | US$ 0.00002 |
| `jev-1.14` | 18 | 0 | 0.14 s | 0.43 s | US$ 0.00003 |
| `gpt-6-luna-decision` | 15 | 0 | 0.20 s | 0.77 s | US$ 0.00005 |

Both Jevs missed a price sent a hundred times too high; `gpt-6-luna-decision` missed
that and a queue that could lose orders. That is why `gemini-decision-2` comes first
for OpenCode Go. It is a small test: seven risky changes, one project, our own
labels. One change we could not call right or wrong is left out of the count.

The same day we ran all five inside Pantheon on OpenCode 2.6.7, in small jobs with a
real chat model. The review check asked about a new discount and four of them said yes
(91% to 98%), so `@themis` was called; asked about a new greeting, two of them said no
(2% and 3%). `jev-1.16` said no to a new page. Through the tool, `gemini-decision-2` and
`gpt-6-luna-decision` picked the storage for a small shop. Every answer came in less
than 0.3 seconds.

Not tested: every model through OpenRouter, and through OpenCode the ones other
than Jev 1.13 and 1.14. We had no login there. They get the same request and their
answer is read the same way, but we have not seen it.

The simplest way is `/pantheon-settings` → **Decisions**: picking a model turns it on, with a limit of
US$ 5 a month and US$ 0.10 a question, which you change in **Autonomy**. A new month opens by itself.

From a clone of the repository, `node scripts/decision-router.mjs` also manages configuration, caps, period rollover, holds, and diagnostics:
- `setup-model <provider>/<model> --monthly-usd N --per-decision-usd N`: configures selection, enablement, consent, caps, and period in one step, and runs a credential preflight warning if the required env var is `UNSET`.
- `doctor` / `status`: read-only diagnosis including `Credential: <ENV_VAR>=SET|UNSET` and period-mismatch warnings.
- `period rollover` (or `period confirm --current YYYY-MM --next YYYY-MM`): opens a UTC accounting month by hand.
- `holds release --prior-periods --reason "<why>"`: archives and releases unresolved holds from closed prior months.

State lives in
`~/.config/pantheon/decision-router.json` (mode `0600`) and the admission ledger
in `~/.local/state/pantheon/decision-budget.sqlite`.

### Container & JupyterHub Environments

When running in containerized environments (such as JupyterHub, Docker, Kubernetes, or HPC clusters) where `$HOME` or ancestor directories are group-writable (e.g. `/home/jovyan` with mode `2775 root:users`):
- Pantheon automatically detects JupyterHub (`JUPYTERHUB_USER`, `JUPYTER_IMAGE`) and Kubernetes environments to permit group-writable ancestor directories.
- In custom containers or environments, export `PANTHEON_ALLOW_GROUP_WRITABLE=1` in your container environment or shell profile to permit group-writable ancestors while keeping the private `0700`/`0600` requirements on the leaf configuration and budget ledger files.

A working native route needs all of the following in that JSON: `enabled`,
`egress_consent`, exactly one provider/model selection, caps at the
user, provider, and model levels, and an open budget period. On the first question a
missing cap gets the default above, and the current month is opened. The gate chain that consumes them is
described below.

### No entry in `opencode.json` is needed

The three providers in the table are native to OpenCode: sign in, pick the model, and that is all.
A direct TypeSafe key is not one of the choices, because Pantheon's own settings do not accept that
provider; use one of the three.

If you do define one of them yourself in `opencode.json`, point its decision models at a decision
package, such as `@opencode/ai/providers/opencode/decisions`. With a chat package OpenCode 2.6.0
refuses the question with `UnsupportedModelError`.

Who can invoke: the orchestrator (`zeus`) always; allowlisted specialists for
**explicit typed questions only** (owner/skill selection and result scoring
stay orchestrator-owned). The allowlist comes from
`PANTHEON_JEV_SPECIALIST_CALLERS` (CSV of agent ids, default empty = Zeus
only; read at plugin registration). The permission assertion and the success
output carry the real caller. Cost controls are the caps above (no defaults),
the confirmed UTC period, and the host permission kill-switch on
`decision.egress` — caps are enforced per call regardless of caller, so the
allowlist is a consent-concentration policy, not a technical boundary.

### Custom providers: `providers.<id>.discovery` and `limit.context` (OpenCode 2.6)

Pantheon does not fetch provider model lists itself. For a custom provider,
configure the host's `providers.<id>.discovery` setting in the host config
(`opencode.json`); the host discovers the gateway models and publishes them in
its model catalog (`ctx.model.list()`), which Pantheon prefers for prices,
context limits, and decision-model discovery. When the catalog is absent or
malformed, Pantheon falls back to its existing models.dev cache (24 h TTL) and
bounded refresh path.

`discovery.format` is required (no default; an unknown format fails visibly in
the host) and accepts exactly these ids:

| `discovery.format` | Host reads | Default `path` |
| --- | --- | --- |
| `openai` | OpenAI-style model list (follows `has_more` / `last_id`) | base URL path + `/models` |
| `openrouter` | OpenRouter list (also context/output limits, input modalities, tool/reasoning support, prices) | base URL path + `/models` |
| `litellm` | LiteLLM model info, or plain list when model info is unreadable | base URL path (without trailing `/v1`) + `/v1/model/info` |

`path` is optional, starts with `/`, is resolved on the `baseURL` host (a query
is allowed), and never redirects discovery to another host. Format-specific
defaults follow the table; for example `https://gw.example.com/openai/v1`
discovers `openai` at `/openai/v1/models` and `litellm` at
`/openai/v1/model/info`.

```jsonc
{
  "providers": {
    "company": {
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": { "baseURL": "https://gateway.example.com/v1" },
      "identity": "acme",
      "discovery": { "format": "openai" },
    },
  },
}
```

`providers.<id>.discovery` belongs to the host config, not to Pantheon
`routing.yml` presets; presets only choose provider/model IDs. Custom
providers without discovery can still list models explicitly under
`providers.<id>.models`.

**Context caps / `limit.context`.** Pantheon reads model limits from the host
catalog (`limit.context`, plus optional `limit.input` / `limit.output`) through
`lookupModelContextLimit()` in `src/pantheon/model-pricing.ts` and its TUI
context gauge. The host config can override a model limit with
`providers.<id>.models.<id>.limit.context`. When neither the host catalog nor
an override provides a value, Pantheon reports an unknown context window rather
than inventing a fixed one; the host 2.6 auto-compaction caps
(`limit.context`, provider opt-outs) remain host-owned.

## The explicit `pantheon_jev_decide` tool

Registered only when the host exposes BOTH the model catalog
(`ctx.model.list`) and the native Decisions API. Execution requires the host
tool context to identify the caller as Zeus, and runs this gate chain in
order — every failure is a bounded refusal JSON, never a retry:

1. **Config gate** — the user-level decision-router config must be `enabled`
   with `egress_consent: true`.
2. **Route gate** — the selection (explicit, or auto with exactly one eligible
   candidate) must resolve to a native route through the frozen provider
   table. The host chat catalog is deliberately NOT consulted (decision
   models are not chat models); an unknown model surfaces as the host's own
   call error. Direct OpenAI has no native route and is never substituted.
3. **Budget gate** — the ledger must admit a reservation (confirmed period,
   positive monthly and per-decision caps). Failures surface typed `reasonCode`s
   (`PERIOD_MISMATCH`, `PERIOD_UNCONFIRMED`, `NO_CAP`, `PER_DECISION_CAP_EXCEEDED`,
   `MONTHLY_CAP_EXCEEDED`, `BUDGET_FROZEN`) with `detail` and a CLI `hint`,
   instead of a generic `NO_ELIGIBLE_CANDIDATE`. The reservation is taken before
   the call. When the provider refuses the call (an error status, an unknown
   model) nothing was charged and the reservation is released. It stays held only
   when the call may have been charged: no answer in 15 seconds, or an answer
   that cannot be read. An answer that arrives late still settles it.
4. **Permission kill-switch** — `ctx.permission.assert` on `decision.egress`
   with the logical resource `pantheon-native-decisions://<providerID>/<id>`;
   a throw or explicit denial stops the call.
5. **Payload preparer** — exactly one of:
   - a **preset**: `mode: "skills"` (stack skills for the state text — the
     local prefilter shortlist when it matches, the whole catalog otherwise)
     or `mode: "delegation"` (every canonical specialist except Zeus);
   - the **review mode**: `mode: "review"` (J4 output-quality scoring — shape
     metrics and named criteria in, a quality score and a needs-review flag
     out, advisory only; detailed below);
   - the **rank mode**: `mode: "rank"` (v3.1 primitive — pick the best of
     2–20 named candidates for the state; detailed below);
   - the **verify mode**: `mode: "verify"` (v3.1 primitive — check 1–4 named
     claims; detailed below); or
   - **explicit questions**: 1–4 typed questions (`choice` with 2–32 unique
     options, `score` with 2–10 unique levels, `predicate`), with bounded
     names, instructions, and descriptions.

   The forms a model writes by itself are read as the documented one:
   `schemaVersion` left out, options as plain text or under `options`, `label` or
   `name`, a `boolean` type, one `question` at the top level. What has two
   readings is refused, and every refusal carries a `hint` that says what to do.

   The request carries only the `state` text (≤ 12,000 chars) as one text
   part. No files, history, system instructions, memory, or metadata are
   added. The state text is carried verbatim — it is not a secret-scanning
   boundary.
6. **Host call** — exactly one native Decisions invocation. Transport,
   credentials, and endpoints are entirely the host's; this path contains no
   fetch.
7. **Settlement** — the host-reported `cost` (USD) and token counts mint an
   opaque reconciliation capability; absent cost is a real zero (free
   variants). Cost above the reservation freezes the buckets.
8. **Advice consumer** — answers are validated against the prepared questions
   (one per name; choices must be from the prepared options; duplicates become
   errors) and returned with `effect: 'none'`.

The tool never dispatches agents, runs skills, executes other tools, grants
permissions, or alters review gates.

## J2 skill-selection scorecard (offline harness)

The skill-selection surface — the P2 local prefilter plus the
`mode: "skills"` preset — is measured by a dated, rerunnable scorecard
(`bench/results/j2-skill-selection-scorecard-2026-11-03.md`), produced by the
offline harness `tests/pantheon/j2-skill-selection-scorecard.test.ts` with its
scenario catalog and canned-reply table in
`tests/pantheon/j2-fixtures.ts`. Every scenario runs BOTH paths: the
deterministic prefilter (`selectPantheonSkills`) and the full preset through
the real gate chain (config → consent → budget reservation → permission
kill-switch → one host call → settlement) on a sandboxed HOME, with
`globalThis.fetch` a throwing spy.

**Replies are faked offline.** Every Jev answer in the harness comes from a
canned, per-scenario table (successes, low confidence, refusals, duplicates,
out-of-pool choices, timeouts, malformed payloads) — the harness measures the
plumbing (preparation, gating, consumption, telemetry at point `J2`), not
model quality. The states are synthetic by construction and the harness
asserts injection prose planted in a state never escapes the state slot into
the option pool, the question, the advice, the permission request, or
telemetry (leak count 0), and that refusals and timeouts are handled without
retrying or throwing into the host.

**Activation gate.** This phase measures only. The gate is: shadow → 2
consecutive scorecards with the activation criterion met → then, and only
then, discuss activation as a separately reviewed change. The criterion is
deliberately not defined numerically here, and an offline scorecard proves
nothing about the live model — a live, consented, clock-bounded scorecard is
a future run.

**Question-phrasing finding.** One sentence distinguishing required vs
preferred attributes measurably doubled answer accuracy in the source
measurement (the `writing-a-jev-question` guide in the
awesome-typesafe-jev repository, where the finding originates); apply it
when phrasing or revising the `mode: "skills"` preset instructions.

## J4 output quality scoring (advisory, on demand)

A fourth consumer of the gate chain — and the first with no flag and no hook:
`pantheon_jev_decide` gains `mode: "review"`, and the review runs ONLY when
Zeus explicitly requests it after a delegation completes. That is the
reference design's (jev-dsh-decision) on-demand shape: one consented call site
(the existing tool, unchanged Zeus-only caller contract and gate chain), one
typed round-trip, no automatic observation of delegation traffic.

**The review.** The request asks TWO questions in the single round-trip: one
**score** — "quality of this delegated result against the criteria", over the
full 2..10 rubric bound — and one **predicate** (`noul`), "does this result
need human review?". The consumer reuses the tool's strict validation (name
and type must match the prepared questions, duplicates become errors);
anything else is `null`, never a guess.

**Sanitization: criteria in, content never out.** The result itself NEVER
leaves the machine — the request has no content field at all (structural, not
a scrub). The state text is a fixed bounded template over shape metrics only:
the delegate id (a canonical Pantheon agent token), the result kind
(`ok` / `empty` / `error`), the output character count, the task duration
(`na` when unknown), and the criteria count. The criteria are the ONLY free
text admitted, riding the score question's instructions: they are
caller-provided instruction strings from the tool schema (never user text),
1–120 chars each. Hostile shapes — paths and path separators, credential
assignments and key material (`password=…`, PEM headers, AWS/SDK/Git token
literals, `*.key` files), control characters, over-length — are rejected
`CRITERIA_INVALID` outright, never sanitized on the way in; any other
malformed review input is `REVIEW_INPUT_INVALID`, refused before any gate work
is spent.

**DSH hard caps, mirrored.** At most 4 criteria per review; bounded
instruction strings; exactly ONE call per review (the shared settlement
contract: no retry, no queue, fail-closed reservation); redacted errors
everywhere — refusals carry reason codes, and a failing host call surfaces the
error CLASS only (`TypeError`, `RangeError`), never host message text.

**Verdict semantics: advisory flag only.** The pure verdict
(`qualityVerdict`) is `recorded` or `flag-for-review`. An affirmative
`noul` answer is the ONE flagging condition; the flag is advisory telemetry
plus a `verdict` field in the tool output Zeus may weigh — it NEVER blocks,
retries, or alters the delegated result. A low quality score with an explicit
no-review answer records without flagging: the score is surfaced for Zeus,
not enforced. An unsure, malformed, or refused review records `na` and never
flags on a hunch.

**Telemetry.** One shadow record per review run (`point: 'J4'`,
`mode: 'shadow'`, `effect: 'none'`) with a bounded reason token —
`q-7-review-yes`, `q-na-review-na`, or a `skip-…` token for every refusal
path — into the in-memory, bounded decision telemetry collector the tool path
never reads back.

**P10 direction.** The review's score and flag are the raw material the
future P10 counselor-claims layer needs (per-counselor quality claims fed by
on-demand reviews). This release wires nothing of the council: no claim is
recorded, no counselor reads J4 records, and connecting the two is a
separately reviewed change with its own consent surface.

## Rank and verify (v3.1 primitives)

Two further tool modes on `pantheon_jev_decide` — both built after the
review-mode pattern (bounded request built before any gate work, the same
shared gate chain, the same refusal contract, the tool's strict answer
consumer) and both advisory only: `effect` stays `none`, nothing is blocked,
dispatched, or altered, and neither mode has a telemetry point (they are tool
modes, not shadow gates). Both stay orchestrator-owned: an allowlisted
specialist may ask bounded typed questions only.

### `mode: "rank"` — pick the best candidate

Input: `{ schemaVersion: 1, mode: "rank", state, candidates }` where `state`
is the usual bounded state text (≤ 12,000 chars, carried verbatim) and
`candidates` is 2–20 records `{ id, description? }` — `id` a strict bounded
token (`^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`, unique), `description` optional
bounded prose (≤ 500 chars). The request asks TWO questions in the single
round-trip: one **choice** question (`winner`) over the candidate ids, and one
**score** question (`fit`, the 2..10 rubric bound) rating the winner's fit.
The tool returns `{ winner, winnerFit }` (each `null` when the answer is
missing, mistyped, duplicated, or an error) plus the usual `answers`,
`missing`, `usage`, and `frozen` fields.

**The honest limitation.** Rank does NOT return a full ordering, a runner-up,
or per-candidate scores. The host Decisions API answers one scalar per
question — one score question per candidate would break the 4-question bound
above four candidates, and one ambiguous "score each candidate" question has
no per-candidate answer structure to pair back. The winner + fit pair is what
one typed round-trip can express truthfully; a caller that needs a deeper
order uses the explicit-questions mode with its own typed questions.

Sanitization: candidate ids are strict tokens (they become choice values);
descriptions are the same sanitization class as J4 criteria — control
characters, credential assignments and key material are rejected
`CANDIDATE_INVALID`, never scrubbed, and a file path is fine; a malformed envelope (unknown keys,
missing candidates, count outside 2–20) is `RANK_INPUT_INVALID`; an invalid
state keeps the shared `STATE_INVALID` token.

### `mode: "verify"` — check named claims, fail-closed

Input: `{ schemaVersion: 1, mode: "verify", claims, state? }` where `claims` is 1–4
named `{ name, claim }` records (token names, bounded claim text). The optional
`state` is caller-supplied EVIDENCE the claims are judged against (bounded,
hostility-scanned) — field report beta.13: without it, environment-dependent
claims are unanswerable and the honest verdict is `UNVERIFIABLE`, not `FAIL`.
Verdicts: probability > 0.65 → `PASS`; 0.35–0.65 → `UNVERIFIABLE` (the model
could not tell — inclusive band, QA beta.20); below → `FAIL`; and every
refusal, timeout, or malformed answer is `BLOCK` (fail-closed — only `PASS`
counts as passing).

`BLOCK` is the fail-closed direction: an unanswered mandatory claim must never
read as verified (or as refuted — an unverifiable claim is unverifiable, not
false). The tool itself never acts on a verdict; a caller that REQUIRES a
verdict (mandatory verification) treats every gate-chain refusal — which never
reaches the consumer — as `BLOCK` at its own call site. Sanitization is the
J4 criteria class: hostile claim shapes (control characters,
credential assignments, key material) are rejected `CLAIM_INVALID`, never
scrubbed; a malformed envelope is `VERIFY_INPUT_INVALID`.

## Fast decision paths

The decision layers are ordered by cost; use the cheapest one that answers:

| Layer | Cost | Use for |
| --- | --- | --- |
| Local deterministic selector | free, no network | per-turn skill/specialist prefilter, marker, skill-array narrowing |
| Jev preset (`mode: "skills"` / `"delegation"`) | one typed call (~150 ms class) | stacking skills for a task, picking a specialist with probabilities and confidence, on demand |
| Explicit typed questions | one typed call | any bounded choice/score/yes-no the orchestrator wants judged |
| Main chat model | full model call | open-ended reasoning — never replaced by the layers above |

### Candidate expansions (mapped, deliberately unwired)

Each row names the decision, the Jev question, and what must be proven before
wiring. None is authorized by this release; every one needs its own carrier
measurement, consent/payload policy, and review — the same bar the tool
itself went through.

| Candidate | Jev question | Why it could help | Must be proven first |
| --- | --- | --- | --- |
| Memory persistence advisory | predicate: "is this state worth a durable entry?" | fewer missed saves and less noise | the measured save-moment carrier; the advisory must never relax the explicit request/authorization rule |
| Council pre-ranking | choice over counselors | cheaper assembly for genuinely multi-perspective work | a real council carrier (the council point is still unwired) |
| Vision-call gating | predicate before `vision_describe` | probably none — vision already fires only for image jobs; an extra decision adds latency | a measured case of vision invoked without an image driver |
| Per-agent affordances | specialists' own typed questions | parallel small decisions off the main model | caller-matrix policy, per-agent consent, review |
| Skill discovery tool | search the ecosystem from the session | removes the manual `npx skills find` step | its own networked-egress consent surface and a registry trust policy |

Until one of these is wired, the flow stays: local prefilter → Jev preset
(consented) → main model, with MCP calls governed by their own documented
policies (memory: explicit request/authorization; vision: image-driven;
persistence: explicit checkpoints).

### Provider matrix (measured on the 2.2.5 host binary)

The host embeds decision modules for exactly 8 providerIDs: `opencode`,
`typesafe-ai`, `openrouter`, `vercel-ai-gateway`, `cloudflare-workers-ai`,
`cloudflare-ai-gateway`, `baseten`, `digitalocean`. **There is no `openai`,
`zen`, `microsoft` or `laya` module** — those backends are only reachable via
a plugin's own transport (the OpenAI Decisions protocol is a different one;
the host does not speak it). Decision models are not chat models: none of the
jev models appear in `opencode models` regardless of provider. Expansion is
table-only on Pantheon's side — the host normalizes every embedded provider
behind the same decisions call.

### Candidate expansions (2026-11-04, mapped, deliberately unwired)

- **OpenAI Decisions protocol** — the host 2.2.5 has **no** openai decisions
  module; OpenAI speaks a different protocol (`POST
  api.openai.com/v1/decisions`, model `gpt-6-luna`, up to 400 questions,
  refusal as an answer type). Wiring it means Pantheon running its own
  transport for the first time — breaks the "egress only via the host native
  route" principle. Deliberately unwired.
- **What's-new window** — a one-time TUI notice on version change surfacing
  the changelog highlights (the extractor exists:
  `scripts/changelog-extract.mjs`). Planned.

### Specialist callers (shipped)

`PANTHEON_JEV_SPECIALIST_CALLERS` (CSV, default empty = Zeus only) allowlists
agents to call `pantheon_jev_decide` with explicit typed questions; preset
modes (skills/delegation/review/rank/verify) stay orchestrator-owned. The
permission assertion and the success output carry the real caller; caps and
the `decision.egress` kill-switch are enforced per call regardless of caller.

## Skill ecosystem (hybrid, on-demand)

The stacking preset is open: its pool is the Pantheon catalog **plus every
skill the host has installed** (`ctx.skill.list()`). Anything following the
open Agent Skills format (`SKILL.md`) — Pantheon's own or third-party —
becomes decidable the moment it is installed, with no Pantheon change.

Division of labor; trusting an install is never the model's job:

- **Install** — reviewed and project-isolated. `npx skills add <repo> -a opencode -y`
  (the open skills ecosystem CLI) places the skill strictly in the project's
  skill directory (`<project>/.agents/skills/`). Global installation is disallowed
  for project capabilities to avoid environment contamination.
  Third-party skills are untrusted instructions: review the `SKILL.md` and
  any scripts before installing, prefer pinned versions, and keep production
  servers off ad-hoc installs.
- **Decide** — with the pool installed, `mode: "skills"` pre-filters local
  candidates (or offers the whole pool) and Jev picks what to stack for the
  current task in one typed call; the answer is advisory and loads nothing.
- **Share** — a private skills repository (for example `ils15/pantheon-skills`)
  becomes the approved, versioned library other projects pull from; the
  skills CLI resolves private repositories with existing git credentials.

The **discovery pipeline** binds these steps into one measured ladder
(zeus.md carries the same rules):

1. `mode: "skills"` answers over the installed pool — the Jev call that
   decides within existing skills.
2. Only on a gap: one read-only search across the **trust cascade** —
   `node scripts/skill-search.mjs "<query>" --limit 5` queries, in order:
   the **canonical Anthropic catalog** (`anthropics/skills` — curated
   upstream; checked first so the canonical `pdf`/`docx`/`mcp-builder`
   skills outrank the third-party clones that popularity ranking surfaces),
   the **skills.sh index** (breadth with install-count signal, unreviewed;
   known-good community repos to try by name in the GitHub tier:
   `mattpocock/skills` — engineering craft, still untrusted until reviewed),
   and **raw GitHub** `filename:SKILL.md` code search (orders of magnitude
   wider — 8,480 hits for "satellite" where the skills.sh index offered
   three — and the weakest trust). Output is the merged parseable contract
   (`{skill, installs, url, source}` JSON; pinned by
   `tests/skill-search.test.mjs`), tier-ordered. The search is networked
   egress by the agent, priced by attention — never a Jev question by
   itself, and at most one per need.
3. One typed Jev choice question ranks the returned candidates
   (descriptions + install counts as choice text; "none of these fit" is a
   valid answer). Only names, counts and short descriptions cross the
   boundary — skill contents are untrusted and never enter a Jev call.
4. The winning candidate(s) are PROACTIVELY presented to the user via the
   native `question` tool with 1-click execution options. Zeus never instructs the
   user to run terminal commands; upon the user's approval in the interactive gate,
   Zeus dispatches an execution specialist with bash permissions (@brontes)
   to execute `npx skills add <owner/repo@skill> -a opencode -y` strictly in the project
   root (`.agents/skills/`). The installed skill joins the local pool that step 1 answers over.

## Verification boundary

The focused tests (`tests/pantheon/jev-decisions.test.ts`,
`tests/pantheon/native-decisions.test.ts`,
`tests/pantheon/jev-rank-verify.test.ts`) are offline: the native API is a
typed stub, the budget ledger runs on a temp database, and the success path
runs with `globalThis.fetch` replaced by a throwing spy to prove the native
route never touches a transport. A real-host canary asserts the tool's
registration. No live provider request, canary, or credential check has been
performed. The manual `pantheon_local_decision` advisory tool remains
local-only and separate. Field validation evidence lives in dated records
under `bench/results/` (see `jev-field-validation-2026-11-05.md` for the
sandbox install, the live scorecard, the N4 re-test, and the verify field
run).

## Expansion verdicts (measured, 2026-11-05)

Each expansion direction was weighed against the measured gate chain and the
field validation; the verdicts below are the current standing answer, not a
ban — new field evidence reopens them.

- **Jev as the arbiter of native-MCP calls (memory recall/store, checkpoints,
  code-mode reads): no.** The economics are negative — a decide call reserves
  budget and spends a live route round-trip to gate a free, local, instant
  call. Where the answer is a rule, the rule wins: usage policy lives in the
  agent instructions (zeus first, then the roster reform), measured by the
  MCP usage audit, not by paid arbitration.
- **Jev as the spend gate for `pantheon-vision`: defer.** Vision is the only
  gateway-costed native MCP, but volume is small (84 execute blocks, 54
  calls over the whole field history) and the V1 permission tier (`ask`)
  plus the one-pass-per-image usage policy already bound it. Revisit only if
  the audit shows repeated abuse that rules cannot hold.
- **Rank cap 8→20 (P4/P11 need 20+ candidates): blocked on a design change,
  not a constant.** The host answers one scalar per question, so
  winner-with-fit-score does not scale past roughly 10 candidates — at 20+
  the single question cannot discriminate. Expansion implies a tiered or
  tournament shape (two rounds of 8, or a shortlist round followed by a
  winner round), each round its own reserved call; that doubles latency and
  cost per decision, so it must be its own measured change, not a cap bump.
- **Callers and routes: sufficient.** `PANTHEON_JEV_SPECIALIST_CALLERS`
  (typed questions for allowlisted specialists), Zeus-only presets, and the
  five supported routes cover the current usage; no evidence of demand for
  more.
- **Dead-route holds: releasable, narrowly.** The ledger's `released_holds`
  audit table (schema v4) archives and releases unresolved holds of providers
  that no longer exist, with a mandatory reason (they can never reconcile and
  would freeze budget forever). Live providers are refused; their holds settle by
  reconciliation or roll off with the period.
