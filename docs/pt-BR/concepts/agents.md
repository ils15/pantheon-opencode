# Os oito agentes

Cada agente tem um papel e um limite. O limite é uma regra no OpenCode: ele recusa a ação e nem mostra a ferramenta ao agente.

## Quem recebe seu pedido

**`@zeus`** recebe seus pedidos e faz o trabalho: lê o código, muda, roda os testes e mostra o resultado. Ele chama outro agente só pelo que esse agente acrescenta: partes independentes feitas ao mesmo tempo, um plano para algo grande, ou a revisão de uma mudança de risco.

Você também pode ficar no `build`, o agente com que o OpenCode abre. Ele chama os mesmos especialistas e os mesmos trabalhadores. O que `@zeus` acrescenta é saber quando dividir o trabalho e quando pedir revisão. Para falar com ele, escolha-o na lista de agentes ou [deixe-o como padrão](../start/install.md#deixar-zeus-como-padrão).

**`@athena`** planeja. Lê o projeto e devolve etapas, riscos e como conferir cada uma. Não escreve nada.

## Quem constrói uma parte

`@zeus` chama estes três quando o trabalho tem partes independentes, ou você chama um deles direto.

**`@brontes`** cuida de servidor, APIs, scripts e infraestrutura, em TypeScript, Python, Go, Rust ou Java.

**`@aphrodite`** cuida de telas: componentes, estilo, celular e acessibilidade. Também usa imagens como referência.

**`@demeter`** cuida de dados: tabelas, migrações, consultas lentas.

## Quem confere e procura

**`@themis`** revisa. Roda testes, linters e verificações de segurança, mas não altera seus arquivos nem o histórico do Git.

**`@apollo`** procura. Lê muitos arquivos de uma vez e responde com o caminho e a linha. Não edita e não roda comandos.

## Quem registra

**`@iris`** cuida do Git e do GitHub: commits, pull requests, versões. Também guarda decisões do projeto. Roda só `git`, `gh` e comandos de leitura.

## Trabalhadores temporários

Para partes que podem andar sozinhas, `@zeus` abre trabalhadores de uma tarefa só. Cada um recebe uma cópia separada do projeto e some quando termina.

| Trabalhador | Para quê |
|---|---|
| `hotfix` | Um conserto pequeno e isolado. |
| `infra-ci` | Docker, CI e publicação. |
| `ai-pipeline` | Código que usa modelos de IA. |
| `observability` | Registros, métricas e rastros. |
| `geospatial` | Mapas e dados geográficos. |
| `memory-adr` | Procurar ou registrar uma decisão. |
| `memory-consolidate` | Juntar memórias repetidas. |
| `challenger` | Tentar provar que um plano está errado. Não muda nada. |
| `tracer` | Achar a causa de um defeito. Não muda nada. |

## Mudar um limite

Suas `permissions` no `opencode.json` valem mais que as do Pantheon. Este exemplo deixa `@iris` rodar comandos do npm:

```json
{
  "agents": {
    "iris": {
      "permissions": [{ "action": "shell", "resource": "npm *", "effect": "allow" }]
    }
  }
}
```

A tabela completa está em [Agentes e permissões](../reference/agents.md).
