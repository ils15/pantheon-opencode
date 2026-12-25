# Variáveis de ambiente

Você não precisa de nenhuma para usar o Pantheon. Elas são lidas quando o OpenCode abre, então defina antes:

```bash
export PANTHEON_MAX_WORKERS=2
opencode
```

## As mais úteis

| Variável | Padrão | O que faz |
|---|---|---|
| `PANTHEON_MAX_WORKERS` | `4` | Quantos agentes trabalham ao mesmo tempo. De 1 a 32. `0` tira o limite. |
| `PANTHEON_MAX_MISSION_COST_USD` | sem teto | Acima desse custo, nenhum agente novo começa. |
| `PANTHEON_MERGE_CHECK` | `auto` | O que roda depois de juntar a branch de um agente: `auto` repete as conferências das etapas, `off` não roda nada, ou escreva um comando, como `npm test`. |
| `PANTHEON_NON_INTERACTIVE` | desligada | `1` faz o que precisa de aprovação falhar na hora. Para scripts e servidores. |
| `PANTHEON_COMMAND_AUTOSUGGEST` | ligada | `0` desliga sugestões como "isto combina com `/pantheon-audit`". |

## Segurança

| Variável | Padrão | O que faz |
|---|---|---|
| `PANTHEON_J1_RISK_SCORE` | desligada | Filtro de risco: `shadow` só registra, `enforce` bloqueia. Cada nota é uma chamada paga. |
| `PANTHEON_J1_ENFORCE_THRESHOLD` | `0.8` | A partir de que nota, entre 0 e 1, `enforce` bloqueia. |

## Imagens

| Variável | O que faz |
|---|---|
| `PANTHEON_VISION_MODEL` | O modelo que descreve imagens |
| `PANTHEON_VISION_MODE` | `auto`, `native` ou `tool` |
| `OPENCODE_API_KEY` | Chave dos modelos do próprio OpenCode |

## Memória e custo

| Variável | Padrão | O que faz |
|---|---|---|
| `PANTHEON_MEMORY_EMBEDDINGS` | desligada | Busca por sentido. Precisa da próxima também. |
| `PANTHEON_MEMORY_EMBEDDINGS_CONSENT` | desligada | `1` permite enviar o texto das memórias a um provedor. |
| `PANTHEON_COST_OFFLINE` | desligada | `1` proíbe buscar preços na internet. |

## Painel por HTTP

| Variável | Padrão | O que faz |
|---|---|---|
| `PANTHEON_COCKPIT` | desligada | `1` oferece o estado do projeto, só para leitura, a programas do mesmo computador. |
| `PANTHEON_COCKPIT_PORT` | `4747` | A porta. Endereços de fora do seu computador são recusados. |

As mais raras, para quem desenvolve o Pantheon, estão na [lista completa](../../reference/env-vars.md) (em inglês).
