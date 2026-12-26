# OpenCode 2.x

OpenCode 2 gets the Pantheon **plugin**: host-native tools, hooks, and a
native TUI surface. This page covers what a user sees. The plugin contract,
tool-by-tool registration, and the delegation matrix are in
[Architecture](ARCHITECTURE.md); supported hosts and evidence are in
[Compatibility](COMPATIBILITY.md).

## The host gate

The plugin reads the host version at load and fails the load below `2.0.0` with
an explicit message; there is no binary probe, no `OPENCODE_VERSION` pin, and no
install-time decision to make — the host either loads the plugin or reports the
refusal. The exact check, and the retired variables, are in
[Compatibility](COMPATIBILITY.md#the-host-gate). One plugin entry is registered.

## Tools

The plugin registers its **native TypeScript toolset** through `ctx.tool.transform()`
with zero external Python dependency, automatically available in any workspace via
`opencode plugin add pantheon-opencode` (check the live inventory in `/pantheon-settings`
→ **About**):

- **Memory, context & federation:** `memory_store`, `memory_recall`, `memory_search`,
  `memory_forget`, `memory_list`, `memory_stats`, `context_save`, and `context_get` — FTS5-backed persistence under `.pantheon/`
  that automatically shares the main repository root across linked git worktrees
  (override with `PANTHEON_ISOLATE_WORKTREE_MEMORY=1`), plus optional read-only multi-repo
  federation (`PANTHEON_FEDERATED_REPOS` / `~/.pantheon/federation.json`).
- **Structural codemap & AST rewriting:** `code_index`, `code_query`, `code_neighbors`,
  `ast_search`, and `ast_rewrite` — symbol/relation graph with automatic orphan pruning
  plus comment-aware AST matching/rewriting (`$VAR` / `$$$ARGS`) confined to workspace bounds.
- **Mechanical gates, atomic steps & agent forge:** `pantheon_step_ledger` (`init_step`,
  `record_reproduction`, `record_mutation`, `record_verification`, `rollback_step`,
  `complete_step`, `status` with isolated temp-index git checkpoints and bugfix `RED` gates,
  plus `dependsOn` prerequisites — see [Step dependencies](#step-dependencies-and-readiness);
  and `merge_ephemeral` to land a preserved worker branch behind a single-use token — see
  [Ephemeral branch merge](#ephemeral-branch-merge)),
  `pantheon_review_verdict` (typed `@themis` verdict + bounded `ctx.session.synthetic` remediation),
  `pantheon_deepwork`, `pantheon_agent_forge` (including `detect_stack`), and `pantheon_skill_search`.
- **Pull request feedback:** `pantheon_pr_feedback` reads the failing checks and open comments of a
  GitHub pull request through your own `gh` login and says which agent fixes each part. It cuts each
  log to the lines that explain the failure, keeps comments from outside the repository apart, and
  only reads. Pushing and replying still wait for your yes.
- **Editing, LSP diagnostics, telemetry & routing:** `hashline_edit` (workspace-confined
  relative paths + post-edit TypeScript/Pyright/stdio + pooled TCP LSP proxy via `PANTHEON_LSP_TCP_ENDPOINTS`),
  `todowrite`/`todoread`, and `pantheon_cost`.
  `shell` is the host's own tool: Pantheon does not replace it. `hashline_edit` and
  `ast_rewrite` ask the host for `edit` permission before writing, like the native `edit`.
- **Worktrees & commands:** each parallel worker runs in its own git worktree in `<project-parent>/.pantheon-worktrees/<repo>/<task>`, plus **7 server slash commands**
  and **4 interactive TUI commands** (`/pantheon-cockpit`, `/pantheon-artifacts`,
  `/pantheon-todo`, `/pantheon-settings`).
- **Host-conditional tools:** `vision_describe` when the host exposes its model catalog,
  and `pantheon_bounded_read` when the host exposes its permission and session APIs
  (root Zeus sessions only).

## Step dependencies and readiness

A step may declare prerequisites with `dependsOn`:

```json
{
  "action": "init_step",
  "stepKey": "b-tests",
  "objective": "Add the ledger dependency tests",
  "agent": "brontes",
  "dependsOn": ["a-schema"]
}
```

- **Validation is mechanical.** Unknown keys (`dependency_not_found`, naming every
  offending key), self-dependencies (`self_dependency`), and cycles
  (`cycle_detected` with the canonical path, e.g. `a -> c -> b -> a`) are refused;
  duplicates are deduped. A dangling dependency is never silently dropped.
- **States.** `init_step` stores `pending` when any dependency is not `done`, and
  `in_progress` otherwise — so steps without `dependsOn` behave exactly as before.
  A `pending` step becomes `in_progress` when `execute_step`/`spawn_ephemeral`
  launches it. Only a **cascade-invalidated** step (`cascadeReason` set) is hard
  blocked; a reflex-escalation `blocked` step stays retryable, and
  `unblock_step` is the explicit recovery (it refuses until every declared
  dependency is `done` again).
- **Readiness.** `ready(k) = state(k) === 'pending' && dependsOn(k).length > 0 &&
  every dependency is done`. Completing the last dependency emits `step:unlocked`
  for each newly-ready dependent, and `status` returns
  `graph: { waves, cycles, ready, unmet, dangling, unplaced }` — `waves` are the
  parallel launch levels (`[[a], [b, c]]` for two independent branches), while
  `unplaced` names the steps that can never launch (cyclic or dangling
  dependency). A dangling dependency is never scheduled into a wave.
- **Refusals.** `execute_step`/`spawn_ephemeral` refuse with `dependencies_unmet`
  (`unmet: [...]`) or `step_blocked` (`blockedBy`) and create no sub-session. The
  gate is re-evaluated inside the same lock acquisition that flips the state, so a
  cascade landing in between cannot be defeated by timing. `complete_step` also
  refuses (`dependencies_unmet`) while a declared dependency is not `done` — a
  passing verification never lifts a cascade block.
- **Rollback cascade.** `rollback_step` refuses (`dependents_done`, with
  `treeUntouched: true`) while a transitive dependent is `done`; the refusal is
  decided under the lock **before** any Git restore, so it is a no-op. A late
  refusal after the restore restores the pre-rollback tree it captured and returns
  it as `restoredTree`. `cascade: true` blocks dependents with `blockedBy` + an
  explicit `cascadeReason`, emits `step:blocked`, and returns the invalidated
  `receiptId`s. The reflex-escalation path applies the same cascade.
- **Verification counters.** `verificationAttempts` counts every
  `record_verification`; `verificationFailures` counts the non-zero exits, so
  `retries = verificationFailures` (a first-try success is `1 / 0`).
- **Orchestration cost.** A step carries `hops` — the child-session dispatches
  the ledger performed for it: `execute_step` and `spawn_ephemeral` each add 1
  (the **initial dispatch counts as 1**), extra turns inside the same sub-session
  add nothing, and a caller recording mutations by hand starts at `0`.
  Delegations a worker performs inside its own session are invisible to the
  ledger and therefore uncounted. `tokensIn`/`tokensOut` are the usage the host
  reports on the dispatch's messages (`tokens.input` / `tokens.output`); `null`
  means **the host did not report usage**, never "zero cost", and a dispatch that
  reports nothing leaves them `null` instead of approximating from message
  length. They cover the most recent dispatch (cumulative for a reused session),
  so a re-dispatch replaces the figures while `hops` keeps counting.
  `status` returns `orchestration: { hops, tokensIn, tokensOut,
  stepsReportingTokens }`; the headless cockpit snapshot carries `hops` per step
  plus the hop rollup, but no token keys — its S5-5 redaction contract forbids
  `cost`/`token` keys in the served JSON.
- **Recovery from a dangling or self-referential edge.** A ledger that was
  restored, hand-edited, or partially written can leave a step whose `dependsOn`
  points at a deleted key (or at itself). `status.graph.dangling` and
  `status.graph.unplaced` name it, and `execute_step`, `complete_step`, and
  `unblock_step` all refuse with `dependencies_unmet`. Re-running `init_step` for
  that `stepKey` is the working escape hatch, but it **destroys the step's
  runtime state**: `mutatedFiles`, `lastMutationAt`/`lastVerifiedAt`,
  `verificationCommand`/`verificationExitCode`,
  `verificationAttempts`/`verificationFailures`, `receiptId`, `baselineTree`, and
  the `reproduction*` fields are all reset (and the Git baseline is re-captured
  from the current tree), so the step must be re-mutated and re-verified. If the
  entry must be preserved, repair the offending `dependsOn` edge in
  `.pantheon/ledger/step-ledger.json` instead.
- **Checkpoints never carry runtime state.** `captureGitCheckpoint` writes a
  temporary-index tree and drops `.pantheon/` before `write-tree`;
  `restoreGitCheckpoint` drops it from the index before `checkout-index`, so even a
  checkpoint written by an older version cannot roll back the ledger, board,
  memory DB, or deepwork state. Nothing legitimately needs `.pantheon/` inside a
  checkpoint: the ledger drives the rollback itself, and board/memory/deepwork are
  append-only runtime records. Checkpoints from before this exclusion can be
  repaired in place with `pantheon_step_ledger(action="scrub_checkpoints")`
  (`dryRun: true` reports first): each referenced tree is rewritten without
  `.pantheon/`, the ledger's `baselineTree` is updated, and the old tree becomes
  unreachable for Git's normal expiry to reclaim.
- **Every baseline is anchored, so GC cannot eat it.** `init_step` wraps the
  baseline tree in a parentless commit and points
  `refs/pantheon/step-baselines/<key>-<hash>` at it (`baselineRef` on the entry),
  which makes checkpoints reachable and — for the first time — enumerable
  (`git for-each-ref refs/pantheon/step-baselines`). The `<hash>` suffix keeps the
  mapping injective for keys that sanitize alike (`auth:1` vs `auth_1`). A plain
  tree is a dangling object that Git's default two-week expiry silently deletes,
  which would make a later rollback impossible. Do **not** run
  `git gc --prune=now` to clean up after a scrub: it also deletes any baseline that
  has not been anchored yet. Normal `git gc` is safe. Legacy entries (created
  before anchoring) get their ref on the next `scrub_checkpoints`, which is their
  migration path; `rollback_step` reports `baseline_missing` (with the tree SHA and
  the ref, when known) instead of silently restoring nothing. Anchored refs are
  **permanent**: nothing prunes them, there is one per step key, and they are
  retained forever (a future `prune` action could drop refs for removed steps —
  not implemented). `git push --mirror` transfers `refs/pantheon/*` to the
  destination, so a mirror clone/fetch carries the step keys with it; a normal
  `git push`/`push --all` does not.
- **Concurrency.** The ledger is a single JSON file, so every mutation goes through
  `updateStepLedger`: a lock file `.pantheon/ledger/.step-ledger.lock` holding a
  unique `<pid>:<uuid>` owner token, acquired with `open(..., 'wx')`. A stale lock
  (> 2 s) is moved to a quarantine path and only removed when its token matches
  what was observed — a breaker can never delete a live writer's lock, and release
  re-checks the token too. Waits are bounded (4 s) with an actionable error naming
  the lock path and the `rm -f` recovery; a lock owned by the current process fails
  fast as re-entrant misuse. Writes go to `*.tmp.<pid>` + `renameSync`, orphan
  temp files older than 60 s are swept, and a corrupt ledger is quarantined as
  `step-ledger.json.corrupt.<ts>` instead of being overwritten with an empty store.

## Worker isolation, review and automatic rollback

- **Isolation.** A `spawn_ephemeral` worker is a child session, and OpenCode
  always creates a child in its parent's directory. Pantheon moves it into the
  worktree with `ctx.session.move` before the first prompt, and aborts the run if
  the host refuses. The result says `isolation: "enforced"`, or `"advisory"` on a
  host without `move`, where the worktree is only a prompt instruction.
- **Review.** `verify_ephemeral` (and `autoVerify`) reads the verifier's answer
  from `ctx.session.context`. No readable verdict means `BLOCK`, never an
  approval. A cut diff is labelled, with the command to read the rest.
- **Automatic rollback.** A baseline covers the whole tree, so after repeated
  failed verifications it is restored only when `record_mutation` accounts for
  every file changed since. Otherwise the step is `blocked`, nothing is touched
  and `rollback.files` lists the others. `autoRollback: true` always restores and
  `false` never does. The replaced tree stays in `rollback.preRollbackTree`.

## Ephemeral branch merge

`spawn_ephemeral` preserves a worker's edits on `pantheon/eph/<stepKey>` and
records `ephemeral.branch` + `ephemeral.baseHead` on the ledger entry (plus
`baseHead` in the tool result). `pantheon_step_ledger(action="merge_ephemeral")`
is the only supported way to land that branch:

```json
{ "action": "merge_ephemeral", "stepKey": "a-schema", "mode": "preview" }
```

- **Two steps, one token.** `mode:"preview"` returns
  `MERGE-<sha256(stepKey|branch|baseHead|branchSha|headNow|diffDigest)[:12]>`,
  valid for 10 minutes. `mode:"apply"`/`"discard"` require it as `confirmToken`.
  It is bound to the exact branch **commit** (`branchSha`), its content and HEAD,
  so a force-push — even one that rewrites the commit without changing the patch —
  or any new commit on either side makes it unusable (`confirm_token_required`,
  with `already_used` / `expired` / `stale` / `missing` in the message). It is a
  **two-phase confirmation, not an authorization**: it proves a preview of this
  exact commit happened, nothing more. Single-use means an *attempted mutation*
  burns it (including one that then fails); pure pre-flight refusals happen before
  the burn, so they leave it usable. Tokens live **in process memory only** — a
  restarted host cannot replay or recover one, and must `preview` again.
- **An approved review is required.** `verify_ephemeral` (and `autoVerify`)
  records its verdict on the step with the exact commit it read. `apply` refuses
  with `review_required` when the branch was never reviewed, was blocked, or
  changed after the review. `allowUnreviewed: true` skips this when the user asks
  for it, and the step keeps `ephemeral.mergedUnreviewed: true`.
- **The checks run again on the merged files.** `apply` repeats the verification command
  the step recorded, plus those of the slices already merged on the same base, for up to
  2 minutes in total. When one fails the merge is undone before any commit, the branch
  stays, and `check_failed` carries the command and the end of its output. Only a plain
  call to a known test, lint or type runner is repeated; anything else, a tool that is
  not installed or a run that takes too long is reported in `check` and undoes nothing.
  `PANTHEON_MERGE_CHECK` turns this off or names the one command to run, and
  `allowFailedCheck: true` keeps a failing merge when the user asks for it.
- **Preview never touches your checkout.** The trial merge runs through
  `git merge-tree --write-tree --name-only` (git ≥ 2.38); older git merges inside
  a disposable worktree at
  `<project-parent>/.pantheon-worktrees/<repo>/merge-preview-<stepKey>` that is
  removed afterwards. A preview returns `treeUntouched: true` after comparing
  HEAD and `git status` before/after, plus `mergeTree`, `changes`, `conflicts`,
  `blockers`, and `readyToApply`. The token is minted *before* the preview attempt,
  so a branch whose merge cannot even be rehearsed (`preview_failed`) can still be
  `discard`ed instead of becoming undeletable.
- **Preview reports, `apply` refuses.** Preview deliberately keeps working on a
  drifted, dirty, already-conflicting or merge-in-progress tree so the token is
  always obtainable; `readyToApply: false` and `blockers` name exactly what an
  `apply` would refuse with.
- **Refusals, all before the first mutation** (`treeUntouched` / `noOp: true`):
  `not_a_git_repository`, `detached_head`, `step_not_found`, `missing_branch`,
  `branch_missing`, `missing_base_head`, `unknown_base_head`,
  `ambiguous_branch` (the short name resolves to a tag or another ref instead of
  `refs/heads/<branch>` — see below),
  `status_unavailable` / `diff_unavailable` / `drift_unavailable` (git could not
  answer, so the gate refuses rather than reading "unknown" as "clean"),
  `merge_in_progress` (a merge this gate did not start is in progress),
  `dirty_index` (staged changes are never an `allowDirty` case — see below),
  `worktree_dirty` (without `allowDirty: true`), `head_drift` (HEAD moved past
  `ephemeral.baseHead`: the Themis verdict no longer covers that tree),
  `lease_conflict` (`{file, holder, source: 'dirty' | 'lease' | 'branch'}`),
  `nothing_to_merge`, `merge_conflict`, `review_required`, `merge_busy` (another merge holds the
  mutation lock), `lock_lost` (this writer was evicted mid-window),
  `head_changed` / `worktree_changed` (a writer moved the
  checkout while this apply queued for the lock).
  `unsupported_option` is returned for `cascade: true`: `merge_ephemeral` is not a
  rollback, and silently accepting a flag that changes nothing would be a lie.
- **The branch is addressed by full ref *and* by the reviewed sha.**
  `ephemeral.branch` is a plain `pantheon/eph/*` name, but every differential call
  (`diff`, `rev-list`, `merge-tree`) uses `refs/heads/<branch>`, and
  `git merge --squash` is pinned to the **sha that was resolved and reviewed**
  (`branchSha`), not to the ref. `baseHead` is resolved once to a sha too. A
  same-named tag or `refs/pantheon/...` ref cannot be merged in place of the
  reviewed branch (refused up front as `ambiguous_branch`), and a force-push
  inside the merge window cannot change what lands. The landed commit is recorded
  as `ephemeral.mergedSha` for audit.
- **Overlap sources.** `dirty` is a local edit to a file the branch rewrites;
  `branch` is a second live `pantheon/eph/*` branch (no `ephemeral.mergedAt`)
  whose own diff overlaps; `lease` is another session's active
  `ownedFiles`/`forbiddenFiles` claim, read through the real `listActiveLeases()`
  accessor with the caller's own lease excluded. **`lease` cannot fire in
  production today**: nothing in `src/` installs the `globalThis.__pantheonFileLeases`
  hook that `init_step`/`spawn_ephemeral` look for (only tests do, with a
  different signature than `acquireFileLease(sessionID, lease)`), so the live
  sources are `dirty` and `branch`. It stays as defence-in-depth until the launch
  path is wired to `acquireFileLease` — its own task, because it changes
  merge outcomes.
- **Try before you touch.** The merge is validated with `git merge-tree` before
  any git command mutates the checkout, so a conflict is a refusal with an
  untouched tree.
- **Apply leaves changes unstaged** (`commit: true` opts into a commit that honours
  your hooks). After the squash: a pre-merge checkpoint is captured, the squash is
  unstaged with `git reset`, `ephemeral.mergedAt`/`mergeTree`/`mergedSha` are
  written back,
  `step:merge` is emitted, and a `[done]` board slot announces the merge. The
  branch is **kept**; only `mode:"discard"` deletes it (and records
  `ephemeral.discardedAt`). If the ledger write fails *after* the squash, the
  result is still `ok: true` with `metadataRecorded: false` + `metadataError`: the
  merge landed, only the bookkeeping is missing. There is no metadata-only action,
  so the hint spells out the manual repair (`steps[...].ephemeral.*` in
  `.pantheon/ledger/step-ledger.json`) and says explicitly **not** to re-run
  `apply`, which would merge again.
- **One mutation window per checkout, and it is safe to hold for seconds.** The
  checkpoint, the squash (including your `commit: true` pre-commit hooks), the
  recovery and the ledger write run under `.pantheon/.ephemeral-merge.lock`. It is
  **not** the ledger lock: that one breaks a lock older than 2 s, which for a
  multi-second merge would let a peer steal a live window and then erase its
  content. Instead the merge lock (1) breaks on **liveness** — a dead owner pid is
  reclaimed immediately, (2) tolerates 10 minutes before any age-based break and
  applies that age to ownerless locks too (a crash between `open('wx')` and the
  token write leaves zero bytes; without this the checkout would answer
  `merge_busy` forever), (3) refreshes its mtime every second while held, so the
  age rule can only ever fire for a writer that stopped refreshing, and
  (4) re-verifies ownership before the squash and again before the ledger write.
  So: a second apply waits up
  to 1.5 s and then gets `merge_busy` (or `worktree_changed`/`head_changed` if it
  acquires after the first finished), touching nothing either way; a writer whose
  lock was taken mid-window aborts with `lock_lost` and does **not** write the
  ledger, instead of reporting a success it does not own. Cross-process behaviour
  is covered by a two-process test, not just an in-process seam.
- **Never a half-merged tree.** Every failure after the first mutation runs the
  same recovery: `git reset --merge` to drop unmerged index entries and conflict
  markers, then a restore of the pre-merge checkpoint when the tree still differs.
  `treeRestored` is only ever `true` after a verified comparison. A `MERGE_HEAD`
  that this call did not create is **never aborted** — it is reported
  (`foreignMergeDetected`) and left exactly as found; `apply` additionally refuses
  such a checkout up front. A restore covers tracked files plus non-ignored
  untracked files (the checkpoint uses `--exclude-standard`), so a `.gitignore`d
  file the aborted merge created survives: that limitation is stated in
  `recovery.restoreLimitation` rather than hidden.
- **Post-mutation outcomes.** A surviving `MERGE_HEAD`/`MERGE_MSG` after a
  successful squash is reported as `merge_state_left_behind` (`ok: false`,
  `treeUntouched: false`, with `mergeTree`/`mergedAt`/`unstaged` still describing
  what landed); `commit: true` that a user hook rejects is undone the same way
  (`commit_failed` + `recovery`). No post-mutation payload ever claims
  `treeUntouched: true`.
- **Why staged changes are refused outright.** `git merge --squash` will not run
  with a dirty index, and `git reset --merge` discards staged content
  irrecoverably — so an index with staged entries cannot be restored exactly. The
  gate refuses instead of pretending it can compensate.

## Per-agent MCP permissions

**Pantheon writes no MCP permission rules.** An agent file carries an `mcp_tools`
allowlist and a `permission:` block, and neither is copied into your OpenCode
config — nothing in the package reads an agent file to generate config. On
OpenCode 2.x the host evaluates a `permissions` rule whose action is
`<server>_*` (or `<server>_<tool>`) with effect `deny`/`allow`. The legacy
`permission.mcp.<server>` key is not an action the host evaluates, and `ask` is
not expressible for MCP on that host — it hides the tool instead of prompting.

The retired installer derived those rules from `mcp_tools`: a `deny` baseline per
bundled server, `allow` for a server listed as all, per-tool `allow` for named
tools, and no rule at all for `ask`. It also seeded default grants only when the
config had no native `permissions` array, so an existing array stayed
authoritative. That generation is gone. Write the rules you want into your
config; the agent-file allowlist is documentation of intent, and an unlisted
tool is closed only if your config closes it.

Deny-by-default, the entrypoints, and custom-server setup are in [MCP](MCP.md).

Pantheon's MCP servers are local stdio processes, so the host's remote-server
connection pooling does not apply to them: since OpenCode 2.5.0 the host shares
one connection per **remote** server across all open directories, and
`pool: false` on such a server opts it out in favour of one connection per
directory.

## Sidebar team block

The native sidebar shows the Pantheon version and preset, then **Context** (tokens used, window, spent, last answer, cache), **Team** and **Tasks**. Every block opens something when clicked.

**Team** covers the whole tree of child sessions:

- one row per live subagent, with its time and cost. The ones waiting for you say so and come first. A click opens the subagent's session;
- the finished and failed ones become one line with two counts. A click opens the full history (the `pantheon.dispatch` panel below).

The block is omitted when the session has no subagent. It is added with `append` claims, so the native prompt footer keeps its own line, and Pantheon only adds the preset and the number of active subagents to it while some are running.

![Pantheon sidebar](assets/screens/terminal-sidebar.png)

## Subagent history panel

`pantheon.dispatch` is a full-width view in the host's `session.panel` slot, drawn from the same data as the sidebar block, so a subagent is never listed twice. (The standalone `/dispatch` command was consolidated into `/pantheon-cockpit`.)

The header counts running, finished and failed subagents and adds up the cost. Each row is one subagent, running first and then by most recent activity. The detail pane shows the title or description it was opened with, its model, input, output, reasoning and cache tokens, why it was opened, and its parent. `—` means that OpenCode did not report the value.

The reason comes from a `[council]`, `[plan]`, `[review]`, `[ephemeral]`, `[team]` or `[discovery]` prefix on the description, and otherwise from the agent (`athena` plans, `themis` reviews, `apollo` explores). `council` is never guessed from an agent.

Panels with 72 columns or more put the detail beside the list, and narrower ones put it below. Keys: `k`/`up`, `j`/`down`, `home`, `end`, `pageup`, `pagedown`, `enter`, `f` for full screen, `escape`/`q`. They work only while the panel has focus.

The panel reads only what OpenCode already has in memory: no session sync, no message list, no HTTP. It needs an open session.

## Plan before approval

When you ask for a plan or start `/pantheon-deepwork`, Athena returns the full
plan to Zeus, who displays it in the main conversation before asking for
approval. The approval prompt never points to a plan hidden in a child agent's
conversation. The prompt is the host's `question` tool, which OpenCode Desktop
renders natively — Pantheon asks through that tool rather than drawing its own
dialog, so the same approval shows up in the TUI and in the desktop window.

<!-- media: opencode-v2-plan-approval
     alt: "Plan-approval turn: the full plan rendered in the main conversation above the approval question"
     source: docs/assets/tui/plan-approval.gif (recorded from docs/assets/tui/plan-approval.tape)
     status: pending — no image committed; the fenced sketch below is illustrative
-->

<!-- illustrative, not a screenshot; real capture pending -->

```text
Zeus · teampro

  ## Plan: MCP permission audit

  1. Read every agent allowlist in src/agents/*.md
  2. Compare it with the permission rules declared for the same tools in agent frontmatter
  3. Report drift and update docs/MCP.md where a rule is undocumented
  4. Verify with npm run test:node and npm run docs:lint

  Files: docs/MCP.md, src/agents/*.md, scripts/install/*.mjs
  Risks: an `ask` rule cannot be expressed for MCP on this host

  Approve this plan? (yes / no)
```

*Illustrative layout — not a screenshot.* The plan is printed in the main
conversation before the question, so approval never refers to a child's view.

*OpenCode 2.x · pantheon-opencode 2.2.0*

## Context pruning

The `compaction` hook performs dynamic context pruning on the
provider-bound message array immediately before summarization, so old tool
output is not re-summarized into permanent context.

- It rewrites tool parts only.
- An invocation repeated with the same tool name and normalized arguments keeps
  its most recent result verbatim; every earlier successful body becomes a
  `[pantheon-prune:v1 …]` placeholder.
- Error results are never rewritten. A group is pruned only when its newest
  invocation carries a successful result.
- Arguments of failed calls are blanked after two turns while the error text
  stays visible.
- The last four turns and a protected tool list (`subagent`, `task`, `skill`)
  are never touched.
- The marker makes a second pass a no-op, and a pass estimated below 200 tokens
  does nothing.

The hook log records savings for changed passes and the first occurrence of
each fixed no-op reason (`no-candidates` or `below-threshold`) per session and
hook site. These entries contain counts and estimated tokens only; tool content
and arguments are not logged.

The array is mutated in place: no message is deleted or reordered, `system` is
untouched, and an unexpected shape fails open without throwing. The same engine
is available per request only when the plugin entry sets
`options.context_pruner.enabled` to `true` (default `false`), because
per-request pruning invalidates the provider prompt cache. `keepTurns`,
`purgeAfterTurns`, `protectedTools`, `minSavingsTokens`, and `charsPerToken`
tune it.

The host writes the entry in its object form when you register with
`opencode plugin add` (`{ "package": …, "options": { … } }`); see
[Installation](INSTALLATION.md#how-the-host-discovers-a-plugin) for that shape.
That object is the place to put `context_pruner` — a bare-string entry leaves
the host with no options at all. `enabled` defaults to `false`.

Command output reaches the model without colors, overwritten progress and the lines of passing
tests. Set `options.lean_results` to `false` to get every line.

`options.review` says who looks at a change that touches stored data, an API, access or secrets
before the answer: `self` (the default) has Zeus read it once more, `themis` sends it to the reviewer.

The same object takes `read_tags`. `hashline_edit` needs a short ref on every line of a
`read` result, and those refs make a file about 16% longer for the model. With `auto`
(the default) they appear in a session from its first `hashline_edit` call on; `always`
adds them to every read, and `off` never does.

### Reserve models

`fallback_models`, in the same object, lists the models a session may go on with when its
own fails. It is off until you write it, because another model is another bill.

```json
{
  "package": "pantheon-opencode",
  "options": {
    "fallback_models": {
      "zeus": ["provider-b/large", { "model": "provider-c/large", "variant": "high" }],
      "iris": [],
      "*": ["provider-b/small"]
    }
  }
}
```

The names above are examples. A plain list serves every agent; `*` serves the agents without a list, and an
empty list leaves that agent without a reserve.

- **When it switches:** at once when the provider is out of quota, refuses the account or
  asks for a wait over 30 seconds, and after one more try when it is busy or down. An
  invalid request, a full context or a content filter never switches the model.
- **Which one:** the first of your list that OpenCode can call now, leaving providers that
  just failed for last. When none is left, OpenCode's own retry decides as before.
- **What you see:** OpenCode marks the change in the conversation, and the Team board gets
  an alert with the reason. `PANTHEON_MAX_MISSION_COST_USD` still applies.
- **Going back:** after 30 minutes the session returns to its first model at the end of a
  turn that worked, unless you picked another one meanwhile.

Memory retrieval
uses the `pantheon-memory` MCP only when an agent explicitly calls
`memory_search`; see [Memory](MEMORY.md#recall-and-compaction-policy).

## Session goals

Pantheon has no goal tools of its own. Use OpenCode's `/goal <objective>`; see
[Working until a goal is met](#working-until-a-goal-is-met). Goals saved by an earlier
version stay in `.pantheon/` and can be read through the
[MCP server](MEMORY.md#manual-session-goals).

## Task-result guard

The `execute.after` chain runs `task-result-guard` → `context-sandbox` →
`read-enhancer`. The guard intercepts native child-session dispatch where the
child returns an empty or missing result. Instead of surfacing a silent
`completed` with no payload, it raises an explicit error. This catches the
common free-tier failure mode where a child exceeds the uncached-prefill token
budget and returns nothing.

Since OpenCode 2.3, `subagent` always runs in the background. The call returns a
`sessionID` at once, and the parent receives a `<background-result>` message when
the child goes idle. There is no synchronous mode, so wait for that message
instead of polling. Pass the `sessionID` to a new `subagent` call to continue the
same child with its context. Do not claim deterministic fan-in or job recovery
without an exposed, verified mechanism.

## Artifacts on the host

`experimental.artifacts: true` in `opencode.json` turns on the host's artifact
provider. The host then stores a published bundle (HTML and static files, entry
`index.html` or `index.md`, or a single-page app rooted at `index.html`) and
serves it from its own `view` route; the provider list and the published set are
queried per location.

Pantheon does not call that API and does not depend on the flag: the plugin
registers no artifact handler, so nothing changes in this package whether it is
on or off. What the flag adds is the host's own publishing and serving layer for
what the `artifact-management` skill tells agents to author under
`.pantheon/deepwork/`, `.pantheon/reports/`, and `docs/adr/` — authoring paths
stay the authoring contract, and serving is the host's business.

## Headless cockpit (opt-in, loopback only)

A VPS has no terminal sidebar. Set `PANTHEON_COCKPIT=1` (optionally
`PANTHEON_COCKPIT_PORT`, default `4747`) to start a read-only HTTP surface on
loopback, then reach it through an SSH tunnel:

```bash
ssh -N -L 4747:127.0.0.1:4747 you@vps.example.com
curl -s http://127.0.0.1:4747/healthz
curl -s http://127.0.0.1:4747/
```

**This is not the TUI snapshot.** The response is the versioned
`pantheon.cockpit.v1` envelope (`kind: "headless"`, `parity:
"not-tui-snapshot"`), reduced from on-disk artifacts only — the step ledger with
S1 readiness and the persisted board. Live children, bus events, session
titles, and cost/token counters require a running host and are absent. A
corrupt ledger surfaces as `stepsCorrupt: true` rather than an empty step list,
and a GET never quarantines or rewrites it.

The surface is `GET`/`HEAD` only, sends no CORS headers, rejects a non-loopback
`Host` with `421`, and by default omits all agent-authored free text —
objectives, cascade reasons, board goals/workstreams and message bodies — plus
session ids, file lists, and command lines; only lengths of the free text
remain. `?full=1` returns those fields verbatim. Bind to loopback only; a
non-loopback `PANTHEON_COCKPIT_HOST` is a fatal startup error.
`PANTHEON_COCKPIT_TOKEN` optionally requires the `x-pantheon-cockpit-token`
header (defence-in-depth, not the boundary). `/healthz` exposes a short
`workspaceId` (basename + short hash, never the absolute path) so a tunnel can
be checked. Full enable/tunnel/multi-process/threat-model notes are in
[Platforms](PLATFORMS.md#headless-cockpit-on-a-vps-ssh-tunnel).

## Scripted runs

Two host flags matter to scripted runs, and to nothing in the runtime path:

- `opencode run --archived` (host ≥ 2.2.6) creates the session archived so it
  stays out of session lists. Pantheon's bench harness (`bench/lib/runner.mjs`)
  passes it, because that harness spawns throwaway sessions into the shared
  `opencode.db` and they are noise once measured. It is a maintainer/CI tool, not
  a user-facing path.
- `opencode run -w` / `--worktree [=name]` starts the run in a new git worktree.
  Pantheon does not use it. Worktrees are the plugin's own concern
  (`ctx.worktree.transform`, `<project-parent>/.pantheon-worktrees/<repo>/<task>`), and a scripted
  run that quietly opened a second checkout would move the paths, ledger, and
  memory root its own checks assert on.

Neither flag appears in a user-facing Pantheon code path.

## Host context caps and compaction

- **Host context caps / auto-compaction defaults (v2.6.0):** the host applies
  provider context caps with automatic compaction around the reported
  defaults — Claude **432k** context / auto-compact near **367.2k**, and OpenAI
  **GPT-6.1+** **500k** / **272k**. These are host defaults, not Pantheon
  settings; Pantheon never replaces the host compaction summary.
- **Opt-out flags:** disable the host caps per provider with
  `-opencode.provider.claude-context-caps` (Claude) or
  `-opencode.provider.openai-context-caps` (OpenAI).
- **`limit.context`:** Pantheon's Sidebar Context gauge and Cockpit read the
  window from host/model metadata (`model.limit.context`, via the host model
  catalog) rather than a hardcoded window constant. When the limit is unknown,
  the gauge omits the percentage/limit instead of inventing one.
- **Idle/Fold compaction payloads:** `session.hook("compaction")` accepts both
  id carriers (`sessionID` and `session.id`), validates `messages`/`system`
  before mutating, preserves the existing context injection for known shapes,
  and is a **total no-op** on unknown Fold/idle shapes (no prune, no inject, no
  throw). Malformed `messages` or object `system` values are never mutated.
- **Manual host 2.6.0 gate:** the real hook payload must be re-measured on
  OpenCode v2.6.0 before claiming measured support. Enable the shape-only
  canary with `PANTHEON_COMPACTION_CANARY=1`; it appends one
  `[compaction-canary]` line (payload keys, id-carrier types, channel kinds and
  lengths — never values or secrets) to `.pantheon/logs/hooks.log`. It is
  inert by default (`0`/`false`/`off`/`no` also disable it).

## Host automations bridge

- **Feature-detected (OpenCode 2.4.1+ / 2.6.0):** Pantheon's
  `src/pantheon/host-automations-bridge.ts` bridges `.pantheon/schedules.json`
  entries to the host automation API (`ctx.experimental.automation`) only when
  `create`, `list` and `delete` are callable; `update` is optional and checked
  before use. On hosts without the API the bridge is a no-op: no store writes,
  no markers, no tool registered, no discovery log, and the
  schedules in the file do not run, because Pantheon has no scheduler of its own.
- **Explicit invocation (no silent automation):** plugin setup constructs the
  bridge I/O-free and registers the `pantheon_host_automations` tool (action
  `status` default, `sync`, or `import`) only when the host automation API is
  present. Setup never auto-syncs or auto-creates host automations. `status`
  reports capabilities/guidance without host calls, `sync` mirrors local
  schedules, `import` adopts host-managed automations. Reload/dispose clears
  the bridge and the tool; the discovery hint (`[host-automations]` in
  `.pantheon/logs/hooks.log`, methods only) is logged once per setup lifecycle
  and logs nothing on legacy hosts.
- **Workspace/directory scoping:** every host `list` and `create` carries
  `directory: <resolved workspace directory>`; listed `Info.directory` and
  `Info.projectID` are verified before update, delete, adoption or import, and
  matching/orphan sweep/import are filtered to the verified scope. When the
  host returns `Info.directory` (and `Info.projectID` on both sides), two
  worktrees or checkouts sharing a `projectID` never collide on
  `pantheon:<scheduleId>` or delete/adopt each other's jobs; when a listed
  `Info` omits those fields, the scoped `list({ directory })` query is the
  isolation boundary, so cross-worktree isolation then depends on the host
  honoring that query.
- **Mapping:** cron schedules map to host `cron` triggers with an explicit
  timezone — Pantheon resolves an unset schedule timezone to `UTC`, so the
  forwarded `tz` is `timezone ?? "UTC"`. `intervalMs` maps to host `every`
  duration triggers using the host `DurationString` grammar with millisecond
  precision (`1.5 seconds`, `500 millis`; no upward rounding to whole
  seconds), also carrying an explicit `tz` (`timezone ?? "UTC"`) to match the
  host's resolved `Info.tz` and keep hashes stable. Actions map only from
  explicit host-shaped payloads:
  `kind: "shell"` with `payload.command`, `kind: "code"` with
  `payload.code`/`args`, and `kind: "prompt"` with `payload.prompt` (optional
  `to`/`session`/`subagent`). Internal PantheonBus event triggers (`on`) and
  other action kinds are not bridged. The
  schedule id must match `^[A-Za-z0-9][A-Za-z0-9._-]*$` before a host name is
  built.
- **Idempotency:** host automations are named deterministically
  `pantheon:<scheduleId>`, and mirrored entries persist `hostAutomationId`,
  `hostAutomationHash` and `hostAutomationSyncedAt` in `schedules.json`.
  Re-syncing creates only missing automations, updates changed ones in place
  when host `update` exists (otherwise delete-then-create), adopts a lost
  marker by deterministic name, and removes duplicate host entries — repeated
  syncs never duplicate jobs. When `update` is absent and the listed host
  descriptor already matches local intent, the lost marker is adopted in place
  with no delete/create/update. The hash is computed from the actual listed
  host descriptor (normalized), so host drift is detected and restored on the
  next sync. Partial host failures return `status: "partial"` with an accurate
  `failed` count instead of a clean `synced`.
- **Deletion and orphans:** disabled mirrored entries (or entries whose action
  no longer maps) have their host automation deleted; re-enabling creates and
  remirrors it. After local entries are processed, in-scope host `pantheon:*`
  automations whose schedule id no longer exists locally are swept as
  `orphan`, so deleting an entry from `.pantheon/schedules.json` sticks and
  import does not resurrect it. Import adopts only active, in-scope `pantheon:*`
  entries (run `sync` after deleting local entries to sweep first). **Run
  `import` before the first `sync`:** sync treats the local store as
  authoritative, so syncing a fresh or empty `.pantheon/schedules.json` sweeps
  (deletes) pre-existing in-scope host `pantheon:*` automations that are not
  represented locally; `import` is what adopts them first.
- **Mirrored payloads & privacy:** mirrored `shell` command, `code` and
  `prompt` action payloads (plus optional timeout/target) are stored by the
  host automation service and are visible through the host `/automation`
  command/tools. Pantheon logs only the discovery hint method list — never
  payloads or secrets. Do not place secrets in mirrored payloads unless the
  host automation store is an acceptable place for them.
- **OpenCode runs the schedules, not Pantheon.** An entry runs once it is
  mirrored, which the `hostAutomationId` marker shows. One that was never synced
  is only a line in the file. Run `sync` after editing `schedules.json` by hand.
  Event triggers (`on`) that an earlier version accepted never ran; they stay in
  the file, and `sync` reports them as `unsupported-trigger`.
- **Timeout mapping:** an explicit `wallClockMs` on a Pantheon schedule is
  translated to the host action `timeout` duration string (for example
  `"90 seconds"`, or `"1.5 seconds"` for non-whole seconds), minimum 1 second.
  Shell actions are clamped to the host 2.6.0 foreground shell cap of 10
  minutes (600 seconds); OpenCode 2.6 no longer caps code automations at the
  old 30s default, so longer explicit code timeouts are preserved. Omitting
  `wallClockMs` leaves the host default in place — Pantheon never invents a
  timeout. The offline 2.4.1 schema predates the 2.6 `timeout` field, so this
  mapping is structural and verified against the 2.6.0 host in the manual gate
  below.
- **Import status/timezone:** host `status` `paused`/`done` automations are
  skipped (never imported as enabled); only `active` is adopted. A host-side
  paused automation stays paused on sync — the local entry is disabled/absent
  so the job does not fire anywhere, and the host owns re-enabling it. Timezone
  uses the trigger `tz` with fallback to `Info.tz`; a `cron` automation with no
  recoverable timezone is rejected (`missing-timezone`). The import summary's
  `failed` counter is reserved (malformed/foreign entries are reported in
  `skipped` entries with a reason).
- **`/automation` discovery:** the host owns the `/automation` command and its
  automation tools; Pantheon registers no conflicting slash command and only
  logs a discovery hint when the automation API is present.
- **Manual host 2.6.0 validation gate:** before claiming measured support,
  verify on a real OpenCode v2.6.0 host that `create`/`list`/`delete` (and
  `update` when wired) round-trip, that `directory` scoping and `Info.directory`/
  `projectID`/`status`/`tz` fields behave as documented, that the `update` and
  `timeout` fields (unconfirmed offline — the local 2.4.1 schema predates them)
  are accepted on the intended action payload, that fractional-second durations
  are accepted, and that `/automation` lists the mirrored jobs without duplicate
  scheduling.

## Image model and host media

Pasting an image is covered in [Work from images](guides/images.md). The model
that reads it is resolved in this order: `PANTHEON_VISION_MODEL`, `visionModel`
in the config file (project, then user), the active preset's `vision.model`,
automatic discovery in the host catalog, and the built-in default.
`PANTHEON_VISION_MODE` overrides the config `mode`. A pinned model that cannot
read images is dropped and the automatic choice takes over.

The credential is `PANTHEON_OPENCODE_API_KEY`, then `OPENCODE_API_KEY`, then the
login already made in OpenCode for that model's provider. With no usable model or
credential, `vision_describe` says so in its answer; it never invents a
description.

`generate_image`, `generate_video` and `experimental.generate.transcription`
belong to the host. Agents use them only when the session exposes them, and say
what was skipped when it does not. The host's own approval prompts still apply.

## Unsupported features

The plugin reports these gaps through `getUnsupportedFeatures()` (the seed in
`src/pantheon/unsupported.mjs`):

- Adapter scope choices: `legacy-hooks` (the hook surface of the removed V1
  plugin line), `catalog-transform`, `integration-transform`,
  `skill-transform`.
- Runtime observations: `host-version-unknown` appears when the host reports no
  version, which makes the `OpenCode >= 2.0.0` floor unverifiable for that run.
  The plugin still loads (the gate is advisory), but the reduction is named
  instead of being assumed to have passed.
- Host-domain gaps: `tool-ceiling` (no
  `message.updated` producer for the host-reported budget, so the
  `<tool_ceiling>` block is not injected), `todo-restore` (no todo API to
  snapshot across compaction), and `board-transitions` (the shared board is
  reachable through the injected board, but the writers — terminal audit,
  idle reports, dispatch mirror — lived in the removed generation's event hook
  and `pantheon-hooks.ts`).

Everything else the removed generation wired is here: the Zeus read guard, the
compaction context, vision history sanitization, the post-write formatter, and
the delegation audit trail (start/stop records joined on `delegation_id`).

`pantheon_bounded_read` applies the same code-root restriction as the
read guard: `src/`, `tests/` and `scripts/` are refused; docs, config, the
memory bank and `.pantheon/` remain readable.

### Working until a goal is met

Pantheon does not continue sessions on its own. Use OpenCode's own command:

- `/goal <objective>` starts it. After each turn, a review by the model decides
  whether the objective is met. If it is not, the session goes on.
- `/goal pause`, `/goal resume` and `/goal clear` control it.

It works with Pantheon loaded, checked on OpenCode 2.6.7. The command exists since
OpenCode 2.2.1.

The `goal_loop` plugin option, the `PANTHEON_TODO_ENFORCER` variable and their
settings rows were removed: they never continued a session on OpenCode 2.x. An old
`goal_loop` value is ignored; see [Upgrading](UPGRADING.md#the-goal-loop-is-gone-211).
