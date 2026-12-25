# Servidores MCP (Model Context Protocol)

> 🇺🇸 **English version available:** [Read in English](../MCP.md)

O Pantheon inclui uma bridge MCP em Node (`src/mcp/pantheon-mcp-server.mjs`, exportada como `./mcp`) que serve os cinco servidores locais via stdio — memória de projeto, persistência de checkpoints, recursos do framework, execução confinada de scripts e visão multimodal — com zero dependências de Python. Registre cada servidor desejado manualmente (abaixo); nada sobe sozinho. Os servidores Python FastMCP em `scripts/` e `src/mcp/*.py` são o caminho legado opt-in, mantido para registros manuais existentes.

Esta página detalha a configuração dos servidores MCP, pontos de entrada, allowlists por agente e pinos de versão. As assinaturas completas das ferramentas estão em [Ferramentas MCP](../mcp-tools.md); a política de gerenciamento de memória está documentada em [Memória](../MEMORY.md).

```mermaid
flowchart LR
    Host["💻 Motor do OpenCode 2.x"]

    subgraph MCP_Node["⬢ Bridge Node (`pantheon-mcp-server.mjs --server <nome>`)"]
        Res["📦 pantheon-resources<br/>(Templates, esquemas e prompts)"]
        Code["⚡ pantheon-code-mode<br/>(Scripts confinados e aprovações)"]
        Mem["🧠 pantheon-memory<br/>(Fatos persistentes SQLite FTS5)"]
        Pers["💾 pantheon-persistence<br/>(Checkpoints de sessão e metas)"]
        Vis["👁️ pantheon-vision<br/>(Inspeção local de imagens)"]
    end

    Host <-->|"stdio (JSON-RPC)"| Res
    Host <-->|"stdio (JSON-RPC)"| Code
    Host <-->|"stdio (JSON-RPC)"| Mem
    Host <-->|"stdio (JSON-RPC)"| Pers
    Host <-->|"stdio (JSON-RPC)"| Vis

    Mem <--> DB1[("memory.db")]
    Pers <--> DB2[("persistence.db")]
```

---

## Pinos de Versão do Runtime

Padrão: a bridge Node distribuída precisa apenas de Node `>=26.3.0` — sem venv e sem pacotes Python. O `package.json` a exporta como `./mcp` (`src/mcp/pantheon-mcp-server.mjs`); entradas por servidor passam `--server <nome>` (veja o cabeçalho da bridge para os cinco nomes e `all`).

Apenas o caminho Python legado: esses servidores fixam `mcp==2.2.0` e `fastmcp==4.1.2` (`src/mcp/requirements-mcp.txt`); criar esse venv isolado manualmente faz parte da opção por eles.

---

## Pontos de Entrada (Entrypoints)

O ponto de entrada padrão para cada servidor abaixo é a única bridge Node:
`node <instalado>/src/mcp/pantheon-mcp-server.mjs --server <nome>` (nomes:
`pantheon-resources`, `pantheon-memory`, `pantheon-persistence`,
`pantheon-code-mode`, `pantheon-vision` ou `all`).

Pontos de entrada Python legados (apenas opt-in) — cada um é um script real e independente, não um `server.py` compartilhado:

| Servidor | Ponto de Entrada | Ferramentas | Recursos |
|---|---|---|---|
| `pantheon-resources` | `scripts/mcp_resources.py` | — | 4 estáticos + 6 templates |
| `pantheon-code-mode` | `scripts/code_mode.py` | 2 | 1 estático + 1 template |
| `pantheon-memory` | `scripts/memory_mcp.py` | 9 | — |
| `pantheon-persistence` | `scripts/mcp_persistence.py` | 6 | — |
| `pantheon-vision` | `src/mcp/pantheon_vision.py` | 3 | — |

Os pontos de entrada foram renomeados para longe do token compartilhado `*_server.py`; o mapa de nome antigo → atual é `MCP_ENTRYPOINT_RENAMES` (`scripts/install/config-migration.mjs`).

**O registro é manual.** Nenhum código do plugin escreve configuração `mcp` e o antigo helper `install-mcp.mjs` não existe mais; adicione a entrada da bridge manualmente na seção de configuração abaixo. Um servidor que você adiciona manualmente é responsabilidade sua: veja [Adicionando um servidor MCP customizado](../MCP.md#adding-a-custom-mcp-server) para o formato da config e [Allowlists por agente](#allowlists-de-permisses-por-agente) para a concessão do lado do agente.

O `pantheon-memory` usa `src/mcp/memory_mcp.py` como sua fonte de runtime canônica; `scripts/memory_mcp.py` é um ponto de entrada de compatibilidade na árvore de fontes que delega a ele. Não mantenha uma segunda cópia da fonte.

---

## Configuração no OpenCode

O Pantheon não grava este formato por você. Adicione um servidor e sua concessão do lado do agente manualmente quando quiser ferramentas MCP em uma sessão.

Com o plugin instalado, só vale a pena adicionar estes dois servidores. O plugin já registra de forma nativa, no mesmo banco, as ferramentas de memória, mapa de código, checkpoints, metas e visão; `pantheon-memory`, `pantheon-persistence` e `pantheon-vision` listariam essas ferramentas duas vezes (só as três `persistence_*`, de chave e valor, existem apenas via MCP). Cada servidor registrado também é um processo Node próprio, com cerca de 52 MB de memória (medido no Node 26.4, Linux). O `--server all` não inclui o `vision_describe`.

```json
{
  "mcp": {
    "pantheon-resources": {
      "type": "local",
      "command": ["node", "<installed>/src/mcp/pantheon-mcp-server.mjs", "--server", "pantheon-resources"],
      "enabled": true
    },
    "pantheon-code-mode": {
      "type": "local",
      "command": ["node", "<installed>/src/mcp/pantheon-mcp-server.mjs", "--server", "pantheon-code-mode"],
      "cwd": ".",
      "enabled": true
    }
  }
}
```

Reinicie o OpenCode após alterar qualquer configuração MCP. Os servidores são processos de sistema operacional separados iniciados pelo host via canais stdio.

---

## Allowlists de Permissões por Agente

Cada arquivo canônico em `src/agents/*.md` declara, em `mcp_tools`, quais ferramentas MCP aquele agente pode usar. Para cada servidor do Pantheon, a declaração bloqueia o coringa primeiro e depois libera apenas as ferramentas nomeadas. Um servidor omitido é negado para aquele agente; servidores MCP externos do usuário não são alterados.

| Agente | Recursos | Code-mode | Memory | Persistence | Vision |
|---|---|---|---|---|---|
| **zeus** | all | — | search | context_save, context_get | describe |
| **athena** | all | — | search, code_query, code_neighbors | — | — |
| **apollo** | all | — | search, code_query, code_neighbors | — | — |
| **brontes** | all | execute script | search | — | — |
| **aphrodite** | all | execute script | search | — | describe/OCR/analyze |
| **demeter** | all | execute script | search | — | — |
| **themis** | all | — | search | — | — |
| **iris** | all | execute script | ferramentas explícitas de escrita | — | — |

**Regras:**
- `all` permite todas as ferramentas daquele servidor específico.
- Uma lista permite apenas as ferramentas declaradas; lista vazia nega o acesso.
- Um servidor omitido nos metadados do agente é negado por padrão.
- No OpenCode 2.x, o host avalia regras na lista `permissions` cuja ação é `<servidor>_*` com efeito `deny`/`allow`.

---

## Exposição de skills via MCP

O OpenCode v2.6 descobre skills de servidores MCP conectados e as expõe como
`<server>:<skill>`, onde `<server>` é a chave no config `mcp` (por exemplo
`pantheon-resources:tdd-with-agents`). A bridge Node anuncia a extensão opt-in
`io.modelcontextprotocol/skills` (`skills/list`, `skills/get` e leitura dos
recursos da skill) para `pantheon-resources` (e `--server all`) quando
`PANTHEON_MCP_SKILLS=1` está definido no ambiente do servidor. Sem a flag o
handshake de initialize permanece inalterado e nenhum método de skills é anunciado.

`pantheon://skills` continua como fallback manual e é sempre registrado; a
descoberta pelo host é aditiva. Skills via MCP seguem as permissões de skill e
as regras de aprovação/versão do host, não o `mcp_tools` (que autoriza apenas
ferramentas MCP). O acesso a `pantheon://skills` permanece sob as concessões de
`pantheon-resources` acima. Evidência do contrato em
`.pantheon/reports/mcp-skills-contract-2026-12-17.md`.

---

## Detalhamento dos 5 Servidores

### 1. `pantheon-resources`
Servidor somente-leitura que expõe metadados e esquemas do Pantheon via URIs `pantheon://`:
- `pantheon://framework/capabilities` — Capacidades e papéis dos 8 agentes canônicos.
- `pantheon://templates/athena-plan` — Template do plano Deepwork.
- `pantheon://templates/themis-report` — Formato do veredito de auditoria.
- `pantheon://memory-bank/{file}` — Leitura sob demanda dos arquivos em `.pantheon/memory-bank/`.

### 2. `pantheon-code-mode`
Ambiente para execução segura e confinada de scripts de alto volume (reduz consumo de tokens ao processar grandes massas de dados via scripts isolados).
- `execute_script` — Executa código Python ou Node.js em processo filho com timeout configurável.
- `approve_manifest` — Registra hashes de scripts aprovados.

### 3. `pantheon-memory`
Banco SQLite local (`memory.db`) com indexação FTS5 e busca BM25 por palavras-chave:
- `memory_store` — Armazena fatos, decisões ou regras do projeto (com limite de 64 KiB por entrada).
- `memory_search` — Busca léxica por termos-chave.
- `code_query` e `code_neighbors` — Consultas estruturadas de código para `@athena` e `@apollo`.

### 4. `pantheon-persistence`
Lida com dados efêmeros da sessão atual:
- `context_save` e `context_get` — Checkpoints de estado entre fases do Deepwork.
- `goal_create`, `goal_get`, `goal_update` e `goal_done` — Metas manuais, para outros clientes MCP e para ler metas antigas. No OpenCode, use o `/goal`.

### 5. `pantheon-vision`
Servidor de visão local que realiza análise e extração de informações de imagens e capturas de tela:
- `vision_describe` — Descrição estruturada de interfaces e gráficos.
- `vision_ocr` — Extração de texto de telas e diagramas.
- `vision_analyze` — Mapeamento de componentes e hierarquia visual para o `@aphrodite`.
