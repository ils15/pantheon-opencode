# Comandos e teclas

Digite `/pantheon` no OpenCode para ver todos. Alguns têm nome curto.

![Comandos do Pantheon no OpenCode](../../assets/live/commands.pt-BR.svg)

*Capturada do OpenCode 2.6.7.*

## Trabalho

| Comando | O que faz |
|---|---|
| `/pantheon <pergunta>` | [Conselho](../guides/council.md): dois ou três especialistas e uma recomendação. `--research` olha o projeto antes. |
| `/pantheon-deepwork <objetivo>` | [Projeto em fases](../guides/big-project.md). `--resume`, `--status`, `--list`, `--archive`, `--full-auto`. |
| `/pantheon-teamwork <objetivo>` | [Equipe](../guides/teamwork.md) em partes independentes. Curto: `/teamwork`. |
| `/pantheon-audit` | [Auditoria](../guides/review.md) do projeto. `--light`, `--full`, `--plan`. Curto: `/audit`. |
| `/pantheon-forge` | [Cria um agente](../guides/own-agents.md) para o seu projeto. Curto: `/forge`. |
| `/pantheon-vision` | Escolhe o [modelo que enxerga imagens](../guides/images.md). `--global` para todos os projetos. |
| `/pantheon-optimize` | Limpa planos antigos e memórias repetidas. Sem opção, só mostra. `--archive`, `--clean`, `--consolidate`. |

Todos, menos `/pantheon-vision`, são conduzidos por `@zeus`: digitados na conversa de outro agente, eles passam a conversa para `@zeus`, que fica nela até você escolher outro agente.

## Telas

| Comando | O que abre |
|---|---|
| `/pantheon-cockpit` | O [painel](../screens/terminal.md). Curto: `/cockpit`. |
| `/pantheon-artifacts` | Os [documentos](../screens/documents.md). Curto: `/artifacts`. |
| `/pantheon-todo` | As tarefas da conversa. |
| `/pantheon-settings` | Os [ajustes](../screens/settings.md). |

## Teclas do painel

| Tecla | O que faz |
|---|---|
| `1` `2` `3`, `Tab` | Troca de página |
| `↑` `↓`, `PgUp` `PgDn`, `Home` `End` | Anda |
| `Enter` | Detalhes da linha |
| `o` | Abre a conversa do agente selecionado |
| `w` | Abre o agente que espera por você |
| `p` | Pausa ou solicita a retomada. O servidor confere qualquer lote pendente antes de liberar a pausa. |
| `s` | Para todos os agentes. Pergunta antes. |
| `t` | Lista de agentes, ou ordem entre as tarefas |
| `d` | Planos |
| `a` | Documentos |
| `v` | Diagnóstico |
| `c` | Limpa alertas já resolvidos |
| `x` | Salva um relatório em `.pantheon/reports/` |
| `r` | Atualiza |
| `Esc`, `q` | Fecha |

## Na mensagem

| Você escreve | O que acontece |
|---|---|
| `@nome` | Fala com aquele agente |
| `>>` no começo | Mostra como o pedido foi entendido, sem fazer |

<!-- pantheon:docs-version v2.14 -->
