# Models per agent

OpenCode owns the model inventory. Pantheon accepts any well-formed model ID, so a new or self-hosted model works without a Pantheon release. Being listed says nothing about price, access, privacy, tools or image support: check those with the provider.

## 1. See which models exist

Use [OpenCode providers](https://opencode.ai/docs/providers/) to configure local runtimes and custom gateways. Then call `pantheon_model` with `action: "catalog"` or inspect `ctx.model.list()` inside a host integration. The Settings cycle remains a shortlist.

The adapter accepts V2 variant objects such as `[{ "id": "customFast" }]`, string arrays and keyed maps. It discards disabled variants, headers, request bodies and settings. An empty list confirms no enabled variants. Omitting the field leaves support unreported.

## 2. Choose a model per agent

1. **OpenCode native config:** [agents](https://opencode.ai/docs/agents/) accept [model selectors](https://opencode.ai/docs/models/) such as `provider/org/model#variant`. The first slash separates the provider. A subagent without an explicit selection can inherit its parent's model. In Pantheon, pass the variant separately as `effort` to the tool or `variant` in the file. Preserve case.
2. **Pantheon project overrides (`.pantheon/active-preset.json`):** declare project-scoped overrides under `overrides.agents`:

```json
{
  "version": 1,
  "overrides": {
    "agents": {
      "zeus": { "model": "openai/gpt-6.2-sol", "variant": "medium" },
      "brontes": { "model": "opencode-go/deepseek-v4.1-flash", "variant": "high" },
      "aphrodite": { "model": "lab/team/community-v1:Q4_K_M", "variant": "customFast" },
      "iris": { "model": "private/text-only" }
    }
  }
}
```

- Example IDs are illustrative. Substitute the exact IDs returned by your host. The standard levels are `low`, `medium`, `high` and `max`. Custom IDs are case-sensitive. Omit the field for a model without variants.
- If the file has the wrong shape (for example `"agents": []`), Pantheon reports a read failure and keeps the preset.

## What Pantheon does not check

Pantheon applies these settings once, when the plugin loads. OpenCode has no hook that lets a plugin confirm or replace a subagent's model right before it starts, so Pantheon cannot guarantee which model answered. A session you restore keeps the model it was saved with. Look at the subagent in OpenCode to see the model in use.

Versions before 2.10 described mandatory route guarantees here. The code behind them was never called, and it was removed.
