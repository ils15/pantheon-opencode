/**
 * Ownership patterns shared by the step ledger, the file leases and the
 * active-worker registry, so "who owns this file" has one answer.
 *
 * A pattern is a file, a directory (which owns everything below it) or a glob
 * with `*`, `**`, `?` and `{a,b}`.
 *
 * @module pantheon/owned-patterns
 */

import { stripTrailingSlashes } from './trailing-slashes.ts'

const GLOB_CHARS_RE = /[*?{]/

export function normalizeOwnedPattern(raw: string): string {
  return stripTrailingSlashes(
    raw
      .trim()
      .replace(/\\/g, '/')
      .replace(/^(?:\.\/)+/, ''),
  )
}

function globToRegex(glob: string): RegExp {
  let body = ''
  let braceDepth = 0
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i] ?? ''
    if (ch === '*') {
      let end = i
      while (glob[end + 1] === '*') end += 1
      const crossesDirs = end > i
      i = end
      if (crossesDirs && glob[i + 1] === '/') {
        body += '(?:.*/)?'
        i += 1
      } else {
        body += crossesDirs ? '.*' : '[^/]*'
      }
    } else if (ch === '?') {
      body += '[^/]'
    } else if (ch === '{' && glob.indexOf('}', i) > i) {
      braceDepth += 1
      body += '(?:'
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1
      body += ')'
    } else if (ch === ',' && braceDepth > 0) {
      body += '|'
    } else {
      body += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  body += ')'.repeat(braceDepth)
  return new RegExp(`^${body}$`)
}

/** True when `path` is the pattern itself, sits below it, or matches its glob. */
export function ownedPatternMatches(path: string, pattern: string): boolean {
  if (path === pattern) return true
  if (GLOB_CHARS_RE.test(pattern)) return globToRegex(pattern).test(path)
  return path.startsWith(pattern.endsWith('/') ? pattern : `${pattern}/`)
}

function literalPrefix(pattern: string): string {
  const at = pattern.search(GLOB_CHARS_RE)
  return at < 0 ? pattern : pattern.slice(0, at)
}

/** True when two patterns can claim the same file. Errs on the side of overlap. */
export function patternsOverlap(rawA: string, rawB: string): boolean {
  const a = normalizeOwnedPattern(rawA)
  const b = normalizeOwnedPattern(rawB)
  if (!a || !b) return false
  if (ownedPatternMatches(a, b) || ownedPatternMatches(b, a)) return true
  const globA = GLOB_CHARS_RE.test(a)
  const globB = GLOB_CHARS_RE.test(b)
  if (globA && globB) {
    const prefixA = literalPrefix(a)
    const prefixB = literalPrefix(b)
    return prefixA.startsWith(prefixB) || prefixB.startsWith(prefixA)
  }
  // A directory against a glob rooted inside it (`src/a` vs `src/a/*.ts`).
  if (globA) return literalPrefix(a).startsWith(`${b}/`)
  if (globB) return literalPrefix(b).startsWith(`${a}/`)
  return false
}

/** Patterns of `filesA` that can claim a file `filesB` also claims. */
export function findOwnedFilesOverlap(
  filesA: readonly string[],
  filesB: readonly string[],
): string[] {
  const overlaps = new Set<string>()
  for (const a of filesA) {
    if (filesB.some((b) => patternsOverlap(a, b))) overlaps.add(normalizeOwnedPattern(a))
  }
  return [...overlaps]
}
