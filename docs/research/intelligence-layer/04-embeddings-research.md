# 04 — Reconsideração de Embeddings (SWARM 03)

- **Repositório:** `ils15/pantheon-opencode`
- **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
- **Data da análise:** 2026-12-22
- **Escopo:** reconstrução histórica do pipeline vetorial removido, levantamento de alternativas modernas (ONNX/Transformers.js/APIs/MRL/código), análise de similaridade exata `Float32Array` vs bancos vetoriais para catálogos de 10–500 itens e avaliação das hipóteses `H03`, `H05`, `H09` e `H10`.
- **Restrição metodológica:** nenhum código de produção foi alterado e nenhum benchmark sintético foi inventado. O clone local é *shallow* (1 commit: `76c355b`); portanto, a reconstrução histórica deriva de `CHANGELOG.md`, `docs/internal/changelog-prereleases.md`, código-fonte e resultados de benchmark versionados no repositório.

Legenda de evidência: `[CONFIRMADO]` (verificado em arquivo/fonte primária), `[MEDIDO]` (número registrado em benchmark real do repositório ou fonte externa citada), `[HIPÓTESE]` (inferência técnica ainda não medida no Pantheon), `[REFUTADO]` (contradito por evidência direta), `[BLOQUEADO]` (depende de ambiente/credencial/teste ainda não executado).

---

## 1. Reconstrução histórica no `pantheon-opencode`

### 1.1 Linha do tempo (evolução → degradação → remoção)

| Versão / Data | Evento | Evidência no repositório |
|---|---|---|
| **v3.15.0** (2026-06-26) | `[CONFIRMADO]` Criação da "Level 3 Vector Memory": 5 scripts (`schema.py`, `index.py`, `query.py`, `rebuild.py`, `cli.py`) com indexação dupla (FTS5 + `sqlite-vec` opcional), `quick_index()` inline e 120 entradas indexadas do memory bank. Chave `vector_memory` removida de `opencode.json` por não ser reconhecida pelo OpenCode v1.17.x. | `CHANGELOG.md:3056-3066` |
| **v3.19.0** (2026-07-21) | `[CONFIRMADO]` Protocolo ADR-006 com `memory_recall()`/`memory_store()` e `session-end-save.py` lendo **ChromaDB** diretamente. | `CHANGELOG.md:2927-2928` |
| **v3.19.2** (2026-07-21) | `[CONFIRMADO]` Reescrita de `pantheon-memory`: **`sqlite-vec` + `fastembed` (ONNX, ~50 MB)** substituem **ChromaDB + `sentence-transformers` + `torch` (~1,4 GB)**. Busca híbrida: cosseno vetorial + FTS5 BM25 via fusão **RRF**. `memory_mcp_server.py` reduzido de 1.344 → 584 linhas e 14 → 6 ferramentas. | `CHANGELOG.md:2896-2913` |
| **v1.2.x** (PR #21) | `[CONFIRMADO]` Dependências MCP fixadas em `src/mcp/requirements-*.txt`: `mcp==1.29.0`, `fastmcp==3.4.6`, `pyyaml==6.0.3`, **`sqlite-vec==0.1.9`**, **`fastembed==0.8.0`**, `httpx==0.28.1`. | `CHANGELOG.md:2727` |
| **v1.3.6-beta / 1.3.6** (2026-08-21/22) | `[CONFIRMADO]` Correção de *doc drift* (`MEMORY.md`/`MCP.md`/`mcp-tools.md` ainda descreviam ChromaDB 14 tools) e introdução de *freshness decay* (`decay_days`) sobre scores fundidos por RRF. | `CHANGELOG.md:2552-2554`, `2585-2587` |
| **v1.5.1** (2026-09-22) | `[CONFIRMADO]` Atrito operacional explícito com `fastembed`: **#163** (*drop fastembed from CI, keep pytest collection green*, fecha #94) e **#165** (*degrade gracefully when fastembed import fails*, fecha #159). | `CHANGELOG.md:1936`, `1939`, `1945`, `1949` |
| **v1.6.0-beta.1** (2026-09-30) | `[CONFIRMADO]` Remoção dos scripts legados de memória vetorial e do caminho embedding/KNN/RRF na primeira beta compatível com OpenCode 2; preservação de SQLite FTS5/BM25 e `code_*`. | `docs/internal/changelog-prereleases.md:502-507` |
| **v1.6.0** (2026-10-22) | `[CONFIRMADO]` Consolidação estável: *"The legacy vector/embedding memory path is removed; SQLite FTS5/BM25 search and the `code_*` tools remain."* | `CHANGELOG.md:1905` |
| **v2.4.0 – v2.10.0** | `[CONFIRMADO]` Estado atual (`76c355b`): `memory.db` unificado (`node:sqlite` + FTS5/BM25, TTL, cap de 64 KiB) e `pantheon_strategy` declarando explicitamente *"No embeddings, no sqlite-vec, no Ollama, no network. FTS5 BM25 only."* | `src/pantheon/strategy-store.ts:8`, `src/pantheon/native-memory-tools.ts:5-6`, `docs/MEMORY.md:41,71-73` |

### 1.2 Artefatos de purga e isolamento no código atual

- `[CONFIRMADO]` **`src/pantheon/legacy-store-migration.mjs`** mantém limpeza ativa de vestígios vetoriais legados:
  - Diretórios de cache ONNX removidos: `.pantheon/fastembed_cache`, `.pantheon/.fastembed`, `fastembed_cache` (`legacy-store-migration.mjs:974-976`, `1678-1680`).
  - Objetos SQLite derrubados: triggers `memories_vec_ai`, `memories_vec_ad`, `memories_vec_au` e tabelas `memories_vec`, `vec_memories`, `memory_embeddings`, `memory_vectors` (`legacy-store-migration.mjs:1289-1297`), seguidos de recriação/rebuild de `memories_fts` (`tokenize='porter unicode61'`, linhas `1317-1342`).
  - O comentário na linha `1311` registra o risco estrutural de extensões nativas: `/* virtual table extension may not be loaded; ignore */`.
- `[CONFIRMADO]` **Dependências atuais (`package.json:131-137`)**: apenas 5 dependências de runtime (`@clack/prompts`, `@opencode-ai/plugin`, `@opencode-ai/sdk`, `js-yaml`, `zod`). Nenhuma dependência de ML/ONNX/SQLite nativo; o plugin usa `node:sqlite` built-in (`engines.node: >=26.3.0`).
- `[CONFIRMADO]` **Consumo de memória RAM do pipeline antigo:** não há medição de RSS/heap de `fastembed` ou `chromadb` registrada no repositório; apenas o tamanho de dependências em disco documentado no `CHANGELOG.md` (~1,4 GB → ~50 MB em `v3.19.2`).

### 1.3 Premissa `PM-18` e resultados medidos (`memory-persistence-mcp-eval-20261027.md`)

- `[BLOQUEADO]` **`PM-18` (`src/pantheon/decision-premises.ts:134-139`, status `open`):**
  > *"BM25 versus embeddings was not run (offline environment, no embedding model); BM25 stays the baseline and no gain or loss may be quoted"* — bloqueia *"any retrieval/token gain claim in P4/P11"*.
  - Confirmado também em `docs/reference/local-decision-router.md:232-234`.
- `[MEDIDO]` **Benchmark real do baseline atual (`bench/results/memory-persistence-mcp-eval-20261027.md`, corpus sintético de 11 entradas):**
  - Startup do servidor Python legado `pantheon-memory` + MCP initialize: **1.284 ms** (1 amostra); `pantheon-persistence`: **674 ms**.
  - `memory_store` (10 amostras): mediana **8,24 ms**, p90 **8,57 ms**, max **8,63 ms**.
  - `memory_search` (12 amostras): mediana **1,38 ms**, p90 **1,43 ms**, max **1,48 ms**.
  - `memory_recall` (12 amostras): mediana **1,20 ms**, p90 **1,45 ms**, max **2,17 ms**.
  - Observação de `docs/reference/performance.md:40`: o import de `fastmcp` em Python custava 0,5–0,8 s por servidor (~2,5–4 s para 5 servidores). O plugin v2.8+/v2.10+ moveu memória/persistência para ferramentas nativas in-process (`src/pantheon/native-memory-tools.ts`).
- `[CONFIRMADO]` **Limitação léxica observada:** em `memory-persistence-mcp-eval-20261027.md:45-47` e `102-103`, uma consulta com palavras não compartilhadas retornou zero matches (*"FTS search can miss synonyms"*).

### 1.4 Por que a implementação anterior foi removida

1. `[CONFIRMADO]` **Fragilidade de empacotamento e CI:** `fastembed` quebrou a coleta de testes em CI (`#163`) e gerou falhas de importação em runtime (`#165`).
2. `[CONFIRMADO]` **Peso de dependências e cache:** embora a troca ChromaDB+torch (~1,4 GB) → `sqlite-vec`+`fastembed` (~50 MB) tenha reduzido o tamanho em ~96%, o pipeline ainda exigia venv Python, download de pesos ONNX (`fastembed_cache`) e extensão C (`sqlite-vec`) que falha silenciosamente quando não carregada.
3. `[CONFIRMADO]` **Migração para plugin Node/TS nativo (OpenCode 2):** manter um stack Python+ONNX apenas para busca vetorial contradizia a eliminação dos servidores Python legados e não tinha evidência quantitativa de ganho (`PM-18` aberta).

---

## 2. Alternativas modernas (pesquisa externa, dez/2026)

### 2.1 Runtimes locais em JS/TS e modelos ONNX quantizados

- `[CONFIRMADO]` **Transformers.js v3 / v4 (`@huggingface/transformers`)**: roda modelos ONNX em Node.js (ESM+CJS), Deno e Bun, com backend CPU e WebGPU, sem API externa. A **v4** (fev/2026, Hugging Face) introduziu um operador `MultiHeadAttention` otimizado que reportou **~4× speedup** em modelos de embedding baseados em BERT (`[MEDIDO]` pelo fornecedor, não no Pantheon).
  - *Trade-off para Pantheon:* adicionaria `onnxruntime-node` (binário nativo multiplataforma) e download/cache de pesos ONNX, reintroduzindo parte do custo de instalação/CI que levou à remoção do `fastembed`.

| Modelo local | Params | Dimensão (MRL) | Contexto | Tamanho disco / memória | Observações / MTEB reportado |
|---|---:|---:|---:|---|---|
| **`BAAI/bge-small-en-v1.5`** | 33,36M | 384 (não-MRL) | 512 | ONNX FP32: **127,03 MB**; **INT8/UINT8: 32,4 MB** | `[CONFIRMADO]` Leve para CPU, inglês apenas; usado historicamente pelo `fastembed`. |
| **`nomic-embed-text-v1.5`** | 137M | 768 (**MRL**: 128/256/512/768) | 8.192 | ~550 MB (disk ref.) / **274 MB** (Ollama) | `[CONFIRMADO]` MTEB Eng ~62,28–62,4; exige prefixos `search_document:` / `search_query:`. |
| **`BAAI/bge-m3`** | 568M | 1.024 | 8.192 | ~2,3 GB disco / ~1,4 GB mem. (GPU) | `[CONFIRMADO]` Multilíngue (100+ idiomas); saída tripla **dense + sparse + ColBERT**; MTEB Multilingual 59,56 (Retrieval ~62,6). |
| **`EmbeddingGemma 2`** (Google) | 270M (torre texto) | MRL | multimodal | **542 MB** mem. unificada (Apple Silicon) | `[CONFIRMADO]` MTEB Multilingual v2: 61,36; **MTEB Code v1: 78,68 nDCG@10**; **alerta:** `float16` gera NaN/degradação (exige `bfloat16`/`float32`). |
| **`Qwen3-Embedding-0.6B`** | 0,6B | 1.024 (**MRL**) | 32K | ~5,8 GB em 32K ctx (Apple Silicon ref.) / <1 GB quant. curto | `[CONFIRMADO]` MTEB Multilingual v2: **64,33**; 100+ idiomas + código; Apache 2.0. |

### 2.2 Embeddings via API (incluindo referência OpenCode Go)

> `[HIPÓTESE]` / `[BLOQUEADO]`: os preços citados para o **OpenCode Go** no briefing (`qwen3-embedding-8b` $0,01/M, `text-embedding-3-small` $0,02/M, `gemini-embedding-2` $0,20/M) **batem exatamente** com os preços públicos de mercado abaixo verificados via web search, mas não há tabela de preços de embeddings versionada no repositório local (ex.: `pantheon_cost` não audita OpenCode Go embeddings). A disponibilidade exata do endpoint de embeddings dentro do plano OpenCode Go permanece `[BLOQUEADO]` até teste com credencial/host.

| Modelo / API | Dimensão (MRL) | Contexto | Preço / 1M tokens (input) | MTEB / Nota técnica |
|---|---:|---:|---:|---|
| **`qwen3-embedding-8b`** (Qwen, Apache 2.0) | até **4.096** (**MRL**: 32–4.096) | 32K–40K | **$0,01/M** (OpenRouter / LLM Gateway); $0,02/M (Lyceum EU) | `[MEDIDO]` **#1 MTEB Multilingual v2: 70,58** (jun/2025); 100+ idiomas e código. |
| **`text-embedding-3-small`** (OpenAI) | **1.536** (**MRL**: 512–1.536) | 8.191 | **$0,02/M** ($0,01/M batch) | `[MEDIDO]` MTEB Retrieval: **62,3**; melhor custo-benefício OpenAI para texto. |
| **`text-embedding-3-large`** (OpenAI) | **3.072** (**MRL**: 256–3.072) | 8.191 | **$0,13/M** | `[MEDIDO]` MTEB Retrieval: **64,6**. |
| **`gemini-embedding-2`** (Google, GA nov/2026) | até **3.072** (**MRL**: 128–3.072; rec. 768/1536/3072) | 8.192 | **$0,20/M** texto ($0,10/M batch); img $0,45, áudio $6,50, vídeo $12,00 | `[CONFIRMADO]` Omnimodal; preview depreciado em 06/11/2026 roteando ao mesmo espaço vetorial. Renormalizar L2 se `<3072D`. |
| **`jina-embeddings-v3`** (Jina AI, CC BY-NC 4.0) | **1.024** (**MRL**: 32–1.024) | 8.192 | **$0,05/M** (LiteLLM / Eden AI; fonte 3ª cita $0,02/M) | `[CONFIRMADO]` 570M params, 89–94 idiomas; MRL preserva >90% em 64D segundo Jina. |
| **`jina-code-embeddings-1.5b`** | — | — | **$0,05/M** (Eden AI) | `[CONFIRMADO]` Especializado em código; não disponível em todas as gateways. |
| **`voyage-code-3`** (Voyage AI, *legacy*) | **1.024** (**MRL**: 256/512/1024/2048) | 32K | **$0,18/M** | `[CONFIRMADO]` Listado como modelo legado pela Voyage AI em nov/2026. |

### 2.3 Matryoshka Representation Learning (MRL) e embeddings de código

- `[CONFIRMADO]` **MRL:** modelos treinados com MRL (`qwen3-embedding-8b`, `text-embedding-3-*`, `gemini-embedding-2`, `nomic-embed-text-v1.5`, `jina-embeddings-v3`, `voyage-code-3`, `EmbeddingGemma 2`) permitem truncar vetores para os primeiros `k` elementos (ex.: 256 ou 512) sem retreino.
  - **Regra obrigatória:** o prefixo de um vetor unitário não tem norma L2 = 1; **sempre renormalizar L2 após truncar** antes de usar produto interno (*dot product*) ou similaridade de cosseno pré-normalizada.
  - **Padrão em dois estágios:** busca rápida com vetor curto (ex.: 128–256D) → reranking preciso com vetor completo (ex.: 1024–4096D), ou com reranker dedicado (`Qwen3-Reranker`).
- `[CONFIRMADO]` **Embeddings especializados em código:** para código-fonte, `EmbeddingGemma 2` (78,68 nDCG@10 em MTEB Code v1) e `qwen3-embedding-8b`/`0.6b` (forte suporte multilíngue + código) superam modelos puramente ingleses antigos; `voyage-code-3` entrou em status legado. Contudo, no Pantheon, busca estrutural de código já usa `code_*` (codemap), não RAG vetorial.

---

## 3. Similaridade de cosseno exata (`Float32Array`) vs bancos vetoriais (10–500 itens)

### 3.1 Dimensionamento determinístico de memória (cálculo exato, não benchmark)

Fórmula exata em IEEE 754 `Float32`: `bytes = N × D × 4`.

| Catálogo / Escala (`N`) | `D = 256` (MRL) | `D = 384` (bge-small) | `D = 768` (nomic/gemini) | `D = 1536` (openai-small) | `D = 4096` (qwen3-8b full) |
|---|---:|---:|---:|---:|---:|
| **8 agentes** (`src/agents/*.md`) | 8 KiB | 12 KiB | 24 KiB | 48 KiB | 128 KiB |
| **26 skills** (`src/skills/*`, excl. `README.md`) | 26 KiB | 39 KiB | 78 KiB | 156 KiB | 416 KiB |
| **100 itens** | 100 KiB | 150 KiB | 300 KiB | 600 KiB | 1,56 MiB |
| **500 itens** | 500 KiB | 750 KiB | 1,46 MiB | 2,93 MiB | 7,81 MiB |

- **Operações por query (força bruta exata):** com vetores pré-normalizados em L2, a similaridade de cosseno reduz-se a um produto interno (`N × D` multiplicações-adições). Para `N = 500, D = 512`, são exatamente **256.000** operações em ponto flutuante sobre 1 MiB contíguo.
- `[HIPÓTESE]` **Latência:** não foi executado microbenchmark nesta sessão (em conformidade com a proibição de inventar métricas); para `N ≤ 500`, espera-se custo de varredura linear irrelevante frente a uma chamada HTTP de embedding (dezenas–centenas de ms) ou chamada de LLM.

### 3.2 Comparativo arquitetural (`N ∈ [10, 500]`)

| Critério | `Float32Array` em memória + BLOB/JSON | `sqlite-vec` (extensão nativa) | DB vetorial / HNSW externo |
|---|---|---|---|
| **Recall** | **100% exato** | Exato (KNN) ou aproximado | Aproximado (ANN) |
| **Dependências extras** | **Zero** | Binário C + `loadExtension` | Serviço/pacote externo |
| **Risco em CI / cross-OS** | **Nenhum** | Médio/Alto (falha ao carregar extensão) | Alto |
| **Persistência em `memory.db`** | Coluna `BLOB` opcional (`Uint8Array`) | Tabela virtual + 3 triggers | Índice separado (dessincroniza) |
| **Justificativa para `N ≤ 500`** | `[CONFIRMADO]` **Adequado e superior** | `[REFUTADO]` Sobrecarga desnecessária | `[REFUTADO]` *Over-engineering* |

**Conclusão técnica:** caso o Pantheon adote embeddings para catálogos ou memória de pequeno porte (≤ 500 itens), **nunca** deve reintroduzir `sqlite-vec`, ChromaDB ou índices HNSW. Um `Float32Array` contíguo (normalizado L2, com MRL 256–512D) resolve 100% da busca exata com zero dependências nativas.

---

## 4. Avaliação das hipóteses (`H03`, `H05`, `H09`, `H10`)

| Hipótese | Descrição | Veredito | Fundamentação |
|---|---|---|---|
| **H03** | *Embeddings pré-computados em build-time para recursos estáticos* (agentes, skills, comandos). | `[HIPÓTESE]` (viável tecnicamente, benefício **não provado**) | `[CONFIRMADO]` O catálogo nativo tem apenas **8 agentes** e **26 skills** (39 KiB em 384D / 78 KiB em 768D). Pré-computar vetores dos documentos é trivial (zero `fastembed` em runtime). Porém, **o gargalo real em query-time é gerar o embedding da query do usuário** — o que ainda exige API ou modelo local (ou fica limitado a match léxico). Sem fechar `PM-18`, não há ganho mensurado sobre o roteamento determinístico atual. |
| **H05** | *Memória híbrida* (FTS5/BM25 + embeddings + fusão RRF). | `[HIPÓTESE]` / `[BLOQUEADO]` por `PM-18` | `[CONFIRMADO]` Resolve teoricamente a falha de sinônimos observada em `memory-persistence-mcp-eval-20261027.md:45-47`. No entanto, o repositório já removeu RRF/KNN em `v1.6.0-beta.1` por falta de ROI frente ao custo operacional. Só deve avançar se (a) usar **API opt-in** (sem ONNX em bundle) + `Float32Array` em memória, e (b) for medida contra BM25 em um eval set real de sinônimos/português-inglês. |
| **H09** | *Serviço único de embeddings* (interface/adapter unificado para todos os subsistemas). | `[CONFIRMADO]` (padrão arquitetural correto **se** embeddings forem adotados) | `[CONFIRMADO]` Evita misturar vetores de modelos/dimensões incompatíveis (erro fatal em similaridade de cosseno), centraliza versionamento do `model_id` + dimensão MRL + renormalização L2, e garante *fail-open* único para FTS5/BM25 quando offline ou sem chave de API. |
| **H10** | *Catálogos pequenos não precisam de embeddings.* | `[CONFIRMADO]` para `N ≤ 34` (baseline atual) | `[CONFIRMADO]` Com **8 agentes** e **26 skills** (total 34 itens estáticos), nomes/tags/descrições cabem no contexto de prompt/catálogo (`routing.yml` + `pantheon_jev_decide`), e FTS5/BM25 já responde em ~1,38 ms (`[MEDIDO]` para 11 memórias). O ponto onde embeddings passam a ter chance real de ROI é em **memória de longo prazo com centenas/milhares de fatos e consultas com sinônimos**, ou busca externa (`pantheon_skill_search` em catálogos grandes). |

---

## 5. Recomendações objetivas (sem código novo agora)

1. **Manter `BM25 / FTS5` como baseline único** enquanto `PM-18` estiver aberta (`[CONFIRMADO]`).
2. **Não reintroduzir `fastembed`, `sqlite-vec` nem `transformers.js` como dependências obrigatórias** do pacote npm (`[CONFIRMADO]`).
3. **Se houver experimento para fechar `PM-18`:** usar um script isolado de benchmark offline/online comparando BM25 vs **`qwen3-embedding-8b`** ($0,01/M, MRL 512D ou 256D) e **`text-embedding-3-small`** ($0,02/M, MRL 512D) sobre `Float32Array` exato, em um dataset rotulado com sinônimos e consultas bilíngues (PT-BR / EN).
4. **Só habilitar H03/H05 em produção** via adapter único (**H09**), **opt-in**, com fallback automático para FTS5/BM25 quando offline e armazenamento `BLOB` versionado por `(model_id, dim)`.
