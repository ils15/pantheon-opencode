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
recentes com selos `[feitos/total]` (`a` / `Enter` abre o leitor). O **cockpit do
Desktop** (Psychoscript, veja a seção 3) tem uma aba *Docs & Planos* reduzida
somente leitura que lista planos/relatórios/ADRs confinados ao workspace e
renderiza o Markdown selecionado com `ui.markdown`; ela não traz busca ao vivo,
filtro por tipo nem as subseções Memória/Playbooks.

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

A aba **Docs & Planos** do Desktop **não** espelha estes cards: o Cockpit
Psychoscript reduzido é somente artefatos, e Memória/Playbooks mapeiam para a
ponte RPC opt-in do servidor Pantheon (registrada no servidor; validação Desktop
pendente, `a confirmar`). Conteúdo
anti-padrão continua sem nunca chegar a qualquer linha renderizada.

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

O OpenCode Desktop v2.6.7+ carrega o cockpit Pantheon como **plugin GUI
Psychoscript** (pasta `src/plugins/tui/gui/plugin.toml`, exportada por
`./gui-experimental`; CommonJS puro `init.js` + `bridge.js` + `view.js` +
`sessions.js` + `paths.js`; contrato `1.22`). O bundle Electron/SolidJS legado e sua config de build foram
removidos; o Desktop não carrega mais aquele alvo legado. O plugin mapeia estas
superfícies no contrato `ctx.Add*`/`ui.*`:

- **`TitlebarItem` Pantheon**, **`ComposerPill`** somente leitura (atalhos para
  Cockpit, Mural, Docs & Planos e Configurações) e **`SettingsPage`** (`Pantheon`:
  status/refresh do snapshot, idioma do Cockpit, snapshot completo sem redação
  opt-in, endpoint/status de token e diagnóstico; preferências no `Store` do
  host). Controles UI & Cockpit / J1 da página legada não existem mais.
- **`Panel` Pantheon Cockpit (seis abas somente leitura):** **Equipe & Fluxo**,
  **Mural da Equipe**, **Execuções & Subagentes**, **Segurança & Passos**,
  **Docs & Planos** e **Config & Custos** — abertas também por
  `/pantheon-cockpit`, `/pantheon-artifacts`, `/pantheon-settings` e pelos
  diálogos **Pantheon Cockpit** / **Diagnóstico**. O painel lê o envelope
  headless loopback do Pantheon (`pantheon.cockpit.v1`, `GET /snapshot` com
  `PANTHEON_COCKPIT=1`, redigido por padrão, `?full=1` opt-in explícito) para
  resumos persistidos de ledger/mural/prontidão. Mostra contagens, chaves/estados/
  dependências de passos, tamanhos de corpos redigidos e metadados do mural; não
  traz telemetria de tokens, jobs em processo,
  topologia SVG/animações customizadas nem cards expansíveis de execução
  (`ctx.tabs.open` foi removido).
- **Subagentes & aprovações:** **Execuções & Subagentes** lista os subagentes que
  o OpenCode informou à janela, com estado, agente, modelo e custo. Quem espera
  aprovação ou resposta vem primeiro, aparece também nas outras abas e na pílula
  do compositor, e abre com um clique ou com `/pantheon-waiting`. Um estado que o
  host não enviou aparece como "Estado não informado".
- **Atualidade:** o cabeçalho mostra a hora da leitura e avisa quando os dados
  estão desatualizados. A leitura se repete quando um subagente muda de estado e
  a cada 20 s enquanto há trabalho em andamento.
- **Aba Docs & Planos & comando `/pantheon-artifacts`:** lista artefatos
  **somente Markdown** (`.md`/`.markdown`) exatamente sob `.pantheon/deepwork`,
  `.pantheon/reports` e `docs/adr` via `Workspace.ListDirAsync` /
  `ReadFileAsync` (`paths.js` no cliente rejeita traversal/absoluto/fora da raiz/
  caracteres de controle, e o confinamento do Workspace é defesa em
  profundidade; sem leitura ampla do workspace) e renderiza o artefato
  selecionado com `ui.markdown`. O RPC `read-artifact` do servidor aplica as
  mesmas raízes/extensões e apenas arquivos regulares ≤512 KiB; o cliente
  também ignora entradas listadas acima de 512 KiB e recusa leituras grandes. A tabela
  ordena por nome, tipo ou data e filtra por tipo. Busca ao vivo, selos `[feitos/total]` e cards de Memória/Playbooks não
  fazem parte da aba Desktop reduzida (o leitor TUI `/pantheon-artifacts` acima
  mantém esses recursos).
- **Escritas, capabilities & confiança:** o plugin declara apenas a capability
  `network` para o GET loopback, suficiente para o caminho somente leitura. O
  Desktop pergunta *Habilitar plugin "Pantheon Cockpit"?* na primeira execução
  para plugins instalados/pacote e lista a capability pedida. O RPC de servidor
  `pantheon.bridge` é registrado no lado servidor em `src/plugin.ts` Fase 0.6
  via `RpcDomain.register` com feature-detect (no-op em hosts antigos;
  `snapshot`/`postBoardMessage`/`saveSettings`/`runAction`). Escritas da GUI
  continuam **desabilitadas por padrão**: exigem `cockpitRpc: true` explícito, a
  capability `server-write` do host (intencionalmente não declarada ainda
  enquanto a validação no Desktop v2.6.0 real estiver pendente; IDs de RPC são
  globais do host) e um probe de ponte bem-sucedido. A aprovação da capability
  `server-write` do host é o único portão — não existe auth do Pantheon — e o
  endpoint loopback é somente GET/HEAD, então escritas falham fechadas. Prefs da
  janela ficam no `Store` do host (`prefs`); o `saveSettings` do servidor
  persiste uma cópia separada permitida (`tab`, `locale`, `full`) em plugin
  storage `pantheon.gui.settings` via `context.storage`, não no Store da janela.
- **Gate de validação:** nenhum binário OpenCode Desktop v2.6.0 está instalado
  neste ambiente de desenvolvimento (apenas CLI `opencode v2.6.0`), então o
  prompt real de capability, a renderização, `--plugin-dir`/`--plugin-hot` e os
  fluxos de autorização permanecem um **gate manual de validação no Desktop
  v2.6.0**.
- **Script de sandbox Desktop:** execute `bash scripts/test-desktop-sandbox.sh --prepare`
  para preparar a pasta `gui/plugin.toml` + dist da TUI e semear um workspace de
  validação com planos, relatórios, ADRs, mensagens no mural e entradas de
  ledger. `scripts/capture-gui-screenshots.mjs` é apenas um validador paper-host
  seco e não grava PNGs.

> **Capturas legadas:** as imagens abaixo (`assets/gui/*.png`) foram capturadas
> do Cockpit Electron/SolidJS pré-v2.6 e ficam como artefatos históricos. Elas
> não representam a renderização Psychoscript reduzida e devem ser regeneradas
> durante o gate manual de validação no OpenCode Desktop v2.6.0.

![Captura legada pré-v2.6 de Equipe & Fluxo](../assets/gui/cockpit-team.png)

![Captura legada pré-v2.6 de Execuções & Subagentes](../assets/gui/cockpit-runs.png)

![Captura legada pré-v2.6 de Docs & Planos](../assets/gui/cockpit-artifacts.png)

![Captura legada pré-v2.6 do leitor de artefatos](../assets/gui/artifact-reader.png)

![Captura legada pré-v2.6 do leitor em tema claro](../assets/gui/artifact-reader-light.png)

![Captura legada pré-v2.6 da aba Flightdeck](../assets/gui/cockpit-flightdeck.png)

O OpenCode Desktop renderiza Markdown GitHub-Flavored nativamente inline:

- **Links clicáveis de arquivo:** links no formato
  `[auth.ts](file:///caminho/absoluto/src/auth.ts#L1-L40)` saltam direto para o
  arquivo e trecho referenciados.
- **Alertas GFM & diagramas Mermaid:** blocos `> [!NOTE]`, `> [!IMPORTANT]`, tabelas
  comparativas e grafos Mermaid renderizam visualmente no app Desktop.
- **Chat limpo:** os agentes persistem a especificação completa no arquivo do
  artefato e enviam no chat apenas um resumo executivo curto junto ao pedido de
  aprovação.
