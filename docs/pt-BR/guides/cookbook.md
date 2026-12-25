<!-- pantheon:cookbook-version v2.12 -->
# Livro de Receitas do Pantheon: Fluxos Práticos do Dia a Dia

> 🇺🇸 **English version available:** [Read in English](../../guides/cookbook.md)

Este livro de receitas reúne fluxos práticos prontos para copiar e colar no **Pantheon (`OpenCode 2.x` nativo)** — cobrindo onboarding Zero-Init, o **roster de agentes canônicos** (+ workers efêmeros `spawn_ephemeral`), o **toolset nativo em TypeScript**, os **comandos de servidor e de TUI** e o **Cockpit no OpenCode Desktop**.

---

## Receita 0: Setup Zero-Init e Atualização Segura (`OpenCode 2.x`)

**Cenário:** Habilitar o Pantheon em qualquer projeto ou worktree Git sem sujar o repositório com arquivos copiados.

**Comando:**
```bash
opencode plugin add pantheon-opencode            # instala o único artefato publicado
opencode plugin check pantheon-opencode          # apenas consulta de atualização: existe versão mais nova? (não é verificação de carregamento)
opencode plugin update pantheon-opencode         # atualiza no lugar
opencode plugin add pantheon-opencode@2.6.0      # fixa uma versão exata — o único caminho de rollback
```

**Por que funciona melhor:**
- Os **agentes canônicos**, os **comandos de servidor**, as instruções globais e o **toolset nativo em TypeScript** carregam direto em memória.
- O Pantheon não traz `bin`, nem instalador, nem etapa de `init`/cópia: o pacote npm é o artefato inteiro, carregado como plugin do OpenCode. `opencode plugin add|check|update|remove` é todo o ciclo de vida, e fixar a versão exata é o único rollback.
- Na TUI, use `/pantheon-settings` (aba **Atualizações**) para verificar atualizações no npm e limpar caches obsoletos automaticamente.

---

## Receita 1: Funcionalidade Full-Stack com TDD e Portão de Qualidade

**Cenário:** Implementar uma funcionalidade completa (ex.: endpoint de exportação CSV com validação de schema e testes).

**Prompt:**
```text
@zeus Adicione suporte a exportação CSV em /reports com testes unitários e validação de schema.
```

**Fluxo de Execução:**
1. `@zeus` analisa o escopo, opcionalmente executa `detect_stack`, e delega o planejamento à `@athena`.
2. `@athena` estrutura fases e critérios de aceite; ambiguidades usam o diálogo nativo `question`.
3. `@brontes` executa as etapas rastreadas no `pantheon_step_ledger` (inclusive com sub-sessões isoladas via `execute_step` quando necessário) — testes RED primeiro, depois código GREEN com diagnósticos LSP pós-edição (`tsc` / `pyright` / stdio / TCP pool).
4. `@themis` executa linters, auditoria de segurança e emite o parecer estruturado via `pantheon_review_verdict`.

---

## Receita 2: Correção Expressa em 1 Turno (`@brontes` / `spawn_ephemeral` `hotfix`)

**Cenário:** Corrigir um estilo CSS, typo ou import ausente sem cerimônia de planejamento.

**Prompt:**
```text
@brontes Altere a cor de fundo do botão de login para verde esmeralda em login.css usando hashline_edit
```

**Por que usar `@brontes` ou `spawn_ephemeral`?**
Edições pontuais vão direto ao `@brontes` (ou via `@zeus` com `pantheon_step_ledger(action="spawn_ephemeral", role="hotfix")` em worktree isolado) usando `hashline_edit` e verificação imediata.

---

## Receita 3: Bugfix TDD com Portão Mecânico `RED` e Rollback Atômico

**Cenário:** Corrigir um bug confirmado em produção impedindo que o agente pule o teste de reprodução ou deixe o working tree sujo em caso de falha.

**Prompt:**
```text
@zeus Corrija o bug de arredondamento de imposto em src/billing/calc.ts exigindo primeiro um teste de reprodução falhando antes de editar o código de produção.
```

**Fluxo (`pantheon_step_ledger`):**
1. `@zeus` inicia um step `bugfix` (`init_step`), gravando um snapshot `baselineTree` isolado via `GIT_INDEX_FILE` sem mexer no `.git/index` do usuário.
2. O hook `tool.execute.before` bloqueia edições (`edit`, `write`, `hashline_edit`, `ast_rewrite`) em arquivos de produção por `@brontes`, mantendo escrita livre em arquivos de teste.
3. Assim que um teste falhando é registrado via `record_reproduction` (`exitCode !== 0`), a edição em produção é liberada automaticamente.
4. Se as tentativas de validação esgotarem e `ThemisReflexController` escalar, o `pantheon_step_ledger` restaura o `baselineTree` automaticamente (`rollback_step` também pode ser chamado sob demanda).

---

## Receita 4: Busca e Refatoração Estrutural via AST (`ast_search` / `ast_rewrite`)

**Cenário:** Migrar chamadas de API em dezenas de arquivos TypeScript/JavaScript sem risco de alterar strings ou comentários.

**Prompt:**
```text
@brontes Use ast_search para localizar todas as chamadas a legacyFetch($URL, $$$ARGS) em src/ e faça uma prévia com ast_rewrite usando dryRun=true antes de aplicar.
```

**Por que usar `ast_search` / `ast_rewrite`?**
- Ignora comentários e strings literais automaticamente, suportando capturas `$VAR` e variádicas `$$$ARGS`.
- Garante confinamento por symlink dentro do workspace e retorna `[LSP-Diagnostics]` + lint por diff no mesmo turno.
- As duas tools de edição só alteram arquivos UTF-8: `ast_rewrite` lista os demais em `skippedNotUtf8` e `hashline_edit` os recusa, sem mexer nos bytes.

---

## Receita 5: Migrações de Banco de Dados e Otimização de Consultas

**Cenário:** Adicionar nova tabela ou coluna com chaves estrangeiras e índices otimizados sem gargalos N+1.

**Prompt:**
```text
@demeter Crie uma migration Alembic adicionando a tabela 'user_preferences' com chave estrangeira para 'users' e índice em 'created_at'.
```

**Por que usar `@demeter`?**
`@demeter` aplica boas práticas de SQLAlchemy, Prisma, Alembic e PostgreSQL, garantindo integridade referencial e índices eficientes.

---

## Receita 6: Refatoração Visual e Diagnóstico Multimodal (`/pantheon-vision`)

**Cenário:** Ajustar componentes frontend com base em um screenshot ou inspecionar o status do gateway de visão.

**Prompt:**
*(Cole o screenshot com Ctrl+V / Cmd+V no chat, ou execute `/pantheon-vision` para conferir a configuração)*
```text
@aphrodite Refatore este card de métricas para corresponder ao espaçamento, tipografia e contraste do screenshot colado.
```

**Fluxo:**
1. `/pantheon-vision` exibe os provedores multimodais configurados e o status do gateway.
2. O Pantheon Vision extrai tokens visuais uma única vez via `vision_describe` / `session.context`, evitando reenviar bytes de imagem no histórico.
3. `@aphrodite` atualiza os componentes com contraste acessível WCAG AA.

---

## Receita 7: Investigação Segura Somente Leitura (`@apollo`)

**Cenário:** Mapear autenticação, fluxos de dados ou quem chama determinado símbolo sem risco de edição acidental.

**Prompt:**
```text
@apollo Rastreie onde os tokens WebSocket são validados usando code_query e code_neighbors.
```

**Por que usar `@apollo`?**
`@apollo` opera estritamente em modo somente leitura (`edit: deny`, `bash: deny`, `ast_rewrite: deny`). Seus grants exatos em `pantheon-memory` são `code_query` e `code_neighbors` — `code_index` não é concedido a nenhum agente — então o par lê o grafo estrutural de código em vez de globs recursivos pesados e poda linhas de arquivos que não existem mais.

---

## Receita 8: Auditoria de Segurança e Remediação por Veredito (`/pantheon-audit` + `@themis`)

**Cenário:** Auditar alterações da branch antes de abrir PR e acionar correções automáticas se houver bloqueios.

**Prompts:**
```text
/pantheon-audit
```
ou diretamente:
```text
@themis Audite as alterações desta branch contra o OWASP Top 10, valide testes e lint e registre o veredito final com pantheon_review_verdict.
```

**Fluxo:**
- `/pantheon-audit` (ou `/audit`) executa análise estática zero-token seguida da revisão em 3 camadas da `@themis`.
- `@themis` registra o veredito estruturado via `pantheon_review_verdict`: `APPROVE`, `APPROVE_WITH_NOTES` ou `BLOCK`.
- Ao emitir `BLOCK`, o Pantheon injeta automaticamente até 2 turnos de remediação na sessão pai com os achados estruturados.

---

## Receita 9: Arquétipos Efêmeros (`ai-pipeline`, `infra-ci`, `observability`)

**Cenários:** Construir pipelines vetoriais RAG ou Dockerfiles multi-stage e workflows GitHub Actions com workers isolados via `spawn_ephemeral`.

**Prompts:**
```text
@zeus Execute spawn_ephemeral(role="ai-pipeline") para implementar um pipeline de busca semântica com embeddings e pgvector com ingestão em lotes.
```
```text
@zeus Execute spawn_ephemeral(role="infra-ci") para criar um Dockerfile multi-stage para este serviço e um workflow do GitHub Actions para rodar testes em PRs.
```

---

## Receita 10: Conselho de Arquitetura, Deepwork Estratégico e Teamwork (`/pantheon`, `/pantheon-deepwork`, `/pantheon-teamwork`, `pantheon_worktree`)

**Cenários:** Arbitrar trade-offs arquiteturais críticos ou executar refatorações multifase em worktrees isolados.

**Prompt de Conselho:**
```text
/pantheon Devemos usar Server-Sent Events (SSE) ou WebSockets para atualizações ao vivo no dashboard?
```

**Prompt de Deepwork + Worktree:**
```text
/pantheon-deepwork Migre a autenticação de sessões para refresh tokens rotativos usando isolamento via pantheon_worktree e checkpoints do Deepwork.
```

**Prompt de Teamwork:**
```text
/pantheon-teamwork Entregue a migração de cobrança: divida em partes independentes, revise cada branch e me pergunte antes de tocar dados de produção.
```

**Como funciona:**
- Tarefas paralelas são isoladas em `<project-parent>/.pantheon-worktrees/<repo>/<task>` por meio de `pantheon_worktree` e `ctx.worktree.transform`.
- Worktrees ligados compartilham automaticamente o `.pantheon/` do repositório principal (`PANTHEON_ISOLATE_WORKTREE_MEMORY=1` permite isolar por worktree).
- Planos são salvos em `.pantheon/deepwork/<slug>/PLAN.md` e abrem diretamente pelos links clicáveis da Home e Sidebar.
- **`/pantheon-teamwork`** (ou `/teamwork`) — um objetivo com partes independentes: entrevista quando algo não está claro, um plano no `pantheon_deepwork`, até quatro workers isolados em arquivos diferentes, uma revisão por branch e um merge que recusa commit sem revisão.
- **Autorroteamento de comandos (apenas consultivo)** — o hook de prompt pode anexar uma sugestão de uma linha quando o pedido se encaixa claramente em um único domínio (ex.: `/pantheon-audit`, alias `/audit`); nunca despacha silenciosamente, pedidos ambíguos são abstidos, e os aliases curtos (`/teamwork`, `/audit`, `/focus`, `/forge`) resolvem para seus comandos canônicos. Desative todas as sugestões em runtime com `PANTHEON_COMMAND_AUTOSUGGEST=0` (`0`/`false`/`off`/`no`). Invocações slash incrementam um contador de uso limitado em memória apenas pelo nome canônico (`/teamwork` conta como `/pantheon-teamwork`; argumentos e texto do prompt nunca são registrados, e nada é persistido).

---

## Receita 11: Memória Persistente, Foco e Federação Cross-Repo (`/pantheon-focus`, `/pantheon-optimize --consolidate`)

**Cenário:** Preservar metas entre compactações de contexto e consultar decisões salvas em repositórios pares.

**Comandos e Ferramentas:**
- **`/pantheon-focus`** (ou `/focus`) — consultar ou atualizar metas duráveis da sessão (`goal_create`, `goal_get`, `goal_update`, `goal_done`).
- **`/pantheon-optimize --consolidate`** — delegar para `@iris` compactar, deduplicar e consolidar entradas no banco `node:sqlite` FTS5 local.
- **`memory_search` federado** — configure `PANTHEON_FEDERATED_REPOS` ou `~/.pantheon/federation.json` para que `memory_search(federated=true)` pesquise bancos `.pantheon/memory/memory.db` de outros repositórios em modo estritamente somente leitura.
- **Busca semântica (opcional)** — encontra entradas sem nenhuma palavra em comum com a consulta. Ela envia o texto das memórias a um provedor, por isso fica desligada até você definir duas variáveis: veja [Memória](../MEMORY.md#embeddings-opcional).

---

## Receita 12: Especialistas Sob Medida, Modelos e Limpeza (`/pantheon-forge`, `/pantheon-model`, `/pantheon-optimize`)

**Cenário:** Adaptar agentes à stack exata do projeto (`Node`, `Python`, `Rust`, `Go`), ajustar modelos por agente ou limpar artefatos antigos.

**Comandos:**
- **`/pantheon-forge`** (ou `/forge`) — executa `detect_stack` (`package.json`, `pyproject.toml`, `requirements.txt`, `Cargo.toml`, `go.mod`) e cria agentes customizados em `.opencode/agents/` via `pantheon_agent_forge`.
- **`/pantheon-model`** — prefira a aba **Preset** de `/pantheon-settings` para sugestões ou a ferramenta `pantheon_model` para consultar o catálogo completo.
- **`/pantheon-optimize`** — analisa e remove artefatos Deepwork antigos, worktrees órfãos, excessos de contexto e memórias duplicadas (`--consolidate`).

**Escolha de modelo no V2.** Peça ao Brontes para executar `pantheon_model` com cada entrada separadamente. A primeira mostra o catálogo do OpenCode. Na segunda, substitua o exemplo pelo ID e pela variante que o host informou.

```json
{ "action": "catalog" }
```

```json
{ "action": "set", "agent": "aphrodite", "model": "lab/team/community-v1:Q4_K_M", "effort": "customFast" }
```

Omita `effort` se o modelo não tiver variantes. Recarregue a configuração do projeto e confira com `action: "status"`. Para desfazer, use `action: "reset"` com o mesmo agente e recarregue. O status mostra a configuração salva. Consulte a [validação da rota](../../ROUTE-VALIDATION.md) para confirmar a disponibilidade antes do envio.

---

## Receita 13: Observabilidade em Tempo Real no Terminal e Desktop (`/pantheon-cockpit`, `/pantheon-artifacts`, `/pantheon-todo`)

**Cenário:** Acompanhar subagentes, portões, Step-Ledger, diagramas Mermaid e progresso do Todo direto na TUI ou no Desktop.

![Aba Flightdeck do Pantheon Mission Control Cockpit](../../assets/tui/cockpit-flightdeck.png)

- **`/pantheon-cockpit`** (ou `/cockpit`) — abre o Mission Control Cockpit em 3 abas na TUI (com fallback `NO_COLOR`/ASCII, toggle **Árvore & Execution Waves**, leitor limitado de `j-telemetry.jsonl`, atalho Deepwork `d` e atalho `c` para limpar alertas resolvidos, `#605`) ou o Cockpit **Psychoscript** de 6 abas no Desktop via `TitlebarItem` `Pantheon` / `ComposerPill`: *Equipe & Fluxo* (com **Execution Waves**), *Mural da Equipe*, *Execuções & Subagentes* (**Lista | Árvore | Cards | Timeline**), *Segurança & Passos* (métricas `j-telemetry.jsonl` e aprovações), *Docs & Planos* (`read-memory-search`), *Config & Custos* (resumo honesto de custos e orçamento). O painel Desktop declara `capabilities = ["network", "server-rpc"]` (nunca `server-write`): `pantheon.bridge` faz RPC multi-workspace (`{ directory }`, unwrap do envelope `{ output }` do v2.6.7) e o endpoint loopback compartilhado `:4747` (`PANTHEON_COCKPIT=1`) fornece fallback somente leitura `GET /snapshot` e `GET /settings` com `?directory=`. Prefs da janela usam o `Store` do host.
  No Desktop, clique num subagente em **Execuções & Subagentes** para abri-lo, ou use `/pantheon-waiting` para ir ao que precisa de você.
  - `1 Visão Geral`: velocidade de tokens, medidor de contexto, saúde das superfícies (**Ferramentas & Saúde**), **Docs & Planos** recentes (`[feitos/total]`).
  - `2 Equipe`: linha do tempo Gantt concorrente e toggle Árvore + **Execution Waves** (`t`), `o` abre o subagente selecionado, `w` o que espera por você, custo por subagente, agrupamento **Objetivos & Frentes** do `Mural da Equipe` (referências `#seq` e badges de workers efêmeros) e fila ranqueada **Precisa da sua atenção** (`decision > failure > review > stuck > quota`; `Enter` para ir ao item, `c` para limpar alertas resolvidos).
  - `3 Segurança & Passos`: **Resumo das Etapas** (só etapas registradas), resumo limitado de `j-telemetry.jsonl` (J1/J3/J4), estados de **Etapas das Tarefas** (`spawn_ephemeral` e alertas do watchdog no `Mural da Equipe`), stream de eventos cross-process e atalho **`x` (`Exportar Relatório de Execução`)** para `.pantheon/reports/`. Abaixo da dobra, também carrega **Planos Deepwork** somente leitura (atalho `d`; `[feitas/total]`, selos de decisões pendentes e bloqueadas, planos corrompidos sinalizados como estado desconhecido), uma faixa **Cascata / Rastros** (spans persistidos com status `✓`/`✗`, ids curtos de trace/span, durações) e uma seção **Auditoria** (caixa de aprovações somente leitura — aprovar/rejeitar continua no fluxo do chat — mais recibos de política/Jev com hash `✓`/`✗` e vereditos de revisão só com resumo). A fila de atenção ranqueia `decision > failure > review > stuck > quota`; `decision` vem apenas de tags `question`/`deadlock` do board (e de esperas ao vivo de permissão/pergunta), nunca inferida de texto arbitrário.
- **`/pantheon-artifacts`** (ou `/artifacts`) — leitor **Docs & Planos** (`Plano`, `Relatório`, `Decisão (ADR)`) em tela cheia (`ui.router` `<scrollbox>`) e modal com busca ao vivo `/`, atualização `r`, progresso `[feitos/total]`, tabelas com bordas e diagramas Mermaid Unicode. Abaixo da lista, subseções somente leitura de **Memória** (estatísticas + hits FTS conduzidos pela busca, com vizinhos a 1 salto) e **Playbooks** (excertos provados/candidatos; conteúdo anti-padrão excluído) ficam no visualizador TUI. A aba **Docs & Planos** do Desktop lista artefatos Markdown confinados (`.pantheon/deepwork`, `.pantheon/reports`, `docs/adr`; `.md`/`.markdown`) renderizados com `ui.markdown`, mais busca ao vivo somente leitura `read-memory-search` via RPC `pantheon.bridge`.
- **`/pantheon-todo`** — abre o painel interativo de **Tarefas** da sessão (ou clique no bloco **Tarefas** da sidebar) com texto quebrado, filtro `f` e atualização ao vivo via `todowrite`.

---

## Receita 14: Configurações, Limpeza de Caches Legados e Diagnóstico (`/pantheon-settings`, `doctor`)

**Cenário:** Ajustar presets de autonomia/portões, remover caches antigos de npm ou validar a integração com o OpenCode.

- **`/pantheon-settings`** — abre o painel interativo de 10 abas na TUI e no Desktop (`Gates`, `Decision Router`, `Presets`, `Visual (TUI/UI)`, `Autonomy & Budgets`, `J1 Risk Gate`, `Updates & Legacy Cleanup`, `Changelog`, `Doctor`, `About`) — use **Updates & Legacy Cleanup** (com confirmação explícita em dois passos no Desktop) para verificar novas versões no npm e limpar caches obsoletos em `~/.cache/opencode/npm/pantheon-opencode*`, ou **Changelog** para ver os destaques da versão. **Decision Router** suporta `routes` no schema v3, IDs estruturais de modelos OpenCode Go/Zen/OpenRouter e `opencode-go-jev/gemini-decision-2`. **Autonomy & Budgets** persiste limites de orçamento em SQLite `~/.local/state/pantheon/decision-budget.sqlite` (nunca em `decision-router.json`) e lista agendamentos somente leitura (próximo run mostrado como gravado/derivado/runner, nunca inventado; corrompido nunca lê como vazio). **J1 Risk Gate** é apenas status: modo/limiar vêm de env (`PANTHEON_J1_RISK_SCORE`, `PANTHEON_J1_ENFORCE_THRESHOLD`, padrão `0.8`), lidos na inicialização.
- **Doctor e saúde:** `/pantheon-settings` → **Doctor** reporta drift e artefatos legados, e → **Sobre** reporta a versão em execução e as superfícies que o plugin registrou. Em um checkout do repositório do Pantheon, `npm run doctor` (equivalente a `node scripts/doctor.mjs`, com `--target <dir>` para apontar para outro lugar) roda a mesma classe de checagens pelo terminal.

---

## Receita 15: Cockpit HTTP Somente Leitura em Modo Headless (`PANTHEON_COCKPIT=1`)

**Cenário:** Acompanhar a execução em um VPS sem terminal, pelo navegador ou em loop com `curl`, sem conceder nenhum acesso de escrita.

**Comando:**
```bash
PANTHEON_COCKPIT=1 PANTHEON_COCKPIT_PORT=4747 opencode
curl -s http://127.0.0.1:4747/ | head -c 400
```

**Por que funciona:**
- Somente opt-in: `PANTHEON_COCKPIT=1` é o único interruptor de ativação — sem ele, ou com qualquer outro valor, a superfície fica desligada.
- Apenas loopback, apenas `GET`/`HEAD`, e nunca cabeçalhos CORS. Um `PANTHEON_COCKPIT_HOST` não-loopback (incluindo `0.0.0.0`) é erro fatal de inicialização, nunca um bind silencioso.
- Os payloads são redigidos por padrão: texto livre escrito por agentes é omitido e apenas seu tamanho é exposto. Use `?full=1` para o texto literal.
- Defina `PANTHEON_COCKPIT_TOKEN` para exigir o cabeçalho `x-pantheon-cockpit-token` em toda requisição; acesse a porta por um túnel SSH em vez de reabri-la.
- Para orquestração headless completa em VPS com Hermes Agent (`~/.hermes/config.yaml`, `SKILL.md`, `opencode serve` via `systemd` e `PANTHEON_NON_INTERACTIVE=1`), consulte [Hermes Agent Integration](../../guides/hermes-integration.md).

---

## Receita 16: Delegar a partir de um Agente Externo (`opencode run --agent`)

**Cenário:** Um agente autônomo fora do OpenCode entrega ao Pantheon uma correção delimitada e lê um resultado estruturado.

**Comando:**
```bash
PANTHEON_NON_INTERACTIVE=1 opencode run --standalone --format json --auto \
  --agent brontes "Corrija o laço de retry em src/queue.ts. Pronto quando 'node --test tests/queue.test.ts' passar."
```

**Por que funciona:**
- `--agent` seleciona o agente. Em execução headless, `@brontes` na mensagem não seleciona.
- As aprovações falham na hora em vez de esperar por uma pessoa.
- Cada linha JSON traz `sessionID`, então dá para continuar com `--session`.
- Código de saída 0 só indica que o turno terminou: confira o diff e rode o teste. Veja [Agentes Externos](external-agents.md).

---

## Referência Rápida: Todos os Comandos

| Superfície | Comandos |
|---|---|
| **Comandos de Servidor** | `/pantheon`, `/pantheon-deepwork`, `/pantheon-teamwork`, `/pantheon-audit`, `/pantheon-focus`, `/pantheon-forge`, `/pantheon-model`, `/pantheon-optimize`, `/pantheon-vision` |
| **Comandos TUI** | `/pantheon-cockpit`, `/pantheon-artifacts`, `/pantheon-todo`, `/pantheon-settings` |
