# Sistema Solar em 3D

Com um pedido para criar um site animado em 3D, o Pantheon planejou, implementou e testou uma experiência interativa sobre o Sistema Solar. O usuário aprovou o plano inicial e, após a primeira entrega, pediu mapas mais realistas.

![Visão geral do Sistema Solar no computador, com as órbitas e os controles da cena](../../assets/solar-system/desktop-hero.webp)

## Do pedido ao plano

O usuário usou `/pantheon-teamwork` para pedir um site moderno sobre o Sistema Solar. O Pantheon organizou o trabalho em sete tarefas no Deepwork, com critérios de aceite para a cena, os controles, o conteúdo em português, a acessibilidade e os testes no navegador. A aprovação do usuário liberou a implementação. [Pedido original](https://github.com/ils15/sistema-solar-3d/blob/main/docs/prompts/01-comando-inicial.md) · [Plano aprovado](https://github.com/ils15/sistema-solar-3d/blob/main/docs/pantheon/deepwork/PLAN.md)

## Como o Pantheon dividiu o trabalho

Zeus iniciou o projeto em Vite e definiu os dados dos astros e o contrato entre a interface e a cena em Three.js. Sobre essa base, preparou quatro briefings com objetivos, arquivos sob responsabilidade de cada frente e critérios de entrega.

| Frente | O que entregou |
|---|---|
| Cena 3D | Sol, oito planetas, órbitas, anéis, luas e câmera com foco em cada astro |
| Design e CSS | Layout responsivo, foco visível e suporte a movimento reduzido |
| Interface | Controles da simulação, viagem guiada, painel de detalhes e catálogo com filtros |
| Testes e documentação | Roteiro Playwright, capturas e instruções para rodar o site |

Nesta execução, Zeus implementou as frentes em branches de trabalho isoladas e Themis revisou cada uma antes da integração. Os briefings mostram como uma tarefa ampla se transforma em partes prontas para delegar. [Briefings de execução](https://github.com/ils15/sistema-solar-3d/tree/main/docs/prompts) · [Guia de trabalho em equipe](../guides/teamwork.md)

## Da integração ao acabamento

O Pantheon integrou as partes revisadas, conferiu a navegação e rodou o site no navegador. A pedido do usuário, incorporou mapas do Solar System Scope em WebP, acrescentou uma camada de nuvens à Terra e aplicou uma textura radial aos anéis de Saturno. As texturas geradas pelo código ficaram disponíveis quando um mapa não carrega.

![Comparação das texturas geradas pelo código com os mapas reais aplicados aos astros](../../assets/solar-system/antes-depois.webp)

*Mapas do [Solar System Scope](https://www.solarsystemscope.com/textures/), redimensionados e convertidos para WebP sob [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Veja os [créditos por imagem](https://github.com/ils15/sistema-solar-3d/blob/main/src/assets/textures/CREDITS.md).*

## O que foi entregue

O site reúne uma cena 3D navegável, viagem guiada, catálogo filtrável e comparativo de tamanhos e distâncias. O Deepwork registrou **7 de 7 tarefas concluídas**, e o teste final aprovou **70 de 70 verificações** em computador, celular e com movimento reduzido. [Repositório do projeto](https://github.com/ils15/sistema-solar-3d) · [Capturas do resultado](https://github.com/ils15/sistema-solar-3d/tree/main/docs/evidence/screenshots)

```bash
git clone https://github.com/ils15/sistema-solar-3d.git
cd sistema-solar-3d
npm ci
npm run dev
```
