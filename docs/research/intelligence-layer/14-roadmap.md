# 14 — Roadmap Sequenciado da Camada de Inteligência

> **Repositório:** `ils15/pantheon-opencode` · **Base:** `v2.10.0` (`76c355b1`)
> **Princípio:** Corrigir bugs reais e alavancas determinísticas de custo `$0` antes de expandir IA paga ou embeddings. Cada fase possui critérios de aceitação objetivos e preserva os invariantes auditados em [`13-independent-review.md`](file:///home/antigravity/ils15/pantheon-opencode/docs/research/intelligence-layer/13-independent-review.md).

---

## Fase 0 — Hotfixes & Bugs Críticos (Imediato · `$0` · Zero risco de arquitetura)

| Item | Arquivo(s) Alvo | Ação | Critério de Aceitação |
| --- | --- | --- | --- |
| **0.1 Corrigir escala `J1`** | `src/pantheon/jev-risk-gate.ts:138` | Normalizar `score / (levels - 1)` ou ajustar `J1_ENFORCE_THRESHOLD_DEFAULT` para escala `0..4`. | Teste unitário confirma que nível `1` (`low`) não dispara bloqueio em `enforce` e nível `4` dispara. |
| **0.2 Corrigir bug do TUI** | `src/plugins/tui/src/decision-router-state.ts:276` | Validar seleção contra lista completa de modelos permitidos por provedor (não apenas `DECISION_KNOWN_MODELS[provider]`). | Seleção de `jev-1.13`, `jev-1.14`, `jev-1.16` e `~typesafe/jev-latest` persiste no TUI. |
| **0.3 Escape de aspas FTS5** | `src/mcp/memory_mcp.py:488` | Escapar `"` em `_build_fts_query` (dobrar `""` ou remover antes de citar). | Queries `pool" OR`, `PostgreSQL "pool`, `a"b` não lançam `OperationalError`. |
| **0.4 Redação de segredos** | `src/mcp/memory_mcp.py`, `src/pantheon/native-memory-tools.ts` | Guard determinístico antes do `INSERT` para `sk-`, `ghp_`, `PRIVATE KEY`, `Bearer `. | Teste de write com segredo simulado bloqueia ou redige antes de persistir no SQLite. |
| **0.5 Mirror JSONL em `J1`** | `src/plugin.ts:3072-3082` | Instanciar `createJTelemetryMirror` em `J1` (paridade com `J3` e `J4`). | Eventos `J1` write-scope aparecem em `.pantheon/logs/j-telemetry.jsonl`. |
| **0.6 TTL/cleanup de holds** | `src/pantheon/local-decision-budget.ts` | Adicionar expiração/liberação segura de holds órfãos de sessões encerradas. | Nenhum hold abandonado retém quota após janela configurada (evita 86% freeze). |
| **0.7 Higiene documental** | `ROADMAP.md:5`, `src/pantheon/decision-premises.ts`, `bench/results/cost-inventory-pre-stable-2026-11-07.md` | Atualizar versão para `v2.10.0`, atualizar status de `PM-09`/`PM-16` com referência a `PROBE-F`, corrigir `40 → 404,4` decisões/centavo e contagens (`8` agentes, `26` skills). | Drift documental zerado. |

---

## Fase 1 — JEV 1.16 LTSafe + Catálogo OpenCode Go + Heurística PT-BR (Urgente — antes de `2026-12-31` / depreciação `1.13`/`1.14`)

| Item | Arquivo(s) Alvo | Ação | Critério de Aceitação |
| --- | --- | --- | --- |
| **1.1 Migrar para `jev-1.16` LTSafe** | `scripts/install/decision-router-config.mjs`, `src/pantheon/native-decisions.ts` | Adicionar `jev-1.16` (`typesafe/jev-1.16`) como default pinado; incluir `gemini-decision-2` e `gpt-6-luna-decision` como opções; remover rewrite implícito `jev-1.14.0 → jev-latest` (`L641-647`). | Default aponta para `jev-1.16`; `~typesafe/jev-latest` apenas para benchmark/exploração. |
| **1.2 Expor capacidades nativas JEV** | `src/pantheon/jev-decisions.ts`, `src/pantheon/jev-rank-verify.ts` | Reter `probabilities` e `legend` em `consumeJevDecisionResult`; substituir `"none"` dentro de `choice` por **Companion Noul** (`any_fits`) em `skills`/`delegation`; elevar `JEV_DECISION_MAX_QUESTIONS` de `4` para permitir `order` maior (validado contra `@opencode/plugin`). | Testes de contrato passam; `probabilities` disponível para thresholds calibrados. |
| **1.3 Heurística PT-BR & modo>domínio** | `src/pantheon/local-decision-agents.ts`, `src/pantheon/local-decision-turn.ts` | Unificar `DOMAIN_LEXICON` (eliminar chamada duplicada de `hasDelegationSignal`); adicionar verbos conjugados PT-BR/EN (`melhor\w*`, `corrig\w*`, `descobr\w*`, `investig\w*`, `revis\w*`, `arrum\w*`, `cri\w*`, `improve`, `set`); precedência **modo > domínio** (`plan`/`investigate`/`review`); retornar **lista `multi_domain`** em vez de vencedor único silencioso. | Acerto nos 5 prompts alvo PT-BR sobe de **0/5** para **≥ 4/5**; `plan database migration` → `athena`; compostos retornam ambos os domínios. |
| **1.4 Conectar `ctx.skill.list()`** | `src/pantheon/decision-prompt-surface.ts`, `src/pantheon/local-decision-skills.ts` | Passar skills instaladas/host no ramo `draft` para eliminar cegueira a `host-skills` (`a4-prefilter-host-skill-gap`). | `selectPantheonSkills` enxerga skills de projeto/host em teste integrado. |

---

## Fase 2 — Memória FTS5 Limpa, Quick Wins L0 e Dieta Estática de Tool-Schemas (`$0` · Compatível com KV-Cache)

| Item | Arquivo(s) Alvo | Ação | Critério de Aceitação |
| --- | --- | --- | --- |
| **2.1 Paridade FTS5 V1→V2** | `src/pantheon/native-memory-tools.ts`, `src/pantheon/strategy-store.ts` | Portar `_STOPWORDS` (EN + PT-BR), `_MIN_PREFIX_LEN = 4`, escape `"`, score positivo consistente e `decay_days` opcional (default `None` p/ ADRs, 60–90d p/ fatos operacionais). | `"por"*` não casa mais com `"portal"`; `Exp-1` (200 memórias / 50 queries) reduz falsos positivos a ~0 sem regressão em `EN exact`. |
| **2.2 Compactação estática de schemas** | `src/pantheon/step-ledger.ts`, `src/pantheon/native-memory-tools.ts`, `src/mcp/pantheon-mcp-server.mjs` | Reduzir `pantheon_step_ledger` (`~1.285 tok` → `<450 tok`) e eliminar duplicação de schemas entre tools nativas V2 e MCP Node (`memory_*`, `context_*`, `goal_*`). | Economia bruta permanente no `tools[]` inicial sem mutação por turno (KV-cache Tier 2 intacto). |
| **2.3 Poda de tools por sessão/role** | `src/plugin.ts`, `src/pantheon/tools.ts` | Definir `Core Floor` obrigatório + pacotes estáticos por agente (`apollo` read-only, `aphrodite`, `demeter`, etc.) aplicados **na criação da sessão/subagente**, nunca por micro-turno. | Medição *live* com `usage.input_tokens` e `cache_read` confirma economia líquida real. |
| **2.4 Quick Wins Determinísticos (Onda 1)** | `src/pantheon/swarm-watchdog.ts`, `themis-reflex.ts`, `goal-loop-runner.ts`, `p7-loop.ts`, `step-dependencies.ts`, `file-leases.ts`, `model-overrides.ts`, `review-lenses.ts` | Extrair taxonomia central de erros (#16) + FSM retry/escalate (#17); unificar loop guard + reset de `P7` (#12, fechar `PM-17`); stale context por hash (#18); sugestão de ondas paralelas disjuntas (#21); `reasoning effort` por tiers (#8); `design` lens condicional mantendo `security` sempre ativa (#14). | Zero retries em `401`/`403`; testes unitários cobrem todas as FSMs. |
| **2.5 Remoção/limpeza de código morto** | `src/pantheon/local-decision-router.ts`, `p1-agent.ts`, `p2-skill.ts`, `p8-guardrail.ts`, `plugin.ts:1994-2004` | Remover ou isolar `recommendLocalDecision()` (0 callers), `P8` inerte, e hooks mortos `session.idle`/`session.compacted` (0/11 em PROBE-C). | Menos ruído e overhead de `structuredClone` no hot-path. |

---

## Fase 3 — Shadow Mode Live Evals & Experimento `PM-18` (Embeddings Opt-In)

| Item | Escopo / Artefato | Critério de Aceitação |
| --- | --- | --- |
| **3.1 Novo Scorecard J2 Live (`v2.10.0`)** | Novo `bench/results/j2-live-scorecard-v210.md` | Rodar sobre os **8 agentes canônicos / 26 skills** com `jev-1.16` (e comparar com `gemini-decision-2` / `jev-1.14`). Incluir casos PT-BR informais, typos, negação (`sem alterar`), modo vs. domínio e compostos. Registrar **latência P50/P95 E2E** e custo faturado. Sem arquivos `-run1`/`-run2` duplicados. |
| **3.2 Coletar baseline shadow `J1`/`J3`** | `.pantheon/logs/j-telemetry.jsonl` | Atingir **`≥ 20` eventos write-scope em `J1`** e **`≥ 20` dispatches em `J3`**. Adicionar features estruturais seguras em `J1`/`J3` (sem segredos/prompts) se o sinal por hash colapsar. |
| **3.3 Experimento offline `PM-18` (`Exp-2`)** | Script de benchmark isolado (sem tocar bundle) | Comparar **BM25 limpo** vs **`qwen3-embedding-8b`** (`$0,01/M`, MRL 512D) e **`text-embedding-3-small`** (`$0,02/M`, MRL 512D) sobre **`Float32Array` exato + `RRF(k=60)`** em 200 memórias bilíngues / 50 queries. **Aceitar L2 somente se `Recall@5` subir ≥ +0,30 em PT→EN e sinônimos** com orçamento de latência aprovado. |

---

## Fase 4 — Cascata Adaptativa (Condicional à Fase 3)

1. **Ativar `L2` via adapter único (`H09`)** em `memory_search` **somente se `Exp-2` passar**, opt-in, `BLOB` versionado por `(model_id, dim)`, fallback automático para BM25 offline.
2. **Ativar `J3` (`model-by-difficulty`)** e `L3` fallback seletivo (`V6`) **somente se** a Fase 3 comprovar baixa taxa de falso downgrade e economia líquida positiva após `cache_read`.
3. **Recalibrar `J1 enforce`** (com `j1-approvals.ts` hash12+TTL) apenas após `≥ 20` registros write-scope auditados e escala `0..1` validada.
4. **Exp-3 end-to-end com LLM** (braços: sem memória vs. BM25 limpo vs. Híbrido RRF) para fechar validação causal de `H05`.
