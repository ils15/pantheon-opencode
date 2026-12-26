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
