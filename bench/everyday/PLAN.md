# The rule, written before the first paid run

Written on December 26, 2026, before any model saw these jobs.

- **What is compared:** Pantheon 2.13.0 as published on npm (`@zeus` does the work, `@themis` reviews what is risky) and OpenCode 2.6.7 alone with its `build` agent. Same model for every agent: DeepSeek V4.1 Flash. Same words, same files, same machine.
- **Jobs:** the six in `tasks.mjs`. A round is every job once on each side.
- **Usable:** a result is usable when every essential item of its checklist is right. The second measure is the share of all items that are right.
- **How many:** at least 4 rounds (24 results on each side) and at most 8.
- **When it stops:** after round 4 and after each later one, if the 95% interval of the difference in items (bootstrap over results, job by job) leaves zero out; after round 6 even if it does not; or at the spending cap. The cap for everything is US$ 5.
- **What may be said:** "gets more right" only if that interval leaves zero out. Otherwise: no difference shown.
- **Looks:** logo, site, panel and app are also compared by eye, in pairs, by a judge that does not know which side made which. That does not enter the score.
- **If a check turns out to be wrong:** what was delivered is kept, so the check is repaired, proven again and run again on every result of that job, on both sides. No result is thrown away. The jobs, the words and both sides stay as they are.
- **Who wrote what:** the jobs and checks were written by Claude, without reading the agents' instructions first. Two solutions made by a Claude that had not seen the checks were used to find unfair items.

## Added after the runs

`old-account`, in the API's checklist: a customer who signed up with the team's e-mail before the team's account exists must not become the team. `@themis` found it in two of the four APIs she reviewed; no check looked for it. It counts in the next comparison. The published scores stay as they were, with 19 items.

## A second question, also written before its runs

In earlier tests a small migration failed in every setup, and `@themis` approved it: two different old names became the same new row, so the way back could not restore them. A fix now asks, on every change to stored data, for two different old rows that come out equal.

- **Runs:** that migration and four new jobs of the same family, written by a Claude that did not read the agents' instructions or the fix. Five runs each, on Pantheon 2.13.0, on the same version with the fix, and on one agent alone.
- **The fix goes in** if it gets at least 3 more right than 2.13.0 over the 25 runs, loses 2 or more on no job, and costs at most 15% more per run. Otherwise it stays out.

## A third question, written before its runs

Three small changes to the agents came out of the records of the first runs: a second review gets only the repair, `@zeus` stops the servers he starts, and `@themis` starts at what no check shows. Do they make the reviewed jobs lighter without letting more through?

- **Runs:** API four times and change three times, on 2.13.1 and on 2.13.1 with the three changes. Logo and site three times each on the second one, to see if 2.13.1 delivers what 2.13.0 did not. Decisions on in all of them, so that Jev answers real questions. Same model and limits as before. Cap: US$ 2.
- **The changes go in** if every API and change stays usable, no API fails `old-account`, and the seven reviewed runs take at least 15% less time and cost no more. Otherwise they stay out.
- **2.13.1 delivers** if all six logos and sites are usable. With one failure, we say so and look at why.
- **Jev** is read answer by answer: how many questions it got, how many it answered, and whether each yes named a real risk.
- **What it cannot show:** small differences. Seven runs a side only show large ones.

### What came out

Run on December 26, 2026, about US$ 0.60 for these runs.

| Seven reviewed runs | Usable | `old-account` | Time, all seven | Cost, all seven |
|---|---:|---:|---:|---:|
| 2.13.1 | 7 of 7 | 4 of 4 | 1,936 s | US$ 0.27 |
| 2.13.1 with the three changes | 7 of 7 | **3 of 4** | 1,585 s | US$ 0.22 |

- **The three changes stay out.** They were lighter, but one API let a customer become staff. `@themis` saw it and wrote it as a note instead of asking for the repair.
- **Seven runs were thrown away and done again:** a clean-up command of ours stopped their servers halfway. The logos and sites were then run on plain 2.13.1, the version to be published, and not on the one with the changes.

## A fourth question, written before its runs

Of the three changes, only one touches how `@themis` judges a first look. Are the other two (a second review gets only the repair, `@zeus` stops the servers he starts) lighter without letting more through?

- **Runs:** API four times and change three times, on 2.13.1 with these two only, against the seven runs of 2.13.1 above. Same model and limits.
- **They go in** by the same rule as before: every run usable, no API fails `old-account`, at least 15% less time and no more cost. Otherwise all three stay out.

### What came out

- **They stay out too.** We stopped after three finished runs, because the rule was already broken: in one API a customer became staff, in another the answer to a customer who tried the team's screen was the wrong one.
- **What we learned:** a lighter review costs less and lets more through. The review of 2.13.1 stays as it is until something catches this hole every time.

## Future API runs

Starting with the local 2.14.0 evaluation, `old-account` is essential. A submission that grants team privileges to an existing customer on the basis of an email match fails acceptance even if all other items pass. Run `node bench/everyday/try.mjs api` to check the reference implementation. The archived 19-item results keep their original scoring.
