import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createStepLedgerTool, readStepLedger } from '../../src/pantheon/step-ledger.ts'
import type { PantheonToolDef } from '../../src/pantheon/tools.ts'

type Json = Record<string, unknown>

function initGitRepo(dir: string): void {
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'test@pantheon.dev'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Pantheon Test'], { cwd: dir })
  writeFileSync(join(dir, 'app.ts'), 'export const version = 1\n')
  execFileSync('git', ['add', 'app.ts'], { cwd: dir })
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
}

async function call(tool: PantheonToolDef, input: Json, ctx: unknown = {}): Promise<Json> {
  const res = await tool.execute(input, ctx)
  return JSON.parse(res.output) as Json
}

function makeFakeSessionDomain() {
  let created = 0
  return {
    get calls() {
      return created
    },
    async create() {
      created += 1
      return { id: `sub-${created}` }
    },
    async prompt() {
      return { text: 'ok' }
    },
    async delete() {
      return undefined
    },
  }
}

test('step-ledger rejects overlapping ownedFiles in the same wave and allows sequential/disjoint steps', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-wiring-overlap-'))
  try {
    initGitRepo(dir)
    const domain = makeFakeSessionDomain()
    const tool = createStepLedgerTool(dir, domain as never)

    const a = await call(tool, {
      action: 'init_step',
      stepKey: 'step-a',
      objective: 'Edit auth module',
      agent: 'brontes',
      ownedFiles: ['src/auth/**', 'src/a.ts'],
    })
    assert.equal(a.ok, true)

    // Same wave exact path overlap (with ./ prefix)
    const bExact = await call(tool, {
      action: 'init_step',
      stepKey: 'step-b',
      objective: 'Also edit src/a.ts',
      agent: 'brontes',
      ownedFiles: ['./src/a.ts'],
    })
    assert.equal(bExact.ok, false)
    assert.equal(bExact.error, 'owned_files_overlap')
    assert.deepEqual(bExact.conflictingSteps, ['step-a'])

    // Same wave glob overlap
    const bGlob = await call(tool, {
      action: 'init_step',
      stepKey: 'step-b-glob',
      objective: 'Edit login inside src/auth',
      agent: 'brontes',
      ownedFiles: ['src/auth/login.ts'],
    })
    assert.equal(bGlob.ok, false)
    assert.equal(bGlob.error, 'owned_files_overlap')

    // Disjoint file in the same wave is allowed (src/ab.ts must not match src/a.ts)
    const cDisjoint = await call(tool, {
      action: 'init_step',
      stepKey: 'step-c',
      objective: 'Edit src/ab.ts',
      agent: 'brontes',
      ownedFiles: ['src/ab.ts'],
    })
    assert.equal(cDisjoint.ok, true)

    // Overlapping file in a LATER wave (dependsOn step-a) is allowed
    const dSequential = await call(tool, {
      action: 'init_step',
      stepKey: 'step-d',
      objective: 'Follow-up edit to src/a.ts',
      agent: 'brontes',
      dependsOn: ['step-a'],
      ownedFiles: ['src/a.ts'],
    })
    assert.equal(dSequential.ok, true)

    // Launch-time ownedFiles overlap on execute_step / spawn_ephemeral is also rejected
    const execOverlap = await call(
      tool,
      {
        action: 'execute_step',
        stepKey: 'step-c',
        objective: 'Edit src/a.ts at launch time',
        agent: 'brontes',
        ownedFiles: ['src/a.ts'],
      },
      { agent: 'zeus' },
    )
    assert.equal(execOverlap.ok, false)
    assert.equal(execOverlap.error, 'owned_files_overlap')
    assert.equal(domain.calls, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('step-ledger enforces caller->target matrix on execute_step and spawn_ephemeral when caller is known', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-wiring-matrix-'))
  try {
    initGitRepo(dir)
    const domain = makeFakeSessionDomain()
    const tool = createStepLedgerTool(dir, domain as never)

    await call(tool, {
      action: 'init_step',
      stepKey: 's1',
      objective: 'Run worker',
      agent: 'brontes',
    })

    // athena -> brontes denied on execute_step
    const athenaToBrontes = await call(
      tool,
      { action: 'execute_step', stepKey: 's1', agent: 'brontes', objective: 'Run worker' },
      { agent: 'athena' },
    )
    assert.equal(athenaToBrontes.ok, false)
    assert.equal(athenaToBrontes.error, 'delegation_denied')
    assert.equal(domain.calls, 0)

    // brontes -> themis denied on execute_step
    const brontesToThemis = await call(
      tool,
      { action: 'execute_step', stepKey: 's1', agent: 'themis', objective: 'Run worker' },
      { agent: 'brontes' },
    )
    assert.equal(brontesToThemis.ok, false)
    assert.equal(brontesToThemis.error, 'delegation_denied')
    assert.equal(domain.calls, 0)

    // apollo -> apollo denied on execute_step
    const apolloToApollo = await call(
      tool,
      { action: 'execute_step', stepKey: 's1', agent: 'apollo', objective: 'Run worker' },
      { agent: 'apollo' },
    )
    assert.equal(apolloToApollo.ok, false)
    assert.equal(apolloToApollo.error, 'delegation_denied')
    assert.equal(domain.calls, 0)

    // athena -> brontes denied on spawn_ephemeral (explicit baseAgent and default non-readOnly)
    const athenaSpawnBrontes = await call(
      tool,
      { action: 'spawn_ephemeral', stepKey: 's1', baseAgent: 'brontes', objective: 'Spawn worker' },
      { agent: 'athena' },
    )
    assert.equal(athenaSpawnBrontes.ok, false)
    assert.equal(athenaSpawnBrontes.error, 'delegation_denied')

    const brontesSpawnDefault = await call(
      tool,
      { action: 'spawn_ephemeral', stepKey: 's1', objective: 'Spawn default worker' },
      { agent: 'brontes' },
    )
    assert.equal(brontesSpawnDefault.ok, false)
    assert.equal(brontesSpawnDefault.error, 'delegation_denied')

    // athena -> apollo allowed on execute_step (passes matrix and reaches fake session domain)
    const athenaToApollo = await call(
      tool,
      { action: 'execute_step', stepKey: 's1', agent: 'apollo', objective: 'Read-only lookup' },
      { agent: 'athena' },
    )
    assert.notEqual(athenaToApollo.error, 'delegation_denied')
    assert.ok(domain.calls >= 1)

    // zeus -> brontes allowed on execute_step
    const callsBeforeZeus = domain.calls
    const zeusToBrontes = await call(
      tool,
      { action: 'execute_step', stepKey: 's1', agent: 'brontes', objective: 'Run brontes' },
      { agent: 'zeus' },
    )
    assert.notEqual(zeusToBrontes.error, 'delegation_denied')
    assert.ok(domain.calls > callsBeforeZeus)

    // Absent caller agent skips enforcement (backwards compatibility)
    const callsBeforeUnknown = domain.calls
    const unknownCaller = await call(tool, {
      action: 'execute_step',
      stepKey: 's1',
      agent: 'brontes',
      objective: 'Run without caller',
    })
    assert.notEqual(unknownCaller.error, 'delegation_denied')
    assert.ok(domain.calls > callsBeforeUnknown)
    assert.ok(readStepLedger(dir).steps.s1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('step-ledger lets the main conversation of another agent start the team', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-wiring-outside-'))
  try {
    initGitRepo(dir)
    const domain = makeFakeSessionDomain()
    const sessions: Record<string, unknown> = {
      root: { id: 'root' },
      child: { id: 'child', parentID: 'root' },
    }
    const allow = { action: '*', resource: '*', effect: 'allow' }
    const permissions: Record<string, unknown[]> = {
      build: [allow],
      plan: [allow, { action: 'edit', resource: '*', effect: 'deny' }],
    }
    const tool = createStepLedgerTool(
      dir,
      {
        ...domain,
        get: async ({ sessionID }: { sessionID: string }) => sessions[sessionID],
      } as never,
      async ({ agentID }) => ({ data: { id: agentID, permissions: permissions[agentID] } }),
    )
    const init = (stepKey: string, agent: string, sessionID = 'root') =>
      call(
        tool,
        { action: 'init_step', stepKey, objective: 'Run worker', agent: 'brontes' },
        { agent, sessionID },
      )
    const launch = (input: Json, agent: string, sessionID = 'root') =>
      call(tool, { objective: 'Run worker', ...input }, { agent, sessionID })

    assert.equal('cannotLaunch' in (await init('b', 'build')), false)
    const execute = { action: 'execute_step', stepKey: 'b', agent: 'brontes' }
    const inChild = await launch(execute, 'build', 'child')
    assert.equal(inChild.error, 'delegation_denied')
    const fromMain = await launch(execute, 'build')
    assert.notEqual(fromMain.error, 'delegation_denied')

    // Said when the step is planned, and again if it is launched anyway.
    const planned = await init('p', 'plan')
    assert.equal(planned.ok, true)
    assert.match(String(planned.cannotLaunch), /only @apollo can start/)
    const spawn = { action: 'spawn_ephemeral', stepKey: 'p', baseAgent: 'brontes' }
    assert.equal((await launch(spawn, 'plan')).message, planned.cannotLaunch)

    // Naming the reviewer is not a way around the rule.
    for (const agent of ['plan', 'athena']) {
      const review = await launch(
        { action: 'verify_ephemeral', branches: ['pantheon/eph/b'], verifierAgent: 'brontes' },
        agent,
      )
      assert.equal(review.error, 'delegation_denied', agent)
      const spawned = await launch(
        { ...spawn, baseAgent: 'apollo', autoVerify: true, verifierAgent: 'demeter' },
        agent,
      )
      assert.equal(spawned.error, 'delegation_denied', agent)
    }
    const themis = await launch(
      { action: 'verify_ephemeral', branches: ['pantheon/eph/b'], verifierAgent: '@Themis' },
      'plan',
    )
    assert.notEqual(themis.error, 'delegation_denied')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
