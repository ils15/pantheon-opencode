#!/usr/bin/env node
/**
 * Prompt size audit script for Pantheon agents (src/agents/*.md) and skills (src/skills/<name>/SKILL.md).
 *
 * Usage:
 *   node scripts/audit-prompt-sizes.mjs [--json] [--strict] [--max-agent-tokens=5000] [--max-skill-tokens=2500]
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const DEFAULT_ROOT = resolve(__dirname, '..')

export const DEFAULT_THRESHOLDS = {
  agentWarnTokens: 3500,
  agentMaxTokens: 5000,
  skillWarnTokens: 1500,
  skillMaxTokens: 2500,
}

/**
 * Deterministic token count estimate (`Math.ceil(chars / 4)`).
 */
export function estimateTokens(text) {
  if (!text || text.length === 0) return 0
  return Math.ceil(text.length / 4)
}

/**
 * Measure a single prompt file's size and token estimate.
 */
export function measurePromptFile(filePath, rootDir, kind, warnTokens, maxTokens) {
  const content = readFileSync(filePath, 'utf8')
  const bytes = Buffer.byteLength(content, 'utf8')
  const chars = content.length
  const lines = content.length === 0 ? 0 : content.split(/\r?\n/).length
  const trimmed = content.trim()
  const words = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length
  const estimatedTokens = estimateTokens(content)
  const name = kind === 'agent' ? basename(filePath, '.md') : basename(dirname(filePath))

  let status = 'ok'
  if (estimatedTokens > maxTokens) {
    status = 'over'
  } else if (estimatedTokens > warnTokens) {
    status = 'warn'
  }

  return {
    kind,
    name,
    path: relative(rootDir, filePath).replaceAll('\\', '/'),
    bytes,
    chars,
    lines,
    words,
    estimatedTokens,
    status,
  }
}

function summarizeGroup(items) {
  return items.reduce(
    (acc, item) => {
      acc.count += 1
      acc.bytes += item.bytes
      acc.chars += item.chars
      acc.lines += item.lines
      acc.words += item.words
      acc.estimatedTokens += item.estimatedTokens
      if (item.status === 'warn') acc.warnCount += 1
      if (item.status === 'over') acc.overCount += 1
      return acc
    },
    {
      count: 0,
      bytes: 0,
      chars: 0,
      lines: 0,
      words: 0,
      estimatedTokens: 0,
      warnCount: 0,
      overCount: 0,
    },
  )
}

/**
 * Audit all agent markdown files in src/agents/*.md and skill files in src/skills/<name>/SKILL.md.
 */
export function auditPromptSizes(options = {}) {
  const rootDir = resolve(options.rootDir ?? DEFAULT_ROOT)
  const thresholds = {
    ...DEFAULT_THRESHOLDS,
    ...(options.thresholds ?? {}),
  }

  const agentsDir = join(rootDir, 'src', 'agents')
  const skillsDir = join(rootDir, 'src', 'skills')

  const agentFiles = readdirSync(agentsDir)
    .filter((entry) => entry.endsWith('.md'))
    .sort()
    .map((entry) => join(agentsDir, entry))

  const skillFiles = readdirSync(skillsDir)
    .filter((entry) => {
      const full = join(skillsDir, entry)
      return statSync(full).isDirectory()
    })
    .sort()
    .map((entry) => join(skillsDir, entry, 'SKILL.md'))
    .filter((skillPath) => {
      try {
        return statSync(skillPath).isFile()
      } catch {
        return false
      }
    })

  const agents = agentFiles
    .map((filePath) =>
      measurePromptFile(
        filePath,
        rootDir,
        'agent',
        thresholds.agentWarnTokens,
        thresholds.agentMaxTokens,
      ),
    )
    .sort((a, b) => b.estimatedTokens - a.estimatedTokens || a.name.localeCompare(b.name))

  const skills = skillFiles
    .map((filePath) =>
      measurePromptFile(
        filePath,
        rootDir,
        'skill',
        thresholds.skillWarnTokens,
        thresholds.skillMaxTokens,
      ),
    )
    .sort((a, b) => b.estimatedTokens - a.estimatedTokens || a.name.localeCompare(b.name))

  const agentTotals = summarizeGroup(agents)
  const skillTotals = summarizeGroup(skills)

  return {
    rootDir,
    thresholds,
    agents,
    skills,
    totals: {
      agents: agentTotals,
      skills: skillTotals,
      all: {
        count: agentTotals.count + skillTotals.count,
        bytes: agentTotals.bytes + skillTotals.bytes,
        chars: agentTotals.chars + skillTotals.chars,
        lines: agentTotals.lines + skillTotals.lines,
        words: agentTotals.words + skillTotals.words,
        estimatedTokens: agentTotals.estimatedTokens + skillTotals.estimatedTokens,
        warnCount: agentTotals.warnCount + skillTotals.warnCount,
        overCount: agentTotals.overCount + skillTotals.overCount,
      },
    },
  }
}

function formatTable(rows) {
  const header = '| Name | Path | Bytes | Lines | Words | ~Tokens | Status |'
  const sep = '| :--- | :--- | ---: | ---: | ---: | ---: | :---: |'
  const body = rows.map(
    (r) =>
      `| ${r.name} | ${r.path} | ${r.bytes} | ${r.lines} | ${r.words} | ${r.estimatedTokens} | ${r.status.toUpperCase()} |`,
  )
  return [header, sep, ...body].join('\n')
}

export function formatPromptAuditReport(audit) {
  const lines = [
    '# Pantheon Prompt Size Audit',
    '',
    `Token estimate heuristic: \`Math.ceil(chars / 4)\``,
    `Thresholds: agents (warn > ${audit.thresholds.agentWarnTokens}, max ${audit.thresholds.agentMaxTokens}), skills (warn > ${audit.thresholds.skillWarnTokens}, max ${audit.thresholds.skillMaxTokens})`,
    '',
    `## Agents (${audit.totals.agents.count} files, ${audit.totals.agents.estimatedTokens} ~tokens total, ${audit.totals.agents.bytes} bytes)`,
    '',
    formatTable(audit.agents),
    '',
    `## Skills (${audit.totals.skills.count} files, ${audit.totals.skills.estimatedTokens} ~tokens total, ${audit.totals.skills.bytes} bytes)`,
    '',
    formatTable(audit.skills),
    '',
    `## Summary`,
    `- Total files audited: ${audit.totals.all.count} (${audit.totals.agents.count} agents + ${audit.totals.skills.count} skills)`,
    `- Total bytes: ${audit.totals.all.bytes}`,
    `- Total estimated tokens: ${audit.totals.all.estimatedTokens}`,
    `- Warnings: ${audit.totals.all.warnCount}, Over budget: ${audit.totals.all.overCount}`,
  ]
  return lines.join('\n')
}

function parseArgs(argv) {
  const opts = { json: false, strict: false, thresholds: {} }
  for (const arg of argv) {
    if (arg === '--json') opts.json = true
    else if (arg === '--strict') opts.strict = true
    else if (arg.startsWith('--max-agent-tokens=')) {
      const value = Number(arg.split('=')[1])
      if (Number.isFinite(value) && value > 0) opts.thresholds.agentMaxTokens = value
    } else if (arg.startsWith('--max-skill-tokens=')) {
      const value = Number(arg.split('=')[1])
      if (Number.isFinite(value) && value > 0) opts.thresholds.skillMaxTokens = value
    }
  }
  return opts
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  const args = parseArgs(process.argv.slice(2))
  const audit = auditPromptSizes({ thresholds: args.thresholds })
  if (args.json) {
    console.log(JSON.stringify(audit, null, 2))
  } else {
    console.log(formatPromptAuditReport(audit))
  }
  if (args.strict && audit.totals.all.overCount > 0) {
    process.exitCode = 1
  }
}
