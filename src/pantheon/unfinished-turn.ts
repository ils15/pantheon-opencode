/**
 * A turn that ends on "I will build the page now" built nothing: the turn is
 * over and the user gets an announcement. It happens most after the host nudges
 * a silent model for a visible answer.
 *
 * The coordinator is told once per request, and only when nothing was edited,
 * the whole answer is short, it opens by announcing work, and it neither asks
 * nor waits for the user.
 *
 * @module pantheon/unfinished-turn
 */

const MAX_SESSIONS = 512
/** A longer answer explains something, even when it says what comes next. */
const MAX_ANNOUNCEMENT_CHARS = 700

/** The answer opens by saying what the model is about to do. */
const ANNOUNCES =
  /^(?:(?:ok(?:ay)?|certo|perfeito|entendido|claro|combinado|great|sure|alright|understood|now|agora|vale|bien|ahora)\b[\s,.!:]*)*(?:(?:eu|i|yo)\s+)?(?:(?:vou|irei|vamos)\s+(?:agora\s+)?[a-zà-ú]+r\b|(?:i\s?['’]ll|will|i['’]m\s+going\s+to|am\s+going\s+to|let\s+me|let['’]s)\s+(?:now\s+)?[a-z]+|(?:voy|vamos)\s+a\s+(?:ahora\s+)?[a-zá-ú]+r\b)/i

/** It stops for the user: a question, a yes, or something only they can give. */
const WAITS =
  /\?|\b(?:if you|once you|when you|after you|let me know|let me explain|waiting|wait for|your (?:ok|approval|confirmation)|not (?:able|possible)|can(?:'|’)?t|cannot|se (?:você|quiser|preferir|estiver)|quando você|assim que|depois que você|aguard\w+|esper\w+|confirm(?:e|ar|ação)|aprov\w+|autoriz\w+|não (?:consigo|posso|dá)|si (?:quieres|prefieres)|cuando (?:quieras|confirmes))/i

/** Whether an answer only announces work. */
export function announcesWork(text: string): boolean {
  const plain = text.replace(/[*_`#>]/g, '').trim()
  return plain.length <= MAX_ANNOUNCEMENT_CHARS && ANNOUNCES.test(plain) && !WAITS.test(plain)
}

/** The text of the last assistant message in what `session.context` returns. */
export function lastAnswer(messages: unknown): string {
  if (!Array.isArray(messages)) return ''
  for (const message of [...messages].reverse()) {
    const { type, content } = (message ?? {}) as { type?: unknown; content?: unknown }
    if (type === 'user') return ''
    if (type !== 'assistant' || !Array.isArray(content)) continue
    return content
      .map((part: { type?: unknown; text?: unknown } | null) =>
        part?.type === 'text' && typeof part.text === 'string' ? part.text : '',
      )
      .join('\n')
      .trim()
  }
  return ''
}

const NOTICE = [
  '[Pantheon] NOT DONE YET',
  'Your turn is ending on what you are about to do, and nothing was changed. After this answer nothing else runs.',
  'If the user asked for that work, do it now and answer when it is done. If they only asked what you would do, repeat your answer.',
].join('\n')

export interface UnfinishedTurn {
  newRequest(sessionID: string): void
  edited(sessionID: string): void
  /** Text for the coordinator, or `undefined`. `read` answers the messages of the session. */
  notice(sessionID: string, read: () => Promise<unknown>): Promise<string | undefined>
  forget(sessionID: string): void
}

export function createUnfinishedTurn(): UnfinishedTurn {
  /** Sessions whose current request still has neither an edit nor a notice. */
  const open = new Set<string>()
  return {
    newRequest(sessionID) {
      open.delete(sessionID)
      open.add(sessionID)
      if (open.size > MAX_SESSIONS) {
        for (const oldest of open) {
          open.delete(oldest)
          break
        }
      }
    },
    edited: (sessionID) => void open.delete(sessionID),
    async notice(sessionID, read) {
      if (!open.has(sessionID)) return undefined
      if (!announcesWork(lastAnswer(await read().catch(() => undefined)))) return undefined
      open.delete(sessionID)
      return NOTICE
    },
    forget: (sessionID) => void open.delete(sessionID),
  }
}

export const unfinishedTurn = createUnfinishedTurn()
