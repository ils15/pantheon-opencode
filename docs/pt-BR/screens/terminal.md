# Terminal

O Pantheon acrescenta ao terminal do OpenCode uma barra lateral, um painel e algumas janelas. Todas seguem o tema claro ou escuro dele.

## O painel

Abra com `/pantheon-cockpit`. Ele tem três páginas.

### 1. Visão geral

O que precisa de você vem primeiro: uma pergunta, uma falha, uma revisão. Depois, quem está trabalhando, quantas etapas estão prontas e quanto custou.

![Página Visão geral do painel](../../assets/screens/terminal-overview.pt-BR.png)

### 2. Equipe

Cada agente com sua tarefa, estado, tempo e custo. Aperte `t` para ver a ordem entre as tarefas.

![Página Equipe do painel](../../assets/screens/terminal-team.pt-BR.png)

### 3. Etapas

Cada etapa com seu dono e o que falta. Aperte `d` para os planos.

![Página Etapas do painel](../../assets/screens/terminal-steps.pt-BR.png)

*Telas do próprio Pantheon, desenhadas com dados de exemplo.*

## As teclas que importam

| Tecla | O que faz |
|---|---|
| `1` `2` `3` | Troca de página |
| `w` | Vai até o agente que espera por você |
| `o` | Abre a conversa do agente selecionado |
| `p` | Pausa, e retoma |
| `s` | Para tudo. Pergunta antes. |
| `Enter` | Detalhes |
| `Esc` | Fecha |

A lista completa está em [Comandos e teclas](../reference/commands.md).

## A barra lateral

Fica ao lado da conversa: quanto do contexto está cheio, o custo, [quanto do limite do provedor já foi usado](../../tui-quota-providers.md) (em inglês), a equipe e suas tarefas. Clique em uma linha para abrir.

![Bloco do Pantheon na barra lateral](../../assets/screens/terminal-sidebar.pt-BR.png)

*Desenhada com dados de exemplo.*

### Limites dos provedores

![Exemplo de uso e tempo até a renovação para OpenCode Go e OpenAI](../../assets/screens/provider-limits.pt-BR.svg)

*Neste exemplo, você usou 38% do limite de cinco horas do OpenCode Go. Ele zera em 2 horas e 10 minutos.*

O provedor do modelo em uso mostra todos os períodos. Para os outros, aparece o limite mais próximo de acabar. Abra o painel para [ver os detalhes](../guides/models-and-cost.md#veja-quanto-do-limite-resta).

## Quando algo parece errado

Aperte `v` no painel para abrir **Diagnóstico**: os últimos eventos, a ordem do trabalho e o registro das aprovações. É só leitura. Se um arquivo está estragado, a página diz "estado desconhecido" em vez de mostrar vazio.

Para mandar o relatório a alguém, aperte `x`. Ele vai para `.pantheon/reports/`.
