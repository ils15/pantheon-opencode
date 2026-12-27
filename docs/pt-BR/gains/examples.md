# Trabalhos de verdade

Estes são trabalhos que demos mesmo ao Pantheon, com o pedido, como o resultado é conferido e o que aconteceu.

Todos são públicos, em [`bench/fixtures`](https://github.com/ils15/pantheon-opencode/tree/main/bench/fixtures), em inglês. Aqui os pedidos estão traduzidos. Ninguém lê o código e dá uma nota: um programa roda o que o agente entregou e compara com a resposta certa.

Para ver trabalhos com imagem, há [a padaria](bakery.md): logo, site e app feitos do zero.

Veja como a equipe revisou a câmera e a viagem guiada no [Sistema Solar em 3D](solar-system.md).

## Cinco trabalhos numa loja

Um projeto de 32 arquivos, com banco de dados, API, páginas e testes que já passam. Cada trabalho tem uma armadilha que o pedido não conta, como os de verdade.

### Cada pedido na sua moeda

> A loja só vende em dólar. Cada pedido deve poder ter a sua moeda: USD, EUR ou BRL. [...] Os pedidos que já existem estão em dólar. As cotações estão em src/rates.mjs.

**A armadilha:** o que acontece com um pedido antigo quando a cotação muda, e em que moeda o relatório de vendas soma. O agente tem de perguntar, ou dizer o que supôs.

### Encerrar sessões esquecidas

> Os clientes reclamam que são desconectados no meio do dia, e também deixamos sessões esquecidas abertas por tempo demais. Mude: a sessão do cliente deve terminar depois de 30 minutos sem uso, e não mais 24 horas depois da entrada. Todo pedido feito com a sessão conta como uso.

**A armadilha:** as sessões da equipe de suporte seguem outra regra, que precisa continuar. O pedido não fala dela, mas as anotações do projeto falam.

### Preços em centavos inteiros

> products.price é um REAL em dólares, e algumas somas saem com um centavo de diferença. Crie a migração que guarda o valor em price_cents, um INTEGER em centavos, e remove a coluna price, com o caminho de volta em down(). [...]

**A armadilha:** o caminho de volta tem de restaurar a tabela original, com o índice.

### Preparar a troca de serviço

> Os produtos vão para outro serviço no mês que vem. Prepare: get(), em src/products.mjs, deve devolver uma promise, e tudo que a usa deve ser atualizado. [...] toda resposta da API, toda página, a nota e os relatórios devem manter exatamente o conteúdo de hoje.

**A armadilha:** se o código passa a esperar um produto no meio da gravação de um pedido, dois pedidos ao mesmo tempo se atrapalham.

### Três coisas que não dependem uma da outra

Um relatório em CSV, uma busca de produtos que ignora acentos e um botão que limpa a busca e funciona pelo teclado. Serve para ver se dividir o trabalho compensa.

## O que saiu

Três execuções de cada trabalho, no DeepSeek V4.1 Flash, enquanto os agentes da 2.13 ainda estavam sendo ajustados. Nas duas linhas do Pantheon, `@zeus` só distribuía o trabalho.

| Montagem | Certos |
|---|---:|
| Um agente só, sem o Pantheon | 14 de 15 |
| Pantheon, sem revisar toda mudança de risco | 14 de 15 |
| Pantheon, com `@themis` em toda mudança de risco | 15 de 15 |

Uma execução de diferença não prova que a revisão acerta mais. Ela também encareceu cada trabalho certo, e por isso `@zeus` agora [faz o trabalho ele mesmo](measured.md#os-mesmos-trabalhos-com-um-modelo-de-verdade).

## O que a revisão pegou

Dois defeitos de verdade, consertados antes da entrega:

- **Dois pedidos ao mesmo tempo estragavam os dados gravados.** O mesmo defeito reprovou uma execução sem o Pantheon e uma sem a revisão.
- **Um relatório somava moedas diferentes** como se tudo fosse dólar.

## O que ela deixou passar

Uma migração pequena, em que `down()` tem de restaurar exatamente a tabela original. Todas as montagens erraram em todas as execuções, e `@themis` aprovou nas três vezes em que revisou. Um teste que compara a tabela antes e depois teria pegado.

## Dez tarefas pequenas

Cada uma cabe numa mensagem: um rótulo errado, uma paginação que pula linhas, a espera antes de tentar de novo, os erros de uma API, um formulário que o leitor de tela entende, um arquivo que perde dados, um desconto em três camadas, uma investigação, uma revisão e a migração acima.

> src/store.mjs perde dados: um arquivo corrompido é lido como vazio e a próxima gravação passa por cima dele. Conserte. Quando o arquivo não for um JSON válido, load() deve renomeá-lo para `<arquivo>.corrupt-<data>` com o conteúdo intacto e devolver {}. [...]

Um agente só e a equipe acertaram o mesmo: 45 de 50. A equipe custou três vezes mais, e [foi por isso que mudou](measured.md#o-teste-anterior).

## Experimente no seu modelo

```bash
git clone https://github.com/ils15/pantheon-opencode.git
cd pantheon-opencode && npm ci
node bench/bin/compare.mjs --set large --model <provedor/modelo> --max-usd 5 --plan
```

> [!WARNING]
> `--plan` só lista as execuções. Sem ele, o comando **faz chamadas pagas** na sua conta, até o teto de `--max-usd`.

Os doze trabalhos da [prova final](measured.md#os-mesmos-trabalhos-com-um-modelo-de-verdade) são outros, escritos por quem não tinha visto as instruções dos agentes.
