# 2.7.0 acceptance suite

Development-only acceptance harness for the 2.7.0 features. It proves the
contract and the machinery those features rest on; it does not prove that a
model follows them. `dev/` is not shipped (`package.json#files` omits it), and
the runner fails if a `dev/` entry ever appears there.

## Invocation

```sh
npm run test:acceptance:2.7.0
```

In-process checks need no host. The host leg is opt-in:

```sh
PANTHEON_ACCEPTANCE_HOST=1 npm run test:acceptance:2.7.0
```

Optional overrides:

- `PANTHEON_ACCEPTANCE_OPENCODE_BIN` — host binary (default `opencode`).
- `PANTHEON_ACCEPTANCE_TMP` — scratch base (default `/tmp/opencode`).

Exit codes:

- `0` — every check passed, including the host leg.
- `1` — any check failed, or the host leg was skipped. **A skip is never a
  PASS**; a run without host evidence prints `host evidence skipped` and is
  reported as `INCOMPLETE`.

The runner writes `REPORT.md` next to this file on every run.

## Evidence levels

| label | meaning |
| :--- | :--- |
| `in-process` | The real repository modules run in this Node process. |
| `scratch-mutant` | A scratch **copy** of a real module is broken on purpose; the same assertion must go RED. |
| `host` | A real OpenCode binary loads the plugin from `src/plugin`. No model is called at all. |

Every check carries a negative control. A check without a control is not
shipped as passing.

## Checks

| check | positive | negative controls (scratch only) |
| :--- | :--- | :--- |
| `council-contract` | Protocol text forbids an `agreement_rate` decision gate; a temp board threads `[consensus]`/`[rebuttal]`/dissent with `#seq` citations, monotonic sequence, and channel/thread isolation. | (a) an agreement-rate gate reintroduced in a protocol copy fails the contract; (b) a consensus posted without `replyToSeq` fails the threading validator; (c) deleting the descriptive-only rule fails the contract. |
| `ledger-instrumentation` | One dispatch of two turns records `hops=1`, a second dispatch makes it `2`; unreported tokens stay `null`, never `0`; a legacy record parses byte-identically through read-only `status`. | (a) a scratch `step-runner.ts` that counts turns fails the hop assertion; (b) a scratch copy that coerces missing tokens to `0` fails the honesty assertion. |
| `skill-grants` | `roster.json` drives `src/routing.yml`; `--check` and `build:roster --check` pass on the real tree and write nothing. | (a) a perturbed grant fails `--check` with `[DRIFT]`; (b) a `routing.yml`-only edit is overwritten by the generator, so the generated file cannot be the source of truth. |
| `delegation-matrix` | `zeus → general`/`explore` denied by policy and runtime layers; `brontes → apollo` and `zeus → themis` allowed; an absent host version loads and reports `unverifiable`. | (a) a scratch policy that passes non-Pantheon targets through loses the `general` denial; (b) a scratch guard that hard-fails on an unknown host version loses the unverifiable result. |
| `host-evidence` | Real host loads the repository plugin; a probe plugin observes `pantheon_board`, `pantheon_step_ledger`, and the broader `pantheon_*` surface through `ctx.tool.list()`; every config source is inside the sandbox. | Removing the Pantheon plugin from a second sandbox makes the same presence assertion go RED. |

## Host isolation

The host leg runs `opencode serve` with redirected `HOME`, `XDG_CONFIG_HOME`,
`XDG_DATA_HOME`, `XDG_STATE_HOME`, and `XDG_CACHE_HOME`, and pins
`OPENCODE_CONFIG_DIR`/`OPENCODE_CONFIG` to the sandbox. It strips inherited
server passwords and config overrides. The check then asserts, at runtime, that
every config source the host reports lives under the sandbox root. It never
sends a prompt: no provider, credential, network route, or model is involved.

## What this suite does NOT prove

- It cannot prove the model follows the council protocol; it proves the
  contract text and board machinery hold.
- It cannot prove a real host enforces every plugin permission end to end; the
  host leg proves plugin load and tool-surface reachability.
- It cannot prove roster grants are semantically correct; it proves
  `routing.yml` is derived from `roster.json`.
- Scratch mutants prove the assertions are falsifiable for the copied code
  path, not for every branch of the module.
- Durations are observations only; no latency threshold is asserted.
