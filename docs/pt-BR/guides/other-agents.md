# Usar a partir de outro agente

Um agente que vive fora do OpenCode, ou um script seu, pode entregar um trabalho ao Pantheon. Basta conseguir rodar um comando.

```bash
PANTHEON_NON_INTERACTIVE=1 opencode run --standalone --format json --auto \
  --agent brontes "Corrija a repetição em src/queue.ts. Mantenha as funções públicas. Pronto quando 'node --test tests/queue.test.ts' passar."
```

| Parte | Por quê |
|---|---|
| `PANTHEON_NON_INTERACTIVE=1` | Não há ninguém para responder. O que precisa de aprovação falha na hora, em vez de esperar. |
| `--standalone` | Faz a variável acima valer. Sem ele, o comando usa um OpenCode que já está aberto. |
| `--agent brontes` | Escolhe o agente. Aqui, `@brontes` dentro do texto é só texto. |
| `--auto` | Aceita toda permissão que você não negou. |

> [!WARNING]
> `--auto` aceita tudo mesmo. Antes, escreva no `opencode.jsonc` uma regra `deny` para o que nunca pode rodar sozinho.

## Leia a resposta

Cada linha da saída é um objeto JSON:

| `type` | O que ler |
|---|---|
| `text` | `part.text`, a resposta |
| `step_finish` | `part.tokens` e `part.cost` |
| `error` | `error.message` |

O código de saída `0` diz que a conversa terminou, não que o trabalho está certo. Confira com `git diff` e rode os testes. Para continuar com o mesmo contexto, acrescente `--session <sessionID>`, que vem em toda linha.

## Só consultar, sem usar modelo

O Pantheon também responde por MCP, o formato que agentes usam para falar com ferramentas. Assim dá para usar o índice do código e a memória do projeto:

```bash
PANTHEON_PROJECT=/home/eu/meu-projeto pantheon-mcp --server all
```

Dê ao agente de fora uma lista curta de ferramentas. `all` também inclui rodar scripts.

## Instruções prontas

- **Para qualquer agente:** a pasta [`integrations/pantheon-opencode`](https://github.com/ils15/pantheon-opencode/tree/main/integrations/pantheon-opencode) tem um `SKILL.md`. Copie para onde seu agente lê skills.
- **Para o Hermes Agent,** da Nous Research, em um servidor sempre ligado: veja o [guia completo](../../guides/hermes-integration.md) (em inglês).

## Se der errado

| O que aparece | O que fazer |
|---|---|
| Outro agente respondeu | Escolha com `--agent`, e não dentro do texto. |
| Trava esperando aprovação | A variável não chegou ao OpenCode. Use `--standalone`. |
| `[non-interactive] approval required` | Essa etapa precisa de uma pessoa. Faça com o OpenCode aberto. |
| Um script é recusado | Não foi aprovado, ou mudou depois disso. Revise e aprove de novo. |

## Quando vale a pena

Entregue o trabalho que pede ler o projeto, mudar e testar. O que seu agente resolve sozinho em uma edição custa mais para passar adiante do que para fazer.
