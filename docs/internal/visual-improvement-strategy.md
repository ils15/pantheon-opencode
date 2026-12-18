# Estratégia de melhoria visual — TUI, GUI e Cockpit

Documento interno. Registra o diagnóstico, o que já foi entregue e o plano por
fases para as superfícies visuais do Pantheon (sidebar, Cockpit, leitor de
artefatos, Todo, GUI Desktop). Dono: quem mantém `src/plugins/tui`.

## 1. Diagnóstico (o que incomodava)

| # | Sintoma | Causa raiz |
|---|---|---|
| 1 | Artefatos ruins de ler na TUI | Formatador devolvia `string[]` sem estilo; tabelas, listas de tarefas, código inline e imagens saíam como Markdown cru; diálogo `large` fixo, 76 colunas e 16 linhas por página |
| 2 | Swarm sem informação útil | Mostrava só `@agente` + barra; sem tarefa, sem atividade, sem espera por permissão; o Gantt parava no último `updated` de filhos ainda rodando |
| 3 | Cockpit com dados errados/ausentes | `cockpit.tsx` lia acessores V1 (`session.info`, `session.messages`) inexistentes no OpenCode 2.x → título, contexto e custo vazios; gráfico "velocity" era inventado quando não havia subagentes |
| 4 | Sidebar com itens "mortos" | Só `Plan` e `Artefatos` eram clicáveis; Dispatch, `+N`, tools/gate, versão e Todo eram texto sem ação |
| 5 | Todo pouco útil | Limite de 6 linhas truncadas em 28 colunas, contador `done/total` calculado só sobre as linhas visíveis (errado), sem interação |
| 6 | GUI atrás da TUI | Sem leitor de artefatos (só um contador lendo `.pantheon/plans`, diretório que não existe), sem fila de atenção nem step-ledger |

## 2. Princípios

1. **Nenhum pixel morto.** Tudo que é exibido ou leva a algo (clique/tecla) ou é claramente informativo; itens acionáveis levam `›`.
2. **Uma fonte de dados por conceito.** Cockpit, sidebar e painel Dispatch usam o mesmo coletor (`collectDispatch`); TUI e GUI usam o mesmo scanner/formatador de artefatos.
3. **Camada pura + casca fina.** Toda lógica nova vive em módulos sem JSX (`artifacts-state`, `cockpit-state`, `todo-state`) com testes `node:test`; os `.tsx` só desenham.
4. **Nunca inventar dado.** Sem leitura → "(sem leitura)", não um gráfico plausível.
5. **Degradar com graça.** Cada acessor do host é `try/catch`; terminal estreito reduz, não quebra.

## 3. Entregue neste ciclo

- **Artefatos (`/pantheon-artifacts`)**: rota em tela cheia via `ui.router` com `<scrollbox>` (e alternância `m` para modal `xlarge` com largura limitada sem corte na borda direita), busca ao vivo `/`, atualização `r`, progresso `[done/total]` nos planos, subcabeçalho `tasks · lines · size · age`, linhas estilizadas (`h1…h3`, `bullet`, `task-*`, `alert-*`, `code`, `diagram`, `table`), tabelas GFM com bordas e limpeza de Markdown inline.
- **Cockpit TUI**: Swarm com descrição + atividade ao vivo + eixo de tempo (janela de 30 min), duração de filhos rodando até `now`, espera por permissão/pergunta na fila de atenção, Overview com artefatos recentes + `[done/total]` (`a`/Enter abre o leitor), medidor de contexto colorido por limiar, telemetria via acessores V2.
- **Sidebar & Limpeza de Comandos**: `Clickable` em Dispatch, tools/gate (abre Flightdeck), versão (abre Cockpit) e Todo; contador Todo corrigido + barra de progresso; comandos consolidados para 8 de servidor + 4 de TUI (`/pantheon-consolidate` incorporado em `/pantheon-optimize`; removidos `/pantheon-updates`, `/pantheon-whats-new` e `/dispatch`).
- **Todo (`/pantheon-todo`)**: texto quebrado, filtro `f`, seleção e atualização ao vivo (inclusive para listas em modo código).
- **GUI Desktop (Psychoscript v2.6.0):** plugin folder `src/plugins/tui/gui/plugin.toml` (contract 1.0, plain CommonJS, sem Electron/SolidJS/DOM) com `Panel` Pantheon Cockpit somente leitura (abas Team & Flow, Team Board, Runs & Subagents, Safety & Steps, Docs & Plans, Settings & Costs), `TitlebarItem`, `ComposerPill`, `SettingsPage` + `[[settings_search]]`, comandos `/pantheon-cockpit`, `/pantheon-artifacts`, `/pantheon-settings`, diálogos e preferências no `Store` do host (`prefs`). Capability mínima declarada: apenas `network` (GET `/snapshot` no endpoint loopback `PANTHEON_COCKPIT=1`), suficiente para o caminho somente leitura. O RPC de servidor `pantheon.bridge` é registrado no lado servidor (Fase 0.6, `RpcDomain.register`, feature-detect; métodos `snapshot`/`postBoardMessage`/`saveSettings`/`runAction`), mas escritas da GUI ficam desabilitadas por padrão: exigem `cockpitRpc: true` explícito, aprovação da capability `server-write` do host (omitida de propósito enquanto a validação no Desktop v2.6.0 real estiver pendente; o único portão RPC, sem auth do Pantheon) e probe bem-sucedido. Prefs da janela ficam no `Store` do host (`prefs`); `saveSettings` do servidor grava cópia separada em `pantheon.gui.settings`. Artefatos são somente Markdown sob `.pantheon/deepwork`, `.pantheon/reports`, `docs/adr` (`.md`/`.markdown`; servidor limita a arquivos regulares ≤512 KiB). Artefatos usam leitura confinada do `Workspace`; o envelope headless não traz sessões ao vivo, custo, memória ou playbooks. Helper de staging: `scripts/test-desktop-sandbox.sh`.

## 4. Plano por fases

### Fase 1 — Validação visual real (TUI e capturas feitas; pendente Desktop real e revisão manual)
- **Feito (TUI real):** build empacotado e instalado só no sandbox (`~/pantheon-sandbox`), OpenCode real num `tmux` 150×46: Home, `/pantheon-artifacts` (lista, leitor, tabela, diagrama, cores ANSI), `/pantheon-cockpit` (Overview, Swarm, atalho `a`), sidebar de sessão real e `/pantheon-todo` com uma lista gerada por `todowrite` de verdade. Achou: Todo nunca aparecendo (formato do host), régua do leitor não reativa, linhas de tabela em cinza.
- **Feito (Swarm real):** dois subagentes (`@apollo`, `@hermes`) delegados no sandbox e o Cockpit aberto durante a execução: tarefa, atividade (`↳ read · README.md`), duração viva, falha marcada na fila de atenção. Achou o eixo de 123 h (janela agora de 30 min).
- **Feito (tema claro):** modo `light` pelo palette do OpenCode (`Color mode`); corrigida a linha/chip selecionada (que ficava escura sob texto escuro) e trocados os tons pastel (verdes/azuis/laranjas, incluindo `☑`) por cores de contraste AA no leitor de artefatos, Todo, Cockpit e painel Desktop (alinhado ao `CHANGELOG.md`; confirmação final de contraste no Desktop real segue pendente).
- **Feito (capturas PNG):** regenerados e atualizados os PNGs em `docs/assets/tui/` (`artifacts-list.png`, `artifacts-list-light.png`, `artifacts-reader.png`, `artifacts-reader-light.png`, `cockpit-overview.png`, `cockpit-swarm.png`, `cockpit-swarm-light.png`, `cockpit-flightdeck.png`, `todo-panel.png`) e adicionados os PNGs da GUI em `docs/assets/gui/` (`cockpit-flightdeck.png`, `cockpit-artifacts.png`, `artifact-reader.png`, `artifact-reader-light.png`).
- **Feito (GUI harness):** o harness antigo (`gui-experimental` + Chrome headless) foi substituído por um paper host Psychoscript (`scripts/capture-gui-screenshots.mjs`) que carrega `plugin.toml` + `init.js` com `@opencode/plugin`/`@opencode/ui` simulados e valida contribuições/abas contra um snapshot semeado, sem gravar PNGs. A validação visual real exige **OpenCode Desktop v2.6.0** (gate manual pendente).
- **Feito (headless):** renderização dos componentes reais (`testRender` do OpenTUI sob `bun --conditions=browser`) de Artefatos, Todo e das três abas do Cockpit em 80/110/130 colunas. Achou e corrigiu: eixo do Gantt deslocado, linha do Swarm quebrando em 80 colunas, item da fila de atenção sem dizer o motivo, leitor mais largo que a tela em 80 colunas.
- **Pendente:** scripts `.tape` (VHS) em `docs/assets/tui/` para as novas capturas automatizadas (os PNGs atuais já substituíram `artifacts-*.png` / `cockpit-*.png` via sandbox/harness).
- **Pendente:** teste manual no sandbox (`bash ~/pantheon-sandbox/run-test.sh`) em 80, 120 e 200 colunas, tema claro e escuro.
- Critério de saída: nenhuma linha estoura largura; nenhum texto ilegível em tema claro (incluindo no Desktop real).

### Fase 2 — Cobertura de interação
- Teste de contrato que percorre o JSX do sidebar e falha se um `<text>` de bloco estiver fora de `Clickable` sem anotação `// informational`.
- Navegação por teclado no sidebar (foco + Enter) para quem não usa mouse.
- Cockpit: Enter na fila de atenção abre o filho/artefato relacionado (hoje só Overview abre artefato).

### Fase 3 — Paridade GUI
- Todo na GUI (hoje o processo main não enxerga o transcript; expor via `ctx.sessions` no renderer).
- Renderização rica no leitor GUI (tabelas HTML reais, Mermaid como SVG) em vez de monoespaçado.
- Substituir polling do snapshot por eventos quando o host expuser.

### Fase 4 — Densidade e personalização
- Presets de densidade (`compact` / `comfortable`) em `tui-prefs` controlando limite de linhas do Todo e largura do leitor.
- Tema de severidade único (hoje cores hexadecimais espalhadas em `cockpit.tsx`/`index.tsx`) derivado do tema do host.
- i18n completa: strings novas do Cockpit ainda estão inline (PT/EN) fora de `settings-i18n`.

### Fase 5 — Observabilidade do próprio visual
- Métrica de tempo de render do sidebar (já recalcula por evento) com orçamento; cache de `scanPantheonArtifacts` por mtime.
- Snapshot tests de texto (golden) para `formatArtifactBlocks` e `formatTodoPanelRows`.

## 5. Estratégia geral de melhoria do repositório

1. **Gate verde sempre**: `npm run lint`, `npm run typecheck`, `npm run check:generated` e os testes `tests/tui-*.test.mjs` em cada PR; `dist` regenerado junto (`cd src/plugins/tui && npm run build`).
2. **Quebrar arquivos gigantes**: `index.tsx` (~6k linhas) concentra sidebar, dispatch, todo e comandos; o legado `gui.tsx` (~9k) foi aposentado pelo plugin Psychoscript `gui/` (`plugin.toml` + `init.js`/`bridge.js`/`view.js`). Extrair por bloco (`sidebar/`, `dispatch/`, `todo/`) mantendo as exportações públicas que os testes importam.
3. **Testes de comportamento em vez de regex em fonte**: vários testes `tui-*` fazem `assert.match` no texto do `.tsx`. Migrar para renderizar os componentes com o runtime de teste do OpenTUI e inspecionar a árvore.
4. **Flakiness**: `tui-dispatch-panel` (`tick: 80 ms…`) já falhou uma vez sob carga paralela; trocar `sleep` por relógio injetado.
5. **Documentação viva**: cada PR visual atualiza `docs/ARTIFACTS.md`, cookbook (EN + pt-BR) e `docs/assets/tui`; `docs:check-cookbook` ampliado para validar os novos comandos (`/pantheon-todo`).
6. **Acessibilidade**: contraste mínimo verificado nas cores fixas; nunca transmitir estado só por cor (marcadores `●◐✓✗` já seguem isso).
7. **Release**: agrupar melhorias visuais em uma minor (2.5.0) com `What's New` curado e capturas novas.

## 6. Riscos e pontos em aberto

- OpenTUI não expõe estilo inline em `<text>` de forma estável para este uso; por isso o leitor limpa os marcadores em vez de aplicar negrito/itálico por trecho. Revisitar com `<span>`/`<b>` (suportados pelo catálogo) numa fase futura.
- O host não expõe API de todo; o painel deriva do transcript e **não edita** a lista (só o agente, via `todowrite`).
- **Validado no Desktop legado (2026-12-01, pré-v2.6, build local):** o painel `Pantheon Cockpit` do bundle Electron legado carregava no Electron; essa implementação foi substituída no alinhamento v2.6.0 e não é mais exportada.
- **Pendente no Desktop v2.6.0 real (gate manual em aberto; apenas CLI v2.6.0 instalado aqui):**
  - Validar o plugin Psychoscript `gui/plugin.toml` no host Desktop v2.6.0: prompt de capabilities (`network`), painel, titlebar, composer pill, settings page, comandos e diálogos.
  - Validar as abas *Team & Flow*, *Team Board*, *Runs & Subagents*, *Safety & Steps*, *Docs & Plans* e *Settings & Costs* com `PANTHEON_COCKPIT=1` e dados semeados por `scripts/test-desktop-sandbox.sh --prepare`.
  - Abrir o leitor de artefatos (`Workspace.ReadFileAsync` + `ui.markdown`) e confirmar título, lista de tarefas, tabela GFM e diagrama Mermaid com cores legíveis em tema claro e escuro (contraste AA).
  - Confirmar que escritas (post no board, saveSettings, ações de processo) ficam desabilitadas/falham fechadas por padrão até opt-in `cockpitRpc: true` + aprovação da capability `server-write` + probe bem-sucedido, e que a aprovação de capabilities é solicitada uma vez por hash dos arquivos.
- O app web do OpenCode (mesma interface do Desktop, servida pelo servidor do sandbox) foi aberto e inspecionado no ciclo legado, mas o Desktop v2.6.0 carrega plugins GUI Psychoscript do servidor/sidecar local; validar as abas novas exige o **OpenCode Desktop v2.6.0**.
- Todo na GUI: o Desktop já tem pill nativo de todo (ver `ComposerPill` na API do host), então não foi duplicado.
