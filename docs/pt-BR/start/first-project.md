# Um projeto inteiro

Você vai pegar um painel pequeno, pedir algo que mexe no servidor e na tela, aprovar o plano e ver as partes saindo com prova.

Faça [sua primeira tarefa](first-task.md) antes. Este guia usa mais agentes, então também gasta mais do seu modelo.

## 1. Pegue o projeto

```bash
git clone --depth 1 https://github.com/ils15/pantheon-opencode.git
cp -r pantheon-opencode/examples/saas-dashboard meu-painel
cd meu-painel
git init && git add . && git commit -m "ponto de partida"
npm test
```

Ele tem um servidor (`src/server`), uma tela em React (`src/client`) e cinco testes que passam sem instalar nada.

## 2. Peça um plano

Abra o OpenCode nessa pasta e escreva:

```text
/pantheon-deepwork Deixe o usuário filtrar as métricas por categoria, na tela e na exportação CSV. Pronto quando a API aceitar ?category=, o CSV respeitar o filtro e houver testes para os dois.
```

`@athena` lê o código e volta com o plano. `@zeus` mostra o plano inteiro na conversa e só depois pergunta se pode começar.

## 3. Leia antes de aprovar

Três perguntas bastam:

1. **Os objetivos dizem o que você pediu?** Eles são a parte `done_when`.
2. **Cada etapa tem uma conferência que você aceitaria?** "O teste `category filter` passa" é boa. "Funciona corretamente" não é.
3. **Tem algo ali que você não pediu?** Diga. Volta uma nova versão do plano.

## 4. Acompanhe

`/pantheon-cockpit`, depois `3` para ver as etapas.

![Página Etapas do painel](../../assets/screens/terminal-steps.pt-BR.png)

*Tela do próprio Pantheon, desenhada com dados de exemplo.*

Aqui o servidor vem primeiro, com `@brontes`, porque a tela depende dele. `@aphrodite` começa quando a API estiver pronta.

## 5. Pare e volte

Feche o OpenCode no meio, se quiser. O plano está em `.pantheon/deepwork/`. Para continuar:

```text
/pantheon-deepwork --list
/pantheon-deepwork --resume category-filter
```

O nome depois de `--resume` é o que aparece na lista.

## 6. Confira o resultado

```bash
npm test
git diff --stat
npm start
```

`npm start` abre o servidor para você chamar a API. A tela em React do exemplo não tem uma etapa de build própria.

## A seguir

[Um projeto em fases](../guides/big-project.md) explica cada parte do plano. [Trabalho em paralelo](../concepts/parallel.md) mostra o que acontece quando as etapas não dependem umas das outras.
