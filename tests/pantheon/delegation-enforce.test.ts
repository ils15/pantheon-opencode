/**
 * Tests for Read-Only Enforcement (Phase 4) — delegation-enforce.ts.
 *
 * Throw matrix for the `tool.execute.before` guard:
 *   - read-only session (registered directly via `readOnlyRegistry`):
 *     edit | write | bash | task → guard THROWS with an actionable message
 *   - non-read-only session: same tools → allowed
 *   - unknown session: default policy ALLOWS (normal agent work must not break)
 *   - non-blocked tools (read/grep/glob) in read-only session → allowed
 *
 * The legacy delegate toolset that populated `readOnlyRegistry` was removed in
 * favour of native `task()`; the registry is now populated by the plugin's
 * `chat.params` hook via `syncReadOnlySession` (apollo/gaia — the read-only
 * agents from routing.yml) and pruned on `session.deleted`.
 *
 * Run with: npx tsx tests/pantheon/delegation-enforce.test.ts
 */
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'

import { load } from 'js-yaml'

import {
  createEnforcementGuard,
  DEFAULT_BLOCKED_TOOLS,
  isDelegationAllowed,
  isReadOnlyAgent,
  READ_ONLY_AGENTS,
  ReadOnlySessionRegistry,
  readOnlyRegistry,
  SessionHierarchyRegistry,
  syncReadOnlySession,
  type ToolExecuteBeforeHandler,
  ZEUS_DENIED_CODE_ROOTS,
  ZEUS_READ_DENY_PATTERNS,
  zeusReadGuard,
} from '../../src/pantheon/delegation-enforce.ts'

// ─── Harness ───────────────────────────────────────────────────────────

const results: { name: string; passed: boolean; error?: string }[] = []

async function testAsync(name: string, fn: () => Promise<void>) {
  try {
    await fn()
    results.push({ name, passed: true })
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    results.push({ name, passed: false, error: msg })
  }
}

function makeGuard(): ToolExecuteBeforeHandler {
  return createEnforcementGuard({ getReadOnlySessions: () => readOnlyRegistry.sessionIDs() })
}

/** Invoke the guard, returning the thrown error or null when allowed. */
async function runGuard(
  guard: ToolExecuteBeforeHandler,
  tool: string,
  sessionID: string,
): Promise<Error | null> {
  try {
    await guard({ tool, sessionID, callID: `call-${tool}-${sessionID}` })
    return null
  } catch (e: unknown) {
    return e instanceof Error ? e : new Error(String(e))
  }
}

// ═══════════════════════════════════════════════════════════════════════

async function main() {
  await testAsync(
    'throw matrix: edit|write|bash|task THROW for a registered read-only session, with why + what-to-do message',
    async () => {
      readOnlyRegistry.clear()
      readOnlyRegistry.register('ses_ro', { agent: 'apollo' })
      const guard = makeGuard()

      for (const tool of DEFAULT_BLOCKED_TOOLS) {
        const err = await runGuard(guard, tool, 'ses_ro')
        assert.ok(err, `tool "${tool}" must be denied in a read-only session`)
        assert.match(err?.message, /read-only/i, `message must explain WHY (${tool})`)
        assert.match(
          err?.message,
          /task|dispatch|delegate/i,
          `message must say WHAT TO DO INSTEAD (${tool})`,
        )
      }
      assert.equal(DEFAULT_BLOCKED_TOOLS.has('task'), true, 'task must be blocked (depth-2)')
    },
  )

  await testAsync('non-read-only session: same tools are allowed (no throw)', async () => {
    readOnlyRegistry.clear()
    readOnlyRegistry.register('ses_ro', { agent: 'apollo' })
    const guard = makeGuard()
    for (const tool of DEFAULT_BLOCKED_TOOLS) {
      const err = await runGuard(guard, tool, 'ses_rw')
      assert.equal(err, null, `tool "${tool}" must be allowed for a non-read-only session`)
    }
  })

  await testAsync(
    'unknown session: default policy ALLOWS (normal agent work is never blocked)',
    async () => {
      readOnlyRegistry.clear()
      const guard = makeGuard()
      for (const tool of DEFAULT_BLOCKED_TOOLS) {
        const err = await runGuard(guard, tool, 'ses_unknown')
        assert.equal(
          err,
          null,
          `tool "${tool}" must be allowed for an unregistered session (safe default)`,
        )
      }
    },
  )

  await testAsync(
    'non-blocked tools (read/grep/glob) stay allowed in read-only sessions',
    async () => {
      readOnlyRegistry.clear()
      readOnlyRegistry.register('ses_ro', { agent: 'apollo' })
      const guard = makeGuard()
      for (const tool of ['read', 'grep', 'glob', 'webfetch']) {
        const err = await runGuard(guard, tool, 'ses_ro')
        assert.equal(err, null, `read-only agent must still be able to call "${tool}"`)
      }
    },
  )

  await testAsync(
    'registry: unregister + clear remove sessions (test hygiene / dynamic revocation)',
    async () => {
      readOnlyRegistry.clear()
      readOnlyRegistry.register('ses_a', { agent: 'apollo' })
      readOnlyRegistry.register('ses_b', { agent: 'apollo' })
      assert.equal(readOnlyRegistry.has('ses_a'), true)
      assert.equal(readOnlyRegistry.sessionIDs().size, 2)

      readOnlyRegistry.unregister('ses_a')
      assert.equal(readOnlyRegistry.has('ses_a'), false)
      assert.equal(readOnlyRegistry.has('ses_b'), true)

      readOnlyRegistry.clear()
      assert.equal(readOnlyRegistry.sessionIDs().size, 0)
    },
  )

  // ═══════════════════════════════════════════════════════════════════════
  // Zeus Read Guard Tests
  // ═══════════════════════════════════════════════════════════════════════

  await testAsync('zeus read guard: Zeus + read src/index.ts → denied', async () => {
    const err = (() => zeusReadGuard('read', { filePath: 'src/index.ts' }, 'zeus')) as () => void
    assert.throws(err, /delegate to @apollo/, 'Zeus must not read src/ files')
  })

  await testAsync(
    'zeus read guard: Zeus + read README.md → allowed (markdown exception)',
    async () => {
      zeusReadGuard('read', { filePath: 'README.md' }, 'zeus')
    },
  )

  await testAsync(
    'zeus read guard: Zeus + read .pantheon/memory.md → allowed (.pantheon/ exception)',
    async () => {
      zeusReadGuard('read', { filePath: '.pantheon/memory.md' }, 'zeus')
    },
  )

  await testAsync('zeus read guard: Zeus + glob src/**/*.ts → denied', async () => {
    const err = () => zeusReadGuard('glob', { pattern: 'src/**/*.ts' }, 'zeus')
    assert.throws(err, /delegate to @apollo/, 'Zeus must not glob src/ patterns')
  })

  await testAsync('zeus read guard: Zeus + grep "pattern" src/ → denied', async () => {
    const err = () => zeusReadGuard('grep', { pattern: 'src/foo' }, 'zeus')
    assert.throws(err, /delegate to @apollo/, 'Zeus must not grep in src/')
  })

  await testAsync(
    'zeus read guard: Non-Zeus + read src/index.ts → allowed (no change)',
    async () => {
      zeusReadGuard('read', { filePath: 'src/index.ts' }, 'brontes')
      zeusReadGuard('read', { filePath: 'src/index.ts' }, 'apollo')
      zeusReadGuard('read', { filePath: 'src/index.ts' }, undefined)
    },
  )

  await testAsync('zeus read guard: Zeus + read tests/test.ts → denied', async () => {
    const err = () => zeusReadGuard('read', { filePath: 'tests/test.ts' }, 'zeus')
    assert.throws(err, /delegate to @apollo/, 'Zeus must not read tests/')
  })

  await testAsync(
    'zeus read guard: Zeus + read memories/fact.md → allowed (memories/ exception)',
    async () => {
      zeusReadGuard('read', { filePath: 'memories/fact.md' }, 'zeus')
    },
  )

  await testAsync('zeus read guard: Zeus + read scripts/deploy.sh → denied', async () => {
    const err = () => zeusReadGuard('read', { filePath: 'scripts/deploy.sh' }, 'zeus')
    assert.throws(err, /delegate to @apollo/, 'Zeus must not read scripts/')
  })

  await testAsync(
    'zeus read guard: Zeus + non-read tool (edit) on src/ → allowed (guard only covers read/glob/grep)',
    async () => {
      zeusReadGuard('edit', { filePath: 'src/index.ts' }, 'zeus')
    },
  )

  // ─── Path-form bypasses (review round 2) ───────────────────────────────
  // The patterns are anchored on `/`, so these spellings of the same source
  // path used to pass. Normalizing them is a TIGHTENING: it can only deny more.

  await testAsync(
    'zeus read guard: `./src/index.ts` is the same source path → denied',
    async () => {
      assert.throws(
        () => zeusReadGuard('read', { filePath: './src/index.ts' }, 'zeus'),
        /delegate to @apollo/,
      )
    },
  )

  await testAsync('zeus read guard: Windows separators (`src\\\\x`) → denied', async () => {
    assert.throws(
      () => zeusReadGuard('read', { filePath: 'src\\plugin.ts' }, 'zeus'),
      /delegate to @apollo/,
    )
    assert.throws(
      () => zeusReadGuard('read', { filePath: 'tests\\unit.test.ts' }, 'zeus'),
      /delegate to @apollo/,
    )
  })

  await testAsync('zeus read guard: absolute path into a source tree → denied', async () => {
    assert.throws(
      () => zeusReadGuard('read', { filePath: '/home/dev/repo/src/plugin.ts' }, 'zeus'),
      /delegate to @apollo/,
    )
    assert.throws(
      () =>
        zeusReadGuard('read', { filePath: '/home/dev/repo/scripts/hooks/scan-secrets.sh' }, 'zeus'),
      /delegate to @apollo/,
    )
  })

  await testAsync(
    'zeus read guard: `grep` with `path: "src"` and a harmless pattern → denied',
    async () => {
      // Before the fix only `pattern` was inspected, so the directory arg was
      // never checked: the query looked benign while the read target was src/.
      assert.throws(
        () => zeusReadGuard('grep', { path: 'src', pattern: 'TODO' }, 'zeus'),
        /delegate to @apollo/,
      )
      assert.throws(
        () => zeusReadGuard('grep', { path: './tests', pattern: 'unused' }, 'zeus'),
        /delegate to @apollo/,
      )
    },
  )

  await testAsync('zeus read guard: a glob of a bare code root → denied', async () => {
    assert.throws(() => zeusReadGuard('glob', { pattern: 'src' }, 'zeus'), /delegate to @apollo/)
    assert.throws(
      () => zeusReadGuard('glob', { pattern: 'scripts' }, 'zeus'),
      /delegate to @apollo/,
    )
  })

  await testAsync('zeus read guard: grep query text is not treated as a path', async () => {
    const resolveRegularFile = (raw: string) => ({
      raw,
      resolved: raw,
      failed: false,
      isRegularFile: true,
      withinProject: true,
    })
    zeusReadGuard('grep', { path: 'docs/PLAN.md', pattern: 'src' }, 'zeus', resolveRegularFile)
    assert.throws(
      () =>
        zeusReadGuard('grep', { path: 'docs', pattern: 'src' }, 'zeus', (raw) => ({
          raw,
          resolved: raw,
          failed: false,
          isRegularFile: false,
          withinProject: true,
        })),
      /delegate to @apollo/,
    )
  })

  await testAsync('zeus read guard: grep denies resolver-annotated directories', async () => {
    assert.throws(
      () =>
        zeusReadGuard('grep', { path: 'docs', pattern: 'secret' }, 'zeus', (raw) => ({
          raw,
          resolved: raw,
          failed: false,
          isRegularFile: false,
          withinProject: true,
        })),
      /delegate to @apollo/,
    )
  })

  await testAsync(
    'zeus read guard: grep requires an explicit non-empty path before resolution',
    async () => {
      let resolverCalls = 0
      const resolver = (rawPath: string) => {
        resolverCalls++
        return { raw: rawPath, resolved: rawPath, failed: false }
      }
      assert.throws(
        () => zeusReadGuard('grep', { pattern: 'secret' }, 'zeus', resolver),
        /delegate to @apollo/,
      )
      assert.throws(
        () => zeusReadGuard('grep', { path: '', pattern: 'secret' }, 'zeus', resolver),
        /delegate to @apollo/,
      )
      assert.equal(resolverCalls, 0, 'invalid paths are denied before predicate or resolution')
    },
  )

  await testAsync(
    'zeus read guard: grep include is denied even with an explicit docs path',
    async () => {
      let resolverCalls = 0
      assert.throws(
        () =>
          zeusReadGuard(
            'grep',
            { path: 'docs/PLAN.md', pattern: 'secret', include: 'plugin.ts' },
            'zeus',
            () => {
              resolverCalls++
              return { raw: 'docs/PLAN.md', resolved: 'docs/PLAN.md', failed: false }
            },
          ),
        /delegate to @apollo/,
      )
      assert.equal(resolverCalls, 0, 'include is rejected before host path semantics can matter')
    },
  )

  await testAsync(
    'zeus read guard: exact docs grep path and ordinary query are allowed',
    async () => {
      assert.throws(
        () => zeusReadGuard('grep', { path: 'docs/PLAN.md', pattern: 'secret' }, 'zeus'),
        /delegate to @apollo/,
        'without resolver evidence a grep target must fail closed',
      )
      zeusReadGuard('grep', { path: 'docs/PLAN.md', pattern: 'secret' }, 'zeus', (rawPath) => ({
        raw: rawPath,
        resolved: rawPath,
        failed: false,
        isRegularFile: true,
        withinProject: true,
      }))
      assert.throws(
        () =>
          zeusReadGuard('grep', { path: '.', pattern: 'secret' }, 'zeus', (rawPath) => ({
            raw: rawPath,
            resolved: '.',
            failed: false,
            isRegularFile: false,
            withinProject: true,
          })),
        /delegate to @apollo/,
      )
      assert.throws(
        () =>
          zeusReadGuard('grep', { path: 'docs/PLAN.md', pattern: 'secret' }, 'zeus', (rawPath) => ({
            raw: rawPath,
            resolved: '',
            failed: false,
            isRegularFile: false,
            withinProject: true,
          })),
        /delegate to @apollo/,
        'an empty resolved target represents an unbounded project-root search',
      )
    },
  )

  await testAsync('zeus read guard: non-Zeus grep without a path stays unaffected', async () => {
    zeusReadGuard('grep', { pattern: 'secret' }, 'brontes', () => ({ raw: '', failed: true }))
    zeusReadGuard('grep', { path: '..', pattern: 'secret' }, 'brontes', () => ({
      raw: '..',
      failed: true,
    }))
  })

  await testAsync('zeus read guard: docs/config targets stay readable', async () => {
    zeusReadGuard('read', { filePath: 'docs/PLAN.md' }, 'zeus')
    zeusReadGuard('read', { filePath: 'pantheon.schema.json' }, 'zeus')
    zeusReadGuard('glob', { pattern: 'docs/PLAN.md' }, 'zeus')
    zeusReadGuard('grep', { path: 'docs/PLAN.md', pattern: 'delegation' }, 'zeus', (raw) => ({
      raw,
      resolved: raw,
      failed: false,
      isRegularFile: true,
      withinProject: true,
    }))
  })

  await testAsync(
    'zeus read guard: Zeus + glob non-code project metadata (*, **/package.json, docs/**) → allowed',
    async () => {
      zeusReadGuard('glob', { pattern: '*' }, 'zeus')
      zeusReadGuard('glob', { pattern: '**/package.json' }, 'zeus')
      zeusReadGuard('glob', { pattern: '*.json' }, 'zeus')
      zeusReadGuard('glob', { pattern: '*.md' }, 'zeus')
      zeusReadGuard('glob', { path: '.', pattern: '*' }, 'zeus')
      zeusReadGuard('glob', { path: '.', pattern: '**/package.json' }, 'zeus')
      zeusReadGuard('glob', { pattern: '.pantheon/**' }, 'zeus')
      zeusReadGuard('glob', { pattern: 'docs/**' }, 'zeus')
    },
  )

  await testAsync(
    'zeus read guard: Zeus + glob source code extensions and code roots → denied',
    async () => {
      assert.throws(
        () => zeusReadGuard('glob', { pattern: '**/*.ts' }, 'zeus'),
        /delegate to @apollo/,
      )
      assert.throws(() => zeusReadGuard('glob', { pattern: '*.py' }, 'zeus'), /delegate to @apollo/)
      assert.throws(
        () => zeusReadGuard('glob', { pattern: 'src/*' }, 'zeus'),
        /delegate to @apollo/,
      )
      assert.throws(
        () => zeusReadGuard('glob', { pattern: 'tests/**' }, 'zeus'),
        /delegate to @apollo/,
      )
      assert.throws(
        () => zeusReadGuard('glob', { pattern: '../**' }, 'zeus'),
        /delegate to @apollo/,
      )
      assert.throws(
        () => zeusReadGuard('glob', { path: 'src', pattern: '*' }, 'zeus'),
        /delegate to @apollo/,
      )
      assert.throws(
        () => zeusReadGuard('glob', { pattern: '.git/**' }, 'zeus'),
        /delegate to @apollo/,
      )
      assert.throws(
        () => zeusReadGuard('glob', { pattern: 'node_modules/**' }, 'zeus'),
        /delegate to @apollo/,
      )
      assert.throws(
        () => zeusReadGuard('read', { filePath: '.git/HEAD' }, 'zeus'),
        /delegate to @apollo/,
      )
      assert.throws(
        () => zeusReadGuard('read', { filePath: 'node_modules/.package-lock.json' }, 'zeus'),
        /delegate to @apollo/,
      )
    },
  )

  // ═══════════════════════════════════════════════════════════════════════
  // Read-Only Registry Population (production path)
  // ═══════════════════════════════════════════════════════════════════════

  await testAsync(
    'production population: syncReadOnlySession(apollo) registers the session and every blocked tool is denied (incl. hashline_edit)',
    async () => {
      const registry = new ReadOnlySessionRegistry()
      const guard = createEnforcementGuard({
        getReadOnlySessions: () => registry.sessionIDs(),
      })

      assert.deepEqual(
        [...DEFAULT_BLOCKED_TOOLS].sort(),
        [
          'ast_rewrite',
          'bash',
          'edit',
          'hashline_edit',
          'pantheon_host_automations',
          'pantheon_model',
          'pantheon_worktree',
          'shell',
          'subagent',
          'task',
          'write',
        ],
        'host covers edit/write/bash/task/subagent — ast_rewrite, hashline_edit, pantheon_host_automations, ' +
          'pantheon_model, and shell are the plugin tools the guard must add (all are write/execution surfaces)',
      )

      for (const agent of ['apollo']) {
        const sid = `ses_prod_${agent}`
        assert.equal(syncReadOnlySession(registry, sid, agent), true, `${agent} must register`)
        assert.equal(registry.has(sid), true)
        for (const tool of DEFAULT_BLOCKED_TOOLS) {
          const err = await runGuard(guard, tool, sid)
          assert.ok(err, `tool "${tool}" must be denied for a plugin-populated read-only session`)
          assert.match(err?.message, /read-only/i)
        }
      }
    },
  )

  await testAsync(
    'production population: non-read-only / absent agent never registers and unregisters on agent switch',
    async () => {
      const registry = new ReadOnlySessionRegistry()

      assert.equal(syncReadOnlySession(registry, 'ses_switch', 'brontes'), false)
      assert.equal(registry.has('ses_switch'), false)

      assert.equal(syncReadOnlySession(registry, 'ses_switch', 'apollo'), true)
      assert.equal(registry.has('ses_switch'), true)

      // Agent switch inside the same session → registration is revoked.
      assert.equal(syncReadOnlySession(registry, 'ses_switch', 'brontes'), false)
      assert.equal(registry.has('ses_switch'), false)

      assert.equal(syncReadOnlySession(registry, 'ses_absent', undefined), false)
      assert.equal(syncReadOnlySession(registry, 'ses_absent', 'ZEUS'), false)
      assert.equal(isReadOnlyAgent('APOLLO'), true, 'identity is normalized case-insensitively')
      assert.equal(isReadOnlyAgent('brontes'), false)
      assert.equal(isReadOnlyAgent(undefined), false)
    },
  )

  await testAsync(
    'READ_ONLY_AGENTS mirrors routing.yml background_delegation.read_only_agents (no drift)',
    async () => {
      const routing = load(
        readFileSync(new URL('../../src/routing.yml', import.meta.url), 'utf8'),
      ) as { background_delegation?: { read_only_agents?: string[] } }
      const fromRouting = (routing.background_delegation?.read_only_agents ?? []).map((agent) =>
        agent.toLowerCase(),
      )
      assert.deepEqual(
        [...READ_ONLY_AGENTS].sort(),
        fromRouting.sort(),
        'READ_ONLY_AGENTS must match routing.yml read_only_agents',
      )
    },
  )

  await testAsync(
    'plugin wiring: chat.params populates the registry and session.deleted unregisters it',
    async () => {
      const source = readFileSync(new URL('../../src/plugin.ts', import.meta.url), 'utf8')
      assert.match(
        source,
        /syncReadOnlySession\(readOnlyRegistry, input\.sessionID, agent\)/,
        'execute.before must call syncReadOnlySession(readOnlyRegistry, …) to populate the registry',
      )
      assert.match(
        source,
        /readOnlyRegistry\.unregister\(sessionID\)/,
        'session.deleted must unregister the read-only session',
      )
    },
  )

  // ═══════════════════════════════════════════════════════════════════════
  // S1 — pin the WHY behind the unenforced V2 delegation matrix.
  //
  // `src/plugin.ts` and `docs/UPGRADING.md` both used to justify omitting
  // the delegation predicates by saying that `isRoot` reports `true` while
  // unseeded, "which would deny every task() call". That chain is inverted:
  // `true` PASSES the root gate. These assertions lock the real mechanism so
  // the prose cannot drift back into designing around a problem it does not
  // describe. This slice documents existing behaviour — it changes nothing.
  // ═══════════════════════════════════════════════════════════════════════

  await testAsync('unseeded hierarchy: an unknown session resolves as ROOT', () => {
    const hierarchy = new SessionHierarchyRegistry()
    // seedState is 'unseeded' until an authoritative snapshot lands, so an
    // unknown session is deliberately unclassified rather than denied.
    assert.equal(
      hierarchy.isRoot('ses-unknown'),
      true,
      'an unseeded hierarchy must resolve an unknown session as root',
    )
    assert.equal(
      hierarchy.isChild('ses-unknown'),
      false,
      'an unseeded hierarchy must not classify an unknown session as a child',
    )
  })

  await testAsync(
    'unseeded root PASSES the root gate — the deny comes from the missing caller agent',
    async () => {
      // The load-bearing correction. A guard handed `isRootSession` but no
      // `getSessionAgent` throws — and the reason it names is the caller
      // agent, not the root gate. `getSessionAgent` has nothing to do with the
      // session hierarchy; it is missing wiring.
      const noCaller = createEnforcementGuard({
        getReadOnlySessions: () => new Set<string>(),
        options: { isRootSession: () => true },
      })
      await assert.rejects(
        noCaller(
          { tool: 'task', sessionID: 'ses-unknown', callID: 'call-1' },
          { args: { subagent_type: 'apollo' } },
        ),
        /caller agent is unavailable/,
        'isDelegationAllowed(undefined, …) must be the deny, not the root gate',
      )

      // Contrapositive: with a caller identity supplied, the SAME unseeded root
      // predicate lets the delegation through. So the hierarchy predicate alone
      // never denies — which is what the old comment claimed it did.
      const withCaller = createEnforcementGuard({
        getReadOnlySessions: () => new Set<string>(),
        options: { isRootSession: () => true, getSessionAgent: () => 'zeus' },
      })
      await withCaller(
        { tool: 'task', sessionID: 'ses-unknown', callID: 'call-2' },
        { args: { subagent_type: 'apollo' } },
      )
    },
  )

  await testAsync(
    'the hierarchy gates exactly two things: the depth-2 child deny and the root gate',
    async () => {
      const hierarchy = new SessionHierarchyRegistry()

      // (1) depth-2 child deny — driven by isChildSession.
      const child = hierarchy
      child.register({ id: 'ses-child', parentID: 'ses-root' })
      const childDeny = createEnforcementGuard({
        getReadOnlySessions: () => new Set<string>(),
        options: { isChildSession: (id) => hierarchy.isChild(id) },
      })
      await assert.rejects(
        childDeny({ tool: 'task', sessionID: 'ses-child', callID: 'call-3' }),
        /child session/,
        'a child session must be denied the delegation tool',
      )

      // (2) root-session gate — driven by isRootSession. A SEEDED child that is
      // not denied by the depth-2 check (no isChildSession passed) is denied
      // here instead, naming the root gate as the reason.
      const rootDeny = createEnforcementGuard({
        getReadOnlySessions: () => new Set<string>(),
        options: { isRootSession: (id) => hierarchy.isRoot(id) },
      })
      await assert.rejects(
        rootDeny(
          { tool: 'task', sessionID: 'ses-child', callID: 'call-4' },
          { args: { subagent_type: 'apollo' } },
        ),
        /not an authorized root session/,
        'a seeded non-root session must be denied by the root gate',
      )
    },
  )

  // ═══════════════════════════════════════════════════════════════════════
  // Roster closure (FATIA A): the runtime matrix must deny host built-ins,
  // and the two read layers must share one code-root inventory.
  // ═══════════════════════════════════════════════════════════════════════

  await testAsync(
    'a host task "*": allow grant cannot admit general/explore for a Pantheon caller',
    async () => {
      // The hole: the host glob rule allowed the target, and the matrix then
      // returned true for `zeus → anyone`, so `subagent_type: general` passed
      // even though the policy names it FORBIDDEN.
      assert.equal(
        isDelegationAllowed('zeus', 'general', { '*': 'allow' }),
        false,
        'zeus → general must be denied despite the host wildcard grant',
      )
      assert.equal(isDelegationAllowed('zeus', 'explore', { '*': 'allow' }), false)
      assert.equal(isDelegationAllowed('athena', 'explore', { '*': 'allow' }), false)
      assert.equal(isDelegationAllowed('apollo', 'general'), false)
      // Roster edges are unchanged.
      assert.equal(isDelegationAllowed('zeus', 'themis', { '*': 'allow' }), true)
      assert.equal(isDelegationAllowed('brontes', 'apollo', { '*': 'allow' }), true)
      assert.equal(isDelegationAllowed('brontes', 'themis', { '*': 'allow' }), false)
    },
  )

  await testAsync('the task() guard denies zeus → general/explore end to end', async () => {
    const guard = createEnforcementGuard({
      getReadOnlySessions: () => new Set<string>(),
      options: {
        isRootSession: () => true,
        getSessionAgent: () => 'zeus',
        permissionTask: { '*': 'allow' },
      },
    })
    for (const target of ['general', 'explore']) {
      await assert.rejects(
        guard(
          { tool: 'task', sessionID: 'ses-zeus', callID: `call-${target}` },
          { args: { subagent_type: target } },
        ),
        /delegation denied/,
        `zeus → ${target} must be denied by the runtime matrix`,
      )
    }
    await guard(
      { tool: 'task', sessionID: 'ses-zeus', callID: 'call-themis' },
      { args: { subagent_type: 'themis' } },
    )
  })

  await testAsync('read layers agree: shared code roots are denied by the guard', async () => {
    for (const root of ZEUS_DENIED_CODE_ROOTS) {
      assert.throws(
        () => zeusReadGuard('read', { filePath: `${root}/file.ts` }, 'zeus'),
        /delegate to @apollo/,
        `${root}/ must be denied by the unbounded read guard`,
      )
      assert.throws(
        () => zeusReadGuard('glob', { pattern: `${root}/**` }, 'zeus'),
        /delegate to @apollo/,
        `${root}/ must be denied by the unbounded glob guard`,
      )
    }
    // Derived, not hand-maintained: one anchored pattern per shared root plus
    // the two repository-noise patterns.
    assert.equal(
      ZEUS_READ_DENY_PATTERNS.length,
      ZEUS_DENIED_CODE_ROOTS.length + 2,
      'ZEUS_READ_DENY_PATTERNS must be derived from ZEUS_DENIED_CODE_ROOTS',
    )
  })

  await testAsync(
    'the bounded reader imports the guard inventory instead of copying it',
    async () => {
      const source = readFileSync(
        new URL('../../src/pantheon/bounded-read.ts', import.meta.url),
        'utf8',
      )
      assert.match(
        source,
        /import \{ ZEUS_DENIED_CODE_ROOTS \} from '\.\/read-scope\.ts'/,
        'bounded-read.ts must import the shared inventory',
      )
      assert.doesNotMatch(
        source,
        /new Set\(\['src'/,
        'bounded-read.ts must not keep a second copy of the code-root list',
      )
    },
  )

  await testAsync(
    'custom (non-canonical) targets: zeus-only with predicate, denylist beats predicate',
    async () => {
      const allowCustom = { isAllowedNonCanonicalTarget: (t: string) => t === 'spec-x' }
      const allowEverything = { isAllowedNonCanonicalTarget: () => true }
      // Zeus → valid custom: allowed only when the predicate vouches.
      assert.equal(isDelegationAllowed('zeus', 'spec-x', undefined, allowCustom), true)
      assert.equal(isDelegationAllowed('zeus', 'spec-x'), false, 'default predicate denies')
      assert.equal(
        isDelegationAllowed('zeus', 'ghost-x', undefined, allowCustom),
        false,
        'predicate decides per-target',
      )
      // No other caller gains an edge to custom targets.
      for (const caller of ['athena', 'brontes', 'apollo', 'custom-caller']) {
        assert.equal(
          isDelegationAllowed(caller, 'spec-x', undefined, allowCustom),
          false,
          `${caller} → spec-x must deny`,
        )
      }
      // Denylist beats even a malicious always-true predicate.
      assert.equal(isDelegationAllowed('zeus', 'general', undefined, allowEverything), false)
      assert.equal(isDelegationAllowed('zeus', 'explore', undefined, allowEverything), false)
      assert.equal(
        isDelegationAllowed('zeus', 'general', { '*': 'allow' }, allowEverything),
        false,
        'glob allow + predicate cannot admit general',
      )
      // Canonical matrix unchanged without a predicate.
      assert.equal(isDelegationAllowed('zeus', 'apollo'), true)
      assert.equal(isDelegationAllowed('athena', 'apollo'), true)
      assert.equal(isDelegationAllowed('athena', 'spec-x'), false)
    },
  )

  await testAsync('task() guard admits zeus → custom only with the predicate wired', async () => {
    const mkGuard = (withPredicate: boolean) =>
      createEnforcementGuard({
        getReadOnlySessions: () => new Set<string>(),
        options: {
          isRootSession: () => true,
          getSessionAgent: () => 'zeus',
          ...(withPredicate ? { isAllowedNonCanonicalTarget: (t: string) => t === 'spec-x' } : {}),
        },
      })
    await mkGuard(true)(
      { tool: 'task', sessionID: 'ses-zeus', callID: 'call-custom-ok' },
      { args: { subagent_type: 'spec-x' } },
    )
    await assert.rejects(
      mkGuard(false)(
        { tool: 'task', sessionID: 'ses-zeus', callID: 'call-custom-no' },
        { args: { subagent_type: 'spec-x' } },
      ),
      /delegation denied/,
      'without the predicate the guard stays fail-closed for custom targets',
    )
    await assert.rejects(
      mkGuard(true)(
        { tool: 'task', sessionID: 'ses-zeus', callID: 'call-general' },
        { args: { subagent_type: 'general' } },
      ),
      /delegation denied/,
      'zeus → general stays denied even with the predicate wired',
    )
  })

  await testAsync(
    'read-only session is denied the native V2 subagent tool (v2.6.0 tool name)',
    async () => {
      readOnlyRegistry.clear()
      readOnlyRegistry.register('ses_ro_subagent', { agent: 'apollo' })
      const guard = makeGuard()
      const err = await runGuard(guard, 'subagent', 'ses_ro_subagent')
      assert.ok(err, 'native subagent must be denied in a read-only session')
      assert.match(err?.message, /read-only/i)
    },
  )

  await testAsync(
    'subagent/task guard denies general/explore and child delegation at depth 2',
    async () => {
      const rootGuard = createEnforcementGuard({
        getReadOnlySessions: () => new Set<string>(),
        options: {
          isRootSession: () => true,
          getSessionAgent: () => 'zeus',
          permissionTask: { '*': 'allow' },
        },
      })
      for (const target of ['general', 'explore']) {
        await assert.rejects(
          rootGuard(
            { tool: 'subagent', sessionID: 'ses-zeus', callID: `call-subagent-${target}` },
            { args: { agent: target, subagent_join: true } },
          ),
          /delegation denied/,
          `zeus → ${target} via native subagent must be denied`,
        )
      }
      await rootGuard(
        { tool: 'subagent', sessionID: 'ses-zeus', callID: 'call-subagent-apollo' },
        { args: { agent: 'apollo', subagent_join: true } },
      )

      const childGuard = createEnforcementGuard({
        getReadOnlySessions: () => new Set<string>(),
        options: {
          isChildSession: () => true,
          isRootSession: () => false,
          getSessionAgent: () => 'athena',
          permissionTask: { '*': 'allow' },
        },
      })
      for (const tool of ['task', 'subagent']) {
        await assert.rejects(
          childGuard(
            { tool, sessionID: 'ses-grandchild', callID: `call-child-${tool}` },
            { args: { agent: 'apollo', subagent_type: 'apollo' } },
          ),
          /child session/,
          `depth-2 child must be denied ${tool}`,
        )
      }
    },
  )

  // ═══════════════════════════════════════════════════════════════════════

  const passed = results.filter((r) => r.passed).length
  const failed = results.filter((r) => !r.passed)

  console.log('')
  for (const r of results) {
    console.log(`  ${r.passed ? 'PASS' : 'FAIL'} ${r.name}${r.error ? `: ${r.error}` : ''}`)
  }
  console.log(`\nResults: ${passed} passed, ${failed.length} failed`)
  process.exit(failed.length > 0 ? 1 : 0)
}

main()
