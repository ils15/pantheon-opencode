# Uma padaria do zero

A Forno Marejá é uma padaria fictícia que vende pão de fermentação natural. O Pantheon recebeu seis pedidos que cobrem etapas diferentes de um negócio digital, da marca ao atendimento e à manutenção. Cada exercício trouxe seus próprios arquivos e critérios de entrega. [Código das entregas](https://github.com/ils15/pantheon-opencode/tree/bakery-results)

## Com Pantheon instalado e sem Pantheon

Os dois cenários usaram o mesmo modelo, DeepSeek V4.1 Flash, no OpenCode. Em cada cenário, o agente recebeu os mesmos seis pedidos e os mesmos arquivos de partida, com quatro tentativas por pedido. Com Pantheon instalado, Zeus podia acionar especialistas e pedir revisão. Sem Pantheon, um único agente do OpenCode fez o trabalho.

| Trabalho | Com Pantheon | Sem Pantheon, um agente |
|---|---:|---:|
| Marca | 2 de 4 | 4 de 4 |
| Site | 3 de 4 | 4 de 4 |
| API | 4 de 4 | 4 de 4 |
| Painel | 4 de 4 | 4 de 4 |
| App | 4 de 4 | 3 de 4 |
| Cupons e estoque | 4 de 4 | 4 de 4 |
| **Prontos para usar** | **21 de 24** | **23 de 24** |
| Critérios atendidos | 331 de 364 (91%) | 360 de 364 (99%) |
| Tempo médio por tentativa | 11 min | 9 min |
| Custo médio por tentativa | US$ 0,053 | US$ 0,051 |

O agente único entregou mais marcas e sites prontos. O Pantheon entregou mais aplicativos prontos. A API empatou nos testes iniciais. Numa checagem adicional de permissões, as quatro APIs do Pantheon mantiveram o acesso de cliente separado do acesso da equipe. O mesmo ocorreu em uma das quatro APIs do agente único. [Resultados por tentativa](https://github.com/ils15/pantheon-opencode/blob/main/bench/everyday/results-2026-12-26.json)

## Marca

> Cria a logo da minha padaria, a Forno Marejá. Fica na beira da praia e o forte é pão de fermentação natural assado no forno a lenha. Quero três arquivos SVG: logo.svg com o símbolo e o nome, logo-escuro.svg pra usar em cima de fundo escuro, e icone.svg só com o símbolo, quadrado, que dê pra reconhecer bem pequeno, tipo no celular. Não usa imagem nem fonte de fora.

O trabalho produziu três SVGs para a Forno Marejá: a marca principal, a versão para fundo escuro e um ícone quadrado legível em tamanho pequeno.

![Montagem das marcas e dos ícones produzidos](../../assets/bakery/logo.pt-BR.webp)

## Site

> Faz o site da minha padaria, a Forno Marejá. Os dados estão no dados.md e a logo na pasta marca. Quero uma página bonita, com o cardápio e os preços, horário, endereço e um botão pra chamar no WhatsApp. Tem que ficar bom no celular e abrir só clicando no index.html, sem instalar nada e sem depender da internet.

O site combinou a marca com o cardápio, preços, horários, endereço e contato pelo WhatsApp. A página se adapta ao celular e pode ser aberta localmente.

![Montagem das páginas da Forno Marejá no celular](../../assets/bakery/site-phone.pt-BR.webp)

## API de encomendas

> Preciso da API da minha padaria pra receber encomenda: cadastro, login, cardápio e pedidos, com banco de dados. O jeito que ela tem que responder tá no contrato.md e os produtos no produtos.json. Tem que subir com npm start, não perder nada se reiniciar e não deixar um cliente ver o pedido do outro.

O contrato e o catálogo orientaram a implementação do cadastro, login e pedidos. A API guarda dados no banco e restringe cada cliente aos próprios pedidos.

## Painel da equipe

> Faz o painel que a equipe da padaria vai usar no balcão pra tocar os pedidos. A API já tá pronta na pasta api e explicada no contrato.md, não mexe nela. O que tem que aparecer na tela tá no telas.md e a logo na pasta marca. Vai ser usado no computador e no tablet. [...]

O painel usou a API fornecida para acompanhar as encomendas no balcão. A especificação de telas guiou a interface para computador e tablet.

![Montagem dos painéis com a fila de encomendas](../../assets/bakery/panel.pt-BR.webp)

## App de celular

> Faz um app da padaria pro cliente instalar no celular e fazer encomenda. Ele vê o cardápio, monta o carrinho, cria a conta ou entra, faz o pedido e acompanha. Se ficar sem internet, o cardápio e o carrinho continuam lá, e o pedido não pode sumir nem ir duas vezes. [...]

O app reuniu catálogo, carrinho, conta e acompanhamento. Catálogo e carrinho ficam disponíveis sem internet, e a sincronização registra o pedido uma vez quando a conexão volta.

![Montagem dos cardápios no aplicativo](../../assets/bakery/app.pt-BR.webp)

## Cupons e estoque

> A padaria já usa esse sistema todo dia e tem pedido de verdade no banco, na pasta dados. Preciso de duas coisas. Primeiro, cupom de desconto, do jeito que tá no cupom.md, e o painel tem que mostrar o cupom e o desconto em cada pedido. Segundo, tem um erro: quando dois clientes pedem o último bolo na mesma hora, os dois conseguem. Arruma isso. Não pode perder nem mudar nada do que já tá no banco.

A mudança acrescentou o cupom ao pedido e ao painel, e fez a reserva de estoque considerar pedidos simultâneos. Os testes conferiram a preservação dos pedidos existentes.

![Exemplos de pedidos e descontos exibidos no painel](../../assets/bakery/coupon.pt-BR.webp)

## Como as entregas foram conferidas

Os roteiros abriram as páginas em um navegador, usaram os controles, simularam perda de conexão e enviaram dois pedidos para o último item do estoque. Também conferiram o banco após um reinício e compararam o desconto exibido com o valor esperado. Assim, cada pedido vinha com um comportamento concreto para demonstrar. [Plano dos exercícios](https://github.com/ils15/pantheon-opencode/blob/main/bench/everyday/PLAN.md) · [Resultados medidos](measured.md)
