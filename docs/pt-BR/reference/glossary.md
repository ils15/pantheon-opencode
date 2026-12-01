# Glossário em Linguagem Simples do Pantheon

> 🇺🇸 **English version available:** [Read in English](../../reference/glossary.md)

O Pantheon adota rótulos simples e orientados a papéis na **TUI de Terminal** e no **OpenCode Desktop**, para que qualquer pessoa entenda o que cada painel faz sem precisar decorar jargões internos.

> [!NOTE]
> **Compatibilidade:** IDs internos de ferramentas (`pantheon_step_ledger`, `pantheon_board`, `spawn_ephemeral`), comandos (`/pantheon-cockpit`, `/pantheon-artifacts`, `/pantheon-todo`, `/pantheon-settings`) e caminhos em disco (`.pantheon/`, `docs/adr/`) permanecem **inalterados**. Apenas os rótulos visíveis e os guias de entrada foram simplificados.

## Mapa de Nomenclatura & Conceitos

| Nomenclatura Atual | EN Proposto | pt-BR Proposto | Descrição Simplificada | Por que Mudou | Impacto Técnico & Compatibilidade |
|---|---|---|---|---|---|
| **Artifacts** | **Docs & Plans** (`Plan` · `Report` · `Decision (ADR)`) | **Docs & Planos** (`Plano` · `Relatório` · `Decisão (ADR)`) | Planos em Markdown, relatórios de auditoria e decisões arquiteturais do projeto. | "Artefatos" soa abstrato para iniciantes; "Docs & Planos" diz exatamente o que há ali. | Comando `/pantheon-artifacts` e caminhos `.pantheon/` / `docs/adr/` permanecem iguais. |
| **Dispatch** | **Subagents (Dispatch)** | **Subagentes (Dispatch)** | Lista ao vivo dos agentes filhos delegados que estão rodando ou concluídos. | Deixa claro que o bloco acompanha tarefas de subagentes. | Chave da sidebar e API `collectDispatch` permanecem iguais. |
| **Swarm** | **Team** / **Team & Flow** | **Equipe** / **Equipe & Fluxo** | Visão ao vivo de todos os agentes ativos, linha do tempo e trocas. | Troca jargão técnico por linguagem natural de colaboração em equipe. | `pantheon_board` e o runtime de swarm permanecem iguais. |
| **Flightdeck** | **Safety & Steps** | **Segurança & Passos** | Fila de ações com aprovações pendentes, bloqueios e progresso das etapas. | Metáfora de aviação escondia que a aba mostra segurança e progresso. | ID `'flightdeck'` e exportação de replay permanecem iguais. |
| **Cockpit** | **Pantheon Cockpit** / **Mission Control** | **Pantheon Cockpit** | Painel visual principal para acompanhar agentes, tarefas, planos e configurações. | Mantido como nome da superfície, acompanhado de abas autoexplicativas. | Comando `/pantheon-cockpit` e ID `cockpit` permanecem iguais. |
| **Step Ledger** | **Task Steps** | **Etapas das Tarefas** | Checklist verificado de passos planejados, testes e status de conclusão. | "Ledger" remete a contabilidade; "Etapas das Tarefas" é imediato. | Ferramenta `pantheon_step_ledger` e `.pantheon/ledger/step-ledger.json` permanecem iguais. |
| **Receipts** | **Verification Proof** | **Comprovantes de Verificação** | Hashes de arquivos e códigos de saída de testes que provam que a etapa passou. | Explica o propósito sem soar burocrático. | Campos `receiptId` e schema JSON permanecem iguais. |
| **Gates** | **Approval Gates** / **Safety Checks** | **Portões de Aprovação** / **Verificações de Segurança** | Pontos de parada para sua aprovação ou checagens automáticas de qualidade. | Mostra que os portões protegem o usuário em vez de travar sem motivo. | Chaves de `pantheon-overrides.json` permanecem iguais. |
| **Agent Forge** | **Custom Specialists** (`/pantheon-forge`) | **Especialistas Sob Medida** (`/pantheon-forge`) | Assistente que detecta sua stack e cria agentes especializados para o projeto. | Descreve o resultado prático em vez da metáfora. | `/pantheon-forge` e `pantheon_agent_forge` permanecem iguais. |
| **Checkpoints** | **Saved Snapshots** | **Pontos de Restauração** | Baselines no Git salvos antes de edições para reverter falhas com segurança. | Deixa claro que protege a árvore de trabalho contra edições quebradas. | `refs/pantheon/step-baselines/*` e checkpoints Git permanecem iguais. |
| **Deepwork** | **Multi-Phase Project** (`/pantheon-deepwork`) | **Projeto Multifase** (`/pantheon-deepwork`) | Fluxo multifase salvo em disco que retoma entre sessões. | Liga o nome do comando à execução durável em fases. | `/pantheon-deepwork` e `.pantheon/deepwork/<slug>/` permanecem iguais. |
| **Handoff** | **Agent Handoffs** | **Trocas entre Agentes** | Resumo estruturado passado quando um especialista delega ou devolve trabalho. | Dá contexto ("entre Agentes") para facilitar a leitura no painel. | `pantheon_board` e formato do handoff permanecem iguais. |
| **Harness** | **Orchestration Runtime** | **Ambiente de Orquestração** | O plugin, ferramentas e proteções que coordenam os agentes no OpenCode. | Evita jargão interno de engenharia na introdução. | Ajuste apenas documental; impacto zero no código. |
| **ADR** | **Decision (ADR)** | **Decisão (ADR)** | Architecture Decision Record documentando o porquê de uma escolha técnica. | Expande a sigla logo de início para quem não a conhece. | Caminho `docs/adr/<NNN>-<slug>.md` e tipo `'adr'` permanecem iguais. |
| **Worktree** | **Isolated Branch Copy (Worktree)** | **Cópia Isolada (Worktree)** | Diretório Git separado para agentes em paralelo não sobrescreverem arquivos. | Explica Git worktrees em uma frase para quem nunca usou. | `.pantheon-worktrees/` e `ctx.worktree.transform` permanecem iguais. |
| **Ephemeral** | **Runs & Subagents** | **Execuções & Subagentes** | Subagentes temporários de tarefa única disparados em paralelo. | Troca "Efêmeros & Bots" pelo que você realmente inspeciona: execuções. | `spawn_ephemeral` e ID `'ephemeral'` permanecem iguais. |
| **Agora Board** | **Team Board** | **Mural da Equipe** | Feed compartilhado de coordenação onde agentes postam e você pode responder. | Troca o termo grego/interno por um conceito familiar de equipe. | `pantheon_board` e `.pantheon/board/messages.ndjson` permanecem iguais. |
| **J1** | **Risk Filter (J1)** | **Filtro de Risco (J1)** | Filtro de segurança que registra, avisa ou bloqueia ações arriscadas. | Explica o que o `J1` faz mantendo o identificador curto como referência. | Chaves `j1` e variáveis de ambiente permanecem iguais. |
| **Decision (Jev)** | **Smart Routing (Jev)** | **Roteamento Inteligente (Jev)** | Seletor consultivo que resolve escolhas ambíguas de roteamento automaticamente. | Explica o papel da função em vez de expor apenas um codinome interno. | `pantheon_local_decision` e `decision-router.json` permanecem iguais. |
