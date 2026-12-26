# Problemas comuns

Comece por `/pantheon-settings` → **Diagnóstico**. Se nem o comando aparece, o plugin não carregou: vá ao primeiro item.

![Aba Diagnóstico dos ajustes](../../assets/live/settings-diagnostics.pt-BR.svg)

*Capturada do OpenCode 2.6.7.*

## Os agentes não aparecem

1. Rode `opencode plugin list`. `pantheon-opencode` deve estar lá.
2. Feche o OpenCode por completo e abra de novo. Plugins só carregam no início.
3. Confira `node --version`. Precisa ser 26.3 ou mais novo.
4. No projeto, procure uma linha antiga do Pantheon no `opencode.json`. Uma cópia de versão velha pode esconder a nova.

## A versão não mudou depois de atualizar

Sua linha pode estar presa a uma versão, como `pantheon-opencode@2.12.0`. Troque e abra de novo.

## Um agente se recusa a editar

É um destes casos:

- **Não é o papel dele.** `@athena`, `@apollo`, `@themis` e `@iris` não editam seu código. Peça a `@zeus`, `@brontes`, `@aphrodite` ou `@demeter`.
- **O arquivo é de outro agente.** A mensagem diz de quem. Espere ele terminar.
- **Uma regra sua nega.** Olhe `permissions` no `opencode.json`.

A mensagem exata, e o que fazer com ela, estão em [Avisos e recusas](../reference/messages.md).

## Uma etapa não fecha

Falta prova, ou outra etapa precisa terminar antes. No painel, página `3`, o motivo aparece abaixo da etapa.

## Nada novo começa

- A missão está pausada. O painel avisa; aperte `p`.
- Já há quatro agentes trabalhando. O painel diz quem são.
- A conversa passou do teto em `PANTHEON_MAX_MISSION_COST_USD`.

## Ficou lento ou caro

Comece uma conversa nova para um assunto novo, e chame o agente direto em trabalhos pequenos. Veja [Modelos e custo](../guides/models-and-cost.md).

## Um script espera para sempre

Defina `PANTHEON_NON_INTERACTIVE=1` e use `--standalone`. Veja [Usar a partir de outro agente](../guides/other-agents.md).

## A imagem não foi entendida

Rode `/pantheon-vision` e veja se o modelo escolhido tem credencial. Sem ela, o Pantheon só consegue o tamanho e os dados do arquivo.

## Nada disso

[Abra uma issue](https://github.com/ils15/pantheon-opencode/issues/new) com a versão do Pantheon e do OpenCode, o que você pediu e o que aconteceu. O arquivo `.pantheon/logs/hooks.log` ajuda. Leia antes e tire o que for particular.
