# Models and cost

Pantheon does not sell or include models. Each agent uses the one you choose in OpenCode, and the bill comes from the provider.

## Choose a model for each agent

In `/pantheon-settings` → **Models**, each agent has a line. An empty line uses the model of the conversation.

To use a model that is not in the list, write it in `.pantheon/active-preset.json`:

```json
{
  "version": 1,
  "overrides": {
    "agents": {
      "zeus": { "model": "provider-a/large", "variant": "medium" },
      "apollo": { "model": "provider-a/small" },
      "themis": { "model": "provider-b/large" }
    }
  }
}
```

The names above are examples. `opencode models` lists the real ones.

## Require an exact route for a delegated step (in development)

For an `execute_step` or `spawn_ephemeral` call that must use a specific provider and model, pass `model` explicitly:

```json
{
  "action": "execute_step",
  "stepKey": "implement-api",
  "agent": "brontes",
  "objective": "Implement the API change",
  "model": { "providerID": "provider-a", "id": "large", "variant": "high" }
}
```

This explicit call route takes precedence over the project agent override, the selected plugin preset, and the parent or restored session route. Pantheon creates or reuses the session, then checks the model, agent, session ID, parent binding, and canonical working directory reported by the host before sending a prompt. An omitted variant accepts the host's `default` variant. Explicit variants, including `default`, must pass the catalog check and match the host's reported variant exactly. If the catalog is unavailable or the host cannot report any required field, the step stops with an error. Calls without `model` keep normal OpenCode inheritance and project configuration behavior.

## Where a better model pays off

| Agent | Suggestion |
|---|---|
| `@zeus` | A good code model: it does most of the work, and most of the use is here. |
| `@athena` | A strong model. A bad plan spoils everything after it. |
| `@themis` | A model **different** from the one that writes. The same model tends to repeat the same mistake. |
| `@brontes`, `@aphrodite`, `@demeter` | A good code model. They come in for parallel parts or when you call them. |
| `@apollo`, `@iris` | A cheap one. Searching and writing commits ask for little. |

These are suggestions, not measurements.

## See what you spent

```text
@zeus How much did we spend in the last 7 days, by agent?
```

The number comes from the database OpenCode keeps on your computer. If the provider does not report a price, the line shows `—` and the total says it is partial.

In the dashboard, the cost of the current conversation shows on the first page.

The sidebar adds up the reported costs of child sessions, including agents outside the visible list. The model breakdown reads transcripts from up to eight sessions per refresh.

## See how much of your limit is left

The sidebar and the first page of the dashboard show, for each provider you are signed in to, how much of its limit you used and when it starts again. Past 80% the number changes color. [Which providers it reads](../tui-quota-providers.md).

## Set a ceiling

```bash
export PANTHEON_MAX_MISSION_COST_USD=5
```

Above it, no new agent starts. The ones already working finish.

## Have a reserve

If the provider goes down or your quota ends, Pantheon can go on with another model. It comes turned off, because another model is another bill. In `opencode.jsonc`:

```json
{
  "plugins": [
    {
      "package": "pantheon-opencode",
      "options": {
        "fallback_models": {
          "zeus": ["provider-b/large"],
          "*": ["provider-b/small"]
        }
      }
    }
  ]
}
```

`*` is for the agents without a list of their own. The change shows in the conversation, and after 30 minutes Pantheon goes back to the first model.

Steps with an explicitly required model reserve their session from model verification through dispatch. Automatic fallback and restore wait until that step finishes, so its requested route stays in effect for the whole dispatch.

## Spend less

- Ask `@zeus` and let it choose. It works alone unless another agent adds something.
- Start a new conversation for a new subject. The old one is sent again with every message.
- Do not split small work between agents: each one starts by reading.

What has been measured is in [Measured results](../gains/measured.md).
