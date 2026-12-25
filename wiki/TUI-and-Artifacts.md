# 🖥️ Tour Visual: TUI, Configurações & Artefatos

> Guia visual completo das interfaces nativas do Pantheon no OpenCode 2.x.
> Documentação de referência: [Configurações & TUI](../docs/pt-BR/SETTINGS.md) · [Artefatos](../docs/pt-BR/ARTIFACTS.md).

---

## 1. Painel de Configurações (`/pantheon-settings`)

Abre via `/pantheon-settings` (também funciona direto na tela inicial, pela paleta `Ctrl+P`, ou clicando no selo `↑ vX.Y.Z` na Home/Sidebar). Navegação completa por teclado (`Tab`, setas, `Enter`, `Ctrl+S`) ou mouse.

### `Gates` — Regras & Portões em Tempo Real
Ative/desative skills (`Auto-continue`, `TDD with agents`, `Code review checklist`, `Prompt refinery`) e portões de execução (`Context pruner`, `J1 risk gate`) no escopo **global** ou do **projeto**:

![Aba Gates no Pantheon Settings](../docs/assets/tui/settings-gates.png)

### `Decisão`, `Preset`, `TUI` & `Autonomia`
Configure arbitragem Jev, tier global de modelos + modelo de visão, idioma (`pt-BR`/`en`/`auto`), barras da sidebar e tetos de autonomia/orçamento:

![Aba Decisão no Pantheon Settings](../docs/assets/tui/settings-decision.png)

![Aba TUI no Pantheon Settings](../docs/assets/tui/settings-tui.png)

![Aba Autonomia no Pantheon Settings](../docs/assets/tui/settings-autonomy.png)

### `Atualizações`, `Doctor` & `Sobre`
Verifique canal npm (`latest`/`beta`), execute limpeza segura de caches antigos e legado V1 (`~/.cache/opencode/npm/pantheon-opencode*`), cheque saúde do ambiente e consulte o **toolset nativo** no inventário ao vivo:

![Atualizações e Limpeza de Legado](../docs/assets/tui/settings-updates.png)

![Doctor no Pantheon Settings](../docs/assets/tui/settings-doctor.png)

![Aba Sobre listando o toolset nativo](../docs/assets/tui/settings-about.png)

---

## 2. Painel (`/pantheon-cockpit`)

Três páginas ao vivo (`1`–`3` ou `Tab`): **Visão geral** (o que precisa de você, quem trabalha agora, progresso e custo), **Equipe** (cada subagente com tarefa, tempo e custo) e **Etapas** (o que está pronto, em andamento ou bloqueado). `v` abre o diagnóstico.

![Página Visão geral](../docs/assets/screens/terminal-overview.pt-BR.png)

![Página Equipe](../docs/assets/screens/terminal-team.pt-BR.png)

![Página Etapas](../docs/assets/screens/terminal-steps.pt-BR.png)

No OpenCode Desktop, o botão **Pantheon** abre as mesmas informações em seis abas:

![Janela do Desktop, aba Visão geral](../docs/assets/screens/desktop-overview.pt-BR.png)

---

## 3. Visualizador de Artefatos (`/pantheon-artifacts`)

Liste e leia planos Deepwork (`.pantheon/deepwork/*/PLAN.md`), relatórios (`.pantheon/reports/*.md`) e ADRs (`docs/adr/*.md`) com paginação no terminal — inclusive a partir de git worktrees ligadas ao repositório principal:

![Lista de artefatos no /pantheon-artifacts](../docs/assets/tui/artifacts-list.png)

![Leitor paginado no /pantheon-artifacts](../docs/assets/tui/artifacts-reader.png)

---

## 4. Equipe na barra lateral & `What's New`

Acompanhe cada subagente filho com tempo e custo no bloco **Equipe** da barra lateral ou na página **Equipe** do `/pantheon-cockpit`. Atualizações e destaques da versão ficam no `/pantheon-settings` (aba **Atualizações**; o card **What's New** aparece automaticamente após atualizar):

![Barra lateral](../docs/assets/screens/terminal-sidebar.pt-BR.png)

![Janela What's New no OpenCode](../docs/assets/tui/whats-new.png)
