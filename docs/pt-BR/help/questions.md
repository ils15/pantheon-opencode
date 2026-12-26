# Perguntas frequentes

Respostas curtas para o que se pergunta antes de instalar. Cada uma leva à página com o resto.

## O Pantheon é grátis?

Sim. Ele é aberto, com licença MIT. O que custa dinheiro é o modelo, que você já paga ao seu provedor. O Pantheon acrescenta texto a cada conversa e, quando chama outros agentes, conversas novas. Veja [Modelos e custo](../guides/models-and-cost.md).

## Quanto custa um trabalho?

Depende do modelo e do trabalho. No nosso teste, com um modelo barato e projetos de até 32 arquivos, cada trabalho certo custou US$ 0,0123. Um agente só, sem o Pantheon, custou US$ 0,0111. Veja [Resultados medidos](../gains/measured.md).

## Ele acerta mais que um agente só?

Não provamos isso. No último teste, o Pantheon acertou 35 de 37 e um agente só, 33 de 36, uma diferença que pode ser acaso. O que ele acrescenta é a revisão da mudança de risco por quem não a escreveu, limites para cada papel e planos que continuam de um dia para o outro. Veja [Com e sem o Pantheon](../gains/compare.md).

## Quais modelos funcionam?

Qualquer um que o OpenCode use e que saiba chamar ferramentas. Dá para escolher um diferente para cada agente. Veja [Modelos e custo](../guides/models-and-cost.md).

## Preciso decorar os oito nomes?

Não. Fale com `@zeus`, ou deixe-o como [o padrão](../start/install.md#deixar-zeus-como-padrão). Ele chama os outros quando ajudam.

## Ele muda arquivos sem perguntar?

Ele muda os arquivos que o pedido exige, como o agente do próprio OpenCode. Pergunta antes de começar um plano, e publicar espera o seu sim. Para aprovar cada edição, ponha `edit` como `ask` nas `permissions` do OpenCode. Veja [Limites e aprovações](../concepts/limits.md).

## Meu código vai para vocês?

Não. Ele vai só para o provedor do modelo que você escolheu. Veja [O que sai do seu computador](privacy.md).

## Funciona com os agentes e regras que já tenho?

Sim. Seus agentes continuam, todos leem o seu `AGENTS.md`, e as suas `permissions` valem mais que as do Pantheon.

## Posso usar num projeto só?

Sim. Veja [Em um projeto só](../start/install.md#em-um-projeto-só).

## Funciona no Windows?

Sim, e também no Linux e no macOS. No Windows com WSL, instale em cada lado em que você usa o OpenCode. Veja [Compatibilidade](../reference/compatibility.md).

## Dá para usar com Claude Code, Cursor ou outra ferramenta?

Não no lugar do OpenCode, que é onde o Pantheon roda. Outra ferramenta pode [passar um trabalho para ele](../guides/other-agents.md).

## Como eu removo?

```bash
opencode plugin remove pantheon-opencode
```

Seu código fica como está. Veja [Remover](../start/install.md#remover).
