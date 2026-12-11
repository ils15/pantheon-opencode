#!/usr/bin/env node
/**
 * routing-skills.mjs — render the per-agent skill grants into `src/routing.yml`.
 *
 * `agents.<id>.skills` in `src/agents/roster.json` is the single source of the
 * grant list. `npm run build:roster` renders it into each agent's frontmatter;
 * this module renders the same list into `src/routing.yml`, which the local
 * decision router reads at runtime to filter recommended skills
 * (`src/pantheon/local-orchestration.ts`).
 *
 * The rewrite is surgical: only the `    skills:` key and its `    - <skill>`
 * items inside each `  <agent>:` block are replaced. Every other byte of
 * `routing.yml` — presets, capabilities, handoffs, formatting — is preserved,
 * so the file stays hand-editable for everything it contains besides grants.
 *
 * Usage:
 *   node scripts/routing-skills.mjs          # rewrite the skill blocks
 *   node scripts/routing-skills.mjs --check  # fail on drift; writes nothing
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export const ROSTER_PATH = join('src', 'agents', 'roster.json')
export const ROUTING_PATH = join('src', 'routing.yml')

const AGENT_HEADER_INDENT = 2
const SKILLS_KEY = `${' '.repeat(4)}skills:`
const ITEM_PREFIX = `${' '.repeat(4)}- `

/** Split text into `{ body, eol }` lines so re-emitted lines keep their ending. */
function toLines(text) {
  if (text === '') return []
  return (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).map((line) => {
    const match = line.match(/^([\s\S]*?)(\r?\n)?$/)
    return { body: match[1] ?? '', eol: match[2] ?? '' }
  })
}

function indentOf(body) {
  return body.length - body.trimStart().length
}

/** Locate the `  <agent>:` block: from its header to the next key at <= 2 indents. */
function agentBlockRange(lines, agentId) {
  const header = `${' '.repeat(AGENT_HEADER_INDENT)}${agentId}:`
  const start = lines.findIndex((line) => line.body === header)
  if (start === -1) return null
  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    const body = lines[index].body
    if (body.trim() === '') continue
    if (indentOf(body) <= AGENT_HEADER_INDENT) {
      end = index
      break
    }
  }
  return { start, end }
}

/**
 * Locate the `skills:` entry inside an agent range.
 *
 * Returns `{ keyIndex, inline, firstItem, endItem, eol }`. For the block form,
 * `[firstItem, endItem)` spans the current `    - <skill>` items (empty when
 * the list is empty); `inline` is true for the one-line `skills: []` form.
 */
function skillsBlockRange(lines, block) {
  for (let index = block.start + 1; index < block.end; index += 1) {
    const body = lines[index].body
    if (body !== SKILLS_KEY && !body.startsWith(`${SKILLS_KEY} `)) continue
    let endItem = index + 1
    while (endItem < block.end && lines[endItem].body.startsWith(ITEM_PREFIX)) {
      endItem += 1
    }
    return {
      keyIndex: index,
      inline: body !== SKILLS_KEY,
      firstItem: index + 1,
      endItem,
      eol: lines[index].eol || '\n',
    }
  }
  return null
}

/** The canonical grants from the roster, in roster order. */
export function rosterSkills(manifest) {
  const skills = {}
  for (const [agentId, agent] of Object.entries(manifest.agents ?? {})) {
    skills[agentId] = Array.isArray(agent?.skills) ? [...agent.skills] : []
  }
  return skills
}

export function readRosterSkills({ root = ROOT } = {}) {
  const manifest = JSON.parse(readFileSync(join(root, ROSTER_PATH), 'utf8'))
  return rosterSkills(manifest)
}

/** The `skills:` lines the roster demands, in roster order. */
function renderSkillsLines(grants, eol) {
  if (grants.length === 0) return [{ body: `${SKILLS_KEY} []`, eol }]
  return grants.map((skill) => ({ body: `${ITEM_PREFIX}${skill}`, eol }))
}

/** Rewrite the per-agent skill blocks; returns `{ text, errors }`. */
export function applyRoutingSkills(routingText, skillsByAgent) {
  const lines = toLines(routingText)
  const errors = []

  for (const agentId of Object.keys(skillsByAgent)) {
    const block = agentBlockRange(lines, agentId)
    if (block === null) {
      errors.push(`src/routing.yml has no "  ${agentId}:" block to render grants into`)
      continue
    }
    const range = skillsBlockRange(lines, block)
    if (range === null) {
      errors.push(
        `src/routing.yml "${agentId}" block has no "${SKILLS_KEY}" key to render grants into`,
      )
      continue
    }
    const rendered = renderSkillsLines(skillsByAgent[agentId], range.eol)
    if (range.inline) {
      lines.splice(range.keyIndex, 1, ...rendered)
    } else {
      lines.splice(range.firstItem, range.endItem - range.firstItem, ...rendered)
    }
  }

  return { text: lines.map((line) => line.body + line.eol).join(''), errors }
}

/** Compare the committed grants with the roster; returns human-readable drift. */
export function lintRoutingSkills(routingText, skillsByAgent) {
  const { text, errors } = applyRoutingSkills(routingText, skillsByAgent)
  if (errors.length > 0 || text === routingText) return [...errors]

  const lines = toLines(routingText)
  const drift = []
  for (const agentId of Object.keys(skillsByAgent)) {
    const block = agentBlockRange(lines, agentId)
    const range = block === null ? null : skillsBlockRange(lines, block)
    const actual =
      range === null || range.inline
        ? []
        : lines
            .slice(range.firstItem, range.endItem)
            .map((line) => line.body.slice(ITEM_PREFIX.length))
    const expected = skillsByAgent[agentId]
    if (JSON.stringify(actual) === JSON.stringify(expected)) continue
    drift.push(
      `src/routing.yml agents.${agentId}.skills differs from roster.json: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    )
  }
  if (drift.length === 0) {
    drift.push('src/routing.yml skill grants differ from roster.json after rendering')
  }
  return drift
}

/**
 * Synchronize (or check) the committed skill grants.
 *
 * @returns {{ check: boolean, changed: boolean, errors: string[] }}
 */
export function syncRoutingSkills({ root = ROOT, check = false } = {}) {
  const skillsByAgent = readRosterSkills({ root })
  const routingPath = join(root, ROUTING_PATH)
  const current = readFileSync(routingPath, 'utf8')
  const { text, errors } = applyRoutingSkills(current, skillsByAgent)
  if (errors.length > 0 || text === current) return { check, changed: false, errors }
  if (!check) writeFileSync(routingPath, text, 'utf8')
  return { check, changed: true, errors }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href

if (invokedDirectly) {
  const check = process.argv.includes('--check')
  const current = readFileSync(join(ROOT, ROUTING_PATH), 'utf8')
  const skillsByAgent = readRosterSkills({ root: ROOT })
  const drift = check ? lintRoutingSkills(current, skillsByAgent) : []

  if (drift.length > 0) {
    for (const entry of drift) console.error(`[DRIFT] ${entry}`)
    console.error(
      '\n❌ src/routing.yml skill grants are out of date. Run `npm run build:roster` (or `npm run build:routing-skills`) and commit the result.',
    )
    process.exitCode = 1
  } else {
    const result = syncRoutingSkills({ root: ROOT, check })
    for (const entry of result.errors) console.error(`[DRIFT] ${entry}`)
    if (result.errors.length > 0) {
      process.exitCode = 1
    } else if (result.changed) {
      console.log(`[OK] Rendered agents.<id>.skills from ${ROSTER_PATH} into ${ROUTING_PATH}.`)
    } else {
      console.log('[OK] src/routing.yml skill grants match roster.json.')
    }
  }
}
