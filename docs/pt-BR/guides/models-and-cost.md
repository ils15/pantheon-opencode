# Modelos e custo

O Pantheon não vende nem inclui modelos. Cada agente usa o que você escolher no OpenCode, e a conta vem do provedor.

## Escolha um modelo para cada agente

Em `/pantheon-settings` → **Modelos**, cada agente tem uma linha. Uma linha vazia usa o modelo da conversa.

Para usar um modelo fora da lista, escreva em `.pantheon/active-preset.json`:

```json
{
  "version": 1,
  "overrides": {
    "agents": {
      "zeus": { "model": "provider-a/large", "variant": "medium" },
      "apollo": { "model": "provider-a/small" },
      "themis": { "model": "provider-b/large" }
    }
  }
}
```

Os nomes acima são exemplos. `opencode models` lista os de verdade.

## Onde um modelo melhor compensa

| Agente | Sugestão |
|---|---|
| `@zeus` | Um bom modelo de código: ele faz a maior parte do trabalho, e é aqui que fica quase todo o uso. |
| `@athena` | Um modelo forte. Um plano ruim estraga tudo o que vem depois. |
| `@themis` | Um modelo **diferente** do que escreve. O mesmo modelo tende a repetir o mesmo erro. |
| `@brontes`, `@aphrodite`, `@demeter` | Um bom modelo de código. Entram nas partes em paralelo ou quando você chama. |
| `@apollo`, `@iris` | Um barato. Buscar e escrever commits pedem pouco. |

São sugestões, não medições.

## Exija uma rota exata para uma etapa delegada

Em uma chamada `execute_step` ou `spawn_ephemeral` que precise usar um provedor e modelo específicos, informe `model` explicitamente:

```json
{
  "action": "execute_step",
  "stepKey": "implement-api",
  "agent": "brontes",
  "objective": "Implementar a alteração da API",
  "model": { "providerID": "provider-a", "id": "large", "variant": "high" }
}
```

Essa rota explícita tem prioridade sobre a configuração de modelo do agente, o preset selecionado e a rota da sessão pai ou restaurada. O Pantheon cria ou reutiliza a sessão e confere o modelo, o agente, o ID da sessão, o vínculo com a sessão pai e o diretório de trabalho canônico informados pelo host antes de enviar qualquer prompt. Uma variante omitida aceita a variante `default` do host. Variantes explícitas, inclusive `default`, precisam passar pela validação do catálogo e corresponder exatamente à variante informada pelo host. Se o catálogo estiver indisponível ou o host não informar algum campo necessário, a etapa para com erro. Chamadas sem `model` mantêm a herança normal do OpenCode e a configuração do projeto.

## Veja quanto gastou

```text
@zeus Quanto gastamos nos últimos 7 dias, por agente?
```

O número vem do banco que o OpenCode guarda no seu computador. Se o provedor não informa o preço, a linha mostra `—` e o total avisa que é parcial.

No painel, o custo da conversa atual aparece na primeira página.

Na barra lateral, o gasto dos subagentes soma os custos informados por sessão, inclusive dos agentes que não cabem na lista. O detalhamento por modelo lê o histórico de até oito sessões por atualização.

## Veja quanto do limite resta

A barra lateral e a primeira página do painel mostram, para cada provedor em que você entrou, quanto do limite já foi usado e quando ele recomeça. De 80% em diante o número muda de cor. [Quais provedores ele lê](../../tui-quota-providers.md) (em inglês).

## Defina um teto

```bash
export PANTHEON_MAX_MISSION_COST_USD=5
```

Acima dele, nenhum agente novo começa. Os que já estão trabalhando terminam.

## Tenha um reserva

Se o provedor cair ou sua cota acabar, o Pantheon pode seguir com outro modelo. Vem desligado, porque outro modelo é outra conta. No `opencode.jsonc`:

```json
{
  "plugins": [
    {
      "package": "pantheon-opencode",
      "options": {
        "fallback_models": {
          "zeus": ["provider-b/large"],
          "*": ["provider-b/small"]
        }
      }
    }
  ]
}
```

`*` vale para os agentes sem lista própria. A troca aparece na conversa, e depois de 30 minutos o Pantheon volta para o primeiro modelo.

Etapas que exigem explicitamente um modelo reservam a sessão desde a verificação do modelo até o envio do prompt. O fallback e a restauração automáticos aguardam o fim da etapa, mantendo a rota solicitada durante todo o envio.

## Gaste menos

- Peça a `@zeus` e deixe ele escolher. Ele trabalha sozinho, a menos que outro agente acrescente algo.
- Comece uma conversa nova para um assunto novo. A antiga é enviada de novo a cada mensagem.
- Não divida trabalho pequeno entre agentes: cada um começa lendo.

O que já foi medido está em [Resultados medidos](../gains/measured.md).

## Exigir um modelo ao delegar (em desenvolvimento)

Em `execute_step` e `spawn_ephemeral`, informe `"model":{"providerID":"provedor","id":"modelo","variant":"high"}`. Use os identificadores do catálogo do OpenCode. A variante é opcional. Se o catálogo estiver indisponível ou a sessão criada ou retomada divergir do pedido, o agente não recebe o prompt. Sem `model`, a herança normal continua valendo. O painel distingue o pedido da rota observada. No Desktop, os detalhes de sessão exigem a opção de dados completos.
