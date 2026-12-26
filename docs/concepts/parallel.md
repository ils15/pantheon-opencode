# Work in parallel

Up to four agents work at the same time, each in its own copy of the project. The copies come together only after a review.

![Zeus splits the work into separate copies. Each one is reviewed, merged one at a time, and the tests run again after the merge.](../assets/diagrams/parallel.svg)

## Why separate copies

Two agents in the same folder get in each other's way: one saves over the other, and one's test fails because of the other's change. Git solves this with *worktrees*, extra folders tied to the same repository. Pantheon creates them next to the project and deletes them afterwards:

```text
projects/
├── my-shop/  your project, untouched
└── .pantheon-worktrees/
    └── my-shop/
        ├── orders-api/  @brontes works here
        └── orders-screen/  @aphrodite works here
```

Each copy starts from your last commit. If you have changes that are not committed, the worker does not see them; Pantheon tells it and `@zeus` which files those are. For work that builds on them, commit first. A project needs at least one commit to use copies.

## One owner per file

Each worker gets the list of files it may change. If it tries another one, the edit is refused. If two need the same file, one waits for the other.

## How the work comes back

1. The worker finishes and leaves a branch called `pantheon/eph/<step>`.
2. `@themis` reviews that branch.
3. Pantheon rehearses the merge without touching your files and shows whether there is a conflict.
4. The merge happens, and the checks run again on the result.
5. If one fails, the merge is undone and the branch stays there.

A branch without an approved review does not go in, unless you ask for it.

## When not to split

Splitting has a cost: each agent starts from nothing and reads part of the project again. `@zeus` does the work alone when:

- the parts touch the same files;
- one part depends on what the other decides;
- there are fewer than three parts, or they are small.

To hand a whole goal to a team, use [`/pantheon-teamwork`](../guides/teamwork.md).
