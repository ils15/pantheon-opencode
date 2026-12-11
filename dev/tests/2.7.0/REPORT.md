# 2.7.0 acceptance report

Generated: 2026-12-11T10:07:19.022Z
Repository: pantheon-opencode v2.7.0 @ 7e496530
Runner: dev/tests/2.7.0/run-acceptance.mjs
Host evidence: RUN
Total duration: 6550ms

## Evidence levels

| level | meaning |
| :--- | :--- |
| in-process | The real repository modules run in this Node process. |
| scratch-mutant | A scratch COPY of a real module is broken on purpose; the same assertion must go RED. |
| host | A real OpenCode host binary loads the plugin. No model is called at all. |

A SKIP is never a PASS. When the host leg is skipped the runner exits non-zero.

## Packaging guards

- `dev/` absent from package.json `files`: PASS
- acceptance script outside test:node/test:ts/test:quick/test:install globs: PASS
- guards go RED on a synthetic `dev/` entry: PASS

## Checks

### council-contract — PASS (54ms)

- PASS [assertion] council contract holds on the real protocol text
- PASS [assertion] board assigns monotonic #seq and extracts tags/@mentions
- PASS [assertion] board #seq citations, tags, and threads satisfy the protocol
- PASS [assertion] board read filters (since / mention) collapse the thread
- PASS [assertion] board status reports the council thread head
- PASS [assertion] pantheon_board tool posts and reads through the same store
- PASS [NEGATIVE-CONTROL] agreement-rate gate reintroduced in a scratch protocol copy — observed RED: protocol must not compare agreement_rate against a threshold
- PASS [NEGATIVE-CONTROL] descriptive-only rule deleted in a scratch protocol copy — observed RED: protocol must name the descriptive-only rule
- PASS [NEGATIVE-CONTROL] consensus posted without replyToSeq — observed RED: #2 [consensus] is missing replyToSeq

### ledger-instrumentation — PASS (1771ms)

- PASS [assertion] one dispatch with two turns records hops=1; a second dispatch records hops=2
- PASS [assertion] status rolls hops up in orchestration
- PASS [assertion] unreported host usage stays null, never 0
- PASS [assertion] legacy record without fields parses and status never rewrites it
- PASS [assertion] scratch step-runner mutants load
- PASS [NEGATIVE-CONTROL] scratch hops counts turns instead of dispatches — observed RED: Expected values to be strictly equal: 2 !== 1
- PASS [NEGATIVE-CONTROL] scratch tokens coerces missing usage to 0 — observed RED: Expected values to be strictly equal: 0 !== null

### skill-grants — PASS (314ms)

- PASS [assertion] --check passes on the real tree and writes nothing
- PASS [assertion] roster drives routing.yml: sync reports no change and no drift
- PASS [assertion] build:roster keeps frontmatter and routing.yml projections in sync
- PASS [assertion] scratch copy starts clean
- PASS [NEGATIVE-CONTROL] perturbed grant rejected by --check (mutation must go RED) — observed RED: expected --check to accept drift, which would be a defect 1 !== 0
- PASS [assertion] --check names the drift and leaves the file untouched
- PASS [assertion] the generator restores the exact roster-derived bytes
- PASS [assertion] a roster-only grant change is rendered into routing.yml
- PASS [NEGATIVE-CONTROL] routing.yml-only edit is overwritten by the generator — observed RED: the generator overwrote the hand edit, so routing.yml cannot be the source of truth
- PASS [assertion] after regeneration, routing.yml matches roster again
- PASS [assertion] syncRoutingSkills reports the scratch tree as clean after render

### delegation-matrix — PASS (9ms)

- PASS [assertion] zeus cannot reach host built-ins general/explore
- PASS [assertion] hermes → apollo and zeus → themis are allowed
- PASS [assertion] a Pantheon target without a captured tool origin is denied
- PASS [assertion] athena → apollo yes, athena → demeter no, iris → anything no
- PASS [assertion] host permission globs can only narrow the matrix
- PASS [assertion] non-delegation actions pass through to host permissions
- PASS [assertion] an absent host version loads and reports unverifiable
- PASS [assertion] a supported host version reports ok
- PASS [assertion] a below-floor host is reported and refuses to load
- PASS [assertion] scratch delegation mutants load
- PASS [NEGATIVE-CONTROL] scratch policy passes non-Pantheon targets through — observed RED: Expected values to be strictly equal: + actual - expected + 'passthrough' - 'deny'
- PASS [NEGATIVE-CONTROL] scratch guard hard-fails on an unknown host version — observed RED: Expected values to be strictly equal: false !== true

### host-evidence — PASS (4397ms)

- PASS [assertion] host binary reports opencode v2.5.1
- PASS [assertion] every reachable host config source is inside the sandbox
- PASS [assertion] host loads the repository plugin and exposes 2.7.0 tool surfaces
- PASS [NEGATIVE-CONTROL] without the Pantheon plugin, the same probe sees no pantheon_* tools — observed RED: the plugin was removed, so the presence assertion must go RED

## What this suite does NOT prove

- It cannot prove the model follows the council protocol; it proves the contract text and board machinery hold.
- It cannot prove a real host enforces plugin permissions end to end; the host leg loads the plugin and observes its tool surface.
- It cannot prove roster grants are semantically correct; it proves routing.yml is derived from roster.json.
- Scratch mutants prove the assertions are falsifiable for the copied code path, not for every branch.
