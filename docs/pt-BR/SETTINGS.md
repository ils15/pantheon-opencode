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
| `/pantheon-cockpit` | `/cockpit` · `Pantheon: Mission Control Cockpit` | Cockpit de Controle em 3 páginas (`Visão Geral`, `Equipe`, `Segurança & Passos` — esta última também carrega seções somente leitura de Deepwork, Waterfall e Auditoria abaixo da dobra) — também abre o painel de 6 abas no Desktop, com seções espelhadas |
| `/pantheon-artifacts` | `/artifacts` · `Pantheon: Docs & Planos` | Leitor em tela cheia (`ui.router` `<scrollbox>`) e modal para `Plano`, `Relatório` e `Decisão (ADR)` com busca e progresso `[feitos/total]` |
| `/pantheon-todo` | `Pantheon: Tarefas` | Painel interativo de Tarefas da sessão com texto quebrado, filtro (`f`) e atualização ao vivo |

> **Comandos TUI consolidados:** `/pantheon-updates`, `/pantheon-whats-new` (`/whats-new`) e `/dispatch` (`/pantheon-dispatch`) foram removidos da lista de comandos em favor de `/pantheon-settings` (abas Atualizações/Changelog), anúncio automático de **What's New**, `/pantheon-cockpit` e clique direto no bloco **Dispatch** da barra lateral.

Todos os painéis suportam **teclado** (`Tab`, `↑`/`↓`, `←`/`→`, `Enter`, `Ctrl+S`,
`Ctrl+R`, `Esc`) e **mouse** (clique em abas, linhas, seletores e botões).

**Nomes longos nunca se escondem atrás das reticências (2.8):** no ponto de
renderização, nomes de linha são abreviados no fim (orçamento de 24 células)
e valores de modelo são abreviados no meio (orçamento de 32 células), de modo
que o prefixo do provedor e o sufixo `:variant` sempre sobrevivem; selecionar
a linha repete nome/valor completos na nota de detalhe. No Desktop, o mesmo
texto completo fica no `title` do elemento. Os builders nunca pré-fatiam,
então títulos do changelog são cortados exatamente uma vez, ao renderizar.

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

Dez abas, nesta ordem: `Gates`, `Decisão`, `Preset`, `TUI`, `Autonomia`,
`Segurança J1`, `Atualizações`, `Changelog`, `Doctor`, `Sobre` (em inglês:
`Decision`, `Autonomy`, `J1 Safety`, `Updates`, `About`). A ordem é memória
muscular deliberada — a passada de IA da 2.8 a manteve e mudou a redação.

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
Selecione o tier global ativo (ciclo: `none`, `go-free`, `go-fast`,
`go-premium`, `go-hybrid`, `anthropic`, `openai` — `none` apaga o marcador
global, o contrato do CLI; um marcador de projeto, quando presente, tem
precedência e aparece somente leitura) e defina o modelo usado por
`vision_describe` em `opencode-vision.json`.

O grupo **Modelos por agente** desta aba é a superfície de gerenciamento no
Settings para overrides por agente (`overrides.agents[agent]`): cada agente
canônico mostra seu modelo override efetivo (ou `none` = herda preset/modelo do
chat). Ciclar uma linha define o override de **projeto** do agente; voltar para
`none` o remove. O ciclo oferece `none`, o override atual (se houver) e a
lista curada de modelos (as opções de visão sem `auto`). Ciclar nas
Configurações limpa o effort — para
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

### `Autonomia` — Loop Contínuo, Metas Persistidas, Agendamentos & Orçamentos Jev
As linhas graváveis são **configuração**: o loop contínuo (`ativado` /
`desativado`, teto de continuações, intervalo em ms entre turnos — o executor
turno a turno roda desde a 2.8 quando ativado, e valores entram após
reiniciar o OpenCode, o que a aba sinaliza) e os tetos mensais/por consulta
em USD do Jev, ao lado da referência somente leitura do gradiente de decisão.

Dois grupos somente leitura aparecem abaixo, rotulados como o que são:

- **Metas persistidas** — metas do GoalStore lidas de `.pantheon/goals/`
  (`status`, `objective` e `continuationCount` persistidos; metas manuais da
  memória são ignoradas e contadas, nunca confundidas). Timers/contadores ao
  vivo do runner ficam em memória e **não** são lidos nem derivados aqui. Um
  arquivo de meta corrompido exibe "estado desconhecido, não vazio" enquanto
  as metas válidas continuam listadas.
- **Agendamentos** — listagem somente leitura de `.pantheon/schedules.json`
  (sem pausar/remover/editar ainda). O próximo run é honesto por fonte: um
  `nextRunAt` gravado verbatim (`stored`), senão `lastRunAt + intervalMs`
  (`derived-interval`), senão "próximo calculado pelo runner" (`runner`).
  Um store corrompido falha fechado com banner — nunca aparece como lista
  vazia.

![Aba Autonomia no Pantheon Settings](../assets/tui/settings-autonomy.png)

### `Segurança J1`, `Atualizações` & `Changelog`
- **Segurança J1 (apenas status — nada aqui é gravável):** a aba só reporta o
  portão de risco — modo (`off` / `shadow` / `warn` / `enforce`; `warn` é
  reservado e se comporta como `shadow` nesta versão), limiar de bloqueio
  (padrão `0.8`, bloqueia em ou acima, faixa `0..1`) e estado do portão.
  Modo/limiar vêm apenas de env — `PANTHEON_J1_RISK_SCORE`
  (`1`/`on`/`true`/`shadow` → `shadow`, `enforce`, `warn`; ausente ou
  desconhecido → `off`) e `PANTHEON_J1_ENFORCE_THRESHOLD` (inválido ou fora
  da faixa volta ao padrão `0.8`) — lidos uma única vez na inicialização do
  plugin, então reiniciar aplica; nada na janela os altera (a aba Portões só
  desativa o portão via overrides). Nomes/valores longos são abreviados com
  reticências na coluna; o texto completo aparece na nota da linha selecionada.
- **Atualizações:** checa o canal npm (`latest` / `beta`), dispara atualização e
  executa **Legados, Drift & Limpeza** — embutida nesta aba por design, em seu
  próprio grupo — para remover cópias V1 obsoletas e caches antigos do
  OpenCode (`~/.cache/opencode/npm/pantheon-opencode*`).

![Aba Atualizações e Limpeza de Legado](../assets/tui/settings-updates.png)

- **Changelog:** navega pelas notas das versões recentes sem sair do terminal.

### `Doctor` (Diagnóstico) & `Sobre`
- **Doctor:** verificação rápida baseada em arquivos locais (versão
  instalada, Node.js ativo, integridade de overrides e presença do
  `decision-router.json`).

![Aba Doctor no Pantheon Settings](../assets/tui/settings-doctor.png)

- **Sobre:** resumo de plataforma/governança e o inventário agrupado das
  ferramentas nativas TypeScript registradas pelo plugin. Seu grupo
  **Comandos & automação** reporta a contagem de comandos e aliases
  entregues (13 comandos, 6 aliases — nenhum comando novo na 2.8), manifestos
  de workflow apenas estruturais (`structural-ok` nunca é apresentado como
  válido pelo servidor; o validador `check:workflows` continua sendo a
  autoridade), o estado do kill-switch de sugestões
  (`PANTHEON_COMMAND_AUTOSUGGEST`) e o contador de uso como apenas em memória.
  O mesmo grupo traz duas linhas somente status: o **A2A experimental** é um
  adaptador de biblioteca, sem endpoint de serviço, e o **harness SWE-eval**
  roda apenas em tempo de teste — resultados aparecem via recibos de execução
  e relatórios de baseline, não como superfície de serviço.

![Aba Sobre listando ferramentas nativas](../assets/tui/settings-about.png)

---

## 3. Diálogos e Painéis Relacionados

- **TUI Mission Control Cockpit (`/pantheon-cockpit`):** cockpit operacional de 3
  páginas (`Overview`, `Equipe` Gantt + trilha semântica, `Segurança & Passos` Gate Matrix;
  IDs de aba `swarm` e `flightdeck` inalterados)
  navegável via `1–3` / `Tab` ou clicando no selo `◈ Cockpit` da tela inicial.
  Abaixo da dobra de `Segurança & Passos`, três seções somente leitura espelham
  a aba **Segurança & Passos** do Cockpit Desktop:

  - **Planos Deepwork** — cada plano `plan.json` como `[feitas/total]`, selo de
    decisões pendentes, contagem de bloqueadas/falhas e carimbo `updated=`;
    expandir um plano mostra tarefas, decisões pendentes e a contagem de
    critérios `done_when`. Um `plan.json` corrompido exibe "estado
    desconhecido, não vazio".
  - **Cascata / Rastros** — spans persistidos de
    `.pantheon/telemetry/waterfall.jsonl` (status `✓`/`✗`, ids curtos de
    trace/span, duração); linhas corrompidas são contadas e ignoradas, nunca
    escondidas.
  - **Auditoria** — caixa de aprovações durável (pendentes computadas primeiro
    com contagem regressiva, depois histórico; **somente leitura** — aprovar/
    rejeitar continua no fluxo de aprovação do chat), recibos de decisão de
    política/Jev com hash `✓`/`✗` (recibos inválidos são listados, não
    confiados), recibos de conselho mais a contagem de mensagens do board do
    teamwork, e vereditos de revisão — apenas resumo, salvo quando uma análise
    por lente foi registrada ("somente resumo — nenhuma análise por lente
    registrada"). **Evidência de design** está honestamente vazia: nenhuma
    execução registrada é persistida ainda.

  Duas regras menores de honestidade acompanham: a fila **Precisa da sua
  atenção** é ranqueada `decision > failure > review > stuck > quota`, e
  `decision` só nasce de tags `question`/`deadlock` do board (e de esperas ao
  vivo de permissão/pergunta de filhos) — nunca inferida de texto arbitrário.
  E um passo cujo registro no ledger carrega um resultado Best-of-N ganha a
  linha de detalhe `best-of-n:` (`winner=… candidates=… receipt=…` encurtado
  para 8 caracteres, mais `reason`/`status` quando registrados; sem vencedor,
  lê-se `winner=none`, nunca um candidato inventado).

![Cockpit Mission Control — aba Overview](../assets/tui/cockpit-overview.png)

![Cockpit Mission Control — aba Equipe](../assets/tui/cockpit-swarm.png)

![Cockpit Mission Control — aba Segurança & Passos](../assets/tui/cockpit-flightdeck.png)

![Seção Planos Deepwork do Cockpit Desktop, rolada para a vista](../assets/gui/cockpit-deepwork.png)

![Seção de spans Waterfall do Cockpit Desktop, rolada para a vista](../assets/gui/cockpit-waterfall.png)

![Seção Auditoria do Cockpit Desktop, rolada para a vista](../assets/gui/cockpit-audit.png)

- **`What's New`:** card paginado exibido automaticamente uma vez ao atualizar a
  versão, com navegação (`‹ Anterior` / `Próxima ›`) e botão dedicado
  (`OK, Entendido`). Veja [The What's-new TUI window](../reference/whats-new.md).

![Janela What's New na TUI do OpenCode](../assets/tui/whats-new.png)

- **Visualizador `/pantheon-artifacts`:** explore planos, relatórios e ADRs em
  tela cheia (`<scrollbox>`) ou modal no terminal, com subseções somente
  leitura de **Memória** e **Playbooks** abaixo da listagem — veja
  [Artefatos & `/pantheon-artifacts`](ARTIFACTS.md).
- **Todo interativo (`/pantheon-todo`):** acompanhe os itens `todowrite` com
  texto quebrado, filtro por status (`f`) e atualização ao vivo.
- **Sidebar ao vivo & Painel Dispatch:** acompanhe tokens, cache e custo de cada
  subagente clicando no bloco **Dispatch** da sidebar — veja
  [OpenCode 2.x](../opencode.md#dispatch-sidebar-block).
