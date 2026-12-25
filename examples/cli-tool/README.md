# Example: Repo Health

A small terminal program that gives a project a score from 0 to 100. The wiki uses it in [Your first task](https://github.com/ils15/pantheon-opencode/blob/main/docs/start/first-task.md).

It looks at three things: whether Git has uncommitted files, whether `package.json` has a `test` script and whether there is a `README.md`.

```bash
npm test
node bin/repo-health.mjs
node bin/repo-health.mjs --json
```

There is nothing to install.
