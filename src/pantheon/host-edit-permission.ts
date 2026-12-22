/**
 * Host permission gate for Pantheon's own file-writing tools.
 *
 * The host evaluates `edit` rules inside its native `edit`/`write`/`patch`
 * tools, not around plugin tools. A plugin tool that writes files must ask for
 * the same permission itself, otherwise a user's `edit: deny` rule stops the
 * native tools and not the plugin's.
 *
 * The request mirrors the one the native `edit` tool sends (measured on host
 * 2.6.7): action `edit` with a workspace-relative resource, or an absolute
 * resource preceded by an `external_directory` request when the file lives
 * outside the workspace.
 *
 * @module host-edit-permission
 */

import { existsSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

/** The host's `ctx.permission.assert`, bound to its owning domain. */
export type PermissionAssert = (request: Record<string, unknown>) => Promise<unknown>

/** Asks the host to allow writing `files`; rejects when it does not. */
export type EditPermissionGate = (
  context: unknown,
  baseDir: string,
  files: readonly string[],
) => Promise<void>

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function toPosix(path: string): string {
  return sep === '\\' ? path.replaceAll('\\', '/') : path
}

function realOrSelf(path: string): string {
  return existsSync(path) ? realpathSync(path) : path
}

/** `path` relative to `base`, or `undefined` when it lies outside `base`. */
function relativeInside(base: string, path: string): string | undefined {
  const rel = relative(base, path)
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined
  return toPosix(rel)
}

/**
 * Build the gate. A host without `permission.assert` gets a gate that always
 * rejects: with no way to read the user's rules, writing would be a guess.
 */
export function createEditPermissionGate(assert: PermissionAssert | undefined): EditPermissionGate {
  return async (context, baseDir, files) => {
    if (files.length === 0) return
    if (assert === undefined) {
      throw new Error('edit denied: this OpenCode host exposes no permission API to check')
    }
    const ctx = (context ?? {}) as Record<string, unknown>
    const sessionID = nonEmpty(ctx.sessionID)
    if (sessionID === undefined) {
      throw new Error('edit denied: the host did not identify the session requesting it')
    }
    const messageID = nonEmpty(ctx.messageID)
    const id = nonEmpty(ctx.id)
    const agent = nonEmpty(ctx.agent)
    const origin = {
      sessionID,
      ...(agent === undefined ? {} : { agent }),
      ...(messageID === undefined || id === undefined
        ? {}
        : { source: { type: 'tool', messageID, id } }),
    }

    const base = resolve(baseDir)
    const realBase = realOrSelf(base)
    const resources = new Set<string>()
    const external = new Set<string>()
    for (const file of files) {
      const path = resolve(base, file)
      const real = realOrSelf(path)
      const inside = relativeInside(realBase, real)
      if (inside === undefined) external.add(toPosix(`${dirname(real)}${sep}*`))
      resources.add(inside ?? toPosix(real))
      // A symlink is also requested under its own name, so a rule written for
      // either spelling applies.
      const asNamed = relativeInside(base, path)
      if (asNamed !== undefined) resources.add(asNamed)
    }

    // Rejections propagate untouched: the host ends the step on a plain user
    // rejection and needs its own error back to do so.
    if (external.size > 0) {
      const directories = [...external]
      await assert({
        ...origin,
        action: 'external_directory',
        resources: directories,
        save: directories,
      })
    }
    await assert({ ...origin, action: 'edit', resources: [...resources], save: ['*'] })
  }
}
