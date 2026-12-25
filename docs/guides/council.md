# Decide with the council

`/pantheon` puts the same question to two or three specialists, who answer without seeing each other. `@zeus` compares the answers and gives you one recommendation.

```text
/pantheon Should our API move from REST to GraphQL? We have 40 routes, two mobile apps and a team of three.
```

Give the facts that weigh on the choice, such as size, deadline and team. Without them, everyone answers in general terms.

## What you receive

- **The recommendation**, with how sure they are.
- **Where they disagreed**, and why one side won.
- **The objection that lost**, if it had proof. It is never hidden.

## How a tie is broken

1. **Who knows the subject.** On security, `@themis` weighs more. On data, `@demeter`.
2. **Who brought proof.** A line of the code or the output of a command weighs more than an opinion.
3. **You.** If it is still tied, two or three options come to you.

Two agents on the same model count as one vote, because they tend to make the same mistakes. For real disagreement, [give them different models](models-and-cost.md).

## Look before you argue

```text
/pantheon --research Which queue should we use for sending e-mails?
```

With `--research`, `@apollo` first gathers what the project already has.

## When it is worth it

A council costs three or four calls to a model. Use it for choices that are hard to undo: architecture, database, sign-in, a library everything will depend on. For choices you can reverse tomorrow, ask one agent.

> [!TIP]
> Save the decision when it is made: `@iris Record this as an ADR, with the reason and the option we refused.`
