# Ajustes

`/pantheon-settings` reúne o que dá para mudar sem abrir um arquivo. Ande com as setas, mude com `←` `→` e salve com `Ctrl+S`.

![Aba Modelos dos ajustes](../../assets/live/settings-models.pt-BR.svg)

*Capturada do OpenCode 2.6.7.*

| Aba | Para quê |
|---|---|
| **Portões** | Ligar ou desligar conferências e skills, em todos os projetos ou só neste. |
| **Decisões** | Um modelo opcional que os agentes consultam quando há dúvida entre opções. Faz chamadas pagas, dentro do seu limite. |
| **Modelos** | O modelo de cada agente e o que olha imagens. |
| **Visual (TUI)** | Idioma, espaçamento, o que aparece na barra lateral. |
| **Autonomia** | Quanto esse modelo pode gastar, por mês e por consulta, e os trabalhos agendados, só para leitura. |
| **Atualizações** | Procura versão nova, ativa atualizações automáticas e limpa arquivos antigos. |
| **Novidades** | O que mudou em cada versão. |
| **Diagnóstico** | Diz se falta algo ou se algo está errado na instalação. |
| **Sobre** | Versão, ferramentas e comandos. |

## Ligar o modelo de decisão

Ele vem desligado. Escolha um modelo em **Decisões** e salve. Todos os da lista funcionam do mesmo jeito; no OpenCode Go sugerimos o `gemini-decision-2`, que [foi melhor no nosso teste](../../reference/native-decisions.md#what-we-measured) (em inglês). O limite começa em US$ 5 por mês e US$ 0,10 por consulta; mude em **Autonomia**. Quando o limite do mês acaba, os agentes deixam de consultá-lo até o mês seguinte, e o trabalho continua. Pergunta que o provedor recusa não custa nada e não conta.

Ligado, ele atua em três lugares:

- **Em toda mudança:** antes da resposta, o Pantheon pergunta a ele se a mudança [precisa de um segundo olhar](../guides/review.md#um-segundo-olhar-em-toda-mudança). Este é automático.
- **Em escolhas pequenas:** `@zeus` pode perguntar qual skill, agente ou opção serve melhor.
- **Num conselho que não concorda:** `@zeus` pode usá-lo para pesar as últimas opções.

Ele só aconselha. Se não responder, confira se o OpenCode é 2.2.1 ou mais novo; o aviso na conversa diz o que falta.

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

Em **Atualizações**, escolha **Ativar atualização automática** no terminal ou no Desktop. O OpenCode registra o Pantheon globalmente no canal estável (`@latest`). Reinicie o OpenCode para carregar a versão instalada.
