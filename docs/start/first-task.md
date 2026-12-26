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

The example's three tests pass. This is where the agents start from.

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

`@zeus` is the one who takes your requests. It writes no code. This request is clear and small, so it goes straight to `@brontes`, who handles server and terminal code, with no planning stage.

> [!TIP]
> Say the result and how to check it, not the steps. "Exits with code 1 below the score, with a test" helps more than "edit this file".

## 3. Follow along

Open the dashboard with `/pantheon-cockpit`. Whatever waits for an answer from you is always at the top.

![Terminal dashboard: what needs you, who is working and how many steps are done](../assets/screens/terminal-overview.png)

*The screen is Pantheon's own, drawn with sample data. In your first task only one agent shows up.*

If an agent needs permission, press `w` to go to it and answer.

## 4. Check

When `@zeus` says it is done, look at the change and run the tests yourself:

```bash
git diff
npm test
node bin/repo-health.mjs --min 90; echo "exit code: $?"
```

If something is not what you wanted, answer in the same conversation. The request goes back to the same agent, which still has the context.

## If something goes wrong

| What happens | What to do |
|---|---|
| `@zeus` does not show when you type `@` | Close and open OpenCode: plugins load only at the start. |
| npm warns `EBADENGINE` | Your Node is older than 26.3. Update it and install again. |
| An agent stopped and nothing moves | Open `/pantheon-cockpit`. It is probably waiting for an answer from you. |

## Next

- **Asking for something bigger?** Start from a plan with `/pantheon-deepwork`, in [A project in phases](../guides/big-project.md).
- **Want to know who does what?** See [Agents and permissions](../reference/agents.md).
