# Sua primeira tarefa

Você vai instalar o Pantheon, pedir uma mudança pequena num projeto de teste e conferir o que os agentes fizeram.

## Antes de começar

Você precisa do OpenCode 2.x, do Node.js 26.3 ou mais novo e do Git. Confira com:

```bash
opencode --version
node --version
```

Use um projeto seu com testes, ou copie o exemplo que vem no repositório. Ele é um programa de terminal que dá uma nota de 0 a 100 à saúde de um projeto.

```bash
git clone --depth 1 https://github.com/ils15/pantheon-opencode.git
cp -r pantheon-opencode/examples/cli-tool minha-primeira-tarefa
cd minha-primeira-tarefa
git init && git add . && git commit -m "ponto de partida"
npm test
```

O fim da saída diz que os três testes do exemplo passam:

```text
# tests 3
# pass 3
# fail 0
```

É daqui que o agente parte. Veja também o que o programa responde hoje, em inglês:

```bash
node bin/repo-health.mjs
```

```text
Pantheon Repo Health Diagnostic
──────────────────────────────────────
Score: 100/100 [EXCELLENT]
Nothing to fix. The repository is healthy!
```

## 1. Instale e abra

```bash
opencode plugin add pantheon-opencode
opencode
```

Nada é copiado para o seu projeto: o OpenCode carrega o Pantheon quando abre. A versão aparece na barra lateral. Se não aparecer, abra `/pantheon-settings` e veja a aba **Diagnóstico**.

## 2. Peça

Escreva no chat o que você quer e como saber que ficou pronto:

```text
@zeus Adicione a opção --min <nota> ao repo-health: ele deve sair com código 1 quando a pontuação ficar abaixo da nota. Inclua um teste.
```

`@zeus` é quem recebe seus pedidos. Este é claro e pequeno, então ele mesmo faz: lê o código, escreve a mudança e o teste, e roda. Nenhum outro agente é chamado.

> [!TIP]
> Diga o resultado e como conferir, não os passos. "Sai com código 1 abaixo da nota, com teste" ajuda mais que "edite o arquivo tal".

## 3. Acompanhe

Abra o painel com `/pantheon-cockpit`. O que espera uma resposta sua fica sempre no topo.

![Painel no terminal: o que precisa de você, quem está trabalhando e quantas etapas estão prontas](../../assets/screens/terminal-overview.pt-BR.png)

*A tela é a do Pantheon, desenhada com dados de exemplo. Na sua primeira tarefa só `@zeus` trabalha, então a página da equipe fica vazia.*

Se um agente precisar de permissão, aperte `w` para ir até ele e responder.

## 4. Confira

Quando `@zeus` avisar que terminou, olhe a mudança e rode os testes você mesmo:

```bash
git diff
npm test
node bin/repo-health.mjs --min 100; echo "código de saída: $?"
```

| Comando | O que você deve ver |
|---|---|
| `git diff` | A opção nova em `bin/repo-health.mjs`, e o teste dela |
| `npm test` | `# pass 4` ou mais, e `# fail 0` |
| `--min 100` | `código de saída: 1`. Os arquivos que ainda não têm commit tiram pontos, então a nota fica abaixo de 100. Antes da mudança, a resposta era `0`. |

Se algo não ficou como você queria, responda na mesma conversa. `@zeus` ainda tem o contexto.

## Se algo der errado

| O que acontece | O que fazer |
|---|---|
| `@zeus` não aparece ao digitar `@` | Feche e abra o OpenCode: os plugins só carregam no início. |
| O npm avisa `EBADENGINE` | Seu Node é mais antigo que o 26.3. Atualize e instale de novo. |
| Um agente parou e nada anda | Abra `/pantheon-cockpit`. Ele deve estar esperando uma resposta sua. |

## Próximo passo

- **Vai pedir algo maior?** Comece por um plano com `/pantheon-deepwork`, em [Um projeto em fases](../guides/big-project.md).
- **Quer saber quem faz o quê?** Veja [Agentes e permissões](../reference/agents.md).
