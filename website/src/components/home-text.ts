/** The home page's words, in both languages. Facts come from src/data/facts.json. */
export const text = {
  en: {
    title: 'Pantheon',
    description:
      'Pantheon is an OpenCode plugin: one agent does the work, seven specialists help when it pays, and you see what each one is doing.',
    headline: ['Ask once.', 'One agent builds.', 'Another checks the risk.'],
    lead: 'Pantheon is an OpenCode plugin. One agent does the work, seven specialists come in when they help, and only what needs your decision reaches you.',
    start: 'Do your first task',
    how: 'See how it works',
    factsLine: (skills: number, license: string) =>
      `8 agents, ${skills} skills, ${license} license`,
    version: 'Version',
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
    checks: 'checks only',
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
    jobTitle: 'One request, from start to end',
    jobLead: 'A job from our public test: an online shop with 32 files.',
    job: {
      you: 'You ask',
      ask: 'Customers complain that they are signed out in the middle of the day, and we also leave forgotten sessions open for too long. Change it: a customer session must end after 30 minutes without use, no longer 24 hours after the sign-in. Every request made with the session counts as use.',
      zeus: 'changes the code',
      told: 'Pantheon tells @zeus',
      toldNote: 'The change touches who can sign in, so it asks for the review before the answer.',
      themis: 'receives the diff',
      verdicts: [
        ['APPROVE', 'It can go on.'],
        ['APPROVE_WITH_NOTES', 'It can go on, with suggestions.'],
        ['BLOCK', 'It needs a repair, with the file and the line.'],
      ],
    },
    jobNote:
      'The notice is a real one, from Pantheon 2.13.0 on OpenCode 2.6.7. The model was simulated, and the change is the reference answer of the test.',
    jobMore: 'See the other jobs and what came out',
    refusedTitle: 'And if one tries anyway?',
    refused: [
      [
        '@themis, changing a file from the terminal',
        "shell denied: 'themis' may not write src/server/metrics.mjs. Leave the change to the agent that owns the file.",
      ],
      [
        'A step marked as done with the test failing',
        '`npm test` ended with exit code 1, so it does not prove this.',
      ],
      [
        'Two workers on the same file',
        'Step "api2" has overlapping ownedFiles with concurrent same-wave step(s) "api": src/api/orders.mjs',
      ],
    ],
    refusedMore: 'Every notice and refusal, and what to do',
    resultTitle: 'As many right answers as before, for 36% less',
    resultLead:
      'Twelve jobs that nobody had used while adjusting the agents, three runs of each, with a real model: DeepSeek V4.1 Flash.',
    resultHead: ['Setup', 'Correct', 'Cost per correct job', 'Mean time'],
    of: 'of',
    jobs: [
      'Before: @zeus only hands out work',
      'Now: @zeus does it, @themis reviews',
      'Option: @zeus reviews itself',
      'One agent, without Pantheon',
    ],
    resultLimits: [
      'It does not get more right than one agent, as far as we know, and it costs about 10% more.',
      'The time varies so much that the difference may be chance.',
      'One cheap model, and projects of up to 32 files. Long work was not measured.',
    ],
    resultMore: 'How it was measured, and how to repeat it',
    carryTitle: 'Each agent starts with 39% to 61% less text',
    carryLead: 'Tokens each one sends before your request: instructions and tools.',
    alone: 'OpenCode alone',
    carryNote:
      'Counted on OpenCode 2.6.7 with a simulated model, at four characters per token. The less it carries, the more room is left for your code.',
    before: '2.12',
    after: '2.13',
    reviewTitle: 'What the review caught, and what it let through',
    review: [
      [
        'Caught',
        'Two orders at the same time broke the saved data. The same defect failed one run without Pantheon.',
      ],
      ['Caught', 'A report added dollars, euros and reais as if they were one currency.'],
      [
        'Let through',
        'A small migration that did not restore the original table. It was approved three times.',
      ],
    ],
    reviewNote:
      'From an earlier round of tests, in December 2026. A review by a model finds much, not everything.',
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
      [
        'I want to compare first',
        'gains/compare',
        'What changes, what it costs and when you do not need it.',
      ],
      ['Where does my code go?', 'help/privacy', 'What leaves your computer, and what never does.'],
      ['I am looking up a command', 'reference/commands', 'Every command and key on one page.'],
      ['Something went wrong', 'help/problems', 'The common causes and how to solve each one.'],
      ['I have another question', 'help/questions', 'Price, models, Windows, removing it.'],
    ],
  },
  pt: {
    title: 'Pantheon',
    description:
      'O Pantheon é um plugin do OpenCode: um agente faz o trabalho, sete especialistas ajudam quando compensa, e você vê o que cada um está fazendo.',
    headline: ['Peça uma vez.', 'Um agente faz.', 'Outro confere o risco.'],
    lead: 'O Pantheon é um plugin do OpenCode. Um agente faz o trabalho, sete especialistas entram quando ajudam, e só chega até você o que precisa da sua decisão.',
    start: 'Faça sua primeira tarefa',
    how: 'Veja como funciona',
    factsLine: (skills: number, license: string) =>
      `8 agentes, ${skills} skills, licença ${license}`,
    version: 'Versão',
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
    checks: 'só conferências',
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
    jobTitle: 'Um pedido, do começo ao fim',
    jobLead: 'Um trabalho do nosso teste público: uma loja com 32 arquivos.',
    job: {
      you: 'Você pede',
      ask: 'Os clientes reclamam que são desconectados no meio do dia, e também deixamos sessões esquecidas abertas por tempo demais. Mude: a sessão do cliente deve terminar depois de 30 minutos sem uso, e não mais 24 horas depois da entrada. Todo pedido feito com a sessão conta como uso.',
      zeus: 'muda o código',
      told: 'O Pantheon avisa @zeus',
      toldNote:
        'Em português: esta mudança mexe em acesso ou segredos. Quando terminar, chame @themis antes de responder.',
      themis: 'recebe a mudança',
      verdicts: [
        ['APPROVE', 'Pode seguir.'],
        ['APPROVE_WITH_NOTES', 'Pode seguir, com sugestões.'],
        ['BLOCK', 'Precisa de conserto, com o arquivo e a linha.'],
      ],
    },
    jobNote:
      'O aviso é real, do Pantheon 2.13.0 no OpenCode 2.6.7. O modelo foi simulado, a mudança é a resposta de referência do teste e o pedido foi traduzido.',
    jobMore: 'Veja os outros trabalhos e o que saiu deles',
    refusedTitle: 'E se um deles tentar assim mesmo?',
    refused: [
      [
        '@themis, mudando um arquivo pelo terminal',
        "shell denied: 'themis' may not write src/server/metrics.mjs. Leave the change to the agent that owns the file.",
      ],
      [
        'Uma etapa dada como pronta com o teste falhando',
        '`npm test` ended with exit code 1, so it does not prove this.',
      ],
      [
        'Dois trabalhadores no mesmo arquivo',
        'Step "api2" has overlapping ownedFiles with concurrent same-wave step(s) "api": src/api/orders.mjs',
      ],
    ],
    refusedMore: 'Todos os avisos e recusas, e o que fazer',
    resultTitle: 'Os mesmos acertos de antes, por 36% menos',
    resultLead:
      'Doze trabalhos que ninguém tinha usado para ajustar os agentes, três execuções de cada, com um modelo de verdade: DeepSeek V4.1 Flash.',
    resultHead: ['Montagem', 'Certos', 'Custo por trabalho certo', 'Tempo médio'],
    of: 'de',
    jobs: [
      'Antes: @zeus só distribui',
      'Agora: @zeus faz, @themis revisa',
      'Opção: @zeus revisa ele mesmo',
      'Um agente só, sem o Pantheon',
    ],
    resultLimits: [
      'Até onde sabemos, não acerta mais que um agente só, e custa cerca de 10% a mais que ele.',
      'O tempo varia tanto que a diferença pode ser acaso.',
      'Um modelo barato e projetos de até 32 arquivos. Trabalho longo não foi medido.',
    ],
    resultMore: 'Como foi medido, e como repetir',
    carryTitle: 'Cada agente começa com 39% a 61% menos texto',
    carryLead: 'Tokens que cada um envia antes do seu pedido: instruções e ferramentas.',
    alone: 'Só o OpenCode',
    carryNote:
      'Contado no OpenCode 2.6.7 com um modelo simulado, a quatro caracteres por token. Quanto menos ele carrega, mais espaço sobra para o seu código.',
    before: '2.12',
    after: '2.13',
    reviewTitle: 'O que a revisão pegou, e o que deixou passar',
    review: [
      [
        'Pegou',
        'Dois pedidos ao mesmo tempo estragavam os dados gravados. O mesmo defeito reprovou uma execução sem o Pantheon.',
      ],
      ['Pegou', 'Um relatório somava dólares, euros e reais como se fossem a mesma moeda.'],
      [
        'Deixou passar',
        'Uma migração pequena que não restaurava a tabela original. Foi aprovada três vezes.',
      ],
    ],
    reviewNote:
      'De uma rodada anterior de testes, em dezembro de 2026. Uma revisão feita por um modelo acha muita coisa, não tudo.',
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
      [
        'Quero comparar antes',
        'gains/compare',
        'O que muda, quanto custa e quando você não precisa dele.',
      ],
      [
        'Para onde vai meu código?',
        'help/privacy',
        'O que sai do seu computador, e o que nunca sai.',
      ],
      ['Procuro um comando', 'reference/commands', 'Todos os comandos e teclas numa página.'],
      ['Algo deu errado', 'help/problems', 'As causas comuns e como resolver cada uma.'],
      ['Tenho outra pergunta', 'help/questions', 'Preço, modelos, Windows, como remover.'],
    ],
  },
} as const
