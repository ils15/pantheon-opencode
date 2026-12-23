# 16 — OpenRouter Jev & Decision Models (Adendo Zero-Weight Plugin)

> **SWARM 11** · Data da coleta: **22 de dezembro de 2026**
> **Repositório analisado:** `ils15/pantheon-opencode` · commit `76c355b151978f4d61d96620095a8d633097ca58` (`v2.10.0`)
> **Escopo:** levantamento de fontes primárias no OpenRouter para os modelos Jev e concorrentes da Decisions API, auditoria da integração atual do Pantheon, desenho concreto de adoção **sem adicionar 1 byte de dependência de runtime**, e comparativo operacional **OpenRouter vs. OpenCode Go**.
> **Legenda epistêmica:** `[CONFIRMADO]` (fonte primária ou código inspecionado) · `[MEDIDO]` (métrica publicada pela plataforma ou medida no repo) · `[HIPÓTESE]` (inferência técnica ainda não validada em produção no Pantheon) · `[REFUTADO]` (alegação contrariada por evidência) · `[BLOQUEADO]` (depende de gate externo/host/credencial).

---

## 1. Sumário Executivo

1. `[CONFIRMADO]` **Jev 1.16 (`typesafe/jev-1.16`) foi lançado em 16/12/2026** no OpenRouter com política **LTSafe** (suporte garantido até pelo menos **16/12/2028**, 24 meses) e preço promocional de **50% off até 31/12/2026** (`$0,021/M` input, `$0/M` output; preço cheio listado `$0,042/M` input). O blog oficial da TypeSafe sinaliza avisos de depreciação de `jev-1.13` e `jev-1.14` no mês seguinte.
2. `[CONFIRMADO]` O alias dinâmico **`~typesafe/jev-latest`** já redireciona para **`Jev 1.16`** no OpenRouter (`262.144` tokens de contexto; faturado pelo preço do modelo de destino).
3. `[CONFIRMADO]` O OpenRouter oferece ainda o **`typesafe/jev-router`** (lançado em 25/09/2026, contexto de **1M tokens**) — porém ele **não é um modelo de decisão** (`POST /api/v1/decisions`): é um *meta-roteador de chat/respostas* (`POST /api/v1/responses`) que usa Jev internamente para escolher o modelo generativo e o `reasoning.effort` a cada turno.
4. `[CONFIRMADO]` Além da família TypeSafe, o catálogo de Decisions API do OpenRouter reúne **mais de 22 modelos de 13 fabricantes** (contagem oficial de 16/10/2026, expandida em nov–dez/2026), com destaque para **`google/gemini-decision-2`** (`#1` no *Artificial Analysis Decision Index* com **79,0**, `$0,10/M` input), **`liquid/d1.3`** (`$0,02/M` input), **`liquid/d1.3-ultra`** (`$0,042/M` input, **76,0** no índice AA), **`perplexity/pplx-decider-v1.3:free`** (gratuito, **70,0** no índice AA, 262K contexto), **`nvidia/nemotron-3.5-decision-8b:free`** (gratuito, 131K contexto, **99,4%** no Vals AI ClaimBench) e **`openai/gpt-6-luna-decisions`** (`$0,10/M` input, **1,1M** de contexto).
5. `[CONFIRMADO]` **O Pantheon v2.10.0 já é estruturalmente zero-weight para OpenRouter**: não embarca `@openrouter/sdk`, TypeSafe SDK, ONNX/WASM nem binário nativo. Todo o egresso passa pela API nativa do host `experimental.generate.decisions`, com apenas **5 dependências de runtime** em `package.json`.
6. `[CONFIRMADO]` **Lacunas concretas detectadas no código atual** (ver §3):
   - `scripts/install/decision-router-config.mjs` (linhas 28–36) ainda não lista `typesafe/jev-1.16` (nem modelos concorrentes do OpenRouter).
   - **Bug de rejeição silenciosa na TUI:** `src/plugins/tui/src/decision-router-state.ts` (linhas 72–76 e 270–280) exibe 3 alvos OpenRouter em `DECISION_TARGET_CYCLE`, mas `DECISION_KNOWN_MODELS['openrouter-jev']` aceita apenas `'typesafe/jev-1.14'`. Selecionar `jev-1.13` ou `~typesafe/jev-latest` na TUI retorna `config` inalterado.
   - `scripts/install/decision-router-config.mjs` tem `provisionTypesafeHostProvider` e `provisionCloudflareHostProvider`, mas **não** tem `provisionOpenRouterHostProvider`.

---

## 2. Catálogo OpenRouter: Família TypeSafe / Jev (dez/2026)

Fontes primárias consultadas em 22/12/2026:
- `https://openrouter.ai/typesafe`
- `https://openrouter.ai/typesafe/jev-1.16`
- `https://openrouter.ai/typesafe/jev-1.14`
- `https://openrouter.ai/typesafe/jev-1.13`
- `https://openrouter.ai/~typesafe/jev-latest`
- `https://openrouter.ai/docs/guides/community/jev`
- `https://openrouter.ai/docs/guides/routing/routers/jev-router`
- `https://typesafe.ai/blog/jev-1-16`

| Model ID (OpenRouter) | Tipo / Endpoint | Lançamento | Preço Input / Output (por 1M) | Contexto | Modalidades de Entrada | Latência P50 / Avg (publicada) | Uptime / Avail. (3d) | Notas / Status |
|---|---|---|---|---|---|---|---|---|
| `typesafe/jev-1.16` | Decisions (`POST /api/v1/decisions` e `/api/v1/systemone`) | 16/12/2026 | **`$0,021`** (50% off até 31/12/2026; cheio **`$0,042`**) / **`$0,00`** | 262.144 | Texto + Imagem | **0,09s** (padrão) · **0,11s** (ZDR) `[MEDIDO]` | 100,00% / 99,99% `[MEDIDO]` | **LTSafe** até ≥16/12/2028; 956B tokens processados; preço efetivo médio exibido `$0,04197/M` (transição de histórico). Sem score *AA Decision Index* publicado até 22/12. |
| `~typesafe/jev-latest` | Alias Decisions | 18/09/2026 | Preço do modelo de destino (hoje **`Jev 1.16`**) | Até 262.144 | Texto + Imagem | Segue destino | Segue destino | `[CONFIRMADO]` Resolve atualmente para `Jev 1.16`. **Atenção:** limiares de confiança precisam ser recalibrados em upgrades. |
| `typesafe/jev-1.14` | Decisions | 14/10/2026 | `$0,042` / `$0,00` | 262.144 | Texto + Imagem | **0,06s** P50 (Avg **0,09s**; ZDR **0,08s**) `[MEDIDO]` | 100,00% / 99,99% `[MEDIDO]` | 3,71T tokens; *AA Decision Index*: **66,0** (`#15–17`); EvalSafe-O*NET-AA Brier `#1` (0,070). Depreciação sinalizada pela TypeSafe. |
| `typesafe/jev-1.13` | Decisions | 18/09/2026 | `$0,042` / `$0,00` | 262.144 | Texto + Imagem | **0,09s** P50 (ZDR **0,06s**) `[MEDIDO]` | 100,00% / 99,99% `[MEDIDO]` | 4,51T tokens; **não suporta `box`** (retorna HTTP 400). Depreciação sinalizada pela TypeSafe. |
| `typesafe/jev-router` | **Chat/Responses** (`POST /api/v1/responses`), plugin `jev-router` / alias `decisions-router` | 25/09/2026 | Cobrado pelo modelo generativo selecionado | **1.000.000** | Texto (roteamento multi-modelo) | Depende do destino | Depende do destino | `[REFUTADO]` como substituto direto de `experimental.generate.decisions`: escolhe LLM + `reasoning.effort` (`cost_tier`: `low`/`medium`/`high`). |

### 2.1 Primitivas suportadas na Decisions API do OpenRouter
`[CONFIRMADO]` via `openrouter.ai/docs/guides/community/jev`:
- **`noul`** (sim/não → probabilidade `0..1`; no Pantheon/OpenCode é exposta como `predicate`).
- **`choice`** (escolha entre opções definidas → opção vencedora + distribuição de probabilidades + `confidence`).
- **`score`** (rubrica ordenada → posição ponderada + probabilidades por nível + `confidence`).
- **`box`** (coordenadas `top`/`bottom`/`left`/`right` normalizadas em imagem + `confidence`) — **exclusiva da família Jev (`jev-1.14`, `jev-1.16`, `~typesafe/jev-latest`)**; `jev-1.13` rejeita com HTTP 400 e nenhum outro modelo concorrente suporta `box`.
- **Modo longo:** `[CONFIRMADO]` requisições com mais de ~32.000 bytes de texto ou qualquer imagem entram em *long-context mode* da TypeSafe (mais lento e menos preciso que o modo curto padrão).
- **Superfícies:** `POST https://openrouter.ai/api/v1/decisions` (nativa OpenRouter) e `POST https://openrouter.ai/api/v1/systemone` (compatível com TypeSafe SDK apenas trocando a `baseURL`).
- **Cache:** `[CONFIRMADO]` na comparação OpenRouter de `jev-1.16`, *prompt caching* aparece como **No**.
- **EU in-region routing:** `[CONFIRMADO]` **não disponível** no OpenRouter para `jev-1.16`, `jev-1.13` e `~typesafe/jev-latest` até 22/12/2026 (embora a TypeSafe tenha anunciado expansão EU/APAC própria para meados de janeiro/2027).

---

## 3. Modelos de Decisão Concorrentes no OpenRouter (dez/2026)

Todos usam o mesmo endpoint `POST /api/v1/decisions` (com diferenças em limites de opções, multimodalidade e políticas de retenção). Nota crítica do guia OpenRouter: *probabilidades variam entre modelos na mesma pergunta; recalibre os thresholds ao trocar de modelo*.

| Model ID (OpenRouter) | Fabricante | Preço Input / Output (1M) | Contexto | Entrada | Latência P50 / Avg `[MEDIDO]` | *AA Decision Index* / Benchmark `[MEDIDO]` | Observações relevantes para o Pantheon |
|---|---|---|---|---|---|---|---|
| `google/gemini-decision-2` | Google | `$0,10` / `$0,00` | 262K | Texto, img, áudio, vídeo, PDF/CSV/Office | **0,14s** (AI Studio) · **0,31s** (Vertex) | **79,0 (`#1/28`)** · When2Call Brier `#1` (0,030) · Brier geral **0,140** | **Melhor precisão publicada**; 2 provedores (failover real: availability 99,95% vs. 97,90% sem roteamento); até 255 opções em `choice`. Lançado 15/12/2026. |
| `google/gemini-decision-1` | Google | `$0,10` / `$0,00` | 262K | Texto, img, áudio, vídeo, docs | **0,34s** P50 (Avg 0,23s) | **66,0 (`#16/28`)** | 1 provedor (Google AI Studio); superado por `gemini-decision-2` pelo mesmo preço. Lançado 11/11/2026. |
| `openai/gpt-6-luna-decisions` | OpenAI | `$0,10` / `$0,00` (`$0,12` Azure EU) | **1,1M** | Texto, JSON, img (até 128) | **0,20s** (OpenAI) · **0,17s** (ZDR) · **0,40s** (Azure EU) | **60,0 (`#27/28`)** · Brier geral 0,190 | Maior janela de contexto (1,1M); até 200 perguntas por request; **possui endpoint EU regional** (Azure) e ZDR. Lançado 06/10/2026. |
| `liquid/d1.3` | Liquid AI | **`$0,02`** / `$0,00` | n/d no snippet | Omnimodal | n/d | n/d | **Mais barato que Jev 1.16 pós-promoção** (`$0,02/M` vs. `$0,042/M`). Lançado 15/12/2026. |
| `liquid/d1.3-ultra` | Liquid AI | **`$0,042`** / `$0,00` | 66K | Multimodal | n/d | **76,0 (`#5–6/28`)** | Mesmo preço cheio do Jev 1.16 com 76,0 no índice AA (requer validação empírica de latência/calibração no Pantheon). Lançado 30/11/2026. |
| `perplexity/pplx-decider-v1.3:free` | Perplexity | **`$0,00`** / `$0,00` | 262K | Texto, JSON, img | n/d | **70,0** (Decider v1.3) | Gratuito com rate limits; adiciona `locate` na rota Extractions; até 255 opções. Lançado 12/11/2026. **Checar política de retenção antes de uso com código privado.** |
| `nvidia/nemotron-3.5-decision-8b` | NVIDIA | `$0,042` / `$0,00` | 131K | Texto | n/d | n/d | Open-weights (8B), até 256 opções. Lançado 16/12/2026. |
| `nvidia/nemotron-3.5-decision-8b:free` | NVIDIA | **`$0,00`** / `$0,00` | 131K | Texto | **0,22s** Avg | Vals AI ClaimBench **99,4%** | `[BLOQUEADO]` para código privado: aviso explícito na página exige **não enviar dados confidenciais** (NVIDIA loga para melhoria). Availability 3d apareceu `0,00%` em 22/12/2026 (instável). |
| `cloudflare/clef-2` | Cloudflare | `$0,24` / `$0,00` | 66K | Texto, JSON, até 32 img | **0,17s** P50 (Avg 0,19s) | Vals AI ClaimBench **98,2%** | 1 provedor (Cloudflare Workers AI). Lançado 11/12/2026. |
| `cloudflare/clef` | Cloudflare | `$0,192` / `$0,00` | 65.537 | Texto, img (até 4) | n/d | n/d | Open-source 27B (Qwen3.8-27B); 3 provedores (DeepInfra, Prime Intellect, Cloudflare) com failover. |
| `cloudflare/clef-flash` | Cloudflare | `$0,038` / `$0,00` | ~2K efetivo no Workers AI | Texto, img (até 4) | n/d | n/d | Open-source 9B (Qwen3.5-9B); aviso oficial: Workers AI trunca estado longo para ~2K tokens. |
| `subquadratic/subq-snap-1.3` | Subquadratic | n/d no snippet | Long-context | Texto | n/d | **77,0 (`#3/28`)** | Listado em 21/12/2026; requer verificação de preço e ZDR antes de uso. |

Outros fabricantes documentados no OpenRouter para Decisions API (sem preços coletados neste adendo): `microsoft/microsoft-decision-1.1` / `-1`, `inception/mercury-decide`, `upstage/solar-decide` / `-flash`, `nace-ai` (`Drex Max v2`, `#2` com 77,0), `Respan`, `ScaleDown`, `Together` e `Jared Palmer`.

### 3.1 Recursos de roteamento, failover e privacidade (ZDR) no OpenRouter
`[CONFIRMADO]` via `openrouter.ai/docs/guides/features/zdr`, `provider-selection` e `model-fallbacks`:
- **Provider Routing:** seleção automática por modo (`Balanced`, `Nitro` / `:nitro`, `Floor` / `:floor`), com failover entre provedores saudáveis quando há ≥2 endpoints (ex.: `gemini-decision-2` sobe de **97,90%** para **99,95%** de availability em 3d).
- **ZDR (Zero Data Retention):**
  - Pode ser forçado **globalmente na conta/guardrail** ou por request via `provider: { zdr: true }`.
  - Endpoints listáveis em `GET /api/v1/endpoints/zdr`.
  - `[CONFIRMADO]` Na tabela de ZDR e nas páginas de modelo, **há endpoints TypeSafe (ZDR)** para `jev-1.16`, `jev-1.14` e `jev-1.13`, além de **OpenAI (ZDR)** para `gpt-6-luna-decisions`.
  - **Atenção operacional:** ZDR garante *não retenção após processamento*, **não** garante residência regional (GDPR/EU). Para `typesafe/jev-1.16`, a doc do ZDR lista `typesafe/zdr` com flags `No, No` em determinados campos de retenção/treinamento específicos; validar no painel OpenRouter antes de habilitar `zdr: true` em produção.
  - **Model Fallbacks:** OpenRouter suporta lista de `models` para failover automático no request — mas **exige cautela em Decisions API** porque probabilidades/calibração não são comparáveis entre fabricantes diferentes.

---

## 4. Auditoria da Integração Atual no Pantheon (`v2.10.0`)

### 4.1 Postura de peso e dependências `[MEDIDO]`
- `package.json` raiz: exatamente **5 dependências de runtime** (`@clack/prompts`, `@opencode-ai/plugin`, `@opencode-ai/sdk`, `js-yaml`, `zod`) e **8 devDependencies** (inclui `@opencode/plugin: 2.6.6` apenas para tipos).
- `src/plugins/tui/package.json`: **4 dependências** (`@opencode/plugin`, `@opentui/core`, `@opentui/solid`, `solid-js`).
- Bundles compilados medidos no disco: `src/plugin/index.js` = **1,6M**, `src/plugins/tui/dist/tui.js` = **765K**.
- **Zero SDKs de decisão/gateway** (`@openrouter/sdk` ausente) e **zero binários nativos / modelos embarcados**.

### 4.2 Inspeção arquivo a arquivo `[CONFIRMADO]`

| Arquivo | Comportamento atual | Lacuna / Drift encontrado |
|---|---|---|
| `scripts/install/decision-router-config.mjs` (linhas 28–43) | `DECISION_ROUTER_MODELS` define `'openrouter-jev': ['typesafe/jev-1.14', 'typesafe/jev-1.13', '~typesafe/jev-latest']`, `'opencode-go-jev': ['jev-1.14']`, `'opencode-console-jev': ['jev-1.13-free']`. `DECISION_PROVIDER_BUDGET_MAPPING` mapeia `'openrouter-jev' → 'openrouter'`. | Falta `typesafe/jev-1.16` (LTSafe) e não há helper `provisionOpenRouterHostProvider` (existem apenas `provisionTypesafeHostProvider` e `provisionCloudflareHostProvider`). |
| `src/pantheon/native-decisions.ts` (linhas 22–35, 102–128, 482–484) | `NATIVE_STOCK_DECISION_ROUTES` lista `opencode/jev-1.13` e `openrouter/typesafe/jev-1.13`. `findRouteKind()` **já aceita qualquer `id`** com `providerID === 'openrouter'` (`kind: 'custom-decision'`, `billing: 'OpenRouter'`). | Comentário na linha 482 referencia `@opencode/plugin@2.2.5`, mas `package.json` já usa `2.6.6`. O contrato tipado segue válido via `Pick<Context['experimental']['generate'], 'decisions'>`. |
| `src/pantheon/jev-decisions.ts` (linhas 45–49, 223–239, 244–256, 711–713) | `NATIVE_JEV_HOST_PROVIDERS` mapeia `'openrouter-jev' → 'openrouter'`. **Zero I/O próprio**, sem gate de `ctx.model.list()` (pois o host 2.2.5 retornava 561 modelos chat e 0 `jev` no catálogo). Suporta `choice` (2–32 opções), `score` (2–10 níveis) e `predicate` (`noul`). Prefixo determinístico de catálogo para cacheability. | Comentário desatualizado nas linhas 41–43 afirma que o instalador não possui provedor `openrouter`, contradizendo o próprio código. Primitiva `box` (imagem) não é exposta (intencional: payload textual limitado a `12_000` chars). |
| `src/pantheon/local-decision-provider-matrix.ts` (linhas 15–55) | Consome dinamicamente `DECISION_ROUTER_MODELS` e `DECISION_PROVIDER_BUDGET_MAPPING`. Define `ACCEPTED_PROVIDER_DISCOVERY_FORMATS = ['openai', 'openrouter', 'litellm']`. | Sem hardcode extra: qualquer adição em `DECISION_ROUTER_MODELS` propaga automaticamente para `DECISION_PROVIDER_ADAPTERS` (mas `model` default pega `[0]`, então **`typesafe/jev-1.16` deve entrar no índice 0** se quiser ser o padrão). |
| `src/plugins/tui/src/decision-router-state.ts` (linhas 72–107, 270–280, 299–330) | `DECISION_PROVIDER_CREDENTIALS['openrouter-jev']` usa `{ env: 'OPENROUTER_API_KEY' }` e reconhece 3 formas sem ler o segredo: `env`, `auth store` (`auth.json` → `openrouter`) e `config` (`opencode.json` → `providers.openrouter`). | **BUG CONFIRMADO:** `DECISION_TARGET_CYCLE` tem 3 alvos OpenRouter, mas `DECISION_KNOWN_MODELS` só armazena 1 string (`'typesafe/jev-1.14'`). Na linha 276, `if (DECISION_KNOWN_MODELS[provider] !== model) return config` **descarta silenciosamente** `typesafe/jev-1.13` e `~typesafe/jev-latest`. |
| `tests/tui-decision-router-state.test.mjs` (linhas 236–307) | Pina `openrouter-jev/typesafe/jev-1.14`, a env `OPENROUTER_API_KEY` e a ausência de env em `opencode-go-jev`. | Ao atualizar a matriz e corrigir o bug da TUI, este teste de *drift* deve ser atualizado junto. |

---

## 5. Como Adotar os Novos Modelos com Zero Peso Extra (0 bytes de deps)

Princípio arquitetural: **toda inteligência de transporte, autenticação, ZDR e roteamento fica no host OpenCode e no OpenRouter; o Pantheon envia apenas `{ model: { providerID: 'openrouter', id }, input, questions }` via `experimental.generate.decisions`.**

### Passo 1 — Configuração no host (já funciona hoje, 0 mudanças no plugin)
O usuário expõe apenas a variável de ambiente (ou usa `/connect` no OpenCode para salvar no `auth.json`):
```bash
export OPENROUTER_API_KEY="sk-or-v1-..."
```
Em `~/.config/opencode/opencode.json` (opcional se o host já possui o provider `openrouter` nativo — usa indireção `{env:...}`, nunca a chave literal):
```json
{
  "providers": {
    "openrouter": {
      "options": {
        "apiKey": "{env:OPENROUTER_API_KEY}"
      }
    }
  }
}
```
> `[HIPÓTESE]` Para usar **ZDR** estrito ou **provider routing** sem tocar no plugin, a configuração recomendada é **no painel da conta OpenRouter** (Privacy / ZDR Only / Guardrails por API key), porque o contrato atual de `NativeDecisionRequest` em `@opencode/plugin` não expõe um campo arbitrário `provider: { zdr: true }` diretamente para o plugin.

### Passo 2 — Atualização mínima da matriz (sem nenhuma dependência nova)
Quando houver PR futuro de código (fora do escopo deste adendo de pesquisa):
1. **`scripts/install/decision-router-config.mjs`:** promover `typesafe/jev-1.16` para a primeira posição de `DECISION_ROUTER_MODELS['openrouter-jev']` (mantendo `~typesafe/jev-latest`, `typesafe/jev-1.14` e `typesafe/jev-1.13` durante a transição). Opcionalmente incluir candidatos curados e compatíveis com as 3 primitivas (`google/gemini-decision-2`, `liquid/d1.3-ultra`, `liquid/d1.3`), mantendo modelos `:free` com log de melhoria (`nvidia/nemotron-3.5-decision-8b:free`) **fora do default**.
2. **`src/plugins/tui/src/decision-router-state.ts`:** trocar `DECISION_KNOWN_MODELS: Record<string, string>` por uma lista permitida por provedor (`Record<string, readonly string[]>`), corrigindo a linha 276 (`!allowed.includes(model)`) para que `typesafe/jev-1.16`, `~typesafe/jev-latest` e demais alvos de `DECISION_TARGET_CYCLE` realmente persistam em `~/.config/pantheon/decision-router.json`.
3. **Zero mudança em `package.json`, zero mudança em `src/pantheon/jev-decisions.ts`:** `findRouteKind()` e `NATIVE_JEV_HOST_PROVIDERS` já roteiam qualquer `id` de `openrouter-jev` para o host provider `openrouter`.
4. **Recalibração obrigatória:** antes de migrar thresholds de confiança de `jev-1.14` → `jev-1.16` (ou para `gemini-decision-2`), rodar o suite de calibração/eval do Pantheon, conforme alerta oficial da própria TypeSafe e do OpenRouter.

### Passo 3 — Política de seleção recomendada por perfil (custo × qualidade × privacidade)
- **Default equilibrado (LTS, menor custo até 31/12/2026):** `openrouter-jev` / `typesafe/jev-1.16` (`$0,021/M` promo → `$0,042/M` cheio, 0,09s P50, suporte garantido 24 meses).
- **Máxima precisão (gates críticos / Themis):** `google/gemini-decision-2` (`$0,10/M`, `#1` AA Decision Index **79,0**, Brier When2Call **0,030**, failover em 2 provedores).
- **Orçamento mínimo (alto volume, texto):** `liquid/d1.3` (`$0,02/M`) ou `liquid/d1.3-ultra` (`$0,042/M`, 76,0 AA) — condicionado a benchmark local de latência/ZDR.
- **Compliance EU estrito:** `openai/gpt-6-luna-decisions` via endpoint **Azure (EU)** (`$0,12/M`, 0,40s), pois `typesafe/jev-1.16` ainda não tem EU in-region routing no OpenRouter em dez/2026.

---

## 6. Comparativo: OpenRouter vs. OpenCode Go

Fontes OpenCode Go verificadas em 22/12/2026: `https://opencode.ai/docs/console/go/`, `https://opencode.ai/docs/console/api/inference/`.

| Dimensão | OpenRouter (`openrouter-jev`) | OpenCode Go (`opencode-go-jev`) |
|---|---|---|
| **Modelo de cobrança** | **Pay-as-you-go** puro por token de input (`$0,021–$0,24/M`; output `$0`). Sem mensalidade fixa. | **Assinatura fixa:** Go `$10/mês`, Go Plus `$40/mês`, Go Teams `$20/membro/mês` (3/6/12 meses têm 5%–10% off). |
| **Desconto em modelos de decisão** | Promoção direta do fabricante (ex.: **50% off em `jev-1.16` até 31/12/2026**). | `[CONFIRMADO]` Doc oficial: *“Decision and embedding models come at **list price, with no Go discount**: their monthly limit matches what you pay, $10 on Go and $40 on Go Plus ($15 on Go Teams).”* |
| **Capping / rate limits** | Sem janela fixa de 5h/semanal compartilhada com LLMs de código (exceto modelos `:free`). | Allowance compartilhado entre ~31 modelos: **20% em 5h**, **50% semanal**, **100% mensal**. Uma rajada de coding pode esgotar o saldo de decisão. |
| **Centralização de billing** | 1 chave (`OPENROUTER_API_KEY`) cobre 700+ LLMs + 22+ modelos de decisão + extração + embeddings. | 1 login OpenCode cobre Go (assinatura) + Console (`opencode`, pay-as-you-go, incl. `jev-1.13-free`). |
| **Modelos disponíveis (dez/2026)** | **5 TypeSafe** (`jev-1.16`, `1.14`, `1.13`, `~jev-latest`, `jev-router`) + **22+ concorrentes** (`gemini-decision-2`, `liquid/d1.3*`, `clef-2`, `nemotron-3.5`, `pplx-decider-v1.3:free`, etc.). | Doc de inferência lista `jev-1.14`, `gemini-decision-1`, `gpt-6-luna-decision` (catálogo curado menor; **sem confirmação pública de `jev-1.16` ou `~jev-latest` até 22/12/2026**). |
| **Aliases dinâmicos / Routers** | `[CONFIRMADO]` `~typesafe/jev-latest` (aponta para 1.16) e `typesafe/jev-router` (para chat/responses). | `[REFUTADO]` / não documentado para decisões no Go; matriz do Pantheon lista apenas `jev-1.14`. |
| **Privacidade / ZDR / Região** | Controles granulares: `zdr: true`, `/api/v1/endpoints/zdr`, política de não-treinamento e *in-region* (ex.: Azure EU para `gpt-6-luna-decisions`). Sem EU para `jev-1.16`. | Por padrão, workspaces Go permitem **EU e US** e bloqueiam endpoints pagos que treinam nos requests (exceções: DeepSeek/Global e alguns modelos free/contributor). |
| **Failover / Alta disponibilidade** | Roteamento multi-provedor automático (`Balanced`/`Nitro`/`Floor`) + `models` fallback no request. Ex.: `gemini-decision-2` = 99,95% vs. 97,90% single-provider. | Gerenciado internamente pelo Console/Go; sem seletor de provedor upstream exposto ao cliente. |
| **Atrito de credencial no Pantheon** | Requer `OPENROUTER_API_KEY` (ou `auth.json`). | Zero chave separada — reutiliza login do OpenCode Go. |

### Conclusão prática OpenRouter vs. OpenCode Go
- `[CONFIRMADO]` **OpenRouter vence em custo efetivo, amplitude de catálogo, LTSafe (`jev-1.16`), failover e granularidade de ZDR.** Como o OpenCode Go **não aplica desconto** em modelos de decisão e ainda compartilha o teto de 5h/semanal com os modelos de coding, quem usa decisão intensivamente no Pantheon tem melhor relação custo-controle via OpenRouter pay-as-you-go (e ainda aproveita o promo de 50% off do `jev-1.16` até 31/12/2026).
- **OpenCode Go continua útil** apenas como rota de *conveniência zero-key* para quem já assina o plano e faz volume baixo de chamadas de decisão, enquanto `opencode-console-jev` (`jev-1.13-free`) serve como fallback gratuito quando o usuário aceita as limitações de cota e privacidade do tier free.

---

## 7. Registro Consolidado de Evidências e Itens em Aberto

- `[CONFIRMADO]` `typesafe/jev-1.16` lançado em 16/12/2026, LTSafe até ≥16/12/2028, promo `$0,021/M` até 31/12/2026 (cheio `$0,042/M`), `262.144` contexto, latência P50 0,09s (0,11s ZDR).
- `[CONFIRMADO]` `~typesafe/jev-latest` redireciona para `Jev 1.16`.
- `[CONFIRMADO]` `google/gemini-decision-2` lidera *AA Decision Index* com `79,0` (`#1/28`) a `$0,10/M` input.
- `[CONFIRMADO]` `typesafe/jev-router` é roteador de chat/responses (1M contexto), não endpoint de decisões tipadas.
- `[CONFIRMADO]` Bug de persistência na TUI: `DECISION_KNOWN_MODELS` bloqueia silenciosamente `jev-1.13` e `~typesafe/jev-latest` em `src/plugins/tui/src/decision-router-state.ts:276`.
- `[MEDIDO]` Pantheon v2.10.0 mantém **5 runtime deps** (`package.json`), **4 deps TUI**, `src/plugin/index.js` = `1,6M`, `src/plugins/tui/dist/tui.js` = `765K`.
- `[BLOQUEADO]` Passar `provider: { zdr: true }` diretamente pelo plugin depende de suporte futuro na assinatura `experimental.generate.decisions` do host `@opencode/plugin`; hoje deve ser configurado na conta/guardrail do OpenRouter.
- `[HIPÓTESE]` `jev-1.16` e `liquid/d1.3-ultra` podem superar `jev-1.14` em custo/precisão nos presets `delegation` e `skills` do Pantheon — **não validado ainda** com o harness de eval local.
- **Não avaliado (fora do escopo / sem fonte pública em 22/12/2026):** *AA Decision Index* oficial de `jev-1.16` (ainda indisponível na comparação do OpenRouter em 22/12/2026) e preço exato de `subquadratic/subq-snap-1.3`.
