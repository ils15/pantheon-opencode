# Pantheon no OpenCode 2.6.0 — O que mudou e o que ainda falta

> 🇺🇸 **English version available:** [Read in English](../OPENCODE-2.6-ALIGNMENT.md)

Esta página registra, para o usuário, o trabalho de alinhamento ao OpenCode
**v2.6.0** feito no Pantheon **v2.8.1**: o que mudou, o que foi verificado e o
que ainda falta antes de o v2.6.0 poder ser chamado de *medido* de ponta a ponta.
A política de suporte e as regras do portão de host continuam em
[Compatibilidade](COMPATIBILITY.md).

## Visão geral

- **Host alvo:** OpenCode **v2.6.0** (recorte do changelog v2.4.0 → v2.6.0, 10
  releases), contra o Pantheon **v2.8.1**.
- **Política:** feature-detect + fallback. Toda API exclusiva do 2.6 é opcional
  em runtime; hosts 2.x anteriores continuam funcionando com o comportamento
  antigo. Onde o contrato 2.6 não pôde ser exercitado offline, a mudança
  permanece opt-in ou somente observação até um gate manual de host confirmar.
- **Status de medição:** o portão `host` de release e o teste de permissões
  passaram na `2.6.0` e na `2.6.7` em 2026-12-22 (veja
  [Compatibilidade](COMPATIBILITY.md)). O Desktop v2.6.0 ainda é um gate manual;
  veja [O que ainda falta](#o-que-ainda-falta).
- **Estado:** este trabalho saiu no Pantheon v2.8.2. Os resultados abaixo são de
  2026-12-17 e ficam como registro.

## O que foi feito e melhorado

### Segurança e permissões (A1 + hardening)

`src/pantheon/auto-permissions.ts` foi endurecido para acompanhar o prompt de
permissão de shell mais estrito do host (v2.4.0+), mantendo comandos de
desenvolvimento benignos utilizáveis:

- **Parser estrito de shell**; `execute` agora passa pelo prompt do host em vez
  de ser auto-permitido. Kill-switch, somente leitura e regras de deny explícitas
  são preservados.
- **Allowlist de ambiente benigna:** `CI`, `NODE_ENV`, `DEBUG`, `NO_COLOR`,
  `FORCE_COLOR`, `TZ`. `CI=1 node x.js` continua permitido; `FOO=1 node x.js`
  agora pergunta.
- **Detecção de suíte por segmento:** suítes de teste sem escopo perguntam por
  segmento de comando em vez de serem auto-permitidas.
- **Lista de auto-allow reduzida:** `sh`, `bash`, `curl`, `sed` e `awk` foram
  removidos; binários com caminho qualificado nunca são auto-permitidos.
- **`node` / `python` fail-closed:** exigem um operando real de script relativo.
  Rejeitados: `-e`/`-c`/`-m`/`-r`/`--import`/`--loader`/`-i`, stdin (`-`),
  invocações sem script ou só com opções, `/dev/stdin`, `/dev/fd/0`,
  `/proc/self/fd/0`, e caminhos absolutos ou com `..`.
- **Hooks do `tar` bloqueados:** `checkpoint*`, `to-command`, `use-compress*`,
  `info-script*`, `new-volume-script`, `rsh-command`, `rmt-command`, incluindo
  formas curtas coladas, clusters de opções e abreviações.
- **Ações do `find` bloqueadas:** `exec`, `delete`, `fprint`, `fls`.
- **Scanner de `rm` perigoso:** detecta wrappers (`bash -c/-cl/-cx/-lc`),
  `${HOME}`, `~`, `$HOME`, `/` e `/*`, sem falso positivo em texto entre aspas.

Evidência: `tests/pantheon/auto-permissions.test.ts` (23/23) e
`tests/pantheon/policy-gates.test.ts` (54/54). As regras para o usuário estão em
[Permissões, Portões & Delegação](../PERMISSIONS-QUALITY-DELEGATION.md).

### Compatibilidade e contratos do host (A2–A7)

| ID | Mudança |
|---|---|
| A2 | Removida a flag obsoleta `OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS` dos scripts do pacote e dos docs EN/pt-BR; sessões nativas v2.6 e o `ctx.session.*` do step runner passam a ser documentados. |
| A3 | Corrigida a defasagem de docs (nota de instalação `plugin.use` v2.5.0, comentário `//overrides`), adicionada linha honesta de 2.6.0 na tabela de evidências de compatibilidade e uma fronteira 2.6.0 em `scripts/release-gates.mjs` e no workflow de release, além do host smoke local (`scripts/host-acceptance-smoke.mjs`). |
| A4 | **Precedência de console workspace config:** o Pantheon só altera IDs do roster, preserva agentes desconhecidos e o default do host, e mantém o system object/`SystemPart` e a string de policy append-only. `draft.default('zeus')` só é definido quando o roster inclui `zeus` **e** (o getter não reporta default **ou** existe marcador de instalação nova). Os docs dizem honestamente que hosts stock sem introspecção não recebem o default (defina `default_agent` manualmente); a limpeza de `LEGACY_AGENT_IDS` é a única exceção. Testes: `console-precedence` 12/12, `plugin-contract` 149/149. |
| A5 | **Compaction payload fail-safe:** novo `src/pantheon/compaction-payload.ts` lê ambos os carriers de ID, valida toda a forma e é no-op total em payload malformado, Fold ou compaction idle. O canary shape-only é controlado por env (`PANTHEON_COMPACTION_CANARY=1`). A TUI não inventa mais fallback de 200k e mostra "limite de contexto indisponível" com honestidade. Os caps de contexto estão documentados em [Configurações](SETTINGS.md) §4: Claude 432k auto-compact 367.2k, OpenAI 500k/272k, opt-outs e `limit.context`. Testes: `compaction-failsafe` 5/5, `tui-cockpit` 24/24. |
| A6 | **OpenTUI 0.9.18** (`@opentui/core`/`@opentui/solid`, solid-js 1.9.12 mantido) e **prefs da TUI namespaced** (`tui-prefs:<workspaceID\|directory>`) com migração one-shot da chave legada e cache por namespace. `check:tui-dist` passa. |
| A7 | **Shims de capability do host:** novo `src/pantheon/host-capabilities.ts` adiciona interfaces opcionais 2.4.1–2.6.0 e helpers de presença fail-open (`hasForm`, `hasStepHook`, `hasAutomation`, `hasToolCall`, `hasModelCatalog`) que nunca lançam. Pins mantidos em `@opencode/plugin` 2.4.1 (2.6.x removeu o export legado `./gui`) e `@opencode-ai/*` 1.19.6. |

### Novas capacidades adotadas (B1–B9)

Todas são feature-detectadas e têm fallback funcional em hosts antigos:

- **B1 — Aprovações estruturadas `session.form`.** `approval-form.ts` usa o
  formulário do host quando `hasForm` reporta disponibilidade, faz poll de
  `create` → `get`/`read` com janela limitada de 60 s / 200 ms e `AbortSignal`,
  e cai byte a byte para `question` quando indisponível. A normalização é
  estrita: só uma afirmação explícita aprova; resposta malformada ou
  desconhecida nunca aprova. Testes: `approval-form` 9/9, `plugin-contract`
  149/149.
- **B2 — Adapter `experimental.step`.** `step-hook-adapter.ts` registra um único
  hook `step-observation`, deduplica contra o hook legado por sessão+passo,
  normaliza com tolerância e emite telemetria shape-only. Fica somente em
  observação até ser verificado em host 2.6.0 real. Testes: `step-hook` 6/6.
- **B3 — Catálogo de modelos do host e descoberta de provedores.**
  `host-model-catalog.ts` e `model-pricing.ts` preferem o catálogo do host (sem
  fetch/cache) com fallback `models.dev`. Formatos de descoberta (`openai`,
  `openrouter`, `litellm`) e `limit.context` são aceitos; a tool
  `pantheon_cost` usa o catálogo.
- **B4 — Timeout configurável do Code Mode + receitas 2.6.** `PANTHEON_CODE_MODE_TIMEOUT`
  (segundos inteiros, limitado a 1–300, default 30; frontmatter `timeout`
  explícito vence e também tem teto de 300). As receitas ficam nos docs de Code
  Mode; veja [Code Mode](../reference/code-mode.md).
- **B5 — `tool.call` de contexto + `session.interrupt`.** `host-native-actions.ts`
  chama tools do host pelo contexto de execução quando disponível e interrompe
  sessões com fallback de abort; o step runner usa isso. Testes:
  `host-native-actions`.
- **B6 — MCP skills do host.** O contrato (`io.modelcontextprotocol/skills`,
  `skills/list`, `skills/get`, digest sha256) foi verificado offline contra o
  binário local v2.6.0 e implementado **opt-in** via `PANTHEON_MCP_SKILLS=1`
  em `src/mcp/pantheon-mcp-server.mjs`. Sem a flag, o handshake histórico e o
  recurso `pantheon://skills` continuam inalterados. Veja [MCP](MCP.md) e
  [Variáveis de Ambiente](../reference/env-vars.md).
- **B7 — Observabilidade da TUI.** A sidebar agora mostra taxa de cache-hit,
  gasto com subagents e jobs em execução (`context.data.job.list`,
  feature-detect) com prompt hints fail-open (`resolvePromptHints`). Os helpers
  ficam em `observability.ts`.
- **B8 — Semântica de subagents.** Gap real corrigido: a tool nativa `subagent`
  foi adicionada ao conjunto bloqueado para read-only (`DEFAULT_BLOCKED_TOOLS`)
  e passou a contar como delegação. Canários de depth-2, `general` e
  `subagent_join` foram adicionados; a política de delegação continua intacta.
  Testes: `delegation-policy` 384 checks, `delegation-enforce` 44/44,
  `delegation-matrix` 40/40.
- **B9 — Receitas de mídia em skills, agentes e docs.** Orientação
  feature-detectada para `generate_image` (até 16 referências, `aspect`,
  `resolution`, múltiplas saídas), `generate_video` e
  `experimental.generate.transcription` em `src/agents/roster.json` e agentes
  gerados, na skill visual-review e em [Visão](guides/vision.md). Sem imports em
  runtime.

### Trabalho estrutural (C1a, C1b, C2)

- **C1a — Pesquisa do contrato GUI.** O contrato Psychoscript / `plugin.toml`
  foi documentado com evidências offline (schema do manifest, runtime só
  CommonJS, `GET /api/plugin/gui`, modelo de confiança por capability + SHA-256).
- **C1b — Port do Cockpit Desktop para Psychoscript.** O bundle legado
  Electron/SolidJS foi substituído por uma pasta de plugin em CommonJS puro em
  `src/plugins/tui/gui/{plugin.toml,init.js,bridge.js,view.js,paths.js}`:
  - Um **Cockpit reduzido e somente leitura com 6 abas**, além de TitlebarItem,
    ComposerPill, SettingsPage, comandos, diálogos, tema/locale/signals e um
    `Store` (`prefs`) do host para preferências da janela.
  - **Renderização endurecida:** snapshots hostis são normalizados/validados com
    caps, `__proto__` bloqueado e guards de render; o endpoint loopback de
    snapshot usa token em header (`x-pantheon-cockpit-token`) e rejeita
    caracteres de controle.
  - **Artefatos:** somente Markdown sob `.pantheon/deepwork`,
    `.pantheon/reports` e `docs/adr`; teto de 512 KiB, confinamento por realpath
    resolvido, negação com `nlink > 1` e leitura única TOCTOU-safe.
  - **Capabilities:** `["network", "server-rpc"]` (nunca a capability ampla
    `server-write`). `network` cobre o fallback loopback somente leitura em
    `:4747` (`GET /snapshot` e `GET /settings` com `?directory=`). `server-rpc`
    chama `pantheon.bridge` com escopo multi-workspace `{ directory }` e unwrap
    do envelope `{ output }` do OpenCode v2.6.7.
  - **Alinhamento 2.6.7, Settings & Paridade do Cockpit:** o
    `package-lock.json` aninhado da TUI está sincronizado com
    `@opencode/plugin` `2.6.7`. O Desktop expõe 10 abas de Settings (`Gates`,
    `Decision Router`, `Presets`, `Visual (TUI/UI)`, `Autonomy & Budgets`,
    `J1 Risk Gate`, `Updates & Legacy Cleanup` com confirmação explícita em dois
    passos `confirm: true`, `Changelog`, `Doctor` + Memória Semântica, `About`;
    14 entradas `[[settings_search]]`) e 6 abas no Cockpit (**Lista | Árvore |
    Cards | Timeline** + **Execution Waves**, métricas limitadas de
    `j-telemetry.jsonl`, `read-memory-search`, resumo honesto de custos e
    orçamento). O Decision Router suporta `routes` no schema v3, IDs estruturais
    de modelos OpenCode Go/Zen/OpenRouter e `opencode-go-jev/gemini-decision-2`,
    enquanto os limites de orçamento da Autonomia persistem em SQLite
    `~/.local/state/pantheon/decision-budget.sqlite` (nunca em
    `decision-router.json`). O Cockpit TUI no Linux adiciona Árvore/Execution
    Waves, leitor limitado de `j-telemetry.jsonl`, renderização
    `NO_COLOR`/ASCII, `cellWidth()` Unicode e limpeza de alertas resolvidos
    (`#605`).
  - **Bridge de servidor:** `pantheon.bridge` é registrado no setup do plugin
    via `RpcDomain.register` (Fase 0.6, feature-detect, `dispose`). Métodos:
    `snapshot`, `postBoardMessage`, `saveSettings`, `runAction`; allowlists nas
    escritas; `read-memory-search` é SQLite somente leitura parametrizado; Ajv
    valida payloads do cliente contra schemas estritos; configurações persistem
    separadamente em `pantheon.gui.settings`.
  - **Removidos/renomeados:** `gui-experimental.cjs` legado, `tsdown.gui.config.ts`,
    `tsconfig.gui.json` e `gui.tsx` foram removidos; o export
    `./gui-experimental` do `package.json` agora aponta para
    `src/plugins/tui/gui/plugin.toml`; o harness de screenshots virou validador
    paper-host. Os docs (EN + pt-BR) foram atualizados com o Cockpit reduzido
    somente leitura, o modelo de confiança/armazenamento, screenshots históricas
    pré-v2.6 e o gate manual de Desktop pendente.
- **C2 — Bridge de automations do host.** `host-automations-bridge.ts` espelha
  os agendamentos do Pantheon para a API de automações do host e vice-versa:
  - Cron com timezone (UTC default nos dois sentidos), `every` com timezone
    resolvido, escopo por directory/projectID e varredura de órfãos.
  - Marcadores idempotentes `pantheon:<id>` mais hash em
    `.pantheon/schedules.json`; reconciliação e reload ao vivo do
    `TriggerScheduler` (`reloadFromStore`) preservam disparos em voo e re-armam
    triggers alterados.
  - Precisão de duração em milissegundos, timeout de shell limitado ao teto de
    10 minutos do host para foreground, import restrito a `pantheon:*` pulando
    `paused`/`done` com detecção de drift.
  - A tool `pantheon_host_automations` (`status`/`sync`/`import`) só é exposta
    quando a API de automações do host existe e é bloqueada para agentes
    read-only.
  - Docs em [Configurações](SETTINGS.md) §5; a visão **Autonomy** da TUI
    espelha o estado do host (`scheduled by host`, `skipped_mirrored`).

## Qualidade e verificação

Todos os checks abaixo foram rodados localmente em 2026-12-17; nada foi
publicado, tagueado ou commitado.

| Gate | Resultado |
|---|---|
| Checks estáticos: lint (630 arquivos), `typecheck`, `check:plugin`, `check:tui-dist`, `check:generated`, `docs:lint`, `secret-scan`, `engine:check`, `package:validate` | PASS |
| `test:node` | 1430 pass / 2 skipped |
| `test:ts` | exit 0 |
| `test:ci` (pytest) | 577 pass / 1 skipped |
| `test:hooks` | 20 pass / 2 skipped |
| `test:tool-canary` | 23 pass / 26 skipped |
| `version:check`, `docs:check-changelog`, `release:dry-run` | PASS (sem publish/tag/commit) |
| Host smoke local (`scripts/host-acceptance-smoke.mjs`, `opencode v2.6.0`) | PASS (version / tty / serve) |
| Sandbox isolado (`~/pantheon-sandbox`, HOME/prefix/venv dedicados) | PASS — pack, instalação global, postinstall, doctor (exit 0), MCP stdio initialize + `tools/list` (20 tools), smoke do dist da TUI, `opencode plugin add pantheon-opencode` |

Notas:

- Relatório do sandbox: `/tmp/opencode/pantheon-sandbox-report.txt`; teardown
  feito.
- `release:dry-run` roda `npm ci --omit=dev` no repositório, podando
  devDependencies — restaure com `npm ci --ignore-scripts`.
- `opencode plugin add` emite um aviso consultivo de bundle legado mesmo com o
  export `./gui-experimental` apontando para `plugin.toml`; o registro funciona.

## O que ainda falta

### 1. Gates manuais (obrigatórios antes de declarar v2.6.0 / Desktop validado)

1. **Desktop v2.6.0 Psychoscript:** carregar `gui/plugin.toml` no OpenCode
   Desktop v2.6.0 real — prompt de capability (`network`), aprovação de
   confiança por SHA-256, `GET /api/plugin/gui`, `--plugin-hot` / `--plugin-dir`,
   renderização real das 6 abas e fidelidade de `ui.*`, e o wrapping de resposta
   do `Server.RpcAsync`. Atualizar os screenshots pré-v2.6 em `docs/assets/gui`.
2. **Compaction em host v2.6.0 real:** rodar com `PANTHEON_COMPACTION_CANARY=1`
   para confirmar ambos os carriers de ID e o comportamento Fold/idle.
3. **Contratos de runtime:** verificar `session.form`, `experimental.step`,
   `context.tool.call` e `session.interrupt` no runtime 2.6.0 real (todos são
   feature-detectados com fallback hoje).
4. **Automations do host:** confirmar `update`, o campo `timeout`,
   `Info.directory/projectID/status/tz` e durações fracionárias/milissegundos em
   host 2.6.0 real.
5. **MCP skills:** verificar em sessão real com `PANTHEON_MCP_SKILLS=1` expondo
   `<server>:<skill>` e os campos `ttlMs`/`cacheScope`.
6. **TUI:** validar OpenTUI 0.9.18 em WSLg, Konsole e Zellij, e as preferências
   namespaced por servidor no armazenamento real do host.

### 2. Follow-ups técnicos não bloqueantes

- **A1:** opcionalmente rejeitar drive letters do Windows (`^[A-Za-z]:[\\/]`) em
  operandos de script; o cluster `-Wignore` deve perguntar (conservador);
  value-options do Node (`--env-file`, `--openssl-config`, `--snapshot-blob`,
  `--icu-data-dir`) aceitam caminho absoluto/pseudo como valor; `xargs rm -rf /`
  cai em pergunta (nunca auto-allow); comandos de suíte com args extras
  (`pytest -x`, `cargo test --workspace`, `go test ./...`) ainda precisam de
  validação de args extras; isolamento de marcadores em testes combinados.
- **A4:** o seam de teste `setCanonicalRosterForTests` é exportado; o marcador
  `agent-transform-roster` é process-global em testes combinados.
- **A5:** o adapter shadow P9 lê só o `sessionID` de topo; o payload real do 2.6
  ainda não foi medido.
- **A7 / B2 / B5:** `hasStepHook` usa heurística `app.version >= 2.6.0` que pode
  falso-positivar até o hook disparar; `hasExplicitStepMarker` está fora de
  try/catch; adicionar nota de import em runtime.
- **B3:** snapshot do catálogo é por setup (mudança no meio da sessão exige
  reload); helper de rota de decisão nativa dormente em produção.
- **B6:** diretórios dinâmicos de skills e medição de `ttlMs`/`cacheScope`
  continuam pendentes.
- **B7:** `prompt.hints` é gated apenas em HomeStatus; o fallback de cache-hit
  pode mostrar o agregado diário.
- **C2:** NITs opcionais (mock do plugin-contract com automation para o
  invariante de bloqueio; timer armado durante o fire; nota de evidência RED).
- **C1b:** manter em sincronia as constantes duplicadas de artefatos
  entre cliente e servidor; fallback 0 de `O_NOFOLLOW` e race de diretório-pai
  sem `openat2`; `workspace_unavailable` 500 usa mapeamento genérico no
  cliente; busca de memória local-only; screenshots pré-v2.6; o
  `COMPATIBILITY.md` pt-BR é tradução reduzida; `@opentui/core@0.9.18` declara
  Node `>=26.4.0` enquanto o piso do pacote é `>=26.3.0` (documentado).

### 3. Operacional e release

- Após `release:dry-run`, restaurar devDependencies com `npm ci --ignore-scripts`.
- Ajustes de budget de `prompts/validate-v2.8.1.prompt.md` seguem anotados.

## Referências

Documentação relacionada:

- [Compatibilidade](COMPATIBILITY.md)
- [Configurações & TUI](SETTINGS.md)
- [Instalação](INSTALLATION.md)
- [Plataformas](../PLATFORMS.md)
- [MCP](MCP.md)
- [Artefatos](ARTIFACTS.md)
- [Code Mode](../reference/code-mode.md)
- [Visão](guides/vision.md)
