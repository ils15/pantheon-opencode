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

Para ver o que ele faz hoje, abra o servidor com `npm start` e, em outro terminal, peça o CSV:

```bash
curl http://localhost:3000/api/metrics/export
```

```text
id,name,category,value,unit,changePercent,updatedAt
"m1","Monthly Recurring Revenue (MRR)","revenue",124500,"USD",12.4,"2026-11-13T00:00:00Z"
"m2","Active Subscribers","usage",3420,"count",8.1,"2026-11-13T00:00:00Z"
"m3","Net Revenue Churn","churn",1.2,"percent",-0.4,"2026-11-13T00:00:00Z"
```

Saem todas as categorias. Você vai pedir um filtro.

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

Este é o jeito de um plano no `PLAN.md`, aqui com duas etapas:

```markdown
## 2. Critérios de Conclusão (Done When)
- [ ] **G1** O teste da exportação passa *(coberto por T01)*
- [ ] **G2** O painel tem um botão de exportar *(coberto por T02)*

## 5. Tarefas & Critérios de Aceite
### ⏳ [T01] Rota de exportação
- **Fase:** 1 | **Agente Responsável:** @brontes | **Estado:** `in_progress`
- **Cobre:** G1
- **Critérios de Aceite (Fail-First):**
  - [ ] `test`: npm test *(falha antes da implementação)*

### 🚫 [T02] Botão de exportar
- **Fase:** 1 | **Agente Responsável:** @aphrodite | **Estado:** `blocked`
- **Depende de:** `T01`
- **Cobre:** G2
```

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

Com o servidor aberto, `curl "http://localhost:3000/api/metrics/export?category=usage"` deve trazer o cabeçalho e só a linha `Active Subscribers`.

`npm start` abre o servidor para você chamar a API. A tela em React do exemplo não tem uma etapa de build própria.

## A seguir

[Um projeto em fases](../guides/big-project.md) explica cada parte do plano. [Trabalho em paralelo](../concepts/parallel.md) mostra o que acontece quando as etapas não dependem umas das outras.
