import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readBoardMessages } from '../../src/pantheon/board-messages.ts'
import { type EphemeralWorkerEventPayload, getSharedBus } from '../../src/pantheon/bus.ts'
import {
  deriveEphemeralRoleSlug,
  partitionBranchesForVerifiers,
  resolveEphemeralArchetype,
  spawnEphemeralWorker,
  verifyEphemeralBranches,
} from '../../src/pantheon/ephemeral-worker.ts'
import { type FileLeaseRecord, getFileLease } from '../../src/pantheon/file-leases.ts'
import { createStepLedgerTool, readStepLedger } from '../../src/pantheon/step-ledger.ts'

function initGitRepo(dir: string): void {
  execFileSync('git', ['init', '-q', dir])
  execFileSync('git', ['config', 'user.email', 'test@pantheon.dev'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Pantheon Test'], { cwd: dir })
  writeFileSync(join(dir, 'index.ts'), 'export const ok = true\n')
  execFileSync('git', ['add', 'index.ts'], { cwd: dir })
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
}

test('spawnEphemeralWorker creates disposable worktree, posts #seq board claim/done, runs sub-session, and cleans up without touching .opencode/agents', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-'))
  const repoDir = join(parent, 'my-app')
  const bus = getSharedBus()
  const events: EphemeralWorkerEventPayload[] = []
  const off = bus.on('ephemeral:worker', (ev) => events.push(ev))

  try {
    initGitRepo(repoDir)
    let capturedWorktree: string | undefined
    const removedSessions: string[] = []

    const sessionDomain = {
      create: async (opts?: { title?: string; agent?: string }) => {
        assert.equal(opts?.agent, 'brontes')
        return { id: 'ses-eph-1' }
      },
      prompt: async (input: {
        sessionID: string
        text: string
        agents?: ReadonlyArray<{ readonly name: string }>
      }) => {
        assert.equal(input.agents?.[0]?.name, 'brontes')
        assert.match(input.text, /db-migrator/)
        const wtMatch = /worktree:\s*(\S+)/.exec(input.text)
        capturedWorktree = wtMatch?.[1]
        assert.ok(capturedWorktree)
        assert.equal(existsSync(capturedWorktree), true)
        const ledger = createStepLedgerTool(capturedWorktree)
        await ledger.execute(
          {
            action: 'record_verification',
            stepKey: 'eph-step-1',
            command: 'echo ok',
            exitCode: 0,
          },
          { directory: capturedWorktree },
        )
        await ledger.execute(
          { action: 'complete_step', stepKey: 'eph-step-1' },
          { directory: capturedWorktree },
        )
        return { ok: true }
      },
      wait: async () => ({ status: 'completed' }),
      remove: async (input: { readonly sessionID: string }) => {
        removedSessions.push(input.sessionID)
      },
    }

    const res = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repoDir,
      stepKey: 'eph-step-1',
      role: 'db-migrator',
      objective: 'Run ephemeral schema slice',
      parentSessionID: 'ses-zeus',
    })

    assert.equal(res.ok, true)
    assert.equal(res.role, 'db-migrator')
    assert.equal(res.baseAgent, 'brontes')
    assert.equal(res.claimSeq, 1)
    assert.equal(res.finalSeq, 2)
    assert.equal(res.worktreeCleaned, true)
    assert.deepEqual(removedSessions, ['ses-eph-1'])
    assert.ok(capturedWorktree)
    assert.equal(existsSync(capturedWorktree), false, 'disposable worktree must be cleaned up')
    assert.equal(
      existsSync(join(repoDir, '.opencode', 'agents')),
      false,
      'ephemeral worker must not pollute .opencode/agents/',
    )

    const board = readBoardMessages(repoDir, { since: 0 })
    assert.equal(board.messages.length, 2)
    assert.equal(board.messages[0]?.tag, 'claim')
    assert.equal(board.messages[0]?.ephemeral?.role, 'db-migrator')
    assert.equal(
      board.messages[0]?.body.includes('Run ephemeral schema slice'),
      false,
      'auto-claim body must not leak raw worker objective prompt',
    )
    assert.equal(board.messages[1]?.tag, 'done')
    assert.equal(board.messages[1]?.replyToSeq, 1)
    assert.equal(board.messages[1]?.ephemeral?.status, 'cleaned')

    assert.deepEqual(
      events.map((e) => e.action),
      ['spawned', 'completed', 'cleaned'],
    )
  } finally {
    off()
    rmSync(parent, { recursive: true, force: true })
  }
})

test('pantheon_step_ledger spawn_ephemeral rejects invalid role slug and supports readOnly -> apollo baseAgent', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-tool-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    const sessionDomain = {
      create: async (opts?: { agent?: string }) => {
        assert.equal(opts?.agent, 'apollo')
        return { id: 'ses-ro-1' }
      },
      prompt: async () => ({ ok: true }),
      wait: async () => ({ status: 'completed' }),
      remove: async () => {},
    }
    const ledger = createStepLedgerTool(repoDir, sessionDomain)
    const bad = JSON.parse(
      (
        await ledger.execute(
          {
            action: 'spawn_ephemeral',
            stepKey: 's1',
            objective: 'bad role',
            role: 'Invalid Role!',
          },
          { directory: repoDir },
        )
      ).output,
    ) as { ok: boolean; error?: string }
    assert.equal(bad.ok, false)

    const roOut = JSON.parse(
      (
        await ledger.execute(
          {
            action: 'spawn_ephemeral',
            stepKey: 's2',
            objective: 'Read-only trace audit',
            role: 'trace-scout',
            readOnly: true,
            isolateWorktree: false,
          },
          { directory: repoDir },
        )
      ).output,
    ) as { ok: boolean; baseAgent: string; claimSeq?: number }
    assert.equal(roOut.baseAgent, 'apollo')
    assert.equal(roOut.claimSeq, 1)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('deriveEphemeralRoleSlug sanitizes arbitrary labels into validator-safe role slugs', () => {
  const safe = /^[a-z0-9][a-z0-9-]{0,31}$/
  assert.equal(deriveEphemeralRoleSlug('worker-eph-step-1'), 'worker-eph-step-1')
  assert.equal(
    deriveEphemeralRoleSlug('worker-Data.Migrate:Auth_V2'),
    'worker-data-migrate-auth-v2',
  )
  assert.equal(deriveEphemeralRoleSlug('worker-___..--'), 'worker')
  assert.equal(deriveEphemeralRoleSlug(''), 'worker')
  assert.equal(deriveEphemeralRoleSlug('-'.repeat(8)), 'worker')

  const longKey = `worker-${'A_b:C.'.repeat(18)}`
  const longSlug = deriveEphemeralRoleSlug(longKey)
  assert.equal(longSlug.length, 32)
  assert.match(longSlug, safe)
  assert.equal(longSlug.endsWith('-'), false)
  assert.match(deriveEphemeralRoleSlug(longKey), safe)
})

test('pantheon_step_ledger spawn_ephemeral derives a safe role slug when role is omitted', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-default-role-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    const sessionDomain = {
      create: async () => ({ id: 'ses-default-role-1' }),
      prompt: async () => ({ ok: true }),
      wait: async () => ({ status: 'completed' }),
      remove: async () => {},
    }
    const ledger = createStepLedgerTool(repoDir, sessionDomain)
    const out = JSON.parse(
      (
        await ledger.execute(
          {
            action: 'spawn_ephemeral',
            stepKey: 'Data.Migrate:Auth_V2',
            objective: 'Default-role slice',
            isolateWorktree: false,
          },
          { directory: repoDir },
        )
      ).output,
    ) as { role?: string; claimSeq?: number; finalSeq?: number; error?: string }
    assert.equal(out.error, undefined)
    assert.equal(out.role, 'worker-data-migrate-auth-v2')
    assert.match(out.role ?? '', /^[a-z0-9][a-z0-9-]{0,31}$/)
    assert.equal(out.claimSeq, 1)
    assert.equal(out.finalSeq, 2)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('resolveEphemeralArchetype maps retired v2.2 agents and v2.3 archetypes with explicit override support', async () => {
  const gaiaAlias = resolveEphemeralArchetype('gaia')
  assert.equal(gaiaAlias?.role, 'geospatial')
  assert.equal(gaiaAlias?.baseAgent, 'apollo')
  assert.equal(gaiaAlias?.readOnly, true)

  const mnemAlias = resolveEphemeralArchetype('mnemosyne')
  assert.equal(mnemAlias?.role, 'memory-adr')
  assert.equal(mnemAlias?.baseAgent, 'iris')
  assert.equal(mnemAlias?.readOnly, false)

  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-alias-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    const createdAgents: string[] = []
    const sessionDomain = {
      create: async (opts?: { agent?: string }) => {
        if (opts?.agent) createdAgents.push(opts.agent)
        return { id: `ses-${createdAgents.length}` }
      },
      prompt: async () => ({ ok: true }),
      wait: async () => ({ status: 'completed' }),
      remove: async () => {},
    }

    const fromAlias = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repoDir,
      stepKey: 'alias-1',
      role: 'mnemosyne',
      objective: 'Consolidate memory entries',
      isolateWorktree: false,
    })
    assert.equal(fromAlias.role, 'memory-adr')
    assert.equal(fromAlias.baseAgent, 'iris')

    const explicitOverride = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repoDir,
      stepKey: 'alias-2',
      role: 'geospatial',
      baseAgent: 'demeter',
      objective: 'Load spatial SQL table',
      isolateWorktree: false,
    })
    assert.equal(explicitOverride.role, 'geospatial')
    assert.equal(explicitOverride.baseAgent, 'demeter')
    assert.deepEqual(createdAgents, ['iris', 'demeter'])
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('challenger and tracer read the project itself and deliver their final message as the report', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-report-'))
  const repoDir = join(parent, 'app')
  try {
    initGitRepo(repoDir)
    const report = `src/a.ts:12 reads the cache before it is filled. ${'Evidence. '.repeat(30)}`
    const run = (role: string, answer: string | undefined) => {
      const prompts: string[] = []
      const agents: Array<string | undefined> = []
      return spawnEphemeralWorker({
        sessionDomain: {
          create: async (opts?: { agent?: string }) => {
            agents.push(opts?.agent)
            return { id: `ses-${role}` }
          },
          prompt: async (input: { text: string }) => {
            prompts.push(input.text)
          },
          wait: async () => {},
          messages: async () =>
            answer === undefined
              ? []
              : [
                  { type: 'assistant', content: [{ type: 'text', text: answer }] },
                  { type: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
                ],
          remove: async () => {},
        },
        cwd: repoDir,
        stepKey: `report-${role}-${answer ? 'yes' : 'no'}`,
        role,
        objective: 'Why does the list come back empty?',
        maxTurns: 2,
      }).then((result) => ({ result, prompts, agents }))
    }
    for (const role of ['challenger', 'tracer']) {
      const { result, prompts, agents } = await run(role, report)
      assert.equal(result.ok, true)
      assert.equal(result.report, report.trim(), 'the words after the report do not replace it')
      assert.equal(result.worktreeDir, undefined, 'uncommitted work must be visible')
      assert.deepEqual(agents, ['themis'])
      assert.equal(prompts.length, 1)
      assert.match(prompts[0] ?? '', /Change no file/)
      assert.doesNotMatch(prompts[0] ?? '', /record_verification/)
      assert.equal(readStepLedger(repoDir).steps[`report-${role}-yes`]?.state, 'done')
    }
    const silent = await run('tracer', undefined)
    assert.equal(silent.result.ok, false, 'no report, no result')
    assert.equal(silent.prompts.length, 2)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('spawnEphemeralWorker preserves worktree edits to pantheon/eph/<stepKey>, writes ledger to sharedRoot, defaults maxTurns >= 5, and supports peer to handoffs', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-preserve-'))
  const repoDir = join(parent, 'app')
  try {
    initGitRepo(repoDir)
    let promptTurns = 0
    let capturedWorktree: string | undefined

    const sessionDomain = {
      create: async () => ({ id: 'ses-preserve-1' }),
      prompt: async (input: { sessionID: string; text: string }) => {
        promptTurns += 1
        if (promptTurns === 1) {
          const wtMatch = /worktree:\s*(\S+)/.exec(input.text)
          capturedWorktree = wtMatch?.[1]
          assert.ok(capturedWorktree)
          // Simulate editing a file inside the isolated worktree on turn 1
          writeFileSync(join(capturedWorktree, 'feature.ts'), 'export const feature = 42\n')
          return { ok: true }
        }
        if (promptTurns === 3) {
          // Multi-turn continuation: verify + complete on turn 3 (requires default maxTurns >= 3)
          assert.ok(capturedWorktree)
          const ledger = createStepLedgerTool(capturedWorktree)
          await ledger.execute(
            { action: 'record_mutation', stepKey: 'preserve-1', files: ['feature.ts'] },
            { directory: capturedWorktree },
          )
          await ledger.execute(
            {
              action: 'record_verification',
              stepKey: 'preserve-1',
              command: 'node --test',
              exitCode: 0,
            },
            { directory: capturedWorktree },
          )
          await ledger.execute(
            { action: 'complete_step', stepKey: 'preserve-1' },
            { directory: capturedWorktree },
          )
        }
        return { ok: true }
      },
      wait: async () => ({ status: 'completed' }),
      remove: async () => {},
    }

    const res = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repoDir,
      stepKey: 'preserve-1',
      role: 'feature-builder',
      objective: 'Create feature.ts across multiple turns and hand off to themis',
      to: ['themis'],
    })

    assert.equal(res.ok, true)
    assert.equal(promptTurns, 3, 'should run multi-turn without explicit maxTurns')
    assert.equal(res.worktreeCleaned, true)
    assert.equal(res.branch, 'pantheon/eph/preserve-1')
    assert.ok(res.diffSummary?.includes('feature.ts'))

    // Verify ledger receipt persisted in sharedRoot even after worktree cleanup
    const sharedLedger = readStepLedger(repoDir)
    assert.equal(sharedLedger.steps['preserve-1']?.state, 'done')
    assert.ok(sharedLedger.steps['preserve-1']?.receiptId?.startsWith('rcpt_'))

    // Verify preserved branch exists in shared repo and contains feature.ts
    const branchFiles = execFileSync(
      'git',
      ['ls-tree', '-r', '--name-only', 'pantheon/eph/preserve-1'],
      { cwd: repoDir, encoding: 'utf8' },
    )
    assert.match(branchFiles, /feature\.ts/)

    // Verify board [done] message routes to @themis and mentions preserved branch
    const board = readBoardMessages(repoDir, { since: 0 })
    const doneMsg = board.messages.find((m) => m.tag === 'done')
    assert.ok(doneMsg)
    assert.deepEqual(doneMsg.mentions, ['themis'])
    assert.match(doneMsg.body, /@themis/)
    assert.match(doneMsg.body, /pantheon\/eph\/preserve-1/)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('partitionBranchesForVerifiers allocates 1 verifier per 2-4 branches', () => {
  assert.deepEqual(partitionBranchesForVerifiers([]), [])
  assert.deepEqual(
    partitionBranchesForVerifiers(['b1']).map((b) => b.length),
    [1],
  )
  assert.deepEqual(
    partitionBranchesForVerifiers(['b1', 'b2', 'b3', 'b4']).map((b) => b.length),
    [4],
  )
  assert.deepEqual(
    partitionBranchesForVerifiers(['b1', 'b2', 'b3', 'b4', 'b5']).map((b) => b.length),
    [3, 2],
  )
  assert.deepEqual(
    partitionBranchesForVerifiers(['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7']).map((b) => b.length),
    [4, 3],
  )
  assert.deepEqual(
    partitionBranchesForVerifiers(['1', '2', '3', '4', '5', '6', '7', '8', '9']).map(
      (b) => b.length,
    ),
    [3, 3, 3],
  )
})

test('verifyEphemeralBranches spawns 1 verifier per 2-4 branches, runs git diff review, and posts [done]/[blocker] to @<workerRole>', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-verify-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    const branchTargets: Array<{ branch: string; stepKey: string; workerRole: string }> = []
    for (let i = 1; i <= 5; i += 1) {
      const branch = `pantheon/eph/step-${i}`
      execFileSync('git', ['checkout', '-q', '-b', branch], { cwd: repoDir })
      writeFileSync(join(repoDir, `mod-${i}.ts`), `export const m${i} = ${i}\n`)
      execFileSync('git', ['add', `mod-${i}.ts`], { cwd: repoDir })
      execFileSync('git', ['commit', '-q', '-m', `feat: step-${i}`], { cwd: repoDir })
      execFileSync('git', ['checkout', '-q', '-'], { cwd: repoDir })
      branchTargets.push({ branch, stepKey: `step-${i}`, workerRole: `worker-${i}` })
    }

    const createdSessions: Array<{ agent?: string; title?: string }> = []
    const removedSessions: string[] = []
    let sessionCounter = 0

    const sessionDomain = {
      create: async (opts?: { agent?: string; title?: string }) => {
        sessionCounter += 1
        createdSessions.push({
          ...(opts?.agent !== undefined ? { agent: opts.agent } : {}),
          ...(opts?.title !== undefined ? { title: opts.title } : {}),
        })
        return { id: `ses-ver-${sessionCounter}` }
      },
      prompt: async (input: { sessionID: string; text: string }) => {
        assert.match(input.text, /EPHEMERAL BRANCH DIFF REVIEW/)
        assert.match(input.text, /mod-/)
        return { ok: true }
      },
      wait: async () => ({ status: 'completed' }),
      messages: async (input: { readonly sessionID: string }) => {
        if (input.sessionID === 'ses-ver-2') {
          return [
            { text: 'pantheon/eph/step-4: APPROVE\npantheon/eph/step-5: BLOCK missing tests' },
          ]
        }
        return [
          {
            text: 'pantheon/eph/step-1: APPROVE\npantheon/eph/step-2: APPROVE\npantheon/eph/step-3: APPROVE',
          },
        ]
      },
      remove: async (input: { readonly sessionID: string }) => {
        removedSessions.push(input.sessionID)
      },
    }

    const ledger = createStepLedgerTool(repoDir, sessionDomain)
    const verifyOut = JSON.parse(
      (
        await ledger.execute(
          {
            action: 'verify_ephemeral',
            branches: branchTargets.map((t) => t.branch),
            verifierAgent: 'themis',
          },
          { directory: repoDir },
        )
      ).output,
    ) as {
      ok: boolean
      verifierAgent: string
      verifiersSpawned: number
      results: Array<{ branch: string; verdict: string; workerRole: string; boardSeq?: number }>
    }

    assert.equal(verifyOut.ok, false)
    assert.equal(verifyOut.verifierAgent, 'themis')
    assert.equal(verifyOut.verifiersSpawned, 2)
    assert.equal(createdSessions.length, 2)
    assert.equal(createdSessions[0]?.agent, 'themis')
    assert.equal(createdSessions[1]?.agent, 'themis')
    assert.deepEqual(removedSessions, ['ses-ver-1', 'ses-ver-2'])
    assert.equal(verifyOut.results.length, 5)
    assert.equal(verifyOut.results[0]?.verdict, 'APPROVE')
    assert.equal(verifyOut.results[4]?.verdict, 'BLOCK')

    const board = readBoardMessages(repoDir, { since: 0 })
    assert.equal(board.messages.length, 5)
    assert.equal(board.messages[0]?.tag, 'done')
    assert.deepEqual(board.messages[0]?.mentions, ['step-1'])
    assert.equal(board.messages[4]?.tag, 'blocker')
    assert.deepEqual(board.messages[4]?.mentions, ['step-5'])

    // Also verify direct call with explicit workerRole objects
    const directRes = await verifyEphemeralBranches({
      branches: branchTargets.slice(0, 2),
      sharedRoot: repoDir,
    })
    // No session domain means nobody reviewed the diff: never an approval.
    assert.equal(directRes.ok, false)
    assert.equal(directRes.results[0]?.verdict, 'BLOCK')
    assert.equal(directRes.verifiersSpawned, 1)
    assert.equal(directRes.results[0]?.workerRole, 'worker-1')
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('spawnEphemeralWorker holds a file lease while it runs, honors limits, and auto-verifies', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-lease-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    let leaseAtFirstPrompt: FileLeaseRecord | undefined
    let capturedPrompt = ''
    const sessionDomain = {
      create: async (opts?: { agent?: string }) => ({ id: `ses-${opts?.agent ?? 'w'}` }),
      prompt: async (input: { sessionID: string; text: string }) => {
        if (input.sessionID === 'ses-brontes') {
          capturedPrompt = input.text
          leaseAtFirstPrompt = getFileLease(input.sessionID)
          const wtMatch = /worktree:\s*(\S+)/.exec(input.text)
          const wt = wtMatch?.[1]
          assert.ok(wt)
          writeFileSync(join(wt, 'leased.ts'), 'export const leased = true\n')
          const ledger = createStepLedgerTool(wt)
          await ledger.execute(
            { action: 'record_mutation', stepKey: 'lease-ok', files: ['leased.ts'] },
            { directory: wt },
          )
          await ledger.execute(
            {
              action: 'record_verification',
              stepKey: 'lease-ok',
              command: 'echo ok',
              exitCode: 0,
            },
            { directory: wt },
          )
          await ledger.execute({ action: 'complete_step', stepKey: 'lease-ok' }, { directory: wt })
        }
        return { ok: true }
      },
      wait: async () => ({ status: 'completed' }),
      messages: async () => [{ text: 'pantheon/eph/lease-ok: APPROVE' }],
      remove: async () => {},
    }

    const okRes = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repoDir,
      stepKey: 'lease-ok',
      role: 'lease-worker',
      objective: 'Write leased.ts',
      ownedFiles: ['leased.ts'],
      forbiddenFiles: ['secret.ts'],
      wallClockMs: 10_000,
      maxCostUsd: 1.5,
      autoVerify: true,
    })

    assert.equal(okRes.ok, true)
    assert.match(capturedPrompt, /ownedFiles: leased\.ts/)
    assert.match(capturedPrompt, /forbiddenFiles: secret\.ts/)
    assert.equal(okRes.verification?.ok, true)
    assert.equal(okRes.verification?.verifierAgent, 'themis')
    // `hops` counts WORKER dispatches only. The autoVerify verifier batch
    // reviews the preserved branch in its own session and is not attributable
    // to this step, so it must not increment the count: one worker dispatch
    // here means exactly one hop.
    const autoVerifiedStep = readStepLedger(repoDir).steps['lease-ok']
    assert.equal(autoVerifiedStep?.hops, 1, 'a verifier dispatch is not a worker hop')
    // The fake transcript carries text only, so this dispatch reported no usage
    // and the ledger must say so explicitly rather than leave stale figures.
    assert.equal(autoVerifiedStep?.tokensIn, null)
    assert.equal(autoVerifiedStep?.tokensOut, null)
    assert.deepEqual(leaseAtFirstPrompt?.ownedFiles, ['leased.ts'])
    assert.deepEqual(leaseAtFirstPrompt?.forbiddenFiles, ['secret.ts'])
    assert.equal(getFileLease('ses-brontes'), undefined, 'the lease ends with the worker')
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('spawn_ephemeral accepts a valid project custom agent as baseAgent (resolveProjectAgent)', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-custom-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    mkdirSync(join(repoDir, '.opencode', 'agents'), { recursive: true })
    writeFileSync(
      join(repoDir, '.opencode', 'agents', 'custom-spec.md'),
      '---\nname: custom-spec\nmode: subagent\npermission:\n  edit: deny\n  bash: deny\n  shell: deny\n---\nbody\n',
    )
    let createdAgent: string | undefined
    const sessionDomain = {
      create: async (opts?: { agent?: string }) => {
        createdAgent = opts?.agent
        return { id: 'ses-custom-1' }
      },
      prompt: async (input: {
        sessionID: string
        text: string
        agents?: ReadonlyArray<{ readonly name: string }>
      }) => {
        assert.equal(input.agents?.[0]?.name, 'custom-spec')
        const wtMatch = /worktree:\s*(\S+)/.exec(input.text)
        const wt = wtMatch?.[1] ?? repoDir
        const ledger = createStepLedgerTool(wt)
        await ledger.execute(
          {
            action: 'record_verification',
            stepKey: 'custom-base',
            command: 'echo ok',
            exitCode: 0,
          },
          { directory: wt },
        )
        await ledger.execute({ action: 'complete_step', stepKey: 'custom-base' }, { directory: wt })
        return { ok: true }
      },
      wait: async () => ({ status: 'completed' }),
      remove: async () => {},
    }
    const res = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repoDir,
      stepKey: 'custom-base',
      role: 'custom-worker',
      objective: 'Run with project custom baseAgent',
      baseAgent: 'custom-spec',
      isolateWorktree: false,
    })
    assert.equal(res.ok, true, res.error ?? 'spawn_ephemeral failed without an error message')
    assert.equal(res.baseAgent, 'custom-spec')
    assert.equal(createdAgent, 'custom-spec')
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('spawn_ephemeral denies denylisted general as baseAgent even with a project file present', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-general-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    mkdirSync(join(repoDir, '.opencode', 'agents'), { recursive: true })
    writeFileSync(
      join(repoDir, '.opencode', 'agents', 'general.md'),
      '---\nname: general\nmode: subagent\npermission:\n  edit: deny\n  bash: deny\n  shell: deny\n---\nbody\n',
    )
    let createCalls = 0
    const sessionDomain = {
      create: async () => {
        createCalls += 1
        return { id: 'ses-should-not-exist' }
      },
      prompt: async () => ({ ok: true }),
      wait: async () => ({ status: 'completed' }),
      remove: async () => {},
    }
    const res = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repoDir,
      stepKey: 'general-base',
      role: 'general-worker',
      objective: 'Must be denied',
      baseAgent: 'general',
      isolateWorktree: false,
    })
    assert.equal(res.ok, false)
    assert.match(res.error ?? '', /general|denied|denylist|not a canonical/i)
    assert.equal(createCalls, 0, 'no session may be created for a denylisted baseAgent')
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('spawn_ephemeral rejects project agents with mode: primary or name mismatch via resolveDelegationTarget', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-invalid-project-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    const agentsDir = join(repoDir, '.opencode', 'agents')
    mkdirSync(agentsDir, { recursive: true })
    writeFileSync(
      join(agentsDir, 'primary-only.md'),
      '---\nname: primary-only\nmode: primary\n---\nbody\n',
    )
    writeFileSync(
      join(agentsDir, 'wrong-name.md'),
      '---\nname: other-name\nmode: subagent\n---\nbody\n',
    )
    let createCalls = 0
    const sessionDomain = {
      create: async () => {
        createCalls += 1
        return { id: 'ses-never' }
      },
      prompt: async () => ({ ok: true }),
      wait: async () => ({ status: 'completed' }),
      remove: async () => {},
    }

    const primaryRes = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repoDir,
      stepKey: 'eph-primary',
      role: 'spec-worker',
      objective: 'Should reject mode: primary',
      baseAgent: 'primary-only',
      isolateWorktree: false,
    })
    assert.equal(primaryRes.ok, false)
    assert.match(primaryRes.error ?? '', /resolve=mode-not-allowed/)

    const mismatchRes = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repoDir,
      stepKey: 'eph-mismatch',
      role: 'spec-worker',
      objective: 'Should reject name mismatch',
      baseAgent: 'wrong-name',
      isolateWorktree: false,
    })
    assert.equal(mismatchRes.ok, false)
    assert.match(mismatchRes.error ?? '', /resolve=name-mismatch/)
    assert.equal(createCalls, 0)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('spawnEphemeralWorker joins coordination thread, forwards replyToSeq, and omits raw objective (#634)', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-634-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    const sessionDomain = {
      create: async () => ({ id: 'ses-634' }),
      prompt: async () => ({ ok: true }),
      remove: async () => ({}),
    }

    const { appendBoardMessage } = await import('../../src/pantheon/board-messages.ts')
    const coordMsg = await appendBoardMessage(repoDir, {
      channel: 'team',
      threadId: 'tw2-e2e',
      goal: 'teamwork-e2e-r2',
      from: 'zeus',
      to: ['brontes'],
      tag: 'handoff',
      body: 'Start round 2',
    })

    const res = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repoDir,
      stepKey: 'tw2-status',
      role: 'status-worker',
      objective: 'SECRET_PROMPT_LINE_SHOULD_NOT_APPEAR_ON_BOARD',
      threadId: 'tw2-e2e',
      goal: 'teamwork-e2e-r2',
      workstream: 'status-slice',
      replyToSeq: coordMsg.seq,
      isolateWorktree: false,
    })
    assert.ok(res.claimSeq, 'auto-claim message must be posted')

    const fallbackRes = await spawnEphemeralWorker({
      sessionDomain,
      cwd: repoDir,
      stepKey: 'tw2-docs',
      role: 'docs-worker',
      objective: 'ANOTHER_RAW_PROMPT',
      goal: 'teamwork-e2e-r2',
      isolateWorktree: false,
    })
    assert.ok(fallbackRes.claimSeq, 'fallback auto-claim message must be posted')

    const board = readBoardMessages(repoDir, { since: 0 })
    const claim1 = board.messages.find((m) => m.stepKey === 'tw2-status' && m.tag === 'claim')
    const claim2 = board.messages.find((m) => m.stepKey === 'tw2-docs' && m.tag === 'claim')
    assert.ok(claim1)
    assert.ok(claim2)
    assert.equal(claim1.threadId, 'tw2-e2e')
    assert.equal(claim1.replyToSeq, coordMsg.seq)
    assert.equal(claim1.body.includes('SECRET_PROMPT_LINE_SHOULD_NOT_APPEAR_ON_BOARD'), false)
    assert.equal(claim1.body.includes('[status-slice]'), true)
    assert.equal(claim2.threadId, 'teamwork-e2e-r2')
    assert.equal(claim2.body.includes('ANOTHER_RAW_PROMPT'), false)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('a temporary worker names the uncommitted files it did not see, its own first', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-dirty-'))
  const repoDir = join(parent, 'repo')
  try {
    initGitRepo(repoDir)
    const prompts: string[] = []
    const sessionDomain = {
      create: async () => ({ id: 'ses-dirty' }),
      prompt: async (input: unknown) => {
        prompts.push(JSON.stringify(input))
        return { ok: true }
      },
      remove: async () => ({}),
    }
    const spawn = (stepKey: string) =>
      spawnEphemeralWorker({
        sessionDomain,
        cwd: repoDir,
        stepKey,
        role: 'fixer',
        objective: 'Fix it',
        ownedFiles: ['index.ts'],
      })
    const clean = await spawn('clean')
    assert.equal(clean.uncommitted, undefined)
    assert.doesNotMatch(prompts.join('\n'), /uncommitted/)

    writeFileSync(join(repoDir, 'a new.ts'), 'export {}\n')
    writeFileSync(join(repoDir, 'index.ts'), 'export const ok = false\n')
    const dirty = await spawn('dirty')
    assert.deepEqual(dirty.uncommitted?.files, ['index.ts', 'a new.ts'])
    assert.equal(dirty.uncommitted?.total, 2)
    assert.match(dirty.uncommitted?.note ?? '', /older version of index\.ts/)
    assert.match(prompts.join('\n'), /2 uncommitted file\(s\) that you do not see here/)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('a project without a first commit gets a plain answer, not a git error', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'pantheon-eph-empty-'))
  try {
    execFileSync('git', ['init', '-q', join(parent, 'repo')])
    const result = await spawnEphemeralWorker({
      sessionDomain: { create: async () => ({ id: 'none' }), prompt: async () => ({ ok: true }) },
      cwd: join(parent, 'repo'),
      stepKey: 'first',
      role: 'fixer',
      objective: 'Fix it',
    })
    assert.equal(result.ok, false)
    assert.match(result.error ?? '', /^this project has no commit yet.*Make a first commit/)
    assert.equal(result.sessionID, undefined)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})
