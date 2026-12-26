<!-- synced-from: docs/UPGRADING.md -->
# Atualização do Pantheon

[English](UPGRADING.md)

O Pantheon é um único pacote npm carregado como plugin do OpenCode, então
atualizar é um comando do host — não há instalador para rodar de novo, arquivos
para copiar nem seletor de geração. As versões de host suportadas e a evidência
estão em [Compatibilidade](COMPATIBILITY.md); esta página descreve as ações.

## Atualizar

```bash
opencode plugin update pantheon-opencode
```

A mesma ação está disponível de forma interativa em `/pantheon-settings` →
**Atualizações**.

- `opencode plugin check` é uma consulta de atualização: informa se existe versão mais nova para os alvos de
  pacote configurados (não valida carregamento de plugin); `opencode plugin list` mostra os plugins de pacote
  registrados — uma entrada path-plugin pode não aparecer ali.
- `opencode plugin update` sem alvo atualiza todos os plugins de pacote
  desatualizados.
- A versão nova é carregada no próximo início do OpenCode. Reinicie se o processo
  atual ainda mostrar a versão antiga em `/pantheon-settings` → **Sobre**.

O comportamento de atualização depende de como o alvo foi adicionado:

| Registrado como | Comportamento de atualização |
|---|---|
| Nome puro (`pantheon-opencode`) | Fica na versão instalada até você rodar `opencode plugin update`. |
| Versão exata (`pantheon-opencode@2.5.2`) | Fixada; nunca se move sozinha. |
| `@latest`, uma faixa ou um branch Git | Atualiza no início e a cada 24 horas. |

## O que roda automaticamente

Dois pontos de entrada fazem o mesmo trabalho único — o `postinstall` do pacote e
o `setup()` do plugin — via
`ensureLegacyStoresMigratedOnce(..., { cleanCopiedInstallArtifacts: true })`:

- **Stores legados são migrados uma vez.** Um store `.pantheon/` existente de uma
  linha anterior é adotado no lugar; a migração é marcada para que um início
  posterior não a repita.
- **Sobras da era do CLI são removidas** do diretório de configuração do OpenCode:
  pastas copiadas da TUI, arquivos copiados de agentes/comandos/skills e artefatos
  Python `.venv`/`.py` da instalação por cópia aposentada. Nada é copiado no lugar
  deles — o plugin serve essas superfícies em processo.
- **Falhas nunca quebram a instalação.** A limpeza é best-effort e idempotente; um
  erro de limpeza é engolido para que o pacote termine de instalar.

Uma atualização de versão também abre o diálogo **What's New** da TUI uma vez, e
`/pantheon-settings` → **Changelog** mantém os destaques de release.

## `hermes` agora é `brontes` (2.10)

O especialista de backend do Pantheon mudou de nome para não ser confundido com o
[Hermes Agent](guides/hermes-integration.md), um produto externo. O papel, os
modelos padrão e as permissões são os mesmos.

O nome antigo continua funcionando até a 3.0:

- `--agent hermes` ainda roda. A lista de agentes mostra só `brontes`.
- Um modelo salvo para `hermes` vale para `brontes`. A chave é regravada na próxima
  vez que você trocar um modelo. Se os dois nomes estiverem salvos, vale `brontes`.
- Entradas do step ledger, histórico de estratégias, menções no board e regras de
  delegação do próprio Pantheon gravadas com `hermes` são lidas como `brontes`.

Troque você mesmo os itens abaixo, porque o OpenCode os lê sem passar pelo Pantheon:

- **Regras de permissão do OpenCode** que citam `hermes`, como um `deny`. Elas não
  casam com `brontes`, então a regra deixa de proteger você até ser renomeada.
- **Um bloco `agents.hermes`** no `opencode.json`. Ele configura só o nome antigo.
- **Um arquivo `hermes.md`** em uma pasta `agents/` do OpenCode. O OpenCode o carrega
  como um agente separado e visível. Apague a cópia antiga do Pantheon; renomeie um
  agente que seja seu.

Novos jobs em segundo plano desse agente recebem apelidos como `bro-1`, não `her-1`.

## Comportamento que mudou na 2.10

- **Integrar a branch de um worker exige aprovação.** O `merge_ephemeral` recusa a
  branch cujo commit atual não foi aprovado pelo `verify_ephemeral`. Passe
  `allowUnreviewed: true` para integrar mesmo assim; o ledger registra essa escolha.
- **O rollback automático ficou mais cuidadoso.** Ele roda só quando a etapa registrou
  todos os arquivos alterados. `autoRollback: true` volta ao comportamento antigo.
- **A tela do Desktop exige o contrato de GUI 1.22**, presente no OpenCode Desktop
  2.6.7. Atualize o Desktop se a tela do Pantheon não abrir.
- **Módulos sem uso saíram**, junto das linhas do cockpit e do Sobre que os exibiam:
  best-of-N, conselho em níveis, A2A, SWE-eval e validação de rota. Nenhum comando ou
  ferramenta os executava. O `spawn_ephemeral` com o antigo papel `counselor` agora
  precisa de `readOnly: true` para continuar só leitura. Código que importava esses arquivos de dentro do pacote quebra.

## Comportamento que mudou na 2.11

- **As regras de permissão agora valem para as tools do Pantheon.** Regras de `edit` valem
  para `hashline_edit` e `ast_rewrite`, regras de `shell` valem sempre, e o
  `pantheon_agent_forge` pergunta antes de criar ou remover um agente. Com `edit: deny`,
  essas tools agora param.
- **Os caminhos do Code Mode têm namespace.** Chame `tools.memory.store(...)`, não
  `tools.memory_store(...)`. Os ids das tools e as regras de permissão não mudam.
- **Cada agente carrega só as próprias skills.** Você ainda pode chamar qualquer uma. Para
  devolver uma skill a um agente, adicione uma regra `skill` de permissão na sua configuração.
- **O arquivo do roteador de decisões passa para a versão 3** na próxima vez que for salvo. Se
  você voltar para a 2.10, ela lê o arquivo como desligado e é preciso configurar de novo.

## O que mudou de comportamento na 2.13

- **`@zeus` faz o trabalho.** Antes ele distribuía tudo. Agora lê, edita e roda comandos,
  e chama outro agente para partes grandes e independentes, um plano ou uma revisão. Para
  ele perguntar antes de cada edição, ponha nas suas `permissions` do `zeus`
  `{ "action": "edit", "resource": "*", "effect": "ask" }`; o mesmo vale com `shell`.
- **Mudança de risco vai para `@themis`.** Quando uma mudança mexe em dados gravados, API,
  acesso ou segredos, o plugin avisa `@zeus` para chamá-la. Com a opção `review` do plugin
  em `"self"`, ele relê a mudança em vez disso.
- **A saída dos comandos ficou menor.** As linhas dos testes que passaram ficam de fora.
  Ponha a opção `lean_results` do plugin em `false` para manter.
- **`@athena`, `@themis` e `@iris` não editam mais o código.** Sempre foram descritas
  como somente leitura, mas o OpenCode nunca era
  avisado. Agora ele recusa. `@iris` ainda grava em `.pantheon/` e em
  `docs/adr/`. Se você contava com uma delas editando arquivos, peça a `@zeus`, ou libere `edit` para esse agente nas suas `permissions`, que
  continuam valendo mais.
- **`@iris` e `@themis` também não gravam código pelo terminal.** `@iris` roda `git`,
  `gh` e comandos que só leem, como `head` e `grep`. `@themis` roda qualquer
  verificação, mas não formatadores que reescrevem arquivos nem comandos do git que
  mudam a árvore. Para dar outro programa à `@iris`, libere-o para esse agente nas suas
  `permissions`, por exemplo `{ "action": "shell", "resource": "npm *", "effect": "allow" }`.
- **Uma tarefa do Deepwork só conclui com prova.** Marcar `done` é recusado enquanto
  houver dependência aberta ou critério sem evidência. Em planos novos, nenhuma tarefa
  começa até cada objetivo do `done_when` ter uma tarefa, indicada em `covers`. Os
  planos que você já tem seguem sem isso. Veja
  [Um projeto em fases](pt-BR/guides/big-project.md).
- **O Deepwork escreve no seu idioma.** O `PLAN.md` e as mensagens seguem o idioma das
  configurações do Pantheon, e ficam em inglês quando nada indica outro.
- **Cada agente vê só as ferramentas do seu papel.** Imagem e vídeo ficam com
  `@aphrodite`; sessões, worktrees, agendamentos, custos, presets e
  criação de agentes ficam com `@zeus`. Gravar memória fica com `@zeus` e `@iris`.
- **As 26 skills viraram 17.** `fast-path-execution` e `auto-continue` estão em
  `agent-coordination`; `test-slicing` em `tdd-with-agents`; `verification-planning` em
  `spec-driven-development`; `security-hardening` em `code-review-checklist`;
  `incremental-implementation` em `git-workflow-and-versioning`. As ferramentas do Pantheon
  ainda aceitam os nomes antigos, mas a ferramenta `skill` e as regras de permissão do
  OpenCode precisam dos novos. `session-goal`, `loop-engineering` e `context-compression`
  saíram: o `/goal` e a compactação do OpenCode fazem esse trabalho. Um override de
  `skill-auto-continue` não vale mais; use `skill-agent-coordination`.
- **O que o OpenCode já faz saiu do Pantheon.**

  | Removido | Use no lugar |
  |---|---|
  | `/pantheon-focus` (`/focus`) e as tools `goal_*` | `/goal <objetivo>`, do OpenCode |
  | `/pantheon-model` e `pantheon_model` | `/pantheon-settings` → **Modelos**, ou `agents.<id>.model` no `opencode.json`; `opencode models` lista o catálogo |
  | `pantheon_worktree` | As worktrees do próprio OpenCode; cada worker do Pantheon ainda ganha a sua |

  Os modelos que você escolheu por agente continuam valendo. As metas salvas ficam em
  `.pantheon/`, e o [servidor MCP](MEMORY.md#manual-session-goals) ainda as lê.
- **Opções que não faziam nada saíram.** `background_delegation` e `platforms` no
  `routing.yml`, e o `policy.json`, nunca foram aplicados. Agendamentos por evento (`on`)
  nunca dispararam; eles ainda são listados, e os agendamentos cron continuam
  sincronizando com as automações do OpenCode.
- **Uma opção no lugar da camada de decisão.** Saíram o Filtro de Risco (J1), o
  Roteamento Inteligente por tipo de decisão, as sugestões automáticas de comando e o
  seletor local. O que fica é um modelo opcional que os agentes consultam, escolhido em
  `/pantheon-settings` → **Decisões**. Um modelo que você já tinha escolhido continua valendo.

  | Saiu | Use no lugar |
  |---|---|
  | `PANTHEON_J1_RISK_SCORE`, `PANTHEON_J1_ENFORCE_THRESHOLD` | As `permissions` do OpenCode: `{ "action": "shell", "resource": "git push *", "effect": "ask" }` |
  | `PANTHEON_J3_ESCALATION`, `PANTHEON_P7_LOOP`, `PANTHEON_P8_GUARDRAIL`, `PANTHEON_LOCAL_DECISION_ROUTER`, `PANTHEON_COMMAND_AUTOSUGGEST`, `PANTHEON_JEV_AUTO_ROLLOVER` | Nada: não fazem mais efeito, e o mês novo abre sozinho |
  | Um modelo por tipo de decisão (`routes`) | O de **Decisões**; as entradas antigas são ignoradas |
  | `pantheon_local_decision`, o export `pantheon-opencode/local-decision-router` | Nada entra no lugar |
  | O override `gate-j1-risk-gate` | Apague; o Diagnóstico o lista como desconhecido |

- **O primeiro uso não precisa de comando.** Escolher um modelo já liga, com limite de
  US$ 5 por mês e US$ 0,10 por consulta. O limite de **Autonomia** agora é um só para
  tudo: ao salvar, ele também substitui limites que você tinha por provedor ou modelo.
- **Dá para pausar e parar.** No painel, `p` pausa e `s` para tudo. Uma etapa cujo
  OpenCode fechou agora fica **interrompida**, e não "em andamento" para sempre, e a que
  você parou fica **cancelada**. Voltar para a 2.12 mostra as duas como desconhecidas.
- **As mensagens levam o remetente de verdade.** `pantheon_board` ignora `from` quando o
  OpenCode diz quem está chamando.
- **Só o agente com quem você conversa pergunta a você.** Um subagente devolve a dúvida
  a quem o chamou, em geral `@zeus`, e esse agente pergunta. Aberto direto, qualquer
  agente ainda pode perguntar.
- **O seu sim a uma edição bloqueada agora vale.** Ele libera aquela edição exata por
  15 minutos. Um não, ou nenhuma resposta, mantém o bloqueio.
- **O Pantheon não corta mais `read`, `grep`, `glob` e `webfetch`.** Um `read` de mais de
  200 linhas chegava com 60. Os limites do próprio OpenCode continuam (2.000 linhas ou
  50 KB por página). Um bloco `context_sandbox` nas opções do plugin traz o corte de volta.
- **O `read` mostra as marcas de linha só nas sessões que usam `hashline_edit`.** A
  opção `read_tags` do plugin (`auto`, `always`, `off`) muda isso.
- **Os limites de workers são aplicados.** Até 4 subagentes rodam ao mesmo tempo
  em uma conversa, e um subagente não abre outro. Use `PANTHEON_MAX_WORKERS`
  (1 a 32, ou `0` para não limitar) para mudar, e `PANTHEON_MAX_MISSION_COST_USD`
  para impedir novos acima de um custo.
- **Trabalho recusado troca de mãos.** Depois que o `@themis` recusa dois reparos do mesmo
  trabalho, ele vai uma vez para um worker que ainda não mexeu nele, com a causa levantada
  antes. Se for recusado de novo, quem decide é você.
- **A branch de um worker é testada depois de integrada.** O `merge_ephemeral` repete as
  verificações registradas sobre os arquivos já juntos e desfaz a integração quando uma
  falha. `PANTHEON_MERGE_CHECK=off` desliga isso, e um comando único, como `npm test`,
  troca o que é executado.
- **`ownedFiles` e `forbiddenFiles` são aplicados.** Um worker que edita fora dos
  seus arquivos é recusado, e dois workers não podem ter o mesmo arquivo.
- **`pantheon_board(action="status")`** devolve `workers` no lugar de `activeJobs`.
- **"Swarm" agora é "Equipe" (Team).** O canal padrão do `pantheon_board` é `team`.
  As mensagens e conversas salvas em `swarm` aparecem em `team`, e chamadas que
  ainda pedem `swarm` chegam à mesma conversa.
- **O evento de trabalho parado é `worker:stalled`.** Agendamentos salvos com
  `swarm:stall:detected` continuam funcionando.
- **`.pantheon/board/state.json` não é mais gravado.** Você pode apagá-lo.
- **O painel mudou.** As páginas são Visão geral, Equipe e Etapas; eventos,
  rastros e auditoria ficam na tecla `v`. Veja [Terminal](pt-BR/screens/terminal.md).

Os detalhes dos limites estão em [variáveis de ambiente](reference/env-vars.md#parallel-workers) (em inglês).

## Fim dos servidores em Python (2.13)

Os antigos servidores MCP em Python (`memory_mcp.py`, `mcp_persistence.py`, `code_mode.py`,
`mcp_resources.py`, `pantheon_vision.py`) não vêm mais no pacote, então o Pantheon não precisa
mais de Python. O plugin tem as mesmas ferramentas desde a 2.8.

- **No OpenCode não há nada a fazer.** O Pantheon tira as entradas antigas em Python da sua
  configuração, como já fazia. Memórias, checkpoints e metas dos bancos antigos são lidos para
  `.pantheon/memory/memory.db`.
- **Em outro cliente MCP**, ou se uma entrada apontar para um desses arquivos, troque o comando:

  ```json
  { "command": ["node", "<instalado>/src/mcp/pantheon-mcp-server.mjs", "--server", "pantheon-memory"] }
  ```

  Os nomes dos argumentos mudam em relação aos servidores em Python; veja as
  [assinaturas da bridge Node](mcp-tools.md#node-bridge-signatures). Os recursos de memory-bank
  e de avaliação, e `vision_ocr` e `vision_analyze`, não têm substituto ali.
- **Os seus scripts de code-mode ficam.** Só sai a cópia intacta de um auxiliar que o Pantheon
  trazia. Até a 2.12, a limpeza podia apagar todo arquivo `.py` e `.sh` de
  `.pantheon/code-mode/`.
- **Um banco antigo que não pôde ser lido fica guardado**, com o nome `<nome>.unmigrated`. Antes
  ele era apagado, e bastava um checkpoint do servidor em Python para isso acontecer.
- `PANTHEON_USE_PYTHON_MCP` e `PANTHEON_MEMORY_MAX_ENTRY_BYTES` não têm mais efeito.

## O goal loop saiu (2.11)

O Pantheon não tem mais goal loop próprio nem
continuação automática de tarefas. No OpenCode 2.x nenhum dos dois chegou a
continuar uma sessão.

- **Use o `/goal <objetivo>` do OpenCode.** `pause`, `resume` e `clear` controlam a
  execução. Veja [Working until a goal is met](opencode.md#working-until-a-goal-is-met).
- **Nada a mudar na sua configuração.** Um `options.goal_loop` antigo, um override
  `gate-idle-todo-enforcer` e a variável `PANTHEON_TODO_ENFORCER` são ignorados.
  Você pode apagá-los. O `doctor` avisa sobre o override até lá.
- **As tools `goal_*`** ficaram até a 2.13. Elas registravam uma meta; não continuavam a
  sessão.
- Arquivos antigos `.pantheon/goals/<sessionID>.json` ficam no lugar e não são lidos.

## O piso 2.3.0

`src/pantheon/install-guard.mjs` declara dois pisos:

| Constante | Valor | Significado |
|---|---|---|
| `MIN_SUPPORTED_PANTHEON_VERSION` | `2.3.0` | Primeira versão do pacote com a forma exclusiva da V2: o export `./tui` (a TUI passou a viver dentro do pacote na 2.3.0), o roster de agentes V2 e a entrada `src/plugin` que o loader do OpenCode 2.x registra. |
| `MIN_SUPPORTED_HOST_VERSION` | `2.0.0` | Primeiro host OpenCode suportado. |

O guard inspeciona o pacote que está **executando agora**, uma vez por `setup()`,
e é silencioso no caminho feliz. Quando falha, o `setup()` lança uma mensagem que
nomeia a versão carregada, o que está faltando (export `./tui`, roster de agentes
V2), a versão do host e a correção:

```text
Pantheon 2.3.x required but pantheon-opencode@<old> is loaded.
Fix: pin "pantheon-opencode@2.3.0" (explicit version, not @latest) in
~/.config/opencode/opencode.json, remove ~/.cache/opencode/npm/pantheon-opencode@*
and restart OpenCode.
```

**Vindo de um pacote anterior à 2.3.0:** o código do pacote antigo é que roda, então
este guard não dispara retroativamente. A recuperação é a correção acima —
registre uma versão exata igual ou superior a `2.3.0`, limpe a cópia antiga de cache
e reinicie. Não mantenha um alvo `@latest` puro enquanto diagnostica; fixar a
versão torna a versão carregada inequívoca.

## Rollback fixando versão

Não existe **comando de downgrade nem comando de restore.** O único caminho de
rollback é registrar uma versão exata:

```bash
opencode plugin add pantheon-opencode@<versão-anterior>
```

Isso substitui o alvo configurado pela versão fixada. O caminho inverso é o mesmo
comando com a versão mais nova, ou um nome puro mais `opencode plugin update`. Um
rollback muda **apenas a versão do plugin** — não é rollback de dados: os stores
`.pantheon/` ficam onde estão, e a migração única é marcada para não rodar de novo
no mesmo workspace. Copie `.pantheon/` você mesmo antes de atualizar se precisar
dos dados anteriores à atualização.

## Verificar depois de atualizar

1. `opencode plugin list` mostra `pantheon-opencode` na versão esperada.
2. `/pantheon-settings` → **Sobre** informa a versão em execução e as superfícies
   que o plugin registrou; → **Diagnóstico** informa drift e artefatos legados.
3. Em um checkout do repositório, `npm run doctor` (ou `node scripts/doctor.mjs`)
   valida a árvore para a qual ele aponta.
4. `/pantheon-audit` confirma que a superfície de ferramentas funciona de ponta a
   ponta.

## Onde ler o que mudou

- **[Changelog](https://github.com/ils15/pantheon-opencode/blob/main/CHANGELOG.md)**
  — detalhe versão a versão.
- `/pantheon-settings` → **Changelog** e **Atualizações** — as visões no app da
  mesma informação, mais o estado atual da atualização.
- [Instalação](INSTALLATION.md) — instalar, configurar, verificar e remover.
- [Compatibilidade](COMPATIBILITY.md) — a família de host suportada, a exceção
  conhecida como quebrada e o gate de host.
