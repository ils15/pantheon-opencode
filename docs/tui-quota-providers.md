# Provider limits

The sidebar and the first page of the cockpit show how much of each provider's limit you used, and when it starts again. There is nothing to set up: Pantheon reads the providers you are signed in to in OpenCode.

- **One provider:** the block carries its name and every limit it has, such as 5 hours, week and month.
- **Several:** the provider of the model in use is open, and each other one takes a line with its fullest limit. The cockpit has all of them.
- **Balance:** a provider without a limit shows what is left in the account, or what the key spent this month.
- **Color:** the number changes at 80%, and again when the limit is reached.

`/pantheon-settings` → **Appearance (TUI)** → **Provider limits** turns it off. Then no provider is asked.

## Which providers

| Provider | How you sign in, in `/connect` | What shows |
|---|---|---|
| OpenCode Go | OpenCode account, or a Go key | 5 hours, week, month |
| OpenCode Zen | OpenCode account | balance |
| OpenAI | ChatGPT account | 5 hours, week |
| GitHub Copilot | GitHub account | month |
| Google AI Plan | Google account | month |
| xAI | xAI account | the period of the plan |
| Z.ai, Zhipu | coding plan key | 5 hours, week |
| Kimi Code, Kimi Code (CN) | plan key | 5 hours, month |
| MiniMax, MiniMax (CN) | plan key | 5 hours, week |
| Ollama Cloud | key | 5 hours, week, balance |
| Command Code | key | 5 hours, week |
| OpenRouter | key | the key's limit, or its spend this month |
| DeepSeek | key | balance |

Only logins saved in OpenCode count. A key that exists only as an environment variable is not read, because one variable can belong to two providers.

Most of these addresses are not documented by the providers and can change. When one stops answering, its line leaves the sidebar, the cockpit says so, and the others stay.

## What is sent, and when

- Each login goes only to its own provider, over HTTPS. OpenCode keeps and renews it; Pantheon does not save, log or show it.
- A provider is asked when a screen opens and after a turn, at most once every 5 minutes (OpenCode Go: every minute). After a failure Pantheon waits 15 minutes, or as long as the provider asks.
- An old reading shows the time it was taken.

## When you want more

The community plugin [`@slkiser/opencode-quota`](https://github.com/slkiser/opencode-quota) also has history, commands, a Desktop app and the providers that need more than an OpenCode login: Claude, Cursor, Google AGY, Gemini CLI, Alibaba and Xiaomi MiMo.

```bash
opencode plugin add @slkiser/opencode-quota
```

It needs OpenCode 2.0.26 or newer. The two live together: while it is loaded, the Pantheon sidebar leaves the limits to it and asks nothing. The cockpit still shows them when you open it.

## What Pantheon shows without asking anyone

- The **Context** block: tokens, the share of the window, the cost and the speed, from the conversation itself.
- The `pantheon_cost` tool: tokens and USD by agent, model and session.
