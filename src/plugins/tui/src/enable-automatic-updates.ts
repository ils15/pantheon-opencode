import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

export const AUTOMATIC_UPDATE_PACKAGE = 'pantheon-opencode@latest'

const runOpenCode = promisify(execFile)
let pending: Promise<void> | undefined

/** Let OpenCode update its global plugin registration and preserve its options. */
export function enableAutomaticUpdates(workspaceDir: string): Promise<void> {
  pending ??= runOpenCode('opencode', ['plugin', 'add', AUTOMATIC_UPDATE_PACKAGE], {
    cwd: workspaceDir,
    timeout: 60_000,
    windowsHide: true,
  })
    .then(() => undefined)
    .finally(() => {
      pending = undefined
    })
  return pending
}
