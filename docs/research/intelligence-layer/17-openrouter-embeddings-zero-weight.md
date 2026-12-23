# 17 — OpenRouter Embeddings & Arquitetura Zero-Weight (SWARM 12)

- **Repositório:** `ils15/pantheon-opencode`
- **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
- **Data da análise:** 2026-12-22
- **Escopo:** levantamento de modelos de embedding ativos no OpenRouter em dezembro/2026, viabilidade de arquitetura **zero-weight** (sem novas dependências npm, usando apenas stdlib Node >= 26.3.0 + `node:sqlite`), cálculo exato de footprint disco/RAM e custo de API, compatibilidade com `local-decision-egress-gate.ts` e fallback *fail-open* para FTS5 BM25, e comparação OpenRouter vs OpenCode Go.
- **Restrição metodológica:** nenhum código de produção foi alterado; nenhum preço ou benchmark foi inventado. O endpoint `GET https://openrouter.ai/api/v1/embeddings/models` não pôde ser consultado diretamente via ferramenta de browse (restrição de resposta JSON crua), portanto o catálogo foi verificado cruzando páginas primárias individuais de modelos e documentação oficial `openrouter.ai/docs/api_reference/embeddings` em 2026-12-22.

Legenda de evidência: `[CONFIRMADO]` (verificado em arquivo do repo ou fonte primária OpenRouter), `[MEDIDO]` (número exato de benchmark publicado, preço efetivo OpenRouter ou cálculo aritmético exato verificado via Node.js), `[HIPÓTESE]` (inferência técnica ainda não medida em runtime no Pantheon), `[REFUTADO]` (contradito por evidência direta), `[BLOQUEADO]` (depende de credencial/endpoint/teste externo ainda não executado).

---

## 1. Catálogo de Embeddings no OpenRouter (Dezembro/2026)

### 1.1 Contrato da API OpenRouter Embeddings `[CONFIRMADO]`

- **Geração:** `POST https://openrouter.ai/api/v1/embeddings` (autenticação obrigatória via `Authorization: Bearer <token>`, compatível com OpenAI SDK).
- **Descoberta:** `GET https://openrouter.ai/api/v1/embeddings/models` (ou `GET /api/v1/models?output_modalities=embeddings`). O endpoint padrão `GET /api/v1/models` **omite** modelos de embedding.
- **Parâmetros relevantes para zero-weight:**
  - `model` (string, obrigatório)
  - `input` (`string | string[] | string[][] | number[] | number[][] | object[]`, obrigatório — suporta batch)
  - `dimensions` (inteiro `>= 1`, opcional — para modelos MRL)
  - `encoding_format` (`"float" | "base64"`, opcional)
  - `input_type` (string, opcional — ex.: `"search_query"`, `"search_document"`; obrigatório em modelos Perplexity v2)
  - `provider` (objeto, opcional — ex.: `{ "order": [...], "allow_fallbacks": true, "data_collection": "deny", "zdr": true }`)
- **Limitações confirmadas:** sem *streaming*, saída determinística, sem suporte a batch API para entrada contextual aninhada (`string[][]`). Erros padrão: `400`, `401`, `402`, `404`, `429`, `502`/`503`/`504`/`529`.

### 1.2 Tabela de Modelos Verificados no OpenRouter (2026-12-22)

> Nota: preços são **Input $/1M tokens** (embeddings não cobram tokens de saída). Modelos `:batch` oferecem 50% de desconto em processamento assíncrono.

| OpenRouter Model ID | Provedores | Preço ($/1M tok) | Contexto | Dimensões / MRL | Modalidade / Foco | Status / Evidência |
|---|---|---:|---:|---|---|---|
| `nvidia/nemotron-3.5-embed-8b:free` | NVIDIA (1) | **$0,00** (free, rate-limited) | 32.768 | **4096** (truncável/MRL) | Texto + imagem; multilíngue; mesmo espaço de `Nemotron 3 Embed 8B` | `[CONFIRMADO]` Lançado 21/10/2026; sujeito a rate limits e política de privacidade de free tier |
| `nvidia/nemotron-3.5-embed-1b:free` | NVIDIA (1) | **$0,00** (free, rate-limited) | 32.768 | **2048** (truncável/MRL) | Texto + imagem; multilíngue; mesmo espaço de `Nemotron 3 Embed 1B` | `[CONFIRMADO]` Lançado 21/10/2026; sujeito a rate limits |
| `perplexity/pplx-embed-v1-0.6b` | Perplexity (1) | **$0,004** | 32.000 | — (não exposto no snippet) | Texto denso, baixa latência (0,13 s reportado) | `[CONFIRMADO]` Lançado 16/03/2026; uptime 100% |
| `qwen/qwen3-embedding-8b` | Nebius, Prime Intellect, DeepInfra, SiliconFlow\* (4) | **$0,01** *(eff. médio $0,01071; SiliconFlow $0,04)* | 40.960 | até **4096** (**MRL** 32–4096) | **Multilíngue (100+ idiomas, incl. PT-BR) + código**; #1 MTEB Multilingual v2 em jun/2025 (**70,58**), MTEB Code **80,68** | `[CONFIRMADO]` Lançado 28/10/2025; latência P50 melhor provedor 0,49 s (DeepInfra), avg 0,71 s |
| `baai/bge-m3` | OpenRouter | **$0,01** | 8.192 | **1024** (denso) | Multilíngue (100+ idiomas), retrieval geral | `[CONFIRMADO]` Disponível e popular (47,1B tokens) |
| `qwen/qwen3-embedding-4b` | Prime Intellect, DeepInfra (2) | **$0,02** | 32.768 | MRL (até 2560 na série Qwen3) | Multilíngue + código (MTEB Multilingual **69,45**) | `[CONFIRMADO]` **Mais caro que o 8B ($0,01) no OpenRouter** — pior custo-benefício que `qwen3-embedding-8b` |
| `qwen/qwen3-embedding-0.6b` | Nenhum ativo | — | 8.192 (pág. OR) | — | Multilíngue + código | `[REFUTADO]` **Indisponível** no OpenRouter (*"No provider has served this model since April 16, 2026"*) |
| `openai/text-embedding-3-small` | OpenAI, Azure (2) | **$0,02** *(EU Azure $0,022)* | 8.192 | **1536** (**MRL** 512–1536) | Texto geral; #1 em volume no ranking OR (165M reqs) | `[CONFIRMADO]` MTEB Retrieval 62,3; `eu.openrouter.ai` disponível |
| `openai/text-embedding-3-small:batch` | OpenAI (1) | **$0,01** | 8.192 | **1536** (MRL) | Batch assíncrono | `[CONFIRMADO]` Metade do preço padrão |
| `mongodb/voyage-4-lite` | Voyage AI / MongoDB (1) | **$0,02** | 32.000 | — (não exposto no snippet) | Geral, compacto | `[CONFIRMADO]` Lançado 27/07/2026 |
| `perplexity/pplx-embed-v2-context-0.6b` | Perplexity (1) | **$0,02** | 32.000 | — | Multimodal + contextual (`string[][]` com `input_type`) | `[CONFIRMADO]` Lançado 20/11/2026 |
| `perplexity/pplx-embed-v1-4b` | Perplexity (1) | **$0,03** | 32.000 | — | Texto denso | `[CONFIRMADO]` Lançado 16/03/2026 |
| `mongodb/voyage-4` | Voyage AI / MongoDB (1) | **$0,06** | 32.000 | — | Geral / multilíngue | `[CONFIRMADO]` Lançado 27/07/2026 |
| `cohere/embed-5-fast` | Cohere (1) | **$0,08** | 128.000 | — | Texto + imagem; ~1B params; p50 0,17 s | `[CONFIRMADO]` Lançado out/nov 2026 |
| `mistralai/mistral-embed-2312` | Mistral (1) | **$0,10** | 8.192 | — | Texto geral | `[CONFIRMADO]` Modelo legado (2023) |
| `mongodb/voyage-code-4` | Voyage AI / MongoDB (1) | **$0,12** | 32.000 | — | **Código**; p50 0,20 s | `[CONFIRMADO]` Sucessor da família `voyage-code-3` |
| `cohere/embed-5-pro` | Cohere (1) | **$0,12** *(img $0,40/M)* | 128.000 | — | Texto + imagem; ~2,4B params; 100+ idiomas | `[CONFIRMADO]` Lançado 03/11/2026 |
| `openai/text-embedding-3-large` | OpenAI, Azure (2) | **$0,13** | 8.192 | **3072** (**MRL** 256–3072) | Texto geral (MTEB Retrieval 64,6) | `[CONFIRMADO]` |
| `google/gemini-embedding-001` | Google Vertex (1) | **$0,15** *(batch $0,075)* | 20.000 | MRL (até 3072) | Texto geral / multilíngue | `[CONFIRMADO]` Lançado 31/10/2025 |
| `mistralai/codestral-embed-2505` | Mistral (1) | **$0,15** | 8.192 | — | **Código**; latência mediana 0,26 s | `[CONFIRMADO]` Lançado 30/10/2025 |
| `google/gemini-embedding-2` | Google (1) | **$0,20** *(batch $0,10; img $0,45/M; áudio $6,50/M; vídeo $12/M)* | 8.192 | **3072** (**MRL**: rec. 768/1536/3072) | **Omnimodal** (texto, img, áudio, vídeo, PDF) | `[CONFIRMADO]` Lançado 20/05/2026; `gemini-embedding-2-preview` depreciado em 06/11/2026 apontando ao mesmo espaço |
| `jina/*` (Jina Embeddings) | — | — | — | — | — | `[REFUTADO]` Não encontrado no catálogo `site:openrouter.ai` em 2026-12-22 |

\* **SiliconFlow** está marcado como *Provisional* no OpenRouter (não alcançado a menos que o usuário habilite provedores provisórios em suas configurações de privacidade).

### 1.3 ZDR, Privacidade e Roteamento de Provedores `[CONFIRMADO]`

- **ZDR (Zero Data Retention):** o OpenRouter lançou **Verified ZDR** em 21/12/2026 (`openrouter.ai/blog/announcements/verified-zdr/`), adicionando requisitos técnicos aos contratos de não retenção (sem persistência em disco/logs/traces/backups, sem uso para treino/avaliação, caches apenas em memória pelo tempo da requisição).
- **Controle por requisição:**
  - `provider: { "data_collection": "deny", "zdr": true }` garante que a chamada de embedding não seja roteada para endpoints que retenham ou treinem sobre memórias do usuário.
  - **Roteamento regional EU (`eu.openrouter.ai`):** `openai/text-embedding-3-small` está disponível em endpoint europeu via Azure ($0,022/M tokens), com *fail-closed* (requer plano Business/Enterprise).
  - **Atenção aos modelos `:free`:** `nvidia/nemotron-3.5-embed-8b:free` e `1b:free` têm preço zero, mas sofrem rate limit e dependem de provedor único (NVIDIA); para memórias privadas de usuário, `data_collection: "deny"` / `zdr: true` pode bloquear endpoints gratuitos ou exigir validação explícita da política da NVIDIA.

### 1.4 Adequação Multilíngue / PT-BR / Código

1. **Melhor relação qualidade × preço × PT-BR × código:** `qwen/qwen3-embedding-8b` (**$0,01/M**, 40K ctx, MRL até 4096D, 100+ idiomas, MTEB Multilingual v2 **70,58**, MTEB Code **80,68**, 3 provedores ativos de produção com failover automático). `[CONFIRMADO]`
2. **Mais previsível/corporativo (EU/Azure ZDR):** `openai/text-embedding-3-small` (**$0,02/M**, 8K ctx, MRL 512–1536D, OpenAI + Azure). `[CONFIRMADO]`
3. **Mais barato absoluto (texto):** `perplexity/pplx-embed-v1-0.6b` (**$0,004/M**, 32K ctx, latência 0,13 s) — provedor único, sem histórico público de benchmark PT-BR comparável ao Qwen3-8B nesta pesquisa. `[CONFIRMADO]`
4. **Especialistas em código (10×–15× mais caros que Qwen3-8B):** `mongodb/voyage-code-4` ($0,12/M) e `mistralai/codestral-embed-2505` ($0,15/M). Como o Pantheon já tem `codemap-tools.ts` (`node:sqlite` estrutural), o ganho marginal sobre `qwen3-embedding-8b` para *memórias* é improvável. `[HIPÓTESE]`
5. **Multimodal (desnecessário para `memories` texto):** `google/gemini-embedding-2` ($0,20/M) — 20× mais caro que `qwen3-embedding-8b` para texto puro. `[CONFIRMADO]`

---

## 2. Viabilidade da Arquitetura Zero-Weight (0 novas deps npm)

### 2.1 Comparativo de Peso e Dependências `[CONFIRMADO]`

O `package.json` (`76c355b`) possui **exatamente 5 dependências de runtime**:
`@clack/prompts`, `@opencode-ai/plugin`, `@opencode-ai/sdk`, `js-yaml`, `zod`, com `engines.node: ">=26.3.0"`.

| Camada | Opção Zero-Weight (recomendada) | Opção Pesada (rejeitada) |
|---|---|---|
| **Cliente HTTP** | `globalThis.fetch` (padrão já usado em `src/pantheon/otel-exporter.ts:286`) ou `node:https` (já usado em `src/pantheon/native-vision.ts:8`). **0 bytes de npm.** | `@openrouter/sdk` ou `openai` SDK (deps extras, bundle maior). |
| **API de Embeddings do Host OpenCode** | **Inexistente** nos pacotes `@opencode-ai/plugin@1.19.6`, `@opencode-ai/sdk@1.19.6` e `@opencode/plugin@2.6.6` (`rg "embed|embedding"` retornou **0 matches** em `node_modules`). | Aguardar API nativa do host (bloqueio externo). |
| **Armazenamento vetorial** | Nova coluna/tabela no `node:sqlite` (`DatabaseSync`) **já existente** em `src/pantheon/memory-store.mjs:41` (`BLOB` com `Uint8Array` view sobre `Float32Array`). | `sqlite-vec` (extensão C nativa que falhou em CI/cross-OS no histórico v1.5.1/v1.6.0). |
| **Motor de inferência** | Remoto via API OpenRouter (opt-in). **0 MB em disco/CI.** | `fastembed` / `onnxruntime-node` / `@huggingface/transformers` (32 MB–550 MB+ de binários/pesos + atrito CI). |
| **Busca vetorial** | Cosseno exato via produto interno em `Float32Array` pré-normalizado L2 (JS puro, ~15 linhas). | HNSW / ChromaDB / índice externo. |

### 2.2 Formato de Transferência: `encoding_format: "base64"` vs `"float"` `[MEDIDO]`

A API OpenRouter suporta `encoding_format: "float"` (padrão) e `"base64"` (IEEE 754 `float32` little-endian em base64).

| Dimensão (`D`) | Binário `Float32Array` (`D×4` B) | Payload `"base64"` (`ceil(B/3)×4`) | Payload JSON `"float"` (~13 B/num estimado) | Economia `"base64"` vs JSON `"float"` |
|---:|---:|---:|---:|---:|
| **512D** | **2.048 B** | **2.732 B** | ~6.656 B | **~59% menor** |
| **768D** | **3.072 B** | **4.096 B** | ~9.984 B | **~59% menor** |
| **1536D** | **6.144 B** | **8.192 B** | ~19.968 B | **~59% menor** |
| **4096D** | **16.384 B** | **21.848 B** | ~53.248 B | **~59% menor** |

- **Decodificação zero-dep em Node.js:**
  ```ts
  const buf = Buffer.from(b64, 'base64')
  const vec = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
  ```
- **Vantagem extra:** elimina `JSON.parse` de milhares de floats por resposta e reduz latência de serialização/transferência.
- **Regra MRL obrigatória:** ao truncar para `k < D_nativo` (via parâmetro `dimensions` ou slicing manual), **sempre renormalizar L2** (`vec[i] /= norm`) antes de gravar o `BLOB` no SQLite, garantindo que a similaridade de cosseno em query-time seja apenas um produto interno (`dot(q, d)`).
- **Nota de compatibilidade:** se um provedor específico não suportar `encoding_format: "base64"`, o adapter pode aceitar fallback para `"float"` na resposta ou checar `output_modalities[].supported_parameters.encoding_format` em `GET /api/v1/embeddings/models`.

### 2.3 Schema SQLite Mínimo Compatível com `memory-store.mjs` `[HIPÓTESE]`

Para **não alterar** o contrato byte-a-byte da tabela `memories` (documentado em `src/pantheon/memory-store.mjs:11-15`), o armazenamento vetorial opcional deve usar uma tabela auxiliar separada, mantendo `memories` e `memories_fts` intactos:

```sql
CREATE TABLE IF NOT EXISTS memory_embeddings (
  memory_id INTEGER PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  dim INTEGER NOT NULL,
  vector BLOB NOT NULL,        -- Float32Array L2-normalizado (dim * 4 bytes)
  content_hash TEXT NOT NULL,  -- SHA-256 do value para evitar re-indexação
  updated_at TEXT NOT NULL
);
```

- **Proteção contra mistura de espaços vetoriais:** queries filtram estritamente `WHERE model_id = ? AND dim = ?`.
- **Segurança contra perda de legado:** `src/pantheon/legacy-store-migration.mjs:1289-1297` derruba `memory_embeddings` durante migração de stores legados — logo, qualquer adoção futura exigirá atualizar a guarda de migração ou usar um nome versionado (ex.: `memory_embeddings_v2`). `[CONFIRMADO]`

---

## 3. Footprint Exato de Disco/RAM e Custo de API `[MEDIDO]`

### 3.1 Memória RAM / SQLite BLOB (`bytes = N × D × 4`, em MiB = bytes / 1.048.576)

| Memórias (`N`) | 256D | 384D | **512D** | **768D** | 1024D | **1536D** | 3072D | 4096D |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **500** | 0,49 MiB | 0,73 MiB | **0,98 MiB** | **1,46 MiB** | 1,95 MiB | **2,93 MiB** | 5,86 MiB | 7,81 MiB |
| **1.000** | 0,98 MiB | 1,46 MiB | **1,95 MiB** | **2,93 MiB** | 3,91 MiB | **5,86 MiB** | 11,72 MiB | 15,63 MiB |
| **2.000** | 1,95 MiB | 2,93 MiB | **3,91 MiB** | **5,86 MiB** | 7,81 MiB | **11,72 MiB** | 23,44 MiB | 31,25 MiB |
| **5.000** | 4,88 MiB | 7,32 MiB | **9,77 MiB** | **14,65 MiB** | 19,53 MiB | **29,30 MiB** | 58,59 MiB | 78,13 MiB |

- **Ponto ótimo:** **512D ou 768D** em `Float32Array` mantêm 2.000 memórias em **3,91 MiB – 5,86 MiB** (tanto em disco SQLite quanto em RAM para varredura linear contígua). Para `N = 2.000, D = 512`, são `1.024.000` multiplicações-adições por query — irrelevante frente à latência de rede (130–710 ms).

### 3.2 Custo Exato de API (1.000 / 2.000 memórias @ 200 tokens médios; 1.000 queries @ 30 tokens médios)

| Modelo (OpenRouter) | $/1M tokens | Indexar 1k mem. (200k tok) | Indexar 2k mem. (400k tok) | 1k queries (30k tok) |
|---|---:|---:|---:|---:|
| `perplexity/pplx-embed-v1-0.6b` | $0,004 | **$0,00080** | $0,00160 | **$0,000120** |
| `qwen/qwen3-embedding-8b` | **$0,010** | **$0,00200** | **$0,00400** | **$0,000300** |
| `baai/bge-m3` | $0,010 | $0,00200 | $0,00400 | $0,000300 |
| `openai/text-embedding-3-small:batch` | $0,010 | $0,00200 | $0,00400 | $0,000300 |
| `openai/text-embedding-3-small` | **$0,020** | **$0,00400** | **$0,00800** | **$0,000600** |
| `qwen/qwen3-embedding-4b` | $0,020 | $0,00400 | $0,00800 | $0,000600 |
| `mongodb/voyage-4-lite` | $0,020 | $0,00400 | $0,00800 | $0,000600 |
| `mongodb/voyage-4` | $0,060 | $0,01200 | $0,02400 | $0,001800 |
| `cohere/embed-5-fast` | $0,080 | $0,01600 | $0,03200 | $0,002400 |
| `mistralai/mistral-embed-2312` | $0,100 | $0,02000 | $0,04000 | $0,003000 |
| `mongodb/voyage-code-4` | $0,120 | $0,02400 | $0,04800 | $0,003600 |
| `cohere/embed-5-pro` | $0,120 | $0,02400 | $0,04800 | $0,003600 |
| `openai/text-embedding-3-large` | $0,130 | $0,02600 | $0,05200 | $0,003900 |
| `google/gemini-embedding-001` | $0,150 | $0,03000 | $0,06000 | $0,004500 |
| `mistralai/codestral-embed-2505` | $0,150 | $0,03000 | $0,06000 | $0,004500 |
| `google/gemini-embedding-2` | **$0,200** | **$0,04000** | **$0,08000** | **$0,006000** |
| `google/gemini-embedding-2:batch` | $0,100 | $0,02000 | $0,04000 | $0,003000 |

- **Ordem de grandeza:** indexar **2.000 memórias** e fazer **1.000 buscas semânticas** com `qwen/qwen3-embedding-8b` custa **$0,0043** (menos de meio centavo de dólar). O custo de API é **irrelevante**; o fator limitante real é **privacidade/egress, latência de rede e consentimento do usuário**.

---

## 4. Privacidade, Consent Gate e Fallback Offline (`fail-open`)

### 4.1 Compatibilidade com `local-decision-egress-gate.ts` `[CONFIRMADO]`

- O arquivo `src/pantheon/local-decision-egress-gate.ts` implementa o *kill-switch* do host (`permission.assert`) com a ação customizada `decision.egress` (`DECISION_EGRESS_ACTION = 'decision.egress'`, linha 30).
- **Ponto crítico de design:** o comentário nas linhas 17–24 deixa explícito que:
  1. `permission.assert` **não é deny-by-default** para ações customizadas no host OpenCode v2.2+: sem regra explícita, o host resolve `undefined` (allow).
  2. Portanto, **o config/consent gate do usuário é a fonte real de autorização**, e `permission.assert` atua apenas como kill-switch secundário.
  3. O URI lógico passado ao `permission.assert` deve identificar a rota sem vazar URLs (ex.: `pantheon-embeddings://openrouter/qwen/qwen3-embedding-8b`), usando ação própria (ex.: `embedding.egress`) ou reutilizando `decision.egress` — **nunca** reutilizar `webfetch` nem contornar um `deny`.
- **Diferença estrutural vs `jev-decisions.ts`:** `jev-decisions.ts` (`openrouter-jev`) **não faz `fetch`** — ele delega o transporte ao host via `experimental.generate.decisions`. Como o host OpenCode **não oferece** API nativa de embeddings, um adapter de embeddings via OpenRouter exigiria **transporte próprio opt-in** (como `otel-exporter.ts` já faz com `globalThis.fetch`), lendo `OPENROUTER_API_KEY` (ou chave dedicada) apenas quando o usuário habilitar explicitamente o recurso e passar pelo consent gate.
- **Hardening de privacidade obrigatório na chamada:** enviar sempre `provider: { data_collection: "deny", zdr: true }` (salvo opt-out explícito do usuário), nunca logar conteúdo de memória nem chave de API, e respeitar um orçamento mensal/por chamada em `local-decision-budget.ts` (que já inclui `'openrouter'` em `BudgetProvider`, linha 25 e 176).

### 4.2 Fallback Offline `fail-open` para FTS5 BM25 `[CONFIRMADO]`

Comportamento obrigatório em qualquer falha (sem chave, consentimento negado, `permission.assert` = `deny`, offline, timeout curto ex.: 1.500 ms, HTTP `402`/`429`/`5xx`, ou `model_id`/`dim` divergente):

1. **`memory_store`:** grava imediatamente na tabela `memories` (FTS5 BM25) de forma síncrona. O cálculo de embedding ocorre em *best-effort* assíncrono (ou sob demanda/batch) — nunca bloqueia nem falha a gravação da memória.
2. **`memory_search`:** se o embedding da query estiver indisponível, retorna diretamente os resultados de **FTS5 BM25** (latência mediana ~1,38 ms medida em `memory-persistence-mcp-eval-20261027.md`) com metadado indicando `retrieval_mode: "bm25_only"`.
3. **Zero degradação do baseline:** se a tabela `memory_embeddings_v2` estiver vazia ou o usuário mantiver o recurso desligado (default), o comportamento é idêntico ao v2.10.0 atual.

---

## 5. OpenRouter vs OpenCode Go & Recomendação Final

| Critério | OpenRouter (`POST /api/v1/embeddings`) | OpenCode Go (`qwen3-embedding-8b` / `text-embedding-3-small` / `gemini-embedding-2`) |
|---|---|---|
| **Preços (Input / 1M tok)** | `qwen3-embedding-8b` **$0,01** · `text-embedding-3-small` **$0,02** · `gemini-embedding-2` **$0,20** · *(+ `pplx-embed-v1-0.6b` $0,004 e `nemotron-3.5-embed-8b:free` $0,00)* | Referência do briefing: `qwen3-embedding-8b` **$0,01** · `text-embedding-3-small` **$0,02** · `gemini-embedding-2` **$0,20** *(preços idênticos de mercado)* |
| **API / SDK no host OpenCode** | **Pública e documentada** (`openrouter.ai/docs/api_reference/embeddings`, OpenAI-compatible) `[CONFIRMADO]` | **Não exposta** em `@opencode-ai/plugin@1.19.6` / `@opencode/plugin@2.6.6` `[CONFIRMADO]` — disponibilidade de endpoint no plano Go permanece `[BLOQUEADO]` |
| **Controle ZDR / Privacidade** | **Granular por requisição:** `provider.zdr: true`, `data_collection: "deny"`, **Verified ZDR** (21/12/2026) e EU routing (`eu.openrouter.ai`) `[CONFIRMADO]` | Depende de contrato/endpoint do host OpenCode Go `[BLOQUEADO]` |
| **Failover multiprovedor** | Sim (`qwen3-embedding-8b` em 3 provedores ativos: Nebius, Prime Intellect, DeepInfra) `[CONFIRMADO]` | Provedor único / opaco |
| **Novas deps npm no Pantheon** | **Zero** (`globalThis.fetch` + `Buffer` + `Float32Array` + `node:sqlite`) `[CONFIRMADO]` | **Zero** (se o host algum dia expuser API nativa) |
| **Aderência à filosofia do Pantheon** | Exige transporte `fetch` opt-in com consent gate próprio | Ideal quando/se o host suportar nativamente (como `jev-decisions.ts`) |

### Recomendação Arquitetural Zero-Weight (se e somente se `PM-18` for fechada com ganho medido)

1. **Manter FTS5 BM25 como default obrigatório** enquanto `PM-18` estiver aberta (`[CONFIRMADO]`). Não adicionar `sqlite-vec`, `fastembed`, `onnxruntime-node`, `@openrouter/sdk` nem qualquer dependência npm nova.
2. **Modelo padrão recomendado para experimento e produção opt-in:** **`qwen/qwen3-embedding-8b`** via OpenRouter (**$0,01/M**, 40K ctx, MRL truncado em **512D** ou **768D** + renormalização L2, `encoding_format: "base64"`, `provider: { data_collection: "deny", zdr: true }`).
   - Alternativa corporativa/EU: `openai/text-embedding-3-small` ($0,02/M, 512D/1536D, `eu.openrouter.ai`).
   - Alternativa ultra-econômica (avaliar em PT-BR antes de adotar): `perplexity/pplx-embed-v1-0.6b` ($0,004/M).
3. **Implementação mínima (1 módulo adapter ~150 LOC):**
   - `fetch` nativo + timeout curto (1.500 ms) + *fail-open* imediato para BM25.
   - Cache e persistência em tabela SQLite separada (`memory_embeddings_v2`), indexada por `(memory_id, model_id, dim, content_hash)` com `BLOB` `Float32Array` L2-normalizado (3,91 MiB para 2.000 memórias @ 512D).
   - Consent gate explícito na config do usuário + kill-switch via `permission.assert` + contabilização em `local-decision-budget.ts` (que já conhece `'openrouter'`).
   - Fusão híbrida opcional (RRF sobre top-K de BM25 + top-K de cosseno exato em `Float32Array`).
4. **Caminho de convergência com OpenCode Go:** manter o provider de embeddings plugável atrás de uma interface única (conforme `H09` em `04-embeddings-research.md`) para que, caso o host OpenCode adicione uma API nativa `experimental.generate.embeddings`, ela possa substituir o `fetch` direto sem reescrever o índice SQLite nem a busca híbrida.

---

## 6. Referências Primárias Verificadas

- OpenRouter Embeddings API Guide: `https://openrouter.ai/docs/api_reference/embeddings`
- OpenRouter Create Embeddings Reference: `https://openrouter.ai/docs/api-reference/embeddings/create-embeddings`
- OpenRouter Zero Data Retention / Verified ZDR (21/12/2026): `https://openrouter.ai/docs/guides/features/zdr` e `https://openrouter.ai/blog/announcements/verified-zdr/`
- OpenRouter Model Pages verificadas: `qwen/qwen3-embedding-8b`, `qwen/qwen3-embedding-4b`, `qwen/qwen3-embedding-0.6b`, `openai/text-embedding-3-small`, `openai/text-embedding-3-large`, `google/gemini-embedding-2`, `google/gemini-embedding-001`, `mistralai/codestral-embed-2505`, `mistralai/mistral-embed-2312`, `baai/bge-m3`, `mongodb/voyage-4`, `mongodb/voyage-4-lite`, `mongodb/voyage-code-4`, `cohere/embed-5-fast`, `cohere/embed-5-pro`, `perplexity/pplx-embed-v1-0.6b`, `perplexity/pplx-embed-v1-4b`, `perplexity/pplx-embed-v2-context-0.6b`, `nvidia/nemotron-3.5-embed-8b:free`, `nvidia/nemotron-3.5-embed-1b:free`
- Arquivos do repositório (`76c355b`): `package.json`, `src/pantheon/local-decision-egress-gate.ts`, `src/pantheon/jev-decisions.ts`, `src/pantheon/memory-store.mjs`, `src/pantheon/native-memory-tools.ts`, `src/pantheon/otel-exporter.ts`, `src/pantheon/native-vision.ts`, `src/pantheon/local-decision-budget.ts`, `src/pantheon/legacy-store-migration.mjs`, `src/pantheon/decision-premises.ts`, `docs/research/intelligence-layer/04-embeddings-research.md`
