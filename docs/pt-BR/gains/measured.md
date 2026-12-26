# Resultados medidos

Estes são os números que temos, como cada um foi obtido e o que ele não prova.

> [!IMPORTANT]
> Os três primeiros contam **tokens enviados**, com um modelo simulado que responde sempre igual. Não medem a qualidade do código, o tempo nem a sua conta. O [último](#compare-com-modelos-de-verdade) usa um modelo de verdade.

## Ler quatro arquivos inteiros

Um agente lê quatro arquivos, 902 linhas ao todo, da primeira à última.

| | Chamadas ao modelo | Tokens enviados |
|---|---:|---:|
| Pantheon 2.12 | 9 | 127.915 |
| Pantheon 2.13 | 5 | 68.655 |

**46% a menos.** Até a 2.12, o Pantheon cortava arquivos longos, e o agente tinha de pedir o resto várias vezes. Cada nova chamada envia a conversa inteira de novo.

## O mesmo trabalho com três agentes

`@zeus` passa o trabalho a outros dois e junta o resultado, sempre com o mesmo roteiro.

| | Tokens enviados |
|---|---:|
| Pantheon 2.12 | 137.649 |
| Pantheon 2.13 | 98.093 |

**29% a menos**, porque cada agente agora recebe só as ferramentas do seu papel.

## O que cada agente carrega

O tamanho da primeira mensagem, antes do seu pedido: instruções mais ferramentas. O OpenCode sem o Pantheon envia 6.372 tokens.

| Agente | 2.12 | 2.13 | Mudança |
|---|---:|---:|---:|
| `@zeus` | 13.232 | 12.332 | −7% |
| `@athena` | 10.283 | 6.832 | −34% |
| `@apollo` | 7.874 | 3.884 | −51% |
| `@brontes` | 10.368 | 7.864 | −24% |
| `@aphrodite` | 9.611 | 7.664 | −20% |
| `@demeter` | 8.991 | 6.153 | −32% |
| `@themis` | 10.636 | 7.022 | −34% |
| `@iris` | 8.310 | 5.324 | −36% |

O custo de ter um coordenador está aqui: falar com `@zeus` começa com cerca do dobro do que o OpenCode envia sozinho. Por isso, para um trabalho pequeno, vale [chamar o agente direto](../guides/small-change.md).

## Repita a medição

```bash
git clone https://github.com/ils15/pantheon-opencode.git
cd pantheon-opencode
npm ci
node bench/bin/context-cost.mjs --bin "$(which opencode)"
```

Ele abre um OpenCode de verdade em uma pasta temporária, com um modelo falso. Não custa nada e não toca nos seus arquivos.

## Compare com modelos de verdade

O mesmo repositório tem uma comparação de dez tarefas pequenas, com a equipe e com um agente só. Ela executa o resultado de cada uma para saber se está certo, e diz o custo por tarefa certa.

Com o DeepSeek V4.1 Flash, cinco vezes cada tarefa:

| | Certas | Custo por tarefa certa | Tempo médio |
|---|---:|---:|---:|
| Um agente só, sem o Pantheon | 45 de 50 | US$ 0,0024 | 16 s |
| A equipe, começando pelo `@zeus` | 45 de 50 | US$ 0,0071 | 42 s |

**Em tarefas pequenas, a equipe acertou o mesmo tanto e custou cerca de três vezes mais.** Para elas, [chame o agente direto](../guides/small-change.md). O teste não tem um trabalho grande, que é para o que a equipe serve, então não diz se ela compensa ali. É um modelo barato só, e cinco vezes por tarefa não mostram diferenças pequenas. [Os detalhes, em inglês](../../reference/performance.md).

Para repetir:

```bash
node bench/bin/compare.mjs --model <provedor/modelo> --max-usd 10 --plan
```

> [!WARNING]
> Com `--plan`, ela só lista o que faria. Sem isso, **faz chamadas pagas** na sua conta, até o teto de `--max-usd`.

*Medido em 25 e 26 de dezembro de 2026, no OpenCode 2.6.7. Nas tabelas de tokens, um token foi contado como quatro caracteres.*
