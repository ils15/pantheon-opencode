# SWARM 08 — Novas Oportunidades de Decisão na Camada de Inteligência

> **Repositório:** `ils15/pantheon-opencode`
> **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
> **Escopo:** Revisão do registro P1–P11, auditoria dos hooks existentes em `src/pantheon/`, avaliação das 22 oportunidades de microdecisão candidatas (Determinístico vs Embeddings vs JEV vs LLM principal) e avaliação das hipóteses H06 e H07.
> **Nota de integridade:** Nenhum código de produção foi alterado. Todas as classificações usam exclusivamente evidências lidas no commit acima.
> **Legenda de tags:** `[CONFIRMADO]` (verificado em código/contrato do repo) · `[MEDIDO]` (resultado de probe runtime registrado no repo) · `[HIPÓTESE]` (inferência técnica ainda não medida) · `[REFUTADO]` (contradito por medição ou código) · `[BLOQUEADO]` (impedido por ausência de superfície, dado ou enunciado).

---

## 1. Regra Inviolável de Segurança e Autoridade

`[CONFIRMADO]` **Nenhuma decisão probabilística (Embeddings, JEV ou LLM principal) pode receber autoridade de segurança, permissão ou aprovação.**

Evidências estruturais já impostas no repositório:

- **Barreira rígida única:** `tool.execute.before` permanece a única barreira capaz de negar execução lançando exceção (`src/pantheon/delegation-enforce.ts`, `src/pantheon/decision-points.ts` P8). Em `permission.evaluate`, um `throw` não nega a chamada e efeitos não reconhecidos resolvem como `ask` e executam após resolução (`[MEDIDO]` PROBE-F §3.6/§3.7, citado em `decision-points.ts`).
- **Policy-as-code estrita:** `src/pantheon/policy-gates.ts` aplica `deny > ask > allow`, lê políticas apenas fora do workspace (`$XDG_CONFIG_HOME/opencode/pantheon/policy.json`) e **falha fechado** (`deny`) em política malformada. Receipts JEV são apenas recibos consultivos hash-pinned na coleção de decisões PR13 — **nunca** substituem aprovação humana (distinct-principal checkpoint).
- **Heurística sem escalar de confiança:** `src/pantheon/decision-heuristic.ts` recusa emitir campo escalar de certeza para impedir que adaptadores posteriores tratem um palpite como autorização; `TIE` e `INSUFFICIENT_EVIDENCE` são recusas de primeira classe.
- **Trilhos locais fail-safe em JEV:** `src/pantheon/jev-escalation.ts` mantém `J3_RISK_WORDS`, override explícito do usuário e limite de contexto como trilhos locais determinísticos antes de considerar downgrade; `src/pantheon/jev-risk-gate.ts` é estritamente shadow-only e sem conteúdo do usuário.

---

## 2. Baseline Existente: Pontos P1–P11 e Premissas

### 2.1 Registro P1–P11 (`src/pantheon/decision-points.ts` + `decision-registry.ts`)

`[CONFIRMADO]` O registro é congelado (`Object.freeze`) e auditado por `auditDecisionRegistry()`. Na v2.10.0, **7 pontos estão com `wired: true`** (P1, P2, P3, P7, P8, P9, P11) e **4 pontos estão com `wired: false`** (P4, P5, P6, P10 — adaptadores não usados removidos na v2.10). Nenhum ponto tem *efeito* produtivo medido no turno seguinte; `status: 'measured'` significa superfície/forma/canal medido, não eficácia de decisão.

| ID | Superfície | `hostSurface` (`toolOrHook`) | Primitivas | `mode` | `status` | `wired` | Evidências / Premissas | Estado real / Bloqueio |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **P1** | `agent` | `session.hook.prompt` (`hook`) | `choice` | `shadow` | `premise` | `true` | `F-08` · `PM-06`, `PM-07` | `[BLOQUEADO]` `prompt.agents` populado nunca foi observado (PM-07). |
| **P2** | `skill` | `session.hook.prompt` (`hook`) | `choice`, `rank` | `shadow` | `advisory` | `true` | `F-06`, `F-08`–`F-10` · `PRE-02`, `PM-06`, `PM-07`, `PM-13` | `[REFUTADO]` P2b cancelado por medição (PROBE-E §5.1/§9): skills de projeto são inalcançáveis via `skill.transform`; no-op no caminho default. |
| **P3** | `complexity` | `tool.invoke` (`tool`) | `score`, `noul` | `shadow` | `premise` | `true` | — · `PM-06`, `PM-09` | `[BLOQUEADO]` PM-09 aberto: nenhuma chamada real à tool foi medida. |
| **P4** | `memory` | `session.hook.context` (`hook`) | `rank` | `shadow` | `measured` | `false` | `F-02`, `F-03` · `PM-05` | `[CONFIRMADO]` Sem adaptador na v2.10: `context` carrega texto em `system`, não lista de candidatos `{ id, score, justification }`. |
| **P5** | `verification` | `session.hook.execute.after` (`hook`) | `verify` | `shadow` | `premise` | `false` | — · `PM-09` | `[BLOQUEADO]` Sem superfície com par `{ requirements, responses }`; hooks de tool sem medição completa (C8/PM-09). |
| **P6** | `council` | `session.hook.prompt` (`hook`) | `rank`, `score` | `shadow` | `measured` | `false` | `F-08` · `PM-07` | `[CONFIRMADO]` Sem adaptador na v2.10: `prompt` não carrega candidatos de conselho. |
| **P7** | `loop` | `event.channel` (`hook`) | `noul`, `score` | `migration` | `measured` | `true` | `F-11`–`F-13`, `I-01` · (PM-12 fechado) | `[MEDIDO]` `session.execution.succeeded` entrega `data.sessionID` (13/13 filhos, 44/44 1:1 com `started`). Flag `PANTHEON_P7_LOOP` OFF; `reset()` sem sinal de input do usuário (`PM-17` aberto); cap de 12 execuções é *advisory*. |
| **P8** | `guardrail` | `permission.evaluate` (`hook`) | `noul` | `off` | `advisory` | `true` | — · `PM-09`, `PM-16` | `[MEDIDO]` PROBE-F (24 eventos): regras declaradas não casam nenhum payload real (`action` sempre válido, `sessionID` sempre presente). `permission.evaluate.egress` inalcançável. Não ativável como está. |
| **P9** | `compaction` | `session.hook.compaction` (`hook`) | `noul`, `score` | `shadow` | `measured` | `true` | `F-01`–`F-04` · `PM-04`, `PM-05` | `[MEDIDO]` `sessionID` top-level e `system` array medidos em sessão raiz e filha (3/3). `reason:"overflow"` não induzível em 6 formatos de erro (`PM-04` aberto). Sem lista de candidatos de memória. |
| **P10** | `claims` | `session.hook.prompt` (`hook`) | `verify` | `shadow` | `premise` | `false` | — · — | `[BLOQUEADO]` `counsellors[].claims[]` não projetado nem medido. |
| **P11** | `catalog` | `tool.transform` (`tool`) | `choice` | `shadow` | `measured` | `true` | `F-05`, `F-07` · `PM-06`, `PM-08` | `[MEDIDO]` Opera sobre o draft de `ctx.tool.transform` (`ctx.catalog` inexiste no host). Shadow sem responder (`catalog.no.answer`). |

### 2.2 Premissas Críticas Abertas (`src/pantheon/decision-premises.ts`)

- `[CONFIRMADO]` **Abertas que impactam novas oportunidades:** `PM-04` (`reason:"overflow"` não induzido), `PM-05` (exclusividade do canal `system` vs `messages`), `PM-07` (`prompt.agents`/`prompt.skills` populados), `PM-08` (`ctx.model`/`ctx.provider` nunca exercitados como catálogo), `PM-11` (multiplicidade 1–8 no setup), `PM-17` (cap de 12 execuções de P7 sem superfície de reset), `PM-18` (BM25 vs embeddings **não executado** — ambiente offline, sem modelo de embedding; nenhum ganho de retrieval pode ser afirmado).
- `[MEDIDO]` **Fechadas por medição:** `PRE-01`/`PM-12` (PROBE-D cobriu sessões filhas/background), `PM-06` (catálogos de skill e tool medidos via `ctx.skill` e draft de `tool.transform`; `ctx.agent.transform` nunca exercitado).

### 2.3 Hooks e Motores Determinísticos / JEV Existentes em `src/pantheon/`

`[CONFIRMADO]` O repositório já implementa uma base extensa de automação **puramente determinística** antes mesmo de considerar qualquer IA:

| Módulo | Natureza | Papel atual |
| --- | --- | --- |
| `src/pantheon/command-autorouting.ts` | Determinístico (`abstain`-by-default) | Sugere slash command ou `councilTierHint` sem auto-dispatch (`autoDispatch: false`). |
| `src/pantheon/local-decision-router.ts` | Determinístico (opt-in `PANTHEON_LOCAL_DECISION_ROUTER`) | Roteia para especialista canônico (nunca `zeus`) e classifica complexidade como `max(boundedness, reversibility, dependencies, uncertainty, verification)`. |
| `src/pantheon/decision-heuristic.ts` | Determinístico | Escolha por contagem de evidência única; recusa empate/insuficiência sem score escalar. |
| `src/pantheon/edit-guardrails.ts` | Determinístico (`tool.execute.before` / `.after`) | Bloqueia suppressions (`eslint-disable`, `@ts-expect-error`, etc.) e edição de configs de lint/tsconfig; roda lint pós-edição limitado ao diff vs `HEAD`. |
| `src/pantheon/delegation-enforce.ts` | Determinístico (`tool.execute.before`) | Hard-deny de ferramentas mutantes e aninhamento para sessões read-only (`apollo`, `gaia`), usando `SessionHierarchyRegistry` e `permission-globs.ts`. |
| `src/pantheon/compaction-context.ts` | Determinístico (`experimental.session.compacting`) | Injeta `<mission_context>`, `<todo_context>` e `<playbook_context>` com diretiva de preservação verbatim. |
| `src/pantheon/context-pruner.ts` | Determinístico (DCP v1) | Deduplica tool-results idênticos, purga args de chamadas falhas após N turnos, preserva últimos K turnos, piso de 200 tokens estimados; default OFF no hook `context` para não invalidar KV cache. |
| `src/pantheon/prompt-cache-order.ts` | Determinístico | Ordenação hierárquica de 5 tiers para maximizar hit rate de prefix cache (limiar default 1024 tokens). |
| `src/pantheon/goal-loop-runner.ts` | Determinístico (`session.execution.succeeded`) | Circuit breakers de estagnação (2 diffs vazios consecutivos ou mesmo erro 2x), cooldown, orçamento via `PolicyGate`, checkpoint PR13 para ações destrutivas. |
| `src/pantheon/review-lenses.ts` | Determinístico (4 lentes) | Lentes `security`, `contract`, `regression`, `design` com quórum determinístico, sem LLM e sem I/O. |
| `src/pantheon/themis-reflex.ts` | Determinístico (até 2 retries) | Loop de auto-correção inline para implementadores com escalação a Zeus após limite. |
| `src/pantheon/swarm-watchdog.ts` | Determinístico | Detecta stalls (90s), jobs terminais não reconciliados (45s), quota/rate-limit via regex e ciclos no wait-graph (deadlock). |
| `src/pantheon/step-dependencies.ts` | Determinístico | Validação de DAG (`dependsOn`), cálculo de ondas paralelas (`computeWaves`), detecção de ciclos e `cascadeBlock`. |
| `src/pantheon/skill-search-tool.ts` | Determinístico (3 tiers) | Busca em catálogo instalado, canônico Anthropic e ecossistema (`skills.sh`/GitHub). |
| `src/pantheon/memory-federation.ts` | Determinístico (SQLite FTS5/LIKE) | Consulta read-only federada entre repos com proveniência explícita. |
| `src/pantheon/model-overrides.ts` | Determinístico | Aplica overrides validados por tabela de capacidade; respeita pins do usuário. |
| `src/pantheon/jev-escalation.ts` | Híbrido (trilhos locais + JEV shadow) | Avalia downgrade `main`→`cheap` em dispatch de subagent (`PANTHEON_J3_ESCALATION`). |
| `src/pantheon/jev-quality-score.ts` | JEV advisory (`pantheon_jev_decide` `review`) | Pontua resultado delegado (2..10) + predicado de revisão humana; nunca bloqueia. |
| `src/pantheon/jev-rank-verify.ts` | JEV advisory (`rank`/`verify`) | Ranqueia 2–8 candidatos (`{ winner, winnerFit }`) ou verifica predicados por claim (fail-closed BLOCK). |
| `src/pantheon/jev-risk-gate.ts` | JEV shadow (`PANTHEON_J1_RISK_SCORE`) | Telemetria de risco em tool calls mutantes sem conteúdo do usuário; nunca nega/atrasa. |

---

## 3. Análise das 22 Oportunidades de Microdecisão

### 3.1 Legenda de Dimensões de Ranking

- **Motor recomendado:**
  - **DET** = Determinístico (regras, regex, AST, DAG, SQLite FTS5/BM25, hash, contadores).
  - **EMB** = Embeddings locais/híbridos (BM25 + vetor) — sujeito a `PM-18` (sem benchmark offline ainda).
  - **JEV** = Modelo pequeno/rápido de decisão tipada (`choice`/`score`/`noul`/`rank`/`verify`), sempre **advisory/shadow**.
  - **LLM** = LLM principal da sessão (já pago no turno).
- **Escala de avaliação:** `Alto` / `Médio` / `Baixo` (ou `Crítico` para risco).
  - **Nota de polaridade:** Impacto Alto = bom; Viabilidade Alta = bom; Custo Baixo = bom; Risco Baixo = bom.

### 3.2 Tabela Comparativa Consolidada (22 Oportunidades)

| # | Oportunidade | Precisa de IA? | Motor Ideal | Cobertura Atual no Repo | Impacto | Viabilidade | Custo | Risco | Segurança / Autoridade |
| ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `intent detection` | Parcial (ambiguidade) | **DET → JEV** (fallback) | `command-autorouting.ts` (DET) `[CONFIRMADO]` | Alto | Alta | Baixo | Baixo | Advisory; `autoDispatch: false` |
| 2 | `task complexity` | Parcial | **DET → JEV** (shadow) | `local-decision-router.ts` (DET), P3 (`wired`, `premise`), `jev-escalation.ts` `[CONFIRMADO]` | Alto | Alta | Baixo | Baixo | Nunca altera `gateStatus` |
| 3 | `planning need` | Não (maioria) / Parcial | **DET** (+ JEV opcional) | Implícito em `task complexity` e `command-autorouting.ts` `[HIPÓTESE]` | Médio | Alta | Baixo | Baixo | Advisory |
| 4 | `executor agent` | Não (estruturado) / Parcial | **DET → JEV** (shadow) | `local-decision-router.ts` (DET), P1 (`PM-07` aberto) `[CONFIRMADO]` | Alto | Média | Baixo | Médio | Nunca roteia para `zeus` nem fura read-only |
| 5 | `skill selection` | Parcial (recall) | **DET (BM25)** → **EMB** | `skill-search-tool.ts`, P2 (`advisory`, P2b cancelado) `[CONFIRMADO]` | Médio | Baixa (host) | Baixo | Baixo | P2b inalcançável p/ skills de projeto (`[MEDIDO]`) |
| 6 | `tool selection` | Não (filtrado) / Sim (escolha) | **DET** (schema/escopo) + **LLM** | P11 (`tool.transform` shadow), `delegation-enforce.ts` `[CONFIRMADO]` | Médio | Média | Baixo | Médio | Nunca ampliar allowlist |
| 7 | `model-by-difficulty` | Parcial | **DET (trilhos) → JEV** (shadow) | `jev-escalation.ts` (`J3`), `model-overrides.ts` `[CONFIRMADO]` | Alto | Alta | Baixo | Médio | Nunca sobrescrever pin do usuário |
| 8 | `reasoning effort` | Não (baseline) / Parcial | **DET** (heurística por tiers) | `presets.mjs` / `model-overrides.ts` (`variant`) `[CONFIRMADO]` | Alto | Alta | Baixo | Baixo | Downgrade com fallback em retry |
| 9 | `memory retrieval` | Parcial (semântica) | **DET (FTS5/BM25)** → **EMB** | `memory-federation.ts`, P4 (`unwired`) `[CONFIRMADO]` | Alto | Média | Baixo | Baixo | Proveniência explícita; `PM-18` aberto |
| 10 | `relevant file selection` | Parcial | **DET (AST/git/BM25)** → **EMB** | `codemap-tools.ts`, `ast-tools.ts` `[CONFIRMADO]` | Alto | Alta | Baixo | Baixo | Advisory (context packing) |
| 11 | `duplicate task detection` | Parcial (paráfrase) | **DET (hash/norm)** → **EMB** | Ausente p/ tarefas; dedup existe só p/ tool calls em `context-pruner.ts` `[CONFIRMADO]` | Médio | Alta | Baixo | Baixo | Advisory (alerta, nunca descarta silencioso) |
| 12 | `unproductive loop detection` | **Não** | **DET** | `goal-loop-runner.ts` (2 diffs vazios / erro 2x), P7 (`migration`, `PM-17`) `[CONFIRMADO]` | Alto | Alta | Zero | Baixo | Cap advisory; `execute.before` é a barreira |
| 13 | `clarification need` | Parcial | **DET** (gates/ambiguidade) + **LLM** | `command-autorouting.ts` (`suggestTierUp`), `local-decision-router.ts` (`abstain`) `[CONFIRMADO]` | Alto | Alta | Baixo | Baixo | Nunca auto-assumir em gate aberto |
| 14 | `review lens selection` | **Não** | **DET** (paths/diff/extensão) | `review-lenses.ts` (roda 4 lentes sempre) `[CONFIRMADO]` | Médio | Alta | Zero | Baixo | `security` lens sempre ligada p/ Floor |
| 15 | `contradiction detection` | Sim (texto livre) | **DET** (contratos) + **JEV `verify`/LLM** | P10 (`unwired`), `jev-rank-verify.ts` (`verify`) `[CONFIRMADO]` | Médio | Baixa | Médio | Médio | Nunca substituir verificação de testes/AST |
| 16 | `tool error classification` | **Não** | **DET** (exit code/regex) | Parcial em `swarm-watchdog.ts` (`QUOTA_ERROR_RE`) `[CONFIRMADO]` | Alto | Alta | Zero | Baixo | Taxonomia determinística |
| 17 | `retry vs fallback vs escalation` | **Não** | **DET** (FSM + política) | `themis-reflex.ts` (max 2 retries), `swarm-watchdog.ts` (backoff) `[CONFIRMADO]` | Alto | Alta | Zero | Baixo | Escalation explícita; sem loop infinito |
| 18 | `stale context detection` | **Não** | **DET** (mtime/hash/HEAD/TTL) | `memory-federation.ts` (`expires_at`), `hashline/` `[CONFIRMADO]` | Alto | Alta | Zero | Baixo | Invalidação mecânica |
| 19 | `context compaction timing` | **Não** | **DET** (tokens/pressão/ponto seguro) | P9 (`shadow`), `PM-04` (`overflow` não medido) `[CONFIRMADO]` | Alto | Média | Zero | Médio | Não invalidar prompt cache cedo |
| 20 | `plan drift detection` | Parcial | **DET (diff vs DAG/todos)** → **JEV** | `step-dependencies.ts`, `goal-store.ts`, `todo-enforcer.ts` `[CONFIRMADO]` | Médio | Alta | Baixo | Baixo | Alerta advisory |
| 21 | `parallelization suggestion` | **Não** | **DET** (DAG + conflito de arquivos) | `step-dependencies.ts` (`computeWaves`), `file-leases.ts` `[CONFIRMADO]` | Alto | Alta | Zero | Baixo | Nunca violar `file-leases` |
| 22 | `semantic cache opportunities` | **Não** (exact) / Risco (semântico) | **DET (prefix/hash)**; **EMB** só read-only | `prompt-cache-order.ts` (KV prefix cache) `[CONFIRMADO]` | Médio | Baixa (semântico) | Baixo | Alto | **Nunca** cachear ações mutantes ou auth |

---

### 3.3 Detalhamento Técnico por Oportunidade

1. **`intent detection` — DET → JEV (fallback)** `[CONFIRMADO]`
   - *Precisa de IA?* Não para comandos explícitos ou palavras-chave fortes; sim apenas para prompts ambíguos em linguagem natural.
   - *Estado:* `command-autorouting.ts` já implementa classificação determinística `abstain`-by-default com `autoDispatch: false`.
   - *Ação:* Manter DET como primário; testar JEV `choice` em modo shadow apenas quando DET retornar `abstain` (evita custo em turnos triviais).

2. **`task complexity` — DET → JEV (shadow)** `[CONFIRMADO]`
   - *Precisa de IA?* Não quando dimensões estruturadas estão presentes (`local-decision-router.ts` agrega `max` de 5 dimensões 0..2); útil quando só existe texto livre de Brief (`jev-escalation.ts`).
   - *Estado:* P3 está `wired: true` mas `premise` (`PM-09` aberto). `jev-escalation.ts` já tem contrato shadow.
   - *Ação:* Fechar medição de P3/J3 antes de qualquer ativação; nunca permitir que complexidade altere `gateStatus`.

3. **`planning need` — DET (+ JEV opcional)** `[HIPÓTESE]`
   - *Precisa de IA?* Raramente. Um limiar determinístico sobre `task complexity >= medium`, contagem de arquivos afetados, dependências cross-módulo ou `reversibility >= 1` cobre a maioria dos casos.
   - *Ação:* Derivar diretamente de `classifyLocalDecisionComplexity` + heurística de escopo (`files.length`, risco). Sem novo ponto no registry.

4. **`executor agent` — DET → JEV (shadow)** `[CONFIRMADO]`
   - *Precisa de IA?* Não quando o domínio canônico é único (`local-decision-router.ts`); útil apenas quando há múltiplos domínios ou descrição vaga.
   - *Bloqueio:* P1 está bloqueado por `PM-07` (`prompt.agents` populado nunca observado).
   - *Segurança:* Nunca rotear para `zeus` nem ampliar permissões de agentes read-only (`delegation-enforce.ts`).

5. **`skill selection` — DET (BM25) → EMB** `[CONFIRMADO]` `[MEDIDO]`
   - *Precisa de IA?* Embeddings podem ajudar recall em sinônimos, mas `PM-18` proíbe reivindicar ganho sem benchmark contra BM25.
   - *Bloqueio de host:* P2b foi cancelado por medição (PROBE-E §5.1/§9) — skills de projeto não são filtráveis em `skill.transform`.
   - *Ação:* Não investir em otimização de filtragem de prompt enquanto o host não expuser superfície efetiva; manter `skill-search-tool.ts` determinístico.

6. **`tool selection` — DET (escopo/schema) + LLM principal** `[CONFIRMADO]`
   - *Precisa de IA?* A **poda** do catálogo deve ser determinística (agente/read-only/escopo); a **escolha** de qual tool chamar no passo é trabalho nativo do LLM principal.
   - *Estado:* P11 opera em shadow sobre o draft de `tool.transform` (`ctx.catalog` inexiste no host).
   - *Segurança:* Qualquer filtro só pode **estreitar** o conjunto permitido, nunca adicionar tool negada por `delegation-enforce.ts` ou `policy-gates.ts`.

7. **`model-by-difficulty` — DET (trilhos) → JEV (shadow)** `[CONFIRMADO]`
   - *Precisa de IA?* Sim para classificar texto livre de Brief quando não há sinal estruturado, mas **subordinado** a trilhos determinísticos (`J3_RISK_WORDS`, user-pinned model, `J3_CONTEXT_LENGTH_RAIL`).
   - *Ação:* Candidato de maior ROI real já estruturado (`jev-escalation.ts`). Coletar telemetria shadow (taxa de acerto e falso downgrade) antes de ativar `applyEscalationOverride`.

8. **`reasoning effort` — DET (tiers)** `[CONFIRMADO]`
   - *Precisa de IA?* Não na primeira versão. Mapear `variant` (`model-overrides.ts` / `presets.mjs`) diretamente da complexidade/fase (ex.: lookup/edição simples = baixo; arquitetura/debug persistente = alto; retry após falha = bump +1 nível).
   - *Ação:* Quick win determinístico de baixo risco; requer apenas respeitar o pin do usuário e manter fallback para o nível superior em retry.

9. **`memory retrieval` — DET (FTS5/BM25) → EMB** `[CONFIRMADO]`
   - *Precisa de IA?* Potencialmente útil para consultas conceituais sem overlap lexical; **não comprovado** (`PM-18` aberto, ambiente offline sem modelo de embedding).
   - *Estado:* `memory-federation.ts` já entrega FTS5/LIKE read-only com proveniência. P4 está `unwired` na v2.10 porque `context` não carrega lista de candidatos.
   - *Ação:* Executar benchmark offline BM25 vs Embeddings (`PM-18`) antes de adotar embeddings; preservar `expires_at` e proveniência.

10. **`relevant file selection` — DET (AST/git/BM25) → EMB** `[CONFIRMADO]`
    - *Precisa de IA?* Para 80% das tarefas de código, grafo de imports/AST (`ast-tools.ts`, `codemap-tools.ts`), `git diff`/histórico de co-mudança e BM25 superam ou empatam com embeddings com custo zero e sem índice stale.
    - *Ação:* Combinar sinais determinísticos (imports + recência git + símbolos referenciados) com ranking lexical antes de considerar embeddings.

11. **`duplicate task detection` — DET (hash/normalização) → EMB** `[CONFIRMADO]`
    - *Precisa de IA?* Não para duplicatas exatas/quase-exatas (normalização + hash + Jaccard/simhash); sim apenas para paráfrases semânticas distantes entre sessões ou subtarefas.
    - *Estado:* `context-pruner.ts` já deduplica tool calls idênticos, mas não há dedup no nível de tarefa/Brief.
    - *Ação:* Implementar aviso advisory determinístico (normalização de prompt + overlap de arquivos-alvo) antes de escalar para embeddings.

12. **`unproductive loop detection` — DET** `[CONFIRMADO]` `[MEDIDO]`
    - *Precisa de IA?* **Não.** É um problema puramente observável: execuções por sessão (`P7`), diffs vazios consecutivos, erro repetido (mesmo hash/assinatura) e ausência de progresso no DAG.
    - *Estado:* `goal-loop-runner.ts` já detecta 2 diffs vazios consecutivos e erro repetido 2x. P7 está medido em `session.execution.succeeded` (mas flag OFF e `PM-17` aberto: falta reset signal).
    - *Ação:* Unificar sinais determinísticos de estagnação (diff vazio + erro repetido + mesmo tool-call-result sem mudança). Não gastar token de IA nisso.

13. **`clarification need` — DET (gates/ambiguidade) + LLM principal** `[CONFIRMADO]`
    - *Precisa de IA?* Gates abertos, `TIE` heurístico, ausência de parâmetro obrigatório e conflito de escopo são **determinísticos** (`local-decision-router.ts` → `abstain`, `command-autorouting.ts` → `suggestTierUp`). Nuance de requisito ambíguo fica com o LLM principal.
    - *Ação:* Garantir que `abstain` e `gateStatus !== 'none'` sempre emitam necessidade de clarificação estruturada; nunca adivinhar silenciosamente.

14. **`review lens selection` — DET** `[CONFIRMADO]`
    - *Precisa de IA?* **Não.** `review-lenses.ts` já é puramente determinístico e barato (sem LLM, sem I/O). Seleção por superfície/extensão (ex.: `.html`/`.css` ativa `design`, API/schema ativa `contract`) é trivial — e a lente `security` (Floor) deve rodar **sempre**.
    - *Ação:* Manter determinístico; ganho de latência é mínimo porque as lentes locais já são instantâneas, mas o filtro reduz ruído em `design`.

15. **`contradiction detection` — DET (contratos) + JEV `verify` / LLM** `[CONFIRMADO]`
    - *Precisa de IA?* Contradições de tipo/export/assinatura/schema são determinísticas (`contract` lens, TypeScript, testes). Contradições entre **claims em linguagem natural** (ex.: múltiplos conselheiros) exigem verificação semântica (`jev-rank-verify.ts` `mode: "verify"`).
    - *Bloqueio:* P10 (`claims`) está `unwired` — não existe superfície `counsellors[].claims[]`.
    - *Ação:* Adiar P10 até existir produtor real de claims estruturadas. Nunca usar `verify` probabilístico para substituir teste/compilador.

16. **`tool error classification` — DET** `[CONFIRMADO]`
    - *Precisa de IA?* **Não.** Exit codes, códigos HTTP (`429`, `401`, `403`, `5xx`), padrões de timeout, ENOENT/EACCES, erro de sintaxe vs falha de teste são classificáveis deterministicamente.
    - *Estado:* `swarm-watchdog.ts` já usa `QUOTA_ERROR_RE` isoladamente.
    - *Ação:* **Quick win de alto impacto:** extrair um classificador central determinístico (`transient_rate_limit`, `transient_network`, `auth_or_permission`, `syntax_or_type`, `test_failure`, `not_found`, `timeout`, `unknown`).

17. **`retry vs fallback vs escalation` — DET (FSM + política)** `[CONFIRMADO]`
    - *Precisa de IA?* **Não.** Deve consumir a taxonomia determinística do item #16:
      - `transient_rate_limit`/`transient_network` → retry com backoff exponencial (cap fixo).
      - `syntax_or_type`/`test_failure` → `themis-reflex.ts` (max 2 retries inline) → escalate.
      - `auth_or_permission` → **zero retry**, escalar imediatamente (fail-closed).
      - `unknown` após N tentativas → escalar para Zeus/humano.
    - *Ação:* **Quick win** acoplado ao #16; elimina retries desperdiçados e loops improdutivos.

18. **`stale context detection` — DET** `[CONFIRMADO]`
    - *Precisa de IA?* **Não.** `mtime`, hash de conteúdo (já usado em `hashline/`), `git rev-parse HEAD`, `expires_at` (`memory-federation.ts`) e invalidação por edição pós-leitura resolvem 100% deterministicamente.
    - *Ação:* Rastrear `(path, contentHash)` lido na sessão e emitir marcador compacto quando o arquivo mudar antes de um novo edit/decisão.

19. **`context compaction timing` — DET** `[CONFIRMADO]` `[MEDIDO]`
    - *Precisa de IA?* **Não.** Decisão de *quando* compactar deve ser baseada em uso real de janela de tokens (pressionamento), número de turnos desde última compactação e **fronteira segura** (não no meio de tool-call em aberto; evitar invalidar prefix cache por ganho marginal, análogo ao piso de 200 tokens em `context-pruner.ts`).
    - *Bloqueio:* P9 ainda tem `PM-04` aberto (`reason:"overflow"` não induzível em 6 formatos de erro) e `PM-05` aberto (canal `messages` não exercitado).
    - *Ação:* Instrumentar telemetria de tamanho estimado e `cacheEligible` (`prompt-cache-order.ts`) antes de tentar antecipar compactação.

20. **`plan drift detection` — DET (diff vs DAG/todos) → JEV** `[CONFIRMADO]`
    - *Precisa de IA?* A detecção estrutural (arquivos editados fora do escopo planejado, passo `done` sem evidência, todos pendentes ignorados, mudança em contrato não previsto) é **determinística** usando `step-dependencies.ts`, `goal-store.ts` e `todo-enforcer.ts`. Detecção de deriva semântica de objetivo pode usar JEV `noul` apenas em checkpoints.
    - *Ação:* Começar com verificação determinística `changedFiles ⊄ plannedScope` em checkpoints; aviso advisory.

21. **`parallelization suggestion` — DET** `[CONFIRMADO]`
    - *Precisa de IA?* **Não.** `step-dependencies.ts` já computa ondas topológicas independentes (`computeWaves`), e `file-leases.ts` controla posse exclusiva de arquivos. Cruzando `waves` + conjuntos disjuntos de arquivos-alvo, o paralelismo seguro é 100% mecânico.
    - *Ação:* **Quick win:** expor sugestão de lote paralelo quando `readyStepKeys().length >= 2` e os conjuntos de escrita forem disjuntos.

22. **`semantic cache opportunities` — DET (prefix/exact) · EMB apenas p/ read-only** `[CONFIRMADO]`
    - *Precisa de IA?* **Não** para o maior ganho real: prefix cache KV do provedor (`prompt-cache-order.ts`) e cache exato por `(tool, normalizedArgs, fileHash/HEAD)`.
    - *Risco de cache semântico:* **Alto.** Falsos positivos em queries quase iguais corrompem estado ou devolvem respostas obsoletas.
    - *Regra de segurança:* **Proibido** aplicar cache semântico a operações mutantes, decisões de permissão/aprovação ou consultas que dependam de estado volátil do workspace.

---

## 4. Ranking Priorizado por Ondas (ROI, Custo e Risco)

### Onda 1 — Quick Wins Determinísticos (Zero IA nova, Zero risco de autoridade)
1. **#16 `tool error classification`** + **#17 `retry vs fallback vs escalation`** — elimina retries inúteis (429/401/403) e padroniza política sobre `themis-reflex.ts` e `swarm-watchdog.ts`.
2. **#12 `unproductive loop detection`** — consolida `goal-loop-runner.ts` + P7 (exigindo sinal de reset p/ fechar `PM-17`).
3. **#18 `stale context detection`** — invalidação por hash/`HEAD`/`mtime` antes de usar leituras antigas.
4. **#21 `parallelization suggestion`** — `computeWaves()` (`step-dependencies.ts`) + checagem de disjunção via `file-leases.ts`.
5. **#8 `reasoning effort`** — heurística determinística sobre `variant` (`model-overrides.ts`) com fallback para cima em retry.
6. **#14 `review lens selection`** — pular `design` quando não houver UI; `security` (Floor) permanece sempre ativa.

### Onda 2 — Híbrido DET + JEV Shadow (Alto impacto, depende de medição)
7. **#7 `model-by-difficulty`** (`jev-escalation.ts` J3) — já implementado em shadow com trilhos locais; focar em medir taxa de acerto/custo antes de ativar.
8. **#1 `intent detection` (fallback)** e **#2 `task complexity`** (P3) — usar JEV apenas quando DET (`command-autorouting.ts` / `local-decision-router.ts`) abstiver; manter `autoDispatch: false`.
9. **#11 `duplicate task detection`** e **#20 `plan drift detection`** — começar com DET (normalização/escopo), evoluir para JEV/EMB só se houver falsos negativos medidos.

### Onda 3 — Dependentes de Benchmark ou Superfície de Host
10. **#9 `memory retrieval`** e **#10 `relevant file selection`** — manter FTS5/BM25/AST/git como baseline; só considerar embeddings após rodar benchmark offline (`PM-18`).
11. **#19 `context compaction timing`** — depende de fechar `PM-04` (`reason:"overflow"`) e `PM-05`.
12. **#4 `executor agent` (P1)** — depende de observar `prompt.agents` populado (`PM-07`).
13. **#15 `contradiction detection` (P10)** — depende de produtor real de `claims[]`.

### Onda 4 — Despriorizadas / Rejeitadas
14. **#5 `skill selection` (P2b)** — `[REFUTADO]` por PROBE-E §5.1/§9 no host atual (skills de projeto inalcançáveis).
15. **#22 `semantic cache` (para mutações/auth)** — rejeitado por risco crítico de falso positivo; manter apenas cache exato e KV prefix cache (`prompt-cache-order.ts`).
16. **Qualquer uso probabilístico em P8 / `permission.evaluate` / `execute.before`** — `[REFUTADO]` pela regra inviolável de segurança e por PROBE-F.

---

## 5. Avaliação das Hipóteses H06 e H07

`[BLOQUEADO]` **Ausência do enunciado literal no repositório:** Uma busca completa (`rg "H06|H07" docs/ src/ tests/`) no commit `76c355b151978f4d61d96620095a8d633097ca58` retornou **zero ocorrências**. O enunciado oficial de H06 e H07 não consta nem neste repositório nem no briefing recebido por este agente. Portanto, **não é possível atribuir veredito final formal (`[CONFIRMADO]`/`[REFUTADO]`) ao texto literal de H06 e H07 sem inventá-lo.**

Para apoiar a reconciliação imediata pelo coordenador do estudo, seguem as evidências factuais já verificadas neste relatório para os dois eixos mais diretamente ligados a este SWARM:

- **Eixo A — Maioria das novas microdecisões não exige IA (`[HIPÓTESE]` fortemente suportada estruturalmente):** Das 22 oportunidades analisadas, **10 são puramente determinísticas** (ex.: loop detection, review lens selection, tool error classification, retry/fallback/escalation, stale context, compaction timing, parallelization, e cache exato) e **mais 10 usam DET como camada primária** com IA (JEV/EMB) apenas como fallback/extensão opcional. Apenas 2 envolvem semântica aberta mais pesada (contradição de claims livres e escolha fina de tool/clarificação já atendida pelo LLM principal). Ainda assim, ganhos quantitativos de custo/latência não foram medidos em runtime neste SWARM (`[HIPÓTESE]` até medição A/B).
- **Eixo B — Autoridade probabilística zero em segurança/permissão (`[CONFIRMADO]` no código e `[MEDIDO]` no host):** O contrato arquitetural (`policy-gates.ts`, `delegation-enforce.ts`, `decision-heuristic.ts`, `jev-risk-gate.ts`) e as medições PROBE-F confirmam que `execute.before` permanece a única barreira rígida e que modelos probabilísticos não devem deter autoridade de allow/deny/approval.
- **Eixo C — Embeddings vs BM25 (`[BLOQUEADO]` por `PM-18`):** Não existe benchmark medido no repositório (ambiente offline, sem modelo de embedding); qualquer hipótese que afirme superioridade de embeddings sobre BM25/FTS5 permanece **não testada**.

> **Ação necessária:** Fornecer o texto literal de H06 e H07 (em `00-*` ou no índice do estudo) para carimbar o veredito exato contra as evidências das Seções 2–4.

---

## 6. Síntese Executiva

- **Dos 11 pontos P1–P11**, 7 estão conectados em código (`wired: true`), mas **nenhum tem efeito produtivo medido no turno seguinte**; P4, P5, P6 e P10 foram desconectados por ausência de superfície; P2b foi cancelado por medição (`PROBE-E`) e P8 não casa nenhum payload real (`PROBE-F`).
- **Das 22 novas oportunidades**, a alavanca imediata de maior impacto, menor custo e risco quase nulo **não é um novo modelo de IA**: é consolidar os blocos **determinísticos** da Onda 1 (`tool error classification`, `retry/fallback/escalation`, `loop detection`, `stale context`, `parallelization suggestion`, `reasoning effort`).
- **O único candidato probabilístico com infra pronta em shadow e alto ROI imediato** é `model-by-difficulty` (`jev-escalation.ts` J3), protegido pelos trilhos locais determinísticos.
- **Regra absoluta mantida:** `execute.before` + `policy-gates.ts` + PR13 human checkpoints são as únicas fontes de autoridade; JEV/EMB/LLM permanecem consultivos/shadow.
