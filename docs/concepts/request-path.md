# The path of a request

Every request comes in through `@zeus`, who decides who does it. The path depends on how risky and how clear the request is, not on the number of files.

![The request comes in through Zeus. If it is clear, it goes to a builder. If you asked for a plan, Athena plans and you approve first. A risky change goes through Themis's review.](../assets/diagrams/request-path.svg)

## 1. You ask

Talk to `@zeus`. A greeting or a simple question gets an answer right away, with nobody else called.

## 2. It picks who does it

| Your request | Who gets it |
|---|---|
| Route, business rule, script, server | `@brontes` |
| Screen, style, accessibility | `@aphrodite` |
| Table, migration, slow query | `@demeter` |
| "Where is...?", "how does ... work?" | `@apollo` |
| Commit, pull request, release | `@iris` |

Work that depends on itself stays with one agent, even when it is large. `@zeus` splits it only when the parts touch different files.

## 3. A plan, only if you ask

`@athena` steps in when you use `/pantheon-deepwork` or write something like "plan this first". It reads the code, lays out the steps and returns the plan to `@zeus`, who shows it to you. Nothing is written before your yes.

## 4. The agent does it

For behavior that can be tested, it first writes the test that fails, then the code that makes it pass. While working it runs only the tests of the part that changed. The full suite is for your CI.

## 5. The review, for risky changes

Sign-in, security, data, database schema and contracts between modules go to `@themis`. It reads the change, runs the checks and gives one of three verdicts:

- **APPROVE:** it can go on.
- **APPROVE_WITH_NOTES:** it can go on, with suggestions.
- **BLOCK:** it needs a repair. After two refused repairs the work changes hands once. If it is refused again, you decide.

## 6. You receive it

`@zeus` tells you what changed, which tests ran and what was left out. Sending it to GitHub waits for your request.

## Skip a part

You can talk directly to any agent. It is the fastest way when you already know who should do it:

```text
@brontes Fix the broken import in src/server.ts and run its tests.
```
