# O que sai do seu computador

O Pantheon não tem servidor nem conta, e não envia nada para nós. Seus planos, memória e registros são arquivos no seu projeto.

O que você escreve e o código que os agentes leem vão para o provedor do modelo que você escolheu, como em qualquer conversa do OpenCode. O Pantheon não muda isso: mais agentes são mais conversas com esse mesmo provedor.

## O que o Pantheon faz sozinho

Dois pedidos não dizem nada sobre você ou o seu projeto, e um pergunta aos seus próprios provedores:

- **O número da versão mais nova, ao npm.** Quando o OpenCode abre, no máximo a cada 6 horas. Não há opção para desligar.
- **A lista pública de preços, ao models.dev.** Serve para mostrar o custo. `PANTHEON_COST_OFFLINE=1` desliga.
- **[Quanto do seu limite já foi usado](../../tui-quota-providers.md), a cada provedor em que você entrou.** Seu login vai só para o provedor dele, como quando você o usa. `/pantheon-settings` → **Visual (TUI)** → **Limites dos provedores** desliga.

## O que só acontece se você pedir ou ligar

- **[Imagens](../guides/images.md).** Quando seu modelo não enxerga, a imagem vai para o modelo que você escolheu para isso.
- **[Modelo de decisão](../screens/settings.md#ligar-o-modelo-de-decisão).** A pergunta, com um resumo do caso, vai para o provedor que você escolheu. Antes de cada resposta, vão também os nomes dos arquivos mudados e as linhas mudadas, sem o que parece segredo. Vem desligado, e [essa checagem tem sua própria chave](../guides/review.md#um-segundo-olhar-em-toda-mudança).
- **[Busca por significado](../concepts/memory.md#como-a-busca-funciona).** O texto das memórias vai para um provedor. Vem desligada e precisa de duas variáveis.
- **Procurar uma skill nova.** As palavras da busca vão para os catálogos públicos de skills e para o GitHub.
- **[Consertar um pull request](../guides/review.md#conserte-um-pull-request).** O Pantheon lê o pull request no GitHub com o seu próprio `gh`, já conectado.
- **Rastros para o seu monitoramento.** Os tempos e os nomes das etapas vão só para o endereço que você escrever em `PANTHEON_OTEL_ENDPOINT`.

## O que fica no projeto

Tudo está em `.pantheon/`, que o Pantheon [deixa fora do Git](../reference/files.md):

- **Planos, etapas e mensagens entre agentes:** o que foi pedido, quem fez e a prova.
- **Memória:** o que você pediu para lembrar. Ela não é cifrada, então não guarde senhas.
- **Registros:** a hora e o nome de cada ferramenta usada, não o texto da conversa. Quem guarda a conversa é o OpenCode, na pasta dele.

Para apagar tudo, feche o OpenCode e remova a pasta, ou use `/pantheon-settings` → **Atualizações** → **Apagar dados (.pantheon)**.

## Antes de usar no trabalho

- Veja se a sua empresa permite que o provedor escolhido receba o código dela.
- Para o que nunca pode rodar sozinho, como um `git push`, escreva uma [regra em `permissions`](../concepts/limits.md#comandos-perigosos).
- Achou um problema de segurança? Avise [em particular](https://github.com/ils15/pantheon-opencode/security/advisories/new), não numa issue.
