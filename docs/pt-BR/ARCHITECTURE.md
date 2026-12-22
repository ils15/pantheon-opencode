# Arquitetura do Pantheon

> 🇺🇸 **English version available:** [Read in English](../ARCHITECTURE.md)

**Público-alvo:** Desenvolvedores estendendo o Pantheon e qualquer pessoa que queira entender como as peças se encaixam. O guia de instalação está em [Instalação](INSTALLATION.md); os comportamentos do usuário no OpenCode 2.x estão documentados em [OpenCode 2.x](../opencode.md).

---

## Fluxo de Agentes

O Pantheon substitui o loop tradicional de agente único por uma arquitetura com um **condutor (orquestrador)** e **especialistas**.

```mermaid
flowchart TD
    User(["👤 Demanda do Usuário"]) --> Zeus["⚡ Zeus (Orquestrador)"]

    Zeus -->|"Planejamento"| Athena["🏛️ Athena (Plano)"]
    Zeus -->|"Descoberta & Varredura"| Apollo["🔍 Apollo (Batedor)"]
    Zeus -->|"Git / PRs no GitHub"| Iris["🌈 Iris (GitHub)"]

    Athena -.->|"Plano Estruturado Aprovado"| Zeus
    Zeus -->|"Implementação"| Specialists

    subgraph Specialists["🛠️ Especialistas de Implementação"]
        Brontes["✉️ Brontes (Backend)"]
        Aphrodite["🎨 Aphrodite (Frontend)"]
        Demeter["🌾 Demeter (Banco de Dados)"]
        Ephemeral["🧩 Workers Efêmeros (hotfix, infra-ci, ai-pipeline, observability, memory-adr)"]
    end

    Specialists -->|"Mudanças Materiais e Sensíveis"| Themis["⚖️ Themis (Revisão & Auditoria)"]
    Themis -->|"Veredito PASS"| Zeus
    Zeus -->|"Entrega & Telemetria"| User
```

O `@zeus` orquestra, mas **nunca implementa diretamente**. Ele encaminha trabalhos delimitados para um especialista e aciona planejamento, descoberta, trabalho paralelo e auditoria conforme o escopo e o risco demandam. O comando `/pantheon-deepwork` é o fluxo de trabalho com checkpoints para demandas pesadas em múltiplas fases. Os arquivos canônicos dos agentes residem em `src/agents/*.md`; a [Matriz de Agentes](AGENT-CAPABILITY-MATRIX.md) indexa cada um deles.

Os portões de qualidade são qualitativos, não limiares cegos de linhas/arquivos: trabalho autocontido permanece inline; uma tarefa delimitada vai para um especialista; frentes independentes podem utilizar despachos raiz separados. A `@themis` audita mudanças materiais e sensíveis — autenticação, segurança, esquemas/banco de dados e qualquer coisa que altere comportamentos de forma ampla. Veja [Permissões, Portões & Delegação](../PERMISSIONS-QUALITY-DELEGATION.md).

---

## Mecânica de Delegação

O Pantheon delega através do motor nativo de sessões filhas do host. A ferramenta chamável é `subagent` no runtime raiz reportado; a documentação do host/API chama esse mesmo mecanismo de `task()`. A disponibilidade de ferramentas, opções de execução em segundo plano e observabilidade de conclusão são propriedades do runtime ativo, não do Pantheon. A antiga ferramenta `pantheon_delegate` e seu motor legado foram removidos na versão 2.0.

Todo despacho raiz carrega um **briefing de handoff conciso**: objetivo/resultado esperado, escopo delimitado, critérios de aceite, apenas as entradas relevantes, restrições e portões de segurança, formato do entregável e verificação. Nunca copie conversas inteiras ou histórico não relacionado.

Os contratos de retorno são específicos por papel:

| Chamador | Formato de Retorno |
|---|---|
| Agente de Implementação | `## subtask_summary` com arquivos modificados, resumo, testes e eventuais impedimentos |
| Investigação (`apollo`) | Achados estruturados: tópicos, caminhos com números de linha, snippets ≤ 3 linhas |
| Planejador (`athena`) | O plano completo em Markdown/JSON, nunca apenas um resumo ou ponteiro |
| Especialista de Conselho | `## specialist_response` |

Trabalhos delegados recebem no máximo **uma** nova tentativa após falha transiente inicial. Quando nenhuma ferramenta de status/conclusão é exposta, prefira despacho síncrono ou aguarde a notificação do host; não presuma polling, cancelamento ou recuperação baseada em quadro.

No OpenCode 2.x, o plugin impõe adicionalmente uma matriz chamador/alvo para requisições `subagent` gerenciadas pelo Pantheon quando o host expõe `ctx.permission.hook`. Ele valida os identificadores de sessão, mensagem e chamada de ferramenta de um registro de curta duração de `tool.execute.before`, exigindo que a sessão do host não tenha `parentID`. Origens ausentes, expiradas ou incompatíveis falham fechadas (*fail-closed*). Se o hook não estiver disponível, as permissões do host mantêm o controle. A matriz está documentada em [Permissões, Portões & Delegação](../PERMISSIONS-QUALITY-DELEGATION.md).

---

## O que o Plugin Registra

Existe uma geração única: a linha de plugins V1 foi removida no 2.0, e a superfície abaixo é a única ativa.

O plugin é registrado sob a chave plural `plugins` (via
`opencode plugin add pantheon-opencode` ou `<installed>/src/plugin`). O bundle
`src/plugin/index.js` é compilado a partir de `src/plugin.ts` e registra **26
ferramentas nativas em TypeScript** (`src/pantheon/`), dispensando runtime Python:

- **Edição, custo, modelo e roteamento:** `hashline_edit`, `pantheon_cost`,
  `pantheon_model`, `pantheon_local_decision` (somente Zeus) e `shell`.
- **Memória FTS5, checkpoints e metas (`native-memory-tools.ts`, compartilhado
  entre worktrees Git):** `memory_store`, `memory_recall`, `memory_search`,
  `memory_forget`, `memory_stats`, `context_save`, `context_get`, `goal_create`,
  `goal_get`, `goal_update` e `goal_done`.
- **Codemap, Step-Ledger e orquestração:** `code_index`, `code_query`,
  `code_neighbors` (com poda automática de arquivos removidos),
  `pantheon_step_ledger`, `pantheon_deepwork`, `pantheon_agent_forge` e
  `pantheon_skill_search`.
- **Ferramentas dependentes do host:**
  - `vision_describe` — adicionada quando `ctx.model.list` está disponível (`src/pantheon/native-vision.ts`).
  - `pantheon_bounded_read` — adicionada quando o hook `tool.execute.before` e
    as APIs de permissão/sessão estão expostas (`src/pantheon/bounded-read.ts`;
    apenas sessões raiz do Zeus).
  - As ferramentas nativas `todowrite`/`todoread` do host são preservadas quando
    já registradas para manter o painel nativo de Todo funcionando.

O plugin também conecta cinco inscrições de eventos (`session.created`, `session.idle`, `session.deleted`, `session.error`, `session.compacted`), hooks de sessão (`prompt`, `context`, `compaction`), um hook `execute.before` que aplica modo somente-leitura (o mesmo manipulador impede o orquestrador de ler diretamente códigos-fonte, testes e scripts com `read`/`glob`/`grep`), e uma cadeia `execute.after` (`task-result-guard` → `context-sandbox` → `read-enhancer` → formatador + auditoria de delegação).

```mermaid
sequenceDiagram
    autonumber
    participant Host as OpenCode 2.x Host
    participant Plugin as Pantheon Plugin
    participant Guard as Execute Guards
    participant Agent as Especialista

    Host->>Plugin: tool.execute.before
    Plugin->>Guard: Guardião Read-Only (impede Zeus de ler fontes/testes diretamente)
    Guard-->>Host: Allow / Deny
    Host->>Agent: Executa ferramenta ou subagente
    Agent-->>Host: Retorna saída bruta da ferramenta
    Host->>Plugin: tool.execute.after
    Plugin->>Guard: task-result-guard → context-sandbox → read-enhancer
    Guard-->>Host: Resultado limpo, delimitado e enriquecido
```

---

## Modelo de Configuração

O Pantheon não distribui instalador e não faz geração em runtime: o pacote é carregado como plugin do OpenCode, e o host lê a própria configuração. O que o plugin acrescenta à configuração é **limpeza, não autoria**.

- O `opencode.json` / `opencode.jsonc` e a ordem de mesclagem pertencem ao host; veja [Compatibilidade](../COMPATIBILITY.md#config-registration-and-the-hosts-config-merge).
- A migração única de legados inspeciona os diretórios de configuração e remove sobras do Pantheon que consegue identificar: entrada singular `plugin`, entradas MCP Python antigas, diretórios copiados da TUI e arquivos copiados de agentes/comandos/skills da instalação por cópia aposentada. Ela nunca escreve agentes, skills ou entradas MCP.
- Entradas de plugins e MCPs de terceiros são estritamente preservadas e nunca convertidas.

O pacote expõe o plugin como a exportação importável `pantheon-opencode/plugin`; o subcaminho `pantheon-opencode/local-decision-router` é a fonte TypeScript do roteador de decisões. Não há exportação de ponte e não há segundo contrato: o plugin opera de forma independente com degradação graciosa.

---

## Lojas de Memória e Contexto

O Pantheon possui três lojas independentes, documentadas em [Memória](../MEMORY.md):

1. `pantheon-memory` — Banco SQLite persistente com busca léxica por palavras-chave FTS5/BM25.
2. `pantheon-persistence` — Checkpoints de sessão e metas manuais de sessão.
3. `.pantheon/memory-bank/` — Arquivos do projeto revisados por humanos, lidos sob demanda.

Elas não são sincronizadas automaticamente. A disponibilidade das ferramentas MCP depende das permissões do agente ativo; namespaces são filtros organizacionais, não fronteiras de controle de acesso.

---

## Servidores MCP (Pontos de Entrada)

Cinco servidores locais stdio em Python acompanham o pacote. Cada ponto de entrada é um script real, não um `server.py` compartilhado:

| Servidor | Ponto de Entrada | Ferramentas | Recursos |
|---|---|---|---|
| `pantheon-resources` | `scripts/mcp_resources.py` | — | 4 estáticos + 6 templates |
| `pantheon-code-mode` | `scripts/code_mode.py` | 2 | 1 estático + 1 template |
| `pantheon-memory` | `scripts/memory_mcp.py` | 9 | — |
| `pantheon-persistence` | `scripts/mcp_persistence.py` | 6 | — |
| `pantheon-vision` | `src/mcp/pantheon_vision.py` | 3 | — |

Os pontos de entrada foram renomeados para longe do token compartilhado `*_server.py`; o mapa de nome antigo → atual é `MCP_ENTRYPOINT_RENAMES` em `scripts/install/config-migration.mjs:521`. O Pantheon **não** registra esses servidores: nenhum código do plugin escreve configuração `mcp` e o antigo helper `install-mcp.mjs` não existe mais, então o registro é manual. Configuração, allowlists e o caminho manual estão em [Servidores MCP](../MCP.md).

---

## Princípios de Design

- **Uma única casa para cada fato:** A matriz de suporte, a mecânica de configuração, o processo de release e as evidências de benchmark vivem cada um em exatamente uma página.
- **Configuração mais um runtime enxuto:** O comportamento dos agentes vive em Markdown (`src/agents/*.md`, `src/instructions/*.instructions.md`, `src/skills/*/SKILL.md`); o plugin instalado fornece a orquestração, ferramentas e guardiões.
- **Fail-closed em identidade e permissões; fail-open em apresentação:** Uma origem de permissão malformada nega a delegação. Um payload de compactação malformado mantém o array de mensagens inalterado.

A proposta de evolução, com maturidade, alternativas e roteiro, está em [Evolução da arquitetura](design/evolucao-arquitetura.md).
