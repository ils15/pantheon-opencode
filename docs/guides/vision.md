# Pantheon Vision: Visual Inspection and Multimodal Debugging

> 🇧🇷 **Versão em Português disponível:** [Leia em Português](../pt-BR/guides/vision.md)

**Pantheon Vision** connects multimodal vision models to OpenCode, allowing you to paste screenshots, mockups, and UI layouts directly into chat for effortless implementation, debugging, and inspection.

---

## 1. Everyday Workflow

To inspect or refine an interface:
1. Capture a screenshot of the target screen, component, or visual bug.
2. In OpenCode (TUI or Desktop), **paste the image from clipboard (`Ctrl+V` / `Cmd+V`)**.
3. Type your instructions naturally:
   ```text
   Adjust this layout: build a responsive sidebar navigation matching these metrics
   ```

---

## 2. Zero Prompt Clutter (Clean Architecture)

In legacy versions, pasting an image injected raw comment blocks and temporary file paths directly into your message text:

```text
<!-- pantheon-visual-context -->
[Visual] "clipboard" at "/tmp/pantheon-vision/6ef92982...png" · Q: '...' · relay session_id=...
```

In modern Pantheon:
* **Your message remains clean:** The chat only shows the text you typed.
* **Silent Context Injection:** Image references and metadata are injected directly through the `session.context` (`system`) hook. The agent receives full visual context behind the scenes without polluting chat history.

```mermaid
flowchart TD
    User(["👤 Developer"]) -->|"Pastes Screenshot (Ctrl+V)"| OpenCode["🖥️ OpenCode Interface"]
    OpenCode -->|"Plugin session.context hook"| VisionHook["👁️ Pantheon Vision Subsystem"]

    VisionHook --> ModelCheck{"Active Model supports Vision?"}
    ModelCheck -->|Yes| NativePass["Pass image directly to model via multimodal API"]
    ModelCheck -->|Text-only| FallbackServer["Ask a vision model (vision_describe)"]

    FallbackServer --> StructuralDesc["Extract Layout, Text, Colors, and WCAG Metrics"]
    StructuralDesc --> SystemContext["Inject Structural Description into System Context"]
    NativePass --> SystemContext

    SystemContext --> Agent["🎨 @aphrodite (Frontend) / ⚡ @zeus"]
    Agent --> Implementation["Implement clean, accessible code with Zero Chat Pollution"]
```

---

## 3. Automatic Fallback for Text-Only Models

If your active chat model does not natively support multimodal vision:
* Pantheon **does not fail** or throw an unsupported model error.
* Pantheon automatically sends the image to a model that can see (`vision_describe`), extracting layout structure, visible text, buttons, numbers, and color palettes.
* The text model receives this high-fidelity description and implements the requested change seamlessly.

---

## 4. Configuring Your Vision Model

You can configure which model handles visual inspection:

### Option A — `/pantheon-vision` (interactive)

Run `/pantheon-vision` inside OpenCode. It reports the credential state and the
effective mode, shows the resolved target and its origin, and then presents a
picker of vision-capable models with each row's access (free/paid) and whether a
credential exists for that provider. Choose by number or type a `provider/model`.

### Option B — Via environment variable or config file

Pin the model without the picker:

```bash
# Highest precedence: applies to the current shell/process
export PANTHEON_VISION_MODEL="opencode-go/gemini-2.5-flash"
```

Or set `visionModel` in the config file. `/pantheon-vision` writes
`.opencode/opencode-vision.json` in the project, or
`~/.config/opencode/opencode-vision.json` with `--global`:

```json
{
  "mode": "auto",
  "visionModel": "opencode-go/gemini-2.5-flash"
}
```

Resolution order is env `PANTHEON_VISION_MODEL` → config `visionModel` (project,
then user) → active preset `vision.model` → automatic discovery in the host
catalog → built-in default. `PANTHEON_VISION_MODE` overrides the config `mode`.
A pinned model that cannot read images is dropped, and
the automatic choice takes over.

For the credential, Pantheon uses `PANTHEON_OPENCODE_API_KEY`, then
`OPENCODE_API_KEY`, then the login you already made in OpenCode for that model's
provider. With no usable model or credential, `vision_describe` says so in its answer;
it never invents a description.

---

## 5. Host Media Generation, Video, and Transcription (v2.6+, Feature-Detect)

Newer OpenCode hosts can expose media tools alongside vision. Pantheon uses them
only when the current session exposes them — never as a hard dependency. Older
hosts keep the existing `vision_describe` flow.

- **`generate_image`** — mockups, illustrations, and visual assets. Pass up to
  **16 reference images** together with `aspect` and `resolution` (`1K`, `2K`,
  `4K`). **Keep every returned image** (variants are deliverables, not throwaway
  drafts) and review the kept images with the usual one-pass-per-image policy.
- **`generate_video`** — video generation runs as a **long-running background
  job** backed by provider video models. Set the model through the host setting
  `experimental.video_generate.model` when the provider default is not enough;
  start the job and continue other work instead of blocking the session.
- **`experimental.generate.transcription`** — **speech-to-text** for voice/audio
  input. Transcribe the recording, then work from the transcript (or ask for a
  written summary if transcription is unavailable).

**Feature-detect and fall back:** check the session's exposed tools before
referencing a media API; if a tool is absent, use the current `vision_describe` /
MCP / skill-driven flow and state what was skipped. Do not import host APIs in
plugin or tool code. The host's human approval prompts for image, video, and
transcription actions still apply, and an approval only covers that action — it
never authorizes unrelated edits or reverts.
