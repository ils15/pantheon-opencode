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

const TOP_LEVEL_INDENT = 0
const AGENT_HEADER_INDENT = 2
const SKILLS_INDENT = 4
const SKILLS_KEY = `${' '.repeat(SKILLS_INDENT)}skills:`
const ITEM_PREFIX = `${' '.repeat(SKILLS_INDENT)}- `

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

function isBlank(body) {
  return body.trim() === ''
}

function isComment(body) {
  return body.trimStart().startsWith('#')
}

/** A YAML list item line (`- x`), regardless of its indentation. */
function isItemLine(body) {
  const trimmed = body.trimStart()
  return trimmed.startsWith('- ') || trimmed === '-'
}

/** The next non-blank line index in `[from, end)`, or -1. */
function nextContentIndex(lines, from, end) {
  for (let index = from; index < end; index += 1) {
    if (!isBlank(lines[index].body)) return index
  }
  return -1
}

/**
 * Locate a top-level YAML mapping: the `<key>:` line at indent 0 through the
 * next indent-0 key. `agents:` and `handoffs:` both nest a `  zeus:` key, so
 * agent lookups must stay inside the `agents:` span; searching the whole file
 * would rewrite the first `  <agent>:` it finds anywhere.
 */
export function topLevelBlockRange(lines, key) {
  const header = `${key}:`
  const start = lines.findIndex(
    (line) => indentOf(line.body) === TOP_LEVEL_INDENT && line.body.trimEnd() === header,
  )
  if (start === -1) return null
  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    const body = lines[index].body
    if (isBlank(body) || isComment(body)) continue
    if (indentOf(body) === TOP_LEVEL_INDENT) {
      end = index
      break
    }
  }
  return { start, end }
}

/** Locate the `  <agent>:` block inside the `agents:` mapping. */
function agentBlockRange(lines, agentId, agentsRange) {
  const header = `${' '.repeat(AGENT_HEADER_INDENT)}${agentId}:`
  for (let index = agentsRange.start + 1; index < agentsRange.end; index += 1) {
    if (lines[index].body.trimEnd() !== header) continue
    let end = agentsRange.end
    for (let scan = index + 1; scan < agentsRange.end; scan += 1) {
      const body = lines[scan].body
      if (isBlank(body) || isComment(body)) continue
      if (indentOf(body) <= AGENT_HEADER_INDENT) {
        end = scan
        break
      }
    }
    return { start: index, end }
  }
  return null
}

/**
 * Locate the `skills:` entry inside an agent range.
 *
 * Returns `{ keyIndex, inline, firstItem, endItem, eol, error }`. For the block
 * form, `[firstItem, endItem)` spans everything the generator owns; `inline` is
 * true for the one-line `skills: []` form. A comment indented below the item
 * level terminates the list — it belongs to the surrounding document and is
 * preserved. Every other line in that span must be exactly `    - <skill>`;
 * a differently indented item, a `    #` comment, or a blank line between items
 * is a malformation. The old scanner silently skipped those lines, so the splice
 * inserted canonical items *before* the leftovers and left duplicated or
 * misplaced grants behind, and the old `--check` was too permissive to report
 * it. Such shapes now set `error` and the whole span is replaced, never
 * duplicated.
 */
function skillsBlockRange(lines, block, agentId) {
  for (let index = block.start + 1; index < block.end; index += 1) {
    const body = lines[index].body
    if (body !== SKILLS_KEY && !body.startsWith(`${SKILLS_KEY} `)) continue
    const eol = lines[index].eol
    if (body !== SKILLS_KEY) {
      return {
        keyIndex: index,
        inline: true,
        firstItem: index,
        endItem: index + 1,
        eol,
        trailingEol: eol,
        error: null,
      }
    }

    let endItem = index + 1
    let error = null
    for (let scan = index + 1; scan < block.end; ) {
      const candidate = lines[scan].body
      if (isBlank(candidate)) {
        const next = nextContentIndex(lines, scan, block.end)
        if (next === -1) break
        const nextBody = lines[next].body
        if (isItemLine(nextBody)) {
          error ??= `src/routing.yml "${agentId}" skills list has a blank line between items at line ${scan + 1} — keep the grants contiguous`
          endItem = next + 1
          scan = next + 1
          continue
        }
        if (indentOf(nextBody) <= SKILLS_INDENT) break
        error ??= `src/routing.yml "${agentId}" skills list has an unsupported line at line ${next + 1}: ${nextBody.trim()}`
        scan = next
        continue
      }
      if (isComment(candidate)) {
        // A comment indented below the item level belongs to the surrounding
        // document: it ends the grant list rather than sitting between items.
        if (indentOf(candidate) < SKILLS_INDENT) break
        error ??= `src/routing.yml "${agentId}" skills list has a comment between items at line ${scan + 1}: ${candidate.trim()} — move it above the "skills:" key`
        endItem = scan + 1
        scan += 1
        continue
      }
      const indent = indentOf(candidate)
      if (isItemLine(candidate)) {
        if (indent !== SKILLS_INDENT) {
          error ??= `src/routing.yml "${agentId}" skills list has a ${indent}-space item at line ${scan + 1}: ${candidate.trim()} — items must be exactly 4 spaces and "- <skill>"`
        }
        endItem = scan + 1
        scan += 1
        continue
      }
      if (indent <= SKILLS_INDENT) break
      error ??= `src/routing.yml "${agentId}" skills list has an unsupported line at line ${scan + 1}: ${candidate.trim()}`
      endItem = scan + 1
      scan += 1
    }

    // The eol of the last line in the replaced span (the key line itself when
    // the span is empty): a span ending the file without a trailing newline
    // must not gain one when re-rendered.
    const trailingEol = endItem > index + 1 ? lines[endItem - 1].eol : eol
    return {
      keyIndex: index,
      inline: false,
      firstItem: index + 1,
      endItem,
      eol,
      trailingEol,
      error,
    }
  }
  return null
}

/**
 * Resolve one agent's grants block inside `agents:`.
 *
 * Returns `{ range, error }`; `error` names a misplaced/missing header or the
 * missing `skills:` key so the caller never guesses.
 */
function locateSkills(lines, agentId, agentsRange) {
  const block = agentBlockRange(lines, agentId, agentsRange)
  if (block === null) {
    const header = `${' '.repeat(AGENT_HEADER_INDENT)}${agentId}:`
    const outside = lines.some(
      (line, index) =>
        (index < agentsRange.start || index >= agentsRange.end) && line.body.trimEnd() === header,
    )
    return {
      range: null,
      error: outside
        ? `src/routing.yml "  ${agentId}:" header appears outside the top-level "agents:" mapping — grants are rendered only inside agents:`
        : `src/routing.yml has no "  ${agentId}:" block to render grants into`,
    }
  }
  const range = skillsBlockRange(lines, block, agentId)
  return {
    range,
    error:
      range === null
        ? `src/routing.yml "${agentId}" block has no "${SKILLS_KEY}" key to render grants into`
        : null,
  }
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

/**
 * The `skills:` lines the roster demands, in roster order.
 *
 * The caller splices these lines over a span whose shape depends on the
 * existing form, so the rendered lines must match that form:
 *   - inline (`skills: []`) replaced by non-empty grants must keep the key
 *     line — items alone would leave a bare `- <skill>` list, invalid YAML
 *     that `--check` then rejects as a missing key;
 *   - block form replaced by empty grants must collapse the key line into
 *     the inline `skills: []` form — splicing it into the item span alone
 *     would duplicate the key.
 * `inline` selects the first shape; the empty-block collapse is the
 * caller's splice decision (see `applyRoutingSkills`).
 */
function renderSkillsLines(grants, eol, inline, trailingEol = eol) {
  // Intermediate lines always end their line; the final rendered line keeps
  // the replaced span's own ending, which is '' when the span ended the file
  // without a trailing newline.
  const lineEol = eol || '\n'
  if (grants.length === 0) return [{ body: `${SKILLS_KEY} []`, eol: trailingEol }]
  const items = grants.map((skill, position) => ({
    body: `${ITEM_PREFIX}${skill}`,
    eol: position === grants.length - 1 ? trailingEol : lineEol,
  }))
  return inline ? [{ body: SKILLS_KEY, eol: lineEol }, ...items] : items
}

/** Rewrite the per-agent skill blocks; returns `{ text, errors }`. */
export function applyRoutingSkills(routingText, skillsByAgent) {
  const lines = toLines(routingText)

  if (topLevelBlockRange(lines, 'agents') === null) {
    return {
      text: routingText,
      errors: ['src/routing.yml has no top-level "agents:" mapping to render grants into'],
    }
  }

  const errors = []

  for (const agentId of Object.keys(skillsByAgent)) {
    // Recompute per agent: a rewrite shifts every line index below it.
    const agentsRange = topLevelBlockRange(lines, 'agents')
    const located = locateSkills(lines, agentId, agentsRange)
    if (located.range === null) {
      errors.push(located.error)
      continue
    }
    const { range } = located
    if (range.error) errors.push(range.error)
    const grants = skillsByAgent[agentId]
    const rendered = renderSkillsLines(grants, range.eol, range.inline, range.trailingEol)
    if (range.inline) {
      lines.splice(range.keyIndex, 1, ...rendered)
    } else if (grants.length === 0) {
      // Empty grants in block form collapse key + items into the single
      // inline line; splicing only the item span would duplicate the key.
      lines.splice(range.keyIndex, range.endItem - range.keyIndex, ...rendered)
    } else {
      // Items inserted after a bare `skills:` key that was the file's last
      // line (no eol) would glue onto the key line; terminate the key first.
      if (range.firstItem === range.endItem && lines[range.keyIndex].eol === '') {
        lines[range.keyIndex].eol = '\n'
      }
      lines.splice(range.firstItem, range.endItem - range.firstItem, ...rendered)
    }
  }

  // Preserve the input's trailing-newline shape exactly: no non-final line
  // may lose its ending, and the final line keeps the input's ending.
  for (let index = 0; index < lines.length - 1; index += 1) {
    if (lines[index].eol === '') lines[index].eol = '\n'
  }
  if (lines.length > 0) {
    const lastLine = lines[lines.length - 1]
    if (routingText.endsWith('\n')) {
      if (lastLine.eol === '') lastLine.eol = '\n'
    } else {
      lastLine.eol = ''
    }
  }

  return { text: lines.map((line) => line.body + line.eol).join(''), errors }
}

/** Compare the committed grants with the roster; returns human-readable drift. */
export function lintRoutingSkills(routingText, skillsByAgent) {
  const { text, errors } = applyRoutingSkills(routingText, skillsByAgent)
  if (errors.length > 0 || text === routingText) return [...errors]

  const lines = toLines(routingText)
  const agentsRange = topLevelBlockRange(lines, 'agents')
  const drift = []
  for (const agentId of Object.keys(skillsByAgent)) {
    const range = agentsRange === null ? null : locateSkills(lines, agentId, agentsRange).range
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
