# Estudo de otimização, 25/12/2026

O que mudou nas ferramentas próximas ao Pantheon e o que vale trazer. Os números do Pantheon foram medidos num OpenCode 2.6.7 real, com um modelo simulado e sem chamada paga. A tabela por agente e o comando para repetir estão em [Desempenho](../reference/performance.md#what-each-request-carries).

## O que as outras ferramentas mudaram

| Ferramenta | Mudança | Pantheon |
|---|---|---|
| OpenCode 2.0 a 2.6 | Tira do pedido a ferramenta que o agente não pode usar | **Adotado.** Os limites dos agentes nunca chegavam ao host |
| OpenCode 2.1.0 (20/10) | Remove o evento `session.compacted` | Já usa `session.compaction.ended` |
| OpenCode 2.2.0 (27/10) | Instruções por sessão sem refazer o cache | **Removido.** O Pantheon chamava a API num formato recusado, e a mesma política já vai no prompt |
| OpenCode 2.2.1 (29/10) | `/goal` do próprio host | Já adotado na 2.11 |
| OpenCode 2.4.5 (04/12) | O catálogo do Code Mode mostra só grupos e ferramentas fixadas | Já adotado na 2.11 |
| OpenCode 2.6.0 (17/12) | Subagente pode chamar subagente (dois níveis) | Não. A regra do Pantheon é um nível, e agora a ferramenta some para quem não pode usar |
| OMO Slim 3.0.5 (18/10) | Desliga `general` e `explore` do host | **Adotado** para os agentes do Pantheon |
| OMO Slim 3.0.6 (24/10) | Nega `question` aos subagentes | Sim: o subagente devolve a dúvida e só quem fala com você pergunta (245 tokens a menos por pedido) |
| OMO Slim 3.0.8 (22/11) | Carrega partes opcionais só quando usadas | Não compensa: carregar o plugin inteiro leva cerca de 80 ms |
| OMO Slim 3.0.10 (22/12) | Entrega as permissões ao OpenCode (#2046) | **Adotado**, com a mesma ideia e código próprio |
| Oh My OpenAgent 5.0 beta | Limita a saída de shell que volta para o modelo | Já existe: saídas longas são cortadas |
| Codex 0.178 e 0.179 (dezembro) | Limite para a lista de skills e ferramentas adiadas | Já existe: cada agente só vê as skills dele |
| Claude Code 2.1.354 | Corrige um texto do prompt que ia e voltava e perdia o cache | Conferido: cada pedido é um prefixo exato do seguinte |

## O que foi medido e corrigido

1. **Permissões que não valiam.** `edit: deny` de Zeus, Athena, Themis e Iris ficava só no arquivo do agente. No host real os quatro editavam código. Agora a regra vai para o host, que recusa a edição e tira a ferramenta do pedido.
2. **Marcas de linha no `read`.** O `hashline_edit` precisa de uma marca por linha, e ela saía em toda leitura: 16,3% a mais em nove arquivos deste repositório. Agora aparece só na sessão que usa a ferramenta.
3. **Checagem de tipos após cada edição.** Rodava o projeto inteiro: 5,9 s aqui com TypeScript 5.9, no limite de 6 s em que é cortada. Com cache cai para 3,5 s, e um projeto grande demais espera uma vez só.

O mesmo roteiro com Apollo, Brontes e Themis lendo, editando e revisando, em 13 pedidos, caiu de 137.649 para 98.093 tokens de entrada (tokenizador o200k), 29% a menos.

## O que não foi mexido

- **Hooks:** 1 a 2 ms por chamada de ferramenta, e 2,3 ms com 2.000 mensagens no histórico.
- **Tamanho do bundle:** comprimir o arquivo pela metade não mudou o tempo de carga.
- **Prompt do Zeus:** cerca de 4.900 tokens, a maior parte que sobrou. Encurtar muda como ele decide, então pede uma comparação com modelo pago antes.

## Limites

O modelo é simulado: isto mede o que é enviado, não a qualidade das respostas. A qualidade foi protegida por construção. O que saiu do pedido é o que o papel do agente já proibia, mais imagem, vídeo e sessões para agentes cujo prompt não os cita.

## Fontes

- [Changelog do OpenCode](https://github.com/anomalyco/opencode/blob/dev/CHANGELOG.md), lido da 2.0.26 à 2.6.7
- [Versões do OMO Slim](https://github.com/alvinunreal/oh-my-opencode-slim/releases) e o histórico do repositório até 24/12
- [Oh My OpenAgent 5.0.0-beta.8](https://newreleases.io/project/github/code-yeongyu/oh-my-openagent/release/v5.0.0-beta.8)
- [Changelog do Claude Code](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md), da 2.1.347 à 2.1.358
- [Changelog do Codex](https://learn.chatgpt.com/docs/changelog?type=codex-cli), da 0.174 à 0.180
