# Compatibility

| Program | Works with | Note |
|---|---|---|
| OpenCode | 2.x | Tested up to 2.6.7. **2.0.22 does not work.** |
| OpenCode 1.x | Pantheon 1.7 only | Newer versions refuse to load. |
| OpenCode Desktop | 2.6 or newer | Tested in a simulator. |
| Node.js | 26.3 or newer | |
| Git | any recent one | 2.38 or newer to rehearse a merge. |
| Python | 3.11 or newer | Optional: `/pantheon-audit` and the older MCP servers. |
| `gh` | any recent one | Optional: pull requests. |

"Tested" means that there is a record of a real run. The other 2.x versions follow the same rules and should work, but we have not measured each one.

## What depends on your OpenCode version

Pantheon looks at what your OpenCode offers and uses only that. On an older 2.x, this can be missing, and the rest works:

- schedules, which need OpenCode's automations;
- generating images and video;
- the Desktop window.

## Models

Any model OpenCode can use. To work with tools, the model has to support them. A model that does not see pictures can still [work with them](../guides/images.md).

## Systems

Linux, macOS and Windows. On Windows with WSL, install it in each side where you use OpenCode.

The full policy, with the record of each test, is in [COMPATIBILITY.md](../COMPATIBILITY.md).
