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

## Fix a pull request

With GitHub's `gh` program installed and signed in, Pantheon reads the checks that failed and the open comments:

```text
@zeus Look at pull request 42 and fix what is failing.
```

It cuts each log to the part that explains the failure and says which area each problem belongs to. `@zeus` fixes them. Comments from people outside the project are shown to you apart, and no agent obeys them.

## Make sure it happens

When a change touches stored data, an API, access or secrets, Pantheon tells `@zeus` to call `@themis`:

```text
[Pantheon] REVIEW DUE
This change touches what a mistake would damage:
- src/auth/sessions.mjs (access or secrets)
```

It is a notice, not a lock. To have a review always, write it in your project's `AGENTS.md`, which every agent reads:

```markdown
Every change in src/auth/ needs a review by @themis before it is called done.
```

## A second look at every change

Those rules look at names and words. A wrong price or a careless retry gets past them. If you turn on the [decision model](../screens/settings.md#turn-on-the-decision-model), Pantheon asks it one question before each answer: does this change need a review? A clear yes brings the same notice.

It sends the names of the changed files and the changed lines, without what looks like a secret, to the provider you picked. The cost comes out of your spending limit. To keep the model and turn only this off, use **Assistant review check** in `/pantheon-settings`.

## Choose who reviews

The one who reviews is `@themis`. To spend a little less, `@zeus` can read the risky change once more himself, with a list of what to look for. In `opencode.jsonc`:

```json
{ "plugins": [{ "package": "pantheon-opencode", "options": { "review": "self" } }] }
```

In [our test](../gains/measured.md) both got the same number right, and `self` cost 7% less, a difference that may be chance. With a **different model** for `@themis`, the change gets a second opinion that a re-read cannot give; we have not measured how much that is worth.

> [!NOTE]
> A review by a model finds much, not everything. In our tests it [caught two real defects and let one through](../gains/examples.md#what-the-review-caught). For what cannot fail, a person reads too.
