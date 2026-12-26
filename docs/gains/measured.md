# Measured results

These are the numbers we have, how each one was obtained and what it does not prove.

> [!IMPORTANT]
> The first three count **tokens sent**, with a simulated model that always answers the same. They do not measure the quality of the code, the time or your bill. The [last one](#compare-with-real-models) uses a real model.

## Reading four whole files

An agent reads four files, 902 lines in all, from the first to the last line.

| | Calls to the model | Tokens sent |
|---|---:|---:|
| Pantheon 2.12 | 9 | 127,915 |
| Pantheon 2.13 | 5 | 68,655 |

**46% less.** Up to 2.12, Pantheon cut long files, and the agent had to ask for the rest again and again. Each new call sends the whole conversation again.

## The same job with three agents

`@zeus` hands the work to two others and puts the result together, always with the same script.

| | Tokens sent |
|---|---:|
| Pantheon 2.12 | 137,649 |
| Pantheon 2.13 | 98,093 |

**29% less**, because each agent now receives only the tools of its role.

## What each agent carries

The size of the first message, before your request: instructions plus tools. OpenCode without Pantheon sends 6,372 tokens.

| Agent | 2.12 | 2.13 | Change |
|---|---:|---:|---:|
| `@zeus` | 13,232 | 12,332 | −7% |
| `@athena` | 10,283 | 6,832 | −34% |
| `@apollo` | 7,874 | 3,884 | −51% |
| `@brontes` | 10,368 | 7,864 | −24% |
| `@aphrodite` | 9,611 | 7,664 | −20% |
| `@demeter` | 8,991 | 6,153 | −32% |
| `@themis` | 10,636 | 7,022 | −34% |
| `@iris` | 8,310 | 5,324 | −36% |

The cost of having a coordinator is here: talking to `@zeus` starts with about twice what OpenCode sends alone. That is why, for a small job, it is worth [calling the agent directly](../guides/small-change.md).

## Repeat the measurement

```bash
git clone https://github.com/ils15/pantheon-opencode.git
cd pantheon-opencode
npm ci
node bench/bin/context-cost.mjs --bin "$(which opencode)"
```

It opens a real OpenCode in a temporary folder, with a fake model. It costs nothing and touches none of your files.

## Compare with real models

The same repository has a comparison of ten small tasks, with the team and with a single agent. It runs the result of each one to know whether it is right, and says the cost per correct task.

With DeepSeek V4.1 Flash, five runs of each task:

| | Correct | Cost per correct task | Mean time |
|---|---:|---:|---:|
| One agent, without Pantheon | 45 of 50 | US$ 0.0024 | 16 s |
| The team, starting at `@zeus` | 45 of 50 | US$ 0.0071 | 42 s |

**On small tasks, the team got the same number right and cost about three times as much.** For them, [call the agent directly](../guides/small-change.md). The test has no large job, which is what the team is for, so it does not say whether the team pays off there. It is one cheap model, and five runs per task do not show small differences. [The details](../reference/performance.md).

To repeat it:

```bash
node bench/bin/compare.mjs --model <provider/model> --max-usd 10 --plan
```

> [!WARNING]
> With `--plan`, it only lists what it would do. Without it, it **makes paid calls** on your account, up to the ceiling in `--max-usd`.

*Measured on December 25 and 26, 2026, on OpenCode 2.6.7. In the token tables, one token was counted as four characters.*
