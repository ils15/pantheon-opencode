# Create your own agent

If your project has a corner with its own rules, create a specialist for it. It is a text file in your repository, so the whole team gets it.

```text
/pantheon-forge
```

Pantheon looks at your `package.json`, `pyproject.toml`, `Cargo.toml` or `go.mod`, suggests what could be useful and asks before creating anything.

You can also ask for exactly what you want:

```text
@zeus Create an agent called payments for src/billing/. It knows Stripe, never edits old migrations, and its test command is "npm test -- billing".
```

## What it creates

A file like `.opencode/agents/payments.md`:

```markdown
---
name: payments
description: "Billing specialist: Stripe, invoices and refunds in src/billing/."
mode: subagent
temperature: 0.2
permission:
  read: allow
  edit: allow
  bash: allow
---

You take care of src/billing/.

- Amounts are always whole cents.
- Never edit a migration that already ran.
- Test with: npm test -- billing
```

Close and open OpenCode, and call it with `@payments`.

## Write a good one

- **One subject.** "Payments" works. "Senior full-stack" is what you already have.
- **Rules the code does not show.** The agent can read the code. It cannot guess that amounts are in cents.
- **A test command that takes seconds.** It will run many times.
- **A limit.** For an agent that only reads, set `edit` and `bash` to `deny`.

## Do you really need one?

| You want | Use |
|---|---|
| A rule for all agents | The project's `AGENTS.md` |
| A recipe used now and then | A [skill](../reference/skills.md) |
| Someone who works a lot in one corner, with its own rules | An agent |

To remove one, delete the file.
