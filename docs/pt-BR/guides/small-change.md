# Uma mudança pequena

Para um trabalho pequeno e claro, peça a `@zeus`: ele mesmo faz, sem plano nem reunião.

## Ou chame um especialista

Quando você sabe a área, um especialista começa com menos texto que `@zeus`, e com as skills daquela área. Ninguém revisa a mudança se você não pedir.

| Você quer mudar | Chame |
|---|---|
| Servidor, script, terminal, testes, CI | `@brontes` |
| Tela, estilo, acessibilidade | `@aphrodite` |
| Tabela, migração, consulta | `@demeter` |

## Escreva um pedido que funciona

Diga **onde**, **o quê** e **como você vai conferir**:

```text
@brontes Em src/queue.ts, a repetição nunca para quando o servidor responde 500.
Faça desistir depois de 5 tentativas. Mantenha as funções públicas como estão.
Pronto quando "node --test tests/queue.test.ts" passar.
```

A última linha é a que mais importa. Com um comando que prova o resultado, o agente sabe quando parar.

## Para um defeito, peça o teste antes

```text
@brontes Quem tem acento no nome não consegue entrar. Primeiro escreva um teste que
mostre o defeito, depois corrija.
```

Se o teste passar antes da correção, ele não mostra o defeito, e o agente precisa achar outro.

## Mudanças grandes e repetidas

Para mudar o mesmo padrão em muitos arquivos, o Pantheon busca pela estrutura do código, não pelo texto:

```text
@brontes Troque todo console.log(x) em src/ por logger.debug(x). Me mostre a lista antes de mudar qualquer coisa.
```

## Veja o pedido antes de rodar

Comece com `>>` e o Pantheon mostra como entendeu, sem fazer nada:

```text
>> @zeus melhore o login
```

É um bom jeito de descobrir que "melhore" queria dizer quatro coisas diferentes.

## Quando deixa de ser pequena

Se o trabalho precisa de uma decisão sua, mexe no banco e na tela, ou não cabe em uma conversa, use [um projeto em fases](big-project.md).
