# Frequent questions

Short answers to what people ask before installing. Each one links to the page with the rest.

## Is Pantheon free?

Yes. It is open source, under the MIT license. What costs money is the model, which you already pay to your provider. Pantheon adds text to each conversation and, when it calls other agents, new conversations. See [Models and cost](../guides/models-and-cost.md).

## How much does a job cost?

It depends on the model and on the job. In our test, with a cheap model and projects of up to 32 files, each correct job cost US$ 0.0123. One agent without Pantheon cost US$ 0.0111. See [Measured results](../gains/measured.md).

## Does it get more right than one agent alone?

We have not proved that. In the last test, Pantheon got 35 of 37 right and one agent alone 33 of 36, a difference that can be chance. What it adds is a review of the risky change by who did not write it, limits for each role, and plans that survive from one day to the next. See [With and without Pantheon](../gains/compare.md).

## Which models work?

Any that OpenCode uses and that can call tools. You can choose a different one for each agent. See [Models and cost](../guides/models-and-cost.md).

## Do I need to learn the eight names?

No. Talk to `@zeus`, or make it [the default](../start/install.md#make-zeus-the-default). It calls the others when they help.

## Will it change files without asking?

It changes the files the request needs, as OpenCode's own agent does. It asks before starting a plan, and publishing waits for your yes. To approve each edit, set `edit` to `ask` in OpenCode's `permissions`. See [Limits and approvals](../concepts/limits.md).

## Does my code go to you?

No. It goes only to the provider of the model you chose. See [What leaves your computer](privacy.md).

## Does it work with the agents and rules I already have?

Yes. Your agents stay, your `AGENTS.md` is read by all of them, and your `permissions` win over Pantheon's.

## Can I use it in one project only?

Yes. See [In one project only](../start/install.md#in-one-project-only).

## Does it work on Windows?

Yes, and on Linux and macOS. On Windows with WSL, install it on each side where you use OpenCode. See [Compatibility](../reference/compatibility.md).

## Can I use it with Claude Code, Cursor or another tool?

Not in place of OpenCode, which is where Pantheon runs. Another tool can [hand a job to it](../guides/other-agents.md).

## How do I remove it?

```bash
opencode plugin remove pantheon-opencode
```

Your code stays as it is. See [Remove](../start/install.md#remove).
