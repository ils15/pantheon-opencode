# Skills

Uma skill é uma receita em texto que o agente abre só quando o trabalho pede. Assim ela não ocupa espaço em toda conversa.

Você não precisa chamar: o agente escolhe. Para insistir, diga o nome:

```text
@brontes Use a skill tdd-with-agents para corrigir o total do carrinho.
```

| Skill | Para quê |
|---|---|
| `agent-coordination` | Dividir trabalho entre agentes e saber quando parar |
| `agent-forge` | Criar um agente novo |
| `artifact-management` | Escrever planos, relatórios e decisões |
| `clonedeps` | Ler o código-fonte de uma biblioteca que você usa |
| `code-review-checklist` | Revisar qualidade e segurança |
| `codemap` | Fazer um mapa do repositório |
| `council-agora` | Conduzir o conselho |
| `git-workflow-and-versioning` | Commits pequenos, um assunto cada |
| `instruction-forge` | Escrever `AGENTS.md`, agentes e skills |
| `memory-bank` | Organizar a memória do projeto |
| `prompt-refinery` | Transformar um pedido vago em um claro |
| `reflect` | Transformar um problema que se repete em regra nova |
| `simplify` | Simplificar o código sem mudar o que ele faz |
| `spec-driven-development` | Decidir o que construir e como provar, antes do código |
| `tdd-with-agents` | Teste primeiro, e só os testes que importam |
| `visual-review-pipeline` | Conferir uma tela com capturas |
| `worktrees` | Cópias separadas do projeto |

## Acrescente a sua

Crie `.opencode/skills/<nome>/SKILL.md` no projeto:

```markdown
---
name: release-notes
description: "Escreve as notas de versão deste projeto. Use quando pedirem uma release."
---

1. Liste os pull requests que entraram desde a última tag.
2. Agrupe em Novo, Mudou e Corrigido.
3. Uma linha cada, nas palavras de quem lê.
```

A `description` decide quando ela é aberta, então diga quando usar.

Você também pode pedir que `@zeus` procure uma que já exista. Ele mostra de onde ela veio, e instalar fica com você.
