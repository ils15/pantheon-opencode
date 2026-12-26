# Um projeto em fases

`/pantheon-deepwork` é para o trabalho que não cabe em uma conversa. O plano fica em arquivos, cada etapa precisa de prova, e você pode parar e voltar.

```text
/pantheon-deepwork Adicione login com Google. Pronto quando um usuário novo conseguir entrar, um antigo mantiver a conta e os dois casos tiverem testes.
```

## O que acontece

1. `@athena` lê o projeto e escreve o plano.
2. Você vê o plano inteiro, responde às decisões em aberto e aprova.
3. `@zeus` faz as etapas em ordem, ou passa as independentes aos construtores, em paralelo.
4. `@themis` revisa no fim de cada fase.
5. `@zeus` confere os objetivos e diz o que falta.

## Como é um plano

```json
{
  "plan_id": "csv-export",
  "title": "Exportação CSV",
  "intent": "Deixar as pessoas baixarem as métricas",
  "done_when": ["O teste da exportação passa", "O painel tem um botão de exportar"],
  "tasks": [
    {
      "id": "T01",
      "title": "Rota de exportação",
      "agent": "brontes",
      "covers": ["G1"],
      "depends_on": [],
      "acceptance": [
        { "kind": "test", "check": "node --test tests/export.test.mjs", "fails_now": true }
      ]
    },
    {
      "id": "T02",
      "title": "Botão de exportar",
      "agent": "aphrodite",
      "covers": ["G2"],
      "depends_on": ["T01"],
      "acceptance": [{ "kind": "test", "check": "npm test", "fails_now": true }]
    }
  ]
}
```

- **`done_when`** guarda os objetivos. O primeiro é `G1`, o segundo é `G2`.
- **`covers`** diz quais objetivos a etapa entrega. Enquanto um objetivo não tem etapa, nada começa.
- **`depends_on`** dá a ordem. Etapas que não dependem de nada podem rodar juntas.
- **`acceptance`** é a prova que cada etapa precisa. Veja [Etapas e provas](../concepts/steps.md).

Você não escreve esse arquivo. Conhecê-lo ajuda na hora de ler um plano.

## Parar e continuar

```text
/pantheon-deepwork --list
/pantheon-deepwork --status csv-export
/pantheon-deepwork --resume csv-export
```

Tudo fica em `.pantheon/deepwork/<nome>/`: `plan.json` é o plano, `PLAN.md` é o mesmo plano para você ler, e `journal.ndjson` é o histórico. O Git [deixa essa pasta de fora](../reference/files.md) dos seus commits.

## Menos pausas

Com `--full-auto`, uma revisão que não acha nada grave não para o trabalho. O plano continua esperando o seu sim, e os commits e deploys também.

```text
/pantheon-deepwork --full-auto "Levar os relatórios para a API nova"
```

## Quando não usar

Um plano tem custo: `@athena` lê o projeto, você lê o plano, cada fase tem revisão. Para algo que cabe em poucas mensagens, [peça direto](small-change.md).
