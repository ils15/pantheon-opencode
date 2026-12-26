# Memória

O Pantheon lembra de decisões e fatos do projeto entre uma conversa e outra. Tudo fica em arquivos na pasta `.pantheon/`, no seu computador.

## O que ele guarda

| Tipo | Exemplo | Quanto dura |
|---|---|---|
| Fatos do projeto | "Usamos UTC em todas as datas." | Até você apagar, ou o prazo que pedir. |
| Pontos de retomada | Onde um trabalho longo parou. | 4 horas, se nada for dito. |
| Decisões (ADR) | Por que trocamos de banco. | Para sempre, em `docs/adr/`. |

Só `@zeus` e `@iris` gravam. Os outros agentes consultam.

## Como pedir

```text
@iris Guarde: as datas da API são sempre em UTC, porque o app roda em três fusos.
```

```text
@zeus O que já decidimos sobre datas?
```

Na memória fica assim, e o segundo pedido acha:

```json
{
  "namespace": "project",
  "key": "datas-utc",
  "value": "As datas da API são sempre em UTC, porque o app roda em três fusos."
}
```

Escreva o motivo junto. "UTC" sozinho não diz a ninguém se pode mudar.

## Como a busca funciona

A busca compara palavras. "fuso horário" não acha uma memória que só fala em "UTC". Há uma busca por significado, desligada de fábrica, que manda o texto das memórias para um provedor. Ela precisa de duas variáveis, para ninguém ligar sem querer:

```bash
export PANTHEON_MEMORY_EMBEDDINGS=1
export PANTHEON_MEMORY_EMBEDDINGS_CONSENT=1
```

O ganho dela ainda não foi medido.

## Ver e limpar

- `/pantheon-artifacts` mostra as memórias, só para leitura.
- `/pantheon-optimize --consolidate` junta as repetidas, com `@iris`.
- Para esquecer uma, peça: `@iris Esqueça o que guardamos sobre datas.`

> [!WARNING]
> Não guarde senhas nem chaves. A memória é um banco de dados comum, sem criptografia, em `.pantheon/memory/memory.db`.
