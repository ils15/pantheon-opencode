# 12 — Arquitetura Proposta da Camada de Inteligência (L0–L5)

> **Repositório:** `ils15/pantheon-opencode` · **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
> **Base:** Consolidação independente dos relatórios `01`–`11`. Nenhum código de produção foi alterado.

---

## 1. Visão Geral: Camadas L0–L5

A arquitetura proposta organiza a camada de inteligência do Pantheon em **6 níveis estritamente ordenados por autoridade, custo e determinismo**, eliminando a duplicação observada hoje entre a série `P` (offline/shadow/efêmera) e a série `J` (JEV via host OpenCode).

| Camada | Nome | Mecanismo | Latência típica | Custo | Autoridade |
| --- | --- | --- | --- | --- | --- |
| **L0** | Determinístico & Segurança | `tool.execute.before`, `policy-gates.ts`, `delegation-enforce.ts`, `edit-guardrails.ts`, classificador de erros, FSM retry/escalate, circuit breakers de loop (`goal-loop-runner.ts` + P7), `stale context` por hash, `computeWaves` + `file-leases`, redação de segredos em `memory_store` | `< 1 ms` | `$0` | **Alta** (única barreira `allow`/`deny`) |
| **L1** | Heurística & Léxico (BM25 / FTS5) | `local-decision-agents.ts` (unificado com `DOMAIN_LEXICON` PT/EN + precedência de modo + multi-domínio), `selectPantheonSkills()` (conectado a `ctx.skill.list()`), FTS5/BM25 corrigido (`_STOPWORDS` PT+EN, `_MIN_PREFIX_LEN=4`, escape `"`, `decay_days`), `command-autorouting.ts`, `pantheon_local_decision` (P3), `reasoning effort` por tiers | `16–29 µs` (memória) / `1,0–1,4 ms` (SQLite) | `$0` | **Consultiva** (advisory / pré-filtro) |
| **L2** | Embeddings Semânticos *(opt-in)* | **Desabilitado por padrão** até fechar `PM-18`. Se aprovado: adapter único (`H09`) sobre `Float32Array` em memória (MRL 256–512D, L2-normalizado, **zero `sqlite-vec`**) via API barata (`qwen3-embedding-8b` `$0,01/M` ou `text-embedding-3-small` `$0,02/M`) fundido com L1 via `RRF(k=60)` | `~50–250 ms` *(estim.)* | `$0,000005–$0,000011`/call (540 tok) | **Consultiva** (recuperação apenas) |
| **L3** | Microdecisões Especializadas (JEV / Host) | `ctx.experimental.generate.decisions` pinado em **`jev-1.16` (LTSafe)**; fan-out paralelo + **Companion Noul** + retorno de `probabilities`/`legend`; acionado **apenas** quando L1 abstém/fica ambíguo, em `J1` (shadow c/ features seguras), `J3` (downgrade c/ trilhos locais), `J4` (`review`), `verify` e `host-skills` | `83–90 ms` (provider) / `[BLOQUEADO]` (E2E host) | `$0,000011` (promo) → `$0,000023`/call (`jev-1.16`, 540 tok) | **Zero autoridade de segurança** (advisory / shadow) |
| **L4** | LLM Principal (`@zeus` / especialistas) | Raciocínio aberto, síntese, código, clarificação de requisitos e arbitragem de prompts informais/subespecificados com contexto completo da conversa | `9,2–69,2 s` (tarefa E2E) | Já pago no turno | **Execução** (restrito por L0 e L5) |
| **L5** | Aprovação Humana | Checkpoints PR13 distinct-principal, `j1-approvals.ts` (hash12 + TTL), confirmação explícita para egress/mutações destrutivas | Assíncrono (humano) | — | **Soberana** |

---

## 2. Diagrama: Arquitetura Atual vs. Arquitetura Proposta

```mermaid
flowchart TB
    subgraph ATUAL["Arquitetura Atual (v2.10.0 — Bipartida e Subutilizada)"]
        direction LR
        A_IN["Prompt / Tool / Event"] --> A_P["Série P (P1–P11)\n7 wired, 4 removidos\n100% in-memory sink\nsem leitor em prod"]
        A_IN --> A_LOC["Heurística EN-only\n(0/5 PT-BR; brontes 39,5%)\nsem DOMAIN_LEXICON"]
        A_IN --> A_MEM["FTS5 V2 (regressão:\nsem stopwords, len>=2)\nmemory_mcp bug aspas"]
        A_IN --> A_JEV["Série J (jev-1.13/1.14)\nmax 4Q / 32C / sem prob.\nJ1 threshold 0.8 (bug)\nTUI L276 (bug)"]
        A_P -.-> A_DEAD["No-ops: P1, P2b, P8,\nP9(sem cand.), P11(sem ans.)"]
    end

    subgraph PROPOSTA["Arquitetura Proposta (L0–L5 — Cascata Fail-Closed)"]
        direction TB
        U["Entrada: Prompt / Tool Call / Event / Compactação"] --> L0["L0: Determinístico & Segurança\nexecute.before | policy-gates | error-class\nFSM retry | loop-guard (P7+Goal) | hash-stale"]
        L0 -->|deny| BLOCK["Bloqueio Fail-Closed"]
        L0 -->|allow| L1["L1: Heurística & Léxico (0 USD)\nPT/EN + DOMAIN_LEXICON + modo>domínio\nFTS5 limpo (PT+EN, len>=4, escape)\nctx.skill.list() + Core Tool Floor"]
        L1 -->|alta confiança / exato| FAST["Decisão Local (<2 ms, $0)"]
        L1 -->|zero-overlap memória\nopt-in pós PM-18| L2["L2: Embeddings (H09)\nFloat32Array MRL + RRF(k=60)\nfail-open para L1"]
        L1 -->|ambíguo / abstain /\nJ1, J3, J4, verify| L3["L3: JEV 1.16 LTSafe (opt-in)\nCompanion Noul + probabilities\nConsent + Ledger c/ expiração holds"]
        L2 -->|top-K limpo| L3
        L2 --> L4
        L3 -->|advisory receipt| L4["L4: LLM Principal (@zeus / especialista)\nKV-cache estável por sessão/fase"]
        FAST --> L4
        L4 -->|ação destrutiva / gate PR13| L5["L5: Aprovação Humana\n(distinct-principal / hash12+TTL)"]
    end
```

---

## 3. Regras Operacionais Obrigatórias

| Regra | Contrato Técnico |
| --- | --- |
| **Skip (atalho L0/L1)** | Chamadas MCP locais gratuitas (`memory_search` ~1,4 ms, `$0`), leitura de estado, classificação de erro, seleção de lentes de review e paralelização por DAG **nunca** chamam L2 ou L3. Se L1 retorna match inequívoco, pula L3. |
| **Escalate (L1 → L2 → L3 → L4 → L5)** | Escala apenas em `NO_DELEGATION_SIGNAL` não-trivial, `AMBIGUOUS_CANDIDATE`, `multi_domain`, `host-skills` ausentes ou score de confiança L3 abaixo do threshold calibrado (`noul` em `[0,3; 0,7]` → incerto → L4). Decisão destrutiva ou gate aberto sempre escala para L5. |
| **Cache & KV-Cache Alignment** | `tools[]` e `system` são **estáveis por sessão/role/fase** (Tier 2 de `prompt-cache-order.ts`). É **proibido** mutar `tools[]` a cada micro-turno. Cache de L2/L3 é estritamente exato (`sha256(model_id, schema_version, state_hash)`); cache semântico é **proibido** para ações mutantes, auth ou estado volátil. |
| **Parallelism** | Múltiplas perguntas JEV em uma única chamada (fan-out paralelo — 12,2× mais barato / 11,8× mais rápido segundo cookbook TypeSafe). Subagentes só paralelizam quando `computeWaves()` (`step-dependencies.ts`) e `file-leases.ts` confirmam escrita disjunta. |
| **Shadow Mode** | Todo novo ponto L2/L3 (e promoção de `J1`/`J3`) inicia em `shadow` (`effect: 'none'`, `deepFreeze`), com espelho JSONL em `.pantheon/logs/j-telemetry.jsonl` (incluindo `J1`, corrigindo lacuna atual). Promoção exige `≥ 20` eventos reais medidos por superfície. |
| **Auto-disable / Fail-closed** | Qualquer falha de rede, timeout (2 s em L3), `USAGE_UNRECONCILED`, falta de consentimento ou teto de budget atingido desabilita L3 automaticamente e degrada para L0/L1 (advisory) ou `BLOCK` (em `verify`). **Holds do ledger devem ter TTL/reconciliação automática** para evitar congelamento de 86% do teto mensal. |
| **Regression Prevention** | Suite offline determinística no CI cobrindo: PT-BR/EN routing (8 agentes canônicos), `J2_SCENARIOS` (26 skills), escape FTS5, stopwords PT+EN, escala normalizada `J1` (`0..1`), seleção no TUI e verificação de versão pinada (`jev-1.16`, sem `latest` em produção). |
| **Contratos OpenCode** | Único egress de decisão via `ctx.experimental.generate.decisions` (nunca `fetch` direto no plugin). `permission.assert('decision.egress')` + consentimento de config. **Nenhuma dependência nativa ML** (`onnxruntime-node`, `fastembed`, `sqlite-vec`) no bundle padrão do plugin (`package.json` mantém apenas 5 deps leves). |

---

## 4. Comparação dos 3 Cenários Arquiteturais

| Dimensão | Cenário 1: 100% Local (`$0` extra) | Cenário 2: Híbrido (L1 + L2 opt-in + L3 `jev-1.16`) | Cenário 3: Otimização Adaptativa por Tarefa |
| --- | --- | --- | --- |
| **Camadas ativas** | L0 + L1 + L4 + L5 | L0 + L1 + L2 *(se `PM-18` passar)* + L3 (`jev-1.16`) + L4 + L5 | Cascata dinâmica L0→L1→L2→L3→L4 com `model-by-difficulty` (`J3`) e `reasoning effort` por fase |
| **Custo adicional / 10k decisões** | **`$0,00`** | **`$0,11–$0,23`** (L3, 540 tok) + `$0,05–$0,11` (L2 se ativo) | Menor que Cenário 2 (L3 só na cauda ~30–50%: **`~$0,04–$0,12`**) + economia potencial em L4 via `J3` e rota direta |
| **Dependências novas** | **Zero** | **Zero** no bundle (tudo via API do host / `Float32Array`) | **Zero** no bundle (usa telemetria e ledger já existentes) |
| **Privacidade / Offline** | **100% offline e privado** | Egress opt-in com allowlist estrita (sem prompts/paths em J1/J3) | Igual ao Cenário 2, degrada automaticamente para Cenário 1 offline |
| **Cobertura PT-BR / sinônimos** | Boa após unificar `DOMAIN_LEXICON` + PT/EN + FTS5 limpo (ainda falha em zero-overlap puro) | **Alta** (L2 cobre zero-overlap na memória; L3 desempata ambiguidades) | **Máxima** (combina cobertura de L2/L3 com escalação consciente para L4) |
| **Complexidade operacional** | **Baixa** | Média (consentimento, ledger, recalibração de thresholds) | **Alta** (requer scorecards live `v2.10.0` e ≥20 amostras `J1`/`J3` antes de ligar) |
| **Recomendação** | **Baseline obrigatório imediato** (Fases 0–2) | **Alvo recomendado de produção** (Fases 1–3, L2 condicionado a `PM-18`) | **Alvo de médio prazo** (Fase 4 — somente após evidência em shadow) |
