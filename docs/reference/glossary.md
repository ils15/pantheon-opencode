# Pantheon Plain-Language Glossary

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](../pt-BR/reference/glossary.md)

Pantheon uses simple, role-first labels across its **Terminal TUI** and **OpenCode Desktop** interfaces so newcomers can understand what each panel does without memorizing internal jargon.

> [!NOTE]
> **Backward Compatibility:** Internal tool IDs (`pantheon_step_ledger`, `pantheon_board`, `spawn_ephemeral`), slash commands (`/pantheon-cockpit`, `/pantheon-artifacts`, `/pantheon-todo`, `/pantheon-settings`), and on-disk directories (`.pantheon/`, `docs/adr/`) remain **unchanged**. Only user-facing UI labels and onboarding docs were simplified.

## Nomenclature & Concept Map

| Current Nomenclature | Current EN | Current pt-BR | Simplified Description | Why Changed | Technical & Compatibility Impact |
|---|---|---|---|---|---|
| **Artifacts** | **Documents** (`Plan` · `Report` · `Decision (ADR)`) | **Documentos** (`Plano` · `Relatório` · `Decisão (ADR)`) | Markdown plans, audit reports, and architecture decisions generated for your project. | "Artifacts" sounds abstract to newcomers; "Documents" states what is inside. | `/pantheon-artifacts` command and `.pantheon/` / `docs/adr/` paths stay unchanged. |
| **Dispatch** | **Team** (sidebar) | **Equipe** (barra lateral) | Live list of delegated child agents currently running or finished. | Clarifies that the block tracks subagent tasks rather than an internal queue. | Sidebar key and `collectDispatch` API remain unchanged. |
| **Swarm** | **Team** (terminal) / **Overview** (Desktop) | **Equipe** (terminal) / **Visão geral** (Desktop) | Live view of all active agents, their timeline, and handoffs. | Plain team language. | Since 2.13 the page id and the board channel are `team`; `swarm` is still read. |
| **Flightdeck** | **Steps** and **Diagnostics** | **Etapas** e **Diagnóstico** | What is done, in progress, blocked or waiting; the diagnostics hold events, traces and the audit trail. | Aviation jargon obscured what the tab shows. | Tab ID `'flightdeck'` and replay export stay unchanged. |
| **Cockpit** | **Pantheon Cockpit** / **Mission Control** | **Pantheon Cockpit** | Main visual dashboard for monitoring agents, tasks, plans, and settings. | Kept as product surface name paired with plain-language sub-tab titles. | `/pantheon-cockpit` command and `cockpit` panel ID stay unchanged. |
| **Step Ledger** | **Steps** | **Etapas** | Verified checklist of planned steps, test runs, and completion status. | "Ledger" sounds like accounting; "Steps" is immediately clear. | `pantheon_step_ledger` tool and `.pantheon/ledger/step-ledger.json` stay unchanged. |
| **Receipts** | **Verification Proof** | **Comprovantes de Verificação** | Recorded file hashes and test exit codes proving a step actually passed. | Explains why checks are recorded without sounding bureaucratic. | `receiptId` fields and JSON schema stay unchanged. |
| **Gates** | **Approval Gates** / **Safety Checks** | **Portões de Aprovação** / **Verificações de Segurança** | Checkpoints where Pantheon pauses for your approval or runs automated checks. | Makes clear that gates protect the user rather than blocking arbitrarily. | `pantheon-overrides.json` gate keys stay unchanged. |
| **Agent Forge** | **Custom Specialists** (`/pantheon-forge`) | **Especialistas Sob Medida** (`/pantheon-forge`) | Wizard that detects your tech stack and creates project-specific agents. | Describes the practical outcome instead of a metaphor. | `/pantheon-forge` and `pantheon_agent_forge` stay unchanged. |
| **Checkpoints** | **Saved Snapshots** | **Pontos de Restauração** | Git-tracked baselines saved before edits so failed steps can roll back safely. | Clarifies that checkpoints protect your working tree from broken edits. | `refs/pantheon/step-baselines/*` and git checkpoint logic stay unchanged. |
| **Deepwork** | **Multi-Phase Project** (`/pantheon-deepwork`) | **Projeto Multifase** (`/pantheon-deepwork`) | Saved multi-step workflow that resumes cleanly across sessions. | Connects the command name to durable, resumable project execution. | `/pantheon-deepwork` and `.pantheon/deepwork/<slug>/` stay unchanged. |
| **Handoff** | **Agent Handoffs** | **Trocas entre Agentes** | Structured brief passed when one specialist delegates or returns work to another. | Adds context ("Agent") so users know it tracks inter-agent communication. | `pantheon_board` and handoff brief structure stay unchanged. |
| **Harness** | **Orchestration Runtime** | **Ambiente de Orquestração** | The plugin, tools, and guardrails coordinating OpenCode agents together. | Avoids internal engineering jargon in user-facing onboarding. | Documentation-only clarification; zero code impact. |
| **ADR** | **Decision (ADR)** | **Decisão (ADR)** | Architecture Decision Record documenting why a key technical choice was made. | Expands the acronym on first sight so newcomers understand its purpose. | `docs/adr/<NNN>-<slug>.md` path and `'adr'` kind stay unchanged. |
| **Worktree** | **Isolated Branch Copy (Worktree)** | **Cópia Isolada (Worktree)** | Separate Git working directory so parallel agents do not overwrite each other. | Explains Git worktrees in one sentence for developers unfamiliar with them. | `.pantheon-worktrees/` and `ctx.worktree.transform` stay unchanged. |
| **Ephemeral** | **Subagents** | **Subagentes** | Temporary single-task subagents spawned for bounded parallel work. | Replaces "Ephemeral & Bots" with what the user actually inspects: subagent runs. | `spawn_ephemeral` tool and its archetypes stay unchanged. |
| **Agora Board** | **Messages** / **Agent messages** | **Mensagens** / **Conversas entre agentes** | Shared coordination feed where agents post updates and you can reply. | Replaces Greek/internal naming with a familiar collaboration concept. | `pantheon_board` and `.pantheon/board/messages.ndjson` stay unchanged. |
| **Decision (Jev)** | **Decision model** | **Modelo de decisão** | Optional model the agents ask when two options are close. | Says what it is instead of an internal codename. | `pantheon_jev_decide` and `decision-router.json` stay unchanged. |
