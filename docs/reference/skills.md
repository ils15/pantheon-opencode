# Skills

A skill is a recipe in text that an agent opens only when the work asks for it. That way it does not take up space in every conversation.

You do not need to call one: the agent chooses. To insist, name it:

```text
@brontes Use the tdd-with-agents skill to fix the total of the cart.
```

| Skill | What for |
|---|---|
| `agent-coordination` | Splitting work between agents and knowing when to stop |
| `agent-forge` | Creating a new agent |
| `artifact-management` | Writing plans, reports and decisions |
| `clonedeps` | Reading the source code of a library you use |
| `code-review-checklist` | Reviewing quality and security |
| `codemap` | Making a map of the repository |
| `council-agora` | Running the council |
| `git-workflow-and-versioning` | Small commits, one subject each |
| `instruction-forge` | Writing `AGENTS.md`, agents and skills |
| `memory-bank` | Organizing the project's memory |
| `prompt-refinery` | Turning a vague request into a clear one |
| `reflect` | Turning a problem that repeats into a new rule |
| `simplify` | Making the code simpler without changing what it does |
| `spec-driven-development` | Deciding what to build and how to prove it, before the code |
| `tdd-with-agents` | Test first, and only the tests that matter |
| `visual-review-pipeline` | Checking a screen with screenshots |
| `worktrees` | Separate copies of the project |

## Add yours

Create `.opencode/skills/<name>/SKILL.md` in the project:

```markdown
---
name: release-notes
description: "Write the release notes of this project. Use when the user asks for a release."
---

1. List the merged pull requests since the last tag.
2. Group them into New, Changed and Fixed.
3. One line each, in the reader's words.
```

The `description` decides when it is opened, so say when to use it.

You can also ask `@zeus` to look for one that already exists. It shows where it came from, and installing is up to you.
