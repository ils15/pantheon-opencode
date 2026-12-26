# Steps and proof

A step is done only when there is proof that it works. Pantheon keeps the command, the result and who ran it.

## What counts as proof

Each step of a plan starts with a criterion that fails today. For example:

```json
{ "kind": "test", "check": "node --test tests/export.test.mjs", "fails_now": true }
```

When the command passes, the record says where the information came from:

- **Seen by Pantheon:** the plugin watched that exact command end well.
- **Declared by the agent:** the agent said it passed, and nobody else saw it.

If Pantheon saw the command fail, the criterion does not pass, whatever the agent says. This is the real answer to an agent that recorded "5 tests pass" when two had failed:

```text
`npm test` ended with exit code 1, so it does not prove this. Fix it, run it again, and then record the result.
```

And this is what comes back when it tries to close the step anyway:

```text
Task "T01" is not done yet: criterion #0 (npm test) not verified.
```

## Fixes start from the defect

For a fix, the agent first records a test that shows the defect. Only then does it change the code. That proves the test caught the problem.

## Going back

Before a step starts, Pantheon keeps a snapshot of the project inside Git, without adding commits to your history. If the step goes wrong, ask to undo it:

```text
@zeus Undo the CSV export step.
```

If another finished step depends on it, the request is refused and Pantheon says which one.

## Where to see it

`/pantheon-cockpit`, key `3`. Each step shows its owner, its state and what is missing.

![Steps page of the dashboard](../assets/screens/terminal-steps.png)

*Pantheon's screen, drawn with sample data.*

| State | What it means |
|---|---|
| Done | It has proof. |
| In progress | An agent is on it. |
| Waiting | It waits for another step to finish. |
| Blocked | It stopped on a failure or a decision. The reason shows below it. |
| Interrupted | OpenCode closed while an agent was on it. It can start again. |
| Cancelled | You stopped it. It does not count in the total. |
