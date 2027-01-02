/**
 * S3 — protected ephemeral merge (v2.3.5 swarm hardening).
 *
 * Drives acceptance S3-1..S3-8 from `.pantheon/deepwork/v235-swarm-hardening/DESIGN.md`
 * against real git repositories in a temp directory (same precedent as
 * `ephemeral-worker.test.ts`): real branches, real `git merge-tree`, real
 * conflicts, real hooks. Nothing is stubbed except the sub-session domain.
 *
 * The two load-bearing mechanisms are proved both positively and negatively:
 * the token gate (minted by preview, single-use, invalid after drift) and the
 * abort/restore path (a squash conflict, an injected mid-apply conflict, a
 * pre-existing `MERGE_HEAD`, and a rejected commit must all leave the tree
 * byte-identical with no `MERGE_HEAD`/`MERGE_MSG`).
 */
import assert from 'node:assert/strict'
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { readBoardMessages } from '../../src/pantheon/board-messages.ts'
import { getSharedBus, type StepMergeEventPayload } from '../../src/pantheon/bus.ts'
import {
  MERGE_TOKEN_TTL_MS,
  mergeEphemeralStep,
  mergeStatusFingerprint,
  recoverFromFailedMerge,
  resetMergeTokens,
} from '../../src/pantheon/ephemeral-merge.ts'
import {
  spawnEphemeralWorker,
  verifyEphemeralBranches,
} from '../../src/pantheon/ephemeral-worker.ts'
import {
  acquireFileLease,
  getFileLease,
  leaseClaimsPath,
  listActiveLeases,
  releaseFileLease,
} from '../../src/pantheon/file-leases.ts'
import { captureGitCheckpoint } from '../../src/pantheon/git-checkpoint.ts'
import { createGuiRpcHandlers } from '../../src/pantheon/gui-rpc-bridge.ts'
import { wireMissionControl } from '../../src/pantheon/mission-control.ts'
import {
  createStepLedgerTool,
  readStepLedger,
  updateStepLedger,
} from '../../src/pantheon/step-ledger.ts'
import {
  pauseMission,
  readMission,
  requestMissionResume,
} from '../../src/plugins/tui/src/mission-state.ts'

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function gitWorks(cwd: string, args: readonly string[]): boolean {
  try {
    git(cwd, args)
    return true
  } catch {
    return false
  }
}

/** Raw `git status --porcelain` (the user-visible tree state). */
function statusOf(cwd: string): string {
  return execFileSync('git', ['status', '--porcelain'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), content)
  }
}

function commitAll(root: string, message: string): void {
  git(root, ['add', '-A'])
  git(root, ['commit', '-q', '-m', message])
}

function initRepo(parent: string): string {
  const repo = join(parent, 'app')
  mkdirSync(repo, { recursive: true })
  git(parent, ['init', '-q', '-b', 'main', repo])
  git(repo, ['config', 'user.email', 'merge@pantheon.test'])
  git(repo, ['config', 'user.name', 'Pantheon Merge Test'])
  git(repo, ['config', 'commit.gpgsign', 'false'])
  // rerere would memorize conflict resolutions across the fixtures in one tmp
  // root, which is exactly the state this suite is trying to keep pristine.
  git(repo, ['config', 'rerere.enabled', 'false'])
  writeFileSync(join(repo, '.gitignore'), '.pantheon/\n')
  writeFiles(repo, {
    'src/a.ts': 'export const a = 1\n',
    'src/b.ts': 'export const b = 2\n',
  })
  commitAll(repo, 'init')
  return repo
}

interface MergeFixture {
  readonly parent: string
  readonly repo: string
  readonly stepKey: string
  readonly branch: string
  readonly baseHead: string
}

const DEFAULT_BRANCH_FILES: Record<string, string> = {
  'src/a.ts': 'export const a = "branch"\n',
}

/** Above `/proc/sys/kernel/pid_max`: `kill(pid, 0)` can only return ESRCH. */
const DEAD_PID = 2_147_483_647

async function setupMergeFixture(
  options: {
    readonly stepKey?: string
    readonly branchFiles?: Record<string, string>
    /** Committed on `main` AFTER the branch exists (drift-free conflict setup). */
    readonly mainFiles?: Record<string, string>
    /** Leave the branch without the approval that `apply` requires. */
    readonly unreviewed?: boolean
  } = {},
): Promise<MergeFixture> {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-merge-'))
  const repo = initRepo(parent)
  const stepKey = options.stepKey ?? 'eph-merge-1'
  const branch = `pantheon/eph/${stepKey}`

  const ledger = createStepLedgerTool(repo)
  const created = await ledger.execute(
    { action: 'init_step', stepKey, objective: 'merge fixture', agent: 'brontes' },
    { directory: repo },
  )
  assert.equal(JSON.parse(String(created.output)).ok, true)

  git(repo, ['checkout', '-q', '-b', branch])
  writeFiles(repo, options.branchFiles ?? DEFAULT_BRANCH_FILES)
  commitAll(repo, `worker ${branch}`)
  git(repo, ['checkout', '-q', 'main'])

  if (options.mainFiles) {
    writeFiles(repo, options.mainFiles)
    commitAll(repo, 'main moves after the worker branched')
  }

  const baseHead = git(repo, ['rev-parse', 'HEAD'])
  updateStepLedger(repo, (store) => {
    const entry = store.steps[stepKey]
    assert.ok(entry, 'fixture step must exist')
    entry.ephemeral = { ...entry.ephemeral, branch, baseHead }
  })
  if (options.unreviewed !== true) approveBranch(repo, stepKey)
  return { parent, repo, stepKey, branch, baseHead }
}

function approveBranch(repo: string, stepKey: string, verdict: 'APPROVE' | 'BLOCK' = 'APPROVE') {
  updateStepLedger(repo, (store) => {
    const entry = store.steps[stepKey]
    assert.ok(entry)
    const reviewedSha = git(repo, ['rev-parse', `refs/heads/pantheon/eph/${stepKey}`])
    entry.ephemeral = { ...entry.ephemeral, verdict, reviewedSha }
  })
}

async function treeOf(repo: string): Promise<string | undefined> {
  const snapshot = await captureGitCheckpoint(repo, 'merge-test')
  return snapshot.treeHash
}

function cleanup(fixture: MergeFixture): void {
  rmSync(fixture.parent, { recursive: true, force: true })
}

/**
 * Wait for an interleaving seam, but never forever: a mutant that stops the
 * apply before the seam must fail the test, not hang the suite.
 */
async function waitForSeam(reached: Promise<void>, label: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label}: the seam was never reached`)),
      15_000,
    )
    reached.then(
      () => {
        clearTimeout(timer)
        resolve()
      },
      (err: unknown) => {
        clearTimeout(timer)
        reject(err instanceof Error ? err : new Error(String(err)))
      },
    )
  })
}

function ledgerEntry(repo: string, stepKey: string) {
  const entry = readStepLedger(repo).steps[stepKey]
  assert.ok(entry, `ledger entry ${stepKey} must exist`)
  return entry
}

// ---------------------------------------------------------------------------
// S3-1 — clean preview + token, and the preview changes nothing
// ---------------------------------------------------------------------------

test('S3-1 clean preview mints a MERGE- token, reports the merge tree, and changes nothing', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const statusBefore = statusOf(fixture.repo)
    const headBefore = git(fixture.repo, ['rev-parse', 'HEAD'])
    const treeBefore = await treeOf(fixture.repo)

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })

    assert.equal(res.ok, true)
    assert.equal(res.mode, 'preview')
    assert.equal(res.branch, fixture.branch)
    assert.equal(res.baseHead, fixture.baseHead)
    assert.equal(res.head, headBefore)
    assert.deepEqual(res.changes, ['src/a.ts'])
    assert.equal(res.clean, true)
    assert.equal(res.previewVia, 'merge-tree')
    assert.deepEqual(res.blockers, [])
    assert.equal(res.readyToApply, true)
    assert.match(String(res.token), /^MERGE-[0-9a-f]{12}$/)
    assert.ok(res.mergeTree)
    assert.notEqual(res.mergeTree, git(fixture.repo, ['rev-parse', 'HEAD^{tree}']))
    assert.equal(gitWorks(fixture.repo, ['cat-file', '-e', `${res.mergeTree}^{tree}`]), true)

    // The preview guarantee: no tree/index/HEAD mutation.
    assert.equal(res.treeUntouched, true)
    assert.equal(statusOf(fixture.repo), statusBefore)
    assert.equal(git(fixture.repo, ['rev-parse', 'HEAD']), headBefore)
    assert.equal(await treeOf(fixture.repo), treeBefore)
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_HEAD')), false)
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_MSG')), false)
  } finally {
    cleanup(fixture)
  }
})

test('S3-T1 pantheon_step_ledger exposes merge_ephemeral end to end (preview then apply)', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const tool = createStepLedgerTool(fixture.repo)
    const previewRaw = await tool.execute(
      { action: 'merge_ephemeral', stepKey: fixture.stepKey, mode: 'preview' },
      { directory: fixture.repo },
    )
    const preview = JSON.parse(String(previewRaw.output)) as {
      ok: boolean
      token?: string
      readyToApply?: boolean
    }
    assert.equal(preview.ok, true)
    assert.equal(preview.readyToApply, true)
    assert.match(String(preview.token), /^MERGE-/)

    const applyRaw = await tool.execute(
      {
        action: 'merge_ephemeral',
        stepKey: fixture.stepKey,
        mode: 'apply',
        confirmToken: preview.token,
      },
      { directory: fixture.repo },
    )
    const applied = JSON.parse(String(applyRaw.output)) as {
      ok: boolean
      unstaged?: boolean
      error?: string
    }
    assert.equal(applied.error, undefined)
    assert.equal(applied.ok, true)
    assert.equal(applied.unstaged, true)
    assert.match(statusOf(fixture.repo), /^ M src\/a\.ts$/m)
  } finally {
    cleanup(fixture)
  }
})

test('S3-V1 apply requires an approval for the exact commit, or an explicit recorded opt-out', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture({ unreviewed: true })
  const { repo, stepKey, branch } = fixture
  const run = async (mode: 'preview' | 'apply', extra = {}) =>
    mergeEphemeralStep({ cwd: repo, stepKey, mode, ...extra })
  const apply = async (extra = {}) =>
    run('apply', { confirmToken: (await run('preview')).token, ...extra })
  try {
    const preview = await run('preview')
    assert.deepEqual(preview.blockers, ['review_required'])
    assert.equal((await apply()).error, 'review_required')

    approveBranch(repo, stepKey, 'BLOCK')
    assert.match(String((await apply()).message), /review blocked/)

    // An approval does not cover a commit added after it.
    approveBranch(repo, stepKey)
    git(repo, ['checkout', '-q', branch])
    writeFiles(repo, { 'src/a.ts': 'export const a = "sneaked in"\n' })
    commitAll(repo, 'after the review')
    git(repo, ['checkout', '-q', 'main'])
    assert.match(String((await apply()).message), /changed after its review/)
    assert.equal(statusOf(repo), '')

    assert.equal((await apply({ allowUnreviewed: true })).ok, true)
    assert.equal(ledgerEntry(repo, stepKey).ephemeral?.mergedUnreviewed, true)
  } finally {
    cleanup(fixture)
  }
})

test('S3-O1 merge_ephemeral refuses an unsupported option, an unknown mode, and an unsafe branch', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const cascade = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
      cascade: true,
    })
    assert.equal(cascade.ok, false)
    assert.equal(cascade.error, 'unsupported_option')

    const badMode = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'appply' as unknown as 'apply',
    })
    assert.equal(badMode.ok, false)
    assert.equal(badMode.error, 'invalid_mode')

    updateStepLedger(fixture.repo, (store) => {
      const entry = store.steps[fixture.stepKey]
      assert.ok(entry)
      entry.ephemeral = { ...entry.ephemeral, branch: '--exec=evil' }
    })
    const badBranch = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(badBranch.ok, false)
    assert.equal(badBranch.error, 'invalid_branch')
    assert.equal(statusOf(fixture.repo), '')
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// S3-2 — HEAD drift refuses and leaves git status untouched
// ---------------------------------------------------------------------------
test('S3-2 apply refuses head_drift and leaves git status byte-identical', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, true)

    writeFiles(fixture.repo, { 'src/b.ts': 'export const b = "moved on"\n' })
    commitAll(fixture.repo, 'main advances past the worker base')
    const driftHead = git(fixture.repo, ['rev-parse', 'HEAD'])
    const statusBefore = statusOf(fixture.repo)

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
    })

    assert.equal(res.ok, false)
    assert.equal(res.error, 'head_drift')
    assert.equal(res.commits, 1)
    assert.deepEqual(res.headDrift?.files, ['src/b.ts'])
    assert.equal(res.tokenValid, false, 'the token is bound to headNow and must be dead')
    assert.equal(res.treeRestored, undefined)

    assert.equal(statusOf(fixture.repo), statusBefore)
    assert.equal(git(fixture.repo, ['rev-parse', 'HEAD']), driftHead)
    assert.equal(
      gitWorks(fixture.repo, ['rev-parse', '--verify', `refs/heads/${fixture.branch}`]),
      true,
    )
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_HEAD')), false)
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// S3-3 — dirty overlap is a lease_conflict with source 'dirty'
// ---------------------------------------------------------------------------

test("S3-3 apply refuses a dirty overlap with lease_conflict{source:'dirty'}", async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    writeFiles(fixture.repo, { 'src/a.ts': 'export const a = "local edit"\n' })

    const plain = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
    })
    assert.equal(plain.error, 'worktree_dirty')

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      allowDirty: true,
    })
    assert.equal(res.ok, false)
    assert.equal(res.error, 'lease_conflict')
    assert.ok(
      res.leaseConflicts?.some(
        (conflict) =>
          conflict.file === 'src/a.ts' &&
          conflict.source === 'dirty' &&
          conflict.holder === 'working-tree',
      ),
      `expected a dirty overlap, got ${JSON.stringify(res.leaseConflicts)}`,
    )
    // The refusal is a no-op: the local edit is still the file's content.
    assert.equal(
      readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'),
      'export const a = "local edit"\n',
    )
    assert.equal(statusOf(fixture.repo), ' M src/a.ts\n')
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// S3-4 — a second live pantheon/eph/* branch on the same file
// ---------------------------------------------------------------------------

test("S3-4 apply refuses a second live pantheon/eph branch on the same file (source:'branch')", async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const other = 'pantheon/eph/other-step'
    git(fixture.repo, ['checkout', '-q', '-b', other])
    writeFiles(fixture.repo, { 'src/a.ts': 'export const a = "other worker"\n' })
    commitAll(fixture.repo, 'other worker edits the same file')
    git(fixture.repo, ['checkout', '-q', 'main'])

    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, false)
    assert.ok(preview.blockers?.includes('lease_conflict'))
    assert.ok(
      preview.leaseConflicts?.some(
        (conflict) =>
          conflict.file === 'src/a.ts' && conflict.source === 'branch' && conflict.holder === other,
      ),
      `expected a branch overlap, got ${JSON.stringify(preview.leaseConflicts)}`,
    )

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
    })
    assert.equal(res.ok, false)
    assert.equal(res.error, 'lease_conflict')
    assert.ok(res.leaseConflicts?.some((conflict) => conflict.source === 'branch'))
    assert.equal(statusOf(fixture.repo), '')
    assert.equal(
      gitWorks(fixture.repo, ['rev-parse', '--verify', `refs/heads/${fixture.branch}`]),
      true,
    )
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// S3-5 — conflicting merges never leave a half-merged tree
// ---------------------------------------------------------------------------

test('S3-5 a conflicting squash merge refuses and leaves the tree byte-identical with no MERGE_HEAD', async () => {
  resetMergeTokens()
  // The branch was produced from the initial commit while the recorded base is
  // the newer HEAD, so the two sides genuinely conflict on src/a.ts with zero
  // HEAD drift (the case the drift gate cannot catch).
  const fixture = await setupMergeFixture({
    mainFiles: { 'src/a.ts': 'export const a = "main"\n' },
  })
  try {
    const statusBefore = statusOf(fixture.repo)
    const treeBefore = await treeOf(fixture.repo)
    const contentBefore = readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8')

    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.clean, false)
    assert.deepEqual(preview.conflicts, ['src/a.ts'])
    assert.equal(preview.readyToApply, false)
    assert.ok(preview.blockers?.includes('merge_conflict'))

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
    })
    assert.equal(res.ok, false)
    assert.equal(res.error, 'merge_conflict')
    assert.deepEqual(res.conflicts, ['src/a.ts'])
    assert.equal(res.noOp, true)
    assert.equal(res.treeRestored, undefined, 'nothing was mutated, so nothing needed restoring')

    assert.equal(statusOf(fixture.repo), statusBefore)
    assert.equal(await treeOf(fixture.repo), treeBefore)
    assert.equal(readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'), contentBefore)
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_HEAD')), false)
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_MSG')), false)
  } finally {
    cleanup(fixture)
  }
})

test('S3-5b an injected mid-apply conflict is aborted and the tree is restored byte-identically', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, true)

    const statusBefore = statusOf(fixture.repo)
    const contentBefore = readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8')
    const treeBefore = await treeOf(fixture.repo)

    // Interleaving: a concurrent writer lands a conflicting commit in the exact
    // window between the pre-merge checkpoint and `git merge --squash`.
    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      onBeforeMerge: () => {
        writeFiles(fixture.repo, { 'src/a.ts': 'export const a = "raced writer"\n' })
        commitAll(fixture.repo, 'racing writer commits first')
      },
    })

    assert.equal(res.ok, false)
    assert.equal(res.error, 'merge_conflict')
    assert.ok(res.conflicts?.includes('src/a.ts'), `conflicts: ${JSON.stringify(res.conflicts)}`)

    // The guarantee, asserted (not assumed):
    assert.equal(res.treeRestored, true)
    assert.equal(res.noOp, true)
    assert.equal(res.recovery?.mergeStatePresent, false)
    assert.equal(res.recovery?.resetApplied, true)
    assert.equal(res.recovery?.compensated, true, 'the conflict markers had to be overwritten')
    assert.equal(res.recovery?.restoreFailed, undefined)
    assert.ok(res.recovery?.restoreLimitation, 'the restore limitation must be stated, not hidden')

    const contentAfter = readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8')
    assert.equal(contentAfter, contentBefore)
    assert.doesNotMatch(contentAfter, /<<<<<<<|>>>>>>>/)
    assert.equal(await treeOf(fixture.repo), treeBefore)
    // The injected commit is still HEAD, so git status reports its revert — but
    // no unmerged paths and no merge in progress survive.
    assert.doesNotMatch(statusOf(fixture.repo), /^(UU|AA|DD|AU|UA) /m)
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_HEAD')), false)
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_MSG')), false)
    assert.equal(statusBefore, '', 'the fixture started clean')
  } finally {
    cleanup(fixture)
  }
})

test('S3-5e recovery leaves a merge it does not own completely untouched', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture({
    mainFiles: { 'src/a.ts': 'export const a = "main"\n' },
  })
  try {
    const fingerprintBefore = await mergeStatusFingerprint(fixture.repo)
    const treeBefore = await treeOf(fixture.repo)

    assert.equal(gitWorks(fixture.repo, ['merge', '--no-commit', '--no-ff', fixture.branch]), false)
    const statusMidMerge = statusOf(fixture.repo)
    const midMergeContent = readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8')
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_HEAD')), true)

    const recovery = await recoverFromFailedMerge(fixture.repo, {
      treeHash: treeBefore,
      statusFingerprint: fingerprintBefore,
    })

    assert.equal(recovery.foreignMergeDetected, true)
    assert.equal(recovery.resetApplied, false)
    assert.equal(recovery.treeRestored, false)
    assert.equal(recovery.mergeStatePresent, true)

    // The user's merge is exactly as they left it.
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_HEAD')), true)
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_MSG')), true)
    assert.equal(statusOf(fixture.repo), statusMidMerge)
    assert.equal(readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'), midMergeContent)
  } finally {
    cleanup(fixture)
  }
})

test('S3-5d commit:true rejected by a user hook undoes the squash and burns the token', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const hooksDir = join(fixture.parent, 'rejecting-hooks')
    mkdirSync(hooksDir, { recursive: true })
    writeFileSync(join(hooksDir, 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    git(fixture.repo, ['config', 'core.hooksPath', hooksDir])

    const statusBefore = statusOf(fixture.repo)
    const treeBefore = await treeOf(fixture.repo)
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      commit: true,
    })

    assert.equal(res.ok, false)
    assert.equal(res.error, 'commit_failed')
    assert.equal(res.treeRestored, true)
    assert.equal(res.noOp, true)
    assert.equal(res.recovery?.mergeStatePresent, false)
    assert.equal(git(fixture.repo, ['diff', '--cached', '--name-only']), '')
    assert.equal(statusOf(fixture.repo), statusBefore)
    assert.equal(await treeOf(fixture.repo), treeBefore)
    assert.equal(readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'), 'export const a = 1\n')
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_HEAD')), false)
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_MSG')), false)

    // A failed attempt consumed the token: the operator must re-preview.
    const retry = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      commit: true,
    })
    assert.equal(retry.error, 'confirm_token_required')
    assert.match(String(retry.message), /already_used/)
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// S3-6 — the token: required, single-use, expires, self-invalidates on drift
// ---------------------------------------------------------------------------

test('S3-6 apply requires a token that is single-use, expiring, and invalid after any change', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  const t0 = Date.now()
  try {
    const absent = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
    })
    assert.equal(absent.ok, false)
    assert.equal(absent.error, 'confirm_token_required')
    assert.match(String(absent.message), /missing/)
    assert.equal(absent.tokenValid, false)

    const malformed = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: 'not-a-token',
    })
    assert.equal(malformed.error, 'confirm_token_required')
    assert.match(String(malformed.message), /malformed/)

    const first = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
      now: t0,
    })
    const expired = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: first.token,
      now: t0 + MERGE_TOKEN_TTL_MS + 1,
    })
    assert.equal(expired.error, 'confirm_token_required')
    assert.match(String(expired.message), /expired/)

    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
      now: t0,
    })
    // The branch advances after the preview: same HEAD, different content.
    git(fixture.repo, ['checkout', '-q', fixture.branch])
    writeFiles(fixture.repo, { 'src/a.ts': 'export const a = "branch v2"\n' })
    commitAll(fixture.repo, 'worker pushes another commit')
    git(fixture.repo, ['checkout', '-q', 'main'])

    const stale = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      now: t0,
    })
    assert.equal(stale.ok, false)
    assert.equal(stale.error, 'confirm_token_required')
    assert.match(String(stale.message), /stale/)
    assert.equal(stale.tokenValid, false)
    assert.equal(statusOf(fixture.repo), '')
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// Apply happy path: D05 (unstaged), ledger metadata (D06), event, board
// ---------------------------------------------------------------------------

test('S3-A1 apply leaves the squash unstaged, records ephemeral metadata, emits step:merge, and keeps the branch', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture({
    branchFiles: {
      'src/a.ts': 'export const a = "branch"\n',
      'src/new.ts': 'export const n = 1\n',
    },
  })
  const events: StepMergeEventPayload[] = []
  const off = getSharedBus().on('step:merge', (event) => events.push(event))
  try {
    const headBefore = git(fixture.repo, ['rev-parse', 'HEAD'])
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, true)

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
    })

    assert.equal(res.ok, true)
    assert.equal(res.committed, false)
    assert.equal(res.unstaged, true, 'D05: review-first, changes stay unstaged')
    assert.equal(res.branchKept, true)
    assert.equal(res.metadataRecorded, true)
    assert.equal(
      git(fixture.repo, ['rev-parse', 'HEAD']),
      headBefore,
      'no commit without commit:true',
    )

    // Unstaged, not staged: `git reset` ran after the squash.
    assert.equal(git(fixture.repo, ['diff', '--cached', '--name-only']), '')
    const porcelain = statusOf(fixture.repo)
    assert.match(porcelain, /^ M src\/a\.ts$/m)
    assert.match(porcelain, /^\?\? src\/new\.ts$/m)
    assert.equal(
      readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'),
      'export const a = "branch"\n',
    )
    assert.equal(readFileSync(join(fixture.repo, 'src/new.ts'), 'utf8'), 'export const n = 1\n')

    // D06: metadata lives on the ledger entry.
    const entry = ledgerEntry(fixture.repo, fixture.stepKey)
    assert.equal(entry.ephemeral?.branch, fixture.branch)
    assert.equal(entry.ephemeral?.baseHead, fixture.baseHead)
    assert.equal(entry.ephemeral?.mergedAt, res.mergedAt)
    assert.equal(entry.ephemeral?.mergeTree, preview.mergeTree)
    assert.equal(entry.ephemeral?.role, 'brontes')

    // The branch is kept; only discard deletes it.
    assert.equal(
      gitWorks(fixture.repo, ['rev-parse', '--verify', `refs/heads/${fixture.branch}`]),
      true,
    )

    assert.equal(events.length, 1)
    assert.equal(events[0]?.mode, 'apply')
    assert.equal(events[0]?.stepKey, fixture.stepKey)
    assert.equal(events[0]?.mergeTree, preview.mergeTree)

    const done = readBoardMessages(fixture.repo, { since: 0 }).messages.find(
      (message) => message.tag === 'done' && message.stepKey === fixture.stepKey,
    )
    assert.ok(done, 'a [done] board slot must announce the merge')
    assert.match(done.body, /pantheon\/eph\/eph-merge-1/)
    assert.deepEqual(done.mentions, ['brontes'])
  } finally {
    off()
    cleanup(fixture)
  }
})

test('S3-A2 two concurrent applies with one token: exactly one wins', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, true)

    let releaseGate: () => void = () => {}
    let atSeam: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve
    })
    const reachedSeam = new Promise<void>((resolve) => {
      atSeam = resolve
    })

    const first = mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      onBeforeMerge: async () => {
        atSeam()
        await gate
      },
    })
    await waitForSeam(reachedSeam, 'first apply')

    const second = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
    })
    releaseGate()
    const firstResult = await first

    assert.equal(second.ok, false)
    assert.equal(second.error, 'confirm_token_required')
    assert.match(String(second.message), /already_used/)
    assert.equal(firstResult.ok, true)
    assert.equal(firstResult.committed, false)

    // Exactly one merge landed: one modified file, no duplicated content.
    const porcelain = statusOf(fixture.repo)
    assert.equal(porcelain.trim(), 'M src/a.ts')
    assert.equal(
      readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'),
      'export const a = "branch"\n',
    )
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// Discard — the only mode that deletes the branch
// ---------------------------------------------------------------------------

test('S3-D1 discard deletes the branch with a single-use token and never touches the worktree', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    writeFiles(fixture.repo, { 'src/b.ts': 'export const b = "local dirt"\n' })
    const statusBefore = statusOf(fixture.repo)

    const noToken = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'discard',
    })
    assert.equal(noToken.error, 'confirm_token_required')
    assert.equal(
      gitWorks(fixture.repo, ['rev-parse', '--verify', `refs/heads/${fixture.branch}`]),
      true,
    )

    // A dirty tree must not block cleanup: discard never touches the worktree.
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.ok(preview.blockers?.includes('worktree_dirty'))

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'discard',
      confirmToken: preview.token,
    })
    assert.equal(res.ok, true)
    assert.equal(res.discarded, true)
    assert.equal(res.branchKept, false)
    assert.equal(
      gitWorks(fixture.repo, ['rev-parse', '--verify', `refs/heads/${fixture.branch}`]),
      false,
      'the branch must be gone',
    )
    assert.equal(statusOf(fixture.repo), statusBefore, 'the local edit is untouched')

    const entry = ledgerEntry(fixture.repo, fixture.stepKey)
    assert.ok(entry.ephemeral?.discardedAt)
    assert.equal(entry.ephemeral?.mergedAt, undefined)

    const again = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'discard',
      confirmToken: preview.token,
    })
    assert.equal(again.error, 'branch_missing')
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// Pre-2.38 fallback: preview merges in a disposable worktree, never the checkout
// ---------------------------------------------------------------------------

test('S3-P1 the temp-worktree fallback previews clean and conflicting merges outside the user tree', async () => {
  resetMergeTokens()
  const clean = await setupMergeFixture()
  const conflicting = await setupMergeFixture({
    stepKey: 'eph-merge-conflict',
    mainFiles: { 'src/a.ts': 'export const a = "main"\n' },
  })
  try {
    const statusBefore = statusOf(clean.repo)
    const cleanPreview = await mergeEphemeralStep({
      cwd: clean.repo,
      stepKey: clean.stepKey,
      mode: 'preview',
      forceLegacyPreview: true,
    })
    assert.equal(cleanPreview.previewVia, 'temp-worktree')
    assert.equal(cleanPreview.clean, true)
    assert.ok(cleanPreview.mergeTree)
    assert.equal(statusOf(clean.repo), statusBefore)
    assert.equal(
      existsSync(
        join(clean.parent, '.pantheon-worktrees', 'app', `merge-preview-${clean.stepKey}`),
      ),
      false,
      'the disposable preview worktree must be removed',
    )
    assert.doesNotMatch(git(clean.repo, ['worktree', 'list']), /merge-preview/)

    const conflictPreview = await mergeEphemeralStep({
      cwd: conflicting.repo,
      stepKey: conflicting.stepKey,
      mode: 'preview',
      forceLegacyPreview: true,
    })
    assert.equal(conflictPreview.previewVia, 'temp-worktree')
    assert.equal(conflictPreview.clean, false)
    assert.deepEqual(conflictPreview.conflicts, ['src/a.ts'])
    assert.equal(conflictPreview.readyToApply, false)
    assert.equal(statusOf(conflicting.repo), '', 'the user tree stays clean')
  } finally {
    cleanup(clean)
    cleanup(conflicting)
  }
})

// ---------------------------------------------------------------------------
// B1 — a same-named tag or refs/pantheon ref must never shadow the branch
// ---------------------------------------------------------------------------

test('S3-B1 a same-named tag or refs/pantheon ref is refused, never merged', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const shadowContent = 'export const a = "NOT THE REVIEWED WORKER CONTENT"\n'
    git(fixture.repo, ['checkout', '-q', '-b', 'shadow-src'])
    writeFiles(fixture.repo, { 'src/a.ts': shadowContent })
    commitAll(fixture.repo, 'shadow content')
    git(fixture.repo, ['checkout', '-q', 'main'])
    git(fixture.repo, ['tag', fixture.branch])
    git(fixture.repo, ['update-ref', `refs/pantheon/eph/${fixture.stepKey}`, 'shadow-src'])

    const headBefore = git(fixture.repo, ['rev-parse', 'HEAD'])
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.ok, false)
    assert.equal(preview.error, 'ambiguous_branch')
    assert.equal(preview.token, undefined, 'no token for an ambiguous target')
    assert.match(String(preview.hint), /git tag -d/)

    const applied = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
    })
    assert.equal(applied.ok, false)
    assert.equal(applied.error, 'ambiguous_branch')
    assert.equal(applied.noOp, true)
    assert.equal(git(fixture.repo, ['rev-parse', 'HEAD']), headBefore)
    assert.equal(statusOf(fixture.repo), '')
    assert.equal(readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'), 'export const a = 1\n')

    // Removing the shadows makes the same call work: the guard was the only blocker.
    git(fixture.repo, ['tag', '-d', fixture.branch])
    git(fixture.repo, ['update-ref', '-d', `refs/pantheon/eph/${fixture.stepKey}`])
    const clean = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(clean.ok, true)
    assert.equal(clean.readyToApply, true)
  } finally {
    cleanup(fixture)
  }
})

test('S3-B1b a tag planted mid-apply cannot redirect the merge (full-ref resolution)', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture({
    branchFiles: { 'src/a.ts': 'export const a = "REVIEWED WORKER CONTENT"\n' },
  })
  try {
    // The shadow commit exists before the preview, so only the *name resolution*
    // of the merge can pick it up; and the tag is created inside the merge
    // window, after every check has already run.
    git(fixture.repo, ['checkout', '-q', '-b', 'shadow-src'])
    writeFiles(fixture.repo, { 'src/a.ts': 'export const a = "NOT THE REVIEWED WORKER CONTENT"\n' })
    commitAll(fixture.repo, 'shadow content')
    git(fixture.repo, ['checkout', '-q', 'main'])

    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, true)

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      onBeforeMerge: () => {
        git(fixture.repo, ['tag', fixture.branch, 'shadow-src'])
      },
    })

    assert.equal(res.ok, true, `expected a merge, got ${res.error}: ${res.message}`)
    assert.equal(
      readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'),
      'export const a = "REVIEWED WORKER CONTENT"\n',
      'the merge must resolve refs/heads/*, never the same-named tag',
    )
    assert.equal(preview.changes?.length, 1)
    // The tag still exists and still points at the shadow; it was simply never used.
    assert.equal(
      git(fixture.repo, ['rev-parse', `${fixture.branch}^{commit}`]),
      git(fixture.repo, ['rev-parse', 'shadow-src']),
    )
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// B1 (round 3) — the reviewed *commit* is what gets merged
// ---------------------------------------------------------------------------

test('S3-B1c a force-push inside the merge window still merges the reviewed sha', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture({
    branchFiles: { 'src/a.ts': 'export const a = "REVIEWED CONTENT"\n' },
  })
  try {
    // The unreviewed commit already exists on its own branch: only the ref moves
    // inside the window, which is exactly what a force-push does.
    git(fixture.repo, ['checkout', '-q', '-b', 'shadow-src'])
    writeFiles(fixture.repo, { 'src/a.ts': 'export const a = "NEVER REVIEWED CONTENT"\n' })
    commitAll(fixture.repo, 'never reviewed')
    git(fixture.repo, ['checkout', '-q', 'main'])
    const reviewedSha = git(fixture.repo, ['rev-parse', `refs/heads/${fixture.branch}`])

    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, true)
    assert.equal(preview.branchSha, reviewedSha)

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      onBeforeMerge: () => {
        git(fixture.repo, ['update-ref', `refs/heads/${fixture.branch}`, 'shadow-src'])
      },
    })

    assert.equal(res.ok, true, `expected a merge, got ${res.error}: ${res.message}`)
    assert.equal(
      readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'),
      'export const a = "REVIEWED CONTENT"\n',
      'the squash must be pinned to the reviewed sha, never to the ref',
    )
    assert.equal(res.branchSha, reviewedSha)
    assert.equal(
      ledgerEntry(fixture.repo, fixture.stepKey).ephemeral?.mergedSha,
      reviewedSha,
      'the ledger records exactly which commit landed',
    )
    // The ref did move; what landed did not.
    assert.equal(
      git(fixture.repo, ['rev-parse', `refs/heads/${fixture.branch}`]),
      git(fixture.repo, ['rev-parse', 'shadow-src']),
    )
  } finally {
    cleanup(fixture)
  }
})

test('S3-B1d a same-content force-push before apply invalidates the token (sha binding)', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture({
    branchFiles: { 'src/a.ts': 'export const a = "same content"\n' },
  })
  try {
    // Same tree, different commit: the *diff* is identical, so only a sha-bound
    // token can catch this.
    git(fixture.repo, ['checkout', '-q', '-b', 'rewritten', fixture.baseHead])
    writeFiles(fixture.repo, { 'src/a.ts': 'export const a = "same content"\n' })
    commitAll(fixture.repo, 'rewritten commit, identical content')
    git(fixture.repo, ['checkout', '-q', 'main'])

    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, true)
    git(fixture.repo, ['update-ref', `refs/heads/${fixture.branch}`, 'rewritten'])

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
    })
    assert.equal(res.ok, false)
    assert.equal(res.error, 'confirm_token_required')
    assert.match(String(res.message), /stale/)
    assert.equal(statusOf(fixture.repo), '')
  } finally {
    cleanup(fixture)
  }
})

test('S3-B1e a tag shadowing another live branch does not disable the overlap gate', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const other = 'pantheon/eph/other-step'
    git(fixture.repo, ['checkout', '-q', '-b', other])
    writeFiles(fixture.repo, { 'src/a.ts': 'export const a = "other worker"\n' })
    commitAll(fixture.repo, 'other worker edits the same file')
    git(fixture.repo, ['checkout', '-q', 'main'])
    // A same-named tag made `%(refname:short)` emit `heads/...`, which the old
    // gate turned into a warning and then ignored entirely.
    git(fixture.repo, ['tag', other])

    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, false)
    assert.ok(
      preview.leaseConflicts?.some(
        (conflict) => conflict.source === 'branch' && conflict.holder === other,
      ),
      `expected a branch overlap despite the tag, got ${JSON.stringify(preview.leaseConflicts)}`,
    )
    assert.equal(preview.warnings, undefined, 'nothing was downgraded to a warning')
  } finally {
    cleanup(fixture)
  }
})

test('S3-O2 merging the checked-out branch is refused', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture({ stepKey: 'on-branch-1' })
  try {
    git(fixture.repo, ['checkout', '-q', 'pantheon/eph/on-branch-1'])
    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(res.ok, false)
    assert.equal(res.error, 'branch_is_head')
    assert.equal(statusOf(fixture.repo), '')
  } finally {
    git(fixture.repo, ['checkout', '-q', 'main'])
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// B2 — apply never destroys a merge it did not start
// ---------------------------------------------------------------------------
/**
 * Creates a branch whose change is already present on `main`, so merging it with
 * `--no-commit --no-ff` yields HEAD's tree: MERGE_HEAD is present while
 * `git status` is clean, and the dirty gate cannot see it.
 */
function seedNetZeroUserMergeSource(repo: string): void {
  git(repo, ['checkout', '-q', '-b', 'user-merge'])
  writeFiles(repo, { 'src/b.ts': 'export const b = "both sides"\n' })
  commitAll(repo, 'user adds b')
  git(repo, ['checkout', '-q', 'main'])
  writeFiles(repo, { 'src/b.ts': 'export const b = "both sides"\n' })
  commitAll(repo, 'main adds the same b')
}

test('S3-B2 apply refuses merge_in_progress and leaves the user merge untouched', async () => {
  resetMergeTokens()
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-merge-b2-'))
  const repo = initRepo(parent)
  const stepKey = 'foreign-merge-1'
  const branch = `pantheon/eph/${stepKey}`
  try {
    // The user's merge source is built first so the worker still branches from
    // the current HEAD (no drift), then the merge is left in progress.
    seedNetZeroUserMergeSource(repo)
    git(repo, ['checkout', '-q', '-b', branch])
    writeFiles(repo, { 'src/a.ts': 'export const a = "branch"\n' })
    commitAll(repo, 'worker')
    git(repo, ['checkout', '-q', 'main'])

    const ledger = createStepLedgerTool(repo)
    const created = await ledger.execute(
      { action: 'init_step', stepKey, objective: 'foreign merge', agent: 'brontes' },
      { directory: repo },
    )
    assert.equal(JSON.parse(String(created.output)).ok, true)
    updateStepLedger(repo, (store) => {
      const entry = store.steps[stepKey]
      assert.ok(entry)
      entry.ephemeral = { ...entry.ephemeral, branch, baseHead: git(repo, ['rev-parse', 'HEAD']) }
    })
    approveBranch(repo, stepKey)

    const preview = await mergeEphemeralStep({ cwd: repo, stepKey, mode: 'preview' })
    assert.equal(preview.readyToApply, true)

    assert.equal(gitWorks(repo, ['merge', '--no-commit', '--no-ff', 'user-merge']), true)
    assert.equal(existsSync(join(repo, '.git', 'MERGE_HEAD')), true)
    assert.equal(statusOf(repo), '', 'the foreign merge is net-zero, so status is clean')

    // The preview now sees the in-progress merge as a blocker.
    const previewMidMerge = await mergeEphemeralStep({ cwd: repo, stepKey, mode: 'preview' })
    assert.ok(previewMidMerge.blockers?.includes('merge_in_progress'))
    assert.equal(previewMidMerge.readyToApply, false)

    const statusBefore = statusOf(repo)
    const userContent = readFileSync(join(repo, 'src/b.ts'), 'utf8')
    const headBefore = git(repo, ['rev-parse', 'HEAD'])

    const applied = await mergeEphemeralStep({
      cwd: repo,
      stepKey,
      mode: 'apply',
      confirmToken: previewMidMerge.token,
    })

    assert.equal(applied.ok, false)
    assert.equal(applied.error, 'merge_in_progress')
    assert.equal(applied.noOp, true)
    assert.match(String(applied.message), /MERGE_HEAD/)
    assert.match(String(applied.hint), /git merge --abort/)

    // The user's merge is exactly as they left it.
    assert.equal(existsSync(join(repo, '.git', 'MERGE_HEAD')), true)
    assert.equal(existsSync(join(repo, '.git', 'MERGE_MSG')), true)
    assert.equal(statusOf(repo), statusBefore)
    assert.equal(readFileSync(join(repo, 'src/b.ts'), 'utf8'), userContent)
    assert.equal(readFileSync(join(repo, 'src/a.ts'), 'utf8'), 'export const a = 1\n')
    assert.equal(git(repo, ['rev-parse', 'HEAD']), headBefore)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// B3 — a ledger write failure after the merge must not read as a failed merge
// ---------------------------------------------------------------------------

test('S3-B3 a ledger write failure after the squash still reports the merge as landed', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  const ledgerDir = join(fixture.repo, '.pantheon', 'ledger')
  try {
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, true)

    execFileSync('chmod', ['0555', ledgerDir])
    const applied = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
    })

    assert.equal(applied.ok, true, 'the merge landed; a metadata failure must not report failure')
    assert.equal(applied.metadataRecorded, false)
    assert.ok(applied.metadataError, 'the metadata failure must be named')
    assert.ok(applied.mergedAt, 'the merge timestamp is still reported')
    assert.match(String(applied.hint), /Do NOT re-run apply/)
    assert.match(String(applied.hint), /step-ledger\.json/)
    assert.doesNotMatch(String(applied.hint), /nothing was committed/)
    assert.equal(applied.unstaged, true)
    assert.equal(
      readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'),
      'export const a = "branch"\n',
    )
    assert.match(statusOf(fixture.repo), /^ M src\/a\.ts$/m, 'the squash is in the worktree')
  } finally {
    execFileSync('chmod', ['0755', ledgerDir])
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// S1 — unreadable git state must fail closed, not read as "clean"
// ---------------------------------------------------------------------------

test('S3-S1 an unreadable git status refuses instead of reporting a clean tree', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    writeFileSync(join(fixture.repo, '.git', 'index'), 'CORRUPT-INDEX-NOT-A-REAL-INDEX\n')
    assert.equal(gitWorks(fixture.repo, ['status', '--porcelain']), false)
    assert.equal(
      gitWorks(fixture.repo, ['rev-list', '--count', 'HEAD..HEAD']),
      true,
      'the probe must isolate status, not the whole repository',
    )

    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.ok, false)
    assert.equal(preview.error, 'status_unavailable')
    assert.match(String(preview.message), /git status failed/)
    assert.equal(preview.token, undefined)
    assert.equal(preview.readyToApply, undefined)

    const applied = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
    })
    assert.equal(applied.ok, false)
    assert.equal(applied.error, 'status_unavailable')
    assert.equal(applied.noOp, true)
    assert.equal(readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'), 'export const a = 1\n')
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// S3-L — the mutex across real processes (blocker a)
// ---------------------------------------------------------------------------

interface CrossProcessReport {
  readonly ok: boolean
  readonly error: string | null
  readonly metadataRecorded: boolean | null
  readonly changes: readonly string[] | null
  readonly startedAt: number
  readonly lockAt: number | null
  readonly doneAt: number
}

const CHILD_FIXTURE = fileURLToPath(new URL('./fixtures/merge-apply-child.mts', import.meta.url))
const TSX_CLI = fileURLToPath(new URL('../../node_modules/tsx/dist/cli.mjs', import.meta.url))

function spawnMergeChild(args: {
  readonly repo: string
  readonly stepKey: string
  readonly holdMs: number
  readonly barrier: string
  readonly report: string
  readonly commit?: boolean
}): ChildProcess {
  return spawn(
    process.execPath,
    [
      TSX_CLI,
      CHILD_FIXTURE,
      '--cwd',
      args.repo,
      '--step',
      args.stepKey,
      '--hold',
      String(args.holdMs),
      '--barrier',
      args.barrier,
      '--report',
      args.report,
      ...(args.commit === true ? ['--commit'] : []),
    ],
    // No stdout pipe: the parent tracks the children by their report files (an
    // 'exit' listener alone would not keep the event loop alive). stderr stays
    // attached so a crashing child is visible in CI.
    { stdio: ['ignore', 'ignore', 'inherit'] },
  )
}

async function waitForFile(path: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(path)) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`timed out waiting for ${path}`)
}

function readReport(path: string): CrossProcessReport {
  return JSON.parse(readFileSync(path, 'utf8')) as CrossProcessReport
}

async function seedTwoStepRepo(parent: string): Promise<string> {
  const repo = initRepo(parent)
  const steps = [
    { stepKey: 'xproc-a', file: 'src/a.ts', content: 'export const a = "from a"\n' },
    { stepKey: 'xproc-b', file: 'src/b.ts', content: 'export const b = "from b"\n' },
  ] as const
  const tool = createStepLedgerTool(repo)
  for (const step of steps) {
    const created = await tool.execute(
      { action: 'init_step', stepKey: step.stepKey, objective: 'xproc', agent: 'brontes' },
      { directory: repo },
    )
    assert.equal(JSON.parse(String(created.output)).ok, true)
  }
  for (const step of steps) {
    const branch = `pantheon/eph/${step.stepKey}`
    git(repo, ['checkout', '-q', '-b', branch])
    writeFiles(repo, { [step.file]: step.content })
    commitAll(repo, `worker ${step.stepKey}`)
    git(repo, ['checkout', '-q', 'main'])
    updateStepLedger(repo, (store) => {
      const entry = store.steps[step.stepKey]
      assert.ok(entry)
      entry.ephemeral = {
        ...entry.ephemeral,
        branch,
        baseHead: git(repo, ['rev-parse', 'HEAD']),
      }
    })
    approveBranch(repo, step.stepKey)
  }
  return repo
}

test('S3-L1 two processes cannot share the merge window, and neither erases the other', async () => {
  resetMergeTokens()
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-merge-xproc-'))
  try {
    const repo = await seedTwoStepRepo(parent)
    const barrierA = join(parent, 'barrier-a')
    const barrierB = join(parent, 'barrier-b')
    const reportA = join(parent, 'a.json')
    const reportB = join(parent, 'b.json')
    const lockPath = join(repo, '.pantheon', '.ephemeral-merge.lock')

    // A holds the window for longer than the ledger lock's 2 s stale break: the
    // exact duration that used to let a peer steal it.
    const childA = spawnMergeChild({
      repo,
      stepKey: 'xproc-a',
      holdMs: 5000,
      barrier: barrierA,
      report: reportA,
    })
    childA.unref()
    await waitForFile(`${reportA}.preview`)
    writeFileSync(barrierA, 'go')
    await waitForFile(lockPath, 20_000)
    const lockedAt = statSync(lockPath).mtimeMs

    // B arrives *after* the lock is old enough for a 2 s stale rule to break it.
    const childB = spawnMergeChild({
      repo,
      stepKey: 'xproc-b',
      holdMs: 0,
      barrier: barrierB,
      report: reportB,
    })
    childB.unref()
    await waitForFile(`${reportB}.preview`)
    const age = Date.now() - lockedAt
    if (age < 2_400) await new Promise((resolve) => setTimeout(resolve, 2_400 - age))
    writeFileSync(barrierB, 'go')
    await waitForFile(reportA)
    await waitForFile(reportB)

    const a = readReport(reportA)
    const b = readReport(reportB)
    const outcomes = [a, b]
    const winners = outcomes.filter((outcome) => outcome.ok === true)
    const losers = outcomes.filter((outcome) => outcome.ok !== true)

    assert.equal(winners.length, 1, `exactly one process may merge: ${JSON.stringify(outcomes)}`)
    assert.equal(losers.length, 1)
    const loser = losers[0] as CrossProcessReport
    assert.ok(
      ['merge_busy', 'worktree_changed', 'head_changed', 'lock_lost'].includes(loser.error ?? ''),
      `loser must refuse without merging, got ${String(loser.error)}`,
    )

    // If both ever held the lock, their windows must not overlap.
    if (a.lockAt !== null && b.lockAt !== null) {
      assert.ok(
        Math.min(a.doneAt, b.doneAt) <= Math.max(a.lockAt, b.lockAt),
        `lock windows overlapped: A ${JSON.stringify(a)} B ${JSON.stringify(b)}`,
      )
    }

    // Content: the winner's file landed, the loser's file never moved, and the
    // winner's merge is still there at the end (nobody's recovery erased it).
    const winnerIsA = winners[0] === a
    const winnerFile = winnerIsA ? 'src/a.ts' : 'src/b.ts'
    const winnerContent = winnerIsA ? 'export const a = "from a"\n' : 'export const b = "from b"\n'
    const loserFile = winnerIsA ? 'src/b.ts' : 'src/a.ts'
    const loserContent = winnerIsA ? 'export const b = 2\n' : 'export const a = 1\n'
    assert.equal(readFileSync(join(repo, winnerFile), 'utf8'), winnerContent)
    assert.equal(readFileSync(join(repo, loserFile), 'utf8'), loserContent)
    assert.doesNotMatch(statusOf(repo), /^(UU|AA|DD) /m)
    assert.equal(existsSync(join(repo, '.git', 'MERGE_HEAD')), false)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('S3-L2 an evicted writer aborts with lock_lost instead of reporting success', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture({ stepKey: 'lock-loss-1' })
  const lockPath = join(fixture.repo, '.pantheon', '.ephemeral-merge.lock')
  const contentPath = join(fixture.repo, 'src/a.ts')
  try {
    // (1) Evicted before the squash: refused with nothing merged.
    const firstPreview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    const beforeSquash = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: firstPreview.token,
      onBeforeMerge: () => rmSync(lockPath, { force: true }),
    })
    assert.equal(beforeSquash.error, 'lock_lost')
    assert.equal(beforeSquash.noOp, true, 'nothing was merged')
    assert.equal(readFileSync(contentPath, 'utf8'), 'export const a = 1\n')
    assert.equal(ledgerEntry(fixture.repo, fixture.stepKey).ephemeral?.mergedAt, undefined)

    // (2) Evicted after the squash: the merge landed, so success must not be
    // reported and the ledger must not be touched.
    const secondPreview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    const afterSquash = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: secondPreview.token,
      onAfterMerge: () => rmSync(lockPath, { force: true }),
    })

    assert.equal(afterSquash.ok, false)
    assert.equal(afterSquash.error, 'lock_lost')
    assert.equal(afterSquash.metadataRecorded, false)
    assert.equal(afterSquash.noOp, false, 'the squash landed')
    assert.equal(afterSquash.treeUntouched, false)
    assert.match(String(afterSquash.hint), /Do NOT re-run apply/)
    assert.equal(readFileSync(contentPath, 'utf8'), 'export const a = "branch"\n')
    assert.equal(
      ledgerEntry(fixture.repo, fixture.stepKey).ephemeral?.mergedAt,
      undefined,
      'an evicted writer must not touch the ledger',
    )
  } finally {
    cleanup(fixture)
  }
})

test("S3-L3 a dead holder's lock is reclaimed immediately, not after the stale timeout", async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture({ stepKey: 'dead-owner-1' })
  const lockPath = join(fixture.repo, '.pantheon', '.ephemeral-merge.lock')
  try {
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    // A pid above /proc/sys/kernel/pid_max can never be alive; the lock's mtime is
    // now, so only liveness can reclaim it (age cannot).
    mkdirSync(dirname(lockPath), { recursive: true })
    writeFileSync(lockPath, `${DEAD_PID}:00000000-0000-0000-0000-000000000000:${Date.now()}\n`)

    const startedAt = Date.now()
    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
    })
    const elapsed = Date.now() - startedAt

    assert.equal(res.ok, true, `expected the dead lock to be reclaimed, got ${res.error}`)
    assert.ok(
      elapsed < 1_500,
      `reclaim must not wait for the wait budget/stale timeout (${elapsed}ms)`,
    )
    assert.equal(existsSync(lockPath), false, 'release removes its own lock')
  } finally {
    cleanup(fixture)
  }
})

test('S3-L4 an ownerless (zero-byte) lock is refused while fresh and reclaimed once stale', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture({ stepKey: 'empty-lock-1' })
  const lockPath = join(fixture.repo, '.pantheon', '.ephemeral-merge.lock')
  try {
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, true)

    // A crash between open('wx') and the token write leaves zero bytes: nothing to
    // parse, so the pid/age checks must still decide by mtime alone.
    mkdirSync(dirname(lockPath), { recursive: true })
    writeFileSync(lockPath, '')
    const fresh = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
    })
    assert.equal(fresh.ok, false)
    assert.equal(fresh.error, 'merge_busy')
    assert.equal(fresh.noOp, true)
    assert.equal(readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'), 'export const a = 1\n')
    assert.equal(existsSync(lockPath), true, 'a fresh ownerless lock is not broken')

    // Once its mtime is past the stale threshold, it is reclaimed (atomically)
    // instead of blocking the checkout forever.
    const old = new Date(Date.now() - 11 * 60 * 1000)
    utimesSync(lockPath, old, old)
    const reclaimed = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
    })
    assert.equal(
      reclaimed.ok,
      true,
      `expected the stale lock to be reclaimed, got ${reclaimed.error}`,
    )
    assert.equal(
      readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'),
      'export const a = "branch"\n',
    )
    assert.equal(existsSync(lockPath), false, 'the reclaimed lock is released by its new owner')
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// S2 — parallel applies are mutually excluded, and the queued one re-verifies
// ---------------------------------------------------------------------------
test('S3-S2 a second apply on a non-overlapping branch is refused while one is mid-merge', async () => {
  resetMergeTokens()
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-merge-s2-'))
  const repo = initRepo(parent)
  try {
    const steps = [
      { stepKey: 'parallel-a', file: 'src/a.ts', content: 'export const a = "from a"\n' },
      { stepKey: 'parallel-b', file: 'src/b.ts', content: 'export const b = "from b"\n' },
    ] as const
    const tool = createStepLedgerTool(repo)
    for (const step of steps) {
      const created = await tool.execute(
        {
          action: 'init_step',
          stepKey: step.stepKey,
          objective: 'parallel merge',
          agent: 'brontes',
        },
        { directory: repo },
      )
      assert.equal(JSON.parse(String(created.output)).ok, true)
    }
    for (const step of steps) {
      const branch = `pantheon/eph/${step.stepKey}`
      git(repo, ['checkout', '-q', '-b', branch])
      writeFiles(repo, { [step.file]: step.content })
      commitAll(repo, `worker ${step.stepKey}`)
      git(repo, ['checkout', '-q', 'main'])
      updateStepLedger(repo, (store) => {
        const entry = store.steps[step.stepKey]
        assert.ok(entry)
        entry.ephemeral = { ...entry.ephemeral, branch, baseHead: git(repo, ['rev-parse', 'HEAD']) }
      })
      approveBranch(repo, step.stepKey)
    }

    const previewA = await mergeEphemeralStep({ cwd: repo, stepKey: 'parallel-a', mode: 'preview' })
    const previewB = await mergeEphemeralStep({ cwd: repo, stepKey: 'parallel-b', mode: 'preview' })
    assert.equal(previewA.readyToApply, true)
    assert.equal(previewB.readyToApply, true, 'the two branches touch different files')

    let releaseGate: () => void = () => {}
    let atSeam: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve
    })
    const reachedSeam = new Promise<void>((resolve) => {
      atSeam = resolve
    })
    const first = mergeEphemeralStep({
      cwd: repo,
      stepKey: 'parallel-a',
      mode: 'apply',
      confirmToken: previewA.token,
      onBeforeMerge: async () => {
        atSeam()
        await gate
      },
    })
    await waitForSeam(reachedSeam, 'parallel-a apply')

    const second = await mergeEphemeralStep({
      cwd: repo,
      stepKey: 'parallel-b',
      mode: 'apply',
      confirmToken: previewB.token,
    })
    releaseGate()
    const firstResult = await first

    assert.equal(second.ok, false)
    assert.equal(second.error, 'merge_busy')
    assert.equal(second.noOp, true)
    assert.match(String(second.hint), /left alone/)
    assert.equal(firstResult.ok, true)
    assert.equal(
      readFileSync(join(repo, 'src/a.ts'), 'utf8'),
      'export const a = "from a"\n',
      'the winner merged exactly once',
    )
    assert.equal(
      readFileSync(join(repo, 'src/b.ts'), 'utf8'),
      'export const b = 2\n',
      'the refused apply landed nothing',
    )
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('S3-S2b a writer that moved HEAD while queued is detected before the merge', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const headBefore = git(fixture.repo, ['rev-parse', 'HEAD'])
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    assert.equal(preview.readyToApply, true)

    const res = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      onAfterLock: () => {
        writeFiles(fixture.repo, { 'src/b.ts': 'export const b = "queued writer"\n' })
        commitAll(fixture.repo, 'a writer landed while the apply queued')
      },
    })

    assert.equal(res.ok, false)
    assert.equal(res.error, 'head_changed')
    assert.equal(res.noOp, true)
    assert.equal(readFileSync(join(fixture.repo, 'src/a.ts'), 'utf8'), 'export const a = 1\n')
    assert.equal(
      readFileSync(join(fixture.repo, 'src/b.ts'), 'utf8'),
      'export const b = "queued writer"\n',
      "the queued writer's commit is untouched",
    )
    assert.notEqual(git(fixture.repo, ['rev-parse', 'HEAD']), headBefore)
    assert.equal(existsSync(join(fixture.repo, '.git', 'MERGE_HEAD')), false)
  } finally {
    cleanup(fixture)
  }
})

test('S3-V2 a BLOCK recorded while the apply is queued stops the merge', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    const { repo: cwd, stepKey } = fixture
    const preview = await mergeEphemeralStep({ cwd, stepKey, mode: 'preview' })
    const res = await mergeEphemeralStep({
      cwd,
      stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      onAfterLock: () => approveBranch(cwd, stepKey, 'BLOCK'),
    })
    assert.equal(res.error, 'review_required')
    assert.equal(readFileSync(join(cwd, 'src/a.ts'), 'utf8'), 'export const a = 1\n')
  } finally {
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// S3 — a branch that cannot be previewed can still be discarded
// ---------------------------------------------------------------------------

test('S3-S3 a preview that cannot run still mints the token discard needs', async () => {
  resetMergeTokens()
  const fixture = await setupMergeFixture()
  try {
    // Deny the disposable-worktree parent so the forced legacy preview fails.
    execFileSync('chmod', ['0555', fixture.parent])
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
      forceLegacyPreview: true,
    })
    assert.equal(preview.ok, false)
    assert.equal(preview.error, 'preview_failed')
    assert.ok(preview.token, 'the token must be minted before the preview attempt')
    assert.match(String(preview.hint), /mode:"discard"/)
    execFileSync('chmod', ['0755', fixture.parent])

    const discarded = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'discard',
      confirmToken: preview.token,
    })
    assert.equal(discarded.ok, true)
    assert.equal(discarded.discarded, true)
    assert.equal(
      gitWorks(fixture.repo, ['rev-parse', '--verify', `refs/heads/${fixture.branch}`]),
      false,
    )
  } finally {
    execFileSync('chmod', ['0755', fixture.parent])
    cleanup(fixture)
  }
})

// ---------------------------------------------------------------------------
// S3-7 — the worker reports baseHead and records it on the ledger entry
// ---------------------------------------------------------------------------

test('S3-7 spawnEphemeralWorker returns baseHead and records ephemeral.branch/baseHead on the ledger', async () => {
  resetMergeTokens()
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-merge-worker-'))
  const repo = initRepo(parent)
  const stepKey = 'worker-step-1'
  try {
    const ledger = createStepLedgerTool(repo)
    const created = await ledger.execute(
      { action: 'init_step', stepKey, objective: 'worker merge fixture', agent: 'brontes' },
      { directory: repo },
    )
    assert.equal(JSON.parse(String(created.output)).ok, true)
    const baseHead = git(repo, ['rev-parse', 'HEAD'])

    let promptTurns = 0
    let worktreeSeen: string | undefined
    const sessionDomain = {
      create: async () => ({ id: 'ses-merge-worker-1' }),
      prompt: async (input: { sessionID: string; text: string }) => {
        promptTurns += 1
        if (promptTurns === 1) {
          const match = /worktree:\s*(\S+)/.exec(input.text)
          worktreeSeen = match?.[1]
          assert.ok(worktreeSeen)
          writeFileSync(join(worktreeSeen, 'feature.ts'), 'export const feature = 42\n')
          return { ok: true }
        }
        if (promptTurns === 3) {
          assert.ok(worktreeSeen)
          const workerLedger = createStepLedgerTool(worktreeSeen)
          await workerLedger.execute(
            { action: 'record_mutation', stepKey, files: ['feature.ts'] },
            { directory: worktreeSeen },
          )
          await workerLedger.execute(
            { action: 'record_verification', stepKey, command: 'node --test', exitCode: 0 },
            { directory: worktreeSeen },
          )
          await workerLedger.execute(
            { action: 'complete_step', stepKey },
            { directory: worktreeSeen },
          )
        }
        return { ok: true }
      },
      wait: async () => ({ status: 'completed' }),
      remove: async () => {},
    }

    const res = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repo,
      stepKey,
      role: 'feature-builder',
      objective: 'Produce feature.ts and record the branch base',
    })

    assert.equal(res.ok, true)
    assert.equal(res.branch, `pantheon/eph/${stepKey}`)
    assert.equal(res.baseHead, baseHead, 'the worker must report the commit it started from')
    assert.equal(res.ledgerMetadataError, undefined)

    const entry = ledgerEntry(repo, stepKey)
    assert.equal(entry.ephemeral?.branch, `pantheon/eph/${stepKey}`)
    assert.equal(entry.ephemeral?.baseHead, baseHead)
    assert.equal(entry.ephemeral?.role, 'feature-builder')

    // End to end: the recorded metadata is enough for the merge gate.
    const preview = await mergeEphemeralStep({ cwd: repo, stepKey, mode: 'preview' })
    assert.equal(preview.ok, true)
    assert.equal(preview.branch, `pantheon/eph/${stepKey}`)
    assert.equal(preview.baseHead, baseHead)
    assert.ok(preview.changes?.includes('feature.ts'))
    assert.deepEqual(preview.blockers, ['review_required'])
    const reviewed = await verifyEphemeralBranches({
      branches: [`pantheon/eph/${stepKey}`],
      sharedRoot: repo,
      sessionDomain: {
        create: async () => ({ id: 'ses-review' }),
        prompt: async () => ({ ok: true }),
        context: async () => [
          {
            type: 'assistant',
            content: [{ type: 'text', text: `pantheon/eph/${stepKey}: APPROVE` }],
          },
        ],
      },
    })
    assert.equal(reviewed.ok, true)
    const ready = await mergeEphemeralStep({ cwd: repo, stepKey, mode: 'preview' })
    assert.equal(ready.readyToApply, true, 'the recorded approval opens the gate')
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// S3-8 — the real lease accessor, and the gate that consumes it
// ---------------------------------------------------------------------------

test('S3-8 listActiveLeases() exposes production leases and the merge gate honours them', async () => {
  resetMergeTokens()
  const sid = 'ses-merge-lease-1'
  const rootDir = '/repo/app'
  try {
    acquireFileLease(sid, {
      role: 'worker-alpha',
      rootDir,
      ownedFiles: ['src/a.ts'],
      forbiddenFiles: ['src/secret.ts'],
    })

    const scoped = listActiveLeases({ rootDir })
    assert.deepEqual(
      scoped.map((lease) => lease.sessionID),
      [sid],
    )
    assert.equal(listActiveLeases({ rootDir: '/repo/elsewhere' }).length, 0)
    assert.ok(listActiveLeases().some((lease) => lease.sessionID === sid))

    const lease = getFileLease(sid)
    assert.ok(lease)
    assert.equal(leaseClaimsPath(lease, 'src/a.ts'), true)
    assert.equal(leaseClaimsPath(lease, 'src/a.ts.bak'), false)
    assert.equal(leaseClaimsPath(lease, 'src/secret.ts'), true, 'forbidden files are claimed too')
  } finally {
    releaseFileLease(sid)
  }
  assert.equal(listActiveLeases({ rootDir }).length, 0)

  // The gate must consume the accessor: another session's lease blocks an apply.
  const fixture = await setupMergeFixture({ stepKey: 'eph-merge-lease' })
  const otherSession = 'ses-merge-other'
  try {
    const preview = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'preview',
    })
    acquireFileLease(otherSession, {
      role: 'worker-beta',
      rootDir: fixture.repo,
      ownedFiles: ['src/a.ts'],
    })

    const blocked = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      sessionID: 'ses-merge-caller',
    })
    assert.equal(blocked.ok, false)
    assert.equal(blocked.error, 'lease_conflict')
    assert.ok(
      blocked.leaseConflicts?.some(
        (conflict) =>
          conflict.source === 'lease' &&
          conflict.holder === 'worker-beta' &&
          conflict.file === 'src/a.ts',
      ),
      `expected a lease overlap, got ${JSON.stringify(blocked.leaseConflicts)}`,
    )

    // The lease holder itself is not a conflict with its own claim.
    const own = await mergeEphemeralStep({
      cwd: fixture.repo,
      stepKey: fixture.stepKey,
      mode: 'apply',
      confirmToken: preview.token,
      sessionID: otherSession,
    })
    assert.equal(own.ok, true)
  } finally {
    releaseFileLease(otherSession)
    cleanup(fixture)
  }
})

test('#698 external branches integrate on one baseline and release files after verification', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-wave-'))
  const repo = initRepo(parent)
  try {
    const tool = createStepLedgerTool(repo)
    const call = async (action: string, stepKey: string, extra: Record<string, unknown> = {}) =>
      JSON.parse(
        String((await tool.execute({ action, stepKey, ...extra }, { directory: repo })).output),
      )
    const keys = ['scene', 'styles', 'ui', 'qa']
    const baseHead = git(repo, ['rev-parse', 'HEAD'])
    for (const key of keys) {
      const branch = `pantheon/eph/${key}`
      assert.ok((await call('init_step', key, { objective: key, ownedFiles: [`${key}.ts`] })).ok)
      assert.equal((await call('attach_ephemeral', key, { branch })).error, 'branch_missing')
      git(repo, ['checkout', '-qb', branch])
      writeFiles(repo, { [`${key}.ts`]: key })
      commitAll(repo, key)
      git(repo, ['checkout', '-q', 'main'])
      assert.equal(
        (await call('attach_ephemeral', key, { branch: '--help' })).error,
        'invalid_branch',
      )
      assert.equal(
        (await call('attach_ephemeral', key, { branch, baseHead: '0'.repeat(40) })).error,
        'base_mismatch',
      )
      assert.ok((await call('attach_ephemeral', key, { branch })).ok)
      approveBranch(repo, key)
      const attached = await call('attach_ephemeral', key, { branch, baseHead })
      assert.equal(attached.step.ephemeral.verdict, undefined)
      assert.equal(attached.step.ephemeral.baseHead, baseHead)
      const reviewed = await verifyEphemeralBranches({
        branches: [branch],
        sharedRoot: repo,
        sessionDomain: {
          create: async () => ({ id: 'ses-review' }),
          prompt: async () => ({ ok: true }),
          context: async () => [
            {
              type: 'assistant',
              content: [
                { type: 'text', text: `${branch}: APPROVE_WITH_NOTES\n\n- Check integration` },
              ],
            },
          ],
        },
      })
      assert.ok(reviewed.ok, JSON.stringify(reviewed))
    }
    assert.equal(
      (await call('init_step', 'busy', { objective: 'busy', ownedFiles: ['scene.ts'] })).error,
      'owned_files_overlap',
    )
    for (const key of keys) {
      const options = { cwd: repo, stepKey: key, allowDirty: key !== 'scene', commit: false }
      const preview = await mergeEphemeralStep({ ...options, mode: 'preview' })
      assert.ok(preview.readyToApply, JSON.stringify(preview))
      const applied = await mergeEphemeralStep({
        ...options,
        mode: 'apply',
        confirmToken: preview.token,
      })
      assert.ok(applied.ok, JSON.stringify(applied))
      assert.equal(git(repo, ['rev-parse', 'HEAD']), baseHead)
    }
    commitAll(repo, 'wave')
    for (const key of keys) {
      assert.equal(readFileSync(join(repo, `${key}.ts`), 'utf8'), key)
      await call('record_mutation', key, { files: [`${key}.ts`] })
      assert.equal((await call('complete_step', key)).ok, false)
      await call('record_verification', key, { command: 'git diff --check', exitCode: 0 })
      assert.ok((await call('complete_step', key)).ok)
    }
    assert.ok(
      (
        await call('init_step', 'polish', {
          objective: 'polish',
          dependsOn: keys,
          ownedFiles: ['scene.ts'],
        })
      ).ok,
    )
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('#705/#706 batch integrates four reviewed branches once, and only after combined checks', async (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-batch-'))
  const repo = initRepo(parent)
  const env = process.env.PANTHEON_MERGE_CHECK
  t.after(() => {
    releaseFileLease('ses-unrelated-active')
    if (env === undefined) delete process.env.PANTHEON_MERGE_CHECK
    else process.env.PANTHEON_MERGE_CHECK = env
    rmSync(parent, { recursive: true, force: true })
  })
  const keys = ['scene', 'styles', 'ui', 'qa']
  const tool = createStepLedgerTool(repo)
  const call = async (action: string, extra: Record<string, unknown>) =>
    JSON.parse(String((await tool.execute({ action, ...extra }, { directory: repo })).output))
  const batch = (confirmToken?: string) =>
    call('merge_ephemeral', {
      stepKeys: keys,
      ...(confirmToken ? { mode: 'apply', confirmToken } : { mode: 'preview' }),
    })
  const base = git(repo, ['rev-parse', 'HEAD'])
  for (const stepKey of keys) {
    const branch = `pantheon/eph/${stepKey}`
    assert.ok((await call('init_step', { stepKey, objective: stepKey, ownedFiles: [stepKey] })).ok)
    git(repo, ['checkout', '-qb', branch])
    if (stepKey === 'ui') git(repo, ['mv', 'src/a.ts', 'src/new name.ts'])
    if (stepKey === 'styles') git(repo, ['rm', 'src/b.ts'])
    writeFiles(repo, {
      [stepKey]: stepKey,
      ...(stepKey === 'qa'
        ? {
            'wave.test.mjs':
              "import {readFileSync} from 'node:fs'; for(const k of ['scene','styles','ui','qa']) if(readFileSync(k,'utf8')!==k) throw Error(k)",
          }
        : {}),
    })
    commitAll(repo, stepKey)
    git(repo, ['checkout', '-q', 'main'])
    assert.ok((await call('attach_ephemeral', { stepKey, branch })).ok)
    approveBranch(repo, stepKey)
  }
  process.env.PANTHEON_MERGE_CHECK = 'node --test missing-file.test.mjs'
  const preview = await batch()
  assert.ok(preview.token, JSON.stringify(preview))
  assert.equal((await batch(preview.token)).error, 'batch_check_failed')
  assert.equal(git(repo, ['rev-parse', 'HEAD']), base)
  assert.equal(existsSync(join(repo, 'scene')), false)
  assert.equal(git(repo, ['status', '--porcelain']), '')
  process.env.PANTHEON_MERGE_CHECK = 'node --test wave.test.mjs'
  const stale = await batch()
  approveBranch(repo, 'qa', 'BLOCK')
  assert.equal((await batch(stale.token)).ok, false)
  approveBranch(repo, 'qa')
  assert.equal((await batch(stale.token)).ok, false)
  const dirty = await batch()
  writeFileSync(join(repo, 'personal'), 'mine')
  assert.equal((await batch(dirty.token)).ok, false)
  assert.equal(readFileSync(join(repo, 'personal'), 'utf8'), 'mine')
  rmSync(join(repo, 'personal'))
  const beforeChange = await batch()
  git(repo, ['checkout', '-q', 'pantheon/eph/scene'])
  writeFiles(repo, { extra: 'other' })
  commitAll(repo, 'changed after preview')
  git(repo, ['checkout', '-q', 'main'])
  approveBranch(repo, 'scene')
  assert.equal((await batch(beforeChange.token)).ok, false)
  const overlap = 'pantheon/eph/collision'
  git(repo, ['checkout', '-qb', overlap])
  writeFiles(repo, { scene: 'colliding' })
  commitAll(repo, 'overlap')
  git(repo, ['checkout', '-q', 'main'])
  assert.match((await batch()).message, /lease_conflict/)
  git(repo, ['branch', '-D', overlap])
  git(repo, ['checkout', '-q', 'pantheon/eph/qa'])
  writeFiles(repo, { 'scene/card.ts': 'nested' })
  commitAll(repo, 'file vs directory')
  git(repo, ['checkout', '-q', 'main'])
  approveBranch(repo, 'qa')
  const collision = await batch()
  assert.equal(collision.ok, false)
  assert.match(collision.message, /scene/)
  assert.match(collision.message, /qa/)
  git(repo, ['checkout', '-q', 'pantheon/eph/qa'])
  git(repo, ['rm', 'scene/card.ts'])
  commitAll(repo, 'remove directory collision')
  git(repo, ['checkout', '-q', 'main'])
  approveBranch(repo, 'qa')

  const hooks = join(parent, 'hooks')
  mkdirSync(hooks)
  writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  git(repo, ['config', 'core.hooksPath', hooks])
  const postCheckout = join(hooks, 'post-checkout')
  writeFileSync(postCheckout, '#!/bin/sh\necho unexpected > extra.txt\ngit add extra.txt\n', {
    mode: 0o755,
  })
  const injected = await batch()
  assert.equal(injected.ok, false)
  assert.equal(injected.message, 'batch_checkout_changed')
  assert.equal(existsSync(join(repo, 'extra.txt')), false)
  writeFileSync(postCheckout, '#!/bin/sh\nexit 1\n')
  assert.equal((await batch()).ok, false)
  assert.doesNotMatch(git(repo, ['worktree', 'list']), /\/batch-[a-f0-9]{8}-/)
  rmSync(postCheckout)
  const rejected = await batch()
  assert.ok(rejected.token)
  assert.equal((await batch(rejected.token)).ok, false)
  assert.equal(git(repo, ['rev-parse', 'HEAD']), base)
  assert.equal(git(repo, ['status', '--porcelain']), '')
  for (const key of keys) assert.equal(readStepLedger(repo).steps[key].state, 'in_progress')
  git(repo, ['config', '--unset', 'core.hooksPath'])
  assert.ok(
    (await call('init_step', { stepKey: 'next', objective: 'waiting', dependsOn: keys })).ok,
  )
  assert.ok(
    (
      await call('init_step', {
        stepKey: 'unrelated-active',
        objective: 'keep unrelated work active',
        ownedFiles: ['protected.ts'],
      })
    ).ok,
  )
  acquireFileLease('ses-unrelated-active', {
    role: 'worker',
    rootDir: repo,
    ownedFiles: ['protected.ts'],
  })
  const ready = await batch()
  const mergeEvents: StepMergeEventPayload[] = []
  const unlockedEvents: Array<{ stepKey: string }> = []
  const offMerge = getSharedBus().on('step:merge', (event) => mergeEvents.push(event))
  const offUnlocked = getSharedBus().on('step:unlocked', (event) => unlockedEvents.push(event))
  let applied: Awaited<ReturnType<typeof batch>>
  try {
    applied = await batch(ready.token)
    assert.ok(applied.ok, JSON.stringify(applied))
    assert.equal(mergeEvents.length, 4, 'apply emits one merge event per completed step')
    assert.deepEqual(mergeEvents.map((event) => event.stepKey).sort(), [...keys].sort())
    assert.equal(unlockedEvents.length, 1, 'apply unlocks the dependent step once')
    assert.deepEqual(
      unlockedEvents.map((event) => event.stepKey),
      ['next'],
    )
    assert.equal(existsSync(join(repo, 'src/a.ts')), false)
    assert.equal(existsSync(join(repo, 'src/b.ts')), false)
    assert.equal(existsSync(join(repo, 'src/new name.ts')), true)
    assert.equal((await call('status', { stepKey: 'next' })).ready, true)
    assert.equal(git(repo, ['rev-parse', 'HEAD^']), base)
    for (const key of keys) {
      const step = readStepLedger(repo).steps[key]
      assert.equal(step?.state, 'done')
      assert.equal(step?.verificationEvidence, 'observed')
      assert.equal(step?.ephemeral?.mergeCheck, 'passed')
      assert.ok(step?.receiptId, `${key} has a completion receipt`)
    }
    assert.ok(
      (
        await call('init_step', {
          stepKey: 'finish',
          objective: 'finish',
          ownedFiles: ['scene'],
          dependsOn: keys,
        })
      ).ok,
    )

    const ledgerAfterApply = readStepLedger(repo)
    const replayTool = createStepLedgerTool(repo)
    const replayCall = async (action: string, extra: Record<string, unknown>) =>
      JSON.parse(
        String((await replayTool.execute({ action, ...extra }, { directory: repo })).output),
      )
    const replay = await replayCall('merge_ephemeral', {
      stepKeys: keys,
      mode: 'apply',
      confirmToken: ready.token,
    })
    assert.equal(replay.ok, false, JSON.stringify(replay))
    assert.equal(mergeEvents.length, 4, 'replay must not emit duplicate merge events')
    assert.equal(unlockedEvents.length, 1, 'replay must not emit duplicate unlock events')
    const ledgerAfterReplay = readStepLedger(repo)
    assert.deepEqual(
      ledgerAfterReplay,
      ledgerAfterApply,
      'replay leaves the entire ledger unchanged',
    )
    assert.equal(ledgerAfterReplay.steps['unrelated-active']?.state, 'in_progress')
    assert.equal(
      getFileLease('ses-unrelated-active')?.ownedFiles[0],
      'protected.ts',
      'the unrelated active file lease must remain owned by its step',
    )
    assert.equal(git(repo, ['rev-parse', 'HEAD']), applied.commitHash)
  } finally {
    offMerge()
    offUnlocked()
  }
})

test('#706 recovers a landed batch after the applying process crashes', async (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-batch-recovery-'))
  const repo = initRepo(parent)
  const priorCheck = process.env.PANTHEON_MERGE_CHECK
  t.after(() => {
    if (priorCheck === undefined) delete process.env.PANTHEON_MERGE_CHECK
    else process.env.PANTHEON_MERGE_CHECK = priorCheck
    rmSync(parent, { recursive: true, force: true })
  })
  const keys = ['one', 'two', 'three', 'four']
  const tool = createStepLedgerTool(repo)
  const call = async (action: string, extra: Record<string, unknown> = {}) =>
    JSON.parse(String((await tool.execute({ action, ...extra }, { directory: repo })).output))
  const base = git(repo, ['rev-parse', 'HEAD'])
  for (const stepKey of keys) {
    const branch = `pantheon/eph/${stepKey}`
    assert.ok((await call('init_step', { stepKey, objective: stepKey, ownedFiles: [stepKey] })).ok)
    git(repo, ['checkout', '-qb', branch])
    writeFiles(repo, {
      [stepKey]: stepKey,
      ...(stepKey === 'four'
        ? {
            'wave.test.mjs': `import {readFileSync} from 'node:fs'; for(const k of ${JSON.stringify(keys)}) if(readFileSync(k,'utf8')!==k) throw Error(k)`,
          }
        : {}),
    })
    commitAll(repo, stepKey)
    git(repo, ['checkout', '-q', 'main'])
    assert.ok((await call('attach_ephemeral', { stepKey, branch })).ok)
    approveBranch(repo, stepKey)
  }
  assert.ok(
    (await call('init_step', { stepKey: 'next', objective: 'unlocked by batch', dependsOn: keys }))
      .ok,
  )
  process.env.PANTHEON_MERGE_CHECK = 'node --test wave.test.mjs'
  const hooks = join(parent, 'crash-hooks')
  mkdirSync(hooks)
  writeFileSync(
    join(hooks, 'post-merge'),
    '#!/bin/sh\nkill -9 "$PANTHEON_TEST_BATCH_CRASH_PID"\nexit 0\n',
    {
      mode: 0o755,
    },
  )
  git(repo, ['config', 'core.hooksPath', hooks])
  const stepLedgerUrl = new URL('../../src/pantheon/step-ledger.ts', import.meta.url).href
  const childScript = `
    const { createStepLedgerTool } = await import(${JSON.stringify(stepLedgerUrl)});
    process.env.PANTHEON_MERGE_CHECK = 'node --test wave.test.mjs';
    process.env.PANTHEON_TEST_BATCH_CRASH_PID = String(process.pid);
    const tool = createStepLedgerTool(${JSON.stringify(repo)});
    const call = async (action, extra = {}) => JSON.parse(String((await tool.execute({ action, ...extra }, { directory: ${JSON.stringify(repo)} })).output));
    const preview = await call('merge_ephemeral', { stepKeys: ${JSON.stringify(keys)} });
    if (!preview.token) { console.error(JSON.stringify(preview)); process.exit(31); }
    await call('merge_ephemeral', { stepKeys: ${JSON.stringify(keys)}, mode: 'apply', confirmToken: preview.token });
    process.exit(32);
  `
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', childScript],
    {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => key !== 'PANTHEON_TEST_BATCH_CRASH_PID'),
      ),
    },
  )
  let childOutput = ''
  child.stdout?.on('data', (chunk: Buffer) => (childOutput += chunk.toString()))
  child.stderr?.on('data', (chunk: Buffer) => (childOutput += chunk.toString()))
  let childTimedOut = false
  const childTimeout = setTimeout(() => {
    childTimedOut = true
    child.kill('SIGKILL')
  }, 20_000)
  const exited = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolveExit) => {
      child.once('exit', (code, signal) => resolveExit({ code, signal }))
    },
  )
  clearTimeout(childTimeout)
  assert.equal(
    childTimedOut,
    false,
    'the dedicated applier process must reach the post-merge hook promptly',
  )
  assert.equal(exited.signal, 'SIGKILL', `${JSON.stringify(exited)} ${childOutput}`)
  assert.notEqual(
    git(repo, ['rev-parse', 'HEAD']),
    base,
    'post-merge hook killed the applier after fast-forward',
  )
  const ledgerAtCrash = readStepLedger(repo)
  const pending = ledgerAtCrash.pendingBatch
  assert.ok(pending, 'checkpoint was persisted before the fast-forward')
  assert.equal(pending.base, base)
  assert.equal(pending.commit, git(repo, ['rev-parse', 'HEAD']))
  assert.equal(pending.destinationBranch, 'refs/heads/main')

  const mergeEvents: StepMergeEventPayload[] = []
  const unlockEvents: string[] = []
  const offMerge = getSharedBus().on('step:merge', (event) => mergeEvents.push(event))
  const offUnlock = getSharedBus().on('step:unlocked', (event) => unlockEvents.push(event.stepKey))
  try {
    const resumedTool = createStepLedgerTool(repo)
    const resume = async () =>
      JSON.parse(
        String(
          (await resumedTool.execute({ action: 'resume_mission' }, { directory: repo })).output,
        ),
      )
    const initialHead = git(repo, ['rev-parse', 'HEAD'])
    updateStepLedger(repo, (ledger) => {
      ledger.pendingBatch = {
        ...pending,
        observedCheck: { status: 'passed', commands: [null as never] },
      }
    })
    const malformedLedger = readStepLedger(repo)
    const malformed = await resume()
    assert.equal(malformed.error, 'pending_batch_manual_recovery')
    assert.deepEqual(
      readStepLedger(repo),
      malformedLedger,
      'malformed evidence is preserved for inspection',
    )
    updateStepLedger(repo, (ledger) => {
      ledger.pendingBatch = pending
    })
    const ledgerBeforeLaunch = readStepLedger(repo)
    const launchCalls: string[] = []
    const launchTool = createStepLedgerTool(repo, {
      create: async () => {
        launchCalls.push('create')
        return { id: 'ses_must_not_launch' }
      },
      prompt: async () => {
        launchCalls.push('prompt')
        return { ok: true }
      },
    })
    for (const action of ['execute_step', 'spawn_ephemeral']) {
      const refused = JSON.parse(
        String(
          (
            await launchTool.execute(
              {
                action,
                stepKey: pending.members[0].stepKey,
                objective: 'must wait',
                agent: 'brontes',
              },
              { directory: repo },
            )
          ).output,
        ),
      )
      assert.equal(refused.error, 'pending_batch_recovery_required')
      assert.match(refused.hint, /resume_mission/)
    }
    assert.deepEqual(launchCalls, [], 'pending batch members cannot create or prompt sessions')
    assert.deepEqual(readStepLedger(repo), ledgerBeforeLaunch)
    const ledgerBeforeDivergedResume = readStepLedger(repo)
    git(repo, ['checkout', '--detach', 'HEAD'])
    const detached = await resume()
    assert.equal(detached.ok, false)
    assert.equal(detached.batchRecovery?.state, 'manual_recovery')
    assert.deepEqual(readStepLedger(repo), ledgerBeforeDivergedResume)
    git(repo, ['checkout', '-q', 'main'])
    git(repo, ['checkout', '-qb', 'recovery-diverged'])
    const diverged = await resume()
    assert.equal(diverged.ok, false)
    assert.equal(diverged.error, 'pending_batch_manual_recovery')
    assert.equal(diverged.batchRecovery?.state, 'manual_recovery')
    assert.ok(readStepLedger(repo).pendingBatch, 'diverged recovery preserves its checkpoint')
    assert.deepEqual(
      readStepLedger(repo),
      ledgerBeforeDivergedResume,
      'manual recovery does not mutate step state',
    )
    git(repo, ['checkout', '-q', 'main'])

    git(repo, ['reset', '--hard', base])
    const notLanded = await resume()
    assert.equal(notLanded.batchRecovery?.state, 'not_landed')
    assert.equal(readStepLedger(repo).pendingBatch, undefined)
    assert.equal(git(repo, ['rev-parse', 'HEAD']), base)
    updateStepLedger(repo, (ledger) => {
      ledger.pendingBatch = pending
    })
    git(repo, ['merge', '--ff-only', pending.commit])
    const resumedHead = git(repo, ['rev-parse', 'HEAD'])
    assert.equal(resumedHead, initialHead)

    pauseMission(repo, 'user')
    const stopMissionControl = wireMissionControl(repo, undefined, 10)
    t.after(stopMissionControl)
    const request = requestMissionResume(repo, repo)
    assert.ok(request)
    const resumeDeadline = Date.now() + 2_000
    while (readMission(repo).resumeRequest?.status === 'pending' && Date.now() < resumeDeadline) {
      await new Promise((wake) => setTimeout(wake, 10))
    }
    assert.equal(readMission(repo).resumeRequest?.status, 'resumed')
    assert.equal(readMission(repo).paused, undefined)
    assert.equal(git(repo, ['rev-parse', 'HEAD']), initialHead, 'recovery does not rewrite Git')
    assert.equal(readStepLedger(repo).pendingBatch, undefined)
    for (const stepKey of keys) {
      const step = readStepLedger(repo).steps[stepKey]
      assert.equal(step.state, 'done')
      assert.equal(step.ephemeral?.integrationCommit, initialHead)
      assert.ok(step.receiptId)
    }
    assert.equal(mergeEvents.length, 4)
    assert.deepEqual(mergeEvents.map((event) => event.stepKey).sort(), [...keys].sort())
    assert.equal(unlockEvents.length, 1)
    assert.deepEqual(unlockEvents, ['next'])
    assert.equal((await call('status', { stepKey: 'next' })).ready, true)
    const afterFirstResume = readStepLedger(repo)

    const second = await resume()
    assert.equal(second.batchRecovery?.state, 'none')
    assert.equal(git(repo, ['rev-parse', 'HEAD']), initialHead)
    assert.deepEqual(readStepLedger(repo), afterFirstResume)
    assert.equal(mergeEvents.length, 4, 'second resume emits no duplicate merge events')
    assert.equal(unlockEvents.length, 1, 'second resume emits no duplicate unlock events')

    pauseMission(repo, 'user')
    updateStepLedger(repo, (ledger) => {
      ledger.pendingBatch = pending
    })
    const gui = createGuiRpcHandlers({ workspaceDir: repo })
    const guiResumed = await gui.controlMission({ command: 'resume' })
    assert.equal(guiResumed.ok, true, JSON.stringify(guiResumed))
    assert.equal(readMission(repo).paused, undefined)
    assert.equal(readStepLedger(repo).pendingBatch, undefined)
    assert.equal(mergeEvents.length, 4, 'GUI retry does not emit duplicate merge events')
  } finally {
    offMerge()
    offUnlock()
  }
})
