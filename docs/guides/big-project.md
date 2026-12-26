# A project in phases

`/pantheon-deepwork` is for work that does not fit in one conversation. The plan lives in files, each step needs proof, and you can stop and come back.

```text
/pantheon-deepwork Add sign-in with Google. Done when a new user can sign in, an existing user keeps the account, and both have tests.
```

## What happens

1. `@athena` reads the project and writes the plan.
2. You see the whole plan, answer the open decisions and approve it.
3. `@zeus` does the steps in order, or gives independent ones to the builders, in parallel.
4. `@themis` reviews at the end of each phase.
5. `@zeus` checks the goals and tells you what is left.

## What a plan looks like

```json
{
  "plan_id": "csv-export",
  "title": "CSV export",
  "intent": "Let people download the metrics",
  "done_when": ["The export test passes", "The dashboard has an export button"],
  "tasks": [
    {
      "id": "T01",
      "title": "Export route",
      "agent": "brontes",
      "covers": ["G1"],
      "depends_on": [],
      "acceptance": [
        { "kind": "test", "check": "node --test tests/export.test.mjs", "fails_now": true }
      ]
    },
    {
      "id": "T02",
      "title": "Export button",
      "agent": "aphrodite",
      "covers": ["G2"],
      "depends_on": ["T01"],
      "acceptance": [{ "kind": "test", "check": "npm test", "fails_now": true }]
    }
  ]
}
```

- **`done_when`** holds the goals. The first is `G1`, the second is `G2`.
- **`covers`** says which goals a step delivers. While a goal has no step, nothing starts.
- **`depends_on`** gives the order. Steps that depend on nothing can run together.
- **`acceptance`** is the proof each step needs. See [Steps and proof](../concepts/steps.md).

You do not write this file. It helps to know it when you read a plan.

## Stop and resume

```text
/pantheon-deepwork --list
/pantheon-deepwork --status csv-export
/pantheon-deepwork --resume csv-export
```

Everything is in `.pantheon/deepwork/<name>/`: `plan.json` is the plan, `PLAN.md` is the same plan for you to read, and `journal.ndjson` is the history. Git [leaves this folder out](../reference/files.md) of your commits.

## Fewer pauses

With `--full-auto`, reviews that find nothing serious do not stop the work. The plan still waits for your yes, and so do commits and deploys.

```text
/pantheon-deepwork --full-auto "Move the reports to the new API"
```

## When not to use it

A plan has a cost: `@athena` reads the project, you read the plan, each phase has a review. For something that fits in a few messages, [ask directly](small-change.md).
