# Decidir com o conselho

`/pantheon` faz a mesma pergunta a dois ou três especialistas, que respondem sem ver um ao outro. `@zeus` compara as respostas e entrega uma recomendação.

```text
/pantheon Nossa API deve ir de REST para GraphQL? Temos 40 rotas, dois aplicativos de celular e um time de três pessoas.
```

Dê os fatos que pesam na escolha, como tamanho, prazo e time. Sem eles, todo mundo responde no geral.

## O que você recebe

- **A recomendação**, com o quanto eles têm certeza.
- **Onde discordaram**, e por que um lado venceu.
- **A objeção que perdeu**, se tinha prova. Ela nunca é escondida.

## Como o empate se resolve

1. **Quem entende do assunto.** Em segurança, `@themis` pesa mais. Em dados, `@demeter`.
2. **Quem trouxe prova.** Uma linha do código ou a saída de um comando pesa mais que uma opinião.
3. **Você.** Se continuar empatado, duas ou três opções chegam até você.

Dois agentes no mesmo modelo contam como um voto só, porque tendem a errar igual. Para ter discordância de verdade, [use modelos diferentes](models-and-cost.md).

## Olhar antes de discutir

```text
/pantheon --research Qual fila devemos usar para enviar e-mails?
```

Com `--research`, `@apollo` primeiro reúne o que o projeto já tem.

## Quando vale a pena

Um conselho custa três ou quatro chamadas a um modelo. Use para escolhas difíceis de desfazer: arquitetura, banco de dados, login, uma biblioteca da qual tudo vai depender. Para o que dá para reverter amanhã, pergunte a um agente só.

> [!TIP]
> Guarde a decisão quando ela sair: `@iris Registre isto como ADR, com o motivo e a opção que recusamos.`
