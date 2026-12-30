# Desktop

No OpenCode Desktop 2.6 ou mais novo, um botão **Pantheon** abre uma janela com o que o terminal mostra em três páginas, e os ajustes.

Ao habilitar o plugin, confira as permissões de rede e de comunicação com o servidor. Abra uma conversa e clique no ícone do Pantheon na barra de título. Na aba **Subagentes**, selecione uma linha para abrir a conversa daquele agente. Pressione **Esc** para voltar à conversa principal.

![A conversa de Luna aberta pela lista de subagentes](../../assets/screens/desktop-child.pt-BR.png)

*OpenCode Desktop 2.6.7 no Linux, com sessões locais de teste. A escolha de idioma do Pantheon mantém o idioma do aplicativo.*

## As seis abas

| Aba | O que mostra |
|---|---|
| **Visão geral** | O que precisa de você, quem está trabalhando, o progresso e o custo. |
| **Subagentes** | Cada agente chamado, com sua tarefa e seu estado. |
| **Etapas** | As etapas e o que trava cada uma. |
| **Mensagens** | O que os agentes disseram uns aos outros. |
| **Documentos** | Planos, relatórios e decisões. |
| **Ajustes** | O mesmo que `/pantheon-settings`. |

![Aba Visão geral no Desktop](../../assets/screens/desktop-overview.pt-BR.png)

![Aba Subagentes no Desktop](../../assets/screens/desktop-subagents.pt-BR.png)

![Aba Etapas no Desktop](../../assets/screens/desktop-steps.pt-BR.png)

*Janela do próprio Pantheon, aberta no simulador com dados de exemplo.*

## Pausar e parar

Enquanto há trabalho, o topo da janela tem **Pausar** e **Parar tudo**. Parar pergunta antes, e os arquivos já alterados ficam.

## O que ela muda no seu computador

A janela lê os arquivos de `.pantheon/` do projeto. Ela grava só os seus ajustes, as mensagens que você manda aos agentes, uma pausa ou parada, e a limpeza que você confirma em um segundo passo. As aprovações continuam na conversa. O que o plugin declara para o aplicativo está em [Platforms](../../PLATFORMS.md#desktop-plugin-contract) (em inglês).
