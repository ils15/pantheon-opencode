# Sistema Solar em 3D

Um pedido de uma linha virou um site em português com oito planetas em órbita, uma viagem guiada e um painel para explorar cada astro. Durante a execução, o Pantheon recusou as quatro chamadas da equipe. Como o site ficou pronto?

![Visão geral do Sistema Solar no computador, com as órbitas e os controles da cena](../../assets/solar-system/desktop-hero.webp)

## Do pedido ao plano

O [pedido original](https://github.com/ils15/sistema-solar-3d/blob/main/docs/prompts/01-comando-inicial.md) usou [trabalho em equipe](../guides/teamwork.md). Para experimentar, cole no OpenCode:

```text
/pantheon-teamwork Crie uma pasta e monte um site moderno e animado sobre o Sistema Solar em 3D.
```

Antes de começar, o usuário aprovou um [plano de sete tarefas](https://github.com/ils15/sistema-solar-3d/blob/main/docs/pantheon/deepwork/PLAN.md). A primeira definiu os dados e como a interface controlaria a cena em Three.js. Quatro partes podiam então avançar separadamente — cena 3D, estilos, interação e testes com documentação. As duas últimas tarefas reuniam o trabalho e conferiam o resultado.

## Por que a equipe parou

A conversa começou com `build` no OpenCode 2.3.0. O Pantheon **2.13.1** respondeu `delegation_denied` às quatro tentativas. O agente principal fez as quatro partes em cópias separadas do projeto. A revisão de `@themis` continuou independente.

A [2.13.2](../help/whats-new.md) corrige esse bloqueio. Agora `build` pode chamar a equipe e `/pantheon-teamwork` passa a conversa para `@zeus`. As capturas e os resultados desta página são da execução original.

## O que a revisão encontrou

- **A câmera cortava Netuno.** A cena cabia na tela ao abrir, mas parte da órbita saía do quadro segundos depois. A correção levou em conta a órbita inteira ao calcular a distância da câmera.
- **Um clique encerrava a viagem.** Ao escolher outro planeta na cena, o visitante perdia o passeio. Agora a viagem segue a partir do planeta escolhido.

O [registro das revisões](https://github.com/ils15/sistema-solar-3d/blob/main/docs/pantheon/evidence/board-solar-system-3d.ndjson) mostra os bloqueios, as correções e as aprovações antes de juntar as partes.

## O último pedido

O usuário pediu [texturas mais realistas](https://github.com/ils15/sistema-solar-3d/blob/main/docs/prompts/08-texturas-realistas.md). O site passou a carregar mapas locais, com nuvens sobre a Terra e detalhes nos anéis de Saturno. Se um mapa falhar, a textura gerada pelo código continua disponível.

![Comparação das texturas geradas pelo código com os mapas reais aplicados aos astros](../../assets/solar-system/antes-depois.webp)

*Mapas do [Solar System Scope](https://www.solarsystemscope.com/textures/), redimensionados e convertidos para WebP sob [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Veja os [créditos por imagem](https://github.com/ils15/sistema-solar-3d/blob/main/src/assets/textures/CREDITS.md).*

## Como conferir

O [estudo de caso](https://github.com/ils15/sistema-solar-3d/blob/main/docs/ESTUDO-DE-CASO-PANTHEON.md) registra **70 de 70 verificações aprovadas** no computador, no celular e com movimento reduzido. Compare as [capturas em cada tela](https://github.com/ils15/sistema-solar-3d/tree/main/docs/evidence/screenshots) ou abra o [projeto](https://github.com/ils15/sistema-solar-3d) e rode o site localmente.

```bash
git clone https://github.com/ils15/sistema-solar-3d.git
cd sistema-solar-3d
npm ci
npm run dev
```
