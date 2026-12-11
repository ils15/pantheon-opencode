#!/usr/bin/env node
/**
 * build-roster.mjs — Declarative Roster Generator.
 *
 * Compiles specialist agent markdown files (`src/agents/*.md`) mechanically
 * from the single source of truth: `src/agents/roster.json`.
 *
 * Eliminates copy-paste drift, ensures frontmatter conformance, and enables
 * centralized governance over permissions, model reasoning effort, and skills.
 *
 * The per-agent skill grants are one piece of roster data projected twice: into
 * each agent's `skills:` frontmatter and into `agents.<id>.skills` in
 * `src/routing.yml` (the list the local decision router filters against). Both
 * projections are rendered here, so one command keeps all three in sync.
 *
 * Usage:
 *   node scripts/build-roster.mjs          # compiles all agents + routing grants
 *   node scripts/build-roster.mjs --check  # verifies zero drift; exits 1 if stale
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lintRoutingSkills, rosterSkills, syncRoutingSkills } from './routing-skills.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const ROSTER_PATH = join(ROOT, 'src', 'agents', 'roster.json')
const AGENTS_DIR = join(ROOT, 'src', 'agents')

const ROSTER_SCHEMA_VERSION = 2
const MODEL_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:+-]*$/
const READ_ONLY_DENIED_TOOLS = ['edit', 'bash', 'shell', 'execute']
const SKILLS_DIR = join(ROOT, 'src', 'skills')

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.length > 0)
}

/**
 * Validate the roster's `skills` grants against the installed skill tree.
 *
 * `roster.json` is the single source of the grant list, projected into both the
 * agent frontmatter and `src/routing.yml`. Rendering used to accept any string,
 * so a typo'd grant shipped into two generated artifacts and only the
 * independent `tests/agent-skills-contract.test.mjs` backstop noticed. A
 * repeated grant is rejected too: rendering it twice would duplicate the list
 * silently, since `--check` compares against the same roster.
 *
 * @param {object} manifest Parsed roster.json.
 * @param {string} [skillsDir] Installed skills root (`src/skills` by default).
 * @returns {string[]} One human-readable error per offending grant.
 */
export function lintSkillGrants(manifest, skillsDir = SKILLS_DIR) {
  const errors = []
  const agents = manifest?.agents
  if (!agents || typeof agents !== 'object' || Array.isArray(agents)) return errors

  for (const key of Object.keys(agents).sort()) {
    const grants = agents[key]?.skills
    if (!Array.isArray(grants)) continue
    const seen = new Set()
    for (const grant of grants) {
      if (typeof grant !== 'string' || grant.length === 0) {
        errors.push(`agent ${key} has an invalid skill grant ${JSON.stringify(grant)}`)
        continue
      }
      if (seen.has(grant)) {
        errors.push(`agent ${key} references skill ${grant} more than once`)
        continue
      }
      seen.add(grant)
      if (!existsSync(join(skillsDir, grant, 'SKILL.md'))) {
        errors.push(`agent ${key} references missing skill ${grant}`)
      }
    }
  }

  return errors
}

function isReadOnlyAgent(agent) {
  if (agent.read_only === true) return true
  const writeScope = agent.scopes?.write_scope
  const shellPatterns = agent.scopes?.allowed_shell_patterns
  if (
    Array.isArray(writeScope) &&
    writeScope.length === 0 &&
    Array.isArray(shellPatterns) &&
    shellPatterns.length === 0
  ) {
    return true
  }
  const perm = agent.permission ?? {}
  return perm.edit === 'deny' && (perm.bash === 'deny' || perm.shell === 'deny')
}

export function lintRoster(manifest) {
  const errors = []

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['Roster manifest must be a JSON object.']
  }

  if (
    typeof manifest.schema_version !== 'number' ||
    !Number.isInteger(manifest.schema_version) ||
    manifest.schema_version < ROSTER_SCHEMA_VERSION
  ) {
    errors.push(
      `Roster manifest must declare integer schema_version >= ${ROSTER_SCHEMA_VERSION} (got ${JSON.stringify(manifest.schema_version)}).`,
    )
  }

  const agents = manifest.agents
  if (!agents || typeof agents !== 'object' || Array.isArray(agents)) {
    errors.push('Roster manifest must declare an "agents" object.')
    return errors
  }

  for (const key of Object.keys(agents).sort()) {
    const agent = agents[key]
    if (!agent || typeof agent !== 'object' || Array.isArray(agent)) {
      errors.push(`[${key}] Agent entry must be an object.`)
      continue
    }

    if (
      typeof agent.suggested_model !== 'string' ||
      !MODEL_REF_PATTERN.test(agent.suggested_model)
    ) {
      errors.push(
        `[${key}] Missing or invalid suggested_model (expected "provider/model-id", got ${JSON.stringify(agent.suggested_model)}).`,
      )
    }

    if (!agent.scopes || typeof agent.scopes !== 'object' || Array.isArray(agent.scopes)) {
      errors.push(`[${key}] Missing "scopes" object (write_scope, allowed_shell_patterns).`)
    } else {
      if (!isStringArray(agent.scopes.write_scope)) {
        errors.push(`[${key}] scopes.write_scope must be an array of non-empty strings.`)
      }
      if (!isStringArray(agent.scopes.allowed_shell_patterns)) {
        errors.push(`[${key}] scopes.allowed_shell_patterns must be an array of non-empty strings.`)
      }
    }

    const perm = agent.permission
    if (!perm || typeof perm !== 'object' || Array.isArray(perm)) {
      errors.push(`[${key}] Missing "permission" object.`)
      continue
    }

    if (
      perm.edit === 'deny' &&
      Array.isArray(agent.scopes?.write_scope) &&
      agent.scopes.write_scope.length > 0
    ) {
      errors.push(`[${key}] Agent denies "edit" so scopes.write_scope must be empty.`)
    }

    if (
      perm.bash === 'deny' &&
      perm.shell === 'deny' &&
      Array.isArray(agent.scopes?.allowed_shell_patterns) &&
      agent.scopes.allowed_shell_patterns.length > 0
    ) {
      errors.push(
        `[${key}] Agent denies both "bash" and "shell" so scopes.allowed_shell_patterns must be empty.`,
      )
    }

    if (isReadOnlyAgent(agent)) {
      for (const tool of READ_ONLY_DENIED_TOOLS) {
        if (perm[tool] !== 'deny') {
          errors.push(
            `[${key}] Read-only agent must set permission.${tool} to "deny" (got ${JSON.stringify(perm[tool])}).`,
          )
        }
      }
    }
  }

  return errors
}

export function formatFrontmatter(agent) {
  const lines = ['---']

  if (agent.name) lines.push(`name: ${agent.name}`)
  if (agent.description) {
    lines.push(`description: ${JSON.stringify(agent.description)}`)
  }
  if (agent.mode) lines.push(`mode: ${agent.mode}`)
  if (agent.reasoning_effort) lines.push(`reasoning_effort: ${agent.reasoning_effort}`)
  if (agent.temperature !== undefined && agent.temperature !== null) {
    lines.push(`temperature: ${agent.temperature}`)
  }
  if (agent.suggested_model) {
    lines.push(`suggested_model: ${agent.suggested_model}`)
  }

  if (agent.scopes && typeof agent.scopes === 'object') {
    lines.push('scopes:')
    if (Array.isArray(agent.scopes.write_scope)) {
      if (agent.scopes.write_scope.length === 0) {
        lines.push('  write_scope: []')
      } else {
        lines.push('  write_scope:')
        for (const pattern of agent.scopes.write_scope) {
          lines.push(`    - ${JSON.stringify(pattern)}`)
        }
      }
    }
    if (Array.isArray(agent.scopes.allowed_shell_patterns)) {
      if (agent.scopes.allowed_shell_patterns.length === 0) {
        lines.push('  allowed_shell_patterns: []')
      } else {
        lines.push('  allowed_shell_patterns:')
        for (const pattern of agent.scopes.allowed_shell_patterns) {
          lines.push(`    - ${JSON.stringify(pattern)}`)
        }
      }
    }
  }

  if (agent.permission && Object.keys(agent.permission).length > 0) {
    lines.push('permission:')
    for (const [key, val] of Object.entries(agent.permission)) {
      if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
        lines.push(`  ${key}:`)
        for (const [subKey, subVal] of Object.entries(val)) {
          const formattedSubVal =
            typeof subVal === 'string' && subVal.includes('*') ? `"${subVal}"` : subVal
          const formattedSubKey = subKey.includes('*') ? `"${subKey}"` : subKey
          lines.push(`    ${formattedSubKey}: ${formattedSubVal}`)
        }
      } else {
        lines.push(`  ${key}: ${val}`)
      }
    }
  }

  if (agent.mcp_tools && Object.keys(agent.mcp_tools).length > 0) {
    lines.push('mcp_tools:')
    for (const [server, tools] of Object.entries(agent.mcp_tools)) {
      if (Array.isArray(tools)) {
        if (server === 'pantheon-memory' && tools.length > 2) {
          lines.push(`  ${server}:`)
          for (const t of tools) {
            lines.push(`    - ${t}`)
          }
        } else {
          lines.push(`  ${server}: [${tools.join(', ')}]`)
        }
      } else {
        lines.push(`  ${server}: ${tools}`)
      }
    }
  }

  if (Array.isArray(agent.skills) && agent.skills.length > 0) {
    lines.push('skills:')
    for (const skill of agent.skills) {
      lines.push(`  - ${skill}`)
    }
  }

  lines.push('---')
  return lines.join('\n')
}

export function generateAgentMarkdown(agent) {
  const fm = formatFrontmatter(agent)
  const body = (agent.body ?? '').trim()
  return `${fm}\n\n${body}\n`
}

export function buildRoster({ check = false } = {}) {
  if (!existsSync(ROSTER_PATH)) {
    console.error(`Roster manifest not found at ${ROSTER_PATH}`)
    process.exit(1)
  }

  const raw = readFileSync(ROSTER_PATH, 'utf8')
  const manifest = JSON.parse(raw)
  const lintErrors = lintRoster(manifest)
  if (lintErrors.length > 0) {
    for (const err of lintErrors) {
      console.error(`[LINT] ${err}`)
    }
    console.error('\n❌ Roster contract lint failed.')
    process.exit(1)
  }

  // Grants are rendered into two generated artifacts; a grant with no
  // `src/skills/<name>/SKILL.md` must fail here, before either is written.
  const grantErrors = lintSkillGrants(manifest)
  if (grantErrors.length > 0) {
    for (const err of grantErrors) {
      console.error(`[LINT] ${err}`)
    }
    console.error('\n❌ Roster skill grants reference skills that are not installed.')
    process.exit(1)
  }

  const agents = manifest.agents ?? {}
  const agentKeys = Object.keys(agents).sort()

  let hasDrift = false

  for (const key of agentKeys) {
    const agent = agents[key]
    const targetFile = join(AGENTS_DIR, `${key}.md`)
    const expected = generateAgentMarkdown(agent)

    if (check) {
      if (!existsSync(targetFile)) {
        console.error(`[DRIFT] Missing agent file: ${targetFile}`)
        hasDrift = true
        continue
      }
      const actual = readFileSync(targetFile, 'utf8')
      if (actual.trim() !== expected.trim()) {
        console.error(`[DRIFT] Content mismatch in: ${key}.md`)
        hasDrift = true
      }
    } else {
      writeFileSync(targetFile, expected, 'utf8')
    }
  }

  // Second projection of the same grants: `src/routing.yml` `agents.<id>.skills`.
  // The rewrite is surgical, so every other routing.yml section stays hand-edited.
  if (check) {
    const routingText = readFileSync(join(ROOT, 'src', 'routing.yml'), 'utf8')
    for (const entry of lintRoutingSkills(routingText, rosterSkills(manifest))) {
      console.error(`[DRIFT] ${entry}`)
      hasDrift = true
    }
  } else {
    const routing = syncRoutingSkills({ root: ROOT })
    for (const entry of routing.errors) {
      console.error(`[LINT] ${entry}`)
      hasDrift = true
    }
    if (routing.changed) {
      console.log('[OK] Rendered agents.<id>.skills from roster.json into src/routing.yml.')
    }
  }

  if (check) {
    if (hasDrift) {
      console.error('\n❌ Roster drift detected. Run `npm run build:roster` to synchronize.')
      process.exit(1)
    } else {
      console.log(`[OK] All ${agentKeys.length} agents are synchronized with roster.json.`)
    }
  } else {
    if (hasDrift) {
      console.error('\n❌ Roster generation hit structural errors in src/routing.yml.')
      process.exit(1)
    }
    console.log(`[OK] Successfully compiled ${agentKeys.length} agents from roster.json.`)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check')
  buildRoster({ check })
}
