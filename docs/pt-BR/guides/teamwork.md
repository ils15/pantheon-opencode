# Trabalhar em equipe

`/pantheon-teamwork` pega um objetivo, divide em partes que não se tocam e põe até quatro agentes nelas ao mesmo tempo.

```text
/pantheon-teamwork Traduza as telas de ajustes. Cada tela em src/screens/settings/ é independente. Pronto quando não sobrar texto no código e os testes passarem.
```

Veja como o Pantheon organizou da montagem à entrega no [Sistema Solar em 3D](../gains/solar-system.md).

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

## Revisar trabalho de outro agente

Crie a etapa com `init_step` e declare os arquivos em `ownedFiles`. Se outro agente já fez o commit numa branch local criada a partir do HEAD atual, registre a branch na cópia de integração com esta chamada de `pantheon_step_ledger`.

```json
{"action":"attach_ephemeral","stepKey":"scene","branch":"pantheon/eph/scene"}
```

O nome deve ser `pantheon/eph/<stepKey>`. Você pode informar o SHA completo esperado em `baseHead`. O registro descarta a aprovação anterior. Rode `verify_ephemeral` antes de integrar.

Para quatro branches aprovadas com a mesma base e arquivos distintos, comece com a árvore limpa. Para cada branch, rode `merge_ephemeral` em `preview` e depois `apply` com o token novo e `commit:false`. A partir da segunda, use `allowDirty:true` só se todas as mudanças locais vierem das integrações anteriores. Teste o conjunto e faça um único commit. Registre `record_mutation` e `record_verification` para cada etapa e chame `complete_step` antes de reutilizar os arquivos.

## Integrar em lote (em desenvolvimento)

Na raiz limpa do repositório, escolha de 2 a 16 etapas independentes aprovadas, com arquivos distintos e base igual ao HEAD atual. Cada etapa precisa de um comando de verificação repetível ou de um comando comum definido pelo usuário em `PANTHEON_MERGE_CHECK`. A verificação roda em um worktree temporário, onde dependências ignoradas pelo Git podem estar ausentes. Confira os comandos na prévia.

```json
{"action":"merge_ephemeral","mode":"preview","stepKeys":["scene","styles","ui","qa"]}
```

```json
{"action":"merge_ephemeral","mode":"apply","stepKeys":["scene","styles","ui","qa"],"confirmToken":"MERGE-…"}
```

Substitua `MERGE-…` pelo token da prévia e mantenha a ordem das etapas. O token vale por dez minutos e uma tentativa. Uma alteração na base ou na revisão exige nova prévia. Se os testes falharem, a árvore de integração permanece intacta. O lote grava um checkpoint durável antes do fast-forward. Se o processo de aplicação parar depois do fast-forward, execute `resume_mission` na mesma cópia de destino; a ação confere o commit, a árvore, os testes e as revisões registradas antes de concluir as etapas. O botão de retomada do Desktop executa essa recuperação antes de remover a pausa, então etapas pendentes não são iniciadas antes da reconciliação. Se o destino divergiu, a cópia mudou ou a evidência estiver malformada, a retomada do Desktop retorna um erro de recuperação manual e mantém a missão pausada. A tecla de retomada do TUI ainda altera diretamente o estado da missão; use `resume_mission` no TUI ao recuperar um lote interrompido. Se o HEAD ainda estiver na base registrada, a recuperação remove o checkpoint pendente e exige uma nova prévia. Uma queda pode deixar no Git um worktree temporário de integração; a recuperação ainda não remove esse resíduo automaticamente.
