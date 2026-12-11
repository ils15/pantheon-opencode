/**
 * P2 — orchestration cost on the Step Ledger (`hops`, `tokensIn`/`tokensOut`).
 *
 * Covers the four contracts the fields promise:
 * a) a legacy record without the new fields still parses and is never rewritten
 *    by a read-only `status`;
 * b) `hops` accumulates one per dispatch (initial dispatch included, extra turns
 *    in the same sub-session excluded);
 * c) `null` tokens mean "host reported nothing" and survive a round-trip without
 *    being coerced to `0`; a silent dispatch REPLACES the previous dispatch's
 *    figures with `null` instead of leaving stale usage behind;
 * d) reported tokens round-trip and reach the ledger from the host transcript;
 * e) `hops` counts worker dispatches only and survives a reload and a rollback.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  createStepLedgerTool,
  readStepLedger,
  updateStepLedger,
} from '../../src/pantheon/step-ledger.ts'
import { runAtomicStepSubSession } from '../../src/pantheon/step-runner.ts'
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

function ledgerFile(dir: string): string {
  return join(dir, '.pantheon', 'ledger', 'step-ledger.json')
}

async function call(tool: PantheonToolDef, input: Json, ctx: unknown = {}): Promise<Json> {
  const res = await tool.execute(input, ctx)
  return JSON.parse(res.output) as Json
}

function fakeSessionDomain(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    create: async () => ({ id: 'ses_orch_1' }),
    prompt: async () => ({ ok: true }),
    wait: async () => ({ status: 'completed' }),
    remove: async () => {},
    ...overrides,
  }
}

test('P2 legacy ledger record without hops/tokens parses and status never rewrites it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-orch-legacy-'))
  try {
    initGitRepo(dir)
    const legacy = {
      version: 1,
      steps: {
        'legacy-1': {
          stepKey: 'legacy-1',
          objective: 'older record',
          agent: 'hermes',
          state: 'done',
          mutatedFiles: ['app.ts'],
          lastMutationAt: 1000,
          lastVerifiedAt: 2000,
          verificationExitCode: 0,
          receiptId: 'rcpt_legacy',
          updatedAt: new Date(2000).toISOString(),
        },
      },
    }
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(dir, '.pantheon', 'ledger'), { recursive: true })
    writeFileSync(ledgerFile(dir), `${JSON.stringify(legacy, null, 2)}\n`)
    const before = readFileSync(ledgerFile(dir), 'utf8')

    const tool = createStepLedgerTool(dir)
    const status = await call(tool, { action: 'status' })
    assert.equal(status.ok, true)
    const steps = status.steps as Json[]
    assert.equal(steps.length, 1)
    assert.equal(steps[0]?.stepKey, 'legacy-1')
    assert.equal(steps[0]?.hops, undefined)
    assert.equal(steps[0]?.tokensIn, undefined)
    assert.deepEqual(status.orchestration, {
      hops: 0,
      tokensIn: null,
      tokensOut: null,
      stepsReportingTokens: 0,
    })
    assert.equal(
      readFileSync(ledgerFile(dir), 'utf8'),
      before,
      'a read-only status must not rewrite a legacy record',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P2 hops counts one per dispatch, initial dispatch included, extra turns excluded', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-orch-hops-'))
  try {
    initGitRepo(dir)
    const ledger = createStepLedgerTool(dir)
    let promptCalls = 0
    const sessionDomain = fakeSessionDomain({
      prompt: async () => {
        promptCalls += 1
        if (promptCalls === 2) {
          await ledger.execute(
            { action: 'record_mutation', stepKey: 'hops-1', files: ['app.ts'] },
            { directory: dir },
          )
          await ledger.execute(
            {
              action: 'record_verification',
              stepKey: 'hops-1',
              command: 'node --test',
              exitCode: 0,
            },
            { directory: dir },
          )
          await ledger.execute({ action: 'complete_step', stepKey: 'hops-1' }, { directory: dir })
        }
        return { ok: true }
      },
    })

    // One dispatch, two turns: a single hop.
    const first = await runAtomicStepSubSession({
      sessionDomain: sessionDomain as never,
      cwd: dir,
      stepKey: 'hops-1',
      objective: 'Distance accounting',
      agent: 'hermes',
      maxTurns: 2,
    })
    assert.equal(first.turnsUsed, 2)
    assert.equal(readStepLedger(dir).steps['hops-1']?.hops, 1)

    // A second dispatch of the same step is a second hop.
    await runAtomicStepSubSession({
      sessionDomain: sessionDomain as never,
      cwd: dir,
      stepKey: 'hops-1',
      objective: 'Distance accounting',
      agent: 'hermes',
      maxTurns: 1,
    })
    assert.equal(readStepLedger(dir).steps['hops-1']?.hops, 2)

    const status = await call(ledger, { action: 'status' })
    assert.deepEqual(
      (status.orchestration as Json).hops,
      2,
      'status must roll the hops up across steps',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P2 null tokens survive a round-trip and are never coerced to zero', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-orch-null-'))
  try {
    initGitRepo(dir)
    updateStepLedger(dir, (store) => {
      store.steps['null-1'] = {
        stepKey: 'null-1',
        objective: 'unknown usage',
        agent: 'hermes',
        state: 'in_progress',
        mutatedFiles: [],
        lastMutationAt: null,
        lastVerifiedAt: null,
        hops: 1,
        tokensIn: null,
        tokensOut: null,
        updatedAt: new Date().toISOString(),
      }
    })

    const entry = readStepLedger(dir).steps['null-1']
    assert.equal(entry?.hops, 1)
    assert.equal(entry?.tokensIn, null)
    assert.equal(entry?.tokensOut, null)

    const onDisk = JSON.parse(readFileSync(ledgerFile(dir), 'utf8')) as {
      steps: Record<string, Json>
    }
    assert.equal(onDisk.steps['null-1']?.tokensIn, null)
    assert.notEqual(onDisk.steps['null-1']?.tokensIn, 0)

    const status = await call(createStepLedgerTool(dir), { action: 'status' })
    assert.deepEqual(status.orchestration, {
      hops: 1,
      tokensIn: null,
      tokensOut: null,
      stepsReportingTokens: 0,
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P2 reported host usage reaches the ledger and round-trips as numbers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-orch-tokens-'))
  try {
    initGitRepo(dir)
    const sessionDomain = fakeSessionDomain({
      messages: async () => [
        { tokens: { input: 120, output: 30 } },
        // SDK-shaped nesting: usage lives under `info`.
        { info: { tokens: { input: 80, output: 20 } } },
        // A message with no reported usage contributes nothing (not zero).
        { role: 'user' },
      ],
    })

    const res = await runAtomicStepSubSession({
      sessionDomain: sessionDomain as never,
      cwd: dir,
      stepKey: 'tokens-1',
      objective: 'Measured dispatch',
      agent: 'hermes',
    })
    assert.equal(res.tokensIn, 200)
    assert.equal(res.tokensOut, 50)

    const entry = readStepLedger(dir).steps['tokens-1']
    assert.equal(entry?.hops, 1)
    assert.equal(entry?.tokensIn, 200)
    assert.equal(entry?.tokensOut, 50)

    const status = await call(createStepLedgerTool(dir), { action: 'status' })
    assert.deepEqual(status.orchestration, {
      hops: 1,
      tokensIn: 200,
      tokensOut: 50,
      stepsReportingTokens: 1,
    })

    // An unreporting dispatch records the absence EXPLICITLY as `null` — never
    // as a missing key (which a reader cannot distinguish from "never
    // dispatched") and never as a fabricated `0`, which would read as "free".
    const silentDomain = fakeSessionDomain({ messages: async () => [{ role: 'assistant' }] })
    await runAtomicStepSubSession({
      sessionDomain: silentDomain as never,
      cwd: dir,
      stepKey: 'tokens-2',
      objective: 'Unmeasured dispatch',
      agent: 'hermes',
    })
    const silent = readStepLedger(dir).steps['tokens-2']
    assert.equal(silent?.hops, 1)
    assert.equal(silent?.tokensIn, null)
    assert.equal(silent?.tokensOut, null)
    const silentOnDisk = JSON.parse(readFileSync(ledgerFile(dir), 'utf8')) as {
      steps: Record<string, Json>
    }
    assert.ok(
      Object.hasOwn(silentOnDisk.steps['tokens-2'] ?? {}, 'tokensIn'),
      'an unreported figure must be written as null, not omitted',
    )

    // Mixed reporting: the first dispatch reported 200/50, this silent
    // re-dispatch must not leave those numbers looking current.
    await runAtomicStepSubSession({
      sessionDomain: silentDomain as never,
      cwd: dir,
      stepKey: 'tokens-1',
      objective: 'Measured dispatch, re-run silently',
      agent: 'hermes',
    })
    const stale = readStepLedger(dir).steps['tokens-1']
    assert.equal(stale?.hops, 2, 'the re-dispatch is a second worker dispatch')
    assert.equal(stale?.tokensIn, null, 'a silent re-dispatch must not keep stale input tokens')
    assert.equal(stale?.tokensOut, null, 'a silent re-dispatch must not keep stale output tokens')

    const afterMixed = await call(createStepLedgerTool(dir), { action: 'status' })
    assert.deepEqual(afterMixed.orchestration, {
      hops: 3,
      tokensIn: null,
      tokensOut: null,
      stepsReportingTokens: 0,
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P2 hops survive a reload and a rollback, counting worker dispatches only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-orch-rollback-'))
  try {
    initGitRepo(dir)
    const ledger = createStepLedgerTool(dir)
    // No finish payload: the dispatch still happened, so it is still one hop.
    await runAtomicStepSubSession({
      sessionDomain: fakeSessionDomain() as never,
      cwd: dir,
      stepKey: 'rb-1',
      objective: 'Rollback accounting',
      agent: 'hermes',
    })
    assert.equal(readStepLedger(dir).steps['rb-1']?.hops, 1)

    // Reload path: a read-only `status` and a load-mutate-save round trip must
    // neither duplicate the count nor drop it.
    const status = await call(ledger, { action: 'status' })
    assert.equal((status.steps as Json[])[0]?.hops, 1)
    await call(ledger, { action: 'record_mutation', stepKey: 'rb-1', files: ['app.ts'] })
    assert.equal(
      readStepLedger(dir).steps['rb-1']?.hops,
      1,
      'a reload must not double-count the dispatch',
    )

    // Rollback path: it rewrites `state`, never the instrumentation. The
    // dispatch is a historical fact and the count must survive the restore.
    const rolled = await call(ledger, { action: 'rollback_step', stepKey: 'rb-1' })
    assert.equal(rolled.ok, true)
    assert.equal((rolled.step as Json).state, 'rolled_back')
    assert.equal(
      readStepLedger(dir).steps['rb-1']?.hops,
      1,
      'a rollback must not forget the dispatch',
    )

    // Re-dispatching after the rollback is exactly the second hop.
    await runAtomicStepSubSession({
      sessionDomain: fakeSessionDomain() as never,
      cwd: dir,
      stepKey: 'rb-1',
      objective: 'Rollback accounting',
      agent: 'hermes',
    })
    assert.equal(readStepLedger(dir).steps['rb-1']?.hops, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
