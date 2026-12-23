# 01 — Arquitetura de Runtime Atual da Camada de Decisão (`pantheon-opencode` v2.10.0)

**Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
**Nota de drift documental:** `[CONFIRMADO]` [ROADMAP.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/ROADMAP.md#L5) ainda reporta `2.8.3 Stable` como estado atual, embora o commit analisado seja `v2.10.0` e contenha limpezas declaradas de `2.10` (ex.: remoção dos adaptadores não conectados de `P4`, `P5`, `P6` e `P10` em [decision-points.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points.ts#L21-L22)).
**Escopo:** Forense estática do código-fonte e evidências em `bench/results/`. Nenhum código de produção foi alterado.

---

## 1. Visão Executiva

`[CONFIRMADO]` O runtime de decisão do Pantheon em `v2.10.0` é **bipartido** em duas trilhas arquiteturais disjuntas:

1. **Série `P` (`P1`–`P11`) — Registro de Decisão V2 (governança/shadow):**
   - Totalmente **determinística**, **offline**, **zero chamadas LLM/provider**, `effect: 'none'` estrutural (exceto o potencial de estreitamento `allow → deny` em `P8`, que está `off` e inerte por medição).
   - `[CONFIRMADO]` **7 pontos estão conectados (`wired: true`)**: `P1`, `P2`, `P3`, `P7`, `P8`, `P9`, `P11`.
   - `[CONFIRMADO]` **4 pontos não possuem adaptador (`wired: false`, removidos em 2.10)**: `P4`, `P5`, `P6`, `P10`.
   - `[CONFIRMADO]` **Nenhum ponto da série `P` aplica decisões em produção por padrão**; todos operam em `mode: 'shadow'`, `mode: 'off'` (`P8`), ou `mode: 'migration'` com flag desligada (`P7`).
   - `[CONFIRMADO]` **Telemetria da série `P` é 100% em memória e efêmera**: todos os sinks (`promptSurfaceSink`, `p3Sink`, `p7 telemetrySink`, `p8Sink`, `p9Sink`, `p11Sink`) usam `createTelemetrySink()` (`maxEvents = 1_000`, sem I/O, sem leitor de produção — exportados apenas via `get*TelemetrySinkForTests()`).

2. **Série `J` (`J1`–`J4`) — Jev Uplift (API nativa de decisões do host OpenCode):**
   - Usa o transporte nativo do host (`ctx.decisions.decide` / `pantheon_jev_decide`), nunca transporte HTTP próprio do Pantheon.
   - Protegida por cadeia de gates fail-closed: config/consentimento (`decision-egress`), ledger transacional SQLite v3/v4 (`local-decision-budget.ts`) e kill-switch do host `permission.assert` com ação `decision.egress` (`local-decision-egress-gate.ts`).
   - `[MEDIDO]` Em uso real ([cost-inventory-pre-stable-2026-11-07.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/cost-inventory-pre-stable-2026-11-07.md#L33-L37)), **275 decisões reconciliadas acumularam \$0,0068** (média **\$0,000025/decisão**, ~40 decisões por centavo).
   - `[CONFIRMADO]` **Apenas `J3` e `J4` espelham telemetria em disco** via `createJTelemetryMirror({ enabled: true })` (`.pantheon/logs/j-telemetry.jsonl`). `J1` usa somente `createTelemetrySink()` em memória ([src/plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L3072-L3082)).

---

## 2. Diagrama do Ciclo de Vida de Decisão Atual

```mermaid
flowchart TD
    subgraph HOST["Host OpenCode 2.x (V2 Runtime)"]
        H_PROMPT["session.hook('prompt')"]
        H_TOOL_TX["ctx.tool.transform(draft)"]
        H_TOOL_INV["tool.invoke"]
        H_EXEC_BEF["execute.before"]
        H_PERM["permission.evaluate"]
        H_COMPACT["session.hook('compaction')"]
        H_EVENT["event.channel"]
        H_DECIDE["host.decisions.decide"]
        H_PASSERT["host.permission.assert (decision.egress)"]
    end

    subgraph PSERIES["Série P (Determinística, Zero LLM, In-Memory Sink)"]
        P12["observePromptSurface\nP1 (agent) + P2 (skill)\n[shadow | effect:none]"]
        P11["evaluateCatalogPoint (P11)\n[shadow | catalog.no.answer]"]
        P3["pantheon_local_decision\nP3 (complexity) + recommendLocalOrchestration\n[shadow | Zeus-only | local-only]"]
        P7["createP7LoopPoint (P7)\nPANTHEON_P7_LOOP=off\n[migration | effect:none | cap 12 advisory]"]
        P8["createP8Guardrail (P8)\nPANTHEON_P8_GUARDRAIL=off\n[off | inerte em PROBE-F]"]
        P9["evaluateCompactionMemoryPoint (P9)\n[shadow | memory.source.absent]"]
        PSINK["createTelemetrySink()\n(em memória, max 1000, sem I/O,\nsem leitor em produção)"]
    end

    subgraph JSERIES["Série J / Jev Uplift (Nativa via Host)"]
        JTOOL["pantheon_jev_decide\n(delegation, skills, explicit, rank, verify, review)"]
        J4["J4 Review Telemetry\n[shadow]"]
        J1["J1 Risk Gate (jev-risk-gate.ts)\nPANTHEON_J1_RISK_SCORE\n[off / shadow / enforce]"]
        J3["J3 Escalation (jev-escalation.ts)\nPANTHEON_J3_ESCALATION\n[shadow | fire-and-observe 2s]"]
        JGATES["Gate Chain: config/consent\n+ ledger SQLite v3/v4\n+ permission.assert(decision.egress)"]
        JMIRROR[".pantheon/logs/j-telemetry.jsonl\n(createJTelemetryMirror)"]
    end

    subgraph PERM["Barreiras Reais (Hard Barriers)"]
        DELPOL["Delegation Policy\n(general/explore deny)"]
        AUTOP["evaluateAutoPermission\n(workspace safe binaries)"]
        J1APP["j1-approvals.ts\n(hash12 + TTL)"]
    end

    H_PROMPT --> P12 --> PSINK
    H_TOOL_TX --> P11 --> PSINK
    H_TOOL_INV --> P3 --> PSINK
    H_TOOL_INV --> JTOOL --> JGATES --> H_PASSERT
    JGATES --> H_DECIDE
    JTOOL --> J4 --> PSINK
    J4 --> JMIRROR

    H_EXEC_BEF --> J1
    H_EXEC_BEF --> J3
    J1 -->|enforce| J1APP
    J1 --> JGATES
    J1 --> PSINK
    J3 --> JGATES
    J3 --> PSINK
    J3 --> JMIRROR

    H_PERM --> P8 --> DELPOL --> AUTOP
    P8 --> PSINK
    H_COMPACT --> P9 --> PSINK
    H_EVENT -->|"session.execution.succeeded\ndata.sessionID"| P7 --> PSINK
```

---

## 3. Matriz de Classificação dos Subsistemas

Legenda: **IMPLEMENTADO** (código existe), **CONECTADO** (alcançado por entrypoint de produção), **EXPERIMENTAL** (atrás de flag/shadow ou evidência parcial), **DESATIVADO** (off por padrão / inerte), **REMOVIDO** (excluído em `2.10` ou versões anteriores), **PLANEJADO** (especificado sem implementação).

| Subsistema | Arquivo(s) Principal(is) | Classificação | Detalhe Forense |
|---|---|---|---|
| **Registro P1–P11** | [decision-points.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points.ts), [decision-registry.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-registry.ts) | `IMPLEMENTADO` / `CONECTADO` | Congelado (`Object.freeze`). Auditado por `auditDecisionRegistry()` e `tests/pantheon/decision-wiring.test.ts`. |
| **Registro de Premissas** | [decision-premises.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-premises.ts) | `IMPLEMENTADO` / `CONECTADO` | Contém `PRE-01`, `PRE-02` e `PM-03`…`PM-18`. `[CONFIRMADO]` Drift em `PM-09`/`PM-16` (ainda `'open'` apesar de PROBE-F medir 9/10 paths). |
| **Camada Shadow** | [decision-shadow.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-shadow.ts) | `IMPLEMENTADO` / `CONECTADO` | `structuredClone` + `deepFreeze` + `effect: 'none'` literal. Importado por 12 arquivos em `src/`. |
| **Telemetria 0b (allowlist)** | [decision-telemetry.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-telemetry.ts) | `IMPLEMENTADO` / `CONECTADO` (parcial) | Rejeita qualquer `effect !== 'none'` e campos fora da allowlist. **Sem I/O e sem consumidor em produção** para série `P`. |
| **Espelho JSONL Série J** | [j-telemetry-file.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/j-telemetry-file.ts) | `IMPLEMENTADO` / `CONECTADO` | Usado por `J3` ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L3101)) e `J4` ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L1569)). Ausente em `J1`. |
| **Contratos `ask`/`rank`/`verify`** | [decision-contracts.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-contracts.ts), [decision-rank.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-rank.ts), [decision-verify.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-verify.ts) | `IMPLEMENTADO` / `CONECTADO` | `validateAsk` e `evaluateAskAnswer` usados em `P11`; `rankCandidates` em `P2` e `P9`. `decision-verify.ts` sem caller de runtime em série `P`. |
| **Superfície Prompt (`P1`, `P2`)** | [decision-prompt-surface.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-prompt-surface.ts), [p1-agent.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p1-agent.ts), [p2-skill.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p2-skill.ts) | `CONECTADO` / `EXPERIMENTAL` | Chamado em `session.hook('prompt')` ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L2515)). Projeta apenas `prompt.agents` e `prompt.skills`. Sem `draftSkills`. |
| **Adaptador `P3` (Complexity)** | [p3-complexity.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p3-complexity.ts), [local-decision-tool.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-tool.ts) | `CONECTADO` / `EXPERIMENTAL` | Executado dentro de `pantheon_local_decision` ([local-decision-tool.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-tool.ts#L74)). Shadow apenas. |
| **Adaptadores `P4`, `P5`, `P6`, `P10`** | *(removidos de `src/pantheon/decision-points/`)* | `REMOVIDO` | `[CONFIRMADO]` `decision-points.ts:21-22`: adaptadores sem uso removidos em `2.10`. Permanecem declarados no registro com `wired: false`. |
| **Adaptador `P7` (Loop)** | [p7-loop.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p7-loop.ts) | `CONECTADO` / `DESATIVADO` | Flag `PANTHEON_P7_LOOP` OFF por padrão. `mode: 'migration'`, `effect: 'none'`. Cap 12 execuções é *advisory* (sem `reset()` automático). |
| **Adaptador `P8` (Guardrail)** | [p8-guardrail.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p8-guardrail.ts) | `CONECTADO` / `DESATIVADO` | Flag `PANTHEON_P8_GUARDRAIL` OFF por padrão. `mode: 'off'`. `[MEDIDO]` Inerte contra os 24 payloads de PROBE-F. |
| **Adaptador `P9` (Compaction)** | [p9-memory-compaction.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p9-memory-compaction.ts) | `CONECTADO` / `EXPERIMENTAL` | Chamado em `session.hook('compaction')` ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L4497)) sem `candidates` → sempre `compaction.memory.source.absent`. |
| **Adaptador `P11` (Catalog)** | [p11-catalog.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p11-catalog.ts) | `CONECTADO` / `EXPERIMENTAL` | Chamado em `ctx.tool.transform` ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L1769)) sem `answer` → sempre `catalog.no.answer`. |
| **Router Local (`recommendLocalDecision`)** | [local-decision-router.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-router.ts) | `IMPLEMENTADO` / `DESATIVADO` (parcialmente morto) | `[CONFIRMADO]` `recommendLocalDecision()` tem **0 callers** em `src/` e `scripts/`. Apenas `classifyLocalDecisionComplexity` e tipos/constantes são reutilizados. |
| **Orquestração Local (`pantheon_local_decision`)** | [local-orchestration.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-orchestration.ts), [local-decision-tool.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-tool.ts) | `IMPLEMENTADO` / `CONECTADO` | Zeus-only, hard local-only (provider egress desabilitado). Retorna recomendação estruturada; nunca despacha. |
| **Command Autorouting** | [command-autorouting.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/command-autorouting.ts) | `IMPLEMENTADO` / `CONECTADO` | Classificador determinístico PT-BR/EN de sugestão de comando (`/pantheon-audit`, `/pantheon-deepwork`, etc.). `autoDispatch: false`. Kill-switch: `PANTHEON_COMMAND_AUTOSUGGEST=0`. |
| **Budget Split (`cap`/`period`/`ledger`)** | [decision-budget.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-budget.ts) | `IMPLEMENTADO` / `CONECTADO` (CLI) | Leitura estritamente `readOnly: true` (SQLite v3/v4). Consumido por `scripts/decision-router-budget*.mjs`. Não importado por `src/plugin.ts`. |
| **Budget Transacional (Ledger)** | [local-decision-budget.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-budget.ts) | `IMPLEMENTADO` / `CONECTADO` | `decision-budget.sqlite` (v3/v4, `application_id = 0x50424c31`). Reserva/reconcilia micros USD. Autoridade contábil da série `J`. |
| **Egress Gate (Puro / CLI)** | [decision-egress.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-egress.ts) | `IMPLEMENTADO` / `DESATIVADO` (unwired em `src/`) | `[CONFIRMADO]` **0 imports em `src/`**. Bundled por `scripts/build-decision-router.mjs` / `scripts/decision-router-egress.mjs`. Declara 3 endpoints fixos como `unwired`. |
| **Egress Kill-Switch (Host)** | [local-decision-egress-gate.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-egress-gate.ts) | `IMPLEMENTADO` / `CONECTADO` | Chama `permission.assert` com `action: 'decision.egress'`. Host **não** é deny-by-default para esta ação; consentimento de config é a autoridade. |
| **Jev Tool (`pantheon_jev_decide`)** | [jev-decision-tool.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/jev-decision-tool.ts), [jev-decisions.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/jev-decisions.ts), [jev-rank-verify.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/jev-rank-verify.ts) | `IMPLEMENTADO` / `CONECTADO` | Suporta modos `delegation`, `skills`, explicit questions, `rank` (cap 20), `verify`, `review`. Requer API nativa do host + consent + ledger. |
| **J1 Risk Gate** | [jev-risk-gate.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/jev-risk-gate.ts), [j1-approvals.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/j1-approvals.ts) | `CONECTADO` / `EXPERIMENTAL` | `PANTHEON_J1_RISK_SCORE` (`off`/`shadow`/`enforce`). Em `enforce`, usa aprovação hash12+TTL. **Sem mirror JSONL**. |
| **J3 Escalation** | [jev-escalation.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/jev-escalation.ts) | `CONECTADO` / `EXPERIMENTAL` | `PANTHEON_J3_ESCALATION`. Fire-and-observe (2s timeout) em chamadas `subagent`. **Nunca altera o modelo**. |
| **J4 Quality Score** | [jev-quality-score.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/jev-quality-score.ts) | `CONECTADO` / `EXPERIMENTAL` | Modo `review` de `pantheon_jev_decide`. Shadow apenas; espelha em `.pantheon/logs/j-telemetry.jsonl`. |
| **Hooks de Turn-End Legados** | [plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L1994-L2004) | `DESATIVADO` (dead signal) | `[MEDIDO]` `session.idle` (0/11) e `session.compacted` (0/11) nunca são emitidos pelo host medido (PROBE-C, F-12), mas continuam nos `if` de `plugin.ts`. |
| **Estratégia `execute.before` vs `P8`** | [plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L3804-L3832) | `CONECTADO` | `execute.before` é a única hard barrier (throw = deny). `permission.evaluate` roda depois; throw lá **não** nega (PROBE-F §3.7). |

---

## 4. Código Morto, Desconectado ou Subutilizado

`[CONFIRMADO]` Verificação sistemática via `rg` em `src/`, `scripts/` e `tests/` além da checagem de [scripts/check-unwired-modules.mjs](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/scripts/check-unwired-modules.mjs#L17-L28):

1. **`recommendLocalDecision()` em [local-decision-router.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-router.ts#L222):**
   - **0 callers** em todo `src/` e `scripts/`. Apenas `classifyLocalDecisionComplexity()`, `LOCAL_DECISION_COMPLEXITY_DIMENSIONS` e tipos são importados.
   - A função existe como entrypoint listado em `scripts/check-unwired-modules.mjs`, mas o runtime usa `recommendLocalOrchestration()` em `local-orchestration.ts`.
2. **`src/pantheon/decision-egress.ts`:**
   - **0 imports em `src/`**. Só é alcançado via `scripts/decision-router-egress.mjs` e `scripts/build-decision-router.mjs`.
   - Declara 3 endpoints fixos (`api.openai.com/v1/decisions`, `api.typesafe.ai/v1/systemone`, `opencode.ai/inference/systemone/v1/systemone`) todos explicitamente marcados `wireStatus: 'unwired'`, com `V2_DECISION_EGRESS_EXERCISED_PATHS = []`.
3. **`src/pantheon/decision-budget.ts`:**
   - **0 imports em `src/plugin.ts`**; consumido exclusivamente por scripts CLI (`scripts/decision-router-budget*.mjs`). A autoridade de runtime é `local-decision-budget.ts`.
4. **Ramo `draft` de `P2` (`resolveSkillSource`):**
   - `[CONFIRMADO]` [decision-prompt-surface.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-prompt-surface.ts#L102) chama `evaluateSkillPoint(payload, collect)` **sem `draftSkills`**. O comentário em [decision-points.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points.ts#L67) confirma que a fonte `draft` não tem caller de produção.
5. **Ramo `candidates` de `P9`:**
   - `[CONFIRMADO]` [plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L4497) chama `evaluateCompactionMemoryPoint({ payload }, ...)` **sem `candidates`**, forçando `compaction.memory.source.absent` em toda compactação.
6. **Ramo `answer` de `P11`:**
   - `[CONFIRMADO]` [plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L1769) chama `evaluateCatalogPoint(draft, ...)` **sem `answer`**, forçando `catalog.no.answer` em todo registro de ferramenta.
7. **Sinks de telemetria da série `P` (sem leitor em produção):**
   - `p1/p2` (`promptSurfaceSink`), `p3Sink`, `p7` (`telemetrySink`), `p8Sink`, `p9Sink`, `p11Sink` gravam em arrays em memória (`maxEvents = 1_000`) sem flush em disco e sem rota HTTP/TUI/GUI que os consuma.
8. **Branches `session.idle` e `session.compacted` em [plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L1994-L2004):**
   - `[MEDIDO]` 0/11 ocorrências em PROBE-C (F-12). Mantidos como "known defect" fora de escopo.
9. **Override de ativação de `J3`:**
   - `[CONFIRMADO]` Comentário em [plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L3092-L3096) garante estruturalmente que a função de override em `jev-escalation.ts` não é importada nem alcançável pelo plugin.
10. **Cobertura de `permission.evaluate.egress`:**
    - `[MEDIDO]` Inalcançável no host medido (PROBE-F §3.9): ferramentas que declaram `decision.egress` registram mas nunca são anunciadas ao provider.
11. **Ramo `decision-verify.ts` na série `P`:**
    - `[CONFIRMADO]` Só re-exportado por `decision-contracts.ts`; nenhum ponto `P` conectado (`P5` e `P10` foram removidos/desconectados) invoca `resolveVerify`.

---

## 5. Drift e Inconsistências de Estado Encontradas

| Item | Onde diverge | Evidência | Status |
|---|---|---|---|
| **Versão no ROADMAP** | [ROADMAP.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/ROADMAP.md#L5) diz `2.8.3 Stable`, HEAD é `v2.10.0` | `git rev-parse HEAD` = `76c355b...` | `[CONFIRMADO]` |
| **`PM-09` e `PM-16` abertas** | [decision-premises.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-premises.ts#L76-L80) e [:120-125](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-premises.ts#L120-L125) mantêm `status: 'open'`, mas [decision-points.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points.ts#L184) afirma que PROBE-F mediu 9/10 paths e que "neither is the blocker any more" | Contradição direta entre registro de premissas e notas de `P8` | `[CONFIRMADO]` |
| **Telemetria `J1` sem mirror** | `J3` e `J4` gravam em `.pantheon/logs/j-telemetry.jsonl`; `J1` ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L3072-L3082)) não instancia `createJTelemetryMirror` | [j1-j3-field-baseline-2026-11-04.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j1-j3-field-baseline-2026-11-04.md#L15-L17) explica 0 registros de J1 pelo filtro read-scope, mas sem mirror no plugin atual registros futuros de write-scope não iriam para o arquivo | `[CONFIRMADO]` |
| **Ordem `P8` vs `deny()` / `autoPermission`** | [plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L3804-L3832) aplica `p8Guardrail.apply(event)` antes de checar `decision === 'deny'`, mas retorna antes de `recordP8()` se a política de delegação negou | Comportamento intencional (N10b), porém gera uma aplicação descartada quando a política de delegação já vai negar | `[CONFIRMADO]` |
| **Holds congelados no ledger** | [jev-field-validation-2026-11-05.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-field-validation-2026-11-05.md#L59-L67) e [cost-inventory-pre-stable-2026-11-07.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/cost-inventory-pre-stable-2026-11-07.md#L37) | 10 holds `jev-free` liberados (\$1,00); 33 holds `openrouter` mantidos até o rollover mensal | `[MEDIDO]` |
| **Custo zero reportado pelo OpenRouter** | [jev-field-validation-2026-11-05.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-field-validation-2026-11-05.md#L31-L32) | Campo `cost` vem `0` do OpenRouter em alguns cenários (gap de reporting, não ausência de cobrança) | `[MEDIDO]` |
