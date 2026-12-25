---
name: git-workflow-and-versioning
description: "Thin, testable slices with one atomic conventional commit each, on short branches"
---

# Git Workflow & Versioning

## Slices
1. Each slice delivers something that can be tested on its own, tests passing.
2. One commit per slice. Split a slice that goes past about 50 changed lines.
3. Rolling back a slice never breaks the previous ones.
4. Slice vertically (schema, then endpoint, then screen of one feature), not a whole layer at a time.

## Commits (Conventional Commits)
```
feat: add login endpoint
fix: handle null user in profile
refactor: extract auth middleware
test: add migration up/down test
docs: update README setup steps
```
- One commit is one logical change, with the message in the imperative ("add", not "added").
- A commit breaks the build only when it is a marked work in progress.

## Branches
- Short branches (`feat/`, `fix/`, `refactor/` + description), under 2 days, small PRs into `main`.
- Never force-push a shared branch.
