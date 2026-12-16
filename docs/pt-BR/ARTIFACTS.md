# Artefatos e Visualizador `/pantheon-artifacts`

> 🇺🇸 **English version available:** [Read in English](../ARTIFACTS.md)

O Pantheon armazena planos de engenharia estruturados, relatórios de auditoria/descoberta
e Architecture Decision Records (ADRs) como documentos Markdown densos e organizados dentro
do repositório — mantendo a raiz do projeto limpa e permitindo revisão tanto no
**OpenCode CLI (TUI)** quanto no **OpenCode Desktop**.

---

## 1. Onde os Artefatos Ficam e Quem os Cria

| Tipo | Localização | Produzido por | Ciclo de vida |
|---|---|---|---|
| **Planos (`PLAN`)** | `.pantheon/deepwork/<slug>/PLAN.md` | `@athena` / `/pantheon-deepwork` | Durável por tarefa/sprint (ignorado no git) |
| **Relatórios (`REPORT`)** | `.pantheon/reports/<AAAA-MM-DD>-<tópico>.md` | `@apollo` / `@themis` | Trilha de auditoria e descoberta |
| **ADRs (`ADR`)** | `docs/adr/<NNN>-<slug>.md` (e `.pantheon/memory-bank/adr/*.md`) | `@iris` (ou `spawn_ephemeral` `memory-adr`) | Decisões arquiteturais permanentes |

> [!TIP]
> Worktrees vinculados resolvem automaticamente para a raiz do repositório principal,
> portanto rodar `/pantheon-artifacts` dentro de uma worktree continua enxergando todos
> os planos, relatórios e ADRs do projeto.

---

## 2. Lendo Artefatos no OpenCode CLI (`/pantheon-artifacts`)

Dentro de qualquer sessão OpenCode no terminal, execute `/pantheon-artifacts`
(atalho `/artifacts`, ou **Pantheon: Artifacts** na paleta `Ctrl+P`) — ou clique
diretamente nos links **`▸ Plan: ...`** / **`◈ Artefatos (N)`** na **Sidebar**
ou no **rodapé da tela inicial (Home)** sempre que houver artefatos no projeto:

![Lista de artefatos no OpenCode TUI](../assets/tui/artifacts-list.png)

### Seleção, Busca e Leitura

- Use `↑` / `↓` (`k` / `j`) ou clique em uma linha para selecionar o artefato e
  pressione `Enter` (ou clique em **Abrir**) para abri-lo no leitor.
- Pressione `/` (ou clique em `[ / buscar ]`) para filtrar ao vivo por título ou
  caminho (`Enter` mantém o filtro; `Esc` limpa), `f` / `Tab` para alternar o
  tipo e `r` (ou `↻ Atualizar`) para reescanear o workspace.
- Planos exibem o selo de progresso `[feitos/total]` nas linhas da lista e em
  **Cockpit → Overview**; o subcabeçalho do leitor mostra `tarefas · linhas · tamanho · idade`.
- Se houver apenas um artefato no projeto, `/pantheon-artifacts` já abre o arquivo
  diretamente no modo leitura.

![Leitor paginado de artefatos no OpenCode TUI](../assets/tui/artifacts-reader.png)

### Controles de Teclado & Mouse

| Contexto | Tecla / Ação | Efeito |
|---|---|---|
| Lista | `↑` / `k`, `↓` / `j`, clique no item | Seleciona artefato |
| Lista | `/` / clique em `[ / buscar ]` | Busca ao vivo por título ou caminho |
| Lista | `f` / `Tab` / clique no chip | Filtra por tipo (Todos · Plan · Report · ADR) |
| Lista | `Enter` / `Espaço` / segundo clique | Abre o artefato selecionado |
| Leitor | `↑` / `↓` / `j` / `k` / roda do mouse | Rolagem suave (`<scrollbox>` em tela cheia) |
| Leitor | `n` / `→` / `PageDown` / clique em `Próxima ›` | Próxima página |
| Leitor | `p` / `←` / `PageUp` / clique em `‹ Anterior` | Página anterior |
| Leitor | `g` / `Home`, `G` / `End` | Ir para o início ou fim |
| Leitor | `b` / `Backspace` / clique em `‹ Lista` | Volta para a lista |
| Qualquer | `r` / `↻ Atualizar` | Reescanear artefatos do workspace |
| Qualquer | `m` / alternador no cabeçalho | Alterna entre rota em tela cheia e modal `xlarge` |
| Qualquer | `Esc` / `q` / clique em `[ Esc / Q ]` | Limpa a busca (se ativa) ou fecha o leitor |

O leitor formata automaticamente alertas GFM (`[NOTE]`, `[TIP]`, `[IMPORTANT]`,
`[WARNING]`, `[CAUTION]`), renderiza diagramas Mermaid (`flowchart`, `graph`,
`sequenceDiagram`, `stateDiagram`) como grafos com caixas e setas Unicode,
simplifica links `file://` e quebra títulos e listas para nunca estourar a
largura do terminal.

Por padrão `/pantheon-artifacts` abre como uma **página em tela cheia via
`ui.router`** com `<scrollbox>` para rolagem contínua (e alterna com `m` para
o modal `xlarge` quando necessário, limitando a largura modal com segurança para
não cortar linhas). Além de alertas e diagramas, o leitor estiliza títulos, listas
de tarefas (`☐` / `☑`), blocos de código e renderiza tabelas GFM como tabelas
alinhadas com bordas (com quebra por palavra em prosa mantendo tabelas, código e
diagramas inteiros). Markdown inline que o terminal não consegue estilizar
(`` `código` ``, `*ênfase*`, `~~tachado~~`, imagens, tags HTML, notas de rodapé,
escapes) é limpo em vez de vazar marcadores. A lista rola, mostra a idade e o
progresso `[feitos/total]` de cada artefato e mantém a contagem por tipo.

Superfícies relacionadas: **Cockpit → Overview** lista os três artefatos mais
recentes com selos `[feitos/total]` (`a` / `Enter` abre o leitor) e o **cockpit
do Desktop** tem uma aba *Artefatos* com a lista, busca, filtro e leitor rico
(também acessível via `/pantheon-artifacts` no Desktop).

### Memória & Playbooks — Subseções Somente Leitura (2.8)

Abaixo da lista de artefatos, o visualizador carrega duas subseções somente
leitura. Nenhuma grava nada: o banco de memória é aberto somente leitura, e
um store ausente ou corrompido exibe banner honesto em vez de se passar por
vazio.

- **Memória (`.pantheon/memory/memory.db`)** — linha de estatísticas (memórias,
  checkpoints de contexto, metas manuais, arestas e se o índice FTS5 existe).
  A caixa de busca de artefatos conduz a mesma busca FTS das ferramentas de
  memória (termos prefixo entre aspas unidos por OR, ordem BM25, teto de 20
  resultados com overflow reportado); o primeiro resultado expande seus
  vizinhos a 1 salto (somente profundidade 1, teto de 50).
- **Playbooks (`.pantheon/playbooks/<stack>.md`)** — playbooks provados
  primeiro, depois candidatos, cada um com excerto limitado (no máximo 20
  linhas / 2000 caracteres, os mesmos limites do excerto do servidor).
  Playbooks só com anti-padrões ficam separados no fim, mostrando apenas
  status e contagens de regras — o texto de regras anti-padrão nunca aparece.
  Arquivos corrompidos são contados e sinalizados enquanto playbooks válidos
  continuam listados.

A aba **Docs & Planos** do Desktop espelha os dois cards somente leitura
abaixo da sua lista de artefatos (sua caixa de busca conduz a consulta de
memória), com a mesma exclusão: conteúdo anti-padrão nunca chega às linhas.

A TUI acompanha os temas claro e escuro do host (fundos de seleção e cores
semânticas são escolhidos por modo de tema):

![Leitor de artefatos no tema claro](../assets/tui/artifacts-reader-light.png)

![Swarm do Cockpit no tema claro](../assets/tui/cockpit-swarm-light.png)

### Todo interativo (`/pantheon-todo`)

O bloco Todo da sidebar mostra o `feito/total` real e uma barra de progresso;
clicar no bloco (ou `/pantheon-todo`) abre a lista completa com texto quebrado,
filtro todos / abertos / feitos (`f`), seleção por teclado e mouse e atualização
ao vivo enquanto o agente trabalha.

![Painel de Todo interativo no OpenCode TUI](../assets/tui/todo-panel.png)

---

## 3. Lendo Artefatos e Cockpit no OpenCode Desktop

O OpenCode Desktop adiciona o `TitlebarItem` **Pantheon**, o `ComposerPill` ao
vivo (com atalhos para Cockpit, Docs & Planos e Configurações), a página **Pantheon**
em Configurações (incluindo **UI & Cockpit** e controles do **Filtro de Risco (J1)**)
e o painel **Pantheon Cockpit** com 6 abas (**Equipe & Fluxo**, **Mural da Equipe**,
**Execuções & Subagentes** com cards expansíveis de execução e abertura de sessão
via `ctx.tabs.open`, **Segurança & Passos**, **Docs & Planos** e **Config & Custos**):

- **Aba Docs & Planos & `/pantheon-artifacts`:** campo de busca ao vivo, filtro por
  tipo (`Todos` · `Plano` · `Relatório` · `Decisão (ADR)`), selos de progresso
  `[feitos/total]` em planos, leitor Markdown rico (`tarefas · linhas · tamanho · idade`)
  e os cards somente leitura de **Memória** / **Playbooks** descritos acima.
- **Aba Segurança & Passos:** fila de atenção, etapas das tarefas (`Step-Ledger`),
  saúde do workspace (**Ferramentas & Saúde**), `Objetivos & Frentes`, resumo de
  tarefas (`Todo`) e roteamento inteligente (**Smart Routing**) nos KPIs.
- **Abas Equipe & Fluxo / Execuções & Subagentes:** visões Radial/Hierarquia/Cronologia/Interações,
  inspetor por papéis e cards expansíveis de subagentes.
- **Script de sandbox Desktop:** execute `bash scripts/test-desktop-sandbox.sh --prepare`
  para preparar um workspace de validação no Desktop com planos, relatórios,
  ADRs, mensagens no board e entradas de ledger de exemplo.

![Aba Equipe & Fluxo no cockpit do Desktop](../assets/gui/cockpit-team.png)

![Aba Execuções & Subagentes no cockpit do Desktop](../assets/gui/cockpit-runs.png)

![Aba Docs & Planos no cockpit do Desktop](../assets/gui/cockpit-artifacts.png)

![Leitor de artefatos no cockpit do Desktop](../assets/gui/artifact-reader.png)

![Leitor de artefatos em tema claro do host](../assets/gui/artifact-reader-light.png)

![Aba Flightdeck no cockpit do Desktop](../assets/gui/cockpit-flightdeck.png)

O OpenCode Desktop renderiza Markdown GitHub-Flavored nativamente inline:

- **Links clicáveis de arquivo:** links no formato
  `[auth.ts](file:///caminho/absoluto/src/auth.ts#L1-L40)` saltam direto para o
  arquivo e trecho referenciados.
- **Alertas GFM & diagramas Mermaid:** blocos `> [!NOTE]`, `> [!IMPORTANT]`, tabelas
  comparativas e grafos Mermaid renderizam visualmente no app Desktop.
- **Chat limpo:** os agentes persistem a especificação completa no arquivo do
  artefato e enviam no chat apenas um resumo executivo curto junto ao pedido de
  aprovação.
