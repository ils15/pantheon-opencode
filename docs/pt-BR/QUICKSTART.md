# Início Rápido (Quick Start)

> 🇺🇸 **English version available:** [Read in English](../QUICKSTART.md)

Este guia foi elaborado para levar você do zero ao seu primeiro resultado funcional com o **Pantheon** em menos de dez minutos.

---

## Antes de Começar (Pré-requisitos)

Certifique-se de que seu ambiente atende aos seguintes requisitos:

1. **OpenCode:** Versão 2.x instalada (suporte nativo ao host 2.x).
2. **Node.js:** Versão `>=26.3.0` (necessária para as ferramentas nativas e interface TUI do Pantheon).
3. **Python (Opcional / Legado):** Versão `3.11+` apenas se você optar pelos servidores MCP legados em Python (todas as ferramentas nativas rodam em TypeScript/Node).

---

## 1. Instalação

### Instalação Nativa como Plugin do OpenCode (Fluxo Único na v2.2.2+)

Um único comando registra em memória os 8 agentes canônicos, 17 skills, 7 comandos de servidor (mais 4 comandos TUI), o toolset nativo em TypeScript e as interfaces TUI/Desktop, sem copiar arquivos redundantes para o disco (e limpando automaticamente MCPs Python legados e cópias antigas da TUI/CLI):

```bash
opencode plugin add pantheon-opencode
```

Por que esse é o fluxo ideal:
- Funciona imediatamente em **qualquer diretório** (repositórios existentes, worktrees Git ou pastas vazias) sem `init` nem lixo no cache `_npx/`.
- Atualiza de forma limpa com `opencode plugin update pantheon-opencode` (ou `/pantheon-settings` → **Atualizações**) sem deixar cópias antigas em `.opencode/agents/` ou `plugins/pantheon-tui/` coexistindo.

---

## 2. Validar Saúde e Limpar Caches Antigos

Dentro do OpenCode, use `/pantheon-settings` para rodar o **Doctor** e **Atualizações → Legados, Drift & Limpeza** (que detecta/remove caches antigos, MCPs Python legados e também permite resetar os stores `.pantheon/` com segurança).

Em desenvolvimento local no repositório, você também pode rodar `npm run doctor`.

---

## 3. Iniciar o OpenCode

Inicie o OpenCode no seu terminal ou abra o aplicativo desktop:

```bash
opencode
```

> **Subagentes em Segundo Plano:** Sessões locais do OpenCode v2.6.0 podem criar e enviar mensagens a outras sessões diretamente, sem ativar uma flag. O step runner do Pantheon (`src/pantheon/step-runner.ts`) usa as APIs nativas `ctx.session.*`.

### O que você verá

- **Barra lateral (terminal):** versão e preset do Pantheon, contexto e custo, a equipe trabalhando agora e suas tarefas. Clique em um bloco para abri-lo.
- **Painel (`/pantheon-cockpit`):** três páginas, **Visão geral**, **Equipe** e **Etapas**. O que precisa de você fica no topo; `w` abre o subagente que está esperando.
- **Documentos e tarefas:** `/pantheon-artifacts` abre planos, relatórios e decisões; `/pantheon-todo` abre as tarefas da sessão.
- **OpenCode Desktop:** o botão **Pantheon** na barra de título abre as mesmas informações em seis abas, e o Pantheon ganha uma página própria nas configurações do Desktop. Versões e detalhes técnicos estão em [Platforms](../PLATFORMS.md) (em inglês).
- **Atualizações:** depois de atualizar, o cartão **Novidades** abre uma vez. O selo `↑ vX.Y.Z` abre `/pantheon-settings` → **Atualizações**.
- **Imagens:** cole uma captura de tela (`Ctrl+V` / `Cmd+V`) ou use `vision_describe` quando seu catálogo tiver um modelo com visão.

![Painel do terminal, página Equipe](../assets/screens/terminal-team.pt-BR.png)

![Janela do Desktop, aba Visão geral](../assets/screens/desktop-overview.pt-BR.png)

### Palavras que você vai encontrar

| Termo | Significado |
|---|---|
| **Deepwork** | Projeto salvo em fases, que continua em outra sessão. |
| **Etapas** | A lista do trabalho, com quem faz cada etapa e se ela foi verificada. |
| **Mensagens** | O que os agentes dizem uns aos outros. Você pode ler e responder. |
| **Documentos** | Planos, relatórios e decisões de arquitetura (ADR). |
| **Subagente** | Um agente aberto para uma única tarefa. |
| **Worktree** | Cópia separada do repositório, para agentes em paralelo não colidirem. |
| **Filtro de Risco (J1)** | Checagem que registra, avisa ou bloqueia ações arriscadas. |

A lista completa está no [glossário](reference/glossary.md).

---

## 4. Despachando Tarefas no Chat

O Pantheon oferece diferentes padrões de interação conforme o escopo e a complexidade do trabalho:

### A. Desenvolvimento Geral de Funcionalidades via `@zeus`
Para novas funcionalidades, aprimoramentos e fluxos estruturados:
```text
@zeus Implemente um middleware de autenticação com verificação de JWT, rate limiting e testes unitários.
```
**Como o `Coordenador (Zeus)` roteia o trabalho:**
- **Desvio Fast-Track:** Mudanças pontuais e bem delimitadas pulam o planejamento e vão direto para `Construtor (Brontes)` ou `UI/UX (Aphrodite)`.
- **Planejamento Arquitetural:** Tarefas complexas são encaminhadas para `Arquiteta (Athena)` gerar o blueprint em fases.
- **Portão de Perguntas Interativo:** Qualquer decisão técnica pendente (`decisions_needed`) aciona a ferramenta nativa `question` do OpenCode, exibindo opções estruturadas com a indicação `(Recomendado)`.
- **Implementação em TDD:** Após a aprovação do plano, `Coordenador (Zeus)` despacha `Construtor (Brontes)` em modo TDD (RED -> GREEN -> REFACTOR) e `Revisora (Themis)` para auditoria estrita.

### B. Projetos Complexos em Múltiplas Fases via `/pantheon-deepwork`
Para tarefas com mais de 10 turnos, múltiplas sessões ou grandes refatorações que exigem persistência de progresso:
```text
/pantheon-deepwork Migre a camada de acesso a dados de Prisma para Kysely com scripts de migração zero-downtime.
```
- Salva o progresso e checkpoints em `.pantheon/deepwork/<task-slug>/` (`plan.json`, `PLAN.md`, logs incrementais).
- Aloca git worktrees isolados (`<pasta-pai-do-projeto>/.pantheon-worktrees/<repo>/<tarefa>`) para especialistas trabalhando em paralelo.
- Exige aprovação no portão de auditoria da `@themis` a cada virada de fase antes de mesclar o código.

### C. Arbitragem de Decisões de Arquitetura via `/pantheon`
Para trade-offs arquiteturais, seleção de tecnologias ou revisões de segurança de alto impacto:
```text
/pantheon Devemos adotar Server-Sent Events (SSE) ou WebSockets para o feed de notificações em tempo real?
```
- Despacha a questão em paralelo para 2 ou 3 especialistas (ex: `@athena`, `@brontes`, `@themis`) no mesmo turno.
- Resolve divergências aplicando regras de precedência de domínio (Themis para Segurança, Demeter para Banco de Dados, Brontes para API, Athena para Modularidade).
- Retorna uma síntese assertiva com recomendações claras.

### D. Chamada Direta de Agentes Especialistas com `@`
- **`Construtor (Brontes)` (`@brontes` — Backend, Infra & Execução Rápida):** Correções cirúrgicas e implementação backend/infra em TDD (ou subagentes temporários para slices isolados):
  ```text
  @brontes Corrija o erro de importação no arquivo src/server.ts e atualize a porta do servidor.
  ```
- **`Explorador (Apollo)` (`@apollo` — Batedor Read-Only):** Para explorar e entender o código, mapear dependências e encontrar trechos sem qualquer risco de edições:
  ```text
  @apollo Localize onde as conexões WebSocket são autenticadas e resuma o fluxo com números de linha.
  ```
- **`UI/UX (Aphrodite)` (`@aphrodite` — Especialista Frontend):** Criação de componentes visuais, Tailwind CSS e acessibilidade WCAG.
- **`Revisora (Themis)` (`@themis` — Auditora Independente):** Verificação independente de qualidade, testes, linters e segurança.

---

## 5. Como Funciona a Execução (O Ciclo de Vida do Pantheon)

O diagrama a seguir ilustra a colaboração entre `Coordenador (Zeus)`, `Arquiteta (Athena)`, especialistas de código e `Revisora (Themis)` durante uma tarefa estruturada:

```mermaid
flowchart TD
    User(["👤 Desenvolvedor"]) -->|"Demanda de Tarefa"| Zeus["⚡ Coordenador (Zeus)"]

    Zeus -->|Mudança pontual e delimitada| FastLane["⚡ Fast-Track (Direto ao Construtor/UI)"]

    Zeus -->|Funcionalidade complexa| Athena["🏛️ @athena (Arquiteta)"]
    Athena -->|"Exploração read-only"| Apollo["🔍 @apollo (Batedor)"]
    Athena -.->|"Plano com Decisões Abertas"| Zeus

    Zeus -->|"question tool (opções interativas)"| User
    User -.->|"Seleção da opção com (Recomendado)"| Zeus

    Zeus -->|"Implementação em TDD"| Specialists["🛠️ Especialistas (@brontes, @aphrodite, @demeter)"]
    Specialists -->|"Submissão para auditoria independente"| Themis["⚖️ @themis (Auditora)"]
    Themis -->|"PASS / Validação completa"| Zeus
    Zeus -->|"Entrega final com relatório de tokens e custos"| User
```

1. **Roteamento Inteligente:** O `@zeus` avalia a complexidade. Tarefas simples vão direto ao especialista; demandas amplas passam por planejamento estruturado.
2. **Planejamento com `@athena`:** O plano é gerado em formato estruturado Deepwork (`.pantheon/deepwork/<slug>/plan.json` e `PLAN.md`).
3. **Portão de Perguntas Interativo:** Dúvidas de arquitetura (`decisions_needed`) **nunca** são deixadas como texto solto no chat. O `@zeus` invoca a ferramenta nativa `question` do OpenCode, exibindo opções estruturadas com a indicação `(Recomendado)`.
4. **Implementação em TDD:** Os especialistas escrevem testes primeiro (RED) e implementam o código até que todos passem (GREEN).
5. **Auditoria Rigorosa com `@themis`:** Nenhum código é concluído sem auditoria independente em modo somente leitura (linters, testes de regressão e segurança).
6. **Telemetria em Tempo Real:** A barra lateral da TUI e os comandos de status exibem subagentes ativos, preset de modelos e consumo de tokens em tempo real.

---

## Próximos Passos

Agora que seu primeiro despacho foi concluído, explore os tópicos avançados:

- **[Matriz de Capacidades dos Agentes](AGENT-CAPABILITY-MATRIX.md):** Saiba exatamente o que cada agente pode e não pode fazer, limites de bash e edição de código.
- **[Guia do Primeiro Projeto (Passo a Passo)](guides/first-project.md):** Um tutorial prático de ponta a ponta criando uma aplicação full-stack real.
- **[Blueprint do Deepwork](guides/deepwork.md):** Aprenda como funciona o motor de planos em JSON canônico, logs append-only e grafos Mermaid.
- **[Visão Multimodal](guides/vision.md):** Veja como colar capturas de tela para depurar layouts sem poluir seu contexto de prompt.
- **[Livro de Receitas (Cookbook)](guides/cookbook.md):** Receitas práticas prontas para copiar e colar em suas demandas diárias.
- **[Guia Completo de Instalação](INSTALLATION.md):** Pré-requisitos, instalação e escopo de projeto, superfícies de configuração, atualização e rollback, verificação e remoção.
