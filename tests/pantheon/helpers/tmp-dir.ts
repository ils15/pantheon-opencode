import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Allocate an isolated delegation output directory for a test.
 *
 * Delegation factories default `outputDir` to the real `.pantheon/delegations`
 * tree. Tests must never read/write there: the leak polluted real user reports
 * and made the suite touch `.pantheon/delegations/ses_root/*.md`.
 */
export function tmpDelegationDir(prefix = 'pantheon-del-'): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

/**
 * Allocate an isolated PROJECT directory and `process.chdir()` into it.
 *
 * The delegation writers use the RELATIVE paths `.pantheon/delegations` and
 * signal dirs. A test that imports the real `src/plugin.ts` and delegates MUST
 * call this first, otherwise its records leak into the repo's own `.pantheon`.
 */
export function useTmpProjectDir(prefix = 'pantheon-project-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  process.chdir(dir)
  return dir
}
