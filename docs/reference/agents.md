# Agents and permissions

What each agent may do when you change nothing. Your own `permissions` in OpenCode win over this table.

| Agent | Edits files | Runs commands | Asks you | Calls others |
|---|---|---|---|---|
| `@zeus` | Yes | Yes | Yes | All |
| `@athena` | No | No | Yes | `@apollo` |
| `@apollo` | No | No | No | No |
| `@brontes` | Yes | Yes | Yes | `@apollo` |
| `@aphrodite` | Yes | Yes | Yes | No |
| `@demeter` | Yes | Yes | Yes | No |
| `@themis` | No | Checks only | Yes | No |
| `@iris` | Only `.pantheon/` and `docs/adr/` | `git`, `gh` and commands that read | Yes | No |

"Asks you" and "Calls others" count when you talk to the agent directly. Called by another agent, none of them does either: it returns the question to its caller.

`@apollo` works only when called by another agent or with `@apollo` in your message. The others can also lead a conversation.

## When you talk to an agent that is not Pantheon's

| Who leads the conversation | Who it can start |
|---|---|
| OpenCode's `build`, or an agent of yours that edits files | Every specialist, your project's agents and temporary workers, but not `@zeus` |
| OpenCode's `plan`, or an agent of yours whose rules deny `edit` | Only `@apollo`, which reads |
| Any agent called by another one | Nobody |

Your `subagent` rules still decide: `{ "action": "subagent", "resource": "demeter", "effect": "deny" }` keeps `@demeter` from being started.

## The files each builder expects to touch

| Agent | Folders |
|---|---|
| `@zeus`, `@brontes` | `src/`, `scripts/`, `tests/` |
| `@aphrodite` | `src/`, `tests/`, `docs/ui/` |
| `@demeter` | `src/`, `tests/`, `docs/data/` and the folders for migrations: `migrations/`, `alembic/`, `prisma/`, `drizzle/` |

This list guides the agent. What blocks an edit is the table above and, for parallel work, the list of files of each worker.

## Suggested models

Each agent comes with a suggestion, used only if you choose nothing in OpenCode. See [Models and cost](../guides/models-and-cost.md).

## Change a permission

```json
{
  "agents": {
    "themis": {
      "permissions": [{ "action": "shell", "resource": "npm run format", "effect": "allow" }]
    }
  }
}
```

| Field | Values |
|---|---|
| `action` | `edit`, `shell`, `webfetch`, `subagent` or the name of a tool |
| `resource` | A file, a command or a pattern with `*` |
| `effect` | `allow`, `ask` or `deny` |
