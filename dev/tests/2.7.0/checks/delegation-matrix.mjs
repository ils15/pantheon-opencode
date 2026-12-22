/**
 * delegation-matrix — 2.7.0 caller/target matrix and host-floor behavior.
 *
 * Positive: Pantheon callers cannot reach host built-ins (`general`,
 * `explore`), `brontes → apollo` and `zeus → themis` are allowed, ordinary
 * actions pass through, and an absent host version loads while reporting
 * `hostVersion: null` with no `host-version` reason.
 *
 * Negative controls (scratch only): a policy copy that passes non-Pantheon
 * targets through must lose the `general` denial, and a guard copy that
 * hard-fails on an unknown host version must lose the unverifiable result.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  createEnforcementGuard,
  isDelegationAllowed,
} from '../../../../src/pantheon/delegation-enforce.ts'
import {
  evaluateV2Delegation,
  isCallerAllowedToTarget,
} from '../../../../src/pantheon/delegation-policy.ts'
import {
  assertSupportedPantheonInstall,
  inspectPantheonInstall,
  MIN_SUPPORTED_HOST_VERSION,
} from '../../../../src/pantheon/install-guard.mjs'

function writeScratchCopy(repoRoot, targetDir, name, mutate) {
  const source = readFileSync(join(repoRoot, 'src', 'pantheon', name), 'utf8')
  const text = mutate(source)
  const target = join(targetDir, name)
  writeFileSync(target, text)
  return pathToFileURL(target).href
}

export async function run(ctx) {
  const mutantRoot = mkdtempSync(join(ctx.scratchBase, 'pantheon-acceptance-delegation-'))
  try {
    // ── positive: matrix denials ─────────────────────────────────────────
    ctx.record.assertion('zeus cannot reach host built-ins general/explore', () => {
      for (const target of ['general', 'explore']) {
        // Denied host built-ins are denied by the raw predicate for every
        // caller, zeus included (v2.8 PR8); the policy and runtime layers
        // independently deny them as well.
        assert.equal(isCallerAllowedToTarget('zeus', target), false, target)
        assert.equal(isDelegationAllowed('zeus', target), false, target)
        assert.equal(
          evaluateV2Delegation(
            { action: 'subagent', agent: 'zeus', resources: [target] },
            undefined,
          ),
          'deny',
          target,
        )
      }
    })

    ctx.record.assertion('brontes → apollo and zeus → themis are allowed', () => {
      assert.equal(isCallerAllowedToTarget('brontes', 'apollo'), true)
      assert.equal(isDelegationAllowed('brontes', 'apollo'), true)
      assert.equal(isCallerAllowedToTarget('zeus', 'themis'), true)
      assert.equal(isDelegationAllowed('zeus', 'themis'), true)
    })

    ctx.record.assertion('a Pantheon target without a captured tool origin is denied', () => {
      assert.equal(
        evaluateV2Delegation(
          { action: 'subagent', agent: 'zeus', resources: ['themis'] },
          undefined,
        ),
        'deny',
      )
    })

    ctx.record.assertion('athena → apollo yes, athena → demeter no, iris → anything no', () => {
      assert.equal(isCallerAllowedToTarget('athena', 'apollo'), true)
      assert.equal(isCallerAllowedToTarget('athena', 'demeter'), false)
      assert.equal(isDelegationAllowed('athena', 'demeter'), false)
      assert.equal(isCallerAllowedToTarget('iris', 'themis'), false)
      assert.equal(isDelegationAllowed('iris', 'themis'), false)
    })

    ctx.record.assertion('host permission globs can only narrow the matrix', () => {
      const denyAll = { task: { '*': 'deny' } }
      assert.equal(isDelegationAllowed('zeus', 'themis', denyAll), false)
      assert.equal(isDelegationAllowed('brontes', 'apollo', denyAll), false)
    })

    ctx.record.assertion('non-delegation actions pass through to host permissions', () => {
      assert.equal(
        evaluateV2Delegation({ action: 'read', resources: ['src/app.ts'] }, undefined),
        'passthrough',
      )
      assert.equal(
        evaluateV2Delegation({ action: 'grep', resources: ['x'] }, undefined),
        'passthrough',
      )
    })

    ctx.record.assertion('v2.6.0 depth-2 child cannot delegate even on an allowed edge', () => {
      assert.equal(
        evaluateV2Delegation(
          {
            sessionID: 'grandchild',
            action: 'subagent',
            resources: ['apollo'],
            agent: 'zeus',
            source: { type: 'tool', messageID: 'm-1', id: 'c-1' },
          },
          { id: 'grandchild', parentID: 'depth-1-session' },
          undefined,
          {
            sessionID: 'grandchild',
            messageID: 'm-1',
            callID: 'c-1',
            caller: 'zeus',
            target: 'apollo',
          },
        ),
        'deny',
      )
      for (const target of ['general', 'explore']) {
        assert.equal(
          evaluateV2Delegation(
            { sessionID: 'grandchild', action: 'subagent', resources: [target], agent: 'athena' },
            { id: 'grandchild', parentID: 'depth-1-session' },
          ),
          'deny',
        )
      }
    })

    ctx.record.assertion(
      'v2.6.0 general spawning: Pantheon targets denied, native passthrough',
      () => {
        assert.equal(
          evaluateV2Delegation(
            {
              sessionID: 'general-root',
              action: 'subagent',
              resources: ['apollo'],
              agent: 'general',
              source: { type: 'tool', messageID: 'm-2', id: 'c-2' },
            },
            { id: 'general-root' },
            undefined,
            {
              sessionID: 'general-root',
              messageID: 'm-2',
              callID: 'c-2',
              caller: 'general',
              target: 'apollo',
            },
          ),
          'deny',
        )
        for (const target of ['general', 'explore']) {
          assert.equal(
            evaluateV2Delegation(
              {
                sessionID: 'general-root',
                action: 'subagent',
                resources: [target],
                agent: 'general',
              },
              { id: 'general-root' },
            ),
            'passthrough',
          )
        }
      },
    )

    ctx.record.assertion('subagent_join presence does not change admission', () => {
      assert.equal(
        evaluateV2Delegation(
          {
            sessionID: 'root',
            action: 'subagent',
            resources: [{ target: 'apollo', subagent_join: true }],
            agent: 'zeus',
            subagent_join: true,
            source: { type: 'tool', messageID: 'm-3', id: 'c-3' },
          },
          { id: 'root' },
          undefined,
          {
            sessionID: 'root',
            messageID: 'm-3',
            callID: 'c-3',
            caller: 'zeus',
            target: 'apollo',
          },
        ),
        'allow',
      )
    })

    await ctx.record.assertionAsync(
      'v2.6.0 native subagent tool is denied for a read-only session',
      async () => {
        const guard = createEnforcementGuard({
          getReadOnlySessions: () => new Set(['ro-session']),
        })
        await assert.rejects(
          guard({ tool: 'subagent', sessionID: 'ro-session', callID: 'c-ro' }),
          /READ-ONLY/,
        )
      },
    )

    // ── positive: host-version floor ─────────────────────────────────────
    ctx.record.assertion('an absent host version loads and reports hostVersion null', () => {
      const detected = inspectPantheonInstall({ packageRoot: ctx.repoRoot })
      assert.equal(detected.ok, true)
      assert.equal(detected.hostVersion, null)
      assert.deepEqual(detected.reasons, [])
    })

    ctx.record.assertion('a supported host version reports ok', () => {
      const detected = inspectPantheonInstall({
        packageRoot: ctx.repoRoot,
        hostVersion: MIN_SUPPORTED_HOST_VERSION,
      })
      assert.equal(detected.ok, true)
      assert.equal(detected.hostVersion, MIN_SUPPORTED_HOST_VERSION)
      assert.equal(detected.reasons.includes('host-version'), false)
    })

    ctx.record.assertion('a below-floor host is reported and refuses to load', () => {
      const detected = inspectPantheonInstall({ packageRoot: ctx.repoRoot, hostVersion: '1.9.0' })
      assert.equal(detected.ok, false)
      assert.equal(detected.hostVersion, '1.9.0')
      assert.ok(detected.reasons.includes('host-version'))
      assert.throws(
        () => assertSupportedPantheonInstall({ packageRoot: ctx.repoRoot, hostVersion: '1.9.0' }),
        new RegExp(`OpenCode >= ${MIN_SUPPORTED_HOST_VERSION} required`),
      )
    })

    // ── scratch mutants ──────────────────────────────────────────────────
    let policyMutant
    let guardMutant
    await ctx.record.assertionAsync('scratch delegation mutants load', async () => {
      // The policy imports it, so the scratch copy needs it too.
      writeScratchCopy(ctx.repoRoot, mutantRoot, 'agent-names.mjs', (source) => source)
      const policyUrl = writeScratchCopy(
        ctx.repoRoot,
        mutantRoot,
        'delegation-policy.ts',
        (source) => {
          const from = "    if (caller !== undefined && PANTHEON_AGENTS.has(caller)) return 'deny'"
          if (!source.includes(from)) throw new Error('non-Pantheon decision site not found')
          return source.replace(from, "    return 'passthrough'")
        },
      )
      const guardUrl = writeScratchCopy(ctx.repoRoot, mutantRoot, 'install-guard.mjs', (source) => {
        const from =
          '  const hostUnsupported =\n' +
          '    hostVersion !== undefined &&\n' +
          '    isBelowSupportedPantheonVersion(hostVersion, MIN_SUPPORTED_HOST_VERSION)'
        const to =
          '  const hostUnsupported =\n' +
          '    hostVersion === undefined ||\n' +
          '    isBelowSupportedPantheonVersion(hostVersion, MIN_SUPPORTED_HOST_VERSION)'
        if (!source.includes(from)) throw new Error('host-version gate not found')
        return source.replace(from, to)
      })
      policyMutant = await import(policyUrl)
      guardMutant = await import(guardUrl)
    })

    ctx.record.control(
      'scratch policy passes non-Pantheon targets through',
      () => {
        assert.equal(typeof policyMutant?.evaluateV2Delegation, 'function', 'mutant did not load')
        assert.equal(
          policyMutant.evaluateV2Delegation(
            { action: 'subagent', agent: 'zeus', resources: ['general'] },
            undefined,
          ),
          'deny',
        )
      },
      /'passthrough'/,
    )

    ctx.record.control(
      'scratch guard hard-fails on an unknown host version',
      () => {
        assert.equal(typeof guardMutant?.inspectPantheonInstall, 'function', 'mutant did not load')
        const detected = guardMutant.inspectPantheonInstall({ packageRoot: ctx.repoRoot })
        assert.equal(detected.ok, true)
        assert.equal(detected.hostVersion, null)
        assert.deepEqual(detected.reasons, [])
      },
      /false !== true/,
    )
  } finally {
    rmSync(mutantRoot, { recursive: true, force: true })
  }
}
