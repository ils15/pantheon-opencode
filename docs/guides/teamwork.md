# Put a team on it

`/pantheon-teamwork` takes one goal, splits it into parts that do not touch each other, and puts up to four agents on them at the same time.

```text
/pantheon-teamwork Translate the settings screens. Each screen in src/screens/settings/ is independent. Done when no text is left in the code and the tests pass.
```

See how Pantheon organized the work from setup to delivery in [the 3D Solar System](../gains/solar-system.md).

## What happens

1. **Questions first.** If the goal is unclear, you answer before anything starts.
2. **The plan.** Each part has an owner, its files and its proof. You approve it.
3. **The work.** Each agent works in [its own copy](../concepts/parallel.md) of the project.
4. **The review.** Whoever wrote a part does not approve it.
5. **The merge.** One part at a time, with the tests again after each one.

## Follow the team

In `/pantheon-cockpit`, the **Team** page shows who is doing what, for how long and at what cost.

![Team page of the dashboard](../assets/screens/terminal-team.png)

*Pantheon's screen, drawn with sample data.*

Press `t` to see the order between the parts, and `o` to open an agent's conversation.

## Good goals and bad goals

| Works well | Works badly |
|---|---|
| Twelve screens with the same change | One screen with twelve changes |
| Tests for modules that do not depend on each other | Rewriting the center of the system |
| A route and a screen, once the format between them is settled | A route and a screen, with the format still open |

If the goal has no parts that can run apart, Pantheon says so and uses one agent.

## Change how many work at once

The default is four. For fewer or more, set it before opening OpenCode:

```bash
export PANTHEON_MAX_WORKERS=2
```

More agents spend faster, and do not always finish earlier: someone still has to review and merge everything.

## Deepwork or team?

Both use the same kind of plan. Use [a project in phases](big-project.md) when one step depends on another. Use the team when the parts are independent.

## Review another agent’s work

Create the step with `init_step` and declare its files in `ownedFiles`. If another agent has committed changes on a local branch based on the current HEAD, register it from the integration checkout using this call to `pantheon_step_ledger`.

```json
{"action":"attach_ephemeral","stepKey":"scene","branch":"pantheon/eph/scene"}
```

Use the name `pantheon/eph/<stepKey>`. Optionally pass the expected full HEAD SHA as `baseHead`. Attachment clears previous approval. Run `verify_ephemeral` before merging.

For four approved branches sharing a baseline with disjoint files, start clean. For each branch run `merge_ephemeral` in `preview` then `apply` with the fresh token and `commit:false`. After the first branch, use `allowDirty:true` only if all local changes come from earlier applies. Test the combined changes and commit once. Record `record_mutation` and `record_verification` for each step and call `complete_step` before reusing its files.

## Integrate a batch (in development)

Start at a clean repository root. Choose 2–16 approved independent steps with disjoint files and the current HEAD as their base. Each step needs a repeatable check or a common command configured by the user in `PANTHEON_MERGE_CHECK`. Checks run in a temporary worktree where Git-ignored dependencies may be absent. Inspect the commands in the preview.

```json
{"action":"merge_ephemeral","mode":"preview","stepKeys":["scene","styles","ui","qa"]}
```

```json
{"action":"merge_ephemeral","mode":"apply","stepKeys":["scene","styles","ui","qa"],"confirmToken":"MERGE-…"}
```

Replace `MERGE-…` with the preview token and keep the step order. The token lasts ten minutes and one attempt. A changed base or review requires a fresh preview. Failed checks leave the integration checkout untouched. The batch writes a durable checkpoint before its fast-forward. If the applying process stops after the fast-forward, run `resume_mission` from that same destination checkout; it verifies the recorded commit, tree, check and step revisions before completing the steps. The Desktop resume button runs this recovery before clearing the pause, so pending steps cannot launch until reconciliation succeeds. If the destination diverged, the checkout differs, or evidence is malformed, Desktop resume stops with a manual recovery error and leaves the mission paused. The TUI resume key still changes mission state directly; use `resume_mission` there when recovering an interrupted batch. If HEAD is still the recorded base, recovery clears the pending checkpoint and requires a fresh preview. A crash can leave a disposable batch worktree registered in Git; recovery does not yet remove that leftover automatically.
