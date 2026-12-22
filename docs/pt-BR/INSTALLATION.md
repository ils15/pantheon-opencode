# Guia de Instalação do Pantheon — OpenCode 2.x

> 🇺🇸 **English version available:** [Read in English](../INSTALLATION.md)

O Pantheon 2.x **requer o OpenCode 2.x** (o contrato da geração OpenCode 1.x foi
removido por completo; a 1.7.x foi a última linha com suporte à V1).

O Pantheon é distribuído como **um único artefato**: o pacote npm
`pantheon-opencode`, carregado como **plugin do OpenCode**. Desde a v2.2.2, carregá-lo
pelo gerenciador de plugins do próprio OpenCode é o **único** método de instalação —
o instalador por cópia foi aposentado. O pacote não declara **`bin`** nenhum e não
existe CLI avulso; o ponto de entrada (`main` e `exports["."]` →
`src/plugin/index.js`) é um bundle de plugin já compilado. Ao carregar, ele registra
o roster de agentes, as skills, os comandos de servidor e de TUI, o toolset nativo
em TypeScript e a TUI **em processo**. Nada é copiado para o seu projeto, não existe
etapa de `init`, e o plugin funciona em **qualquer pasta** — repositórios git,
worktrees ou pastas vazias.

## Início Rápido (TL;DR)

```bash
# Instalar como plugin global de pacote
opencode plugin add pantheon-opencode

# Listar plugins de pacote registrados (uma entrada path-plugin pode não aparecer aqui)
opencode plugin list

# Apenas consulta de atualização — se existe versão mais nova; não é verificação de carregamento
opencode plugin check pantheon-opencode

# Atualizar depois (também em /pantheon-settings -> Atualizações)
opencode plugin update pantheon-opencode

# Remover
opencode plugin remove pantheon-opencode
```

Desenvolvimento e validação em sandbox (somente em checkout do repositório):

```bash
npm ci --ignore-scripts
npm run doctor
bash scripts/test-opencode-sandbox.sh --prepare && bash scripts/test-opencode-sandbox.sh --run v2
```

---

## Pré-requisitos

| Requisito | Versão | Para quê |
|---|---|---|
| **OpenCode** | `2.x` | O host que carrega o plugin. OpenCode 1.x não é suportado. |
| **Node.js** | `>=26.3.0` | O bundle do plugin, o tooling e a TUI rodam em Node. Declarado em `package.json` (`engines.node`) e aplicado por `scripts/node-engine-policy.mjs`. |
| **Python** | `3.11+` *(opcional)* | Os servidores MCP locais em Python. Nada os registra por você — veja [MCP](MCP.md). |
| **Git** | recente *(opcional)* | Estado de git na TUI e fluxos de worktree. |

- **Quebrado conhecido:** o OpenCode 2.0.22 não expõe `ctx.permission.assert`. A
  família suportada e a exceção conhecida estão em
  [Compatibilidade](COMPATIBILITY.md).
- Node 22, Node 24 e Node 26.0–26.2 estão fora da faixa suportada. Com a
  configuração padrão do npm, um runtime incompatível emite `EBADENGINE` como
  aviso e o `postinstall` pula a migração de stores e a limpeza de legados,
  deixando o pacote instalado sem nenhuma das duas. `engine-strict=true` faz o npm
  parar a instalação. Troque de runtime com um gerenciador de versões do usuário:

  ```bash
  nvm install 26.3.0 && nvm use 26.3.0
  # ou: fnm install 26.3.0 && fnm use 26.3.0
  # ou: volta install node@26.3.0
  ```

- A escolha de runtime do host não muda o piso do pacote: o piso acima é o
  requisito, não uma recomendação.
- `node:sqlite` >=22.5 é apenas um limiar de capacidade do backend opcional
  `pantheon_cost`, não o requisito de suporte do pacote.

---

## Instalação

### Instalação global (padrão)

```bash
opencode plugin add pantheon-opencode
```

`opencode plugin add` instala o pacote como **plugin global de pacote** e o
registra na configuração global do OpenCode (`~/.config/opencode`, ou
`$XDG_CONFIG_HOME/opencode`). O OpenCode o carrega no próximo início, em todo
projeto que você abrir.

### Escopo de projeto

`opencode plugin add`, `update` e `remove` gerenciam **apenas** plugins globais de
pacote. Para restringir o Pantheon a um projeto, adicione a mesma entrada ao array
`plugins` do `opencode.jsonc` daquele projeto, manualmente:

```json
{ "plugins": [{ "package": "pantheon-opencode", "options": {} }] }
```

### Como o host descobre um plugin

- O host registra um plugin de pacote na chave plural `plugins` como uma entrada
  de objeto — `{ "package": …, "options": { … } }` — que é a forma necessária para
  entregar opções.
- O host também descobre automaticamente todo diretório sob `.opencode/plugins/`,
  no projeto e no diretório de configuração global.
- Um caminho local precisa ser um **diretório** contendo um `index.ts`/`index.js`;
  um caminho de arquivo avisa `must be a directory`, e um symlink é ignorado.
- O pacote npm do Pantheon é `pantheon-opencode`; o ponto de entrada carregado é o
  bundle compilado `src/plugin/index.js`. O subpath `pantheon-opencode/plugin`
  exporta o código TypeScript do mesmo plugin.

### Fixar versão, faixas e atualizações automáticas

| O que você adiciona | Comportamento |
|---|---|
| `opencode plugin add pantheon-opencode` (nome puro) | Fica na versão instalada até você atualizar. |
| `opencode plugin add pantheon-opencode@2.5.2` (versão exata) | Fixada. É o **único caminho de rollback** — veja a seção de atualização abaixo. |
| `@latest`, uma faixa ou um branch Git | Atualiza no início e a cada 24 horas. |

**Política mais estrita de `plugin.use` no OpenCode v2.5.0:** instalar o pacote
npm (`pantheon-opencode`, opcionalmente fixado) é o caminho seguro. Instalações
de plugin via Git/URL/alias exigem uma regra de allow exata: curingas não
correspondem mais a specs Git/URL, e specs não interpretáveis são bloqueadas sob
uma política de deny.

---

## Configuração

O Pantheon é configurado **dentro do OpenCode**. Não existe assistente de
instalação nem flags de CLI para lembrar: toda superfície abaixo é um comando
slash.

| Superfície | O que faz |
|---|---|
| `/pantheon-settings` | O painel de configuração: **Gates**, **Decisão**, **Preset**, **TUI**, **Autonomia**, **Segurança J1**, **Atualizações**, **Changelog**, **Doctor**, **Sobre**. A aba J1 é apenas status (modo/limiar vêm de env e são lidos na inicialização); **Autonomia** também lista metas persistidas e agendamentos somente leitura. |
| `/pantheon-model` | Overrides de modelo por agente (veja abaixo). |
| `/pantheon-vision` | Modo de visão, modelo de visão e fallback de ferramenta (veja abaixo). |
| `/pantheon-audit` | Auditoria em três camadas: varredura heurística → revisão profunda da Themis → OWASP Top 10. |
| `/pantheon-optimize` | Arquiva ou limpa sessões de deepwork concluídas, poda logs antigos e consolida entradas duplicadas de memória. |
| `/pantheon-deepwork` | Tarefa multifase com checkpoints persistidos e portões de revisão. |
| `/pantheon-teamwork` | Trabalho em equipe coordenado: entrevista, um plano registrado, workers isolados em paralelo e merges revisados. |
| `/pantheon-forge` | Detecta o stack do projeto e gera agentes especialistas sob medida. |
| `/pantheon-focus` | Fixa o objetivo de trabalho desta conversa (somente sessão). |
| `/pantheon` | Síntese por conselho multiperspectiva. |

### Overrides de modelo (`pantheon_model`)

Não existe assistente de modelo na instalação. Os overrides por agente pertencem à
tool `pantheon_model` e ao comando `/pantheon-model`; ambos escrevem
`active-preset.json` e nunca escrevem `.env` nem `model`/`small_model` de topo.

```text
/pantheon-model status
/pantheon-model set --agent brontes --model opencode-go/gpt-5.6-terra --effort medium --scope project
/pantheon-model reset --agent brontes --scope project
```

A tool expõe ações explícitas `status`, `show`, `set` e `reset`, sem assistente:
somente projeto, rejeitando `scope=global` e flags de autorização na mesma chamada.
O comando `/pantheon-model` sem argumentos equivale a `status`; o `set`/`reset` do
comando aceitam `--scope project|global`, e uma mudança global exige `confirm` +
`authorize_global` explícitos. Os valores usam `provider/model-id`; modelo
desconhecido, esforço inválido ou agente não canônico são rejeitados (um esforço
válido acima do teto do modelo é limitado com aviso), e um modelo text-only pedido
para visão gera aviso. Sem override, o modelo do host permanece intacto; delegados
herdam o modelo do chat pai nativamente. Veja
[Ferramentas MCP](../mcp-tools.md#opencode-plugin-tools).

### Visão

`/pantheon-vision [--global]` conduz a configuração interativa: checagem de
credencial e modo, alvo e origem resolvidos, depois o seletor de modelo. Ele grava
`.opencode/opencode-vision.json` no projeto, ou
`~/.config/opencode/opencode-vision.json` com `--global`.

A ordem de resolução do modelo efetivo é env `PANTHEON_VISION_MODEL` → config
`visionModel` → preset ativo `vision.model` → descoberta automática no catálogo do
host → padrão embutido; `PANTHEON_VISION_MODE` sobrepõe o `mode` da config.
Precedência de modelo, a cadeia de degradação (modelo nativo → servidor MCP de
visão → extração local) e as regras de credencial estão em
[MCP](MCP.md#5-pantheon-vision).

### Roteamento de decisão (Jev)

A tool consultiva `pantheon_jev_decide`, exclusiva do Zeus, registra
automaticamente em hosts que expõem a API nativa de Decisions, e não faz nada até
você configurar a rota de decisão no nível do usuário. Essa configuração é um JSON
em `$XDG_CONFIG_HOME/pantheon/decision-router.json` (padrão
`~/.config/pantheon/decision-router.json`), escrito com modo `0600`, mais o ledger
de admissão SQLite em `$XDG_STATE_HOME/pantheon/decision-budget.sqlite`.

O contrato dos stores, a cadeia de portões e os candidatos de provedor estão em
[Roteador local de decisão](../reference/local-decision-router.md) e
[Decisões nativas](../reference/native-decisions.md). Ajuste de desempenho (custo de
hooks, orçamento de prompt, tiers de modelo) está em
[Desempenho](../reference/performance.md).

### Delegação

`subagent` é uma tool do host OpenCode, não uma API do Pantheon: disponibilidade,
schema, suporte a background e observabilidade de conclusão dependem do runtime
ativo. O Pantheon não registra tool de delegação própria, e uma sessão filha em
background só existe onde o schema do host a documenta. O briefing, os contratos de
retorno, a regra de retry e a matriz chamador/alvo estão em
[Arquitetura](ARCHITECTURE.md).

### Local de worktree (orientação para agentes)

Para trabalho paralelo ou de risco, o local persistente recomendado é
`<pasta-pai-do-projeto>/.pantheon-worktrees/<basename-exato-do-diretório-do-repositório>/<tarefa>`
(por exemplo `/home/user/.pantheon-worktrees/My Project/feature-name`). Use o
basename exato do diretório do projeto, incluindo espaços; não normalize para slug.
Isso é orientação para agentes apenas — instalação e carregamento do plugin não
criam worktrees nem diretórios; `pantheon_worktree` e as ferramentas de workers
efêmeros os criam apenas quando invocadas.

---

## Atualização

```bash
opencode plugin update pantheon-opencode
```

A mesma ação está disponível de forma interativa em `/pantheon-settings` →
**Atualizações**.

Na atualização, o `postinstall` do pacote e o `setup()` do plugin rodam
`ensureLegacyStoresMigratedOnce(..., { cleanCopiedInstallArtifacts: true })`:
stores `.pantheon/` legados são migrados uma vez, e sobras da era do CLI (pastas
copiadas da TUI, arquivos copiados de agentes/comandos/skills, artefatos Python
`.venv`/`.py`) são removidas do diretório de configuração do OpenCode. Uma falha
ali nunca quebra a instalação — a limpeza é best-effort e idempotente.

`src/pantheon/install-guard.mjs` recusa rodar uma árvore quebrada: pacote abaixo de
`MIN_SUPPORTED_PANTHEON_VERSION` (2.3.0), host abaixo de
`MIN_SUPPORTED_HOST_VERSION` (2.0.0) ou árvore com forma V1 carregada pela metade
(sem export `./tui`, sem roster de agentes V2) falha o `setup()` com uma mensagem
acionável que nomeia a versão carregada e a correção — fixe
`pantheon-opencode@2.3.0` explicitamente, limpe
`~/.cache/opencode/npm/pantheon-opencode@*` e reinicie.

**Rollback** é fixar versão, e nada mais: `opencode plugin add
pantheon-opencode@<versão-anterior>`. Não existe comando `restore` nem downgrade
embutido. Os caminhos de atualização, o piso 2.3.0 e o que mudou entre linhas estão
em [Atualização](../UPGRADING.pt-BR.md); a matriz de host suportada está em
[Compatibilidade](COMPATIBILITY.md).

---

## Verificação

1. **O host carregou** — `opencode plugin list` mostra `pantheon-opencode`.
2. **Dentro do OpenCode** — abra `/pantheon-settings` e leia **Diagnóstico** e
   **Sobre**. Sobre informa a versão e as superfícies que o plugin em execução
   registrou; Diagnóstico informa drift e artefatos legados.
3. **Caminho de auditoria** — `/pantheon-audit` roda a auditoria completa em três
   camadas.
4. **Health check** — em um checkout do repositório do Pantheon, `npm run doctor`
   (equivalente a `node scripts/doctor.mjs`) valida a árvore para a qual ele aponta;
   `--target <dir>` seleciona um diretório de configuração ou de projeto.
5. **Sandbox** — `bash scripts/test-opencode-sandbox.sh --prepare` e depois
   `bash scripts/test-opencode-sandbox.sh --run v2` instala em um HOME isolado e
   checa o plugin, suas tools e a TUI. Isso valida o sandbox preparado; não é
   promessa de suporte para todo host real.

---

## Remoção

Desregistre o plugin, e apague os stores antes se quiser que eles sumam —
`/pantheon-settings` → **Atualizações** → **Apagar dados do Pantheon**:

```bash
opencode plugin remove pantheon-opencode
```

- **Apague primeiro se quiser os stores fora.** `/pantheon-settings` →
  **Atualizações** → **Apagar dados do Pantheon** remove do disco os stores
  `.pantheon/` pertencentes ao Pantheon (memória, persistência, artefatos de
  deepwork, logs). `opencode plugin remove` apenas desregistra o plugin; não apaga
  dados.
- **`opencode uninstall` é o comando do próprio host**, não do Pantheon: ele
  remove o cache global do OpenCode e **preserva** dados de sessão, configuração e
  estado. Use apenas se estiver removendo o OpenCode.
- **Não existe desinstalação baseada em instalador nem comando de backup/restore.**
  As únicas superfícies de remoção do Pantheon são as duas acima.

---

## Resolução de problemas

| Sintoma | Causa | Correção |
|---|---|---|
| Agentes não encontrados / `Session.AgentNotFoundError` | O plugin não está carregado, ou uma instalação copiada antiga está ofuscando | Rode `opencode plugin list`, reinicie o OpenCode e remova entradas antigas do array `plugins` do projeto |
| Plugin não carrega após instalar | A entrada é caminho de arquivo ou symlink, não diretório | Registre o pacote (`opencode plugin add pantheon-opencode`) ou um diretório de plugin em `.opencode/plugins/` |
| Sidebar da TUI ausente | A TUI vem dentro do pacote e carrega no início do processo | Reinicie o OpenCode; confirme que `src/plugins/tui/dist/tui.js` existe no pacote instalado |
| A instalação avisou `EBADENGINE` | Node abaixo de 26.3.0 | Troque o Node e reinstale; veja os pré-requisitos acima |
| Servidores MCP não sobem | O registro de MCP é manual — o Pantheon não escreve config `mcp` | Veja [MCP](MCP.md) |
| Delegação em background indisponível | A versão/runtime de host ativa não a expõe | Confira o schema de tools do runtime; sessões locais do OpenCode v2.6.0 podem criar e enviar mensagens a outras sessões diretamente sem flag, e o step runner do Pantheon usa as APIs nativas `ctx.session.*` |

### Instalar o Pantheon em Windows/WSL

Cada ambiente (Windows nativo vs. WSL/Linux) tem seu próprio binário do OpenCode,
diretório de configuração e instalação de Node. Instale o Pantheon separadamente
dentro de cada ambiente e nunca compartilhe o diretório de configuração entre eles.

---

## Nota para mantenedores

O apêndice técnico do pacote — contrato de workspace, overrides de `rolldown`,
overrides de segurança da TUI, build de desenvolvimento da TUI e cobertura — vive
na página em inglês: [Installation](../INSTALLATION.md#appendix-package-and-dependency-contract-maintainers).
