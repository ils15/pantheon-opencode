# Configurações, Paleta de Comandos & TUI (`/pantheon-settings`)

> 🇺🇸 **English version available:** [Read in English](../SETTINGS.md)
> Contexto de design: [Pantheon 2.0 — Modern Install, Settings UI, and Update Flow](../design/2.0-settings-and-install.md).

O Pantheon oferece uma interface TUI interativa e não destrutiva dentro do OpenCode 2.x,
presente na **tela inicial (Home)**, **autocomplete de comandos**, **barra lateral da
sessão**, **Mission Control Cockpit (`/pantheon-cockpit`)**, **`/pantheon-settings`**,
**`/pantheon-artifacts`**, **`/pantheon-todo`** e no **OpenCode Desktop Cockpit**
reduzido e somente leitura (Psychoscript `src/plugins/tui/gui/plugin.toml`:
`TitlebarItem`, `ComposerPill`, `SettingsPage`, `Panel`/comandos/diálogos
abastecidos pelo envelope loopback `PANTHEON_COCKPIT=1` e artefatos confinados
do workspace). O plugin pede apenas a capability `network` (o Desktop pede para habilitar o
plugin e lista a capability), suficiente para o caminho loopback somente
leitura; `server-write` fica intencionalmente omitida enquanto a validação no
Desktop v2.6.0 real estiver pendente. O RPC de servidor `pantheon.bridge` é
registrado no servidor (Fase 0.6, `RpcDomain.register`, feature-detect), mas
escritas da GUI continuam desabilitadas por padrão e exigem `cockpitRpc: true`
explícito, aprovação da capability `server-write` do host (o único portão RPC;
sem auth do Pantheon) e probe bem-sucedido. Prefs da janela usam o `Store` do
host (`prefs`); o `saveSettings` do servidor grava uma cópia separada permitida
em plugin storage `pantheon.gui.settings`. Artefatos são somente Markdown sob
`.pantheon/deepwork`, `.pantheon/reports`, `docs/adr`. A validação manual no
OpenCode Desktop v2.6.0 continua pendente.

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
| `/pantheon-cockpit` | `/cockpit` · `Pantheon: Mission Control Cockpit` | Cockpit de Controle em 3 páginas (`Visão Geral`, `Equipe`, `Segurança & Passos` — esta última também carrega seções somente leitura de Deepwork, Waterfall e Auditoria abaixo da dobra) — também abre o Cockpit Psychoscript reduzido e somente leitura de 6 abas no Desktop (validação Desktop v2.6.0 pendente) |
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
lista curada de modelos (as opções de visão sem `auto`). Ao trocar o modelo aqui, a variante anterior é apagada.

Para acessar o catálogo completo do OpenCode, use a ferramenta `pantheon_model`
com `action: "catalog"`. A lista reflete o carregamento mais recente do plugin.
Para escolher um modelo fora das sugestões, use `action: "set"`, `agent`,
`model` e, se necessário, `effort` com o ID exato da variante. O V2 grava
apenas no projeto. Recarregue a configuração para aplicar a escolha. Veja
[como validar uma rota](../ROUTE-VALIDATION.md).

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
  Abaixo da dobra de `Segurança & Passos`, três seções somente leitura da TUI
  (a aba **Segurança & Passos** do Cockpit Psychoscript reduzido no Desktop
  mostra apenas resumos persistidos de ledger/prontidão; estas seções não são
  espelhadas lá):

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

> **Capturas legadas do Desktop:** as três imagens abaixo são capturas
> Electron/SolidJS pré-v2.6 mantidas como histórico; não representam a
> renderização Psychoscript atual e ficam pendentes de regeneração na
> validação manual do Desktop v2.6.0.

![Captura legada pré-v2.6 da seção Planos Deepwork do Cockpit Desktop](../assets/gui/cockpit-deepwork.png)

![Captura legada pré-v2.6 da seção Waterfall do Cockpit Desktop](../assets/gui/cockpit-waterfall.png)

![Captura legada pré-v2.6 da seção Auditoria do Cockpit Desktop](../assets/gui/cockpit-audit.png)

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

---

## 4. Caps de Contexto, Auto-Compaction & `limit.context` do OpenCode 2.6.0

- **Caps de contexto / auto-compaction do host (v2.6.0):** o host aplica caps
  de contexto do provedor com compaction automática em torno dos padrões
  reportados — Claude **432k** de contexto / auto-compact perto de **367.2k**, e
  OpenAI **GPT-6.1+** **500k** / **272k**. São padrões do host, não configurações
  do Pantheon; o Pantheon nunca substitui o resumo de compaction do host.
- **Flags de opt-out:** desative os caps do host por provedor com
  `-opencode.provider.claude-context-caps` (Claude) ou
  `-opencode.provider.openai-context-caps` (OpenAI).
- **`limit.context`:** o medidor de Contexto da Sidebar e o Cockpit do Pantheon
  leem a janela dos metadados do host/modelo (`model.limit.context`, via
  catálogo de modelos do host) em vez de uma constante fixa; quando o limite é
  desconhecido, o medidor omite percentual/limite em vez de inventar um.
- **Payloads de compaction idle/Fold:** `session.hook("compaction")` aceita os
  dois carregadores de id (`sessionID` e `session.id`), valida `messages`/`system`
  antes de mutar, preserva a injeção de contexto existente nos formatos
  conhecidos e é **no-op total** em formatos Fold/idle desconhecidos (sem poda,
  sem injeção, sem throw). `messages` malformado ou `system` objeto nunca é
  mutado.
- **Gate manual do host 2.6.0:** o payload real do hook deve ser re-medido no
  OpenCode v2.6.0 antes de declarar suporte medido. Ative o canary shape-only
  com `PANTHEON_COMPACTION_CANARY=1`; ele anexa uma linha `[compaction-canary]`
  (chaves do payload, tipos de id-carrier, tipos/tamanhos de canal — nunca
  valores ou segredos) em `.pantheon/logs/hooks.log`. É inerte por padrão
  (`0`/`false`/`off`/`no` também desativam).

---

## 5. Ponte de Automações do Host (`ctx.experimental.automation` / `/automation`)

- **Feature-detectada (OpenCode 2.4.1+ / 2.6.0):** o módulo
  `src/pantheon/host-automations-bridge.ts` espelha entradas de
  `.pantheon/schedules.json` para a API de automações do host
  (`ctx.experimental.automation`) apenas quando `create`, `list` e `delete` são
  chamáveis; `update` é opcional e verificado antes do uso. Em hosts sem a API
  a ponte é inerte: sem escritas no store, sem marcadores, sem tool registrada,
  sem log de descoberta, e o scheduler próprio
  `src/pantheon/trigger-scheduler.ts` mantém o comportamento legado inalterado.
- **Invocação explícita (sem automação silenciosa):** o setup do plugin
  constrói a ponte sem I/O e registra a tool `pantheon_host_automations`
  (ação `status` padrão, `sync` ou `import`) apenas quando a API de automações
  do host existe. O setup nunca sincroniza nem cria automações do host sozinho.
  `status` reporta capacidades/dica sem chamadas ao host, `sync` espelha os
  schedules locais, `import` adota automações geridas pelo Pantheon. Reload/
  dispose limpa a ponte e a tool; a dica de descoberta (`[host-automations]`
  em `.pantheon/logs/hooks.log`, apenas métodos) é registrada uma vez por
  ciclo de setup e não registra nada em hosts legados.
- **Escopo por workspace/diretório:** todo `list`/`create` no host carrega
  `directory: <diretório resolvido do workspace>`; `Info.directory` e
  `Info.projectID` listados são verificados antes de update, delete, adoção ou
  import, e matching/sweep de órfãos/import são filtrados pelo escopo
  verificado. Quando o host retorna `Info.directory` (e `Info.projectID` em
  ambos os lados), dois worktrees ou checkouts que compartilham um `projectID`
  nunca colidem em `pantheon:<scheduleId>` nem apagam/adotam o job um do outro;
  quando um `Info` listado omite esses campos, a consulta `list({ directory })`
  escopada é a fronteira de isolamento, então o isolamento entre worktrees
  passa a depender de o host honrar essa consulta.
- **Mapeamento:** schedules `cron` viram triggers `cron` do host com timezone
  explícito — o Pantheon resolve timezone ausente para `UTC`, então o `tz`
  encaminhado é `timezone ?? "UTC"`. `intervalMs` vira trigger `every` usando a
  gramática `DurationString` do host com precisão de milissegundos
  (`1.5 seconds`, `500 millis`; sem arredondar para cima em segundos inteiros),
  também carregando `tz` explícito (`timezone ?? "UTC"`) para casar com o
  `Info.tz` resolvido pelo host e manter o hash estável. Ações mapeiam apenas
  de payloads explícitos no formato do host:
  `kind: "shell"` com `payload.command`, `kind: "code"` com
  `payload.code`/`args`, e `kind: "prompt"` com `payload.prompt`
  (`to`/`session`/`subagent` opcionais). Eventos internos do PantheonBus
  (`on`) e outros tipos de ação não são espelhados e permanecem no scheduler
  do Pantheon. O id do schedule precisa casar com
  `^[A-Za-z0-9][A-Za-z0-9._-]*$` antes de montar o nome no host.
- **Idempotência:** as automações do host usam o nome determinístico
  `pantheon:<scheduleId>`, e entradas espelhadas persistem `hostAutomationId`,
  `hostAutomationHash` e `hostAutomationSyncedAt` em `schedules.json`.
  Re-sincronizar cria apenas o que falta, atualiza mudanças no lugar quando o
  host expõe `update` (senão apaga e recria), adota marcador perdido pelo nome
  determinístico e remove duplicatas no host — syncs repetidos nunca duplicam
  jobs. Sem `update`, quando o descritor listado no host já iguala a intenção
  local, o marcador perdido é adotado no lugar sem delete/create/update. O hash
  é calculado a partir do descritor real listado no host (normalizado), então
  drift do host é detectado e restaurado no próximo sync. Falhas parciais
  retornam `status: "partial"` com contagem `failed` exata em vez de `synced`
  limpo.
- **Exclusão e órfãos:** entradas espelhadas desabilitadas (ou cuja ação deixou
  de mapear) têm a automação do host removida; reabilitar cria e espelha de
  novo. Depois de processar as entradas locais, automações `pantheon:*` do host
  dentro do escopo cujo schedule id não existe mais localmente são removidas
  como `orphan`, então apagar uma entrada de `.pantheon/schedules.json` cola e
  o import não a ressuscita. O import adota apenas entradas `pantheon:*` ativas
  e dentro do escopo (rode `sync` após apagar entradas locais para fazer o
  sweep primeiro). **Rode `import` antes do primeiro `sync`:** o sync trata o
  store local como autoritativo, então sincronizar um `.pantheon/schedules.json`
  novo ou vazio faz sweep (apaga) automações `pantheon:*` já existentes no host
  e dentro do escopo que não estejam representadas localmente; o `import` é o
  que as adota primeiro.
- **Payloads espelhados e privacidade:** payloads `shell` (comando), `code` e
  `prompt` (mais timeout/alvo opcionais) são armazenados pelo serviço de
  automações do host e ficam visíveis pelo comando/ferramentas `/automation` do
  host. O Pantheon registra apenas a lista de métodos da dica de descoberta —
  nunca payloads ou segredos. Não coloque segredos em payloads espelhados a
  menos que o store de automações do host seja um lugar aceitável para eles.
- **Fonte única de agendamento:** uma entrada espelhada (com
  `hostAutomationId`) é ignorada pelo scheduler do Pantheon — sem timer local,
  sem inscrição em eventos, e `fire()` retorna `skipped_mirrored`. Entradas não
  espelhadas mantêm o timer legado. Um `TriggerScheduler` em execução é
  notificado após escritas da ponte e recarrega o store (`reloadFromStore()`,
  também executado no `start()`), limpando temporizadores/inscrições de
  entradas recém-espelhadas; seu persist relê o disco e trata marcadores do
  host (e entradas só presentes no disco) como autoritativos, então um
  scheduler vivo nunca dispara duas vezes uma entrada espelhada nem apaga
  marcadores. Ordem segura: sync/import antes de iniciar o scheduler, ou a
  qualquer momento enquanto ele roda (a notificação recarrega); após editar
  `schedules.json` à mão, rode um sync/notify ou reinicie o scheduler.
- **Mapeamento de timeout:** um `wallClockMs` explícito no schedule do Pantheon
  vira o campo `timeout` da ação do host como duração (por exemplo
  `"90 seconds"`, ou `"1.5 seconds"` para segundos não inteiros), com mínimo de
  1 segundo. Ações shell são limitadas ao teto de shell em primeiro plano do
  host 2.6.0 (10 minutos, 600 segundos); o OpenCode 2.6 não limita mais
  automações de código ao antigo padrão de 30s, então timeouts explícitos
  maiores de código são preservados. Sem `wallClockMs`, o padrão do host
  prevalece — o Pantheon não inventa timeout. O schema offline 2.4.1 é anterior
  ao campo `timeout` do 2.6, então esse mapeamento é estrutural e é validado no
  host 2.6.0 no gate manual abaixo.
- **Status/timezone no import:** automações do host com `status` `paused`/`done`
  são ignoradas (nunca importadas como habilitadas); apenas `active` é adotada.
  Uma automação pausada no host continua pausada no sync — a entrada local fica
  desabilitada/ausente para o job não disparar em lugar nenhum, e o host é dono
  de reabilitá-la. O timezone usa o `tz` do trigger com fallback para `Info.tz`;
  automação `cron` sem timezone recuperável é rejeitada (`missing-timezone`). O
  contador `failed` do resumo de import é reservado (entradas malformadas/
  estrangeiras são reportadas em `skipped` com motivo).
- **Descoberta de `/automation`:** o host é dono do comando `/automation` e das
  ferramentas de automação; o Pantheon não registra slash command conflitante
  e apenas registra uma dica quando a API de automações existe.
- **Gate manual de validação no host 2.6.0:** antes de declarar suporte medido,
  verifique em um host OpenCode v2.6.0 real que `create`/`list`/`delete` (e
  `update` quando conectado) fazem round-trip, que o escopo por `directory` e os
  campos `Info.directory`/`projectID`/`status`/`tz` se comportam como
  documentado, que os campos `update` e `timeout` (não confirmados offline — o
  schema local 2.4.1 é anterior a eles) são aceitos no payload da ação
  pretendida, que durações com fração de segundo são aceitas e que
  `/automation` lista os jobs espelhados sem agendamento duplicado.
