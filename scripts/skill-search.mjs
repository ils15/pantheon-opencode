#!/usr/bin/env node
/**
 * skill-search.mjs — read-only search over the open skills ecosystem
 * (skills.sh via the `skills` CLI) for the discovery pipeline documented in
 * `docs/reference/native-decisions.md` and `src/agents/zeus.md`.
 *
 * The ladder this tool serves: installed skills first (one Jev
 * `mode: "skills"` call answers over the local pool); only when nothing fits
 * does the agent search the ecosystem, rank what came back with one typed
 * Jev choice question, and PROPOSE the project-scoped install to the user —
 * Pantheon never installs, and third-party skills are untrusted instructions.
 *
 * The `skills find` CLI prints ANSI-colored human text; this wrapper strips
 * the escapes and emits the parseable contract (`owner/repo@skill`,
 * install count, skills.sh URL) as JSON — the same contract the agent-side
 * inline parse follows. Read-only: it never adds, updates, or removes
 * skills, and no credentials cross it.
 *
 * Usage:
 *   node scripts/skill-search.mjs "<query>" [--limit 5] [--owner <owner>] [--raw]
 */

import { spawn as nodeSpawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export function spawnAsync(cmd, args, options = {}) {
  const { timeout, stdio = ['ignore', 'pipe', 'pipe'] } = options
  return new Promise((resolve) => {
    let settled = false
    let stdout = ''
    let stderr = ''
    let timer
    const finish = (result) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      resolve(result)
    }

    let child
    try {
      child = nodeSpawn(cmd, args, { stdio })
    } catch (error) {
      finish({ status: null, stdout: '', stderr: '', error })
      return
    }

    if (typeof timeout === 'number' && timeout > 0) {
      timer = setTimeout(() => {
        try {
          child.kill('SIGTERM')
        } catch {
          // ignore kill errors
        }
        const err = new Error(`Command timed out after ${timeout}ms`)
        err.code = 'ETIMEDOUT'
        finish({ status: null, stdout, stderr, error: err })
      }, timeout)
    }

    if (child.stdout) {
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        stdout += chunk
      })
    }
    if (child.stderr) {
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk) => {
        stderr += chunk
      })
    }

    child.on('error', (error) => {
      finish({ status: null, stdout, stderr, error })
    })

    child.on('close', (status) => {
      finish({ status, stdout, stderr })
    })
  })
}

const FIND_TIMEOUT_MS = 15_000
const DEFAULT_LIMIT = 5
/** SGR escape sequences are matched via the ESC codepoint (lint-clean, same semantics). */
const ANSI_SGR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const SKILL_LINE =
  /^([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+@[A-Za-z0-9._-]+)\s+([\d.,]+)\s*([KM]?)\s+installs$/
const URL_LINE = /^└?\s*(https:\/\/skills\.sh\/\S+)$/

/** Distinct query tokens the name actually matches (0 = no lexical tie). */
export function nameMatchScore(name, tokens) {
  const lower = String(name).toLowerCase()
  const unique = [...new Set(tokens)]
  const segments = lower.split(/[^a-z0-9]+/).filter(Boolean)
  // Short tokens ('to', 'ui') only count on a whole-segment match so they don't
  // match inside unrelated words ('skill-creator' contains 'to').
  const hit = (token) => (token.length > 2 ? lower.includes(token) : segments.includes(token))
  return unique.reduce((score, token) => score + (hit(token) ? 1 : 0), 0)
}

/** '578.8K' / '1.2M' / '489' → absolute integer installs (K=1e3, M=1e6). */
export function parseInstallCount(digits, suffix) {
  const base = Number(String(digits).replaceAll(',', ''))
  if (!Number.isFinite(base)) return null
  if (suffix === 'K') return Math.round(base * 1_000)
  if (suffix === 'M') return Math.round(base * 1_000_000)
  return Math.round(base)
}

/** Remove SGR escape sequences so the text lines become parseable. */
export function stripAnsi(text) {
  return String(text).replace(ANSI_SGR, '')
}

/**
 * Parse `skills find` output into ordered entries {skill, installs, url?}.
 * `limit` (default 5) caps the result; entries keep the CLI's printed order
 * (the ecosystem's own ranking), never re-sorted here.
 */
export function parseSkillSearchOutput(raw, { limit = DEFAULT_LIMIT } = {}) {
  const lines = stripAnsi(raw)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const found = []
  for (const line of lines) {
    const skillMatch = line.match(SKILL_LINE)
    if (skillMatch !== null) {
      if (found.length >= limit) continue
      found.push({
        skill: skillMatch[1],
        installs: parseInstallCount(skillMatch[2], skillMatch[3]),
        url: undefined,
      })
      continue
    }
    const urlMatch = line.match(URL_LINE)
    if (urlMatch !== null && found.length > 0) {
      const last = found[found.length - 1]
      if (last.url === undefined) last.url = urlMatch[1]
    }
  }
  return found
}

/** Run the ecosystem search once and return parsed entries. */
export async function searchSkills(
  query,
  { limit = DEFAULT_LIMIT, owner, spawn = spawnAsync } = {},
) {
  const args = ['skills', 'find', String(query)]
  if (owner !== undefined) args.push('--owner', String(owner))
  const result = await spawn('npx', args, {
    encoding: 'utf8',
    timeout: FIND_TIMEOUT_MS,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.error !== undefined) {
    return { ok: false, error: `skills search failed to start: ${result.error.message}` }
  }
  const raw = `${result.stdout ?? ''}`
  if (result.status !== 0 && raw.trim() === '') {
    return { ok: false, error: `skills search exited ${result.status}` }
  }
  const entries = parseSkillSearchOutput(raw, { limit })
  // Field finding (beta.13 §9): skills.sh intermittently answers "No skills
  // found" (exit 0) for queries that succeed on retry — an empty result is
  // AMBIGUOUS between "nothing exists" and "degraded". Retry once on empty;
  // when still empty the callers treat it as not-found (the cascade moves on).
  if (entries.length === 0) {
    const retry = await spawn('npx', args, {
      encoding: 'utf8',
      timeout: FIND_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const retryRaw = `${retry.stdout ?? ''}`
    const retried = parseSkillSearchOutput(retryRaw, { limit })
    if (retried.length > 0)
      return { ok: true, entries: retried, raw: retryRaw, emptyIsAmbiguous: false }
    return { ok: true, entries: [], raw, emptyIsAmbiguous: true }
  }
  return { ok: true, entries, raw, emptyIsAmbiguous: false }
}

const GITHUB_TIMEOUT_MS = 10_000
const ANTHROPIC_SKILLS_REPO = 'anthropics/skills'

/**
 * Tier 1: the canonical Anthropic catalog. Highest trust (curated upstream),
 * checked first so the canonical `pdf`/`docx`/`xlsx`/`mcp-builder` skills
 * outrank the third-party clones that skills.sh's ranking can surface.
 * Matches query tokens against catalog entry names; returns one entry per
 * matched name.
 */
export async function searchAnthropicCatalog(
  query,
  { limit = DEFAULT_LIMIT, spawn = spawnAsync } = {},
) {
  const result = await spawn(
    'gh',
    ['api', `repos/${ANTHROPIC_SKILLS_REPO}/contents/skills`, '--jq', '.[].name'],
    { encoding: 'utf8', timeout: GITHUB_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  if (result.error !== undefined || result.status !== 0) {
    return { ok: false, error: 'anthropic catalog lookup failed (gh api)' }
  }
  const tokens = String(query)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1)
  const names = String(result.stdout ?? '')
    .split('\n')
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
  // Field finding (beta.5 battery): the canonical boost must not bury the
  // literal match — a single weak token hit ('webapp-testing' for a
  // 'contract testing' query) ranked above a two-token third-party match.
  // Within the tier, order by match quality; the merge sorts cross-tier.
  const scored = names.map((name) => ({
    name,
    score: nameMatchScore(name, tokens),
  }))
  const matched = scored
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)
    .map((entry) => entry.name)
  return {
    ok: true,
    entries: matched.slice(0, limit).map((name) => ({
      skill: `${ANTHROPIC_SKILLS_REPO}@${name}`,
      installs: null,
      url: `https://github.com/${ANTHROPIC_SKILLS_REPO}/tree/main/skills/${name}`,
      source: 'anthropic',
    })),
  }
}

/**
 * Tier 3: raw GitHub code search over every `SKILL.md` (the widest net —
 * orders of magnitude beyond the skills.sh index, and the weakest trust:
 * every hit is unreviewed third-party instructions).
 */
export async function searchGithubSkills(
  query,
  { limit = DEFAULT_LIMIT, spawn = spawnAsync } = {},
) {
  const terms = String(query)
    .split(/\s+/)
    .filter((term) => term.length > 1)
    .slice(0, 3)
    .map((term) => encodeURIComponent(term))
    .join('+')
  if (terms === '') return { ok: true, entries: [] }
  const result = await spawn(
    'gh',
    ['api', `search/code?q=filename:SKILL.md+${terms}&per_page=${Math.min(limit, 10)}`],
    { encoding: 'utf8', timeout: GITHUB_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  if (result.error !== undefined || result.status !== 0) {
    return { ok: false, error: 'github code search failed (gh api)' }
  }
  let parsed
  try {
    parsed = JSON.parse(String(result.stdout ?? '{}'))
  } catch {
    return { ok: false, error: 'github code search returned non-JSON output' }
  }
  const items = Array.isArray(parsed.items) ? parsed.items : []
  return {
    ok: true,
    entries: items.slice(0, limit).map((item) => {
      const repo = String(item?.repository?.full_name ?? 'unknown/repo')
      const path = String(item?.path ?? 'SKILL.md')
      const parts = path.split('/').filter(Boolean)
      const name = parts.length >= 2 ? parts[parts.length - 2] : repo.split('/').at(-1) || 'skill'
      const branch = String(item?.repository?.default_branch ?? 'main')
      return {
        skill: `${repo}@${name}`,
        installs: null,
        url: `https://github.com/${repo}/blob/${branch}/${path}`,
        source: 'github',
      }
    }),
  }
}

/**
 * The trust cascade: anthropic (canonical) → skills-sh (install-count
 * signal, unreviewed) → github (widest, least trusted). Tier order is the
 * recommendation order; callers may narrow with `sources`.
 */
export const SKILL_SEARCH_SOURCES = Object.freeze(['anthropic', 'skills-sh', 'github'])

const SEARCH_CACHE = new Map()
const CACHE_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours
/** A source that ran out of time is left alone for this long: without a network it would again. */
const UNREACHABLE_MS = 5 * 60 * 1000
const unreachableUntil = new Map()

/** `spawn` whose commands share one deadline, so a retry cannot double the wait. */
function withDeadline(spawn, waitMs) {
  const deadline = Date.now() + waitMs
  return (cmd, args, options = {}) => {
    const left = Math.max(1, deadline - Date.now())
    return spawn(cmd, args, { ...options, timeout: Math.min(options.timeout ?? left, left) })
  }
}

export async function searchSkillSources(
  query,
  { limit = DEFAULT_LIMIT, owner, sources = SKILL_SEARCH_SOURCES, spawn = spawnAsync, waitMs } = {},
) {
  const cacheKey = JSON.stringify({
    query: String(query).toLowerCase().trim(),
    limit,
    owner,
    sources,
  })
  if (spawn === spawnAsync && SEARCH_CACHE.has(cacheKey)) {
    const cached = SEARCH_CACHE.get(cacheKey)
    if (Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.result
    }
  }

  const perTier = Math.max(1, limit)
  const out = []
  const failures = []
  const settled = await Promise.all(
    sources.map(async (source) => {
      if (waitMs !== undefined && Date.now() < (unreachableUntil.get(source) ?? 0)) {
        return { source, result: { ok: false, error: 'did not answer in time a moment ago' } }
      }
      const started = Date.now()
      const run = waitMs === undefined ? spawn : withDeadline(spawn, waitMs)
      const result =
        source === 'anthropic'
          ? await searchAnthropicCatalog(query, { limit: perTier, spawn: run })
          : source === 'skills-sh'
            ? await searchSkills(query, { limit: perTier, owner, spawn: run })
            : source === 'github'
              ? await searchGithubSkills(query, { limit: perTier, spawn: run })
              : { ok: false, error: `unknown source: ${source}` }
      if (waitMs !== undefined && !result.ok && Date.now() - started >= waitMs) {
        unreachableUntil.set(source, Date.now() + UNREACHABLE_MS)
      }
      return { source, result }
    }),
  )
  for (const { source, result } of settled) {
    if (result.ok) out.push(...result.entries.map((entry) => ({ ...entry, source })))
    else failures.push(`${source}: ${result.error}`)
  }
  // Cross-tier order: lexical relevance first (the canonical boost must not
  // bury the literal match — field finding, beta.5 battery: 'webapp-testing'
  // outranked 'contract-testing' for a 'contract testing' query), then the
  // trust cascade, then install count.
  const tokens = String(query)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1)
  const tierWeight = (source) => SKILL_SEARCH_SOURCES.indexOf(source)
  const installsWeight = (entry) =>
    typeof entry.installs === 'number' ? -entry.installs : Number.MAX_SAFE_INTEGER
  const skillName = (entry) => String(entry.skill).split('@').at(-1) ?? ''
  out.sort((left, right) => {
    const lScore = nameMatchScore(skillName(left), tokens)
    const rScore = nameMatchScore(skillName(right), tokens)
    if (lScore !== rScore) return rScore - lScore
    const tier = tierWeight(left.source) - tierWeight(right.source)
    if (tier !== 0) return tier
    return installsWeight(left) - installsWeight(right)
  })
  const finalResult = {
    ok: failures.length < sources.length,
    entries: out.slice(0, limit),
    failures,
  }
  if (spawn === spawnAsync && finalResult.ok && failures.length === 0) {
    SEARCH_CACHE.set(cacheKey, { timestamp: Date.now(), result: finalResult })
  }
  return finalResult
}

async function main(args = process.argv.slice(2)) {
  const get = (flag) => {
    const i = args.indexOf(flag)
    return i >= 0 ? args[i + 1] : undefined
  }
  const query = args.find((a) => !a.startsWith('--'))
  if (query === undefined) {
    console.error(
      'usage: node scripts/skill-search.mjs "<query>" [--limit 5(total, merged across tiers)] [--sources anthropic,skills-sh,github] [--owner <owner>] [--raw]',
    )
    process.exit(1)
  }
  const sourcesArg = get('--sources')
  const sources =
    sourcesArg === undefined
      ? SKILL_SEARCH_SOURCES
      : sourcesArg
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
  const result = await searchSkillSources(query, {
    limit: Number(get('--limit') ?? DEFAULT_LIMIT),
    owner: get('--owner'),
    sources,
  })
  if (args.includes('--raw')) {
    const skillsSh = result.entries.filter((e) => e.source === 'skills-sh')
    console.log(JSON.stringify(skillsSh, null, 1))
    return
  }
  if (result.failures.length > 0) {
    for (const failure of result.failures) console.error(`warning: ${failure}`)
  }
  if (result.entries.length === 0 && result.failures.length === sources.length) {
    console.error('all sources failed')
    process.exit(1)
  }
  console.log(JSON.stringify(result.entries, null, 1))
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href

if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
