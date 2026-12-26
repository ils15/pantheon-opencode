/**
 * Tells the coordinator, once per request, that code changed after the last
 * command that ran. The rule is also in the prompt; here it does not depend on
 * the model remembering it, and costs nothing when it did.
 *
 * @module pantheon/unchecked-change
 */

const MAX_SESSIONS = 512
/** Files no command checks: words, styles, pictures. */
const NOTHING_TO_RUN = /\.(?:md|mdx|txt|css|scss|less|svg|png|jpe?g|gif|webp|ico)$/i

export interface UncheckedChange {
  newRequest(sessionID: string): void
  edited(sessionID: string, file: string): void
  ran(sessionID: string): void
  notice(sessionID: string): string | undefined
  forget(sessionID: string): void
}

export function createUncheckedChange(): UncheckedChange {
  const sessions = new Map<string, { files: Set<string>; told: boolean }>()
  return {
    newRequest(sessionID) {
      sessions.delete(sessionID)
      sessions.set(sessionID, { files: new Set(), told: false })
      if (sessions.size > MAX_SESSIONS) {
        for (const oldest of sessions.keys()) {
          sessions.delete(oldest)
          break
        }
      }
    },
    edited(sessionID, file) {
      if (file === '' || file.includes('.pantheon/') || NOTHING_TO_RUN.test(file)) return
      sessions.get(sessionID)?.files.add(file)
    },
    ran: (sessionID) => void sessions.get(sessionID)?.files.clear(),
    notice(sessionID) {
      const session = sessions.get(sessionID)
      if (session === undefined || session.told || session.files.size === 0) return undefined
      session.told = true
      return [
        '[Pantheon] NOT CHECKED',
        `Nothing ran after your last change to ${[...session.files].slice(0, 5).join(', ')}.`,
        'Run the narrowest command that covers it, repair what fails, then answer. If nothing here can check it, say so in the answer.',
      ].join('\n')
    },
    forget: (sessionID) => void sessions.delete(sessionID),
  }
}

export const uncheckedChange = createUncheckedChange()
