#!/usr/bin/env node
/**
 * docs-check-cookbook.mjs — enforce parity between Pantheon's shipped
 * commands, TUI surfaces, core native workflows, package minor version,
 * and both Practical Cookbooks (docs/guides/cookbook.md & docs/pt-BR/guides/cookbook.md).
 *
 * Exits 1 when either cookbook drifts behind code or version bumps.
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const REQUIRED_CORE_MARKERS = [
  'ast_search',
  'ast_rewrite',
  'hashline_edit',
  'pantheon_step_ledger',
  'pantheon_worktree',
  'pantheon_review_verdict',
  'detect_stack',
  'pantheon_agent_forge',
  'memory_search',
  'APPROVE',
  'APPROVE_WITH_NOTES',
  'BLOCK',
]

export const STALE_COOKBOOK_PATTERNS = [
  {
    pattern: /\bPASS_WITH_NOTES\b/,
    reason: 'obsolete verdict label PASS_WITH_NOTES (use APPROVE / APPROVE_WITH_NOTES / BLOCK)',
  },
]

/**
 * Retired slash names that must never be resurrected as a command name or
 * alias. `/pantheon-updates`, `/pantheon-whats-new` (`/whats-new`) and
 * `/dispatch` (`/pantheon-dispatch`) were consolidated into
 * `/pantheon-settings`, the automatic What's New card, and `/pantheon-cockpit`.
 */
export const RETIRED_COMMAND_NAMES = Object.freeze([
  'pantheon-updates',
  'pantheon-whats-new',
  'whats-new',
  'pantheon-dispatch',
  'dispatch',
])

const COMMAND_TOKEN_RE = /^[a-z0-9][a-z0-9-]*$/

function parseQuotedTokens(raw) {
  if (!raw) return []
  return [...raw.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1])
}

/**
 * Registry-based command discovery (no positional windows): server commands
 * come from the CANONICAL_SLASH_COMMANDS block in src/plugin.ts (including
 * any per-entry `aliases: [...]`), TUI commands from every
 * `slash: { name, aliases? }` registration in the TUI entry file. The prior
 * extractor sliced 2500 chars after two layer functions and read `name:`
 * only, so aliases were invisible and late registrations silently dropped.
 */
export function extractCommandRegistry({ pluginSource = '', tuiSource = '' } = {}) {
  const server = []
  const blockMatch = /const CANONICAL_SLASH_COMMANDS[^=]*=\s*\[([\s\S]*?)\n\]/.exec(pluginSource)
  if (blockMatch) {
    for (const match of blockMatch[1].matchAll(/\{\s*name:\s*['"]([a-z0-9-]+)['"]([\s\S]*?)\}/g)) {
      const aliasBlock = /aliases:\s*\[([^\]]*)\]/.exec(match[2] ?? '')
      server.push({
        name: match[1],
        aliases: aliasBlock ? parseQuotedTokens(aliasBlock[1]) : [],
        source: 'server',
      })
    }
  }

  const tui = []
  for (const match of tuiSource.matchAll(
    /slash:\s*\{\s*name:\s*['"]([a-z0-9-]+)['"]\s*(?:,\s*aliases:\s*\[([^\]]*)\])?/g,
  )) {
    tui.push({
      name: match[1],
      aliases: match[2] ? parseQuotedTokens(match[2]) : [],
      source: 'tui',
    })
  }

  const commands = [...server, ...tui]
  return { server, tui, commands, aliases: commands.flatMap((c) => c.aliases) }
}

/**
 * Schema validation for the registry (deliberately not a golden exact set —
 * new commands like /pantheon-teamwork may join): unique valid names,
 * unique valid aliases that collide with nothing, no retired resurrections.
 */
export function validateCommandRegistry(registry) {
  const findings = []
  const commands = registry?.commands ?? []
  const retired = new Set(RETIRED_COMMAND_NAMES)
  const nameSources = new Map()
  const aliasOwners = new Map()

  for (const cmd of commands) {
    if (!COMMAND_TOKEN_RE.test(cmd.name)) {
      findings.push(`invalid command name '${cmd.name}' (${cmd.source ?? 'unknown'})`)
    }
    if (retired.has(cmd.name)) {
      findings.push(`retired command /${cmd.name} resurrected (${cmd.source ?? 'unknown'})`)
    }
    const sources = nameSources.get(cmd.name) ?? []
    sources.push(cmd.source ?? 'unknown')
    nameSources.set(cmd.name, sources)
    for (const alias of cmd.aliases ?? []) {
      if (!COMMAND_TOKEN_RE.test(alias)) {
        findings.push(`invalid alias '${alias}' for /${cmd.name}`)
      }
      if (retired.has(alias)) {
        findings.push(
          `retired alias /${alias} resurrected (of /${cmd.name}, ${cmd.source ?? 'unknown'})`,
        )
      }
      const owners = aliasOwners.get(alias) ?? []
      owners.push(cmd.name)
      aliasOwners.set(alias, owners)
    }
  }

  for (const [name, sources] of nameSources) {
    if (sources.length > 1) {
      findings.push(`duplicate command name /${name} (${sources.join(', ')})`)
    }
  }
  for (const [alias, owners] of aliasOwners) {
    if (owners.length > 1) {
      findings.push(`duplicate alias /${alias} (of ${owners.map((o) => `/${o}`).join(', ')})`)
    }
    if (nameSources.has(alias)) {
      findings.push(
        `alias /${alias} (of ${owners.map((o) => `/${o}`).join(', ')}) collides with command /${alias}`,
      )
    }
  }
  return findings
}

function expectedMinorTag(version) {
  const match = /^(\d+)\.(\d+)\./.exec(String(version ?? '').trim())
  return match ? `v${match[1]}.${match[2]}` : null
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function checkCookbookDocument(
  label,
  content,
  { expectedTag, commands, aliases = [], coreMarkers },
) {
  const findings = []
  if (!expectedTag) {
    findings.push(`${label}: could not determine package.json major.minor version`)
  } else {
    const tagMarker = `<!-- pantheon:cookbook-version ${expectedTag} -->`
    if (!content.includes(tagMarker)) {
      findings.push(
        `${label}: missing current minor sync marker '${tagMarker}' — review and update recipes for ${expectedTag}`,
      )
    }
  }

  for (const cmd of commands) {
    const cmdRe = new RegExp(`/${escapeRegExp(cmd)}(?![a-z0-9-])`)
    if (!cmdRe.test(content)) {
      findings.push(`${label}: missing documented command /${cmd}`)
    }
  }

  for (const { alias, name } of aliases) {
    const aliasRe = new RegExp(`/${escapeRegExp(alias)}(?![a-z0-9-])`)
    if (!aliasRe.test(content)) {
      findings.push(`${label}: missing documented alias /${alias} (of /${name})`)
    }
  }

  for (const marker of coreMarkers) {
    const markerRe = new RegExp(`\\b${escapeRegExp(marker)}\\b`)
    if (!markerRe.test(content)) {
      findings.push(`${label}: missing v2.2+ core workflow/tool marker '${marker}'`)
    }
  }

  for (const rule of STALE_COOKBOOK_PATTERNS) {
    if (rule.pattern.test(content)) {
      findings.push(`${label}: contains ${rule.reason}`)
    }
  }

  return findings
}

export function checkCookbookParity(rootDir = ROOT) {
  const findings = []
  const pkgPath = join(rootDir, 'package.json')
  const pluginPath = join(rootDir, 'src', 'plugin.ts')
  const tuiPath = join(rootDir, 'src', 'plugins', 'tui', 'src', 'index.tsx')
  const enPath = join(rootDir, 'docs', 'guides', 'cookbook.md')
  const ptPath = join(rootDir, 'docs', 'pt-BR', 'guides', 'cookbook.md')

  if (!existsSync(pkgPath)) {
    return {
      findings: ['package.json missing'],
      discoveredCommands: [],
      discoveredAliases: [],
      registry: { server: [], tui: [], commands: [], aliases: [] },
      expectedTag: null,
    }
  }
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const expectedTag = expectedMinorTag(pkg.version)

  const registry = extractCommandRegistry({
    pluginSource: existsSync(pluginPath) ? readFileSync(pluginPath, 'utf8') : '',
    tuiSource: existsSync(tuiPath) ? readFileSync(tuiPath, 'utf8') : '',
  })
  findings.push(...validateCommandRegistry(registry))
  const discoveredCommands = [...new Set(registry.commands.map((c) => c.name))]
  const discoveredAliases = [...new Set(registry.aliases)]
  const aliasOwners = registry.commands.flatMap((c) =>
    c.aliases.map((alias) => ({ alias, name: c.name })),
  )

  if (discoveredCommands.length === 0) {
    findings.push(
      'Unable to discover any canonical slash commands in src/plugin.ts or TUI index.tsx',
    )
  }

  for (const [label, filePath] of [
    ['docs/guides/cookbook.md', enPath],
    ['docs/pt-BR/guides/cookbook.md', ptPath],
  ]) {
    if (!existsSync(filePath)) {
      findings.push(`${label}: file missing`)
      continue
    }
    const content = readFileSync(filePath, 'utf8')
    findings.push(
      ...checkCookbookDocument(label, content, {
        expectedTag,
        commands: discoveredCommands,
        aliases: aliasOwners,
        coreMarkers: REQUIRED_CORE_MARKERS,
      }),
    )
  }

  return { findings, discoveredCommands, discoveredAliases, registry, expectedTag }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href

if (isDirectRun) {
  const { findings, discoveredCommands, discoveredAliases, expectedTag } = checkCookbookParity(ROOT)
  if (findings.length > 0) {
    console.error(`docs:check-cookbook failed (${findings.length} finding(s)):`)
    for (const finding of findings) {
      console.error(`  - ${finding}`)
    }
    process.exitCode = 1
  } else {
    console.log(
      `docs:check-cookbook OK — EN + pt-BR cookbooks match ${expectedTag} (${discoveredCommands.length} commands, ${discoveredAliases.length} aliases, ${REQUIRED_CORE_MARKERS.length} core markers).`,
    )
  }
}
