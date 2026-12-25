/** The home page's words, in both languages. Facts come from src/data/facts.json. */
export const text = {
  en: {
    title: 'Pantheon',
    description:
      'Pantheon is an OpenCode plugin that splits a coding request among eight agents with fixed roles, and shows you what each one is doing.',
    headline: ['Ask once.', 'A team plans, builds and reviews.'],
    lead: 'Pantheon is an OpenCode plugin. It splits your request among eight agents with fixed roles, and brings to you only what needs your decision.',
    start: 'Do your first task',
    how: 'See how it works',
    copy: 'Copy',
    copied: 'Copied',
    screenAlt:
      'Pantheon dashboard in the terminal: requests waiting for you, two agents working, one of six steps done',
    pathTitle: 'The path of a request',
    pathLead:
      'A clear, small change goes straight to the agent who builds it. A big one starts with a plan that you approve.',
    path: [
      ['You ask', '@zeus', 'reads the request and picks who does it. It never writes code.'],
      ['Plan', '@athena', 'breaks a big job into steps with a check for each one.'],
      [
        'Build',
        '@brontes, @aphrodite, @demeter',
        'write the test first, then the code, up to four at a time.',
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
      zeus: 'Your requests, and who does each one',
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
      'O Pantheon é um plugin do OpenCode que divide um pedido de código entre oito agentes com papéis fixos e mostra o que cada um está fazendo.',
    headline: ['Peça uma vez.', 'Uma equipe planeja, faz e revisa.'],
    lead: 'O Pantheon é um plugin do OpenCode. Ele divide seu pedido entre oito agentes com papéis fixos e traz até você só o que precisa da sua decisão.',
    start: 'Faça sua primeira tarefa',
    how: 'Veja como funciona',
    copy: 'Copiar',
    copied: 'Copiado',
    screenAlt:
      'Painel do Pantheon no terminal: pedidos esperando você, dois agentes trabalhando, uma de seis etapas pronta',
    pathTitle: 'O caminho de um pedido',
    pathLead:
      'Uma mudança pequena e clara vai direto para o agente que faz. Uma grande começa por um plano que você aprova.',
    path: [
      ['Você pede', '@zeus', 'lê o pedido e escolhe quem faz. Ele nunca escreve código.'],
      ['Plano', '@athena', 'divide um trabalho grande em etapas, cada uma com sua conferência.'],
      [
        'Código',
        '@brontes, @aphrodite, @demeter',
        'escrevem o teste primeiro e depois o código, até quatro ao mesmo tempo.',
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
      zeus: 'Seus pedidos, e quem faz cada um',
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
