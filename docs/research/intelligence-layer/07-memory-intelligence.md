# 07 — Memory Intelligence (SWARM 06)

- **Repositório:** `/home/antigravity/ils15/pantheon-opencode`
- **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
- **Escopo:** `src/mcp/memory_mcp.py`, `src/pantheon/native-memory-tools.ts`, `src/pantheon/strategy-store.ts`, `src/pantheon/strategy-tool.ts`, `src/pantheon/playbook-loop.ts`, ponto de decisão `P4`, `bench/results/memory-persistence-mcp-eval-20261027.md`, `docs/MEMORY-STATE-MATRIX.md` e `docs/reference/native-decisions.md`.
- **Legenda de evidência:** `[CONFIRMADO]` (lido no código/doc), `[MEDIDO]` (executado em teste isolado ou benchmark), `[HIPÓTESE]` (não provado em produção/end-to-end), `[REFUTADO]` (contrariado por medição), `[BLOQUEADO]` (depende de mudança de design ou credencial externa).

---

## 1. Resumo Executivo

1. **Recuperação estritamente lexical (FTS5 BM25):** tanto o servidor legado Python (`src/mcp/memory_mcp.py`) quanto o store nativo V2 (`src/pantheon/native-memory-tools.ts`) e o store de estratégias (`src/pantheon/strategy-store.ts`) usam **apenas** SQLite FTS5 com `tokenize='porter unicode61'`, sem embeddings, sem `sqlite-vec` e sem fallback semântico `[CONFIRMADO]`. O pipeline vetorial anterior (`sqlite-vec` + `fastembed`, ~50 MB de wheels e ~185 MB RSS) foi removido porque o pool de candidatos do `OR` com prefixo em stopwords era tão ruidoso que os vetores apenas compensavam um bug de query (`src/mcp/memory_mcp.py:4-8`) `[CONFIRMADO]`.
2. **Falha total em consulta cross-lingual / zero overlap lexical:** no experimento isolado reproduzido em memória com extração AST verbatim de `memory_mcp.py`, a query `"por que o banco fica sem conexão?"` contra a memória `"PostgreSQL connections exhausted due to missing pool release"` retornou **0 resultados** (`hits=[]`) tanto no caminho Python quanto no equivalente TypeScript `[MEDIDO]`.
3. **Regressão de qualidade de busca entre V1 e V2:** o `memory_mcp.py` corrige o bug de stopwords (lista `_STOPWORDS` em inglês) e restringe prefixo a `_MIN_PREFIX_LEN = 4`. Porém, o `native-memory-tools.ts` (linhas 285–295) e o `strategy-store.ts` (linhas 1034–1125) **não filtram stopwords** e aplicam prefixo `"token"*` em **todo token com `length >= 2`**, reintroduzindo poluição de BM25 (ex.: `"por"*` casa com `"portal"`) `[CONFIRMADO]` `[MEDIDO]`.
4. **Higiene de consulta e inconsistência de score:**
   - `memory_mcp.py` não escapa aspas duplas em `_build_fts_query`, permitindo `sqlite3.OperationalError: unterminated string` em entradas como `pool" OR` `[MEDIDO]`.
   - `memory_mcp.py` retorna `-rank` (positivo, maior = melhor); `native-memory-tools.ts` retorna `bm25(memories_fts)` bruto (negativo, menor = melhor) `[CONFIRMADO]`.
   - `memory_mcp.py` tem `decay_days` (decaimento exponencial `2^(-days/decay_days)`); `native-memory-tools.ts` **não expõe** decaimento temporal `[CONFIRMADO]`.
5. **P4 e JEV como reranker:** o ponto de decisão `P4` está **sem adapter** em `v2.10.0` (removido por ausência de superfície medida com candidatos) `[CONFIRMADO]`. O rank cap de JEV é ~8 candidatos (expansão para 20+ exige torneio em 2 rodadas, dobrando latência/custo) e a avaliação de 2026-11-05 rejeitou JEV como árbitro de chamadas locais gratuitas de memória (`docs/reference/native-decisions.md:641-658`) `[CONFIRMADO]`.

---

## 2. Arquitetura Atual e Superfícies de Memória

| Superfície | Arquivo | Banco / Isolamento | Busca | TTL / Retenção | Limite por entrada |
|---|---|---|---|---|---|
| `pantheon-memory` (MCP Python legado) | `src/mcp/memory_mcp.py` | `pantheon_home()/memory/memory.db` (global salvo override) + `namespace` | FTS5 BM25 (`porter unicode61`), `_STOPWORDS` EN, `_MIN_PREFIX_LEN=4`, `decay_days` opcional | `ttl_seconds` (1..`31_536_000` s = 365 dias). Expiradas ficam ocultas na busca; remoção só via `memory_forget(expired_only=True)` | `64 KiB` UTF-8 serializados (`value+metadata+namespace+key`), rejeita (não trunca) |
| `memory_*` (V2 nativo TS in-process) | `src/pantheon/native-memory-tools.ts` | `.pantheon/memory/memory.db` (por projeto) + `namespace`, federação read-only opcional (`memory-federation.ts`) | FTS5 BM25 (`len >= 2`, prefixo `OR`, **sem stopwords**) + fallback `LIKE` | `expires_at` ISO-8601 opcional (escondido em `memory_search` e `memory_recall`) | `64 KiB` em `value` (`MAX_MEMORY_VALUE_BYTES`) |
| `pantheon_strategy` | `src/pantheon/strategy-store.ts`, `strategy-tool.ts` | Mesma `memory.db`, tabelas `strategy_runs`, `strategy_stats`, `strategy_docs`, `strategy_docs_fts`, `strategy_objections` (nunca federadas) | FTS5 BM25 (`len >= 2`, prefixo `OR`, **sem stopwords**) + ranking `success_rate * decay DESC, attempts DESC` | `strategy_runs`: 30 dias / 10.000 linhas (poda a cada 50 inserts). `strategy_stats` e `strategy_objections`: **nunca podados** | `strategy_docs.summary`: `4096` bytes UTF-8 (trunca com flag `summaryTruncated`) |
| Playbooks ACE | `src/pantheon/playbook-loop.ts` | `.pantheon/playbooks/<stack>.md` | Ranking por tokens/Jaccard sobre regras ativas | TTL default 90 dias, `maxLines=120`, `maxFiles=20` | `rule`: 200 chars, `rootCause`: 240 chars |

Observações factuais adicionais `[CONFIRMADO]`:
- **Deduplicação e idempotência:**
  - `memory_mcp.py` aplica `UNIQUE(namespace, key)` e retorna `IntegrityError` em colisão de chave; **não há** deduplicação por conteúdo nem por `event_id`.
  - `native-memory-tools.ts` aceita `event_id` opcional (idempotência por `(namespace, event_id)` em `memory-store.mjs`), mas regravar o mesmo fato sob uma nova `key` continua duplicando a entrada; atualizar uma `key` sobrescreve silenciosamente sem histórico exposto na API de busca (`docs/MEMORY-STATE-MATRIX.md:9`).
  - `playbook-loop.ts` faz deduplicação lexical por `sha256(stack + normalizeRule(rule))` e similaridade de **Jaccard** sobre tokens alfanuméricos `[CONFIRMADO]`.
- **Detecção de contradição:** **ausente** em `memory_mcp.py` e `native-memory-tools.ts`. Duas memórias semanticamente opostas (ex.: `"use pool max=10"` e `"use pool max=50"`) coexistem sem marcação de conflito ou obsolescência `[CONFIRMADO]`.
- **Privacidade / Redação de segredos:** **sem redação garantida** em `memory_store` (`bench/results/memory-persistence-mcp-eval-20261027.md:104`). A mitigação é apenas por instrução de prompt (pedir ao agente para omitir segredos). Não há scanner de entropia/regex no caminho de escrita de `memory_mcp.py` nem de `native-memory-tools.ts` `[CONFIRMADO]`.
- **Memória por agente vs por projeto:** `memories` não possui coluna `agent_id` — apenas `namespace` livre (default `"default"`). O isolamento físico é por projeto (`.pantheon/memory/memory.db`) na V2, enquanto `memory_mcp.py` usa `pantheon_home()` global. Em contrapartida, `strategy_stats` é explicitamente chaveado por `(strategy_id, agent)` `[CONFIRMADO]`.
- **Latência basal (benchmark existente, 2026-10-27):** em corpus sintético pequeno (11 entradas), chamadas aquecidas via stdio MCP levaram mediana `8.24 ms` (`memory_store`), `1.38 ms` (`memory_search`) e `1.20 ms` (`memory_recall`), com startup do processo Python em `1,284 ms` `[MEDIDO]`.

---

## 3. Análise Dimensional de `src/mcp/memory_mcp.py`

| Dimensão | Estado Atual (`76c355b1`) | Risco / Lacuna |
|---|---|---|
| **Busca lexical (FTS5 BM25)** | `memories_fts` (`porter unicode61`) indexa `(namespace, key, value, metadata)`. `_build_fts_query` remove `_STOPWORDS` (EN) e prefixa termos com `len >= 4`. Over-fetch `2 * top_k`. | Sem stemming PT-BR; stopwords PT-BR (`por`, `que`, `o`, `sem`) passam intactas; aspas `"` não são escapadas (`OperationalError`). |
| **Namespaces** | Coluna `TEXT NOT NULL DEFAULT 'default'`. Filtro opcional exato `memories.namespace = ?`. | Como `namespace` está no FTS5, uma query curta como `"db"` casa com qualquer doc do namespace `"db"` mesmo sem estar no `value`. |
| **TTL** | `expires_at` ISO-8601 UTC; `MAX_TTL_SECONDS = 31_536_000`. Filtrado em SQL antes do `LIMIT` em `_search_candidates`. | `memory_recall` **ignora** expiração (intencional, linha 1045–1048). Sem GC automático: requer chamada explícita `memory_forget(expired_only=True)`. |
| **Limites de armazenamento** | Teto por entrada `64 KiB` (`PANTHEON_MEMORY_MAX_ENTRY_BYTES`). `memory_stats` reporta `total_bytes`, `oversized_entries` (>50% do cap) e `largest_entries`. | **Sem teto global** de número de linhas ou tamanho total do banco (`memory.db` pode crescer indefinidamente). |
| **Privacidade** | Nenhuma sanitização/redação de segredos no write path. Sem criptografia em repouso. | Depende 100% da obediência do LLM ao prompt. |
| **Deduplicação** | Apenas `UNIQUE(namespace, key)` (retorna erro). | Conteúdo idêntico ou parafraseado sob chaves diferentes duplica livremente. |
| **Contradição** | Inexistente. | Fatos antigos e novos concorrem igualmente no BM25 quando `decay_days=None` (default). |
| **Relevância temporal** | `decay_days` opcional aplica `2^(-days/decay_days)` sobre `created_at` (não `updated_at`). | Default é `None` (sem decaimento). Em `native-memory-tools.ts`, o parâmetro nem existe. |
| **Escopo agente/projeto** | Sem `agent_id`. Escopo global `pantheon_home()` no Python legado. | Colisão de contexto entre projetos se `PANTHEON_HOME` for compartilhado. |

---

## 4. Teste Isolado Reproduzido: Caso Cross-Lingual / Zero Overlap Lexical

Teste executado em `:memory:` (sem tocar em arquivos de produção) em Python 3.12 / SQLite `3.45.1`, extraindo via `ast` diretamente de `src/mcp/memory_mcp.py` os objetos `SCHEMA_SQL`, `_STOPWORDS`, `_MIN_PREFIX_LEN`, `_build_fts_query`, `_now_iso` e `_search_candidates`.

- **Memória armazenada (doc 1, `ns="db"`, `key="pg-pool-exhausted"`):**
  `"PostgreSQL connections exhausted due to missing pool release"`
- **Distratores (usados apenas no corpus de 3 docs):**
  - doc 2 (`ns="general"`, `key="pt-note"`): `"Por que o banco de dados precisa de backup diario sem falhas"`
  - doc 3 (`ns="general"`, `key="en-prefix-noise"`): `"The company portal uses a simple configuration file"`

### 4.1 Corpus de 1 documento (cenário exato) `[MEDIDO]`

| Implementação | Query | Expressão FTS5 gerada | Hits |
|---|---|---|---|
| `memory_mcp.py` | `"por que o banco fica sem conexão?"` | `'"por" OR "que" OR "o" OR "banco"* OR "fica"* OR "sem" OR "conexão?"*'` | **`[]` (0 hits)** |
| Equivalente `native-memory-tools.ts` | `"por que o banco fica sem conexão?"` | `'"por"* OR "que"* OR "banco"* OR "fica"* OR "sem"* OR "conexão"*'` | **`[]` (0 hits)** |

### 4.2 Corpus de 3 documentos (com distratores) `[MEDIDO]`

| Cenário | Expressão FTS5 (`memory_mcp.py`) | Hits (`(rowid, key, score)`) | Tempo |
|---|---|---|---|
| Cross-lingual PT (`"por que o banco fica sem conexão?"`) | `'"por" OR "que" OR "o" OR "banco"* OR "fica"* OR "sem" OR "conexão?"*'` | `[(2, 'pt-note', 2.4561)]` — **doc 1 perdido** | `0.856 ms` |
| Cross-lingual PT sem acento (`"por que o banco fica sem conexao"`) | `'"por" OR "que" OR "o" OR "banco"* OR "fica"* OR "sem" OR "conexao"*'` | `[(2, 'pt-note', 2.4561)]` — **doc 1 perdido** | `0.208 ms` |
| Sinônimo EN sem overlap (`"database outage"`) | `'"database"* OR "outage"*'` | `[]` | `0.142 ms` |
| Sinônimo EN com overlap (`"database outage pool leak"`) | `'"database"* OR "outage"* OR "pool"* OR "leak"*'` | `[(1, 'pg-pool-exhausted', 0.6976)]` | `0.154 ms` |
| Prefixo 3 chars (`"con"`) | `'"con"'` | `[]` (exato, sem `*`) | `0.048 ms` |
| Prefixo 4 chars (`"conn"`) | `'"conn"*'` | `[(1, 'pg-pool-exhausted', 0.5058)]` | `0.139 ms` |
| Stopwords EN puras (`"why is the"`) | `''` | `[]` | `0.001 ms` |

### 4.3 Falhas adicionais reproduzidas `[MEDIDO]`

- **Poluição de prefixo no equivalente `native-memory-tools.ts`:**
  - Query `"por que o banco fica sem conexão?"` → `'"por"* OR "que"* OR "banco"* OR "fica"* OR "sem"* OR "conexão"*'` → retorna `[(2, 'pt-note', -1.4737), (3, 'en-prefix-noise', -0.0)]` (`"por"*` casou com `"portal"`!).
  - Query `"in the company db"` → retorna `[(3, 'en-prefix-noise', -1.0753), (1, 'pg-pool-exhausted', -1.0116)]` (`"db"*` casou com o `namespace` do doc 1).
- **Aspas duplas não escapadas em `memory_mcp.py`:**
  - `'pool" OR'` → `'"pool""*'` → `OperationalError: unterminated string`
  - `'PostgreSQL "pool'` → `'"PostgreSQL"* OR ""pool"*'` → `OperationalError: unterminated string`
  - `'a"b'` → `'"a"b"'` → `OperationalError: unterminated string`
- **Tokenização FTS5 (`porter unicode61`):**
  - `"conexão"*`, `"conexao"*`, `"conex"*` → `[]` (nenhum overlap com `"connections"`).
  - `"connect"*`, `"connection"*`, `"connections"*` → `[(1, 0.5058)]` (stemming EN ativo).
  - `"con"*` → casa com doc 1 (`connections`) e doc 3 (`configuration`), ambos com BM25 `0.0` (IDF nulo num corpus de 3 docs).

---

## 5. Avaliação de Melhorias Arquiteturais

### 5.1 Busca Híbrida (BM25 + Embeddings + RRF)
- **Problema que resolve:** elimina o ponto cego de zero-overlap lexical e cross-lingual (PT↔EN) demonstrado na Seção 4 `[CONFIRMADO]`.
- **Lição do próprio repositório:** a tentativa anterior com `sqlite-vec` + `fastembed` falhou por custo de memória (~185 MB RSS) e porque o pool lexical vinha poluído por prefixo em stopwords `[CONFIRMADO]`.
- **Caminho viável mínimo:** só ativar embeddings (preferencialmente **multilíngue leve** ou API sob opt-in) **depois** de corrigir o FTS5 (stopwords PT+EN, `_MIN_PREFIX_LEN=4`, escape de `"`), fundindo com **Reciprocal Rank Fusion (`1/(k+rank)`, `k=60`)** sobre dois top-K limpos (`top_k=20` lexical + `top_k=20` denso).

### 5.2 JEV como Reranker (`P4`)
- **Estado atual:** `P4` não possui adapter em `v2.10.0` (`docs/reference/local-decision-router.md:172,187-189`). O cap prático de discriminação de JEV é ~8 candidatos; 20+ exige duas rodadas (torneio), dobrando latência e custo (`docs/reference/native-decisions.md:652-658`) `[CONFIRMADO]`.
- **Avaliação:** `[REFUTADO]` para uso em toda chamada `memory_search` (inviável economicamente frente a ~1.38 ms local gratuito). `[HIPÓTESE]` plausível **apenas** como reranker raro/opt-in de segunda etapa (≤ 8 candidatos já filtrados por BM25+RRF) quando o agente está em uma decisão arquitetural de alto custo.

### 5.3 Deduplicação Semântica
- Hoje só existe `UNIQUE(namespace, key)` (Python) e `(namespace, event_id)` (TS) `[CONFIRMADO]`.
- Como intermediário sem embeddings: normalização + hash + Jaccard (já implementado em `playbook-loop.ts:148-170`) para avisar possível duplicata na escrita.
- Com embeddings (opt-in): verificar similaridade cosseno `>= 0.92` no mesmo `namespace` antes do `INSERT`, sugerindo `UPDATE` da chave existente ou vínculo em `memory_edges`.

### 5.4 Detecção de Contradição
- Nenhum mecanismo existe hoje `[CONFIRMADO]`.
- Estrutura mínima sem LLM extra no write path: adicionar metadado/aresta `supersedes` (aproveitando `addMemoryEdge` já existente em `native-memory-tools.ts:20`) quando uma nova memória substitui uma decisão anterior sobre o mesmo tópico, e aplicar `decay_days` (default ex.: 60–90 dias para fatos operacionais; `None` para ADRs permanentes).
- Contradição semântica automática exige par de embeddings próximos (`sim > 0.78`) seguido de verificação NLI/LLM barata fora do caminho crítico `[HIPÓTESE]`.

### 5.5 Memória de Erro/Solução
- O repositório já possui o embrião estruturado via `pantheon_strategy` (`error_class`, `summary`, `themis_verdict`) e `playbook-loop.ts` (Reflector → Curator → Injector para `.pantheon/playbooks/<stack>.md`) `[CONFIRMADO]`.
- Lacuna: erros operacionais gerais (como o incidente de pool do PostgreSQL) não são estruturados em `{symptom, root_cause, fix, stack, tags_bilingual}` dentro de `memories`, o que piora o recall lexical. Um schema mínimo de metadata + `tags` bilíngues PT/EN no write path mitigaria parte do gap cross-lingual a custo **zero** de RAM/rede `[HIPÓTESE]`.

---

## 6. Avaliação da Hipótese H05 e Experimentos Mínimos

> **Status de H05 no repositório:** o identificador `H05` não aparece nos arquivos versionados em `docs/` até `76c355b1` `[CONFIRMADO]`. Avaliamos H05 sob a formulação do benchmark de memória (`bench/results/memory-persistence-mcp-eval-20261027.md:108-113`): *"a recuperação de memória (e/ou melhoria semântica dela) melhora de forma mensurável a qualidade final da tarefa do agente sem degradar latência/custo/ruído"*.

- **Evidência atual:** **NÃO PROVADO** `[HIPÓTESE]`. Os testes existentes (206 testes unitários de MCP + microbenchmark de 11 entradas) medem **latência de I/O** e **contratos**, não impacto em resolução de tarefas com LLM (`bench/results/memory-persistence-mcp-eval-20261027.md:67-71`) `[CONFIRMADO]`.
- **Bloqueio conhecido:** execução live com modelo em sandbox isolado depende de credencial de provedor sem reutilizar credenciais pessoais `[BLOQUEADO]`.

### Experimentos mínimos concretos para validar H05

1. **Exp-1 — Correção lexical A/B offline (custo ~0, sem LLM):**
   - Portar `_STOPWORDS` (EN + PT-BR), `_MIN_PREFIX_LEN=4`, escape de `"` e `decay_days` opcional para `native-memory-tools.ts` e `strategy-store.ts`.
   - Medir `Recall@5`, `MRR` e `noise_ratio` em um corpus sintético de 200 memórias bilíngues (50 queries: 20 EN exact, 15 EN sinônimo, 15 PT→EN).
   - **Critério de aceitação:** queda de falsos positivos de stopwords/prefixo para ~0 sem regressão em `EN exact`.
2. **Exp-2 — Lexical vs Híbrido (BM25 + embeddings multilíngue + RRF) offline:**
   - Mesmo conjunto de 200 memórias / 50 queries. Comparar BM25 limpo vs `BM25 + embedding multilíngue leve + RRF(k=60)`.
   - Medir `Recall@5`, `MRR`, latência p95 e RSS em MB.
   - **Critério de aceitação:** ganho ≥ +0.30 em `Recall@5` nas 15 queries PT→EN e 15 sinônimos, mantendo RSS e latência dentro de orçamento explícito.
3. **Exp-3 — Impacto na qualidade final da tarefa (end-to-end com LLM, 3 braços):**
   - Conjunto fixo de 20 tarefas de debugging/arquitetura com fatos prévios necessários (10 com overlap lexical, 10 cross-lingual/sinônimo) + 5 tarefas "armadilha" (segredo que não deve ser gravado).
   - Braços: (A) sem memória, (B) BM25 limpo, (C) Híbrido RRF.
   - Métricas: taxa de sucesso em testes/critério objetivo, tokens totais, número de chamadas de ferramenta e taxa de vazamento de segredos.
   - **Critério de aceitação para H05:** braço B ou C supera A de forma consistente nas tarefas que dependem de histórico, sem aumentar alucinação por memória irrelevante nem vazar segredos.

---

## 7. Prioridades Recomendadas (curto prazo)

1. **P0 (bug real):** escapar aspas duplas `"` em `_build_fts_query` (`src/mcp/memory_mcp.py:488`).
2. **P0 (paridade/regressão V2):** alinhar `native-memory-tools.ts` e `strategy-store.ts` com `_STOPWORDS` (EN + PT-BR), `_MIN_PREFIX_LEN=4`, sinal consistente de BM25 e `decay_days` opcional.
3. **P1 (privacidade):** adicionar guard/redação determinística de padrões óbvios de segredo (`sk-`, `ghp_`, `PRIVATE KEY`, `Bearer `) antes do `INSERT` em `memory_store`.
4. **P2 (recall semântico):** executar Exp-2 antes de decidir qualquer reintrodução de embeddings; manter `P4`/JEV fora do caminho quente de `memory_search`.
