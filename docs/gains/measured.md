# Measured results

These are the numbers we have, how each one was obtained and what it does not prove.

> [!IMPORTANT]
> All of them count **tokens sent**, with a simulated model that always answers the same. They do not measure the quality of the code, the time or your bill. A comparison with real models is still to be done.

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
| `@zeus` | 13,232 | 12,296 | −7% |
| `@athena` | 10,283 | 6,838 | −34% |
| `@apollo` | 7,874 | 3,890 | −51% |
| `@brontes` | 10,368 | 7,870 | −24% |
| `@aphrodite` | 9,611 | 7,670 | −20% |
| `@demeter` | 8,991 | 6,159 | −31% |
| `@themis` | 10,636 | 7,028 | −34% |
| `@iris` | 8,310 | 5,330 | −36% |

The cost of having a coordinator is here: talking to `@zeus` starts with about twice what OpenCode sends alone. That is why, for a small job, it is worth [calling the agent directly](../guides/small-change.md).

## Repeat the measurement

```bash
git clone https://github.com/ils15/pantheon-opencode.git
cd pantheon-opencode
npm ci
node bench/bin/context-cost.mjs --bin "$(which opencode)"
```

It opens a real OpenCode in a temporary folder, with a fake model. It costs nothing and touches none of your files.

*Measured on December 25, 2026, on OpenCode 2.6.7. One token was counted as four characters.*
