# Trabalho em paralelo

Até quatro agentes trabalham ao mesmo tempo, cada um na sua cópia do projeto. As cópias só se juntam depois de uma revisão.

![Zeus divide o trabalho em cópias separadas. Cada uma é revisada, juntada uma por vez, e os testes rodam de novo depois da junção.](../../assets/diagrams/parallel.pt-BR.svg)

## Por que cópias separadas

Dois agentes na mesma pasta se atrapalham: um salva por cima do outro, e o teste de um falha por causa da mudança do outro. O Git resolve isso com *worktrees*, pastas extras ligadas ao mesmo repositório. O Pantheon as cria ao lado do projeto e apaga depois:

```text
projetos/
├── minha-loja/  seu projeto, intocado
└── .pantheon-worktrees/
    └── minha-loja/
        ├── api-de-pedidos/  @brontes trabalha aqui
        └── tela-de-pedidos/  @aphrodite trabalha aqui
```

Cada cópia parte do seu último commit. Se você tem mudanças sem commit, o agente não as vê; o Pantheon avisa a ele e ao `@zeus` quais são esses arquivos. Para um trabalho que depende delas, faça o commit antes. O projeto precisa de pelo menos um commit para usar cópias.

## Um dono por arquivo

Cada trabalhador recebe a lista de arquivos que pode mudar. Se tentar outro, a edição é recusada. Se dois precisam do mesmo arquivo, um espera o outro.

## Como o trabalho volta

1. O trabalhador termina e deixa um *branch* chamado `pantheon/eph/<etapa>`.
2. `@themis` revisa esse *branch*.
3. O Pantheon ensaia a junção sem tocar nos seus arquivos e mostra se há conflito.
4. A junção acontece, e as verificações rodam de novo no resultado.
5. Se algo falha, a junção é desfeita e o *branch* continua lá.

Um *branch* sem revisão aprovada não entra, a menos que você peça.

## Quando não dividir

Dividir custa: cada agente começa do zero e lê parte do projeto de novo. `@zeus` faz sozinho quando:

- as partes mexem nos mesmos arquivos;
- uma parte depende do que a outra decidir;
- são menos de três partes, ou elas são pequenas.

Para mandar um objetivo inteiro para uma equipe, use [`/pantheon-teamwork`](../guides/teamwork.md).
