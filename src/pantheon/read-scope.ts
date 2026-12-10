/**
 * Zeus read scope — the single inventory of "code roots" shared by the two
 * read layers:
 *
 * - the unbounded `read`/`glob`/`grep` guard (`delegation-enforce.ts`), which
 *   DENIES these roots for Zeus, and
 * - the bounded reader (`pantheon_bounded_read`, `bounded-read.ts`), which
 *   applies its own denied-root policy from this same list.
 *
 * It lives in a leaf module (no imports) so neither layer owns a copy: a
 * hand-maintained duplicate is exactly how the guard and the bounded reader
 * drifted apart before.
 */

/**
 * Top-level repository roots that hold the unbounded source/test/script
 * surface. `src/`, `tests/`, `scripts/` are the shapes actually in use; the
 * singular spellings are listed because the original deny patterns accepted
 * them (`tests?/`, `scripts?/`) and narrowing that would be a behavior change.
 */
export const ZEUS_DENIED_CODE_ROOTS: readonly string[] = [
  'src',
  'test',
  'tests',
  'script',
  'scripts',
]

/**
 * Path patterns that Zeus must NOT read directly. Zeus must delegate
 * codebase reads to @apollo to avoid context bloat and enforce separation
 * of concerns. .git and node_modules are excluded repository noise.
 *
 * The code-root patterns are DERIVED from {@link ZEUS_DENIED_CODE_ROOTS}.
 */
export const ZEUS_READ_DENY_PATTERNS: ReadonlyArray<RegExp> = [
  ...ZEUS_DENIED_CODE_ROOTS.map((root) => new RegExp(`^${root}/`)),
  /(^|\/)\.git(\/|$)/,
  /(^|\/)node_modules(\/|$)/,
]
