/**
 * Code roots that `pantheon_bounded_read` (`bounded-read.ts`) does not open.
 *
 * It lives in a leaf module (no imports).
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
