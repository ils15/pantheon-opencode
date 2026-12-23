# 00 — Sumário Executivo: Camada de Inteligência do Pantheon (`v2.10.0`)

> **Repositório:** `ils15/pantheon-opencode` · **Commit:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`) · **Data:** `2026-12-22`
> **Síntese independente** dos relatórios `01`–`15`. Nenhum código de produção foi alterado.

>
> **Leitura histórica:** estes relatórios retratam a `v2.10.0`. O que mudou na `v2.11.0` está em [18](18-implementation-status.md). Preços, latências e índices de provedores são da data da pesquisa e não foram medidos no Pantheon, salvo onde marcado `[MEDIDO]`.

---

## 1. Matriz Final Consolidada

| OPERAÇÃO | MECANISMO ATUAL | MECANISMO RECOMENDADO | MODELO | CUSTO | LATÊNCIA | TOKENS ECONOMIZADOS | QUALIDADE | RISCO | EVIDÊNCIA | PRIORIDADE |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Segurança / Permissão (`execute.before`, `P8`)** | Hard barrier + `P8` inerte (`off`) | **L0** determinístico puro (`policy-gates` + `delegation-enforce`); remover `P8` inerte | Nenhum | `$0` | `<1 ms` | `0` | Máxima (determinística) | Baixo | `[MEDIDO]` PROBE-F | **P0** (limpeza) |
| **Risk Gate (`J1`)** | `jev-risk-gate.ts` (sem mirror; bug `0.8` em `0..4`) | **L3** shadow c/ escala `0..1`, mirror JSONL e `j1-approvals` (`hash12+TTL`) | `jev-1.16` | `$0,000011–0,000023`/call | `83–90 ms` *(ext.)* | `0` (segurança) | `[BLOQUEADO]` (0 reg. write) | Médio (se bug persistir) | `[CONFIRMADO]` bug L138 | **P0** (hotfix) |
| **Roteamento de Agentes (`P1`, local)** | `local-decision-agents.ts` (EN-only, `brontes` 39,5%) | **L1** PT/EN (`DOMAIN_LEXICON`) + **modo>domínio** + `multi_domain` → **L3** fallback se ambíguo | Nenhum → `jev-1.16` | `$0` (maioria) | `19 µs` → `90 ms` | Evita delegação errada (`~3,3–3,6k` tok) | EN `88,2%`; PT `0/5` → alvo `≥4/5` | Baixo | `[MEDIDO]` (`05`, `10`) | **P1** |
| **Seleção de Skills (`P2`, `skill_search`)** | `selectPantheonSkills()` sem `ctx.skill.list()`; `P2b` cancelado | **L1** conectado a `ctx.skill.list()` + **L3** Companion Noul p/ `host-skills` | Nenhum → `jev-1.16` | `$0` (maioria) | `16 µs` → `90 ms` | Evita skill desnecessária (`1,2–2,3k` tok) | Shortlist `89,7%` (26/29) | Baixo | `[MEDIDO]` (`06`, `10`) | **P1** |
| **Catálogo de Tools (`P11`)** | 38 tools V2 (`~9.023 tok`), `P11` shadow sem resposta | Compactação estática (`step-ledger`) + dedup MCP + poda **por sessão/role** (preserva KV-cache) | Nenhum | `$0` | `<1 ms` | `~835 tok` (`step-ledger`) + `~3–5k` bruto/role | Preserva `Core Floor` | Baixo (vs. alto por turno) | `[MEDIDO]` (`06`) | **P2** |
| **Memória (`memory_search`, `P4`)** | FTS5 V2 regredido (sem stopwords, `len>=2`) + bug `"` em V1 + sem redação | **L1** FTS5 limpo (PT+EN, `len>=4`, escape `"`, `decay_days`, redação) → **L2** `Float32Array`+RRF *pós `PM-18`* | Nenhum → `qwen3-embedding-8b` *(opt-in)* | `$0` → `$0,000005`/call | `1,4 ms` → `~100 ms` | Evita buscas/leituras redundantes | `0 hits` em PT→EN `[MEDIDO]` | Baixo (sem `sqlite-vec`) | `[MEDIDO]` (`07`) | **P0** (bug) / **P3** (L2) |
| **Escalation / Modelo (`J3`)** | `jev-escalation.ts` (shadow, 7 reg., trilhos locais) | **L0** trilhos locais + **L3** shadow até `≥20` amostras reais | `jev-1.16` | `$0,000011–0,000023`/call | `83–90 ms` *(ext.)* | Reduz custo L4 em tarefas fáceis | `[HIPÓTESE]` (7 reg.) | Médio (falso downgrade) | `[CONFIRMADO]` (`01`, `09`) | **P2** (shadow) |
| **Review / Verify (`J4`, `verify`)** | `jev-quality-score.ts` + `jev-rank-verify.ts` (`jev-1.13/1.14`) | **L3** `jev-1.16` com `probabilities` + Companion Noul (`gemini-decision-2` opcional p/ crítico) | `jev-1.16` / `gemini-decision-2` | `$0,000023–0,000054`/call | `83–123 ms` *(ext.)* | `0` (qualidade) | `jev-1.16` AA **73**; `gemini-d2` **79** | Baixo (advisory) | `[MEDIDO]` (`02`, `08`) | **P1** (migrar) |
| **Loop Guard / Erros / Retry (`P7`, watchdog)** | `goal-loop-runner` + `P7` (off, sem reset) + regex isolado | **L0** centralizado: taxonomia de erros + FSM retry/escalate + reset `P7` + ondas paralelas | Nenhum | `$0` | `<1 ms` | Elimina retries `401`/`403` e loops | Alta | Baixo | `[CONFIRMADO]` (`03`, `09`) | **P2** |
| **Compactação (`P9`)** | `P9` shadow sem candidatos (`system.absent`) | **L0** gatilho por pressão de tokens/fronteira segura (pós `PM-04`) | Nenhum | `$0` | `<1 ms` | Evita quebrar KV-cache cedo | `[BLOQUEADO]` (`PM-04`) | Baixo | `[MEDIDO]` (`03`, `09`) | **P3** |
| **TUI & Ledger (`decision-router-state`, budget)** | Bug `L276`; holds congelam 86% (`$4,30`/`$5,00`) | Fix validação TUI + TTL/cleanup de holds + migração `jev-1.16` | — | `$0` | — | Evita indisponibilidade operacional | Alta | Baixo | `[CONFIRMADO]` (`02`, `11`) | **P0** |

---

## 2. Atual vs. Proposto

```mermaid
flowchart LR
    subgraph A["Hoje (v2.10.0)"]
        A1["Série P (7 wired, efêmera)\n+ Série J (jev-1.13/1.14)\n+ bugs J1 / TUI / FTS5 / holds"]
    end
    subgraph B["Proposto (L0–L5)"]
        B1["L0 Segurança & FSM ($0)"] --> B2["L1 Heurística PT/EN & FTS5 ($0)"]
        B2 --> B3["L2 Embeddings Float32Array\n(opt-in pós PM-18)"]
        B2 --> B4["L3 JEV 1.16 LTSafe\n(Companion Noul + prob.)"]
        B3 --> B4 --> B5["L4 LLM Principal\n(KV-cache estável)"] --> B6["L5 Aprovação Humana"]
    end
    A -->|"Fases 0–4"| B
```

### Comparação dos 3 Cenários

| Cenário | Custo Extra (10k calls L3) | Deps Novas | Offline | Recomendação |
| --- | --- | --- | --- | --- |
| **1. 100% Local** (L0+L1+L4+L5) | **`$0,00`** | Zero | 100% | **Baseline obrigatório imediato** (Fases 0–2) |
| **2. Híbrido** (+L2 opt-in + L3 `jev-1.16`) | **`$0,11–$0,23`** (+`$0,05–0,11` L2) | Zero | Fallback p/ Cenário 1 | **Padrão recomendado de produção** (Fases 1–3) |
| **3. Adaptativo** (+`J3` + `reasoning effort`) | **`~$0,04–$0,12`** (L3 na cauda) | Zero | Fallback p/ Cenário 1 | **Fase 4** (após ≥20 amostras shadow `J1`/`J3`) |

---

## 3. Respostas Diretas às 7 Perguntas Finais

1. **O que conseguimos fazer hoje?**
   Corrigir imediatamente (custo `$0`) os bugs de `J1` (`jev-risk-gate.ts:138`), TUI (`decision-router-state.ts:276`), escape de aspas (`memory_mcp.py:488`), regressão FTS5 V2, mirror JSONL de `J1`, expiração de holds do ledger e redação de segredos; unificar `DOMAIN_LEXICON` PT-BR/EN com precedência modo > domínio; conectar `ctx.skill.list()`; compactar `pantheon_step_ledger` (`~1.285 tok`); e migrar para `jev-1.16` LTSafe antes da depreciação de `1.13`/`1.14`.

2. **O que estamos subutilizando?**
   A própria API nativa do JEV (travada em 4 perguntas / 32 opções, descartando `probabilities` e `legend`, sem Companion Noul); o `DOMAIN_LEXICON` já existente em `local-decision-turn.ts`; `ctx.skill.list()` (ramo `draft` sem caller); a superfície `J3` (`jev-escalation.ts`, só 7 registros); `computeWaves()` + `file-leases.ts` para paralelização; e os blocos determinísticos já prontos (`goal-loop-runner`, `review-lenses`, `swarm-watchdog`).

3. **O que vale a pena construir?**
   (a) Cascata **L0 → L1 → L2 (condicional) → L3 (`jev-1.16`) → L4 → L5**; (b) taxonomia central de erros + FSM de retry/escalate + stale context por hash; (c) compactação estática de schemas e poda de `tools[]` **por sessão/role/fase**; (d) novo scorecard live `v2.10.0` (8 agentes / 26 skills, PT-BR + EN, latência E2E); e (e) experimento isolado `PM-18` com `Float32Array` + `RRF(k=60)`.

4. **O que devemos eliminar?**
   Adaptadores/código morto (`recommendLocalDecision()`, `P8` inerte, `session.idle`/`session.compacted`), o rewrite silencioso `jev-1.14.0 → jev-latest`, uso de `~typesafe/jev-latest` em gates de produção, duplicação de schemas entre tools nativas V2 e MCP Node, reintrodução de `sqlite-vec`/`fastembed`/ChromaDB, `P2b` em `skill.transform`, mutação de `tools[]` por micro-turno, roteamento *per-step* estilo `RouteLLM` e qualquer chamada JEV arbitrando MCP local gratuito.

5. **Qual modelo utilizar para cada microdecisão?**
   - **Segurança, erros, retry, loop, stale context, review lens, paralelização:** **nenhum** (L0 determinístico, `$0`).
   - **Roteamento de agentes, skills e busca de memória (baseline):** **nenhum** (L1 PT/EN + FTS5 limpo, `$0`).
   - **Desempate de delegação/skills, `J1`, `J3`, `J4`, `verify`:** **`jev-1.16` LTSafe** (`$0,021/M` até `2026-12-31`, `$0,042/M` após; AA Index 73, `83 ms`).
   - **Decisões críticas / multimodais / contexto longo (256K) de baixo volume:** **`gemini-decision-2`** (`$0,10/M`; AA Index 79, `123 ms`).
   - **Embeddings (apenas se `PM-18` passar):** **`qwen3-embedding-8b`** (`$0,01/M`, MRL 512D) ou **`text-embedding-3-small`** (`$0,02/M`, MRL 512D) via adapter único (`H09`).

6. **Quanto realmente podemos economizar?**
   - **Camada JEV é praticamente gratuita:** `$0,0068` em 275 decisões reais (**404,4 decisões por centavo**, e não 40). Com `jev-1.16`, 10.000 decisões de 540 tok custam **`$0,11`** (promo) → **`$0,23`** (regular).
   - **Onde está a economia real:** evitar 1 delegação redundante `Zeus → especialista` economiza **`3.334–3.626 tok`** no 1º request (e derruba wall time de `23,7 s → 9,2 s` em `gpt-6-luna`); evitar 1 skill pesada economiza **`1.235–2.323 tok`**; compactar `pantheon_step_ledger` corta **`~835 tok` fixos**; poda por sessão/role pode cortar **`~4.500–5.500 tok` brutos** (se validada com `cache_read`). O maior risco financeiro **não** é preço por token — é **hold congelado** no ledger (`$4,30`/`$5,00`).

7. **Qual deve ser o próximo experimento do Pantheon?**
   Após aplicar os hotfixes da **Fase 0** e migrar para **`jev-1.16`** (antes de `2026-12-31` se quiser capturar o preço promo), executar em sequência: **(1)** o novo **Scorecard J2 Live `v2.10.0`** (8 agentes / 26 skills, PT-BR + EN, medindo latência P50/P95 E2E do host e custo faturado) e **(2)** o experimento offline **`PM-18` (`Exp-2`)** comparando **BM25 limpo vs. `qwen3-embedding-8b` (`Float32Array` MRL 512D + `RRF`)** em 200 memórias bilíngues / 50 queries.
