# Measured results

These are the numbers we have, how each one was obtained and what it does not prove.

> [!IMPORTANT]
> The first three count **tokens sent**, with a simulated model that always answers the same. They do not measure the quality of the code, the time or your bill. The [last ones](#the-same-jobs-with-a-real-model) use a real model.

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
| `@zeus` | 13,232 | 7,877 | −40% |
| `@athena` | 10,283 | 4,375 | −57% |
| `@apollo` | 7,874 | 3,368 | −57% |
| `@brontes` | 10,368 | 5,391 | −48% |
| `@aphrodite` | 9,611 | 5,881 | −39% |
| `@demeter` | 8,991 | 4,790 | −47% |
| `@themis` | 10,636 | 4,118 | −61% |
| `@iris` | 8,310 | 4,699 | −43% |

Talking to `@zeus` starts with 24% more than OpenCode sends alone. In 2.12 it was twice as much.

## Repeat the measurement

```bash
git clone https://github.com/ils15/pantheon-opencode.git
cd pantheon-opencode
npm ci
node bench/bin/context-cost.mjs --bin "$(which opencode)"
```

It opens a real OpenCode in a temporary folder, with a fake model. It costs nothing and touches none of your files.

## The same jobs with a real model

In 2.13, `@zeus` started doing the work instead of handing all of it out, with `@themis` reviewing what is risky. To know whether that is better, we wrote twelve jobs that nobody had used while adjusting the agents, in Python, Go, TypeScript, Ruby, PHP, SQL, bash and HTML. Each result is run to know whether it is right. [Other jobs like these](examples.md) are public, with the request and the traps.

With DeepSeek V4.1 Flash, three runs of each job:

| | Correct | Cost per correct job | Mean time |
|---|---:|---:|---:|
| Before: `@zeus` only hands out work | 35 of 37 | US$ 0.0191 | 132 s |
| **Now: `@zeus` does it, `@themis` reviews** | 35 of 37 | US$ 0.0123 | 99 s |
| With [`review: "self"`](../guides/review.md#choose-who-reviews): `@zeus` reads it again | 35 of 37 | US$ 0.0115 | 91 s |
| One agent, without Pantheon | 33 of 36 | US$ 0.0111 | 80 s |

**The same number right, for 36% less.** Repeating the test, the saving should fall between 20% and 50%. `@themis` reviewed all 7 runs that needed it, against 2 of 7 before.

What this does not show:

- **That it gets more right.** Almost everyone got almost everything right, so the test measures cost.
- **That it is cheaper than one agent.** It is not: it costs about 10% more.
- **That it is faster.** The mean fell 25%, but the times vary so much that it may be chance.
- **That the review finds more.** Two readers looked at 42 changes without knowing whose they were. The ones `@themis` reviewed did not have fewer serious defects than the ones `@zeus` read again. It was the same model in both roles.
- **Large jobs or other models.** No project had more than 32 files, none took hours, and it was one cheap model.

## Everyday jobs, from zero

After the release we gave Pantheon 2.13.0 six everyday jobs for an invented bakery: a logo, a site, an API, a staff panel, a phone app and a change to a system in use. Same model, four runs of each job.

| | Ready to use | Items right | Cost of a run | Mean time |
|---|---:|---:|---:|---:|
| Pantheon 2.13.0 | 21 of 24 | 331 of 364 | US$ 0.053 | 11 min |
| One agent alone | 23 of 24 | 360 of 364 | US$ 0.051 | 9 min |

**One agent alone got more right.** Pantheon delivered nothing in three runs: two logos that never left a temporary folder and a site that was only promised. [See everything they made](bakery.md).

## A fix that did not go in

A small migration has failed since the first tests, and `@themis` approves it. We tried telling both agents what to look for, on that migration and four new jobs with stored data, five runs of each.

| | Correct | Cost of a run |
|---|---:|---:|
| Pantheon 2.13.0 | 19 of 25 | US$ 0.008 |
| With the fix | 19 of 25 | US$ 0.013 |
| One agent alone | 21 of 25 | US$ 0.007 |

It got the migration right twice, against none before, but lost two runs of another job and cost 58% more. By the rule written before the test, it stays out.

## The earlier test

Before the change, ten small tasks, five runs of each, on the same model:

| | Correct | Cost per correct task | Mean time |
|---|---:|---:|---:|
| One agent, without Pantheon | 45 of 50 | US$ 0.0024 | 16 s |
| The team, when `@zeus` only handed out work | 45 of 50 | US$ 0.0071 | 42 s |

The team got the same number right and cost about three times as much. That is why `@zeus` now does the work itself. [The details](../reference/performance.md).

To repeat it:

```bash
node bench/bin/compare.mjs --model <provider/model> --max-usd 10 --plan
```

> [!WARNING]
> With `--plan`, it only lists what it would do. Without it, it **makes paid calls** on your account, up to the ceiling in `--max-usd`.

*Measured on December 25 and 26, 2026, on OpenCode 2.6.7. In the token tables, one token was counted as four characters. The first two tables are from before the last cut in the agents' text, so today's numbers are a little lower.*

## A local check of the bakery account policy

Can a customer become staff just because their email matches the team's? We gave the same four policy decisions to Qwen3 0.6B through OpenCode alone and with Pantheon, repeating the prompt four times. OpenCode alone got 10 of 16 decisions right and Pantheon got 8 of 16. Neither got all four right in a single round. This narrow check measures one local model on one prompt. We kept the automated account check and made it essential for future API evaluations. [Prompt, results and limits](../research/local-review-214.md)
