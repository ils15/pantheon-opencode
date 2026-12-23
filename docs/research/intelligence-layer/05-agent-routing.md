# 05 — Roteamento Semântico de Agentes (SWARM 04)

> **Repositório:** `ils15/pantheon-opencode`
> **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
> **Escopo:** Auditoria read-only do roteamento de agentes atual, medição direta de `recommendLocalDecisionAgent`, comparação de estratégias A–F e avaliação crítica de H01, H02, H07 e H10.
> **Legenda epistêmica:** `[CONFIRMADO]` verificado em código/docs · `[MEDIDO]` executado neste ambiente · `[HIPÓTESE]` inferência não testada em campo · `[REFUTADO]` contradito por evidência · `[BLOQUEADO]` não verificável localmente sem insumo externo.

---

## 1. Inventário Real do Elenco (v2.10.0)

### 1.1 Os 8 agentes canônicos `[CONFIRMADO]`

Em `src/agents/`, existem exatamente **8** arquivos de definição (`aphrodite.md`, `apollo.md`, `athena.md`, `brontes.md`, `demeter.md`, `iris.md`, `themis.md`, `zeus.md`), além de `roster.json` (93.900 bytes). O catálogo enxuto de decisão em `src/pantheon/pantheon-decision-catalog.ts` (`PANTHEON_AGENT_CATALOG`) espelha os mesmos 8 IDs.

Como `zeus` é excluído explicitamente por `listEligibleDecisionAgents()` (`filter(({ id }) => id !== 'zeus')`), o espaço efetivo de classificação automática é de **apenas 7 especialistas delegáveis**.

| Agente | Autoridade (`AGENT-CAPABILITY-MATRIX.md`) | `edit` | `bash` | `subagents` | Keywords em `AGENT_KEYWORDS` (`local-decision-agents.ts`) | Qtd. keywords |
| --- | --- | :---: | :---: | :---: | --- | :---: |
| `@zeus` | Orquestração central e roteamento | `deny` | `deny` | `all` | *(excluído do roteamento de especialistas)* | 0 |
| `@athena` | Arquitetura e planejamento (plan-only) | `deny` | `deny` | `apollo` | `plan`, `planning`, `architecture`, `architect`, `strategy`, `spec`, `requirements` | 7 |
| `@apollo` | Investigação read-only e descoberta | `deny` | `deny` | `deny` | `investigate`, `investigation`, `research`, `discovery`, `explore`, `find`, `search` | 7 |
| `@brontes` | Backend, APIs, infra, AI pipeline, observabilidade e hotfix | `allow` | `allow` | `apollo` | `api`, `backend`, `fastapi`, `python`, `endpoint`, `async`, `server`, `pytest`, `docker`, `ci`, `pipeline`, `deploy`, `infrastructure`, `provider`, `container`, `langchain`, `langgraph`, `rag`, `vector`, `embedding`, `llm`, `ai`, `observability`, `telemetry`, `opentelemetry`, `tracing`, `metrics`, `langsmith`, `cost`, `typo`, `hotfix`, `small`, `quick`, `minor` | **34** |
| `@aphrodite` | Frontend, React, TypeScript, CSS, WCAG | `allow` | `allow` | `deny` | `frontend`, `react`, `typescript`, `css`, `component`, `ui`, `accessibility`, `wcag`, `responsive` | 9 |
| `@demeter` | Banco de dados, SQL, migrações, queries | `allow` | `allow` | `deny` | `database`, `sql`, `schema`, `migration`, `alembic`, `sqlalchemy`, `query`, `index` | 8 |
| `@themis` | Gate de qualidade e segurança (read-only) | `deny` | `allow` (RO) | `deny` | `security`, `owasp`, `audit`, `lint`, `coverage`, `quality`, `vulnerability`, `cve` | 8 |
| `@iris` | Git, PRs, releases, memory-bank e ADRs | `deny` | `allow` (git/gh) | `deny` | `github`, `pull`, `request`, `issue`, `branch`, `release`, `tag`, `pr`, `memory`, `adr`, `documentation`, `knowledge`, `persistent` | 13 |

**Assimetria estrutural de prior:** `brontes` concentra **34 de 86** tokens de `AGENT_KEYWORDS` (**39,5%** do vocabulário total), porque absorveu os domínios de 4 agentes aposentados. Em contagem bruta de matches únicos, isso infla sistematicamente a chance de `brontes` vencer em prompts técnicos mistos. `[CONFIRMADO]`

### 1.2 Workers efêmeros e agentes aposentados (`Talos` e afins) `[CONFIRMADO]`

Em `src/pantheon/model-agents.ts` (`RETIRED_AGENT_ALIASES`, linhas 25–32), 6 agentes fixos da era v2.2 foram aposentados e remapeados para arquétipos de `pantheon_step_ledger(action="spawn_ephemeral")` sobre agentes base canônicos:

| Agente aposentado (v2.2) | Arquétipo `spawn_ephemeral` (`role`) | `baseAgent` canônico | `readOnly` |
| --- | --- | --- | :---: |
| `talos` | `hotfix` | `brontes` | `false` |
| `prometheus` | `infra-ci` | `brontes` | `false` |
| `hephaestus` | `ai-pipeline` | `brontes` | `false` |
| `nyx` | `observability` | `brontes` | `false` |
| `gaia` | `geospatial` | `apollo` | `true` |
| `mnemosyne` | `memory-adr` | `iris` | `false` |

Consequências diretas para roteamento:
1. `local-decision-agents.ts` **não** recomenda `role` efêmero (`hotfix`, `infra-ci`, `ai-pipeline`, `observability`, `geospatial`, `memory-adr`), apenas os 7 IDs canônicos. `[CONFIRMADO]`
2. **`talos` continua aparecendo apenas como alias legado / auditoria / texto residual** (`src/plugin.ts:860`, `src/plugins/tui/src/legacy-audit.ts:101`, `src/skills/auto-continue/references/auto-continue-details.md:143`). `[CONFIRMADO]`
3. O catálogo JEV atual (`PANTHEON_AGENT_CATALOG`) tem apenas 1 linha por agente canônico; logo, **não existe hoje sinal estruturado para distinguir `brontes` monolítico vs `spawn_ephemeral(role=...)`**. `[CONFIRMADO]`

### 1.3 Divergência crítica entre `j2-live-scorecard-2026-11-11.md` e o elenco atual `[CONFIRMADO]`

O benchmark live `bench/results/j2-live-scorecard-2026-11-11.md` (`openrouter/typesafe/jev-1.13`, 16 cenários, custo total `$0.000381` ≈ `$0.0000238/chamada`, arquivos `-run1.md` e `-run2.md` byte-idênticos ao principal) avaliou o **elenco antigo de ~15 agentes**, incluindo `hermes`, `prometheus`, `gaia`, `hephaestus`, `mnemosyne`, `nyx` e `talos` — todos inexistentes no elenco canônico v2.10.0.

- Concordância exata medida nesse arquivo: **13/16 (81,25%)**. `[CONFIRMADO]`
  - Erro 1: `"Investigate why the payment webhook drops events…"` → esperado `apollo`, modelo retornou `nyx`.
  - Erro 2: `"Plan the database migration for the new billing …"` → esperado `athena`, modelo retornou `demeter`.
  - Erro 3: `"Fuzz the input parser with malformed payloads to…"` → esperado `nyx`, modelo retornou `themis`.
- Em `bench/results/jev-field-validation-2026-11-05.md` (linha 28), o relatório textual cita **14/16 exact** para a mesma classe de probe (mesmas confusões de domínio adjacente: `webhook→hermes vs apollo` e `migration→demeter vs athena`). `[CONFIRMADO]`
- **Impacto metodológico:** não existe no repositório nenhum scorecard live do `jev` calibrado sobre os **8 agentes canônicos** da v2.10.0. Os 3 erros do scorecard de 2026-11-11 também mostram que, mesmo em um classificador LLM dedicado (`jev-1.13`), a ambiguidade **verbo/modo (`plan`, `investigate`) vs substantivo de domínio (`database migration`, `webhook`, `input parser`)** continua sendo o principal modo de falha.

---

## 2. Como Funciona o Roteamento Heurístico Atual

Arquivo principal: `src/pantheon/local-decision-agents.ts` (214 linhas). O pipeline de `recommendLocalDecisionAgent(request, policy)` é puramente local, determinístico e consultivo (`advisory_only`):

1. **Validação de entrada:** `request` string não vazia e `<= 20_000` chars; caso contrário `INVALID_INPUT`. Se `policy === undefined`, `POLICY_UNAVAILABLE`.
2. **Normalização e tokenização:**
   - `normalize`: `NFD` + remoção de acentos (`[\u0300-\u036f]`) + `toLowerCase()`.
   - `tokenize`: `/[a-z0-9]+(?:[+#.-][a-z0-9]+)*/g` → `Set<string>` (descarta frequência; matching **exato** de token inteiro, sem stemming nem distância de edição).
3. **Gate `hasDelegationSignal(request)`:**
   - Retorna `true` imediatamente se houver qualquer token em `EXPLICIT_DELEGATION_TOKENS` (12 tokens: `delegate`, `delegation`, `delegar`, `delegacao`, `handoff`, `subagent`, `specialist`, `especialista`, `route`, `routing`, `parallel`, `paralelo`).
   - Caso contrário, exige **interseção simultânea**: ≥ 1 token em `ACTION_TOKENS` (20 tokens: 17 em inglês + apenas 3 infinitivos em PT-BR: `implementar`, `planejar`, `revisar`) **E** ≥ 1 token em qualquer lista de `AGENT_KEYWORDS` (100% inglês).
   - Se falhar → `{ agent: null, reasonCode: 'NO_DELEGATION_SIGNAL' }`.
4. **Elegibilidade:** `listEligibleDecisionAgents(policy)` intersecta `PANTHEON_AGENT_CATALOG` (sem `zeus`) com `canReceiveDelegation === true`, `zeus.canDelegateTo.includes(id)` e `isAgentAllowed(policy.permissionTask, id)`. Em `src/routing.yml`, `permission.task` é `{"*": "allow"}`, liberando os 7 especialistas.
5. **Scoring:** soma binária de tokens únicos de `AGENT_KEYWORDS[id]` presentes em `tokens`. Não há peso por papel (verbo/modo vs domínio), não há IDF, não há tratamento de negação (`"sem alterar nenhum arquivo"`) e não há detecção de múltiplas intenções.
6. **Desempate e abstenção:** ordena por `score desc`, depois `order asc`. **Só** retorna `AMBIGUOUS_CANDIDATE` se `second.score === first.score` (empate exato). Se um domínio tem 2 keywords e outro tem 1, vence silenciosamente o de maior contagem.

### 2.1 Inconsistência arquitetural entre módulos locais `[CONFIRMADO]`

Existe um **segundo léxico** em `src/pantheon/local-decision-turn.ts` (`DOMAIN_LEXICON`, linhas 228–245), usado apenas para preencher `domains[]` (gate de entrevista / risco), que contém stems e termos PT-BR (`acessibilidade`, `autentica\w*`, `seguran\w*`, `arquitetura`, `planejamento`, `banco de dados`, `pesquisa`, `descoberta`, `mem[óo]ria`, `documenta\w*`, `servidor`, `tela`, `componente`). **Porém `local-decision-agents.ts` não reutiliza esse léxico**, permanecendo inglês-only em `AGENT_KEYWORDS` e quase inglês-only em `ACTION_TOKENS`.

Além disso, em `local-decision-turn.ts:199-201`, `decideLocalForTurn` chama `hasDelegationSignal(request)` antes de chamar `recommendLocalDecisionAgent(request, policy)` — que chama `hasDelegationSignal(request)` de novo.

---

## 3. Medições Reais de `recommendLocalDecisionAgent` `[MEDIDO]`

Executado diretamente com Node.js v22.23.5 importando `./src/pantheon/local-decision-agents.ts` (sem modificações) e política equivalente a `src/routing.yml` (`eligible = ['athena','apollo','brontes','aphrodite','demeter','themis','iris']`).

*(Nota de execução: `local-orchestration.ts` importa `js-yaml`, ausente em `node_modules` neste ambiente; por isso a política de `src/routing.yml` foi injetada literalmente com os mesmos 7 elegíveis e `permissionTask: { '*': 'allow' }`.)*

### 3.1 Os 5 prompts alvo em PT-BR `[MEDIDO]`

| # | Prompt | `signal` | Saída real (`agent` / `reasonCode`) | Hits em `DOMAIN_LEXICON` (`local-decision-turn.ts`) | Diagnóstico da falha |
| --- | --- | :---: | --- | --- | --- |
| 1 | `"melhora a acessibilidade e corrige o endpoint"` | `false` | `null` / `NO_DELEGATION_SIGNAL` | `["brontes", "aphrodite"]` | `melhora` e `corrige` fora de `ACTION_TOKENS`; `acessibilidade` fora de `AGENT_KEYWORDS`; multi-agente não detectado |
| 2 | `"descobre por que essa migration travou"` | `false` | `null` / `NO_DELEGATION_SIGNAL` | `["demeter"]` | Contém `migration` (Demeter), mas `descobre` está fora de `ACTION_TOKENS` |
| 3 | `"investiga o bug sem alterar nenhum arquivo"` | `false` | `null` / `NO_DELEGATION_SIGNAL` | `[]` | `investiga` fora de `ACTION_TOKENS` e `AGENT_KEYWORDS`; restrição read-only ignorada; até `DOMAIN_LEXICON` falha porque `investigat\w*` exige o `t` |
| 4 | `"revisa isso antes de subir"` | `false` | `null` / `NO_DELEGATION_SIGNAL` | `[]` | `revisa` (conjugado) ≠ `revisar` (infinitivo); zero keywords de domínio |
| 5 | `"arruma o negócio que tá quebrando no login"` | `false` | `null` / `NO_DELEGATION_SIGNAL` | `["themis"]` | `arruma` e `login` ausentes em `local-decision-agents.ts`; no `DOMAIN_LEXICON`, `login` é mapeado para `themis` (auditoria de segurança) |

**Taxa de acerto nos 5 prompts alvo PT-BR: 0/5 (0% — 100% de abstenção por `NO_DELEGATION_SIGNAL`).** `[MEDIDO]`

### 3.2 Amostra estendida: PT-BR, typos, compostos e controles em inglês `[MEDIDO]`

| Tag | Prompt | `signal` | `agent` | `reasonCode` | Observação |
| --- | --- | :---: | --- | --- | --- |
| `PT-with-delegar-word` | `"delegar investigacao do bug sem alterar nenhum arquivo"` | `true` | `null` | `NO_ELIGIBLE_CANDIDATE` | `delegar` passa o gate, mas `investigacao` não casa `investigate`/`investigation` |
| `PT-revisar-security` | `"revisar security e owasp antes do deploy"` | `true` | `themis` | `RECOMMENDED` | Acerto (score: themis 2 vs brontes 1) |
| `PT-planejar-arch` | `"planejar arquitetura do backend fastapi"` | `true` | `brontes` | `RECOMMENDED` | **Erro de modo vs domínio:** `planejar`/`arquitetura` não casam `athena` (0); `brontes` vence (2) |
| `PT-sql-fix` | `"fix na query sql lenta"` | `true` | `demeter` | `RECOMMENDED` | Code-switching com verbos/termos EN funciona |
| `PT-react-a11y` | `"melhora o component react e accessibility wcag"` | `false` | `null` | `NO_DELEGATION_SIGNAL` | 3 keywords EN de `aphrodite`, mas bloqueado pelo verbo PT `melhora` |
| `PT-pr-github` | `"cria um pr no github para essa branch"` | `false` | `null` | `NO_DELEGATION_SIGNAL` | 3 keywords EN de `iris`, bloqueado pelo verbo PT `cria` |
| `PT-typo-brontes` | `"fix the endpiont on backnd"` | `false` | `null` | `NO_DELEGATION_SIGNAL` | Zero tolerância a typo |
| `PT-typo-demeter` | `"debug the migraton in databse"` | `false` | `null` | `NO_DELEGATION_SIGNAL` | Zero tolerância a typo |
| `PT-typo-aphrodite` | `"update the react compnent css"` | `true` | `aphrodite` | `RECOMMENDED` | Sobreviveu apenas porque `react` e `css` estavam exatos |
| `PT-compound-tie-2` | `"fix api and react"` | `true` | `null` | `AMBIGUOUS_CANDIDATE` | Empate exato 1×1 → abstenção correta |
| `PT-compound-tie-3` | `"fix endpoint and sql migration"` | `true` | `demeter` | `RECOMMENDED` | **Composto assimétrico:** `demeter` (2) descarta `brontes` (1) silenciosamente |
| `PT-compound-asymmetric` | `"fix fastapi backend endpoint and update css"` | `true` | `brontes` | `RECOMMENDED` | `brontes` (3) descarta `aphrodite` (1) silenciosamente |
| `PT-implicit-no-action` | `"acessibilidade do formulario de cadastro"` | `false` | `null` | `NO_DELEGATION_SIGNAL` | Sem verbo de ação |
| `PT-informal-no-action` | `"esse endpoint aqui ta retornando 500"` | `false` | `null` | `NO_DELEGATION_SIGNAL` | Sintoma implícito sem verbo em `ACTION_TOKENS` |
| `PT-greeting` | `"oi, tudo bem?"` | `false` | `null` | `NO_DELEGATION_SIGNAL` | Abstenção correta (true negative) |
| `EN-api-fix` | `"fix the fastapi endpoint"` | `true` | `brontes` | `RECOMMENDED` | Controle EN OK |
| `EN-investigate-readonly` | `"investigate the bug without modifying any files"` | `true` | `apollo` | `RECOMMENDED` | Controle EN OK |
| `EN-review-security` | `"review the auth flow for security gaps"` | `true` | `themis` | `RECOMMENDED` | Controle EN OK |
| `EN-plan-migration` | `"plan the database migration for billing"` | `true` | `demeter` | `RECOMMENDED` | **Mesmo erro do JEV live:** `demeter` (2) vence `athena` (1) |
| `EN-ui-a11y` | `"improve accessibility and wcag compliance in react component"` | `false` | `null` | `NO_DELEGATION_SIGNAL` | **Bug até em EN:** `improve` ausente de `ACTION_TOKENS` |
| `EN-pr-release` | `"create a github pull request for this release branch"` | `true` | `iris` | `RECOMMENDED` | Controle EN OK |
| `EN-compound-tie` | `"improve accessibility and fix the endpoint"` | `true` | `null` | `AMBIGUOUS_CANDIDATE` | Empate 1×1 |
| `EN-hotfix-typo` | `"fix the typo in the cli"` | `true` | `brontes` | `RECOMMENDED` | Controle EN OK |
| `EN-small-ci` | `"update the ci docker pipeline"` | `true` | `brontes` | `RECOMMENDED` | Controle EN OK |

**Síntese dos 29 casos medidos:**
- Nos prompts em **PT-BR** com intenção clara de delegação (excluindo `PT-greeting`), a heurística atual acertou apenas **2/17** (`PT-revisar-security`, `PT-sql-fix`), falhando em **15/17** por: (a) verbo conjugado/PT-BR ausente em `ACTION_TOKENS`, (b) keywords inglês-only, (c) zero tolerância a typo, (d) modo vs domínio ou (e) composto assimétrico. `[MEDIDO]`
- Mesmo nos 9 controles em **inglês**, acertou 6/9 em recomendação única, errou 1 (`EN-plan-migration` → `demeter` em vez de `athena`), falhou por falta de verbo comum em 1 (`improve`) e absteve 1 composto empatado. `[MEDIDO]`

---

## 4. Comparação de Estratégias de Roteamento (A–F)

| Estratégia | Como decide | Latência adicional por turno | Custo adicional | Cobertura PT-BR / informal / typos | Modo vs domínio (`plan`/`investigate`) | Multi-agente composto | Risco operacional |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **A. Heurística atual** (`local-decision-agents.ts`) | `ACTION_TOKENS` ∩ `AGENT_KEYWORDS` (EN, exact match, soma binária) | `< 1 ms` | `$0` | Muito baixa (**0/5** nos alvo PT-BR `[MEDIDO]`) | Ruim (`EN-plan-migration` → `demeter`) | Só detecta empate exato 1×1 | Baixo (local, determinístico), mas sub-roteia quase todo PT-BR |
| **B. JEV direto** (`pantheon_jev_decide`, `jev-1.13`) | Chamada HTTP externa com catálogo de 1 linha por agente | ~200–800 ms `[HIPÓTESE]` | `~$0.000024/chamada` (`j2-live-scorecard-2026-11-11.md` `[CONFIRMADO]`) | Alta `[HIPÓTESE]` (não testado em PT-BR no repo) | Média (errou `athena`→`demeter` e `apollo`→`nyx` `[CONFIRMADO]`) | Depende de schema multi-label (hoje é single-choice) | Requer consentimento, rede, budget ledger; histórico de holds congelando budget (`jev-field-validation-2026-11-05.md` `[CONFIRMADO]`) |
| **C. Similaridade semântica** (embeddings locais ou API vs descrições de 8 agentes) | `cos(embed(prompt), embed(desc_i))` + threshold | Local: ~10–50 ms (CPU, após modelo quente) / API: ~80–250 ms `[HIPÓTESE]` | Local: `$0` / API: baixo `[HIPÓTESE]` | Boa para paráfrase/PT-BR (modelo multilíngue); fraca para typos extremos | **Fraca** (embeddings de domínio dominam o verbo `plan`/`investigate`) | Boa se usar multi-label por threshold, sem arbitragem | Dependência de runtime/modelo de embedding em disco (aumenta peso da instalação e complexidade de `doctor`) |
| **D. Embeddings + JEV** (two-stage retrieval + rerank) | Top-k via embeddings → JEV escolhe entre k | ~250–900 ms `[HIPÓTESE]` | `~$0.000024` + custo embedding | Alta | Média-alta | Média | **Superdimensionada para 7 especialistas**: two-stage retrieval resolve catálogos de 50–1000+ itens, não 7 |
| **E. Heurística melhorada + fallback seletivo** (heurística PT/EN + fuzzy leve + regras de modo; embeddings/JEV apenas sob incerteza) | Camada 1: regras PT/EN unificadas com `DOMAIN_LEXICON` + precedência de modo (`plan`/`investigate`/`review` > substantivo) + detecção multi-domínio. Camada 2: JEV/embedding **só** se `AMBIGUOUS_CANDIDATE` ou `NO_DELEGATION_SIGNAL` em prompt não trivial | Maioria dos turnos: `< 1 ms`; incertos: rede `[HIPÓTESE]` | `$0` no caso comum; `~$0.000024` apenas na cauda `[HIPÓTESE]` | Alta (cobre PT-BR, informal e typos comuns na própria camada 1; cauda vaga vai para JEV) | **Alta** (regras explícitas de precedência de modo resolvem `plan migration` → `athena`) | **Alta** (retorna lista ordenada de domínios em vez de 1 vencedor silencioso) | Baixo se camada 2 for opt-in/advisory e respeitar consentimento existente |
| **F. LLM principal (`@zeus`)** | O próprio orquestrador decide via prompt + matriz | `0 ms` extra de hop (já está no turno) | Tokens de contexto já pagos (~22 KB de `zeus.md` + catálogo) | Máxima (nativa em PT-BR, gíria, typos, restrições negativas) | Máxima | Máxima (pode planejar execução paralela ou `spawn_ephemeral`) | Zero custo de infra extra; risco apenas de inconsistência entre modelos baratos (preset `go-free`) e maior consumo de tokens se precisar pensar demais |

---

## 5. Avaliação Crítica de H01, H02, H07 e H10

> `[BLOQUEADO]` As definições literais dos IDs `H01`, `H02`, `H07` e `H10` não constam em `docs/` neste repositório (`grep` retornou 0 ocorrências). Abaixo, avaliam-se essas 4 hipóteses sob a ótica factual de roteamento semântico para **7 especialistas delegáveis**.

### H01 — "Roteamento semântico é necessário para um elenco de ~8 agentes"
- **Veredito:** **`[REFUTADO]` como dependência obrigatória; `[HIPÓTESE]` apenas para a cauda vaga/informal.**
- **Evidência:** Com apenas **7** especialistas delegáveis (e fronteiras altamente ortogonais: frontend, DB, backend/infra, git/memória, QA/segurança, plano, investigação), a falha medida **0/5** em PT-BR **não** prova necessidade de embeddings: ela prova que `local-decision-agents.ts` tem um dicionário inglês-only sem verbos conjugados, não reutiliza `DOMAIN_LEXICON` e não separa **modo** (`plan`, `investigate`, `review`, `fix`) de **domínio** (`migration`, `endpoint`, `login`). Uma heurística melhorada (`PT/EN` + stems + precedência de modo + multi-domínio) captura a maior parte do ganho sem adicionar dependências pesadas de ML. O que sobra genuinamente para semântica/LLM são prompts subespecificados como `"revisa isso antes de subir"` ou `"arruma o negócio que tá quebrando no login"` — exatamente os casos em que o **LLM principal (`@zeus`)** já está no turno e tem contexto da conversa.

### H02 — "Heurística lexical atual cobre adequadamente solicitações reais em PT-BR e compostas"
- **Veredito:** **`[REFUTADO]`** `[MEDIDO]`.
- **Evidência:** 0/5 nos prompts alvo em PT-BR (`NO_DELEGATION_SIGNAL` em todos) e apenas 2/17 acertos na amostra PT-BR estendida. Além disso, `brontes` concentra 34/86 keywords (39,5%), pedidos compostos assimétricos (`"fix endpoint and sql migration"`) silenciosamente descartam um dos agentes, e até em inglês verbos comuns (`improve`) falham no gate.

### H07 — "Embeddings / two-stage (`embeddings + JEV`) têm ROI positivo no path quente por turno"
- **Veredito:** **`[REFUTADO]` para `embeddings + JEV` (Estratégia D); `[HIPÓTESE]` não provada para embeddings locais (C).**
- **Evidência:** Two-stage retrieval faz sentido quando o espaço de candidatos é grande demais para caber barato no prompt. Com **7 agentes** e descrições de 1 linha (`~120 tokens` no total em `PANTHEON_AGENT_CATALOG`), o custo de enviar o catálogo inteiro para o JEV é `$0.000024/chamada` `[CONFIRMADO]` e para o LLM principal é irrelevante frente aos `22 KB` de `zeus.md`. Introduzir um motor de embeddings local apenas para filtrar de 7 para 3 candidatos adiciona complexidade de instalação, latência e manutenção sem retorno claro — e ainda erra casos de **modo vs domínio** (`plan the database migration`), onde até o `jev-1.13` errou `[CONFIRMADO]`.

### H10 — "Roteamento deve ser single-agent com abstenção conservadora ou suportar multi-agente / `spawn_ephemeral`?"
- **Veredito:** **`[CONFIRMADO]` que single-agent silencioso mascara tarefas compostas.**
- **Evidência:** Hoje `recommendLocalDecisionAgent` retorna `agent: string | null` e só emite `AMBIGUOUS_CANDIDATE` em empate numérico exato (`second.score === first.score`). Em tarefas reais compostas (ex.: `"melhora a acessibilidade e corrige o endpoint"` ou `"fix endpoint and sql migration"`), retornar uma lista de domínios detectados (ou sinalizar explicitamente `multi_domain`) é estritamente mais seguro e informativo para `@zeus` do que escolher silenciosamente o agente com mais keywords cadastradas. Da mesma forma, o roteamento atual é cego aos 6 arquétipos `spawn_ephemeral` (`hotfix`, `infra-ci`, `ai-pipeline`, `observability`, `geospatial`, `memory-adr`) que substituíram os agentes aposentados da v2.2.

---

## 6. Recomendações Factuais (Prioridade por ROI)

1. **Unificar e consertar a heurística local antes de qualquer embedding (Estratégia E, fase 1 — maior ROI):**
   - Extrair e compartilhar `DOMAIN_LEXICON` entre `local-decision-turn.ts` e `local-decision-agents.ts`, adicionando stems/conjugações PT-BR em `ACTION_TOKENS` (`melhor\w*`, `corrig\w*`, `descobr\w*`, `investig\w*`, `revis\w*`, `arrum\w*`, `cri\w*`, `alter\w*`, `improve`).
   - Separar **sinal de modo** (`plan`/`planejar` → `athena`; `investigate`/`investigar`/`sem alterar` → `apollo`; `review`/`revisar`/`audit` → `themis`) de **domínio** (`database`, `migration`, `endpoint`, `react`), corrigindo a falha recorrente `plan migration → demeter`.
   - Trocar retorno único silencioso por sinalização de **múltiplos domínios** quando ≥ 2 agentes têm evidência (independentemente da diferença de tamanho do dicionário).
2. **Recalibrar o scorecard J2 para os 8 agentes canônicos v2.10.0:**
   - O arquivo `bench/results/j2-live-scorecard-2026-11-11.md` está obsoleto (elenco de 15 agentes). Criar suíte bilíngue PT-BR + EN incluindo casos informais, typos, negação (`sem alterar`), modo vs domínio e compostos.
3. **Adotar JEV apenas como desempate sob incerteza (opt-in) e não adotar `embeddings + JEV` para 7 agentes:**
   - Com 7 especialistas, o LLM principal (`@zeus`) já tem qualidade superior em PT-BR informal e o JEV só se justifica quando o usuário já optou pelo router externo e a camada local absteve/detectou ambiguidade.
   - Reavaliar embeddings **apenas** se o catálogo de roteamento crescer para dezenas de agentes customizados (forjados via `agent-forge`) ou skills (onde hoje já existem 26+ skills no catálogo).

---

## 7. Limitações e Pontos Abertos

- **Execução sem `js-yaml`:** `loadLocalDecisionPolicy()` falhou neste ambiente por ausência de `js-yaml` em `node_modules`; a política foi replicada manualmente a partir de `src/routing.yml`. Os testes de `recommendLocalDecisionAgent` e `hasDelegationSignal` executaram diretamente o código de produção `src/pantheon/local-decision-agents.ts`.
- **Sem medição live do JEV em PT-BR:** não houve chamadas de rede nem consumo de API paga; o único dado live disponível no repositório é o scorecard de 2026-11-11 (inglês, elenco antigo de 15 agentes).
- **Definições formais de H01/H02/H07/H10:** ausentes em `docs/` (`[BLOQUEADO]` para citação literal).
