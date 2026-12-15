/**
 * ledger-instrumentation — 2.7.0 `hops` / `tokensIn` / `tokensOut`.
 *
 * Positive: the real runner records one hop per dispatch (initial included),
 * extra turns add nothing, unreported host usage stays `null`, and a legacy
 * record stays byte-identical through a read-only `status`.
 *
 * Negative controls (scratch only): a copy of `step-runner.ts` that counts
 * turns instead of dispatches must fail the hop assertion, and a copy that
 * coerces missing tokens to `0` must fail the honesty assertion.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { createStepLedgerTool, readStepLedger } from '../../../../src/pantheon/step-ledger.ts'
import { runAtomicStepSubSession } from '../../../../src/pantheon/step-runner.ts'

const LEDGER_PATH = join('.pantheon', 'ledger', 'step-ledger.json')

function ledgerFile(dir) {
  return join(dir, LEDGER_PATH)
}

function initGitRepo(dir) {
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'test@pantheon.dev'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Pantheon Acceptance'], { cwd: dir })
  writeFileSync(join(dir, 'app.ts'), 'export const version = 1\n')
  execFileSync('git', ['add', 'app.ts'], { cwd: dir })
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
}

/** Fake host session domain; completion happens on a chosen prompt turn. */
function makeDomain(dir, stepKey, { completeOnTurn, messages } = {}) {
  const ledger = createStepLedgerTool(dir)
  let calls = 0
  return {
    create: async () => ({ id: `ses_${stepKey}` }),
    prompt: async () => {
      calls += 1
      if (calls === completeOnTurn) {
        await ledger.execute(
          { action: 'record_mutation', stepKey, files: ['app.ts'] },
          { directory: dir },
        )
        await ledger.execute(
          {
            action: 'record_verification',
            stepKey,
            command: 'node --test tests/app.test.mjs',
            exitCode: 0,
          },
          { directory: dir },
        )
        await ledger.execute({ action: 'complete_step', stepKey }, { directory: dir })
      }
      return { ok: true }
    },
    wait: async () => ({ status: 'completed' }),
    remove: async () => {},
    ...(messages === undefined ? {} : { messages }),
  }
}

async function hopsScenario(run, dir) {
  initGitRepo(dir)
  await run({
    sessionDomain: makeDomain(dir, 'hops-1', { completeOnTurn: 2 }),
    cwd: dir,
    stepKey: 'hops-1',
    objective: 'Distance accounting',
    agent: 'hermes',
    maxTurns: 2,
  })
  const afterFirstDispatch = readStepLedger(dir).steps['hops-1']?.hops
  await run({
    sessionDomain: makeDomain(dir, 'hops-1'),
    cwd: dir,
    stepKey: 'hops-1',
    objective: 'Distance accounting',
    agent: 'hermes',
    maxTurns: 1,
  })
  return { afterFirstDispatch, afterSecondDispatch: readStepLedger(dir).steps['hops-1']?.hops }
}

async function tokensScenario(run, dir) {
  initGitRepo(dir)
  await run({
    sessionDomain: makeDomain(dir, 'tokens-1', {
      completeOnTurn: 1,
      messages: async () => [],
    }),
    cwd: dir,
    stepKey: 'tokens-1',
    objective: 'Unknown usage',
    agent: 'hermes',
    maxTurns: 1,
  })
  const status = await call(createStepLedgerTool(dir), { action: 'status' })
  return { entry: readStepLedger(dir).steps['tokens-1'], orchestration: status.orchestration }
}

async function call(tool, input, context = {}) {
  const result = await tool.execute(input, context)
  return JSON.parse(result.output)
}

/** Copy `step-runner.ts` into scratch and rewrite only its local imports. */
function writeScratchRunner(repoRoot, targetFile, mutate) {
  const source = readFileSync(join(repoRoot, 'src', 'pantheon', 'step-runner.ts'), 'utf8')
  const absolute = (name) => pathToFileURL(join(repoRoot, 'src', 'pantheon', name)).href
  let text = source
    .replace("from './bus.ts'", `from '${absolute('bus.ts')}'`)
    .replace("from './cockpit-events.ts'", `from '${absolute('cockpit-events.ts')}'`)
    .replace("from './git-checkpoint.ts'", `from '${absolute('git-checkpoint.ts')}'`)
    .replace("from './otel-exporter.ts'", `from '${absolute('otel-exporter.ts')}'`)
    .replace("from './step-ledger.ts'", `from '${absolute('step-ledger.ts')}'`)
    .replace("from './tool-context.ts'", `from '${absolute('tool-context.ts')}'`)
  text = mutate(text)
  writeFileSync(targetFile, text)
  return pathToFileURL(targetFile).href
}

export async function run(ctx) {
  const dir = mkdtempSync(join(ctx.scratchBase, 'pantheon-acceptance-ledger-'))
  const mutantRoot = mkdtempSync(join(ctx.scratchBase, 'pantheon-acceptance-ledger-mutant-'))
  const legacyDir = mkdtempSync(join(ctx.scratchBase, 'pantheon-acceptance-ledger-legacy-'))
  try {
    // ── positive: real runner ────────────────────────────────────────────
    const hops = await hopsScenario(runAtomicStepSubSession, dir)
    ctx.record.assertion(
      'one dispatch with two turns records hops=1; a second dispatch records hops=2',
      () => {
        assert.equal(hops.afterFirstDispatch, 1)
        assert.equal(hops.afterSecondDispatch, 2)
      },
    )

    const status = await call(createStepLedgerTool(dir), { action: 'status' })
    ctx.record.assertion('status rolls hops up in orchestration', () => {
      assert.equal(status.orchestration.hops, 2)
      assert.equal(typeof status.orchestration.stepsReportingTokens, 'number')
    })

    const quietDir = mkdtempSync(join(ctx.scratchBase, 'pantheon-acceptance-ledger-quiet-'))
    try {
      const quiet = await tokensScenario(runAtomicStepSubSession, quietDir)
      ctx.record.assertion('unreported host usage stays null, never 0', () => {
        // Strict on-disk assertion: the ledger entry must carry explicit
        // nulls. `?? null` would also pass when the keys are absent.
        assert.equal(quiet.entry?.tokensIn, null)
        assert.equal(quiet.entry?.tokensOut, null)
        assert.ok(Object.hasOwn(quiet.entry ?? {}, 'tokensIn'), 'tokensIn key must be on disk')
        assert.ok(Object.hasOwn(quiet.entry ?? {}, 'tokensOut'), 'tokensOut key must be on disk')
        assert.equal(quiet.orchestration.tokensIn, null)
        assert.equal(quiet.orchestration.tokensOut, null)
        assert.equal(quiet.orchestration.stepsReportingTokens, 0)
      })
    } finally {
      rmSync(quietDir, { recursive: true, force: true })
    }

    // ── positive: legacy record ──────────────────────────────────────────
    initGitRepo(legacyDir)
    mkdirSync(join(legacyDir, '.pantheon', 'ledger'), { recursive: true })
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
    writeFileSync(ledgerFile(legacyDir), `${JSON.stringify(legacy, null, 2)}\n`)
    const before = readFileSync(ledgerFile(legacyDir), 'utf8')
    const legacyStatus = await call(createStepLedgerTool(legacyDir), { action: 'status' })
    ctx.record.assertion('legacy record without fields parses and status never rewrites it', () => {
      assert.equal(legacyStatus.ok, true)
      assert.equal(legacyStatus.steps[0]?.stepKey, 'legacy-1')
      assert.equal(legacyStatus.steps[0]?.hops, undefined)
      assert.deepEqual(legacyStatus.orchestration, {
        hops: 0,
        tokensIn: null,
        tokensOut: null,
        stepsReportingTokens: 0,
      })
      assert.equal(readFileSync(ledgerFile(legacyDir), 'utf8'), before)
    })

    // ── scratch mutants ──────────────────────────────────────────────────
    let hopsMutant
    let tokensMutant
    await ctx.record.assertionAsync('scratch step-runner mutants load', async () => {
      const hopsFile = join(mutantRoot, 'step-runner-hops.ts')
      const hopsUrl = writeScratchRunner(ctx.repoRoot, hopsFile, (text) => {
        const from =
          '    countStepDelegationHop(ledgerRoot, stepKey)\n' +
          '    for (let turn = 1; turn <= maxTurns; turn += 1) {'
        const to =
          '    for (let turn = 1; turn <= maxTurns; turn += 1) {\n' +
          '      countStepDelegationHop(ledgerRoot, stepKey)'
        if (!text.includes(from)) throw new Error('hop call site not found in step-runner.ts')
        return text.replace(from, to)
      })
      const tokensFile = join(mutantRoot, 'step-runner-tokens.ts')
      const tokensUrl = writeScratchRunner(ctx.repoRoot, tokensFile, (text) => {
        // Built against the CURRENT `persistStepTokenUsage` body: unreported
        // usage is written as explicit null. The mutant coerces it to 0.
        const from =
          '  updateStepLedger(ledgerRoot, (store) => {\n' +
          '    const entry = store.steps[stepKey]\n' +
          '    if (!entry) return\n' +
          '    entry.tokensIn = usage?.input ?? null\n' +
          '    entry.tokensOut = usage?.output ?? null\n' +
          '  })'
        const to =
          '  updateStepLedger(ledgerRoot, (store) => {\n' +
          '    const entry = store.steps[stepKey]\n' +
          '    if (!entry) return\n' +
          '    entry.tokensIn = usage?.input ?? 0\n' +
          '    entry.tokensOut = usage?.output ?? 0\n' +
          '  })'
        if (!text.includes(from)) throw new Error('usage persistence not found in step-runner.ts')
        return text.replace(from, to)
      })
      hopsMutant = (await import(hopsUrl)).runAtomicStepSubSession
      tokensMutant = (await import(tokensUrl)).runAtomicStepSubSession
    })

    await ctx.record.controlAsync(
      'scratch hops counts turns instead of dispatches',
      async () => {
        assert.equal(typeof hopsMutant, 'function', 'scratch mutant did not load')
        const mutantDir = mkdtempSync(join(ctx.scratchBase, 'pantheon-acceptance-ledger-hops-red-'))
        try {
          const mutantHops = await hopsScenario(hopsMutant, mutantDir)
          assert.equal(mutantHops.afterFirstDispatch, 1)
        } finally {
          rmSync(mutantDir, { recursive: true, force: true })
        }
      },
      /2 !== 1/,
    )

    await ctx.record.controlAsync(
      'scratch tokens coerces missing usage to 0',
      async () => {
        assert.equal(typeof tokensMutant, 'function', 'scratch mutant did not load')
        const mutantDir = mkdtempSync(
          join(ctx.scratchBase, 'pantheon-acceptance-ledger-tokens-red-'),
        )
        try {
          const mutant = await tokensScenario(tokensMutant, mutantDir)
          assert.equal(mutant.entry?.tokensIn, null)
          assert.equal(mutant.entry?.tokensOut, null)
        } finally {
          rmSync(mutantDir, { recursive: true, force: true })
        }
      },
      /0 !== null/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(mutantRoot, { recursive: true, force: true })
    rmSync(legacyDir, { recursive: true, force: true })
  }
}
