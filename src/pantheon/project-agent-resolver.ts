/**
 * Confined resolver for project-local custom agents used by delegation
 * decisions (`<root>/.opencode/agents/<slug>.md`).
 *
 * Security contract (fail-closed at every step; this module never throws):
 *  1. Denylist (`general`/`explore`) and canonical targets resolve with ZERO
 *     filesystem access — denylist first, then canonical.
 *  2. Custom targets must match the strict forge slug shape, resolve via
 *     `realpath` to a regular file contained in
 *     `realpath(<root>/.opencode/agents/)` (anti-symlink-escape), and fit a
 *     size cap checked before reading.
 *  3. Only top-level SCALAR frontmatter keys are read (`name`, `mode`);
 *     nested blocks (e.g. `permission:`) are ignored. `name` absent means the
 *     filename is the identity (DQ2); a present divergent `name` denies.
 *     `mode` must be `subagent` or `all`; absent mode denies (DQ1).
 *  4. `stat` runs on every non-canonical decision; the scalar parse is cached
 *     by (path, ino, mtimeMs, size), and a stat change across the read denies
 *     the decision. Creating, deleting, or editing the file between
 *     decisions is therefore reflected at the next decision (no stale allow).
 *  5. Any IO/parse error denies with a reason code — never an exception,
 *     never an allow.
 *
 * @module project-agent-resolver
 */

import { readFileSync, realpathSync, type Stats, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import { canonicalAgentName } from './agent-names.mjs'

import { DENIED_DELEGATION_TARGETS, PANTHEON_AGENTS } from './delegation-policy.ts'

/** Same slug shape the agent forge accepts (`agent-forge-tool.ts`). */
const SAFE_AGENT_SLUG_RE = /^[a-z][a-z0-9-]{1,48}$/

/** Explicit size cap for a candidate agent file, enforced before reading. */
const MAX_AGENT_FILE_BYTES = 64 * 1024

export type DeniedDelegationReason =
  | 'denied-target'
  | 'invalid-slug'
  | 'invalid-root'
  | 'agents-dir-missing'
  | 'not-found'
  | 'not-regular-file'
  | 'symlink-escape'
  | 'oversize'
  | 'malformed-frontmatter'
  | 'name-mismatch'
  | 'mode-not-allowed'
  | 'changed-during-read'
  | 'io-error'

export type ProjectAgentResolution =
  | { readonly kind: 'canonical'; readonly allowed: true; readonly reason: 'canonical' }
  | {
      readonly kind: 'custom'
      readonly allowed: true
      readonly reason: 'project-agent-valid'
      readonly path: string
    }
  | { readonly kind: 'denied'; readonly allowed: false; readonly reason: DeniedDelegationReason }

interface ParsedFrontmatter {
  readonly name: string | undefined
  readonly mode: string | undefined
  readonly malformed: boolean
}

interface CacheEntry extends ParsedFrontmatter {
  readonly ino: number
  readonly mtimeMs: number
  readonly size: number
}

const parseCache = new Map<string, CacheEntry>()

function denied(reason: DeniedDelegationReason): ProjectAgentResolution {
  return { kind: 'denied', allowed: false, reason }
}

function normalizeAgentName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().toLowerCase()
  return normalized === '' ? undefined : canonicalAgentName(normalized)
}

/** Strip one layer of matching quotes and a trailing inline comment. */
function scalarValue(raw: string): string | undefined {
  const value = raw.trim()
  if (value === '') return undefined
  const quote = value[0]
  if (quote === '"' || quote === "'") {
    const end = value.indexOf(quote, 1)
    if (end === -1) return undefined
    return value.slice(1, end)
  }
  // Block/flow styles are not scalars this resolver accepts.
  if (
    value.startsWith('[') ||
    value.startsWith('{') ||
    value.startsWith('|') ||
    value.startsWith('>')
  ) {
    return undefined
  }
  const comment = value.indexOf(' #')
  return (comment === -1 ? value : value.slice(0, comment)).trim()
}

/**
 * Read only top-level scalar `name`/`mode` keys from the frontmatter block.
 * Indented (nested) lines are ignored; a duplicated name/mode key, an
 * unclosed block, or a non-scalar value marks the file malformed.
 */
function parseFrontmatterScalars(raw: string): ParsedFrontmatter {
  const text = raw.startsWith('\uFEFF') ? raw.slice(1) : raw
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const frontmatter = match?.[1]
  if (frontmatter === undefined) return { name: undefined, mode: undefined, malformed: true }
  let name: string | undefined
  let mode: string | undefined
  let malformed = false
  for (const line of frontmatter.split(/\r?\n/)) {
    // Top-level keys only: a leading space/tab means a nested block line.
    const keyMatch = /^([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*))?$/.exec(line)
    if (!keyMatch) continue
    const key = keyMatch[1]
    if (key !== 'name' && key !== 'mode') continue
    const seen = key === 'name' ? name !== undefined : mode !== undefined
    const value = scalarValue(keyMatch[2] ?? '')
    if (seen || (keyMatch[2] !== undefined && keyMatch[2].trim() !== '' && value === undefined)) {
      malformed = true
      continue
    }
    if (key === 'name') name = value
    else mode = value
  }
  return { name, mode, malformed }
}

/**
 * Resolve a delegation target against the project at `root`.
 * Canonical and denylisted targets never touch the filesystem.
 */
export function resolveDelegationTarget(root: unknown, target: unknown): ProjectAgentResolution {
  try {
    const normalized = normalizeAgentName(target)
    if (normalized === undefined) return denied('invalid-slug')
    // (1) Denylist BEFORE any filesystem access.
    if (DENIED_DELEGATION_TARGETS.has(normalized)) return denied('denied-target')
    // (2) Canonical fast-path, zero filesystem access.
    if (PANTHEON_AGENTS.has(normalized)) {
      return { kind: 'canonical', allowed: true, reason: 'canonical' }
    }
    // (3) Strict slug — rejects traversal, separators, absolutes, empties.
    if (!SAFE_AGENT_SLUG_RE.test(normalized)) return denied('invalid-slug')
    if (typeof root !== 'string' || root.trim() === '') return denied('invalid-root')

    // (4) Containment: realpath of the candidate must stay inside the
    // real agents directory.
    const agentsDir = join(root, '.opencode', 'agents')
    let realAgentsDir: string
    try {
      realAgentsDir = realpathSync(agentsDir)
    } catch {
      return denied('agents-dir-missing')
    }
    let realAgentsStat: Stats
    try {
      realAgentsStat = statSync(realAgentsDir)
    } catch {
      return denied('agents-dir-missing')
    }
    if (!realAgentsStat.isDirectory()) return denied('agents-dir-missing')

    const candidate = join(agentsDir, `${normalized}.md`)
    let realPath: string
    try {
      realPath = realpathSync(candidate)
    } catch {
      return denied('not-found')
    }
    const prefix = realAgentsDir.endsWith(sep) ? realAgentsDir : `${realAgentsDir}${sep}`
    if (!realPath.startsWith(prefix)) return denied('symlink-escape')

    // (5) Regular file + size cap from the pre-read stat.
    let preStat: Stats
    try {
      preStat = statSync(realPath)
    } catch {
      return denied('not-found')
    }
    if (!preStat.isFile()) return denied('not-regular-file')
    if (preStat.size > MAX_AGENT_FILE_BYTES) return denied('oversize')

    // Parse cache keyed by (path, ino, mtimeMs, size); stat above already ran
    // for THIS decision, so a changed file never reuses a stale parse.
    const cached = parseCache.get(realPath)
    let parsed: ParsedFrontmatter
    if (
      cached !== undefined &&
      cached.ino === preStat.ino &&
      cached.mtimeMs === preStat.mtimeMs &&
      cached.size === preStat.size
    ) {
      parsed = cached
    } else {
      let raw: string
      try {
        raw = readFileSync(realPath, 'utf8')
      } catch {
        return denied('io-error')
      }
      // (7) Post-read stat: changed mid-read => deny this decision.
      let postStat: Stats
      try {
        postStat = statSync(realPath)
      } catch {
        return denied('changed-during-read')
      }
      if (
        postStat.ino !== preStat.ino ||
        postStat.mtimeMs !== preStat.mtimeMs ||
        postStat.size !== preStat.size
      ) {
        return denied('changed-during-read')
      }
      parsed = parseFrontmatterScalars(raw)
      parseCache.set(realPath, {
        ...parsed,
        ino: preStat.ino,
        mtimeMs: preStat.mtimeMs,
        size: preStat.size,
      })
    }

    // (6) Scalar frontmatter semantics (DQ1/DQ2).
    if (parsed.malformed) return denied('malformed-frontmatter')
    if (parsed.name !== undefined && parsed.name !== normalized) return denied('name-mismatch')
    if (parsed.mode !== 'subagent' && parsed.mode !== 'all') return denied('mode-not-allowed')
    return { kind: 'custom', allowed: true, reason: 'project-agent-valid', path: realPath }
  } catch {
    return denied('io-error')
  }
}

/**
 * Non-canonical admission predicate for the delegation policy layers:
 * true only for a target that resolves as a valid custom project agent.
 * Wrap with a root provider at the composition point, e.g.
 * `(target) => isAllowedNonCanonicalTarget(activeRoot(), target)`.
 */
export function isAllowedNonCanonicalTarget(root: unknown, target: unknown): boolean {
  const resolution = resolveDelegationTarget(root, target)
  return resolution.kind === 'custom' && resolution.allowed
}

/** Build the `(target) => boolean` predicate the policy layers consume. */
export function createProjectAgentTargetPredicate(
  rootProvider: () => unknown,
): (target: string) => boolean {
  return (target: string) => isAllowedNonCanonicalTarget(rootProvider(), target)
}
