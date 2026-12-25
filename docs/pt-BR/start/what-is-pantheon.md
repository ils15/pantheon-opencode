# O que é o Pantheon

O Pantheon é um plugin do [OpenCode](https://opencode.ai/) que troca um agente fazendo tudo por uma equipe de oito, cada um com um papel e um limite.

## O problema

Quando um só agente planeja, escreve, testa e diz que terminou, ninguém confere. A mesma conversa que escreveu o erro decide se ele é um erro. E tudo o que ela leu pelo caminho continua ocupando espaço até o fim.

## O que o Pantheon faz

- **Separa quem faz de quem confere.** `@brontes` escreve, `@themis` revisa. O OpenCode recusa qualquer edição de `@themis` no seu código, mesmo que ela tente.
- **Dá a cada um só o que ele precisa.** Cada agente começa com um pedido curto e vê só as ferramentas do seu papel.
- **Traz a decisão até você.** Um agente chamado por outro não pode interromper você. Ele devolve a dúvida, e `@zeus` pergunta uma vez só.
- **Guarda o andamento em arquivos.** Planos, etapas e decisões ficam na pasta do projeto. Dá para fechar o computador e continuar outro dia.

## O que ele não faz

- **Não é um modelo.** O Pantheon usa os modelos que você já tem no OpenCode, e a conta é sua com o provedor.
- **Não garante revisão em toda mudança.** `@zeus` chama `@themis` nas mudanças de risco, como login, dados e contratos entre partes do sistema. Numa mudança pequena ele segue sem revisão. Para ter certeza, [peça a revisão](../guides/review.md).
- **Não roda sem o OpenCode.** Outros agentes podem usá-lo, mas sempre através do OpenCode. Veja [Usar a partir de outro agente](../guides/other-agents.md).

## Quando vale a pena

| Seu trabalho | O que esperar |
|---|---|
| Corrigir uma linha | `@zeus` repassa para um agente e pronto. Chamar `@brontes` direto economiza essa passagem. |
| Uma função nova com testes | Um agente faz, outro pode revisar. |
| Migração ou recurso grande | Aqui a equipe rende mais: plano aprovado, etapas com prova, trabalho em paralelo. |
| Uma pergunta sobre o código | `@apollo` lê e responde sem risco de mudar nada. |

## Próximo passo

[Instale](install.md) e faça [sua primeira tarefa](first-task.md).
