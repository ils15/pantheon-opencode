# Compatibilidade

| Programa | Funciona com | Observação |
|---|---|---|
| OpenCode | 2.x | Testado até a 2.6.7. **A 2.0.22 não funciona.** |
| OpenCode 1.x | Só o Pantheon 1.7 | Versões mais novas se recusam a carregar. |
| OpenCode Desktop | 2.6 ou mais novo | Testado em um simulador. |
| Node.js | 26.3 ou mais novo | |
| Git | qualquer recente | 2.38 ou mais novo para ensaiar uma junção. |
| Python | 3.11 ou mais novo | Opcional: `/pantheon-audit` e os servidores MCP antigos. |
| `gh` | qualquer recente | Opcional: pull requests. |

"Testado" quer dizer que há registro de uma execução de verdade. As outras versões 2.x seguem as mesmas regras e devem funcionar, mas não medimos uma por uma.

## O que depende da versão do seu OpenCode

O Pantheon olha o que o seu OpenCode oferece e usa só isso. Em uma 2.x mais antiga, isto pode faltar, e o resto funciona:

- agendamentos, que precisam das automações do OpenCode;
- gerar imagens e vídeo;
- a janela do Desktop.

## Modelos

Qualquer modelo que o OpenCode use. Para trabalhar com ferramentas, o modelo precisa ter suporte a elas. Um modelo que não enxerga ainda [trabalha com imagens](../guides/images.md).

## Sistemas

Linux, macOS e Windows. No Windows com WSL, instale em cada lado em que usa o OpenCode.

A política completa, com o registro de cada teste, está em [COMPATIBILITY.md](../COMPATIBILITY.md).
