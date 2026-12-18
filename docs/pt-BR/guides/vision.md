# Pantheon Vision: Análise Visual e Inspeção de Telas

> 🇺🇸 **English version available:** [Read in English](../../guides/vision.md)

O **Pantheon Vision** conecta modelos multimodais de visão computacional ao OpenCode, permitindo que você compartilhe capturas de tela, designs e layouts para implementação, depuração e inspeção sem atrito.

---

## 1. Como Usar no Dia a Dia

Para inspecionar ou ajustar uma interface:
1. Tire uma captura de tela da tela ou do componente com erro/design desejado.
2. No OpenCode (TUI ou Desktop), **cole a imagem da área de transferência (`Ctrl+V` / `Cmd+V`)**.
3. Digite sua instrução:
   ```text
   ajustar isso daqui, criar um menu lateral responsivo e atualizar as métricas
   ```

---

## 2. Zero Artefatos no Chat (Arquitetura Limpa)

Nas versões legadas, colar uma imagem costumava injetar blocos confusos de texto e comentários HTML no meio da sua mensagem:

```text
<!-- pantheon-v2-visual-context -->
[Visual] "clipboard" at "/tmp/pantheon-vision/6ef92982...png" · Q: '...' · relay session_id=...
```

Na versão moderna do Pantheon:
* **Sua mensagem permanece 100% limpa:** A interface exibe apenas o texto que você digitou.
* **Injeção Silenciosa em Contexto de Sistema:** As referências da imagem e os metadados de inspeção são injetados diretamente no hook `session.context` (`system`). O modelo de IA recebe todas as instruções nos bastidores, sem poluir visualmente a conversa.

```mermaid
flowchart TD
    User(["👤 Desenvolvedor"]) -->|"Cola Screenshot (Ctrl+V)"| OpenCode["🖥️ Interface do OpenCode"]
    OpenCode -->|"Hook de plugin session.context"| VisionHook["👁️ Subsistema Pantheon Vision"]

    VisionHook --> ModelCheck{"Modelo ativo suporta Visão?"}
    ModelCheck -->|Sim| NativePass["Envia imagem diretamente pela API multimodal"]
    ModelCheck -->|Puramente Textual| FallbackServer["Aciona MCP pantheon_vision (describeImagesNative)"]

    FallbackServer --> StructuralDesc["Extrai Estrutura, Textos, Cores e Métricas WCAG"]
    StructuralDesc --> SystemContext["Injeta Descrição Estruturada no Contexto de Sistema"]
    NativePass --> SystemContext

    SystemContext --> Agent["🎨 @aphrodite (Frontend) / ⚡ @zeus"]
    Agent --> Implementation["Implementa o código acessível com Zero Poluição no Chat"]
```

---

## 3. Fallback Automático para Modelos Textuais

Se você estiver utilizando um modelo principal que é puramente textual (ou cujo gateway não aceita imagens diretamente):
* O Pantheon **não falha** e não responde que é incapaz de ler a imagem.
* O Pantheon invoca automaticamente o servidor multimodal configurado (`describeImagesNative` / Zen Go), extrai a descrição estruturada da interface (layout, textos visíveis, botões, métricas numéricas e cores) e entrega ao modelo textual.
* O modelo textual passa a "enxergar" a tela por meio da descrição de alta fidelidade e prossegue com a implementação normalmente.

---

## 4. Configurando seu Modelo de Visão Preferido

Você pode escolher qual modelo realiza a inspeção de imagens:

### Opção A — `/pantheon-vision` (interativo)

Rode `/pantheon-vision` dentro do OpenCode. Ele informa o estado da credencial e o
modo efetivo, mostra o alvo resolvido e sua origem, e então apresenta um seletor de
modelos com capacidade de visão, com acesso (grátis/pago) e se existe credencial
para cada provedor. Escolha por número ou digite `provider/model`.

### Opção B — Via Arquivo de Configuração
Crie ou edite `.opencode/opencode-vision.json` no seu projeto (ou
`~/.config/opencode/opencode-vision.json` com `--global`):

```json
{
  "visionModel": "opencode-go/mimo-v2.6-flash"
}
```

### Opção C — Via Variável de Ambiente
```bash
export PANTHEON_VISION_MODEL="opencode-go/mimo-v2.6-flash"
```

A ordem de resolução é env `PANTHEON_VISION_MODEL` → config `visionModel` (projeto,
depois usuário) → preset ativo `vision.model` → descoberta automática no catálogo do
host → padrão embutido. `PANTHEON_VISION_MODE` sobrepõe o `mode` da config. A
precedência completa, as regras de credencial e a cadeia de degradação estão em
[MCP](../MCP.md#5-pantheon-vision).

---

## 5. Geração de Mídia, Vídeo e Transcrição no Host (v2.6+, Feature-Detect)

Hosts mais recentes do OpenCode podem expor ferramentas de mídia além da visão.
O Pantheon usa essas ferramentas apenas quando a sessão atual as expõe — nunca
como dependência obrigatória. Hosts antigos continuam com o fluxo existente de
`vision_describe` e MCP.

- **`generate_image`** — mockups, ilustrações e ativos visuais. Envie até **16
  imagens de referência** junto com `aspect` e `resolution` (`1K`, `2K`, `4K`).
  **Mantenha todas as imagens retornadas** (variantes são entregas, não rascunhos
  descartáveis) e revise as imagens mantidas com a política de uma passada por imagem.
- **`generate_video`** — a geração de vídeos roda como **job em segundo plano de
  longa duração**, usando modelos de vídeo do provedor. Defina o modelo pela
  configuração do host `experimental.video_generate.model` quando o padrão do
  provedor não bastar; inicie o job e siga com outras tarefas em vez de bloquear
  a sessão.
- **`experimental.generate.transcription`** — **conversão de fala para texto** para
  entradas de voz/áudio. Transcreva a gravação e trabalhe a partir do texto (ou
  peça um resumo por escrito se a transcrição não estiver disponível).

**Feature-detect e fallback:** confira as ferramentas expostas pela sessão antes de
referenciar uma API de mídia; se a ferramenta não existir, use o fluxo atual de
`vision_describe` / MCP / skill e informe o que foi ignorado. Não importe APIs do
host em código de plugin ou ferramenta. Os prompts de aprovação humana do host para
ações de imagem, vídeo e transcrição continuam valendo, e a aprovação cobre apenas
aquela ação — nunca autoriza edições ou reversões não relacionadas.

---

## 6. Boas Práticas ao Trabalhar com a @aphrodite (Frontend)

Ao enviar imagens para alterações visuais:
* **Uma imagem é contexto, não autorização para reverter trabalho:** A `@aphrodite` compara a imagem com a UI existente e preserva o código funcional já implementado.
* **Declare a intenção:** Indique se a imagem é um *design desejado (mockup)*, um *bug visual em produção* ou uma *referência estética de inspiração*.
* **Acessibilidade primeiro:** Ao implementar uma tela baseada em imagem, a `@aphrodite` sempre aplica conformidade com WCAG (contraste adequado, tags semânticas e acessibilidade de teclado).
