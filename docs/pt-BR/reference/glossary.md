# Glossário em Linguagem Simples do Pantheon

> 🇺🇸 **English version available:** [Read in English](../../reference/glossary.md)

O Pantheon adota rótulos simples e orientados a papéis na **TUI de Terminal** e no **OpenCode Desktop**, para que qualquer pessoa entenda o que cada painel faz sem precisar decorar jargões internos.

> [!NOTE]
> **Compatibilidade:** IDs internos de ferramentas (`pantheon_step_ledger`, `pantheon_board`, `spawn_ephemeral`), comandos (`/pantheon-cockpit`, `/pantheon-artifacts`, `/pantheon-todo`, `/pantheon-settings`) e caminhos em disco (`.pantheon/`, `docs/adr/`) permanecem **inalterados**. Apenas os rótulos visíveis e os guias de entrada foram simplificados.

## Mapa de Nomenclatura & Conceitos

| Nomenclatura Atual | EN Atual | pt-BR Atual | Descrição Simplificada | Por que Mudou | Impacto Técnico & Compatibilidade |
|---|---|---|---|---|---|
| **Artifacts** | **Documents** (`Plan` · `Report` · `Decision (ADR)`) | **Documentos** (`Plano` · `Relatório` · `Decisão (ADR)`) | Planos em Markdown, relatórios de auditoria e decisões arquiteturais do projeto. | "Artefatos" soa abstrato para iniciantes; "Documentos" diz exatamente o que há ali. | Comando `/pantheon-artifacts` e caminhos `.pantheon/` / `docs/adr/` permanecem iguais. |
| **Dispatch** | **Team** (sidebar) | **Equipe** (barra lateral) | Lista ao vivo dos agentes filhos delegados que estão rodando ou concluídos. | Deixa claro que o bloco acompanha tarefas de subagentes. | Chave da sidebar e API `collectDispatch` permanecem iguais. |
| **Swarm** | **Team** (terminal) / **Overview** (Desktop) | **Equipe** (terminal) / **Visão geral** (Desktop) | Visão ao vivo de todos os agentes ativos, linha do tempo e trocas. | Troca jargão técnico por linguagem natural de colaboração em equipe. | Desde a 2.13 o id da página e o canal do mural são `team`; `swarm` continua sendo lido. |
| **Flightdeck** | **Steps** e **Diagnostics** | **Etapas** e **Diagnóstico** | O que está pronto, em andamento, bloqueado ou na fila; o diagnóstico guarda eventos, rastros e auditoria. | A metáfora de aviação escondia o que a aba mostra. | ID `'flightdeck'` e exportação de replay permanecem iguais. |
| **Cockpit** | **Pantheon Cockpit** / **Mission Control** | **Pantheon Cockpit** | Painel visual principal para acompanhar agentes, tarefas, planos e configurações. | Mantido como nome da superfície, acompanhado de abas autoexplicativas. | Comando `/pantheon-cockpit` e ID `cockpit` permanecem iguais. |
| **Step Ledger** | **Steps** | **Etapas** | Checklist verificado de passos planejados, testes e status de conclusão. | "Ledger" remete a contabilidade; "Etapas" é imediato. | Ferramenta `pantheon_step_ledger` e `.pantheon/ledger/step-ledger.json` permanecem iguais. |
| **Receipts** | **Verification Proof** | **Comprovantes de Verificação** | Hashes de arquivos e códigos de saída de testes que provam que a etapa passou. | Explica o propósito sem soar burocrático. | Campos `receiptId` e schema JSON permanecem iguais. |
| **Gates** | **Approval Gates** / **Safety Checks** | **Portões de Aprovação** / **Verificações de Segurança** | Pontos de parada para sua aprovação ou checagens automáticas de qualidade. | Mostra que os portões protegem o usuário em vez de travar sem motivo. | Chaves de `pantheon-overrides.json` permanecem iguais. |
| **Agent Forge** | **Custom Specialists** (`/pantheon-forge`) | **Especialistas Sob Medida** (`/pantheon-forge`) | Assistente que detecta sua stack e cria agentes especializados para o projeto. | Descreve o resultado prático em vez da metáfora. | `/pantheon-forge` e `pantheon_agent_forge` permanecem iguais. |
| **Checkpoints** | **Saved Snapshots** | **Pontos de Restauração** | Baselines no Git salvos antes de edições para reverter falhas com segurança. | Deixa claro que protege a árvore de trabalho contra edições quebradas. | `refs/pantheon/step-baselines/*` e checkpoints Git permanecem iguais. |
| **Deepwork** | **Multi-Phase Project** (`/pantheon-deepwork`) | **Projeto Multifase** (`/pantheon-deepwork`) | Fluxo multifase salvo em disco que retoma entre sessões. | Liga o nome do comando à execução durável em fases. | `/pantheon-deepwork` e `.pantheon/deepwork/<slug>/` permanecem iguais. |
| **Handoff** | **Agent Handoffs** | **Trocas entre Agentes** | Resumo estruturado passado quando um especialista delega ou devolve trabalho. | Dá contexto ("entre Agentes") para facilitar a leitura no painel. | `pantheon_board` e formato do handoff permanecem iguais. |
| **Harness** | **Orchestration Runtime** | **Ambiente de Orquestração** | O plugin, ferramentas e proteções que coordenam os agentes no OpenCode. | Evita jargão interno de engenharia na introdução. | Ajuste apenas documental; impacto zero no código. |
| **ADR** | **Decision (ADR)** | **Decisão (ADR)** | Architecture Decision Record documentando o porquê de uma escolha técnica. | Expande a sigla logo de início para quem não a conhece. | Caminho `docs/adr/<NNN>-<slug>.md` e tipo `'adr'` permanecem iguais. |
| **Worktree** | **Isolated Branch Copy (Worktree)** | **Cópia Isolada (Worktree)** | Diretório Git separado para agentes em paralelo não sobrescreverem arquivos. | Explica Git worktrees em uma frase para quem nunca usou. | `.pantheon-worktrees/` e `ctx.worktree.transform` permanecem iguais. |
| **Ephemeral** | **Subagents** | **Subagentes** | Subagentes temporários de tarefa única disparados em paralelo. | Troca "Efêmeros & Bots" pelo nome que o OpenCode já usa. | `spawn_ephemeral` e seus arquétipos permanecem iguais. |
| **Agora Board** | **Messages** / **Agent messages** | **Mensagens** / **Conversas entre agentes** | Feed compartilhado de coordenação onde agentes postam e você pode responder. | Troca o termo grego/interno por um conceito familiar de equipe. | `pantheon_board` e `.pantheon/board/messages.ndjson` permanecem iguais. |
| **Decision (Jev)** | **Decision model** | **Modelo de decisão** | Modelo opcional que os agentes consultam quando duas opções estão próximas. | Diz o que é, em vez de um codinome interno. | `pantheon_jev_decide` e `decision-router.json` permanecem iguais. |
