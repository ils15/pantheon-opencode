# Skills Reference — Pantheon

## Overview

Skills are reference modules loaded on demand by agents. Each skill provides domain-specific knowledge — architecture patterns, security checklists, optimization strategies, and implementation guides. Agents load skills when their task matches the skill's description, keeping context focused and token-efficient.

There are **17 skills** divided into **6 domains**.

## Skills by Domain

### Domain 1: Orchestration & Workflow

1. **agent-coordination** — `agent-coordination/SKILL.md`
   - Fast path for small fixes, when to continue without asking, gates, board and temporary workers.
2. **council-agora** — `council-agora/SKILL.md`
   - Independent positions, targeted rebuttals and a synthesis for a hard decision.
3. **artifact-management** — `artifact-management/SKILL.md`
   - Plans, reports and decision records for multi-phase or risky work.
4. **memory-bank** — `memory-bank/SKILL.md`
   - Memory bank rules, structure and maintenance.

### Domain 2: Development Tools

5. **clonedeps** — `clonedeps/SKILL.md`
   - Clones dependency source locally so agents can inspect library internals.
6. **git-workflow-and-versioning** — `git-workflow-and-versioning/SKILL.md`
   - Thin testable slices, one atomic conventional commit each, short branches.
7. **reflect** — `reflect/SKILL.md`
   - Turns repeated workflow friction into reusable skills, agents or configuration.
8. **simplify** — `simplify/SKILL.md`
   - Behavior-preserving code simplification.
9. **worktrees** — `worktrees/SKILL.md`
   - Isolated git worktrees for risky or parallel work.

### Domain 3: Quality & Security

10. **code-review-checklist** — `code-review-checklist/SKILL.md`
    - Code review with quality gates and a security pass (OWASP, secrets, dependencies, MCP).
11. **tdd-with-agents** — `tdd-with-agents/SKILL.md`
    - RED→GREEN→REFACTOR and test slicing: only the narrow test that proves a change.

### Domain 4: Planning

12. **codemap** — `codemap/SKILL.md`
    - Hierarchical repository maps, so agents do not re-read every file.
13. **spec-driven-development** — `spec-driven-development/SKILL.md`
    - Requirements, edge cases, acceptance criteria and verification plan before code.

### Domain 5: Frontend Development

14. **visual-review-pipeline** — `visual-review-pipeline/SKILL.md`
    - Screenshots, self-analysis, fix loop, escalation.

### Domain 6: Meta

15. **agent-forge** — `agent-forge/SKILL.md`
    - Forge a new OpenCode agent: interview, draft, confirm; never shadows a specialist.
16. **prompt-refinery** — `prompt-refinery/SKILL.md`
    - Turn a vague request into a usable brief, silently by default; the full contract only via `>>`.
17. **instruction-forge** — `instruction-forge/SKILL.md`
    - Where a rule lives, its contract, and testing that it fires.

### Folded in 2.13

| Before | Now in |
|---|---|
| `fast-path-execution`, `auto-continue` | `agent-coordination` |
| `test-slicing` | `tdd-with-agents` |
| `verification-planning` | `spec-driven-development` |
| `security-hardening` | `code-review-checklist` |
| `incremental-implementation` | `git-workflow-and-versioning` |

`session-goal`, `loop-engineering` and `context-compression` were removed: OpenCode's own `/goal` and compaction do that work.

## Skills File Structure

Each skill follows a consistent layout:

```
src/skills/[skill-name]/
├── SKILL.md          — main reference document (YAML frontmatter + content)
├── scripts/          — optional helper scripts (if any)
└── examples/         — optional example files, templates, or configs (if any)
```

The `SKILL.md` file contains YAML frontmatter with `name`, `description`, and platform metadata, followed by the full reference content in Markdown.

## How Skills Work

- **On-demand loading**: Skills are loaded when an agent's task matches the skill's description. The agent invokes the skill via the `skill` tool, injecting the domain knowledge into context.
- **Agent frontmatter**: Agents declare which skills they are granted via the `skills:` field in their frontmatter. A Pantheon agent sees and can load only the bundled skills it is granted (see [How Skills Are Registered](#how-skills-are-registered)).
- **OpenCode platform**: Skills are listed in the system prompt's `<available_skills>` block. The agent invokes `skill` with the matching name to load the full content.

When editing a skill, run `npm run skills:lock` to refresh its content digest,
then `node scripts/validate-routing.mjs` to verify the lock, routing catalog,
agent grants, and skill inventory.

## Skill grants

Which agent gets which skill is not listed here. That mapping has a single
authoritative source — `agents.<id>.skills` in [`src/agents/roster.json`](../agents/roster.json) —
which `npm run build:roster` renders into each agent's `skills:` frontmatter and
into `agents.<id>.skills` in `src/routing.yml`. Those two projections are generated:
edit the roster, never the mirrors. `tests/agent-skills-contract.test.mjs` keeps the
three in sync, and `npm run check:routing-skills` fails on routing drift alone.
Do not add a second copy to this file.

## How Skills Are Registered

`transformSkills` ([`src/plugin.ts`](../plugin.ts)) registers every directory in this folder.
`transformAgents` then adds a `skill` deny rule to each Pantheon agent for every bundled skill
its roster entry does not grant, and the host leaves denied skills out of that agent's system
prompt. The rest is yours:

- Skills you or the project define are never denied, even under a bundled id.
- You can still invoke any skill yourself; the rule only limits what the agent loads.
- To grant one back, add a rule to your OpenCode config. It is applied after Pantheon's:

  ```json
  { "agents": { "zeus": { "permissions": [
    { "action": "skill", "resource": "tdd-with-agents", "effect": "allow" }
  ] } } }
  ```

---

[Main Documentation](../README.md)
