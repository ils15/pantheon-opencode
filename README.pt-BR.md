![Pantheon para OpenCode](docs/assets/brand/pantheon-banner.png)

# Pantheon

O Pantheon é um plugin do [OpenCode](https://opencode.ai/) com 8 agentes. Você faz um pedido a `@zeus`, que faz o trabalho, chama um especialista só quando ajuda, manda revisar o que tem risco e traz até você só o que precisa da sua decisão.

[Wiki](https://ils15.github.io/pantheon-opencode/) · [English](README.md) · [Novidades](CHANGELOG.md) · [Licença MIT](LICENSE)

![Painel no terminal: o que precisa de você, quem está trabalhando e quantas etapas estão prontas](docs/assets/screens/terminal-overview.pt-BR.png)

A [2.13.2](docs/pt-BR/help/whats-new.md) mostra os limites de 16 provedores e permite chamar a equipe a partir de `build`. Veja como o Pantheon organizou o trabalho no [Sistema Solar em 3D](docs/pt-BR/gains/solar-system.md).

## Comece

Você precisa do OpenCode 2.x e do Node.js 26.3 ou mais novo.

```bash
opencode plugin add pantheon-opencode
opencode
```

Depois, no chat:

```text
@zeus Adicione exportação em CSV à rota de relatórios, com teste.
```

O passo a passo, com um projeto de exemplo, está em [Sua primeira tarefa](docs/pt-BR/start/first-task.md).

## O que muda no seu dia

- **Mudança pequena continua pequena.** `@zeus` faz sozinho, sem plano nem reunião.
- **Trabalho grande vira um plano que você aprova.** `/pantheon-deepwork` divide em etapas, guarda o andamento e continua em outra sessão.
- **Quem revisa não edita.** `@themis` lê a mudança e roda os testes, mas o OpenCode recusa qualquer edição dela.
- **Trabalho em paralelo sem atropelo.** Até quatro agentes ao mesmo tempo, e nunca dois donos do mesmo arquivo.
- **Você vê o que acontece.** O painel mostra cada agente, a tarefa, o tempo e o custo, no terminal e no [Desktop](docs/pt-BR/screens/desktop.md).

Na versão em desenvolvimento, o [Team Work](docs/pt-BR/guides/teamwork.md) pode verificar várias branches aprovadas em conjunto e integrá-las em um commit. O ledger pode concluir o registro do lote se o processo parar depois da integração.

Já tem uma branch criada por outro agente? [Registre o trabalho para revisão](docs/pt-BR/guides/teamwork.md) com `attach_ephemeral`.

## Quem faz o quê

| Agente | Cuida de | Edita código |
|---|---|:---:|
| `@zeus` | Seus pedidos, da leitura do código aos testes | sim |
| `@athena` | Planos e arquitetura | não |
| `@apollo` | Achar coisas no código | não |
| `@brontes` | Servidor, terminal e infraestrutura | sim |
| `@aphrodite` | Telas e acessibilidade | sim |
| `@demeter` | Banco de dados e migrações | sim |
| `@themis` | Revisão, testes e segurança | não |
| `@iris` | Git, versões e notas do projeto | não |

## Quanto custa

Na 2.13, `@zeus` faz o trabalho em vez de distribuir tudo. Em doze trabalhos com um modelo de verdade, isso acertou o mesmo tanto que antes (35 de 37) por 36% menos em cada trabalho certo. Um agente só, sem o Pantheon, custa cerca de 10% menos que isso, e o teste não tem trabalho grande. Em [seis trabalhos do dia a dia, do zero](docs/pt-BR/gains/bakery.md), um agente sozinho se saiu melhor: 23 de 24 prontos para usar, contra 21. [O que ele mostra e o que não mostra](docs/pt-BR/gains/measured.md).

Na 2.13, ler quatro arquivos por inteiro gasta 46% menos tokens de entrada que na 2.12: de 127.915 para 68.655. Medido no OpenCode 2.6.7 com um modelo simulado, que mostra o que é enviado e não a qualidade das respostas. O teste e os números por agente estão em [Resultados medidos](docs/pt-BR/gains/measured.md).

## Para saber mais

| Você quer | Leia |
|---|---|
| Instalar, atualizar ou remover | [Instalar](docs/pt-BR/start/install.md) e [Atualizar](docs/pt-BR/help/upgrade.md) |
| Entender como funciona | [O caminho de um pedido](docs/pt-BR/concepts/request-path.md) |
| Conduzir um trabalho em fases | [Um projeto em fases](docs/pt-BR/guides/big-project.md) |
| Conhecer telas, comandos e teclas | [Terminal](docs/pt-BR/screens/terminal.md) e [Comandos e teclas](docs/pt-BR/reference/commands.md) |
| Escolher modelos, exigir uma rota exata na delegação e limitar o gasto | [Modelos e custo](docs/pt-BR/guides/models-and-cost.md) · [Teste local de revisão](docs/pt-BR/gains/measured.md#um-teste-local-da-regra-de-acesso-da-padaria) |
| Usar Hermes Agent, Claude Code ou Codex | [Delegar e conferir a resposta](docs/pt-BR/guides/other-agents.md) |
| Resolver um problema | [Problemas comuns](docs/pt-BR/help/problems.md) |
| Copiar pedidos prontos | [Uma mudança pequena](docs/pt-BR/guides/small-change.md) e os outros [guias](docs/pt-BR/README.md) |
| Acompanhar o desenvolvimento | [Planejamento](ROADMAP.md) e [milestone 2.14.0](https://github.com/ils15/pantheon-opencode/milestone/2) |
| Contribuir | [CONTRIBUTING](CONTRIBUTING.md) |

Para citar o projeto, use o DOI [10.5281/zenodo.22650136](https://doi.org/10.5281/zenodo.22650136).
