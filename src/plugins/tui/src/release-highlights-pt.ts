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
    default:
      return []
  }
}
