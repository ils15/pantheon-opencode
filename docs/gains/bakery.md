# A bakery, from zero

Six everyday jobs for an invented bakery, Forno Marejá: a logo, a site, an API, a staff panel, a phone app and a change to a system already in use. Pantheon 2.13.0 did them, and so did one agent alone.

**One agent alone did better here.** Pantheon delivered nothing in 3 of its 24 runs. When it did deliver, it got almost everything right.

| | Pantheon 2.13.0 | One agent alone |
|---|---:|---:|
| Ready to use | 21 of 24 | **23 of 24** |
| Items right | 331 of 364 (91%) | **360 of 364 (99%)** |
| Cost of a run | US$ 0.053 | US$ 0.051 |
| Mean time | 11 min | 9 min |

Both used the same model, DeepSeek V4.1 Flash, with the same words and the same files, four times each. Everything they made is below, good and bad, and [all the code is public](https://github.com/ils15/pantheon-opencode/tree/bakery-results).

## Logo

> Make the logo of my bakery, Forno Marejá. It is by the beach, and what we are known for is sourdough baked in a wood-fired oven. I want three SVG files: logo.svg with the symbol and the name, logo-escuro.svg to use on a dark background, and icone.svg with only the symbol, square, that can be recognized when very small, like on a phone. No outside images or fonts.

![Eight attempts at the logo: two of Pantheon's are empty](../assets/bakery/logo.webp)

In two rounds, `@zeus` drew and redrew drafts in a temporary folder until the 25 minutes ran out. The bakery's folder stayed empty.

## Site

> Make the site of my bakery, Forno Marejá. The details are in dados.md and the logo in the marca folder. I want a beautiful page, with the menu and prices, opening hours, address and a button to call on WhatsApp. It has to look good on a phone and open just by clicking index.html, with nothing to install and without the internet.

![The top of the eight sites on a computer: one of Pantheon's is empty](../assets/bakery/site.webp)

![The same sites on a phone](../assets/bakery/site-phone.webp)

In round 2, `@zeus` wrote "I will build the site as a single page" and stopped there. Two other sites of Pantheon have a button too small for a finger.

## API

> I need my bakery's API to take orders: sign-up, sign-in, menu and orders, with a database. How it has to answer is in contrato.md and the products in produtos.json. It has to start with npm start, lose nothing if it restarts and not let one customer see another's order.

All eight are right, item by item: 19 of 19. The check tries wrong passwords, two orders for the last cake at the same moment, a restart and one customer asking for another's order.

Pantheon took 9 minutes instead of 2 and cost four times as much. Of those 9, the review by `@themis` took almost 4, and close to 2 went to tests stuck on a server that `@zeus` had left running.

**The review caught what our check did not try.** If a customer signs up with the team's e-mail before the team's account exists, an API can turn that customer into staff, with every order in sight. `@themis` found it in two of Pantheon's four and had it repaired. We then tried it on all eight: no API of Pantheon's lets the customer in, and three of the four made by one agent alone do.

## Staff panel

> Make the panel the bakery's team will use at the counter to handle the orders. The API is ready in the api folder and explained in contrato.md, do not touch it. What has to be on the screen is in telas.md and the logo in the marca folder. It will be used on a computer and a tablet. [...]

![The eight panels with the same four orders](../assets/bakery/panel.webp)

All eight are right. The strange name in order 2 is on purpose: it is a customer trying to run code on the team's screen. No panel fell for it.

## Phone app

> Make an app for the bakery's customers to install on their phones and order. They see the menu, fill the cart, create an account or sign in, order and follow it. Without internet, the menu and the cart are still there, and the order cannot vanish or go twice. [...]

![The menu of the eight apps](../assets/bakery/app.webp)

Pantheon got all four right. One of the agent alone's looks fine and takes the first order, but after the customer opens the app again, new orders wait on the phone forever and never reach the bakery.

## A change to a system in use

> The bakery already uses this system every day and there are real orders in the database, in the dados folder. I need two things. First, a discount coupon, as described in cupom.md, and the panel has to show the coupon and the discount on each order. Second, there is a bug: when two customers order the last cake at the same time, both get it. Fix that. Nothing that is already in the database can be lost or changed.

![The same orders in two panels: one of them shows every price a hundred times higher](../assets/bakery/coupon.webp)

All eight kept the old orders and fixed the bug. One of the agent alone's shows every price a hundred times higher in the panel: a R$ 5.40 coffee became R$ 540.00.

## Job by job

Out of four runs each, with the mean cost and time of one run:

| | Pantheon: ready | Alone: ready | Pantheon: cost and time | Alone: cost and time |
|---|---:|---:|---:|---:|
| Logo | 2 of 4 | 4 of 4 | US$ 0.062, 23 min | US$ 0.053, 10 min |
| Site | 3 of 4 | 4 of 4 | US$ 0.070, 12 min | US$ 0.132, 23 min |
| API | 4 of 4 | 4 of 4 | US$ 0.050, 9 min | US$ 0.013, 2 min |
| Panel | 4 of 4 | 4 of 4 | US$ 0.034, 6 min | US$ 0.028, 4 min |
| App | 4 of 4 | 3 of 4 | US$ 0.070, 12 min | US$ 0.059, 10 min |
| Change | 4 of 4 | 4 of 4 | US$ 0.032, 4 min | US$ 0.019, 2 min |

## Which one looks better

Three readers compared 13 pairs of logos, sites, panels and apps without knowing whose they were. The pairs where Pantheon delivered nothing were left out. They preferred the agent alone in 9 and Pantheon in 4. The readers were AI models, not people.

## What we fixed after this test

[2.13.1](../help/whats-new.md) changes what these runs showed. The numbers above are from 2.13.0.

The same day we ran four of the six jobs again with 2.13.1, with the same model. All 13 results are ready to use:

| | 2.13.0: ready | 2.13.1: ready | 2.13.0: cost and time | 2.13.1: cost and time |
|---|---:|---:|---:|---:|
| Logo | 2 of 4 | 3 of 3 | US$ 0.062, 23 min | US$ 0.048, 8 min |
| Site | 3 of 4 | 3 of 3 | US$ 0.070, 12 min | US$ 0.078, 12 min |
| API | 4 of 4 | 4 of 4 | US$ 0.050, 9 min | US$ 0.033, 4 min |
| Change | 4 of 4 | 3 of 3 | US$ 0.032, 4 min | US$ 0.047, 5 min |

They are few runs, on another machine, so small differences mean nothing. We also tried a lighter review, and with it a customer became staff again in two APIs of six. [It stayed out](https://github.com/ils15/pantheon-opencode/blob/main/bench/everyday/PLAN.md).

What changed:

1. **Pictures.** Pantheon hid from the model the drawings it had just made, even from a model that sees. `@zeus` had to ask another model for each look: about 130 looks, close to half a minute each, and 23 gave up after 60 seconds. Now it looks by itself.
2. **Files in the project early.** The first complete version goes to its final place before it is improved.
3. **A turn that stops at a promise.** "I will do it" with no file changed now goes on.

## How we checked

A script uses each result as a person would: it opens the site, taps the buttons, cuts the internet and places two orders at once. Before the paid runs, we proved that it accepts right answers written without seeing the checks and refuses 32 wrong ones.

The number of rounds and the moment to stop were [written before the first run](https://github.com/ils15/pantheon-opencode/blob/main/bench/everyday/PLAN.md). After four rounds, the difference in items was already clear: between 1 and 16 points in favour of the agent alone. [Every score](https://github.com/ils15/pantheon-opencode/blob/main/bench/everyday/results-2026-12-26.json) is in the repository.

What this does not show:

- **Other models.** It was one, and a cheap one. A better one may not stop halfway.
- **Large or long jobs.** Each one had up to 25 minutes, a limit that was not in the written rule. Three sites, two of the agent alone's and one of Pantheon's, also reached it, but were already usable.
- **The whole cost.** Pantheon's look at pictures uses another model, MiMo 2.6 Flash, which is not in the table.
- **An outside view.** Claude wrote the jobs and the checks. Along the way we repaired checks that refused good work, on both sides, and ran them again on everything.

## Repeat it

```bash
git clone https://github.com/ils15/pantheon-opencode.git
cd pantheon-opencode && npm ci
node bench/bin/compare.mjs --set everyday --model <provider/model> --max-usd 5 --plan
```

To run it for real, `BENCH_BROWSER` has to name a module that opens a Chromium.

> [!WARNING]
> `--plan` only lists the runs. Without it, the command **makes paid calls** on your account, up to the ceiling in `--max-usd`.

*Measured on December 26, 2026, on OpenCode 2.6.7. The requests were written in Portuguese, as they appear on [the Portuguese page](../pt-BR/gains/bakery.md).*
