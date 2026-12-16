# Configurações, Paleta de Comandos & TUI (`/pantheon-settings`)

> 🇺🇸 **English version available:** [Read in English](../SETTINGS.md)
> Contexto de design: [Pantheon 2.0 — Modern Install, Settings UI, and Update Flow](../design/2.0-settings-and-install.md).

O Pantheon oferece uma interface TUI interativa e não destrutiva dentro do OpenCode 2.x,
presente na **tela inicial (Home)**, **autocomplete de comandos**, **barra lateral da
sessão**, **Mission Control Cockpit (`/pantheon-cockpit`)**, **`/pantheon-settings`**,
**`/pantheon-artifacts`**, **`/pantheon-todo`** e no **OpenCode Desktop Cockpit**
(`TitlebarItem`, `ComposerPill` e `SettingsPage`).

---

## 1. Pontos de Entrada & Paleta de Comandos

- **Tela inicial (Home) & Barra lateral:** exibe o selo de versão ativo do Pantheon
  (abrindo `/pantheon-settings` direto em diálogo centralizado), além de blocos
  clicáveis para `▸ Plan`, `◈ Artefatos (N)`, `◈ Cockpit`, `◈ Dispatch`, tools/gate
  e `Todo`.

![Tela inicial do OpenCode com Pantheon ativo](../assets/tui/home-status.png)

- **Comandos (`/pantheon*`) & `Ctrl+P`:** digitar `/pantheon` lista os comandos
  integrados; clicar no selo `↑ vX.Y.Z` abre a aba **Atualizações** em
  `/pantheon-settings`, e o card **What's New** abre automaticamente após uma
  atualização (permanecendo acessível via **Configurações → Sobre / Changelog**).

![Autocomplete de comandos /pantheon na TUI do OpenCode](../assets/tui/commands-autocomplete.png)

| Comando | Alias / Paleta | O que abre |
|---|---|---|
| `/pantheon-settings` | `Pantheon: Settings` | Janela interativa de 10 abas (`docked` / `dialog` / `fullscreen`, incluindo **Atualizações** & **Changelog**) |
| `/pantheon-cockpit` | `/cockpit` · `Pantheon: Mission Control Cockpit` | Cockpit de Controle em 3 páginas (`Visão Geral`, `Equipe`, `Segurança & Passos`) — também abre o painel de 6 abas no Desktop |
| `/pantheon-artifacts` | `/artifacts` · `Pantheon: Docs & Planos` | Leitor em tela cheia (`ui.router` `<scrollbox>`) e modal para `Plano`, `Relatório` e `Decisão (ADR)` com busca e progresso `[feitos/total]` |
| `/pantheon-todo` | `Pantheon: Tarefas` | Painel interativo de Tarefas da sessão com texto quebrado, filtro (`f`) e atualização ao vivo |

> **Comandos TUI consolidados:** `/pantheon-updates`, `/pantheon-whats-new` (`/whats-new`) e `/dispatch` (`/pantheon-dispatch`) foram removidos da lista de comandos em favor de `/pantheon-settings` (abas Atualizações/Changelog), anúncio automático de **What's New**, `/pantheon-cockpit` e clique direto no bloco **Dispatch** da barra lateral.

Todos os painéis suportam **teclado** (`Tab`, `↑`/`↓`, `←`/`→`, `Enter`, `Ctrl+S`,
`Ctrl+R`, `Esc`) e **mouse** (clique em abas, linhas, seletores e botões).

**Sugestões de autorroteamento de comandos (apenas consultivas):** o hook de
prompt executa o classificador determinístico em
`src/pantheon/command-autorouting.ts` a cada prompt e anexa uma sugestão
consultiva de uma linha (ex.: `/pantheon-audit`, `/pantheon-deepwork`,
`/pantheon`) quando o pedido se encaixa claramente em um único domínio; o
Zeus pode então oferecê-la em uma linha. As sugestões nunca são despachadas
silenciosamente, pedidos ambíguos são abstidos (nada é anexado), intenção de
conselho continua significando `/pantheon`, e um pin de `/pantheon-focus`
vale apenas para a conversa (não durável). Desative todas as sugestões em
runtime com `PANTHEON_COMMAND_AUTOSUGGEST=0` (`0`/`false`/`off`/`no`); o
kill-switch é consultado no hook de prompt, então nenhuma linha de sugestão
é anexada enquanto ele estiver definido. Invocações de slash commands
incrementam um contador limitado em memória apenas pela chave do nome
canônico do comando (aliases como `/teamwork` contam para
`/pantheon-teamwork`); argumentos e texto do prompt nunca são registrados e
nada é persistido.

---

## 2. As 10 Abas do `/pantheon-settings`

### `Gates` — Regras & Guardrails por Escopo
Alterne entre escopo global e projeto, ative/desative skills instaladas
(`Auto-continue`, `TDD with agents`, `Code review checklist`, `Prompt refinery`) e
portões de execução (`Idle todo enforcer`, `Context pruner`, `J1 risk gate`) com
gravação atômica em `pantheon-overrides.json`.

![Aba Gates no Pantheon Settings](../assets/tui/settings-gates.png)

### `Decisão` — Assistente Jev & Credenciais de Roteamento
Configure o modo de arbitragem (`local`, `auto`, `explicit`), alterne entre os
modelos de decisão configurados e acompanhe o status somente-leitura das
credenciais sem nunca gravar chaves na janela.

![Aba Decisão no Pantheon Settings](../assets/tui/settings-decision.png)

### `Preset` — Tier Global, Visão & Modelos por Agente
Selecione o preset global ativo (`none`, `free`, `eco`, `standard`, `teampro`, etc.)
e defina o modelo usado por `vision_describe` em `opencode-vision.json`.

O grupo **Modelos por agente** desta aba é a superfície de gerenciamento no
Settings para overrides por agente (`overrides.agents[agent]`): cada agente
canônico mostra seu modelo override efetivo (ou `none` = herda preset/modelo do
chat). Ciclar uma linha define o override de **projeto** do agente; voltar para
`none` o remove. Ciclar nas Configurações limpa o effort — para
`provider/model-id` arbitrários, `--effort` e escopo **global** (que exige
`confirm` + `authorize_global`), use a ferramenta `pantheon_model`. O comando
`/pantheon-model` é um front-end depreciado da mesma ferramenta e continua
funcionando.

![Aba Preset no Pantheon Settings](../assets/tui/settings-preset.png)

### `TUI` — Idioma PT-BR/EN, Tema, Barras & Layout
Escolha idioma (`auto` / `pt-BR` / `en`), densidade (`comfortable` / `compact`),
superfície (`docked` / `fullscreen` / `dialog`), estilo de barras (`line`, `block`,
`smooth`, `ascii`, `dots`, `braille`) e linhas da barra lateral.

![Aba TUI no Pantheon Settings](../assets/tui/settings-tui.png)

### `Autonomia` — Loop Contínuo & Orçamentos Jev
Revise as configurações do loop contínuo que a aba persiste (teto de
continuações `1..200`, intervalo mínimo entre turnos — o executor turno a turno
roda desde a 2.8 quando ativado; valores entram após reiniciar o OpenCode) e
defina tetos mensais/por consulta em USD para o roteamento Jev.

![Aba Autonomia no Pantheon Settings](../assets/tui/settings-autonomy.png)

### `Segurança J1`, `Atualizações` & `Changelog`
- **Segurança J1 (apenas status):** a aba só reporta o portão de risco
  (`shadow`, `enforce`, limiar) — modo/limiar vêm de env e são lidos na
  inicialização; nada na janela os altera. Nomes/valores longos são abreviados
  com reticências na coluna; o texto completo aparece na nota da linha
  selecionada.
- **Atualizações:** checa o canal npm (`latest` / `beta`), dispara atualização e
  executa **Legados, Drift & Limpeza** para remover cópias V1 obsoletas e caches
  antigos do OpenCode (`~/.cache/opencode/npm/pantheon-opencode*`).

![Aba Atualizações e Limpeza de Legado](../assets/tui/settings-updates.png)

- **Changelog:** navega pelas notas das versões recentes sem sair do terminal.

### `Diagnóstico` & `Sobre`
- **Diagnóstico:** verificação rápida baseada em arquivos locais (versão
  instalada, Node.js ativo, integridade de overrides e presença do
  `decision-router.json`).

![Aba Doctor no Pantheon Settings](../assets/tui/settings-doctor.png)

- **Sobre:** resumo de plataforma/governança e o inventário agrupado das
  ferramentas nativas TypeScript registradas pelo plugin.

![Aba Sobre listando ferramentas nativas](../assets/tui/settings-about.png)

---

## 3. Diálogos e Painéis Relacionados

- **TUI Mission Control Cockpit (`/pantheon-cockpit`):** cockpit operacional de 3
  páginas (`Overview`, `Equipe` Gantt + trilha semântica, `Segurança & Passos` Gate Matrix;
  IDs de aba `swarm` e `flightdeck` inalterados)
  navegável via `1–3` / `Tab` ou clicando no selo `◈ Cockpit` da tela inicial.

![Cockpit Mission Control — aba Overview](../assets/tui/cockpit-overview.png)

![Cockpit Mission Control — aba Equipe](../assets/tui/cockpit-swarm.png)

![Cockpit Mission Control — aba Segurança & Passos](../assets/tui/cockpit-flightdeck.png)

- **`What's New`:** card paginado exibido automaticamente uma vez ao atualizar a
  versão, com navegação (`‹ Anterior` / `Próxima ›`) e botão dedicado
  (`OK, Entendido`). Veja [The What's-new TUI window](../reference/whats-new.md).

![Janela What's New na TUI do OpenCode](../assets/tui/whats-new.png)

- **Visualizador `/pantheon-artifacts`:** explore planos, relatórios e ADRs em
  tela cheia (`<scrollbox>`) ou modal no terminal — veja
  [Artefatos & `/pantheon-artifacts`](ARTIFACTS.md).
- **Todo interativo (`/pantheon-todo`):** acompanhe os itens `todowrite` com
  texto quebrado, filtro por status (`f`) e atualização ao vivo.
- **Sidebar ao vivo & Painel Dispatch:** acompanhe tokens, cache e custo de cada
  subagente clicando no bloco **Dispatch** da sidebar — veja
  [OpenCode 2.x](../opencode.md#dispatch-sidebar-block).
