# Usar o Pantheon a partir de um agente externo

> Relacionado: [Integração com Hermes Agent](../../guides/hermes-integration.md), [Servidores MCP](../MCP.md), [Ferramentas MCP](../../mcp-tools.md#node-bridge-signatures), [Variáveis de Ambiente](../../reference/env-vars.md).

Esta página é para um agente autônomo, ou para quem o configura, que roda fora do OpenCode e quer delegar trabalho de código ao Pantheon. Vale para qualquer agente que consiga iniciar um processo ou falar MCP via stdio. O [Hermes Agent](../../guides/hermes-integration.md) tem uma página própria, com configuração e instalação em VPS.

O agente externo continua sendo o coordenador. O Pantheon recebe uma tarefa delimitada por vez.

> **O Brontes se chamava `hermes` antes da 2.10.** `brontes` é o especialista de backend do Pantheon, dentro do OpenCode. O nome antigo `hermes` continua funcionando até a 3.0. Nenhum dos dois tem relação com o Hermes Agent, o agente externo da Nous Research.

## Instale a skill

[`integrations/pantheon-opencode/SKILL.md`](https://github.com/ils15/pantheon-opencode/blob/main/integrations/pantheon-opencode/SKILL.md) traz as instruções abaixo em um formato que agentes conseguem carregar. Ela segue o formato [Agent Skills](https://agentskills.io). Copie a pasta `pantheon-opencode` para o diretório de onde seu agente lê skills. O pacote npm também a inclui.

## Escolha a superfície

| Necessidade | Superfície | Usa modelo |
|---|---|---|
| Símbolos e grafo de chamadas | MCP `code_index`, `code_query`, `code_neighbors` | Não |
| Fatos e decisões do projeto | MCP `memory_search`, `memory_recall`, `memory_store` | Não |
| Agentes, roteamento, status do plano | Recursos MCP `pantheon://…` | Não |
| Mudanças de código, testes, revisões | `opencode run` | Sim |

Inicie o servidor MCP com `pantheon-mcp --server all` e defina `PANTHEON_PROJECT` com o caminho absoluto do repositório. Dê ao agente uma lista explícita de ferramentas, porque `all` também serve aprovação e execução de scripts. A [configuração do Hermes](../../guides/hermes-integration.md) mostra uma lista segura.

Os nomes dos argumentos neste servidor diferem dos servidores Python. Use as [assinaturas da bridge Node](../../mcp-tools.md#node-bridge-signatures).

## Execute uma tarefa

```bash
PANTHEON_NON_INTERACTIVE=1 opencode run --standalone --format json --auto \
  --agent brontes "Corrija o laço de retry em src/queue.ts. Mantenha a API pública. Pronto quando 'node --test tests/queue.test.ts' passar."
```

- **`--agent` seleciona o agente.** Em execução headless, `@brontes` no início da mensagem é texto comum e quem responde é o agente padrão. Use `zeus` quando a tarefa exigir várias especialidades.
- **`--standalone` faz a variável valer.** Sem ele, o comando se conecta ao serviço compartilhado em segundo plano, que mantém o ambiente com que foi iniciado. Com `--server <url>`, defina a variável onde esse servidor é iniciado.
- **`--auto` aprova toda permissão que não esteja explicitamente negada.** Antes, crie regras `deny` para tudo que nunca deve rodar sem supervisão. Ele não responde às aprovações do próprio Pantheon; essas falham com `[non-interactive] approval required`.
- **Não passe `-w` nem `--worktree`.** O Pantheon gerencia as próprias worktrees.

## Leia o resultado

Com `--format json`, cada linha é um objeto JSON:

| `type` | Campos a ler |
|---|---|
| `text` | `part.text` |
| `step_finish` | `part.reason`, `part.tokens`, `part.cost` |
| `error` | `error.type`, `error.message` |

Todo evento traz `sessionID`. Para continuar com o mesmo contexto, execute o comando de novo com `--session <sessionID>`.

| Código de saída | Significado |
|---|---|
| Diferente de zero | A execução falhou, por exemplo porque o agente ou o modelo não existe. Leia o evento `error`. |
| 0 | O turno terminou. Isso não prova que a tarefa foi concluída. |

Confira o resultado por conta própria: `git status`, o diff e o comando de aceite. Este comportamento foi verificado no OpenCode 2.6.4.

## Decida quando delegar

- Faça edições pequenas diretamente, se o seu agente conseguir editar e testar. Uma sessão custa um contexto novo e um briefing.
- Envie trabalho acoplado como uma única tarefa para um único agente, mesmo que seja grande.
- Execute sessões em paralelo apenas para tarefas independentes que mexam em arquivos diferentes, cada uma em um clone ou worktree criado pelo seu agente.
- Trate cada resultado assim que chegar e reserve tempo para a integração e um teste final.

As evidências por trás dessas regras estão em [When to delegate in parallel](../../EXECUTION-MODES.md#when-to-delegate-in-parallel).

## Solução de problemas

| Sintoma | Causa e correção |
|---|---|
| O agente errado responde | O agente foi citado na mensagem. Use `--agent`. |
| A execução trava em uma aprovação | Falta `PANTHEON_NON_INTERACTIVE` no processo que hospeda o plugin. Use `--standalone` ou defina a variável no servidor. |
| `[non-interactive] approval required` | Uma aprovação exige uma pessoa. Mostre o motivo ao usuário e depois aprove de forma interativa ou ajuste a política. |
| `execute_code_script` é rejeitado | O script não foi aprovado ou mudou depois da aprovação. Uma pessoa precisa revisá-lo e executar `approve_code_script`. |
| Erro JSON-RPC `-32602` | Falta um argumento obrigatório. Compare com as [assinaturas da bridge Node](../../mcp-tools.md#node-bridge-signatures). |
| O proxy aceita só HTTP e a chamada ao modelo abre um WebSocket | O OpenCode usa WebSocket por padrão em alguns provedores. Defina `providers.<id>.settings.transport` como `"http"` no `opencode.jsonc`. |
