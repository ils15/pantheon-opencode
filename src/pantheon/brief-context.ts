/**
 * Adds the user's own words to a brief.
 *
 * A coordinator that rewrites a request pays for the text twice and changes
 * words on the way: "type" became "Content-Type" in a paid run, and the result
 * was wrong. The request travels as it was written, and the brief only says
 * what it lacks.
 *
 * @module brief-context
 */

const MAX_REQUEST_CHARS = 8_000
const MAX_ROOTS = 128
/** They answer a question of the coordinator, not the user's request. */
const WITHOUT_REQUEST: ReadonlySet<string> = new Set(['apollo', 'iris'])

export interface BriefContext {
  newRequest(rootID: string, text: string): void
  /** Text for the end of a new worker's brief, or `undefined`. */
  forWorker(rootID: string, agent: string, brief: string): string | undefined
  forget(rootID: string): void
}

export const briefContext: BriefContext = createBriefContext()

export function createBriefContext(): BriefContext {
  const requests = new Map<string, string>()
  return {
    newRequest(rootID, text) {
      const words = text.replace(/<!-- pantheon-visual-context -->[\s\S]*$/, '').trim()
      if (words === '') return
      requests.delete(rootID)
      requests.set(rootID, words)
      const oldest = requests.size > MAX_ROOTS ? requests.keys().next().value : undefined
      if (oldest !== undefined) requests.delete(oldest)
    },
    forWorker(rootID, agent, brief) {
      const request = requests.get(rootID)
      if (request === undefined || WITHOUT_REQUEST.has(agent) || brief.includes(request)) {
        return undefined
      }
      const shown =
        request.length > MAX_REQUEST_CHARS
          ? `${request.slice(0, MAX_REQUEST_CHARS)}\n[cut: ${request.length - MAX_REQUEST_CHARS} characters more]`
          : request
      return [
        "[Pantheon] THE USER'S MESSAGE, word for word. Your part is what the brief above says; exact names, values and limits come from here.",
        shown,
      ].join('\n')
    },
    forget(rootID) {
      requests.delete(rootID)
    },
  }
}
