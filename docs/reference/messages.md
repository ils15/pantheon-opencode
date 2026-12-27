# Notices and refusals

What Pantheon writes in the conversation when something needs attention, why it shows up and what to do.

The texts are real: they come from Pantheon 2.13.1 on OpenCode 2.6.7. They are written for the agent, in English, and in most cases it handles them alone.

## Notices

### The change was not tested

```text
[Pantheon] NOT CHECKED
Nothing ran after your last change to src/auth/sessions.mjs.
Run the narrowest command that covers it, repair what fails, then answer. If nothing here can check it, say so in the answer.
```

**Why:** `@zeus` changed code and was about to answer without running anything. It gets this once.

**What to do:** nothing. If the answer says that nothing could check the change, test it yourself.

### The change needs a review

```text
[Pantheon] REVIEW DUE
This change touches what a mistake would damage:
- src/auth/sessions.mjs (access or secrets)
When the work is complete, dispatch @themis before you answer the user. Send what counts as done and the checks that ran; the diff goes with it. Then answer with what was done and where, not with the verdict.
```

**Why:** the change touches stored data, an API, access or secrets, or a function that other files use. With the decision model on, it can also say `the decision assistant sees a risk`. If `@zeus` is about to finish without the review, it is told once more:

```text
It was not reviewed. Dispatch @themis now, or tell the user that nobody reviewed it.
```

**What to do:** read the end of the answer. It is a notice, not a lock, and [you can always ask for the review](../guides/review.md).

### The work was announced, not done

```text
[Pantheon] NOT DONE YET
Your turn is ending on what you are about to do, and nothing was changed. After this answer nothing else runs.
```

**Why:** the agent wrote "I will build the page now" and was about to stop there. It gets this once.

**What to do:** nothing. If the answer still only promises, ask again.

### The same call, three times

```text
[Pantheon: identical call 3 times in a row, same result. Use what you have or change the approach.]
```

**Why:** the agent was repeating itself and spending your quota.

## Refusals by role

| What was tried | The answer |
|---|---|
| `@themis` changes a file from the terminal, with `sed -i` | `shell denied: 'themis' may not write src/server/metrics.mjs. Leave the change to the agent that owns the file.` |
| `@themis` runs `git push` | `` shell denied: `git push` changes files or history, and a reviewer only reads and runs checks. `` |
| `@iris` runs `npm publish` | `Permission denied: shell` |
| `@iris` edits your code | `Permission denied: edit` |
| `@athena` writes a file | `No tool named "write" is currently available.` |

**What to do:** ask the right agent, or [change the limit](../concepts/agents.md#change-a-limit).

A script that `@themis` runs can still write files, because Pantheon does not know what is inside it. In that case it compares the project before and after, and says so:

```text
[Pantheon] This command changed files, and a reviewer changes none: src/b.js. Name them in your report so they can be undone.
```

## Refusals in a plan

| What happened | The answer |
|---|---|
| A step was marked as done without proof | `Task "T01" is not done yet: criterion #0 (npm test) not verified.` |
| The agent said the test passed, and Pantheon saw it fail | `` `npm test` ended with exit code 1, so it does not prove this. Fix it, run it again, and then record the result. `` |
| A step tried to start before the one it depends on | `launch guard: T02 depends on T01, not done yet` |

**What to do:** nothing, unless it repeats. See [Steps and proof](../concepts/steps.md).

## Refusals in parallel work

| What happened | The answer |
|---|---|
| Two workers want the same file | `Step "api2" has overlapping ownedFiles with concurrent same-wave step(s) "api": src/api/orders.mjs` |
| You paused the team | `The user paused this mission, so no new worker starts.` |
| You have changes that are not committed | `This worker started from the last commit and did not see these changes.` |
| `plan` tries to start someone who edits | `@plan does not edit files, so it cannot have @brontes do it. From here only @apollo can start, to read and search.` |
| A worker tries to start another one | `A worker cannot start another worker. Hand the result back to whoever started it.` |

**What to do:** in the first, wait for the other to finish. In the second, press `p` in the dashboard. In the third, commit first if the work depends on those changes. In the fourth, change the conversation to `@zeus` or `build`. In the last, nothing. [Who can start whom](agents.md#when-you-talk-to-an-agent-that-is-not-pantheons).

## None of these?

Look at [Common problems](../help/problems.md).
