# Memory

Pantheon remembers decisions and facts about the project from one conversation to the next. Everything stays in files in the `.pantheon/` folder, on your computer.

## What it keeps

| Kind | Example | How long |
|---|---|---|
| Project facts | "We use UTC for every date." | Until you delete it, or the time you ask for. |
| Resume points | Where a long job stopped. | 4 hours, if nothing is said. |
| Decisions (ADR) | Why we changed databases. | Forever, in `docs/adr/`. |

Only `@zeus` and `@iris` write. The other agents look things up.

## How to ask

```text
@iris Remember: dates in the API are always in UTC, because the app runs in three time zones.
```

```text
@zeus What have we decided about dates?
```

In the memory it looks like this, and the second request finds it:

```json
{
  "namespace": "project",
  "key": "dates-utc",
  "value": "Dates in the API are always in UTC, because the app runs in three time zones."
}
```

Write the reason too. "UTC" alone does not tell anyone whether it can change.

## How the search works

The search compares words. "time zone" does not find a memory that only says "UTC". There is a search by meaning, off by default, which sends the text of the memories to a provider. It needs two variables, so nobody turns it on by accident:

```bash
export PANTHEON_MEMORY_EMBEDDINGS=1
export PANTHEON_MEMORY_EMBEDDINGS_CONSENT=1
```

Its gain has not been measured yet.

## See and clean

- `/pantheon-artifacts` shows the memories, read-only.
- `/pantheon-optimize --consolidate` joins repeated ones, with `@iris`.
- To forget one, ask: `@iris Forget what we saved about dates.`

> [!WARNING]
> Do not save passwords or keys. The memory is an ordinary database, not encrypted, in `.pantheon/memory/memory.db`.
