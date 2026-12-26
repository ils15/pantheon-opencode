# Work from images

Paste a picture in the chat and say what you want. It works even if the agent's model does not see images.

1. Take a screenshot of the screen, the drawing or the error.
2. In OpenCode, paste it with `Ctrl+V` (`Cmd+V` on a Mac).
3. Write the request:

```text
@aphrodite The menu covers the title on small screens, as in this picture. Fix it for widths under 400 pixels.
```

## If the model sees images

It looks at the picture itself, and also at the screenshots it takes while it works. Nothing to set up.

## If the model does not see images

Pantheon asks another model, one that does, to describe the picture: layout, texts, colors. The agent works from that description. It is good for texts and structure, and weak for fine details such as spacing.

## Choose the model that looks

```text
/pantheon-vision
```

It lists the models that can see, says which ones you have access to and saves your choice for the project. Add `--global` to save it for all projects.

You can also write the file `.opencode/opencode-vision.json`:

```json
{
  "mode": "auto",
  "visionModel": "opencode-go/mimo-v2.5"
}
```

| `mode` | What it does |
|---|---|
| `auto` | Uses the model that sees. If it fails, uses the image tool. |
| `native` | Only the model that sees. |
| `tool` | Always the image tool. |

Close and open OpenCode after changing it.

## Check the result with a picture too

`@aphrodite` can take screenshots of the page and compare, if the project has Playwright:

```text
@aphrodite Take a screenshot of /checkout at 375 and at 1440 pixels and fix what is out of place.
```

> [!WARNING]
> The picture goes to the model's provider. Cover passwords and customers' data first.
