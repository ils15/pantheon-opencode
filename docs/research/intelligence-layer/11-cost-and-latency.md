# 11 — Economia de Custo, Tokens e Latência (SWARM 09)

> **Repositório:** `ils15/pantheon-opencode`
> **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
> **Data:** `2026-12-22`
> **Escopo:** Separação rigorosa entre (A) **uso real medido** nos ledgers/artefatos em `bench/results/` e (B) **matemática de preço e break-even** usando a tabela OpenCode Go / Console verificada. Zero chamadas a APIs pagas nesta sessão.

## Legenda epistêmica

- `[CONFIRMADO]` — Dado verificado diretamente em ledger/artefato versionado ou no código em `76c355b`.
- `[MEDIDO]` — Latência ou contagem medida localmente nesta sessão (Node `v22.23.5`, offline).
- `[HIPÓTESE]` — Cálculo de break-even, projeção de volume ou estimativa ainda não observada em produção.
- `[REFUTADO]` — Premissa econômica ou de latência contradita pelos dados.
- `[BLOQUEADO]` — Benchmark de custo/latência em API paga indisponível sem credenciais.

---

## 1. Uso Real Medido (NÃO estimativas)

### 1.1 Ledger Jev e chamadas live registradas `[CONFIRMADO]`

| Fonte | Data | Rota / Modelo | Amostra | Custo total | Custo médio / chamada | Tokens observados | Nota de auditoria |
|---|---|---|---:|---:|---:|---|---|
| [`cost-inventory-pre-stable-2026-11-07.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/cost-inventory-pre-stable-2026-11-07.md) | 2026-11-07 | Ledger Jev reconciliado (nov/2026) | 275 decisões | **`$0.0068`** | **`$0.00002473`** | Não discriminado | **Correção:** o texto original diz *"40 decisões por centavo"*. Cálculo exato: `$0.01 / ($0.0068 / 275) =` **404,4 decisões por centavo** (erro de fator 10× no original). |
| [`j2-live-scorecard-2026-11-10.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j2-live-scorecard-2026-11-10.md) | 2026-11-10 | `opencode/jev-1.13` | 16 decisões | `$0.000381` | `$0.00002381` | ~567 tok implícitos a `$0.042/M` | Smoke test de 1 rodada. |
| [`j2-live-scorecard-2026-11-11.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j2-live-scorecard-2026-11-11.md) | 2026-11-11 | `openrouter/typesafe/jev-1.13` | 16 decisões | **`$0.000381066`** | **`$0.000023817`** | ~567 tok implícitos a `$0.042/M` | `-run1` e `-run2` são idênticos ao arquivo base. |
| [`jev-field-validation-2026-11-05.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-field-validation-2026-11-05.md) (re-teste N4) | 2026-11-05 | OpenRouter `typesafe/jev-1.13` | 1 decisão | **`$0.000017136`** | `$0.000017136` | **408 in + 132 out = 540 tok** | `frozen: false`; reconciliado. |
| [`jev-field-validation-2026-11-05.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-field-validation-2026-11-05.md) (skill E2E) | 2026-11-05 | OpenRouter `typesafe/jev-1.13` | 1 decisão | **`$0.000018`** | `$0.000018` | Não reportado | `pdf-processing-pro`, conf `0.49`. |
| [`j2-live-scorecard-2026-11-04.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j2-live-scorecard-2026-11-04.md) e `11-05` | 2026-11-04/05 | `openrouter/typesafe/jev-1.13` | 16 × 2 | `$0.000000` | `$0` (reportado) | Não reportado | **Gap de telemetria:** OpenRouter não populava o campo `cost` para esse modelo. Não significa custo zero real. |

### 1.2 Risco operacional medido: congelamento de budget por *holds* mortos `[CONFIRMADO]`

Em [`jev-field-validation-2026-11-05.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-field-validation-2026-11-05.md):
- **43 holds não reconciliados** congelaram **`$4.30` de um teto mensal de `$5.00` (86% do orçamento!)** mesmo com gasto real acumulado de apenas **`$0.0068`** (0,14% do teto!).
- Causa: 33 holds de `openrouter` (build antigo `beta.4`) + 10 fósseis `jev-free` (`$1.00` liberados no schema v4).
- **Lição econômica:** o principal risco financeiro de Jev **não** é o preço por token, e sim **indisponibilidade por reserva/hold preso**.

### 1.3 Custos fixos e sob demanda de tokens no prompt do agente `[CONFIRMADO]`

| Camada | Artefato / Fonte | Quantidade medida | Caráter |
|---|---|---:|---|
| Tier 1 — Descoberta (frontmatter completo, pré-stable) | `cost-inventory-pre-stable-2026-11-07.md` | **~1.282 tok** (666 skills + 616 agentes; 22 skills / 14 agentes) | Fixo por sessão |
| Catálogo compacto de decisão (`v2.10.0`) | `pantheon-decision-catalog.ts` (`chars/4`) `[MEDIDO]` | **~450 tok** (108 tok agentes + 342 tok skills; 8 agentes / 26 skills) | Por chamada `pantheon_jev_decide` |
| Tier 2 — Corpo de `SKILL.md` (todas 22 skills) | `cost-inventory-pre-stable-2026-11-07.md` | **17.171 tok** (teto teórico; real 2–4 skills ≈ 1–3k tok) | Sob ativação |
| Maiores skills individuais | idem | `auto-continue` **2.656**, `visual-review-pipeline` **1.858**, `tdd-with-agents` **1.462**, `memory-bank` **1.395**, `session-goal` **1.090** | Sob ativação |
| Economia de 1º request — F5 (`glm-5.3-flash`) | `f5-prompt-diet-2026-10-15-followup.md` | **−1.693 tok** (−10,36%: 16.337 → 14.644) | Por sessão root |
| Economia de 1º request — Rota direta Talos vs Zeus | `beta10-final-integration-followup-2026-10-15.md` | **−3.334 tok** (−25,6%: 13.009 → 9.675) | Por tarefa simples |
| Economia de 1º request — Rota direta (`gpt-6-luna`) | `harness-route-zeus-vs-talos-review-20261027.md` | **−3.626 tok** (−32,5%: 11.151 → 7.525) | Por tarefa simples |

---

## 2. Tabela de Preços Verificada e Projeção de Volume `[HIPÓTESE]`

Base de referência por chamada de decisão: **540 tokens** (`408 input + 132 output`, exatamente a chamada real medida no re-teste N4 em `2026-11-05`). Para comparação linear, inclui-se também a coluna de **1.000 tokens/chamada**.

> **Nota sobre preços:** OpenCode Go / Console verificados. A promoção de `jev-1.16` a `$0.021/M` expira em **`2026-12-31`** (9 dias a partir de `2026-12-22`).

| Modelo | Preço ($/1M tok) | Custo / call (540 tok) | Custo / call (1.000 tok) | 1.000 calls/mês (540 tok) | 10.000 calls/mês (540 tok) | 100.000 calls/mês (540 tok) | Status |
|---|---:|---:|---:|---:|---:|---:|---|
| **`jev-1.13-free`** | `$0.000` | `$0.000000` | `$0.000000` | `$0.0000` | `$0.0000` | `$0.000` | `[CONFIRMADO]` (preço) |
| **`qwen3-embedding-8b`** | `$0.010` | `$0.000005` | `$0.000010` | `$0.0054` | `$0.0540` | `$0.540` | `[HIPÓTESE]` (sem bench live) |
| **`text-embedding-3-small`** | `$0.020` | `$0.000011` | `$0.000020` | `$0.0108` | `$0.1080` | `$1.080` | `[HIPÓTESE]` (sem bench live) |
| **`jev-1.16` (promo até 2026-12-31)** | **`$0.021`** | **`$0.000011`** | `$0.000021` | **`$0.0113`** | **`$0.1134`** | **`$1.134`** | `[HIPÓTESE]` (promo temporária) |
| **`jev-1.14`** | **`$0.042`** | **`$0.000023`** | `$0.000042` | **`$0.0227`** | **`$0.2268`** | **`$2.268`** | `[HIPÓTESE]` (custo real ledger `jev-1.13` ≈ `$0.0000247`) |
| **`gemini-decision-1/2`** | `$0.100` | `$0.000054` | `$0.000100` | `$0.0540` | `$0.5400` | `$5.400` | `[BLOQUEADO]` (sem bench) |
| **`gpt-6-luna-decision`** | `$0.100` | `$0.000054` | `$0.000100` | `$0.0540` | `$0.5400` | `$5.400` | `[BLOQUEADO]` (sem bench) |
| **`gemini-embedding-2`** | `$0.200` | `$0.000108` | `$0.000200` | `$0.1080` | `$1.0800` | `$10.800` | `[BLOQUEADO]` (sem bench) |

**Verificação cruzada de tokens implícitos:**
- No scorecard [`j2-live-scorecard-2026-11-11.md`](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j2-live-scorecard-2026-11-11.md), a média foi `$0.000023817`/chamada.
- A `$0.042/M` isso corresponde a **567,1 tokens/chamada** — coerente com os **540 tokens** (`408 in + 132 out`) medidos no re-teste N4!
- A `$0.021/M` corresponderia a 1.134,1 tokens/chamada (incompatível com o tamanho real do preset `delegation`).

---

## 3. Análise de Break-Even (Matemática Pura vs. Uso Medido) `[HIPÓTESE]`

A pergunta econômica central é: **quantos tokens de input do LLM principal (`P_main`, em `$/1M tok`) uma chamada de decisão de 540 tokens precisa economizar para se pagar?**

Fórmula:
$$N_{\text{break-even}} = \frac{540 \times P_{\text{decisão}}}{P_{\text{main}}}$$

| Modelo de decisão (540 tok) | Custo / call | `P_main = $0.10/M` | `P_main = $0.25/M` | `P_main = $0.50/M` | `P_main = $1.00/M` | `P_main = $3.00/M` |
|---|---:|---:|---:|---:|---:|---:|
| **`jev-1.16` promo (`$0.021/M`)** | `$0.0000113` | **113,4 tok** | **45,4 tok** | **22,7 tok** | **11,3 tok** | **3,8 tok** |
| **`jev-1.14` (`$0.042/M`)** | `$0.0000227` | **226,8 tok** | **90,7 tok** | **45,4 tok** | **22,7 tok** | **7,6 tok** |
| **`gemini-decision-1/2` / `gpt-6-luna-decision` (`$0.10/M`)** | `$0.0000540` | **540,0 tok** | **216,0 tok** | **108,0 tok** | **54,0 tok** | **18,0 tok** |

### Interpretação prática (comparando com economias medidas)

1. **Evitar 1 skill desnecessária** (ex.: `auto-continue` = **2.656 tok** ou `tdd-with-agents` = **1.462 tok**): paga **12× a 699×** uma chamada `jev-1.14` dependendo de `P_main`. `[HIPÓTESE]` sobre o preço de `P_main`, mas os tamanhos de skill são `[CONFIRMADO]`.
2. **Evitar 1 delegação `Zeus → especialista` redundante** em tarefa simples (**−3.334 a −3.626 tok** só no 1º request): paga **15× a 477×** o custo da chamada de decisão.
3. **Jev como árbitro de MCP local gratuito** (já avaliado em `jev-field-validation-2026-11-05.md`): **economia negativa** — pagar `$0.000011–$0.000054` + latência de rede para filtrar uma chamada SQLite de **1,2 ms** e **$0** não se paga. `[CONFIRMADO]`

---

## 4. Hierarquia Real de Latência

| Camada | Operação | Mediana / p50 | p90 / p95 | p99 / Max | Tag |
|---|---|---:|---:|---:|---|
| **Local em memória (JS/TS)** | `selectPantheonSkills` (26 skills, 10k iters, Node v22) | **15,91 µs** | **22,99 µs** (p95) | 65,04 µs (p99) / 0,48 ms (max) | `[MEDIDO]` |
| **Local em memória (JS/TS)** | `recommendLocalDecisionAgent` (8 agentes, 10k iters, Node v22) | **19,33 µs** | **29,07 µs** (p95) | 78,83 µs (p99) / 2,10 ms (max) | `[MEDIDO]` |
| **Local SQLite (MCP warmed)** | `context_get` / `memory_recall` / `memory_search` (`n=12`) | **1,04–1,38 ms** | **1,43–2,24 ms** (p90) | 1,48–2,64 ms (max) | `[CONFIRMADO]` |
| **Local SQLite (MCP write)** | `memory_store` / `context_save` (`n=10–12`) | **8,24–8,38 ms** | **8,57–8,88 ms** (p90) | 8,63–25,86 ms (max) | `[CONFIRMADO]` |
| **Startup de processo MCP** | `persistence` / `memory` init (`n=1`) | **674 ms / 1.284 ms** | — | — | `[CONFIRMADO]` |
| **Rede + decisão tipada** | `jev-1.13 / 1.14 / 1.16` / `gemini-decision` / `gpt-6-luna-decision` | *Não medida* | *Não medida* | Timeout harness: 60 ms (teste) | `[BLOQUEADO]` |
| **LLM principal (rota direta)** | Talos direto (`gpt-6-luna`, tarefa 1 arquivo, `n=4`) | **9,2 s** | **10,6 s** (p80) | — | `[CONFIRMADO]` |
| **LLM principal (delegada)** | Zeus → especialista (`gpt-6-luna`, `n=4`) | **23,7 s** | **31,3 s** (p80) | 1 run falha: **846,5 s** | `[CONFIRMADO]` |
| **LLM principal (delegada)** | Zeus → Talos (`glm-5.3-flash`, Beta10 follow-up, `n=5`) | **69,2 s** | **71,6 s** (p80) | 100,7 s (max) | `[CONFIRMADO]` |
| **Sessão longa multi-agente** | CLI root Zeus + Aphrodite + Themis (Vasco, `n=1`) | **3.484,2 s** | — | — | `[CONFIRMADO]` |

### Conclusão de latência (ordem de magnitude)

1. A diferença entre `V0` (**~19 µs**) e `SQLite FTS5` (**~1,4 ms**) é de **~70×**, mas ambos são **desprezíveis (<0,02%)** frente a uma única rodada do LLM principal (**9,2–69,2 s**). `[MEDIDO]` / `[CONFIRMADO]`
2. O gargalo real de latência **não é** a camada de decisão local nem o MCP local: são **round-trips seriais de `subagent`**, espera de `question` (114,4 s medido no Vasco) e chamadas LLM redundantes. `[CONFIRMADO]`
3. `F5` e `Beta10` **refutaram** que enxugar o prompt do root reduza wall time de forma confiável (`83,3 → 105,0 s` e `69,2 → 68,7 s`). `[REFUTADO]`

---

## 5. Limitações e Próximos Passos Desbloqueáveis

- `[BLOQUEADO]` Medir p50/p95 de latência e custo real faturado para `jev-1.16` (antes de `2026-12-31`), `jev-1.14`, `gemini-decision-1/2`, `gpt-6-luna-decision` e embeddings (`qwen3-embedding-8b`, `text-embedding-3-small`, `gemini-embedding-2`) no catálogo `v2.10.0` (8 agentes / 26 skills).
- `[CONFIRMADO]` Para o caminho **$0**, a alavanca imediata de maior retorno é **expandir `ACTION_TOKENS` / keywords PT-BR em `V0`**, que hoje derruba acurácia de agentes de **88,2% (EN)** para **50,0% (PT-BR)** com custo zero e latência de **19 µs**.
- `[CONFIRMADO]` Em arquitetura híbrida (`V6`), **nunca** use chamada paga de decisão para arbitrar MCP local gratuito; reserve o modelo de decisão para (a) fallback quando `V0` retorna `NO_LOCAL_MATCH` / `NO_DELEGATION_SIGNAL` / `AMBIGUOUS_CANDIDATE`, (b) skills externas do host (`host-skills`) e (c) risco de exfiltração write-scope (J1) ou evitação de subagent caro (J3).
