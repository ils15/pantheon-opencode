# Pedir uma revisão

`@themis` lê a mudança e dá um veredito. Ela não escreve o código que revisa, e as edições dela no projeto são bloqueadas.

## Revise o que você acabou de fazer

```text
@themis Revise as mudanças que ainda não têm commit. Foco no login e nos dados que vêm do usuário.
```

Ela responde com um de três vereditos:

| Veredito | O que quer dizer |
|---|---|
| `APPROVE` | Nada a corrigir. |
| `APPROVE_WITH_NOTES` | Pode entrar. Há sugestões. |
| `BLOCK` | Algo precisa ser corrigido antes, com o arquivo e a linha. |

## Audite o projeto

```text
/pantheon-audit
```

| Opção | O que faz | Usa modelo |
|---|---|---|
| `--light` | Só as conferências automáticas rápidas | Para passar o trabalho, não para conferir |
| nenhuma | As conferências rápidas e depois a revisão de `@themis` | Sim |
| `--full` | A revisão acontece mesmo se as conferências rápidas falharem | Sim |
| `--plan` | Só diz como conferir uma mudança grande | Sim |

As conferências rápidas precisam do Python 3.

## Conserte um pull request

Com o programa `gh` do GitHub instalado e conectado, o Pantheon lê os testes que falharam e os comentários abertos:

```text
@zeus Olhe o pull request 42 e conserte o que está falhando.
```

Ele corta cada registro até a parte que explica a falha e entrega cada problema ao agente certo. Comentários de gente de fora do projeto aparecem separados para você, e nenhum agente obedece a eles.

## Garanta que ela aconteça

`@zeus` chama uma revisão para mudanças de risco, mas nada obriga. Para ter sempre, escreva no `AGENTS.md` do seu projeto, que todo agente lê:

```markdown
Toda mudança em src/auth/ precisa de revisão da @themis antes de ser dada como pronta.
```

> [!NOTE]
> Uma revisão feita por um modelo acha muita coisa, não tudo. No que não pode falhar, uma pessoa lê também.
