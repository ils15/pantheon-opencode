# Ferramentas

O que o Pantheon acrescenta às ferramentas que o OpenCode já tem. Você não as chama: você pede, e o agente usa. A página ajuda quando uma aparece na tela ou em uma permissão.

## Código

| Ferramenta | O que faz |
|---|---|
| `ast_search` | Busca pela estrutura do código, como "toda chamada a `fetch`" |
| `ast_rewrite` | Muda todas as ocorrências de uma vez, e mostra antes |
| `hashline_edit` | Edita linhas por uma marca, e recusa se o arquivo mudou desde a leitura |
| `code_index` | Refaz o mapa do código; as duas abaixo já o mantêm em dia |
| `code_query` | Acha onde uma função, um método, uma classe ou um tipo foi definido |
| `code_neighbors` | Diz o que um arquivo importa e quais arquivos importam um arquivo ou um nome |

## Memória

| Ferramenta | O que faz |
|---|---|
| `memory_store` | Guarda um fato |
| `memory_search` | Busca por palavras |
| `memory_recall` | Abre um pelo nome |
| `memory_list`, `memory_stats` | Lista, e diz quanto há |
| `memory_forget` | Apaga |
| `memory_link`, `memory_traverse` | Liga fatos e segue as ligações |
| `context_save`, `context_get` | Guarda e abre um ponto de retomada |

## Coordenação

| Ferramenta | O que faz |
|---|---|
| `pantheon_deepwork` | Cria e atualiza planos |
| `pantheon_step_ledger` | Etapas, trabalhadores, provas, juntar, desfazer, pausar e cancelar |
| `pantheon_board` | Mensagens entre agentes |
| `pantheon_review_verdict` | Registra o veredito de uma revisão |
| `pantheon_pr_feedback` | Lê as falhas e os comentários de um pull request |
| `pantheon_strategy` | Registra quais jeitos de trabalhar deram certo |

## O resto

| Ferramenta | O que faz |
|---|---|
| `pantheon_cost` | Soma tokens e custo |
| `pantheon_agent_forge` | Cria, lista e remove agentes |
| `pantheon_skill_search` | Procura skills |
| `pantheon_jev_decide` | Consulta um modelo especializado quando `@zeus` está em dúvida. Faz chamadas pagas e precisa ser ligada |
| `pantheon_host_automations` | Entrega agendamentos ao OpenCode, quando ele tem suporte |
| `pantheon_bounded_read` | Lê parte de um arquivo, quando o OpenCode permite |
| `vision_describe` | Descreve uma imagem |

## Fora do OpenCode

`pantheon-mcp --server all` oferece parte disso a outros programas, por MCP. Os nomes e argumentos estão na [lista do MCP](../../mcp-tools.md) (em inglês).
