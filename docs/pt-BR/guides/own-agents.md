# Criar seu próprio agente

Se o seu projeto tem um canto com regras próprias, crie um especialista para ele. É um arquivo de texto no repositório, então o time inteiro recebe.

```text
/pantheon-forge
```

O Pantheon olha seu `package.json`, `pyproject.toml`, `Cargo.toml` ou `go.mod`, sugere o que pode ser útil e pergunta antes de criar.

Você também pode pedir exatamente o que quer:

```text
@zeus Crie um agente chamado payments para src/billing/. Ele conhece Stripe, nunca edita migrações antigas, e o comando de teste dele é "npm test -- billing".
```

## O que ele cria

Um arquivo como `.opencode/agents/payments.md`:

```markdown
---
name: payments
description: "Especialista em cobrança: Stripe, faturas e estornos em src/billing/."
mode: subagent
temperature: 0.2
permission:
  read: allow
  edit: allow
  bash: allow
---

Você cuida de src/billing/.

- Valores são sempre centavos inteiros.
- Nunca edite uma migração que já rodou.
- Teste com: npm test -- billing
```

Feche e abra o OpenCode, e chame com `@payments`.

## Escreva um bom

- **Um assunto só.** "Pagamentos" funciona. "Full-stack sênior" é o que você já tem.
- **Regras que o código não mostra.** O agente sabe ler o código. Não adivinha que os valores estão em centavos.
- **Um comando de teste de segundos.** Ele vai rodar muitas vezes.
- **Um limite.** Para um agente que só lê, ponha `edit` e `bash` como `deny`.

## Precisa mesmo de um?

| Você quer | Use |
|---|---|
| Uma regra para todos os agentes | O `AGENTS.md` do projeto |
| Uma receita usada de vez em quando | Uma [skill](../reference/skills.md) |
| Alguém que trabalha muito em um canto, com regras próprias | Um agente |

Para remover, apague o arquivo.
