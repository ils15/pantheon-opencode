![Pantheon — Orquestração Multiagente para o OpenCode](docs/assets/brand/pantheon-banner.png)

# Pantheon

> **Código com múltiplos agentes, sem complicação.**

**Um plugin de orquestração multiagente para o OpenCode** que leva um pedido do plano até o código testado e revisado com 8 papéis especializados, TDD obrigatório e portões explícitos de aprovação humana — sem abrir mão do controle do repositório.

[English](README.md) · [Portal de Docs](https://ils15.github.io/pantheon-opencode/pt-BR/) · [Glossário](docs/pt-BR/reference/glossary.md) · [Repositório](https://github.com/ils15/pantheon-opencode) · [Licença MIT](LICENSE)

[![Licença](https://img.shields.io/badge/licen%C3%A7a-MIT-blue)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A526.3.0-339933)](package.json)
[![OpenCode](https://img.shields.io/badge/opencode-2.x-black)](https://opencode.ai/)
[![Docs](https://img.shields.io/badge/docs-portal-indigo)](https://ils15.github.io/pantheon-opencode/pt-BR/)

---

## 1. O que é o Pantheon?

O Pantheon é um plugin nativo para o **OpenCode 2.x** (TUI no terminal e OpenCode Desktop). Em vez de pedir a um único prompt sobrecarregado que planeje, escreva, teste e revise tudo ao mesmo tempo, o Pantheon coordena uma equipe com papéis bem definidos, checagens de segurança integradas e painéis visuais ao vivo.

## 2. Que problema ele resolve?

Quando um único agente de IA planeja, edita, roda testes e declara que terminou na mesma janela de contexto, testes são pulados, regressões passam despercebidas e mudanças ficam difíceis de auditar. O Pantheon separa **planejamento**, **implementação** e **auditoria independente** para que nada seja concluído sem provas reais e sua aprovação.

## 3. Por que usar? (Agente Único vs. Equipe Orquestrada)

| Dimensão | Agente Único | Equipe Orquestrada Pantheon |
|---|---|---|
| **Contexto & Foco** | Um único prompt acumula arquitetura, código e logs até estourar. | Cada especialista recebe um escopo delimitado; exploradores leem sem editar. |
| **Qualidade & Testes** | Costuma pular testes ou alterar asserções para passar. | Construtor escreve testes que falham primeiro (TDD); Revisora audita em modo leitura. |
| **Controle & Segurança** | Edições soltas e suposições silenciosas. | Portões interativos (`question`), Filtro de Risco (J1) e pontos de restauração no Git. |
| **Visibilidade** | Apenas histórico linear do chat. | TUI ao vivo (`Cockpit`, `Tarefas`, `Docs & Planos`) e Pantheon Cockpit de 6 abas no Desktop. |
| **Edições Pequenas** | Rápido para ajustes de 1 arquivo. | Ajustes simples e claros pulam o planejamento automaticamente e verificam em segundos. |

## 4. Como funciona?

```mermaid
flowchart LR
    Voce(["👤 Você"]) -->|"Pedido"| Coord["⚡ Coordenador (Zeus)"]
    Coord -->|"Claro e delimitado"| Build["🛠️ Construtor (Brontes)"]
    Coord -->|"Tarefa complexa"| Plan["🏛️ Arquiteta (Athena)"]
    Plan -->|"Pesquisa somente leitura"| Explore["🔍 Explorador (Apollo)"]
    Plan -.->|"Portão de aprovação"| Voce
    Coord -->|"Frentes em paralelo"| Build
    Build -->|"Auditoria independente"| Review["⚖️ Revisora (Themis)"]
    Review -->|"Entrega verificada"| Voce
```

### Os 8 Papéis Canônicos

| Papel (Agente) | Responsabilidade |
|---|---|
| **Coordenador (`@zeus`)** | Roteia o trabalho por risco e escopo, abre portões de aprovação e entrega resultados verificados. |
| **Arquiteta (`@athena`)** | Desenha planos em fases, grafos de dependências e critérios de aceite. |
| **Explorador (`@apollo`)** | Batedor somente leitura que mapeia arquivos e fluxos sem alterar o código. |
| **Construtor (`@brontes`)** | Implementa backend, APIs e infraestrutura em TDD (`RED → GREEN → REFACTOR`). |
| **UI/UX (`@aphrodite`)** | Constrói componentes visuais acessíveis, layouts e estilos. |
| **Dados (`@demeter`)** | Cuida de schemas de banco, migrações, queries e pipelines de dados. |
| **Custódia (`@iris`)** | Gerencia fluxos no GitHub, releases e memória persistente do projeto. |
| **Revisora (`@themis`)** | Auditora independente somente leitura que verifica testes, lint e segurança. |

> Precisa de ajuda paralela temporária? O Pantheon também cria subagentes temporários de tarefa única (`Execuções & Subagentes`) em worktrees Git isoladas (compartilhando `.pantheon/memory` por padrão; use `PANTHEON_ISOLATE_WORKTREE_MEMORY=1` para isolar).

[Modelos por agente](docs/ROUTE-VALIDATION.md) — use a ação `catalog` da ferramenta `pantheon_model` para consultar modelos locais, de gateways e de serviços comerciais disponíveis no catálogo do OpenCode. Cada projeto pode escolher IDs novos sem atualizar o Pantheon.

### Superfícies Visuais (TUI & OpenCode Desktop)

- **TUI no Terminal:** barra lateral ao vivo (`Contexto`, `Tarefas`, `Subagentes (Dispatch)`), **Mission Control Cockpit** (`/pantheon-cockpit` · *Visão Geral*, *Equipe*, *Segurança & Passos*), **Docs & Planos** em tela cheia (`/pantheon-artifacts`), **Tarefas** interativas (`/pantheon-todo`) e `/pantheon-settings` (o **toolset nativo**, listado em **Sobre**).
- **OpenCode Desktop:** botão **Pantheon** na barra superior, indicador de status ao vivo, página de Configurações e **Pantheon Cockpit** de 6 abas (*Equipe & Fluxo*, *Mural da Equipe*, *Execuções & Subagentes*, *Segurança & Passos*, *Docs & Planos*, *Config & Custos*).

![Cockpit Desktop do Pantheon — Equipe & Fluxo](docs/assets/gui/cockpit-team.png)

![Cockpit Desktop do Pantheon — Execuções & Subagentes](docs/assets/gui/cockpit-runs.png)

| TUI no Terminal | Leitor de Docs & Planos no Desktop |
|---|---|
| ![Visão Geral do Cockpit TUI](docs/assets/tui/cockpit-overview.png) | ![Leitor de Artefatos no Desktop](docs/assets/gui/artifact-reader.png) |

![Leitor de Docs & Planos na TUI](docs/assets/tui/artifacts-reader.png)

## 5. Como começar (3 passos)

Requisitos: [OpenCode](https://opencode.ai/docs/) **2.x** e Node.js **≥ 26.3.0** ([compatibilidade](docs/pt-BR/COMPATIBILITY.md)).

1. **Instale como plugin nativo do OpenCode** (zero arquivos copiados, funciona em qualquer pasta):
   ```bash
   opencode plugin add pantheon-opencode
   ```
2. **Inicie o OpenCode** (atualizações usam `opencode plugin update pantheon-opencode` ou `/pantheon-settings` → **Atualizações**):
   ```bash
   opencode
   ```
3. **Despache sua primeira tarefa** no chat:
   ```text
   @zeus Adicione exportação CSV ao endpoint de relatórios com testes unitários
   /pantheon-deepwork "Implemente o fluxo de autenticação OAuth2 PKCE"
   ```

> **Primeira vez com os termos do Pantheon?** Leia o [Glossário em Linguagem Simples](docs/pt-BR/reference/glossary.md) — ele traduz cada termo da interface (`Deepwork`, `Mural da Equipe`, `Etapas das Tarefas`, `Segurança & Passos`, `Docs & Planos`, `Filtro de Risco (J1)`) para português direto.

---

## Estrutura

```text
src/agents/       8 definições canônicas de agentes (roster.json + build-roster)
src/pantheon/     tools nativas TypeScript, Especialistas Sob Medida, Etapas, memória FTS5, codemap
src/skills/       26 skills carregadas sob demanda
src/mcp/          ponte MCP nativa em Node.js (pantheon-mcp-server.mjs)
src/plugins/      plugin do OpenCode + TUI de alta densidade e Cockpit Desktop
scripts/          build, doctor, test-slice, ferramental de release
docs/             portal de documentação bilíngue (EN & pt-BR)
examples/         projetos de referência executáveis
tests/            suítes de teste em Node e TypeScript
```

## Documentação

| Comece por | Aprofunde |
|---|---|
| [Portal de docs](https://ils15.github.io/pantheon-opencode/pt-BR/) | [Arquitetura](docs/pt-BR/ARCHITECTURE.md) |
| [Glossário em Linguagem Simples](docs/pt-BR/reference/glossary.md) | [Visão geral e roteamento](docs/OVERVIEW.md) |
| [Início rápido](docs/pt-BR/QUICKSTART.md) | [Modos de execução](docs/guides/execution-modes.md) |
| [Instalação](docs/pt-BR/INSTALLATION.md) | [Matriz de capacidade dos agentes](docs/pt-BR/AGENT-CAPABILITY-MATRIX.md) |
| [Primeiro projeto ponta a ponta](docs/pt-BR/guides/first-project.md) | [Permissões, gates e delegação](docs/PERMISSIONS-QUALITY-DELEGATION.md) |
| [Configurações e janela TUI](docs/pt-BR/SETTINGS.md) | [Docs & Planos (`/pantheon-artifacts`)](docs/pt-BR/ARTIFACTS.md) |
| [Livro de Receitas (Cookbook)](docs/pt-BR/guides/cookbook.md) | [Destaques de versões](docs/releases/highlights.md) |
| [Usar a partir de um agente externo](docs/pt-BR/guides/external-agents.md) | [Integração com Hermes Agent](docs/guides/hermes-integration.md) |
| [CHANGELOG](CHANGELOG.md) | [Como Contribuir](CONTRIBUTING.md) |

Exemplos executáveis: [dashboard SaaS](examples/saas-dashboard/) e [CLI de saúde do repositório](examples/cli-tool/).

## Licença

MIT — veja [LICENSE](LICENSE). Citação via DOI de conceito Zenodo [10.5281/zenodo.22650136](https://doi.org/10.5281/zenodo.22650136) ([CITATION.cff](CITATION.cff)).
