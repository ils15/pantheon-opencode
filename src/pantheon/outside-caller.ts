/**
 * What a main conversation run by an agent outside the roster may start.
 *
 * OpenCode opens in `build` unless the user picks another agent, so most
 * conversations are not led by `@zeus`. The delegation matrix only knows the
 * roster and refused every one of them, so the work fell back to one agent.
 *
 * The matrix keeps deciding for roster agents. For the others:
 *
 * - only the conversation the user is in may start workers. A child session, or
 *   one the host cannot describe, starts none, so workers never start workers;
 * - an agent that edits the project may start any specialist or project agent;
 * - an agent whose own rules deny edits, such as `plan`, may only start
 *   `@apollo`. Otherwise it would change files through someone else;
 * - `@zeus` leads a conversation, so nobody else starts it as a worker.
 *
 * @module outside-caller
 */

import { canonicalAgentName } from './agent-names.mjs'
import { DENIED_DELEGATION_TARGETS, PANTHEON_AGENTS } from './delegation-policy.ts'

/** `team`: any specialist. `look`: `@apollo` only. `none`: nobody. */
export type OutsideCallerReach = 'team' | 'look' | 'none'

export interface OutsideCaller {
  readonly name: string
  readonly reach: OutsideCallerReach
  /** Why the reach is not `team`. */
  readonly because?: 'child-session' | 'unknown-session' | 'read-only' | 'unknown-rules'
  /** The agent's own rules, the user's included, as the host applies them. */
  readonly rules: readonly HostRule[]
}

interface HostRule {
  readonly action: string
  readonly resource: string
  readonly effect: string
}

/** The two host lookups this needs; both exist on every supported host. */
export interface OutsideCallerHost {
  readonly getSession?: ((input: { sessionID: string }) => Promise<unknown>) | undefined
  readonly getAgent?: ((input: { agentID: string }) => Promise<unknown>) | undefined
}

/** Any project file: only rules about every file match it. */
const ANY_PROJECT_FILE = 'any-folder/any-file'
/** The only specialist that never changes anything. */
const READER = 'apollo'

function agentName(value: unknown): string {
  return typeof value === 'string'
    ? canonicalAgentName(value.trim().replace(/^@/, '').toLowerCase())
    : ''
}

/** Whether `caller` leads a conversation without being one of Pantheon's agents. */
export function isOutsideCaller(caller: unknown): boolean {
  const name = agentName(caller)
  return name !== '' && !PANTHEON_AGENTS.has(name)
}

function unwrap(value: unknown): Record<string, unknown> | undefined {
  const record = value as { data?: unknown } | null | undefined
  const inner = record?.data ?? record
  return inner !== null && typeof inner === 'object' && !Array.isArray(inner)
    ? (inner as Record<string, unknown>)
    : undefined
}

function readRules(agent: Record<string, unknown> | undefined): HostRule[] | undefined {
  const raw = agent?.permissions
  if (!Array.isArray(raw)) return undefined
  return raw.filter(
    (rule): rule is HostRule =>
      typeof rule?.action === 'string' &&
      typeof rule.resource === 'string' &&
      typeof rule.effect === 'string',
  )
}

function matches(pattern: string, value: string): boolean {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${source}$`, 's').test(value)
}

/** The host's own order: the last rule that matches decides, and no rule means allow. */
function effectOf(rules: readonly HostRule[], action: string, resource: string): string {
  const applied = rules.filter(
    (rule) => matches(rule.action, action) && matches(rule.resource, resource),
  )
  return applied.at(-1)?.effect ?? 'allow'
}

/** Ask the host who is calling. Never throws; whatever it cannot answer narrows the reach. */
export async function resolveOutsideCaller(
  host: OutsideCallerHost,
  caller: string,
  sessionID: string | undefined,
): Promise<OutsideCaller> {
  // The host knows the agent by the name it gave, not by a lowercase copy.
  const agentID = caller.trim().replace(/^@/, '')
  const [session, agent] = await Promise.all([
    sessionID ? host.getSession?.({ sessionID }).catch(() => undefined) : undefined,
    host.getAgent?.({ agentID }).catch(() => undefined),
  ])
  const name = agentName(caller)
  const info = unwrap(session)
  const rules = readRules(unwrap(agent))
  const known = { name, rules: rules ?? [] }
  if (info === undefined || info.id !== sessionID) {
    return { ...known, reach: 'none', because: 'unknown-session' }
  }
  if (info.parentID !== undefined && info.parentID !== null) {
    return { ...known, reach: 'none', because: 'child-session' }
  }
  if (rules === undefined) return { ...known, reach: 'look', because: 'unknown-rules' }
  return effectOf(rules, 'edit', ANY_PROJECT_FILE) === 'deny'
    ? { ...known, reach: 'look', because: 'read-only' }
    : { ...known, reach: 'team' }
}

/**
 * Why `caller` may not start `target`, or `undefined` when it may. Written for
 * the agent that reads it: what to do instead, and that trying again is no use.
 */
export function outsideCallerRefusal(caller: OutsideCaller, rawTarget: string): string | undefined {
  const target = agentName(rawTarget)
  const { name, reach, because } = caller
  if (reach === 'none') {
    return because === 'child-session'
      ? 'Only the main conversation starts workers, and this session was started by another agent. Do your part here and return the rest to the agent that called you.'
      : 'OpenCode did not say which conversation this is, so no worker can start from it. Do the work here.'
  }
  if (DENIED_DELEGATION_TARGETS.has(target)) {
    return `@${target} is OpenCode's own agent. Start it with the \`subagent\` tool, or pick a Pantheon specialist.`
  }
  if (target === 'zeus') {
    return '@zeus leads a conversation and does not run as a worker. Start the specialist that does the work, such as @brontes, @aphrodite or @demeter.'
  }
  if (reach === 'look' && target !== READER) {
    const why =
      because === 'read-only'
        ? `@${name} does not edit files, so it cannot have @${target} do it.`
        : `OpenCode did not say what @${name} may do, so it cannot start @${target}.`
    return `${why} From here only @${READER} can start, to read and search. Every other launch gets this same answer: tell the user to switch the conversation to @zeus or @build when it is time to change files.`
  }
  return undefined
}

/**
 * The user's own `subagent` rules for a launch the host does not see. The
 * native `subagent` tool is checked by the host; a step worker is a session
 * Pantheon opens, so the rule is read here.
 */
export function outsideCallerRuleRefusal(
  caller: OutsideCaller,
  rawTarget: string,
): string | undefined {
  const target = agentName(rawTarget)
  const effect = effectOf(caller.rules, 'subagent', target)
  if (effect === 'deny') {
    return `The permission rules do not let @${caller.name} start @${target}. Do the work here, or ask the user to change the \`subagent\` rule.`
  }
  if (effect === 'ask') {
    return `The permission rules ask the user before @${caller.name} starts @${target}, and a step worker cannot ask. Start it with the \`subagent\` tool, which does.`
  }
  return undefined
}
