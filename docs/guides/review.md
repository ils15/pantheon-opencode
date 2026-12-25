# Ask for a review

`@themis` reads the change and gives a verdict. It does not write the code it reviews, and its edits to the project are blocked.

## Review what you just did

```text
@themis Review the changes that are not committed yet. Focus on sign-in and on data that comes from the user.
```

It answers with one of three verdicts:

| Verdict | What it means |
|---|---|
| `APPROVE` | Nothing to fix. |
| `APPROVE_WITH_NOTES` | It can go in. There are suggestions. |
| `BLOCK` | Something has to be fixed first, with the file and the line. |

## Audit the project

```text
/pantheon-audit
```

| Option | What it does | Uses a model |
|---|---|---|
| `--light` | Only the quick automatic checks | For handing the job over, not for the checks |
| none | The quick checks, then the review by `@themis` | Yes |
| `--full` | The review happens even if the quick checks fail | Yes |
| `--plan` | Only says how a large change should be checked | Yes |

The quick checks need Python 3.

## Fix a pull request

With GitHub's `gh` program installed and signed in, Pantheon reads the checks that failed and the open comments:

```text
@zeus Look at pull request 42 and fix what is failing.
```

It cuts each log to the part that explains the failure and hands each problem to the right agent. Comments from people outside the project are shown to you apart, and no agent obeys them.

## Make sure it happens

`@zeus` calls a review for risky changes, but nothing forces it. To have one always, write it in your project's `AGENTS.md`, which every agent reads:

```markdown
Every change in src/auth/ needs a review by @themis before it is called done.
```

> [!NOTE]
> A review by a model finds much, not everything. For what cannot fail, a person reads too.
