/**
 * Tests for project-agent-resolver.ts — confined resolution of project-local
 * custom agents (`.opencode/agents/<slug>.md`) for delegation decisions.
 *
 * Contract (plan delegacao-custom-agents-2-7-2, DQ1-DQ4):
 *  - denylist (`general`/`explore`) and canonical targets resolve with ZERO
 *    filesystem access (proved here by resolving them against a nonexistent
 *    root and an invalid root);
 *  - custom targets must pass: strict slug, realpath containment inside
 *    `<root>/.opencode/agents`, regular file, size cap, scalar frontmatter
 *    parse, `name` absent-or-matching (DQ2), `mode` in {subagent, all}
 *    (absent mode denies, DQ1);
 *  - every error denies with a reason code; nothing throws;
 *  - anti-stale: create/delete/edit between decisions is reflected at the
 *    next decision (stat on every non-canonical decision + parse cache keyed
 *    by path/ino/mtime/size).
 *
 * Run with: npx tsx tests/pantheon/project-agent-resolver.test.ts
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  isAllowedNonCanonicalTarget,
  resolveDelegationTarget,
} from '../../src/pantheon/project-agent-resolver.ts'

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-resolver-'))
  mkdirSync(join(root, '.opencode', 'agents'), { recursive: true })
  return root
}

function agentFile(root: string, slug: string, frontmatter: string, body = 'body\n'): string {
  const path = join(root, '.opencode', 'agents', `${slug}.md`)
  writeFileSync(path, `---\n${frontmatter}---\n${body}`)
  return path
}

function bumpMtime(path: string): void {
  const t = new Date(Date.now() + 5000)
  utimesSync(path, t, t)
}

const VALID = 'name: spec-x\nmode: subagent\n'

test('canonical targets are allowed with zero filesystem access', () => {
  for (const canonical of [
    'zeus',
    'athena',
    'apollo',
    'brontes',
    'aphrodite',
    'demeter',
    'themis',
    'iris',
  ]) {
    const res = resolveDelegationTarget('/nonexistent-root-xyz', canonical)
    assert.equal(res.kind, 'canonical', canonical)
    assert.equal(res.allowed, true, canonical)
  }
  // Even an invalid root must not matter for canonical targets.
  assert.equal(resolveDelegationTarget(undefined, 'zeus').kind, 'canonical')
  assert.equal(resolveDelegationTarget('', 'apollo').allowed, true)
})

test('denylist resolves before any filesystem access, even with a file present', () => {
  const root = makeProject()
  try {
    agentFile(root, 'general', VALID.replace('spec-x', 'general'))
    agentFile(root, 'explore', VALID.replace('spec-x', 'explore'))
    for (const denied of ['general', 'explore', 'General', ' EXPLORE ']) {
      const res = resolveDelegationTarget(root, denied)
      assert.equal(res.kind, 'denied', denied)
      assert.equal(res.allowed, false, denied)
      if (res.kind === 'denied') assert.equal(res.reason, 'denied-target', denied)
    }
    // Nonexistent root: still denied-target, not a filesystem-flavoured reason.
    const res = resolveDelegationTarget('/nonexistent-root-xyz', 'general')
    assert.equal(res.kind === 'denied' && res.reason, 'denied-target')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('valid custom agent (mode subagent and mode all) is allowed', () => {
  const root = makeProject()
  try {
    agentFile(root, 'spec-x', VALID)
    const res = resolveDelegationTarget(root, 'spec-x')
    assert.equal(res.kind, 'custom')
    assert.equal(res.allowed, true)
    agentFile(root, 'wide-x', 'name: wide-x\nmode: all\n')
    assert.equal(resolveDelegationTarget(root, 'wide-x').allowed, true)
    assert.equal(isAllowedNonCanonicalTarget(root, 'spec-x'), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('DQ1: absent mode denies (fail-closed); primary mode denies', () => {
  const root = makeProject()
  try {
    agentFile(root, 'no-mode', 'name: no-mode\n')
    const res = resolveDelegationTarget(root, 'no-mode')
    assert.equal(res.allowed, false)
    assert.equal(res.kind === 'denied' && res.reason, 'mode-not-allowed')
    agentFile(root, 'primary-x', 'name: primary-x\nmode: primary\n')
    const res2 = resolveDelegationTarget(root, 'primary-x')
    assert.equal(res2.allowed, false)
    assert.equal(res2.kind === 'denied' && res2.reason, 'mode-not-allowed')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('DQ2: absent name uses filename identity; divergent name denies', () => {
  const root = makeProject()
  try {
    agentFile(root, 'noname-x', 'mode: subagent\n')
    assert.equal(resolveDelegationTarget(root, 'noname-x').allowed, true, 'filename is identity')
    agentFile(root, 'named-x', 'name: other-name\nmode: subagent\n')
    const res = resolveDelegationTarget(root, 'named-x')
    assert.equal(res.allowed, false)
    assert.equal(res.kind === 'denied' && res.reason, 'name-mismatch')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('nested permission block does not leak into scalar name/mode parse', () => {
  const root = makeProject()
  try {
    // Forged template shape: nested keys indented under `permission:`.
    agentFile(
      root,
      'forged-x',
      'name: forged-x\ndescription: "x: y"\nmode: subagent\npermission:\n  edit: deny\n  subagent:\n    "*": deny\n',
    )
    assert.equal(resolveDelegationTarget(root, 'forged-x').allowed, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('invalid slugs and traversal are denied without escaping the agents dir', () => {
  const root = makeProject()
  try {
    agentFile(root, 'spec-x', VALID)
    for (const bad of [
      '',
      '  ',
      '../spec-x',
      'a/b',
      '/abs',
      'a\\b',
      '..',
      '.hidden',
      'a b',
      'spec_x',
      '-lead',
      'x',
    ]) {
      const res = resolveDelegationTarget(root, bad)
      assert.equal(res.allowed, false, JSON.stringify(bad))
      assert.equal(res.kind, 'denied', JSON.stringify(bad))
    }
    assert.equal(resolveDelegationTarget(root, undefined).allowed, false)
    assert.equal(resolveDelegationTarget(root, 42).allowed, false)
    // Case/whitespace normalization (host agent names are lowercase-normalized
    // by the policy layer) still resolves a real file.
    assert.equal(resolveDelegationTarget(root, ' Spec-X ').allowed, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('missing file, missing agents dir, and missing root deny', () => {
  const root = makeProject()
  try {
    const res = resolveDelegationTarget(root, 'ghost-x')
    assert.equal(res.allowed, false)
    assert.equal(res.kind === 'denied' && res.reason, 'not-found')
    const empty = mkdtempSync(join(tmpdir(), 'pantheon-resolver-empty-'))
    try {
      const res2 = resolveDelegationTarget(empty, 'ghost-x')
      assert.equal(res2.allowed, false)
      assert.equal(res2.kind, 'denied')
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
    assert.equal(resolveDelegationTarget(undefined, 'ghost-x').allowed, false)
    assert.equal(resolveDelegationTarget('/nonexistent-root-xyz', 'ghost-x').allowed, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('symlink escaping .opencode/agents denies; internal symlink allows', () => {
  const root = makeProject()
  const outside = mkdtempSync(join(tmpdir(), 'pantheon-resolver-out-'))
  try {
    const outsideFile = join(outside, 'evil.md')
    writeFileSync(outsideFile, `---\nmode: subagent\n---\nbody\n`)
    symlinkSync(outsideFile, join(root, '.opencode', 'agents', 'escape-x.md'))
    const res = resolveDelegationTarget(root, 'escape-x')
    assert.equal(res.allowed, false)
    assert.equal(res.kind === 'denied' && res.reason, 'symlink-escape')

    writeFileSync(join(root, '.opencode', 'agents', 'inner.md'), '---\nmode: subagent\n---\nbody\n')
    symlinkSync('inner.md', join(root, '.opencode', 'agents', 'linked-x.md'))
    const res2 = resolveDelegationTarget(root, 'linked-x')
    assert.equal(res2.kind, 'custom', 'internal symlink to a valid agent resolves as custom')
    assert.equal(res2.allowed, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('directory, malformed frontmatter, and oversize files deny', () => {
  const root = makeProject()
  try {
    mkdirSync(join(root, '.opencode', 'agents', 'dir-x.md'))
    const res = resolveDelegationTarget(root, 'dir-x')
    assert.equal(res.allowed, false)
    assert.equal(res.kind === 'denied' && res.reason, 'not-regular-file')

    agentFile(root, 'broken-x', 'name: broken-x\nmode: subagent\n', '')
    writeFileSync(join(root, '.opencode', 'agents', 'broken-x.md'), 'no frontmatter at all\n')
    const res2 = resolveDelegationTarget(root, 'broken-x')
    assert.equal(res2.allowed, false)
    assert.equal(res2.kind === 'denied' && res2.reason, 'malformed-frontmatter')

    const big = `---\nname: big-x\nmode: subagent\n---\n${'x'.repeat(70 * 1024)}\n`
    writeFileSync(join(root, '.opencode', 'agents', 'big-x.md'), big)
    const res3 = resolveDelegationTarget(root, 'big-x')
    assert.equal(res3.allowed, false)
    assert.equal(res3.kind === 'denied' && res3.reason, 'oversize')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('anti-stale: create after first deny allows; delete denies at next decision', () => {
  const root = makeProject()
  try {
    assert.equal(resolveDelegationTarget(root, 'late-x').allowed, false)
    const path = agentFile(root, 'late-x', 'name: late-x\nmode: subagent\n')
    assert.equal(resolveDelegationTarget(root, 'late-x').allowed, true, 'created file is seen')
    rmSync(path)
    const res = resolveDelegationTarget(root, 'late-x')
    assert.equal(res.allowed, false, 'deleted file denies immediately (no phantom allow)')
    assert.equal(res.kind === 'denied' && res.reason, 'not-found')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('anti-stale: editing subagent -> primary denies at the next decision', () => {
  const root = makeProject()
  try {
    const path = agentFile(root, 'flip-x', 'name: flip-x\nmode: subagent\n')
    assert.equal(resolveDelegationTarget(root, 'flip-x').allowed, true)
    writeFileSync(path, '---\nname: flip-x\nmode: primary\n---\nbody\n')
    bumpMtime(path)
    const res = resolveDelegationTarget(root, 'flip-x')
    assert.equal(res.allowed, false, 'edit to primary revokes at the next decision')
    assert.equal(res.kind === 'denied' && res.reason, 'mode-not-allowed')
    // And editing back restores (cache is keyed by stat, never sticky-deny).
    writeFileSync(path, '---\nname: flip-x\nmode: subagent\n---\nbody\n')
    bumpMtime(path)
    assert.equal(resolveDelegationTarget(root, 'flip-x').allowed, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('errors never throw: weird roots and targets always return a denied resolution', () => {
  for (const [root, target] of [
    [null, 'spec-x'],
    [42, 'spec-x'],
    ['/dev/null', 'spec-x'],
    ['.', null],
    [{}, {}],
  ] as const) {
    const res = resolveDelegationTarget(root as never, target as never)
    assert.equal(res.allowed, false, `${String(root)} / ${String(target)}`)
    assert.equal(res.kind, 'denied')
  }
})

test('isAllowedNonCanonicalTarget is true only for valid custom targets', () => {
  const root = makeProject()
  try {
    agentFile(root, 'spec-x', VALID)
    agentFile(root, 'general', 'name: general\nmode: subagent\n')
    assert.equal(isAllowedNonCanonicalTarget(root, 'spec-x'), true)
    assert.equal(isAllowedNonCanonicalTarget(root, 'zeus'), false, 'canonical is not non-canonical')
    assert.equal(isAllowedNonCanonicalTarget(root, 'general'), false)
    assert.equal(isAllowedNonCanonicalTarget(root, 'ghost-x'), false)
    assert.equal(isAllowedNonCanonicalTarget(undefined, 'spec-x'), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
