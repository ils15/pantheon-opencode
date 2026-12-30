/** Parent-transcript facts that explain a delegated child session. */

export function isValidSessionID(id: unknown): id is string {
  return typeof id === 'string' && id.startsWith('ses')
}

export type DispatchKind = 'coun' | 'plan' | 'revw' | 'eph' | 'team' | 'disc' | 'oth'
export type DispatchKindOrigin = 'prefix' | 'agent' | 'unavailable'
export type DispatchKindLabel = { kind: DispatchKind | null; origin: DispatchKindOrigin }

const DISPATCH_PREFIX_KINDS: ReadonlyArray<readonly [string, DispatchKind]> = [
  ['council', 'coun'],
  ['discovery', 'disc'],
  ['ephemeral', 'eph'],
  ['hotfix', 'eph'],
  ['plan', 'plan'],
  ['review', 'revw'],
  ['team', 'team'],
  // Prefix used before 2.13.
  ['swarm', 'team'],
]

const DISPATCH_AGENT_KINDS: Readonly<Record<string, DispatchKind>> = {
  apollo: 'disc',
  athena: 'plan',
  themis: 'revw',
}

/** Kind declared by a leading `[prefix]` on the description. */
export function dispatchKindFromPrefix(description: unknown): DispatchKind | null {
  if (typeof description !== 'string') return null
  const match = /^\s*\[\s*([a-z]+)\s*\]/i.exec(description)
  if (match === null) return null
  const token = (match[1] ?? '').toLowerCase()
  for (const [word, kind] of DISPATCH_PREFIX_KINDS) {
    if (word === token) return kind
  }
  return null
}

/** Kind implied by the child's agent when no purpose prefix was supplied. */
export function dispatchKindFromAgent(agent: unknown): DispatchKind | null {
  if (typeof agent !== 'string') return null
  return DISPATCH_AGENT_KINDS[agent.trim().toLowerCase()] ?? null
}

/** Classify from the parent's declared purpose, then the child agent. */
export function classifyDispatchKind(
  call: { description?: unknown; agent?: unknown } | null | undefined,
): DispatchKindLabel {
  if (call === null || call === undefined) return { kind: null, origin: 'unavailable' }
  const fromPrefix = dispatchKindFromPrefix(call.description)
  if (fromPrefix !== null) return { kind: fromPrefix, origin: 'prefix' }
  return { kind: dispatchKindFromAgent(call.agent) ?? 'oth', origin: 'agent' }
}

/** A `subagent` tool call as recorded in the parent's transcript. */
export type SubagentCall = {
  sessionID: string
  agent: string
  description: string
  background: boolean
}

const SUBAGENT_TOOL = 'subagent'
const SUBAGENT_SESSION_PATTERN = /sessionID="([^"]+)"/

export function toolContentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const chunks: string[] = []
  for (const part of content) {
    const text = (part as { text?: unknown } | null | undefined)?.text
    if (typeof text === 'string') chunks.push(text)
  }
  return chunks.join('\n')
}

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null
}

function subagentSessionID(state: UnknownRecord): string | null {
  const metadata = asRecord(state.metadata)
  const output = asRecord(state.output)
  const result = asRecord(state.result)
  const direct = [metadata?.sessionID, output?.sessionID, result?.sessionID]
  for (const candidate of direct) {
    if (typeof candidate === 'string' && candidate !== '') return candidate
  }
  const match = SUBAGENT_SESSION_PATTERN.exec(toolContentText(state.content))
  return match?.[1] ?? null
}

/** Extract correlated child calls without parsing partial streaming input. */
export function collectSubagentCalls(
  messages: readonly unknown[] | null | undefined,
): Map<string, SubagentCall> {
  const calls = new Map<string, SubagentCall>()
  if (!Array.isArray(messages)) return calls
  for (const rawMessage of messages) {
    const message = asRecord(rawMessage)
    if (message?.type !== 'assistant' || !Array.isArray(message.content)) continue
    for (const rawPart of message.content) {
      const part = asRecord(rawPart)
      if (part?.type !== 'tool' || part?.name !== SUBAGENT_TOOL) continue
      const state = asRecord(part.state)
      if (!state) continue
      if (state.status === 'streaming' || state.status === 'pending') continue
      const sessionID = subagentSessionID(state)
      if (!isValidSessionID(sessionID)) continue
      const input = asRecord(state.input) ?? {}
      const agent = typeof input.agent === 'string' ? input.agent : ''
      const description = typeof input.description === 'string' ? input.description : ''
      calls.set(sessionID, {
        sessionID,
        agent,
        description,
        background: input.background === true,
      })
    }
  }
  return calls
}
