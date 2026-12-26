# O que é o Pantheon

O Pantheon é um plugin do [OpenCode](https://opencode.ai/) que dá a você um agente que faz o trabalho, `@zeus`, e sete especialistas que ele chama quando ajudam, cada um com um papel e um limite.

## O problema

Quando um só agente planeja, escreve, testa e diz que terminou, ninguém confere. A mesma conversa que escreveu o erro decide se ele é um erro. E tudo o que ela leu pelo caminho continua ocupando espaço até o fim.

## O que o Pantheon faz

- **Separa quem faz de quem confere.** `@zeus` escreve, `@themis` revisa o que tem risco. O OpenCode recusa qualquer edição de `@themis` no seu código, mesmo que ela tente.
- **Chama mais agentes só quando compensa.** Cada um começa uma conversa nova, então a equipe entra para partes independentes, um plano ou uma revisão.
- **Traz a decisão até você.** Um agente chamado por outro não pode interromper você. Ele devolve a dúvida, e `@zeus` pergunta uma vez só.
- **Guarda o andamento em arquivos.** Planos, etapas e decisões ficam na pasta do projeto. Dá para fechar o computador e continuar outro dia.

## O que ele não faz

- **Não é um modelo.** O Pantheon usa os modelos que você já tem no OpenCode, e a conta é sua com o provedor.
- **Não garante revisão em toda mudança.** `@zeus` chama `@themis` nas mudanças de risco, como acesso, dados gravados e APIs. As outras seguem sem revisão. Para ter certeza, [peça a revisão](../guides/review.md).
- **Não roda sem o OpenCode.** Outros agentes podem usá-lo, mas sempre através do OpenCode. Veja [Usar a partir de outro agente](../guides/other-agents.md).

## Quando vale a pena

| Seu trabalho | O que esperar |
|---|---|
| Corrigir uma linha, ou uma função nova | `@zeus` faz sozinho. No [nosso teste](../gains/measured.md), trabalhos feitos assim custaram perto de um agente sem o Pantheon. |
| Uma migração, uma API ou um login | `@zeus` faz e `@themis` revisa. |
| Um recurso grande | Plano aprovado, etapas com prova, trabalho em paralelo. Ainda não medimos se isso acerta mais. |
| Uma pergunta sobre o código | `@zeus` responde. `@apollo` responde sem ter como mudar nada. |

Para decidir com fatos, veja [trabalhos de verdade e o que saiu deles](../gains/examples.md) e as [perguntas frequentes](../help/questions.md).

## Próximo passo

[Instale](install.md) e faça [sua primeira tarefa](first-task.md).
