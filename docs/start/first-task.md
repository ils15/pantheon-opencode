# Your first task

You will install Pantheon, ask for a small change in a test project and check what the agents did.

## Before you start

You need OpenCode 2.x, Node.js 26.3 or newer, and Git. Check with:

```bash
opencode --version
node --version
```

Use a project of yours that has tests, or copy the example that comes with the repository. It is a terminal program that scores the health of a project from 0 to 100.

```bash
git clone --depth 1 https://github.com/ils15/pantheon-opencode.git
cp -r pantheon-opencode/examples/cli-tool my-first-task
cd my-first-task
git init && git add . && git commit -m "starting point"
npm test
```

The end of the output says that the example's three tests pass:

```text
# tests 3
# pass 3
# fail 0
```

This is where the agent starts from. See also what the program answers today:

```bash
node bin/repo-health.mjs
```

```text
Pantheon Repo Health Diagnostic
──────────────────────────────────────
Score: 100/100 [EXCELLENT]
Nothing to fix. The repository is healthy!
```

## 1. Install and open

```bash
opencode plugin add pantheon-opencode
opencode
```

Nothing is copied into your project: OpenCode loads Pantheon when it opens. The version shows in the sidebar. If it does not, open `/pantheon-settings` and look at the **Diagnostics** tab.

## 2. Ask

Write what you want in the chat, and how you will know it is done:

```text
@zeus Add a --min <score> option to repo-health: it must exit with code 1 when the score is below that value. Include a test.
```

`@zeus` is the one who takes your requests. This one is clear and small, so it does the work itself: reads the code, writes the change and the test, and runs it. No other agent is called.

> [!TIP]
> Say the result and how to check it, not the steps. "Exits with code 1 below the score, with a test" helps more than "edit this file".

## 3. Follow along

Open the dashboard with `/pantheon-cockpit`. Whatever waits for an answer from you is always at the top.

![Terminal dashboard: what needs you, who is working and how many steps are done](../assets/screens/terminal-overview.png)

*The screen is Pantheon's own, drawn with sample data. In your first task only `@zeus` works, so the team page stays empty.*

If an agent needs permission, press `w` to go to it and answer.

## 4. Check

When `@zeus` says it is done, look at the change and run the tests yourself:

```bash
git diff
npm test
node bin/repo-health.mjs --min 100; echo "exit code: $?"
```

| Command | What you should see |
|---|---|
| `git diff` | The new option in `bin/repo-health.mjs`, and its test |
| `npm test` | `# pass 4` or more, and `# fail 0` |
| `--min 100` | `exit code: 1`. The files you have not committed take points off, so the score is below 100. Before the change, the answer was `0`. |

If something is not what you wanted, answer in the same conversation. `@zeus` still has the context.

## If something goes wrong

| What happens | What to do |
|---|---|
| `@zeus` does not show when you type `@` | Close and open OpenCode: plugins load only at the start. |
| npm warns `EBADENGINE` | Your Node is older than 26.3. Update it and install again. |
| An agent stopped and nothing moves | Open `/pantheon-cockpit`. It is probably waiting for an answer from you. |

## Next

- **Asking for something bigger?** Start from a plan with `/pantheon-deepwork`, in [A project in phases](../guides/big-project.md).
- **Want to know who does what?** See [Agents and permissions](../reference/agents.md).
