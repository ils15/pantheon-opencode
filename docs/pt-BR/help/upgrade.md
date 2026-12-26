# Atualizar

```bash
opencode plugin update pantheon-opencode
```

Feche e abra o OpenCode. A versão nova aparece na barra lateral, e uma janela mostra uma vez o que mudou.

Seus planos, memória e ajustes continuam como estão.

## Confira

1. A barra lateral mostra a versão que você esperava.
2. `/pantheon-settings` → **Diagnóstico** não mostra aviso.

## Se você vem da 2.12

| Antes | Agora |
|---|---|
| `/pantheon-focus`, `/focus` | `/goal <objetivo>`, do OpenCode |
| `/pantheon-model` | `/pantheon-settings` → **Modelos** |
| "Swarm" | **Equipe**. As mensagens antigas ainda abrem. |
| `@zeus` só distribuindo trabalho | Agora ele faz o trabalho, então edita arquivos e roda comandos. Para segurar, [escreva uma regra](../concepts/limits.md). |
| `@iris` ou `@themis` editando seu código | Recusado. Peça a `@zeus`, ou [libere](../concepts/limits.md). |
| Marcar uma etapa como pronta sem prova | Recusado. Veja [Etapas e provas](../concepts/steps.md). |
| Vários agentes perguntando ao mesmo tempo | Só pergunta aquele com quem você fala. |
| Filtro de Risco (J1) e suas variáveis | As `permissions` do OpenCode. Veja [Limites](../concepts/limits.md). |
| Roteamento Inteligente, com um modelo por tipo de decisão | Um modelo só, em **Decisões**. |

Tudo, com os casos mais raros, está no [guia de atualização](../../UPGRADING.pt-BR.md).

## Se você vem da 2.9 ou anterior

O agente `hermes` agora se chama `brontes`. O nome antigo funciona até a versão 3.0. Troque nos seus arquivos quando puder.

## Voltar atrás

```bash
opencode plugin add pantheon-opencode@2.12.0
```

Feche e abra o OpenCode. Depois [conte o que deu errado](https://github.com/ils15/pantheon-opencode/issues).
