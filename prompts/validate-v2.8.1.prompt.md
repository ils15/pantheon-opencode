---
name: validate-v2.8.1
description: "Independent validation of release v2.8.1 — autorouting advisory-only, kill-switch, short aliases, PT-BR signals, in-memory usage counter, TUI/Desktop catch-up and registry drift; Zeus delegates narrow slices to specialists"
agent: zeus
tools: ['agent', 'search', 'runCommands']
---

# Validar release v2.8.1 (Zeus + especialistas)

## Objetivo

Validar, de forma **independente e autocontida**, cada item mudado na release
`v2.8.1` (`CHANGELOG.md`, seção `## [v2.8.1] - 2026-12-15`). Este prompt deve
funcionar numa sessão fresca, sem depender de conversa anterior: execute os
passos abaixo, colete receipts e produza um veredito final. O objetivo é
**verificar**, não implementar: não altere código-fonte, `commands/` ou outros
prompts.

## Escopo e regras de execução

- Raiz de trabalho: o repositório `pantheon-opencode` (descubra com
  `git rev-parse --show-toplevel`). Todo comando abaixo presume `cd` nessa raiz.
- Antes de começar, registre `git status --short --branch`, `git rev-parse HEAD`
  e `node -p "require('./package.json').version"`. A versão esperada é `2.8.1`.
- Use **apenas slices estreitos**: um arquivo de teste por vez. **Nunca rode
  `npm test`, `npm run test:all`, `npm run test:ci` ou qualquer suíte global.**
- Sempre que um item não tiver teste direto, use o slice mais próximo + checagem
  estática e marque o receipt como `WARN`, explicando a lacuna. Nunca invente
  script ou arquivo de teste — todos os comandos citados neste prompt foram
  confirmados contra `package.json` e `tests/`.
- Respeite o estado local: não faça `git pull`, `fetch`, merge, reset, stash,
  commit ou push. Não toque em dados do usuário fora do repo.

## Delegação (Zeus)

Zeus coordena e agrega; delegue fatias estreitas em paralelo quando possível,
cada uma com seu próprio receipt:

| Fatia | Especialista | Passos |
|---|---|---|
| Backend / routing (classificador, hook, kill-switch, contador) | `hermes` | S1, S2, S4, S5 |
| Registry / docs / roster | `themis` (quality gate) | S3 (registry), S11 |
| TUI / GUI / i18n | `aphrodite` | S6–S10 |

Zeus executa a agregação, a checagem de frontmatter deste artifact (S12) e o
veredito final. Se um especialista não estiver disponível, rode o slice
equivalente diretamente e registre `WARN: delegation unavailable`.

## Matriz de cobertura (changelog → passo)

Nenhum dos 18 itens fica sem verificação; itens correlatos compartilham um slice.

| # | Item do changelog v2.8.1 | Passo |
|---|---|---|
| W1 | What's New — Autorouting Wired (advisory, nunca despachado) | S1 |
| W2 | What's New — Kill-Switch Honored (`PANTHEON_COMMAND_AUTOSUGGEST=0`) | S2 |
| W3 | What's New — Short Aliases (`/teamwork`, `/audit`, `/focus`, `/forge`) | S3 |
| W4 | What's New — PT-BR Signals (accent folding) | S4 |
| W5 | What's New — Usage Counter (em memória, nada persistido) | S5 |
| W6 | What's New — TUI Catch-Up (cockpit, settings, autonomy, workflows, Desktop) | S6–S10 |
| A1 | Added routing — hook anexa sugestão de uma linha, nunca despacha | S1 |
| A2 | Added routing — kill-switch `0`/`false`/`off`/`no` em runtime | S2 |
| A3 | Added routing — contador limitado, chave canonical, args nunca gravados | S5 |
| A4 | Added commands — aliases curtos registrados | S3 |
| A5 | Added tui-settings — nomes visíveis + IA copy do Settings | S7 |
| A6 | Added tui-cockpit — deepwork/waterfall/best-of-N + audit + approvals | S6 |
| A7 | Added tui-autonomy — autonomy, schedules, memory, playbooks | S8 |
| A8 | Added tui-workflows — workflows, teamwork, command status (inclui aliases) | S9 |
| A9 | Added gui — mirror somente leitura das superfícies TUI | S10 |
| A10 | Added docs — EN/pt-BR + screenshots de GUI | S10 |
| F1 | Fixed routing — sinais PT-BR após diacritic folding | S4 |
| F2 | Fixed registry — `pantheon-teamwork.md`, contagem de server commands, alinhamento de docs e testes | S11 |

## Passos de verificação

### S1 — Autorouting wired: sugestão de uma linha, nunca despachada (W1, A1)

- **O que checar:** o hook de prompt anexa **exatamente uma** linha advisory
  marcada `pantheon-command-suggestion:v1`, preserva o texto original do usuário
  e é idempotente; a sugestão carrega `autoDispatch: false`.
- **Como:** `npx tsx tests/pantheon/command-autorouting-runtime.test.ts` e
  checagem estática: `grep -n 'pantheon-command-suggestion:v1\\|autoDispatch' src/pantheon/local-decision-prompt.ts src/pantheon/command-autorouting.ts src/plugin/index.js`.
- **Esperado:** suíte termina com `command autorouting runtime tests passed`,
  exit 0. No abstain ou com kill-switch off, o prompt fica **byte-idêntico** ao
  original (`testAbstainAppendsNothingByteIdentical`,
  `testSeamKillSwitchOffIsByteIdentical`). A linha advisory contém `never` e
  `dispatch`; nenhum caminho de código executa o comando sugerido.

### S2 — Kill-switch em runtime (W2, A2)

- **O que checar:** `PANTHEON_COMMAND_AUTOSUGGEST` desliga sugestões em runtime
  para `0`, `false`, `off` e `no`; `1`/`true` (e unset) mantêm ligado. Mensagem
  com override explícito também deve ser suprimida quando desligado.
- **Como:** `npx tsx tests/pantheon/command-autorouting.test.ts` e
  `npx tsx tests/pantheon/command-autorouting-runtime.test.ts` (funções
  `testKillSwitch*`, `testSeamKillSwitchOffIsByteIdentical`,
  `testPtBrSuggestAppendsLineAndKillSwitchSuppresses`).
- **Esperado:** `command autorouting tests passed` e `command autorouting runtime
  tests passed`, exit 0; com o switch off, `decision === 'abstain'` e prompt
  inalterado. Checagem estática: `grep -n 'COMMAND_AUTOSUGGEST_ENV' src/pantheon/command-autorouting.ts`
  confirma a env usada no caminho de runtime.

### S3 — Aliases curtos → comandos canônicos (W3, A4)

- **O que checar:** `/teamwork`, `/audit`, `/focus` e `/forge` resoluem para
  `pantheon-teamwork`, `pantheon-audit`, `pantheon-focus` e `pantheon-forge`;
  os arquivos canônicos existem em `commands/`.
- **Como:** `node --test tests/docs-command-registry.test.mjs` (teste
  `accepts the current server(9) + TUI(4) shape...` afirma os aliases) e
  `ls commands/pantheon-teamwork.md commands/pantheon-audit.md commands/pantheon-focus.md commands/pantheon-forge.md`.
- **Esperado:** `pass 8`, `fail 0`, exit 0; o registry mostra 9 comandos de
  servidor e 4 da TUI, com `aliases: ['teamwork'|'audit'|'focus'|'forge']`.
  Os quatro arquivos em `commands/` existem.

### S4 — Sinais PT-BR por accent folding (W4, F1)

- **O que checar:** prompts em português com acentos (`auditar a segurança`,
  `refatoração`, `conselho`) caem no mesmo comando que os equivalentes em
  inglês; ambiguidade continua `abstain`; prompt sem sinal continua `abstain`.
- **Como:** `npx tsx tests/pantheon/command-autorouting.test.ts` (funções
  `testPtBrAuditPromptSuggestsAudit`, `testPtBrAmbiguousAbstainsWithTierUpData`,
  `testPtBrNoSignalAbstains`, `testPtBrDomainSignals`).
- **Esperado:** exit 0; `'me ajuda a auditar a segurança desse repo'` sugere
  `/pantheon-audit` com `confidence >= 0.7` e `autoDispatch: false`; o kill-switch
  também produz differential para prompts PT-BR.

### S5 — Contador de uso: limitado, em memória, sem persistência (W5, A3)

- **O que checar:** contagem por **nome canônico** (`pantheon-audit`), aliases
  não criam chave separada, argumentos/prompt text nunca entram no mapa, o
  número de chaves é limitado por `COMMAND_USAGE_MAX_DISTINCT_KEYS`, o getter
  devolve snapshot e `resetCommandUsageCounts()` zera tudo.
- **Como:** `npx tsx tests/pantheon/command-autorouting.test.ts` (função
  `testUsageCounterCountsCanonicalNamesOnlyAndStaysBounded`) e checagem
  estática: `sed -n '1,20p;440,470p' src/pantheon/command-autorouting.ts`.
- **Esperado:** exit 0; `counts['pantheon-audit'] === 2`,
  `counts.teamwork === undefined`, nenhum texto de argumento no `JSON.stringify`
  do contador. O módulo é puro: **sem `node:fs`, sem escrita, sem relógio,
  sem aleatoriedade** — nada é persistido em disco, localStorage ou config.

### S6 — TUI Cockpit: observabilidade + audit + approvals (W6, A6)

- **O que checar:** superfícies de deepwork, waterfall, best-of-N, seção de
  auditoria e inbox de aprovações presentes no cockpit.
- **Como:** `node --test tests/tui-cockpit.test.mjs`,
  `node --test tests/tui-cockpit-visual.test.mjs`,
  `node --test tests/tui-approvals.test.mjs`,
  `node --test tests/tui-artifacts.test.mjs`.
- **Esperado:** todos com `fail 0`, exit 0.

### S7 — TUI Settings: nomes visíveis + IA copy (W6, A5)

- **O que checar:** nomes das seções totalmente visíveis, ordem/IA do Settings e
  rótulos i18n EN/pt-BR coerentes.
- **Como:** `node --test tests/tui-settings-names.test.mjs`,
  `node --test tests/tui-settings-sections.test.mjs`,
  `node --test tests/tui-settings-i18n.test.mjs`.
- **Esperado:** `fail 0`, exit 0; sem nomes truncados e sem chave de tradução
  órfã.

### S8 — TUI Autonomy: autonomy, schedules, memory, playbooks (W6, A7)

- **O que checar:** aba de autonomia e leitura de goals/schedules/memória/
  playbooks com flags de origem (`stored`/`derived`/`runner`), sem inventar
  próxima execução.
- **Como:** `node --test tests/tui-memory.test.mjs`,
  `node --test tests/tui-goal-schedules.test.mjs`.
- **Esperado:** `fail 0`, exit 0; estado corrompido nunca é lido como vazio.

### S9 — TUI Workflows: workflows, teamwork e command status (W6, A8)

- **O que checar:** status de workflows/teamwork e lista de comandos incluindo
  os aliases curtos (`pantheon-teamwork (/teamwork)`).
- **Como:** `node --test tests/tui-workflows-status.test.mjs`.
- **Esperado:** `fail 0`, exit 0; receipt `about.commands` contém
  `pantheon-teamwork (/teamwork)`.

### S10 — Desktop GUI: mirror somente leitura + docs EN/pt-BR (W6, A9, A10)

- **O que checar:** o snapshot do GUI consome os mesmos builders das superfícies
  TUI e **não contém caminho de escrita**; cookbooks EN e pt-BR documentam
  cockpit/settings/autonomia/workflows e os screenshots de GUI existem.
- **Como:** `node --test tests/tui-gui-mirror.test.mjs`,
  `node --test tests/tui-whats-new.test.mjs`, `npm run docs:check-cookbook`,
  `npm run docs:lint`, e checagem estática de
  `docs/SETTINGS.md`, `docs/pt-BR/SETTINGS.md`, `docs/guides/cookbook.md`,
  `docs/pt-BR/guides/cookbook.md`, `docs/assets/gui/`.
- **Esperado:** `fail 0`, exit 0 em todos; nenhum `write`/`setState` no mirror;
  paridade EN/pt-BR de aliases e superfícies; screenshots referenciados
  existem. Se algum screenshot estiver ausente, registre `WARN` com o caminho.

### S11 — Registry Phase-0: drift corrigido (F2)

- **O que checar:** `commands/pantheon-teamwork.md` é shipado; a contagem de
  comandos de servidor no legacy audit TUI está correta (9, alinhada a
  `CANONICAL_SLASH_COMMANDS`); docs e testes de registry alinhados.
- **Como:** `ls commands/pantheon-teamwork.md`,
  `node --test tests/tui-legacy-audit.test.mjs`,
  `node --test tests/docs-command-registry.test.mjs`,
  `node --test tests/docs-native-tool-counts.test.mjs`, `npm run check:roster`.
- **Esperado:** `fail 0`, exit 0; `src/plugins/tui/src/legacy-audit.ts` declara
  os 9 server commands e não marca `pantheon-settings` como obsoleto; nenhuma
  prose docs afirma contagem de native tools (a contagem é renderizada em
  runtime).

### S12 — Integridade deste artifact (escopo Zeus)

- **O que checar:** o frontmatter de `prompts/validate-v2.8.1.prompt.md` segue
  o padrão do repo (`name`, `description`, `agent`, `tools`) e o prompt não usa
  placeholders inválidos.
- **Como:** `sed -n '1,8p' prompts/validate-v2.8.1.prompt.md`,
  `node --test tests/prompt-placeholder-contract.test.mjs`,
  `grep -n '| **validate-v2.8.1** ' prompts/README.md`.
- **Esperado:** `agent: zeus`, `tools` como lista, `fail 0` no teste de
  placeholders e linha presente na tabela "Available Prompts" com contagem 11.

## Restrições negativas (bloqueantes)

- **Nenhuma sugestão de autorouting pode ser despachada.** `autoDispatch` deve
  ser sempre `false`; o hook apenas anexa texto advisory. Se qualquer teste
  mostrar execução automática do comando sugerido, é `FAIL` bloqueante.
- **O kill-switch desliga em runtime.** Com `PANTHEON_COMMAND_AUTOSUGGEST` em
  `0`/`false`/`off`/`no`, o prompt permanece byte-idêntico — sem rebuild, sem
  reinstalação, sem mudar config do usuário.
- **O contador não persiste nada.** É um mapa em memória por nome canônico, com
  teto de chaves e snapshot imutável. Argumentos, prompt text e segredos nunca
  são registrados. Nenhuma escrita em disco/config/localStorage.
- **Sem deploy, sem produção, sem publicação.** Não rodar `npm publish`,
  `npm run prepublishOnly`, `git push`, não alterar VPS, firewall, Docker ou
  qualquer ambiente de produção.
- **Sem mexer em dados do usuário.** Não editar `~/.config`, nem configs reais
  do OpenCode; os testes que criam temporários usam `mkdtemp`. Preserve
  staged/unstaged/untracked/ignored files. Não editar código-fonte, `commands/`
  ou outros prompts — este é um artifact de validação somente leitura.

## Formato de receipt

Emita um receipt por slice, usando exatamente:

```text
tests: [PASS|WARN|FAIL] {{CMD}} (targets: N, duração, seleção)
static: [PASS|WARN|FAIL] {{CMD}} (targets: N, duração, seleção)
```

Substitua `{{CMD}}` pelo comando executado na íntegra e `N` pela contagem de
testes ou arquivos. O placeholder segue o contrato `{{UPPER_SNAKE_CASE}}` do repo.

Exemplo real:

```text
tests: PASS npx tsx tests/pantheon/command-autorouting.test.ts (targets: 1 arquivo / múltiplas funções, ~1s, seleção: slice direto)
tests: PASS node --test tests/docs-command-registry.test.mjs (targets: 8, ~55ms, seleção: slice direto)
static: PASS grep -n 'pantheon-command-suggestion:v1' src/pantheon/local-decision-prompt.ts (targets: 1 arquivo, ~0.05s, seleção: checagem estática)
```

`PASS` = todos os testes do slice passaram. `WARN` = sem teste direto; slice
mais próximo + checagem estática usados, explicar a lacuna. `FAIL` = evidência
de regressão; anexe o comando e a saída relevante. Nunca reescreva um `FAIL`
como `PASS`.

## Critérios de aceitação / saída final

O veredito só é `READY` quando:

1. Todos os 18 itens da matriz têm receipt (`PASS` ou `WARN` justificado).
2. Nenhum `FAIL` e nenhuma violação das restrições negativas.
3. `git status --short --branch` ao final é idêntico ao inicial (exceto pelos
   dois arquivos deste artifact, se este prompt estiver sendo criado).
4. Nenhuma suíte global foi executada.

Entregue: (a) tabela-resumo com `# item → PASS/WARN/FAIL`, (b) todos os
receipts, (c) `HEAD` inicial/final e versão confirmada `2.8.1`, (d) veredito
`READY` ou `BLOCKED` com os próximos passos. Se `BLOCKED`, descreva a evidência
sem corrigir o código — a correção vai para uma task separada.
