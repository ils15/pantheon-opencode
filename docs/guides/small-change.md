# A small change

For a small and clear job, ask `@zeus`: it does the work itself, without a plan or a meeting.

## Or call a specialist

When you know the area, a specialist starts with less text than `@zeus`, and with the skills of that area. Nobody reviews the change unless you ask.

| You want to change | Call |
|---|---|
| Server, script, terminal, tests, CI | `@brontes` |
| Screen, style, accessibility | `@aphrodite` |
| Table, migration, query | `@demeter` |

## Write a request that works

Say **where**, **what** and **how you will check**:

```text
@brontes In src/queue.ts, the retry loop never stops when the server answers 500.
Make it give up after 5 tries. Keep the public functions as they are.
Done when "node --test tests/queue.test.ts" passes.
```

The last line matters most. With a command that proves the result, the agent knows when to stop.

## For a defect, ask for the test first

```text
@brontes Users with an accent in their name cannot sign in. First write a test that
shows the defect, then fix it.
```

If the test passes before the fix, it does not show the defect, and the agent has to find another.

## Large and repeated changes

To change the same pattern in many files, Pantheon searches by the structure of the code, not by text:

```text
@brontes Replace every console.log(x) in src/ with logger.debug(x). Show me the list before you change anything.
```

## See the request before it runs

Start with `>>` and Pantheon shows how it understood you, without doing anything:

```text
>> @zeus improve the sign-in
```

It is a good way to find out that "improve" meant four different things.

## When it stops being small

If the job needs a decision of yours, touches the database and the screen, or will not fit in one conversation, use [a project in phases](big-project.md).
