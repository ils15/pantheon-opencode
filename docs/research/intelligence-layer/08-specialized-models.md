# 08 — Modelos Pequenos Especializados e Runtimes Locais (Dezembro/2026)

> **Repositório:** `ils15/pantheon-opencode`
> **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
> **Data da pesquisa:** 2026-12-22
> **Escopo:** Levantamento factual de modelos de decisão (*System One*), rerankers/cross-encoders, classificadores/roteadores de intenção, runtimes locais e alternativas ainda não consideradas pelo Pantheon.

**Legenda de evidência:**
- `[CONFIRMADO]` — verificado diretamente no repositório, documentação oficial, model card ou leaderboard público citado.
- `[MEDIDO]` — métrica numérica publicada por benchmark independente (ex.: Artificial Analysis Decision Index, BenchLeader) ou benchmark reproduzível reportado em doc/repositório.
- `[HIPÓTESE]` — estimativa arquitetural ou projeção ainda não medida dentro do Pantheon.
- `[REFUTADO]` — premissa contrariada por evidência coletada.
- `[BLOQUEADO]` — indisponível, restrito por licença/plataforma ou dependente de acesso externo não verificado.

---

## Resumo Executivo

1. **Risco imediato de depreciação no Pantheon `[CONFIRMADO]`:** `scripts/install/decision-router-config.mjs` (L28–36) e `src/pantheon/native-decisions.ts` (L22–35) fixam apenas `typesafe/jev-1.13`, `typesafe/jev-1.14`, `jev-1.14` e `jev-1.13-free`. Em 16/12/2026 a TypeSafe lançou **Jev 1.16** (LTSafe até **16/12/2028**) e anunciou que pretende emitir avisos de depreciação para **1.13 e 1.14 no próximo mês**. Além disso, o preço promocional do Jev 1.16 (`$0,021/1M` tokens de entrada) dobra para `$0,042/1M` em **01/01/2027** `[CONFIRMADO]`.
2. **Restrição arquitetural do Pantheon v2.10.0 `[CONFIRMADO]`:**
   - `package.json` exige `node >= 26.3.0` e mantém **apenas 5 dependências de runtime** (`@clack/prompts`, `@opencode-ai/plugin`, `@opencode-ai/sdk`, `js-yaml`, `zod`) — zero binários nativos ou frameworks ML.
   - `src/mcp/requirements-mcp.txt` registra explicitamente que `sqlite-vec` e `fastembed` foram **removidos** com o pipeline vetorial; a busca de memória atual usa apenas **SQLite FTS5** (stdlib).
   - `src/pantheon/local-decision-provider-matrix.ts` estabelece que o **único egress de decisão** é a camada nativa de Decisions do host OpenCode (`ctx.experimental.generate.decisions`).
3. **Melhor encaixe sem quebrar a política *lean* do plugin `[HIPÓTESE]`:**
   - **Curto prazo (zero dependência nova):** atualizar a matriz de modelos do host para incluir `typesafe/jev-1.16` (e opcionalmente `google/gemini-decision-2` ou `cloudflare/clef-flash` se expostos pelo catálogo do host OpenCode).
   - **Médio prazo (reranking/triagem local opcional em Node/TS):** `flashrank-js` (`tiny` ~4 MB ou `mini` ~23 MB) sobre `@huggingface/transformers` v4 apenas como *optionalDependency* sob feature flag — nunca no caminho crítico padrão, devido ao peso de `onnxruntime-node` (~258–287 MB multiplataforma, ~43 MB apenas `linux/x64`).
   - **Fora do escopo Node/TS puro:** `GLiNER2.5-Decide`, `Laya`, `SetFit`, `Semantic Router`, `RouteLLM` e modelos open-weight 4B–57B (`Clef`, `pplx-decider`, `Nemotron 3.5 Decision`) exigem sidecar Python/MCP, servidor externo ou GPU dedicada.
4. **Cuidado crítico com licenças e cache de prompt `[CONFIRMADO]`:**
   - `jina-reranker-v3` e `jina-reranker-v3.5` usam **CC-BY-NC-4.0** (uso comercial exige licença paga da Elastic desde ago/2026). Para self-host comercialmente permissivo, preferir **BGE** ou **Qwen3-Reranker** (Apache 2.0).
   - Roteamento *per-step* estilo **RouteLLM** dentro de loops agênticos tende a **invalidar prompt caching** e degradar custo/latência reais.

---

## 1. Estado Atual do Pantheon (`76c355b1`)

| Componente | Fato verificado | Tag |
| --- | --- | --- |
| `package.json` | `version: "2.10.0"`, `engines.node: ">=26.3.0"`, deps de runtime: `@clack/prompts`, `@opencode-ai/plugin`, `@opencode-ai/sdk`, `js-yaml`, `zod`. | `[CONFIRMADO]` |
| `src/mcp/requirements-mcp.txt` | `mcp==2.4.0`, `fastmcp==4.2.10`, `pydantic==2.14.4`, `pyyaml==6.0.5`, `httpx==0.29.0`. Comentário explícito: *"`sqlite-vec` and `fastembed` were removed with the vector pipeline"*. Memória usa FTS5. | `[CONFIRMADO]` |
| `src/pantheon/local-decision-router.ts` | Roteador local puramente determinístico (sem ML, sem I/O de rede), opt-in via `PANTHEON_LOCAL_DECISION_ROUTER=1`. | `[CONFIRMADO]` |
| `src/pantheon/local-decision-provider-matrix.ts` | Sem `fetch` direto; egress exclusivo pela camada nativa do host OpenCode. Provedores: `openrouter-jev`, `opencode-go-jev`, `opencode-console-jev`. | `[CONFIRMADO]` |
| `scripts/install/decision-router-config.mjs` | Modelos configurados: `typesafe/jev-1.14`, `typesafe/jev-1.13`, `~typesafe/jev-latest`, `jev-1.14`, `jev-1.13-free`. **Sem `jev-1.16`**. | `[CONFIRMADO]` |
| `src/pantheon/native-decisions.ts` | Scaffolding para `Context['experimental']['generate']['decisions']` (OpenCode V2.2.5+); rotas *stock*: `opencode/jev-1.13` e `openrouter/typesafe/jev-1.13`. | `[CONFIRMADO]` |

---

## 2. Modelos de Decisão (*System One* / Typed Decisions APIs)

Modelos de decisão não-autoregressivos recebem um estado/contexto + esquema de perguntas tipadas (booleano, escolha única, escala/rubrica) e retornam **probabilidades calibradas em um único *forward pass***, geralmente com **$0 de cobrança por tokens de saída**.

### 2.1 TypeSafe Jev (`1.13`, `1.14`, `1.16`)
- **Disponibilidade real `[CONFIRMADO]`:**
  - `jev-1.13` e `jev-1.14`: ativos em produção (top 2 em volume no OpenRouter: 1,09B e 764M reqs), porém a TypeSafe declarou em 16/12/2026 que **espera emitir avisos de depreciação para ambos no próximo mês**.
  - `jev-1.16` (`jev-1.16.0`): lançado em **16/12/2026**, primeiro release **LTSafe** com suporte garantido de **24 meses (até 16/12/2028)**.
- **Preço `[CONFIRMADO]`:** `$0,021/1M` input (promocional até 31/12/2026), subindo para **`$0,042/1M` input em 01/01/2027**; `$0/1M` output. Endpoint US-only (`api.us.typesafe.ai`) tem multiplicador **1,1×**.
- **Desempenho `[MEDIDO]`:** Artificial Analysis Decision Index v2.1: **73** (`73,3`, mediana: `70`; #11 na AA, #16/36 no BenchLeader com `54,0`). Latência: **83 ms/tarefa** (mediana: `192 ms`, o mais rápido entre os 6 testados). Custo médio estimado pela AA: **`$156/1M` tarefas** (mediana: `$137`).
- **Contexto e modalidades `[CONFIRMADO]`:** `64K` tokens na ficha AA (alguns guias citam `32K` para imagens experimentais com header `TypeSafe-Danger-Zone-Images: true`). Suporta texto e imagem (PNG/JPEG).
- **Migração `[CONFIRMADO]`:** melhoria acentuada em conflitos de contexto longo sobre 1.14, porém a TypeSafe recomenda **recalibrar thresholds de confiança** antes de migrar de 1.13/1.14.

### 2.2 Google Gemini Decision `1` e `2`
- **Disponibilidade real `[CONFIRMADO]`:** `gemini-decision-1` (lançado em 15/11/2026) e **`gemini-decision-2`** (lançado em **15/12/2026**), disponíveis via Google AI Studio (Decisions API), Gemini for Business e OpenRouter (`google/gemini-decision-2`).
- **Preço `[CONFIRMADO]`:** **`$0,10/1M` input tokens**, `$0` output (mesmo preço do Decision 1; 50% de desconto na Batch API).
- **Desempenho `[MEDIDO]`:**
  - `gemini-decision-2`: **79** no Artificial Analysis Decision Index (empatado no topo; +13 pts sobre o Decision 1), **123 ms/tarefa** (faixa 120–170 ms reportada pelo Google), **`$341/1M` tarefas**.
  - `gemini-decision-1`: **66** no Decision Index, **211 ms/tarefa**.
- **Contexto e modalidades `[CONFIRMADO]`:** **`256K` / `262K` tokens**; multimodal nativo (**texto, imagem, áudio, vídeo e PDF**). Decision 2 corrige o limite de probabilidade do v1 (`[0.01, 0.99]` → `[0, 1]`).
- **Avaliação para Pantheon:** melhor qualidade/contexto/multimodalidade entre as APIs fechadas, porém **~2,4× mais caro** por token de entrada que Jev 1.16 pós-promoção e **~1,5× mais lento** que Jev 1.16.

### 2.3 OpenAI GPT-6 Luna (Decisions)
- **Disponibilidade real `[CONFIRMADO]`:** GA/BETA via `POST /v1/decisions` usando `gpt-6-luna` (e via OpenRouter `openai/gpt-6-luna-decisions`). Único modelo suportado atualmente no endpoint de Decisions da OpenAI.
- **Preço `[CONFIRMADO]`:** **`$0,10/1M` input tokens** (no modo Decisions). Como LLM geral, `gpt-6-luna` cobra `$0,10` input / `$0,50` output / `$0,01` cached input.
- **Desempenho `[MEDIDO]`:** **60** no Artificial Analysis Decision Index (quartil inferior; mediana `69`), **206 ms/tarefa**, **`$339/1M` tarefas**. (Vantagem relativa: prompt caching nativo e ecossistema OpenAI já existente.)
- **Contexto e modalidades `[CONFIRMADO]`:** `66K` tokens no endpoint Decisions (vs `1M` no modelo generativo); suporta texto e imagem.
- **Avaliação para Pantheon:** `[REFUTADO]` como melhor custo-benefício puro frente a Jev 1.16 (`73`, `83 ms`, `$156/1M` tarefas) e Gemini Decision 2 (`79`, `123 ms`, `$341/1M` tarefas). Só se justifica se o usuário exigir exclusivamente chave OpenAI/prompt caching já contratado.

### 2.4 Cloudflare Clef, Clef-flash, Clef-omni e Clef 2
- **Disponibilidade real `[CONFIRMADO]`:** públicos no Cloudflare Workers AI **e** com pesos abertos sob **Apache 2.0** no Hugging Face.
  - **Clef (1ª ger.):** `27B` sobre `Qwen3.8-27B` (lançado 01/10/2026), texto/JSON/imagens/vídeo, `65.536` tokens.
  - **Clef-flash:** `9B` sobre `Qwen3.5-9B` (lançado 01/10/2026), `$0,038/1M` input, `$0` output.
  - **Clef-omni:** `30B`, `$0,15/1M` input, `$0` output.
  - **Clef 2:** lançado em **11/12/2026** sobre `Qwen4-35B-A3B` MoE (~57B parâmetros totais, ~114 GB em BF16), **`$0,24/1M` input**, `$0` output, até 32 imagens por request (vs 4 no v1).
- **Desempenho `[MEDIDO]` / caveats `[CONFIRMADO]`:** ganhos fortes em classificação/raciocínio no Clef 2 (`MMLU-Pro`: `66,0 → 91,0`; `PhishNChips`: `79,4 → 99,8`), mas **regressões em retrieval** (`ToolRet nDCG@10`: `69,1 → 65,3`, onde **Clef-flash também vence Clef 2**).
- **Self-host:** exige GPU CUDA + loader customizado/SGLang (Clef 2 ~114 GB BF16); inviável localmente em máquinas de dev comuns. Via API Workers AI, **`Clef-flash` (`$0,038/1M`)** é concorrente direto e mais barato que Jev 1.16 pós-jan/2027 (`$0,042/1M`).

---

## 3. Rerankers & Cross-Encoders

### 3.1 FlashRank (`flashrank-js` / `flashrank`)
- **Arquitetura `[CONFIRMADO]`:** wrapper leve para cross-encoders ONNX quantizados. No ecossistema JS/TS, `flashrank-js` roda sobre `@huggingface/transformers` diretamente em Node/Bun/Deno/Edge (sem Python).
- **Modelos e tamanhos `[CONFIRMADO]`:**
  - `tiny` (`Xenova/ms-marco-TinyBERT-L-2-v2`): **~4 MB** (inglês, scores binários agressivos).
  - `mini` (`Xenova/ms-marco-MiniLM-L-6-v2`): **~23 MB** (default, inglês).
  - `bge-base` (`Xenova/bge-reranker-base`, q8): **~280 MB** (primeiro tier multilíngue).
  - `bge-v2-m3` (`onnx-community/bge-reranker-v2-m3-ONNX`, q8): **~571 MB** (multilíngue forte).
- **Latência `[MEDIDO]`:** `10–100 ms` típicos em CPU moderna para 10–20 documentos (tiny ~50× mais rápido que API Cohere; mini ~3–10× mais rápido que 200–500 ms com rede).
- **Custo/Offline:** `$0` operacional, 100% offline após cache inicial dos pesos. **Atenção:** `tiny`/`mini` são ruins para PT-BR e para thresholds calibrados no meio da faixa `[0,1]`; para calibração/PT-BR usar `bge-base` ou `bge-v2-m3`.

### 3.2 BGE Rerankers (BAAI / FlagEmbedding)
- **Modelos `[CONFIRMADO]`:** `bge-reranker-base` (`xlm-roberta-base`, ~278M), `bge-reranker-large` (`xlm-roberta-large`, ~560M), **`bge-reranker-v2-m3`** (base `bge-m3`, ~568M/0.6B, 8K contexto, multilíngue), além de variantes maiores (`v2-gemma` 2B, `v2-minicpm-layerwise` 2B).
- **Licença `[CONFIRMADO]`:** MIT / Apache 2.0 (FlagEmbedding).
- **Execução:** roda em Node/TS via ONNX q8 (`flashrank-js` / `transformers.js`) ou em Python (`sentence-transformers` / `FlagEmbedding`).

### 3.3 Jina Rerankers (`v2-base-multilingual`, `v3`, `v3.5`)
- **Modelos `[CONFIRMADO]`:**
  - `jina-reranker-v2-base-multilingual`: cross-encoder multilíngue (100+ idiomas).
  - `jina-reranker-v3` (out/2025): *listwise* `597M` (~0.6B) com interação LBNL e janela de **`131K` tokens**, `61,94 NDCG@10` BEIR.
  - **`jina-reranker-v3.5`** (jul/ago 2026): `0.6B`, *listwise* com *hybrid attention* e *self-distillation*, `1,22–1,56×` mais rápido que v3, disponível também em GGUF e MLX.
- **Restrição crítica de licença `[CONFIRMADO]`:** `jina-reranker-v3` e `v3.5` são licenciados sob **CC-BY-NC-4.0** (não-comercial). Uso comercial exige licença paga vendida pela Elastic (desde 10/08/2026) ou consumo via API gerenciada.

### 3.4 Cohere Rerank (`3.5`, `4 Pro/Fast`, `5 Pro/Fast`)
- **Disponibilidade `[CONFIRMADO]`:** apenas API gerenciada / marketplaces cloud (AWS, Azure AI Foundry, OpenRouter).
  - `Rerank 3.5`: contexto `4K`, ~$2,00/1M tokens.
  - `Rerank 4 Pro/Fast`: contexto **`32K` tokens**.
  - **`Rerank 5 Pro/Fast`** (out/nov 2026): topo de ranking gerenciado (`Fast` supera `4 Pro`), adiciona recurso *Context Focus* (retorna trechos relevantes); `$2,00/1M` tokens na listagem de referência.
- **Avaliação:** qualidade máxima *zero-infra*, porém **`200–500 ms`** com RTT de rede e custo recorrente alto frente a cross-encoders locais para buscas de catálogo de skills/memória FTS5.

---

## 4. Classificação & Roteamento de Intenção

### 4.1 ModernBERT & mmBERT
- **Arquitetura `[CONFIRMADO]`:** encoder bidirecional moderno com RoPE, GeGLU, atenção local/global alternada, *unpadding* e contexto nativo de **`8.192` tokens**.
  - `ModernBERT` (inglês, 2T tokens): ~149M (base) / ~395M (large).
  - **`mmBERT`** (multilíngue, 3T tokens, **1.800+ idiomas**, tokenizer Gemma 2 256K vocab): essencial se o Pantheon roteia prompts em **PT-BR e inglês**.
- **Uso no Pantheon:** base ideal para classificadores dedicados (ex.: `AdamLucek/ModernBERT-large-llm-router`) ou modelos de decisão compactos como **Laya**. Requer fine-tuning para a taxonomia do Pantheon (8 agentes + 26 skills).

### 4.2 SetFit (`huggingface/setfit`)
- **Arquitetura `[CONFIRMADO]`:** *few-shot* fine-tuning combinando backbone `sentence-transformers` + cabeça linear (`scikit-learn`) ou diferenciável (PyTorch).
- **Runtime:** treinamento e inferência nativamente em **Python** (Apache 2.0). Exportável para ONNX (apenas o encoder; a cabeça logística pode ser portada em poucas linhas de TS!).
- **Trade-off `[HIPÓTESE]`:** excelente para treinar offline um classificador de 26 skills/8 agentes com poucos exemplos rotulados por classe (ex.: 20–50 exemplos cada), exportando embeddings ONNX + pesos da cabeça linear para Node/TS com latência `< 10 ms`.

### 4.3 Semantic Router (`aurelio-labs/semantic-router`)
- **Estado em late 2026 `[CONFIRMADO]`:** licença **MIT**. Linha **`1.x`** (`main`) reescrita em torno de confiança calibrada, modelos de decisão e roteadores compostos; linha `0.x` encerra em `0.3.0` (apenas correções de bug).
- **Desempenho `[MEDIDO]`:** referência publicada pela Aurelio AI: **~4 ms** por decisão vetorial local vs `3.860 ms` TTFT de LLM de fronteira.
- **Limitação para Pantheon:** biblioteca **Python** (não é npm). O *padrão arquitetural* (comparar embedding da query contra vetores de referência de rotas/skills/guardrails e fazer fallback quando abaixo do threshold) pode ser replicado em ~100 linhas de TypeScript sem depender do pacote Python.

### 4.4 RouteLLM (`lm-sys/RouteLLM`)
- **Estado em late 2026 `[CONFIRMADO]`:** licença **MIT**, framework Python (`pip install "routellm[serve,eval]"`) focado em rotear **entre um LLM forte e um fraco** usando dados de preferência. Releases recentes com foco em manutenção.
- **Armadilha crítica `[CONFIRMADO]`:** avaliações de setembro/2026 (*RouteLLM vs Not Diamond vs vLLM Semantic Router*) alertam que **roteamento per-step dentro de um loop agêntico quebra prompt caching** e geralmente **aumenta** o custo efetivo. Só compensa no **início da sessão/tarefa** (roteamento por turno/subtarefa), nunca trocando de modelo a cada *tool call*.

---

## 5. Runtimes Locais de Inferência

| Runtime | Ecossistema Node/TS | Peso de instalação | Cold start & Memória | Hardware / Notas |
| --- | --- | --- | --- | --- |
| **ONNX Runtime (`onnxruntime-node`)** | Binding nativo C++/TS (`@microsoft/onnxruntime`) | **~258–287 MB** no tarball multiplataforma (`linux/x64`: ~43 MB, `linux/arm64`: ~25 MB). Python `onnxruntime`: ~80 MB + numpy ~34 MB. `[CONFIRMADO]` | Init do addon nativo é pago uma única vez (pre-warm); RAM quase constante (~dezenas de MB + modelo). | Sem builds oficiais para Alpine (`musl`) ou Intel Mac (`darwin-x64`) em alguns empacotamentos. `[CONFIRMADO]` |
| **Transformers.js v4 (`@huggingface/transformers`)** | JS/TS nativo (Node, Bun, Deno, Browser) — **v4 lançado fev/2026** | Lib JS leve + `onnxruntime-node` (ou WASM); novo **`@huggingface/tokenizers` standalone: 8,8 kB gzip, zero deps**. `[CONFIRMADO]` | Depende do cache do modelo em disco (ex.: 4 MB a 571 MB). | v4 adiciona **WebGPU em Node/Bun/Deno**, ~200 arquiteturas, speedup ~4× em BERT via `MultiHeadAttention`. Suporte a structured output (JSON schema). `[CONFIRMADO]` |
| **`llama.cpp` / `node-llama-cpp` (v3+)** | Bindings Node.js/TS sem Python, GGUF, grammar/JSON schema | Binário nativo + modelos GGUF (centenas de MB a vários GB). | Carregamento de GGUF na RAM/VRAM (centenas de ms a segundos). | Ideal para **SLMs gerativos** (Qwen3.5, Gemma 4, Phi-4) ou `jina-reranker-v3.5` GGUF; overkill para classificação pura/triagem < 100 ms. `[CONFIRMADO]` |

---

## 6. Matriz Comparativa Consolidada

> Nota: "Compat. Pantheon" avalia aderência ao `pantheon-opencode` v2.10.0 (`node >= 26.3.0`, sem deps nativas por padrão, egress via host Decisions, FTS5 sem `fastembed`).

| Opção | Categoria | Compat. Pantheon | Qualidade | Latência | Memória (RAM/VRAM) | Tamanho Inst. | Cold Start | Licença | Offline | Custo Operacional | Manutenção | Disponibilidade Real |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Jev 1.16** | Decision API | **Alta** (via host) | AA Index **73** (`#11`) `[MEDIDO]` | **83 ms/task** `[MEDIDO]` | Zero local | 0 MB | Rede (~0) | Proprietária | Não | `$0,021`→`$0,042/1M` in (`$156/1M` tasks) `[CONFIRMADO]` | LTSafe 24m (até dez/2028) | GA (16/12/2026) |
| **Jev 1.13 / 1.14** | Decision API | Já mapeado | Inferior ao 1.16 em contexto longo | ~83–130 ms | Zero local | 0 MB | Rede (~0) | Proprietária | Não | `$0,042/1M` in | **Depreciação esperada em ~1 mês** `[CONFIRMADO]` | Em sunset |
| **Gemini Decision 2** | Decision API | Média-Alta (host) | AA Index **79** (topo) `[MEDIDO]` | **123 ms/task** `[MEDIDO]` | Zero local | 0 MB | Rede (~0) | Proprietária | Não | `$0,10/1M` in (`$341/1M` tasks) `[CONFIRMADO]` | Alta (Google) | GA (15/12/2026) |
| **Gemini Decision 1** | Decision API | Média | AA Index **66** `[MEDIDO]` | 211 ms/task `[MEDIDO]` | Zero local | 0 MB | Rede (~0) | Proprietária | Não | `$0,10/1M` in | Sendo substituído pelo 2 | GA (15/11/2026) |
| **GPT-6 Luna (Decisions)** | Decision API | Média (host) | AA Index **60** `[MEDIDO]` | 206 ms/task `[MEDIDO]` | Zero local | 0 MB | Rede (~0) | Proprietária | Não | `$0,10/1M` in (`$339/1M` tasks) `[MEDIDO]` | Alta (OpenAI) | BETA / GA API |
| **Cloudflare Clef-flash (9B)** | Decision (API / Open) | Alta via API; Baixa local | Boa (vence Clef 2 em ToolRet) `[CONFIRMADO]` | Baixa (edge GPU) | ~9–18 GB VRAM (self-host) | 0 MB (API) / ~18 GB | Rede / SGLang | **Apache 2.0** | Self-host | **`$0,038/1M` in** (API) `[CONFIRMADO]` | Alta (CF) | GA (Workers AI + HF) |
| **Cloudflare Clef 2 (57B MoE)** | Decision (API / Open) | Média via API; Inviável local | Muito alta (MMLU-Pro 91) / regrediu ToolRet `[CONFIRMADO]` | Baixa-Média (API) | ~114 GB BF16 (self-host) | 0 MB (API) / ~114 GB | Rede / GPU cluster | **Apache 2.0** | Self-host | `$0,24/1M` in (API) `[CONFIRMADO]` | Alta (CF) | GA (11/12/2026) |
| **FlashRank (`flashrank-js` tiny/mini)** | Reranker ONNX | **Média** (opt-in TS) | Boa em EN; fraca em PT-BR `[CONFIRMADO]` | **10–100 ms** CPU `[MEDIDO]` | ~50–150 MB | ~258 MB RT + 4–23 MB | 0,5–2 s (warm) | MIT/Apache | **Sim** | `$0` | Ativa (v1.1) | GA npm + HF |
| **BGE Reranker v2-m3 (q8 ONNX)** | Reranker | Média (opt-in TS/Py) | **SOTA-small multilíngue** | 50–300 ms CPU | ~0,7–1,2 GB | ~258 MB RT + **571 MB** | 1–3 s | MIT / Apache 2.0 | **Sim** | `$0` | Alta (BAAI) | GA HF ONNX |
| **Jina Reranker v3.5 (0.6B)** | Reranker listwise | Baixa (licença/Py) | Muito alta (131K ctx) | Rápida em GPU / lenta CPU | ~1,2–2 GB | ~0,6–1,2 GB | 1–3 s | **CC-BY-NC-4.0** `[CONFIRMADO]` | **Sim** (NC) | Licença paga comercial / API | Alta (Elastic/Jina) | GA (ago/2026) |
| **Cohere Rerank 5 Pro/Fast** | Reranker API | Alta via API | Topo gerenciado `[CONFIRMADO]` | 200–500 ms (RTT) | Zero local | 0 MB | Rede | Proprietária | Não | ~`$2,00/1M` tok `[CONFIRMADO]` | Alta (Cohere) | GA (out/2026) |
| **ModernBERT / mmBERT** | Encoder / Classif. | Baixa (exige fine-tune) | Muito alta em EN/multi | ~5–30 ms (ONNX) | ~0,3–1 GB | ~150–400 MB q8 | ~0,5–2 s | Apache 2.0 | **Sim** | `$0` | Alta | GA HF |
| **SetFit** | Few-shot Classif. | Baixa (treino Py) | Alta p/ poucos rótulos | ~2–15 ms (ONNX exp.) | ~0,1–0,5 GB | ~90–400 MB | <1 s | Apache 2.0 | **Sim** | `$0` | Estável | GA PyPI |
| **Semantic Router 1.x** | Roteador vetorial | Baixa (lib Python) | Média-Alta (rotas fixas) | **~4 ms** `[MEDIDO]` | ~0,1–0,5 GB | Env Python + encoder | <1 s | MIT | **Sim** | `$0` | Ativa (1.x) | GA GitHub/PyPI |
| **RouteLLM** | Router forte/fraco | Baixa (Py + cache risk) | Boa (corte 30–85% em QA) | Baixa (BERT/MF) | ~0,2–1 GB | Env Python | 1–2 s | MIT | Parcial | `$0` | Manutenção | GA GitHub |
| **ONNX Runtime (`node`)** | Runtime | Opt-in (`optionalDeps`) | N/A | Nativo C++ | ~tens MB base | ~258–287 MB (43 MB linux) | Pago 1× no load | MIT | **Sim** | `$0` | Muito alta | GA npm |
| **Transformers.js v4** | Runtime | Opt-in (`optionalDeps`) | N/A | ~4× BERT v4 `[CONFIRMADO]` | Base ORT/WASM | JS leve + ORT (+8,8 kB tok.) | 0,5–2 s | Apache 2.0 | **Sim** | `$0` | Muito alta | GA npm (fev/2026) |
| **`node-llama-cpp` v3+** | Runtime | Baixa (pesado p/ plugin) | N/A | Depende CPU/GPU | 1–8+ GB | Binário + GGUF | 1–5 s | MIT | **Sim** | `$0` | Alta | GA npm |

---

## 7. Fronteira Arquitetural: Node/TS Puro vs Python/Binário Nativo vs API Externa

```
┌─────────────────────────────────────────────────────────────────────────┐
│ A) NODE/TS PURO (zero binários nativos, zero Python)                    │
│    • local-decision-router.ts (regras determinísticas — já existe)      │
│    • BM25/FTS5 + heurísticas léxicas (já existe no MCP SQLite)          │
│    • Cabeça linear/cosine em TS sobre embeddings pré-computados         │
│    • @huggingface/tokenizers v4 standalone (8,8 kB gzip, zero deps)     │
├─────────────────────────────────────────────────────────────────────────┤
│ B) NODE/TS COM BINÁRIO NATIVO / WASM (optionalDependencies + cache)     │
│    • @huggingface/transformers v4 + onnxruntime-node (~43–287 MB)       │
│    • flashrank-js (tiny 4 MB, mini 23 MB, bge-base 280 MB, m3 571 MB)   │
│    • Model2Vec (se carregado via ONNX/JS custom — sem deps Python)      │
│    • node-llama-cpp v3+ (GGUF, mais pesado; overkill p/ triagem)        │
├─────────────────────────────────────────────────────────────────────────┤
│ C) REQUER SIDECAR PYTHON / MCP / GPU DEDICADA                           │
│    • GLiNER2.5-Decide (pip install gliner2) / Laya (pip install laya)   │
│    • SetFit (treino PyTorch/sklearn), Semantic Router 1.x, RouteLLM     │
│    • BGE/Jina via PyTorch/CUDA, Nemotron 3.5 Decision (8B)              │
│    • Clef / Clef 2 / pplx-decider self-hosted (CUDA + 18–114 GB VRAM)   │
├─────────────────────────────────────────────────────────────────────────┤
│ D) API EXTERNA VIA HOST OPENCODE (zero footprint no plugin)             │
│    • ctx.experimental.generate.decisions                                │
│    • Jev 1.16 (LTSafe), Gemini Decision 2, GPT-6 Luna, Clef-flash,      │
│      Cohere Rerank 5, Groundhog 1, GitHub Decisions API                 │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 8. Alternativas que o Pantheon Provavelmente Ainda Não Está Considerando

Estas opções surgiram ou amadureceram em set–dez/2026 e **não aparecem** no código atual de `pantheon-opencode`:

1. **GLiNER2.5-Decide (`fastino/GLiNER2.5-Decide`) `[CONFIRMADO]`**
   - `340M` parâmetros (encoder `DeBERTa-v3-large`), **Apache 2.0**, `8K` contexto, **roda 100% em CPU** (`32 ms` em MacBook reportado; `167 ms` em CPU 48-core no suite Fast Decisions da Fastino, superando `JevK5`: `60,1% vs 57,5%`). Existe variante multilíngue `GLiNER2.5-multi-Decide`.
   - *Uso ideal:* sidecar Python offline/air-gapped para triagem e seleção de skills/agentes.
2. **Laya (`Convai Innovations` / `NandhaKishorM/laya`) `[CONFIRMADO]`**
   - Modelo *System One* não-autoregressivo em **Apache 2.0**: `421M` (ModernBERT-large, EN) + **`322M` multilíngue (100+ idiomas)** com roteador de script `<1 ms`. Latência `33 ms` em GPU T4.
   - *Uso ideal:* alternativa open-weight real ao Jev com excelente suporte a **PT-BR**.
3. **NVIDIA Nemotron 3.5 Decision (8B) `[CONFIRMADO]` `[MEDIDO]`**
   - Lançado em meados de dez/2026. **`66` no Artificial Analysis Decision Index** (**#1 entre modelos open < 10B**, à frente de `pplx-decider-flash-v1.3` com `64` e `GPT-6 Luna Decisions` com `60`), **`98 ms`** hosted na AA. A própria NVIDIA alerta que confiança ≠ certeza absoluta (calibrar thresholds).
4. **Perplexity Decider v1.3 (`27B`) & Flash v1.3 (`4B/5B`) `[CONFIRMADO]`**
   - Lançados em 12/11/2026 sob **Apache 2.0** (Hugging Face + Ollama + OpenRouter). Alternativa open-weight direta ao Clef/Jev; variante `4B/5B` viável localmente em GPU de consumidor / Apple Silicon.
5. **Model2Vec / Embeddings Estáticos + DoZero (PT-BR) `[CONFIRMADO]` `[MEDIDO]`**
   - `potion-base-8M` (~7,6M) + cabeça linear atinge **`0,1 ms` p50 em CPU** (`78,2%` macro acc em benchmark com 2K labels vs `2,8 ms` MiniLM e `15,8 ms` ModernBERT-embed). `potion-multilingual-128M` cobre PT-BR. Em dez/2026 surgiu também **DoZero** (`1.5M–37.5M`), embeddings minúsculos treinados do zero para **português** (`2,4 ms` CPU).
   - *Uso ideal:* pré-filtro ultra-rápido (`< 1 ms`) antes de chamar qualquer modelo maior.
6. **GitHub Decisions API (public preview 12/12/2026) `[CONFIRMADO]`**
   - Disponível nos planos Copilot para uso programático/*headless* (até 32 perguntas estruturadas por chamada). Relevante porque muitos usuários do Pantheon já pagam GitHub Copilot e não precisariam de nova chave/faturamento.
7. **Baseten Bison 1 (Gemma 4 open weights, 128K) & Groundhog 1 (`$0,035/1M`, 128K) `[CONFIRMADO]`**
   - Mais baratos que Jev 1.16 pós-jan/2027 (`$0,042/1M`) e com janela de contexto **2× maior** (`128K` vs `64K`).
8. **Qwen3-Reranker (Apache 2.0) `[CONFIRMADO]`**
   - #3 no ranking geral de rerankers de 2026 (atrás apenas de Cohere Rerank 5 e Jina v3.5) e **#1 gratuito/permissivo** para self-host comercial, evitando o bloqueio `CC-BY-NC-4.0` do Jina v3.5.

---

## 9. Recomendações Práticas (Priorizadas)

1. **Prioridade Alta (API / zero risco de runtime):** atualizar `DECISION_ROUTER_MODELS` e `NATIVE_STOCK_DECISION_ROUTES` para incluir **`typesafe/jev-1.16`** (LTSafe até dez/2028) e planejar sunset de `1.13`/`1.14`, recalibrando thresholds de confiança antes da troca.
2. **Prioridade Média (diversificação de provedor no host):** avaliar exposição de **`google/gemini-decision-2`** (melhor qualidade/multimodalidade/256K ctx), **`cloudflare/clef-flash`** (`$0,038/1M`, Apache 2.0) e **GitHub Decisions API** (se o host OpenCode passar a listá-los no catálogo).
3. **Prioridade Média-Baixa (local opt-in, sem poluir instalação padrão):** se houver demanda real por reranking de memória/skills além do FTS5, adicionar `flashrank-js` + `@huggingface/transformers` v4 apenas como `optionalDependency` explícita com cache pré-aquecido — documentando o custo de ~43 MB (`linux/x64`) a ~287 MB (multiplataforma) do `onnxruntime-node`.
4. **Evitar:**
   - Reintroduzir `fastembed`/`sqlite-vec` no MCP Python padrão sem evidência de que o FTS5 atual falha em recall.
   - Embutir `jina-reranker-v3` / `v3.5` com pesos locais em distribuição comercial (`CC-BY-NC-4.0`).
   - Fazer roteamento de LLM *per-step* estilo RouteLLM dentro de loops agênticos (destrói prompt caching).

---

## Referências Principais Consultadas (2026)
- TypeSafe AI: *Jev 1.16: One small step for model number, one giant leap for prod* (16/12/2026) — `typesafe.ai/blog/jev-1-16`
- Artificial Analysis Decision Index v2.1: fichas de `jev-1-16`, `gemini-decision-2`, `gpt-6-luna-decisions` — `artificialanalysis.ai/decision-models/`
- Google Blog / AI Studio: *Gemini Decision 2: A frontier decision model* (15/12/2026) — `blog.google/.../gemini-decision-2/`
- OpenAI API Docs: *Decisions (`POST /v1/decisions`, `gpt-6-luna`)* — `developers.openai.com/api/docs/guides/decisions`
- Cloudflare Workers AI Docs & Blog: *Clef, Clef-flash & Clef 2* (out–dez/2026) — `developers.cloudflare.com/workers-ai/concepts/decision-models/`
- `zeeshan56656/flashrank-js`, `BAAI/bge-reranker-v2-m3`, `jina.ai/models/jina-reranker-v3.5/`, Cohere `docs.cohere.com/changelog/rerank-v5`
- Hugging Face Blog: *Transformers.js v4* (09/02/2026) — `huggingface.co/blog/transformersjs-v4`
- Fastino `GLiNER2.5-Decide` (24/09/2026), Convai Innovations `laya` (set–dez/2026), Perplexity `Decider v1.3` (12/11/2026), NVIDIA `Nemotron 3.5 Decision` (15/12/2026), `aurelio-labs/semantic-router`, `lm-sys/RouteLLM`
- Código analisado em `pantheon-opencode` (`76c355b1`): `package.json`, `src/mcp/requirements-mcp.txt`, `scripts/install/decision-router-config.mjs`, `src/pantheon/local-decision-provider-matrix.ts`, `src/pantheon/native-decisions.ts`, `src/pantheon/local-decision-router.ts`.
