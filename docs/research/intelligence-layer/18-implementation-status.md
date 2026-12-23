# 18 — Status de Implementação na `v2.11.0`

> **Base analisada pelos relatórios `00`–`17`:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`).
> Este documento registra o que daquela lista entrou na `v2.11.0`.

## Entrou

| Item | Onde | Observação |
| --- | --- | --- |
| Seleção de modelo na TUI | `src/plugins/tui/src/decision-router-state.ts` | Aceita toda a lista de modelos do provedor, não só o padrão |
| Escala do `J1` em `enforce` | `src/pantheon/jev-risk-gate.ts` | O risco `0..4` é normalizado para `0..1` antes de comparar com o limiar |
| Matriz com `jev-1.16` e modelos alternativos | `scripts/install/decision-router-config.mjs` | Os modelos do OpenCode Go e do Console foram conferidos no catálogo público; os do OpenRouter, não |
| Modelo por tipo de decisão | `decision-router.json`, `schema_version: 3`, campo `routes` | Migra v1 e v2; mudar uma rota revoga o consentimento anterior |
| Paridade do FTS5 e escape de aspas | `src/mcp/memory_mcp.py`, `src/pantheon/native-memory-tools.ts` | Stopwords EN e PT-BR; prefixo só a partir de 4 caracteres |
| Telemetria do `J1` em disco e métricas de chamada | `src/plugin.ts`, `src/pantheon/j-telemetry-file.ts`, `src/pantheon/decision-shadow.ts` | `J1`, `J3` e `J4` gravam modelo, latência, tokens e custo quando o host os informa |
| Busca híbrida na memória (FTS5 + embeddings + RRF) | `src/pantheon/memory-embeddings.ts`, `src/pantheon/native-memory-tools.ts` | Desligada por padrão; ver [MEMORY.md](../../MEMORY.md#optional-semantic-search) |

## Não entrou

1. **Medições ao vivo:** `D9`, `D10` e `PM-18` (FTS5 contra embeddings contra híbrido). O ganho da busca híbrida ainda não foi medido.
2. Léxico PT/EN único em `local-decision-agents.ts` (hoje `0/5` nos prompts PT-BR do relatório `05`).
3. Expiração automática de reservas presas no ledger.
4. Compactação do schema de `pantheon_step_ledger`.
5. Remoção de `recommendLocalDecision` e dos ramos `session.idle` e `session.compacted`.
6. Redação de segredos na escrita da memória.

## Recomendações que perderam o objeto

O `goal-loop-runner`, citado nos relatórios `00`, `03` e `09`, foi removido na `v2.11.0`: nada o iniciava, e o host oferece `/goal`.
