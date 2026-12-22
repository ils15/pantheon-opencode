/**
 * One reader for a sub-session transcript.
 *
 * The plugin context (`ctx.session`) exposes the transcript as `context()`;
 * `messages()` only exists on the SDK client. Reading just `messages` made every
 * consumer (review verdict, cost cap, token usage) silently see nothing.
 */

export interface SessionTranscriptSource {
  readonly messages?: (input: { readonly sessionID: string }) => Promise<unknown>
  readonly context?: (input: { readonly sessionID: string }) => Promise<unknown>
}

/** Transcript entries, or `undefined` when the host exposes no readable transcript. */
export async function readSessionTranscript(
  session: SessionTranscriptSource,
  sessionID: string,
): Promise<unknown[] | undefined> {
  const raw =
    typeof session.messages === 'function'
      ? await session.messages({ sessionID })
      : typeof session.context === 'function'
        ? await session.context({ sessionID })
        : undefined
  if (Array.isArray(raw)) return raw
  const data = (raw as { data?: unknown } | null | undefined)?.data
  return Array.isArray(data) ? data : undefined
}

/**
 * Text the model answered with in one entry. Prompts, tool output and
 * reasoning are left out: they can quote a verdict without being one.
 */
export function assistantTexts(entry: unknown): string[] {
  if (!entry || typeof entry !== 'object') return []
  const rec = entry as Record<string, unknown>
  const info = rec.info as Record<string, unknown> | undefined
  const tags = [rec.type, rec.role, info?.role].filter((tag) => tag !== undefined)
  if (tags.length > 0 && !tags.includes('assistant')) return []
  const texts = typeof rec.text === 'string' ? [rec.text] : []
  for (const list of [rec.content, rec.parts]) {
    if (!Array.isArray(list)) continue
    for (const part of list as Array<{ type?: unknown; text?: unknown } | null>) {
      if (typeof part?.text === 'string' && part.type !== 'reasoning') texts.push(part.text)
    }
  }
  return texts
}
