# Etapas e provas

Uma etapa só fica pronta quando existe uma prova de que ela funciona. O Pantheon guarda o comando, o resultado e quem rodou.

## O que conta como prova

Cada etapa de um plano nasce com um critério que falha hoje. Por exemplo:

```json
{ "kind": "test", "check": "node --test tests/export.test.mjs", "fails_now": true }
```

Quando o comando passa, o registro diz de onde veio a informação:

- **Visto pelo Pantheon:** o plugin viu aquele comando exato terminar bem.
- **Declarado pelo agente:** o agente disse que passou, e mais ninguém viu.

Se o Pantheon viu o comando falhar, o critério não passa, diga o agente o que disser. Esta é a resposta real a um agente que registrou "5 testes passaram" quando dois tinham falhado:

```text
`npm test` ended with exit code 1, so it does not prove this. Fix it, run it again, and then record the result.
```

Ou seja: o comando terminou com erro, então não prova nada. E isto é o que volta quando ele tenta fechar a etapa assim mesmo:

```text
Task "T01" is not done yet: criterion #0 (npm test) not verified.
```

## Consertos começam pelo defeito

Num conserto, o agente primeiro grava um teste que mostra o defeito. Só depois muda o código. Assim fica provado que o teste pegava o problema.

## Voltar atrás

Antes de uma etapa começar, o Pantheon guarda uma foto do projeto dentro do Git, sem criar commits no seu histórico. Se a etapa der errado, peça para desfazer:

```text
@zeus Desfaça a etapa da exportação em CSV.
```

Se outra etapa pronta depende dela, o pedido é recusado e o Pantheon diz qual.

## Onde ver

`/pantheon-cockpit`, tecla `3`. Cada etapa mostra o dono, o estado e o que está faltando.

![Página Etapas do painel](../../assets/screens/terminal-steps.pt-BR.png)

*Tela do Pantheon desenhada com dados de exemplo.*

| Estado | O que quer dizer |
|---|---|
| Pronta | Tem prova. |
| Em andamento | Um agente está nela. |
| Na fila | Espera outra etapa terminar. |
| Bloqueada | Parou por uma falha ou uma decisão. O motivo aparece embaixo. |
| Interrompida | O OpenCode fechou com um agente nela. Pode começar de novo. |
| Cancelada | Você parou. Não entra no total. |
