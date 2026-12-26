# Trabalhar com imagens

Cole uma imagem na conversa e diga o que quer. Funciona até quando o modelo do agente não enxerga imagens.

1. Capture a tela, o desenho ou o erro.
2. No OpenCode, cole com `Ctrl+V` (`Cmd+V` no Mac).
3. Escreva o pedido:

```text
@aphrodite O menu cobre o título em telas pequenas, como nesta imagem. Corrija para larguras abaixo de 400 pixels.
```

## Se o modelo enxerga imagens

Ele mesmo olha a imagem, e também as capturas de tela que tira enquanto trabalha. Não há nada para configurar.

## Se o modelo não enxerga imagens

O Pantheon pede a outro modelo, que enxerga, para descrever a imagem: disposição, textos, cores. O agente trabalha com essa descrição. Ela serve bem para textos e estrutura, e mal para detalhes finos, como espaçamento.

## Escolha o modelo que olha

```text
/pantheon-vision
```

Ele lista os modelos que enxergam, diz a quais você tem acesso e guarda sua escolha para o projeto. Acrescente `--global` para guardar para todos os projetos.

Você também pode escrever o arquivo `.opencode/opencode-vision.json`:

```json
{
  "mode": "auto",
  "visionModel": "opencode-go/mimo-v2.5"
}
```

| `mode` | O que faz |
|---|---|
| `auto` | Usa o modelo que enxerga. Se falhar, usa a ferramenta de imagem. |
| `native` | Só o modelo que enxerga. |
| `tool` | Sempre a ferramenta de imagem. |

Feche e abra o OpenCode depois de mudar.

## Confira o resultado com imagem também

`@aphrodite` pode capturar a página e comparar, se o projeto tiver o Playwright:

```text
@aphrodite Capture /checkout com 375 e com 1440 pixels de largura e corrija o que estiver fora do lugar.
```

> [!WARNING]
> A imagem vai para o provedor do modelo. Cubra senhas e dados de clientes antes.
