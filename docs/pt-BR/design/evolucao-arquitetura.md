# Evolução da arquitetura do Pantheon

**Base:** v2.9.0 (`7f7e5883`), OpenCode 2.6.4 no terminal, contrato GUI do Desktop 2.6.7. Dezembro de 2026.
**Situação:** proposta. Nada aqui muda versão, release ou comportamento por si só.

Cada afirmação leva uma marca:

- **[V]** verificado no código, num teste ou no host real
- **[D]** documentado por terceiros, com link
- **[P]** proposta
- **[H]** hipótese, ainda sem medição

## 1. Conclusão

O Pantheon não precisa de um motor de swarm novo. Precisa que as garantias que já descreve passem a valer. Os papéis, o ledger de etapas, os worktrees e o merge com token são uma base boa **[V]**. O que falta é ligação: posse de arquivos que ninguém ativa, revisão que o merge não exige, limites que não existem e cerca de 5 mil linhas que nenhum usuário alcança **[V]**.

Recomendação **[P]**: evoluir o ledger de etapas até ele ser o registro único da missão, com limites, posse, revisão e retomada aplicados por código. TUI e GUI leem esse registro e o estado das sessões do host.

Usar mais agentes não é objetivo. Num estudo com quatro configurações, equipes custaram de 1,8 a 5,1 vezes mais e só uma foi significativamente melhor [[D]](https://alphasignal.ai/news/vals-ai-finds-multi-agent-coding-teams-cost-5x-more-but-rarely-score-better).

## 2. Arquitetura atual

```mermaid
flowchart LR
    U[Usuário] --> Z[Zeus]
    Z -->|subagent do host| E[Especialistas]
    Z -->|spawn_ephemeral| W[Worker em worktree]
    E --> T[Themis]
    W --> V[Revisor do branch]
    Z --> L[(Ledger de etapas)]
    W --> L
    Z --> D[(Deepwork plan.json)]
    E --> B[(Mural da equipe)]
    L --> TUI[TUI]
    B --> TUI
    D --> TUI
    L --> GUI[GUI do Desktop]
    B --> GUI
```

- **Agentes:** oito papéis fixos, gerados de `src/agents/roster.json`, mais workers efêmeros **[V]**.
- **Dois caminhos de delegação:** o `subagent` nativo do host, sem isolamento, e o `spawn_ephemeral`, com worktree e branch **[V]**.
- **Persistência:** oito armazenamentos separados, que podem discordar entre si. O deepwork usa a pasta atual e o ledger usa a raiz compartilhada **[V]**.
- **Três formatos de grafo de tarefas**, com um só executor **[V]**.

## 3. Maturidade

Escala definida antes das notas:

| Nota | Critério |
|---|---|
| 0 | Não existe |
| 2 | Só texto em prompt ou documento |
| 4 | Existe em código, mas não está ligado ou falha no host real |
| 6 | Ligado e testado, com lacuna conhecida que afeta o uso |
| 8 | Aplicado por código e verificado no host real |
| 10 | Nota 8, com medição contínua e recuperação de falhas testada |

| Dimensão | v2.9.0 | Com os PRs em rascunho | Evidência |
|---|---|---|---|
| Papéis e roteamento | 6 | 7 | Prompts gerados e testados. Critério de quando delegar no PR 595 |
| Isolamento de workers | 4 | 8 | O worker escrevia no checkout principal. O PR 596 corrige, verificado no host |
| Revisão independente | 4 | 6 | Aprovava sem ler. O PR 596 corrige, mas o merge ainda não exige o veredito |
| Posse de arquivos | 4 | 4 | `checkFileLease` roda a cada edição, mas nada registra uma posse. O ledger só recusa sobreposição quando o agente declara `ownedFiles` |
| Limites de custo e paralelismo | 2 | 4 | O teto por worker nunca disparava (corrigido no PR 596). Não há limite global |
| Conclusão com evidência | 4 | 4 | `update_task done` não confere evidência nem dependências |
| Retomada após queda | 2 | 2 | O ledger sobrevive, mas nenhum código retoma workers interrompidos |
| Pausar, cancelar, reatribuir | 0 | 0 | Não há ferramenta |
| Memória e contexto | 6 | 6 | Funciona. A fronteira com checkpoints é a [issue 586](https://github.com/ils15/pantheon-opencode/issues/586) |
| Rota de modelo | 4 | 4 | Validação e reserva em `src/pantheon/host-model-catalog.ts`, `src/pantheon/required-route-reservation.ts` e `src/pantheon/step-runner.ts` (`route-validation.ts` foi removido); gaps restantes na [issue 583](https://github.com/ils15/pantheon-opencode/issues/583) |
| TUI | 5 | 7 | Conteúdo cortado em 80x24 e selo verde com a proteção desligada. Corrigido e testado no terminal |
| GUI do Desktop | 4 | 6 | Não mostrava subagentes. Corrigido, falta validar no Desktop real |
| Agentes externos (MCP) | 4 | 7 | Ponte corrigida no PR 595 |
| Controle de excesso de código | 2 | 7 | Era texto. O PR 597 o torna um check no CI |
| Avaliação de resultado | 2 | 2 | O harness de avaliação existe, mas não roda |

As notas são julgamento sobre a escala acima, não medição automática.

## 4. O que os outros fazem

| Capacidade | Antigravity [/swarm](https://antigravity.google/docs/swarm) e [/teamwork](https://antigravity.google/docs/teamwork) | [Codex](https://developers.openai.com/codex/subagents) | Pantheon v2.9.0 |
|---|---|---|---|
| Coordenador e trabalhadores com pedido visível | Sim | Subagentes | Sim |
| Mural compartilhado | Sim | Não encontrado | Sim |
| Verificador dedicado | Um para cada 2 a 4 trabalhadores | Não encontrado | Themis, por critério de risco |
| Posse exclusiva de arquivos | Sim, no `/teamwork` | Não encontrado | Código sem ligação |
| Cópia de trabalho própria | Opcional | Não encontrado | Sim, no `spawn_ephemeral` |
| Limite de paralelismo e profundidade | Não documentado | `max_threads` 6 e `max_depth` 1 por padrão | Só por instrução |
| Atalho para a aprovação pendente | Alt+J | Não encontrado | `w` na TUI e `/pantheon-waiting` (rascunho) |
| Aviso de cota | Sim | Não encontrado | Uso visível, sem limite |
| Merge, conflito e retomada após queda | Não documentado | Não encontrado | Merge com token e conferência de mudança. Sem retomada |

"Não encontrado" quer dizer que não apareceu na página consultada, não que o recurso não exista. Os limites das equipes do Claude Code não foram pesquisados.

**Vale trazer [P]:** limites padrão pequenos como os do Codex, posse exclusiva de arquivos e atalho para o que espera o usuário.
**Não vale agora [P]:** enxame aberto por padrão, porque o ganho medido não paga o custo, e grafo animado, que ocupa tela sem ajudar a decidir.

## 5. Alternativas

| | A. Manter e corrigir pontos | B. Ledger como registro da missão | C. Motor de swarm próprio |
|---|---|---|---|
| Esforço | Baixo | Médio | Alto |
| Resolve estados que discordam | Não | Sim | Sim |
| Aproveita o que já é testado | Sim | Sim | Pouco |
| Risco de regressão | Baixo | Médio, por etapas | Alto |
| Dependência de recursos do host | Baixa | Baixa | Alta |

**Escolha: B [P].** A opção A deixa os oito armazenamentos discordando. A opção C repete o que o host já faz (sessões filhas, permissões, modelos) e multiplica código sem prova de ganho.

## 6. Arquitetura proposta

```mermaid
flowchart LR
    U[Usuário] <--> UI[TUI e GUI]
    UI --> M[(Registro da missão)]
    UI --> H[Sessões do host]
    Z[Zeus] --> G{Limites e posse}
    G -->|dentro do limite| W[Workers isolados]
    G -->|fora do limite| F[Fila ou recusa com motivo]
    W --> R[Revisor independente]
    R -->|aprovado| X[Merge com token]
    R -->|bloqueado| Z
    G --> M
    R --> M
    X --> M
```

### 6.1 Topologias

| Modo | Quando | Agentes | Revisão |
|---|---|---|---|
| Direto | Mudança pequena e reversível | Só o principal | Teste focado |
| Um especialista | Trabalho limitado que exige contexto próprio | 1 | Por risco |
| Paralelo | Partes independentes, com arquivos que não se cruzam | 2 a 4 | Uma por branch |
| Profundo | Várias fases, com decisão do usuário | Fases em sequência | Por fase |

Na dúvida, usar o modo mais simples. A definição detalhada é a [issue 587](https://github.com/ils15/pantheon-opencode/issues/587).

### 6.2 Ciclo de vida

```mermaid
stateDiagram-v2
    [*] --> Planejada
    Planejada --> Executando: plano aprovado
    Executando --> Aguardando: pergunta ou aprovação
    Aguardando --> Executando: resposta
    Executando --> Pausada: usuário ou limite
    Pausada --> Executando: retomar
    Executando --> Revisando: evidência registrada
    Revisando --> Executando: bloqueada
    Revisando --> Concluída: aprovada
    Executando --> Cancelada
    Executando --> Interrompida: processo caiu
    Interrompida --> Executando: retomar ou reatribuir
    Concluída --> [*]
    Cancelada --> [*]
```

Hoje não existem os estados `Pausada`, `Cancelada` e `Interrompida` **[V]**. Os nomes devem ser os mesmos no ledger, na TUI e na GUI **[P]**.

### 6.3 Regras aplicadas por código [P]

1. **Limites:** no máximo 4 workers ativos por missão e profundidade 1, ambos configuráveis. Teto opcional de custo. Ao atingir o teto, não inicia outro worker e diz por quê.
2. **Posse:** o worker declara os arquivos antes de começar. Dois workers ativos não têm o mesmo arquivo.
3. **Merge:** só com veredito aprovado para o mesmo commit que será integrado.
4. **Conclusão:** exige evidência (comando, código de saída, horário) e dependências concluídas.
5. **Retomada:** ao iniciar, etapa em andamento sem sessão ativa vira `Interrompida`. Nada é refeito sozinho.
6. **Quem implementa não aprova.**

Os valores 4 e 1 são ponto de partida, não resultado medido **[H]**.

### 6.4 Comunicação e contexto

- **Pedido de delegação:** objetivo, escopo, entradas, restrições, entrega e verificação. Não copia a conversa.
- **Retorno:** resumo curto e referências a arquivos. O transcript fica na sessão filha.
- **Mural:** para dúvidas e avisos entre agentes, nunca como fonte de estado.
- **Remetente:** `registerBoardIdentity` existe e não é chamada, então um agente pode se passar por outro no mural **[V]**. Deve vir da sessão, não do texto.
- **Memória:** guarda conhecimento que dura. Estado de tarefa fica no registro da missão.

### 6.5 Modelos

Registrar separadamente a rota pedida, a resolvida e a observada. Se a rota for obrigatória e não puder ser garantida, recusar antes de enviar. O critério de aceite está na issue 583.

## 7. TUI e GUI

Princípios, válidos para as duas:

- Só dados reais. Sem leitura, a tela diz que não há leitura. Custo não informado é "—", não zero.
- O que espera o usuário vem primeiro e abre com uma ação.
- O verde significa concluído ou protegido, e nada mais.
- Todo estado tem texto e símbolo, além da cor.
- Componentes nativos do host antes de componentes próprios.

| | TUI | GUI do Desktop |
|---|---|---|
| Papel | Operar a missão pelo teclado e por SSH | Acompanhar e abrir conversas |
| Pronto em rascunho | Cabeçalho e rodapé fixos, rolagem, `o` e `w`, conferido de 50x18 a 140x44 | Subagentes ao vivo, cartão de espera, abas e tabela nativas |
| Próximo | `NO_COLOR` e modo ASCII, idioma único por tela, motivo da rota | Validar no Desktop real, painel da missão |
| Depois do registro único | Pausar, cancelar e reatribuir | As mesmas ações, com a permissão `server-rpc` |

O painel da missão (Mission Control) só deve crescer depois do registro único. Antes disso ele mostraria estados que discordam.

**Observabilidade:** cada etapa deve guardar agente, sessão, modelo observado, tokens, custo, duração e veredito. A [issue 588](https://github.com/ils15/pantheon-opencode/issues/588) cobre a exibição.

## 8. Compatibilidade

| Recurso | OpenCode 2.6 no terminal | Desktop 2.6.7 | Agente externo por MCP |
|---|---|---|---|
| Papéis e delegação | Verificado | Mesmo servidor, não testado | Não se aplica |
| Worker isolado (`session.move`) | Verificado em 2.6.4 | Não testado | Não se aplica |
| Cockpit | TUI, verificado | GUI, só com host simulado | Não se aplica |
| Abrir a conversa do subagente | Verificado | Implementado, não testado | Não se aplica |
| Memória e consulta de código | Verificado | Mesmo servidor, não testado | Coberto no PR 595 |

- Num host sem `session.move`, o worker roda e informa `isolation: "advisory"`.
- O plugin GUI passa a exigir o contrato 1.22, do Desktop 2.6.7.
- `create` com `parentID` ignora `location` no host real, por isso o uso de `move` **[V]**.

## 9. Ferramentas e skills

- **Ligar ou remover** os 17 módulos sem uso, um por decisão. Mais urgente: `/pantheon-teamwork`, que manda o agente chamar três funções que não são ferramentas e anuncia conselho cego e roteamento dinâmico **[V]**.
- **Nenhuma ferramenta nova** até o registro da missão existir.

## 10. Controles contra excesso (anti-slop)

| Controle | Tipo | Situação |
|---|---|---|
| Módulo novo sem uso | Bloqueia | PR 597 |
| Arquivos gerados em dia | Bloqueia | Existe |
| Tamanho dos prompts e do AGENTS.md | Bloqueia | Existe |
| Notas de versão e cookbook coerentes | Bloqueia | Existe |
| Comando que cita ferramenta inexistente | Bloqueia | Proposto, P0 |
| Merge sem revisão aprovada | Bloqueia | Proposto, P0 |
| Conclusão sem evidência | Bloqueia | Proposto, P1 |
| Captura visual das telas | Informa | Proposto, P2 |
| Custo por tarefa concluída | Informa | Proposto, P2 |

Um controle só bloqueia se for determinístico e se a mensagem disser o que fazer. O resto informa. Não há controle de "qualidade geral" por modelo, porque seria caro e instável.

## 11. Testes e medição

- **Contrato do host:** os mocks devem usar o formato gravado do host. O erro mais grave da auditoria passou porque o mock tinha um método que o host não tem **[V]**.
- **Interface:** abrir a TUI real em 50x18, 80x24 e 140x44, e comparar capturas.
- **Ganho da delegação [P]:** mesmas tarefas com agente único e com equipe, três execuções cada, medindo acerto, custo e tempo. Se a equipe não ganhar em acerto ou tempo, o padrão continua agente único. A pesquisa é a [issue 537](https://github.com/ils15/pantheon-opencode/issues/537).

## 12. Roteiro

Esforço: P é até um dia de trabalho focado, M são alguns dias, G é mais de uma semana. São estimativas.

| Prioridade | Item | Impacto | Esforço | Risco | Depende de | TUI e GUI | Aceite | Volta atrás |
|---|---|---|---|---|---|---|---|---|
| P0 | Isolamento e revisão reais (PR 596) | Alto | Pronto | Médio | — | Nenhum | Worker não altera o checkout principal | Reverter o commit |
| P0 | Merge exige revisão aprovada | Alto | P | Baixo | PR 596 | Mostra o motivo | Merge sem veredito é recusado | Opção para dispensar |
| P0 | Comandos só citam o que existe | Alto | P | Baixo | — | Nenhum | Check falha com ferramenta inexistente | Reverter |
| P0 | Validar a rota antes de delegar (583) | Alto | M | Médio | — | Mostra a rota | Zero envio quando há recusa | Desligar a obrigatoriedade |
| P1 | Limites por missão | Alto | M | Médio | PR 596 | Mostra ativo e limite | O quinto worker espera ou é recusado | Limite zero desliga |
| P1 | Posse de arquivos | Alto | M | Médio | PR 596 | Mostra o dono | Edição fora da posse é recusada | Desligar por opção |
| P1 | Conclusão com evidência | Alto | P | Baixo | — | Mostra a falta | `done` sem evidência é recusado | Reverter |
| P1 | Retomar, pausar, cancelar e reatribuir | Alto | G | Alto | Registro único | Novas ações | Queda simulada não perde nem repete etapa | Por estado novo |
| P1 | Registro único da missão | Alto | G | Alto | Evidência | Fonte única | Deepwork e ledger não discordam | Leitura dos dois formatos |
| P2 | Interface no Desktop real, `NO_COLOR`, capturas | Médio | M | Baixo | PR da interface | Direto | Capturas nos três tamanhos | Reverter |
| P2 | Medir equipe contra agente único | Alto | M | Baixo | Limites | Nenhum | Relatório reproduzível | Não se aplica |
| P2 | Decidir os 17 módulos sem uso | Médio | M | Baixo | PR 597 | Nenhum | A lista chega a zero | Histórico do Git |
| P3 | Painel da missão completo | Médio | G | Médio | Registro único | Direto | Pausar e retomar pela tela | Esconder a aba |

**Custo de execução:** limites, posse e evidência são código local e não usam modelo. A revisão obrigatória acrescenta uma chamada por branch. A medição consome cota e deve ter teto definido antes.

## 13. Migração

1. Os PRs em rascunho não mudam formato de dados salvos.
2. O registro único lê os formatos atuais e grava só no novo. A leitura antiga sai na 3.0.
3. Regras novas começam informando e passam a bloquear na versão seguinte. O merge sem revisão é exceção e bloqueia já, porque é o objetivo declarado da ferramenta.

## 14. Riscos

- **O host muda:** as interfaces de plugin do OpenCode mudam com frequência. Mitigação: testar presença e usar formatos gravados do host.
- **Excesso de bloqueio:** a posse de arquivos pode travar trabalho legítimo. Mitigação: começar só para workers paralelos.
- **Dois registros durante a migração:** é o ponto de maior risco. Mitigação: um único escritor.
- **Validação do Desktop:** a GUI ainda não rodou no aplicativo real com estas mudanças.
