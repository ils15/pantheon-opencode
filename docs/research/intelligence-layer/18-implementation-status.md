# 18 — Status de Implementação (Pós-Commits `14e3e3d`, `17629ed`, `c3ddad6`, `ac9368c`)

**Repositório:** `ils15/pantheon-opencode`
**Base analisada:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
**Branch local atual:** `feat/pr2-instrumentation-and-fts5-fixes` *(empilhada sobre `fix/jev-1.16-validator-and-j1-scale`)*
**Data:** 2026-12-22

---

## 1. Matriz atualizada (antes vs. agora)

| Item | Status anterior (`14e3e3d`) | Status atual (`ac9368c`) | Commit / Arquivos | Observação honesta |
| :--- | :--- | :--- | :--- | :--- |
| **Bug da TUI (`decision-router-state.ts:276`)** | ✅ Contemplado | ✅ **Feito** | `14e3e3d` — `src/plugins/tui/src/decision-router-state.ts` | Valida contra `DECISION_KNOWN_MODEL_LISTS` (aceita toda a lista, não só o default). |
| **Bug de escala `J1` enforce (`0.8` em `0..4`)** | ✅ Contemplado | ✅ **Feito** | `14e3e3d` — `src/pantheon/jev-risk-gate.ts` | Normaliza `risk / (J1_RISK_SCORE_LEVEL_COUNT - 1)` antes de comparar com `threshold`. |
| **Todos os 6 modelos da matriz experimental** | ✅ Contemplado | ✅ **Feito** | `14e3e3d` — `scripts/install/decision-router-config.mjs`, `decision-router-state.ts` | `openrouter-jev` (`typesafe/jev-1.16` default + `jev-1.14`, `jev-1.13`, `~typesafe/jev-latest`, `google/gemini-decision-2`, `liquid/d1.3-ultra`, `liquid/d1.3`, `perplexity/pplx-decider-v1.3:free`, `openai/gpt-6-luna-decisions`), `opencode-go-jev` (`jev-1.16` default + `jev-1.14`, `gemini-decision-1`, `gpt-6-luna-decision`), `opencode-console-jev` (`jev-1.13-free` default + os 7 ativos). |
| **Modelo diferente por *tipo de decisão*** | ❌ Não contemplado | ✅ **Feito (`schema_version: 3`)** | `ac9368c` — `decision-router-config.mjs/.d.mts`, `jev-decisions.ts`, `decision-router-state.ts`, `decision-router-v3-routes.test.ts` | Campo `routes` por tipo (`J1`, `J2`, `J3`, `J4`, `classification`, `routing`, `ranking`, `verify`, `review`, `escalation`), migração transparente `v1/v2 → v3`, upgrade automático em `writeUserDecisionRouterConfig` para v2 válido, e `resolveNativeJevRoute(..., decisionType)` preservando gates de consentimento e orçamento. |
| **Correção FTS5 V1→V2 & escape de aspas** | ❌ Não contemplado | ✅ **Feito** | `17629ed` — `src/mcp/memory_mcp.py`, `src/pantheon/native-memory-tools.ts` | Stopwords EN + PT-BR, prefixo `*` apenas para tokens `>= 4`, escape de aspas (`""`), remoção de pontuação de borda. |
| **Mirror JSONL no `J1` + schema de telemetria estendido** | ❌ Não contemplado | 🟡 **Parcial (schema + J1 mirror feitos; wiring nos call sites falta)** | `17629ed` — `src/plugin.ts`, `src/pantheon/j-telemetry-file.ts` | `j1Mirror` já está conectado. `mirrorProjection` já aceita todos os campos opcionais (`requestedModel`, `effectiveModel`, `latencyMs`, `inputTokens`, `outputTokens`, `cachedTokens`, `allowance`, `providerCostUsd`, `recommendedDecision`, `executedDecision`, `outcome`, `fallbackReason`, `embeddingModel`, `embeddingDimensions`). **Falta** popular esses campos nos call sites (`jev-decision-tool.ts`, `jev-risk-gate.ts`, `jev-escalation.ts`, `jev-quality-score.ts`) a partir das respostas reais do host. |
| **`memory_embeddings_v2` (zero-weight + 5 metadados)** | ❌ Não contemplado | 🟡 **Parcial (módulo + testes feitos; wiring no `memory_search` falta)** | `c3ddad6` — `src/pantheon/memory-embeddings.ts`, `tests/pantheon/memory-embeddings.test.ts` | Implementado com `globalThis.fetch`, `base64` → `Float32Array`, truncamento MRL + L2 norm, Verified ZDR no OpenRouter, os 5 metadados (`model_id`, `dimensions`, `content_hash`, `embedding_version`, `updated_at`), *fail-open* para FTS5 e zero deps npm extras. **Falta** conectar como caminho opt-in em `native-memory-tools.ts` (`memory_store` / `memory_search`). |
| **Recuperação híbrida (FTS5/BM25 + embeddings + RRF)** | ❌ Não contemplado | 🟡 **Parcial (função RRF + testes feitos; wiring falta)** | `c3ddad6` — `src/pantheon/memory-embeddings.ts` | `reciprocalRankFusion()` está implementada e testada isoladamente. **Falta** integrar ao fluxo real de `memory_search` quando embeddings estiverem habilitados. |
| **Bundles pré-compilados** | ✅ (commit `14e3e3d`) | ✅ **Feito** | `14e3e3d`, `c3ddad6` — `scripts/decision-router-egress.mjs`, `src/plugin/index.js`, `src/plugins/tui/dist/tui.js`, `tui.js.map` | Reconstruídos com `build:decision-router`, `build:plugin` e `pantheon-tui` build. |
| **Push / PR / bump / publicação no npm** | ⏳ Pendente | ⏳ **Falta fazer** | — | Ainda local na branch (`2.10.0` no npm). Push retornou `403` porque `ils15/pantheon-opencode` não está anexado aos recursos deste projeto. |

---

## 2. O que foi validado (100% offline, sem gasto de API)

- `node --test tests/install-decision-router-config.test.mjs tests/tui-decision-router-state.test.mjs` → **40/40 passed**
- `npx tsx tests/pantheon/jev-risk-gate.test.ts` → **26 checks passed**
- `npx tsx tests/pantheon/jev-decisions.test.ts` → **all offline checks passed**
- `npx tsx tests/pantheon/pr2-instrumentation-and-fts5.test.ts` → **all passed**
- `python3 -m py_compile src/mcp/memory_mcp.py` → **OK**
- `npx tsx tests/pantheon/memory-embeddings.test.ts` → **all passed**
- `npm run build:decision-router`, `npm run build:plugin`, `npm --workspace src/plugins/tui run build` → **OK**

---

## 3. Lista objetiva do que ainda FALTA fazer

1. **Ligar o `memory-embeddings.ts` ao runtime (`native-memory-tools.ts`)** atrás de flag/consent opt-in (`memory_store` indexa sob demanda com skip por `content_hash`; `memory_search` combina FTS5 + `searchMemoryEmbeddingsV2` via `reciprocalRankFusion`, com *fail-open* para BM25).
2. **Popular os novos campos de `j-telemetry-file.ts` nos call sites reais** (`jev-decision-tool.ts`, `jev-risk-gate.ts`, `jev-escalation.ts`, `jev-quality-score.ts`) — especialmente `requestedModel`, `effectiveModel`, `latencyMs`, `inputTokens`, `outputTokens`, `cachedTokens`, `allowance`, `providerCostUsd`, `fallbackReason` e `outcome`.
3. **Evoluir `decision-router.json` para `schema_version: 3`** (opcional) para permitir modelos distintos por tipo/ponto de decisão (`J1` ≠ `J3` ≠ `review`).
4. **Executar os experimentos no servidor (OpenCode `2.6.4`, saldo de 56 chamadas):**
   - **D9** — Decision Intelligence (comparar os 6 modelos contra regras determinísticas).
   - **D10** — Autonomia (fluxos completos com roteamento assistido).
   - **PM-18 / Memória** — FTS5 limpo vs. embeddings vs. híbrido RRF (`qwen/qwen3-embedding-8b`, `perplexity/pplx-embed-v1-0.6b`, `mongodb/voyage-code-4`).
5. **Backlog do roadmap (`14-roadmap.md`):**
   - Unificar `DOMAIN_LEXICON` PT/EN em `local-decision-agents.ts` (hoje `0/5` nos prompts PT-BR).
   - Expiração automática de holds mortos no ledger SQLite.
   - Compactação do schema de `pantheon_step_ledger` (`~1.285 tok`).
   - Limpeza de código morto (`recommendLocalDecision`, `session.idle`/`session.compacted`).
6. **Publicação e docs:**
   - Subir branch `feat/pr2-instrumentation-and-fts5-fixes`, abrir PR, fazer merge, bump de versão (`2.10.1` ou `2.11.0`) e publicar no npm.
   - Decidir se os documentos em `docs/research/intelligence-layer/` entram em commit/PR separado.

---

## 4. Como subir agora

```bash
git push -u origin feat/pr2-instrumentation-and-fts5-fixes
gh pr create -R ils15/pantheon-opencode --base main --head feat/pr2-instrumentation-and-fts5-fixes \
  --title "feat(intelligence-layer): jev-1.16 + decision matrix, TUI/J1 fixes, FTS5 parity, J-telemetry & memory_embeddings_v2"
```
