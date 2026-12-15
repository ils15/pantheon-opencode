# SWE-eval polyglot fixtures

Small, self-contained programs backing the polyglot tasks in
`src/pantheon/swe-eval-harness.ts` (`POLYGLOT_SWE_EVAL_TASKS`). Each program
carries its own assertions and exits non-zero on any mismatch; the harness
only locates the toolchain, runs the program, and reports the real exit
status.

| Fixture | Language | Runner command | Rule covered |
| --- | --- | --- | --- |
| `python-token-expiry/token_expiry.py` | Python 3 | `python3 token_expiry.py` | Token expiry boundary (`swe-01` equivalent): reject at/before `now`, malformed and negative TTL |
| `go-invoice/main.go` | Go | `go run main.go` | Invoice cents rounding (`swe-02` equivalent): integer-cents totals, no float drift |
| `rust-boundary/main.rs` | Rust | `rustc main.rs -o <tmp-bin> && <tmp-bin>` | Token expiry boundary (`swe-01` equivalent) |

Toolchain honesty: the harness resolves each toolchain from `PATH`. When a
toolchain is missing the task status is `UNAVAILABLE` — never `PASS`, never
fabricated. No fixture requires network access or third-party dependencies
(stdlib only).
