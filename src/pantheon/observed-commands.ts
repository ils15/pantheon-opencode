/**
 * Shell commands the plugin saw finish, with the exit code the host reported.
 *
 * An agent can claim any exit code. This is the plugin's own record, so a plan
 * or a step can tell evidence that was observed from evidence that was only
 * declared. It is kept in memory: after a restart a command nobody saw run is
 * simply `declared`.
 *
 * @module observed-commands
 */

export interface ObservedCommand {
  readonly command: string
  readonly exitCode: number
  readonly sessionID: string
  readonly agent?: string
  /** Epoch milliseconds when the command ended. */
  readonly at: number
}

export type EvidenceSource = 'observed' | 'declared'

const MAX_COMMANDS = 500
const observed: ObservedCommand[] = []

/** Collapse whitespace and drop a leading `cd <dir> &&`, which only sets the directory. */
function commandKey(command: string): string {
  const flat = command.replace(/\s+/g, ' ').trim()
  return flat.replace(/^cd (?:"[^"]*"|'[^']*'|\S+) && /, '')
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** Remember a finished shell call from the host's `execute.after` event. */
export function observeShellResult(event: unknown, now = Date.now()): void {
  const call = record(event)
  if (call === undefined || (call.tool !== 'shell' && call.tool !== 'bash')) return
  const command = record(call.input)?.command
  const result = record(call.result)
  // A command still running in the background has no exit code yet.
  const exitCode = record(result?.metadata)?.exit ?? record(result?.output)?.exitCode
  if (typeof command !== 'string' || command.trim() === '') return
  if (typeof exitCode !== 'number' || typeof call.sessionID !== 'string') return
  observed.push({
    command: commandKey(command),
    exitCode,
    sessionID: call.sessionID,
    ...(typeof call.agent === 'string' ? { agent: call.agent } : {}),
    at: now,
  })
  if (observed.length > MAX_COMMANDS) observed.splice(0, observed.length - MAX_COMMANDS)
}

/**
 * The run that counts as evidence for `command`, or `undefined` when nobody saw
 * it run. Each session's latest run is what it knows; the asking session's own
 * run decides, and otherwise any session whose latest run passed is enough,
 * because parallel workers run the same command on different code.
 */
export function findObservedCommand(
  command: string,
  sessionID?: string,
): ObservedCommand | undefined {
  const key = commandKey(command)
  if (key === '') return undefined
  const latest = new Map<string, ObservedCommand>()
  for (const run of observed) if (run.command === key) latest.set(run.sessionID, run)
  const own = sessionID === undefined ? undefined : latest.get(sessionID)
  if (own !== undefined) return own
  const runs = [...latest.values()].sort((a, b) => b.at - a.at)
  return runs.find((run) => run.exitCode === 0) ?? runs[0]
}

/** Test seam. */
export function resetObservedCommands(): void {
  observed.length = 0
}
