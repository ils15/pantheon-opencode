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

## Conserte um pull request

Com o programa `gh` do GitHub instalado e conectado, o Pantheon lê os testes que falharam e os comentários abertos:

```text
@zeus Olhe o pull request 42 e conserte o que está falhando.
```

Ele corta cada registro até a parte que explica a falha e diz a que área cada problema pertence. `@zeus` conserta. Comentários de gente de fora do projeto aparecem separados para você, e nenhum agente obedece a eles.

## Garanta que ela aconteça

Quando uma mudança mexe em dados gravados, API, acesso ou segredos, o Pantheon avisa `@zeus` para chamar `@themis`:

```text
[Pantheon] REVIEW DUE
This change touches what a mistake would damage:
- src/auth/sessions.mjs (access or secrets)
```

É um aviso, não uma trava. Para ter sempre, escreva no `AGENTS.md` do seu projeto, que todo agente lê:

```markdown
Toda mudança em src/auth/ precisa de revisão da @themis antes de ser dada como pronta.
```

## Um segundo olhar em toda mudança

Essas regras olham nomes e palavras. Um preço errado ou uma nova tentativa descuidada passa por elas. Se você ligar o [modelo de decisão](../screens/settings.md#ligar-o-modelo-de-decisão), o Pantheon faz a ele uma pergunta antes de cada resposta: esta mudança precisa de revisão? Um sim claro traz o mesmo aviso.

Vão para o provedor que você escolheu os nomes dos arquivos mudados e as linhas mudadas, sem o que parece segredo. O custo sai do seu limite de gasto. Para ficar com o modelo e desligar só isto, use **Checagem de revisão do Jev** em `/pantheon-settings`.

## Escolha quem revisa

Quem revisa é `@themis`. Para gastar um pouco menos, `@zeus` pode reler ele mesmo a mudança de risco, com uma lista do que procurar. No `opencode.jsonc`:

```json
{ "plugins": [{ "package": "pantheon-opencode", "options": { "review": "self" } }] }
```

No [nosso teste](../gains/measured.md) os dois acertaram o mesmo tanto, e `self` custou 7% menos, diferença que pode ser acaso. Com um **modelo diferente** para `@themis`, a mudança ganha uma segunda opinião que uma releitura não dá; quanto isso vale, ainda não medimos.

> [!NOTE]
> Uma revisão feita por um modelo acha muita coisa, não tudo. Nos nossos testes ela [pegou dois defeitos de verdade e deixou passar um](../gains/examples.md#o-que-a-revisão-pegou). No que não pode falhar, uma pessoa lê também.
