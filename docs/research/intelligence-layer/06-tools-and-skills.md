# 06 — Inteligência de Skills e Tools (Progressive Disclosure, Custo Real e Hipóteses H03/H04)

> **Escopo:** SWARM 05 — SKILL & TOOL INTELLIGENCE
> **Repositório:** `ils15/pantheon-opencode`
> **Commit analisado:** `76c355b151978f4d61d96620095a8d633097ca58` (v2.10.0)
> **Data da medição:** 2026-12-22
> **Método:** Leitura estática do código-fonte, análise de benchmarks registrados em `bench/results/` e medição programática (`python3`) de caracteres/tokens aproximados (`ceil(chars / 4)`). Nenhuma alteração em código de produção. `node_modules` não está instalado neste ambiente, portanto a execução direta de `createV2ToolDefinitions()` e dos servidores MCP via stdio está `[BLOQUEADO]`; as medições de schemas V2 e MCP abaixo provêm de extração estática determinística do código-fonte.

---

## 1. Resumo Executivo

- `[CONFIRMADO]` A camada de seleção de skills e tools no commit `76c355b1` é **observacional / no-op para filtragem no caminho padrão**:
  - **P2 (skills):** `selectPantheonSkills()` em `src/pantheon/local-decision-skills.ts` apenas ranqueia IDs; `narrowSkills()` em `src/pantheon/local-decision-prompt.ts` só filtra `prompt.skills` quando recebe um array real, mas o host envia o sentinela `"undefined"` (F-08), tornando P2 um **no-op empírico** (F-09). Além disso, `transformSkills` em `src/plugin.ts` registra **todas** as 26 skills instaladas para todos os agentes sem filtro.
  - **P11 (catalog/tools):** `evaluateCatalogPoint()` em `src/pantheon/decision-points/p11-catalog.ts` roda em modo `shadow` dentro de `ctx.tool.transform` (`src/plugin.ts:1769`), apenas lê `draft.list()` (sem `add`/`update`/`remove`) e registra `catalog.no.answer`. A superfície `ctx.catalog` está ausente em todos os pontos medidos (F-05).
- `[MEDIDO]` **Desatualização do inventário de 2026-11-07:** entre `cost-inventory-pre-stable-2026-11-07.md` e `76c355b1`, o repositório consolidou agentes (**14 → 8**), expandiu skills (**22 → 26**) e implementou `references/` (**0 → 10 skills / 19 arquivos / ~13.159 tok**). O custo fixo Tier 1 (descrições) caiu ligeiramente de **~1.282 tok** para **~1.205 tok** (421 agentes + 784 skills).
- `[MEDIDO]` **Custo das definições de tools V2 (estimativa estática, limite inferior):** 34+ tools nativas detectadas somam pelo menos **27.595 chars (~6.899 tok)** em schemas (`input`) + **8.496 chars (~2.124 tok)** em descrições de topo = **~9.023 tok** por request (antes das tools nativas do host e dos servidores MCP). No servidor `pantheon-mcp-server.mjs`, 20 tools compactas somam **4.443 chars (~1.111 tok)** minificados.
- `[HIPÓTESE]` **H04 (seleção dinâmica economiza mais tokens do que a camada de decisão custa):** **Condicionalmente plausível em *input bruto*, mas `[REFUTADO]` como ganho líquido garantido em *custo monetário/cache* se feita por turno.** A camada Jev custa ~**\$0.000025/decisão** (40 decisões/centavo, `[MEDIDO]` em `cost-inventory-pre-stable-2026-11-07.md`), então em termos puramente de tokens brutos, remover ~3.000–6.000 tok de schemas V2 paga facilmente uma decisão Jev única. Porém, **mutar a lista de tools por turno invalida o prefixo KV-cache** (ver `src/pantheon/prompt-cache-order.ts`, Tier 2). Sem medição *live* no provider com `cache_read` contabilizado, H04 não pode ser aceita.
- `[BLOQUEADO]` **H03 (embeddings pré-computados):** Não há modelo de embedding, índice vetorial ou `sqlite-vec` no ambiente/repo. `src/pantheon/decision-premises.ts:136` registra explicitamente que a comparação BM25 vs. embeddings não foi executada; `strategy-store.ts:8` e `local-decision-skills.ts:22` operam estritamente sem embeddings (FTS5 BM25 / palavras-chave determinísticas).

---

## 2. Estado Atual no Código (`76c355b1`)

### 2.1 Superfícies de Skills
| Componente | Arquivo | Comportamento medido | Status |
|---|---|---|---|
| Registro de skills | `src/plugin.ts:1468-1531` (`transformSkills`) | Itera `src/skills/` em ordem alfabética e chama `editor.add({ id, name, description, path, content })` para **todas** as skills (ou `editor.source` como fallback). Sem filtro por agente ou intenção. | `[CONFIRMADO]` |
| Pré-filtro local | `src/pantheon/local-decision-skills.ts` | Tabela estática `KEYWORDS` (26 skills), normalização NFD + tokenização, `MAX_SELECTED_SKILLS = 4`, `MAX_REQUEST_LENGTH = 20_000`. Regra **D2**: sinais materiais (`gate`/`planning`) garantem assento prioritário a `artifact-management`. Sem modelo, sem embeddings, sem rede. | `[CONFIRMADO]` |
| Catálogo allowlisted | `src/pantheon/pantheon-decision-catalog.ts` | Apenas `{ id, description }` de 1 linha (26 skills, 8 agentes). Nunca expõe corpo completo, caminhos ou memória. | `[CONFIRMADO]` |
| Adapter shadow P2 | `src/pantheon/decision-points/p2-skill.ts` | Observa fonte (`prompt` / `draft` / `none`) e ranqueia IDs. `effect: 'none'`. P2b cancelado porque nenhuma superfície de mutação medida atinge skills de projeto (`PROBE-E`). | `[CONFIRMADO]` |
| Narrowing em prompt | `src/pantheon/local-decision-prompt.ts:120-194` | `narrowSkills()` só atua quando `skillsSource === 'prompt'` e `prompt.skills` é array real. O ramo `draft` (`ctx.skill.list()`) **não tem caller em produção**. No host medido, `prompt.skills` chega como string `"undefined"` (F-08) → P2 é no-op empírico (F-09). | `[CONFIRMADO]` |
| Busca ativa de skills | `src/pantheon/skill-search-tool.ts` (`pantheon_skill_search`) | Busca lexical em 3 tiers (instaladas → Anthropic → skills.sh/GitHub) com pontuação por fronteira de palavra (`id` exato 20, segmento 12, prefixo 6, palavra na descrição 5, sinergia multi-token +5/token). Advisory apenas. | `[CONFIRMADO]` |

### 2.2 Superfícies de Tools e MCP
| Componente | Arquivo | Comportamento medido | Status |
|---|---|---|---|
| Registro V2 | `src/plugin.ts:1659-1781` (`registerV2Tools`) | Via `ctx.tool.transform(draft)`. Registra namespace cosmético `pantheon` (não prefixa nomes; ferramentas mantêm nomes bare para casar com guardas). Pula `todowrite`/`todoread` se o host já fornecer via `draft.get`. Exige `output` em toda `V2ToolDef`. | `[CONFIRMADO]` |
| Lista de tools V2 | `src/pantheon/tools.ts:722-779` (`createV2ToolDefinitions`) | Monta tools incondicionais + `vision_describe` (se `visionRuntime`) + `pantheon_jev_decide` (se `jevRuntime`). `src/plugin.ts:1717-1720` ainda adiciona `pantheon_bounded_read` e `pantheon_automations` quando ativos. | `[CONFIRMADO]` |
| Adapter shadow P11 | `src/pantheon/decision-points/p11-catalog.ts` | Única superfície medida: `draft` de `ctx.tool.transform` com 6 membros (`list`, `get`, `namespace`, `add`, `update`, `remove`). Draft varia dinamicamente (20 host → 26 c/ plugin → 46 após MCP, `PROBE-E §6`). Adapter é **read-only**, valida contrato `ask.choice` (`p11.catalog`) e emite `catalog.no.answer` em shadow. | `[CONFIRMADO]` |
| Contexto de tool | `src/pantheon/tool-context.ts` | `ToolContextLike` (`sessionID`, `directory`, `worktree`, `agent`, `tool?: HostToolCalls`), `resolveToolCwd`, `resolveSharedPantheonRoot` (resolve worktrees git), `resolveSafeToolPath` (contenção com `realpathSync`). Zero código de seleção dinâmica. | `[CONFIRMADO]` |
| Seletor local | `src/pantheon/local-decision-tool.ts` (`pantheon_local_decision`) | Restrito a `zeus`, estritamente local, aceita apenas objeto estruturado (`schemaVersion: 1`, sem prompt bruto). Dispara P3 shadow (`evaluateComplexityPoint`). | `[CONFIRMADO]` |
| MCP Node nativo | `src/mcp/pantheon-mcp-server.mjs` | 20 definições de tools (`memory_*`, `context_*`, `goal_*`, `persistence_*`, `execute_code_script`, `approve_code_script`, `vision_describe`) em schemas compactos. | `[CONFIRMADO]` |
| MCP Python (FastMCP) | `src/mcp/*.py` | `code_mode.py` (2 tools, 2 resources), `mcp_persistence.py` (6 tools), `mcp_resources.py` (0 tools, 10 resources), `memory_mcp.py` (10 tools; 9 casadas por regex com docstring completo), `pantheon_vision.py` (3 tools). | `[CONFIRMADO]` |

### 2.3 Evidência de Benchmarks Registrados
- **`bench/results/f5-prompt-diet-2026-10-15-route-v2.md`** (`opencode v2.0.29`, `glm-5.3-flash`, N=5 pares C/K):
  - `[MEDIDO]` Redução no *first request* dos 2 pares elegíveis (C2/K2, C3/K3): **16.347 → 14.699 tok (−1.648 tok, −10,08%)**, com `cache-read = 0`.
  - `[CONFIRMADO]` **Veredito Themis: BLOCK.** Apenas 3/5 controles completaram (C1 e C5 deram timeout de 1.200s), paridade de rota caiu para 2/5, e N=2 é exploratório — **não autoriza claim global de prompt diet, tokens ou latência.**
- **`bench/results/j2-skill-selection-scorecard-2026-11-03.md`** (harness offline, 29 cenários, respostas Jev simuladas):
  - `[MEDIDO]` Acurácia pré-filtro determinístico (`selectPantheonSkills`): **26/29 (89,7%)**.
  - `[MEDIDO]` Acurácia Jev-fake (somente linhas com resposta): **18/18 (100,0%)** — *mede plumbing, não qualidade do modelo live*.
  - `[MEDIDO]` Concordância top-pick (Jev-fake vs. pré-filtro): **12/15 (80,0%)**.
  - `[MEDIDO]` Vazamento adversarial: **0**; chamadas `fetch`: **0**; recusas no consumer: **8**; recusa fail-closed no gate (`r3`): **1** (`USAGE_UNRECONCILED`); timeouts: **2**.
  - `[CONFIRMADO]` **Falhas honestas do pré-filtro lexical:** 1 falso positivo (`a2-prefilter-false-positive`: mencionou `tdd-with-agents` sem precisar), 1 miss por ausência de keyword (`a3-prefilter-keyword-gap`: `security-hardening`), 1 miss de skill de host (`a4-prefilter-host-skill-gap`: `postgres-query-tuning`, invisível ao catálogo estático).
- **`bench/results/cost-inventory-pre-stable-2026-11-07.md`** (snapshot anterior, 22 skills / 14 agentes / 0 `references/`):
  - `[MEDIDO]` Custo real do ledger Jev: **275 decisões reconciliadas = \$0.0068 acumulado** (**\$0.000025/decisão**, ~40 decisões por centavo).

---

## 3. Medições Reais no Commit `76c355b1` (`[MEDIDO]`)

Fórmula de aproximação de tokens: `ceil(chars / 4)` (mesma heurística de `src/pantheon/prompt-cache-order.ts:31,80`).

### 3.1 Agentes (`src/agents/*.md`, 8 arquivos)
| Agente | `description` (chars / ~tok) | Frontmatter (chars) | Corpo (chars / ~tok) | Total `*.md` (chars / ~tok) |
|---|---:|---:|---:|---:|
| `zeus` | 91 / ~23 | 1.289 | 21.030 / ~5.258 | 22.328 / ~5.582 |
| `themis` | 220 / ~55 | 942 | 13.278 / ~3.320 | 14.229 / ~3.558 |
| `athena` | 220 / ~55 | 1.004 | 11.915 / ~2.979 | 12.928 / ~3.232 |
| `brontes` | 258 / ~65 | 1.053 | 11.391 / ~2.848 | 12.453 / ~3.114 |
| `aphrodite` | 235 / ~59 | 1.069 | 8.775 / ~2.194 | 9.853 / ~2.464 |
| `demeter` | 249 / ~63 | 988 | 7.140 / ~1.785 | 8.137 / ~2.035 |
| `iris` | 237 / ~60 | 1.095 | 3.791 / ~948 | 4.895 / ~1.224 |
| `apollo` | 173 / ~44 | 824 | 2.712 / ~678 | 3.545 / ~887 |
| **TOTAL (8)** | **1.683 / ~421** | **8.264** | **80.032 / ~20.008** | **88.368 / ~22.092** |

### 3.2 Skills (`src/skills/*/SKILL.md` + `references/`, 26 skills)
| Métrica | 2026-11-07 (22 skills) | `76c355b1` (26 skills) | Delta |
|---|---:|---:|---|
| Tier 1 — `description` total | ~666 tok | **3.136 chars (~784 tok)** | +118 tok (+17,7%) |
| Tier 2 — corpos `SKILL.md` (se todas ativas) | ~17.171 tok | **81.986 chars (~20.497 tok)** | +3.326 tok (+19,4%) |
| `SKILL.md` completo (com frontmatter) | — | **86.322 chars (~21.581 tok)** | — |
| Tier 3 — `references/` (lazy-loadable) | 0 skills / 0 tok | **10 skills / 19 arq / 52.633 chars (~13.159 tok)** | **+13.159 tok estruturados** |

**Top 6 `SKILL.md` mais pesadas em `76c355b1` (chars / ~tok):**
1. `fast-path-execution`: 9.292 / ~2.323 (`refs`: 1.850 chars, 1f)
2. `prompt-refinery`: 5.577 / ~1.395 (`refs`: 0)
3. `test-slicing`: 5.419 / ~1.355 (`refs`: 0)
4. `visual-review-pipeline`: 5.320 / ~1.330 (`refs`: 8.043 chars, 2f)
5. `artifact-management`: 5.086 / ~1.272 (`refs`: 3.915 chars, 1f)
6. `tdd-with-agents`: 4.940 / ~1.235 (`refs`: 3.275 chars, 2f)

Demais destaques com `references/` densas: `council-agora` (10.222 chars, 1f), `instruction-forge` (7.872 chars, 3f), `memory-bank` (7.026 chars, 5f), `auto-continue` (6.088 chars, 1f), `session-goal` (2.519 chars, 2f), `code-review-checklist` (1.823 chars, 1f).
*(Comparando com 2026-11-07: `auto-continue` caiu de 2.656 → 1.220 tok no `SKILL.md`, e `visual-review-pipeline` caiu de 1.858 → 1.330 tok por extração para `references/`.)*

### 3.3 Catálogos de Decisão (`src/pantheon/pantheon-decision-catalog.ts`)
| Catálogo | Entradas | JSON serializado (chars / ~tok) |
|---|---:|---:|
| `PANTHEON_SKILL_CATALOG` | 26 | **2.601 chars (~651 tok)** |
| `PANTHEON_AGENT_CATALOG` | 8 | **727 chars (~182 tok)** |
| **Total combinado** | **34** | **3.328 chars (~832 tok)** |

### 3.4 Definições de Tools V2 (`src/pantheon/*.ts`, estático, minificado sem comentários/whitespace)
*Nota metodológica:* `node_modules` não existe neste ambiente; os números abaixo são **limite inferior** extraído dos literais `input` schema (`{ type: 'object', ... }`) e constantes/literais `description` de topo.

| Arquivo | Tools detectadas | Schema `input` (chars / ~tok) | Desc. de topo (chars / ~tok) | Subtotal (~tok) |
|---|---:|---:|---:|---:|
| `step-ledger.ts` | 1 (`pantheon_step_ledger`) | 5.139 / ~1.285 | 497 / ~125 | ~1.410 |
| `native-memory-tools.ts` | 14 (`memory_*`, `context_*`, `goal_*`) | 3.907 / ~977 | 1.178 / ~295 | ~1.272 |
| `tools.ts` | 6 (`hashline_edit`, `pantheon_cost`, `pantheon_model`, `todowrite`, `todoread`, `shell`) | 2.709 / ~678 | 1.851 / ~463 | ~1.141 |
| `jev-decision-tool.ts` | 1 (`pantheon_jev_decide`) | 2.342 / ~586 | 1.544 / ~386 | ~972 |
| `board-messages.ts` | 1 (`pantheon_board`) | 1.946 / ~487 | 294 / ~74 | ~561 |
| `agent-forge-tool.ts` | 1 (`pantheon_agent_forge`) | 1.908 / ~477 | 278 / ~70 | ~547 |
| `strategy-tool.ts` | 1 (`pantheon_strategy`) | 1.852 / ~463 | 318 / ~80 | ~543 |
| `review-verdict.ts` | 1 (`pantheon_review_verdict`) | 1.689 / ~423 | 331 / ~83 | ~506 |
| `deepwork/deepwork-tool.ts` | 1 (`pantheon_deepwork`) | 1.664 / ~416 | 218 / ~55 | ~471 |
| `local-decision-tool.ts` | 1 (`pantheon_local_decision`) | 840 / ~210 | 510 / ~128 | ~338 |
| `ast-tools.ts` | 2 (`ast_search`, `ast_rewrite`) | 827 / ~207 | 363 / ~91 | ~298 |
| `codemap-tools.ts` | 3 (`code_index`, `code_query`, `code_neighbors`) | 831 / ~208 | 277 / ~70 | ~278 |
| `skill-search-tool.ts` | 1 (`pantheon_skill_search`) | 598 / ~150 | 341 / ~86 | ~236 |
| `worktree-orchestrator.ts` | 1 (`pantheon_worktree`) | 455 / ~114 | 158 / ~40 | ~154 |
| `native-vision.ts` | 1 (`vision_describe`) | 277 / ~70 | 338 / ~85 | ~155 |
| `bounded-read.ts` | 1 (`pantheon_bounded_read`) | 450 / ~113 | — | ~113+ |
| `host-automations-bridge.ts` | 1 (`pantheon_automations`) | 161 / ~41 | — | ~41+ |
| **TOTAL (limite inferior)** | **38** | **27.595 / ~6.899** | **8.496 / ~2.124** | **~9.023 tok** |

*(Observação sobre `tools.ts`: `HASHLINE_EDIT_INPUT` = 861 chars / ~216 tok; `MODEL_INPUT` = 602 chars / ~151 tok; `COST_INPUT` = 500 chars / ~125 tok; `TODOWRITE_INPUT` = 429 chars / ~108 tok; `SHELL_INPUT` = 146 chars / ~37 tok.)*

### 3.5 Servidores MCP (`src/mcp/`)
- **`pantheon-mcp-server.mjs`** (`[MEDIDO]`, extração estática minificada): **20 tools** = **4.443 chars (~1.111 tok)** no total (~56 tok/tool em média; maior: `memory_link` com 348 chars / ~87 tok).
- **Servidores Python FastMCP** (`[MEDIDO]`, soma de decorator + assinatura + docstring): `memory_mcp.py` (9/10 tools com docstring = ~1.924 tok), `mcp_persistence.py` (6 tools = ~1.550 tok), `code_mode.py` (2 tools = ~471 tok), `pantheon_vision.py` (3 tools = ~370 tok), `mcp_resources.py` (0 tools, 10 resources). Note que no OpenCode V2 há sobreposição funcional entre as 14 tools nativas de `native-memory-tools.ts` e as tools homônimas de `pantheon-mcp-server.mjs` (`memory_*`, `context_*`, `goal_*`).

---

## 4. Redução Aparente vs. Redução Real no Request do Provedor

É obrigatório separar duas métricas que frequentemente são confundidas:

| Tipo de economia | O que muda | Impacto real no `usage.input_tokens` do provider |
|---|---|---|
| **Redução aparente** | `selectPantheonSkills()` devolve ≤4 IDs em vez de 26; `P11` registra um `choice` em shadow; `prompt.skills` é estreitado em testes sintéticos; extração para `references/` reduz `SKILL.md` quando a skill não lê a referência. | **ZERO** se `transformSkills` ainda registra todas as 26 skills, se `ctx.tool.transform` ainda envia todos os 38+ schemas, ou se o host não aplica o filtro (`F-08`/`F-09`). |
| **Redução real (uncached)** | Remoção efetiva de `ToolDef` do array enviado em `tools[]` pelo host na chamada HTTP ao provider, ou não-injeção do corpo de `SKILL.md` / `references/`. | Reduz `input_tokens` **na primeira chamada** (e quando não há cache). Ex.: remover 14 tools de memória/estratégia/forge/ledger/board/deepwork quando não usadas corta **~4.500–5.500 tok** de schema bruto. |
| **Redução real (cached / custo \$)** | Mesma remoção acima **sem** invalidar o prefixo KV-cache entre turnos consecutivos. | **Trade-off crítico:** em provedores com prompt caching (`cache_read` ~10% do preço de `input`), **mudar o conjunto ou a ordem de `tools[]` a cada turno quebra o prefixo em Tier 2 (`prompt-cache-order.ts`)** e força re-prefill completo do sistema + tools + histórico! O custo real pode *subir* em sessões multi-turno. |

---

## 5. Arquitetura Proposta: Progressive Disclosure & Seleção Dinâmica

```text
Intent (user turn / agent role)
        │
        ▼
[1] Mandatory Core Floor (SEMPRE presente, ordem fixa → KV-cache Tier 2)
    - Segurança / aprovação / controle / recuperação / descoberta
        │
        ▼
[2] Deterministic Candidate Retrieval (local, 0ms, 0 fetch, fail-closed)
    - Skills: selectPantheonSkills() + regra D2 + FTS5 BM25 (quando houver índice)
    - Tools: perfil por role (zeus / athena / apollo / brontes / aphrodite / demeter / themis / iris)
             + sinais de intenção (ex.: "memory", "worktree", "ast", "screenshot")
        │
        ▼
[3] JEV Tiebreak (opcional, apenas em ambiguidade ou miss do pré-filtro)
    - budget-gated, consent-gated, fail-closed → em erro/timeout, cai no fallback seguro
    - Usado principalmente no INÍCIO da sessão ou em transição de fase (não por micro-turno)
        │
        ▼
[4] Minimal Active Context (prefixo estável por sessão/fase)
    - Tools: Core Floor + pacote da fase/role (ex.: ~10–15 tools em vez de 38+)
    - Skills: Tier 1 descriptions (~784 tok) + corpo SKILL.md apenas das ativadas;
              detalhes pesados em references/ sob demanda
        │
        ▼
[5] Discoverable Additional Tools (meta-descoberta sem inflar o schema inicial)
    - 1 meta-tool leve (~150 tok): discover_tools(query) → retorna nomes + descrições curtas
      e libera o schema sob demanda via draft/sub-sessão na próxima fronteira de fase
    - Evita mutação silenciosa do array tools[] no meio de um loop quente de cache
```

### 5.1 Núcleo Obrigatório (Nunca Filtrável)
Para preservar segurança, aprovação humana, recuperação e controle, estas ferramentas **nunca** entram em poda dinâmica:
- **Execução básica e edição segura:** `shell` (sujeita a guardrails), `hashline_edit`, `pantheon_bounded_read` (quando ativa).
- **Aprovação / gates / veredito / controle:** `pantheon_review_verdict`, `pantheon_local_decision` (Zeus-only), `pantheon_step_ledger` (ou versão compacta/subconjunto de schema — ver nota abaixo).
- **Estado mínimo / recuperação / descoberta:** `todowrite`, `todoread`, `pantheon_skill_search` (e futura meta-tool `discover_tools`), além de `context_get` / `goal_get` em tarefas com checkpoint ativo.

> **Quick-win de maior ROI sem risco de cache:** **compactação estática de schemas**, começando por `pantheon_step_ledger` (~1.285 tok só de schema!) e deduplicação entre tools nativas de memória/contexto/goal (`native-memory-tools.ts`, ~1.272 tok) e o servidor MCP `pantheon-mcp-server.mjs` (~1.111 tok). Redução **100% real, permanente e compatível com KV-cache**.

---

## 6. Avaliação das Hipóteses

### H04 — "Seleção dinâmica de tools economiza mais tokens do que a camada de decisão inteira custa"
- **Status:** `[HIPÓTESE]` em *tokens brutos*; `[REFUTADO]` como ganho líquido *incondicional* por turno sem preservação de KV-cache.
- **Evidência a favor (`[MEDIDO]`):**
  - Custo real de 1 decisão Jev = **\$0.000025** (`cost-inventory-pre-stable-2026-11-07.md`).
  - Volume total de tools V2 (limite inferior) = **~9.023 tok**. Um subconjunto de ~12–15 tools essenciais + núcleo obrigatório fica em torno de **~3.500–4.500 tok**, uma economia bruta potencial de **~4.500–5.500 tok** no *first request* (e em chamadas sem cache).
  - Em preço típico de input de LLM (\$1–\$3/MTok), 5.000 tok custam **\$0.005–\$0.015** — **200× a 600× mais** que uma decisão Jev única!
- **Evidência contra / bloqueios:**
  - `[CONFIRMADO]` Hoje o plugin **não pode** mutar `tools[]` por turno via `P11` em produção de forma comprovadamente segura para KV-cache (e `F5` falhou com `BLOCK`, `N=2`).
  - `[CONFIRMADO]` Conforme `prompt-cache-order.ts`, alterar `tools[]` no Tier 2 invalida o prefixo inteiro para o resto do request. Em sessões longas (10–30 turnos) com `cache_read` ativo, re-aquecer um prefixo de 15k–30k tokens custa mais do que manter +5k tok estáveis em cache.
- **Veredito operacional:** Aplicar seleção dinâmica **por sessão / por role de subagente / por transição de fase** (e não a cada micro-turno), combinada com compactação estática de schemas gordos (`step-ledger.ts`, deduplicação MCP vs. nativo).

### H03 — "Embeddings pré-computados melhoram recuperação de skills/tools com custo baixo"
- **Status:** `[BLOQUEADO]` (sem evidência empírica no repositório).
- **Fatos verificados:**
  - `[CONFIRMADO]` Não existe índice vetorial, `sqlite-vec`, modelo de embedding local ou chamada de embedding em `src/pantheon/` (`strategy-store.ts:8`, `local-decision-skills.ts:22`). `memory_embeddings` aparece apenas como referência legada em `legacy-store-migration.mjs:1295`.
  - `[CONFIRMADO]` `decision-premises.ts:136` determina explicitamente: *"BM25 versus embeddings was not run (offline environment, no embedding model); BM25 stays the baseline and no gain or loss may be quoted"*.
  - `[MEDIDO]` Com apenas **26 skills** (~651 tok no catálogo allowlisted) e **8 agentes** (~182 tok), o problema atual de precisão **não justifica** o peso operacional de embeddings: no scorecard J2, o pré-filtro determinístico já acertou **26/29 (89,7%)**, e os 3 erros restantes foram (a) 1 falso positivo semântico (`a2`), (b) 1 lacuna de keyword (`a3`), e (c) 1 skill de host invisível ao catálogo estático (`a4`). Todos os 3 são resolvidos de forma mais barata e auditável por **enriquecimento de keywords/sinônimos + FTS5 BM25 sobre `ctx.skill.list()` + tiebreak Jev** quando houver ambiguidade ou miss.
- **Quando revisitar H03:** Apenas se o catálogo escalar para centenas de skills/tools de host/MCP (ex.: >150–200 itens), onde BM25 + catálogo allowlisted excederem ~3.000–4.000 tok.

---

## 7. Próximos Passos Recomendados (em ordem de ROI)

1. **Medir baseline *live* com `tools[]` real e `cache_read`:** rodar harness comparando (A) baseline atual, (B) schemas compactados (`step-ledger` + deduplicação MCP), (C) seleção estática por role de agente. Exigir `usage.input_tokens` e `cache_read` do provider (não proxies locais).
2. **Compactar `pantheon_step_ledger` (~1.285 tok → <450 tok) e remover duplicação nativa vs. MCP** em `memory_*`/`context_*`/`goal_*`.
3. **Conectar `ctx.skill.list()` ao pré-filtro local** (hoje o ramo `draft` em `local-decision-prompt.ts` não tem caller em produção) para eliminar a cegueira a skills de projeto/host (`a4`).
4. **Atualizar `cost-inventory-pre-stable-2026-11-07.md`**, que ficou defasado (14→8 agentes, 22→26 skills, 0→10 skills com `references/`).
5. **Manter H03 congelada** até que o catálogo ultrapasse escala onde BM25 + Jev degrade.
