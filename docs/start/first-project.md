# A whole project

You will take a small dashboard, ask for something that touches the server and the screen, approve the plan and see the parts being done with proof.

Do [your first task](first-task.md) before this one. This guide uses more agents, so it also uses more of your model.

## 1. Get the project

```bash
git clone --depth 1 https://github.com/ils15/pantheon-opencode.git
cp -r pantheon-opencode/examples/saas-dashboard my-dashboard
cd my-dashboard
git init && git add . && git commit -m "starting point"
npm test
```

It has a server (`src/server`), a React screen (`src/client`) and five tests that pass with nothing to install.

To see what it does today, open the server with `npm start` and, in another terminal, ask for the CSV:

```bash
curl http://localhost:3000/api/metrics/export
```

```text
id,name,category,value,unit,changePercent,updatedAt
"m1","Monthly Recurring Revenue (MRR)","revenue",124500,"USD",12.4,"2026-11-13T00:00:00Z"
"m2","Active Subscribers","usage",3420,"count",8.1,"2026-11-13T00:00:00Z"
"m3","Net Revenue Churn","churn",1.2,"percent",-0.4,"2026-11-13T00:00:00Z"
```

Every category comes out. You are going to ask for a filter.

## 2. Ask for a plan

Open OpenCode in that folder and write:

```text
/pantheon-deepwork Let the user filter the metrics by category, on the screen and in the CSV export. Done when the API accepts ?category=, the CSV respects it, and there are tests for both.
```

`@athena` reads the code and comes back with the plan. `@zeus` shows the whole plan in the conversation and only then asks if it may start.

## 3. Read before you approve

Three questions are enough:

1. **Do the goals say what you asked?** They are the `done_when` part.
2. **Does each step have a check you would accept?** "The test `category filter` passes" is good. "Works correctly" is not.
3. **Is anything there that you did not ask for?** Say so. A new version of the plan comes back.

This is how a plan looks in `PLAN.md`, here with two steps:

```markdown
## 2. Done when
- [ ] **G1** The export test passes *(covered by T01)*
- [ ] **G2** The dashboard has an export button *(covered by T02)*

## 5. Tasks and acceptance criteria
### ⏳ [T01] Export route
- **Phase:** 1 | **Agent:** @brontes | **State:** `in_progress`
- **Covers:** G1
- **Acceptance criteria (fail-first):**
  - [ ] `test`: npm test *(fails before the implementation)*

### 🚫 [T02] Export button
- **Phase:** 1 | **Agent:** @aphrodite | **State:** `blocked`
- **Depends on:** `T01`
- **Covers:** G2
```

## 4. Follow it

`/pantheon-cockpit`, then `3` for the steps.

![Steps page of the dashboard](../assets/screens/terminal-steps.png)

*Pantheon's screen, drawn with sample data.*

Here the server comes first, with `@brontes`, because the screen depends on it. `@aphrodite` starts when the API is ready.

## 5. Stop and come back

Close OpenCode in the middle, if you want. The plan is in `.pantheon/deepwork/`. To go on:

```text
/pantheon-deepwork --list
/pantheon-deepwork --resume category-filter
```

The name after `--resume` is the one the list shows.

## 6. Check the result

```bash
npm test
git diff --stat
npm start
```

With the server open, `curl "http://localhost:3000/api/metrics/export?category=usage"` should bring the header and only the `Active Subscribers` line.

`npm start` opens the server so you can call the API. The React screen in the example has no build step of its own.

## Next

[A project in phases](../guides/big-project.md) explains each part of the plan. [Work in parallel](../concepts/parallel.md) shows what happens when the steps do not depend on each other.
