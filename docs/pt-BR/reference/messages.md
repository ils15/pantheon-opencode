# Avisos e recusas

O que o Pantheon escreve na conversa quando algo pede atenção, por que aparece e o que fazer.

Os textos são reais: saíram do Pantheon 2.13.1 no OpenCode 2.6.7. São escritos para o agente, em inglês, e na maioria das vezes ele resolve sozinho.

## Avisos

### A mudança não foi testada

```text
[Pantheon] NOT CHECKED
Nothing ran after your last change to src/auth/sessions.mjs.
Run the narrowest command that covers it, repair what fails, then answer. If nothing here can check it, say so in the answer.
```

**Por quê:** `@zeus` mudou o código e ia responder sem rodar nada. O aviso vem uma vez.

**O que fazer:** nada. Se a resposta disser que não havia como conferir, teste você.

### A mudança pede revisão

```text
[Pantheon] REVIEW DUE
This change touches what a mistake would damage:
- src/auth/sessions.mjs (access or secrets)
When the work is complete, dispatch @themis before you answer the user. Send what counts as done and the checks that ran; the diff goes with it. Then answer with what was done and where, not with the verdict.
```

**Por quê:** a mudança mexe em dados gravados, API, acesso ou segredos, ou numa função que outros arquivos usam. Com o modelo de decisão ligado, o motivo também pode ser `the decision assistant sees a risk`, ou seja, ele viu um risco. Se `@zeus` for terminar sem a revisão, recebe mais um aviso:

```text
It was not reviewed. Dispatch @themis now, or tell the user that nobody reviewed it.
```

Ou seja: chame `@themis` agora, ou diga à pessoa que ninguém revisou.

**O que fazer:** leia o fim da resposta. É um aviso, não uma trava, e [você sempre pode pedir a revisão](../guides/review.md).

### O trabalho foi anunciado, não feito

```text
[Pantheon] NOT DONE YET
Your turn is ending on what you are about to do, and nothing was changed. After this answer nothing else runs.
```

**Por quê:** o agente escreveu "vou montar a página" e ia parar ali. O aviso vem uma vez.

**O que fazer:** nada. Se a resposta ainda só prometer, peça de novo.

### A mesma chamada, três vezes

```text
[Pantheon: identical call 3 times in a row, same result. Use what you have or change the approach.]
```

**Por quê:** o agente estava se repetindo e gastando a sua cota.

## Recusas por papel

| O que foi tentado | A resposta |
|---|---|
| `@themis` muda um arquivo pelo terminal, com `sed -i` | `shell denied: 'themis' may not write src/server/metrics.mjs. Leave the change to the agent that owns the file.` |
| `@themis` roda `git push` | `` shell denied: `git push` changes files or history, and a reviewer only reads and runs checks. `` |
| `@iris` roda `npm publish` | `Permission denied: shell` |
| `@iris` edita o seu código | `Permission denied: edit` |
| `@athena` escreve um arquivo | `No tool named "write" is currently available.` |

**O que fazer:** peça ao agente certo, ou [mude o limite](../concepts/agents.md#mudar-um-limite).

Um script que `@themis` roda ainda pode gravar arquivos, porque o Pantheon não sabe o que há dentro dele. Nesse caso ele compara o projeto antes e depois, e avisa:

```text
[Pantheon] This command changed files, and a reviewer changes none: src/b.js. Name them in your report so they can be undone.
```

## Recusas num plano

| O que aconteceu | A resposta |
|---|---|
| Uma etapa foi dada como pronta sem prova | `Task "T01" is not done yet: criterion #0 (npm test) not verified.` |
| O agente disse que o teste passou, e o Pantheon viu falhar | `` `npm test` ended with exit code 1, so it does not prove this. Fix it, run it again, and then record the result. `` |
| Uma etapa tentou começar antes daquela de que depende | `launch guard: T02 depends on T01, not done yet` |

**O que fazer:** nada, a não ser que se repita. Veja [Etapas e provas](../concepts/steps.md).

## Recusas no trabalho em paralelo

| O que aconteceu | A resposta |
|---|---|
| Dois trabalhadores querem o mesmo arquivo | `Step "api2" has overlapping ownedFiles with concurrent same-wave step(s) "api": src/api/orders.mjs` |
| Você pausou a equipe | `The user paused this mission, so no new worker starts.` |
| Você tem mudanças sem commit | `This worker started from the last commit and did not see these changes.` |
| O `plan` tenta iniciar quem edita | `@plan does not edit files, so it cannot have @brontes do it. From here only @apollo can start, to read and search.` |
| Um trabalhador tenta iniciar outro | `A worker cannot start another worker. Hand the result back to whoever started it.` |

**O que fazer:** no primeiro, espere o outro terminar. No segundo, aperte `p` no painel. No terceiro, faça o commit antes, se o trabalho depende dessas mudanças. No quarto, mude a conversa para `@zeus` ou `build`. No último, nada. [Quem pode iniciar quem](agents.md#quando-você-fala-com-um-agente-que-não-é-do-pantheon).

## Não é nenhum destes?

Veja [Problemas comuns](../help/problems.md).
