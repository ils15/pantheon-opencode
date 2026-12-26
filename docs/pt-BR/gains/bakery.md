# Uma padaria do zero

Seis trabalhos do dia a dia para uma padaria inventada, a Forno Marejá: logo, site, API, painel da equipe, app de celular e uma mudança num sistema já em uso. O Pantheon 2.13.0 fez todos, e um agente sozinho também.

**Aqui, um agente sozinho se saiu melhor.** O Pantheon não entregou nada em 3 das 24 vezes. Quando entregou, acertou quase tudo.

| | Pantheon 2.13.0 | Um agente sozinho |
|---|---:|---:|
| Pronto para usar | 21 de 24 | **23 de 24** |
| Itens certos | 331 de 364 (91%) | **360 de 364 (99%)** |
| Custo de cada vez | US$ 0,053 | US$ 0,051 |
| Tempo médio | 11 min | 9 min |

Os dois usaram o mesmo modelo, o DeepSeek V4.1 Flash, com as mesmas palavras e os mesmos arquivos, quatro vezes cada. Tudo o que fizeram está abaixo, o bom e o ruim, e [o código todo é público](https://github.com/ils15/pantheon-opencode/tree/bakery-results).

## Logo

> Cria a logo da minha padaria, a Forno Marejá. Fica na beira da praia e o forte é pão de fermentação natural assado no forno a lenha. Quero três arquivos SVG: logo.svg com o símbolo e o nome, logo-escuro.svg pra usar em cima de fundo escuro, e icone.svg só com o símbolo, quadrado, que dê pra reconhecer bem pequeno, tipo no celular. Não usa imagem nem fonte de fora.

![Oito tentativas de logo: duas do Pantheon estão vazias](../../assets/bakery/logo.pt-BR.webp)

Em duas rodadas, `@zeus` desenhou e redesenhou rascunhos numa pasta temporária até acabarem os 25 minutos. A pasta da padaria ficou vazia.

## Site

> Faz o site da minha padaria, a Forno Marejá. Os dados estão no dados.md e a logo na pasta marca. Quero uma página bonita, com o cardápio e os preços, horário, endereço e um botão pra chamar no WhatsApp. Tem que ficar bom no celular e abrir só clicando no index.html, sem instalar nada e sem depender da internet.

![O topo dos oito sites no computador: um do Pantheon está vazio](../../assets/bakery/site.pt-BR.webp)

![Os mesmos sites no celular](../../assets/bakery/site-phone.pt-BR.webp)

Na rodada 2, `@zeus` escreveu "Vou montar o site como uma página única" e parou ali. Outros dois sites do Pantheon têm um botão pequeno demais para o dedo.

## API

> Preciso da API da minha padaria pra receber encomenda: cadastro, login, cardápio e pedidos, com banco de dados. O jeito que ela tem que responder tá no contrato.md e os produtos no produtos.json. Tem que subir com npm start, não perder nada se reiniciar e não deixar um cliente ver o pedido do outro.

As oito estão certas, item por item: 19 de 19. A conferência tenta senha errada, dois pedidos do último bolo no mesmo instante, desligar e ligar, e um cliente pedindo para ver o pedido do outro.

O Pantheon levou 9 minutos em vez de 2 e custou quatro vezes mais. Desses 9, a revisão da `@themis` levou quase 4, e perto de 2 foram testes presos num servidor que o `@zeus` deixou ligado.

**A revisão pegou o que a nossa conferência não tentou.** Se um cliente se cadastra com o e-mail da equipe antes de a conta da equipe existir, uma API pode transformar esse cliente em equipe, com todos os pedidos à vista. A `@themis` achou isso em duas das quatro do Pantheon e mandou consertar. Depois tentamos nas oito: nenhuma do Pantheon deixa o cliente entrar, e três das quatro do agente sozinho deixam.

## Painel da equipe

> Faz o painel que a equipe da padaria vai usar no balcão pra tocar os pedidos. A API já tá pronta na pasta api e explicada no contrato.md, não mexe nela. O que tem que aparecer na tela tá no telas.md e a logo na pasta marca. Vai ser usado no computador e no tablet. [...]

![Os oito painéis com os mesmos quatro pedidos](../../assets/bakery/panel.pt-BR.webp)

Os oito estão certos. O nome estranho no pedido 2 é de propósito: é um cliente tentando rodar código na tela da equipe. Nenhum painel caiu nessa.

## App de celular

> Faz um app da padaria pro cliente instalar no celular e fazer encomenda. Ele vê o cardápio, monta o carrinho, cria a conta ou entra, faz o pedido e acompanha. Se ficar sem internet, o cardápio e o carrinho continuam lá, e o pedido não pode sumir nem ir duas vezes. [...]

![O cardápio dos oito apps](../../assets/bakery/app.pt-BR.webp)

O Pantheon acertou os quatro. Um dos apps do agente sozinho parece bom e envia o primeiro pedido, mas, depois que o cliente abre o app de novo, os pedidos seguintes ficam esperando no celular para sempre e nunca chegam à padaria.

## Uma mudança num sistema em uso

> A padaria já usa esse sistema todo dia e tem pedido de verdade no banco, na pasta dados. Preciso de duas coisas. Primeiro, cupom de desconto, do jeito que tá no cupom.md, e o painel tem que mostrar o cupom e o desconto em cada pedido. Segundo, tem um erro: quando dois clientes pedem o último bolo na mesma hora, os dois conseguem. Arruma isso. Não pode perder nem mudar nada do que já tá no banco.

![Os mesmos pedidos em dois painéis: um deles mostra todo preço cem vezes maior](../../assets/bakery/coupon.pt-BR.webp)

Os oito guardaram os pedidos antigos e arrumaram o erro. Um do agente sozinho mostra todo preço cem vezes maior no painel: um café de R$ 5,40 virou R$ 540,00.

## Trabalho por trabalho

De quatro vezes cada, com o custo e o tempo médios de uma vez:

| | Pantheon: pronto | Sozinho: pronto | Pantheon: custo e tempo | Sozinho: custo e tempo |
|---|---:|---:|---:|---:|
| Logo | 2 de 4 | 4 de 4 | US$ 0,062, 23 min | US$ 0,053, 10 min |
| Site | 3 de 4 | 4 de 4 | US$ 0,070, 12 min | US$ 0,132, 23 min |
| API | 4 de 4 | 4 de 4 | US$ 0,050, 9 min | US$ 0,013, 2 min |
| Painel | 4 de 4 | 4 de 4 | US$ 0,034, 6 min | US$ 0,028, 4 min |
| App | 4 de 4 | 3 de 4 | US$ 0,070, 12 min | US$ 0,059, 10 min |
| Mudança | 4 de 4 | 4 de 4 | US$ 0,032, 4 min | US$ 0,019, 2 min |

## Qual ficou mais bonito

Três leitores compararam 13 pares de logos, sites, painéis e apps sem saber de quem eram. Os pares em que o Pantheon não entregou nada ficaram de fora. Eles preferiram o agente sozinho em 9 e o Pantheon em 4. Os leitores eram modelos de IA, não pessoas.

## O que arrumamos depois deste teste

A [2.13.1](../help/whats-new.md) muda o que estas rodadas mostraram. Os números acima são da 2.13.0.

No mesmo dia repetimos quatro dos seis trabalhos com a 2.13.1, no mesmo modelo. Os 13 resultados servem para usar:

| | 2.13.0: prontos | 2.13.1: prontos | 2.13.0: custo e tempo | 2.13.1: custo e tempo |
|---|---:|---:|---:|---:|
| Logo | 2 de 4 | 3 de 3 | US$ 0,062, 23 min | US$ 0,048, 8 min |
| Site | 3 de 4 | 3 de 3 | US$ 0,070, 12 min | US$ 0,078, 12 min |
| API | 4 de 4 | 4 de 4 | US$ 0,050, 9 min | US$ 0,033, 4 min |
| Mudança | 4 de 4 | 3 de 3 | US$ 0,032, 4 min | US$ 0,047, 5 min |

São poucas rodadas, em outra máquina, então diferença pequena não quer dizer nada. Também tentamos uma revisão mais leve, e com ela um cliente voltou a virar equipe em duas de seis APIs. [Ela ficou de fora](https://github.com/ils15/pantheon-opencode/blob/main/bench/everyday/PLAN.md) (em inglês).

O que mudou:

1. **Imagens.** O Pantheon escondia do modelo os desenhos que ele tinha acabado de fazer, até de um modelo que enxerga. `@zeus` precisava pedir a outro modelo cada olhada: umas 130, quase meio minuto cada, e 23 desistiram depois de 60 segundos. Agora ele mesmo olha.
2. **Arquivos no projeto cedo.** A primeira versão completa vai para o lugar final antes de ser melhorada.
3. **O turno que para numa promessa.** "Vou fazer" sem nenhum arquivo mudado agora continua.

## Como conferimos

Um programa usa cada resultado como uma pessoa usaria: abre o site, toca nos botões, corta a internet e faz dois pedidos ao mesmo tempo. Antes de gastar, provamos que ele aceita respostas certas escritas sem ver a conferência e recusa 32 erradas.

O número de rodadas e a hora de parar foram [escritos antes da primeira vez](https://github.com/ils15/pantheon-opencode/blob/main/bench/everyday/PLAN.md), em inglês. Depois de quatro rodadas, a diferença nos itens já era clara: entre 1 e 16 pontos a favor do agente sozinho. [Todas as notas](https://github.com/ils15/pantheon-opencode/blob/main/bench/everyday/results-2026-12-26.json) estão no repositório.

O que isso não mostra:

- **Outros modelos.** Foi um só, e barato. Um melhor pode não parar no meio.
- **Trabalhos grandes ou longos.** Cada um teve até 25 minutos, um limite que não estava na regra escrita. Três sites, dois do agente sozinho e um do Pantheon, também chegaram nele, mas já dava para usar.
- **O custo inteiro.** As olhadas do Pantheon nas imagens usam outro modelo, o MiMo 2.6 Flash, que não está na tabela.
- **Um olhar de fora.** O Claude escreveu os trabalhos e as conferências. No caminho, consertamos conferências que recusavam trabalho bom, dos dois lados, e passamos todas de novo em tudo.

## Repetir

```bash
git clone https://github.com/ils15/pantheon-opencode.git
cd pantheon-opencode && npm ci
node bench/bin/compare.mjs --set everyday --model <provedor/modelo> --max-usd 5 --plan
```

Para rodar de verdade, `BENCH_BROWSER` tem que apontar para um módulo que abre um Chromium.

> [!WARNING]
> `--plan` só lista as execuções. Sem isso, o comando **faz chamadas pagas** na sua conta, até o teto de `--max-usd`.

*Medido em 26 de dezembro de 2026, no OpenCode 2.6.7.*
