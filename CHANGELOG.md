# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).


## [Unreleased]

<!-- Add new changes here.
     Canonical sections (docs/RELEASING.md): ### 🆕 What's New (curated highlights, ≤6 bullets ≤140 chars) →
     ### Added / Changed / Deprecated / Removed / Fixed / Security → ### ⚠️ Known Issues / ### ✅ Closed Issues.
     `node scripts/versioning.mjs apply --notes` pre-fills the generated sections from conventional commits.
     Running apply will move this section to a versioned entry and reset the template below. -->

## [v2.14.0] - 2027-01-01

### 🆕 What's New

- **Team Work** — Integrate reviewed branches in one commit and close the verified steps together.
- **Mission recovery** — Resume a landed batch from the terminal, Desktop or step ledger.
- **Model routes** — Check the requested provider, model, variant and session before dispatch.
- **External results** — Validate structured replies from completed OpenCode sessions.

### Added

- **External agents** — Read a structured JSON answer from a completed OpenCode run and reject interrupted or mixed sessions.
- **Team Work** — Preview reviewed sibling branches together, run checks on the combined tree and close the verified steps in one batch.
- **Delegation** — Require an exact provider, model and optional variant on a step. Inspect the requested and observed routes in the cockpit.
- **Browser tasks** — Reuse validated browser paths across prompts and share concurrent discovery in the same environment.

### Fixed

- **Delegation** — Keep Pantheon fallback and restoration from switching models while a required model route is active.
- **Team Work** — Reconcile a reviewed batch on mission resume if the fast-forward landed before the ledger write. Terminal and Desktop resume controls wait for the server to reconcile the batch.
- **Delegation** — Check a strict model route’s session ID, agent, and parent binding before any prompt; reject unobservable or mismatched reused sessions without claiming or removing them.
- **Delegation** — Verify the required session's canonical directory and accept OpenCode's `default` variant only when the request omits a variant.
- **Sidebar** — Include all reported child session costs even when the transcript limit is reached.
- **Desktop** — Wait for the RPC probe before loading settings and follow the selected language in the composer menu.
- **Updates** — Preserve supported npm registrations in terminal settings when cleaning up older installs.
- **Terminal** — Keep home actions on one line and show complete commands at narrow widths.
- **Worktrees** — Read and write Deepwork plans under the shared mission root unless isolation is enabled.

## [v2.13.4] - 2026-12-28

### 🆕 What's New

- **Team Work** — Review a branch created by another agent without editing the step ledger by hand.

### Added

- **External branches** — Use `attach_ephemeral` to register a local `pantheon/eph/<stepKey>` branch based on the current HEAD. Attaching clears prior approval and requires a fresh review (#698).

## [v2.13.3] - 2026-12-27

### 🆕 What's New

- **Automatic updates** — enable the stable OpenCode channel from terminal or Desktop settings
- **Team reviews** — approve branches with a follow-up list of review notes

### Added

- **settings** — enable automatic stable updates through OpenCode in the terminal and Desktop

### Changed

- **teamwork** — document how to integrate reviewed sibling branches and finish their steps before follow-up work
### Fixed

- **teamwork** — recognize a final approval with bulleted notes and save the notes on the board

## [v2.13.2] - 2026-12-27

### 🆕 What's New
- **The team works from `build` too** — the agent OpenCode opens with can now start the specialists and the parallel workers
- **See your limits** — the sidebar shows how much of each provider's limit you used, for 16 providers

### Added
- **docs** — [the 3D Solar System](https://ils15.github.io/pantheon-opencode/gains/solar-system/) shows a teamwork run, the delegation failure in 2.13.1 and the reviewed fixes
- **agents** — an agent of yours that edits files can start the specialists, the workers and your project's agents, as `@zeus` does
- **agents** — `plan`, and any agent whose rules deny `edit`, can start `@apollo` to read, and nobody who writes
- **agents** — `init_step` says at once when the agent of a step cannot be started from that conversation, before any launch
- **tui** — the sidebar and the cockpit show how much of each provider's limit is used, and when it starts again
- **tui** — 16 providers, with the login you already have in OpenCode: from OpenCode Go to OpenAI, Copilot, Z.ai and DeepSeek
- **settings** — "Provider limits" turns it off, and then no provider is asked. The sidebar also steps aside for `@slkiser/opencode-quota`

### Changed
- **commands** — `/pantheon-teamwork`, `/pantheon-deepwork` and the others written for `@zeus` pass the conversation to `@zeus`, as their files always said
- **agents** — a refused launch says what to do instead, and that trying again gives the same answer

### Fixed
- **agents** — in a `build` conversation every worker was refused with `delegation_denied`, and one agent did all the work
- **agents** — a reviewer named in `verifierAgent` could be an agent the caller may not start
- **settings** — what you change in Appearance is saved again: OpenCode refused the name Pantheon gave to its file, and the choice was lost
## [v2.13.1] - 2026-12-26

### 🆕 What's New
- **Pictures reach the model** — a model that sees now looks at images itself; before, every picture was hidden from it
- **The decision model works by itself** — turned on, it looks at each finished change and asks for a review when it sees a risk
- **Any decision model** — Jev, Gemini Decision or GPT-6 Luna work the same way; plain questions are accepted and a failed call costs nothing
- **A promise is not an answer** — a turn that stops at "I will do it" is told once to do it
- **Fewer false alarms** — harmless commands of `@themis` run, and a commit no longer asks for a second review

### Added
- **decisions** — a change that no fixed rule flags gets one question before the answer; a yes above 65% brings `REVIEW DUE`
- **decisions** — for that question, the names of the changed files and the changed lines go to the provider you picked, without what looks like a secret
- **config** — `gate-jev-review-check` in the settings and in `overrides.json` turns only that check off
- **agents** — `@zeus` is told when decisions are on, and the cockpit lists each answer of the decision model
- **docs** — four wiki pages: real jobs and what came out, notices and refusals, what leaves your computer, and frequent questions
- **docs** — a gallery of six everyday jobs made from zero by Pantheon and by one agent alone, with what failed
- **bench** — `--set everyday` runs those six jobs and checks each result by using it

### Changed
- **agents** — a page, a logo or a picture is saved in its final place first and improved after, with at most two rounds of looking
- **decisions** — a question `@zeus` asks waits at most 15 seconds for its answer; the automatic check, 8
- **decisions** — `gemini-decision-2` comes first for OpenCode Go: of the five we compared on real changes, it caught every risk and gave no false alarm. A model you already picked stays
- **settings** — screens say "decision assistant" where they said "Jev", and show the service and the model (`OpenCode Go · gemini-decision-2`) instead of the config id
- **docs** — the decision models page opens with where they work and how they are used, and says which ones we tried
- **docs** — the bakery page says what the test led us to fix, and what the review caught that our check did not try
- **docs** — the wiki's home page shows one request from start to end, the test with a real model and what the review missed
- **docs** — the first guides show what each command answers, and the example program speaks English

### Fixed
- **vision** — images were removed from the conversation for every model; now only for one the catalog says cannot see them, with a line on how to have them described
- **vision** — `vision_describe` accepts `image_path` and `image`, the names agents try first
- **agents** — a turn that only announces the work, with no file changed, no longer ends there
- **review** — when `@zeus` started by writing several files at once, the review saw only part of them
- **review** — staging, unstaging or committing reviewed work asked for a second review
- **permissions** — text inside a here-document (`=>`) and files in a `mktemp` folder were taken for writes to the project and denied to `@themis` and to workers with owned files
- **decisions** — a call the provider refused held US$ 0.10 until the end of the month; about 50 of them blocked the model
- **decisions** — a question without `schemaVersion`, with options as plain text or with a file path was refused, and the reason did not reach the agent
- **decisions** — the settings were refused on a default Ubuntu home (group-writable) and when the file was readable by others
- **decisions** — the spending record could not open on Windows; not tested on a real Windows yet
- **settings** — keys saved by OpenCode 2.x showed as `MISSING`
- **docs** — the wiki's home page lists its pages again, says what `@zeus` does in 2.13, and an empty page now stops the build
- **docs** — the last check of the first guide passed even without the change; it now fails before and passes after
- **docs** — the link check accepts headings with accents
## [v2.13.0] - 2026-12-26

### 🆕 What's New
- **Zeus does the work** — other agents come in only when they add something: 36% cheaper per correct job in our test
- **A calmer cockpit** — it opens on what needs you, then on who is working, and it can pause or stop the team
- **Limits that hold** — up to 4 workers at once, one owner per file, and an alert when a worker goes quiet
- **Roles that hold** — `@athena`, `@themis` and `@iris` cannot edit your source, and only the agent you talk to asks you
- **Less context per request** — every agent starts 39% to 61% smaller, and a file is read in one call
- **Done means proven** — a Deepwork task needs evidence and finished dependencies, and every goal needs a task

### Added
- **agents** — when a change touches stored data, an API, access or secrets, the plugin tells `@zeus` to call `@themis`, with the diff attached
- **config** — plugin option `review`: `themis` (default) reviews risky changes, `self` has `@zeus` read them again, about 7% cheaper
- **config** — plugin option `lean_results`: command output arrives without the lines of passing tests; on by default
- **delegation** — a specialist receives your message word for word with its brief, so nothing is lost in the retelling
- **agents** — a change left with no check run is pointed out once before the answer
- **delegation** — pause, resume and stop: `p` and `s` in the cockpit, buttons in the Desktop, and `*_mission` actions in the step ledger
- **delegation** — cancel or hand over one step, and a journal of every pause, stop and change in `mission.json`
- **delegation** — `PANTHEON_MAX_WORKERS` (default 4) and an optional `PANTHEON_MAX_MISSION_COST_USD` ceiling per conversation
- **delegation** — a refused launch names who holds the slot or the files, and the step says why it waits in both cockpits
- **config** — plugin option `read_tags` (`auto`, `always`, `off`) for the line refs that `hashline_edit` uses
- **plugin** — a third identical call in a row with the same result gets a short note, so the agent changes approach
- **deepwork** — evidence keeps the command, exit code, time and agent, and says if Pantheon saw it run or the agent declared it
- **deepwork** — `covers` ties each task to the `done_when` goals it delivers, and `add_tasks` extends a plan
- **deepwork** — plans, messages and image prompts follow the language chosen in the settings, with English as the default
- **delegation** — `spawn_ephemeral` roles `challenger` (tries to prove a risky plan wrong) and `tracer` (finds a cause); both change nothing
- **review** — after two refused repairs the work changes hands once: the cause is traced and another worker takes it
- **delegation** — a merged worker branch has its checks repeated on the merged files, and a failure undoes the merge
- **models** — plugin option `fallback_models`: a session goes on with your reserve model when its own is out of quota or down; off by default
- **github** — `pantheon_pr_feedback` reads the failing checks and open comments of a pull request and says which agent fixes each part
- **bench** — `bench/bin/compare.mjs` compares the team with a single agent on ten checked tasks, under a spending cap
- **docs** — first comparison on a real model: on small tasks the team passed as many as one agent, at about three times the cost
- **bench** — `compare.mjs` takes your own tasks with `--tasks-file` and keeps each run's changes with `--diffs`
- **docs** — second comparison, on twelve unseen jobs: same number right as before for 36% less; one agent alone still costs about 10% less
- **bench** — `bench/bin/context-cost.mjs` measures each agent's request on a real host, with no paid call

### Changed
- **agents** — `@zeus` edits files and runs commands: he does the work himself and splits it only into three or more large independent parts
- **agents** — the eight prompts were rewritten: each path, brief and stop condition is written once, in tables
- **agents** — each agent lists only the skills of its work, and `@themis` gives her verdict in the answer, not through an extra tool
- **plugin** — `code_query` and `code_neighbors` update the code map by themselves; it moved to `.pantheon/cache/`, away from your memories
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — the Desktop settings speak plain words, and a button that saved something nothing read is gone
- **tui** — each image profile shows the model that reads images, which is all it changes
- **agents** — the host hides from each agent the tools its role denies; your own `permissions` still win
- **agents** — `@iris` runs only `git`, `gh` and commands that read; `@themis` runs any check, but nothing that changes files or history
- **deepwork** — no task starts with an open dependency or while a `done_when` goal has no task; plans from before 2.13 are exempt
- **agents** — a subagent no longer has the `question` tool: it returns `decisions_needed` and its caller asks you
- **agents** — image, video and session tools are offered only to the agents whose prompts use them
- **agents** — `@themis` no longer blocks over something the repository does not have, and `@apollo` says at once when an ask needs a shell
- **agents** — worktree and scheduling tools and the two skills about OpenCode itself are offered only to `@zeus`
- **agents** — cost, presets, schedules and agent creation show only for `@zeus`; review verdicts only for `@zeus` and `@themis`
- **skills** — 26 skills became 17: repeated ones were joined, and three that OpenCode already covers are gone; most old names still resolve
- **plugin** — `read` shows line refs only in sessions that use `hashline_edit`, which makes a file about 14% shorter
- **plugin** — the TypeScript check after an edit is incremental, and a project too large for it no longer delays every edit
- **delegation** — `ownedFiles` and `forbiddenFiles` are now enforced on the worker, and accept folders and globs
- **board** — "swarm" is now **Team** (**Equipe** in pt-BR): channel `team`, prefix `[team]`; `swarm` keeps working and old messages stay
- **delegation** — the stall event is `worker:stalled`; schedules saved with `swarm:stall:detected` keep working
- **board** — `pantheon_board(action="status")` lists the running `workers` in place of the always-empty `activeJobs`
- **tui** — the cockpit re-reads a file only after it changes, about 10 times less work per refresh on a large project
- **tui** — redesigned the terminal cockpit: raised panels, one progress bar and plain wording in EN and pt-BR
- **tui** — cockpit events, telemetry, traces and audit moved behind **Diagnostics** (`v`)
- **tui** — the sidebar shows context, team, tasks, branch and documents on aligned lines, whoever waits for you first
- **tui** — the Desktop cockpit uses the same words: **Overview**, **Subagents**, **Steps**, **Messages**, **Documents**, **Settings**
- **docs** — a new wiki, in English and Portuguese, with pictures of the real screens; it replaces the old guides
- **docs** — the Desktop contract is described once, in Platforms, and the roadmap lists only what comes next
- **deps** — js-yaml 5.6.1, tsdown 0.23.11 and Biome 2.6.12, and the last GitHub Action used by tag is pinned by commit

### Removed
- **plugin** — `pantheon_bounded_read`: it stood in for `read` while `@zeus` could not open the code, and now he can
- **permissions** — the guard that kept `@zeus` from reading `src/`, `tests/` and `scripts/`: he now works on them
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read
- **commands** — `/pantheon-focus` and the `goal_*` tools: use OpenCode's `/goal`; saved goals stay readable through the MCP server
- **commands** — `/pantheon-model` and `pantheon_model`: use the Models tab, or `agents.<id>.model` in `opencode.json`
- **plugin** — `pantheon_worktree`: OpenCode creates, lists and removes worktrees itself
- **config** — options nothing applied: `background_delegation` and `platforms` in `routing.yml`, `policy.json`, and event schedules
- **vision** — an offline image reader that nothing called
- **delegation** — the unused background job board, its `.pantheon/board/state.json` file and the wait-cycle detector nothing fed

### Fixed
- **plugin** — the code map stopped at 500 files without saying so; now it covers the project, and says who imports a file or a name
- **plugin** — `ast_search` froze OpenCode for 14 s in a project with 21,000 files; now it answers in about 1 s, and skips ignored files
- **delegation** — the step status listed every step ever run, 160,000 characters after 360; now open steps and the last ten finished
- **plugin** — `.pantheon/` showed up as new files, one `git add -A` from a commit; now git leaves it out, with your `.gitignore` untouched
- **delegation** — a temporary worker starts from the last commit; now it and `@zeus` are told which uncommitted files it did not see
- **delegation** — in a project with no commit yet, a temporary worker failed with a raw git error; now it says to make a first commit
- **plugin** — with no network, `pantheon_skill_search` held the agent for 15 s on every call; now 6 s once, then none for five minutes
- **delegation** — a step whose process died is marked interrupted and can start again, instead of staying in progress
- **board** — the sender of a message comes from OpenCode, so an agent can no longer sign as another
- **config** — a decision limit unused for over a month could never open a new month again
- **tui** — What's New wraps between words, follows your language, and plan diagrams no longer show raw code
- **tui** — the Desktop now lists your schedules; the list was always empty
- **plugin** — the cleanup of old files could delete your own scripts in `.pantheon/code-mode/`; now only Pantheon's old copies go
- **plugin** — moving old Python data could fail on a saved checkpoint and then delete that database, goals included; now it is read, and one that cannot be is kept
- **commands** — `/pantheon-audit` could not find its quick scan on most installs; now the plugin gives its exact path
- **permissions** — the `edit: deny` of `@athena`, `@themis` and `@iris` never reached the host, so they could edit any file
- **plugin** — a `read` of over 200 lines reached the agent as 60, even for a range it asked for; now it gets the page
- **plugin** — long `grep`, `glob` and `webfetch` results are no longer cut below OpenCode's own limits
- **approvals** — a yes to a blocked edit or a high-risk call never unlocked it on OpenCode 2.6; now it does
- **approvals** — only your answer counts: the word "approve" inside the question can no longer pass for a yes
- **approvals** — a yes given to `@zeus` unlocks the exact call its subagent was refused
- **review** — refused repairs were counted per review session, so each new review started the count again
- **delegation** — a read-only worker had to record a test run to finish; now its report is the result
- **plugin** — removed a policy message sent on every prompt in a format OpenCode always refused
- **delegation** — file ownership was never applied: nothing registered an owner, so every edit passed
- **delegation** — the stall watchdog watched a list nobody filled; it now follows every running worker
- **permissions** — `@themis` and `@iris` could still write your source through the shell; those writes now need the `edit` permission
- **delegation** — a script that changes files outside its worker's step is reported to the worker right after it runs
- **deepwork** — `done` was accepted with no proof and with open dependencies; now it is refused, saying what is missing
- **delegation** — a step's verification uses the exit code Pantheon saw, not the one the agent reports
- **approvals** — a blocked edit opens OpenCode's own window to allow or deny it; the field we sent was one the host does not have
- **cost** — `pantheon_cost` in the first answer of a new history says to ask again later, not that the database is unknown
- **board** — `wait` stops after 10 minutes at most, so a forgotten wait cannot hold a turn
- **approvals** — approval forms and messages are in English, no longer half in Portuguese
- **tui** — the cockpit and the sidebar no longer wrap or overlap at 80 and 50 columns
- **tui** — a worker with an unknown state is no longer marked as done, and Portuguese words no longer leak into the English screens
- **tui** — the Desktop subagent tree no longer labels every direct subagent as detached

## [v2.12.0] - 2026-12-25

### 🆕 What's New
- **Desktop GUI 10-tab Settings** — full Pantheon Settings inside OpenCode Desktop with live RPC writes and loopback fallback
- **Multi-workspace RPC & loopback** — fixes `pantheon.bridge` HTTP 400 and shares `:4747` via `?directory=` without `EADDRINUSE`
- **Desktop Cockpit polish** — adds `j-telemetry.jsonl`, `read-memory-search`, board channel/tag and honest Costs & Budget Summary
- **Linux TUI modernization** — fixes stuck tab pills, sidebar wrapping, Doctor running version, Tree + Execution Waves and `NO_COLOR`
- **Ephemeral & Deepwork fixes** — resolves batch verdict, `head_drift`, `lease_conflict`, `deepwork init` and auto-claim threading
- **OpenCode 2.6.7 alignment** — bumps `@opencode/plugin` to `2.6.7` and adds full `win32` decision-router safety

### Added
- **tui** — Desktop GUI 10-tab Settings (`Gates`, `Decision Router` v3, `Presets`, `Visual`, `Autonomy`, `J1`, `Updates` w/ confirm, `Changelog`, `Doctor`, `About`) + 14 search entries (#629, #636)
- **tui** — Desktop Cockpit 6-tab enrichments: `j-telemetry.jsonl`, `read-memory-search`, board `channel`/`tag`, `untimed` timeline labels, and honest Costs & Budget Summary (#636)
- **tui** — Linux TUI Cockpit Tree + Waves toggle (`t`), `j-telemetry.jsonl` reader, Deepwork shortcut (`d`), Attention Queue `Enter`, clear alerts (`c`), and `NO_COLOR`/ASCII (#636)
- **pantheon** — `pantheon_step_ledger` `spawn_ephemeral` now declares and forwards `threadId`, `replyToSeq`, `goal`, and `workstream` (#637)

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **tui** — bumped `@opencode/plugin` to `2.6.7` (keeping `contract = "1.22"` and `capabilities = ["network", "server-rpc"]`, never `server-write`) (#636)
- **docs** — synchronized 13 EN and pt-BR documentation files (`README.md`, `ROADMAP.md`, `QUICKSTART`, `PLATFORMS`, `SETTINGS`, `ARTIFACTS`, `OPENCODE-2.6-ALIGNMENT`, cookbooks) (#636)

### Fixed
- **pantheon** — `gui-rpc-bridge.ts` accepts callable-function `context.rpc` (OpenCode 2.6.x) and tracks registrations per workspace (`Map`) instead of a singleton (#636)
- **pantheon** — shared multi-workspace loopback `:4747` via `?directory=<workspace>` (HTTP 403 for unregistered paths), eliminating `EADDRINUSE` (#636)
- **config** — `decision-router-config.mjs` skips POSIX `getuid`/mode checks on `win32` (preserving symlink rejection and home confinement); `gui-settings-adapter.ts` uses `fileURLToPath` (#636)
- **tui** — fixed `Http.FetchAsync` single-object call, v2.6.7 `{ output }` RPC unwrap, `{ directory }` arg, error visibility, and removed string `size: 'small'` from Psychoscript widgets (#636, #637)
- **tui** — removed illegal `doc.budget` write on `decision-router.json` (moved caps to `decision-budget.sqlite`), fixed `applyDraft` order, and added `gemini-decision-2` validation (#636)
- **tui** — fixed stuck `backgroundColor` tab pills, responsive widths, Doctor running version, PT-BR/EN parity, sidebar wrapping, and removed retired `'shell'` from `NATIVE_TOOL_GROUPS` (#636)
- **pantheon** — fixed `verify_ephemeral` batch verdict loss (#630), `head_drift` after rebase (#631), `lease_conflict` on unmerged done steps (#632), and `deepwork init` aliases (#633, #635)
- **pantheon** — fixed `spawn_ephemeral` auto-claim threading, `goal` fallback, `replyToSeq`, and objective redaction (#634, #635, #637)

### ✅ Closed Issues
- #630 - verify_ephemeral batch verdict loss and false BLOCK
- #631 - merge_ephemeral head_drift after rebase and re-approval
- #632 - merge_ephemeral lease_conflict on unmerged done steps
- #633 - deepwork init preserves dependsOn and acceptanceCriteria aliases
- #634 - spawn_ephemeral auto-claim threading, replyToSeq, mentions, and prompt redaction
## [v2.11.1] - 2026-12-23

### 🆕 What's New
- **OpenCode Go & Zen model compatibility** — accepts all valid decision and embedding model IDs, including `gemini-decision-2` on Go
- **Desktop Cockpit task graph** — adds List, Tree, Cards and truthful Timeline views for subagents plus Execution Waves

### Added
- **tui** — Desktop Cockpit **Runs & Subagents** switcher (**List | Tree | Cards | Timeline**) with cycle-safe tree, depth cards, and truthful timeline fallback (#626)
- **tui** — Desktop Cockpit **Team & Flow** **Execution Waves** bands rendering `graph.waves`, `ready`, `unplaced`, `cycles` and `dangling` markers (#626)
- **tui** — `sessions.js` preserves `parentId`, reads optional real-only telemetry (`created`, `tokens` from `Session.usage`, `elapsedMs`), and exports cycle-safe `buildWorkerTree` (#626)

### Fixed
- **config** — decision-router migrator, CLI and probe now validate Go/Zen/OpenRouter model IDs structurally instead of rejecting valid models with `NO_ELIGIBLE_CANDIDATE` (#627)
- **config** — added `gemini-decision-2` to `opencode-go-jev` while keeping egress off by default and rejecting malformed IDs, legacy `jev` CLI alias, and direct `openai` (#627)

## [v2.11.0] - 2026-12-23

### 🆕 What's New
- **Your rules hold** — `deny` and `ask` now stop Pantheon's shell, edit and agent tools too
- **Your files are safe** — startup no longer deletes skills and agents that share a name with ours
- **Shorter prompts** — each agent gets fewer tools and skills to read; Apollo's prompt is about 30% shorter
- **Edits keep files intact** — encoding, permissions and symlinks survive
- **Decision models** — `jev-1.16`, and a different model per decision type
- **Semantic memory** — optional, off by default, with its own consent

### Added
- **release** — the host gate also measures OpenCode 2.6.7, and checks on every measured host that your `deny` and `ask` rules hold for Pantheon's tools
- **memory** — opt-in semantic search in `memory_search`, off by default, with its own consent variable ([setup](docs/MEMORY.md#optional-semantic-search))
- **routing** — a different decision model per decision type, through `routes` in `decision-router.json` (schema version 3; version 2 files still work)
- **routing** — `jev-1.16`, Gemini Decision, Liquid D1.3 and other decision models can be selected
- **telemetry** — J1, J3 and J4 records carry model, latency, tokens and cost when the host reports them, and J1 is also written to disk
- **docs** — research reports on the decision and memory layers (pt-BR), a snapshot of 2.10.0

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **plugin** — Pantheon tools are grouped by namespace in the host catalog, so each agent's system prompt is about 2,300 characters shorter
- **plugin** — Code Mode calls `tools.memory.store(...)` instead of `tools.memory_store(...)`; tool ids, permission rules and hooks stay the same
- **plugin** — `todowrite` and `memory_search` show their signature up front, so using them no longer needs a `search` first
- **agents** — each Pantheon agent lists and loads only the bundled skills it is granted; Apollo's prompt is about 4,900 characters shorter
- **agents** — your own skills are never hidden, you can still invoke any skill, and a `skill` allow rule in your config wins
- **mcp** — every bridge server tells the host what it is for, instead of being listed by a bare name
- **mcp** — `--server all` no longer serves `vision_describe`, which could only answer that the OpenCode native tool must be used
- **docs** — with the plugin installed, only `pantheon-resources` and `pantheon-code-mode` are worth registering; the rest duplicate native tools
- **tui** — the Desktop Cockpit now points to the `server-rpc` permission for its opt-in writes, not the broader `server-write`; neither is requested yet
- **deps** — `@opencode-ai/plugin` and `@opencode-ai/sdk` are now development dependencies, because only their types are used; an install drops from 84 MB to 21 MB
- **ci** — `npm run test:ts` runs the test files in parallel, one process each, and reports every failure instead of stopping at the first
- **routing** — the default decision model for OpenRouter and OpenCode Go is `jev-1.16`; an existing selection is kept
- **memory** — `memory_search` skips Portuguese function words and matches short words exactly, so common words no longer flood the results

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read
- **plugin** — the goal loop (`options.goal_loop`, now ignored): nothing ever started it. Use OpenCode's `/goal <objective>`; the `goal_*` tools stay
- **plugin** — the idle todo enforcer and `PANTHEON_TODO_ENFORCER`: OpenCode 2.x lacks the session methods it needed
- **tui** — the auto-continue, persisted-goals and idle-todo rows in `/pantheon-settings`
- **deps** — `@clack/prompts`, which nothing imported
- **vision** — the OpenCode 1.x image handler in `vision.ts` and the helpers only it used; `vision_describe` is unchanged

### Fixed
- **pantheon** — startup cleanup moves skills, agents and commands that share a bundled name to `.pantheon/backups` instead of deleting them
- **pantheon** — when that backup cannot be made, the file now stays where it is
- **tools** — `hashline_edit` and `ast_rewrite` no longer corrupt files that are not UTF-8: they leave them untouched and say so
- **tools** — `hashline_edit` keeps the file's permissions (an executable script stays executable) and writes through a symlink instead of replacing it
- **plugin** — skill descriptions with an apostrophe are no longer cut, as in `agent-forge`
- **plugin** — loading a bundled skill no longer puts its frontmatter in the conversation
- **tui** — the sidebar recognizes the namespaced Code Mode calls
- **routing** — the J1 risk gate in `enforce` mode compared a 0–4 score with a 0–1 threshold, so it also blocked low-risk actions
- **tui** — any known decision model can be selected, not only each provider's default
- **memory** — a search containing double quotes no longer fails in the memory server
- **plugin** — a path with a very long run of slashes no longer stalls the step ledger, file leases or code index

### Security
- **plugin** — Pantheon no longer replaces the native `shell` tool. Its own version ran commands that a `shell: deny` rule should have blocked, and kept running after the session was interrupted
- **plugin** — `hashline_edit` and `ast_rewrite` ask the host for `edit` permission before writing, so an `edit: deny` rule now stops them
- **plugin** — `pantheon_agent_forge` asks you before creating or removing an agent, under its own `pantheon_agent_forge` permission
- **routing** — changing a per-type route revokes the consent recorded for the previous target, as changing the global model already did

## [v2.10.0] - 2026-12-22

### 🆕 What's New
- **Reviewed merges** — a worker's branch lands only after an approved review of that exact commit
- **Isolated workers** — they now really edit their own worktree, not your checkout
- **Cockpit** — it scrolls, opens subagents and shows which one is waiting for you
- **Desktop** — native tabs, a sortable plans table and live subagents
- **Brontes** — the new name of the backend agent; `hermes` keeps working until 3.0
- **Leaner package** — 17 modules that never ran are gone, along with the docs that promised them

### Added
- **mcp** — the Node bridge serves `code_index`, `code_query`, `code_neighbors` and the `pantheon://deepwork/{slug}` plan and status resources, and marks read-only tools with `readOnlyHint`
- **docs** — new External Agents guide (EN and pt-BR), an installable `integrations/pantheon-opencode` skill, and a tested table of Node bridge signatures
- **ci** — `npm run check:unwired` fails when a new module under `src/pantheon` is reached by no shipped entry point
- **docs** — architecture evolution proposal (pt-BR): maturity, comparison with current tools, alternatives and roadmap
- **tui** — Desktop: Runs & Subagents lists live subagents with state, model and cost; press one to open its conversation
- **tui** — Desktop: a "Waiting for you" card and `/pantheon-waiting` jump to the subagent that needs an approval or an answer
- **tui** — TUI cockpit: `o` opens the selected subagent, `w` the one waiting; PgUp/PgDn/Home/End scroll

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **ledger** — `merge_ephemeral` needs an approved review of the exact commit; `allowUnreviewed: true` skips it and is recorded
- **ledger** — approval counts only as `<branch>: APPROVE` at the end of the review, any BLOCK wins, and only themis, athena, apollo or a read-only project agent can review
- **commands** — `/pantheon-teamwork` now describes only what runs: plan, isolated workers, review per branch and reviewed merges
- **agents** — the internal backend agent `hermes` is now `brontes`, so it is not mistaken for Hermes Agent ([upgrade notes](docs/UPGRADING.md#hermes-is-now-brontes-210))
- **delegation** — size and risk now select review without Athena planning; planning needs an explicit request, as the Zeus prompt already said
- **delegation** — coupled work stays on one agent even when several workstreams are named, and context isolation recommends one child instead of two
- **delegation** — Zeus follows the OpenCode 2.3+ contract: subagents always run in the background, and corrections go to the same child through `sessionID`
- **delegation** — Zeus integrates parallel results as they land and checks the diff or receipt instead of the child's summary
- **mcp** — `approve_code_script` writes the documented `{"version": 1, "scripts": {"<name>": "<sha256>"}}` manifest shape
- **ledger** — automatic rollback runs only when the step recorded every changed file; `autoRollback: true` restores the old behavior
- **ledger** — relaunching a finished step returns `step_already_done` instead of repeating the old receipt
- **instructions** — YAGNI rule 2: tested code that no user path calls is not done either
- **ci** — lint rejects undeclared names in the TUI and Desktop sources, which the type check does not cover
- **tui** — Desktop: native tabs and a sortable Docs & Plans table with type filters; the plugin now needs GUI contract 1.22 (Desktop 2.6.7)
- **tui** — TUI cockpit: header, tabs and footer stay on screen and the body scrolls, down to 50x18
- **deps** — `@opencode/plugin` 2.6.6, OpenTUI 0.9.19, TypeScript 7.1.2, Biome 2.6.11, tsdown 0.23.10, Python `mcp` 2.4.0 and current GitHub Actions

### Deprecated
- **agents** — `hermes` still works as a hidden alias and in saved models, ledger, strategy history and task rules; it is removed in 3.0

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read
- **pantheon** — 17 modules that nothing in the package ever called, among them best-of-N, tiered council and its `counselor` role, A2A, SWE-eval and route validation
- **tui** — cockpit and About rows that existed only for those modules: best-of-n, counsel receipts, teamwork messages, A2A and SWE-eval
- **docs** — the mandatory route guarantees in ROUTE-VALIDATION.md, which no code path enforced
- **tui** — the decorative work map and the always-empty "Design evidence" section of the cockpit

### Fixed
- **delegation** — the interview guidance added to prompts now names `pantheon_deepwork` instead of a function the agent cannot call
- **commands** — `/pantheon-teamwork` told the agent to call internal functions that are not tools, and promised a blind-ballot council that never ran
- **docs** — headless examples select the agent with `--agent`; `@agent` in the message left the default agent answering
- **mcp** — tool calls missing a required argument return `-32602` instead of storing an entry under the key `undefined`
- **docs** — the Hermes Agent guide uses a tool allowlist, sets `PANTHEON_NON_INTERACTIVE` where it takes effect, and no longer lists vision tools the bridge does not provide
- **ledger** — `spawn_ephemeral` workers now run inside their worktree; before, relative edits landed in the main checkout
- **ledger** — branch review reads the real host transcript and never approves without a readable verdict
- **ledger** — the per-worker cost cap and token usage now work on OpenCode 2.x
- **ledger** — automatic rollback keeps a recovery snapshot under `refs/pantheon`
- **tui** — the Desktop title bar showed a download arrow next to "Pantheon", which looked like an update that never installed
- **tui** — the safety line says off, log only or set to block, and honours the settings override; it used to show a green check with the gate off
- **tui** — the cockpit selection follows its row when the list is re-sorted
- **tui** — Desktop: turning the full snapshot off discards unredacted text at once, even during a read
- **tui** — step totals count recorded steps only; events and subagents were added in as "allowed" and "blocked"
- **tui** — a cockpit opened in a git worktree reads the step ledger of the main checkout
- **tui** — a cost the host did not report shows "—" instead of $0.000

### Security
- **deps** — TUI lockfile moves to patched `tar`, `cross-spawn`, `parse5`, `glob` and `minimatch`; its audit goes from 1 critical and 23 high to zero
- **deps** — one moderate `effect` advisory remains through `@opencode-ai/plugin` 1.19.6; upstream has no compatible fix yet
- **mcp** — `execute_code_script` on the Node bridge now fails closed: a missing manifest, an unlisted script or an edited script is rejected
- **mcp** — scripts that ran without approval must be approved once with `approve_code_script`

### ⚠️ Known Issues
- The new Desktop view passed automated tests but was not opened in a real OpenCode Desktop 2.6.7

## [v2.9.0] - 2026-12-22

### Added
- **tui** — close TUI and Desktop observability parity (#588) (#591)
- **pantheon** — close core follow-ups for #583, #586, and #587 (#590)
- **pantheon** — resolve v2.8.3 open issues (#575-#587) (#589)

### Fixed
- **ci** — align runtime pins and report protection audit results accurately (#592)
## [v2.8.3] - 2026-12-18

### 🆕 What's New
- **Headless Gate 1 Guard** — `PANTHEON_NON_INTERACTIVE` blocks direct `question` tool calls in unattended runs
- **Deepwork Init Protection** — `pantheon_deepwork init` refuses to overwrite existing plans without `force: true`

### Fixed
- **headless** — fail fast on `question` in `tool.execute.before` under `PANTHEON_NON_INTERACTIVE` so runs do not assume approval
- **deepwork** — guard `pantheon_deepwork init` inside `withPlanLock` against overwriting existing plans unless `force: true` is set
## [v2.8.2] - 2026-12-18

### 🆕 What's New
- **OpenCode 2.6.x Alignment** — feature-detected `session.form`, `experimental.step`, `session.interrupt`, host catalog & automations
- **Psychoscript Desktop GUI** — read-only 6-tab `plugin.toml` Cockpit with `pantheon.bridge` RPC and hardened artifact paths
- **OpenTUI 0.9.18 & Observability** — `session.stats`, `cacheHitRate`, `data.job.list`, `prompt.hints`, and namespaced `tui-prefs`
- **Hermes Agent Integration** — `PANTHEON_NON_INTERACTIVE` fail-fast approvals, `pantheon-mcp` CLI bin, and headless/VPS guide
- **MCP Skills Extension** — opt-in `PANTHEON_MCP_SKILLS=1` (`io.modelcontextprotocol/skills` `skills/list` and `skills/get`)

### Added
- **headless** — `PANTHEON_NON_INTERACTIVE` fail-fast approval policy (`1`/`true`/`deny`/`fail-closed`) skipping 60s `session.form` polling in unattended runs
- **mcp** — expose `pantheon-mcp` binary in `package.json` and opt-in `PANTHEON_MCP_SKILLS=1` protocol extension
- **docs** — add `docs/guides/hermes-integration.md`, `OPENCODE-2.6-ALIGNMENT.md` (EN/pt-BR), and Recipe 15 in cookbooks

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **gui** — replace legacy `gui.tsx` / `dist/gui-experimental.cjs` with CommonJS Psychoscript plugin under `src/plugins/tui/gui/`
- **tui** — upgrade `@opentui/core` and `@opentui/solid` to `0.9.18` and remove hardcoded `200_000` context fallback

### ⚠️ Known Issues
- **OpenCode Desktop 2.6.x GUI** — real `OpenCode.exe` (`plugin.toml`, `pantheon.bridge` RPC, and `docs/assets/gui/` PNG refresh) remains a manual Desktop validation gate
## [v2.8.1] - 2026-12-18

### 🆕 What's New
- **Autorouting & Kill-Switch** — prompt hook appends advisory suggestions; `PANTHEON_COMMAND_AUTOSUGGEST=0` disables at runtime
- **Short Aliases & PT-BR** — `/teamwork`, `/audit`, `/focus`, `/forge` and accent-folded Portuguese signals
- **Usage Counter** — bounded in-memory counts by canonical name, nothing persisted
- **TUI Catch-Up** — cockpit, settings, autonomy, workflows, observability, and OpenTUI 0.9.18
- **OpenCode 2.6.0 Alignment** — feature-detected forms, step hook, host catalog, automations bridge, and MCP skills
- **Psychoscript Desktop GUI** — read-only 6-tab `plugin.toml` Cockpit with `pantheon.bridge` RPC and hardened artifacts

### Added
- **routing** — wire the prompt hook to append a one-line advisory command suggestion; suggestions are never dispatched silently
- **routing** — honor the `PANTHEON_COMMAND_AUTOSUGGEST` kill-switch (`0`/`false`/`off`/`no`) in the prompt hook at runtime
- **routing** — add a bounded in-memory slash-command usage counter keyed by canonical name only; arguments and prompt text are never recorded
- **commands** — register short aliases `/teamwork`, `/audit`, `/focus`, and `/forge` for their canonical `pantheon-*` commands
- **tui-settings** — make settings names fully visible and clarify Settings IA copy
- **tui-cockpit** — add deepwork, waterfall and best-of-N observability plus an audit section and approvals inbox
- **tui-autonomy** — add autonomy, schedules, memory, and playbooks surfaces to the TUI
- **tui-workflows** — surface workflows, teamwork, and command status (including short aliases) in the TUI
- **gui** — mirror TUI observability surfaces in the Desktop GUI as a read-only mirror
- **docs** — document the TUI/Desktop catch-up surfaces in EN and pt-BR and refresh GUI screenshots
- **host-compat** — add `src/pantheon/host-capabilities.ts` feature-detection shims for OpenCode `2.4.1`–`2.6.0` APIs with fail-open fallbacks
- **approvals** — add `session.form` structured approvals (`src/pantheon/approval-form.ts`) with bounded polling and `question` fallback
- **hooks** — add observation-only `experimental.step` adapter (`src/pantheon/step-hook-adapter.ts`) and fail-safe `compaction-payload.ts`
- **models** — add host model catalog discovery (`src/pantheon/host-model-catalog.ts`) with `models.dev` fallback and context-limit propagation
- **actions** — add `src/pantheon/host-native-actions.ts` for context `tool.call` and `session.interrupt` with abort fallback
- **mcp** — add opt-in host MCP skills support (`PANTHEON_MCP_SKILLS=1`) for `io.modelcontextprotocol/skills` with sha256 digest
- **automations** — add `src/pantheon/host-automations-bridge.ts` and `pantheon_host_automations` tool to mirror schedules with the host
- **tui** — add `src/plugins/tui/src/observability.ts` (cache-hit rate, subagent spend, running jobs, prompt hints) and namespaced `tui-prefs`
- **gui** — add Psychoscript `src/plugins/tui/gui/` (`plugin.toml`, `init.js`, `bridge.js`, `paths.js`, `view.js`) and `src/pantheon/gui-rpc-bridge.ts`
- **docs** — document OpenCode `2.6.0` alignment in `docs/OPENCODE-2.6-ALIGNMENT.md` (EN and pt-BR) and add `scripts/host-acceptance-smoke.mjs`

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **tui** — bump `@opentui/core` and `@opentui/solid` to `0.9.18` and replace the hardcoded `200k` context fallback with an explicit unavailable state
- **gui** — point `package.json` `./gui-experimental` export at `./src/plugins/tui/gui/plugin.toml` and convert `capture-gui-screenshots.mjs` to a paper-host validator
- **code-mode** — make `PANTHEON_CODE_MODE_TIMEOUT` configurable (1–300 s, default 30 s) and remove obsolete `OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS`
- **release** — add OpenCode `2.6.0` boundary to `scripts/release-gates.mjs` and require the Psychoscript GUI files in the tarball payload

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read
- **gui** — remove legacy Electron/SolidJS GUI bundle (`src/plugins/tui/src/gui.tsx`, `tsdown.gui.config.ts`, `tsconfig.gui.json`, `dist/gui-experimental.cjs`)

### Fixed
- **routing** — add PT-BR classifier signals (e.g. auditoria, seguranca, refatoracao, conselho) matched after diacritic folding, so accented prompts still match
- **registry** — fix Phase-0 registry drift: ship `pantheon-teamwork.md`, correct the server-command count in the TUI legacy audit, and align registry docs and tests
- **delegation** — add native `subagent` to `DEFAULT_BLOCKED_TOOLS` for read-only agents and count it as a delegation target
- **config** — preserve unknown agents, host `default_agent`, and append-only policy strings in console workspace config precedence

### Security
- **auto-permissions** — tighten shell parser, benign env allowlist (`CI`, `NODE_ENV`, `DEBUG`, `NO_COLOR`, `FORCE_COLOR`, `TZ`), `node`/`python` script checks, `tar`/`find` blocks, and `rm` scanner
- **gui** — enforce `["network"]`-only manifest capability, opt-in `cockpitRpc`, `x-pantheon-cockpit-token` header auth, hostile-snapshot caps, and TOCTOU-safe artifact reads

### ⚠️ Known Issues
- **opencode-2.6** — live OpenCode `v2.6.0` / Desktop Psychoscript runtime, `session.form`, `experimental.step`, and `PANTHEON_COMPACTION_CANARY=1` remain pending manual host gates

## [v2.8.0] - 2026-12-15

### 🆕 What's New
- **Memory Unified** — one surface over the memory stores, with graph edges between entries
- **Teamwork Orchestration** — tiered counsel, best-of-n worktrees, goal loops, declarative workflows
- **Evidence Gates** — deterministic review lenses, design-evidence and policy gates, durable approvals
- **Traces Propagated** — W3C trace context across dispatches, with opt-in OpenTelemetry export
- **Eval Harness Grown** — expanded swe-eval harness and an automated host acceptance leg
- **Experimental A2A** — agent card and task adapter for agent-to-agent interop

### Added
- **memory** — unify the memory stores with graph edges between entries (PR3)
- **playbook** — add the ACE playbook loop, accumulating reusable playbooks from step outcomes (PR4)
- **review** — add deterministic review lenses with fixed scoring rubrics (PR5)
- **goal** — add a goal loop runner and trigger scheduler for multi-step objectives (PR6)
- **worktree** — add best-of-n worktree orchestration: competing attempts, one winner kept (PR7)
- **teamwork** — add teamwork orchestration with tiered counsel by stakes (PR8)
- **workflow** — add declarative workflow manifests with a CI validator gate (PR9)
- **observability** — add W3C trace propagation and opt-in OpenTelemetry export (PR10)
- **interop** — add an experimental A2A agent card and task adapter (PR11)
- **eval** — expand the swe-eval harness and automate the host acceptance leg (PR12)
- **approval** — persist durable approval checkpoints across sessions (PR13)
- **routing** — add advisory command autorouting suggestions for ambiguous commands (PR15)
- **evidence** — add the deterministic design-evidence gates contract (PR16)
- **policy** — add policy decision gates (PR17)

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **commands** — contract the command registry, fix stale audits, and deprecate `pantheon-model`
- **roadmap** — align the roadmap to v2.7.4 and record evidence-gated architecture decisions

### Fixed
- **tui** — repair the ledger merge dead code, argv safety, routing EOF newline, and release annotation noise
- **integration** — repair playbook-loop types and the memory doc contract broken at integration

### ⚠️ Known Issues
- **interactive-tui** — interactive Pantheon panel behavior is not yet sandbox-verified; PTY launch/render smoke only

## [v2.7.4] - 2026-12-15

### Fixed
- **routing** — surface typed Jev admission failures (`PERIOD_MISMATCH`, `PERIOD_UNCONFIRMED`, `NO_CAP`) with `detail` and CLI `hint` (#557)
- **routing** — restrict Jev matrix to live-verified OpenCode 2.x routes (`openrouter-jev` 1.14/1.13/`~latest`, `opencode-go-jev`, `opencode-console-jev` free) (#557)
- **routing** — add `period rollover`, `holds release --prior-periods`, and credential preflight in `setup-model`/`status`/`doctor` (#557)
- **routing** — inherit parent session model in `spawn_ephemeral`/`execute_step` when agent omits `model:`, and enforce `resolveDelegationTarget` in `spawn_ephemeral`

## [v2.7.3] - 2026-12-12

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **prompts** — rendered Zeus prompt measured via `generateAgentPrompt`: 31,932 bytes now vs 38,448 at v2.5.1, same method (T10)
- **prompts** — the historical −19% cut figure was not reproduced same-method (cut commit: 38,448 → 31,524 bytes) and is not restated here (T10)
- **packaging** — brand PNGs in `docs/assets/brand/` stay repo-docs-only: no runtime/TUI/GUI code loads them from the installed package (T05)

### Fixed
- **mcp** — bridge `serverInfo.version` now reads `package.json` at startup; the stale hardcoded `2.2.0` is gone (T03)
- **doctor** — skipped checks outnumbering passed checks now emit an advisory `doctor_weak_gate` WARN; exit code unchanged (T02)

### ⚠️ Known Issues
- **release** — publishing 2.7.3 aligns `beta`/`next`/`latest` at 2.7.3; the v2.7.2 note above (“beta/next stay at 2.4.0”) did not match the live tags, which were all 2.7.2 (T22)

## [v2.7.2] - 2026-12-12

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **docs** — Node support range corrected: 26.0–26.2 are outside the supported range; the floor is `>=26.3.0`
- **docs** — `MEMORY.md` now documents both `goal_*` surfaces (native plugin tools and Persistence MCP), which share names but not signatures or stores
- **mcp** — MCP docs now present the shipped Node bridge (`src/mcp/pantheon-mcp-server.mjs`) as the default runtime; the Python servers are legacy opt-in
- **docs** — retired-surface ghosts purged from shipped docs and generated AGENTS guidance: `init`, `pantheon-init`, `--no-mcp`, `set-tier`, and `default_agent` seeding
- **docs** — pt-BR wiki refreshed to the current version, with retired slash commands removed
- **docs** — `pantheon_skill_search` documented as shipped (`src/pantheon/skill-search-tool.ts`), not a design proposal
- **ci** — beta/next dist-tag reconciliation on the stable channel is now best-effort with labelled warnings; `latest` remains fail-closed

### Fixed
- **ci** — the workflow-security check now exempts only the dist-tag reconcile step from the `WARNING`/`WARN` ban; the ban holds everywhere else
- **delegation** — Zeus now delegates natively to a valid project custom agent (`.opencode/agents/<slug>.md`, `mode: subagent|all`) — no false `[delegation-deny]`; `general`/`explore` stay denied
- **delegation** — a custom agent file deleted or edited to `primary` is denied at the next decision (fail-closed, no stale allow)
- **agent-forge** — forged agents require restart/new session to load (host has no mid-session hot-load); afterwards Zeus delegation/`spawn_ephemeral` apply

### ⚠️ Known Issues
- **host** — an agent created mid-session is not hot-loaded (`Unknown agent` that session); restart/new session first, then delegate
- **release** — npm `beta`/`next` stay at 2.4.0 (trusted publishing E403); 2.7.2 moves `latest` only, like 2.7.1
## [v2.7.1] - 2026-12-11

### 🆕 What's New
- **Stale Tokens Cleared** — a re-dispatch that reports nothing now writes explicit `null` instead of stale usage
- **Unreported Tokens Visible** — the TUI renders `tokens=unreported` for dispatched steps with no reported usage
- **hops Counts Workers Only** — verifier batches are excluded from `hops`, and the worker-only rule is documented
- **Dead hostGate Removed** — the install guard returns `hostVersion`, `reasons`, and `host-version-unknown` only
- **Guards Fail Loud** — routing-skills, council, and doc guards now reject malformed shapes in every home
- **Acceptance Runs In-Process** — a host-free CI mode and a real `npm pack` guard stop vacuous passes

### Added
- **acceptance** — `--in-process` mode runs host-free in CI job `acceptance-in-process`, exits 0 with an explicit host-leg-not-run label, and stops vacuous passes
- **packaging** — the acceptance `files` guard now runs a real `npm pack --dry-run --json` instead of matching literal `dev/…` entries
- **host** — the host probe records `appVersion`, `sessionKeys`, and whether `session.messages` is present

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **bench** — the version parser prefers the `opencode` version line and only falls back to the first version triplet
- **optimize** — `scripts/optimize.mjs` no longer advertises the retired `pantheon-opencode optimize` CLI in its header

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read
- **install-guard** — removed the dead `hostGate` surface; the guard returns `hostVersion`, `reasons`, and the `host-version-unknown` marker

### Fixed
- **ledger** — stale step-token carry-over is cleared: a re-dispatch that reports no usage (or throws) now reports explicit `null` tokens instead of the previous dispatch's numbers
- **cockpit** — the TUI now renders `tokens=unreported` for a dispatched step (`hops` > 0) whose tokens are `null` or absent, and omits tokens for never-dispatched steps
- **ledger** — `hops` counts worker dispatches only; verifier batches covering several branches are excluded because they are not attributable to one step
- **skills** — routing-skills grant rendering anchors to the `agents:` mapping, fails loud on malformed shapes, and rejects duplicate grants
- **skills** — inline and empty `skills:` grants render without corrupting `routing.yml`, and comments terminating a grants list are preserved
- **hooks** — the pre-commit hook now checks a staged `src/routing.yml` so a roster change cannot land without its regenerated grants
- **council** — the numeric-agreement gate is banned in all four protocol homes, and the acceptance check covers every home
- **docs** — doc-guard parity: both guards exempt `docs/design/`, pt-BR verbs are covered, and shipped modules are scanned
- **docs** — purged retired `gaia` and dead `src/plugin-v2.ts` / `v2-unsupported.mjs` references from shipped docs
- **session-goal** — `session-goal` no longer denies the registered `goal_*` tools (`goal_create`, `goal_get`, `goal_update`, `goal_done`)

## [v2.7.0] - 2026-12-11

### 🆕 What's New
- **Roster Owns Skill Grants** — per-agent skills render from `roster.json`; frontmatter and `routing.yml` are generated behind a drift gate
- **Delegation Hops Counted** — each ledger step records how many dispatches it took, the initial dispatch counting as one
- **Tokens Stay Honest** — per-step tokens come from host usage and stay `null`, never zero, when the host reports nothing
- **Evidence Beats Agreement** — a factual conflict escalates to rebuttal however many positions agree; agreement alone is not consensus
- **One Vote Per Model** — agents sharing a model no longer stack votes, and the judge is not counted as a participant
- **Dissent Is Recorded** — overriding the evidence-weighted majority writes the contradicting `#seq` and its reason to the board

### Added
- **council** — the decision signal is now falsifiable evidence: a claim carrying `file:line` or a command plus its output; `agreement_rate` stays descriptive only
- **council** — a factual conflict escalates to one targeted rebuttal however many positions agree, and every rebuttal must carry new evidence
- **council** — one vote per underlying model instead of per agent, and positions whose model differs from the judge's are preferred
- **council** — the judge is not a participant; arbitration runs domain authority, then evidence weight, then the user
- **council** — overriding the evidence-weighted majority records dissent with the contradicting `#seq` and its reason on the board
- **council** — each synthesis records whether the rebuttal moved a position; when nothing moved the outcome came from verification, not deliberation
- **ledger** — `hops` counts delegation dispatches attributable to a step: the initial dispatch counts as 1 and extra turns in the same sub-session do not increment
- **ledger** — `tokensIn`/`tokensOut` sum the host's reported message usage; an unreported figure stays `null` and is never coerced to zero
- **ledger** — `status` returns `orchestration { hops, tokensIn, tokensOut, stepsReportingTokens }`
- **cockpit** — step details show `hops=` and `tokens=`, rendering `tokens=unreported` when the host reports nothing; the headless snapshot carries hops only, per its S5-5 redaction contract

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **skills** — `roster.json` is the only authored source of skill grants; agent frontmatter and `src/routing.yml` `agents.<id>.skills` are generated from it
- **skills** — `scripts/routing-skills.mjs` rewrites only the skills items inside each agent block, so presets, capabilities, and formatting survive byte for byte
- **roster** — `build:roster` renders both projections, and `check:routing-skills` joins `check:generated` as a drift gate
- **skills** — no grant was added or removed; the only visible change is item order in zeus's list
- **commands** — `/pantheon` dispatches 2-3 specialists (was 2-4) and requires evidence with every rebuttal
- **docs** — execution modes, platform ledger fields, overview, and the council protocol describe evidence-weighted arbitration and hop/token recording
- **instructions** — the rendered Zeus prompt did not grow: the new council rules fit the unchanged 32,000-byte ceiling
- **tests** — new `routing-skills-sync` and step-orchestration suites; the council suite now fails if the agreement gate returns

## [v2.6.0] - 2026-12-10

### 🆕 What's New
- **Plugin-Only Install** — install docs now describe the one real path: `opencode plugin add pantheon-opencode`
- **One Command to Upgrade** — `opencode plugin update pantheon-opencode` replaces the installer walkthrough
- **Never-Read Config Removed** — `routing.yml` drops `auto_continue` and `background_job_board`
- **Orphan Artifacts Deleted** — `pantheon.schema.json` and two stale generated prompts no longer ship
- **Retired Agents Purged** — shipped docs, skills, and wiki no longer name agents the roster never registers
- **Docs Guarded** — a new test fails when shipped prose names a retired CLI verb or an installer that writes files

### Added
- **tests** — `tests/docs-retired-cli.test.mjs` fails when shipped prose names a retired CLI verb or claims an installer writes, generates, or translates files
- **tests** — the tool canary fails if the plugin emits an `http-request-hook` marker: HTTP interception is a session hook (`ctx.session.hook('http.request')`), and 2.6.0 registers none
- **capabilities** — the reduction seed reports `goal-loop`: the Autonomy tab persists `maxContinuations`/cooldown but no runner in the tree reads them yet

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- 💥 **migration** — nothing changes for end users beyond `opencode plugin update pantheon-opencode`
- 💥 **migration** — `routing.yml` no longer accepts `auto_continue` or `background_job_board` (never read); delete both blocks from forks
- 💥 **migration** — `pantheon.schema.json` is no longer shipped; read `plugin.json` and `src/routing.yml` instead
- **docs** — installation guide rewritten around the plugin reality: one npm artifact, no `bin`, no installer, no `init`, no copy step
- **docs** — upgrading reduced to one host command, with the same action available in `/pantheon-settings` → Updates
- **docs** — compatibility restated against the declared `engines.node` floor `>=26.3.0`, replacing the deleted installer probe
- **docs** — pt-BR installation, upgrading, compatibility, and settings realigned with the English source
- **routing** — removed the unread `auto_continue` and `background_job_board` blocks from `src/routing.yml`
- **presets** — removed `loadRoutingPermissionTask`, `loadRoutingAgentModels`, and `loadRoutingYaml` plus their `.d.mts` types
- **commands** — `/pantheon-optimize` no longer advertises the retired `pantheon-opencode optimize` CLI
- **docs** — `docs/opencode.md` documents the host artifact provider, `opencode run --archived`/`-w`, the native Desktop `question` tool, and remote-MCP `pool: false`
- **skills** — `artifact-management` now says publishing is the host's job under `experimental.artifacts`; the `.pantheon/` paths stay authoring locations
- **bench** — the harness exits with one explicit preflight below OpenCode `2.2.6`, then spawns `opencode run --archived` to keep measured sessions out of host lists
- **plugin** — `board-transitions` now states the decision (the board is not a scheduler; recurring work belongs to the host) instead of implying a pending feature

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read
- **schema** — deleted `pantheon.schema.json` and dropped it from `package.json#files`
- **prompts** — deleted `prompts/dynamic/agora-generated.txt` and `prompts/dynamic/orchestrate-generated.txt`
- **step-ledger** — removed the deprecated `writeStepLedger` alias; write through `updateStepLedger`
- **tests** — dropped the preset-loader suite that covered the deleted functions

### Fixed
- **docs** — purged `@talos`, `@prometheus`, `@hephaestus`, `@gaia`, `@mnemosyne`, and `@nyx` from shipped docs, skills, and wiki
- **skills** — `agent-coordination` no longer credits Prometheus for model routing; it points at `routing.yml` presets
- **wiki** — the agent matrix lists only registered agents and explains ephemeral workers instead of retired ones

## [v2.5.2] - 2026-12-10

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **instructions** — cut zeus prompt 19% and close delegation gaps

### Fixed
- **tui** — rebuild dist with root workspace toolchain
- **tui** — sync seroval 1.9.1 override and rebuild dist
- **deps** — override tar/glob/minimatch/seroval and unblock Dependabot CI
## [v2.5.1] - 2026-12-09

### 🆕 What's New
- **Async Skill Search & Real Paths** — `pantheon_skill_search` is async, ranks whole tokens, and resolves real built-in `SKILL.md` paths.
- **JEV Sees Your Skills & Agents** — JEV discovers host/project skills and project agents by name with keyword parity.
- **Smarter Forge & Ephemeral Workers** — Skills, project/global scope, project-agent base, and enforced `readOnly`.
- **Fast-Path Default & Token Telemetry** — Bounded tasks default to `fast-path-execution` with prompt/token audit and benchmark harness.
- **KV Cache Preservation** — Deterministic choice, skill, and agent ordering keeps model prompt prefixes cacheable across turns.
- **Roster Schema v2 & Wave Guard** — Declarative scopes, `suggested_model`, read-only permission lint, and disjoint `ownedFiles` checks.

### Added
- **pantheon_agent_forge** — `skills` (validated against installed skills), `scope: project|global`, overwrite guard, `reasoning_effort` and `mcp_tools` frontmatter
- **ephemeral-worker** — `skills` param injects absolute `SKILL.md` paths; `baseAgent` may be a project `.opencode/agents/<name>.md`
- **jev** — host and project skill and agent discovery by name
- **delegation-policy** — `assessDeepWorkNeed`, `assessParallelization`, `buildCachePreservationPlan`, `createReviewCycle`, and `selectDelegationWorkflow` (wired into `local-decision-turn.ts`)
- **telemetry & audit** — `token-metrics.ts` (`TokenMetricsTracker`, `computeCacheHitRate`), `scripts/audit-prompt-sizes.mjs`, and `scripts/benchmark-subagents.mjs` (equal-budget + 2×2 ablation)
- **roster** — added `schema_version: 2`, `suggested_model`, `scopes` (`write_scope`, `allowed_shell_patterns`), and read-only permission lint in `check:roster`

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- 💥 **roster** — `roster.json` now requires `schema_version >= 2`, `suggested_model`, `scopes`, and `permission.execute: "deny"` on read-only agents (`apollo`, `athena`, `zeus`)
- **skill-search** — async API with accurate scoring (short tokens match whole name segments only); Zeus resolves skill paths via `pantheon_skill_search`
- **ephemeral-worker** — explicit `readOnly: true` is enforced (rejects mutating base agents, discards worktree mutations) and dynamic metadata moves after static prefix lines
- **step-ledger** — enforces disjoint `ownedFiles` across same-wave concurrent steps and `isCallerAllowedToTarget` matrix on `execute_step` / `spawn_ephemeral`

### Fixed
- **skill-search** — built-in skill path resolution no longer guesses `.opencode/skills/<name>/SKILL.md`
- **cache** — deterministic ordering in `prepareJevPresetRequest`, `mergeHostSkills`, `mergeHostAgents`, `readHostSkills`, `readHostAgents`, and `transformSkills` avoids prompt/KV cache busts

## [v2.5.0] - 2026-12-01

### 🆕 What's New
- **Accessible EN/pt-BR Labels** — Clear titles (`Team & Flow`, `Safety & Steps`, `Docs & Plans`, `Risk Filter (J1)`) across TUI and Desktop.
- **Full-Screen Docs & Plans** — `/pantheon-artifacts` uses a `<scrollbox>` view with `/` search and `[done/total]` plan progress.
- **Interactive `/pantheon-todo` & Sidebar Links** — Wrapped live `todowrite` list, real `done/total` counter, and clickable sidebar rows.
- **Desktop Cockpit Parity** — Adds `Team & Flow`, `Runs & Subagents`, `Safety & Steps`, `Docs & Plans`, `TitlebarItem`, and `Smart Routing`.
- **Midnight & Olympus Brand Identity** — Sharp-hex 3-pillar SVG/PNG brand kit, `visual-identity.md`, and AA light-theme contrast.
- **Streamlined Commands & Onboarding** — Consolidated to 8 server + 4 TUI commands, plain-language Glossary, and landing-page READMEs.

### Added
- **tui** — full-screen `ui.router` `<scrollbox>` `/pantheon-artifacts` with `m` modal toggle, `/` search, `r` refresh, `g`/`G`, `[done/total]` progress, tables, and tasks
- **tui** — interactive `/pantheon-todo` panel (wrapped text, filter, live updates) and real `done/total` + progress bar in the sidebar `Tasks` block
- **tui** — Cockpit `Overview` (`Docs & Plans`), `Team` (live task/activity, `Enter` detail, permission/question alerts), and `Safety & Steps`, plus upgraded `HomeStatus`
- **gui** — Desktop Cockpit adds `TitlebarItem` for Inbox mode, 6 interactive tabs, split/bottom Inspector, `Tools & Health`, `Goals & Workstreams`, and `Session Tasks` (`Todo`)
- **gui** — clickable `Runs & Subagents` cards inspect `opencode.db` session summaries (`read-session-summary`) and jump to native tabs via `ctx.tabs.open`
- **gui** — `Docs & Plans` tab adds search, `[done/total]` badges, rich HTML/Markdown reader, and `/pantheon-artifacts`; Settings adds `UI & Cockpit` and `Risk Filter (J1)` controls
- **brand** — added Midnight (`#0B1020`) / Olympus (`#A896FF`) / Marble (`#F5F3FF`) / Success (`#49D9AB`) sharp-hex 3-pillar SVG kit, `pantheon-logo.png`, `pantheon-banner.png`, and `visual-identity.md`
- **docs** — added bilingual Glossary (`docs/reference/glossary.md`, `pt-BR`), `Accessible Communication Policy` (`AGENTS.global.md`), `capture-gui-screenshots.mjs`, and `test-desktop-sandbox.sh`

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **ui** — unified accessible EN/pt-BR labels (`Docs & Plans`, `Team & Flow`, `Team Board`, `Runs & Subagents`, `Safety & Steps`, `Risk Filter (J1)`, `Smart Routing`) across TUI and Desktop
- **tui** — Dispatch, tools/gate, version and Tasks rows in the sidebar are clickable; actionable items carry a `›`
- **commands** — consolidated 16 commands to 12: folded `/pantheon-consolidate` into `/pantheon-optimize --consolidate` and retired `/pantheon-updates`, `/pantheon-whats-new`, and `/dispatch`
- **gui** — Cockpit `Done`/`Blocked` KPIs smart-route to `Safety & Steps`, `Runs & Subagents`, or `Team Board` based on active data
- **agents** — aligned `themis` to risk-based review routing (removed stale 2-file/50-line fast-track rule) and added plain-language approval explanations to `zeus`, `athena`, and `iris`
- **docs** — rewrote `README.md` / `README.pt-BR.md` as product landing pages with comparison table and screenshots, and reorganized `mkdocs.yml` into a 10-stage progressive journey

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read
- **commands** — removed `/pantheon-consolidate`, `/pantheon-updates`, `/pantheon-whats-new` (`/whats-new`), and `/dispatch` (`/pantheon-dispatch`)

### Fixed
- **tui** — localized narrow `Sidebar` in pt-BR/EN, omitted empty `Speed:` rows, and stacked tool counts above safety status to prevent mid-parenthesis wrapping
- **tui** — Todo header counted only visible rows; Cockpit read removed V1 session accessors and showed an invented velocity graph
- **tui** — Swarm Gantt is windowed to the last 30 minutes (`-30m … now`) so older runs no longer squeeze live subagents into one cell
- **tui** — light theme: fixed dark selection fill under dark text; prevented right-edge clipping in wide-terminal artifact modals
- **tui/gui** — light theme: pastel greens/blues/oranges swapped for AA-contrast colors in the artifact reader, Todo, Cockpit, Settings, and Desktop panel
- **gui** — artifact count read a `.pantheon/plans` directory Pantheon never writes; tab strip no longer wraps and diagram/table borders join
- **tui** — sidebar Todo block now parses `todowrite` lists stored in `state.content` / `metadata.toolCalls` in code mode
- **platform** — added `windowsHide: true` across 18 subprocess sites (`src/pantheon/`, `src/mcp/`, `gui.tsx`, `pantheon-settings.tsx`) to stop Windows terminal flashes
## [v2.4.0] - 2026-11-28

### 🆕 What's New

- **Protected ephemeral-branch merge** — `merge_ephemeral` gates every merge on HEAD drift, content pins, leases and two-step tokens.
- **Step prerequisites** — `dependsOn` chains run on a locked atomic ledger, with a cascade rollback that is explicit and recoverable.
- **Strategy learning store** — an FTS5 index of per-step outcomes tracks candidate → proven → anti-pattern decay.
- **Opt-in HTTP cockpit** — a loopback, read-only, GET/HEAD-only window on the swarm, redacted by default.
- **Executable guardrails** — `scripts/guardrails.mjs` plus a `doctor` section catch unreachable hooks, stale locks and shared checkouts.

### Added
- **ledger** — `dependsOn` prerequisites, atomic locked writes, cascade rollback with an explicit `unblock_step`, `.pantheon`-free git checkpoints, anchored baselines (#508)
- **strategy** — `pantheon_strategy` tool and an FTS5 store of per-step outcomes with candidate → proven → anti-pattern decay (#510)
- **merge** — `merge_ephemeral` with HEAD-drift, content-pinned, lease and two-step token gates (#513)
- **cockpit** — opt-in loopback read-only HTTP cockpit, GET/HEAD only, redacted by default (#516)
- **guardrails** — `scripts/guardrails.mjs` and a `doctor` section covering hook reachability, stale locks, shared checkouts and ignore preconditions (#514)

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- **deps** — refresh the TUI toolchain and regenerate both lockfiles (#502)
- **ci** — `PR_MERGE_TOKEN` so merges trigger CI on main (#499)
- **biome** — ignore `.pantheon/deepwork` so local lint stops scanning a gitignored runtime artefact, while tracked `.pantheon/**` files keep their coverage
- **cockpit** — the default payload omits agent-authored free text and exposes only lengths; `?full=1` returns it verbatim over the tunnel

### Fixed
- **ci** — never merge on red; gate generated artifacts on the fast lane (#507)
- **ci** — auto-merge asked `gh pr view --json` for a field no `gh` version supports (#509)
- **ci** — auto-merge ran `gh` in a checkout-less job with no `GH_REPO` (#512)
- **hooks** — commit hooks were silently skipped in every worktree; hooks are now tracked and reachable, husky dropped (#511)
- **validate** — doctor tests asserted ambient machine state instead of a provisioned checkout (#515)
- **plugin** — re-pin the native Decisions tripwire (#506)
- **release** — wait for npm registry visibility before reconciling dist-tags (#500)
## [v2.3.4] - 2026-11-27

### 🆕 What's New

- **Swarm Mode (Phase 1–2)** — ephemeral worker hierarchy with `#seq` board handoffs, file leases, and deterministic replay.
- **File Leases on `init_step`** — `ownedFiles`/`forbiddenFiles` now block tool writes and shell redirects at the guardrail.
- **Real `wallClockMs` Enforcement** — workers abort mid-turn on timeout instead of merely accepting the field.
- **Windows Shell Auto-Detection** — `resolveShellBin()` finds Git Bash, `COMSPEC`, or `cmd.exe` with no manual patch.

### Added

- **swarm** — implement Phase 1 + Phase 2 Swarm Mode guardrails, leases, wait/deadlock, and replay (#495)
- **tui** — full TUI Settings parity, i18n, and session_v2 DAG detection (#494)
- **tui** — add full TUI Settings parity to GUI and fix session_v2 DAG detection (#493)

### Fixed

- **pantheon** — resolve Windows shell binary, enforce mid-turn wallClockMs, and wire init_step leases (#496)
- **tui** — modernize GUI Settings, fix live DAG telemetry, and harden ephemeral workers (#492)
- **tui** — read PanelProps.session as reactive getter in Desktop Cockpit (#491)
- **tui** — open Desktop Cockpit via ctx.layout.open and bump v2.3.4 (#488)

## [v2.3.4-beta.1] - 2026-11-26

### Fixed

- **gui** — fixed `/pantheon-cockpit` and `ComposerPill` opening via `ctx.layout.open("${ctx.id}:pantheon-cockpit", session)` (with `ctx.dialogs.open` fallback) and removed invalid `PanelTab.icon`.

## [v2.3.3] - 2026-11-26

### 🆕 What's New

- **Native Desktop GUI (`./gui-experimental`)**: Adds `Pantheon Cockpit` panel (Olympus Topology, Agora Board, Ephemeral & Bots, Settings).
- **Colorful TUI Olympus Topology**: Adds color-coded DAG tree and Gantt timeline rows to `/pantheon-cockpit` Swarm tab.

### Added

- **gui** — added `src/plugins/tui/src/gui.tsx` (`./gui-experimental` CJS bundle) with Electron `main(ctx)` IPC bridge and `/pantheon-cockpit` + `/pantheon-settings` commands.
- **tui** — added colorful `OLYMPUS TOPOLOGY (DAG)` tree and color-coded Gantt rows to `src/plugins/tui/src/cockpit.tsx`.

## [v2.3.2] - 2026-11-26

### 🆕 What's New

- **Modern Sidebar Todo Block**: Re-enabled `todo` block by default (`▸`/`○`/`✓`/`✕` glyphs + `done/total` counter) with Settings toggle.
- **Node `>=26.3.0` Compatibility**: Lowered `engines.node` from `>=26.4.0` so `plugin add pantheon-opencode` resolves `latest` on Node 26.3.
- **Legacy Agent & Command Cleanup**: Purges obsolete V1 agents and `pantheon-settings.md` from config scopes and agent transforms.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **node-engine** — lowered `MIN_SUPPORTED_NODE_VERSION` and `engines.node` from `26.4.0` to `26.3.0` across manifests, doctor, and docs.
- **tui** — enabled `sidebar.blocks.todo` by default with modern single-glyph markers and completion counter.
- **tests** — simplified `tests/pantheon/legacy-store-migration.test.ts` with reusable workspace and SQLite fixture helpers.

### Fixed

- **plugin** — removed obsolete V1-only agent IDs in `transformAgents` while preserving custom user agents.
- **migration** — classified V1-only agent/command files as `v1Obsolete` in `legacy-store-migration.mjs` and `src/plugins/tui/src/legacy-audit.ts`.

## [v2.3.1] - 2026-11-25

### 🆕 What's New

- **Release `dist-tags` Guard**: `release.yml` reconciles and asserts `latest`, `beta`, and `next` tags so stale V1 tags cannot resolve.
- **Hot-Reload Lifecycle Cleanup**: `plugin.setup()` disposes hook/transform registrations cleanly and guards stale handlers on reload.
- **Pin & Legacy `AGENTS.md` Cleanup**: Auto-unpins `@1.5.2`/`@next`, sweeps `npx`/npm caches, and strips copied `AGENTS.md` blocks.
- **Load-Time & TUI Compatibility Guards**: Fails loudly with remediation on sub-2.3.0 packages, host `<2.0`, or drifted TUI singletons.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **install-guard** — added `assertSupportedPantheonInstall` and `MIN_SUPPORTED_HOST_VERSION` (`2.0.0`) checks at plugin startup.
- **release** — added `Reconcile and assert npm dist-tags` gate in `.github/workflows/release.yml` to align `beta` and drop stale `next` tags.

### Fixed

- **plugin** — returned `Registration.dispose()` cleanup handle from `setup()`, added `isDisposed()` hook guards, and logged delegation denial context.
- **tui** — upgraded `SINGLETON` with version eviction and core/TUI version-drift toast notifications instead of silent failure.
- **migration** — unpinned `<2.3.0`/`@next` entries in config, swept stale `pantheon-opencode@*`/`_npx` caches, and stripped stale `AGENTS.md` blocks.
- **gate-c** — preserved standalone valid `/src/plugin` entries during startup migration so Gate (c) and local path installs stay registered.
## [v2.3.0] - 2026-11-25

### 🆕 What's New

- **8-Agent Canonical Roster & Ephemeral Archetypes**: Consolidated 14->8 fixed agents; retired roles run via `spawn_ephemeral`.
- **Swarm Board & Peer Handoffs (`pantheon_board`)**: Append-only `#seq` board for peer handoffs and `council-agora` debates.
- **Deterministic Plugin Watchdog**: Detects stalled, unreconciled, or quota-blocked jobs via `PantheonBus` with backoff alerts.
- **Ephemeral Operation Workers & Step-Runner**: Disposable `spawn_ephemeral` worktree sub-sessions, schema finish checks, and `fork`.
- **Cockpit Threads & Ranked Attention Queue**: Groups `2 Swarm` by Goal/Threads/Workstreams and ranks `decision` to `quota` alerts.

### Added

- **board** — added `pantheon_board` (`post`, `read`, `status`, `channel`) backed by `messages.ndjson` and `threads.json`.
- **watchdog** — added `SwarmWatchdog` (`swarm-watchdog.ts`) on `PantheonBus` emitting `swarm:stall:detected` and `[alert]` messages.
- **ephemeral** — added `spawnEphemeralWorker`, `EPHEMERAL_ARCHETYPES`, and `RETIRED_AGENT_ALIASES` with auto-cleaned sibling worktrees.
- **council** — added `src/skills/council-agora/SKILL.md` and `#seq`-cited targeted rebuttals with `[consensus]` / `[deadlock]` gates.
- **tui** — added `Goal -> Threads -> Workstreams`, ranked Attention Queue in `/pantheon-cockpit`, and `eph`/`swm` `/dispatch` labels.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **roster** — consolidated 14→8 canonical agents (`zeus`, `athena`, `apollo`, `themis`, `hermes`, `aphrodite`, `demeter`, `iris`).
- **step-runner** — added `validateStepFinishPayload`, `reuseSessionID` multi-turn reuse, and `forkStepContext` helper.
- **cockpit-events** — extended `PersistedCockpitEvent` with optional `seq`, `threadId`, `stepKey`, and `attentionCategory` fields.
- **zeus** — updated `roster.json`, `zeus.md`, `agent-coordination`, and anti-stall instructions for `pantheon_board` and watchdog.
## [v2.2.2] - 2026-11-24

### 🆕 What's New

- **100% Native Plugin-Only (`opencode plugin add pantheon-opencode`)**: Retired the `npx` CLI installer and file copying completely.
- **Full Legacy Auto-Cleanup**: Auto-removes old Python MCPs, `plugins/pantheon-tui`, `tui.json`, `.venv`, and copied assets cleanly.
- **In-App Data Purge & Native Sandbox**: Added confirmed TUI data purge in `/pantheon-settings` and plugin-only sandbox verification.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **install** — retired `bin/pantheon-init.mjs`, `scripts/install/opencode.mjs`, `scripts/sync-tui.mjs`, `scripts/install-mcp.mjs`, and 21 CLI-installer helpers; simplified `postinstall.mjs`.
- **tui** — updated `/pantheon-settings` Updates tab with two-step `Purge Pantheon data` (`purgeAllPantheonData`) and updated `doctor-state.ts`.
- **sandbox** — updated `scripts/test-opencode-sandbox.sh` and `validate-sandbox-install.mjs` to mount package root (server + TUI) with zero `.venv`.

### Fixed

- **mcp** — resolved `pantheon-code-mode` / `ChildProcess.spawn (.venv/bin/python3 scripts/code_mode.py)` ENOENT by auto-cleaning stale MCPs in JSON/JSONC.
- **migration** — guarded repo `.pantheon/code-mode` files with `isRepoSourceRoot` so native cleanup never deletes tracked repo scripts.
- **doctor** — added `opencode.jsonc` support, native plugin-root detection, and `--fix` legacy cleanup without requiring Python `.venv`.
## [v2.2.1] - 2026-11-20

### 🆕 What's New

- **Release Battery Integrity (13 Findings Resolved)**: Fixed CI gates, deterministic install suite assertions, and hook canary execution.
- **OpenCode Call Unification**: Fully eliminated legacy V1 residues and redundant version selection parameters (`opts.version`, `--version`).
- **Code Mode `todowrite` Compatibility**: Fixed schema and auto-permission rules for `todowrite` in Code Mode, preventing failures.
- **TUI Mouse Click Persistence**: Fixed artifact shortcut interaction where releasing mouse click closed windows prematurely.
- **100% Hermetic Test Suites**: All suites (quick, node, ts, pytest, install, tool-canary, sandbox) verified 100% green.

### Fixed

- **ci/release** — aligned release gates, enabled required test tiers, and fixed release context validation (GATE-01, GATE-02).
- **install** — unified install target on native OpenCode 2.x, resolved 38 deterministic test failures, and eliminated obsolete V1 parameters (INSTALL-01, INSTALL-02).
- **canary** — fixed OpenCode version parsing for SemVer strings in hook canary and added PACKAGE_ROOT fallback in tool canary (HOOKS-01, CANARY-01).
- **test-runner** — `scripts/run-node-tests.mjs`: fixed argument parser order requirement and repaired `npm run coverage` (RUNNER-01).
- **tui** — `src/plugins/tui/src/mouse-click.ts`: persistent window retention upon mouse click release in artifact shortcuts and dashboard elements.
- **todowrite** — enabled flexible schema handling and auto-permissions for Code Mode `todowrite` calls.

## [v2.2.0] - 2026-11-19

### 🆕 What's New

- **30 Native TypeScript Tools & Pillars 1–5**: LSP bridge, `ast_search`/`ast_rewrite`, git checkpoints, worktrees, and bugfix gates.
- **TUI Mission Control Cockpit (`/pantheon-cockpit`)**: 3-page dashboard (`Overview`, `Swarm` Gantt, `Flightdeck` gates) via `1–3`/`Tab`.
- **Step-Ledger Checkpoints & Verdict Remediation**: Isolated `ctx.session.create` steps, git rollback, and `pantheon_review_verdict`.
- **Interactive `/pantheon-forge` & Artifacts**: Stack detector (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`) & Mermaid viewer.
- **Live Dispatch Telemetry & Native Todo**: Sidebar counters (`mem`/`ctx`/`code`), child verbs, `?`/`!` badges, and Home/Sidebar links.
- **Worktree Memory, Hashline & Cache Hygiene**: Shared `.pantheon/` store, confined `hashline_edit`, and automatic stale cache cleanup.

### Added

- **cockpit** — `cockpit.tsx`, `cockpit-state.ts`, `cockpit-events.ts`: added 3-page `/pantheon-cockpit`, Home `◈ Cockpit` link, `.pantheon/telemetry` bus stream, and Mermaid replay export.
- **lsp-ast** — `lsp-diagnostics.ts`, `ast-tools.ts`: added `tsc`/Pyright/stdio + pooled TCP LSP proxy (`PANTHEON_LSP_TCP_ENDPOINTS`) and workspace-confined `ast_search`/`ast_rewrite`.
- **memory** — `memory-federation.ts`, `native-memory-tools.ts`, `tool-context.ts`: added read-only multi-repo knowledge federation (`PANTHEON_FEDERATED_REPOS`) and worktree-shared `.pantheon/`.
- **ledger** — `git-checkpoint.ts`, `step-runner.ts`, `step-ledger.ts`: added isolated `GIT_INDEX_FILE` snapshots, `execute_step` sub-sessions, `record_reproduction`, `rollback_step`, and auto-rollback.
- **orchestration** — `worktree-orchestrator.ts`, `review-verdict.ts`, `reproduction-gate.ts`: wired `ctx.worktree.transform` + `pantheon_worktree`, `pantheon_review_verdict`, and bugfix `RED` gate.
- **forge** — `scripts/stack-detector.mjs`, `stack-detector.ts`, `pantheon-forge.md`, `agent-forge-tool.ts`: added `/pantheon-forge` wizard, `detect_stack`, and `init --project` hints.
- **tui** — `artifacts.tsx`, `mermaid-ascii.ts`, `legacy-audit.ts`: added `/pantheon-artifacts` Unicode Mermaid viewer, Sidebar/Home quick links, `Native Tools (30)`, and stale npm cache cleanup.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **plugin** — `src/plugin.ts`, `tools.ts`, `delegation-enforce.ts`: registers all 30 native tools and 9 server commands, preserves `todowrite`/`todoread`, removes `/pantheon-settings` duplicate.
- **agents** — `src/agents/roster.json`: updated all 14 canonical agents with permissions and prompts for `ast_search`, `pantheon_worktree`, `execute_step`, and `pantheon_review_verdict`.
- **release** — `scripts/version-check.mjs`, `scripts/package-evidence.mjs`: validates `dist/tui.js` version match in `prepack` and package consumer tests.
- **docs** — updated `README.md`, `README.pt-BR.md`, `ROADMAP.md`, `docs/`, and `wiki/` with complete v2.2.0 architecture, 30 tools, Cockpit guides, and live TUI screenshots.

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read

- **tui** — removed the placeholder `Quotas & Spend` (`Cotas & Gastos`) tab from `/pantheon-settings`.

### Fixed

- **execute-after** — `src/pantheon/execute-after.ts`, `plugin.ts`: resolves `ast_rewrite` (`path`/`filesModified`) and relative `hashline_edit` paths against workspace `cwd` for post-edit lint & LSP.
- **sdk-parity** — `step-runner.ts`, `review-verdict.ts`: aligns `SessionApi` calls (`create`, `prompt`, `wait`, `remove`, `synthetic`) with `@opencode/client` and routes `BLOCK` to parent session.
- **hashline** — `src/pantheon/hashline/tool.ts`, `tool-context.ts`: confines relative paths to the active workspace root with symlink traversal checks.
- **tui** — `mermaid-ascii.ts`, `pantheon-settings.tsx`, `whats-new.tsx`, `index.tsx`: fixes CodeQL `js/bad-tag-filter` alert, Home `Tab` in `/pantheon-settings`, and enlarges `What's New` layout.
## [v2.2.0-beta.11] - 2026-11-19

### 🆕 What's New

- **Sidebar Turn Cost Crash Fix**: Exposes `model.turnCost` in `createSidebarModel` so multi-turn sidebars never throw `is not a function`.

### Fixed

- **tui** — `src/plugins/tui/src/index.tsx` & `tests/tui-sidebar.test.mjs`: export `turnCost` from `createSidebarModel` and add regression test.

## [v2.2.0-beta.10] - 2026-11-18

### 🆕 What's New

- **Persistent TUI Update Announcement**: Shows `↑ vX.Y.Z` in Home footer and Sidebar header plus localized toast notifications.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **tui** — `update-notice.ts`, `index.tsx`, `pantheon-settings.tsx`: hydrate cached update badges at boot, poll every 6h, and run `opencode plugin update` + reload.

## [v2.2.0-beta.9] - 2026-11-18

### 🆕 What's New

- **Unified Model Override Naming**: Removed legacy `V2` prefixes from model-override, escalation, and what's-new APIs and messages.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **pantheon** — `model-overrides.ts`, `model-command.ts`, `jev-escalation.ts`, `plugin.ts`: rename `applyModelOverride`, `applyModelOverrides`, `readModelConfiguration` and drop `V2` diagnostics.
- **tui** — `whats-new.tsx`, `index.tsx`: rename `maybeShowWhatsNewV2` to `maybeShowWhatsNew`.
- **tests** — `native-memory-tools.test.ts`: isolate `HOME`/`XDG_CONFIG_HOME` so host memories do not affect isolated test assertions.

## [v2.2.0-beta.8] - 2026-11-18

### 🆕 What's New

- **Bundled Asset Resolution**: Fixes `import.meta.url` lookup in `src/plugin/index.js` so all 14 agents and 25 skills load globally.
- **Native Slash Command Dispatch**: `/pantheon*` commands registered via `command.transform` now dispatch their markdown templates.

### Fixed

- **plugin** — `src/plugin.ts`: add `../agents/roster.json`, `../skills`, `../commands`, and `../../AGENTS.global.md` paths for bundled `src/plugin/index.js`.
- **plugin** — `src/plugin.ts` & `src/pantheon/local-orchestration.ts`: apply V2 `ModelRef` overrides on provisioned agents and add `../../routing.yml` fallback.
- **tests** — `tests/package-consumer.test.mjs`: verify bundled `pantheon-opencode/server` provisions agents, skills, commands, and references outside the repo root.

## [v2.2.0-beta.7] - 2026-11-18

### 🆕 What's New

- **Batched SQLite Migration**: Wraps legacy memory copies in one `BEGIN IMMEDIATE` transaction, fixing `ECONNRESET` on large DBs.
- **Startup Stamp & WAL Locking**: `.pantheon/.migration-v2.json` and `PRAGMA busy_timeout = 3000` enable sub-millisecond cold boots.

### Fixed

- **persistence** — `legacy-store-migration.mjs` & `tui/src/legacy-audit.ts`: batch `memories` inserts in `BEGIN IMMEDIATE` ... `COMMIT` and skip redundant FTS5 rebuilds.
- **memory** — `native-memory-tools.ts`, `legacy-store-migration.mjs`, `tui/src/legacy-audit.ts`: enable `PRAGMA busy_timeout = 3000` and `journal_mode = WAL` to prevent locks.
- **plugin** — `legacy-store-migration.mjs`: share `globalThis[Symbol.for('pantheon.legacy.migratedWorkspaces.v1')]` cache and stamp `.pantheon/.migration-v2.json` across instances.

## [v2.2.0-beta.6] - 2026-11-18

### 🆕 What's New

- **Per-Edit Diff-Scoped Lint**: `execute.after` runs single-file lint (`biome`/`eslint`/`ruff`) scoped to lines changed vs `HEAD`.
- **Escape-Hatch Guardrails**: Blocks unapproved lint suppressions (`eslint-disable`, `@ts-ignore`, `# noqa`) and lint config edits.
- **Proactive Project Specialist Forge**: Zeus detects stack gaps and asks via `question` before forging `.opencode/agents/<name>.md`.

### Added

- **plugin** — `src/pantheon/edit-guardrails.ts`: adds `evaluateEditGuardrail` (before-hook) and diff-scoped `runPostEditLint` (after-hook) with approval markers.
- **agents** — `src/agents/roster.json`, `src/agents/zeus.md`, `src/pantheon/agent-forge-tool.ts`: proactive project specialist discovery & confirmation gate.
- **tests** — `tests/pantheon/edit-guardrails.test.ts` and `tests/skill-decision-proactive.test.mjs`: cover diff filtering, suppression blocks, and forge prompts.

## [v2.2.0-beta.5] - 2026-11-18

### 🆕 What's New

- **Native Bundled Skills (`ctx.skill.transform`)**: `opencode plugin add` now auto-provisions all 25 bundled skills without `npx init`.
- **TUI Legacy & Drift Cleanup Panel**: `/pantheon-settings -> Updates` now scans and safely migrates/removes obsolete V1 & redundant files.
- **Global & Project Scope Symmetry**: Edit behavior gates for global (`~/.config/opencode`) or project (`.pantheon`) right inside the TUI.

### Added

- **plugin** — `src/plugin.ts`: registers bundled skills via `context.skill.transform` and uses `location.directory` for project overrides/presets.
- **tui** — `src/plugins/tui/src/legacy-audit.ts`: scans and cleans obsolete global/project files after safely migrating stores while keeping custom assets.
- **pantheon** — `src/pantheon/legacy-store-migration.mjs`: adds `scanLegacyArtifacts` and `cleanLegacyArtifacts` with scope confinement.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **tui** — `update-status.ts`, `pantheon-settings.tsx`, `index.tsx`: channel-aware update check, `gates.scope` switcher, and Legacy & Drift panel.
- **docs** — `README.md`, `README.pt-BR.md`, `bin/pantheon-init.mjs`: marks `npx pantheon-opencode init` deprecated in favor of `opencode plugin add`.

## [v2.2.0-beta.4] - 2026-11-18

### 🆕 What's New

- **Plugin Startup Migration**: `opencode plugin add` and plugin boot now automatically migrate legacy stores and purge stale files.
- **Cross-Workspace Global Continuity**: Migrated global memories and checkpoints persist in `~/.config/opencode/.pantheon` across all repos.

### Added

- **plugin** — `src/plugin.ts`: executes `ensureLegacyStoresMigratedOnce` during `setup()` (Phase -1) for both workspace and global OpenCode config roots.
- **pantheon** — `src/pantheon/native-memory-tools.ts`: adds non-destructive global memory inheritance and global `context_get` checkpoint fallback.
- **installer** — `scripts/sync-tui.mjs`: triggers legacy store migration and stale cleanup automatically during npm global `postinstall` upgrades.

## [v2.2.0-beta.3] - 2026-11-18

### 🆕 What's New

- **Automatic Store Migration**: Transparently migrates legacy SQLite memory, persistence, checkpoints, and session goals.
- **Stale Data & Vector Purge**: Automatically deletes obsolete SQLite persistence files, vector tables, locks, and expired entries.

### Added

- **pantheon** — `src/pantheon/legacy-store-migration.mjs`: automatic migration of legacy `memory.db`, `global.db`, `project.db`, `checkpoints/`, and `goals.json` into native stores.
- **installer** — `scripts/install/migrate.mjs`: runs `migrateLegacyStoresAndPurgeStale` during installation and updates to purge obsolete SQLite/vector/lock files.
- **tests** — `tests/pantheon/legacy-store-migration.test.ts`: end-to-end verification of legacy memory, context, persistence, and goal migration plus stale file deletion.

## [v2.2.0-beta.2] - 2026-11-18

### 🆕 What's New

- **Polyglot Core Specialists**: Upgraded `@hermes`, `@demeter`, and `@aphrodite` to be language- and stack-agnostic by default.
- **Custom Specialist Forge (`pantheon_agent_forge`)**: First-class native tool to create, inspect, list, and remove project specialists.
- **Next-Gen Orchestration Roadmap**: Added architectural roadmap for LSP diagnostics, sub-session step runners, and worktrees.
- **Post-Edit Structural Diagnostics**: Immediate syntax and structural verification on `edit`/`write`/`hashline_edit` tool outputs.

### Added

- **pantheon** — `src/pantheon/agent-forge-tool.ts`: `pantheon_agent_forge` native tool scaffolding custom `.opencode/agents/<name>.md` specialists with least-privilege permissions and TDD rules.
- **pantheon** — `src/pantheon/execute-after.ts`: post-edit structural and syntax diagnostics (`validatePostEditSyntax`) for `.ts`, `.tsx`, `.js`, `.mjs`, and `.json` files.
- **roster** — `src/agents/roster.json`: polyglot `@hermes`, `@demeter`, and `@aphrodite` core roles plus `@zeus` `pantheon_agent_forge` and `pantheon_step_ledger` grants.
- **docs** — `ROADMAP.md`, `README.md`, and `README.pt-BR.md`: Next-Gen Orchestration Evolution Plan (`2.2 GA` → `2.3`) and polyglot specialist documentation.

## [v2.2.0-beta.1] - 2026-11-18

### 🆕 What's New

- **In-Process Native Tools**: Added 16 native TypeScript tools (`memory_*` FTS5, `context_*`, `goal_*`, `code_*`, `pantheon_step_ledger`).
- **Step-Ledger & Proof Receipts**: Enforced mechanical verification gates (`exitCode === 0` after mutation) with SHA-256 receipts.
- **Zeus Prompt Budget Ceiling**: Reduced rendered `zeus.md` from 39.2 KB to 31.3 KB with configurable `MAX_RENDERED_AGENT_PROMPT_BYTES`.
- **Multi-Provider Catalog**: Expanded `CAPABILITY_TABLE` for Gemini, GPT-4o/4.1/5, Llama, Mistral, Codestral, Grok, Ollama, and OpenRouter.
- **Quotas & Spend Persistence**: Added durable `pantheon-quota.json` storage for session budget caps, alerts, and auto-compaction.
- **Zero-Init Command Provisioning**: Auto-provisioned all 8 `/pantheon-*` slash commands and 14 agents on `opencode plugin add`.

### Added

- **pantheon** — `src/pantheon/native-memory-tools.ts`: in-process `node:sqlite` FTS5 BM25 `memory_*`, `context_*`, and `goal_*` tools.
- **pantheon** — `src/pantheon/codemap-tools.ts`: polyglot TypeScript/JS/Python/Go/Rust symbol and dependency graph (`code_index`, `code_query`, `code_neighbors`).
- **pantheon** — `src/pantheon/step-ledger.ts`: `pantheon_step_ledger` mechanical completion gate wired to `execution-receipt.ts` and `themis-reflex.ts`.
- **pantheon** — `src/pantheon/swe-eval-harness.ts`: reproducible multi-file RED→GREEN engineering evaluation harness with hidden test suites.
- **mcp** — `src/mcp/pantheon-mcp-server.mjs`: hardened native Node.js MCP bridge with FTS5, path confinement, and SHA-256 manifest verification.
- **tui** — `src/plugins/tui/src/quota-state.ts`: Quota & spend tab with durable disk persistence in `pantheon-quota.json`.
- **plugin** — `src/plugin.ts`: `agent.transform` and `command.transform` auto-provisioning, `session.instructions.entry.put`, and OpenCode 2.2 session events.

### Fixed

- **build** — decoupled `tui.js` external import in `scripts/build-plugin.mjs` so `src/plugin/index.js` loads in Node 26 without `@opentui/solid`.
- **security** — enforced `NON_EDIT_AGENTS` and `NON_SHELL_AGENTS` role boundaries plus 120s timeout in `shell` and `hashline_edit` plugin tools.
- **plugin** — replaced dynamic `require('node:fs')` in `loadRuntimeOverrides()` with ESM imports so `pantheon-overrides.json` loads in runtime.
- **tools** — partitioned `todowrite` and `todoread` state by `sessionID` to prevent cross-session race conditions across parallel subagents.
- **scripts** — fixed `scripts/prune.mjs` `--apply --python` to remove only `.py`/`.pyc`/`__pycache__` entries rather than deleting `scripts/` wholesale.

## [v2.1.7] - 2026-11-16

### 🆕 What's New

- **Native Plugin Entrypoint**: Added root exports (`"."`, `"./server"`, `"./tui"`), enabling `opencode plugin add pantheon-opencode` support.
- **Interactive Compaction**: Wired `[compact]` button with pointer events and toast feedback triggering native session compaction.
- **Semantic Theme Polish**: Vibrant colors for turn cost, cache hit, reasoning tokens, and block header icons.
- **Next-Gen TUI Layout**: Dense bilateral row layouts (`justifyContent="space-between"`) matching the Next-Gen proposal without line wrap.
- **Telemetry & Cache Speed**: Cache hit percentage paired with generation speed (`Speed: 72 t/s`) on unified rows.
- **Tools & Verification Gate**: Tool execution counter paired with active test/safety gate (`tools: 14 (0 err)` + `✓ Gate: tests pass`).

### Added

- **plugin** — root `"."`, `"./server"`, and `"./tui"` package exports in `package.json` for unified OpenCode plugin loader support.
- **tui** — Next-Gen bilateral layouts for Context, Git status, and header metrics in `src/plugins/tui/src/index.tsx`.
- **tui** — `extractCompactionInfo`, `formatCompactionBadge`, `formatTokenAnatomySplit`, `resolveGateStatus`, and `isSessionPinned`.
- **tui** — `pinnedSessions` persistence and self-healing schema normalization in `src/plugins/tui/src/tui-prefs.ts`.
- **tests** — comprehensive unit and integration coverage in `tests/tui-sidebar.test.mjs` and `tests/tui-prefs.test.mjs`.

## [v2.1.6] - 2026-11-16

### 🆕 What's New

- **Deepwork Resilient Normalization**: Supported multi-decision blueprints, single-option policies, and string acceptance criteria.
- **Fail-Fast Anti-Mocking**: Prohibited fake mock servers on service ports to hide missing dependencies; fail fast with explicit errors.
- **Workspace Tool Directory**: Native shell tools dynamically resolve to the active project root rather than falling back to `$HOME`.
- **Atomic Skill Installation**: Enforced sequential `&&` chaining for `npx skills add` to prevent silent dropping of trailing targets.
- **Project Bootstrap Git Init**: `init --project` initializes an empty Git repo when absent, enabling worktree and branch support.
- **Decoupled Background Processes**: Mandated `setsid nohup <cmd> > <log> 2>&1 &` (or `disown`) for long-running service processes.

### Fixed

- **deepwork** — fixed `readPlan` schema rejection on single-option decision policies and auto-inferred acceptance criteria kinds (`test|command|file|manual`).
- **deepwork** — added atomic plan locking and safe temp files preventing write race conditions during concurrent decision resolutions.
- **tools** — flattened JSON schema for `pantheon_jev_decide` to eliminate upstream validator rejections on top-level `oneOf`/`anyOf`.
- **tools** — bound `shellTool` fallback execution directory dynamically to `hostLocationDirectory`.
- **mcp** — improved `pantheon-vision` error reporting with status code diagnostics and actionable fallback to native `vision_describe`.
- **tui** — removed duplicate todo block from settings preferences in favor of native sidebar.
- **agents** — updated Zeus and backend instructions with Fail-Fast, resource exclusivity, and decoupled server execution standards.

## [v2.1.5] - 2026-11-14

### 🆕 What's New

- **Risk-Based Validation (#444)**: Protocol distinguishes focused test slices, package suites, and mandatory repository CI gates.
- **Tool Execution Fallback**: Added `execute` alias executing commands via bash, preventing JS eval syntax errors on CLI commands.
- **CLI Execution Mandate**: Enforced CLI execution via `shell`/`bash` for binaries like `opencode-quota` with anti-panic search ban.
- **Scope Transparency (#444)**: `subtask_summary` explicitly reports validation scope and deferred pending repository CI pipeline gates.
- **Unified Skill Discovery**: Dynamic filesystem indexing of local and global skills; Zeus handoff passes explicit skill file paths.

### Added

- **tools** — added `execute` fallback alias executing workspace commands and scripts via `/bin/bash` in `src/pantheon/tools.ts`.
- **permissions** — whitelisted `opencode-quota` in `SAFE_DEV_BINARIES` and installer bash permission rules.
- **skills** — added dynamic filesystem scanner for `.opencode/skills` and `.agents/skills` returning real path and scope.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **tests (#444)** — enhanced `test-slice.mjs` with risk escalation triggers, validation scope reporting, and pending CI gate receipts.
- **instructions (#444)** — updated `test-economy` and `test-slicing` with risk-based validation protocol, anti-panic rules, and CLI mandate.
- **agents** — updated Zeus and specialist agent prompts in `roster.json` to mandate `SKILL.md` inspection before implementation.

### ✅ Closed Issues

- #444 - define risk-based validation protocol for pantheon agents

&lt;!-- Add new changes here.
     Canonical sections (docs/RELEASING.md): ### 🆕 What's New (curated highlights, ≤6 bullets ≤140 chars) →
     ### Added / Changed / Deprecated / Removed / Fixed / Security → ### ⚠️ Known Issues / ### ✅ Closed Issues.
     `node scripts/versioning.mjs apply --notes` pre-fills the generated sections from conventional commits.
     Running apply will move this section to a versioned entry and reset the template below. --&gt;
## [v2.1.4] - 2026-11-14

### 🆕 What's New

- **Global Install Shadowing (#424)**: Doctor check (H2b) detects multiple global binaries, dangling symlinks, and prefix skew.
- **Strict Test Slice Ordering (#442)**: Fixed `--test-name-pattern` flag ordering in `test:slice` so regex filters work during fix loops.
- **Security Boundaries (#441)**: Hardened `auto-permissions` and `zeusReadGuard` to exclude `.git/` and `node_modules/` from reads.
- **Universal Session Todos (#439)**: Granted `todowrite` and `todoread` across all 14 specialist agent manifests.
- **Session Auto-Discovery (#440)**: Automated active session discovery from environment and SQLite `opencode.db` for vision.

### Fixed

- **install (#424)** — added doctor check (H2b) for PATH shadowing, version skew check in `resolveStablePantheonRoot`, and sanitized npm env in `sync-tui.mjs`.
- **tests (#442)** — reordered `--test-name-pattern` before test path in `scripts/test-slice.mjs` so Node's test runner enforces filters during fix loops.
- **security (#441)** — enforced deterministic path checks in `auto-permissions.ts` and `zeusReadGuard` denying `.git/**`, `node_modules/**`, and traversal.
- **tools (#439)** — granted `todowrite` and `todoread` across all 14 specialist agent manifests in `src/agents/roster.json` and registered tool capabilities.
- **vision (#440)** — automated session ID resolution from `OPENCODE_SESSION_ID` and SQLite `opencode.db` (`session_v2`) for `vision_describe`.

### ✅ Closed Issues

- #424 - detect and prevent global install shadowing and prefix version skew
- #439 - expose todowrite and todoread across specialist agents
- #440 - auto-discover OpenCode session ID for vision_describe
- #441 - enforce .git and node_modules exclusion in auto-permissions and guards
- #442 - reorder test-name-pattern filter before file path in test:slice

## [v2.1.3] - 2026-11-14

### 🆕 What's New

- **Enforceable Test Slicing (#437)**: Added `test:slice` with selector discovery, duration tracking, and loop interception.
- **Workspace Auto-Permissions**: Scope governance auto-approves safe commands while preserving strict security boundaries.
- **Complete Todo Suite**: Activated `todoread` alongside `todowrite` with real-time TUI sidebar synchronization.
- **Declarative Agent Roster**: Centralized manifest `src/agents/roster.json` mechanically compiling all 14 specialist prompts.
- **Runtime Bug Fixes**: Added `shell` tool alias for OpenCode `bash` and removed wildcard restrictions in `zeusReadGuard`.

### Added

- **skills** — upgraded `test-slicing` skill with repo-first selector discovery, scope escalation protocol, failure/fix loop rules, and observable task receipts.
- **scripts** — added `scripts/test-slice.mjs` CLI (`npm run test:slice`) and `scripts/build-roster.mjs` compiler (`npm run build:roster`, `npm run check:roster`).
- **pantheon** — added `shell` execution tool alias and `todoread` session tool with status filtering in `src/pantheon/tools.ts`.
- **auto-permissions** — added `src/pantheon/auto-permissions.ts` with unconstrained test suite interception (`isUnconstrainedTestSuite`).

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — synchronized all 14 agent prompts from typed `src/agents/roster.json` manifest.
- **instructions** — updated `test-economy.instructions.md` and `agent-return-format.instructions.md` to require observable test execution receipts.
- **roadmap** — updated `ROADMAP.md` reflecting 2.1.3 active deliveries and 2.2.0 horizons.

### Fixed

- **tools** — added `shell` tool alias in V2 tools to eliminate `No tool named "shell" is currently available`.
- **guards** — replaced `hasGlobMeta` with semantic `isDeniedGlobPattern` in `zeusReadGuard` to allow `glob("*")` and `glob("**/package.json")` while strictly defending code roots.
## [v2.1.2] - 2026-11-14

### 🆕 What's New

- **Search & Worktree Freedom**: Removed search and read limits on .pantheon and active worktrees across Apollo, Themis, Athena, and Zeus.
- **Bilingual Portal & SVG Diagrams**: Added native EN/PT-BR language switcher and interactive Mermaid SVG diagram rendering to documentation.
- **Overhauled Quick Start**: Clarified Council vs Deepwork command roles, Fast-Track bypass, and interactive question gate in EN and PT-BR.

### Added

- **docs** — added `pt-BR/COMPATIBILITY.md`, expanded `pt-BR/INSTALLATION.md` with CLI flag matrix and flowchart, and expanded `cookbook.md` to 12 practical recipes in EN and PT-BR.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **docs** — revised Quick Start in EN and PT-BR with accurate routing, Fast-Track vs Deepwork distinction, native question gate flow, and Mermaid execution lifecycle diagrams.

### Fixed

- **agents** — removed all search and read restrictions on the `.pantheon/` folder and active worktrees in `@apollo`, `@themis`, `@athena`, and `@zeus`, excluding only `.git` and `node_modules`.

## [v2.1.1] - 2026-11-13

### 🆕 What's New

- **Interactive Question Gate**: Native OpenCode `question` tool strictly enforced for all open decisions in planning, with marked defaults.
- **Runnable Real-World Examples**: Complete production examples (`examples/saas-dashboard` & `examples/cli-tool`) with automated test suites.
- **Comprehensive Docs & Wiki**: Modernized guides portal (`docs/guides/`), interactive Mermaid capability matrix, and GitHub Wiki mirror.
- **V2 Legacy Cleanup**: Removed obsolete "V2" naming clutter across internal policy markers, visual context tags, tape scripts, and docs.

### Added

- **docs** — modern guide collection (`first-project.md`, `deepwork.md`, `vision.md`, `cookbook.md`), bilingual README tables, and interactive Mermaid decision diagrams.
- **examples** — `saas-dashboard` (React 19 + Fastify + CSV streaming + canonical Deepwork plan) and `cli-tool` (repo health checker CLI with tests).
- **wiki** — comprehensive GitHub Wiki mirror in `wiki/` (`Home.md`, `Agent-Matrix.md`, `Deepwork-Guide.md`, `Pantheon-Vision.md`, `FAQ.md`).

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — updated `@zeus`, `@athena`, and `prompt-refinery` to forbid dumping open questions into chat; required interactive `question` tool with marked `(Recomendado)` defaults.
- **core** — renamed internal markers to `<!-- pantheon-policy -->` and `<!-- pantheon-visual-context -->`; cleaned up legacy V2 file names.

## [v2.1.0] - 2026-11-12

### 🆕 What's New

- **Deepwork Canonical Plan**: Structured JSON ground truth (`plan.json`) and append-only event log with Mermaid DAG and zero HTML.
- **Vision Modernization**: Configurable Vision Model row in TUI Settings synced to `opencode-vision.json` and explicit `vision_describe`.
- **Project Skill Decision**: Proactive interactive question gate for external skills, strictly isolated into `.agents/skills/`.
- **TUI Settings Polish**: Full pt-BR localization across tabs, formatted status badges, and resolved title collision in Changelog tab.

### Added

- **deepwork** — canonical JSON-driven plan architecture, `pantheon_deepwork` tool, fail-first acceptance criteria, native `question` gates, and Mermaid DAG projections.
- **vision** — configurable vision model in TUI Settings (`Preset` tab), `.opencode/opencode-vision.json` support in Python MCP server, and explicit `vision_describe` guidance.
- **skills** — proactive interactive question gate for 1-click project-scoped installation (`.agents/skills/`) with execution delegated to `@hermes`/`@talos`.
- **tui** — Portuguese localization across tabs, rich system metadata in About tab, and formatted status badges (`< ativado >`, `< desativado >`).

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — updated Zeus rules in `src/agents/zeus.md` and prompts to forbid manual terminal commands and enforce project-isolated `.agents/skills/`.

### Fixed

- **vision** — eliminate prompt context clutter and raw HTML comment dumps (`<!-- pantheon-v2-visual-context -->`), ensuring models invoke `vision_describe`.
- **tui** — resolved title collision visual bug in Changelog tab by splitting on delimiters and omitting empty middle box for highlight rows.

## [v2.0.4] - 2026-11-12

### 🆕 What's New

- **Container & JupyterHub Support**: Auto-detect environments and relax directory trust checks via `PANTHEON_ALLOW_GROUP_WRITABLE=1`.
- **Decision Router Diagnostics**: New Section L in `doctor` validating router configuration and fault-tolerant CLI diagnostics.
- **Reactive Event Bus**: Zero-latency in-memory event bus replacing disk file polling for background job status updates.
- **Themis Local Reflex**: Self-healing loop enabling implementers to remediate lint and test slice issues without coordinator.
- **Execution Proof Receipts**: Cryptographic verification receipts with SHA-256 fingerprinting for completed agent subtasks.
- **Prefix Cache & Prompt Diet**: Deterministic prompt layering and distilled instructions maximizing KV-cache hit rate.

### Added

- **routing** — add `PANTHEON_ALLOW_GROUP_WRITABLE` environment variable and auto-detection for container environments (JupyterHub, Docker, Kubernetes).
- **doctor** — add Section L to `scripts/doctor.mjs` checking Decision Router configuration trust and budget ledger accessibility.
- **orchestration** — in-memory `PantheonBus` event dispatcher with zero-latency reactive notifications for background job lifecycles.
- **orchestration** — `ThemisReflexController` bounding inline implementer self-healing to 2 retries before escalating to Zeus.
- **orchestration** — `createExecutionReceipt` and `verifyExecutionReceipt` with SHA-256 content hashes and verifiable test slices.
- **orchestration** — `buildPrefixCachedPrompt` aligning agent prompts with provider KV-cache prefix retention specifications.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — distilled system prompts for Talos and Apollo stripping generic MCP governance to maximize fast-path throughput.

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read

- **cli** — remove obsolete V1 legacy wizard documentation and comments in `model-command.ts`.

### Fixed

- **routing** — relax `assertTrustedDirectoryChain` and `validateDirectoryTrust` to accept root/sticky ownership and permitted group-writable ancestors.
- **cli** — wrap `readUserDecisionRouterConfig` in `status` and `doctor` commands to report clean errors instead of crashing.
- **jev** — surface specific failure details for `CONFIG_UNAVAILABLE` in `runGatedNativeJevCall`.


## [v2.0.3] - 2026-11-11

### 🆕 What's New

- **Simplified TUI Architecture**: Plain-language labels for Jev Assistant, Operation Mode, Cloud API Access, and Safety Gate.
- **Two-Tier Architecture Planning**: Concise 1-page visual summary in chat with full technical blueprint saved to disk.
- **Interactive Question Prompts**: Native question tool integration for prompt refinery disambiguation and plan approval gates.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **tui** — align row labels and group titles across Decision, Autonomy, and J1 Safety in PT-BR and EN.
- **planning** — decouple Athena plan into chat-friendly Executive Decision Contract and disk-based deep technical blueprint.
- **agents** — grant native question tool to Zeus and Athena for interactive UI choices and confirmation dialogs.


## [v2.0.2] - 2026-11-11

### 🆕 What's New

- **Timezone Locale Auto-Detection**: Auto-detects Portuguese in Brazil (America/Sao_Paulo) even when Linux LANG defaults to C.UTF-8.
- **Reactive Settings Live Preview**: Immediate real-time preview of language and layout changes across settings tabs before saving.
- **Bilingual TUI Tab**: Localized layout presets, separator glyphs, bar shapes, and status toggles for PT-BR and EN.

### Fixed

- **tui** — auto-detect pt-BR via Intl timezone (America/Sao_Paulo and Brazilian states) when LANG/LC_ALL is C.UTF-8.
- **tui** — use reactive tuiPrefs signal in settings tabs to enable instant live preview of language switching.
- **tui** — fully localize TUI tab row labels, groups, and explanatory notes in Portuguese.


## [v2.0.1] - 2026-11-11

### 🆕 What's New

- **Bilingual TUI Settings**: Portuguese (pt-BR) and English (en) with system locale auto-detection and manual toggle in the TUI menu.
- **Decision Model Selector**: Interactive selector in TUI settings to cycle across all remote Jev models without manual JSON editing.
- **Modernized Council Synthesis**: Domain Authority table, Mermaid arbitration diagram, and immediate action checklist.
- **Modernized Strategic Planning**: Sub-10s test slicing, Mermaid workflow diagram, impact matrix, and rollback blueprint.
- **Demystified J1 Safety Ladder**: Plain-language descriptions for execution modes (shadow, enforce, off) and safety limits.

### Added

- **tui** — bilingual dictionary and locale resolution helper (PT-BR / EN) in settings-i18n.ts.
- **tui** — language preference in TuiPrefs with cycling options (auto, pt-BR, en) and live preview.
- **tui** — unit test suite in tests/tui-settings-i18n.test.mjs validating locale and tab rendering.
- **routing** — permanent interactive target selector cycler row in the Decision tab across all modes.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **council** — modernized Zeus council synthesis with Domain Authority matrix and Mermaid graph.
- **planning** — modernized Athena strategic planning template with sub-10s test slicing.
- **tui** — humanized settings labels for Decision Router, Selection mode, Egress, and J1 Ladder.
- **tui** — localized Autonomy tab notes for Goal Loop continuation, budgets, and risk gradient.

## [v1.7.0] - 2026-11-07

### 🆕 What's New

- **Typed decision router with a real budget**: delegation, skills, ORDER, rank, verify, review modes — budgeted, reconciled, ~$0.000025/call.
- **J1 risk gate with a ladder**: off / shadow / warn / enforce — high-risk calls demand explicit human approval, never bypassed.
- **agent-forge**: forge an OpenCode agent on demand — interview, draft, confirm, write to project or user scope.
- **Skill discovery with a trust cascade**: Anthropic catalog → skills.sh → raw GitHub; Jev ranks; you install.
- **prompt-refinery in three tiers**: clear requests pass; vague ones get a silent internal adjust; full contract is `>>`-gated.
- **Last version supporting the OpenCode V1 contract (1.19.x)** — the next minor targets OpenCode 2.x only.

### Added

- **routing** — `mode: "order"` on `pantheon_jev_decide`: real top-K ordering of 2-4 candidates with a per-candidate fit score (an ordinal on the 2..10 rubric, never a probability).
- **routing** — `mode: "verify"` accepts optional `state` evidence the claims are judged against; verdicts PASS / UNVERIFIABLE / FAIL with BLOCK fail-closed on missing or refused answers.
- **routing** — rank accepts up to 20 candidates (typesafe_rank contract) and `CANDIDATE_INVALID` names the accepted range.
- **routing** — the input envelope is enforced on EVERY path (explicit, presets, review, rank, verify): schemaVersion required, unknown keys rejected with the exact cause.
- **routing** — review accepts criteria objects (`{id, description}`) alongside strings; refusals carry the `CRITERIA_SHAPE` detail.
- **routing** — `CALLER_NOT_ALLOWED` names the remedy: allowlist via `PANTHEON_JEV_SPECIALIST_CALLERS` or route through Zeus.
- **skills** — `agent-forge`: forge an OpenCode agent on demand — interview, canonical draft, confirm, write to project or user scope; never overwrites.
- **skills** — prompt-refinery in three tiers with the trust-cascade discovery ranking.
- **install** — decision-layer extras (J1/J3 shadow gates, specialist callers) ship pre-checked in the interactive setup.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **routing** — the J1 escalation ladder: off / shadow / warn / enforce via `PANTHEON_J1_RISK_SCORE`, with `PANTHEON_J1_ENFORCE_THRESHOLD` (default 0.8).
- **routing** — enforce denies a high-risk call with the HANDOFF CONTRACT: the agent presents the refused call for your manual decision; your approval mints a hash-pinned, TTL-bounded pass.
- **routing** — `CALLER_NOT_ALLOWED` names the remedy (allowlist via `PANTHEON_JEV_SPECIALIST_CALLERS` or route through Zeus).
- **skills** — the discovery ladder ranks candidates with Jev `mode: "order"` and documents the trust tiers; `mattpocock/skills` referenced for the GitHub tier.
- **agents** — nyx back to observability & cost analytics (chaos/fuzz secondary); prometheus without the observability words; mnemosyne and talos descriptions aligned to the catalog.
- **agents** — plan-persistence contract: Athena returns the plan, Zeus persists PLAN.md.
- **install** — decision-layer extras ship pre-checked; the installer heals the stale agent-source poison in BOTH configs (.json + .jsonc), repairing orphan commas.
- **docs** — README with mermaid diagrams (escalation ladder, refine tiers, trust cascade); COMPATIBILITY table updated for the 1.7.x line.

### Deprecated

- **OpenCode V1 contract (1.19.x)** — supported through this release, deprecated afterward: the next minor targets OpenCode 2.x only.

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read

- **The lexical skills prefilter** — replaced by the full-catalog offer (the filter dropped the exact skill the state described).
- **The Console Jev free-variant route** and the legacy PR+SHA beta-version scheme.

### Fixed

- **routing** — "Agent not found: zeus": the installer heals the stale cwd-relative agent-source field in both configs (root cause of the vanished roster).
- **routing** — N4 USAGE_UNRECONCILED 100%: dead — field-verified reconcile on the OpenRouter route.
- **routing** — the dead-route holds freezing budgets: released with the schema v4 archive.
- **routing** — D1/D2 of the local router: gateStatus influences the decision (GATE_OPEN); artifact-management reachable via material-requirement.
- **tui** — the version embed ships at the release version (the package gate now fails a stale TUI dist).
- **doctor** — recognizes the installer's own V2 shape (`{ package, options }`).

### Security

- The input envelope is closed on every path; hostile-prose scans cover criteria, claims and candidates; gate messages never echo tool input; approvals are hash-pinned to the exact refused call.

## [v2.0.0] - 2026-11-11

### 🆕 What's New

- **OpenCode 2.x Architecture**: Official 2.0 release dedicated to OpenCode 2.x, removing legacy V1 shims for low latency.
- **Fast-Path Direct Dispatch**: Zeus executes direct implementation requests in 1 turn without mandatory planning or approval cascades.
- **Native Subagent Execution**: Parallel background subagents (task(background: true)) for non-blocking test and build workflows.
- **Implementer Tool Grants**: Added native glob, grep, and bash access across all implementers to eliminate discovery round-trips.
- **Prompt Diet & English Unification**: Condensed agent prompts by up to 70% and standardized instructions across all agents to English.
- **Full TUI Settings Suite**: Fullscreen settings overlay (/pantheon-settings) with Autonomy, Decision, TUI, and Doctor tabs.

### Added

- **agents** — Fast-Path Direct Implementation in Zeus routing direct coding requests immediately to domain specialists in 1 turn.
- **agents** — Native glob, grep, and bash permissions granted to implementers (Talos, Prometheus, Demeter, Hermes, Aphrodite).
- **agents** — Parallel background execution guidance for tests and builds using task(background: true).
- **tui** — Full-screen settings overlay (/pantheon-settings) with tabs for Autonomy, Decision, TUI Personalization, and Doctor.
- **tui** — Autonomy tab managing persisted goal loops, cooldown periods, and continuation caps.
- **tui** — Decision tab configuring Jev routing model, candidate selection mode, provider status, and egress consent.
- **skills** — In-process pantheon_skill_search with 24h query cache and test-slicing skill for fast bounded runs under 100ms.
- **routing** — Named-behavior overrides registered in routing.yml with pure loader and quarantine fallback.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — Condensed Hermes, Zeus, and Apollo prompts by up to 70%, eliminating tutorial boilerplate and saving >8,000 tokens per turn.
- **instructions** — Standardized all agent instructions and repository headers to English with zero-emoji enforcement.
- **install** — Native opencode plugin add pantheon-opencode flow, lean init, and automated sibling opencode.jsonc sync.
- **skills** — Progressive disclosure architecture separating core instructions (<120 lines) from references/.
- **council** — Assertive synthesis protocol with Domain Authority precedence and JEV arbitration.

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read

- 💥 **host** — Removed OpenCode V1 runtime contract, shims, and legacy bridge per ADR-0014.
- **install** — Removed interactive init wizard in favor of one-shot preview and /pantheon-settings configuration.

### Fixed

- **tools** — Replaced legacy shell permissions with native OpenCode V2 bash across all implementers.
- **tui** — Resolved tab squish and footer overlap on narrow viewports in settings window using flexWrap.
- **tui** — Fixed settings navigation loss and cyclic route structure errors when closing dialogs.
- **install** — Fixed missing pantheon tools caused by opencode.jsonc overriding opencode.json.
- **vision** — Reconciled temp-dir restart orphans and crash strays with disk cap.

## [v2.0.0-rc.2] - 2026-11-11

### 🆕 What's New

- **Token optimization**: Unified English instructions and condensed Zeus prompt to 73 lines with fast 1-turn bypass.
- **OpenCode V2 permissions**: Replaced legacy shell permissions with native bash across all implementers.
- **TUI settings stability**: Fullscreen settings view with flexWrap tabs and footer to prevent compression and overlap.
- **Sibling config sync**: Automated opencode.jsonc synchronization during install to guarantee pantheon tools.
- **Pruning CLI**: Added --deepwork and --worktrees flags to scripts/prune.mjs with clean reporting.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — Zeus prompt condensed to 73 lines with fast bypass and bounded read permissions.
- **agents** — Themis, Apollo, Athena, Hermes, and Zeus instructions standardized to English.
- **agents** — Cleaned emojis from all instruction headers and tables across src/instructions/.
- **install** — opencode.mjs synchronizes pantheon-opencode into sibling opencode.jsonc.
- **tui** — src/plugins/tui/src/pantheon-settings.tsx wrapped tabs and footer with flexWrap and capped dialog maxHeight.
- **scripts** — scripts/prune.mjs added findStaleDeepwork and findStaleWorktrees with zero emojis.

### Fixed

- **tools** — Fixed "No tool named 'shell' is currently available" by updating agent permission frontmatters to `bash: allow`.
- **tui** — Fixed squished tab labels and footer button overlap under narrow viewport widths.
- **install** — Fixed missing pantheon tools caused by opencode.jsonc overriding opencode.json.

## [v2.0.0-rc.1] - 2026-11-10

### 🆕 What's New

- **Release Candidate 1**: Inaugurating the RC series for Pantheon on OpenCode 2.x with verified production performance and low latency.
- **Agent token compaction**: Cleaned duplicated backend code from Prometheus and Apollo, reducing turn overhead by 8,150 tokens (-44.3%).
- **Pragmatism directive**: Eliminates bureaucratic deadlocks by authorizing safe diagnostic operations across Zeus, Themis, and Apollo.
- **Batched Suite TDD & test-slicing**: Full multi-endpoint suites implemented cohesively with deterministic test slicing in <100ms.
- **Proactive skill discovery**: Native skill search tool with 24h query caching and automated domain recommendations without shell access.
- **Live JEV verification**: 16/16 scorecard pass rate across local and remote providers ($0.0000238/decision) verified in sandbox app.

### Added

- **skills** — test-slicing (src/skills/test-slicing/SKILL.md): focused test execution with 10s budget and log noise suppression.
- **skills** — fast-path-execution (src/skills/fast-path-execution/SKILL.md): direct dispatch to specialists for bounded fixes.
- **skills** — batched-suite-tdd pattern added to tdd-with-agents: eliminates turn-inflation by validating multi-endpoint modules in a single sliced run.
- **tools** — pantheon_skill_search (src/pantheon/skill-search-tool.ts): in-process discovery tool querying local and external skills without shell permissions.
- **scripts** — in-memory search query cache with 24-hour TTL in scripts/skill-search.mjs to avoid redundant external CLI processes and latency.
- **sandbox** — full telemetry and simulation suite in ~/pantheon-sandbox/project-v2/app with native HTTP server, UI dashboard, and latency benchmarking.
- **tests** — regression tests in tests/tui-prefs.test.mjs (12 tests) and unit tests in tests/pantheon/skill-search-tool.test.ts.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — Apollo and Prometheus token compaction: removed 203 duplicated lines of Hermes backend code, saving 5,500 tokens per turn.
- **agents** — pragmatism directive: injected safe diagnostic authorization across Zeus, Themis, and Apollo to end analysis paralysis.
- **agents** — Athena visual planning: adopted modern linear phase structure, ASCII progress diagrams, and 3-tier refinement.
- **agents** — proactive skill discovery protocol in Zeus to propose ready-to-run package installations for specialized domains.
- **council** — assertive synthesis in zeus-council-synthesis.instructions.md with Domain Authority precedence and JEV arbitration.
- **install** — forward --project, --no-mcp, and --verbose in scripts/update.mjs to refresh configuration non-destructively.
- **hooks** — optimized format-multi-language.sh to parse tool inputs in a single Python inline execution instead of 3 subprocess spawns.
- **scripts** — lowered timeouts in scripts/skill-search.mjs from 60s/30s to 15s/10s for fast fail-open behavior.
- **docs** — streamlined README.md and README.pt-BR.md, trimming obsolete sections and detailing three visual execution tracks.

### Fixed

- **tui** — resolved TypeError on undefined prefs.layout.preset in src/plugins/tui/src/tui-prefs.ts.
- **agents** — fixed Zeus unable to search external skills under shell deny by providing in-process pantheon_skill_search tool.
- **tests** — dynamically bound catalog length in tests/pantheon/jev-decisions.test.ts.
- **bench** — fixed cost extraction bug in scripts/jev-live-probe.mjs and generated live scorecard in bench/results/j2-live-scorecard-2026-11-10.md.
- **sandbox** — fixed OpenCode 2.2+ runtime log detection in scripts/test-opencode-sandbox.sh.

### Security

- The input envelope is closed on every path; strict shell-deny boundary preserved with in-process tools without arbitrary command execution.

## [v2.0.0-beta.6] - 2026-11-10

### Added

- **tui** — the Autonomy tab: goal loop reachable (persisted mission, cooldown, continuation cap via `options.goal_loop`), decision budgets in-window, and the decision gradient documented
- **tui** — the Decision tab configures WHICH Jev: selection mode, explicit provider/model target, egress consent toggle, and per-provider key STATUS (values never enter the window)
- **tui** — a TUI tab: personalize sidebar lines/blocks, Context detail rows, gauge style, footer lines — durable storage, applied live
- **skills** — prompt-refinery: diagnose-first loop, blocking questions for materially-different readings (Jev `choice` when active), response format, self-check
- **skills** — skill-search ranks lexical relevance before the canonical boost ('webapp-testing' buried 'contract-testing')

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **install** — a TTY `init` is banner → preview → ONE authorization; runtime config lives in `/pantheon-settings` or explicit flags

### Fixed

- **tui** — settings closes again: composer mode layers ate escape/q, and close-with-staged dialog was invisible on a route page
- **tui** — navigate-back threw "cyclic structures" (live route object): routes sanitized to the plain store shape
- **tui** — header showed vunknown: the version embed is authoritative now
- **tui** — Decision budgets write live; goal-loop caps bounded (1..200, cooldown ≥1s)
- **install** — every boot toasted "Plugin failed: …/src/plugin-v2": the dead 1.7-era bridge path is pruned on registration
## [v2.0.0-beta.5] - 2026-11-09

### Added

- **tui** — settings gains a **TUI** tab: sidebar header lines/blocks, Context detail rows, gauge style (`both/bar/percent/off`), footer lines — durable storage, live on save

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **install** — the interactive wizard is removed: a TTY `init` is banner → preview → ONE authorization (default no); runtime config lives in `/pantheon-settings` or explicit flags

## [v2.0.0-beta.4] - 2026-11-09

### Added

- **tui** — the settings window becomes a full-screen tabbed window (the OpenCode Quota shape): a tab header (`1-9`/`tab`), grouped setting rows with `←/→` value cyclers, a note column, and draft semantics — `ctrl+s` saves staged changes through the per-surface guards, `ctrl+r` resets the tab, `esc` with staged changes confirms before discarding, and every refusal (corrupt overrides, missing egress consent) surfaces in a warning notice line
- **tui** — the settings surface moves to the host's router page: true full-screen, opens from the home route and sessions (`ui.router.register` + `navigate({type:'plugin'})`, the bundled opencode.diffs pattern); hosts without it fall back to the dialog with the same commands

### Fixed

- **tui** — settings navigation no longer loses keys to the dispatch panel: the settings keymap layers register once at setup with priority 1, and the dispatch panel's layer sleeps while a Pantheon settings surface is open (the beta.2 "navigation stopped working" field report, diagnosed from the host binary's conflict-resolution order)

## [v2.0.0-beta.3] - 2026-11-09

### Fixed

- **update** — the global-install guard refused npm's own symlinked bin layout: `prefix/bin/pantheon-opencode` is a symlink into the package, so `pantheon-opencode update` answered the checkout refusal on every symlink-creating install. The running side follows links now; `npm link` stays refused (the installed entry itself must be a regular directory).


 Running `node scripts/versioning.mjs apply` will
## [v2.0.0-beta.2] - 2026-11-09

### Added

- **tui** — the settings window becomes a sectioned window (`tab` cycles sections): Gates & Overrides, Decision Model, Model Preset, J1 Risk Gate, Updates, Doctor, About
- **tui** — Decision Model section: enable/disable the decision router live — the runtime re-reads the config on every gated call; egress consent stays CLI-owned and enabling remote candidates without it is refused
- **tui** — Model Preset section: activate any routing.yml preset globally (atomic write, `.bak` backup); `none` deletes the marker; a project marker wins every runtime candidate list and shows read-only
- **tui** — J1 Risk Gate status section: ladder mode, enforce threshold, effective gate state — the env-only config is displayed, never written (a file surface is a runtime-plugin change, deferred)
- **tui** — Updates section: channel classification (prerelease suffix → `beta`), last-check state, and a `Check now` action against the registry dist-tag matching the running channel; a stable install is never advertised a beta
- **tui** — Doctor section: install-version drift (H2), Node floor, overrides-file validation (K), decision-config health — file-derived checks only; process/network checks stay in `pantheon-opencode doctor`

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **tui** — the typecheck gate points at real files: the old includes referenced deleted V2 entries, so nothing had been type-checked since the rewrite; the settings modules typecheck under the repo's strict settings and update-notice's latent violations are fixed

### Fixed

- **tui** — the settings window is closable again: `dialog.clear()` inside the host's dismissal path re-entered the dialog stack and left the window permanent (beta.1 field report)
- **tui** — overrides state guards: a corrupt global overrides file refuses writes instead of silently dropping the other entries on the next toggle; `replace` entries survive disable (content preserved) and restore on re-enable; project-file entries show a `(project)` marker and are not togglable from the window

## [v2.0.0-beta.1] - 2026-11-08

### Added

- **skills** — progressive disclosure across the corpus: `references/` + Routing tables, 120-line core budget, lock pins every reference; instruction-forge doctrine skill
- **routing** — named-behavior overrides: registry in routing.yml, pure loader, installer skip/replace, doctor validation with --fix quarantine
- **validate** — structural instruction evals (tests/eval) in the regular node tier; the secret-mask parity pins the single TypeScript copy
- **install** — native plugin-add happy path (`opencode plugin add pantheon-opencode`); npx init demoted to the 1.x migration path
- **routing** — Jev choice ceiling 32 with reserved host-skill slots (host skills always ride, field report beta.15)
- **tui** — `/pantheon-settings` window (palette: `Pantheon: Settings`): keyboard-first toggles for the runtime gates, writing the global `pantheon-overrides.json` the installer and doctor consume

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **plugin** — one generation, canonical names: src/plugin.ts, decision-* modules, tui/server TUI, PANTHEON_* env vars
- **installer** — the probe must confirm OpenCode 2.x before any write; the singular plugin key is legacy cleanup; version-gate tests speak the refusal contract
- **doctor** — named-behavior override validation (check K) with --fix quarantine; the report names its source database

### Fixed

- **vision** — temp-dir reconciliation: restart orphans in `pantheon-vision` become visible to the LRU disk cap again, and crash strays (`.tmp-<pid>`) are swept age-guarded

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read

- **plugin** — the OpenCode V1 contract (1.19.x hosts): V1 plugin, bridge, hooks, goal-loop lifecycle, tool-ceiling, presets application
- **validate** — the v1-permission canary proofs and the dual-generation test branches

### Security

- vision-local mime detection linearized (js/polynomial-redos); budget child scripts pass data via argv (js/bad-code-sanitization); the egress endpoint assertion parses URLs
## [v1.7.0-beta.1] - 2026-11-07

## 🆕 What's New
- **`mode: "order"`** no Jev: ordenação real de 2-4 candidatos com score por candidato (rank escolhe vencedor; order classifica a shortlist).
- **J1 approval gate** com escada off/shadow/warn/enforce: chamada de risco alto exige APROVAÇÃO EXPLÍCITA do usuário (hash-pinned, TTL 15min) — nunca contorno.
- **`agent-forge`**: cria um agente OpenCode sob demanda — entrevista, rascunho canônico, confirmação, gravação em escopo projeto/global.
- **prompt-refinery em 3 níveis**: pedido claro passa intacto; ajuste mínimo interno (≤15 linhas); contrato completo só com `>>`.
- **Descoberta de skills com cascata de confiança**: catálogo canônico Anthropic → skills.sh → GitHub cru, ranqueado por Jev order; instalação só pelo usuário.
- **Correções do campo**: criteria-objeto no review, banda UNVERIFIABLE no verify com evidência (`state`), jsonc heal (o veneno que sumia com o roster), D3 PT-starvation,CRITERIA_SHAPE com remedio, verify band edges.
- **Jev REAL**: 275 decisões reconciliadas, $0.0068 acumulado (~$0.000025/decisão).


 - 2026-11-07

## 🆕 What's New
- **skills** — the three-tier refine — minimal adjust default, full contract via >> only
- **skills** — the refinement tiers — internal minimal adjust, >> full contract
- **routing** — the pre-stable cost inventory
- **skills** — the enhancer references and project-convention priority
- **skills** — the three-tier refine — minimal adjust default, full contract via >> only
- **routing** — the external-ref regressions
- **routing** — the criteria object form and the fixture-vs-work rule
- **install** — the deterministic refine trigger
- **skills** — agent-forge on-demand agents and the order-mode discovery ladder
- **routing** — the J1 approval gate — explicit ask, hash-pinned pass
- **routing** — the J1 enforce handoff contract — risk hands off to the human
- **routing** — the order mode (top-K ordering) and the noul rename
- **routing** — the J1 escalation ladder (off/shadow/warn/enforce) and the caller-refusal remedy
- **skills** — the prompt-refinery contract and the nyx observability restore
- **install** — one coherent setup summary — inline warnings, project-only worktree box, flags hint
- **routing** — the beta.12 field acceptance record
- **tui** — the paginated What's New window with the curated summary contract

## 🐞 Fixed
- **install** — the jsonc heal repairs orphan commas
- **config** — the jsonc heal and the venv-aware test:ci
- **validate** — the V2 package probe
- **routing** — the local-router D3 PT fallback and the D4 polarity docs
- **install** — heal the cwd-relative agent source field — the Agent-not-found root cause
- **routing** — the beta.13 field report — verify evidence, popularity parser, stable plugin root
- **routing** — the field-report corrections — descriptions ride, envelope everywhere, rank 20, gate influence
## [v1.6.3-beta.28] - 2026-11-07

## 🆕 What's New
- auto-continue split: core 2,656→1,003 tokens, the cooldown/timeout/checkpoint details moved to references/ (read under demand). The checkpoint contract is intact — the test follows the move.
- prompt-refinery tiers finalized: Tier 1 is an INTERNAL minimal adjust (the user sees the work begin, no approval ceremony; generous scope when the request demands); the six-section contract is EXCLUSIVELY the >> prefix; clarifying questions ride the native question tool.
- Descriptions trimmed keeping triggers (mnemosyne, agent-forge, prompt-refinery); skill-creator referenced in agent-forge.

## [v1.6.3-beta.27] - 2026-11-07

## 🆕 What's New
- prompt-refinery em TRÊS níveis com custo controlado por limite de saída (não por tier de modelo): pedido claro passa intacto; o sinal determinístico dispara o AJUSTE MÍNIMO (≤15 linhas — PT corrigido, estrutura leve); o contrato completo de seis seções é EXCLUSIVO do prefixo `>>`. Referências incorporadas: prompt-enhancer (opt-in, cap, fail-open) e prompt-improver (nudges self-cancel-cheap, clarificação com opções). Falha = fail-open; convenções do projeto têm prioridade sobre defaults.

## [v1.6.3-beta.26] - 2026-11-07

## 🆕 What's New
- The installer heals the stale agent-`source` field in the sibling opencode.jsonc too — the field that kept the roster invisible outside the config dir even after the .json heal (field beta.25: sessions fell back to the default agent and pantheon_jev_decide was nowhere).
- `test:ci` prefers the repo venv when present, so the Python tier runs the pinned fastmcp/mcp instead of whatever the system python has.

## [v1.6.3-beta.25] - 2026-11-06

## 🆕 What's New
- The external-research regressions: three refiner fixtures (cited-scenario analyzes, direct-vague contracts, bounded-fix executes), skills review hardened (origin/adoption are signals, dangerous content blocks regardless of popularity), and the order score documented as an ORDINAL on the 2..10 rubric — never a probability.
- The beta.24 battery #10 exact PT payload is a regression test now (the CRITERIA_SHAPE fix holds under its exact shape).

## [v1.6.3-beta.24] - 2026-11-06

## 🆕 What's New
- Refinement is now DETERMINISTIC: the local router computes `refineRecommended` from pure text rules (multi-concern, no acceptance criteria — PT+EN; one-liners never refine; explicit criteria suppress). No Jev, no model judgment, zero cost — badly structured prompts get the refine signal before they can degrade processing, and zeus treats the signal as obligatory.

## [v1.6.3-beta.23] - 2026-11-06

## 🆕 What's New
- Doctor recognizes the installer's own V2 shape again (`{ package, options }` was never probed — a healthy config read as "no V2 generation registered").
- TUI version embed rebuilt (the footer no longer says beta.15).
- The prompt-refinery contract is bound to the FIRST turn: no reads, no dispatches before it (field evidence: discovery-first burned a delegation and still ended in the same questions).

## [v1.6.3-beta.22] - 2026-11-06

## 🆕 What's New
- `agent-forge` skill: ask for a dedicated agent ("cria um agente de reviews de PR") and Pantheon interviews you, drafts the canonical agent file (least-privilege permissions, registered-tools-only grants, the governance ladder), confirms, and writes it project- or user-scoped — the host loads it on the next session.
- Skill discovery now ranks with Jev `mode: "order"`: the top cascade candidates return a full descending ordering with fit scores, not a single winner. `mattpocock/skills` joins the GitHub tier as a known-good reference repo.

## [v1.6.3-beta.21] - 2026-11-06

## 🆕 What's New
- The J1 enforce block is now an APPROVAL GATE: a high-risk call is denied with an ask — the agent questions the user under a `j1-approval-<hash>` marker; an affirmative answer mints a hash-pinned, TTL-bounded (15 min), session-scoped pass for that exact call, and the retry executes (and records). No observed answer, no pass — fail-closed.
- QA beta.20 fixes: verify verdict band precedence (0.35–0.65 UNVERIFIABLE inclusive; PASS strictly above), order maps scores back to the caller's candidate ids, `=shadow` no longer reads as off, scorecard count/cost honesty.

## [v1.6.3-beta.20] - 2026-11-06

## 🆕 What's New
- The J1 enforce block is now a HANDOFF CONTRACT: a high-risk call is denied with instructions to present it to the user for a MANUAL decision — no executing, no working around; the message names the levers (threshold, mode, rerun without the risky step).

## [v1.6.3-beta.19] - 2026-11-06

## 🆕 What's New
- Local router D3 fixed: a PT-BR delegation no longer starves on skills — when the English-lexical prefilter matches nothing but the agent is known, the agent's curated delegation-relevant grants feed the turn (same domain, EN fed / PT starved was the four-report-old field bug).
- D4: the complexity dimensions' polarity is documented where it bit — higher = riskier/less contained (boundedness:2 is POORLY bounded), aggregate label = max(dimensions).

## [v1.6.3-beta.18] - 2026-11-06

## 🆕 What's New
- `mode: "order"`: ORDER 2-4 candidates by fit — one score question per candidate, the descending ordering with per-candidate scores comes back (nulls visible, last, never guessed). Rank picks a winner; order ranks the shortlist.
- The review questions are self-documenting now: `quality` (score) and `needs_review` (predicate) — "noul" was the decision model's internal archetype leaking into user-visible payloads.

## [v1.6.3-beta.17] - 2026-11-05

## 🆕 What's New
- The J1 gate is now a ladder: off / shadow / warn / enforce (PANTHEON_J1_RISK_SCORE). Enforce awaits the bounded gate and DENIES a high-risk tool call in-session, with the threshold configurable (PANTHEON_J1_ENFORCE_THRESHOLD, default 0.8). Shadow stays the default-on behavior.
- CALLER_NOT_ALLOWED refusals now teach the fix: allowlist the caller via PANTHEON_JEV_SPECIALIST_CALLERS or ask Zeus to route.
- Plan persistence contract: Athena returns the plan as her response; Zeus persists PLAN.md — no more refused write attempts on deepwork plans.

## [v1.6.3-beta.16] - 2026-11-05

## 🆕 What's New
- `prompt-refinery` skill: a vague multi-part request is refined into a structured contract (objective, slices, acceptance criteria, open questions with defaults) shown for confirm-or-adjust BEFORE executing — one planning turn on the session model.
- Skills mode offers the full local catalog + host skills — the lexical prefilter could drop the exact skill you described (codemap → none 0.88). candidateSource still reports the pool.
- nyx returns to observability & cost analytics (owner intent), prometheus drops those words — the routing you expected now matches the catalog.

## [v1.6.3-beta.15] - 2026-11-05

## 🆕 What's New
- "Agent not found" fixed: the installer stops writing the cwd-relative agent `source` provenance and heals it away from existing installs — the host 2.2.5 resolved it against the session cwd and the whole roster vanished outside the config dir.

## [v1.6.3-beta.14] - 2026-11-05

## 🆕 What's New
- pantheon-tui loads on every boot again: the server stub now exports the definition object host 2.2.5 requires (was ~3 load failures per boot, forever).
- verify accepts optional `state` evidence and reports UNVERIFIABLE for the 0.35–0.65 band — false and "could not tell" are no longer the same verdict.
- The skills-search popularity parser reads K/M counts — the most popular results no longer vanish from the skills.sh tier.
- The installer never leaves the plugin registered into the volatile npx cache (the intermittent plugin-death root cause); the preflight also covers pure-V2 configs now.
- prometheus's description names observability/tracing — the reform's domain split is now visible to the router.

## [v1.6.3-beta.13] - 2026-11-05

## 🆕 What's New
- One coherent setup summary: a single closing block instead of two competing "Next steps" lists.
- Warnings restate their text inline — no more hunting for what scrolled past.
- The worktree guidance box is project-only (a global install from $HOME showed a nonsense path).
- The banner now prints the exact `source` line for the decision-layer flags file — the silent-off gap fixed.

## [v1.6.3-beta.12] - 2026-11-05

## 🆕 What's New
- Delegation answers are domain-aware again: agent descriptions ride with every choice — live probe 5/5 exact (FastAPI→hermes, WCAG→aphrodite, Alembic→demeter, security→themis, poem→none).
- The input envelope is enforced on EVERY path now: presets, review, rank and verify all refuse missing/unknown keys with the exact cause.
- Rank accepts up to 20 candidates (typesafe_rank contract) and names the accepted range on refusal.
- Skills results report where the candidates came from (`candidateSource`), ending silent prefilter misses.
- The local router respects open gates: review/approval required → abstain (`GATE_OPEN`), never route around.

## [v1.6.3-beta.11] - 2026-11-05

### 🆕 What's New
- Measured MCP usage policy across the roster — governance ladder byte-identical in all 13 specialists.
- Skill-discovery pipeline with the trust cascade: Anthropic catalog → skills.sh → GitHub; Jev ranks, you install.
- Dead-route holds release (ledger schema v4) — the fix for budgets frozen by removed routes.
- Roster reform: nyx re-scoped to chaos & adversarial, talos aligned to hotfix, domain docs per agent.
- Jev validated end to end in the field: N4 dead, verify field-verified, sandbox 28/28.

### Added

- **agents** — The roster reform, measured: the governance ladder (session context → free local selector → one typed Jev question → MCP last resort, with the durable-store, milestone-checkpoint and one-pass-vision rules) now sits byte-identical in all 13 specialist agents, pinned by `tests/agent-mcp-policy.test.mjs`; nyx is re-scoped to its intended chaos & adversarial identity (its observability body duplicated prometheus and left fuzzing uncovered — the observability material moved to prometheus); mnemosyne's description names its memory-MCP curation ownership; the live scorecard's talos scenario now matches the real hotfix-express-lane identity. Post-reform live scorecard: 14/16 exact, 8/8 on the zero-dispatch agents.
- **skills** — The skill-discovery pipeline: installed pool first (one Jev `mode: "skills"`), then one read-only search across the trust cascade — the canonical `anthropics/skills` catalog first (so `pdf`/`docx`/`mcp-builder` outrank the clones popularity ranking surfaces), the skills.sh index with install counts, then raw GitHub `SKILL.md` code search (8,480 hits where the index offered three) — via `scripts/skill-search.mjs` emitting tier-ordered `{skill, installs, url, source}` JSON, pinned by `tests/skill-search.test.mjs`, then one typed Jev choice question ranking the candidates (only names/counts/descriptions cross — skill contents are untrusted), then the winning candidate is PROPOSED to the user with the project-scoped install command. Pantheon never installs; the review is the user's. The ladder is documented in `docs/reference/native-decisions.md` and carried in `zeus.md`.
- **routing** — `decision-router holds release --provider <dead> --reason "<why>"`: the administrative correction for holds of routes that no longer exist (they can never reconcile and froze budget forever — the mechanical story behind the mid-month Jev die-offs). Ledger schema v4 adds the immutable `released_holds` archive; live providers are refused, their holds roll off with the period. First field application: the 10 `jev-free` fossils of the removed free route released, $1.00 of reserved budget freed.
- **mcp** — `bench/mcp-usage-audit.mjs`: the measured native-MCP usage audit (transcript, memory db, persistence kv, bench lines → dated report in `bench/results/`; reports are local-only, they carry bounded session excerpts). First run measured the whole field history: 5.7k memory touches, 2.5k persistence, 84 vision — the verdicts and cost model live in `docs/mcp-tools.md`.

- **agents** — The 14-agent domain-artifact analysis (docs/agents/README.md): each specialist owns its domain's durable file — aphrodite keeps docs/ui/conventions.md current whenever the project has a graphical surface, demeter docs/data, hermes docs/api, prometheus docs/infra — read-first, propose-when-missing, update-only-what-you-changed; new exclusive per-agent tools fail the measured bar (grants already enforce the exclusivity that pays).


### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — The zeus usage policy is measured, not decorative: `memory_store` takes durable, reusable facts only (session narration goes to a checkpoint or nowhere; per-project namespaces; update instead of duplicate), checkpoints fire at milestones only (never per turn, never re-saving an unchanged key), and vision runs one pass per image (zeus and aphrodite) — each vision call is real gateway spend. The contradictory store phrases that produced the narration excess are gone, pinned by `tests/agent-mcp-policy.test.mjs`.

## [v1.6.3-beta.10] - 2026-11-04

### Fixed

- **routing** — The Jev input envelope is enforced: schemaVersion is required (SCHEMA_VERSION_INVALID) and unknown keys are rejected (UNKNOWN_INPUT_KEYS) — the declared contract is now the enforced contract (field report N2/N3).

<!-- beta.7–beta.9 were landed together in 548fc6d; separate commits for these releases are absent from repository history. Per-beta attribution follows that commit’s grouped changelog snapshot. -->

## [v1.6.3-beta.9] - 2026-11-04

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — The live scorecard now runs the full 13-specialist catalog (was a 5-agent sample); first full-catalog run: 6 exact hits, 2 domain-adjacent judgment calls, measured per agent.
- **agents** — Zeus gains consolidated MCP call-timing rules: when to recall, when to store, when to checkpoint, when vision fires, and the escalation order (local selector -> Jev -> MCP last resort).

## [v1.6.3-beta.8] - 2026-11-04

### Added

- **routing** — The v3.1 **rank** and **verify** primitives on `pantheon_jev_decide`: `mode: "rank"` picks the winner among up to 8 candidates with a fit score (the host answers one scalar per question, so full ordering is impossible — documented); `mode: "verify"` checks 1–4 claims as predicate questions with **BLOCK fail-closed**. Hostile inputs rejected. Zeus-only, same gate chain.

## [v1.6.3-beta.7] - 2026-11-04

### Added

- **routing** — `jev-live-probe.mjs`: the operator-run live measurement tool. `--ping` only resolves the configured route locally (exit 0 when valid; no provider call); `--scorecard` runs the 16 configured live scenarios against that route and writes the dated scorecard into `bench/results/`. First live run: 7/8 correct specialist picks via OpenRouter.

## [v1.6.3-beta.6] - 2026-11-04

### Added

- **install** — The setup wizard gains a **decision-layer step**: the shadow gates (`PANTHEON_J1_RISK_SCORE`, `PANTHEON_J3_ESCALATION`) and the specialist-caller allowlist (`athena,themis`) become first-class setup choices, written to `~/.config/pantheon/decision-flags.env` (source it from your shell profile). All advisory/shadow; none change behavior by default. Part of the ratified setup modernization.

## [v1.6.3-beta.5] - 2026-11-04

### Fixed

- **routing** — The ledger model-key slash fix (vendor ids like `typesafe/jev-1.13`) re-landed after being silently lost in a branch reset: the shipped beta.4 refused the OpenRouter model key with `invalid-model`. Field-verified end to end on the user's host: `advisory:true`, real Jev answer via OpenRouter at $0.00003/decision.
- **install** — The Jev wizard shows the full live route matrix with credential-state hints (checked hint when `OPENCODE_API_KEY`/`TYPESAFE_API_KEY`/`CLOUDFLARE_API_TOKEN` is in the shell; the exact export when not).

## [v1.6.3-beta.4] - 2026-11-04

### Added

- **routing** — `decision-router setup-model cloudflare-workers-jev/clef --account-id=<id>` provisions the Cloudflare Workers AI custom provider entry (accountId + `models.clef`, type `"decision"`); the token rides `CLOUDFLARE_API_TOKEN` in the host environment. Docs record the OpenAI Decisions protocol and the what's-new TUI window as deliberately unwired candidates.

## [v1.6.3-beta.3] - 2026-11-04

### Fixed

- **routing** — The OpenRouter-hosted Jev route settles end to end: the usage-evidence validator and the budget ledger now admit the `openrouter` accounting provider and vendor-slash model ids (`typesafe/jev-1.13`). Field-verified on the user's host: Zeus → `pantheon_jev_decide` (mode skills) → real Jev answer via the stored OpenRouter credential, $0.00003 per decision, usage reconciled.

## [v1.6.3-beta.2] - 2026-11-04

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read

- **routing** — The Console Jev **free variant** route (`opencode-console-jev-free` / `jev-1.13-free`) is removed from the matrix, the wizard, and the ledger: the free tier is rate-limited hard enough to 429 mid-work (field-measured), which is exactly the failure mode a decision route must not have. Existing configs selecting it degrade to skip with a fix hint pointing at the Zen-credited route (`OPENCODE_API_KEY`) or the TypeSafe direct route.

## [v1.6.3-beta.1] - 2026-11-04

### Added

- **routing** — The decision-provider matrix expands to the host-embedded decision modules confirmed in the 2.2.5 binary: `openrouter-jev` (OpenRouter-hosted `typesafe/jev-1.13`), `vercel-gateway-jev` (Vercel AI Gateway `typesafe-ai/jev`), and `cloudflare-workers-jev` (Workers AI `clef`; needs a custom entry with your accountId). Route resolution stays config-only; `doctor` gains route-aware rows per provider.
- **routing** — Specialist caller allowlist: `PANTHEON_JEV_SPECIALIST_CALLERS` (CSV, default empty = Zeus only) lets named agents call `pantheon_jev_decide` with explicit typed questions; preset modes stay orchestrator-owned. The permission assertion and the success output carry the real caller; caps and the `decision.egress` kill-switch are enforced per call regardless of caller.
- **routing** — `DECISION_CALL_FAILED` surfaces the provider reason class, integer status and retry window (rate limits now self-explain); `QUESTIONS_INVALID` carries a per-cause `detail` token (ten causes, one each); the tool description states the required-fields contract on its surface.

### Fixed

- **routing** — The TypeSafe provisioner writes a **complete** custom provider entry: the `@ai-sdk/openai-compatible` adapter, the `api.typesafe.ai/v1` baseURL, and an `apiKey` env reference (`{env:TYPESAFE_API_KEY}` — the key itself never lands in the config file). Field evidence: a models-only entry is inert because models.dev has no typesafe-ai entry, so `/connect` and `opencode auth login` cannot supply it and the decisions call 404s. `doctor` now warns when the entry lacks the apiKey; the activation path is `export TYPESAFE_API_KEY=...` + restart.

## [v1.6.2] - 2026-11-03

### Added

- **routing** — The Jev uplift: the native `pantheon_jev_decide` route works end to end (Console free variant field-verified), and TypeSafe direct is one `decision-router setup-model` command away.
- **routing** — `decision-router doctor` is route-aware: Console routes pass host-native without a catalog probe; the TypeSafe route is checked against the provider entry.
- **hooks** — J1 risk-score advisory gate (shadow): one Jev risk-score + intent observation per exfil-capable tool call when `PANTHEON_J1_RISK_SCORE` is on; never blocks; zero user content.
- **hooks** — J3 turn-complexity escalation (shadow): cheap-vs-main per delegate dispatch with local rails, behind `PANTHEON_J3_ESCALATION`; the override is proven, never applied in shadow.
- **routing** — J4 `mode: "review"` quality scoring: one round-trip quality + needs-review predicate for delegated results, on demand; the result never leaves the machine.
- **routing** — The offline J2 skill-selection scorecard harness ships in `bench/results/` (29 scenarios, replies faked, honest negatives).
- **install** — `init` sweeps stale `pantheon-opencode` copies from the npm cache's `_npx/` after a successful install (failures retry on the next init).

### Deprecated

- **install** — `--opencode-version v1` keeps its deprecation warning on this line; Pantheon 2.0 refuses it outright.

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read

- **tui** — The native `/quota` panel, the sidebar quota block, usage history, go-key diagnostics, and the `pantheon.quota` RPC; see the community replacement below.
- **tui** — `/quota-go-check` and the undocumented `PANTHEON_TRUSTED_BL_EXECUTABLE` env var.
- **docs** — The quota replacement is documented in `docs/tui-v2-quota-providers.md`: `@slkiser/opencode-quota`.

### Fixed

- **routing** — Three field-measured causes of a dead `pantheon_jev_decide` are fixed: the detached `model.list()` call, the wrapped `{ data: [...] }` shape, and the catalog-presence gate.
- **routing** — Decision models are not chat models: route resolution reads config only; the visible `pantheon-decision-router:v1` prompt marker is suppressed.
- **agents** — Zeus's decision-routing instructions no longer reference the removed `/quota-go-check` command.

## [v1.6.2-beta.17] - 2026-11-03

### Added

- **routing** — J2 skill-selection scorecard harness: an offline, rerunnable, dated scorecard (29 synthetic scenarios including adversarial injection and refusal shapes, every Jev reply faked — zero network) measuring the P2 prefilter and the skills preset against expected picks, with honest negatives recorded in `bench/results/`. Activation gate: two consecutive scorecards, separately reviewed.
- **hooks** — J3 turn-complexity escalation policy (shadow): when `PANTHEON_J3_ESCALATION` is on, delegate dispatches get one Jev complexity classification resolved cheap-vs-main through a pure policy with independent local rails (risk-word states never downgrade, user-pinned models always win, oversize context never downgrades, uncertainty resolves to main). Structurally shadow-only — the wiring cannot reach the override mechanism (contract-test enforced); the mechanism itself is proven by direct tests for the separately reviewed activation. Default off.
- **routing** — J4 output quality scoring: a new `mode: "review"` on `pantheon_jev_decide` scores a delegated result against caller-named criteria (one round-trip: quality score + needs-human-review predicate). The request carries no result content — only delegate id, result kind, shape metrics, and bounded criteria. Advisory flag only; nothing blocks. On demand (Zeus-only, same consent/caps/permission chain).

## [v1.6.2-beta.16] - 2026-11-03

### Added

- **hooks** — J1 risk-score advisory gate (shadow): when `PANTHEON_J1_RISK_SCORE` is on, exfil-capable tool calls get one Jev risk-score + intent-predicate observation through the same gate chain as `pantheon_jev_decide` (consent, budget caps, `decision.egress` permission). Shadow only — the verdict is always observed, never enforced; nothing blocks or delays (2s abandon, fail-open on every failure mode). The request carries zero user content: tool name token, scope class, input hash only. Default off.

## [v1.6.2-beta.15] - 2026-11-03

### Added

- **routing** — `decision-router setup-model typesafe-jev/...` now provisions the TypeSafe host provider entry itself (the same additive `providers.typesafe-ai` merge the installer's `--decision-model` path performs), so the TypeSafe direct route is one command plus your own sign-in.
- **routing** — `doctor` checks are route-aware: the Console routes pass as host-native without any catalog probe (decision models are not chat models and never appear in `opencode models`), and the TypeSafe route is verified against the provider entry with a provisioning fix hint.

## [v1.6.2-beta.14] - 2026-11-03

### Fixed

- **routing** — The native Jev route no longer consults the host chat catalog. Decision models are not chat models: on a measured 2.2.5 host the catalog carries 561 entries and zero jev models, while the decisions API answers the exact same model ref directly (`jev-1.13-free` -> real answer at $0.00; the paid `jev-1.13` without a Zen workspace -> the host's own 404). The catalog-presence gate was a wrong assumption that sandbox mocks reinforced; route resolution is now config + budget admission, with consent, caps and the host permission assertion unchanged as the safety gates. `ROUTE_UNRESOLVED` and its inner verdicts are gone from the surface. Field-verified end to end: Zeus -> `pantheon_jev_decide` (mode skills) -> real Jev answer, usage reconciled.
- **routing** — The `decision-router setup-model` checklist no longer tells users to verify the model in the host catalog (it is not there by design).

## [v1.6.2-beta.13] - 2026-11-03

### Added

- **install** — `init` now sweeps stale `pantheon-opencode` copies out of the npm cache's `_npx/` after a successful install (only the package subtree; unrelated packages and the just-installed copy survive). Field evidence: a 1.6.1 npx copy beside the registered 1.6.2-beta.12 made a bare `npx pantheon-opencode doctor` report the registered plugin as outdated, and old copies accumulate forever because npm never prunes them. Removal failures are swallowed and retried by the next init.
- **routing** — `ROUTE_UNRESOLVED` refusals now carry the inner verdict in `detail` (`MODEL_NOT_IN_CATALOG`, `AMBIGUOUS_MODEL`, `MODEL_NOT_DECISION`): the class alone does not tell whether the configured decision model is absent from the host catalog or present but not decision-typed, and those have different fixes. Field-measured on 2.2.5: a host catalog without the Console Jev model (no OpenCode Console credential) reports `MODEL_NOT_IN_CATALOG`.

## [v1.6.2-beta.12] - 2026-11-03

### Added

- **routing** — `ROUTE_UNRESOLVED` refusals now carry the inner verdict in `detail` (`MODEL_NOT_IN_CATALOG`, `AMBIGUOUS_MODEL`, `MODEL_NOT_DECISION`): the class alone does not tell whether the configured decision model is absent from the host catalog or present but not decision-typed, and those have different fixes. Field-measured on 2.2.5: a host catalog without the Console Jev model (no OpenCode Console credential) reports `MODEL_NOT_IN_CATALOG`.

## [v1.6.2-beta.11] - 2026-11-03

### Fixed

- **routing** — `pantheon_jev_decide` now accepts the host's wrapped catalog shape. The 2.2.5 host returns `{ data: [...] }` from `model.list()`, not a bare array; requiring an array turned every real session into `CATALOG_UNAVAILABLE` (field evidence: the sanitized `detail: TypeError` under beta.10 once the receiver binding landed). Same tolerance as the vision surface, which already unwrapped the page object.

## [v1.6.2-beta.10] - 2026-11-03

### Added

- **routing** — Jev refusals carry the sanitized error CLASS in a `detail` field (`TypeError`, `RangeError`, …): enough to tell a detached-call failure from a host-side data failure, while the message (which can carry paths or provider detail) never reaches the chat.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **tui** — The native quota surface is removed: the `/quota` panel, the sidebar quota block, usage history, the go-key diagnostics, and the `pantheon.quota` RPC no longer ship. The recommended community plugin [`@slkiser/opencode-quota`](https://github.com/slkiser/opencode-quota) covers provider quota and usage (OpenCode 2.0.26+; an `npx` installer path exists for 1.x hosts) — see [Quota & usage](docs/tui-v2-quota-providers.md). `pantheon_cost` and the sidebar `Context` block are unaffected.
- **routing** — The visible `&lt;!-- pantheon-decision-router:v1 … --&gt;` marker is no longer appended to the prompt: the host chat rendered the HTML comment to the user. The router keeps running (shadow observation, telemetry, budget, presets); measured evidence showed every prompt mutation was a no-op (F-24, F-08/F-09), so no behavioral routing is lost.
- **agents** — Zeus's decision-routing instructions no longer reference the removed `/quota-go-check` command.

### Fixed

- **routing** — The native Jev runtime now invokes host methods with their owning domain as receiver. `model.list()` was called detached from the host object and threw on real sessions, surfacing only as `CATALOG_UNAVAILABLE`; the canary always exercised the bound call and never caught it. `decisions()` and `skill.list()` are bound the same way, with a contract test that fails on any detached call.

## [v1.6.2-beta.9] - 2026-11-02

### Added

- **install** — `init --decision-model typesafe-jev/jev-1.14.0` merges the TypeSafe provider entry additively into the user's `opencode.json`; only the sign-in remains.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — Every agent frontmatter declares terminal permissions under `shell:` — the action a measured 2.2.5 host actually evaluates (canary-recorded evidence: a `shell` deny is enforced while `bash` falls through unruled).
- **agents** — Deny intents keep a `bash:` twin; the former `bash:`-only keys never matched, which made specialists' terminal grants inconsistent.
- **agents** — Zeus must never ask the user to type terminal commands: terminal work dispatches to a bash-capable specialist.
- **install** — `--opencode-version v1` is refused with a deprecation message front-running the 2.0 removal of the legacy plugin line.
- **docs** — New [Skill provenance search](docs/reference/skill-search-design.md) investigation (three tiers, Jev as typed ranker; deliberately unwired).
- **docs** — Measured MCP numbers in [Performance](docs/reference/performance.md) (fastmcp startup, FTS5 memory, vision deps).

### Added

- **install** — The wizard's decision-model question now configures the real route (consent + caps + period in one write): Console Jev, the free variant, or TypeSafe direct.
- **install** — Choosing TypeSafe direct merges the `providers.typesafe-ai` entry additively into the user's opencode.json; only the sign-in remains.
- **install** — Legacy metadata spellings degrade to skip with a hint; direct OpenAI has no native Decisions route.
- **install** — The capability notice prints only under `--verbose`.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **performance** — The in-process secret scan is gated to exfil-capable tools (shell, file writes, web); read-only tools skip it, unknown names stay scanned (fail-closed).
- **agents** — Zeus must never ask the user to type terminal commands: terminal work dispatches to a bash-capable specialist.

## [v1.6.2-beta.8] - 2026-11-02

### Added

- **install** — Added `init --decision-model <provider>/<model> --decision-monthly-usd N --decision-per-decision-usd N` to activate the Jev decision route during installation (the same chain as `decision-router setup-model`; `--decision-no-consent` refuses consent), and the post-install next steps now include the optional decision-model path in English and Portuguese.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **performance** — The per-tool-call secret scan and the per-dispatch delegation audit now run in-process (`v2-hook-engine.ts`): same patterns, masked trail, exit-code contract, fail-closed classifier, and `delegations.log` artifacts — without the former one `bash` child per tool call and two more per delegation (each also spawning `python3`). Post-write formatting spawns only when the tool call touched a formattable file.
- **agents** — Specialist prompts carry two-tier verification (small bounded fix → change plus one targeted proof; material change → full discipline), replacing the unconditional TDD mandate in Hermes; Aphrodite and Talos gained the same tier note.
- **docs** — New Performance and tuning reference (measured hook costs, prompt budget, decision latency, context-growth knob) and an INSTALLATION section for the Jev decision-model flow.

## [v1.6.2-beta.7] - 2026-11-02

### Added

- **install** — Added `decision-router setup-model <provider>/<model> --monthly-usd N --per-decision-usd N`: one command performs selection, enablement, egress consent, user/provider/model caps, and budget-period confirmation, then prints the verification checklist (`--no-consent` configures everything except consent).
- **install** — Added `decision-router doctor`: read-only diagnosis of the whole native decision route (config, consent, selection, budget admission, unresolved holds, best-effort host-catalog probe) printing the exact command to run for each failing gate.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — Modernized the Zeus system prompt: pruned stale release-history sections, kept the operational guards, and granted `pantheon_jev_decide` in the agent permission frontmatter so new installs get the advisory tool without manual config edits.
- **docs** — Documented ready-to-copy decision-provider examples (TypeSafe direct, OpenRouter-hosted Jev) with the catalog caveat that the flat `opencode models` list can omit decision-typed models.
- **agents** — Zeus routing policy now prefers one typed `pantheon_jev_decide` call for genuinely ambiguous routing and skill stacking, with `pantheon_local_decision` as the offline fallback.
- **docs** — Documented the skill-discovery loop (find, review, install, decide) and mapped the candidate MCP-gating expansions as deliberately unwired.

## [v1.6.2-beta.6] - 2026-11-01

### Added

- **routing** — Added the Zeus-only `pantheon_jev_decide` advisory tool: 1–4 typed questions (choice, score, predicate) answered by the Jev decision model through the host's native Decisions API; it registers only on hosts exposing that API and never dispatches agents, runs skills, or changes permissions.
- **routing** — Added native route selection from the user-level decision-router config (OpenCode Console `jev-1.13` and custom `typesafe-ai` decision models) with a frozen provider→host mapping; direct OpenAI is refused and never substituted.
- **routing** — Added host-reported settlement: the budget reservation reconciles from the host-reported DecisionResult cost (a reported zero releases the hold), and a failed or unreconciled call stays fail-closed.
- **routing** — Added catalog presets to `pantheon_jev_decide`: `mode: "skills"` stacks the locally prefiltered skill shortlist (whole-catalog fallback) and `mode: "delegation"` picks a specialist, both single typed calls with `none` always offered.
- **routing** — Extended the `skills` preset to decide over installed host skills (`ctx.skill.list()`) in addition to the Pantheon catalog: any Agent-Skills-format skill installed in the host becomes stackable without a Pantheon change. Installs stay manual and reviewed; Pantheon never installs or updates skills.
- **docs** — Documented the native gate chain, routes, and verification boundary in one reference (`docs/reference/native-decisions.md`) and indexed the decision-layer references in the docs nav; added a real-host canary assertion for the new tool's registration.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **security** — Removed the direct-fetch decision-provider path entirely (runner, payload protocol, fetch-path usage verifier, per-turn provider cache): Pantheon owns no transport, and the only egress is the host's native layer behind the enabled/consent/budget/permission chain. The per-turn prompt hook stays local-only.
- **security** — The budget ledger now treats a host-reported zero cost as a real zero (releasing the hold) while still freezing user/provider/model buckets when actual cost exceeds the reservation.
- **docs** — Consolidated the decision-status narrative to one source of truth per surface, corrected stale env-var rows (no decision credential is read on any production path), and removed an orphan planning note (the tracked deepwork note stays: it is the checkout fixture the resources server resolves against).

## [v1.6.2-beta.5] - 2026-11-01

## 🆕 What's New
- **routing** — wire decision points to their declared host surfaces in shadow (#304)
- **routing** — add V2 decision layer with measured-shape adapters (#303)

## 🐞 Fixed
- **mcp** — harden memory and resource MCP reliability (#306)
## [v1.6.2-beta.4] - 2026-10-31

### Added

- **install** — Added a user-level `decision-router` admin CLI for enablement, selection, consent, per-user/provider/model caps, and period confirmation; config is private and non-secret.
- **install** — Added `decision-router holds` to list unresolved reservations without reserving, reconciling, releasing, or pruning.
- **docs** — Added an offline protocol for separately evaluating agent routing and task complexity; no benchmark results or provider selection are claimed.
- **routing** — Added a default-off, local-only recommendation API for exact canonical agent roles and structured complexity dimensions; it does not dispatch agents or change gates.
- **routing** — Added a private V2 per-turn selector: allowlisted skills, at most one specialist, one call per session/message, and deterministic local fallback.
- **routing** — Added a private fixed-endpoint adapter for `gpt-6-luna` and `jev-1.14.0` with no caller-supplied transport, retry, or fan-out; Console/Free and Bifrost stay ineligible.
- **routing** — Provider contract tests run under the real `tsx` runner (`npm run test:ts`) for the exact payload, gate denials, usage reconciliation, and one call per turn; no live call was made.
- **routing** — Added a user-level `enabled` switch, canonical provider/model matrix, and a single ledger mapping; provider egress also requires the host `permission.assert` gate.
- **routing** — Added a user-scoped SQLite ledger with explicit UTC reservations and no default caps. Admission caps are local safeguards, not invoice guarantees.
- **docs** — `decision-router status`/`holds` are read paths: `status` may create the SQLite ledger, and both may migrate it, but neither reserves, reconciles, releases, or prunes.
- **docs** — The `local-decision-router` subpath is TypeScript source needing the host runtime or a transpiler; the published CLI uses the committed ESM bundle.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **security** — Decision egress is fail-closed: a missing gate, cap, period, or credential means zero requests; V1 stays local-only.
- **release** — `prepack` now runs the `check:decision-router` drift gate, so a stale ledger bundle cannot be packed or published.

### Fixed

- **install** — `decision-router caps user` without flags now reports `Both --monthly-usd and --per-decision-usd are required` as a one-line usage error instead of a stack trace.
- **routing** — `permission.assert` denial (thrown or returned, including the host's `Permission denied: decision.egress` message) means zero requests; an explicit `deny` rule is the kill-switch.
- **routing** — Egress trusts the user-level config; `permission.assert` is only the host kill-switch. A v2.2.0 canary showed an unruled assertion resolves allow and `evaluate` runs only on that path.
- **routing** — A cached provider decision re-reads the user-level config/consent gate before reuse, so revoking consent takes effect without waiting for cache expiry.
- **security** — The prompt hook reuses one decision per turn and never logs or persists the raw request; payloads stay allowlisted.
- **security** — Credential rejection now requires a token boundary and structured `sk-` prefixes, so prose such as `task-force-*` or `disk-usage-*` is no longer treated as a key.
- **routing** — Reusing a cached provider decision does not re-prompt the same permission gate; a different or missing gate is still evaluated and denies fail-closed.
- **docs** — Clarified that `decision-router holds` performs no reservation, reconciliation, release, or pruning, while opening an existing ledger may apply a forward-only schema migration.

## [v1.6.2-beta.3] - 2026-10-29

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **install** — Direct `init` uses matching TTY/headless component defaults; Python runtime and prompt templates are opt-in, and `--yes` suppresses prompts without skipping preview or drift checks.
- **install** — Runtime health checks verify SQLite FTS5 capability and fail when it is unavailable.

### Fixed

- **install** — Explicit restore decline exits successfully; missing authorization fails closed, while cancellation exits `130`. Post-write interrupts and runtime failures record the selected target and partial/degraded state.
- **install** — Migration schema version is tracked separately from the installed package version and remains idempotent across prerelease package versions.

## [v1.6.2-beta.2] - 2026-10-28

### Added

- **TUI** — `/quota` adds recorded usage history for 7, 15, 30 days, and Total, with daily and per-model token summaries plus a clearly non-billable catalog estimate.
- **quota** — OpenCode Go usage uses the canonical endpoint and falls back to the configured API key when its Console OAuth request fails.

### Fixed

- **quota** — Future-dated usage rows are excluded from rolling windows and Total.

## [v1.6.2-beta.1] - 2026-10-27

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **agents** — V2 compiles declared skills into per-agent allowlists; metadata, routing, and installed skills are checked for drift.
- **memory** — Recall stays an explicit `memory_search` MCP call, session checkpoints are reserved for cross-session handoff, and native OpenCode compaction owns active-history summarization.
- **prompts** — Manual prompt templates use named `{{UPPER_SNAKE_CASE}}` inputs; slash commands keep OpenCode's native `$ARGUMENTS` expansion.
- **install** — V2 MCP entries use the native `disabled` field and migrate legacy `enabled` values.
- **install** — Existing native V2 permission arrays remain authoritative; legacy defaults are seeded only when no V2 array exists.

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read

- **plugin** — Removed ambient V2 memory injection and its debug environment variable; the legacy `memory_injection` option is ignored if preserved in an existing config.

## [v1.6.1] - 2026-10-24

### Added

- **docs** — Corrected code-mode tool signatures and agent grants, polished 1.6.x docs with translations/evidence links, and fixed the docs-site entry point (#270).

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **plugin** — V2 wires the read guard and bridge and restores supported context, image-history, formatter, and delegation-audit behavior (#264–#267).
- **plugin** — V2 reports host gaps `idle-todo-enforcer`, `todo-restore`, `tool-ceiling`, and `board-transitions` instead of claiming full parity.
- **install** — V2 notices report the resolved state path and shared V1/V2 state, not database isolation or a service port; capability output distinguishes the static seed and includes it in `--json`.
- **install** — SIGINT during blocking `spawnSync` may still be swallowed; cancellation is deterministic during awaited phases.

### Fixed

- **plugin** — V1/V2 Zeus read guards normalize paths, resolve symlink targets, deny resolution failures, and align code-root checks with `pantheon_bounded_read` (#282).
- **plugin** — `pantheon_cost` sums per-model prices for multi-model agents and reconciles partial/unpriced usage with model totals (#260).
- **install** — Cancel/decline names the stopped step and records the run; Ctrl-C exits 130 during awaited phases (#261, #262).
- **install** — Fresh V2 installs write options-bearing plugin entries; migration moves only loadable entries and warns about sibling `opencode.jsonc` (#268, #269).

### Security

- **deps** — Patched `zod` 4.6.6, `fastmcp` 4.1.2, `undici` 6.29.1/8.12.3, and `fast-uri` 3.1.9 to clear reported advisories (#275; PR #283).
- The guard does not pin an inode or make check/open atomic, so concurrent workspace writers can race it; it is a policy boundary, not isolation from hostile local processes.

### Deprecated

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read

## [v1.6.0] - 2026-10-22

### Added

- OpenCode 1.19.x and 2.x support with `auto` generation detection; OpenCode 2.0.22 is known broken.
- Per-agent MCP permissions on both generations; omitted servers and undeclared tools are denied by default.
- `pantheon_cost` now reports USD by agent, model and session, accepts `session` scope, and has a hard offline gate that refuses `refreshPricing`.
- Opt-in V2 memory injection can add the most relevant entries to the request context; it is off by default.
- V2 compaction prunes repeated tool output before summarization, keeping the newest result and recent turns.
- The V2 sidebar aggregates child work in a `Dispatch` block, and `/dispatch` opens a full-width panel over the same data.
- The installer previews each file before apply, detects drift, keeps an exact backup, and provides `restore`, `reconcile` and `uninstall`.
- A pristine project database now starts with both checkpoint and goal schemas; startup never adds goal DDL to an existing database.
- Migrating an existing database for the manual goal tools is an explicit step: dry-run first, server stopped, target confirmed, verified `0600` backup.
- When the goal schema is absent, the goal tools return the exact migration command.

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- V2 installs no longer duplicate global and project instruction context, reducing the first-request payload.
- Memory entries are capped at 64 KiB, can expire via `ttl_seconds`, and `memory_search` returns typed errors when the store is unreadable.
- Node.js 26.4.0 is the package floor; the `node:sqlite` cost backend keeps its separate >=22.5 threshold.
- Plan approval always shows the full plan in the main conversation, never a pointer into a child session.

### Deprecated

- V1 `pantheon_goal_create`, `pantheon_goal_update` and `pantheon_goal_get` are soft-deprecated; stored goals no longer continue a session automatically.

**Upgrade required:** `npm install -g pantheon-opencode@beta && pantheon-opencode update` — see [UPGRADING.md](docs/UPGRADING.md).

### Removed
- **config** — the Risk Filter (J1), per-type decision models, the local selector, command suggestions and their variables; see UPGRADING
- **mcp** — the old Python servers and scripts, about 11,700 lines: the Node server covers them, and saved data is still read

- Twelve Persistence KV and context-management tools are unregistered; checkpoints and manual goals remain.
- The legacy vector/embedding memory path is removed; SQLite FTS5/BM25 search and the `code_*` tools remain.
- The V2 goal tools are removed and replaced by the manual Persistence `goal_*` tools.
- `steps` is no longer written into managed agents; the host applies no native step ceiling by default.
- The maintainer's `opencode.json` and `.opencode/` are no longer shipped in the package.

**Upgrade required:** `npm install -g pantheon-opencode@beta && pantheon-opencode update` — see [UPGRADING.md](docs/UPGRADING.md).

### Fixed

- V2 plugin tools now execute instead of reporting a false success, and every tool declares the `output` schema the host requires.
- An empty child dispatch result is surfaced as an error instead of a silent completed call.
- Scoped `pantheon_cost` reports with no matching rows render an empty report instead of `UNSUPPORTED`.
- Sub-cent costs render as `< $0.0001`; a real zero stays `$0.00`.
- Cache-only assistant turns count as readable cost usage.
- A session-scoped cost request on the CLI fallback returns `UNSUPPORTED` instead of an unscoped total.

### Security

- Three permission holes are closed: `hashline_edit` no longer bypasses `edit: deny`, and the V2 read-only guard and secret scan are active.

Pre-release history (1.6.0-beta.*) is archived in [docs/internal/changelog-prereleases.md](docs/internal/changelog-prereleases.md).

## [v1.5.2] - 2026-09-22

## Fixed
- **install** — guard undefined collection in init (#174)
- **release** — compare Zenodo file checksum in the format the API returns (#173)
## [v1.5.1] - 2026-09-22

## Fixed
- **agents** — declare explicit read: allow for zeus
- **ci** — drop fastembed from CI, keep pytest collection green (#163)
- **plugin** — detect registered-plugin version drift after pantheon_delegate removal (#169)
- **config** — correct node floor and warn on unsupported runtime (#168)
- **mcp** — degrade gracefully when fastembed import fails (#165)
- **mcp** — drop dead toon_codec module from published package (#167)
- **tui** — remove dead pantheon_delegate refs after v1.5.0 V1 removal (#166)
- **mnemosyne** — grant scoped write to memory-bank and deepwork paths (#164)

## Closed Issues
- #94 - drop fastembed from CI, keep pytest collection green (#163)
- #158 - detect registered-plugin version drift after pantheon_delegate removal (#169)
- #114 - correct node floor and warn on unsupported runtime (#168)
- #160 - correct node floor and warn on unsupported runtime (#168)
- #159 - degrade gracefully when fastembed import fails (#165)
- #162 - drop dead toon_codec module from published package (#167)
- #161 - remove dead pantheon_delegate refs after v1.5.0 V1 removal (#166)
- #111 - grant scoped write to memory-bank and deepwork paths (#164)

## [v1.5.0] - 2026-09-16

### Added

- **Delegação nativa**: `task()` é agora o único canal de delegação — motor legado
  de dispatch removido por completo, simplificando o fluxo de subagents.
- **Painel Delegations (TUI)**: painel funcional com status em tempo real, cores
  por estado (running/completed/failed), janela de recência 24h, ordenação
  newest-first e spinner fluido com timer independente (80ms/frame).
- **Read-only enforcement**: sessões read-only bloqueiam `write`, `edit`,
  `pantheon_delegate` e qualquer mutação — garantindo sandboxing efetivo.
- **CI/CD**: Dependabot alerts, CodeQL analysis, SHA pins em actions, gitleaks
  v3 para detecção de secrets, e workflow de release dispatch-only.

### Fixed

- **Painel Delegations vazio (crítico)**: canal `session.children` da TUI
  chamava API com shape v1 num cliente v2 — placeholder `{sessionID}` não era
  substituído, causando ~181k erros/s e painel vazio. Corrigido
  `safeSessionPath`/`buildChildrenPath`.
- **Stale busy**: children com status `busy` stale (>30min sem atualização)
  agora são classificadas como `completed` (não `running`).
- **Board corruption**: testes que importam o plugin sem isolamento agora fazem
  `chdir` para projeto temporário — sem mais entradas fantasma no board real.
- **Signal leak**: timer independente do spinner separado do poll de dados,
  evitando bloqueio visual durante operações longas.

### Closed Issues

- 38% dos testes consolidados (de ~1200 para ~744) com cobertura mantida.
- 17 módulos mortos removidos, reduzindo superfície de manutenção.
- OWASP Top 10 audit e input validation em todos os endpoints.

## [v1.5.0-beta.20] - 2026-09-16


## Fixed

- **Fixed — painel Delegations**: children com status `busy` stale (>30min sem
  atualização) agora são classificadas como `completed` (não `running`). O
  opencode mantém entradas `busy` no mapa de status para sessões já concluídas;
  o TUI agora detecta e marca como done.
## [v1.5.0-beta.19] - 2026-09-16


## Added

- **Improved — painel Delegations**: status ausente de children antigas agora é
  `done` (não `running`); grace 60s para sessões recém-criadas; janela de
  recência 24h (filtra histórico); ordenação newest-first; ceiling esconde
  antigos.
- **Improved — animação**: spinner ⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏ agora tem timer
  independente (80ms/frame), separado do poll de dados — fluido, não mais
  "travado".
## [v1.5.0-beta.18] - 2026-09-16


## Fixed

- **Painel Delegations voltou a funcionar (crítico):** o canal
  `session.children` da TUI chamava a API com a shape v1 (`{ path: { id } }`)
  num cliente **v2** que espera `{ sessionID }`; o placeholder não era
  substituído (`/session/%7BsessionID%7D/children`), o host rejeitava cada
  poll (~181k erros/s) e o painel ficava vazio ("No delegations"). Corrigido
  `safeSessionPath`/`buildChildrenPath` para `{ sessionID }`, removidos os
  `as any` que escondiam o mismatch, + teste de regressão exato. Auditoria
  confirmou que só a TUI (v2) estava errada (o `plugin.ts` usa SDK v1 de
  propósito).
- **Higiene de testes:** testes que importam o plugin sem isolamento agora
  fazem `chdir` para um projeto temporário antes do import — não criam mais
  entradas no board real (fim dos estados fantasma em desenvolvimento).

## [v1.5.0-beta.17] - 2026-09-15


## Added

- **Delegação nativa no host:** o motor `pantheon_delegate` foi removido
  (~3,9k linhas) junto com as tools `pantheon_delegate`,
  `pantheon_delegation_read` e `pantheon_delegation_list`; a delegação agora usa
  o **`task()` nativo** do host (child sessions). 16 arquivos de teste obsoletos
  removidos.
- **TUI — painel Delegations lê a sessão nativa:** o painel passa a derivar de
  `session.children` + `session.status` + md (o arquivo de board deixou de ser
  fonte). Mantidas as cores de status, retenção, ceiling, filtro de sessão e
  guards.
- **Camada fina preservada:** `task-result-guard` (verified completion de child
  vazio), `native-task-status` e guards de enforcement.

## Fixed

- **Read-only enforcement re-apontado para sessões nativas:** aplicado no
  público via hook `chat.params` e `hashline_edit` bloqueado para `apollo`/`gaia`,
  fechando o bypass aberto após a remoção do motor de delegação.
- **Docs/comentários limpos:** referências aos módulos removidos atualizadas,
  incluindo nits de comentário em `tests/pantheon/tui-delegations.test.ts` e
  `src/pantheon/session-id.ts`.

## [v1.5.0-beta.16] - 2026-09-15


## Added

- **Modernização CI/supply-chain:** 22 actions SHA-pinadas; `gitleaks-action` v3
  (fix crítico — a v2 morria com Node 20 em 2026-09-16) com CLI 8.30.1; cache
  npm/pip; Dependabot; CodeQL `+python` e `codeql-config`; permissões reduzidas
  no `docs.yml`; job `version-check` fundido no `validate`; `upload-artifact` v7
  e `download-artifact` v8.
- **Lean:** ~17 módulos mortos removidos de `src/pantheon/`, docs/scripts
  obsoletos, `teste/`/`testes/`, `Dockerfile`/`docker-compose` (de outro projeto)
  e caches; ~38% dos arquivos de teste removidos/consolidados; testes mínimos
  readicionados para os módulos vivos (tool-ceiling, native-probe).
- **Instructions:** deduplicação das instruções compartilhadas — contexto menor
  sem perder nenhuma regra.

## Fixed

- **2 flakes determinísticos eliminados:** TTL do MCP persistence
  (`test_ttl_expiry_real_time`) e `logger.test.mjs` deixaram de depender de
  timing/carga do host.
- **Refs stale corrigidas:** referências de versão/ambiente atualizadas para
  Node 22+.

## [v1.5.0-beta.15] - 2026-09-15


## Added

- **Delegation `read` devolve o relatório completo:** o retorno de `read` passa a
  ler o relatório integral do disco (com cap configurável e marker explícito de
  truncamento) em vez do recibo resumido — o conteúdo é o mesmo tanto no caminho
  nativo quanto no legado, com paridade garantida entre eles.
- **`sanitizeReceiptText` UTF-8-safe:** a sanitização de recibos deixou de corromper
  caracteres multibyte; acentuação e demais codepoints UTF-8 são preservados no
  caminho nativo e no legado.
- **TUI — cor de status na row inteira:** cada linha do painel Delegations passa a
  ser pintada pelo estado — vermelho = falha, verde = concluído, amarelo = em
  andamento — com o glyph mantido como canal redundante para acessibilidade.

## Fixed

- **TUI — painel Delegations só da sessão ativa:** o painel deixa de renderizar
  rows cross-session/órfãs que causavam "Session not found" ao clicar; a lista
  agora cobre apenas a sessão ativa, mantendo a retenção de concluídas (2 min)
  e falhas (10 min).
- **Guards de estado e navegação órfã:** transições prematuras para `done` são
  bloqueadas e a navegação defensiva ignora alvos órfãos, evitando seleção
  inválida no painel.
- **Isolamento do board nos testes:** testes que importam o plugin real agora
  isolam o BackgroundJobBoard, eliminando o fantasma "preserve this running
  delegation"; o board real foi limpo.
- **Lean no core:** 17 módulos mortos de `src/pantheon/` removidos, ~38% dos
  arquivos de teste removidos/consolidados e docs/scripts órfãos limpos, com
  testes mínimos readicionados para os módulos vivos (tool-ceiling, native-probe).
- **Flake de TTL determinístico:** `test_ttl_expiry_real_time` deixou de competir
  com a truncagem de microssegundos do SQLite — o teste agora espera o início de
  um segundo limpo antes do store e usa margem sobre o TTL, eliminando o flake
  dependente de carga (test-only).

## [v1.5.0-beta.14] - 2026-09-14


## Added

- **Ordenação active-first:** delegações ativas aparecem antes das concluídas,
  falhas e canceladas no painel TUI.
- **Overflow active:** quando há mais delegações ativas que o teto visível, o
  excedente ativo permanece representado na linha de overflow.

## Fixed

- **Retenção visual:** concluídas permanecem visíveis por 2 min e falhas por
  10 min antes de saírem do painel; canceladas seguem a retenção configurada.

## Known Issues

- **Stale running warning:** jobs em estado `running` além do limite esperado
  recebem um aviso visual de stale no painel.
## [v1.5.0-beta.13] - 2026-09-14


## Added

- **TUI status-only — rows simplificadas:** cada linha do painel Delegations passa
  a ser `{glyph} {alias} {elapsed}` + `desc` muted — um glyph de status, uma única
  identidade e o tempo decorrido, com a descrição em tom muted. São 4 glyphs
  (running animado, completed, error, cancelled/retry), sem toggle
  `[Sessão]`/`[Tudo]`, sem prefixos `nat:`/`pan:` e sem losango ◇/◆.
- **Header `active`/`done`/`failed`:** o cabeçalho do painel resume apenas esses
  três contadores sobre a lista completa (todas as sessões), sem `nat:`/`pan:`.
- **Ceiling 8:** no máximo 8 linhas visíveis (live-first); o excedente colapsa em
  uma única linha `… +N more`.
- **Board read (jobs de todas as sessões):** o painel lê o BackgroundJobBoard
  (`.pantheon/board/state.json`), então jobs `pantheon_delegate` de qualquer
  sessão aparecem — não só os filhos nativos da sessão focada.
- **118 testes TUI delegations:** `tests/pantheon/tui-delegations.test.ts` com
  118/118 passando, cobrindo rows status-only, header active/done/failed, ceiling
  e board read cross-session.

## Fixed

- **Sanitização de dead code:** removidos helpers, tipos e estado órfãos do
  painel Delegations (toggle de escopo `[Sessão]`/`[Tudo]`, prefixos curtos
  `nat:`/`pan:`, glyphs por estado e paginação de arquivo morto) que sobraram do
  refactor status-only.
- **Board merge preserva sessão conhecida:** um record do board com
  `parentSessionID` vazio não sobrescreve mais a sessão já atribuída à linha.
## [v1.5.0-beta.12] - 2026-09-14


## Added

- **TUI lê o board (4º canal):** o painel Delegations passa a ler o
  BackgroundJobBoard via `readBoardState()` — jobs `pantheon_delegate` de todas
  as sessões aparecem, não só os filhos nativos da sessão focada.
- **Toggle [Sessão]/[Tudo] + chips:** `[Sessão]` (default) mostra só a sessão
  focada, `[Tudo]` mostra jobs de todas as sessões; chips clicáveis no header.
- **Raw `dist/tui.tsx` removido (bundle-only):** o dist passa a carregar só o
  bundle compilado (`tui.js`); o fonte raw sai do pacote publicado.
- **117 testes TUI delegations:** `tests/pantheon/tui-delegations.test.ts` com
  117/117 passando, cobrindo board-read, split ativo/recente e toggle de escopo.
## [v1.5.0-beta.11] - 2026-09-14


## Added

- **Glyphs da FSM real no painel Delegations:** cada estado do BackgroundJobBoard
  tem agora um glifo Unicode geométrico próprio — `⠋` running (spinner 1s),
  `⟳` retry, `⚠` stale/startup, `✓` completed, `✕` error, `−` cancelled. Forma e
  cor são canais independentes: as linhas seguem legíveis sem cor e sem Nerd Font.
- **Prefixo `nat:` / `pan:` documentado:** `docs/INSTALLATION.md` passa a
  descrever os prefixos curtos das linhas nativas (`nat:<agent>`) e do board
  (`pan:<alias>`) e o par de glyphs ◇/◆.
- **`scripts/dev-tui.sh` (dev local sem publish):** instala, builda e registra o
  caminho absoluto do repo em `.opencode/tui.json` (gitignored) com hint de
  restart — sem tocar `opencode.json` e sem publicar.
- **104 testes TUI delegations:** `tests/pantheon/tui-delegations.test.ts` com
  104/104 passando, cobrindo glifos/marker/tone dos estados reais da FSM.

## Fixed

- **Doctor F.2 (`hasUsableScripts`):** a resolução do diretório code-mode agora
  exige um `.py`/`.sh` regular (paridade com `_has_usable_scripts` do MCP), então
  um overlay de projeto vazio não mascara mais uma instalação que traz scripts.
- **`publish:next` órfão removido:** nenhum workflow usava o script (o release
  publica via `--tag beta`); removido do `package.json` para eliminar o dist-tag
  `next` obsoleto da linha de publicação.
## [v1.5.0-beta.10] - 2026-09-14


## Added

- **TUI delegations com prefixos curtos `nat:` / `pan:`:** cada linha do painel passa
  a usar `nat:<agent>` para child nativo do `task()` (sem report no board) ou
  `pan:<alias>` para linha `pantheon_delegate` (ex. `pan:apo-1`) — os prefixos curtos
  liberam largura no sidebar estreito.
- **Glyph de 2 canais (◇/◆):** ◇ vazado (info/cyan) para child nativo e ◆ preenchido
  (cor de estado) para linha do board — forma e cor são canais independentes, então o
  split segue legível mesmo sem cor.
- **Header resumido:** `(N active · M done · nat:K pan:M)` calculado sobre a lista
  completa (active + recent + archived), no lugar do antigo `(N native + M pantheon)`.
- **Elapsed em caixa fixa:** rótulo alinhado à direita em largura 8 e SEMPRE
  renderizado, então um job ativo sem descrição nunca perde o timer.
- **100 testes TUI delegations:** `tests/pantheon/tui-delegations.test.ts` com 100/100
  passando (tsc + biome OK), acima dos 93 da beta.9.

## Fixed

- **`appendFile` sem import (log do painel volta a escrever):** o log em arquivo do
  painel parou de escrever silenciosamente porque `appendFile` era chamado sem import
  (ReferenceError engolido pelo `catch` vazio); o import foi restaurado e o `catch`
  agora reporta a falha (gated por echo) em vez de sumir.
- **Truncamento grapheme-safe:** descrições truncam em fronteiras de grapheme
  (`Intl.Segmenter` com fallback `Array.from`) em 44 graphemes, sem cortar emoji ou
  sequências ZWJ ao meio (mojibake).
- **Linhas stale-running ficam em Active:** um job stale ainda é um job vivo (estado do
  backend inalterado), então não é mais arquivado — o que escondia a linha lançada.
- **Spinner/animação de 140ms → 1000ms:** o tick rápido piscava sem adicionar informação.
- **Dead code removido:** conectores de árvore (`isNestedDelegation` /
  `delegationTreePrefix`) e campos `parentTaskID`/`childCount` removidos —
  `session.children` só devolve filhos diretos, então nenhuma linha nested era
  produzida (BACKLOG).
## [v1.5.0-beta.9] - 2026-09-14

<!-- Add new changes here. Running `node scripts/versioning.mjs apply` will

## Added

- **TUI delegations nativas (gated):** painel Delegations renderiza N delegações native + M pantheon com tag [native], live task em tempo real, click navega para sessão. Implementado em `src/plugins/tui/src/index.tsx` com dist rebuildado.
- **93 testes TUI delegations:** suite `tests/pantheon/tui-delegations.test.ts` com 93/93 passando (tsc + biome OK).
- **E2E beta.8 PASS (referência):** baseline E2E da beta.8 mantido como referência de estabilidade para beta.9.

## Fixed

- Removido diretório `testyes/` (artefato de teste).
- Truncado `hooks.log` para baseline limpo de beta.9.

## [v1.5.0-beta.8] - 2026-09-13

<!-- Add new changes here. Running `node scripts/versioning.mjs apply` will

## Fixed

- **Board persistence is corruption- and concurrency-safe:** state writes now go
  through a UNIQUE temp file (per-process, per-write counter + random suffix), are
  `fsync`ed, then renamed over the destination with bounded ENOENT retries, and
  read-modify-write cycles on the same state path are serialized. This closes the
  window where two writers could interleave and corrupt `state.json` or race the
  rename.
- **Corrupt board state is quarantined and salvaged:** a malformed `state.json` is
  moved aside to `<state>.corrupt-<ts>`, a clear error is logged, and every complete
  record that can be parsed is salvaged and returned instead of throwing — so
  delete/prune/recover callers cannot get stuck in a retry loop.
- **P1-1 — no orphan `.signal.json` on reconcile:** reconcile now deletes any
  still-pending wake signal instead of re-writing it. Reconcile is an
  acknowledgment, not a new terminal transition, so the finalize→reconcile cycle
  no longer leaves a stale `<alias>.signal.json` with `state:"reconciled"` behind.
- **Unresolved `{sessionID}` template guard:** the TUI/runtime can hand the plugin
  the unsubstituted literal `{sessionID}` (or `%7BsessionID%7D`) when no session is
  focused; the plugin now refuses placeholder session ids at the delegation,
  bootstrap-probe, and activity-sample boundaries instead of forwarding them to the
  session API (which rejected every call).
- **Delegation lookup scoped to the calling session:** `pantheon_delegation_read`
  resolves exact task IDs first (must belong to the caller's session), then alias
  matches within that session (exactly one required). Cross-session and ambiguous
  aliases now return explicit errors instead of the generic "Unknown delegation".


## [v1.5.0-beta.7] - 2026-09-13


## Added

- **Cost CLI fallback + `PANTHEON_NODE`:** `pantheon_cost` falls back to a
  read-only `node scripts/cost.mjs` subprocess when `node:sqlite` is
  unavailable in the host runtime (for example under Bun). The fallback
  resolves a real Node.js binary — `PANTHEON_NODE` first, then `node` on
  `PATH` — probes it for `node:sqlite` support (Node.js >= 22.5), and runs it
  with an argument array, never a shell. Previously the tool returned
  `status: UNSUPPORTED` with no fallback.
- **Delegation engine contract (ADR-0011):** legacy `pantheon_delegate` remains
  the default engine through v1.5.x; native delegation is opt-in and
  experimental via `PANTHEON_DELEGATE_MODE=native` until v1.6. See
  [ADR-0011](https://github.com/ils15/pantheon-opencode/pull/126) (Proposed).

## Fixed

- **Legacy read-only bypass on retry (P0):** a retried delegation now
  re-applies read-only enforcement (the same rule as the initial child) and
  registers the retry session, closing the bypass where a retried child could
  write despite `read_only: true` or being a read-only agent.
- **Kill-switch scope (P0):** `PANTHEON_DELEGATION=off` now also disables the
  legacy engine, not only the native manager — the legacy delegate/read/list
  tools throw as documented.
- **Delegation signal leak (P1):** the legacy finalize path now deletes the
  auto-wake signal file, so terminal delegations no longer leave stale
  `.signal.json` artifacts behind.
- **Crash recovery is durable (P1):** `recoverRunningJobs` persists the
  `error` state, marks the job `terminalUnreconciled`, and emits the terminal
  signal plus notification for every reaped job instead of updating memory
  only.
- **Atomic concurrency (P1):** `registerLaunch` validates
  `maxConcurrentPerAgent` before any mutation, so concurrent dispatches cannot
  both claim the last slot. A refused launch tears down the orphan child
  session (read-only unregister plus `session.delete`) and the retry path
  re-validates the same limit.
- **Legacy board hygiene (P1):** the legacy finalize path now runs
  `pruneCompleted` and `enforceEntryCap`, matching the native manager and
  preventing unbounded board growth.
- **Resilient V2 events:** a native child refused by the per-agent limit is
  logged and skipped instead of aborting the rest of the event handler.
## [v1.5.0-beta.6] - 2026-09-12


## Added

- **Delegation panel v2:** live tool activity per running delegation
  (`↳ bash npm test` — what the child is doing right now), a paginated
  `Archived (n)` section for terminal reports beyond the recent 8, and a
  distinct `retry` state (⟳ marker, RETRYING label) instead of lumping
  retries into running.

## Fixed

- **Stale plugin refs from old installs:** the installer now prunes
  `pantheon-opencode` plugin references pointing at other installed copies of
  the package (older nvm prefixes, npx cache hashes). Previously every init
  accumulated refs from past installs and the oldest — without the newest
  fixes — won the plugin load race, silently disabling native-task
  mirroring. Third-party plugins sharing the same file names remain
  protected.
- **Docs:** `@beta` dist-tag guidance on all npx commands — plain
  `npx pantheon-opencode` resolves the stable release and silently downgrades
  the installed TUI copy.
## [v1.5.0-beta.5] - 2026-09-12


## Added

- **Native background tasks in the delegation panel:** tasks dispatched via
  the native `task(background=true)` tool are now mirrored onto the shared
  BackgroundJobBoard, so the TUI delegation panel tracks them while running
  and the existing finalize path writes their terminal report.
- **`pantheon-opencode update`:** one command updates the global package
  (beta or stable channel) and re-runs init to refresh config, venv and MCP
  entries. The installer stamps the installed version and `doctor` warns when
  the package is newer than the last sync.
- **Always-fresh artifacts:** the package postinstall now refreshes all
  copy-only artifacts (agents, skills, AGENTS.md, commands, MCP scripts,
  code-mode payload) into existing installations on every `npm install`; a CI
  gate rebuilds the TUI bundle and fails if the committed `dist/` is stale.
- **More resilient installer:** preflight checks for python3/npm before any
  file is written, atomic `opencode.json` writes with a `.bak` backup,
  non-fatal Python runtime setup (a venv failure now omits MCP entries with a
  warning instead of pointing at a broken interpreter), `--components` /
  `--clean` / `--opencode-version auto` flags, unknown-flag warnings and
  pt-BR/EN message auto-detection via `LANG`.
- **Roadmap zerado:** o plano ativo não tem mais itens pendentes. Sprints
  nunca implementados dos planos v1.0/v1.0+ foram removidos; o contrato atual
  passou a documentar o code-mode (manifest SHA-256, resolução project-first).

## Fixed

- **Code-mode project resolution (#112):** the MCP now resolves project code-mode
  scripts before global scripts, honors `PANTHEON_PROJECT`, and fails closed on
  project manifest errors; the installer sets `cwd: "."`.
- **Code-mode manifest doctor check (#113):** `doctor` validates manifest shape,
  script membership, and SHA-256 hashes without regenerating the manifest.
## [v1.5.0-beta.4] - 2026-09-11


## Added

- **Native delegation contract (B3-05):** adds the nine-code `NativeTaskStatus` contract, a session-lazy cached capability probe, atomic board registration for native children, strict `PANTHEON_DELEGATE_MODE=native` without fallback/failover/retry, and status in delegation receipts.

- **Cost backend (B3-06):** `pantheon_cost` now uses a single read-only `node:sqlite` backend; the CLI fallback was removed. The common contract reports `UNSUPPORTED` when `node:sqlite` is unavailable and `CORRUPT_DATA`/`UNAVAILABLE` with diagnostic details on stderr; includes a sandbox probe.

- **Tool ceiling (B3-07):** C9/tool ceiling is fed only by real host data from `message.updated` plus `config.providers()`; lexical fallback is removed. Hosts without the capability report `UNSUPPORTED`, malformed data reports `CORRUPT_DATA`, and malformed events are guarded defensively.

- **Code-mode explicit installation (B3-08):** `pantheon-code-mode` no longer executes scripts implicitly. A script runs only when listed in `.pantheon/code-mode/manifest.json` with a matching SHA-256; the installer seeds the manifest for bundled scripts and a new `approve_code_script` tool opts in or refreshes a script. Missing manifest reports `INVALID_STATE`, unlisted scripts `CONFLICT`, and hash mismatches `CORRUPT_DATA`.

## Fixed

- **ECIGLOBAL fix (sync-tui):** `npm install -g` no longer fails with ECIGLOBAL — `scripts/sync-tui.mjs` now sanitizes `npm_config_*` global-context vars (case-insensitive) from the nested `npm ci` environment.
- **npm tarball inclusion:** CHANGELOG.md is now included in the npm tarball
  (added to the `files` allowlist in `package.json`).

- **Task Result Guard**: native `task()` empty results are now detected and
  converted to explicit errors in the `tool.execute.after` hook. Previously,
  when a provider rejected a child session (e.g. `BackendAdmissionRejected`
  from free-tier admission control), the error was silently swallowed — the
  child completed with empty output and the parent LLM proceeded as if the
  task succeeded. The guard replaces empty `task()` output with an error
  message so the parent sees a failure. (`task-result-guard.ts`)
## [v1.5.0-beta.3] - 2026-09-10


### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **CI fail-closed:** `ci.yml` no longer falls back from `npm ci` to
  `npm install`, and pytest/audit failures are no longer swallowed. The
  workflow now runs lint, typecheck, `test:ts`, Python tests, Node tests and
  `npm audit`/`pip-audit` as blocking gates.
- **Release authorization is dispatch-only:** `release.yml` no longer triggers
  on PR labels or any `pull_request` event. Publication is
  authorized only by an explicit `workflow_dispatch`; the `release_channel`
  input (`stable` default, `beta`) selects the channel. Beta versions are
  committed sequential `X.Y.Z-beta.N` (bumped via
  `node scripts/versioning.mjs apply --beta`); no runtime version computation.
- **Sandbox gate is PASS-only:** `test-opencode-v1-v2-sandbox.sh` no longer
  classifies failures as `AMBIENTAL`/`NOT_TESTED`, has no prompt retry, and
  treats missing binaries/projects/probes, timeouts and auth/network/provider
  failures as blocking. Exit 0 now requires an explicit PASS on every check.
- **Validation policy is PASS-only:** `doctor` exit != 0 (including legacy
  exit 1 warnings), unknown or non-numeric statuses block validation;
  WARN/SKIP/AMBIENTAL/NOT_TESTED never produce exit 0.
- **No npm install fallback in TUI/install paths:** `sync-tui.mjs` and the
  plugin installer propagate `npm ci` failures instead of falling back to
  `npm install`; `PANTHEON_ALLOW_NPM_INSTALL_FALLBACK` is not supported.
- **Lockfile-backed installs:** the root (`package.json` + `package-lock.json`)
  and TUI (`src/plugins/tui/package.json` + `src/plugins/tui/package-lock.json`)
  are validated independently with `npm ci --ignore-scripts`. A failure blocks
  the run; there is no `npm install` fallback.
- **Release artifact identity:** each release carries one `.tgz` tarball and
  the SHA-256 of that same file from validation through publication. The
  tarball and release metadata are bound to the full `TARGET_SHA`; repacking is
  not an equivalent artifact.
- **Intentional MCP divergence:** `scripts/memory_mcp_server.py` keeps the
  lightweight `memory_*` contract while `src/mcp/memory_mcp_server.py` also
  exposes the optional codemap tools. The other shared MCP copies remain
  identical; this pair is not to be overwritten by synchronization.
- **Sandbox scope:** a PASS from the prepared isolated sandbox is not proof of
  support for every real host or untested host configuration.

### Breaking Changes

- Release automation requires a manual `workflow_dispatch`; labeling a PR no
  longer publishes anything.
- The sandbox validator exits non-zero when environmental checks cannot run
  (missing binaries, provider auth, timeouts) instead of reporting them as
  non-blocking.
- `PANTHEON_ALLOW_NPM_INSTALL_FALLBACK` has no effect; `npm ci` failures now
  fail the install/sync step.
## [1.5.0] - 2026-09-01 (candidate)

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **MCP flat map:** the installer and config migration keep MCP servers as the
  named top-level map — the `mcp.servers` wrapper is rejected by OpenCode
  1.18.18 (`Missing key mcp.servers.enabled`). Legacy wrapped entries are
  unwrapped and `disabled` flags are normalized back to `enabled`.
- **Deterministic plugin installs:** the TUI plugin ships its lockfile and
  installs with `npm ci --omit=dev`; failures are propagated without an
  `npm install` fallback.
- **Uninstall CLI:** new `node scripts/uninstall.mjs --project|--global` with
  ownership checks, `--dry-run` and `--force`.
- **OpenCode-only:** platform guides consolidated into a single OpenCode
  guide; Pantheon 1.5.0 targets OpenCode exclusively.
- **OpenCode V2 plugin:** the V2 contract registers 9 orchestration tools
  (`pantheon_delegate`, `pantheon_delegation_read`, `pantheon_delegation_list`,
  `hashline_edit`, `pantheon_goal_create`, `pantheon_goal_get`,
  `pantheon_goal_update`, `pantheon_cost`, `pantheon_model`), 4 event
  subscriptions, session hooks (`prompt`, `context`) and tool hooks
  (`execute.before`, `execute.after`).

## [v1.4.3] - 2026-09-03

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- Synchronized the 1.4.3 release version across `package.json`,
  `package-lock.json`, `plugin.json`, `pyproject.toml`, and the TUI package.

## [v1.4.2] - 2026-08-27

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes
- Synchronized release metadata across project manifests.
## [1.4.1] - 2026-08-26 (candidate)

### Changed
- **config** — the decision layer is one optional model, picked in **Decisions**; picking it turns it on with a US$ 5 monthly limit
- **config** — the limit in **Autonomy** covers every provider and model, and each month opens by itself
- **tui** — each image profile shows the model that reads images, which is all it changes

- **Delegation output:** removed the legacy delegate echo path. Terminal visibility now uses the board, list/read tools, file-only audit logs, and TUI toasts; chat transcript delivery remains disabled.
- **Model inheritance:** child sessions no longer receive a hardcoded `model` or `small_model`. Only an explicitly active routing profile (or an explicit delegate model) supplies an override; otherwise OpenCode inherits the parent model.
- **Compaction carry-forward:** context is written through `output.context` during `experimental.session.compacting`, before `session.compacted` runs, preserving the correct lifecycle order without chat injection.

### Fixed

- **Empty child output:** a child marked completed without assistant or tool output now becomes an explicit error: `Child session produced no assistant or tool output`.
- **Terminal toast delivery:** toast delivery is resilient to missing or failing TUI clients, is gated by `PANTHEON_TOASTS`, and deduplicates repeated terminal events for the same delegation.
- **Chat noise:** removed the remaining transcript/reminder delivery paths for delegation completion and compaction state.

### Tests

- Added regression coverage for delegate output validation, terminal-toast gating/deduplication, native model inheritance, and compaction context ordering.
- Updated the relevant Node/TypeScript tests and installation/model-routing checks; global-install behavior remains validated through the isolated sandbox when run.
- Release verification caveat: `npm test` reported 240 passing tests and 1 environmental failure (`fork: Resource temporarily unavailable`); rerun on a host with sufficient process resources before treating the candidate as fully verified.

## [1.4.0] - 2026-08-25

### Added

- **Codebase knowledge graph:** added the `pantheon-memory` codemap module with code entities, relations, file hashes, FTS5 search, and `code_index`, `code_query`, and `code_neighbors` tools for Python and TypeScript codebases.
- **Context-window optimization:** added `tool.execute.after` output sandboxing for `read`, `grep`, `glob`, and `webfetch`, with truncation markers and lower per-session output volume.

### Fixed

- **Installed TUI version display:** version detection now checks the installed TUI package before the development-tree package, fixing null versions in global installs and the sandbox.
- **Bash command portability:** normalized `python` commands to `python3` where the host does not provide a `python` executable.

### Tests

- The release entry records the implementation and coverage reported by the session; no additional release-level test result is asserted here.

## [1.3.7] - 2026-08-24

### Added

- **Stale-running detector:** the job board warns about entries running for more than 30 minutes without activity, and the Markdown parser rejects synthetic `running` states.
- **TUI auto-update:** postinstall synchronization and a runtime version check keep the installed TUI files current.

### Fixed

- **Stale delegate display:** corrected stale-running entries in the TUI delegation view.
- **Orphan cleanup:** connected `finalizeIdleChildrenWithoutMd` to the periodic 30-second scan at plugin initialization.

### Tests

- Closed issue #68 covering the TUI stale-state and auto-update fixes.

[v1.4.3]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.4.3
[1.4.0]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.4.0
[1.3.7]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.3.7
[1.3.6]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.3.6


## [1.3.6] - 2026-08-22

### Added

- **Recency decay in `memory_search` (src/mcp/memory_mcp_server.py)** — new `decay_days` param (default `None`, backward compatible) applies a freshness half-life `2^(-days_since_created/decay_days)` to RRF-fused scores, so older memories rank lower when enabled. `_rrf_fuse` accepts an optional `created_at_map`; tool description and docs updated (docs/MEMORY.md, docs/MCP.md, docs/mcp-tools.md).
- **Themis Comment Checker (src/agents/themis.md)** — Layer 1 review now flags generated code that is indistinguishable from human-written: excessive/obvious comments (`// increment i`, `# set x to 5`), commented-out dead code, and boilerplate headers.
- **Doc drift fixes** — MEMORY.md/MCP.md/mcp-tools.md now describe the real sqlite-vec + fastembed implementation (6 tools) instead of the stale ChromaDB 14-tool design; freshness decay documented as opt-in via `decay_days`.
- **scripts/ resynced with src/mcp/** — `mcp_resources_server.py` (routing project fallback), `code_mode_server.py` (comment drift), `memory_mcp_server.py`, `mcp_persistence_server.py`, `_pantheon_paths.py` regenerated from canonical source; tests now point at `src.mcp.*` so they exercise canonical code.
- **mcp-registry.yml synced** — real tool names (`memory_store/search/recall/forget/list/stats`, `kv_*`, `execute_code_script`, `vision_*`) + `pantheon-vision` server added.
- **Persistence MCP server test suite (tests/test_mcp_persistence_server.py)** — 32 tests covering kv_store/kv_get (incl. TTL expiry), kv_list, kv_search (FTS5), kv_delete, kv_delete_namespace, purge_expired (dry_run + deletelog), context_save/get/list/stats (latest pointer, session isolation) and namespace/scope isolation — the only previously untested MCP server now has full coverage.
- **CRITICAL TTL expiry fix (src/mcp/mcp_persistence_server.py)** — ISO `expires_at` timestamps (with `T` separator) compared lexicographically against SQLite's space-separated `datetime('now')` were ALWAYS greater on the same date, so TTL entries never expired (kv_get never returned None, purge_expired never purged, the 4h checkpoint TTL never fired). All 9 comparison sites now normalize via `datetime(expires_at)` — restoring the crash-recovery checkpoint path.
- **`_resolve_db_path` fix (src/mcp/mcp_persistence_server.py)** — with an explicit `--project-db`, deletelog writes and db_size stats pointed at the repo's real project.db instead of the actual DB path; the resolved path is now tracked at init.
- **Code-mode script metadata (src/mcp/code_mode_server.py)** — optional comment-style YAML frontmatter (`# ---` delimiters) on scripts: `description`, `timeout` (per-script override, seconds), `allowed_args` (arg allowlist). Exposed via `pantheon://code-mode/scripts/{name}` and the new `json_output=true` structured result (stdout/stderr/exit_code/duration_ms/timed_out/metadata). Malformed/missing frontmatter fails open. Documented in `.pantheon/code-mode/README.md`.
- **Per-script timeout override (src/mcp/code_mode_server.py)** — frontmatter `timeout` overrides the 30s default in the subprocess `wait_for`; kill-on-timeout preserved (tested: `timeout: 2` script killed at ~2s).
- **`_parse_iso_ts` UTC fix (src/mcp/memory_mcp_server.py)** — legacy naive timestamps from `DEFAULT (datetime('now'))` (`YYYY-MM-DD HH:MM:SS`, no TZ) are now assumed UTC instead of local timezone before `.timestamp()`, keeping freshness decay correct.
- **StepCapTracker permanent-per-process documented (src/pantheon/step-cap.ts)** — counters accumulate for the process lifetime and are intentionally not reset on success/session end; `reset()` remains a tested utility. Documented in routing.yml + README.
- **High-level R1 integration tests (tests/pantheon/zeus-delegate-with-retry.test.ts)** — `zeusDelegateWithRetry` with retryPolicy/cooldown: policy-driven retry-then-success (empty → 1 retry → recovered content), 0-retry escalate, and cooldown skip.
- **R4 per-agent step caps (src/pantheon/step-cap.ts + src/routing.yml)** — every routed agent gets a `max_steps` budget (explore 25, reviewer 25, oracle 15, hermes 40, zeus 60, …); at the cap the delegation is forced to summarize-and-stop via `buildStopInstruction`/`cappedSummary`; counters are permanent-per-process by design.
- **O5 permission.task globs (src/pantheon/permission-globs.ts)** — allow/deny glob rules controlling which subagents may be delegated; deny rules remove the target from Zeus's task tool entirely (`delegation-enforce`), with matching filtering in finalize and the agent-list description.
- **plugin-eval certification suite (.pantheon/code-mode/)** — `eval-static.py` (structural checks: frontmatter/secrets/file refs), `eval-llm-judge.py` (LLM quality layer), `eval-monte-carlo.py` (simulated-run reliability, exits 1 below 75%), `eval-run.py` (orchestrator emitting one report JSON; below-threshold layers still score), plus `eval_store` persistence and `pantheon://eval` resources exposing latest certification scores.

### Fixed

- memory_search doc drift: freshness decay was documented but not implemented — now real via `decay_days`.
- scripts/ copies stale vs src/mcp/ canonical sources (missing routing project fallback, stale comments).
- .pantheon/mcp-registry.yml listed non-existent tools (memory_compress, memory_expand, list_agents) and missed pantheon-vision.


### Tests

- The entry records the persistence, integration, and certification test coverage explicitly listed above; no aggregate release-level result was available in the source notes.


## [1.3.6-beta] - 2026-08-21

## Added

- **Recency decay in `memory_search` (src/mcp/memory_mcp_server.py)** — new `decay_days` param (default `None`, backward compatible) applies a freshness half-life `2^(-days_since_created/decay_days)` to RRF-fused scores, so older memories rank lower when enabled. `_rrf_fuse` accepts an optional `created_at_map`; tool description and docs updated (docs/MEMORY.md, docs/MCP.md, docs/mcp-tools.md).
- **Themis Comment Checker (src/agents/themis.md)** — Layer 1 review now flags generated code that is indistinguishable from human-written: excessive/obvious comments (`// increment i`, `# set x to 5`), commented-out dead code, and boilerplate headers.
- **Doc drift fixes** — MEMORY.md/MCP.md/mcp-tools.md now describe the real sqlite-vec + fastembed implementation (6 tools) instead of the stale ChromaDB 14-tool design; freshness decay documented as opt-in via `decay_days`.
- **scripts/ resynced with src/mcp/** — `mcp_resources_server.py` (routing project fallback), `code_mode_server.py` (comment drift), `memory_mcp_server.py`, `mcp_persistence_server.py`, `_pantheon_paths.py` regenerated from canonical source; tests now point at `src.mcp.*` so they exercise canonical code.
- **mcp-registry.yml synced** — real tool names (`memory_store/search/recall/forget/list/stats`, `kv_*`, `execute_code_script`, `vision_*`) + `pantheon-vision` server added.
- **Persistence MCP server test suite (tests/test_mcp_persistence_server.py)** — 32 tests covering kv_store/kv_get (incl. TTL expiry), kv_list, kv_search (FTS5), kv_delete, kv_delete_namespace, purge_expired (dry_run + deletelog), context_save/get/list/stats (latest pointer, session isolation) and namespace/scope isolation — the only previously untested MCP server now has full coverage.
- **CRITICAL TTL expiry fix (src/mcp/mcp_persistence_server.py)** — ISO `expires_at` timestamps (with `T` separator) compared lexicographically against SQLite's space-separated `datetime('now')` were ALWAYS greater on the same date, so TTL entries never expired (kv_get never returned None, purge_expired never purged, the 4h checkpoint TTL never fired). All 9 comparison sites now normalize via `datetime(expires_at)` — restoring the crash-recovery checkpoint path.
- **`_resolve_db_path` fix (src/mcp/mcp_persistence_server.py)** — with an explicit `--project-db`, deletelog writes and db_size stats pointed at the repo's real project.db instead of the actual DB path; the resolved path is now tracked at init.
- **Code-mode script metadata (src/mcp/code_mode_server.py)** — optional comment-style YAML frontmatter (`# ---` delimiters) on scripts: `description`, `timeout` (per-script override, seconds), `allowed_args` (arg allowlist). Exposed via `pantheon://code-mode/scripts/{name}` and the new `json_output=true` structured result (stdout/stderr/exit_code/duration_ms/timed_out/metadata). Malformed/missing frontmatter fails open. Documented in `.pantheon/code-mode/README.md`.
- **Per-script timeout override (src/mcp/code_mode_server.py)** — frontmatter `timeout` overrides the 30s default in the subprocess `wait_for`; kill-on-timeout preserved (tested: `timeout: 2` script killed at ~2s).
- **`_parse_iso_ts` UTC fix (src/mcp/memory_mcp_server.py)** — legacy naive timestamps from `DEFAULT (datetime('now'))` (`YYYY-MM-DD HH:MM:SS`, no TZ) are now assumed UTC instead of local timezone before `.timestamp()`, keeping freshness decay correct.
- **StepCapTracker permanent-per-process documented (src/pantheon/step-cap.ts)** — counters accumulate for the process lifetime and are intentionally not reset on success/session end; `reset()` remains a tested utility. Documented in routing.yml + README.
- **High-level R1 integration tests (tests/pantheon/zeus-delegate-with-retry.test.ts)** — `zeusDelegateWithRetry` with retryPolicy/cooldown: policy-driven retry-then-success (empty → 1 retry → recovered content), 0-retry escalate, and cooldown skip.
- **R4 per-agent step caps (src/pantheon/step-cap.ts + src/routing.yml)** — every routed agent gets a `max_steps` budget (explore 25, reviewer 25, oracle 15, hermes 40, zeus 60, …); at the cap the delegation is forced to summarize-and-stop via `buildStopInstruction`/`cappedSummary`; counters are permanent-per-process by design.
- **O5 permission.task globs (src/pantheon/permission-globs.ts)** — allow/deny glob rules controlling which subagents may be delegated; deny rules remove the target from Zeus's task tool entirely (`delegation-enforce`), with matching filtering in finalize and the agent-list description.
- **plugin-eval certification suite (.pantheon/code-mode/)** — `eval-static.py` (structural checks: frontmatter/secrets/file refs), `eval-llm-judge.py` (LLM quality layer), `eval-monte-carlo.py` (simulated-run reliability, exits 1 below 75%), `eval-run.py` (orchestrator emitting one report JSON; below-threshold layers still score), plus `eval_store` persistence and `pantheon://eval` resources exposing latest certification scores.

## Fixed

- memory_search doc drift: freshness decay was documented but not implemented — now real via `decay_days`.
- scripts/ copies stale vs src/mcp/ canonical sources (missing routing project fallback, stale comments).
- .pantheon/mcp-registry.yml listed non-existent tools (memory_compress, memory_expand, list_agents) and missed pantheon-vision.

## [1.3.5] - 2026-08-21

## Added

- **PT patterns para delegação (routing.yml)** — adiciona 5 padrões PT (`procure`/`busque`/`encontre`/`localize`/`pesquise`) ao `intent_gate` research → apollo, corrigindo detecção de intenção para prompts em português (PR #61).
- **Zeus read guard (delegation-enforce.ts + plugin.ts)** — `ZEUS_READ_DENY_PATTERNS` bloqueia `src`/`tests`/`scripts`/`glob`/`grep` por Zeus via `tool.execute.before` (primeiro guard da cadeia); `ALLOWED_PATHS` libera `.md` e `.pantheon/memories`; 10 casos de teste em `tests/pantheon/delegation-enforce.test.ts`; `apollo.md`/`gaia.md` com `visible:false` e `tools.task:false` para depth-1 (PR #61).

## Fixed

- **session-guard + retry helper (session-guard.ts + zeus-delegate-with-retry.ts)** — guard de `session_id` e helper `zeusDelegateWithRetry` com retry/backoff para delegações; `goal-loop.ts`/`todo-enforcer.ts`/`todo-preserve.ts`/`delegation.ts` ajustados (PR #61).
- **validate doctor filter (scripts/doctor.mjs)** — `isValidAgentFile` verifica frontmatter YAML (`name`/`description`/`mode`) para filtrar `README.md` e docs não-agente de `getCanonicalAgentNames`/`deriveInstalledAgentFiles`; evita contagem espúria no `doctor` (PR #61).
- **README move (src/agents → docs/agents)** — move `README.md` para fora de `src/agents` para evitar agente espúrio; `docs/agents/README.md` criado (PR #61).
- **TUI GC aliasless (src/plugins/tui)** — GC de delegações live sem alias para evitar estado `delegating` preso; `src/plugins/tui/src/index.tsx` + `dist/` atualizados (PR #61).
- **routing fallback opencode-go (src/pantheon/presets.mjs + routing.yml)** — fallback do preset default para `opencode-go` quando API key do provider ausente; `resolveChildModel` com fallback para `opencode/deepseek-v4-flash-free` (PR #61).
- **install README guard (scripts/install/*)** — `shared.mjs`/`opencode.mjs`/`agents-md.mjs` impedem cópia de `README.md` para diretório de agentes; `package.json` ajustado (PR #61).

## [v1.3.4] - 2026-08-11

## Added

- **Compaction summary V2** (preservation directive + mission/todo/delegation sections): `buildCompactionContext` is now async and accepts goal/todo sources — `PANTHEON_COMPACTION_DIRECTIVE` prefix section (emitted before any other section, skipped on totally-empty state), `<mission_context>` with active goals (id/objective/status), `<todo_context>` with pending (not completed/cancelled) todos; delegation blocks byte-for-byte unchanged; failing/disabled sources are skipped fail-open (logged to hooks.log)
- **Post-compaction todo preservation**: TodoPreserver captures the session's todo list on `experimental.session.compacting`, activates the snapshot on `session.compacted`, and rewrites the first post-compaction `todowrite` with the exact pre-compaction list — additive + fail-open (every step degrades to a logged warn, never throws in a hook)
- **Post-compaction state re-assertion**: re-asserts session state after compaction so the rebuilt context reflects the live board
- **Historical (superseded) agentModels wiring from routing.yml**: the old release wired `options.agentModels` from the first preset. Current behavior requires an explicitly active profile and omits child models otherwise.
- **Preemptive compaction threshold logic** (dormant/experimental): threshold-based preemptive compaction — not active by default
- **File-first logging**: `createPantheonLogger` — console echo opt-in via `PANTHEON_HOOKS_LOG=1`, everything routed to `.pantheon/logs/hooks.log` (silences TUI console pollution)
- **Historical (superseded by 1.5.0):** the 1.3.4 TUI delegation panel described every report-less child as native `task()` work with a `[task]` tag. Current behavior keeps child origin unclassified unless explicit provenance is available.
- **README docs**: 1.3.4 compaction + delegation features documented
- **Zero chat-notification policy**: removed the `chat.message` injection channel for delegation signals — completion visibility lives in the board `[unread]` marker, `pantheon_delegation_read`, TUI toasts and compaction carry-forward, never in the chat transcript

## Fixed

- **Delegate dispatch with missing provider API key** (P1): `resolveChildModel` never checked whether the resolved model's provider had a configured API key — a child dispatched to a keyless provider (e.g. gpt-5.6-luna/opencode-go) died instantly with `AI_LoadAPIKeyError`. Auto-resolved models (agentModels/preset) whose provider key is missing now fall back to `opencode/deepseek-v4-flash-free`; explicit caller models are respected (warned); when nothing is usable the tool returns a clear error TEXT and registers NO job on the board
- **delegations.log typing**: `task_id` was always `""` (now omitted when empty) and `duration_ms` was logged as a STRING (now parsed to a number, null when unset), breaking downstream aggregation
- **Idle-flush log duplication**: `flushIdleReminders` echoed the reminder body joined with `" | "` while chat.message delivery echoed the same body with `"\n"` — the identical line appeared twice; idle-flush is now an audit summary (count + aggregated line count), content logged exactly once at chat-reminder delivery
- **TUI console log pollution**: console output in the plugin/hooks rendered directly into the opencode TUI; now env-gated, log-file only by default

### Tests

- No aggregate test result was recorded in the original 1.3.4 release notes; the factual test counts that were documented remain attached to their individual changes above.


## [v1.3.3] - 2026-08-11

## Added

- **Todo continuation enforcer**: auto-continues sessions with incomplete todos on `session.idle` (4 guards: board-running, in-flight, exponential cooldown, max-failures cap) + kill-switch `PANTHEON_TODO_ENFORCER=off`
- **Hashline hash-anchored edits**: `hashline_edit` tool with sha256-truncated line tags, additive read enhancer, validate-before-write with `>>>` mismatch hints + Did-you-mean suggestions; blocked in read-only sessions
- **Full-auto goal loop:** `pantheon_goal_create/update/get` tools, atomic GoalStore, priority idle dispatcher (active goal suppresses enforcer), max 25 continuations. The loop is disabled by the hard-coded plugin defaults; `routing.yml` documents defaults and guards but does not enable it.
- **Dispatch retry-on-empty**: classifies empty results (mode 1: 0 tokens; mode 2: reasoning without text) with cap-1 automatic retry
- **Cost tracking**: JSONL ledger + `pantheon_cost` command reading opencode.db (zero-dep, node:sqlite → scripts/cost.mjs fallback)
- **Themis phase reviews** route to deepseek-v4-flash (pro reserved for final release gate); Athena stays premium (council red-line)
- **Routing config**: `background_delegation`, `todo_enforcer`, `hashline`, `full_auto` sections

## Fixed

- **Delegation killer**: chat.message hook injected reminders with empty messageID on the subagent promptAsync path — opencode schema rejected it, killing every background delegation in ~20ms (found by live E2E smoke)
- **Delegation child model routing**: child sessions now inherit the routed model (explicit arg → routing.yml agent entry → active preset) instead of falling back to the key-gated default (E2E: AI_LoadAPIKeyError without an active preset)
- **Installer `resolveInstalledPlugin`** mapped only `src/plugins/*` — `src/plugin.ts` resolved to the dev path, breaking global installs on non-dev machines and leaking the dev path (release-blocking)
- **Todo enforcer invasiveness**: skips injection when native background children are active (`session.children`) and within 30s of user activity
- **Hashline**: atomic write (tmp+rename), path containment guard, documented seed separator

## [v1.3.2] - 2026-08-09

## Added

- **Sandbox validation**: added the `sandbox` doctor profile and regression coverage for npm tarball contents, installed hook resolution, doctor status handling, MCP runtime smoke checks, and related CLI/install contracts.
- **Package portability**: distributed configuration no longer retains checkout-specific machine paths; managed hooks are resolved from the installed package during install/sync.
- **Doctor contract**: exit statuses now distinguish success (`0`), advisory warnings (`1`), and blocking errors (`>=2`).

## Fixed

- **Global installation diagnostics**: clarified the distinction between advisory doctor warnings and blocking failures.

[v1.3.2]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.3.2

## [v1.3.1] - 2026-08-08

## Added

- **Release validation coverage**: hook-runner spawn/timeout/SIGKILL handling with process-group cleanup; scanner fixtures that avoid accidental false positives; doctor `global`, `lite`, and `sandbox` profiles with explicit PASS/WARN/ERROR/SKIP statuses; `run-test.sh` exit semantics; and sandbox validation coverage.
- Local validation logs are ignored via `logs/` because they are generated diagnostics, not release artifacts or source files.

## [v1.3.0] - 2026-08-06

## Added

- **Non-invasive TUI notifications**: hook failures no longer write to `console.error` (TUI pollution) — non-zero exits route to three non-TUI channels: deduped TUI toast (`client.tui.showToast`), structured `client.app.log` entry (service `pantheon-hooks`), and `.pantheon/logs/hooks.log` file append; `PANTHEON_HOOKS_LOG=1` opt-in preserved, routed to log channels only
- **Delegation lifecycle toasts**: 🚀 `<agent> em execução` / ✅ `<agent> concluiu` with anti-spam (2000ms rate limiter + 3-agents-in-6s aggregation into a single summary toast)
- **PANTHEON_TOASTS gate**: `off|errors|delegations|all` (default `delegations`), read once at plugin load; gates TUI display only, log channels always write; council toasts included in the default set
- **Olympians groups**: wave→Olympians naming, 10s detection window, group completion
- **Hybrid secret blocking**: high-confidence tokens blocked (throw), low-confidence advisory-only; `maskSecret()` redaction applied across hook outputs
- **Honest delegation telemetry**: `delegation_id`/`task_id`/`duration_ms` fields, `dispatched` status for background agents, JSON round-trip stop hook (no TSV corruption)
- **Bash exit-code monitoring**: `metadata.exit` → individual error notifications
- **Talos scope enforcement**: session→agent map, native permission denies, content guard
- `PANTHEON_HOOKS_LOG` opt-in with ISO timestamps per line
- Routing disambiguation (project vs system docs), refusal taxonomy, delegation cache telemetry
- Secret-scan hygiene: wildcard notation for credential references (no literal keys in versioned docs/comments)
- README: hooks testing docs + `PANTHEON_TOASTS` table with council; AGENTS.md adds "PRs always update the README" convention

## Fixed

- Council toast idle-flush race condition

## [v1.2.2] - 2026-08-05

## Added

- **`pantheon prune`** (#22): legacy cleanup command — XDG-aware config resolution, `--dry-run` default (list only), `--apply` removes stale `opencode.json.bak*` backups (age threshold), `--apply --remove-dirs` for legacy dirs with dead configs; old global `pantheon` installs are suggested for manual `npm uninstall -g pantheon`, never removed (npm-managed)
- **Release pipeline standardization** (PR #28): single source of truth for version in `scripts/versioning.mjs` (sem-tag aware); CHANGELOG repair (normalized broken `[5.0.0]` heading → `[1.0.0]`, stripped `[v` prefixes across 3.x history, added `[Unreleased]`); `release.yml` redesigned with idempotent gates (skips publish when version already exists); new `scripts/changelog-extract.mjs` and `scripts/version-check.mjs` (+ test suites) so release bodies use real changelog sections; commitlint extended to cover pushes; pre-commit gate added; `cliff.toml` (git-cliff) removed; `docs/RELEASING.md` added; ADR-0007
- **Test wiring + install docs** (PR #31): `test:security` extended with `test_doctor_layers`; Node test suite wired via `npm run test:node` (`node --test tests/*.mjs` — prune, hook-runner, plugin-log-policy, install/vision contracts, changelog/version checks) into CI; global-install sandbox documented in AGENTS.md / INSTALLATION.md
- Dead `src/mcp/requirements-mcp-core.txt` catalog duplicate (YAGNI — the installer uses `requirements-mcp.txt`)

## Fixed

- **Reliable global install** (PR #26): hooks plugin recreated (`pantheon-hooks.ts` + `hook-runner.ts` with stdin JSON protocol, version-proof); MCP install made hermetic (absolute paths); packaging fix (`files[]` += `src/plugins/**`, `scripts/hooks/**`, self-reference removed, pinned `@opencode-ai/plugin` 1.18.11); `import uuid` hotfix in `scripts/mcp_persistence_server.py`
- **Installer/plugin packaging paths** (PR #31): hooks plugin registered via `resolveInstalledPlugin` so the config points at the INSTALLED package path, never the developer's absolute path (#30); TUI registered with absolute dist path in `tui.json` (#32 — relative path caused NpmInstallFailedError); TUI reads its installed package version via `import.meta.url` (works from any cwd)
- **Idempotent init** (#19): `subagent_depth` merged into the always-run config merge — run #1 already produces the final config (previously only the SECOND init added it); honest re-run stats (`routing.yml` no longer counted as created every run)
- **Layered doctor** (#18): B.6 smoke JSON-RPC `initialize` + F venv/deps check with pinned requirements
- **Pinned MCP dependencies** (#21): exact pins in `src/mcp/requirements-*.txt` (`mcp==1.29.0`, `fastmcp==3.4.6`, `pyyaml==6.0.3`, `sqlite-vec==0.1.9`, `fastembed==0.8.0`, `httpx==0.28.1`) — reproducible venv installs
- **Silent hooks by default**: audit hooks no longer echo to the console on success (`PANTHEON_HOOKS_LOG=1` re-enables the debug echo; log FILES `sessions.log`/`delegations.log` continue to be written)

## [v1.2.1] - 2026-08-03

## Added

- **Model routing presets + interactive picker**: 4 presets (go-deepseek, go-premium, go-fast, go-free), zero-mutation default (injects only when `active-preset.json` exists), `set-tier` CLI in `bin/pantheon-init.mjs` with API-key fail-fast, interactive picker in `scripts/install/model-picker.mjs` (atomic write + .bak), `validate-routing.mjs` preset validation, packaging fix so `src/pantheon/**` ships in the tarball
- 4 new provider families — go-claude (Anthropic), go-openai, go-olympus, go-muses presets + `CAPABILITY_TABLE` (+11 entries: glm-5.1/5.2, kimi-k2.6, qwen3.7-max/plus, minimax-m2.7/m2.5, bare deepseek-v4-pro/flash, big-pickle, nemotron-3-ultra-free, north-mini-code-free)
- **Vision routing**: per-turn multimodal fallback for image turns (`vision:` key per preset, `chat.message` hook), later evolved to native gateway vision (mimo-v2.5) with MCP-tool fallback, image-history normalization, description cache (sha256, TTL 30min) + intent-calibrated prompts, temp-image dedup/LRU
- Canonical `pantheon-vision` MCP stdio server (`src/mcp/pantheon_vision_server.py`)
- TUI: vendored todo-progress + usage-bar (v1.1.0, MIT attribution), active model preset shown in sidebar (30s refresh), OpenCode Go/Zen usage quota tracking (5h/7d/1m dollar windows, `[opencodego]` toml config)
- **Unified `release.yml`**: single workflow handles beta (PR label) + stable (main push) with version-exists check
- Secret scanning: fail-closed CI gates (gitleaks + custom scan), pre-commit hooks, secret-scan regression tests
- docs: model routing presets documented (presets, commands, env vars)
- Preset lineup refactored 8 → 6: go-deepseek routed via OpenCode Zen, go-fast via OpenCode Go, olympus/muses renamed go-premium/go-free — all presets now via OpenCode/Anthropic/OpenAI providers, `PANTHEON_DEEPSEEK_API_KEY` removed
- Vision routing consolidated and legacy duplicates removed
- commitlint: CodeQL auto-fix ignore pattern, body-max-line-length disabled, `security` type allowed, plugin/vision/presets/hooks scopes added; tsconfig dropped path aliases (+ `opencode.d.ts` ambient types)
- install: pantheon-vision registered, `doctor.mjs` hardened
- PR template added in English; coverage artifacts gitignored
- CI workflow triggers synced with base develop; `release.yml` gained `workflow_dispatch` with `pr_number` input
- Stale release workflows (release-beta.yml / release-stable.yml leftovers) brought back by merge
- TUI todo-progress bar (redundant with native TODO + sidebar), v1.1.1
- Duplicate `scripts/scrub_secrets.py` (canonical is `scrub-secrets.py`)

## Fixed

- Plugin export as function for opencode 1.18.11 API (object export failed to load; hooks.config mutates config in place)
- Vision pipeline: plugin boot failure (legacy loader), MCP tool ID (`pantheon_vision_vision_describe`), gateway 401 (provider prefix stripped from model ID), temp-file race (age-guarded cleanup, dir never removed), image stripping at source (deepseek-v4-flash declared image-capable), gateway-aware qwen interception, MCP availability verified, refcounted shared temp images, file URLs decoded via `fileURLToPath`, temp image permissions restricted
- Default vision fallbacks: mimo-v2.5 (multimodal, cheaper) then minimax-m3 (qwen3.7-plus 500 on Go gateway); silent hook logs
- `import uuid` in `mcp_persistence_server.py` (context_save NameError)
- commitlint failures + typecheck narrowing; active preset applied in config hook
- CI: `workflow_dispatch` treated as stable release; empty env block removed; `NODE_AUTH_TOKEN` restored (OIDC Trusted Publisher not configured on npm); `github_pat_` self-match in secret scan; fast-uri upgraded to patched version
- Security: hardcoded provider credentials removed, preset error logging sanitized (CodeQL), dist artifacts untracked
- install: project MCP commands point at real venv

[v1.2.1]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.2.1

## [v1.2.0] - 2026-07-30

## Added

- **Fallback chains + auto CI retry**: per-agent fallback chains (hermes→talos→athena, apollo→athena→hermes, etc.), CI retry 1 → 2 with exponential backoff + fallback agent, token tracking in `subtask_summary`, `fallback_chains` section in routing.yml
- Zeus Fusion-style delegation enforced — `edit:deny`, `bash:deny`, never touches files
- Persistence performance: index on (namespace, expires_at) — O(n)→O(log n) TTL queries, `kv_stats` tool, opportunistic auto-purge (>500 entries), FTS soft-delete trigger (fixes phantom results), `re.escape()` query safety, `kv_delete_namespace` bulk cleanup
- **Context checkpoint tools**: `context_save`, `context_get`, `context_list`, `context_stats` — session-scoped state in `checkpoint:{slug}` namespace, auto-TTL 4h, replaces file-based `checkpoint_session.py`
- New release system: beta from PR label (release-beta.yml), stable from main push (release-stable.yml)
- docs: `RELEASE.md` — beta from PR label, stable from main push
- **Slash commands consolidated 16 → 5** — kept `/pantheon`, `/audit`, `/deepwork`, `/optimize`, `/consolidate`; deleted 11 (cancel, focus, forget, install, reflect, remember, search, sketch, status, update, verify) with Apollo audit verifying alternative coverage (ADR-006)
- Removed redundant model configs — agents inherit default deepseek-v4-flash
- Persistence docs updated for new tools and auto-purge behavior
- commitlint scopes completed; auto-release skipped when version already exists

## Fixed

- Council fixes: UUID session isolation in context checkpoints, pre-compaction state save trigger, flash summary quality floor (<10 chars → fallback to Zeus), agents recall `context_get(slug, 'latest')` on startup
- CI: push triggers removed — validation workflows (CI, commitlint, CodeQL, hotfix, docs) now run on `pull_request` only, eliminating perma-pending duplicate checks

[v1.2.0]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.2.0

## [v1.0.0] - 2026-07-24

## Added

- **OpenCode-only**: Removed all multi-platform support (Claude Code, Cursor, Windsurf, Cline, Continue.dev, VS Code Copilot). Pantheon v1.0 is exclusively for OpenCode.
- **Global installation**: `npx pantheon-opencode init` installs agents globally to `~/.config/opencode/agents/`. Optional `--project` flag for project-local install.
- **Background subagents**: Native OpenCode `task(background=true)` + `task_status()` delegation. Max 5 concurrent subagents. Requires `OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS=true`.
- **Shared instructions**: Behavioral rules moved to `.instructions.md` files loaded via `instructions/*.instructions.md`. Eliminated duplicate rules between agents and instructions.
- **TUI sidebar plugin**: Custom sidebar showing Pantheon version, sessions, commands, agents, config, and memory stats.
- **Agent routing optimized**: Zeus routing decision tree prohibits `general`/`explore` subagent types. Each domain maps to a specialist.
- Instructions tokens reduced 10.3k → 7.5k (-18%)
- Zeus.md reduced 431 → 144 lines
- Skills reduced to 14 (from 40), with merged content
- `skills-lock.json` regenerated (40 → 14 entries)
- 6 platform-specific installers (claude, cline, continue, copilot, cursor, windsurf)
- 6 platform-specific docs files
- Legacy scripts: `pantheon-install.mjs`, `pantheon-update.mjs`
- `platform/opencode/agents/` (agents now in `src/agents/`)
- `auto-continue-template.md`
- `checkpoint-standards.instructions.md`
- Updated command list: 14 → 11 commands
- Added: `/pantheon-bg`, `/pantheon-doc`
- Removed: install, update, cancel, sketch, consolidate

[v1.0.0]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.0.0

## [v1.1.1] - 2026-07-30

## Added

- New release system — beta releases from PR labels, stable from main push (auto-release and beta-release workflows unified)
- Interactive TUI mode for installer (Fases 1+2) — redesigned sidebar with context progress bar, live session data via events + API
- Session-scoped context checkpoints in persistence (index, stats, auto-purge, `delete_namespace`); fallback chains, auto CI retry (2x), token tracking
- Slash commands consolidated from 16 to 5; redundant model configs removed (agents inherit the default model)

## Fixed

- Council: UUID session isolation in context checkpoints, pre-compaction state save, flash summary quality floor, agents recall `context_get(slug, 'latest')` on startup
- TUI plugin/CI: OpenCode crash from missing plugin deps, version detection with git fallback, commitlint scopes, workflow YAML/MCP path repairs; `datetime.UTC` → `timezone.utc` for Python < 3.11

[v1.1.1]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.1.1

## [v1.1.0] - 2026-07-26

## Added

- Council synthesis Fase 1+2 — Modo Desempate com Evidência + BackgroundJobBoard (#2)
- Beta release workflow added (from develop)

[v1.1.0]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.1.0

## [v1.0.7] - 2026-07-26

## Fixed

- Installer: fixed `writeFileSync` not defined error

[v1.0.7]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.0.7

## [v1.0.6] - 2026-07-26

## Added

- 7 new skills (codemap, simplify, reflect, worktrees, verification-planning, loop-engineering, clonedeps) + 7 matching commands; `background_subagents` enabled by default in canonical config
- Release pipeline: quality gates, tag creation, pre-release, hotfix support
- CI simplified from 10 to 6 workflows; agent/skill restructuring — 12 redundant instructions removed, unused commands dropped, gaia archived then restored

## Fixed

- CI/commitlint config (YAML syntax, header-max-length, ignores function, scopes); 45 stale references cleaned across 18 files; invalid `opencode.json` fields removed; installer copies `routing.yml`; YAML frontmatter regenerated for 9 agents

[v1.0.6]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.0.6

## [v1.0.5] - 2026-07-26

## Fixed

- CI auto-release with OIDC trusted publisher + npm v12 (Node 22 upgrade, clean publish)
- `doctor.mjs` paths + simplified `prepublishOnly`

[v1.0.5]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.0.5

## [v1.0.2] - 2026-07-25

## Added

- TUI plugin: copy logic, stale skill cleanup, `tui.json` dedup; advanced plugin with version detection and 14 commands
- Agents migrated from deprecated `tools:` to OpenCode `permission:` model; legacy multi-platform tests removed (OpenCode-only conformance); docs modernized (OpenCode-only, unified commands)

## Fixed

- Hardcoded version fallback replaced with package.json version; routing aligned with actual skills (vscode platform removed)

[v1.0.2]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.0.2

## [v1.0.1] - 2026-07-24

## Added

- Installer: unified setup flow, removed lifecycle install, fixed entry points

[v1.0.1]: https://github.com/ils15/pantheon-opencode/releases/tag/v1.0.1

## [v3.19.2] - 2026-07-21

## Added

- `_pantheon_paths.py` — shared path resolution (`PANTHEON_HOME`, `PANTHEON_PROJECT`)
- `pantheon-persistence` MCP — KV store with SQLite FTS5, TTL, namespaces, 6 tools
- `pantheon-memory` rewritten — sqlite-vec + fastembed (ONNX, ~50MB) replaces chromadb + torch (~1.4GB)
- Hybrid semantic search: vector cosine + FTS5 BM25 via RRF fusion
- `.pantheon/mcp-registry.yml` — canonical MCP registry + auto-propagation
- Simplified installer: `install:lite` (agents only), `install:full` (everything), `install:runtime` (MCP infra)
- `scripts/install/venv.mjs` — auto .venv creation + pip install of lightweight deps
- `scripts/install/health-check.mjs` — 6 post-install validations
- `scripts/install/migrate.mjs` — upgrade path v3.10 → v3.18 → v3.19.0 → v3.19.2
- MCP servers patched for global install (no more `__file__.parent.parent`)
- **Dependencies reduced from ~1.4GB to ~50MB** — removed chromadb, sentence-transformers, torch
- `memory_mcp_server.py`: 1,344→584 lines, 14→6 tools (memory_store, memory_search, memory_recall, memory_forget, memory_list, memory_stats)
- `routing.yml`: 1,102→482 lines (-56%), deleted 22 dead handoffs, routing_matrix
- `internet-search` skill: 519→130 lines, tool-agnostic (context7/websearch/webfetch)
- Memory Protocol: shared `instructions/memory-protocol.instructions.md`, 14 agents with 2-4 line overrides
- Agent YAML frontmatter fixed across all 14 agents (broken `...` separators, skills indent)
- All platform configs updated with persistence MCP entries
- `opencode.json` generated with correct deploy paths (cwd = deploy target)
- chromadb + sentence-transformers + torch (~1.4GB dependency chain)
- `scripts/requirements-mcp-memory.txt`
- 9 duplicate instructions (now skills on-demand)
- `multi-model-routing` from prometheus (deleted skill)

## Fixed

- 157 dangling instruction references across 6 platforms
- YAML frontmatter in all 14 agents (broken by previous sed edits)
- OpenCode platform detection (was missing `platform/opencode/opencode.json`)

## [v3.19.0] - 2026-07-21

## Added

- Memory Persistence Protocol (ADR-006) — agents now have mandatory `memory_recall()` pre-work (top_k=3, skip if score<0.3) and `memory_store()` post-work (2 lines max, importance 0.4-0.9)
- Session-end auto-save script (`.pantheon/code-mode/session-end-save.py`) — exports Vector DB entries with importance ≥0.4 at session close (ChromaDB direct read + client-side filtering)
- `session_end_save` handoff in routing.yml for Mnemosyne session close trigger
- `tools.agent: true` for Apollo, Talos, and Gaia canonical agent files
- Recall Conflict Protocol (ADR-006 v1.1) — 5 rules for when recalled memory conflicts with current action (log, prefer freshness, escalate ADRs, score threshold, audit trail)
- New skills synced: `file-prompts`, `plan-architecture`, `streaming-patterns`, `token-audit`, `wisdom-accumulation`
- All 14 agent files updated with `## 🧠 Memory Protocol` section (both canonical `/agents/` and OpenCode `.config/opencode/agents/`)
- Zeus now auto-stores `memory_store()` directly on agent return — no Mnemosyne middleman
- Steps optimization in opencode.json: zeus(25→35), aphrodite(25→30), hermes(20→25), themis(20→25), demeter(20→25), mnemosyne(10→8), iris(15→10), nyx(15→12), athena(15→12)
- README.md badges updated to v3.19.0, skills count 43→40
- 9 duplicate instructions deleted — now only skills on-demand (tdd-standards, code-quality-checks, code-review-standards, database-standards, artifact-protocol, mcp-security, memory-bank-standards, infra-standards, auto-continue-safety-gates)
- Always-loaded instructions: 19→10 files (~5.7K→~3K tokens/session, -47%)
- Agent platform copies updated across 6 platforms (Claude, Cursor, Windsurf, Continue, Cline — .clinerules)
- `routing.yml` artifact paths: `docs/memory-bank/`→`.pantheon/memory-bank/`
- 5 orphan skills linked to agents: wisdom-accumulation→zeus, plan-architecture→athena, file-prompts+streaming-patterns→hermes, token-audit→nyx
- `prompts/orchestrate-with-zeus`: fixed 3 instances of ATHENA→APHRODITE for frontend delegation
- `prompts/focus.prompt.md`: stale `/memories/session/` path → `.pantheon/memory-bank/.tmp/`
- `prompts/mirrords.prompt.md`: tool names updated to current API
- `commands/pantheon-install.md`: stale doc ref and platform count fixed
- `commands/pantheon-update.md`: example version bumped to 3.19.0
- `pyproject.toml`: removed all backend/fastapi/alembic dependencies (no longer maintained)
- `platform/forge.json`: version bumped to 3.19.0
- `alembic/` — stale DB scaffolding (never completed)
- `backend/` — stale FastAPI database engine (half-finished)
- `docs/memory-bank/` — stale duplicate (should have been purged in v3.17.0)
- `docs/TUTORIAL-PLUGIN-PT.md` — Portuguese tutorial for disabled plugin
- `plugins-disabled/` — stale pantheon-tui-plugin
- `release_notes.md` — lowercase, redundant with CHANGELOG
- 4 obsolete skills: `conversational-ai-design`, `multi-model-routing`, `prompt-improver`, `prompt-injection-security`
- `__pycache__` and `.mypy_cache` build artifacts
- Full documentation audit: 10+ doc files cleaned, versions reconciled, stale content purged
- Memory Persistence Protocol documented as ADR-006
- `.config/opencode/` fully synced from canonical Pantheon (14 agents + 10 instructions)

## Fixed

- 33 dangling `docs/memory-bank/` references fixed across platform configs (`.claude/`, `.cursor/`, `.windsurf/`, `.continue/`, `.clinerules/`, `.github/`, `memories/`, `platform/`, `template/`, `.opencode/skills/`, `.tests/`)
- `.pantheon/memory-bank/.tmp/` added to `.gitignore`
- `docs/RELEASING.md` version reference — v3.8.4 → v3.19.0
- `docs/UPGRADING.md` — removed obsolete Agora migration guide, added v3.19 Memory Protocol section
- `docs/mcp-recommendations.md` — removed Exa MCP references (removed in v3.15.0)
- `docs/platforms/opencode.md` — removed stale "agora" references
- `docs/AGENT-MCP.md` — removed Exa reference
- CHANGELOG duplicate v3.9.0 entries removed
- `template/CLAUDE.md` — `agora`→`zeus` for council dispatch
- `.github/instructions/auto-continue-safety-gates`: "Agora Council"→"Council"
- `.tests/test-all.sh`: removed stale chiron.agent.md test
- Skills count reconciled across all docs: 40
- `docs/INDEX.md` skills count: 45→40

## [v3.18.0] - 2026-07-15

(no changes)

## [v3.17.1] - 2026-07-14

## Added

- Inline compression triggers (C8/C9/C11): implementation agents (Hermes, Aphrodite, Demeter, Hephaestus, Prometheus) now declare `context-compression` skill and have a concise `## Inline Compression` section covering CRITICAL/HIGH subtask summaries, pre-delegation large blocks, and phase boundaries/handoffs
- `tests/test_code_mode_args.py`: TDD coverage for the new `args` parameter forwarding
- `context-compression` SKILL.md: real C8–C11 trigger definitions added; redundant C10 noted as OpenCode-native cross-reference; L1/L3 contradiction resolved (L1 = inline compress via MCP, L2 = batch promotion at gates)
- Agent `.md` files: `context-compression` added to `skills:` frontmatter for all 5 implementation agents
- `instructions/artifact-protocol.instructions.md`: scrub documented as automatic via MCP layer

## Fixed

- `execute_code_script` now forwards CLI arguments to subprocess — `compress-inline.py` is reachable via MCP (fixes argparse code 2 error)
- Unified scrubber: 3 divergent implementations consolidated into single canonical `scripts/scrub-secrets.py`, imported by both `memory_mcp_server.py` and `compress-inline.py` via `importlib` (hyphenated filename cannot be statically imported)
- OpenAI key regex standardized across all consumers to `sk-[A-Za-z0-9\-_]{10,}`

## [v3.17.0] - 2026-07-11

## Added

- Pantheon TUI Plugin overhaul: sidebar modernization, clickable commands, dynamic Python version
- MCP Config section in TUI: list active plugins, MCP status, auto-compaction toggle
- Memory section in TUI: show memory entries count
- MCP templates for 6 platforms (Claude, Cline, Cursor, Windsurf, Continue, Copilot)
- `scripts/init-pantheon-mcp.sh` — automated MCP setup
- `docs/INSTALLATION.md` — MCP installation guide
- `docs/MIGRATION-MEMORY-BANK.md` — migration guide for memory bank to .pantheon/
- Memory bank moved from `docs/memory-bank/` → `.pantheon/memory-bank/` (fully local, gitignored)
- `.pantheon/` is now the standard for all local/generated artifacts
- OpenCode MCP format fixed: command as array + cwd
- All platform templates updated with pantheon-code-mode MCP
- `.mcp.json` moved from root to `platform/mcp/mcp-template.json`
- Version synchronization: `versioning.mjs` now handles all manifests (package.json, plugin.json, pyproject.toml, forge.json)
- Updated 65+ source files with new .pantheon/ paths
- `docs/memory-bank/` from git history (fully purged via filter-repo)

## Fixed

- TUI plugin path in tui.json (was pointing to non-existent file)
- OpenCode MCP config format (command must be array + cwd)
- Release pipeline: version mismatch between package.json and plugin.json
- `mcp_resources_server.py` memory-bank path resolution

## [v3.16.0] - 2026-07-10

## Added

- MCP Resources Support: pantheon://agents, skills, routing, deepwork, memory-bank
- Code Mode MCP Adapter: confined script execution from .pantheon/code-mode/
- YOLO Mode / Auto-Approve: permission tiers for trusted MCP servers
- Reasoning Effort per Agent: high / medium / low in routing.yml + 14 agent frontmatter
- Unified Memory MCP Server: 14 tools, ChromaDB + sentence-transformers, 79 tests
- Knowledge graph: memory_link + memory_traverse (BFS traversal)
- RTK-style output filters: dedup, group, truncate on memory_store
- Freshness decay (30-day half-life) + importance boost + claim verification
- Agent MCP Integration: all 14 agents with MCP Capabilities + routing.yml capabilities
- Documentation: MCP.md (238l), MEMORY.md (471l), AGENT-MCP.md (197l)
- Skills audit: 5 orphan skills deleted, quality-gate skill created
- Platform sync: pantheon-memory added as Tier 1 MCP in install-mcp.mjs
- docs/mcp-recommendations.md expanded to 422 lines (browser MCPs, infra MCPs, 3-7 rule)
- memory_cleanup: 3-char minimum prefix guard
- memory_export: restricted to ~/.pantheon/exports/ with path traversal check
- Content size limit: 100KB max, 500 char category

## Fixed

- memory_sessions dead code (always returned empty results)
- install-mcp.mjs filename: dash → underscore
- .github/plugin/plugin.json: removed deleted streaming-patterns reference
- memory_mcp_server.py: F821 undefined name, missing except block

## [v3.15.0] - 2026-06-26

## Added

- **Level 3 Vector Memory:** 5 scripts (`schema.py`, `index.py`, `query.py`, `rebuild.py`, `cli.py`) with dual indexing (FTS5 + optional sqlite-vec embeddings), 8/8 tests passing, 120 entries indexed from memory bank
- **Two-Tier Persistence Model:** Tier 1 auto-index (`quick_index()`) saves background agent results instantly into Vector Memory; Tier 2 full compression (ZZ artifact + memory bank update) only on Themis APPROVED
- **Inline quick_index():** New function in `index.py` indexes subtask_summary dicts directly (no file scanning), idempotent via content_hash, auto-tags from keywords
- **Context Compression Trigger:** Section in `zeus.agent.md` with test script `scripts/test-context-compression.sh` — validates all 5 checks (prerequisites, mocks, structure, secrets, output)
- **Background Agent Dispatch:** Pattern documented in `zeus.agent.md` and `orchestration-workflow/SKILL.md` — OpenCode v1.16.2+ background agents with auto-persist
- **Auto-Continue Canonical Name:** "relentless" → "auto-continue" across 43 files (skills, commands, agent files, platform copies)
- **Tools Format:** 14 agents converted from YAML array (`- tool`) to object format (`tool: true`)
- **quick_index path fix:** Scripts now add `scripts/` (parent of vector_memory package) to sys.path instead of their own directory
- **Platform Skill Directories:** 211 stale skill files removed from 6 platform dirs (`.clinerules/skills/`, `.claude/skills/`, `.cursor/skills/`, `.windsurf/skills/`, `.continue/skills/`, `platform/*/`) — OpenCode v1.16.0+ discovers skills natively from `~/.config/opencode/skills/`
- **Exa MCP Server:** `exa-mcp-server` removed from `opencode.json` (redundant with OpenCode native websearch)
- **`vector_memory` config key:** Removed from both project and global `opencode.json` (not recognized by OpenCode v1.17.x)
- **NOTE0010:** Pantheon v3 Roadmap — 5-phase vision from FTS5 to Plugin Architecture
- **TASK-016:** Level 3 Implementation Plan — 24 tasks across 5 phases
- **01-active-context.md:** Updated with deepwork v3.15 changes and Two-Tier model

## Fixed

- **Import Path in Vector Memory Scripts:** `sys.path` now correctly points to parent of `vector_memory/` package, enabling both direct execution and `python -m` usage

## [v3.14.1] - 2026-06-21

## Added

- **Pantheon-Context MCP Experiment:** Removed entire `scripts/pantheon-context-mcp/` directory (server.py, scoring.py, summarizer.py, tests — 12 files, ~1,200 lines)
- **Stale Agent References:** Stripped `pantheon-context` tool references from all 14 agent files, `.mcp.json`, `opencode.json`, `ROADMAP.md`
- **Auto-Release CI:** Removed `.github/workflows/auto-release.yml` (triggered broken v3.14.0 release on every push to main)
- **TUI Sidebar Plugin:** Rewrote from flat file to npm-style directory (`plugins/pantheon-tui/` with `index.tsx`, `package.json`, `dist/tui.tsx`). New features: real context usage bar (color thresholds 70%/90%), collapsible command guide (16 `/pantheon` commands), manual compress button, Python version display, collapsible agent registry

## Fixed

- **Install Script:** `scripts/install/opencode.mjs` now correctly copies npm-style plugin directory and registers in `tui.json` (not `opencode.json` — TUI plugins use separate registration)
- **CI Release Pipeline:** Added `dry_run` input to manual release workflow, removed auto-merge from release PRs, fixed duplicate steps

## [v3.14.0] - 2026-06-20

## Added

- **Codebase Audit:** Comprehensive 5-agent scan — 48 issues found, all resolved
- **Mermaid Diagrams:** 5 new diagrams — TDD Cycle (stateDiagram-v2), Artifact Lifecycle (flowchart), Council Synthesis (sequenceDiagram), Architecture (flowchart), Delegation Flow (flowchart)
- **Python Infrastructure:** Added `[build-system]`, project deps (FastAPI 0.110+, SQLAlchemy 2.0+, Alembic 1.13+, Pydantic 2.7+), ruff expanded to 11 rule groups, coverage (`fail_under=80`), mypy strict
- **Alembic Scaffolding:** `alembic.ini` with env var interpolation, async `env.py`, Mako template, models base with `AsyncAttrs` + `TimestampMixin`
- **SQLAlchemy 2.0 Mixins:** `UUIDPrimaryKeyMixin`, `IntegerPrimaryKeyMixin`, `SoftDeleteMixin`, `ActivatableMixin`
- **Frontend Scaffolding:** `biome.json` (1.9.4), `tsconfig.json` (strict mode, ES2022), npm scripts (test, lint, typecheck, build, dev)
- **Docker Infrastructure:** Multi-stage Dockerfile (build + runtime, non-root), docker-compose.yml (PostgreSQL 16 + API), `.env.example`
- **Database Standards:** Async SQLAlchemy 2.0 patterns, connection pooling, migration testing, disaster recovery + 2 Mermaid diagrams
- **Documentation Quality:** "When NOT to Use" sections on all 7 main agents, English-only throughout, ROADMAP.md updated

## Fixed

- **Dead Agent Purge:** Removed ~150+ references to Echo, Chiron, Argus, Agora across 67+ files (agents, platforms, instructions, skills)
- **Portuguese→English:** `docs/platforms/README.md` fully translated, `agents/prometheus.agent.md` mixed-language fixed
- **QUICKSTART.md:** Removed duplicate Nyx entry in agent table
- **`00-project.md`:** Fixed Argus in architecture diagram, corrected skill path, fixed Portuguese text
- **Prometheus Self-Contradiction:** Fixed "MUST NOT deploy (that's @prometheus)" — copy-paste bug from Chiron merge
- **Hephaestus Echo Dead Code:** Removed 25-line Echo section that was copy-pasted verbatim
- **`seo-config.ts`:** Renamed to `.md` (was Markdown disguised as TypeScript)
- **`agent-return-format.instructions.md`:** Fixed Agora reference in artifact table
- **`skills/README.md`:** Count corrected from 37→42, stale Chiron/Echo refs updated

## [v3.13.0] - 2026-06-20

## Added

- **Level 2 Context Compression** — priority scoring engine (5 deterministic dimensions: Impact, Risk, Novelty, Blockers, Downstream relevance), semantic summarization templates per agent-pair, budget allocation (100-line cap, priority-greedy), cross-reference mechanism (D/E/M/C IDs with auto-generated `_xref/index.md`), ZZ artifact format for phase-to-phase context injection, `context-compression` skill (Level 2)
- **New prompts**: `prompts/semantic-summarize.md` for agent-pair aware semantic summarization
- **New scripts**: `scripts/scrub-secrets.py` for security scrubbing of compressed content
- **Missing infra**: `docs/memory-bank/_xref/_next_id.json` with full key names (decisions/entities/milestones/tasks)
- **Safety preflight**: `can_compress()` guard prevents compression of in-progress/escalated/blocked/NEEDS_REVISION artifacts
- **Atomic write protocol**: .tmp + fsync + rename with validation for corruption prevention
- **14 agent `.agent.md` files** — stripped non-OpenCode frontmatter (`tools:`, `handoffs:`, `agents:`, `color:`, `hidden:`, `mcpServers:`). All agents now use only OpenCode-recognized fields
- **Agent count unified** — all files consistently say "14 agents" (removed chiron, echo, argus from counts)
- **`instructions/artifact-protocol.instructions.md`** — updated with ZZ artifact format, compression lifecycle, atomic write protocol, budget guardrails
- **`instructions/memory-bank-standards.instructions.md`** — updated with compression and recovery section, cross-reference docs
- **Context compression** — Level 1 replaced entirely by Level 2 (priority-scored summaries with downstream-aware field masks)
- **All 7 platforms regenerated** — commands (pantheon-status, ping) and agents synced across OpenCode, Claude Code, Cursor, Windsurf, Cline, Continue, Copilot
- **TUI Plugin** — moved to `plugins-disabled/`, removed from OpenCode config (temporary removal)
- **`packages/tui-plugin/`** — source files removed from active tree
- **`plugins/pantheon-tui-plugin/`** — secondary plugin source removed
- **`platform/opencode/.opencode/package.json`** — stale TUI config removed
- **Stale agent references** — chiron, echo, argus, agora references cleaned from 40+ files across platforms, docs, tests, commands
- **Missing skill references** — `code-discipline`, `architecture-diagrams` removed from agent references (never existed as skills)
- **Platform Conformance Matrix** — 6/6 plataformas passando com 0 falhas
- **CI validate** — passing
- **Sync Check** — passing
- **Auto Release** — published at v3.13.0

## Fixed

- **CHANGELOG.md** — removed 4 duplicate v3.12.1 entries and empty v3.12.2 section
- **Frontmatter consistency** — all 14 agents now parse cleanly with OpenCode YAML frontmatter
- **Cross-platform agent count** — 14 everywhere (was inconsistent: some files said 18, some said 14)
- **`.opencode/plugins/pantheon-hooks.ts`** — local OpenCode plugin que executa os 10 hooks de validação via tool.execute.before/after/event
- **`sync-platform.sh`** — step 3.6 não synca mais TUI plugin; step 3.7 synca o pantheon-hooks.ts globalmente
- **`.gitignore`** — `.opencode/plugins/` agora versionado; `platform/opencode/.opencode/{commands,skills}` ignorados
- **`opencode-hooks-plugin` npm** — removido do config (nunca foi publicado como pacote npm)
- **`@agora` redirects** — substituídos por `@zeus` em 5 platform files
- **Stale docs references** — Chiron, Echo removidos de README.md, QUICKSTART.md, platforms docs; TUI marcado como desativado; hooks docs atualizados de `.github/hooks/` para `scripts/hooks/`; skill count corrigido para 42
- **Canonical skills** — referências a Chiron em agent-coordination e database-optimization atualizadas para "Model Selection" e "model tier"
- **`tools:` field restored to all 14 canonical agents** — re-adicionado de v3.12.2 para o sync engine + conformance tests validarem toolMap keys
- **Stale skills removed** — `relentless-mode`, `review-work` (sem fonte canônica) removidos de .clinerules/skills, platform/claude, platform/cline, platform/continue, platform/cursor
- **Stale commands removed** — `cancel-relentless`, `token-audit` (sem fonte canônica em commands/) removidos de .clinerules/commands, .continue/commands, .cursor/commands e platform sources
- **wisdom-accumulation cleaned from platforms** — nenhum agente referenciava o skill; removido de platform dirs via sync --clean
- **All platforms sync:check** — 0 stale files across 7 platforms

## [v3.12.0] - 2026-06

[compare changes](https://github.com/ils15/pantheon/compare/v3.11.0...v3.12.0)

## Added

- **agents:** Add anti-stall resilience and orchestration improvements ([7a61b69](https://github.com/ils15/pantheon/commit/7a61b69))
- **agents:** Add /pantheon-status command with version badge + agent registry ([984ec65](https://github.com/ils15/pantheon/commit/984ec65))
- **platform:** Add Pantheon TUI sidebar plugin for OpenCode ([09253c1](https://github.com/ils15/pantheon/commit/09253c1))
- **release:** Sync version to v3.11.0 ([1a9fb64](https://github.com/ils15/pantheon/commit/1a9fb64))

## Fixed

- **ci:** Sync platform files and add mcp-security skill to pass CI ([a27a245](https://github.com/ils15/pantheon/commit/a27a245))

## [v3.9.0] - 2026-05-28

[compare changes](https://github.com/ils15/pantheon/compare/v3.8.4...v3.9.0)

## Added

- Setup changelogen + git-cliff for auto-releases ([ce4ee22](https://github.com/ils15/pantheon/commit/ce4ee22))
- Cleanup commands, fix subtask agent, add Context7 tools, improve sync script ([da6ed7c](https://github.com/ils15/pantheon/commit/da6ed7c))

## Fixed

- Add missing closing brace for github configuration in opencode.json ([a63c522](https://github.com/ils15/pantheon/commit/a63c522))
- Address PR review sync and mapping feedback ([c550049](https://github.com/ils15/pantheon/commit/c550049))
- Sync version to 3.8.4, fix versioning.mjs apply bug, add version check script ([141a6b1](https://github.com/ils15/pantheon/commit/141a6b1))
- Add CHANGELOG entry for v3.8.4 to fix CI validate failure ([58cc0f5](https://github.com/ils15/pantheon/commit/58cc0f5))
- **ci:** Auto-release cria PR com auto-merge ao invés de push direto pra main ([e4f78c9](https://github.com/ils15/pantheon/commit/e4f78c9))

[v3.19.0]: https://github.com/ils15/pantheon/compare/v3.18.0...v3.19.0
