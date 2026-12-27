# Trabalhar em equipe

`/pantheon-teamwork` pega um objetivo, divide em partes que não se tocam e põe até quatro agentes nelas ao mesmo tempo.

```text
/pantheon-teamwork Traduza as telas de ajustes. Cada tela em src/screens/settings/ é independente. Pronto quando não sobrar texto no código e os testes passarem.
```

Veja como a equipe revisou a câmera e a viagem guiada no [Sistema Solar em 3D](../gains/solar-system.md).

## O que acontece

1. **Primeiro, perguntas.** Se o objetivo não está claro, você responde antes de algo começar.
2. **O plano.** Cada parte tem um dono, seus arquivos e sua prova. Você aprova.
3. **O trabalho.** Cada agente trabalha na [sua própria cópia](../concepts/parallel.md) do projeto.
4. **A revisão.** Quem escreveu uma parte não a aprova.
5. **A junção.** Uma parte por vez, com os testes de novo depois de cada uma.

## Acompanhe a equipe

Em `/pantheon-cockpit`, a página **Equipe** mostra quem faz o quê, há quanto tempo e a que custo.

![Página Equipe do painel](../../assets/screens/terminal-team.pt-BR.png)

*Tela do próprio Pantheon, desenhada com dados de exemplo.*

Aperte `t` para ver a ordem entre as partes, e `o` para abrir a conversa de um agente.

## Objetivos bons e ruins

| Funciona bem | Funciona mal |
|---|---|
| Doze telas com a mesma mudança | Uma tela com doze mudanças |
| Testes para módulos que não dependem um do outro | Reescrever o centro do sistema |
| Uma rota e uma tela, com o formato entre elas já decidido | Uma rota e uma tela, com o formato em aberto |

Se o objetivo não tem partes que rodem separadas, o Pantheon avisa e usa um agente só.

## Mudar quantos trabalham juntos

O padrão é quatro. Para menos ou mais, defina antes de abrir o OpenCode:

```bash
export PANTHEON_MAX_WORKERS=2
```

Mais agentes gastam mais rápido, e nem sempre terminam antes: alguém ainda precisa revisar e juntar tudo.

## Fases ou equipe?

Os dois usam o mesmo tipo de plano. Use [um projeto em fases](big-project.md) quando uma etapa depende da outra. Use a equipe quando as partes são independentes.
