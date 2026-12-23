# 13 — Revisão Independente e Auditoria Cruzada (SWARM 10)

> **Repositório:** `ils15/pantheon-opencode` · **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
> **Papel:** Revisão adversarial cruzada sobre os relatórios `01`–`11`. Verifica consistência interna, corrige erros factuais/aritméticos, rejeita complexidade injustificada e audita a preservação dos invariantes do Pantheon.

---

## 1. Reconciliação de Discrepâncias entre Relatórios

| Tema | Discrepância Encontrada | Reconciliação Factual (Fonte Autoritativa) |
| --- | --- | --- |
| **Contagem de agentes** | Scorecards `2026-11` e `cost-inventory-pre-stable-2026-11-07.md` listam `14` (ou `~15`) agentes (`hermes`, `prometheus`, `gaia`, `hephaestus`, `mnemosyne`, `nyx`, `talos`). | **`8` agentes canônicos** em `v2.10.0` (`src/agents/*.md` e `PANTHEON_AGENT_CATALOG`): `zeus`, `athena`, `apollo`, `brontes`, `aphrodite`, `demeter`, `themis`, `iris`. **`7` elegíveis** para delegação (`zeus` excluído). Os 6 aposentados foram mapeados para `spawn_ephemeral` (`model-agents.ts`). (`04`, `05`, `06`, `10`) |
| **Contagem de skills** | `cost-inventory-pre-stable-2026-11-07.md` reporta `22` skills e `0` `references/`. | **`26` skills canônicas** (`src/skills/*`, excl. `README.md`, `LOCAL_SKILL_KEYWORD_IDS.length = 26`) e **`10` skills com `19` arquivos em `references/` (~13.159 tok)**. (`04`, `06`, `10`) |
| **Tamanho do catálogo de decisão** | `06-tools-and-skills.md` reporta **`3.328 chars (~832 tok)`** (`26` skills `651 tok` + `8` agentes `182 tok`). `10-benchmarks.md` e `11-cost-and-latency.md` reportam **`1.797 chars (~450 tok)`** (`342 tok` skills + `108 tok` agentes). | Diferença de escopo de serialização: `06` mediu o **JSON completo `{ id, description }`** enviado em `pantheon-decision-catalog.ts`; `10`/`11` mediram apenas strings curtas de descrição sem overhead estrutural. Para orçamento de input, usar **`~832 tok`** como teto conservador. Tier 1 `frontmatter` dos `*.md` = **`~1.205 tok`** (`421` agentes + `784` skills). |
| **Decisões JEV por centavo** | `01-current-runtime.md`, `03-decision-points-audit.md` e `06-tools-and-skills.md` repetem o texto original de `cost-inventory`: *"~40 decisões por centavo"*. | **Erro aritmético de 10×** detectado por `10`/`11`: `$0,0068 / 275 = $0,00002473/decisão` → **`$0,01 / $0,00002473 = 404,4 decisões por centavo`**. |
| **Latência JEV** | `02` (OpenRouter): `jev-1.16` P50 **`90 ms`** (`110 ms` ZDR). `08` (Artificial Analysis v2.1): **`83 ms/task`**. `10`/`11`: `[BLOQUEADO]`. | Não há contradição: **latência externa do provedor** é `[MEDIDO]` (**83–90 ms** `jev-1.16`; **123 ms** `gemini-decision-2`), enquanto **latência E2E dentro do host OpenCode + ledger SQLite + `permission.assert`** permanece `[BLOQUEADO]` por falta de medição live no Pantheon. |
| **Cap de `rank` em JEV** | `07-memory-intelligence.md` cita cap de `~8 candidatos` (doc antiga). `02` e `10` verificam `beta.12`: **`8 → 20` candidatos** (`16` aceitos, `21` recusado). | O limite técnico em código foi elevado para **20**, porém `jev-field-validation-2026-11-05.md` alerta que qualidade de `winner+fit` **degrada acima de ~10 candidatos** em uma única pergunta (requer torneio), e `mode: "order"` segue travado em **4** por `JEV_DECISION_MAX_QUESTIONS = 4`. |
| **Roteamento PT-BR em `V0`** | `05` mediu **0/5 (0%)** nos 5 prompts alvo PT-BR (2/17 = 11,8% na amostra estendida). `10` mediu **4/8 (50%)** no seu subconjunto PT-BR (62,5% abstenção). | Consistente com a seleção de amostras: prompts com code-switching técnico/verbos infinitivos (`revisar`, `planejar`, `implementar`) passam; verbos conjugados/informais (`melhora`, `corrige`, `descobre`, `investiga`, `revisa`, `arruma`) **falham 100%**. |
| **IDs das hipóteses `H01–H10`** | `04`, `05`, `06`, `07` e `09` não receberam a lista canônica completa e marcaram IDs como `[BLOQUEADO]` ou usaram enunciados locais. | Reconciliado integralmente na tabela canônica de [`15-evidence-register.md`](file:///home/antigravity/ils15/pantheon-opencode/docs/research/intelligence-layer/15-evidence-register.md). |

---

## 2. Bugs e Regressões Confirmados entre Relatórios

| Severidade | Localização Exata | Problema Confirmado | Relatórios |
| --- | --- | --- | --- |
| **Crítica** | `src/pantheon/jev-risk-gate.ts:138` | `J1_ENFORCE_THRESHOLD_DEFAULT = 0.8` aplicado sobre escala ordinal `0..4` (`5` níveis), não `0..1`. Se `enforce` for ativado, **qualquer risco ≥ `low` (nível 1) bloqueia a ferramenta**. | `02` |
| **Alta** | `src/mcp/memory_mcp.py:488` | `_build_fts_query` não escapa aspas duplas `"`. Entradas como `pool" OR` lançam `sqlite3.OperationalError: unterminated string`. | `07` |
| **Alta** | `src/pantheon/native-memory-tools.ts:285-295`, `strategy-store.ts:1034-1125` | **Regressão V1→V2:** removeu `_STOPWORDS`, reduziu prefixo para `length >= 2` (`"por"*` casa `"portal"`), inverteu sinal BM25 (negativo bruto vs `-rank` positivo em V1) e omitiu `decay_days`. | `07` |
| **Alta** | `src/plugins/tui/src/decision-router-state.ts:276` | `applyDecisionRow` rejeita qualquer modelo `!== DECISION_KNOWN_MODELS[provider]`, impedindo selecionar `typesafe/jev-1.13` e `~typesafe/jev-latest` no TUI. | `02` |
| **Alta** | `local-decision-budget.ts` (ledger) | **43 holds mortos** congelaram **`$4,30` de `$5,00` (86% do teto mensal)** frente a apenas **`$0,0068`** gastos (0,14%). Principal risco financeiro real é indisponibilidade por hold preso. | `01`, `05`, `10`, `11` |
| **Alta** | `memory_mcp.py` & `native-memory-tools.ts` | Ausência de redação determinística de segredos (`sk-`, `ghp_`, `PRIVATE KEY`, `Bearer `) no write path; depende 100% da obediência do LLM. | `07` |
| **Média** | `scripts/install/decision-router-config.mjs:28-36, 641-647` & `native-decisions.ts:22-35` | Catálogo defasado: sem `jev-1.16` (LTSafe), `gemini-decision-1/2`, `gpt-6-luna-decision`. `provisionTypesafeHostProvider` reescreve `jev-1.14.0` → `jev-latest` silenciosamente. | `02`, `08` |
| **Média** | `src/plugin.ts:3072-3082` | `J1` não instancia `createJTelemetryMirror`, ao contrário de `J3` e `J4`. Registros futuros de write-scope de `J1` não irão para `.pantheon/logs/j-telemetry.jsonl`. | `01` |
| **Média** | `bench/results/j2-live-scorecard-2026-11-11.md` (e `11-04`, `11-05`) | Avaliam elenco legado de ~15 agentes; `-run1`/`-run2` são cópias byte-idênticas (não aumentam `N`); cabeçalhos `11-04`/`11-05` dizem "12 scenarios" com 16 linhas. | `05`, `10` |
| **Média** | `bench/results/cost-inventory-pre-stable-2026-11-07.md` | Erro aritmético de 10× (*40* vs **404,4** decisões/centavo) e contagens defasadas (`14→8` agentes, `22→26` skills, `0→10` `references/`). | `06`, `10`, `11` |
| **Baixa** | `ROADMAP.md:5`, `decision-premises.ts:76-80,120-125` | `ROADMAP.md` reporta `2.8.3 Stable` em `v2.10.0`. `PM-09` e `PM-16` seguem `'open'` apesar de `PROBE-F` medir 9/10 paths. `local-decision-turn.ts:199-201` chama `hasDelegationSignal` 2×. `boundedness: 2` tem polaridade contraintuitiva (D4). | `01`, `03`, `05` |

---

## 3. Propostas Rejeitadas ou Contestadas (Complexidade > Benefício)

| Proposta Rejeitada | Veredito | Justificativa Adversarial |
| --- | --- | --- |
| **Mutar `tools[]` a cada turno (H04 ingênua)** | **REJEITADO** | Invalida o prefixo KV-cache em Tier 2 (`prompt-cache-order.ts`). Em sessões de 10–30 turnos com `cache_read`, re-prefill de 15k–30k tok custa mais do que manter schemas compactos estáveis. `F5` falhou com `BLOCK`. Preferir poda por **sessão/role/fase** + compactação estática de schemas (`pantheon_step_ledger` ~1.285 tok). |
| **Reintroduzir `sqlite-vec` / `fastembed` / ChromaDB** | **REJEITADO** | Para `N ≤ 500`, `Float32Array` em memória faz busca exata 100% com zero deps nativas (500 × 512D = 1 MiB, 256k FLOPs). Extensões nativas e `fastembed` já quebraram CI (`#163`, `#165`) e foram removidos em `v1.6.0-beta.1`. |
| **Two-stage `embeddings + JEV` para os 7 especialistas** | **REJEITADO** | Catálogo de 7 delegáveis cabe em `~182 tok` JSON (`$0,000024`/call no JEV). Embeddings não resolvem o principal erro real (`plan database migration` → `demeter` em vez de `athena`, problema de **modo vs. domínio**). |
| **Roteamento *per-step* estilo `RouteLLM`** | **REJEITADO** | Trocar de modelo no meio de um loop agêntico destrói prompt caching e aumenta custo/latência efetivos (`08`). Só aplicar no início da sessão/subtarefa (`J3`). |
| **`~typesafe/jev-latest` em gates de produção** | **REJEITADO** | Quebra calibração de thresholds entre versões, não tem preço próprio fixo (enfraquece ledger fail-closed) e diverge temporariamente entre provedores. **`jev-1.16` LTSafe** (24 meses) elimina o argumento de usar alias. |
| **JEV como árbitro de MCP local gratuito** | **REJEITADO** | Economia negativa: pagar `$0,000011–$0,000054` + RTT de rede para filtrar chamada SQLite local de `1,2–1,4 ms` e `$0`. |
| **Reimplementar `P2b`, `P4` (em `context`), `P5`, `P6`, `P8` (atual), `P10`** | **REJEITADO** | `P2b` inalcançável (`PROBE-E`); `P8` inerte em 24/24 eventos (`PROBE-F`); `P4`/`P5`/`P6`/`P10` sem payload compatível no host e redundantes com `memory_search`, `pantheon_review_verdict` e `pantheon_jev_decide(verify)`. |
| **`jina-reranker-v3/v3.5` bundled localmente** | **REJEITADO** | Licença **CC-BY-NC-4.0** (incompatível com uso comercial sem licença paga da Elastic). Se reranker local for necessário no futuro, preferir `BGE` ou `Qwen3-Reranker` (Apache 2.0) sob `optionalDependencies`. |
| **Cache semântico em ações mutantes / auth** | **REJEITADO** | Risco crítico de falso positivo corrompendo estado ou burlando permissão. Permitir apenas cache exato (`hash`) e KV prefix cache. |

---

## 4. Checklist de Invariantes do Pantheon Preservados

- [x] **TDD & regressão:** Nenhuma alteração de produção sem testes cobrindo bugs corrigidos e eval sets determinísticos.
- [x] **Approval gates (L5):** Checkpoints PR13 distinct-principal e `j1-approvals.ts` (hash12 + TTL) intactos; nenhum modelo probabilístico aprova ações.
- [x] **Separação de responsabilidades:** `zeus` permanece excluído do auto-roteamento de especialistas; `execute.before` permanece a única *hard barrier*.
- [x] **Egress consent:** Único transporte de decisão via host OpenCode (`ctx.experimental.generate.decisions`) com consentimento explícito e `permission.assert('decision.egress')`.
- [x] **Orçamentos (budgets):** Ledger SQLite transacional preservado, com adição planejada de expiração/reconciliação automática de holds.
- [x] **Auditoria:** Espelho JSONL unificado (`.pantheon/logs/j-telemetry.jsonl`) estendido para `J1`; fim da telemetria apenas em memória para pontos ativos.
- [x] **Privacidade:** `J1` e `J3` continuam sem enviar prompts, paths ou segredos; redação determinística adicionada ao write path de `memory_store`.
- [x] **Fallback offline:** Toda camada L2/L3 degrada de forma segura para L0/L1 (`$0`, local) quando offline ou sem chave.
- [x] **KV-cache alignment:** Ordenação Tier 2 (`prompt-cache-order.ts`) preservada; poda de tools somente por sessão/role/fase.
- [x] **Zero autoridade de segurança para modelos probabilísticos:** Embeddings, JEV e LLM principal são estritamente consultivos/shadow em segurança, permissão e política (`policy-gates.ts`).
