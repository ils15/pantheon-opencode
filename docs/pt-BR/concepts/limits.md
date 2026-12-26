# Limites e aprovações

O Pantheon bloqueia algumas coisas sempre, pergunta em outras e faz o resto sozinho. Esta página diz qual é qual.

## Bloqueado sempre

| O quê | Detalhe |
|---|---|
| Edição por quem não constrói | `@athena`, `@apollo`, `@themis` e `@iris` não editam seu código, nem escrevem nele com um comando do terminal. |
| Dois agentes no mesmo arquivo | Um trabalhador que edita fora dos arquivos dele é recusado. |
| Mais de quatro ao mesmo tempo | O quinto espera, e o painel diz por quem. |
| Subagente chamando subagente | Só quem conversa com você distribui trabalho. |
| Dizer que terminou sem prova | Uma tarefa de um plano só fecha com evidência. Veja [Etapas e provas](steps.md). |

É isto que `@themis` recebe quando tenta mudar um arquivo pelo terminal:

```text
shell denied: 'themis' may not write src/server/metrics.mjs. Leave the change to the agent that owns the file.
```

Em português: `@themis` não pode escrever nesse arquivo, e a mudança fica para o agente dono dele. As outras respostas, e o que fazer em cada uma, estão em [Avisos e recusas](../reference/messages.md).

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

## Comandos perigosos

Para que um comando peça sua aprovação, ou seja proibido, use as `permissions` do próprio OpenCode:

```json
{ "permissions": [{ "action": "shell", "resource": "git push *", "effect": "ask" }] }
```

## Pausar ou parar

No painel, `p` pausa: nenhum agente novo começa, e quem está trabalhando termina a etapa. `s` para tudo, depois de perguntar. Os arquivos já alterados ficam. Você também pode pedir a `@zeus` para pausar, retomar ou cancelar.

## O que não é uma garantia

- **A revisão de `@themis` é um aviso, não uma trava.** O Pantheon avisa `@zeus` quando uma mudança precisa dela, e ele ainda pode terminar sem. Se importa, peça.
- **Os limites protegem contra engano, não contra ataque.** Outro programa no seu computador pode mudar os mesmos arquivos.
- **Um script pode gravar arquivos.** `@themis` roda os seus testes, e o Pantheon não sabe o que há dentro de um script. Se um deles muda o projeto, ele percebe depois e diz quais arquivos.
- **Suas `permissions` valem mais.** Se você liberar `edit` para `@themis`, ela edita.
