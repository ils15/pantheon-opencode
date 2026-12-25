# O caminho de um pedido

Todo pedido entra por `@zeus`, que decide quem faz. O caminho depende do risco e da clareza do pedido, não do número de arquivos.

![O pedido entra por Zeus. Se for claro, vai para um construtor. Se você pediu um plano, Athena planeja e você aprova antes. Mudança de risco passa pela revisão de Themis.](../../assets/diagrams/request-path.pt-BR.svg)

## 1. Você pede

Fale com `@zeus`. Uma saudação ou uma pergunta simples ele responde na hora, sem chamar ninguém.

## 2. Ele escolhe quem faz

| Seu pedido | Quem recebe |
|---|---|
| Rota, regra de negócio, script, servidor | `@brontes` |
| Tela, estilo, acessibilidade | `@aphrodite` |
| Tabela, migração, consulta lenta | `@demeter` |
| "Onde fica...?", "como funciona...?" | `@apollo` |
| Commit, pull request, versão | `@iris` |

Um trabalho que depende de si mesmo fica com um agente só, mesmo que seja grande. `@zeus` divide apenas quando as partes tocam arquivos diferentes.

## 3. Um plano, só se você pedir

`@athena` entra quando você usa `/pantheon-deepwork` ou escreve algo como "planeje antes". Ela lê o código, monta as etapas e devolve o plano para `@zeus`, que mostra a você. Nada é escrito antes do seu sim.

## 4. O agente faz

Num comportamento que dá para testar, ele escreve primeiro o teste que falha, depois o código que o faz passar. Durante o trabalho roda só os testes da parte que mudou. A bateria completa fica para o seu CI.

## 5. A revisão, nas mudanças de risco

Login, segurança, dados, esquema do banco e contratos entre módulos vão para `@themis`. Ela lê a mudança, roda as conferências e dá um de três vereditos:

- **APPROVE:** pode seguir.
- **APPROVE_WITH_NOTES:** pode seguir, com sugestões.
- **BLOCK:** precisa de conserto. Depois de dois consertos recusados, o trabalho muda de mãos uma vez. Se for recusado de novo, quem decide é você.

## 6. Você recebe

`@zeus` conta o que mudou, quais testes rodaram e o que ficou de fora. Enviar para o GitHub espera o seu pedido.

## Pular uma parte

Você pode falar direto com qualquer agente. É o mais rápido quando já sabe quem deve fazer:

```text
@brontes Corrija a importação quebrada em src/server.ts e rode os testes dela.
```
