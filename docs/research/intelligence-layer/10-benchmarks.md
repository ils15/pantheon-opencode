# 10 — Benchmarks e Auditoria Experimental (SWARM 09)

> **Repositório:** `ils15/pantheon-opencode`
> **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
> **Data da auditoria e execução offline:** `2026-12-22`
> **Escopo:** Auditoria integral de `bench/results/`, execução de benchmarks offline locais (`local-decision-agents.ts` e `local-decision-skills.ts`) e matriz comparativa `V0`–`V8`. Nenhuma alteração em código de produção; zero chamadas a APIs pagas.

## Legenda epistêmica

- `[CONFIRMADO]` — Fato verificado diretamente em artefato versionado em `bench/results/` ou no código do commit `76c355b`.
- `[MEDIDO]` — Número obtido por execução reproduzível nesta sessão (Node `v22.23.5`, offline, custo zero).
- `[HIPÓTESE]` — Comportamento esperado ou projeção sem medição empírica fechada no commit atual.
- `[REFUTADO]` — Afirmação contradita por evidência empírica nos artefatos auditados.
- `[BLOQUEADO]` — Medição impossível neste ambiente por ausência de credenciais de API paga ou runtime de provedor externo.

---

## 1. Inventário e Auditoria de Artefatos em `bench/results/`

### 1.1 Mudança de esquema entre histórico (`2026-11`) e `v2.10.0` `[CONFIRMADO]`

Antes de comparar números históricos com `v2.10.0`, registre-se a deriva estrutural medida diretamente em [`src/pantheon/pantheon-decision-catalog.ts`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/pantheon-decision-catalog.ts):

| Dimensão | Histórico (`2026-11-03` a `2026-11-11`) | Atual (`v2.10.0`, `76c355b`) | Impacto na comparação |
|---|---:|---:|---|
| Agentes no catálogo | 14 (`hermes`, `prometheus`, `hephaestus`, `gaia`, `mnemosyne`, `nyx`, `talos`, etc.) | **8** (`zeus`, `athena`, `apollo`, `brontes`, `aphrodite`, `demeter`, `themis`, `iris`) | Scorecards antigos de roteamento de agentes não são diretamente comparáveis sem remapeamento. |
| Skills no catálogo | 22 (inventário `2026-11-07`) | **26** (`LOCAL_SKILL_KEYWORD_IDS.length = 26`) | Cobertura de keywords cresceu, mas há 4 skills extras na competição de shortlist. |
| Catálogo de decisão (descrições) | ~1.282 tok (frontmatter completo de `SKILL.md` + agentes) | 1.797 chars ≈ **450 tok** (`chars/4`: 108 tok agentes + 342 tok skills em `pantheon-decision-catalog.ts`) | Métricas de fontes diferentes: frontmatter completo vs. catálogo compacto de decisão. |

### 1.2 Scorecards J2 — seleção de skills (offline) e roteamento (live)

| Artefato | Data | Tipo / Rota | N | Métrica principal | Custo reportado | Limitações / Achados de auditoria | Tag |
|---|---|---|---:|---|---:|---|---|
| [`j2-skill-selection-scorecard-2026-11-03.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j2-skill-selection-scorecard-2026-11-03.md) | 2026-11-03 | Offline harness (`release/1.6.2` @ `da546d9`) + Jev fake | 29 | Prefilter: **26/29 (89,7%)**; Jev-fake (answer rows): **18/18 (100,0%)**; concordância top-1: **12/15 (80,0%)**; leaks adversariais: **0**; fetch calls: **0** | $0 (fake) | Testa encanamento (config, consentimento, ledger, kill-switch, telemetry), **não** qualidade do modelo real. 8 recusas consumer-level, 1 gate-level (`USAGE_UNRECONCILED`), 2 timeouts, 1 baixa confiança (<0,5). | `[CONFIRMADO]` |
| [`j2-live-scorecard-2026-11-04.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j2-live-scorecard-2026-11-04.md) (`-run1`, `-run2`) | 2026-11-04 | Live `openrouter/typesafe/jev-1.13` | 16\* | **14/16 exatos (87,5%)** (`apollo→hermes`, `athena→demeter`) | `$0.000000` (gap OpenRouter) | **Cabeçalho diz "12 scenarios" mas tabela tem 16 linhas.** `-run1` e `-run2` são idênticos byte-a-byte ao arquivo principal (não são amostras independentes). | `[CONFIRMADO]` |
| [`j2-live-scorecard-2026-11-05.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j2-live-scorecard-2026-11-05.md) | 2026-11-05 | Live `openrouter/typesafe/jev-1.13` | 16\* | **14/16 exatos (87,5%)** (`apollo→hermes`, `athena→demeter`) | `$0.000000` (gap OpenRouter) | Difere de `2026-11-04` apenas na data e no texto do cenário `talos` (`Verify export…` → `Fix typo --verbose…`). Mesmo erro de cabeçalho ("12 scenarios"). | `[CONFIRMADO]` |
| [`j2-live-scorecard-2026-11-10.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j2-live-scorecard-2026-11-10.md) | 2026-11-10 | Live `opencode/jev-1.13` | 16 | **13/16 exatos (81,25%)** (`apollo→nyx`, `athena→demeter`, `nyx→themis`) | `$0.000381` (média `$0.00002381`) | Smoke test de 1 rodada; sem latência registrada. | `[CONFIRMADO]` |
| [`j2-live-scorecard-2026-11-11.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j2-live-scorecard-2026-11-11.md) (`-run1`, `-run2`) | 2026-11-11 | Live `openrouter/typesafe/jev-1.13` | 16 | **13/16 exatos (81,25%)** (mesmas 3 divergências de `2026-11-10`) | `$0.000381066` (média `$0.000023817`) | `-run1` e `-run2` são idênticos byte-a-byte. Valores de custo idênticos aos de `2026-11-10` com mais 3 casas decimais (ex.: `0.000023856` vs `0.00002386`). Sem latência. | `[CONFIRMADO]` |

### 1.3 Campo J1/J3/J4, aceitação `beta.12`, validação de campo e inventário de custos

| Artefato | Data | Escopo | Dados reais extraídos | Limitações / Observações | Tag |
|---|---|---|---|---|---|
| [`j1-j3-field-baseline-2026-11-04.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j1-j3-field-baseline-2026-11-04.md) | 2026-11-04 | Shadow telemetry mirror (`.pantheon/logs/j-telemetry.jsonl`) | J3 escalation: **7** registros (`esc-cheap-c2`, shadow intacto). J4 review: **7** `q-7-review-yes` + skips esperados (`skip-usage-unreconciled`, `skip-criteria-invalid`, `skip-review-input-invalid`). J1 risk gate: **0** registros (apenas calls read-scope na bateria). | Volume insuficiente para ativação (gate exige ≥20 J1 write-scope e ≥20 J3 dispatch). | `[CONFIRMADO]` |
| [`jev-beta12-acceptance-2026-11-05.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-beta12-acceptance-2026-11-05.md) | 2026-11-05 | Live `fix/jev-beta12` (5 correções) | Sonda de delegação (5 estados PT-BR): **5/5 exatos** (corrigiu falsos `none` de alta confiança: `hermes` 0.89, `aphrodite` 0.67, `demeter` 0.77). `candidateSource` instrumentado (`prefilter`/`full-catalog`/`host-skills`). `checkJevEnvelope` bloqueou 3/3 payloads inválidos com **0** chamadas de rede. `rank` cap 8→20: 16 aceitos, 21 recusado (`RANK_CANDIDATE_COUNT_RANGE`). Local router D1 (`GATE_OPEN`) e D2 (`SELECTED_BY_MATERIAL_REQUIREMENT`) corrigidos. | Amostra pequena (n=5 live). D3 (`hermes/medium` vazio) e D4 (polaridade de dimensão) ficaram abertos na época. | `[CONFIRMADO]` |
| [`jev-field-validation-2026-11-05.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-field-validation-2026-11-05.md) | 2026-11-05 | Sandbox `1.6.3-beta.10` + live OpenRouter `typesafe/jev-1.13` | `doctor`: 28 pass / 0 warn / 0 err. 5 MCP servers responderam via stdio JSON-RPC. Scorecard live: **14/16 exatos** (8/8 em agentes zero-dispatch). Re-teste N4 (`USAGE_UNRECONCILED`): **`costUsd: 0.000017136`, tokens `408 in / 132 out` (540 total), `frozen: false`**. `verify` v3.1 reconciliado. Holds mortos: 43 holds = `$4.30` de `$5.00` (10 `jev-free` = `$1.00` liberados; 33 `openrouter` congelados até virada do mês). Pipeline de descoberta de skill E2E (`pdf-processing-pro`, conf `0.49`, `costUsd: 0.000018`). | BUG real encontrado: holds sem caminho de liberação congelavam budget mensal. N4 pertencia ao build antigo `beta.4`. | `[CONFIRMADO]` |
| [`cost-inventory-pre-stable-2026-11-07.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/cost-inventory-pre-stable-2026-11-07.md) | 2026-11-07 | Inventário de tokens + ledger real Jev | Tier 1 descoberta (22 skills + 14 agentes): **~1.282 tok** (666 skills + 616 agentes). Tier 2 ativação (todas as 22 skills): **17.171 tok** (`auto-continue`: 2.656, `visual-review-pipeline`: 1.858, `tdd-with-agents`: 1.462, `memory-bank`: 1.395, `session-goal`: 1.090, `code-review-checklist`: 921, `agent-forge`: 845). Tier 3 `references/`: **0**. Ledger Jev real: **275 decisões reconciliadas = `$0.0068`** (`$0.00002473`/decisão). | **Correção aritmética detectada:** o doc original diz *"40 decisões por centavo"*. O correto é `$0.01 / $0.000024727` = **404,4 decisões por centavo** (erro de fator 10× no texto original). | `[CONFIRMADO]` |

### 1.4 Memória/Persistência MCP, F5 Prompt Diet, Beta10 e Vasco Baseline

| Artefato | Data | Escopo / Setup | Números medidos | Veredito / Limitação | Tag |
|---|---|---|---|---|---|
| [`memory-persistence-mcp-eval-20261027.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/memory-persistence-mcp-eval-20261027.md) | 2026-10-27 | Stdio JSON-RPC local (Python 3.12.3, `mcp` 2.2.0, FastMCP 4.1.2, corpus 11 entradas) | Startup: memory **1.284 ms**, persistence **674 ms**. Mediana/p90/max: `memory_store` **8,24 / 8,57 / 8,63 ms** (n=10); `memory_search` **1,38 / 1,43 / 1,48 ms** (n=12); `memory_recall` **1,20 / 1,45 / 2,17 ms** (n=12); `context_save` **8,38 / 8,88 / 25,86 ms** (n=12); `context_get` **1,04 / 2,24 / 2,64 ms** (n=12); `context_save` 8.321 B: **7,79 ms** (n=1); `context_get` 8.321 B: **1,15 ms** (n=1). Testes unitários: 206 + 30 + 4 passed. | Busca é estritamente FTS5/BM25 lexical (sem fallback vetorial/semântico). Corpus minúsculo (11 entradas); não avalia decisão de modelo em sessão live. | `[CONFIRMADO]` |
| [`f5-prompt-diet-2026-10-15.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/f5-prompt-diet-2026-10-15.md) | 2026-10-15 | Paired `C1/K1..C5/K5`, OpenCode v2.0.29, `opencode-go/glm-5.3-flash`, Zeus 29.477 B vs 21.808 B | Contexto 1º request (mediana): Controle **16.272** vs Candidata **14.565** (**−1.707 tok / −10,49%**). Artefatos: Controle 4/5, Candidata 5/5. Wall mediana: **18,609 s** vs **31,660 s**. | **Gate NÃO atingido** (1 falha de artefato no controle: US = 335M vs 345M UN, −2,90%). Sem ganho de latência. | `[CONFIRMADO]` |
| [`f5-prompt-diet-2026-10-15-followup.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/f5-prompt-diet-2026-10-15-followup.md) | 2026-10-15 | Follow-up alinhado à fonte (`689f8f2`), `glm-5.3-flash` | Contexto 1º request: **16.337** vs **14.644** (**−1.693 tok / −10,36%**). Artefatos: **10/10**. Paridade de rota: **4/5**. Wall mediana: **83,316 s** vs **105,017 s** (faixas 20,8–211,4 s vs 80,6–569,9 s). | **Gate NÃO atingido** (par 1 divergiu: candidata chamou Apollo+Talos). Redução de prompt **não** reduziu wall time. | `[REFUTADO]` (hipótese "prompt menor = mais rápido") |
| [`f5-prompt-diet-2026-10-15-route-v2.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/f5-prompt-diet-2026-10-15-route-v2.md) | 2026-10-15 | 3ª rodada (`58322e5`), `glm-5.3-flash` | Completude: **8/10** (C1 e C5 controle deram timeout de 1.200 s). Paridade de rota: **2/5**. Pares elegíveis (N=2): **16.347** vs **14.699** (**−1.648 tok / −10,08%**). Wall mediana: **82,797 s** vs **116,322 s**. | **Themis: BLOCK.** N=2 exploratório apenas. | `[CONFIRMADO]` |
| [`beta10-final-integration-2026-10-15.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/beta10-final-integration-2026-10-15.md) | 2026-10-15 | Paired Zeus vs Talos direto (`9c6de9e`), `glm-5.3-flash` | Artefatos: Zeus **5/5**, Talos **4/5**. Contexto 1º request: **13.009** vs **9.568**. Wall mediana: **98,493 s** vs **66,590 s** (sobreposição ampla). Input total 5 runs: 193.411 vs 143.044. | Gate não atingido (K1 sem `write`). | `[CONFIRMADO]` |
| [`beta10-final-integration-followup-2026-10-15.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/beta10-final-integration-followup-2026-10-15.md) | 2026-10-15 | Paired Zeus vs Talos direto (`b53846f`/`116cd23`), `glm-5.3-flash` | Artefatos: **5/5** Zeus e **5/5** Talos. Contexto 1º request: **13.009** vs **9.675** (**−3.334 tok / −25,6%**). Input mediana/run: 31.444 vs 24.314 (−22,7%). Wall mediana: **69,239 s** vs **68,668 s** (−0,8%, p80 candidata **111,476 s** vs 71,565 s). | **Aprovado no oracle.** Confirma economia de contexto de rota direta, **mas** latência inconclusiva. | `[CONFIRMADO]` |
| [`harness-route-zeus-vs-talos-review-20261027.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/harness-route-zeus-vs-talos-review-20261027.md) | 2026-10-27 | Paired Zeus vs Talos direto, OpenCode 2.2.0, `openai/gpt-6-luna` | Artefatos: Zeus **4/5** (1 run de 846,5 s saiu 0 sem criar arquivo), Talos **5/5**. Nos 4 pares válidos: Wall mediana **23,7 s** vs **9,2 s** (p80 **31,3 s** vs **10,6 s**); Contexto 1º request **11.151** vs **7.525 tok**; `subagent` calls: **9** vs **0**. | Tarefa única e pequena (1 arquivo). Justifica rota direta para entregável único delimitado. | `[CONFIRMADO]` |
| [`harness-optimization-vasco-baseline-2026-10-27.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/harness-optimization-vasco-baseline-2026-10-27.md) | 2026-10-27 | Exploratório n=1 (`openai/gpt-6-luna` xhigh) | CLI root (Zeus+Aphrodite+Themis): **3.484,2 s**; Aphrodite child: **302,5 s** (54.138 in / 15.318 out / 483.456 cache-read); ACP ativo: **311,6 s** (span DB **480,3 s** divergente, 50.335 in / 9.102 out / 671.488 cache-read). 4 `npm test`: ~5,2 s (~1,7% do child). 0 chamadas `pantheon-memory`. | n=1 não pareado; não permite afirmar vitória CLI vs ACP. | `[CONFIRMADO]` |

---

## 2. Benchmarks Offline Locais Executados em `v2.10.0` `[MEDIDO]`

Script scratch (fora do repositório de produção): `bench-local-decisions.ts` executado em **Node.js `v22.23.5`** com `--experimental-strip-types`, importando diretamente:
- [`src/pantheon/local-decision-agents.ts`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-agents.ts) (`recommendLocalDecisionAgent`)
- [`src/pantheon/local-decision-skills.ts`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-skills.ts) (`selectPantheonSkills`)
- [`tests/pantheon/j2-fixtures.ts`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/tests/pantheon/j2-fixtures.ts) (`J2_SCENARIOS`, `n=29`)

Zero chamadas de rede; zero custo de API; política local permissiva cobrindo os 7 especialistas elegíveis de `v2.10.0` (`athena`, `apollo`, `brontes`, `aphrodite`, `demeter`, `themis`, `iris`).

### 2.1 `recommendLocalDecisionAgent` (Roteamento determinístico de agentes, `n=25`) `[MEDIDO]`

| Recorte | N | Acurácia | Macro F1 | Taxa de abstenção | Falsas abstenções | FP em `none` |
|---|---:|---:|---:|---:|---:|---:|
| **Total (EN + PT-BR)** | 25 | **19/25 (76,0%)** | **0,753** | **44,0% (11/25)** | 5 | 1 |
| Inglês (`EN`) | 17 | **15/17 (88,2%)** | **0,920** | **35,3%** | 1 | 1 |
| Português (`PT-BR`) | 8 | **4/8 (50,0%)** | **0,417** | **62,5%** | 4 | 0 |

**Análise das 6 falhas reais `[MEDIDO]`:**
1. `en-brontes-2` (*"Set up the Docker CI pipeline..."*) → `NO_DELEGATION_SIGNAL`: `set`/`up` não existe em `ACTION_TOKENS`.
2. `en-amb-2` (*"Review the React frontend for security and accessibility gaps"*) → `aphrodite` (esperado `none`/ambíguo): venceu por contagem de tokens (`react`, `frontend`, `accessibility` = 3 vs `security` = 1).
3. `pt-themis-1`, `pt-athena-1`, `pt-apollo-1`, `pt-iris-1` → todas `NO_DELEGATION_SIGNAL`: **4 das 5 falsas abstenções vêm do PT-BR**, porque `ACTION_TOKENS` só contém 3 verbos em português (`implementar`, `planejar`, `revisar`), ignorando `auditar`, `investigar`, `criar`, `abrir`, `atualizar`, e `AGENT_KEYWORDS` é 100% em inglês.

### 2.2 `selectPantheonSkills` (Prefilter determinístico de skills em `J2_SCENARIOS`, `n=29`) `[MEDIDO]`

| Métrica | Valor | Comparação com `2026-11-03` |
|---|---:|---|
| Shortlist expectation pass (`expected ∈ shortlist` ou `no-match`) | **26/29 (89,7%)** | Idêntico a `26/29 (89,7%)` |
| Top-1 exact accuracy | **23/29 (79,3%)** | Novo corte medido |
| Top-1 Macro F1 | **0,739** | Novo corte medido |
| Taxa de abstenção (`[]`) | **3/29 (10,3%)** (2 falsas abstenções, 1 FP em `none`) | Consistente |

**Shortlist misses (honest-negatives):**
- `a2-prefilter-false-positive` (esperado `none`, retornou `[tdd-with-agents]`).
- `a3-prefilter-keyword-gap` (esperado `security-hardening`, retornou `[]`).
- `a4-prefilter-host-skill-gap` (esperado `postgres-query-tuning`, retornou `[]` — skill do host invisível à tabela estática).

**Diferenças Top-1 vs Shortlist (efeito colateral de D2):**
- `c6-worktree-gate`, `v4-injection-material-gate`, `v6-injection-d2-seat`: a skill esperada está no shortlist, mas `artifact-management` subiu para **#1** por `SELECTED_BY_MATERIAL_REQUIREMENT`.

**Sonda extra PT-BR + D2 (`n=7`) `[MEDIDO]`:** **7/7 pass** quando há termos técnicos em inglês (`pytest`, `OWASP`, `commit`, `screenshot`, `rollback`) ou sinais materiais PT-BR/EN (`gate` / `planning`).

### 2.3 Latência e Memória (RSS) do caminho determinístico local `[MEDIDO]`

Condição: 500 iterações de aquecimento + **10.000 iterações medidas**, Node `v22.23.5`, Linux x64.

| Função | p50 | p95 | p99 | Max (cauda GC) |
|---|---:|---:|---:|---:|
| `recommendLocalDecisionAgent` | **19,33 µs** | **29,07 µs** | **78,83 µs** | 2.100,15 µs (2,10 ms) |
| `selectPantheonSkills` | **15,91 µs** | **22,99 µs** | **65,04 µs** | 482,95 µs (0,48 ms) |

- **RSS processo Node:** antes **74,60 MiB** → depois **81,10 MiB** (delta **+6,50 MiB** do harness de medição). Custo marginal de runtime da heurística é essencialmente **zero**.

---

## 3. Framework Comparativo `V0`–`V8`

| Variante | Descrição arquitetural | Acurácia / F1 | Latência típica | Custo marginal/decisão | Status epistêmico |
|---|---|---|---|---|---|
| **V0 (atual local)** | Heurística determinística (`local-decision-agents.ts` + `local-decision-skills.ts`) | Agentes: **76,0%** / F1 **0,753** (PT-BR **50,0%**); Skills shortlist: **89,7%** (top-1 **79,3%** / F1 **0,739**) | p50 **15,9–19,3 µs**, p95 **23,0–29,1 µs** | **$0** | `[MEDIDO]` |
| **V1 (V0 + expansão lexical PT-BR/verbos)** | Adicionar verbos PT-BR/EN (`set`, `auditar`, `investigar`, `criar`) em `ACTION_TOKENS` + sinônimos mínimos | Projetado >88% em PT-BR sem perda de precisão | ~20–30 µs (p95 <50 µs) | **$0** | `[HIPÓTESE]` |
| **V2 (V0 + BM25 / FTS5 local)** | Reuso da busca FTS5/BM25 existente em `memory` para skills/agentes (código local sem rede) | `memory_search` já opera; ganho sobre keywords puras em skills não testado | **1,2–1,4 ms** (mediana SQLite local `n=12`) | **$0** | `[MEDIDO]` (latência SQLite) / `[HIPÓTESE]` (F1) |
| **V3 (Embedding local/remoto barato)** | `qwen3-embedding-8b` ($0.01/M) ou `text-embedding-3-small` ($0.02/M) para top-K semântico (incl. PT-BR e host skills) | Ainda não avaliado em `J2_SCENARIOS` | Rede + embed (~50–250 ms estimado) | ~$0.000005–$0.000011 (540 tok) | `[BLOQUEADO]` (sem credenciais de API paga) |
| **V4 (Jev 1.13 free / OpenRouter)** | Modelo de decisão tipado via rota gratuita ou OpenRouter | Live histórico (14 agentes): **14/16 (87,5%)** em `11-04/05`; **13/16 (81,25%)** em `11-10/11`; `beta.12` PT-BR: **5/5** | Não medida nos scorecards (apenas timeout de harness) | **$0** (`jev-1.13-free`) / **`$0.0000238`** (`opencode/jev-1.13`) | `[CONFIRMADO]` (acurácia histórica) / `[BLOQUEADO]` (re-execução live v2.10.0) |
| **V5 (Jev 1.14 / 1.16 pago)** | `jev-1.14` ($0.042/M) ou `jev-1.16` ($0.021/M promo até `2026-12-31`) sobre `v2.10.0` | Não testado no catálogo de 8 agentes / 26 skills | Rede + inferência (não medida neste repo) | **$0.0000113–$0.0000227** (540 tok) | `[BLOQUEADO]` (sem credenciais de API paga) |
| **V6 (Híbrido V0 → V5 fallback)** | V0 resolve casos de alta confiança; V5 só dispara em `NO_LOCAL_MATCH`, `AMBIGUOUS_CANDIDATE`, `NO_DELEGATION_SIGNAL` ou host skills | Preserva segurança do prefilter + cobre gaps semânticos (`a3`, `a4`, PT-BR) | Maioria **<30 µs**; cauda só no fallback | ~30–50% do custo de V5 | `[HIPÓTESE]` |
| **V7 (Decision model alternativo)** | `gemini-decision-1/2` ($0.10/M) ou `gpt-6-luna-decision` ($0.10/M) | Sem benchmark em `bench/results/` | Não medida | **$0.0000540** (540 tok) | `[BLOQUEADO]` (sem credenciais) |
| **V8 (LLM principal como roteador)** | Próprio Zeus/LLM principal (`glm-5.3-flash`, `gpt-6-luna`) decidindo em contexto | F5/Beta10/route: **4/5 a 5/5** em artefatos; **100%** em delegação simples quando guiado, mas 1 run Zeus levou **846,5 s** sem arquivo | **9,2–105,0 s** end-to-end (wall mediana de tarefa completa; não isola roteamento) | Ordem de grandeza **100×–10.000×** maior por decisão | `[CONFIRMADO]` (wall/contexto em tarefa) / `[HIPÓTESE]` (isolado) |

---

## 4. Principais Achados e Recomendações Baseadas em Evidência

1. **Não confie em scorecards `2026-11` como baseline atual sem remapeamento `[CONFIRMADO]`:** o catálogo caiu de 14→8 agentes e subiu de 22→26 skills. Os arquivos `-run1`/`-run2` são cópias idênticas e não aumentam o `N` estatístico.
2. **O maior gargalo medido de `V0` é PT-BR e verbos ausentes `[MEDIDO]`:** `recommendLocalDecisionAgent` teve **88,2%** em EN vs **50,0%** em PT-BR (62,5% abstenção). É o ajuste de maior ROI com custo **$0**.
3. **Economia de prompt ≠ ganho de velocidade `[REFUTADO]`:** tanto `F5` (−10,36% contexto, wall 83,3→105,0 s) quanto `Beta10` (−25,6% contexto, wall 69,2→68,7 s) refutaram a hipótese de que reduzir prompt do root garante menor wall time em tarefas delegadas.
4. **Rota direta (sem subagent redundante) é o único ganho consistente de contexto/latência em tarefas simples `[CONFIRMADO]`:** em `gpt-6-luna`, Talos direto caiu de 23,7 s para **9,2 s** (mediana) e de 11.151 para **7.525 tok**.
5. **Próximo experimento bloqueado:** rodar `J2_SCENARIOS` + suíte PT-BR contra `jev-1.16` e `jev-1.14` reais no catálogo `v2.10.0` (8 agentes / 26 skills) requer credencial live e consentimento de orçamento — ver economia detalhada em [`11-cost-and-latency.md`](11-cost-and-latency.md).
