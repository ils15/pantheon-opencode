<!-- synced-from: docs/UPGRADING.md -->
# Atualização do Pantheon

[English](UPGRADING.md)

O Pantheon é um único pacote npm carregado como plugin do OpenCode, então
atualizar é um comando do host — não há instalador para rodar de novo, arquivos
para copiar nem seletor de geração. As versões de host suportadas e a evidência
estão em [Compatibilidade](COMPATIBILITY.md); esta página descreve as ações.

## Atualizar

```bash
opencode plugin update pantheon-opencode
```

A mesma ação está disponível de forma interativa em `/pantheon-settings` →
**Atualizações**.

- `opencode plugin check` é uma consulta de atualização: informa se existe versão mais nova para os alvos de
  pacote configurados (não valida carregamento de plugin); `opencode plugin list` mostra os plugins de pacote
  registrados — uma entrada path-plugin pode não aparecer ali.
- `opencode plugin update` sem alvo atualiza todos os plugins de pacote
  desatualizados.
- A versão nova é carregada no próximo início do OpenCode. Reinicie se o processo
  atual ainda mostrar a versão antiga em `/pantheon-settings` → **Sobre**.

O comportamento de atualização depende de como o alvo foi adicionado:

| Registrado como | Comportamento de atualização |
|---|---|
| Nome puro (`pantheon-opencode`) | Fica na versão instalada até você rodar `opencode plugin update`. |
| Versão exata (`pantheon-opencode@2.5.2`) | Fixada; nunca se move sozinha. |
| `@latest`, uma faixa ou um branch Git | Atualiza no início e a cada 24 horas. |

## O que roda automaticamente

Dois pontos de entrada fazem o mesmo trabalho único — o `postinstall` do pacote e
o `setup()` do plugin — via
`ensureLegacyStoresMigratedOnce(..., { cleanCopiedInstallArtifacts: true })`:

- **Stores legados são migrados uma vez.** Um store `.pantheon/` existente de uma
  linha anterior é adotado no lugar; a migração é marcada para que um início
  posterior não a repita.
- **Sobras da era do CLI são removidas** do diretório de configuração do OpenCode:
  pastas copiadas da TUI, arquivos copiados de agentes/comandos/skills e artefatos
  Python `.venv`/`.py` da instalação por cópia aposentada. Nada é copiado no lugar
  deles — o plugin serve essas superfícies em processo.
- **Falhas nunca quebram a instalação.** A limpeza é best-effort e idempotente; um
  erro de limpeza é engolido para que o pacote termine de instalar.

Uma atualização de versão também abre o diálogo **What's New** da TUI uma vez, e
`/pantheon-settings` → **Changelog** mantém os destaques de release.

## O piso 2.3.0

`src/pantheon/install-guard.mjs` declara dois pisos:

| Constante | Valor | Significado |
|---|---|---|
| `MIN_SUPPORTED_PANTHEON_VERSION` | `2.3.0` | Primeira versão do pacote com a forma exclusiva da V2: o export `./tui` (a TUI passou a viver dentro do pacote na 2.3.0), o roster de agentes V2 e a entrada `src/plugin` que o loader do OpenCode 2.x registra. |
| `MIN_SUPPORTED_HOST_VERSION` | `2.0.0` | Primeiro host OpenCode suportado. |

O guard inspeciona o pacote que está **executando agora**, uma vez por `setup()`,
e é silencioso no caminho feliz. Quando falha, o `setup()` lança uma mensagem que
nomeia a versão carregada, o que está faltando (export `./tui`, roster de agentes
V2), a versão do host e a correção:

```text
Pantheon 2.3.x required but pantheon-opencode@<old> is loaded.
Fix: pin "pantheon-opencode@2.3.0" (explicit version, not @latest) in
~/.config/opencode/opencode.json, remove ~/.cache/opencode/npm/pantheon-opencode@*
and restart OpenCode.
```

**Vindo de um pacote anterior à 2.3.0:** o código do pacote antigo é que roda, então
este guard não dispara retroativamente. A recuperação é a correção acima —
registre uma versão exata igual ou superior a `2.3.0`, limpe a cópia antiga de cache
e reinicie. Não mantenha um alvo `@latest` puro enquanto diagnostica; fixar a
versão torna a versão carregada inequívoca.

## Rollback fixando versão

Não existe **comando de downgrade nem comando de restore.** O único caminho de
rollback é registrar uma versão exata:

```bash
opencode plugin add pantheon-opencode@<versão-anterior>
```

Isso substitui o alvo configurado pela versão fixada. O caminho inverso é o mesmo
comando com a versão mais nova, ou um nome puro mais `opencode plugin update`. Um
rollback muda **apenas a versão do plugin** — não é rollback de dados: os stores
`.pantheon/` ficam onde estão, e a migração única é marcada para não rodar de novo
no mesmo workspace. Copie `.pantheon/` você mesmo antes de atualizar se precisar
dos dados anteriores à atualização.

## Verificar depois de atualizar

1. `opencode plugin list` mostra `pantheon-opencode` na versão esperada.
2. `/pantheon-settings` → **Sobre** informa a versão em execução e as superfícies
   que o plugin registrou; → **Diagnóstico** informa drift e artefatos legados.
3. Em um checkout do repositório, `npm run doctor` (ou `node scripts/doctor.mjs`)
   valida a árvore para a qual ele aponta.
4. `/pantheon-audit` confirma que a superfície de ferramentas funciona de ponta a
   ponta.

## Onde ler o que mudou

- **[Changelog](https://github.com/ils15/pantheon-opencode/blob/main/CHANGELOG.md)**
  — detalhe versão a versão.
- `/pantheon-settings` → **Changelog** e **Atualizações** — as visões no app da
  mesma informação, mais o estado atual da atualização.
- [Instalação](INSTALLATION.md) — instalar, configurar, verificar e remover.
- [Compatibilidade](COMPATIBILITY.md) — a família de host suportada, a exceção
  conhecida como quebrada e o gate de host.
