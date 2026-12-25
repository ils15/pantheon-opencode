# Limites e aprovações

O Pantheon bloqueia algumas coisas sempre, pergunta em outras e faz o resto sozinho. Esta página diz qual é qual.

## Bloqueado sempre

| O quê | Detalhe |
|---|---|
| Edição por quem não constrói | `@zeus`, `@athena`, `@apollo`, `@themis` e `@iris` não editam seu código, nem pelo terminal. |
| Dois agentes no mesmo arquivo | Um trabalhador que edita fora dos arquivos dele é recusado. |
| Mais de quatro ao mesmo tempo | O quinto espera, e o painel diz por quem. |
| Subagente chamando subagente | Só quem conversa com você distribui trabalho. |
| Dizer que terminou sem prova | Uma tarefa de um plano só fecha com evidência. Veja [Etapas e provas](steps.md). |

## Pergunta antes

- **Decisões do plano.** O que muda o rumo vira uma pergunta com opções e uma recomendação.
- **O plano inteiro**, antes da primeira linha de código.
- **Uma edição que as regras barraram.** Você pode liberar. O sim vale só para aquela edição exata, por 15 minutos. Sem resposta, continua barrada.
- **Juntar o trabalho de um trabalhador** que ninguém revisou.

Um agente chamado por outro nunca pergunta a você. Ele devolve a dúvida, e quem o chamou faz a pergunta. Assim você não recebe três janelas ao mesmo tempo.

## Limites de gasto

Os dois ficam nas variáveis de ambiente do terminal em que você abre o OpenCode:

```bash
export PANTHEON_MAX_WORKERS=2
export PANTHEON_MAX_MISSION_COST_USD=5
opencode
```

- **Trabalhadores ao mesmo tempo:** de 1 a 32. O padrão é 4, e `0` tira o limite.
- **Custo da conversa:** acima do valor, nenhum trabalhador novo começa. Os que já estão rodando terminam. Sem essa variável não há teto. Se o seu provedor não informa o custo, o limite não tem como agir.

## Filtro de risco, opcional

O Filtro de Risco (J1) dá uma nota de risco a cada comando antes de ele rodar. Vem desligado, porque cada nota é uma chamada paga a um modelo.

| `PANTHEON_J1_RISK_SCORE` | O que acontece |
|---|---|
| não definida | Desligado. |
| `shadow` | Só anota a nota. |
| `enforce` | Bloqueia a partir de 0,8, ou do valor em `PANTHEON_J1_ENFORCE_THRESHOLD`. |

## O que não é uma garantia

- **A revisão de `@themis` depende de `@zeus` chamá-la.** Nenhum bloqueio obriga isso. Se importa, peça.
- **Os limites protegem contra engano, não contra ataque.** Outro programa no seu computador pode mudar os mesmos arquivos.
- **Suas `permissions` valem mais.** Se você liberar `edit` para `@themis`, ela edita.
