# Pantheon Documentation

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](pt-BR/index.md)

Pantheon is a multi-agent orchestration framework for **OpenCode**: 8
canonical agents (plus `spawn_ephemeral` slice archetypes), 26 skills, and one guided workflow from plan to reviewed
change. This page is the map. Each fact has one home; pages link to it instead
of repeating it.

## Start here

| If you want to… | Read |
|---|---|
| Build your first real project end-to-end (scaffold → UI → skills → deploy → metrics) | [First Project Guide](guides/first-project.md) |
| Build a zero-dependency, testable CLI tool with the Fast Lane (`@brontes` / `spawn_ephemeral`) | [Fast CLI Utility](guides/cli-tool.md) |
| Know exactly what each of the 8 canonical agents can and cannot do | [Agent Capability Matrix](AGENT-CAPABILITY-MATRIX.md) |
| Master structured planning, Mermaid DAGs, and interactive approvals | [Deepwork Blueprint](guides/deepwork.md) |
| Inspect images and screenshots without prompt clutter or artifacts | [Pantheon Vision](guides/vision.md) |
| Find copy-paste recipes for everyday coding workflows | [Cookbook](guides/cookbook.md) |
| Install, configure, upgrade, or remove Pantheon | [Installation](INSTALLATION.md) |
| Reach a first result in ten minutes | [Quick Start](QUICKSTART.md) |
| Move an existing install to a newer Pantheon line | [Upgrading](UPGRADING.md) |
| Know which OpenCode and Node versions are supported | [Compatibility](COMPATIBILITY.md) |

## Understand the system

| Topic | Page |
|---|---|
| Agent flow, delegation mechanics, and the plugin contract | [Architecture](ARCHITECTURE.md) |
| How work is routed: escalation ladder, request sizing, skill discovery | [Overview](OVERVIEW.md) |
| Fast-Track, Council and Deepwork in detail | [Execution modes](guides/execution-modes.md) |
| The 8 canonical agents and their files | [Agents & Skills](agents/README.md) |
| Permission layers, quality gates, and delegation rules | [Permissions, Gates & Delegation](PERMISSIONS-QUALITY-DELEGATION.md) |
| OpenCode 2.x behavior: host gate, tools, Dispatch, pruning, goals | [OpenCode 2.x](opencode.md) |
| OpenCode 2.6.0 alignment: what changed in v2.8.1 and what remains | [OpenCode 2.6.0 Alignment](OPENCODE-2.6-ALIGNMENT.md) |

## Operate

| Topic | Page |
|---|---|
| Use Pantheon from an external autonomous agent | [External Agents](guides/external-agents.md) |
| MCP setup, entrypoints, allowlists, and pins | [MCP](MCP.md) |
| Every shipped MCP tool, including `pantheon_cost` | [MCP Tools](mcp-tools.md) |
| Memory stores, TTL, size caps, and session goals | [Memory](MEMORY.md) |
| Platform overview (OpenCode-only) | [Platforms](PLATFORMS.md) |
| Settings window and TUI (gates, presets, updates, personalization) | [Settings & TUI](SETTINGS.md) |
| Artifacts guide & `/pantheon-artifacts` TUI viewer | [Artifacts](ARTIFACTS.md) |

## Reference

| Topic | Page |
|---|---|
| Local decision router (per-turn advisory selector) | [Local Decision Router](reference/local-decision-router.md) |
| Native Jev Decisions tool and gate chain | [Native Decisions](reference/native-decisions.md) |
| Offline protocol for evaluating agent routing and task complexity | [Offline Evaluation](reference/offline-evaluation.md) |
| Performance costs and tuning knobs | [Performance](reference/performance.md) |
| Skill provenance search (`pantheon_skill_search`, shipped) | [Skill Search Design](reference/skill-search-design.md) |
| Environment variables that change behavior | [Environment Variables](reference/env-vars.md) |
| Confined script execution and approval manifests | [Code Mode](reference/code-mode.md) |

## Project

| Topic | Page |
|---|---|
| Release mechanics, gates, and tags | [Release Process](RELEASING.md) |
| `main` branch protection | [Branch Protection](BRANCH-PROTECTION.md) |
| Customer-visible roadmap themes | [Roadmap](https://github.com/ils15/pantheon-opencode/blob/main/ROADMAP.md) |
| How to contribute, and the documentation rule | [Contributing](https://github.com/ils15/pantheon-opencode/blob/main/CONTRIBUTING.md) |
| Published changes | [Changelog](https://github.com/ils15/pantheon-opencode/blob/main/CHANGELOG.md) |
| Release highlights | [Release highlights](releases/highlights.md) |

## Where things live

| Concern | Location |
|---|---|
| Agent definitions (edit here) | `src/agents/*.md` |
| Shared skills | `src/skills/<name>/SKILL.md` |
| Standards and instructions | `src/instructions/*.instructions.md` |
| Prompt templates | `prompts/*.prompt.md` |
| Slash commands | `commands/*.md` |
| MCP tool registry (canonical) | `src/mcp/` |
| Project memory (sprints, decisions) | `.pantheon/memory-bank/` |

Pantheon runs exclusively on OpenCode. Installation instructions are in
[Installation](INSTALLATION.md).
