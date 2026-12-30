# Desktop

In OpenCode Desktop 2.6 or newer, a **Pantheon** button opens a window with what the terminal shows on three pages, and the settings.

When enabling the plugin, review the network and server RPC permissions. Open a conversation and click the Pantheon icon in the title bar. Under **Subagents**, select a row to open that agent’s conversation. Press **Esc** to return to the main session.

![Luna’s conversation opened from the subagent list](../assets/screens/desktop-child.png)

*OpenCode Desktop 2.6.7 on Linux with local test sessions. Changing the Pantheon language leaves the app language unchanged.*

## The six tabs

| Tab | What it shows |
|---|---|
| **Overview** | What needs you, who is working, the progress and the cost. |
| **Subagents** | Each agent called, with its task and its state. |
| **Steps** | The steps and what blocks each one. |
| **Messages** | What the agents told each other. |
| **Documents** | Plans, reports and decisions. |
| **Settings** | The same as `/pantheon-settings`. |

![Overview tab in Desktop](../assets/screens/desktop-overview.png)

![Subagents tab in Desktop](../assets/screens/desktop-subagents.png)

![Steps tab in Desktop](../assets/screens/desktop-steps.png)

*Pantheon's own window, opened in the simulator with sample data.*

## Pause and stop

While there is work, the top of the window has **Pause** and **Stop all**. Stopping asks first, and files already changed stay.

## What it changes on your computer

The window reads the project's `.pantheon/` files. It writes only your settings, the messages you send to the agents, a pause or a stop, and the clean-up you confirm in a second step. Approvals stay in the conversation. What the plugin declares to the app is in [Platforms](../PLATFORMS.md#desktop-plugin-contract).
