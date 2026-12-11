#!/usr/bin/env node
/**
 * unsupported.mjs — the SEED of V2 feature reductions, in plain ESM.
 *
 * WHY A SEPARATE PLAIN-`.mjs` MODULE: these strings must be readable by three
 * very different consumers, and only one of them can import TypeScript.
 *
 *   - `src/plugin.ts` (TypeScript) — owns the LIVE list, appending to it at
 *     runtime via `markUnsupported()` when a host API turns out to be missing,
 *     and exposes it through `getUnsupportedFeatures()`.
 *   - `scripts/doctor.mjs` — reports it in the health gate.
 *   - `scripts/install/capabilities.mjs` — builds the capability report from
 *     this seed and the registered-tool list `doctor` also consumes.
 *
 * The scripts are plain Node ESM and must stay that way, and `.mjs` is a
 * REPO-WIDE INVARIANT rather than a judgement about Node: `tsx` is a
 * devDependency only, and no plain-Node script in `scripts/` or `bin/` imports
 * a `.ts` module — every `.ts` path there is a string to copy, stat or read as
 * text (`scripts/install/capabilities.mjs`, `scripts/probe-pantheon-cost.mjs`,
 * `scripts/package-evidence.mjs`, `scripts/check-plugin-coverage.mjs`).
 * So a `.mjs` import is the only form all three consumers can share, and it
 * matches the existing `src/pantheon/presets.mjs` + `.d.mts` precedent.
 *
 * NOT the reason: type-stripping. `package.json#engines` admits Node >=26.3.0,
 * which defaults to unflagged type-stripping (it landed in 22.18.0), so that argument would not
 * have held on any admitted version. The live hazard is that `engines` is not
 * ENFORCED: a Node 20 user can run `doctor` and would get no type-stripping,
 * which is an argument for a runtime version check, not for this file's shape.
 *
 * The SEED is the statically-known half of `getUnsupportedFeatures()`: what a
 * migrating user loses by choosing the V2 contract, knowable with no host at
 * all. Runtime-appended entries (`tool-transform`, `event-stream`, …) are
 * observations about one live host and are deliberately NOT seeded here — they
 * are not known until the plugin runs against a real V2 host.
 *
 * ONE SOURCE OF TRUTH: `doctor` and the capability report both read the
 * seed from here, so the two cannot drift apart, and what they report IS what
 * this file lists. Note the
 * scope of that claim: it holds between the SEED and the two reporters. The
 * LIVE list `getUnsupportedFeatures()` returns is this seed PLUS markers appended
 * at runtime (`tool-transform`, `event-stream`, …), so it is a superset and the
 * two are expected to differ there. Do not copy these strings into a script;
 * import them.
 *
 * @module unsupported
 */

/**
 * Statically-known V2 feature reductions, in the order a reader should meet
 * them. Frozen: `plugin.ts` copies it into its own mutable live array, and
 * every other consumer goes through {@link listV2UnsupportedFeatures}.
 *
 * @type {readonly string[]}
 */
export const UNSUPPORTED_FEATURE_SEED = Object.freeze([
  'legacy-hooks',
  // `ctx.catalog` is the one domain a live 2.0.22 host does NOT have: it is
  // absent from `Object.keys(ctx)`, measured in
  // tests/canary/plugin-tool-canary.test.mjs. (`catalog` IS in the 1.18.33
  // SDK's PluginContext, so the SDK types it and the host does not provide it.)
  'catalog-transform',
  // Adapter support, NOT host availability: Pantheon deliberately leaves
  // `ctx.integration` unregistered (`integration-transform`). `ctx.skill` IS
  // registered via `SkillEditor.add()` / `SkillDraft.source()` and only marks
  // `'skill-transform'` at runtime when a host lacks both helpers.
  'integration-transform',
  // NOT a reduction: `goal_create`, `goal_get`, `goal_update` and `goal_done`
  // ARE registered on the V2 surface (`createNativeMemoryAndPersistenceTools`
  // in `src/pantheon/native-memory-tools.ts`, pushed by `src/pantheon/tools.ts`).
  // They are file-backed (`<workdir>/.pantheon/goals`) and need none of V1's
  // GoalLoopClient/BackgroundJobBoard, so a `goal-tools` marker would claim a
  // loss the user does not have. Do not re-add it without removing the tools.
  // CONDITIONAL reduction (issue #265/#267): the V2 entry DOES construct the
  // V1 TodoEnforcer and inject it through the bridge, but only when the host's
  // `session` domain exposes the four methods the enforcer uses (`todo`,
  // `messages`, `children`, `promptAsync`). The measured 2.1.4 domain exposes
  // `hook`/`get`/`list`/`create`/`remove`/`prompt`/`generate`/… and NOT the
  // four, so on that host idle continuation does not run and the enforcer is
  // not constructed — the limitation is announced here instead of being hidden
  // behind a null bridge. V1 reaches those calls through `client.session`.
  'idle-todo-enforcer',
  // The turn-to-turn Goal Loop does NOT run: `goal-store.ts` persists a
  // `continuationCount`, and `goal-loop-config.ts` exposes `maxContinuations`
  // and `cooldownMs`, but nothing in the tree READS them at runtime. Setup
  // consumes only `goal_loop.enabled`, and that value gates one thing — whether
  // open goals are folded into the compaction context
  // (`buildCompactionContext({ goals: … })`, `src/plugin.ts`). There is no
  // runner that starts the next turn on idle, so the Settings → Autonomy rows
  // (Max continuations, Cooldown) persist numbers no code enforces.
  // DISTINCT from `goal-tools`, whose removal was a different fact: the four
  // `pantheon_goal_*` tools ARE registered (file-backed). This marker names the
  // missing LOOP, and it is seeded rather than left implicit so doctor/install
  // say so instead of the UI implying an active mechanic.
  'goal-loop',
  // Todo preservation across compaction (`todo-preserve.ts`): V1 captures the
  // session's todo list in `experimental.session.compacting`, activates the
  // snapshot on `session.compacted` and rewrites the first post-compaction
  // `todowrite`. V2 has no todo API to capture from, so the snapshot is absent
  // and the first `todowrite` is not rewritten.
  'todo-restore',
  // The `<tool_ceiling>` block fed by `handleToolCeilingEvent` on V1
  // (`message.updated`). V2's event route handles session.* events only, so
  // there is no producer for the host-reported remaining context budget and
  // the block is not injected into the compaction context.
  'tool-ceiling',
  // DESIGN DECISION, not a pending feature. `BackgroundJobBoard` is a tracked
  // record of work already running in this process: it is NOT a scheduler and
  // will not own schedule state, a durable queue or a timer. Recurring and
  // automated work belong to the HOST, which already owns that durable state;
  // a second durable queue here would be a competing source of truth. So a
  // V2-only install does not wire the V1 writers (the `onTerminal` audit line,
  // terminal reports on `session.idle`, the dispatch mirror) that the removed
  // generation's event hook and `pantheon-hooks.ts` drove. The board instance
  // stays reachable through the injected bridge and inert by design. Do not
  // "restore" this by adding a scheduler to the board.
  'board-transitions',
])

/**
 * A fresh, mutable copy of the seed.
 *
 * Callers get a copy so a reporter that sorts, filters or appends cannot reach
 * back into the shared list — this is what makes "both surfaces report the same
 * strings" a structural property rather than a convention.
 *
 * @returns {string[]}
 */
export function listV2UnsupportedFeatures() {
  return [...UNSUPPORTED_FEATURE_SEED]
}
