# Documentos

Planos, relatórios e decisões são arquivos Markdown no seu projeto. `/pantheon-artifacts` abre todos sem sair do terminal.

![Lista de documentos no terminal](../../assets/live/documents.pt-BR.svg)

| Tipo | Onde fica | Quem escreve |
|---|---|---|
| Plano | `.pantheon/deepwork/<nome>/PLAN.md` | `@athena` e `@zeus` |
| Relatório | `.pantheon/reports/` | `@apollo`, `@themis` ou você, com `x` no painel |
| Decisão (ADR) | `docs/adr/` | `@iris` |

Planos e relatórios são rascunhos de trabalho: deixe `.pantheon/` [fora do Git](../reference/files.md). As decisões entram no repositório, porque interessam ao time inteiro.

## Ler

Aperte `Enter` em um documento. O leitor desenha tabelas, listas de tarefas e diagramas no terminal.

![Um plano aberto no leitor](../../assets/live/document-open.pt-BR.svg)

*Capturada do OpenCode 2.6.7, com um projeto de exemplo.*

| Tecla | O que faz |
|---|---|
| `/` | Busca por título ou caminho |
| `f` | Só um tipo |
| `n` `p` | Página seguinte e anterior |
| `b` | Volta para a lista |
| `m` | Tela cheia ou janela |

## Memória e playbooks

Abaixo dos documentos, a mesma janela mostra, só para leitura, o que o Pantheon [lembra](../concepts/memory.md) do projeto e os playbooks: jeitos de trabalhar que já deram certo aqui.

## Tarefas da conversa

`/pantheon-todo` abre a lista de tarefas da conversa atual. Ela se atualiza enquanto o agente trabalha, e `f` filtra o que está aberto ou feito.
