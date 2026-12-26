# Prompts dos oito agentes: estudo, proposta e resultado

26 de dezembro de 2026. As seções 1 a 6 são a proposta, escrita antes do teste e só para o Zeus e a Athena; a 7 traz os outros seis agentes e a 8, o resultado. O texto dos prompts está em `src/agents/roster.json`.

Em cada parte, **a fonte diz** é o que está publicado e **eu concluo** é leitura minha.

## 1. Como se faz hoje

| Ferramenta | A fonte diz | Eu concluo para o Pantheon |
|---|---|---|
| [Antigravity `/swarm`](https://antigravity.google/docs/swarm/) (preview) | O coordenador não faz o trabalho técnico. Cada worker recebe o que é dele, o que não pode tocar e o que é "pronto". Um verificador para cada dois a quatro workers. Serve para trabalho que se divide sem conflito; para código do dia a dia, a página manda usar o agente comum | O briefing precisa dos mesmos três campos. Time só quando as partes são independentes |
| [Antigravity Orchestrator](https://cloud.google.com/blog/topics/developers-practitioners/run-swarm-and-orchestrator-in-antigravity-as-a-team/) (16/12/2026) | Um modelo planeja, só lendo, e escreve quando replanejar; outro executa. O Google relata cerca de 24% menos cota e 19% menos tempo, no teste dele, sem publicar o método | O plano da Athena deve dizer o que obriga a replanejar |
| [Antigravity `/plan`](https://antigravity.google/docs/plan/) | Plano para refatoração complexa, requisito ambíguo ou risco alto. Perguntas com opções, depois plano com pontos de verificação, depois aprovação | Hoje o Zeus só planeja se a pessoa pede. Falta o caso grande e indefinido |
| [Times do Claude Code](https://code.claude.com/docs/en/agent-teams) (experimental) | Começar com 3 a 5 membros, cada um dono de arquivos diferentes. Para tarefas em sequência, no mesmo arquivo ou com muita dependência, uma sessão só. Ganchos podem recusar que uma tarefa seja dada como pronta | O mesmo limite de paralelismo, e a barreira no código |
| [Guia do Claude Code](https://code.claude.com/docs/en/best-practices) e [Steering](https://claude.com/resources/articles/steering-claude-code-skills-hooks-rules-subagents-and-more) (18/06/2026) | O que tem de acontecer sempre vai num gancho, não numa instrução. Repetir com letras maiúsculas costuma piorar | A revisão de banco e API deve sair do prompt |
| [Quando usar vários agentes](https://claude.com/resources/articles/building-multi-agent-systems-when-and-how-to-use-them) (23/01/2026) | 3 a 10 vezes mais tokens. Dividir por contexto funciona; dividir por tipo de trabalho perde informação a cada passagem | Quem faz a mudança escreve o teste. Não separar por camada sem motivo |
| [Pesquisa multiagente da Anthropic](https://www.anthropic.com/research/multi-agent-research-system) (13/06/2025) | Cada subagente recebe objetivo, formato, ferramentas e limites. O tamanho da equipe vai escrito no prompt, em números | Tabela de caminho com a quantidade de agentes |
| [Cursor, planejadores e workers](https://cursor.com/blog/self-driving-codebases) (05/02/2026) e [economia de swarms](https://cursor.com/blog/agent-swarm-model-economics) (20/07/2026) | Quem planeja decide as questões de projeto, e duas partes nunca decidem a mesma. Restrição funciona melhor que lembrete. Número concreto funciona melhor que "muitos" | A Athena decide uma vez e escreve o contrato entre as fases |
| [Codex, subagentes](https://learn.chatgpt.com/docs/agent-configuration/subagents.md) e [guia do GPT-5.6](https://developers.openai.com/api/docs/guides/prompt-guidance-gpt-5p6) | Dizer cada instrução uma vez. Aprovação repetida gera pedido de aprovação à toa. Descrever o resultado, não cada passo | Uma regra, um lugar |

## 2. O que acontece hoje

Conferido no código da `main` (`f2f1e6b`), no OpenCode 2.6.7 com modelo simulado e nas 150 execuções pagas de 26/12.

**Regras que nunca chegam a ninguém.** Sete arquivos de `src/instructions/` (prazos e repetição, travamento, conselho, memória do conselho, caminho rápido, padrões de backend e de frontend) eram copiados pelo instalador antigo. Ele foi aposentado, e a função que os juntava ao prompt (`copyAgentPrompts`) não é mais chamada desde o #479, de 25/11/2026. Os outros cinco viram um arquivo que o agente só vê se resolver abrir, inclusive o formato de resposta que todos deveriam usar.

**Instruções que falham sempre.** O prompt manda chamar o Jev com `candidateAgents` e com `mode: "choice"`. O código recusa os dois: o primeiro como campo desconhecido, o segundo porque o modo não existe.

**Ordens que se contradizem.**

- O Zeus deve "confirmar o diff", mas não tem terminal nem pode ler `src/`. Quando insistiu nisso, na primeira leva paga, o custo dobrou.
- Trabalho acoplado fica com um especialista, "de qualquer tamanho", e ao lado há um mapa que divide por camada.
- A Athena não pode acionar outro agente quando o Zeus a chama, e deve começar criando um worker para lembrar decisões, embora tenha a busca de memória.
- A Athena tem três limites de busca diferentes ("1-2", "1-3" e "80% de entendimento") e prazos de 5 e 8 minutos que não tem como contar.

**A mesma regra muitas vezes.** No prompt da Athena, aprovação aparece 18 vezes e quem é dono dela, 6. No do Zeus, a proibição de planejar ou chamar a Athena aparece 7 vezes, e a ferramenta de pergunta, 11.

**Regra que não dispara.** A revisão da Themis em banco e API: nenhuma vez nas 95 execuções com o Zeus de hoje, em duas levas. Ela está no fim de um item sobre planejamento. O código tem uma função que decide isso (`selectDelegationWorkflow`), mas só os testes a chamam.

**Onde o dinheiro foi.** Em tarefa pequena, o próprio Zeus custa tanto quanto quem faz o trabalho: US$ 0,136 dele e US$ 0,139 do Brontes, de US$ 0,321 na leva.

## 3. O que vai para o código, para o Jev e para o prompt

| Decisão | Quem decide | Por quê |
|---|---|---|
| Revisar mudança em banco, API, acesso ou segredo | **Código** | Tem de valer sempre. O plugin já vê o que muda pela ferramenta de edição; para o que muda pelo terminal, a comparação que hoje só cobre a Themis passa a cobrir todos |
| Quem faz | **Prompt**, numa tabela | O Zeus já leu o pedido; perguntar a outro modelo não traz informação nova |
| Revisar quando o código não sabe | **Jev**, opcional | Pergunta fechada sobre um resumo da mudança |
| Planejar ou não | **Prompt**; o Jev só em sombra, para medir | Depende do pedido inteiro, e errar custa um plano à toa |

**A regra no código.** O plugin guarda os arquivos que os especialistas mudaram. Se algum é de esquema, migração, API, rota, acesso ou segredo, ou se a mudança mexe em uma tabela ou na assinatura de uma função exportada, ele avisa o Zeus uma vez: `REVIEW DUE`. Se o trabalho terminar sem a revisão, a etapa aparece como "não revisada" na cabine e na resposta final. Não trava ninguém.

Testei a ideia, com um script à parte, nas soluções das dez tarefas do comparativo: ela marca três (erros da API, migração e desconto) e deixa sete em paz. Eu conhecia as tarefas quando escrevi a regra, então isso mostra que dá para fazer, não que ela acerta em projeto alheio. O conserto por prompt pediu 14 revisões em 20 execuções.

**O Jev.** Está desligado por padrão; sem ele a ferramenta responde `DISABLED` e nada muda. Uma decisão custou cerca de US$ 0,00002 no teste de novembro. Naquela rodada ele escolheu o agente esperado em 13 de 16 pedidos, em inglês, com agentes que nem existem mais; é pouco para confiar uma regra obrigatória a ele. A latência de 83 ms que temos anotada é de uma tabela pública, não medida aqui. Se falhar ou der dúvida, vale a opção segura: revisar.

O OpenCode 2.6.7 já oferece ao Zeus e à Athena uma ferramenta própria de classificação (`classify`). Antes de ampliar o Jev, vale comparar os dois.

## 4. A estrutura nova

**Zeus**, na ordem em que ele decide: escolher o caminho (com quantos agentes), escolher quem faz, escrever o briefing, reagir ao relatório, planos, falar com a pessoa, e o que abrir só quando precisar.

**Athena**: entender, decidir, escrever o plano, entregar. O plano abre com o que a pessoa aprova (objetivo, decisões, fases) e segue com o que cada especialista precisa. Ganha "Replan if" e o contrato entre as fases.

Cada regra aparece uma vez, com o motivo quando não é óbvio, e sem letras maiúsculas. O texto cai de cerca de 4.600 para 1.400 tokens no Zeus e de 2.700 para 700 na Athena. Isso não é o ganho: o teste mostrou que encurtar não economiza. O ganho esperado é decidir certo, e ainda precisa ser medido.

## 5. Antes e depois

"Hoje" é o que vi nas execuções ou o que o texto manda. "Novo" é o que o rascunho pede; nenhum modelo o executou ainda.

**Pequeno: "corrija o texto do botão Salvar"**

- Hoje: vai direto a um especialista. Funciona.
- Novo: igual, com um briefing de duas linhas.

**Grande: "os pedidos precisam aceitar várias moedas"** (banco, API e tela; falta decidir quem converte e quando)

- Hoje: o texto proíbe planejar sem pedido. O Zeus manda para um ou três especialistas, e cada um decide sozinho como converter.
- Novo: chama a Athena. O plano traz uma pergunta para a pessoa (converter na compra ou na exibição, com o custo de cada uma), um contrato comum e fases que se verificam sozinhas. Uma aprovação só.

**Arriscado: "adicione desconto aos pedidos"** (muda uma tabela e a API, mas está claro)

- Hoje: um especialista faz, e ninguém revisa.
- Novo: um especialista faz, sem plano. O plugin avisa, a Themis revisa uma vez e a resposta diz que foi revisado. No teste, essa revisão dobrou o custo sem aumentar os acertos.

## 6. Como testar

**Sem custo, com modelo simulado:** os prompts chegam inteiros aos agentes; o aviso de revisão sai uma vez e só quando deve; com o Jev desligado, nada quebra.

**Pago, com trabalho maior.** Cinco tarefas novas, em projetos de 15 a 30 arquivos e com verificação escondida:

1. várias moedas nas três camadas, com uma decisão em aberto;
2. trocar uma função usada em oito lugares sem mudar o que quem chama recebe;
3. três partes independentes;
4. mudar a validade do login, com uma armadilha que só uma revisão atenta pega;
5. uma migração que apaga dados se for feita do jeito óbvio.

Três montagens (um agente só, Pantheon de hoje, Pantheon novo), três vezes cada: 45 execuções. Pela conta das tarefas pequenas e supondo cada uma de cinco a dez vezes maior, dá entre US$ 1,50 e US$ 3; o teto seria US$ 5.

**Para entrar:** o novo acerta pelo menos tanto quanto o de hoje nas dez tarefas antigas e nas cinco novas, revisa todas as mudanças de banco e acesso, e custa no máximo 25% a mais por acerto. A regra fica fixada antes dos números. Três vezes por tarefa mostram diferença grande, não pequena.

## 7. Os outros seis agentes

Nenhum podia ficar como estava. Todos carregavam o mesmo bloco de regras de MCP, e cada um tinha o próprio formato de resposta.

| Agente | Antes | Depois |
|---|---|---|
| Brontes | Preso a Python e FastAPI; citava uma ferramenta de banco que não existe | Segue o que o projeto já usa; menor mudança que cumpre o pedido |
| Aphrodite | React obrigatório; duas ferramentas de navegador que não existem | Segue o projeto; teclado, leitor de tela e contraste viram regra |
| Demeter | Alembic e SQLAlchemy em qualquer projeto | Primeiro o que já está gravado; ida, volta e ida de novo |
| Themis | Três camadas, estilo incluído; bloqueava por falta de evidência | Só bloqueia o que consegue mostrar que dá errado; o resto é nota |
| Apollo | Só leitura, mas tinha de informar arquivos alterados | Resposta curta primeiro, depois arquivo e linha |
| Iris | "Abra o PR como rascunho" e "pare antes do push" ao mesmo tempo | Uma tabela: o que faz sozinha, o que espera o sim, o que nunca faz |

O pedido e o relatório têm os mesmos campos em todos. Só o Zeus pergunta à pessoa; os outros devolvem a pergunta em `decisions_needed`. Os sete arquivos que ninguém lia foram removidos, e um teste agora falha se um arquivo de instrução não chegar a ninguém.

## 8. Resultado do teste pago

DeepSeek V4.1 Flash no OpenCode Go, 81 execuções válidas, três por tarefa e montagem, US$ 1,42 a preço de tabela. A regra da seção 6 foi fixada antes.

| Montagem | Cinco trabalhos maiores | Quatro pequenos | Custo por acerto | Tempo médio |
|---|---:|---:|---:|---:|
| Um agente só, sem Pantheon | 14 de 15 | 9 de 12 | US$ 0,0057 | 33 s |
| Pantheon da `main` | 14 de 15 | 9 de 12 | US$ 0,0195 | 106 s |
| Pantheon novo | 15 de 15 | 9 de 12 | US$ 0,0283 | 175 s |

- **Acertos:** cumpre, 24 contra 23. Uma execução de diferença não prova que o novo acerta mais.
- **Revisão de banco e acesso:** cumpre, 9 de 9. O de hoje revisou 2 de 9.
- **Custo:** não cumpre, 46% a mais; o limite era 25%.

**O custo a mais é a revisão.** A Themis gastou US$ 0,258 dos US$ 0,680 do novo. Sem ela, os prompts novos ficam em US$ 0,422, e os de hoje em US$ 0,419. Isso é uma conta sobre as mesmas execuções; o novo sem a revisão não foi testado.

**O que a revisão achou.** Dois erros de verdade, consertados antes da entrega: gravação que quebra com dois pedidos ao mesmo tempo (o mesmo erro que reprovou uma vez o Pantheon de hoje e uma vez o agente sozinho) e um relatório que somava moedas diferentes. Na migração pequena, que os três erram sempre, a Themis aprovou as três vezes.

**O que não mostra.** Escrevi os prompts e também as tarefas. Um agente só acerta quase o mesmo por bem menos também nestes trabalhos, em um projeto de 32 arquivos. Uma das cinco tarefas recomeçou duas vezes, para as três montagens, porque a correção recusava respostas certas; oito execuções foram descartadas por isso, sem mexer nos prompts nem na regra.

## 9. Segunda rodada: mais barato, com cenários que ninguém viu

A seção 8 mostrou onde ia o dinheiro: abrir vários agentes. Esta rodada compara três formas mais baratas, no mesmo modelo, por US$ 3,25.

- **Equipe, com revisão leve:** o Zeus continua mandando, e a Themis já recebe o trecho mudado.
- **Zeus faz, a Themis revisa:** o Zeus trabalha sozinho quando um engenheiro bastaria. A Themis revisa o que mexe em banco, API, acesso ou segredo.
- **Zeus faz e confere:** igual, mas em vez de chamar a Themis o plugin manda o Zeus reler a mudança arriscada uma vez, com uma lista do que procurar.

**Ajuste, nos nove trabalhos da seção 8.** A equipe com revisão leve saiu: 12 de 15, a US$ 0,028 por acerto. Ler as conversas mostrou três desperdícios, consertados antes da prova: a ferramenta de veredito custava uns 15 mil tokens e mandava o mesmo bloqueio duas vezes; o Zeus repetia uma chamada com um código de sessão inventado; e o aviso de releitura saía três vezes.

**Prova final.** Doze cenários escritos por quem não viu os prompts, em Python, Go, TypeScript, Ruby, PHP, SQL, bash e HTML, guardados até os prompts ficarem congelados. Três vezes cada, e um deles quatro.

| Forma | Acertos | Custo por acerto | Tempo médio |
|---|---:|---:|---:|
| Pantheon da `main` | 35 de 37 | US$ 0,0191 | 132 s |
| Zeus faz, a Themis revisa | 35 de 37 | US$ 0,0123 | 99 s |
| Zeus faz e confere | 35 de 37 | US$ 0,0115 | 91 s |
| Um agente só, sem Pantheon | 33 de 36 | US$ 0,0111 | 80 s |

A regra, fixada antes: acertar pelo menos o mesmo que hoje, revisar o que é arriscado, não custar mais por acerto, e no empate ganha a mais barata. As duas formas passam. **Zeus faz e confere** ganha no desempate, com 40% menos por acerto (entre 25% e 54% menos por execução, com 95% de confiança). A diferença entre as duas é de 7%, dentro do acaso.

**O que a Themis acrescenta.** Dois avaliadores leram 42 mudanças de banco, API e acesso sem saber de quem eram, e só contaram defeitos que reproduziram. Nas duas tarefas da prova, nenhum defeito grave em forma nenhuma. Nas quatro tarefas maiores, quatro defeitos graves em sete mudanças revisadas pela Themis e dois em sete relidas pelo Zeus. Com o mesmo modelo nos dois papéis, a segunda pessoa não achou mais do que a releitura.

**O que ficou.** Pela regra ganharia a releitura, por 7%. Ficou **Zeus faz, a Themis revisa**, por escolha de quem mantém o projeto: é o padrão da 2.13, e a releitura fica na opção `review: "self"`. Com outro modelo na Themis a revisão pode achar mais; isso ainda não foi medido.

**Skills, MCP e hooks.** Cada agente ficou só com as skills e ferramentas do seu trabalho: o texto fixo do Zeus caiu de 7,9 mil para 5,9 mil tokens quando só coordena. Os servidores MCP do Pantheon somam de 0 a 90 tokens por pedido e uns 50 MB de memória cada. Dos hooks novos, o que tira os testes que passaram agiu em uma de cada cinco execuções; o que avisa de mudança sem teste, em uma ou duas de cada cem; o de releitura de arquivo, nenhuma vez, e por isso sai.

**O que não mostra.** A prova foi fácil: quase todos acertam quase tudo, então ela mede custo, não quem acerta mais. O agente sozinho ainda custa o mesmo, com 33 de 36. Nenhum projeto passou de 32 arquivos, só um modelo foi testado, e trabalho de horas, em que uma equipe pode ajudar, ficou de fora.
