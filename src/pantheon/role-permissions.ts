/**
 * Hand each Pantheon agent's role limits to the host as native rules.
 *
 * The roster has always declared them (`edit: deny` for `@zeus`, `task: deny`
 * for the specialists), but nothing passed them on: the host allows what no
 * rule mentions, and the `evaluate` hook keeps an `allow` it receives. Measured
 * on host 2.6.7, `@zeus`, `@athena`, `@themis` and `@iris` could edit source.
 *
 * A native rule fixes that and also saves context, because the host drops a
 * tool from the request when every resource of its action is denied. The host
 * applies the user's own `permissions` after these, so a user rule still wins.
 *
 * @module role-permissions
 */

import { DENIED_DELEGATION_TARGETS } from './delegation-policy.ts'

export interface HostPermissionRule {
  action: string
  resource: string
  effect: 'allow' | 'deny' | 'ask'
}

/** Roster permission name → host action. `bash` and `task` are the 1.x names. */
const HOST_ACTIONS: ReadonlyArray<readonly [roster: string, host: string]> = [
  ['edit', 'edit'],
  ['hashline_edit', 'hashline_edit'],
  ['ast_rewrite', 'ast_rewrite'],
  ['pantheon_worktree', 'pantheon_worktree'],
  ['shell', 'shell'],
  ['task', 'subagent'],
]

/**
 * Notes an agent that may not edit source still writes: plans for `@zeus`,
 * memory bank and decision records for `@iris`.
 */
const NOTES: Readonly<Record<string, readonly string[]>> = {
  zeus: ['.pantheon/*'],
  iris: ['.pantheon/*', 'docs/adr/*'],
}

/** Agents whose prompt uses the host's image and video tools. */
const MEDIA_AGENTS: ReadonlySet<string> = new Set(['zeus', 'aphrodite'])
const MEDIA_ACTIONS = ['generate_image', 'generate_video'] as const

/** Sessions, worktrees and scheduled jobs belong to the orchestrator. */
const ORCHESTRATOR_ACTIONS = [
  'opencode_session_create',
  'opencode_session_move',
  'opencode_worktree_create',
  'opencode_worktree_list',
  'opencode_worktree_remove',
  'automation_*',
] as const

/** Host skills about OpenCode itself; no specialist's work needs them. */
const HOST_SKILLS = ['opencode', 'report'] as const

/**
 * The rules for one roster agent, broad denials first so later ones narrow
 * them. `execute: deny` is not translated on purpose: Code Mode is how every
 * agent reaches memory and the Pantheon tools, and denying it makes the host
 * advertise all of them as direct tools instead.
 */
export function rolePermissionRules(id: string, permission: unknown): HostPermissionRule[] {
  if (permission === null || typeof permission !== 'object' || Array.isArray(permission)) return []
  const declared = permission as Record<string, unknown>
  const rules: HostPermissionRule[] = []
  for (const [name, action] of HOST_ACTIONS) {
    const value = Object.hasOwn(declared, name) ? declared[name] : undefined
    if (value === 'deny') {
      rules.push({ action, resource: '*', effect: 'deny' })
      if (action === 'edit') {
        for (const resource of NOTES[id] ?? []) rules.push({ action, resource, effect: 'allow' })
      }
      continue
    }
    if (name !== 'task' || value === null || typeof value !== 'object') continue
    const targets = value as Record<string, unknown>
    if (targets['*'] === 'deny') rules.push({ action, resource: '*', effect: 'deny' })
    for (const [target, effect] of Object.entries(targets)) {
      if (target !== '*' && effect === 'allow') {
        rules.push({ action, resource: target, effect: 'allow' })
      }
    }
    if (targets['*'] === 'allow') {
      // The delegation policy refuses these for every Pantheon caller.
      for (const target of DENIED_DELEGATION_TARGETS) {
        rules.push({ action, resource: target, effect: 'deny' })
      }
    }
  }
  if (!MEDIA_AGENTS.has(id)) {
    for (const action of MEDIA_ACTIONS) rules.push({ action, resource: '*', effect: 'deny' })
  }
  if (id !== 'zeus') {
    for (const action of ORCHESTRATOR_ACTIONS) rules.push({ action, resource: '*', effect: 'deny' })
    for (const resource of HOST_SKILLS) rules.push({ action: 'skill', resource, effect: 'deny' })
  }
  return rules
}
