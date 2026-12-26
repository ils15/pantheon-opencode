# O caminho de um pedido

Todo pedido entra por `@zeus`, que faz o trabalho e chama outro agente só quando ajuda. O caminho depende do risco e da clareza do pedido, não do número de arquivos.

![O pedido entra por Zeus. Se for claro, Zeus faz, ou chama um especialista para cada parte independente. Se você pediu um plano, Athena planeja e você aprova antes. Mudança de risco passa pela revisão de Themis.](../../assets/diagrams/request-path.pt-BR.svg)

## 1. Você pede

Fale com `@zeus`. Uma saudação ou uma pergunta simples ele responde na hora, sem chamar ninguém.

## 2. Ele escolhe o caminho

| Seu pedido | Quem faz |
|---|---|
| Quase tudo, pequeno ou grande | `@zeus` |
| Três ou mais partes grandes, sem arquivo em comum | Um especialista por parte, ao mesmo tempo |
| Uma busca num projeto grande | `@apollo` |
| Enviar para o GitHub, pull request, versão | `@iris`, depois do seu sim |

Cada agente chamado começa uma conversa nova e lê parte do projeto de novo. Por isso, um trabalho que depende de si mesmo fica com um agente só, mesmo que seja grande.

## 3. Um plano, quando precisa

`@athena` entra quando você usa `/pantheon-deepwork`, escreve algo como "planeje antes" ou pede algo grande que ainda tem uma escolha a fazer. Ela lê o código, monta as etapas e devolve o plano para `@zeus`, que mostra a você. Nada é escrito antes do seu sim.

## 4. O trabalho

Num defeito, ele escreve primeiro o teste que falha, depois o conserto. Um comportamento novo ganha o teste junto. Durante o trabalho roda só os testes da parte que mudou. A bateria completa fica para o seu CI.

## 5. A revisão, nas mudanças de risco

O Pantheon olha o que mudou. Se mexe em dados gravados, API, acesso, segredos ou algo que outros arquivos usam, ele avisa `@zeus`, que chama `@themis`. Ela não escreveu o código: lê a mudança, roda as conferências e dá um de três vereditos:

- **APPROVE:** pode seguir.
- **APPROVE_WITH_NOTES:** pode seguir, com sugestões.
- **BLOCK:** precisa de conserto. Depois de dois consertos recusados, o trabalho muda de mãos uma vez. Se for recusado de novo, quem decide é você.

## 6. Você recebe

`@zeus` conta o que mudou, quais testes rodaram e o que ficou de fora. Enviar para o GitHub espera o seu pedido.

## Pular uma parte

Você pode falar direto com qualquer agente. Ele carrega menos texto que `@zeus`, e ninguém revisa se você não pedir:

```text
@brontes Corrija a importação quebrada em src/server.ts e rode os testes dela.
```
