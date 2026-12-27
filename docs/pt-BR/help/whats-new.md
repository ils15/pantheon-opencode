# Novidades

## 2.13.2

- **A equipe funciona a partir de `build`.** Você pode chamar especialistas e iniciar trabalhos em paralelo. Veja onde a versão anterior parou no [Sistema Solar em 3D](../gains/solar-system.md) e como a revisão encontrou problemas na câmera e na viagem guiada.
- **Limites de 16 provedores.** A [barra lateral](../screens/terminal.md#a-barra-lateral) e o painel mostram o uso e o tempo até a renovação, com as contas que você já conectou ao OpenCode.
- **Os ajustes de aparência voltam a ser salvos.** Você pode desativar a consulta aos provedores em `/pantheon-settings`.

## 2.13.1

- **As imagens chegam ao modelo.** Um modelo que enxerga agora olha as imagens ele mesmo. Antes o Pantheon as escondia, e desenhos e páginas demoravam muito mais ou nem vinham.
- **O modelo de decisão trabalha por você.** Ligado, ele olha [toda mudança pronta](../guides/review.md#um-segundo-olhar-em-toda-mudança) e pede revisão quando vê risco. Antes, nada o chamava.
- **Qualquer modelo de decisão.** Jev, Gemini Decision e GPT-6 Luna funcionam do mesmo jeito, e [comparamos cinco](../../reference/native-decisions.md#what-we-measured) (em inglês). As telas dizem "assistente de decisão".
- **Ele entende perguntas simples.** E, quando não pode responder, diz por quê e não gasta o seu limite.
- **Promessa não é resposta.** Um agente que para em "vou montar agora" é [avisado para fazer](../reference/messages.md#o-trabalho-foi-anunciado-não-feito).
- **Menos alarme falso.** `@themis` não é bloqueada por comandos inofensivos, e um commit não pede uma segunda revisão.

## 2.13

- **Um painel mais calmo.** Ele abre no que precisa de você. O resto vem depois.
- **Limites que valem.** No máximo quatro agentes ao mesmo tempo, um dono por arquivo e um alerta quando alguém fica quieto.
- **Zeus faz o trabalho.** Ele chama outros agentes só quando acrescentam algo, e `@themis` revisa o que tem risco. No nosso teste, cada trabalho certo custou 36% menos que antes.
- **Menos texto por mensagem.** Cada agente carrega de 39% a 61% menos, e um arquivo é lido de uma vez. Veja [os números](../gains/measured.md).
- **Papéis que valem.** Quem planeja, revisa ou procura não edita seu código, e só o agente com quem você fala pergunta a você.
- **Pronto quer dizer provado.** Uma etapa precisa de prova, e todo objetivo precisa de uma etapa.
- **Pausar e parar.** Segure a equipe ou pare tudo pelo painel. O que foi alterado fica.
- **Modelos reserva.** Se o provedor cair, o trabalho pode [seguir com outro](../guides/models-and-cost.md). Vem desligado.
- **Projetos grandes.** O mapa do código cobre o projeto inteiro, não só os primeiros 500 arquivos. Em um projeto com 21 mil arquivos, a busca por estrutura leva um segundo; antes, travava o OpenCode por 14.
- **Notas fora do Git.** A pasta `.pantheon/` fica [fora dos seus commits](../reference/files.md) sozinha.
- **Pull requests.** O Pantheon lê as falhas e os comentários e `@zeus` resolve um por um.

Alguns comandos saíram, porque o OpenCode já faz o mesmo. Veja [Atualizar](upgrade.md).

## 2.12 e anteriores

A lista detalhada de cada versão está no [CHANGELOG](https://github.com/ils15/pantheon-opencode/blob/main/CHANGELOG.md) (em inglês), e os pacotes estão na [página de releases](https://github.com/ils15/pantheon-opencode/releases).
