# Instalar

Um comando instala o Pantheon para todos os seus projetos. Nada é copiado para dentro deles.

## O que você precisa

| Programa | Versão | Observação |
|---|---|---|
| OpenCode | 2.x | Menos a 2.0.22, que não funciona com o Pantheon. |
| Node.js | 26.3 ou mais novo | Se for mais antigo, o npm avisa `EBADENGINE`. |
| Git | qualquer recente | 2.38 ou mais novo para ver uma prévia de junção sem tocar nos seus arquivos. |

## Instale

```bash
opencode plugin add pantheon-opencode
```

Feche e abra o OpenCode. Os plugins só são carregados no início.

## Confira

1. A barra lateral mostra **Pantheon** e a versão.
2. Ao digitar `@`, os oito agentes aparecem na lista.
3. `/pantheon-settings` → **Diagnóstico** não mostra avisos.

![Tela inicial do OpenCode com o Pantheon ativo](../../assets/live/home.pt-BR.svg)

*Capturada do OpenCode 2.6.7.*

## As notas ficam fora do Git

O Pantheon guarda planos, memória e registros na pasta `.pantheon/` do projeto e põe essa pasta em `.git/info/exclude`, para ela nunca entrar em um commit por acidente. O seu `.gitignore` não muda. [Como versionar uma parte dela](../reference/files.md).

## Deixar `@zeus` como padrão

O OpenCode abre com o agente dele. Para suas mensagens irem para `@zeus` sem escrever o nome, acrescente esta linha ao `opencode.jsonc`:

```json
{ "default_agent": "zeus" }
```

## Em um projeto só

O comando acima vale para tudo. Para usar o Pantheon em um projeto só, pule o comando e escreva isto no `opencode.jsonc` da pasta dele:

```json
{ "plugins": [{ "package": "pantheon-opencode", "options": {} }] }
```

## Escolha como ele se atualiza

| O que você instala | O que acontece depois |
|---|---|
| `pantheon-opencode` | Fica na versão instalada até você rodar `opencode plugin update pantheon-opencode`. |
| `pantheon-opencode@2.12.0` | Fica presa nessa versão. |
| `pantheon-opencode@latest` | O OpenCode atualiza ao abrir e a cada 24 horas. |

## Windows e WSL

O Windows e o Linux do WSL têm cada um o seu OpenCode, o seu Node e as suas configurações. Instale o Pantheon em cada um, e não compartilhe a pasta de configuração entre os dois.

## Remover

```bash
opencode plugin remove pantheon-opencode
```

Isso tira o plugin e deixa seus dados. Para apagar também planos, memória e registros, use antes `/pantheon-settings` → **Atualizações** → **Apagar dados (.pantheon)**.
