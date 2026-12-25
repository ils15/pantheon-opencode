![Pantheon para OpenCode](docs/assets/brand/pantheon-banner.png)

# Pantheon

O Pantheon é um plugin do [OpenCode](https://opencode.ai/) com 8 agentes especializados. Você faz um pedido, ele escolhe quem planeja, quem escreve e quem revisa, e traz até você só o que precisa da sua decisão.

[Wiki](https://ils15.github.io/pantheon-opencode/) · [English](README.md) · [Novidades](CHANGELOG.md) · [Licença MIT](LICENSE)

![Painel no terminal: o que precisa de você, quem está trabalhando e quantas etapas estão prontas](docs/assets/screens/terminal-overview.pt-BR.png)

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

- **Mudança pequena continua pequena.** Um pedido claro vai direto para o agente que faz, sem plano nem reunião.
- **Trabalho grande vira um plano que você aprova.** `/pantheon-deepwork` divide em etapas, guarda o andamento e continua em outra sessão.
- **Quem revisa não edita.** `@themis` lê a mudança e roda os testes, mas o OpenCode recusa qualquer edição dela.
- **Trabalho em paralelo sem atropelo.** Até quatro agentes ao mesmo tempo, e nunca dois donos do mesmo arquivo.
- **Você vê o que acontece.** O painel mostra cada agente, a tarefa, o tempo e o custo, no terminal e no Desktop.

## Quem faz o quê

| Agente | Cuida de | Edita código |
|---|---|:---:|
| `@zeus` | Seus pedidos, e quem faz cada um | não |
| `@athena` | Planos e arquitetura | não |
| `@apollo` | Achar coisas no código | não |
| `@brontes` | Servidor, terminal e infraestrutura | sim |
| `@aphrodite` | Telas e acessibilidade | sim |
| `@demeter` | Banco de dados e migrações | sim |
| `@themis` | Revisão, testes e segurança | não |
| `@iris` | Git, versões e notas do projeto | não |

## Quanto custa em contexto

Na 2.13, ler quatro arquivos por inteiro gasta 46% menos tokens de entrada que na 2.12: de 127.915 para 68.655. Medido no OpenCode 2.6.7 com um modelo simulado, que mostra o que é enviado e não a qualidade das respostas. O teste e os números por agente estão em [Desempenho](docs/reference/performance.md).

## Para saber mais

| Você quer | Leia |
|---|---|
| Instalar, atualizar ou remover | [Instalação](docs/pt-BR/INSTALLATION.md) |
| Conduzir um trabalho em fases | [Deepwork](docs/pt-BR/guides/deepwork.md) |
| Conhecer telas, comandos e teclas | [Telas e ajustes](docs/pt-BR/SETTINGS.md) |
| Copiar pedidos prontos | [Receitas](docs/pt-BR/guides/cookbook.md) |
| Contribuir | [CONTRIBUTING](CONTRIBUTING.md) |

Para citar o projeto, use o DOI [10.5281/zenodo.22650136](https://doi.org/10.5281/zenodo.22650136).
