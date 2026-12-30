# Resultados medidos

Estes são os números que temos, como cada um foi obtido e o que ele não prova.

> [!IMPORTANT]
> Os três primeiros contam **tokens enviados**, com um modelo simulado que responde sempre igual. Não medem a qualidade do código, o tempo nem a sua conta. Os [últimos](#os-mesmos-trabalhos-com-um-modelo-de-verdade) usam um modelo de verdade.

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
| `@zeus` | 13.232 | 7.877 | −40% |
| `@athena` | 10.283 | 4.375 | −57% |
| `@apollo` | 7.874 | 3.368 | −57% |
| `@brontes` | 10.368 | 5.391 | −48% |
| `@aphrodite` | 9.611 | 5.881 | −39% |
| `@demeter` | 8.991 | 4.790 | −47% |
| `@themis` | 10.636 | 4.118 | −61% |
| `@iris` | 8.310 | 4.699 | −43% |

Falar com `@zeus` começa com 24% a mais do que o OpenCode envia sozinho. Na 2.12 era o dobro.

## Repita a medição

```bash
git clone https://github.com/ils15/pantheon-opencode.git
cd pantheon-opencode
npm ci
node bench/bin/context-cost.mjs --bin "$(which opencode)"
```

Ele abre um OpenCode de verdade em uma pasta temporária, com um modelo falso. Não custa nada e não toca nos seus arquivos.

## Os mesmos trabalhos com um modelo de verdade

Na 2.13, `@zeus` passou a fazer o trabalho em vez de distribuir tudo, com `@themis` revisando o que tem risco. Para saber se isso é melhor, escrevemos doze trabalhos que ninguém tinha usado para ajustar os agentes, em Python, Go, TypeScript, Ruby, PHP, SQL, bash e HTML. O resultado de cada um é executado para saber se está certo. [Outros trabalhos parecidos](examples.md) são públicos, com o pedido e as armadilhas.

Com o DeepSeek V4.1 Flash, três vezes cada trabalho:

| | Certos | Custo por trabalho certo | Tempo médio |
|---|---:|---:|---:|
| Antes: `@zeus` só distribui | 35 de 37 | US$ 0,0191 | 132 s |
| **Agora: `@zeus` faz, `@themis` revisa** | 35 de 37 | US$ 0,0123 | 99 s |
| Com [`review: "self"`](../guides/review.md#escolha-quem-revisa): `@zeus` relê | 35 de 37 | US$ 0,0115 | 91 s |
| Um agente só, sem o Pantheon | 33 de 36 | US$ 0,0111 | 80 s |

**O mesmo tanto de acertos, por 36% menos.** Repetindo o teste, a economia deve ficar entre 20% e 50%. `@themis` revisou as 7 execuções que precisavam, contra 2 de 7 antes.

O que isso não mostra:

- **Que acerta mais.** Quase todos acertaram quase tudo, então o teste mede custo.
- **Que é mais barato que um agente só.** Não é: custa cerca de 10% a mais.
- **Que é mais rápido.** A média caiu 25%, mas os tempos variam tanto que pode ser acaso.
- **Que a revisão acha mais.** Dois leitores olharam 42 mudanças sem saber de quem eram. As que `@themis` revisou não tinham menos defeitos graves que as que `@zeus` releu. Era o mesmo modelo nos dois papéis.
- **Trabalhos grandes ou outros modelos.** Nenhum projeto passou de 32 arquivos, nenhum levou horas, e foi um modelo barato só.

## Trabalhos do dia a dia, do zero

Depois do lançamento, demos ao Pantheon 2.13.0 seis trabalhos do dia a dia para uma padaria inventada: logo, site, API, painel da equipe, app de celular e uma mudança num sistema em uso. O mesmo modelo, quatro vezes cada trabalho.

| | Pronto para usar | Itens certos | Custo de cada vez | Tempo médio |
|---|---:|---:|---:|---:|
| Pantheon 2.13.0 | 21 de 24 | 331 de 364 | US$ 0,053 | 11 min |
| Um agente sozinho | 23 de 24 | 360 de 364 | US$ 0,051 | 9 min |

**Um agente sozinho acertou mais.** O Pantheon não entregou nada em três vezes: duas logos que não saíram de uma pasta temporária e um site que ficou na promessa. [Veja tudo o que fizeram](bakery.md).

## Um conserto que não entrou

Uma migração pequena falha desde os primeiros testes, e `@themis` aprova. Tentamos dizer aos dois agentes o que procurar, nessa migração e em quatro trabalhos novos com dados guardados, cinco vezes cada.

| | Certos | Custo de cada vez |
|---|---:|---:|
| Pantheon 2.13.0 | 19 de 25 | US$ 0,008 |
| Com o conserto | 19 de 25 | US$ 0,013 |
| Um agente sozinho | 21 de 25 | US$ 0,007 |

Ele acertou a migração duas vezes, contra nenhuma antes, mas perdeu duas vezes em outro trabalho e custou 58% mais. Pela regra escrita antes do teste, fica de fora.

## O teste anterior

Antes da mudança, dez tarefas pequenas, cinco vezes cada, no mesmo modelo:

| | Certas | Custo por tarefa certa | Tempo médio |
|---|---:|---:|---:|
| Um agente só, sem o Pantheon | 45 de 50 | US$ 0,0024 | 16 s |
| A equipe, quando `@zeus` só distribuía | 45 de 50 | US$ 0,0071 | 42 s |

A equipe acertou o mesmo tanto e custou cerca de três vezes mais. Por isso `@zeus` agora faz o trabalho. [Os detalhes, em inglês](../../reference/performance.md).

Para repetir:

```bash
node bench/bin/compare.mjs --model <provedor/modelo> --max-usd 10 --plan
```

> [!WARNING]
> Com `--plan`, ela só lista o que faria. Sem isso, **faz chamadas pagas** na sua conta, até o teto de `--max-usd`.

*Medido em 25 e 26 de dezembro de 2026, no OpenCode 2.6.7. Nas tabelas de tokens, um token foi contado como quatro caracteres. As duas primeiras tabelas são de antes do último corte no texto dos agentes, então os números de hoje são um pouco menores.*

## Um teste local da regra de acesso da padaria

Um cliente pode virar funcionário só porque seu e-mail coincide com o da equipe? Apresentamos quatro decisões sobre acesso ao Qwen3 0.6B no OpenCode puro e com o Pantheon. Repetimos o mesmo pedido quatro vezes. O OpenCode puro acertou 10 de 16 decisões e o Pantheon acertou 8 de 16. Nenhum acertou as quatro na mesma rodada. O teste cobre um único modelo local e um único pedido. Mantivemos a verificação automática da conta e a tornamos obrigatória nas próximas avaliações da API. [Pedido, resultados e limites do teste](../../research/local-review-214.md) (em inglês)
