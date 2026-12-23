# 03 — Auditoria Forense dos Pontos de Decisão (`P1`–`P11`), Premissas (`PM-*`) e Duplicação

**Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
**Fontes canônicas:** [decision-points.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points.ts), [decision-premises.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-premises.ts), [decision-registry.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-registry.ts), adaptadores em `src/pantheon/decision-points/*.ts`, wiring em [src/plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts) e medições em `bench/results/`.

---

## 1. Visão Geral Consolidada (`P1`–`P11`)

| ID | Surface | Host Surface | Tool/Hook | Primitivas | Status | Mode | `wired` | Evidência | Custo LLM | Efeito Real em Runtime |
|---|---|---|---|---|---|---|---|---|---|---|
| **P1** | `agent` | `session.hook.prompt` | `hook` | `choice` | `premise` | `shadow` | `true` | `F-08` | \$0 (0 tok) | Nenhum (`no.candidates` / `insufficient.evidence`) |
| **P2** | `skill` | `session.hook.prompt` | `hook` | `choice`, `rank` | `advisory` | `shadow` | `true` | `F-06`, `F-08`, `F-09`, `F-10` | \$0 (0 tok) | Nenhum (P2b cancelado; no-op empírico) |
| **P3** | `complexity` | `tool.invoke` | `tool` | `score`, `noul` | `premise` | `shadow` | `true` | *(nenhuma)* | \$0 (0 tok) | Nenhum (só observa `pantheon_local_decision`) |
| **P4** | `memory` | `session.hook.context` | `hook` | `rank` | `measured` | `shadow` | `false` | `F-02`, `F-03` | \$0 (0 tok) | Adaptador removido em 2.10 |
| **P5** | `verification` | `session.hook.execute.after` | `hook` | `verify` | `premise` | `shadow` | `false` | *(nenhuma)* | \$0 (0 tok) | Sem adaptador |
| **P6** | `council` | `session.hook.prompt` | `hook` | `rank`, `score` | `measured` | `shadow` | `false` | `F-08` | \$0 (0 tok) | Adaptador removido em 2.10 |
| **P7** | `loop` | `event.channel` | `hook` | `noul`, `score` | `measured` | `migration` | `true` | `F-11`, `F-12`, `F-13`, `I-01` | \$0 (0 tok) | Nenhum (`PANTHEON_P7_LOOP` off; cap 12 advisory) |
| **P8** | `guardrail` | `permission.evaluate` | `hook` | `noul` | `advisory` | `off` | `true` | *(PROBE-F §3.1–3.8)* | \$0 (0 tok) | Nenhum (`PANTHEON_P8_GUARDRAIL` off; inerte em PROBE-F) |
| **P9** | `compaction` | `session.hook.compaction` | `hook` | `noul`, `score` | `measured` | `shadow` | `true` | `F-01`, `F-02`, `F-03`, `F-04` | \$0 (0 tok) | Nenhum (`compaction.memory.source.absent`) |
| **P10** | `claims` | `session.hook.prompt` | `hook` | `verify` | `premise` | `shadow` | `false` | *(nenhuma)* | \$0 (0 tok) | Sem adaptador (nunca projetado) |
| **P11** | `catalog` | `tool.transform` | `tool` | `choice` | `measured` | `shadow` | `true` | `F-05`, `F-07` | \$0 (0 tok) | Nenhum (`catalog.no.answer`) |

---

## 2. Auditoria Individual (`P1`–`P11`)

### P1 — Seleção de Agente (`agent`)
- **Finalidade:** Selecionar o agente especialista a partir de candidatos presentes no payload de entrada do prompt. `[CONFIRMADO]`
- **Evento disparador:** `session.hook('prompt')` → [decision-prompt-surface.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-prompt-surface.ts#L100) ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L2515)).
- **Dados recebidos / enviados:** Recebe projeção `{ prompt: { agents, skills } }` (sem texto do prompt, sem arquivos, sem metadados). Envia `ShadowRecord` `{ point: 'P1', decision, effect: 'none', reason }` para `promptSurfaceSink` (em memória).
- **Tokens / Modelo:** **0 tokens**, sem modelo. Usa `decideHeuristic` (`minimumEvidence: 1`, cada candidato recebe `evidence: []` em [p1-agent.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p1-agent.ts#L77-L80)).
- **Alternativa determinística:** Já é 100% determinístico. Além disso, o roteamento real de agentes ocorre via prompt/decisão de `@zeus` ou `pantheon_jev_decide(mode='delegation')`.
- **Frequência:** 1× por prompt submetido.
- **Integração:** `wired: true` ([p1-agent.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p1-agent.ts)).
- **Shadow mode / Autoridade:** `mode: 'shadow'`, autoridade zero (`effect: 'none'`).
- **Fallback:** Se `prompt.agents` é ausente ou a string literal `"undefined"` (F-08), retorna `refusal` / `no.candidates`. Mesmo se populado, sem evidência retorna `insufficient.evidence`.
- **Risco / Custo:** Risco operacional nulo (clonado, congelado, catch isolado). Custo = 0 LLM + ~µs CPU por prompt.
- **Premissas abertas:** `PM-07` (`prompt.agents` populado nunca observado); `PM-06` fechada apenas para skills/tools, não para `ctx.agent.transform`.
- **Evidência experimental:** `[MEDIDO]` `F-08` (forma do payload). Efeito no próximo turno: nunca medido.
- **Otimização:** `[HIPÓTESE]` Manter desligado ou remover do hot-path até existir fonte real de `prompt.agents` com evidência anexada; hoje é no-op estrutural que só consome `structuredClone` por turno.

### P2 — Seleção e Filtragem de Skills (`skill`)
- **Finalidade:** `P2a` identifica a origem da lista de skills (`prompt` vs `draft` vs `none`) e ordena deterministicamente. `P2b` visava filtrar skills injetadas no turno. `[CONFIRMADO]`
- **Evento disparador:** `session.hook('prompt')` → [decision-prompt-surface.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-prompt-surface.ts#L102).
- **Dados recebidos / enviados:** Projeção `{ prompt: { agents, skills } }`. `draftSkills` **não é passado** em produção. Envia `ShadowRecord` ao `promptSurfaceSink`.
- **Tokens / Modelo:** **0 tokens**, sem modelo. Usa `resolveSkillSource` + `rankCandidates` (score fixo `1`).
- **Alternativa determinística:** Já determinístico. Descoberta real de skills é feita por `pantheon_skill_search` + `local-decision-skills.ts`.
- **Frequência:** 1× por prompt submetido.
- **Integração:** `wired: true` ([p2-skill.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p2-skill.ts)). `status: 'advisory'`.
- **Shadow mode / Autoridade:** `mode: 'shadow'`, autoridade zero. **P2b foi cancelado por medição**: `skill.transform` não alcança project skills (PROBE-E §5.1/§9).
- **Fallback:** Recusa com `reason` explícito quando `skillsSource === 'none'`.
- **Risco / Custo:** Risco nulo; custo \$0. Nota de custo do ecossistema de skills: `[MEDIDO]` em [cost-inventory-pre-stable-2026-11-07.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/cost-inventory-pre-stable-2026-11-07.md#L7-L9), 22 descriptions de skills consomem **666 tokens fixos/sessão** (Tier 1) e **17.171 tokens** se todas as 22 ativassem simultaneamente (Tier 2).
- **Premissas abertas:** `PRE-02`, `PM-07`, `PM-13` (por analogia). `PM-06` fechada para `ctx.skill`.
- **Evidência experimental:** `[MEDIDO]` `F-06`, `F-08`, `F-09`, `F-10`. P2 não reduz tokens e nunca filtra.
- **Otimização:** `[REFUTADO]` A hipótese de economia de tokens via filtragem `P2b` em project skills foi **refutada** pelo host atual (PROBE-E). Otimizar Tier 1/Tier 2 diretamente nos `SKILL.md` (ex.: `auto-continue` 2.656 tok, `visual-review-pipeline` 1.858 tok → extrair para `references/`).

### P3 — Classificação de Complexidade (`complexity`)
- **Finalidade:** Classificar o vetor de 5 dimensões `{ boundedness, reversibility, dependencies, uncertainty, verification }` (0..2, onde **maior = mais arriscado/menos contido**) em `low`/`medium`/`high` e cruzar com `gateStatus`. `[CONFIRMADO]`
- **Evento disparador:** `tool.invoke` de `pantheon_local_decision` ([local-decision-tool.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-tool.ts#L74), [:153](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-tool.ts#L153)).
- **Dados recebidos / enviados:** `{ complexity, gateStatus }` do input da tool (Zeus-only). Emite `ShadowRecord` para `p3Sink` (em memória).
- **Tokens / Modelo:** **0 tokens**, sem modelo. `label = max(dimensions)` (`2→high`, `1→medium`, `0→low`).
- **Alternativa determinística:** Já determinístico (`classifyLocalDecisionComplexity`).
- **Frequência:** Sob demanda, apenas quando `@zeus` invoca `pantheon_local_decision` (tool instrui uso seletivo).
- **Integração:** `wired: true` ([p3-complexity.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p3-complexity.ts)).
- **Shadow mode / Autoridade:** `mode: 'shadow'`. Não altera o retorno JSON de `pantheon_local_decision`.
- **Fallback:** Vetor inválido → `refusal` (`complexity.invalid`); gate inválido → `refusal` (`invalid.gate`); `human_approval_required` / `unresolved` → `refusal`.
- **Risco / Custo:** Risco baixo. Bug semântico conhecido (D4): `boundedness: 2` soa como "muito delimitado", mas significa **mal delimitado** ([local-decision-router.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/local-decision-router.ts#L8-L11)).
- **Premissas abertas:** `PM-09` (nenhuma chamada de tool medida no harness de probes).
- **Evidência experimental:** `[CONFIRMADO]` Sem evidência `F-*` no registro (`evidence: []`).
- **Otimização:** `[HIPÓTESE]` Renomear/inverter polaridade de `boundedness` em eventual `schemaVersion: 2` para eliminar erro de interpretação de LLM (D4 aberto em [jev-beta12-acceptance-2026-11-05.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-beta12-acceptance-2026-11-05.md#L61-L62)).

### P4 — Ranking de Memória (`memory`)
- **Finalidade:** Ranquear candidatos de memória (`{ id, score, justification }`) para injeção em `system`. `[CONFIRMADO]`
- **Evento disparador:** `session.hook('context')` (declarado, **não conectado**).
- **Dados recebidos / enviados:** Nenhum em runtime. O payload real de `context` traz `sessionID, model, system, messages, options, agent, tools` — **sem lista de candidatos estruturados**.
- **Tokens / Modelo:** **0 tokens**, sem modelo (`rank`).
- **Alternativa determinística:** FTS5/BM25 em SQLite (`memory_search` em `native-memory-tools.ts`).
- **Frequência:** 0× em runtime.
- **Integração:** `wired: false` — **adaptador removido em 2.10** ([decision-points.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points.ts#L100)).
- **Shadow mode / Autoridade:** `mode: 'shadow'`, inexistente em runtime.
- **Fallback:** N/A (desconectado para evitar emitir `memory.source.absent` em toda request).
- **Risco / Custo:** Risco/custo zero.
- **Premissas abertas:** `PM-05` (exclusividade do canal `system`); `PM-18` (BM25 vs embeddings nunca executado).
- **Evidência experimental:** `[MEDIDO]` `F-02`, `F-03` (carrier `system` e reinjeção de checkpoint).
- **Otimização:** Não ressuscitar em `session.hook('context')`; se retomado, conectar à fonte de consulta (`memory_search`), não ao carrier de texto pronto.

### P5 — Verificação (`verification`)
- **Finalidade:** Verificar par declarado `{ requirements, responses }` com veredictos `PASS`/`FAIL`/`BLOCK` (`failed_to_respond` = `BLOCK`). `[CONFIRMADO]`
- **Evento disparador:** `session.hook('execute.after')` (declarado, **não conectado**).
- **Dados recebidos / enviados:** Nenhum em runtime. `execute.after` entrega `{ tool, sessionID, agent, messageID, id, input, status, result }`, sem `requirements` nem `responses`.
- **Tokens / Modelo:** **0 tokens**, sem modelo (`verify`).
- **Alternativa determinística:** `reproduction-gate.ts`, `review-verdict.ts` (`pantheon_review_verdict`), LSP diagnostics (`execute-after.ts`) e `pantheon_jev_decide(mode='verify')`.
- **Frequência:** 0× em runtime.
- **Integração:** `wired: false` — **sem adaptador**.
- **Shadow mode / Autoridade:** `mode: 'shadow'`, inexistente.
- **Fallback:** N/A.
- **Risco / Custo:** Risco/custo zero.
- **Premissas abertas:** `PM-09` (blocking condition cita `C8 open`, embora PROBE-F tenha medido hooks de tool posteriormente).
- **Evidência experimental:** `[]` (nenhuma). Nota: verificação via Jev (`mode='verify'`, v3.1) **foi** validada em campo em [jev-field-validation-2026-11-05.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-field-validation-2026-11-05.md#L39-L45).
- **Otimização:** Manter desconectado; `P5` sobrepõe-se diretamente a `pantheon_review_verdict` + `pantheon_jev_decide(mode='verify')`.

### P6 — Ranking de Conselho (`council`)
- **Finalidade:** Ranquear e pontuar membros candidatos do conselho. `[CONFIRMADO]`
- **Evento disparador:** `session.hook('prompt')` (declarado, **não conectado**).
- **Dados recebidos / enviados:** Nenhum. O prompt hook não transporta lista `{ id, score, justification }` de conselho.
- **Tokens / Modelo:** **0 tokens**, sem modelo (`rank`, `score`).
- **Alternativa determinística:** Roteamento estático do roster (`src/agents/roster.json`) + `pantheon_jev_decide(mode='delegation')`.
- **Frequência:** 0× em runtime.
- **Integração:** `wired: false` — **adaptador removido em 2.10** ([decision-points.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points.ts#L133)).
- **Shadow mode / Autoridade:** `mode: 'shadow'`, inexistente.
- **Fallback:** N/A.
- **Risco / Custo:** Risco/custo zero.
- **Premissas abertas:** `PM-07`.
- **Evidência experimental:** `[MEDIDO]` `F-08` (shape do prompt).
- **Otimização:** Não há justificativa para manter como ponto separado enquanto `prompt.agents` não existir.

### P7 — Contador de Execuções / Proteção de Loop (`loop`)
- **Finalidade:** Contar execuções por `sessionID` no canal de eventos e sinalizar pressão de loop (`score` 1..3 em thresholds `[2, 4]`) e teto *advisory* (`P7_LOOP_MAX_EXECUTIONS = 12`). `[CONFIRMADO]`
- **Evento disparador:** `event.channel` → `session.execution.succeeded` (lê **apenas** `data.sessionID`; proíbe `properties`). ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L1975-L1993)).
- **Dados recebidos / enviados:** Envelope do evento → `ShadowRecord` `{ point: 'P7', decision: 'loop.continue'|'loop.stop', effect: 'none', reason }` para `p7TelemetrySink` (em memória, `mode: 'migration'`). `executionCount` **não** é gravado na telemetria (fora da allowlist).
- **Tokens / Modelo:** **0 tokens**, sem modelo (`noul`, `score`).
- **Alternativa determinística:** Já determinístico. Note que `activeGoalLoopRunner.handleExecutionSucceeded` também escuta o mesmo evento ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L2023-L2034)).
- **Frequência:** 1× por execução (drain da inbox). `[MEDIDO]` 44 `started` = 44 `succeeded` para 46 itens de inbox (PROBE-D §4.3); compactação manual +1, automática +0, notificação de background tardia +1 no pai.
- **Integração:** `wired: true` ([p7-loop.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p7-loop.ts)).
- **Shadow mode / Autoridade:** `mode: 'migration'`, flag `PANTHEON_P7_LOOP` **OFF por padrão**. Mesmo ligada, só observa (`effect: 'none'`).
- **Fallback:** Payload sem `data.sessionID` ou tipo diferente → `noDecision` fail-closed (`p7.session.absent` / `p7.event.unrelated`).
- **Risco / Custo:** Risco operacional nulo com flag off. Risco de falso positivo se ativado sem `reset()`: **nenhum evento de input do usuário reseta o contador** (`PM-17`). Custo \$0.
- **Premissas abertas:** `PM-17` (sem superfície de reset); unknowns: `execution.failed`/`.interrupted` em child, profundidade ≥ 2, jobs de imagem em background. `PRE-01` e `PM-12` **fechadas** por PROBE-D.
- **Evidência experimental:** `[MEDIDO]` `F-11`, `F-12`, `F-13`, `I-01`, PROBE-D (13/13 sessões filhas cobertas com `data.sessionID`).
- **Otimização:** Unificar/coordenar com `GoalLoopRunner` se `P7` for promovido; hoje ambos consomem `session.execution.succeeded`. Não ativar `P7` como hard cap antes de resolver `PM-17` (reset por input humano).

### P8 — Guardrail de Estreitamento de Permissão (`guardrail`)
- **Finalidade:** Filtro `noul` monotonicamente restritivo (`p8(x) ⊆ baseline(x)`) em `permission.evaluate`: só pode trocar `allow`/`ask` → `deny`, nunca ampliar. `[CONFIRMADO]`
- **Evento disparador:** `permission.evaluate` ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L3804)).
- **Dados recebidos / enviados:** `{ sessionID, agent, action, resources, metadata, source, effect }`. Emite para `p8Sink` (em memória) com `mode: 'off'` (espelhado do registro, N10a).
- **Tokens / Modelo:** **0 tokens**, sem modelo (`noul`).
- **Alternativa determinística:** Já determinístico. As duas únicas regras declaradas são `p8.rule.action.unusable` e `p8.rule.allow.unattributed`.
- **Frequência:** 1× por `permission.evaluate` que não seja `deny` prévio nem `decision.egress`.
- **Integração:** `wired: true` ([p8-guardrail.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p8-guardrail.ts)). `status: 'advisory'`.
- **Shadow mode / Autoridade:** `mode: 'off'`, flag `PANTHEON_P8_GUARDRAIL` **OFF por padrão**. `execute.before` permanece a única *hard barrier* (throw lá nega; throw em `permission.evaluate` **não** nega, PROBE-F §3.7).
- **Fallback:** Propriedade `effect` não-own/accessor → `p8.write.delegation`; non-writable → `p8.write.rejected`; re-leitura pós-escrita divergente → `p8.write.unconfirmed` (N9).
- **Risco / Custo:** Risco nulo com flag off. `[REFUTADO]` A utilidade das 2 regras atuais foi **refutada por PROBE-F**: 24/24 eventos reais tinham `action` válido e `sessionID` preenchido → **0 estreitamentos possíveis** (`p8.rule.none` / `guardrail.keep`).
- **Premissas abertas:** `PM-09` e `PM-16` ainda constam como `'open'` em `decision-premises.ts` (drift documental), mas 9/10 paths foram medidos em PROBE-F; apenas `permission.evaluate.egress` segue `unmeasured` (inalcançável, PROBE-F §3.9).
- **Evidência experimental:** `[MEDIDO]` PROBE-F §3.1–§3.8 (24 eventos). Escrita de `deny` é honrada pelo host, mas efeito não reconhecido vira `ask` e executa (PROBE-F §3.6).
- **Otimização:** Regras atuais não estreitam nada no host real. Ou declarar regras de segurança úteis (baseadas em atributos que de fato variam), ou simplificar `permission.evaluate` removendo o overhead da casca `P8` inerte.

### P9 — Memória na Compactação (`compaction`)
- **Finalidade:** Decidir retenção (`noul`) e prioridade (`score` 1..3) de candidatos de memória durante compactação de sessão. `[CONFIRMADO]`
- **Evento disparador:** `session.hook('compaction')` ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L4497)), antes do `pruneMessages` e da injeção `<mission_context>`.
- **Dados recebidos / enviados:** `{ payload }` (lê **somente** `payload.sessionID` top-level e `payload.system` como array). Não recebe `candidates` → sempre recusa com `compaction.memory.source.absent`. Emite `ShadowRecord` para `p9Sink` (em memória).
- **Tokens / Modelo:** **0 tokens**, sem modelo (`noul`, `score`).
- **Alternativa determinística:** Já determinístico (`rankCandidates` + threshold `retainAbove: 0`, prioridade em `[0.5, 0.75]`). Na prática, a compactação real é gerenciada por `context-pruner.ts` e `compaction-context.ts`.
- **Frequência:** 1× por compactação (sessões top-level e filhas; PROBE-G §3.1: 3/3 em child com shape idêntico).
- **Integração:** `wired: true` ([p9-memory-compaction.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p9-memory-compaction.ts)). `scope: 'overflow-unmeasured'`.
- **Shadow mode / Autoridade:** `mode: 'shadow'`, autoridade zero.
- **Fallback:** Sem `payload.sessionID` top-level (ex.: apenas `session.id` aninhado) → falha fechada sem decisão (`compaction.session.absent`).
- **Risco / Custo:** Risco nulo; custo \$0.
- **Premissas abertas:** `PM-04` (`reason:"overflow"` não induzível em 6 formatos de erro, PROBE-G §3.2; reinjeção de checkpoint em child não exercitada); `PM-05` (canal `messages` nunca exercitado).
- **Evidência experimental:** `[MEDIDO]` `F-01`, `F-02`, `F-03`, `F-04`, PROBE-G §3.1–§3.2.
- **Otimização:** Fornecer uma lista real de candidatos de memória (ex.: do `memory.db` / `context-pruner`) antes de investir em scoring; hoje apenas audita `systemPartCount` e emite recusa fixa.

### P10 — Verificação de Claims por Conselheiro (`claims`)
- **Finalidade:** Veredito explícito por afirmação (`counsellors[].claims[]`); `failed_to_respond` = `BLOCK`. `[CONFIRMADO]`
- **Evento disparador:** `session.hook('prompt')` (declarado, **não conectado**).
- **Dados recebidos / enviados:** Nenhum. Nenhuma superfície medida transporta `counsellors[].claims[]`.
- **Tokens / Modelo:** **0 tokens**, sem modelo (`verify`).
- **Alternativa determinística:** `pantheon_jev_decide(mode='verify')` (validado em campo em `jev-field-validation-2026-11-05.md`).
- **Frequência:** 0× em runtime.
- **Integração:** `wired: false` — **nunca implementado**.
- **Shadow mode / Autoridade:** `mode: 'shadow'`, inexistente.
- **Fallback:** N/A.
- **Risco / Custo:** Risco/custo zero.
- **Premissas abertas:** Nenhuma listada em `decision-points.ts`, mas bloqueado pela ausência de design e medição (`DISCOVERY §4`).
- **Evidência experimental:** `[]`.
- **Otimização:** Consolidar conceitualmente em `jev-rank-verify.ts` em vez de criar adaptador `P10` redundante.

### P11 — Seleção no Catálogo de Ferramentas (`catalog`)
- **Finalidade:** Construir uma pergunta `choice` validada sobre os IDs dinâmicos do `draft` em `ctx.tool.transform`. `[CONFIRMADO]`
- **Evento disparador:** `ctx.tool.transform` ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L1769)), após os `add` das tools do Pantheon.
- **Dados recebidos / enviados:** `draft` (`{ list, get, namespace, add, update, remove }`; 20 tools host, 26 com plugin, 46 com MCPs). **Sem `answer`** → sempre emite `decision: 'unavailable'`, `reason: 'catalog.no.answer'` em `p11Sink` (em memória).
- **Tokens / Modelo:** **0 tokens**, sem modelo (`choice`).
- **Alternativa determinística:** Já é validação determinística do draft. `ctx.catalog` não existe no host medido (F-05).
- **Frequência:** 1× por execução de `ctx.tool.transform` (setup/registro).
- **Integração:** `wired: true` ([p11-catalog.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-points/p11-catalog.ts)).
- **Shadow mode / Autoridade:** `mode: 'shadow'`, nunca chama `add`/`update`/`remove`.
- **Fallback:** Draft ausente ou sem os 6 membros-função → `refusal` (`draft.absent` / `draft.shape.unsupported`).
- **Risco / Custo:** Risco nulo; custo \$0.
- **Premissas abertas:** `PM-06` fechada para tools/skills (aberta apenas para `ctx.agent.transform`); `PM-08` (`ctx.model`/`ctx.provider` não exercitados como fonte de catálogo).
- **Evidência experimental:** `[MEDIDO]` `F-05`, `F-07`, PROBE-E §6.
- **Otimização:** Se `P11` evoluir para filtragem dinâmica de catálogo (economia de tokens de tool definitions), atenção ao limite de `ASK_CHOICE_MAX_LABELS = 255` e à descoberta em campo de [jev-field-validation-2026-11-05.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-field-validation-2026-11-05.md#L80-L82): `winner+fit` **não escala além de ~10 candidatos** em uma única pergunta (requer redesign tiered/tournament).

---

## 3. Registro Completo de Premissas (`PRE-*` e `PM-03`…`PM-18`)

Fonte: [decision-premises.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/pantheon/decision-premises.ts#L21-L140).

| ID | Status no Código | Enunciado Resumido | O que Bloqueia | Observação Forense |
|---|---|---|---|---|
| **PRE-01** | `closed` | P7 por evento era premissa negativa até medição; PROBE-D fechou C7; `session.idle`/`session.compacted` negativos permanecem medidos | Nada (registro histórico) | `[MEDIDO]` Fechada por PROBE-D |
| **PRE-02** | `open` | `prompt.skills` ausente torna `filterSkills` no-op; P2 não filtra no caminho default | Ativação de P2b (`PM-07`) | `[MEDIDO]` F-09 |
| **PM-03** | `open` | Origem da divergência de carrier da Fase 0a é hipótese (2.1.4 `session.id`) | Nada (registro histórico) | `[HIPÓTESE]` |
| **PM-04** | `open` | `reason:"overflow"` não induzível em 6 formatos de erro; compactação child medida (3/3), reinjeção de checkpoint não | `P9` / Fase 3 (C9) | `[MEDIDO]` PROBE-G §3.1–§3.2 |
| **PM-05** | `open` | Exclusividade do canal `system` não provada; modo `messages` nunca exercitado | `P9` / Fase 3 (e `P4`) | `[CONFIRMADO]` |
| **PM-06** | `closed` | Catálogos de skill e tool com Pantheon instalado foram medidos (F-26). `ctx.agent.transform` nunca exercitado | `P11` (Fase 6) apenas para agents | `[MEDIDO]` Parcialmente fechada |
| **PM-07** | `open` | `prompt.skills` / `prompt.agents` populados nunca observados | Ativação de `P1` / `P2b` | `[CONFIRMADO]` |
| **PM-08** | `open` | `ctx.model` / `ctx.provider` nunca exercitados como fonte de catálogo | `P11` / Fase 6 | `[CONFIRMADO]` |
| **PM-09** | `open` *(drift)* | `permission.evaluate` e `execute.before` registrados mas nunca disparados | `P5` / `P8` (C8) | `[CONFIRMADO]` **Drift**: PROBE-F mediu 9/10 paths; segue aberta no arquivo |
| **PM-10** | `open` | Idempotência de pacote/venv e reprodutibilidade clean-room não medidas | D7 / Fase 7 | `[CONFIRMADO]` |
| **PM-11** | `open` | Multiplicidade 1–8 de setup por execução inexplicada e não analisada | Risco de duplicação `P7`/`P9` | `[CONFIRMADO]` |
| **PM-12** | `closed` | Cobertura child/background por `session.execution.succeeded` (PROBE-D F-18–F-21: 13/13). Profundidade ≥2, imagem bg e failed/interrupted em child seguem não medidos | Nada (C7 fechada) | `[MEDIDO]` Fechada por PROBE-D |
| **PM-13** | `open` | "Change plan" do instalador não é preview: anuncia creates que não ocorrem | D7 / Fase 7 (e analogia em `P2`) | `[CONFIRMADO]` |
| **PM-14** | `open` | Dispatch V2 atual lê campo de envelope ausente do shape medido (`I-01`) | Leitura de payload Fase 4 | `[CONFIRMADO]` |
| **PM-15** | `open` | Backups do instalador acumulam material de credenciais sem aviso | D7 / Fase 7 | `[CONFIRMADO]` |
| **PM-16** | `open` *(drift)* | Honra da escrita de `event.effect` não medida | Ativação `P8` (C8 / PH5-1, PH5-5) | `[CONFIRMADO]` **Drift**: PROBE-F §3.4 mediu que `deny` escrito é honrado; segue aberta no arquivo |
| **PM-17** | `open` | Cap de 12 execuções de `P7` não tem superfície de reset medida | Qualquer claim sobre o cap de `P7` | `[CONFIRMADO]` |
| **PM-18** | `open` | BM25 vs embeddings não executado (ambiente offline, sem modelo de embedding) | Claim de ganho retrieval/token em `P4`/`P11` | `[BLOQUEADO]` (ambiente offline) |

---

## 4. Evidência Experimental da Série J (Contexto para Comparação)

`[MEDIDO]` Resultados reais em `bench/results/`:
- **Custo real reconciliado** ([cost-inventory-pre-stable-2026-11-07.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/cost-inventory-pre-stable-2026-11-07.md#L33-L37)): **275 decisões → \$0,0068** (**\$0,000025/decisão**).
- **Acurácia `delegation` após fix de descrições beta.12** ([jev-beta12-acceptance-2026-11-05.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-beta12-acceptance-2026-11-05.md#L11-L24)): **5/5 exatos** (antes: `hermes`/`aphrodite`/`demeter` caíam em `none` com 0.67–0.89).
- **Scorecard 16 cenários** ([jev-field-validation-2026-11-05.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-field-validation-2026-11-05.md#L28-L32)): **14/16 exatos** (8/8 em zero-dispatch-agent).
- **Pipeline E2E de skills** ([jev-field-validation-2026-11-05.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-field-validation-2026-11-05.md#L96-L108)): 1 chamada Jev `choice` (\$0,000018, conf 0.49) escolheu `pdf-processing-pro` entre 3 candidatos.
- **J1/J3/J4 baseline** ([j1-j3-field-baseline-2026-11-04.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/j1-j3-field-baseline-2026-11-04.md#L8-L17)): `J3` = 7 registros (`esc-cheap-c2`, shadow intacto); `J4` = 7 registros `q-7-review-yes` + skips de envelope; `J1` = 0 registros (todas as chamadas de bateria eram read-scope).
- **Expansão descartada** ([jev-field-validation-2026-11-05.md](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/bench/results/jev-field-validation-2026-11-05.md#L76-L84)): Jev como árbitro de chamada MCP = **não** (economia negativa: chamada paga bloqueando tool local grátis); Jev como vision spend gate = **adiado**.

---

## 5. Auditoria de Decisões Duplicadas (Plugin vs Zeus vs Especialistas vs Host OpenCode)

| Domínio de Decisão | Quem Decide Hoje | Sobreposição / Duplicação | Avaliação Forense |
|---|---|---|---|
| **Escolha de especialista (delegation)** | 1) `@zeus` (LLM principal) · 2) `pantheon_local_decision` (`local-orchestration.ts`) · 3) `pantheon_jev_decide(mode='delegation')` · 4) `P1` (`p1-agent.ts`, shadow) · 5) `local-decision-router.ts` (não chamado) | **5 mecanismos no código** para a mesma pergunta | `[CONFIRMADO]` `P1` e `recommendLocalDecision` são inertes; `@zeus` decide na prática, opcionalmente assistido por `pantheon_jev_decide` ou `pantheon_local_decision`. |
| **Seleção de skills** | 1) `@zeus` via `pantheon_skill_search` · 2) `local-decision-skills.ts` · 3) `pantheon_jev_decide(mode='skills')` · 4) `P2` (`p2-skill.ts`, shadow) | **4 mecanismos** | `[CONFIRMADO]` `P2` é no-op empírico; os 3 ativos formam uma escada (busca local → determinístico → Jev opcional). |
| **Classificação de complexidade / risco da tarefa** | 1) `P3` (`p3-complexity.ts`, dentro de `pantheon_local_decision`) · 2) `J3` (`jev-escalation.ts`, em `execute.before` de `subagent`) · 3) `command-autorouting.ts` (`suggestTierUp`) | **3 classificadores distintos** | `[CONFIRMADO]` Escalas incompatíveis (`P3`: 5 dims 0..2 `max`; `J3`: classifier de escalação shadow; `command-autorouting`: regex PT/EN). Nenhum altera despacho hoje. |
| **Autorização / segurança de tool call** | 1) `execute.before` (plugin hard barrier + `J1` se `enforce`) · 2) `permission.evaluate` (host + delegation policy + `P8` off + `evaluateAutoPermission`) · 3) `permission.assert` (host kill-switch para `decision.egress`) | **3 camadas de permissão** | `[CONFIRMADO]` Separadas por papel, mas `P8` é redundante e inerte diante da política de delegação e do `execute.before`. |
| **Verificação de saída / review** | 1) `@themis` (`pantheon_review_verdict`) · 2) `pantheon_jev_decide(mode='verify'|'review')` (`J4`) · 3) `P5` e `P10` (declarados, sem adaptador) | **Duplicação conceitual** | `[CONFIRMADO]` `P5` e `P10` não devem ser reimplementados separados de `review-verdict.ts` e `jev-rank-verify.ts`. |
| **Fim de execução / loop** | 1) `P7` (`p7-loop.ts`, flag off) · 2) `GoalLoopRunner.handleExecutionSucceeded` ([plugin.ts](https://github.com/ils15/pantheon-opencode/blob/76c355b151978f4d61d96620095a8d633097ca58/src/plugin.ts#L2025)) | **2 consumidores do mesmo evento** (`session.execution.succeeded`) | `[CONFIRMADO]` Mesmo sinal, sem estado compartilhado. `GoalLoopRunner` é ativo; `P7` é shadow/migration off. |
| **Compactação de contexto** | 1) `context-pruner.ts` (`pruneMessages`) · 2) `compaction-context.ts` (`<mission_context>`) · 3) `P9` (`p9-memory-compaction.ts`, shadow) · 4) Host OpenCode | **P9 observa antes do pruner, sem candidatos** | `[CONFIRMADO]` Não há conflito de mutação (P9 é read-only), mas P9 não recebe o pool real de memória nem se comunica com `context-pruner.ts`. |
