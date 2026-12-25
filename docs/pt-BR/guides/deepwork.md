# Deepwork: Planejamento Rigoroso e Execução Canônica

> 🇺🇸 **English version available:** [Read in English](../../guides/deepwork.md)

O módulo **Deepwork** do Pantheon é o motor de planejamento arquitetural e execução disciplinada para o OpenCode. Ele resolve o maior problema de agentes de IA: *o plano como documento estático em Markdown que o modelo lê, esquece ou decide por conta própria que terminou sem provar nada.*

---

## 1. Princípios Não-Negociáveis

1. **JSON é a verdade, Markdown é a projeção:** O estado canônico vive em formato estruturado auditável por máquina.
2. **Zero HTML:** Nada de páginas HTML soltas ou dashboards pesados. Toda aprovação, decisão ou rejeição usa as ferramentas nativas do OpenCode (diálogos interativos no terminal e no desktop).
3. **Decisões Humanas Primeiro:** Questões em aberto e trade-offs (`decisions_needed`) são apresentados ao desenvolvedor via `question` tool antes da implementação.
4. **DAG de Dependências, Não Lista:** As tarefas são conectadas em um Grafo Acíclico Dirigido (Mermaid DAG), explicitando o que pode rodar em paralelo (`parallel_safe`) e o que está bloqueado.
5. **Critérios de Aceite Fail-First:** Toda tarefa possui critério binário com check que falha hoje (`fails_now: true`) e precisa passar ao término.

---

## 2. Estrutura Canônica no Disco

Quando uma tarefa de Deepwork é iniciada pelo comando `/pantheon-deepwork` ou pelo `@zeus`, o Pantheon cria uma pasta dedicada para o plano:

```text
.pantheon/deepwork/<slug>/
├── plan.json        # A verdade canônica do plano (JSON Schema estrito)
├── journal.ndjson   # Log de eventos append-only (auditoria de transições)
└── PLAN.md          # Projeção em Markdown legível com Mermaid e links clicáveis
```

### O `plan.json` (A Verdade Estruturada)

Uma tarefa é escrita assim:

```json
{
  "plan_id": "csv-export",
  "title": "Exportação em CSV",
  "intent": "Adicionar exportação assíncrona de relatórios para CSV no painel",
  "done_when": [
    "O teste da exportação passa",
    "O painel tem um botão de exportar"
  ],
  "tasks": [
    {
      "id": "T01",
      "title": "Rota de streaming do CSV",
      "agent": "brontes",
      "covers": ["G1"],
      "depends_on": [],
      "parallel_safe": true,
      "acceptance": [
        { "kind": "test", "check": "node --test tests/metrics-api.test.mjs", "fails_now": true }
      ]
    },
    {
      "id": "T02",
      "title": "Botão de exportar com estado de carregamento",
      "agent": "aphrodite",
      "covers": ["G2"],
      "depends_on": ["T01"],
      "acceptance": [{ "kind": "test", "check": "npm test", "fails_now": true }]
    }
  ]
}
```

### Todo objetivo precisa de uma tarefa

`covers` lista os objetivos do `done_when` que a tarefa entrega: `G1` é o
primeiro. Um objetivo que nenhuma tarefa cobre aparece no plano, e **nenhuma
tarefa começa enquanto houver objetivo sem tarefa**. Defina no `init`, ou depois
com `update_task` e `covers`, ou inclua uma tarefa com `add_tasks`. Um plano de
uma tarefa só não precisa de `covers`.

### Concluir exige prova

Uma tarefa fica concluída quando as tarefas de que ela depende estão concluídas e
cada critério de aceite tem evidência. O `verify_acceptance` registra, e o
`PLAN.md` mostra o comando, o código de saída, a hora, o agente que rodou e de
onde veio a evidência:

- **vista pelo Pantheon:** o plugin viu esse mesmo comando terminar com código 0.
- **declarada pelo agente:** o agente diz que sim, e ninguém mais viu.

Se o Pantheon viu o comando falhar, o critério não passa, diga o agente o que
disser. Uma tarefa sem critérios precisa de um `summary` do que foi entregue.
Planos de antes da 2.13 continuam abrindo, seguem sem `covers` e mostram as
tarefas concluídas sem registro como **sem evidência**.

O plano e as mensagens seguem o idioma escolhido nas configurações do Pantheon.

---

## 3. A Projeção Visual (`PLAN.md`)

O arquivo `PLAN.md` projeta os dados do `plan.json` em um formato visual de fácil leitura para o desenvolvedor no editor ou terminal:

### Exemplo de Grafo de Execução gerado:

```mermaid
graph TD
    T1["T1: Testes de Contrato (@brontes)"] --> T2["T2: Gerador de Stream (@brontes)"]
    T2 --> T3["T3: Botão na UI (@aphrodite)"]
    D1{{"Decisão D1: UTF-8 BOM"}} -.->|bloqueia| T2

    classDef done fill:#22c55e,stroke:#15803d,color:#fff;
    classDef active fill:#3b82f6,stroke:#1d4ed8,color:#fff;
    classDef pending fill:#64748b,stroke:#475569,color:#fff;
```

---

## 4. O Portão de Decisões Interativo (`question`)

Toda vez que o plano contiver itens em `decisions_needed` ou `Open Questions`:
* O Zeus e a Athena **são proibidos de prosseguir às cegas**.
* O OpenCode abre a caixa de diálogo interativa na tela (`question` tool).
* Cada decisão é respondida com 1 clique.
* O evento de resposta é registrado no `journal.ndjson` com timestamp, liberando as tarefas dependentes.

---

## 5. Como Iniciar um Plano Deepwork

No chat do OpenCode:

```text
/pantheon-deepwork Refatorar módulo de autenticação para suportar login por Passkey
```

Ou pedindo diretamente para o Zeus:

```text
@zeus elabore um plano de deepwork para a issue #304
```

O plano é sintetizado pela `@athena`, auditado pela `@themis` e apresentado a você para aprovação com links clicáveis `file://` para os arquivos gerados.

---

## 6. Lendo o Plano Direto no Terminal (`/pantheon-artifacts`)

Para navegar e ler qualquer `PLAN.md`, relatório ou ADR direto na TUI (com tela cheia via `<scrollbox>`, busca `/`, selo `[feitos/total]` e tabelas/Mermaid desenhados) ou na aba **Artefatos** do Cockpit Desktop, execute `/pantheon-artifacts` (`/artifacts`) — veja [Artefatos & `/pantheon-artifacts`](../ARTIFACTS.md):

![Leitor de artefatos no OpenCode TUI](../../assets/tui/artifacts-reader.png)
