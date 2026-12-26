# Example: metrics dashboard

A small web project with a server, a React screen and tests. The wiki uses it in [A whole project](https://github.com/ils15/pantheon-opencode/blob/main/docs/start/first-project.md).

```bash
npm test
npm start
```

The tests and the server need nothing installed. `npm start` opens `http://localhost:3000`:

| Address | What it returns |
|---|---|
| `/api/health` | Whether the server is up |
| `/api/metrics` | The metrics, in JSON |
| `/api/metrics/export` | The same metrics, as a CSV file |

`src/client/MetricsDashboard.jsx` is the screen. It has no build step of its own.

## A plan to look at

[`.pantheon/deepwork/PLAN_001_metrics-dashboard/`](.pantheon/deepwork/PLAN_001_metrics-dashboard/) shows what a Deepwork plan looks like on disk: `plan.json` is the plan, `PLAN.md` is the same plan to read, and `journal.ndjson` is its history.
