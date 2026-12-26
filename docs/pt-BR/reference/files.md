# Arquivos que ele grava

Tudo sobre um projeto fica na pasta `.pantheon/` dele, menos as decisões, que vão para `docs/adr/`.

O Pantheon põe a pasta em `.git/info/exclude`, a lista particular do git, para notas e registros não irem parar em um commit. O seu `.gitignore` não muda, e um projeto que já versiona parte da pasta fica como está. Para dividir um arquivo com a equipe, como as configurações:

```bash
git add -f .pantheon/overrides.json
```

## No projeto

| Caminho | O que guarda | Posso apagar? |
|---|---|---|
| `.pantheon/deepwork/<nome>/` | Planos: `plan.json`, `PLAN.md` e o histórico | Sim, depois do trabalho pronto |
| `.pantheon/reports/` | Relatórios | Sim |
| `.pantheon/ledger/` | Etapas, provas, aprovações e pausas | Sim, sem trabalho em andamento |
| `.pantheon/board/messages.ndjson` | Mensagens entre agentes | Sim |
| `.pantheon/memory/memory.db` | A [memória](../concepts/memory.md) | Só se quiser que ele esqueça |
| `.pantheon/cache/code-map.db` | O mapa de funções, tipos e importações | Sim, ele é refeito |
| `.pantheon/playbooks/` | Jeitos de trabalhar que deram certo | Sim |
| `.pantheon/telemetry/`, `.pantheon/logs/` | Eventos e registros, só no seu computador | Sim |
| `.pantheon/active-preset.json` | Os modelos que você escolheu | Volta ao padrão |
| `.pantheon/overrides.json` | Conferências ligadas ou desligadas neste projeto | Volta ao padrão |
| `docs/adr/` | Decisões. **Entram no Git.** | É parte do seu projeto |
| `../.pantheon-worktrees/<projeto>/` | Cópias temporárias do trabalho em paralelo | Sim, sem ninguém trabalhando |

## Fora do projeto

| Caminho | O que guarda |
|---|---|
| `~/.config/opencode/pantheon-overrides.json` | Conferências ligadas ou desligadas em todos os projetos |
| `~/.config/opencode/opencode-vision.json` | O modelo para imagens, em todos os projetos |
| `~/.config/opencode/.pantheon/whats-new.json` | A última versão cujas novidades você fechou. Apague para vê-las de novo |

## Levar para outro computador?

`docs/adr/`, `.opencode/agents/` e `.opencode/skills/` vão junto com o repositório. O resto fica. Se quiser levar um plano, copie a pasta dele.

## Limpar

`/pantheon-optimize` mostra o que está velho. Com `--archive` ele guarda uma cópia, com `--clean` ele apaga.
