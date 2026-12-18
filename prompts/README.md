# Prompt Files

Reusable prompt templates for common development workflows. Each prompt
specifies a target agent, required tools, and structured instructions.

## Available Prompts (11)

| Prompt | Agent | Purpose |
|---|---|---|
| **orchestrate-with-zeus** | Zeus | Full feature orchestration — planning, implementation, review, deployment |
| **implement-feature** | Zeus | End-to-end feature implementation with TDD and quality gates |
| **plan-architecture** | Athena | Strategic architecture planning with research and TDD-driven plan |
| **debug-issue** | Apollo | Rapid debugging with parallel file discovery and analysis |
| **optimize-database** | Demeter | Database schema, query, and performance optimization |
| **focus** | Zeus | Pin a session goal to keep all work aligned with a single objective |
| **sketch** | Athena | Interview a rough idea into a structured feature spec (3–5 questions) |
| **subtask** | Zeus | Delegate a bounded child task to a specialist and receive a structured result |
| **quick-discovery-large-codebase** | Apollo | Fast-path bounded discovery for large codebases (8-minute cap) |
| **quick-plan-large-feature** | Athena | Fast-path bounded planning for large features (5-minute cap) |
| **validate-v2.8.1** | Zeus | Independent validation of the v2.8.1 release — routing, aliases, PT-BR, TUI/Desktop and registry, via narrow specialist slices |

## Usage

Prompt templates are **not** slash commands. OpenCode slash commands live in
`commands/` and are invoked in chat:

```text
/pantheon Add CSV export to the reports page, including tests and a review.
/pantheon-audit Changes in src/auth/
/pantheon-focus Implement email verification end-to-end with TDD
/pantheon-deepwork Migrate the billing module
/pantheon-model status
/pantheon-optimize
/pantheon-vision
/pantheon-optimize --consolidate
```

The templates in this directory are loaded by the command or agent that needs
them; they are not invoked directly by filename. In particular:

- `focus.prompt.md` is used by `/pantheon-focus`.
- The audit guidance is used by `/pantheon-audit`.
- `sketch.prompt.md` has **no matching command file**, so it is available as a
  template only. There is currently no `/sketch` command.
- `/pantheon-model` is a deprecated front-end for the `pantheon_model` tool
  (prefer `/pantheon-settings` → **Models**); the example above still works.

For the full command list, see the commands directory in the repository. For
agent roles, see `docs/agents/README.md`.

## Placeholder contract

OpenCode expands `$ARGUMENTS` and positional values such as `$1` in slash
commands. Those are command-runtime variables; prompt templates do not expand
`$input`, shell variables, angle-bracket examples, or JSON braces.

Manual prompt-template inputs use `{{UPPER_SNAKE_CASE}}`, for example
`{{TASK_INPUT}}` or `{{TARGET_AGENT}}`. The command or agent that loads the
template fills these fields before dispatch. This repository does not perform
automatic placeholder substitution or escaping, so callers must insert values
as data and preserve their intended quoting and boundaries.
