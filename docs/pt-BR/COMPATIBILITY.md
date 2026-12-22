# Política de Suporte e Compatibilidade

> 🇺🇸 **English version available:** [Read in English](../COMPATIBILITY.md)

Esta página é a fonte de verdade para a política de suporte do Pantheon, regras do portão de detecção do host, requisitos de versão do Node.js e lista de comportamentos conhecidos.

---

## Hosts Suportados

O suporte do Pantheon é declarado para a **família** OpenCode, e não para versões menores individuais. "Suportado" e "medido" são coisas diferentes nesta página: qualquer versão menor pertencente à família 2.x é **esperada** como compatível, mas apenas os hosts da tabela de evidências foram realmente exercitados neste repositório.

- **OpenCode 2.x — Suportado:** Esperado como compatível em toda a linha 2.x, incluindo versões publicadas depois deste documento; **medido** apenas nos hosts da tabela de evidências (o mais recente é 2.6.0, medido por host smoke; veja a linha correspondente). A partir da versão 2.0, o contrato legado V1 do OpenCode foi totalmente descontinuado. O Pantheon registra exclusivamente a superfície de plugin nativa documentada em [Arquitetura](ARCHITECTURE.md).
- **Incompatibilidade Conhecida: OpenCode 2.0.22:** Essa versão específica não expõe o método `ctx.permission.assert`, o que impede a execução segura das regras de ordenação de permissões e leituras limitadas. Não utilize o Pantheon no OpenCode 2.0.22.
- **Node.js >= 26.3.0:** Requisito de piso do pacote para execução do plugin, do empacotador e da interface TUI.
- **Python >= 3.11 (Opcional):** Necessário apenas se você for utilizar os servidores MCP locais em Python.

| Linha do Pantheon | OpenCode 1.19.x | OpenCode 2.x | OpenCode 2.0.22 |
|---|---|---|---|
| **1.7.x (Última com suporte a V1)** | Suportado (Plugin V1) | Suportado | Não suportado |
| **2.0 e superiores (Atual)** | Não suportado | Suportado (Nativo 2.x) | Incompatível (Sem `assert`) |

---

## Requisito Mínimo do Runtime Node.js

O Pantheon declara `engines.node` como `>=26.3.0`. A CI fixa o build oficial de Node do OpenCode em 26.4.0 para os próprios jobs, mas esse pin é uma escolha de ambiente de teste, não o piso do pacote; o `.nvmrc` mantém 26.4.0 como versão de desenvolvimento recomendada. Versões como Node 22, Node 24 e Node 26.0–26.2 não fazem parte do suporte oficial.

A dependência fixada da TUI `@opentui/core@0.9.19` declara seu próprio piso `engines.node` de `>=26.4.0`, acima do piso do pacote do Pantheon (`>=26.3.0`). O runtime atual de desenvolvimento e CI é Node 26.4.0; Node 26.3.x satisfaz o manifesto do Pantheon, mas fica fora da faixa de engines declarada pelo OpenTUI.

O pacote não grava configuração. Abaixo do piso, o `postinstall` apenas avisa e
pula sua etapa de limpeza de artefatos legados; nada mais roda no momento da
instalação.

---

## O Portão de Detecção do Host (Host Gate)

O portão roda no plugin no carregamento, não em um instalador. O Pantheon lê a
versão que o contexto do plugin reporta (`detectHostVersion`, `src/plugin.ts`) e
**recusa** o carregamento abaixo de `2.0.0` (`MIN_SUPPORTED_HOST_VERSION`,
`src/pantheon/install-guard.mjs`), com a mensagem explícita
`OpenCode >= 2.0.0 required` informando a versão vista. A mesma verificação
também recusa um pacote abaixo da linha mínima do Pantheon, um pacote sem o
export `./tui` e um pacote sem o roster de agentes V2 (`inspectPantheonInstall`).

A metade do portão referente ao **host** é **consultiva**, e isso é deliberado:

| O que o host reporta | Resultado |
|---|---|
| versão abaixo de `2.0.0` | **recusa** — o carregamento falha com instrução de upgrade |
| `2.0.0` ou superior | **permitido** — o piso foi verificado |
| nenhuma versão | **permitido, marcado como não verificável** — o plugin carrega e `host-version-unknown` é registrado como redução em runtime |

A terceira linha é a honesta: `ctx.app.version` é um detalhe de encanamento que
o host não é obrigado a expor, e recusar o carregamento por causa de um campo
ausente quebraria uma instalação funcional por um detalhe que nada diz sobre
compatibilidade. Então o plugin carrega e `getUnsupportedFeatures()` informa que
o piso não pôde ser *verificado*, em vez de insinuar que foi cumprido. O
`inspectPantheonInstall` devolve o resultado explicitamente: `hostVersion` é a
versão do host lida ou `null`, e `reasons` carrega `host-version` quando a versão
reportada está abaixo do piso (ao lado dos motivos de forma do pacote). O próprio
plugin registra o caso de versão ilegível como a redução em runtime
`host-version-unknown`.

Não existe sondagem de binário (`--version`) nem decisão no momento da
instalação: ou o host carrega o plugin, ou reporta a recusa.

> **Aposentado — nenhum leitor no código.** `OPENCODE_VERSION` e `OPENCODE_BIN`
> eram lidos por `scripts/install/opencode-version.mjs`, que foi **deletado**
> junto com o instalador que o chamava. Nada no repositório lê essas variáveis
> hoje — harnesses de teste ainda podem definir `OPENCODE_VERSION=v2`, e o valor
> é ignorado. A ordem de resolução que elas alimentavam (pin explícito, basename
> de binário `opencode2`, sondagem `--version` em sandbox) é o registro do que o
> script deletado fazia; não é um escape hatch atual, e nenhuma falha atual é
> resolvida definindo qualquer uma delas.

---

## Registro do Plugin e Mesclagem de Configurações (`opencode.json` vs `opencode.jsonc`)

Não existe etapa de escrita de configuração neste pacote. O registro é feito pelo
próprio host, com `opencode plugin add pantheon-opencode`, que grava a entrada do
plugin em `opencode.json`; o Pantheon não escreve esse arquivo para se registrar.

Quando um arquivo `opencode.jsonc` existe no mesmo diretório, o OpenCode 2.x
carrega os dois e mescla em tempo de execução:

- Valores escalares do arquivo `.jsonc` têm precedência.
- Arrays são unidos, então uma entrada `plugin`/`plugins` no `.jsonc` se soma ao
  conjunto efetivo em vez de substituir o que o host gravou.
- Servidores MCP são mesclados por nome (o objeto mais recente substitui o anterior).
- Essa precedência é do host, não do Pantheon: se os dois arquivos divergirem,
  revise-os manualmente. O `/pantheon-settings` → **Diagnóstico** reporta drift e
  artefatos legados do Pantheon, não conflitos entre camadas do host.

Uma limpeza roda automaticamente: no setup do plugin e no `postinstall`, uma
migração única faz backup da configuração e remove entradas legadas do Pantheon
em `opencode.json`/`.jsonc` — referência na chave singular `plugin`, caminho
`pantheon-hooks`, formas npx e de TUI copiada, spec de versão antiga — além de
blocos MCP legados (`inspectAndCleanLegacyConfigs`,
`src/pantheon/legacy-store-migration.mjs`). Ela remove ou substitui essas
entradas; não traduz chaves de permissão nem de agente.

O instalador aposentado fazia mais, e **nada disso tem substituto**: copiava sete
chaves de frontmatter (cor, descrição, modo, hidden, temperature, o flag de
invocação de modelo e `permission`) para blocos de configuração por agente;
derivava regras nativas de permissão MCP a partir do allowlist `mcp_tools` de
cada agente; preenchia padrões de topo apenas quando ausentes (`default_agent`,
um objeto `permission`, `permission.skill`, o allowlist de desenvolvimento em
`permission.bash` e `permission.mcp.*` por servidor); e traduzia chaves de
permissão V1 para os nomes de ação 2.x. Se sua configuração precisa de algo
disso, escreva à mão: os módulos continuam em `scripts/install/`
(`config-migration.mjs`, `mcp-permissions.mjs`), mas nenhum caminho de código
distribuído os chama; apenas os testes.

---

## Evidências medidas, versões não medidas e TUI (OpenTUI 0.8)

A tabela completa de versões verificadas e o registro de cada evidência ficam na
[versão em inglês](../COMPATIBILITY.md#verified-versions-evidence): `1.19.4`
(histórico V1), `2.0.29`, `2.0.30`, `2.1.0`, `2.1.2`, `2.1.3` e `2.3.2` foram
medidos, e `2.6.0` passou em host smoke em 2026-12-17
(`scripts/host-acceptance-smoke.mjs`: o plugin carregou via `opencode serve` e
criou uma sessão). **`2.4.x` e `2.5.x` não foram medidos** — o portão de release
(`host`) fixava a matriz em `2.0.29` e `2.1.3` (`DEFAULT_MATRIX`,
`scripts/release-gates.mjs`), então essas linhas aparecem como não medidas, e
não como cobertas. Uma linha de fronteira `2.6.0` foi adicionada à
`DEFAULT_MATRIX` e ao workflow de release; a execução do portão `host` em
sandbox/tarball ainda está pendente.

A superfície `./tui` é compilada contra `@opentui/core` e `@opentui/solid`
**0.9.19** (`src/plugins/tui/package.json`), acima do piso `>=0.8.0` exigido dos
plugins de TUI a partir do host 2.2.3. Ela importa apenas `useKeyboard` e
`useTerminalDimensions`, sem a fachada `ScrollBox` nem o clock de
`RenderContext`/`onAnimationTick`: não há migração 0.8 pendente.
`@opentui/core@0.9.19` declara `engines.node >=26.4.0`; veja o Requisito
Mínimo do Runtime Node.js acima.

---

## Resumo de Comportamento dos Subagentes

Quando subagentes são disparados em segundo plano, o OpenCode gerencia as tarefas concorrentes enquanto a interface TUI do Pantheon e o painel de contexto rastreiam tokens, custos e status de execução em tempo real. No OpenCode v2.6.0, sessões locais podem criar e enviar mensagens a outras sessões diretamente, sem flag experimental; o step runner do Pantheon (`src/pantheon/step-runner.ts`) usa as APIs nativas `ctx.session.*`.
