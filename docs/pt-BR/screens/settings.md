# Ajustes

`/pantheon-settings` reúne o que dá para mudar sem abrir um arquivo. Ande com as setas, mude com `←` `→` e salve com `Ctrl+S`.

![Aba Modelos dos ajustes](../../assets/live/settings-models.pt-BR.svg)

*Capturada do OpenCode 2.6.7.*

| Aba | Para quê |
|---|---|
| **Portões** | Ligar ou desligar conferências e skills, em todos os projetos ou só neste. |
| **Roteamento Inteligente** | Um ajudante opcional que decide quando um pedido é ambíguo. Usa chamadas pagas e tem orçamento. |
| **Modelos** | O modelo de cada agente e o que olha imagens. |
| **Visual (TUI)** | Idioma, espaçamento, o que aparece na barra lateral. |
| **Autonomia** | Limites de gasto do Roteamento Inteligente e os trabalhos agendados, só para leitura. |
| **Filtro de Risco (J1)** | Mostra se o filtro está ligado. Você liga com uma [variável](../reference/environment.md). |
| **Atualizações** | Procura versão nova e limpa arquivos antigos. |
| **Novidades** | O que mudou em cada versão. |
| **Diagnóstico** | Diz se falta algo ou se algo está errado na instalação. |
| **Sobre** | Versão, ferramentas e comandos. |

## Trocar o idioma

**Visual (TUI)** → idioma: `auto`, `pt-BR` ou `en`. Em `auto`, o Pantheon segue o idioma do seu sistema. Os planos e as mensagens também seguem.

![Aba Visual dos ajustes](../../assets/live/settings-appearance.pt-BR.svg)

## Onde fica salvo

| O quê | Arquivo |
|---|---|
| Conferências e skills, em todos os projetos | `~/.config/opencode/pantheon-overrides.json` |
| Conferências e skills, neste projeto | `.pantheon/overrides.json` |
| Modelo de cada agente | `.pantheon/active-preset.json` |
| Modelo para imagens | `opencode-vision.json` |

O que você escreve em `permissions`, do próprio OpenCode, vale mais que tudo isso.
