# 02 — Ecossistema TypeSafe JEV e Integração Atual no Pantheon

- **Repositório:** `ils15/pantheon-opencode`
- **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
- **Data da pesquisa:** 2026-12-22
- **Escopo:** Auditoria estática dos 9 arquivos de integração JEV do Pantheon + fontes primárias externas (TypeSafe, OpenRouter, OpenCode Go, OpenCode Console, Google AI Studio).
- **Legenda de evidência:** `[CONFIRMADO]` fato verificado em código/doc primária · `[MEDIDO]` métrica publicada por fonte primária/OpenRouter · `[HIPÓTESE]` inferência ainda não testada · `[REFUTADO]` contrariado por evidência · `[BLOQUEADO]` não verificável sem acesso/execução externa.

---

## 1. Resumo Executivo

1. `[CONFIRMADO]` **Jev 1.16 (`jev-1.16.0` / `typesafe/jev-1.16`) é o novo padrão de produção (LTSafe):** lançado em 2026-12-16, possui suporte garantido de 24 meses (até 2028-12-16) com aviso mínimo de depreciação de 12 meses. Preço promocional de **$0.021/M input tokens** até **2026-12-31 (UTC)**, retornando a **$0.042/M** em 2027-01-01; output grátis. A TypeSafe sinalizou aviso de depreciação iminente para `1.13.0` e `1.14.0` no mês seguinte ao lançamento.
2. `[CONFIRMADO]` **Catálogo do Pantheon está defasado:** `DECISION_ROUTER_MODELS` em `scripts/install/decision-router-config.mjs` não lista `jev-1.16`, `gemini-decision-1`, `gemini-decision-2` nem `gpt-6-luna-decision`. Em `opencode-console-jev`, só há `jev-1.13-free` (enquanto `NATIVE_STOCK_DECISION_ROUTES` ainda fixa `jev-1.13`).
3. `[CONFIRMADO]` **Bug silencioso no TUI:** em `src/plugins/tui/src/decision-router-state.ts:276`, `applyDecisionRow` rejeita qualquer opção cujo modelo difira de `DECISION_KNOWN_MODELS[provider]`, impedindo selecionar `openrouter-jev/typesafe/jev-1.13` e `openrouter-jev/~typesafe/jev-latest` mesmo estando em `DECISION_TARGET_CYCLE`.
4. `[CONFIRMADO]` **Subaproveitamento da API oficial:** o Pantheon limita requisições a **4 perguntas** (`JEV_DECISION_MAX_QUESTIONS`), **32 opções** (`JEV_DECISION_MAX_CHOICES`), **apenas texto** (≤12.000 chars), descarta `probabilities` (distribuição completa) e `legend` em `consumeJevDecisionResult`, não suporta `box` e usa `"none"` dentro de `choice` em vez do padrão oficial **Companion Noul**.
5. `[CONFIRMADO]` **H08 (alias `latest` vs versão pinada):** pinagem (`jev-1.16`) é fortemente recomendada para gates com thresholds calibrados e previsibilidade de custo. O alias `~typesafe/jev-latest` redireciona para `jev-1.16` no OpenRouter em 2026-12-22, mas não tem preço próprio e pode divergir temporariamente da API direta.

---

## 2. Separação de Namespaces: Pantheon vs APIs Oficiais

| Conceito | Nome interno (Pantheon) | Provedor / API Oficial | Observação |
| --- | --- | --- | --- |
| Provedor Console | `opencode-console-jev` | host `opencode` (`https://opencode.ai/inference/systemone/v1/systemone`) | `[CONFIRMADO]` Mapeado em `jev-decisions.ts:45-49` |
| Provedor Go | `opencode-go-jev` | host `opencode-go` (`https://opencode.ai/inference/go/systemone/v1/systemone`) | `[CONFIRMADO]` Sem desconto Go; preço de lista ($10/$40/$15 mensal) |
| Provedor OpenRouter | `openrouter-jev` | host `openrouter` (`POST /api/v1/decisions` ou `/api/v1/systemone`) | `[CONFIRMADO]` Mesma chave OpenRouter em ambas superfícies |
| Provedor TypeSafe direto | `typesafe-ai` (via `opencode.json`) | `https://api.typesafe.ai/v1` (US-only: `api.us.typesafe.ai`, +10%) | `[CONFIRMADO]` Não faz parte de `DECISION_ROUTER_MODELS`; provisionado via `provisionTypesafeHostProvider` |
| Primitiva booleana | `predicate` (no `NativeDecisionRequest`) | `noul` (TypeSafe / OpenRouter / OpenCode) | `[CONFIRMADO]` Retorna probabilidade `[0, 1]`; sem campo `confidence` separado |
| Opções de `choice` | `choices: [{ value, description? }]` | `criteria: { [id]: description }` | `[CONFIRMADO]` Tradução feita pelo host OpenCode |
| Níveis de `score` | `levels: [{ label, description? }]` | `criteria: string[]` | `[CONFIRMADO]` Escala ordenada; retorna `score`, `legend`, `probabilities`, `confidence` |
| Modos de alto nível | `skills`, `delegation`, `review`, `rank`, `order`, `verify` | **Não existem na API nativa** | `[CONFIRMADO]` São abstrações compostas no Pantheon sobre `choice`, `score` e `predicate` |
| Endpoint de OpenAI direto | `openai-decisions` | Bloqueado no Pantheon | `[CONFIRMADO]` Deliberadamente excluído de `NATIVE_JEV_HOST_PROVIDERS` |

---

## 3. Modelos Ativos, Versões, Preços e Desempenho

### 3.1 Modelos ativos no OpenCode Console do usuário e fontes oficiais

| Modelo (ID) | Família / Origem | Preço Input (USD/1M) | Preço Output | Cached Read / Write | Contexto | Status / Fonte |
| --- | --- | --- | --- | --- | --- | --- |
| `jev-1.16` (`jev-1.16.0` / `typesafe/jev-1.16`) | TypeSafe (LTSafe) | **$0.021** até 2026-12-31 UTC; **$0.042** em 2027-01-01 | Free | — / — | 64K padrão / 262K long-context (32K/pergunta padrão) | `[CONFIRMADO]` OpenCode Go/Console, OpenRouter, blog TypeSafe |
| `jev-1.14` (`jev-1.14.0` / `typesafe/jev-1.14`) | TypeSafe | **$0.042** | Free | — / — | 262K (long-context >~32KB ou imagem) | `[CONFIRMADO]` Aviso de depreciação previsto em ~1 mês (blog 2026-12-16) |
| `jev-1.13` (`jev-1.13.0` / `typesafe/jev-1.13`) | TypeSafe | **$0.042** | Free | — / — | 262K | `[CONFIRMADO]` Aviso de depreciação previsto em ~1 mês |
| `jev-1.13-free` | TypeSafe (OpenCode) | **Free** (tempo limitado) | Free | — / — | — | `[CONFIRMADO]` Executa Jev 1.13 no OpenCode Console |
| `~typesafe/jev-latest` | OpenRouter alias | Sem preço fixo (herda destino) | Free | — / — | Até 262K (herda destino) | `[CONFIRMADO]` Em 2026-12-22 redireciona para `Jev 1.16` no OpenRouter |
| `gemini-decision-1` | Google | **$0.10** | Free | N/D | — | `[CONFIRMADO]` OpenCode Go/Console; aceita texto, imagem, áudio, vídeo, PDF |
| `gemini-decision-2` | Google | **$0.10** | Free | Não suportado | 262K padrão | `[CONFIRMADO]` Lançado 2026-12-15 (Google Blog/AI Studio/OpenRouter); ativo no Console do usuário (ainda ausente na tabela estática de `opencode.ai/docs/console/models/` consultada em 2026-12-22) |
| `gpt-6-luna-decision` | OpenAI | **$0.10** (≤272K) / **$0.20** (>272K) | Free | **$0.01** / **$0.125** (≤272K); **$0.02** / **$0.25** (>272K) | >272K tier | `[CONFIRMADO]` OpenCode Go/Console; aceita texto e imagem |

> **Nota de billing TypeSafe/Google/OpenCode:** `[CONFIRMADO]` o `state` compartilhado é cobrado **uma vez por requisição** independentemente do número de perguntas avaliadas em paralelo. Descrições longas em opções de `choice` entram no custo de input e podem superar o tamanho do próprio `state`.

### 3.2 Latência, disponibilidade e benchmarks publicados (fontes primárias/OpenRouter)

- **`typesafe/jev-1.16` (OpenRouter, 2026-12-22):** `[MEDIDO]` latência P50 **0.09s** (padrão) / **0.11s** (ZDR); uptime 3d **100.00%**; availability 3d **99.99%**. (Nota: página também mostra weighted average efetivo `$0.04197/M` vs listed promocional `$0.021/M` — divergência provável de período/roteamento no catálogo.)
- **`typesafe/jev-1.14` (OpenRouter / Artificial Analysis Decision Index, 2026-12-22):** `[MEDIDO]` latência P50 **0.06s–0.07s** (avg 1w **0.08s** ZDR / **0.09s** padrão); uptime 3d **100.00%**; Decision Index **66.0** (#15/26), Brier geral **0.190**, EvalSafe-O*NET-AA **9100.0** (#2/26, Brier **0.070** #1/26).
- **`gemini-decision-2` (Google Blog / DataCamp / OpenRouter, 2026-12-15/16):** `[MEDIDO]` Artificial Analysis Decision Index **79.0** (#1 empatado, vs **66.0** de `gemini-decision-1` e `jev-1.14`); latência **123 ms/task** (vs **211 ms** de `gemini-decision-1`).
- **Batching / Speculative fan-out (TypeSafe docs):** `[MEDIDO]` cookbook *Parallel questions* reporta que agrupar 13 perguntas em 1 chamada é **12.2× mais barato** e **11.8× mais rápido** que 13 chamadas separadas, sem alteração nas respostas.
- **`jev-1.16` benchmark dedicado no Artificial Analysis:** `[BLOQUEADO]` não publicado no blog da TypeSafe (2026-12-16) nem exibido na página do OpenRouter consultada.

---

## 4. Primitivas, Confiança e Abstenção

### 4.1 Contrato oficial TypeSafe (`docs.typesafe.ai/primitives` e `/confidence`)

| Primitiva | Retorno oficial | Semântica de incerteza / confiança |
| --- | --- | --- |
| `choice` | `choice`, `probabilities`, `confidence` | `confidence = (p_max - 1/n) / (1 - 1/n)`. Doc recomenda usar `probabilities[choice]` (não só `confidence`) para decidir se age. Até **255 opções**. |
| `score` | `score`, `legend`, `probabilities`, `confidence` | `score = Σ (nível × p)`. `confidence` baseado em MAD vs distribuição uniforme (adjacência penaliza menos). Ler `probabilities` quando houver divisão bimodal. |
| `noul` | `noul` (`[0, 1]`) | Sem campo `confidence` separado (`|2p - 1|` equivale à escala de `choice`). Recomendação inicial: **>0.7 sim, <0.3 não**, faixa intermediária tratada como incerta. |
| `box` | `box { top, bottom, left, right }`, `confidence` | Apenas Jev 1.14+ (`1.13` retorna 400). **Não possui resposta "not found"** — parear com `noul` na mesma chamada. |

- `[CONFIRMADO]` **Abstenção recomendada:** em `choice`, a doc oficial alerta contra incluir `"other"`/`"none"` como opção concorrente; recomenda **Companion Noul** paralelo perguntando se alguma opção se aplica.
- `[CONFIRMADO]` **Batching:** não existe primitiva `batch` separada na API System One — múltiplas perguntas são enviadas no mesmo objeto `questions` em 1 chamada paralela.

---

## 5. Estado Atual da Integração no Pantheon (9 Arquivos Auditados)

- **`src/pantheon/native-decisions.ts`**: amarra contratos aos tipos `@opencode/plugin@2.2.5` (`Context['experimental']['generate']['decisions']`). Define `NATIVE_STOCK_DECISION_ROUTES` apenas com `opencode/jev-1.13` e `openrouter/typesafe/jev-1.13`. `NATIVE_DECISION_MAX_PROMPT_LENGTH = 12_000`.
- **`src/pantheon/jev-decisions.ts`**:
  - Mapeia provedores em `NATIVE_JEV_HOST_PROVIDERS` (`openrouter-jev → openrouter`, `opencode-go-jev → opencode-go`, `opencode-console-jev → opencode`). Removeu gate de presença em `model.list()` (modelos de decisão não aparecem no catálogo de chat).
  - Limites rígidos: `JEV_DECISION_MAX_QUESTIONS = 4`, `JEV_DECISION_MAX_CHOICES = 32`, `JEV_DECISION_MAX_SCORE_LEVELS = 10` (2..10).
  - Input exclusivamente texto (`[{ type: 'text', text: state }]`); presets `skills` e `delegation` incluem `{ value: 'none' }` diretamente em `choices`.
  - `consumeJevDecisionResult` aceita apenas `choice`, `score`, `predicate`, `error` e descarta `probabilities`, `legend` e qualquer metadado adicional.
- **`src/pantheon/jev-decision-tool.ts`**: expõe `pantheon_jev_decide` (Zeus-only por padrão; especialistas via `PANTHEON_JEV_SPECIALIST_CALLERS` apenas para perguntas explícitas). Gate chain compartilhado (`runGatedNativeJevCall`): config → consent → ledger reserve → `permissionAssert` → `decide` → reconcile fail-closed. (Obs.: pequena duplicação de texto em `TOOL_DESCRIPTION:930-934` após `mode: "order"`.)
- **`src/pantheon/jev-risk-gate.ts`** (`J1`): observa `execute.before` de ferramentas `write`/`execute` com timeout de 2s. Modos `off|shadow|warn|enforce` (`warn` ainda é alias de `shadow`). **Envia apenas `{ tool_name, scope, tool_input_sha256 }`** (sem caminho, argumento ou texto do comando). Threshold padrão de `enforce`: `0.8` sobre score ordinal 0..4 (`J1_RISK_SCORE_LEVEL_COUNT = 5`).
- **`src/pantheon/jev-escalation.ts`** (`J3`): shadow-only em dispatches `subagent` (timeout 2s). **Envia apenas `{ delegateId, stateHash, stateLength, hasRiskWord }`** (Brief nunca sai da máquina). Três rails locais (`risk_word`, `pinned_model`, `stateLength > 8_000`) + threshold `complexity ≤ 4` (escala 9 níveis) → `cheap` (`opencode/mimo-v2.6-flash`).
- **`src/pantheon/jev-quality-score.ts`** (`J4`): `mode: "review"` on-demand. Envia apenas métricas estruturais + até 4 critérios (1–120 chars, sem paths/credenciais). Pergunta `quality` (score 9 níveis) + `needs_review` (`predicate`, threshold `0.5`). Veredito advisory (`flag-for-review` só quando `needsReview === true`).
- **`src/pantheon/jev-rank-verify.ts`**:
  - `mode: "rank"`: 2–20 candidatos, mas retorna só `{ winner, winnerFit }` (limitação assumida de 1 escalar/pergunta).
  - `mode: "order"`: 2–4 candidatos (1 pergunta `score` por candidato; preso em `JEV_DECISION_MAX_QUESTIONS = 4`).
  - `mode: "verify"`: 1–4 claims (1 `predicate`/claim) + `state` opcional. Faixas: `<0.35 FAIL`, `0.35–0.65 UNVERIFIABLE`, `>0.65 PASS`, falha/ausência → `BLOCK` (fail-closed).
- **`scripts/install/decision-router-config.mjs`**:
  - `DECISION_ROUTER_MODELS`: `openrouter-jev` (`typesafe/jev-1.14`, `typesafe/jev-1.13`, `~typesafe/jev-latest`), `opencode-go-jev` (`jev-1.14`), `opencode-console-jev` (`jev-1.13-free`). **Sem `jev-1.16`, `gemini-decision-1/2`, `gpt-6-luna-decision`.**
  - `provisionTypesafeHostProvider` (L641-647): define `modelID: targetModel === 'jev-1.14.0' ? 'jev-latest' : targetModel` (indireção implícita para alias).
- **`src/plugins/tui/src/decision-router-state.ts`**:
  - Replica a matriz com `DECISION_KNOWN_MODELS` (1 modelo default por provedor) e `DECISION_TARGET_CYCLE` (5 alvos).
  - **Bug em L276:** `if (DECISION_KNOWN_MODELS[provider] !== model) return config` impede selecionar `typesafe/jev-1.13` e `~typesafe/jev-latest` no TUI.

---

## 6. Matriz Comparativa

| CAPACIDADE | API OFICIAL | PANTHEON ATUAL | OPORTUNIDADE | RISCO |
| --- | --- | --- | --- | --- |
| **Catálogo de versões / LTSafe** | `jev-1.16` (LTSafe até 2028-12, $0.021/M promocional → $0.042/M), `gemini-decision-2` (Index 79.0), `gpt-6-luna-decision` (cached $0.01/M) | Só `jev-1.13`/`1.14`/`1.13-free` e `~typesafe/jev-latest` em `DECISION_ROUTER_MODELS` e stock routes | Adicionar `jev-1.16` (default), `gemini-decision-1/2` e `gpt-6-luna-decision`; remover dependência de `1.13`/`1.14` antes da depreciação | `[CONFIRMADO]` Quebra de disponibilidade após depreciação de `1.13`/`1.14`; recalibração necessária ao trocar de modelo |
| **Primitiva `noul` / `choice` / `score`** | Suporte nativo com retorno completo (`probabilities`, `legend`, `confidence` em `choice`/`score`; `noul` em `[0,1]`) | Mapeia `predicate`↔`noul`, `choice`, `score`, mas descarta `probabilities` e `legend` no consumidor | Expor `probabilities` e `legend` em `JevDecisionAdviceAnswer` para thresholds por ação e detecção de scores bimodais | `[CONFIRMADO]` Maior payload interno e ajuste de schema/testes de contrato em `consumeJevDecisionResult` |
| **Abstenção em `choice`** | Padrão **Companion Noul** paralelo em vez de `"none"` concorrendo com opções | Presets `skills` e `delegation` inserem `{ value: 'none' }` dentro do `choice` | Enviar pergunta `noul` (`any_fits`) junto com o `choice` sem opção `none` na mesma chamada | `[HIPÓTESE]` Pode exigir recalibração de threshold do `any_fits` em prompts curtos |
| **Primitiva `box` (localização em imagem)** | Suportada por Jev 1.14/1.16 (sem "not found"; parear com `noul`) | Não suportada | Habilitar somente se o Pantheon ganhar fluxos de inspeção de UI/screenshot | `[CONFIRMADO]` Formato ainda marcado como *early feature* sujeito a mudanças entre releases |
| **Batch / Fan-out paralelo** | Sem limite fixo de perguntas (limitado por contexto 64K/262K; 12.2× mais barato / 11.8× mais rápido no cookbook) | Travado em `JEV_DECISION_MAX_QUESTIONS = 4` e `JEV_DECISION_MAX_CHOICES = 32` | Elevar teto para suportar `mode: "order"` com 2–20 candidatos e especulativo em `J1`/`J3`/`J4` em 1 única chamada | `[CONFIRMADO]` Custo cresce com tokens das descrições; validar compatibilidade com `@opencode/plugin` |
| **Formato de `state`** | `string`, JSON estruturado (com paths backticked), array e multimodal (`image_url`; áudio/vídeo/PDF no Gemini Decision) | Apenas string plana ≤12.000 chars (`[{ type: 'text', text }]`) | Permitir `state` JSON estruturado nos modos explícitos e `verify` para melhorar precisão de referência | `[CONFIRMADO]` Superfície maior para vazamento de segredos se não mantiver allowlist/sanitização |
| **Qualidade de sinal em `J1` (Risk Gate)** | Cookbooks oficiais avaliam o comando/argumentos reais + intenção do usuário | Envia apenas `tool_name`, `scope` e `tool_input_sha256` (zero conteúdo) | Avaliar uso de features estruturais locais seguras (ex.: classe de flags/destrutividade) sem enviar segredos | `[HIPÓTESE]` Com apenas hash SHA-256, `J1` pode colapsar para classificação estática da ferramenta |
| **Qualidade de sinal em `J3` (Escalation)** | Classificação de complexidade baseada no texto/estrutura real da tarefa | Envia apenas `delegateId`, `stateHash`, `stateLength`, `hasRiskWord` | Usar contagens estruturais (nº arquivos, módulos, tipo de operação) no template antes de considerar egress | `[CONFIRMADO]` Threshold `complexity ≤ 4` sobre escala 0..8 com poucos sinais pode gerar viés sistemático |
| **Bug de escala em `J1 enforce`** | `score` retorna posição ponderada no intervalo `0..(L-1)` (`0..4` para 5 níveis) | `J1_ENFORCE_THRESHOLD_DEFAULT = 0.8` em `jev-risk-gate.ts:138` sobre 5 níveis (escala `0..4`, **não** `0..1`) | Normalizar `score / (levels - 1)` ou recalibrar threshold para escala `0..4` antes de ativar `enforce` | `[CONFIRMADO]` Com threshold `0.8` em escala `0..4`, qualquer risco `≥ low` (nível 1) bloqueia a ferramenta |
| **Bug de seleção no TUI** | Modelos selecionáveis por provedor | `decision-router-state.ts:276` rejeita qualquer modelo ≠ `DECISION_KNOWN_MODELS[provider]` | Validar contra a lista completa de modelos permitidos por provedor | `[CONFIRMADO]` Usuários não conseguem trocar para `jev-1.13` ou `~typesafe/jev-latest` pela UI |

---

## 7. Avaliação da Hipótese H08 (Alias `latest` vs Versão Pinada)

**Hipótese H08:** *"Usar o alias `~typesafe/jev-latest` (ou `jev-latest`) reduz manutenção e garante automaticamente o melhor modelo e custo-benefício em produção."*

**Veredito:** `[REFUTADO]` para gates de produção com thresholds calibrados e orçamento estrito; `[CONFIRMADO]` apenas para exploração/descoberta.

Evidências:
1. `[CONFIRMADO]` **Calibração quebra entre versões:** tanto a TypeSafe (`blog/jev-1-16`, nota 4) quanto o Google (`Gemini Decision 2`) recomendam explicitamente **recalibrar thresholds** ao mudar de versão, pois as distribuições de probabilidade são específicas de cada modelo.
2. `[CONFIRMADO]` **Sem preço próprio fixo:** no OpenRouter, `~typesafe/jev-latest` não tem preço fixo — cada chamada é faturada pelo modelo de destino. Isso fragiliza o teto por decisão (`per-decision-usd`) e a reconciliação do ledger fail-closed.
3. `[CONFIRMADO]` **Descompasso entre provedores:** em 2026-12-22, `~typesafe/jev-latest` já aponta para `Jev 1.16` no OpenRouter, enquanto fontes técnicas pós-lançamento (Rezolve.ai) documentaram que `jev-latest` na API direta permaneceu apontando para `jev-1.14` logo após o lançamento de 2026-12-16.
4. `[CONFIRMADO]` **Existência de LTSafe:** `jev-1.16.0` elimina o argumento operacional de "precisar do alias para evitar depreciação rápida", oferecendo 24 meses garantidos (até 2028-12-16) e aviso mínimo de 12 meses.

**Recomendação:** pinar `jev-1.16` (OpenCode Go/Console) e `typesafe/jev-1.16` (OpenRouter) como padrão, manter `gemini-decision-2` como opção de maior acurácia (Decision Index 79.0 vs 66.0 de `jev-1.14`) para decisões críticas de baixo volume, e manter `~typesafe/jev-latest` apenas como opção explícita de benchmark/teste — corrigindo também o mapeamento implícito `jev-1.14.0 → jev-latest` em `provisionTypesafeHostProvider`.

---

## 8. Fontes Primárias Consultadas

- TypeSafe Docs — Primitives (Questions): `https://docs.typesafe.ai/primitives`
- TypeSafe Docs — Score: `https://docs.typesafe.ai/primitives/score`
- TypeSafe Docs — Confidence: `https://docs.typesafe.ai/confidence`
- TypeSafe Blog — *Jev 1.16: One small step for model number, one giant leap for prod* (2026-12-16): `https://typesafe.ai/blog/jev-1-16`
- OpenRouter — Jev Documentation: `https://openrouter.ai/docs/guides/community/jev`
- OpenRouter — Jev 1.16: `https://openrouter.ai/typesafe/jev-1.16`
- OpenRouter — Jev 1.14: `https://openrouter.ai/typesafe/jev-1.14`
- OpenRouter — Jev Latest: `https://openrouter.ai/~typesafe/jev-latest`
- OpenCode Go Docs: `https://opencode.ai/docs/console/go/`
- OpenCode Console Models Docs: `https://opencode.ai/docs/console/models/`
- Google Blog — *Gemini Decision 2: A frontier decision model* (2026-12-15): `https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-decision-2/`
- Google AI Studio — *Gemini Decision 2*: `https://aistudio.google.com/docs/models/gemini-decision-2`
