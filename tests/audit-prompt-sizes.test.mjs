import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  auditPromptSizes,
  estimateTokens,
  formatPromptAuditReport,
} from '../scripts/audit-prompt-sizes.mjs'

test('estimateTokens uses deterministic chars/4 ceiling', () => {
  assert.equal(estimateTokens(''), 0)
  assert.equal(estimateTokens('abcd'), 1)
  assert.equal(estimateTokens('abcde'), 2)
})

test('auditPromptSizes covers all 8 agents and 26 skills in the repository', () => {
  const audit = auditPromptSizes()
  assert.equal(audit.agents.length, 8)
  assert.equal(audit.skills.length, 26)
  assert.equal(audit.totals.all.count, 34)
  assert.ok(audit.totals.agents.estimatedTokens > 0)
  assert.ok(audit.totals.skills.estimatedTokens > 0)
  assert.ok(audit.agents.some((a) => a.name === 'zeus'))
  assert.ok(audit.skills.some((s) => s.name === 'fast-path-execution'))

  const report = formatPromptAuditReport(audit)
  assert.match(report, /Pantheon Prompt Size Audit/)
  assert.match(report, /34 \(8 agents \+ 26 skills\)/)
})

test('auditPromptSizes flags warn and over thresholds deterministically', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'pantheon-prompt-audit-'))
  try {
    mkdirSync(join(tempRoot, 'src', 'agents'), { recursive: true })
    mkdirSync(join(tempRoot, 'src', 'skills', 'tiny'), { recursive: true })
    mkdirSync(join(tempRoot, 'src', 'skills', 'bloated'), { recursive: true })

    writeFileSync(join(tempRoot, 'src', 'agents', 'alpha.md'), 'a'.repeat(40), 'utf8')
    writeFileSync(join(tempRoot, 'src', 'skills', 'tiny', 'SKILL.md'), 'b'.repeat(20), 'utf8')
    writeFileSync(join(tempRoot, 'src', 'skills', 'bloated', 'SKILL.md'), 'c'.repeat(200), 'utf8')

    const audit = auditPromptSizes({
      rootDir: tempRoot,
      thresholds: {
        agentWarnTokens: 5,
        agentMaxTokens: 20,
        skillWarnTokens: 10,
        skillMaxTokens: 30,
      },
    })

    assert.equal(audit.agents[0].status, 'warn')
    assert.equal(audit.skills.find((s) => s.name === 'tiny')?.status, 'ok')
    assert.equal(audit.skills.find((s) => s.name === 'bloated')?.status, 'over')
    assert.equal(audit.totals.all.warnCount, 1)
    assert.equal(audit.totals.all.overCount, 1)
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
})
