/**
 * Deepwork launch guard.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { type DeepworkPlan, validatePlan } from '../../src/pantheon/deepwork/plan-schema.ts'
import {
  evaluateTaskLaunchGuard,
  readPlan,
  updateTaskState,
  writePlan,
} from '../../src/pantheon/deepwork/plan-tracker.ts'

// ---------------------------------------------------------------- launch guard

function launchPlan(overrides: Partial<DeepworkPlan> = {}): DeepworkPlan {
  return validatePlan({
    plan_id: 'pr8-launch',
    title: 'Launch guard fixture',
    intent: 'spec-dependent steps',
    done_when: ['all acceptance green'],
    decisions_needed: [],
    out_of_scope: [],
    tasks: [
      {
        id: 'T01',
        title: 'spec-dependent step',
        agent: 'brontes',
        state: 'pending',
        depends_on: [],
        acceptance: [{ kind: 'test', check: 'npm test', fails_now: true }],
      },
    ],
    metadata: {
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      version: 1,
    },
    ...overrides,
  } as DeepworkPlan)
}

describe('fail-closed deepwork launch guard', () => {
  it('blocks pending->in_progress while a decision is pending', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr8-guard-'))
    try {
      const plan = launchPlan({
        decisions_needed: [
          {
            id: 'D01',
            question: 'Pick signing algo?',
            options: ['EdDSA', 'RS256'],
            status: 'pending',
          },
        ],
      })
      await writePlan(dir, plan)
      const guard = evaluateTaskLaunchGuard(plan, 'T01')
      assert.equal(guard.ok, false)
      await assert.rejects(
        () => updateTaskState(dir, plan.plan_id, 'T01', 'in_progress'),
        /launch guard/,
      )
      const after = await readPlan(dir, plan.plan_id)
      assert.equal(after?.tasks[0]?.state, 'pending', 'blocked launch must not mutate state')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('blocks when done_when AND task acceptance are both empty', () => {
    const plan = launchPlan({
      done_when: [],
      tasks: [
        {
          id: 'T01',
          title: 'unspecd',
          agent: 'brontes',
          state: 'pending',
          depends_on: [],
          acceptance: [],
        },
      ],
    })
    const guard = evaluateTaskLaunchGuard(plan, 'T01')
    assert.equal(guard.ok, false)
    assert.ok(guard.reasons.some((r) => r.includes('acceptance')))
  })

  it('allows launch when spec is present (done_when + acceptance, no pending decisions)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantheon-pr8-guard-ok-'))
    try {
      const plan = launchPlan()
      await writePlan(dir, plan)
      assert.equal(evaluateTaskLaunchGuard(plan, 'T01').ok, true)
      const updated = await updateTaskState(dir, plan.plan_id, 'T01', 'in_progress')
      assert.equal(updated.tasks[0]?.state, 'in_progress')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
