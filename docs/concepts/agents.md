# The eight agents

Each agent has one role and one limit. The limit is a rule in OpenCode: it refuses the action and does not even show the tool to the agent.

## Who coordinates

**`@zeus`** takes your requests, picks who does each one and shows you the result. It writes no code and runs no commands. It only saves plans and notes in `.pantheon/`.

**`@athena`** plans. It reads the project and returns steps, risks and how to check each one. It writes nothing.

## Who builds

**`@brontes`** handles servers, APIs, scripts and infrastructure, in TypeScript, Python, Go, Rust or Java.

**`@aphrodite`** handles screens: components, style, phones and accessibility. It also works from pictures.

**`@demeter`** handles data: tables, migrations, slow queries.

## Who checks and searches

**`@themis`** reviews. It runs tests, linters and security checks, but does not change your files or the Git history.

**`@apollo`** searches. It reads many files at once and answers with the path and the line. It does not edit or run commands.

## Who keeps records

**`@iris`** handles Git and GitHub: commits, pull requests, releases. It also keeps the project's decisions. It runs only `git`, `gh` and commands that read.

## Temporary workers

For parts that can move on their own, `@zeus` opens workers with a single task. Each one gets a separate copy of the project and goes away when it is done.

| Worker | What for |
|---|---|
| `hotfix` | A small, isolated fix. |
| `infra-ci` | Docker, CI and publishing. |
| `ai-pipeline` | Code that uses AI models. |
| `observability` | Logs, metrics and traces. |
| `geospatial` | Maps and geographic data. |
| `memory-adr` | Finding or recording a decision. |
| `memory-consolidate` | Joining repeated memories. |
| `challenger` | Trying to prove a plan wrong. Changes nothing. |
| `tracer` | Finding the cause of a defect. Changes nothing. |

## Change a limit

Your `permissions` in `opencode.json` win over Pantheon's. This example lets `@iris` run npm commands:

```json
{
  "agents": {
    "iris": {
      "permissions": [{ "action": "shell", "resource": "npm *", "effect": "allow" }]
    }
  }
}
```

The full table is in [Agents and permissions](../reference/agents.md).
