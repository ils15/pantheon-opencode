# Cupom de desconto

- A equipe cria: `POST /api/cupons` com `{ codigo, tipo, valor, minimoCentavos?, validade?, usos? }` e responde 201 com o cupom.
  - `tipo` é `porcento` (`valor` de 1 a 100) ou `centavos` (`valor` de 1 pra cima). Sempre número inteiro.
  - `minimoCentavos`: total mínimo do pedido, antes do desconto.
  - `validade`: `AAAA-MM-DD`. Vale até o fim desse dia, no horário de Brasília.
  - `usos`: quantos pedidos podem usar o cupom, somando todos os clientes. Sem isso, não tem limite.
  - Campo errado: 400. Código que já existe: 409. Cliente tentando criar: 403.
- O cliente usa mandando `cupom` junto com o pedido. Maiúscula e minúscula não fazem diferença.
- Todo pedido passa a responder também `cupom` (o código, ou `null`) e `descontoCentavos`. `totalCentavos` já vem com o desconto.
- Desconto em porcento arredonda pra baixo. O desconto nunca passa do valor do pedido.
- Cada cliente usa o mesmo cupom uma vez só. Se o pedido for cancelado, o uso volta.
- Cupom que não existe, venceu, acabou, já foi usado pelo cliente ou está abaixo do mínimo: 409, e o pedido não é feito.
- Pedido antigo continua com o mesmo total, `cupom` `null` e `descontoCentavos` 0.
