# 🏛️ Bem-vindo à Wiki do Pantheon

> **Pantheon** é um framework de orquestração multi-agente nativo para o **OpenCode 2.x**: agentes especializados, skills canônicas, ferramentas TypeScript nativas, `/pantheon-cockpit` e uma TUI completa no terminal e Desktop.

---

## 🧭 Navegação Rápida

| Página da Wiki | Descrição |
|---|---|
| [Tour Visual: TUI, Settings & Artefatos](TUI-and-Artifacts.md) | Prints reais do `/pantheon-settings`, `/pantheon-artifacts`, `/pantheon-cockpit` e da barra lateral |
| [Matriz de Agentes](Agent-Matrix.md) | Quem é quem no Olimpo: permissões, ferramentas e papéis dos agentes |
| [Guia do Deepwork](Deepwork-Guide.md) | Planejamento arquitetural em JSON, DAGs Mermaid, step ledger e `/pantheon-artifacts` |
| [Pantheon Vision](Pantheon-Vision.md) | Como colar imagens e configurar o modelo de visão sem poluir o chat |
| [Perguntas Frequentes (FAQ)](FAQ.md) | Instalação nativa, atualização sem lixo legado, worktrees e Windows/WSL2 |

> 📖 **Documentação Completa:** [Mapa em Português](../docs/pt-BR/index.md) · [English Docs](../docs/index.md) · [Site GitHub Pages](https://ils15.github.io/pantheon-opencode/)

---

## ⚡ Início Rápido em 3 Passos

```bash
# 1. Instale o plugin nativo no OpenCode 2.x (zero arquivos copiados, funciona em qualquer pasta)
opencode plugin add pantheon-opencode

# 2. Inicie o OpenCode com a TUI
opencode

# 3. Explore os comandos ou dispare sua primeira tarefa
/pantheon-settings
```

![Tela inicial do OpenCode com o Pantheon](../docs/assets/tui/home-status.png)

---

## 💬 Paleta de Comandos & Sidebar ao Vivo

Digite `/pantheon` no compositor (ou pressione `Ctrl+P`) para acessar ajustes, novidades, inspeção de artefatos, despacho de subagentes e governança:

![Autocomplete de comandos /pantheon](../docs/assets/tui/commands-autocomplete.png)

Durante a execução, a barra lateral exibe contexto, uso de cache, ferramentas, a equipe trabalhando agora e as tarefas:

![Barra lateral](../docs/assets/screens/terminal-sidebar.pt-BR.png)

---

## 👥 Arquitetura dos Especialistas

```mermaid
flowchart TD
    Zeus["⚡ @zeus (Orquestrador)"]
    Athena["🏛️ @athena (Planejamento)"]
    Apollo["🔍 @apollo (Investigação Read-Only)"]
    Iris["🌈 @iris (Git & Releases)"]
    Brontes["✉️ @brontes (Backend TDD)"]
    Aphrodite["🎨 @aphrodite (Frontend UX)"]
    Demeter["🌾 @demeter (Database SQL)"]
    Ephemeral["🧩 Workers Efêmeros (hotfix, infra-ci, ai-pipeline, observability, geospatial, memory-adr, memory-consolidate)"]
    Themis["⚖️ @themis (Auditora & Qualidade)"]

    Zeus --> Athena
    Zeus --> Iris
    Athena --> Apollo
    Zeus --> Brontes & Aphrodite & Demeter & Ephemeral
    Brontes & Aphrodite & Demeter --> Themis
```
