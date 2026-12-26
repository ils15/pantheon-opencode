# Desktop

No OpenCode Desktop 2.6 ou mais novo, um botão **Pantheon** abre uma janela com o que o terminal mostra em três páginas, e os ajustes.

> [!NOTE]
> A janela do Desktop foi testada em um simulador, ainda não em uma sessão completa do aplicativo de verdade. Se algo não abrir, [avise](https://github.com/ils15/pantheon-opencode/issues) e use o terminal enquanto isso.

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
