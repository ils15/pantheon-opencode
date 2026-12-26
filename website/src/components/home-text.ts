/** The home page's words, in both languages. Facts come from src/data/facts.json. */
export const text = {
  en: {
    title: 'Pantheon',
    description:
      'Pantheon is an OpenCode plugin: one agent does the work, seven specialists help when it pays, and you see what each one is doing.',
    headline: ['Ask once.', 'A team plans, builds and reviews.'],
    lead: 'Pantheon is an OpenCode plugin. One agent does the work, seven specialists come in when they help, and only what needs your decision reaches you.',
    start: 'Do your first task',
    how: 'See how it works',
    copy: 'Copy',
    copied: 'Copied',
    screenAlt:
      'Pantheon dashboard in the terminal: requests waiting for you, two agents working, one of six steps done',
    pathTitle: 'The path of a request',
    pathLead:
      'Almost everything stays with @zeus, who does the work. A big job can start with a plan that you approve.',
    path: [
      [
        'You ask',
        '@zeus',
        'reads the request and chooses the path. If one agent is enough, it does the work itself.',
      ],
      ['Plan', '@athena', 'breaks a big job into steps with a check for each one.'],
      [
        'Build',
        '@zeus',
        'writes the change and its test. Large independent parts go to @brontes, @aphrodite and @demeter, up to four at a time.',
      ],
      ['Review', '@themis', 'reads the change and runs the tests. It cannot edit what it reviews.'],
    ],
    gates: ['only when you ask for a plan', 'you approve the plan', 'for risky changes'],
    whoTitle: 'Who may do what',
    whoLead:
      'The limits are rules in OpenCode, not requests in a prompt: it refuses the edit and does not even offer the tool.',
    whoHead: ['Agent', 'Takes care of', 'Edits code', 'Runs commands'],
    yes: 'yes',
    no: 'no',
    only: 'only',
    roles: {
      zeus: 'Your requests: does the work, or calls who helps',
      athena: 'Plans and architecture',
      apollo: 'Finding things in the code',
      brontes: 'Server, terminal and infrastructure',
      aphrodite: 'Screens and accessibility',
      demeter: 'Database and migrations',
      themis: 'Review, tests and security',
      iris: 'Git, releases and project notes',
    },
    gainTitle: 'Measured, with the way to repeat it',
    gainLead: 'Input tokens for the same script, on OpenCode 2.6.7.',
    gains: [
      ['Reading four files in full', 127915, 68655, '46% less'],
      ['Three agents read, edit and review', 137649, 98093, '29% less'],
    ],
    before: 'Pantheon 2.12',
    after: 'Pantheon 2.13',
    gainNote:
      'The model is simulated: this measures what is sent, not the quality of the answers. The comparison is with the previous Pantheon, not with other tools.',
    screensTitle: 'You see the work, not just the answer',
    screens: [
      [
        'Terminal',
        'terminal-team',
        'Every agent with its task, time and cost, and whatever is waiting for you at the top.',
      ],
      ['Desktop', 'desktop-overview', 'The same information in the OpenCode Desktop window.'],
    ],
    screensNote:
      'Drawn from the interface’s own code with sample data. The Desktop window was tested in a simulator, not yet in the real app.',
    otherLang: 'Ler em português',
    allTitle: 'Every page',
    nextTitle: 'Where to go from here',
    next: [
      ['I have never used it', 'start/first-task', 'Install it and ask for a small change.'],
      ['I have a big job', 'guides/big-project', 'Work in phases that continue another day.'],
      [
        'I want to know if it is safe',
        'concepts/limits',
        'What it blocks, what it asks, what it does alone.',
      ],
      ['I am looking up a command', 'reference/commands', 'Every command and key on one page.'],
    ],
  },
  pt: {
    title: 'Pantheon',
    description:
      'O Pantheon é um plugin do OpenCode: um agente faz o trabalho, sete especialistas ajudam quando compensa, e você vê o que cada um está fazendo.',
    headline: ['Peça uma vez.', 'Uma equipe planeja, faz e revisa.'],
    lead: 'O Pantheon é um plugin do OpenCode. Um agente faz o trabalho, sete especialistas entram quando ajudam, e só chega até você o que precisa da sua decisão.',
    start: 'Faça sua primeira tarefa',
    how: 'Veja como funciona',
    copy: 'Copiar',
    copied: 'Copiado',
    screenAlt:
      'Painel do Pantheon no terminal: pedidos esperando você, dois agentes trabalhando, uma de seis etapas pronta',
    pathTitle: 'O caminho de um pedido',
    pathLead:
      'Quase tudo fica com @zeus, que faz o trabalho. Um trabalho grande pode começar por um plano que você aprova.',
    path: [
      [
        'Você pede',
        '@zeus',
        'lê o pedido e escolhe o caminho. Se um agente basta, ele mesmo faz o trabalho.',
      ],
      ['Plano', '@athena', 'divide um trabalho grande em etapas, cada uma com sua conferência.'],
      [
        'Código',
        '@zeus',
        'escreve a mudança e o teste dela. Partes grandes e independentes vão para @brontes, @aphrodite e @demeter, até quatro ao mesmo tempo.',
      ],
      ['Revisão', '@themis', 'lê a mudança e roda os testes. Ela não pode editar o que revisa.'],
    ],
    gates: ['só quando você pede um plano', 'você aprova o plano', 'nas mudanças de risco'],
    whoTitle: 'Quem pode fazer o quê',
    whoLead:
      'Os limites são regras no OpenCode, não pedidos num prompt: ele recusa a edição e nem oferece a ferramenta.',
    whoHead: ['Agente', 'Cuida de', 'Edita código', 'Roda comandos'],
    yes: 'sim',
    no: 'não',
    only: 'só',
    roles: {
      zeus: 'Seus pedidos: faz o trabalho, ou chama quem ajuda',
      athena: 'Planos e arquitetura',
      apollo: 'Achar coisas no código',
      brontes: 'Servidor, terminal e infraestrutura',
      aphrodite: 'Telas e acessibilidade',
      demeter: 'Banco de dados e migrações',
      themis: 'Revisão, testes e segurança',
      iris: 'Git, versões e notas do projeto',
    },
    gainTitle: 'Medido, e você pode repetir',
    gainLead: 'Tokens de entrada no mesmo roteiro, no OpenCode 2.6.7.',
    gains: [
      ['Ler quatro arquivos por inteiro', 127915, 68655, '46% a menos'],
      ['Três agentes leem, editam e revisam', 137649, 98093, '29% a menos'],
    ],
    before: 'Pantheon 2.12',
    after: 'Pantheon 2.13',
    gainNote:
      'O modelo é simulado: isto mede o que é enviado, não a qualidade das respostas. A comparação é com o Pantheon anterior, não com outras ferramentas.',
    screensTitle: 'Você vê o trabalho, não só a resposta',
    screens: [
      [
        'Terminal',
        'terminal-team',
        'Cada agente com sua tarefa, tempo e custo, e o que espera por você no topo.',
      ],
      ['Desktop', 'desktop-overview', 'As mesmas informações na janela do OpenCode Desktop.'],
    ],
    screensNote:
      'Desenhadas com o código da própria interface e dados de exemplo. A janela do Desktop foi testada num simulador, ainda não no aplicativo de verdade.',
    otherLang: 'Read in English',
    allTitle: 'Todas as páginas',
    nextTitle: 'Por onde seguir',
    next: [
      ['Nunca usei', 'start/first-task', 'Instale e peça uma mudança pequena.'],
      [
        'Tenho um trabalho grande',
        'guides/big-project',
        'Trabalhe em fases que continuam outro dia.',
      ],
      [
        'Quero saber se é seguro',
        'concepts/limits',
        'O que ele bloqueia, o que pergunta e o que faz sozinho.',
      ],
      ['Procuro um comando', 'reference/commands', 'Todos os comandos e teclas numa página.'],
    ],
  },
} as const
