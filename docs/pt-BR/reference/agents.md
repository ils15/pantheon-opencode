# Agentes e permissões

O que cada agente pode fazer se você não mudar nada. As suas `permissions` no OpenCode valem mais que esta tabela.

| Agente | Edita arquivos | Roda comandos | Pergunta a você | Chama outros |
|---|---|---|---|---|
| `@zeus` | Sim | Sim | Sim | Todos |
| `@athena` | Não | Não | Sim | `@apollo` |
| `@apollo` | Não | Não | Não | Não |
| `@brontes` | Sim | Sim | Sim | `@apollo` |
| `@aphrodite` | Sim | Sim | Sim | Não |
| `@demeter` | Sim | Sim | Sim | Não |
| `@themis` | Não | Só conferências | Sim | Não |
| `@iris` | Só `.pantheon/` e `docs/adr/` | `git`, `gh` e comandos que leem | Sim | Não |

"Pergunta a você" e "Chama outros" valem quando você fala direto com o agente. Chamado por outro agente, nenhum deles faz isso: ele devolve a pergunta a quem o chamou.

`@apollo` só trabalha quando outro agente o chama ou quando você escreve `@apollo` na mensagem. Os outros também podem conduzir uma conversa.

## Quando você fala com um agente que não é do Pantheon

| Quem conduz a conversa | Quem ele pode iniciar |
|---|---|
| O `build` do OpenCode, ou um agente seu que edita arquivos | Todos os especialistas, os agentes do seu projeto e os trabalhadores temporários, menos `@zeus` |
| O `plan` do OpenCode, ou um agente seu com `edit` negado nas regras | Só `@apollo`, que lê |
| Qualquer agente chamado por outro | Ninguém |

As suas regras de `subagent` continuam valendo: `{ "action": "subagent", "resource": "demeter", "effect": "deny" }` impede que `@demeter` seja iniciada.

## Os arquivos em que cada construtor costuma mexer

| Agente | Pastas |
|---|---|
| `@zeus`, `@brontes` | `src/`, `scripts/`, `tests/` |
| `@aphrodite` | `src/`, `tests/`, `docs/ui/` |
| `@demeter` | `src/`, `tests/`, `docs/data/` e as pastas de migração: `migrations/`, `alembic/`, `prisma/`, `drizzle/` |

Essa lista orienta o agente. O que bloqueia uma edição é a tabela de cima e, no trabalho em paralelo, a lista de arquivos de cada um.

## Modelos sugeridos

Cada agente vem com uma sugestão, usada só se você não escolher nada no OpenCode. Veja [Modelos e custo](../guides/models-and-cost.md).

## Mudar uma permissão

```json
{
  "agents": {
    "themis": {
      "permissions": [{ "action": "shell", "resource": "npm run format", "effect": "allow" }]
    }
  }
}
```

| Campo | Valores |
|---|---|
| `action` | `edit`, `shell`, `webfetch`, `subagent` ou o nome de uma ferramenta |
| `resource` | Um arquivo, um comando ou um padrão com `*` |
| `effect` | `allow`, `ask` ou `deny` |
