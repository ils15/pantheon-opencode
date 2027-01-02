// Shared by the terminal dialog, settings and the Desktop settings adapter.
export function portugueseReleaseItems(version: string): { title: string; detail: string }[] {
  switch (version.replace(/^v/i, '')) {
    case '2.14.0':
      return [
        {
          title: 'Integração em lote',
          detail:
            'Confira as branches aprovadas em conjunto e conclua as etapas verificadas em um único commit.',
        },
        {
          title: 'Escolha do modelo',
          detail: 'Exija um modelo ao delegar e confira no painel qual modelo a sessão utilizou.',
        },
        {
          title: 'Planos compartilhados',
          detail: 'Acompanhe o mesmo plano nos diretórios de trabalho vinculados.',
        },
      ]
    case '2.13.4':
      return [
        {
          title: 'Revisão de branches externas',
          detail:
            'Registre o trabalho de outro agente com attach_ephemeral sem editar o registro de etapas à mão.',
        },
      ]
    case '2.13.3':
      return [
        {
          title: 'Atualizações automáticas',
          detail: 'Ative o canal estável nas configurações do terminal ou do Desktop.',
        },
        { title: 'Revisão', detail: 'Aprove uma branch com uma lista de observações.' },
      ]
    case '2.13.2':
      return [
        {
          title: 'A equipe também funciona a partir do build',
          detail:
            'O agente com que o OpenCode abre agora pode iniciar especialistas e workers paralelos.',
        },
        {
          title: 'Veja seus limites',
          detail: 'A barra lateral mostra quanto você já usou do limite de 16 provedores.',
        },
      ]
    case '2.13.1':
      return [
        {
          title: 'As imagens chegam ao modelo',
          detail: 'Um modelo que enxerga agora vê as imagens diretamente.',
        },
        {
          title: 'O modelo de decisão age sozinho',
          detail:
            'Quando ligado, ele revisa cada mudança concluída e pede revisão quando vê risco.',
        },
        {
          title: 'Qualquer modelo de decisão',
          detail: 'Jev, Gemini Decision ou GPT-6 Luna funcionam do mesmo jeito.',
        },
        { title: 'Promessa não é resposta', detail: 'Um turno que só promete é avisado uma vez.' },
      ]
    case '2.13.0':
      return [
        {
          title: 'Zeus faz o trabalho',
          detail: 'Outros agentes só entram quando ajudam: 36% mais barato por acerto no teste.',
        },
        {
          title: 'Painel mais calmo',
          detail:
            'Abre no que precisa de você, depois em quem está trabalhando, e permite pausar ou parar a equipe.',
        },
        {
          title: 'Limites que valem',
          detail:
            'Até 4 workers ao mesmo tempo, um dono por arquivo e um alerta quando um worker silencia.',
        },
        {
          title: 'Papéis que valem',
          detail:
            'Athena, Themis e Iris não editam seu código-fonte; só o agente com quem você fala pergunta.',
        },
        {
          title: 'Menos contexto por pedido',
          detail: 'Cada agente começa de 39% a 61% menor e um arquivo é lido em uma chamada.',
        },
        {
          title: 'Concluído significa comprovado',
          detail: 'Uma tarefa do Deepwork exige evidência e dependências concluídas.',
        },
      ]
    case '2.12.0':
      return [
        {
          title: 'Configurações do Desktop em 10 abas',
          detail: 'Configurações completas do Pantheon dentro do OpenCode Desktop.',
        },
        {
          title: 'RPC e loopback multi-workspace',
          detail: 'Compartilha a porta 4747 por diretório sem erro de porta em uso.',
        },
        {
          title: 'Interface do Desktop refinada',
          detail:
            'Telemetria J, busca na memória, canal e etiqueta no mural e resumo de custos honesto.',
        },
        {
          title: 'TUI moderna no Linux',
          detail:
            'Corrige abas presas, quebra da barra lateral, versão no Diagnóstico e modos Árvore e Ondas.',
        },
        {
          title: 'Correções de efêmeros e Deepwork',
          detail:
            'Resolve veredito em lote, deriva de cabeça, locação, init do Deepwork e encadeamento.',
        },
        {
          title: 'Alinhamento com OpenCode 2.6.7',
          detail: 'Atualiza o plugin e adiciona segurança do roteador de decisões no Windows.',
        },
      ]
    default:
      return []
  }
}
