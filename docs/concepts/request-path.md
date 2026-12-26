# The path of a request

Every request comes in through `@zeus`, who does the work and calls another agent only when it helps. The path depends on how risky and how clear the request is, not on the number of files.

![The request comes in through Zeus. If it is clear, Zeus does it, or calls one specialist for each independent part. If you asked for a plan, Athena plans and you approve first. A risky change goes through Themis's review.](../assets/diagrams/request-path.svg)

## 1. You ask

Talk to `@zeus`. A greeting or a simple question gets an answer right away, with nobody else called.

## 2. It chooses the path

| Your request | Who does it |
|---|---|
| Almost everything, small or large | `@zeus` |
| Three or more large parts that share no files | One specialist per part, at the same time |
| A search through a large project | `@apollo` |
| Push, pull request, release | `@iris`, after your yes |

Every agent called starts a new conversation and reads part of the project again. That is why work that depends on itself stays with one agent, even when it is large.

## 3. A plan, when it is needed

`@athena` steps in when you use `/pantheon-deepwork`, write something like "plan this first", or ask for something large that still has a choice to make. It reads the code, lays out the steps and returns the plan to `@zeus`, who shows it to you. Nothing is written before your yes.

## 4. The work

For a defect, it first writes the test that fails, then the fix. New behavior gets its test along with it. While working it runs only the tests of the part that changed. The full suite is for your CI.

## 5. The review, for risky changes

Pantheon looks at what changed. If it touches stored data, an API, access, secrets or something other files use, it tells `@zeus`, who calls `@themis`. `@themis` did not write the code: it reads the change, runs the checks and gives one of three verdicts:

- **APPROVE:** it can go on.
- **APPROVE_WITH_NOTES:** it can go on, with suggestions.
- **BLOCK:** it needs a repair. After two refused repairs the work changes hands once. If it is refused again, you decide.

## 6. You receive it

`@zeus` tells you what changed, which tests ran and what was left out. Sending it to GitHub waits for your request.

## Skip a part

You can talk directly to any agent. It carries less text than `@zeus`, and nobody reviews it unless you ask:

```text
@brontes Fix the broken import in src/server.ts and run its tests.
```
