/**
 * skill-grants — 2.7.0 roster-owned skill grants.
 *
 * Positive: `roster.json` drives `src/routing.yml`, and both drift gates pass
 * on the real tree.
 *
 * Negative controls (scratch only): a perturbed grant must fail `--check`
 * with `[DRIFT]`, and editing only `routing.yml` must be overwritten by the
 * generator — the generated file cannot be the source of truth.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  applyRoutingSkills,
  lintRoutingSkills,
  ROSTER_PATH,
  ROUTING_PATH,
  readRosterSkills,
  syncRoutingSkills,
} from '../../../../scripts/routing-skills.mjs'

function runCli(cwd, script, args) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' })
}

function makeScratchRoot(ctx) {
  const base = mkdtempSync(join(ctx.scratchBase, 'pantheon-acceptance-grants-'))
  mkdirSync(join(base, 'scripts'), { recursive: true })
  mkdirSync(join(base, 'src', 'agents'), { recursive: true })
  copyFileSync(
    join(ctx.repoRoot, 'scripts', 'routing-skills.mjs'),
    join(base, 'scripts', 'routing-skills.mjs'),
  )
  copyFileSync(join(ctx.repoRoot, ROUTING_PATH), join(base, ROUTING_PATH))
  copyFileSync(join(ctx.repoRoot, ROSTER_PATH), join(base, ROSTER_PATH))
  return base
}

function generatorPath(base) {
  return join(base, 'scripts', 'routing-skills.mjs')
}

function readScratch(base, relativePath) {
  return readFileSync(join(base, relativePath), 'utf8')
}

export async function run(ctx) {
  const base = makeScratchRoot(ctx)
  try {
    // ── positive: the real tree ──────────────────────────────────────────
    ctx.record.assertion('--check passes on the real tree and writes nothing', () => {
      const before = ctx.readRepo(ROUTING_PATH)
      const checked = runCli(ctx.repoRoot, join(ctx.repoRoot, 'scripts', 'routing-skills.mjs'), [
        '--check',
      ])
      assert.equal(checked.status, 0, checked.stderr)
      assert.match(checked.stdout, /skill grants match roster\.json/)
      assert.equal(ctx.readRepo(ROUTING_PATH), before, '--check must not write')
    })

    ctx.record.assertion('roster drives routing.yml: sync reports no change and no drift', () => {
      const skills = readRosterSkills({ root: ctx.repoRoot })
      assert.ok(skills.brontes.includes('clonedeps'), 'fixture expects the brontes grant list')
      const result = syncRoutingSkills({ root: ctx.repoRoot, check: true })
      assert.equal(result.changed, false)
      assert.deepEqual(result.errors, [])
      assert.deepEqual(lintRoutingSkills(ctx.readRepo(ROUTING_PATH), skills), [])
    })

    ctx.record.assertion(
      'build:roster keeps frontmatter and routing.yml projections in sync',
      () => {
        const checked = spawnSync(process.execPath, ['scripts/build-roster.mjs', '--check'], {
          cwd: ctx.repoRoot,
          encoding: 'utf8',
        })
        assert.equal(checked.status, 0, checked.stderr)
        const source = ctx.readRepo('scripts/build-roster.mjs')
        assert.match(source, /routing-skills\.mjs/, 'build:roster must call the routing renderer')
      },
    )

    // ── positive: scratch generator ──────────────────────────────────────
    const cleanRouting = readScratch(base, ROUTING_PATH)
    const cleanRoster = readScratch(base, ROSTER_PATH)
    const generator = generatorPath(base)
    const cleanCheck = runCli(base, generator, ['--check'])
    ctx.record.assertion('scratch copy starts clean', () => {
      assert.equal(cleanCheck.status, 0, cleanCheck.stderr)
    })

    // Negative control A: perturb one grant inside routing.yml.
    const perturbed = cleanRouting.replace(
      '    skills:\n    - clonedeps\n',
      '    skills:\n    - simplify\n',
    )
    assert.notEqual(perturbed, cleanRouting, 'the fixture must contain the brontes grant list')
    writeFileSync(join(base, ROUTING_PATH), perturbed, 'utf8')
    ctx.record.control(
      'perturbed grant rejected by --check (mutation must go RED)',
      () => {
        const checked = runCli(base, generator, ['--check'])
        assert.equal(checked.status, 0, 'expected --check to accept drift, which would be a defect')
      },
      /expected --check to accept drift/,
    )
    ctx.record.assertion('--check names the drift and leaves the file untouched', () => {
      const checked = runCli(base, generator, ['--check'])
      assert.equal(checked.status, 1)
      assert.match(checked.stderr, /\[DRIFT\] src\/routing\.yml agents\.brontes\.skills differs/)
      assert.equal(readScratch(base, ROUTING_PATH), perturbed, '--check must not write')
    })

    ctx.record.assertion('the generator restores the exact roster-derived bytes', () => {
      const rebuilt = runCli(base, generator, [])
      assert.equal(rebuilt.status, 0, rebuilt.stderr)
      assert.equal(readScratch(base, ROUTING_PATH), cleanRouting)
      assert.equal(runCli(base, generator, ['--check']).status, 0)
    })

    // ── roster is the only authored source ───────────────────────────────
    const roster = JSON.parse(cleanRoster)
    roster.agents.brontes.skills = [...roster.agents.brontes.skills, 'simplify']
    writeFileSync(join(base, ROSTER_PATH), `${JSON.stringify(roster, null, 2)}\n`, 'utf8')
    const expected = applyRoutingSkills(cleanRouting, readRosterSkills({ root: base })).text
    ctx.record.assertion('a roster-only grant change is rendered into routing.yml', () => {
      const generated = runCli(base, generator, [])
      assert.equal(generated.status, 0, generated.stderr)
      assert.equal(readScratch(base, ROUTING_PATH), expected)
      assert.match(
        expected,
        / {2}brontes:[\s\S]*?- simplify/,
        'the roster grant must appear under brontes',
      )
      assert.equal(runCli(base, generator, ['--check']).status, 0)
    })

    // Negative control B: routing.yml alone cannot be the source of truth.
    const routingOnly = expected.replace('    - simplify\n', '    - bogus-grant\n')
    assert.notEqual(routingOnly, expected)
    writeFileSync(join(base, ROUTING_PATH), routingOnly, 'utf8')
    ctx.record.control(
      'routing.yml-only edit is overwritten by the generator',
      () => {
        const generated = runCli(base, generator, [])
        assert.equal(generated.status, 0, generated.stderr)
        assert.ok(
          readScratch(base, ROUTING_PATH).includes('bogus-grant'),
          'the generator overwrote the hand edit, so routing.yml cannot be the source of truth',
        )
      },
      /generator overwrote the hand edit/,
    )
    ctx.record.assertion('after regeneration, routing.yml matches roster again', () => {
      assert.equal(readScratch(base, ROUTING_PATH), expected)
      assert.equal(runCli(base, generator, ['--check']).status, 0)
    })

    // The direct API must agree with the CLI for the same scratch tree.
    ctx.record.assertion('syncRoutingSkills reports the scratch tree as clean after render', () => {
      const result = syncRoutingSkills({ root: base, check: true })
      assert.equal(result.changed, false)
      assert.deepEqual(result.errors, [])
    })
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}
