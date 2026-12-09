import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { decideLocalForTurn, localDecisionForTest } from '../../src/pantheon/local-decision-turn.ts'
import type { LocalDecisionPolicy } from '../../src/pantheon/local-orchestration.ts'
import { createStepLedgerTool, readStepLedger } from '../../src/pantheon/step-ledger.ts'
import type { PantheonToolDef } from '../../src/pantheon/tools.ts'

type Json = Record<string, unknown>

function samplePolicy(): LocalDecisionPolicy {
  return {
    version: 1,
    defaultAgent: 'zeus',
    agents: ['zeus', 'athena', 'apollo', 'hermes', 'themis', 'iris'],
    delegation: {
      zeus: {
        canDelegateTo: ['athena', 'apollo', 'hermes', 'themis', 'iris'],
      },
    },
    permissionTask: { '*': 'allow' },
  }
}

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

test('decideLocalForTurn exposes fast-path workflowGuidance on bounded signals', async () => {
  process.env.PANTHEON_LOCAL_DECISION_ROUTER = '1'
  try {
    const decision = await decideLocalForTurn({
      request: 'quick fix typo in 1 file src/a.ts',
      sessionID: 'ses-1',
      messageID: 'msg-1',
    })
    assert.equal(decision.active, true)
    assert.equal(decision.schemaVersion, 1)
    assert.ok(decision.workflowGuidance)
    assert.equal(decision.workflowGuidance.workflow, 'fast-path')
    assert.equal(decision.workflowGuidance.defaultSkill, 'fast-path-execution')
    assert.equal(decision.workflowGuidance.skipAthenaPlanning, true)
    assert.equal(decision.workflowGuidance.parallelization.parallelize, false)
    assert.equal(decision.workflowGuidance.cacheStrategy.avoidMidSessionAgentSwitch, true)
  } finally {
    delete process.env.PANTHEON_LOCAL_DECISION_ROUTER
  }
})

test('decideLocalForTurn exposes deep-track, parallelization, and cache-preservation guidance', async () => {
  process.env.PANTHEON_LOCAL_DECISION_ROUTER = '1'
  try {
    const deep = await decideLocalForTurn({
      request: 'implement auth schema migration across 4 files with implementation plan',
      sessionID: 'ses-2',
      messageID: 'msg-2',
    })
    assert.ok(deep.workflowGuidance)
    assert.equal(deep.workflowGuidance.workflow, 'deep-track')
    assert.equal(deep.workflowGuidance.defaultSkill, 'spec-driven-development')
    assert.equal(deep.workflowGuidance.skipAthenaPlanning, false)
    assert.equal(deep.workflowGuidance.reviewCycle.mode, 'cycle')

    const parallel = await decideLocalForTurn({
      request: 'run 3 independent workstreams in parallel across 3 files',
      sessionID: 'ses-3',
      messageID: 'msg-3',
    })
    assert.ok(parallel.workflowGuidance)
    assert.equal(parallel.workflowGuidance.parallelization.parallelize, true)
    assert.equal(parallel.workflowGuidance.parallelization.recommendedWorkers, 3)

    const cached = await decideLocalForTurn({
      request: 'refactor single module with shared context to preserve cache',
      sessionID: 'ses-4',
      messageID: 'msg-4',
    })
    assert.ok(cached.workflowGuidance)
    assert.equal(cached.workflowGuidance.parallelization.parallelize, false)
    assert.equal(cached.workflowGuidance.parallelization.recommendedWorkers, 1)
    assert.equal(cached.workflowGuidance.cacheStrategy.avoidMidSessionAgentSwitch, true)
  } finally {
    delete process.env.PANTHEON_LOCAL_DECISION_ROUTER
  }
})

test('localDecisionForTest omits workflowGuidance when no bounded/deepwork signals are present', () => {
  const quiet = localDecisionForTest(
    'apenas um comentario qualquer sem delegacao',
    samplePolicy(),
    'LOCAL_SELECTION',
  )
  assert.equal(quiet.active, true)
  assert.equal(quiet.agent, null)
  assert.equal(quiet.workflowGuidance, undefined)
})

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
      agent: 'hermes',
      ownedFiles: ['src/auth/**', 'src/a.ts'],
    })
    assert.equal(a.ok, true)

    // Same wave exact path overlap (with ./ prefix)
    const bExact = await call(tool, {
      action: 'init_step',
      stepKey: 'step-b',
      objective: 'Also edit src/a.ts',
      agent: 'hermes',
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
      agent: 'hermes',
      ownedFiles: ['src/auth/login.ts'],
    })
    assert.equal(bGlob.ok, false)
    assert.equal(bGlob.error, 'owned_files_overlap')

    // Disjoint file in the same wave is allowed (src/ab.ts must not match src/a.ts)
    const cDisjoint = await call(tool, {
      action: 'init_step',
      stepKey: 'step-c',
      objective: 'Edit src/ab.ts',
      agent: 'hermes',
      ownedFiles: ['src/ab.ts'],
    })
    assert.equal(cDisjoint.ok, true)

    // Overlapping file in a LATER wave (dependsOn step-a) is allowed
    const dSequential = await call(tool, {
      action: 'init_step',
      stepKey: 'step-d',
      objective: 'Follow-up edit to src/a.ts',
      agent: 'hermes',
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
        agent: 'hermes',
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
      agent: 'hermes',
    })

    // athena -> hermes denied on execute_step
    const athenaToHermes = await call(
      tool,
      { action: 'execute_step', stepKey: 's1', agent: 'hermes', objective: 'Run worker' },
      { agent: 'athena' },
    )
    assert.equal(athenaToHermes.ok, false)
    assert.equal(athenaToHermes.error, 'delegation_denied')
    assert.equal(domain.calls, 0)

    // hermes -> themis denied on execute_step
    const hermesToThemis = await call(
      tool,
      { action: 'execute_step', stepKey: 's1', agent: 'themis', objective: 'Run worker' },
      { agent: 'hermes' },
    )
    assert.equal(hermesToThemis.ok, false)
    assert.equal(hermesToThemis.error, 'delegation_denied')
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

    // athena -> hermes denied on spawn_ephemeral (explicit baseAgent and default non-readOnly)
    const athenaSpawnHermes = await call(
      tool,
      { action: 'spawn_ephemeral', stepKey: 's1', baseAgent: 'hermes', objective: 'Spawn worker' },
      { agent: 'athena' },
    )
    assert.equal(athenaSpawnHermes.ok, false)
    assert.equal(athenaSpawnHermes.error, 'delegation_denied')

    const hermesSpawnDefault = await call(
      tool,
      { action: 'spawn_ephemeral', stepKey: 's1', objective: 'Spawn default worker' },
      { agent: 'hermes' },
    )
    assert.equal(hermesSpawnDefault.ok, false)
    assert.equal(hermesSpawnDefault.error, 'delegation_denied')

    // athena -> apollo allowed on execute_step (passes matrix and reaches fake session domain)
    const athenaToApollo = await call(
      tool,
      { action: 'execute_step', stepKey: 's1', agent: 'apollo', objective: 'Read-only lookup' },
      { agent: 'athena' },
    )
    assert.notEqual(athenaToApollo.error, 'delegation_denied')
    assert.ok(domain.calls >= 1)

    // zeus -> hermes allowed on execute_step
    const callsBeforeZeus = domain.calls
    const zeusToHermes = await call(
      tool,
      { action: 'execute_step', stepKey: 's1', agent: 'hermes', objective: 'Run hermes' },
      { agent: 'zeus' },
    )
    assert.notEqual(zeusToHermes.error, 'delegation_denied')
    assert.ok(domain.calls > callsBeforeZeus)

    // Absent caller agent skips enforcement (backwards compatibility)
    const callsBeforeUnknown = domain.calls
    const unknownCaller = await call(tool, {
      action: 'execute_step',
      stepKey: 's1',
      agent: 'hermes',
      objective: 'Run without caller',
    })
    assert.notEqual(unknownCaller.error, 'delegation_denied')
    assert.ok(domain.calls > callsBeforeUnknown)
    assert.ok(readStepLedger(dir).steps.s1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
