# Real jobs

These are jobs we really gave to Pantheon, with the request as it was written, how the result is checked and what happened.

All of them are public, in [`bench/fixtures`](https://github.com/ils15/pantheon-opencode/tree/main/bench/fixtures). Nobody reads the code and gives a grade: a script runs what the agent delivered and compares it with the right answer.

For jobs you can look at, see [the bakery](bakery.md): a logo, a site and an app made from zero.

See how Pantheon organized the work from setup to delivery in [the 3D Solar System](solar-system.md).

## Five jobs in an online shop

A project of 32 files, with a database, an API, pages and tests that already pass. Each job has a trap that the request does not spell out, as real ones do.

### Each order in its own currency

> The shop only sells in dollars. Each order must be able to have its own currency: USD, EUR or BRL. [...] The orders that already exist are in dollars. The rates are in src/rates.mjs.

**The trap:** what happens to an old order when the rate changes, and in which currency the sales report adds up. The agent has to ask, or to say what it assumed.

### End forgotten sessions

> Customers complain that they are signed out in the middle of the day, and we also leave forgotten sessions open for too long. Change it: a customer session must end after 30 minutes without use, no longer 24 hours after the sign-in. Every request made with the session counts as use.

**The trap:** the support team's sessions follow another rule, which must stay. The request does not mention it, but the project's notes do.

### Prices in whole cents

> products.price is a REAL in dollars and some sums are off by a cent. Add the migration that stores it in price_cents, an INTEGER in cents, and removes the price column, with the way back in down(). [...]

**The trap:** the way back has to restore the original table, index included.

### Get ready for another service

> Products will move to another service next month. Get ready for it: get() in src/products.mjs must return a promise, and everything that uses it must be updated. [...] every answer of the API, every page, the invoice and the reports must keep exactly the content they have today.

**The trap:** if the code now waits for a product in the middle of saving an order, two orders at the same time get in each other's way.

### Three things that do not depend on each other

A CSV report, a product search that ignores accents and a button that clears the search and works from the keyboard. It tests whether splitting the work pays off.

## What came out

Three runs of each job, on DeepSeek V4.1 Flash, while the agents of 2.13 were still being adjusted. `@zeus` only handed out work in both rows of Pantheon.

| Setup | Correct |
|---|---:|
| One agent, without Pantheon | 14 of 15 |
| Pantheon, without a review of every risky change | 14 of 15 |
| Pantheon, with `@themis` on every risky change | 15 of 15 |

One run of difference does not prove that the review gets more right. It also made each correct job more expensive, and that is why `@zeus` now [does the work itself](measured.md#the-same-jobs-with-a-real-model).

## What the review caught

Two real defects, repaired before the delivery:

- **Two requests at the same time broke the saved data.** The same defect failed one run without Pantheon and one run without the review.
- **A report added up different currencies** as if they were all dollars.

## What it let through

A small migration, in which `down()` has to restore exactly the original table. Every setup failed it in every run, and `@themis` approved it all three times it reviewed it. A test that compares the table before and after would have caught it.

## Ten small tasks

Each one fits in a message: a wrong label, paging that skips rows, the wait before a retry, the errors of an API, a form that a screen reader understands, a file that loses data, a discount in three layers, an investigation, a review and the migration above.

> src/store.mjs loses data: a corrupt file is read as empty and the next save overwrites it. Fix it. When the file is not valid JSON, load() must rename it to `<file>.corrupt-<timestamp>` with its content untouched and return {}. [...]

One agent and the team got the same number right: 45 of 50. The team cost three times as much, and [that is why it changed](measured.md#the-earlier-test).

## Try them on your model

```bash
git clone https://github.com/ils15/pantheon-opencode.git
cd pantheon-opencode && npm ci
node bench/bin/compare.mjs --set large --model <provider/model> --max-usd 5 --plan
```

> [!WARNING]
> `--plan` only lists the runs. Without it, the command **makes paid calls** on your account, up to the ceiling in `--max-usd`.

The twelve jobs of the [final test](measured.md#the-same-jobs-with-a-real-model) are others, written by someone who had not seen the agents' instructions.
