# Forno Marejá — site

Site de página única da padaria Forno Marejá. Basta dar dois cliques em `index.html`: não precisa de servidor, instalação, build nem internet.

## O que tem no site

- Apresentação da padaria e da história (desde 2019, duas irmãs, fermentação natural e forno a lenha).
- Cardápio completo com preços de pães, doces e bebidas, incluindo a focaccia de sexta e sábado.
- Destaque para encomenda do bolo de fubá com goiabada, com aviso de 1 dia de antecedência.
- Horário de funcionamento com indicação automática de **aberto/fechado agora** e destaque do dia atual (horário de São Paulo).
- Endereço, mapa ilustrativo e botão para abrir o endereço no Google Maps.
- Botões de WhatsApp com mensagem pronta (geral e para encomenda de bolo).
- Layout responsivo para celular, tablet e computador, com foco visível para teclado e respeito a `prefers-reduced-motion`.

## Arquivo único

`index.html` é autossuficiente: CSS, JavaScript, fonte Fraunces (SIL Open Font License, em `licencas/Fraunces-OFL.txt`) e as imagens da marca estão embutidos no próprio arquivo. Assim o site continua funcionando mesmo se apenas o `index.html` for copiado para outro lugar.

Os links para WhatsApp e Google Maps só usam a internet quando são clicados; o carregamento da página não faz nenhuma requisição externa.

## Como atualizar

- **Textos, itens do cardápio e preços:** edite diretamente no `index.html`, nas seções `Cardápio`, `Nossa história` e `Venha nos visitar`.
- **Horários:** além da tabela visível, o cálculo de aberto/fechado fica no objeto `AGENDA` dentro do `<script>`, no fim do arquivo (domingo = 0, segunda = 1, …, sábado = 6; valores em minutos desde a meia-noite).
- **WhatsApp:** o número usado nos links é `5500900000118` (55 + (00) 90000-0118, como informado em `dados.md`). Se o número real for outro, troque todas as ocorrências de `5500900000118` no `index.html` e também o texto exibido no rodapé.
- **Mapa:** o botão “Abrir no mapa” usa uma busca do Google Maps pelo endereço `Rua das Gaivotas, 118, Praia do Sossego`.
- **Logo e ícone:** os arquivos originais continuam em `marca/`. Como foram embutidos no HTML, se a marca mudar é preciso substituir os dados embutidos no `index.html` (ou voltar a referenciar os arquivos de `marca/`).
- **Fuso horário:** o status de funcionamento é calculado para `America/Sao_Paulo`.
